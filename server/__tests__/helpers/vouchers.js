'use strict';

const base = {
  max_discount: null, min_subtotal: 0, usage_limit: null, per_customer_limit: null, is_default: true, is_active: true,
};
const DEFAULT_VOUCHER_ROWS = Object.freeze([
  { id: 1, code: 'GIAMGIALANDAU', label: 'Ưu đãi khách hàng mới', percent_off: 15, audience: 'new', min_items: null, max_items: null, ...base },
  { id: 2, code: 'GIAMGIA5', label: 'Giảm 5% tổng đơn', percent_off: 5, audience: 'returning', min_items: null, max_items: 5, ...base },
  { id: 3, code: 'GIAMGIA10', label: 'Giảm 10% tổng đơn', percent_off: 10, audience: 'returning', min_items: 6, max_items: null, ...base },
].map(Object.freeze));

function voucherRows(q, p, rows = DEFAULT_VOUCHER_ROWS) {
  if (!q.includes('FROM dbo.vouchers')) return null;
  return rows.filter(r => r.code === p.code).map(r => ({ ...r }));
}

module.exports = { DEFAULT_VOUCHER_ROWS, voucherRows };
