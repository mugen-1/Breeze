'use strict';

const VOUCHER_COLUMNS = Object.freeze(['code', 'label', 'percent_off', 'max_discount', 'min_subtotal', 'audience',
  'min_items', 'max_items', 'usage_limit', 'per_customer_limit', 'is_default', 'is_active']);
const BOOLEAN_COLUMNS = new Set(['is_default', 'is_active']);

function voucherColumns(row) {
  const out = {};
  for (const col of VOUCHER_COLUMNS) {
    const v = row[col];
    out[col] = BOOLEAN_COLUMNS.has(col) ? !!v : (v === undefined ? null : v);
  }
  return out;
}
function rowSnapshot(row) {
  return { id: row.id, ...voucherColumns(row) };
}
function createdSnapshot(row, notifiedCustomers) {
  return { ...rowSnapshot(row), notified_customers: notifiedCustomers };
}
function statusChange(wasActive, isActive) {
  return { before: { is_active: !!wasActive }, after: { is_active: !!isActive } };
}

module.exports = { VOUCHER_COLUMNS, voucherColumns, rowSnapshot, createdSnapshot, statusChange };
