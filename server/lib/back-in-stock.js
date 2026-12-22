'use strict';
const { sql } = require('../db');
const { sellableVariant, SIZE_CONFIGURED_SQL, COLOR_CONFIGURED_SQL } = require('./size-variants');
const { createBackInStock } = require('./notifications');

const INT_MAX = 2147483647;

function sortedIds(productIds) {
  if (!Array.isArray(productIds)) throw new TypeError('productIds phải là mảng');
  const ids = [...new Set(productIds)];
  for (const id of ids) {
    if (!Number.isInteger(id) || id < 0 || id > INT_MAX) throw new TypeError('productId không hợp lệ');
  }
  return ids.sort((a, b) => a - b);
}

async function readAvailable(tx, productIds) {
  const products = [];
  for (const productId of sortedIds(productIds)) {
    const product = (await new sql.Request(tx).input('pid', sql.Int, productId).query(`
      SELECT p.id, p.slug, p.is_active,
             (SELECT slug FROM dbo.categories WHERE id = p.category_id) AS category_slug,
             ${SIZE_CONFIGURED_SQL} AS size_configured,
             ${COLOR_CONFIGURED_SQL} AS color_configured
      FROM dbo.products p WITH (UPDLOCK, HOLDLOCK)
      WHERE p.id = @pid;`)).recordset[0];
    if (product) products.push(product);
  }
  const available = new Map();
  for (const product of products) {
    const variants = (await new sql.Request(tx).input('pid', sql.Int, product.id).query(`
      SELECT v.id, v.product_id, v.size, v.color, v.is_base, v.is_active, v.stock,
             pc.is_active AS color_active, pc.label AS color_label
      FROM dbo.product_variants v
      LEFT JOIN dbo.product_colors pc ON pc.product_id = v.product_id AND pc.color_key = v.color
      WHERE v.product_id = @pid
      ORDER BY v.id;`)).recordset;
    for (const variant of variants) {
      if (variant.stock > 0 && sellableVariant(product, variant)) available.set(variant.id, variant);
    }
  }
  return available;
}

async function captureAvailability(tx, productIds) {
  return new Set((await readAvailable(tx, productIds)).keys());
}

async function notifyBackInStock(tx, productIds, before) {
  if (!(before instanceof Set)) throw new TypeError('before phải là Set');
  const now = await readAvailable(tx, productIds);
  const entries = [...now.values()]
    .filter(variant => !before.has(variant.id))
    .sort((a, b) => a.id - b.id)
    .map(variant => ({ variantId: variant.id, productId: variant.product_id, size: variant.size, color: variant.color_label }));
  if (!entries.length) return { created: 0, userIds: [] };
  return createBackInStock(tx, entries);
}

module.exports = { captureAvailability, notifyBackInStock };
