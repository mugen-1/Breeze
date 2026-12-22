'use strict';
const { sql } = require('../db');
const { sellableVariant, SIZE_CONFIGURED_SQL, COLOR_CONFIGURED_SQL } = require('./size-variants');
const { EFFECTIVE_PRICE, flashApply } = require('./pricing');

const MAX_ID = 2147483647;
const DUPLICATE_KEY = [2601, 2627];

class WishlistError extends Error {
  constructor(status, code, message) { super(message); this.status = status; this.code = code; }
}

function invalidInput() {
  return new WishlistError(400, 'WISHLIST_INVALID_INPUT', 'Mã biến thể không hợp lệ');
}

function notFound() {
  return new WishlistError(404, 'WISHLIST_VARIANT_NOT_FOUND', 'Sản phẩm không tồn tại hoặc ngừng bán');
}

function parseVariantId(raw) {
  if (typeof raw !== 'string' || !/^[1-9][0-9]{0,9}$/.test(raw)) throw invalidInput();
  const id = Number(raw);
  if (id > MAX_ID) throw invalidInput();
  return id;
}

function firstImage(imagesJson) {
  if (!imagesJson) return null;
  try {
    const list = JSON.parse(imagesJson);
    return Array.isArray(list) && list.length ? list[0] : null;
  } catch (_) {
    return null;
  }
}

function statusOf(row) {
  if (!sellableVariant(row, { ...row, is_active: row.variant_active })) return 'discontinued';
  return row.stock > 0 ? 'available' : 'sold_out';
}

function toItem(row) {
  return {
    product_id: row.product_id,
    variant_id: row.variant_id,
    name_vi: row.name_vi,
    name_en: row.name_en,
    image: row.color_image || firstImage(row.images),
    size: row.size,
    color: row.color_label,
    color_key: row.color,
    price: row.price,
    sale_price: row.sale_price,
    unit_price: row.unit_price,
    flash: row.flash_sale_id === null || row.flash_sale_id === undefined ? null
      : { sale_id: row.flash_sale_id, flash_price: row.flash_price, ends_at: new Date(row.flash_ends_at).toISOString() },
    status: statusOf(row),
    created_at: row.created_at,
  };
}

async function listIds(pool, userId) {
  const rows = (await pool.request().input('uid', sql.Int, userId)
    .query('SELECT product_id, variant_id FROM dbo.wishlists WHERE user_id = @uid;')).recordset;
  return { items: rows.map(r => ({ product_id: r.product_id, variant_id: r.variant_id })) };
}

async function list(pool, userId) {
  const rows = (await pool.request().input('uid', sql.Int, userId).query(`
    SELECT w.id, w.product_id, w.variant_id, w.created_at,
           p.name_vi, p.name_en, p.images, p.slug, p.is_active,
           v.stock, v.size, v.color, v.is_base, v.is_active AS variant_active,
           pc.label AS color_label, pc.is_active AS color_active,
           (SELECT TOP (1) image_path FROM dbo.product_color_images
            WHERE color_id = pc.id ORDER BY is_primary DESC, sort_order, id) AS color_image,
           (SELECT slug FROM dbo.categories WHERE id = p.category_id) AS category_slug,
           ${SIZE_CONFIGURED_SQL} AS size_configured,
           ${COLOR_CONFIGURED_SQL} AS color_configured,
           p.price, p.sale_price,
           ${EFFECTIVE_PRICE} AS unit_price,
           fl.flash_sale_id, fl.flash_price, fl.flash_ends_at
    FROM dbo.wishlists w
    JOIN dbo.products p ON p.id = w.product_id
    ${flashApply()}
    JOIN dbo.product_variants v ON v.id = w.variant_id AND v.product_id = w.product_id
    LEFT JOIN dbo.product_colors pc ON pc.product_id = v.product_id AND pc.color_key = v.color
    WHERE w.user_id = @uid
    ORDER BY w.created_at DESC, w.id DESC;`)).recordset;
  return { items: rows.map(toItem) };
}

async function like(pool, userId, variantId) {
  const tx = new sql.Transaction(pool);
  await tx.begin();
  try {
    const owner = (await new sql.Request(tx).input('vid', sql.Int, variantId)
      .query('SELECT product_id FROM dbo.product_variants WHERE id = @vid;')).recordset[0];
    if (!owner) throw notFound();
    const productId = owner.product_id;
    const product = (await new sql.Request(tx).input('pid', sql.Int, productId).query(`
      SELECT p.id, p.slug, p.is_active,
             (SELECT slug FROM dbo.categories WHERE id = p.category_id) AS category_slug,
             ${SIZE_CONFIGURED_SQL} AS size_configured,
             ${COLOR_CONFIGURED_SQL} AS color_configured
      FROM dbo.products p WITH (UPDLOCK, HOLDLOCK)
      WHERE p.id = @pid;`)).recordset[0];
    const variant = product && (await new sql.Request(tx).input('pid', sql.Int, productId).input('vid', sql.Int, variantId).query(`
      SELECT v.id, v.product_id, v.size, v.color, v.is_base, v.is_active, pc.is_active AS color_active
      FROM dbo.product_variants v WITH (UPDLOCK, HOLDLOCK)
      LEFT JOIN dbo.product_colors pc ON pc.product_id = v.product_id AND pc.color_key = v.color
      WHERE v.id = @vid AND v.product_id = @pid;`)).recordset[0];
    if (!variant || !sellableVariant(product, variant)) throw notFound();
    const result = { product_id: productId, variant_id: variantId, liked: true };
    try {
      await new sql.Request(tx).input('uid', sql.Int, userId).input('pid', sql.Int, productId).input('vid', sql.Int, variantId)
        .query(`INSERT INTO dbo.wishlists (user_id, product_id, variant_id)
          SELECT @uid, @pid, @vid
          WHERE NOT EXISTS (SELECT 1 FROM dbo.wishlists WHERE user_id = @uid AND variant_id = @vid);`);
    } catch (err) {
      if (!DUPLICATE_KEY.includes(err && err.number)) throw err;
      try { await tx.rollback(); } catch (_) { }
      return result;
    }
    await tx.commit();
    return result;
  } catch (err) {
    try { await tx.rollback(); } catch (_) { }
    throw err;
  }
}

async function unlike(pool, userId, variantId) {
  await pool.request().input('uid', sql.Int, userId).input('vid', sql.Int, variantId)
    .query('DELETE FROM dbo.wishlists WHERE user_id = @uid AND variant_id = @vid;');
  return { variant_id: variantId, liked: false };
}

module.exports = { WishlistError, parseVariantId, listIds, list, like, unlike };
