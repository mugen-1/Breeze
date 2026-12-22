'use strict';
const { sellableVariant, SIZE_CONFIGURED_SQL, COLOR_CONFIGURED_SQL } = require('./size-variants');

const LIMIT = 50;

const DEMAND_SQL = `
  WITH liked AS (
    SELECT w.variant_id, COUNT(*) AS likes, MIN(w.created_at) AS first_liked_at
    FROM dbo.wishlists w
    JOIN dbo.users u ON u.id = w.user_id
    WHERE u.role = 'customer'
    GROUP BY w.variant_id
  )
  SELECT l.variant_id, l.likes, l.first_liked_at,
         v.product_id, v.size, v.color, v.is_base, v.is_active, v.stock,
         pc.is_active AS color_active, pc.label AS color_label,
         p.slug, p.name_vi, p.name_en, p.is_active AS product_active,
         c.slug AS category_slug,
         ${SIZE_CONFIGURED_SQL} AS size_configured,
         ${COLOR_CONFIGURED_SQL} AS color_configured
  FROM liked l
  JOIN dbo.product_variants v ON v.id = l.variant_id
  JOIN dbo.products p ON p.id = v.product_id
  JOIN dbo.categories c ON c.id = p.category_id
  LEFT JOIN dbo.product_colors pc ON pc.product_id = v.product_id AND pc.color_key = v.color
  WHERE v.stock = 0
  ORDER BY l.likes DESC, l.first_liked_at ASC, l.variant_id ASC;`;

function toTime(value) {
  const t = value instanceof Date ? value.getTime() : new Date(value).getTime();
  return Number.isFinite(t) ? t : Infinity;
}

function compare(a, b) {
  return Number(b.likes) - Number(a.likes) || toTime(a.first_liked_at) - toTime(b.first_liked_at) || a.variant_id - b.variant_id;
}

function sellable(row) {
  const product = {
    is_active: row.product_active, slug: row.slug, category_slug: row.category_slug,
    size_configured: row.size_configured, color_configured: row.color_configured,
  };
  const variant = {
    is_active: row.is_active, is_base: row.is_base, size: row.size, color: row.color, color_active: row.color_active,
  };
  return sellableVariant(product, variant);
}

function toItem(row) {
  return {
    product_id: row.product_id,
    variant_id: row.variant_id,
    name_vi: row.name_vi,
    name_en: row.name_en,
    size: row.size == null ? null : row.size,
    color: row.color == null || row.color_label == null ? null : row.color_label,
    likes: Number(row.likes),
    first_liked_at: row.first_liked_at,
  };
}

function demandItems(rows) {
  return rows
    .filter(row => Number(row.stock) === 0 && Number(row.likes) > 0 && sellable(row))
    .sort(compare)
    .slice(0, LIMIT)
    .map(toItem);
}

async function readDemand(pool) {
  const rows = (await pool.request().query(DEMAND_SQL)).recordset;
  return { items: demandItems(rows) };
}

module.exports = { LIMIT, DEMAND_SQL, demandItems, readDemand };
