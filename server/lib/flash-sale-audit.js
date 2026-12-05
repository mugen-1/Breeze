'use strict';

const SALE_FIELDS = Object.freeze(['name', 'starts_at', 'duration_min']);
const ITEM_FIELDS = Object.freeze(['product_id', 'flash_price']);
const STOP_STATUSES = Object.freeze(['stopping', 'stopped']);

const iso = v => (v === null || v === undefined ? null : new Date(v).toISOString());
const orNull = v => (v === undefined ? null : v);

function saleFields(sale) {
  const s = sale || {};
  return { name: orNull(s.name), starts_at: iso(s.starts_at), duration_min: orNull(s.duration_min) };
}
const sortedItems = items => (items || []).map(it => Object.fromEntries(ITEM_FIELDS.map(f => [f, orNull(it[f])])))
  .sort((a, b) => a.product_id - b.product_id);
const shape = (sale, items) => ({ flash_sale: saleFields(sale), items: sortedItems(items) });

function createSnapshot(sale, items) {
  return { before: null, after: shape(sale, items) };
}

function updateSnapshot(beforeSale, beforeItems, afterSale, afterItems, effectiveFrom) {
  const before = shape(beforeSale, beforeItems);
  const after = shape(afterSale, afterItems);
  if (JSON.stringify(before) === JSON.stringify(after)) return { before, after };
  return { before, after: { ...after, effective_from: iso(effectiveFrom) } };
}

function stopSnapshot(beforeStatus, afterStatus, stoppedAt) {
  if (!STOP_STATUSES.includes(afterStatus)) throw new Error('flash-sale-audit: trạng thái sau khi ngưng không hợp lệ: ' + afterStatus);
  return { before: { flash_sale: { status: beforeStatus } },
    after: { flash_sale: { status: afterStatus, stopped_at: iso(stoppedAt) } } };
}

module.exports = { SALE_FIELDS, ITEM_FIELDS, STOP_STATUSES, createSnapshot, updateSnapshot, stopSnapshot };
