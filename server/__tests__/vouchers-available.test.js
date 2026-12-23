'use strict';

const { test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');
const realSql = require('mssql');
const { DEFAULT_VOUCHER_ROWS } = require('./helpers/vouchers');

process.env.FLASH_HOLD_SECRET = 'v'.repeat(40);
const NOW = new Date('2026-12-13T10:00:00.000Z');
const FIELDS = ['audience', 'code', 'eligible', 'estimatedDiscount', 'label', 'maxDiscount', 'maxItems', 'minItems',
  'missing', 'percentOff', 'reason'];
const rs = recordset => ({ recordset, recordsets: [recordset], rowsAffected: [recordset.length] });
const row = (id, code, over = {}) => ({
  id, code, label: 'Mã ' + code, percent_off: 10, max_discount: null, min_subtotal: 0, audience: 'all',
  min_items: null, max_items: null, usage_limit: null, per_customer_limit: null, is_default: false, is_active: true, ...over,
});
let db, queries, priceTokens, failSql;

class Request {
  constructor() { this.p = {}; }
  input(name, type, value) { this.p[name] = value === undefined ? type : value; return this; }
  async query(raw) {
    const q = raw.replace(/\s+/g, ' ').trim(), p = this.p;
    queries.push(q);
    if (failSql) throw new Error('mất kết nối');
    if (q === 'SELECT SYSUTCDATETIME() AS now;') return rs([{ now: NOW }]);
    if (q.includes('FROM dbo.vouchers WHERE is_active = 1')) return rs(db.vouchers.filter(v => v.is_active).map(v => ({ ...v })));
    if (q.includes('FROM dbo.vouchers WHERE code = @code')) return rs(db.vouchers.filter(v => v.code === p.code).map(v => ({ ...v })));
    if (q.startsWith('SELECT voucher_id, COUNT(*) AS total')) {
      assert.match(q, /status <> 'cancelled' GROUP BY voucher_id;$/);
      return rs(JSON.parse(p.ids).map(id => {
        const live = db.orders.filter(o => o.voucher_id === id && o.status !== 'cancelled');
        return { voucher_id: id, total: live.length, byUser: live.filter(o => o.user_id === p.uid).length };
      }).filter(r => r.total));
    }
    if (q === "SELECT COUNT(*) AS c FROM dbo.orders WHERE user_id = @uid AND status = 'completed';") {
      return rs([{ c: db.orders.filter(o => o.user_id === p.uid && o.status === 'completed').length }]);
    }
    if (q.startsWith('SELECT COUNT(*) AS c FROM dbo.orders WHERE user_id = @uid')) {
      return rs([{ c: db.orders.filter(o => o.user_id === p.uid && o.status !== 'cancelled').length }]);
    }
    if (q.startsWith('SELECT ci.product_id, ci.variant_id, ci.quantity,')) {
      return rs(db.cart.filter(c => c.user_id === p.uid).map(c => ({ product_id: c.product_id, variant_id: 1, quantity: c.quantity,
        unit_price: c.price, flash_sale_id: null, flash_version_id: null, flash_round_at: null, flash_price: null,
        flash_ends_at: null, hold_flash_price: null })));
    }
    throw new Error('Unexpected SQL: ' + q);
  }
}
require.cache[require.resolve('../db')] = { exports: { sql: { ...realSql, Request }, getPool: async () => ({ request: () => new Request() }) } };
require.cache[require.resolve('../middleware/auth')] = { exports: {
  verifyFirebaseToken: (req, res, next) => {
    const id = Number(req.headers['x-test-user']);
    if (!id) return res.status(401).json({ status: 'error' });
    req.user = { id, role: 'customer' };
    return next();
  },
} };
const ph = require('../lib/price-hold');
const realPeek = ph.peekVersionId;
ph.peekVersionId = token => { priceTokens.push(token); return realPeek(token); };
const app = express();
app.use(express.json());
app.use('/api/vouchers', require('../routes/vouchers'));
let server, base;
before(async () => {
  server = app.listen(0, '127.0.0.1');
  await new Promise(resolve => server.once('listening', resolve));
  base = 'http://127.0.0.1:' + server.address().port + '/api/vouchers';
});
after(() => new Promise(resolve => server.close(resolve)));

let uid = 100;
beforeEach(() => {
  uid += 1;
  queries = []; priceTokens = []; failSql = false;
  db = { vouchers: [row(50, 'TEST20', { percent_off: 20 })], orders: [], cart: [] };
  cart(3);
});
function cart(quantity, price = 100000) { db.cart = quantity ? [{ user_id: uid, product_id: 5, quantity, price }] : []; }
const past = (over = {}) => db.orders.push({ user_id: uid, voucher_id: null, status: 'delivered', ...over });
const request = async (path, init = {}) => {
  const r = await fetch(base + path, { ...init, headers: { 'x-test-user': String(uid), 'Content-Type': 'application/json', ...init.headers } });
  return { status: r.status, headers: r.headers, body: await r.json() };
};
const list = async headers => {
  const r = await request('/available', { headers });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  return r.body.vouchers;
};
const only = async over => {
  db.vouchers = [row(50, 'TEST20', { percent_off: 20, ...over })];
  const [v] = await list();
  return [v.eligible, v.reason, v.missing, v.estimatedDiscount];
};

test('chưa đăng nhập -> 401, không đọc DB', async () => {
  const r = await fetch(base + '/available');
  assert.equal(r.status, 401);
  assert.deepEqual(queries, []);
});

test('mã đủ điều kiện: trả đủ trường, không lộ trường nội bộ, không cấp vé, không lưu cache', async () => {
  Object.assign(db.vouchers[0], { max_discount: 50000, min_items: 2, max_items: 5, usage_limit: 9, per_customer_limit: 2, created_by: 1 });
  const r = await request('/available');
  assert.deepEqual(r.body, { vouchers: [{
    code: 'TEST20', label: 'Mã TEST20', percentOff: 20, maxDiscount: 50000, minItems: 2, maxItems: 5, audience: 'all',
    eligible: true, reason: null, missing: null, estimatedDiscount: 50000,
  }] });
  assert.deepEqual(Object.keys(r.body.vouchers[0]).sort(), FIELDS);
  assert.equal(r.headers.get('cache-control'), 'no-store');
  assert.doesNotMatch(JSON.stringify(r.body), /token|usage|created|is_default|"id"/i);
});

test('chỉ trả mã đang áp dụng; mã ngưng hoặc đã xoá không xuất hiện', async () => {
  db.vouchers.push(row(51, 'NGUNG30', { percent_off: 30, is_active: false }));
  assert.deepEqual((await list()).map(v => v.code), ['TEST20']);
  db.vouchers = [];
  assert.deepEqual(await list(), []);
});

test('khách mới: dùng được mã cho khách mới, mã khách cũ báo RETURNING_ONLY', async () => {
  assert.deepEqual(await only({ audience: 'new' }), [true, null, null, 60000]);
  assert.deepEqual(await only({ audience: 'returning' }), [false, 'RETURNING_ONLY', null, null]);
  past({ status: 'cancelled' });
  assert.deepEqual(await only({ audience: 'new' }), [true, null, null, 60000], 'đơn huỷ không tính là đã mua');
});

test('khách đã mua: mã khách mới báo NOT_FIRST_ORDER, mã khách cũ dùng được', async () => {
  past();
  assert.deepEqual(await only({ audience: 'new' }), [false, 'NOT_FIRST_ORDER', null, null]);
  assert.deepEqual(await only({ audience: 'returning' }), [true, null, null, 60000]);
});

test('thiếu sản phẩm: TOO_FEW_ITEMS kèm số sản phẩm còn thiếu', async () => {
  assert.deepEqual(await only({ min_items: 5 }), [false, 'TOO_FEW_ITEMS', 2, null]);
  assert.deepEqual(await only({ min_items: 3 }), [true, null, null, 60000]);
});

test('quá số sản phẩm: TOO_MANY_ITEMS, missing null', async () => {
  assert.deepEqual(await only({ max_items: 2 }), [false, 'TOO_MANY_ITEMS', null, null]);
  assert.deepEqual(await only({ max_items: 3 }), [true, null, null, 60000]);
});

test('thiếu tiền: MIN_SUBTOTAL kèm số tiền còn thiếu', async () => {
  assert.deepEqual(await only({ min_subtotal: 350000 }), [false, 'MIN_SUBTOTAL', 50000, null]);
});

test('hết tổng lượt: USAGE_LIMIT, đơn huỷ không tính', async () => {
  past({ user_id: 1, voucher_id: 50 });
  past({ user_id: 2, voucher_id: 50, status: 'cancelled' });
  assert.deepEqual(await only({ usage_limit: 2 }), [true, null, null, 60000]);
  past({ user_id: 2, voucher_id: 50 });
  assert.deepEqual(await only({ usage_limit: 2 }), [false, 'USAGE_LIMIT', null, null]);
});

test('hết lượt của khách: CUSTOMER_LIMIT chỉ tính đơn của chính khách', async () => {
  past({ user_id: 1, voucher_id: 50 });
  assert.deepEqual(await only({ per_customer_limit: 1 }), [true, null, null, 60000]);
  past({ voucher_id: 50 });
  assert.deepEqual(await only({ per_customer_limit: 1 }), [false, 'CUSTOMER_LIMIT', null, null]);
});

test('giỏ trống: mọi mã đều EMPTY_CART', async () => {
  cart(0);
  db.vouchers.push(...DEFAULT_VOUCHER_ROWS.map(r => ({ ...r })));
  const vouchers = await list();
  assert.equal(vouchers.length, 4);
  assert.deepEqual([...new Set(vouchers.map(v => [v.eligible, v.reason, v.estimatedDiscount].join()))], ['false,EMPTY_CART,']);
});

test('estimatedDiscount và lý do khớp với validate trên cùng giỏ', async () => {
  db.vouchers = [row(1, 'TRAN15', { percent_off: 15, max_discount: 20000 }), row(2, 'LE7', { percent_off: 7 }), row(3, 'DU9', { min_items: 9 })];
  cart(3, 33333);
  for (const v of await list()) {
    const r = await request('/validate', { method: 'POST', body: JSON.stringify({ code: v.code }) });
    assert.deepEqual([r.body.valid, r.body.valid ? r.body.discountAmount : r.body.reason], [v.eligible, v.eligible ? v.estimatedDiscount : v.reason], v.code);
  }
});

test('sắp xếp: đủ điều kiện trước, % giảm dần, cùng % thì theo mã A-Z', async () => {
  db.vouchers = [
    row(1, 'ZMO', { percent_off: 50, min_items: 9 }), row(2, 'BBB', { percent_off: 10 }), row(3, 'YMO', { percent_off: 5, min_items: 9 }),
    row(4, 'AAA', { percent_off: 10 }), row(5, 'CCC', { percent_off: 30 }), row(6, 'AMO', { percent_off: 50, min_items: 9 }),
    row(7, 'A10', { percent_off: 10 }),
  ];
  assert.deepEqual((await list()).map(v => v.code), ['CCC', 'A10', 'AAA', 'BBB', 'AMO', 'ZMO', 'YMO']);
});

test('không truy vấn theo từng mã: số câu SQL không tăng theo số mã', async () => {
  const many = n => Array.from({ length: n }, (_, i) => row(100 + i, 'MA' + (100 + i), { usage_limit: 5, audience: 'returning' }));
  db.vouchers = many(1);
  await list();
  const one = queries.length;
  queries = [];
  db.vouchers = many(30);
  assert.equal((await list()).length, 30);
  assert.equal(queries.length, one);
  assert.equal(queries.filter(q => q.startsWith('SELECT voucher_id, COUNT(*)')).length, 1);
  assert.equal(queries.filter(q => q.includes('FROM dbo.vouchers')).length, 1);
});

test('chỉ đếm lượt và lịch sử khách khi có mã cần', async () => {
  await list();
  assert.equal(queries.filter(q => q.includes('FROM dbo.orders')).length, 0);
});

test('chỉ đọc: mọi câu SQL đều là SELECT, không khoá dòng', async () => {
  db.vouchers = [row(1, 'ABC', { usage_limit: 1, audience: 'new' })];
  await list();
  assert.ok(queries.length >= 5);
  for (const q of queries) {
    assert.match(q, /^SELECT /);
    assert.doesNotMatch(q, /INSERT|UPDATE |DELETE|UPDLOCK/);
  }
});

test('vé giữ giá gửi qua header X-Price-Hold-Token được chuyển tới phần tính giá giỏ', async () => {
  await list({ 'X-Price-Hold-Token': 'abc.def' });
  assert.ok(priceTokens.includes('abc.def'));
});

test('lỗi DB -> 500 thông điệp chung, không lộ chi tiết', async () => {
  failSql = true;
  const saved = console.error, logged = [];
  console.error = (...a) => logged.push(a.join(' '));
  try {
    const r = await request('/available');
    assert.deepEqual([r.status, r.body], [500, { status: 'error', message: 'Không tải được danh sách mã giảm giá' }]);
  } finally { console.error = saved; }
  assert.equal(logged.length, 1);
});

test('giới hạn riêng 60 lần / phút / người, không chung bộ đếm với validate', async () => {
  const validate = () => request('/validate', { method: 'POST', body: JSON.stringify({ code: 'TEST20' }) });
  for (let i = 0; i < 60; i++) assert.equal((await request('/available')).status, 200, 'lần ' + (i + 1));
  const over = await request('/available');
  assert.deepEqual([over.status, over.body], [429, { status: 'error',
    message: 'Bạn tải danh sách mã giảm giá quá nhiều lần, vui lòng đợi một phút rồi thử lại' }]);
  for (let i = 0; i < 20; i++) assert.equal((await validate()).status, 200, 'validate lần ' + (i + 1));
  assert.equal((await validate()).status, 429);
  uid += 1;
  assert.equal((await request('/available')).status, 200, 'khách khác không bị ảnh hưởng');
  for (let i = 0; i < 21; i++) await validate();
  assert.equal((await request('/available')).status, 200, 'hết lượt validate vẫn tải được danh sách');
});

const SEGMENT_NAMES = /walkin|occasional|loyal|vãng lai|không thường xuyên|thân thiết/i;
const COMPLETED_SQL = "SELECT COUNT(*) AS c FROM dbo.orders WHERE user_id = @uid AND status = 'completed';";
const completed = n => { for (let i = 0; i < n; i++) past({ status: 'completed' }); };
const segmentVouchers = () => [row(61, 'NHOMA10', { percent_off: 10, audience: 'walkin' }),
  row(62, 'NHOMB15', { percent_off: 15, audience: 'occasional' }), row(63, 'NHOMC20', { percent_off: 20, audience: 'loyal' })];

test('voucher theo nhóm: mỗi khách chỉ dùng được mã của đúng nhóm, mã khác vẫn hiện với eligible = false', async () => {
  for (const [count, own] of [[0, 'NHOMA10'], [2, 'NHOMA10'], [3, 'NHOMB15'], [7, 'NHOMB15'], [8, 'NHOMC20']]) {
    uid += 1; cart(3);
    db = { ...db, orders: [], vouchers: segmentVouchers() };
    completed(count);
    const r = await request('/available');
    assert.equal(r.status, 200);
    assert.deepEqual(r.body.vouchers.map(v => [v.code, v.eligible, v.reason]).sort(),
      ['NHOMA10', 'NHOMB15', 'NHOMC20'].map(code => code === own ? [code, true, null] : [code, false, 'NOT_ELIGIBLE']), String(count));
    for (const v of r.body.vouchers) {
      assert.deepEqual(Object.keys(v).sort(), FIELDS);
      assert.equal(v.audience, null);
      assert.equal(v.missing, null);
      assert.equal(v.estimatedDiscount, v.eligible ? Math.round(300000 * v.percentOff / 100) : null);
    }
    assert.doesNotMatch(JSON.stringify(r.body), SEGMENT_NAMES);
  }
});

test('voucher theo nhóm: chỉ đếm đơn completed, đơn ở trạng thái khác không tính', async () => {
  db.vouchers = segmentVouchers();
  completed(2);
  for (const status of ['pending', 'confirmed', 'processing', 'shipping', 'paid', 'shipped', 'cancelled']) past({ status });
  const eligible = (await list()).filter(v => v.eligible).map(v => v.code);
  assert.deepEqual(eligible, ['NHOMA10']);
  db.orders.find(o => o.status === 'shipping').status = 'completed';
  assert.deepEqual((await list()).filter(v => v.eligible).map(v => v.code), ['NHOMB15']);
});

test('voucher theo nhóm: đọc nhóm đúng một lần mỗi request, không có voucher nhóm đang bật thì không đọc', async () => {
  db.vouchers = segmentVouchers();
  await list();
  assert.equal(queries.filter(q => q === COMPLETED_SQL).length, 1);
  queries = [];
  db.vouchers = [row(50, 'TEST20', { percent_off: 20 }), row(51, 'MOI15', { audience: 'new' }), row(52, 'CU10', { audience: 'returning' }),
    row(63, 'NHOMC20', { audience: 'loyal', is_active: false })];
  await list();
  assert.equal(queries.filter(q => q === COMPLETED_SQL).length, 0);
  assert.equal(queries.filter(q => q.includes("status = 'completed'")).length, 0);
});

test('voucher theo nhóm nằm chung với all / new / returning: mã cũ giữ nguyên audience và lý do', async () => {
  db.vouchers = [...segmentVouchers(), row(51, 'MOI15', { percent_off: 15, audience: 'new' }), row(52, 'CU10', { percent_off: 10, audience: 'returning' })];
  const byCode = Object.fromEntries((await list()).map(v => [v.code, [v.audience, v.eligible, v.reason]]));
  assert.deepEqual(byCode, { NHOMA10: [null, true, null], NHOMB15: [null, false, 'NOT_ELIGIBLE'], NHOMC20: [null, false, 'NOT_ELIGIBLE'],
    MOI15: ['new', true, null], CU10: ['returning', false, 'RETURNING_ONLY'] });
});
