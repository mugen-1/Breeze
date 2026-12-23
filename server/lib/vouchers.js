'use strict';

const { getPool, sql } = require('../db');
const { isSegment } = require('./customer-segments');

const CODE_RE = /^[A-Z0-9]{3,30}$/;
const COLUMNS = 'id, code, label, percent_off, max_discount, min_subtotal, audience, min_items, max_items, '
  + 'usage_limit, per_customer_limit, is_default, is_active';

function normalizeCode(raw) {
  if (raw == null) return '';
  return String(raw).replace(/\s+/g, '').toUpperCase();
}

function isValidCodeFormat(code) {
  return typeof code === 'string' && CODE_RE.test(code);
}

const num = v => (v == null ? null : Number(v));
const bool = v => v === true || v === 1 || v === '1';

function fromRow(row) {
  if (!row) return null;
  return {
    id: Number(row.id),
    code: String(row.code),
    label: String(row.label),
    percentOff: Number(row.percent_off),
    maxDiscount: num(row.max_discount),
    minSubtotal: Number(row.min_subtotal),
    audience: String(row.audience),
    minItems: num(row.min_items),
    maxItems: num(row.max_items),
    usageLimit: num(row.usage_limit),
    perCustomerLimit: num(row.per_customer_limit),
    isDefault: bool(row.is_default),
    isActive: bool(row.is_active),
  };
}

async function requestOf(source) {
  const p = source || (await getPool());
  return typeof p.request === 'function' ? p.request() : new sql.Request(p);
}

async function findByCode(source, raw, { lock = false } = {}) {
  const code = normalizeCode(raw);
  if (!isValidCodeFormat(code)) return null;
  const request = await requestOf(source);
  const hint = lock ? ' WITH (UPDLOCK, HOLDLOCK)' : '';
  const r = await request
    .input('code', sql.VarChar(30), code)
    .query(`SELECT ${COLUMNS} FROM dbo.vouchers${hint} WHERE code = @code;`);
  return fromRow(r.recordset && r.recordset[0]);
}

async function listActive(source) {
  const request = await requestOf(source);
  const r = await request.query(
    `SELECT ${COLUMNS} FROM dbo.vouchers WHERE is_active = 1 ORDER BY is_default DESC, percent_off DESC, id;`);
  return (r.recordset || []).map(fromRow);
}

async function usageCounts(source, voucherId, userId) {
  const request = await requestOf(source);
  const r = await request
    .input('id', sql.Int, voucherId)
    .input('uid', sql.Int, userId == null ? null : userId)
    .query(`SELECT COUNT(*) AS total,
        COALESCE(SUM(CASE WHEN @uid IS NOT NULL AND user_id = @uid THEN 1 ELSE 0 END), 0) AS byUser
      FROM dbo.orders
      WHERE voucher_id = @id AND status <> 'cancelled';`);
  const row = (r.recordset && r.recordset[0]) || {};
  return { total: Number(row.total) || 0, byUser: userId == null ? 0 : Number(row.byUser) || 0 };
}

async function usageCountsByVoucher(source, voucherIds, userId) {
  const counts = new Map(voucherIds.map(id => [id, { total: 0, byUser: 0 }]));
  if (!counts.size) return counts;
  const request = await requestOf(source);
  const r = await request
    .input('ids', sql.NVarChar(sql.MAX), JSON.stringify([...counts.keys()]))
    .input('uid', sql.Int, userId == null ? null : userId)
    .query(`SELECT voucher_id, COUNT(*) AS total,
        COALESCE(SUM(CASE WHEN @uid IS NOT NULL AND user_id = @uid THEN 1 ELSE 0 END), 0) AS byUser
      FROM dbo.orders
      WHERE voucher_id IN (SELECT CAST(value AS INT) FROM OPENJSON(@ids)) AND status <> 'cancelled'
      GROUP BY voucher_id;`);
  for (const row of r.recordset || []) {
    counts.set(Number(row.voucher_id), { total: Number(row.total) || 0, byUser: Number(row.byUser) || 0 });
  }
  return counts;
}

async function isFirstTimeCustomer(userId, source) {
  if (userId == null) return false;
  const request = await requestOf(source);
  const r = await request
    .input('uid', sql.Int, userId)
    .query("SELECT COUNT(*) AS c FROM dbo.orders WHERE user_id = @uid AND status <> 'cancelled';");
  return (r.recordset[0] && r.recordset[0].c) === 0;
}

function needsCustomerHistory(v) {
  return !!v && (v.audience === 'new' || v.audience === 'returning');
}

function needsSegment(v) {
  return !!v && isSegment(v.audience);
}

function needsUsage(v) {
  return !!v && (v.usageLimit != null || v.perCustomerLimit != null);
}

function calcDiscount(v, subtotal) {
  if (!v) return 0;
  const base = Math.max(0, Math.round(Number(subtotal) || 0));
  let discount = Math.round((base * v.percentOff) / 100);
  if (v.maxDiscount != null) discount = Math.min(discount, v.maxDiscount);
  return Math.max(0, Math.min(discount, base));
}

function checkEligibility(v, ctx) {
  if (!v) return { ok: false, reason: 'NOT_FOUND' };
  if (!v.isActive) return { ok: false, reason: 'INACTIVE' };
  const c = ctx || {};
  const subtotal = Math.max(0, Math.round(Number(c.subtotal) || 0));
  const itemCount = Math.max(0, Math.round(Number(c.itemCount) || 0));
  const isFirstTime = !!c.isFirstTime;
  const usedTotal = Math.max(0, Number(c.usedTotal) || 0);
  const usedByUser = Math.max(0, Number(c.usedByUser) || 0);

  if (subtotal <= 0 || itemCount <= 0) return { ok: false, reason: 'EMPTY_CART' };
  if (v.audience === 'new' && !isFirstTime) return { ok: false, reason: 'NOT_FIRST_ORDER' };
  if (v.audience === 'returning' && isFirstTime) return { ok: false, reason: 'RETURNING_ONLY' };
  if (needsSegment(v) && c.segment !== v.audience) return { ok: false, reason: 'NOT_ELIGIBLE' };
  if (v.minItems != null && itemCount < v.minItems) return { ok: false, reason: 'TOO_FEW_ITEMS', limit: v.minItems };
  if (v.maxItems != null && itemCount > v.maxItems) return { ok: false, reason: 'TOO_MANY_ITEMS', limit: v.maxItems };
  if (subtotal < v.minSubtotal) {
    return { ok: false, reason: 'MIN_SUBTOTAL', limit: v.minSubtotal, missing: v.minSubtotal - subtotal };
  }
  if (v.usageLimit != null && usedTotal >= v.usageLimit) return { ok: false, reason: 'USAGE_LIMIT' };
  if (v.perCustomerLimit != null && usedByUser >= v.perCustomerLimit) {
    return { ok: false, reason: 'CUSTOMER_LIMIT', limit: v.perCustomerLimit };
  }
  return { ok: true };
}

module.exports = {
  normalizeCode,
  isValidCodeFormat,
  fromRow,
  findByCode,
  listActive,
  usageCounts,
  usageCountsByVoucher,
  isFirstTimeCustomer,
  needsCustomerHistory,
  needsSegment,
  needsUsage,
  calcDiscount,
  checkEligibility,
};
