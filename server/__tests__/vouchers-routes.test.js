'use strict';

const { test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');
const { format } = require('node:util');
const realSql = require('mssql');
const shipping = require('./helpers/shipping');
const { DEFAULT_VOUCHER_ROWS } = require('./helpers/vouchers');

process.env.FLASH_HOLD_SECRET = 'v'.repeat(40);
const MIN = 60000;
const NOW = new Date('2026-12-12T10:00:00.000Z');
const clone = x => structuredClone(x);
const rs = (recordset = [], affected = recordset.length) => ({ recordset, recordsets: [recordset], rowsAffected: [affected] });
const TEST20 = {
  id: 50, code: 'TEST20', label: 'Giảm 20%', percent_off: 20, max_discount: null, min_subtotal: 0, audience: 'all',
  min_items: null, max_items: null, usage_limit: null, per_customer_limit: null, is_default: false, is_active: true,
};
let db, actor, clock, voucherReads, usageReads, warnings, segmentReads;

class Transaction {
  async begin() { this.data = clone(db); }
  async commit() { db = this.data; }
  async rollback() { this.data = null; }
}
class Request {
  constructor(tx) { this.tx = tx; this.p = {}; }
  input(name, type, value) { this.p[name] = { type, value }; return this; }
  async query(raw) {
    const q = raw.replace(/\s+/g, ' ').trim();
    const p = Object.fromEntries(Object.entries(this.p).map(([k, v]) => [k, v.value]));
    const inTx = !!(this.tx && this.tx.data);
    const d = inTx ? this.tx.data : db;
    if (q === 'SELECT SYSUTCDATETIME() AS now;') return rs([{ now: clock }]);
    if (q.includes('FROM dbo.vouchers')) {
      voucherReads.push({ q, code: p.code, type: this.p.code.type, inTx, lock: /WITH \(UPDLOCK, HOLDLOCK\)/.test(q) });
      return rs(d.vouchers.filter(v => v.code === p.code).map(v => ({ ...v })));
    }
    if (q.includes('FROM dbo.orders WHERE voucher_id = @id')) {
      usageReads.push({ id: p.id, uid: p.uid, inTx });
      assert.match(q, /status <> 'cancelled'/);
      const live = d.orders.filter(o => o.voucher_id === p.id && o.status !== 'cancelled');
      return rs([{ total: live.length, byUser: p.uid == null ? 0 : live.filter(o => o.user_id === p.uid).length }]);
    }
    if (q === "SELECT COUNT(*) AS c FROM dbo.orders WHERE user_id = @uid AND status = 'completed';") {
      segmentReads.push({ uid: p.uid, inTx, tx: this.tx });
      return rs([{ c: d.orders.filter(o => o.user_id === p.uid && o.status === 'completed').length }]);
    }
    if (q.startsWith("SELECT COUNT(*) AS c FROM dbo.orders WHERE user_id = @uid AND status <> 'cancelled'")) {
      return rs([{ c: d.orders.filter(o => o.user_id === p.uid && o.status !== 'cancelled').length }]);
    }
    const priceOf = pid => {
      const x = d.products.find(y => y.id === pid);
      return { unit_price: x.price, flash_sale_id: null, flash_version_id: null, flash_round_at: null, flash_price: null,
        flash_ends_at: null, hold_flash_price: null };
    };
    if (q.startsWith('SELECT ci.product_id, ci.variant_id, ci.quantity FROM dbo.cart_items')) {
      return rs(d.cart.filter(c => c.user_id === p.uid).map(({ product_id, variant_id, quantity }) => ({ product_id, variant_id, quantity })));
    }
    if (q.startsWith('SELECT ci.product_id, ci.variant_id, ci.quantity,')) {
      return rs(d.cart.filter(c => c.user_id === p.uid).map(c => ({ product_id: c.product_id, variant_id: c.variant_id,
        quantity: c.quantity, ...priceOf(c.product_id) })));
    }
    if (q.startsWith('UPDATE dbo.order_code_counter')) return rs(d.lastCode < p.lastCode ? [{ order_code: ++d.lastCode }] : []);
    if (q.includes('FROM dbo.products p WITH (UPDLOCK, HOLDLOCK)')) {
      const x = d.products.find(y => y.id === p.pid);
      return rs([{ name_vi: x.name_vi, is_active: true, slug: 's' + x.id, category_slug: 'tui-xach', size_configured: 0,
        color_configured: 0, ...priceOf(x.id) }]);
    }
    if (q.includes('FROM dbo.product_variants v WITH (UPDLOCK, HOLDLOCK)')) {
      return rs([{ stock: 99, is_active: true, is_base: true, size: null, color: null, color_label: null, color_active: null }]);
    }
    if (q.startsWith('UPDATE dbo.products SET stock = stock - @qty')) return rs([], 1);
    if (q.startsWith('UPDATE dbo.product_variants SET stock = stock - @qty')) return rs([{ stock_before: 99, stock_after: 99 - p.qty }], 1);
    if (q.startsWith('INSERT INTO dbo.orders')) {
      assert.ok(this.p.voucherId, 'INSERT orders phải truyền @voucherId');
      assert.equal(this.p.voucherId.type, realSql.Int);
      assert.match(q, /VoucherCode, voucher_id, DiscountAmount/);
      assert.match(q, /@vcode, @voucherId, @discount/);
      const o = { id: 100 + d.orders.length, user_id: p.uid, status: 'pending', total_amount: p.total, created_at: NOW.toISOString(),
        VoucherCode: p.vcode, voucher_id: p.voucherId, DiscountAmount: p.discount, PaymentMethod: p.pmethod };
      d.orders.push(o);
      return rs([o]);
    }
    if (q.startsWith('INSERT INTO dbo.order_items')) return rs([], 1);
    if (q.startsWith('INSERT INTO dbo.inventory_movements')) return rs([], 1);
    if (q.startsWith('INSERT INTO dbo.payment_transactions')) return rs([{ id: 1, order_id: p.oid, status: 'pending' }]);
    if (q.startsWith('DELETE FROM dbo.cart_items WHERE user_id = @uid')) { d.cart = d.cart.filter(c => c.user_id !== p.uid); return rs([], 1); }
    if (q.includes('INSERT INTO dbo.jobs')) return rs([{ id: 1 }]);
    if (q.startsWith('INSERT INTO dbo.audit_logs')) return rs([{ id: '1' }]);
    throw new Error('Unexpected SQL: ' + q);
  }
}
require.cache[require.resolve('../db')] = { exports: {
  sql: { ...realSql, Transaction, Request }, getPool: async () => ({ request: () => new Request(null) }),
} };
require.cache[require.resolve('../middleware/auth')] = { exports: {
  verifyFirebaseToken: (req, res, next) => { req.user = actor; next(); },
} };
const limiterOptions = [];
const security = require('../middleware/security');
security.buildUserActionLimiter = opts => { limiterOptions.push(opts); return (req, res, next) => next(); };
const vh = require('../lib/voucher-hold');
const app = express();
app.use(express.json());
app.use('/api/orders', require('../routes/orders'));
app.use('/api/vouchers', require('../routes/vouchers'));
let server, base;
const originalWarn = console.warn;
before(async () => {
  console.warn = (...args) => warnings.push(format(...args));
  server = app.listen(0, '127.0.0.1');
  await new Promise(resolve => server.once('listening', resolve));
  base = 'http://127.0.0.1:' + server.address().port + '/api';
});
after(async () => {
  console.warn = originalWarn;
  await new Promise(resolve => server.close(resolve));
});

const CUSTOMER = { id: 3, email: 'k@example.test', role: 'customer', is_blacklisted: false };
const OTHER = { id: 4, email: 'o@example.test', role: 'customer', is_blacklisted: false };
beforeEach(() => {
  db = {
    lastCode: 1000,
    vouchers: [...DEFAULT_VOUCHER_ROWS.map(r => ({ ...r })), { ...TEST20 }],
    orders: [],
    products: [{ id: 5, name_vi: 'Túi', price: 100000 }, { id: 6, name_vi: 'Ví', price: 50000 }],
    cart: [{ user_id: 3, product_id: 5, variant_id: 50, quantity: 2 }, { user_id: 3, product_id: 6, variant_id: 60, quantity: 1 },
      { user_id: 4, product_id: 5, variant_id: 50, quantity: 1 }],
  };
  actor = CUSTOMER; clock = NOW; voucherReads = []; usageReads = []; warnings = []; segmentReads = [];
});
const call = async (path, body) => {
  const r = await fetch(base + path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body || {}) });
  return { status: r.status, body: await r.json() };
};
const validate = extra => call('/vouchers/validate', { code: 'TEST20', ...extra });
const checkout = extra => call('/orders', { ...shipping, paymentMethod: 'cod', ...extra });
const voucher = code => db.vouchers.find(v => v.code === code);
const pastOrder = (over = {}) => db.orders.push({ id: 900 + db.orders.length, user_id: 3, status: 'pending', voucher_id: 50, ...over });

test('validate hợp lệ trả đủ trường cũ, kèm percentOff, voucherHoldToken và holdExpiresAt sau 10 phút', async () => {
  const r = await validate({ code: ' test20 ', subtotal: 1, discount: 999999 });
  assert.equal(r.status, 200);
  assert.deepEqual({ ...r.body, voucherHoldToken: typeof r.body.voucherHoldToken }, {
    valid: true, code: 'TEST20', label: 'Giảm 20%', percentOff: 20, discountAmount: 50000, subtotal: 250000, total: 200000,
    voucherHoldToken: 'string', holdExpiresAt: new Date(NOW.getTime() + 10 * MIN).toISOString(),
  });
  assert.equal(vh.peekVoucherId(r.body.voucherHoldToken), 50);
  assert.equal(voucherReads.length, 1);
  assert.equal(voucherReads[0].lock, false, 'validate không khoá dòng voucher');
  assert.equal(voucherReads[0].type.type, realSql.VarChar);
  assert.equal(usageReads.length, 0, 'mã không giới hạn lượt thì không đếm');
});

test('validate vẫn đi qua giới hạn 20 lần / phút như cũ', () => {
  assert.deepEqual(limiterOptions[0], { windowMs: 60 * 1000, limit: 20,
    message: 'Bạn thử mã giảm giá quá nhiều lần, vui lòng đợi một phút rồi thử lại' });
});

test('validate không có FLASH_HOLD_SECRET: vẫn hợp lệ, voucherHoldToken và holdExpiresAt là null', async () => {
  const saved = process.env.FLASH_HOLD_SECRET;
  delete process.env.FLASH_HOLD_SECRET;
  try {
    const r = await validate();
    assert.deepEqual([r.body.valid, r.body.voucherHoldToken, r.body.holdExpiresAt], [true, null, null]);
  } finally {
    process.env.FLASH_HOLD_SECRET = saved;
  }
});

test('validate mã không có hoặc sai định dạng -> NOT_FOUND, không đọc giỏ', async () => {
  for (const code of ['KHONGCO', 'ab', '', null]) {
    const r = await validate({ code });
    assert.deepEqual(r.body, { valid: false, reason: 'NOT_FOUND', message: 'Mã giảm giá không hợp lệ' }, String(code));
  }
});

test('validate mã đã ngưng -> INACTIVE', async () => {
  voucher('TEST20').is_active = false;
  const r = await validate();
  assert.equal(r.status, 200);
  assert.deepEqual(r.body, { valid: false, reason: 'INACTIVE', message: 'Mã giảm giá đã ngưng áp dụng' });
});

test('vé hợp lệ khi mã đã ngưng và bị đổi % -> vẫn valid theo điều kiện trong vé, trả lại đúng vé cũ', async () => {
  const first = await validate();
  const token = first.body.voucherHoldToken;
  Object.assign(voucher('TEST20'), { is_active: false, percent_off: 5 });
  clock = new Date(NOW.getTime() + 9 * MIN);
  const r = await validate({ voucherHoldToken: token });
  assert.equal(r.body.valid, true);
  assert.equal(r.body.voucherHoldToken, token, 'không cấp vé mới');
  assert.equal(r.body.holdExpiresAt, first.body.holdExpiresAt, 'không kéo dài hạn vé');
  assert.deepEqual([r.body.percentOff, r.body.discountAmount, r.body.total], [20, 50000, 200000]);
});

test('vé của user khác bị bỏ qua, tính theo DB', async () => {
  actor = OTHER;
  const token = (await validate()).body.voucherHoldToken;
  actor = CUSTOMER;
  voucher('TEST20').is_active = false;
  const r = await validate({ voucherHoldToken: token });
  assert.equal(r.body.reason, 'INACTIVE');
  assert.ok(warnings.some(w => w.includes('UID_MISMATCH')));
});

test('vé hết hạn bị bỏ qua: mã còn bật thì cấp vé mới theo % hiện tại, mã ngưng thì INACTIVE', async () => {
  const token = (await validate()).body.voucherHoldToken;
  voucher('TEST20').percent_off = 10;
  clock = new Date(NOW.getTime() + 10 * MIN);
  const r = await validate({ voucherHoldToken: token });
  assert.deepEqual([r.body.valid, r.body.percentOff, r.body.discountAmount], [true, 10, 25000]);
  assert.notEqual(r.body.voucherHoldToken, token);
  assert.equal(r.body.holdExpiresAt, new Date(clock.getTime() + 10 * MIN).toISOString());
  voucher('TEST20').is_active = false;
  assert.equal((await validate({ voucherHoldToken: token })).body.reason, 'INACTIVE');
  assert.ok(warnings.some(w => w.includes('EXPIRED')));
});

test('vé của mã khác hoặc vé hỏng bị bỏ qua', async () => {
  const token = (await validate()).body.voucherHoldToken;
  voucher('GIAMGIA5').is_active = false;
  assert.equal((await validate({ code: 'GIAMGIA5', voucherHoldToken: token })).body.reason, 'INACTIVE');
  voucher('TEST20').is_active = false;
  for (const bad of [token.slice(0, -2) + 'AA', 12345, 'rac']) {
    assert.equal((await validate({ voucherHoldToken: bad })).body.reason, 'INACTIVE', String(bad));
  }
});

test('validate USAGE_LIMIT: đơn huỷ không tính lượt', async () => {
  voucher('TEST20').usage_limit = 2;
  pastOrder({ user_id: 7 });
  pastOrder({ user_id: 8, status: 'cancelled' });
  assert.equal((await validate()).body.valid, true);
  pastOrder({ user_id: 9, status: 'delivered' });
  const r = await validate();
  assert.deepEqual(r.body, { valid: false, reason: 'USAGE_LIMIT', message: 'Mã giảm giá đã hết lượt sử dụng' });
  assert.deepEqual(usageReads.at(-1), { id: 50, uid: 3, inTx: false });
});

test('validate CUSTOMER_LIMIT theo số đơn của chính khách', async () => {
  voucher('TEST20').per_customer_limit = 1;
  pastOrder({ user_id: 7 });
  pastOrder({ status: 'cancelled' });
  assert.equal((await validate()).body.valid, true);
  pastOrder();
  const r = await validate();
  assert.deepEqual(r.body, { valid: false, reason: 'CUSTOMER_LIMIT', message: 'Bạn đã dùng mã này đủ 1 lần' });
});

test('validate MIN_SUBTOTAL báo số tiền còn thiếu và trả missing', async () => {
  voucher('TEST20').min_subtotal = 300000;
  const r = await validate();
  assert.deepEqual(r.body, { valid: false, reason: 'MIN_SUBTOTAL', message: 'Đơn hàng cần thêm 50.000₫ để áp dụng mã', missing: 50000 });
});

test('validate giữ thông điệp cũ cho TOO_FEW_ITEMS / TOO_MANY_ITEMS / RETURNING_ONLY', async () => {
  voucher('TEST20').min_items = 4;
  assert.equal((await validate()).body.message, 'Mã này chỉ áp dụng cho đơn từ 4 sản phẩm trở lên');
  Object.assign(voucher('TEST20'), { min_items: null, max_items: 2 });
  assert.equal((await validate()).body.message, 'Mã này chỉ áp dụng cho đơn tối đa 2 sản phẩm');
  assert.equal((await validate({ code: 'GIAMGIA5' })).body.message, 'Mã này chỉ dành cho khách đã từng đặt hàng');
});

test('đặt đơn ghi voucher_id; không có mã thì voucher_id NULL', async () => {
  const r = await checkout({ voucherCode: 'test20' });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  assert.equal(r.body.voucherDropped, false);
  assert.deepEqual([db.orders[0].voucher_id, db.orders[0].VoucherCode, db.orders[0].DiscountAmount], [50, 'TEST20', 50000]);
  db.cart.push({ user_id: 3, product_id: 6, variant_id: 60, quantity: 1 });
  const n = await checkout();
  assert.equal(n.status, 201);
  assert.deepEqual([db.orders[1].voucher_id, db.orders[1].VoucherCode, db.orders[1].DiscountAmount], [null, null, 0]);
});

test('đặt đơn đọc voucher bằng findByCode lock: true trong transaction, kể cả khi dùng vé', async () => {
  const token = (await validate()).body.voucherHoldToken;
  voucherReads = [];
  await checkout({ voucherCode: 'TEST20' });
  assert.equal(voucherReads.length, 1);
  assert.deepEqual([voucherReads[0].lock, voucherReads[0].inTx, voucherReads[0].code], [true, true, 'TEST20']);
  assert.match(voucherReads[0].q, /FROM dbo\.vouchers WITH \(UPDLOCK, HOLDLOCK\) WHERE code = @code;$/);
  db.cart.push({ user_id: 3, product_id: 6, variant_id: 60, quantity: 1 });
  voucherReads = [];
  await checkout({ voucherCode: 'TEST20', voucherHoldToken: token });
  assert.deepEqual([voucherReads.length, voucherReads[0].lock, voucherReads[0].inTx], [1, true, true]);
});

test('đặt đơn với vé sau khi admin giảm % và ngưng mã -> tính theo % trong vé', async () => {
  const token = (await validate()).body.voucherHoldToken;
  Object.assign(voucher('TEST20'), { percent_off: 5, is_active: false });
  clock = new Date(NOW.getTime() + 5 * MIN);
  const r = await checkout({ voucherCode: 'TEST20', voucherHoldToken: token });
  assert.equal(r.status, 201);
  assert.equal(r.body.voucherDropped, false);
  assert.deepEqual([db.orders[0].DiscountAmount, db.orders[0].voucher_id], [50000, 50]);
});

test('đặt đơn không kèm vé khi mã đã ngưng -> voucherDropped, log lý do INACTIVE', async () => {
  voucher('TEST20').is_active = false;
  const r = await checkout({ voucherCode: 'TEST20' });
  assert.equal(r.status, 201);
  assert.equal(r.body.voucherDropped, true);
  assert.deepEqual([db.orders[0].voucher_id, db.orders[0].VoucherCode, db.orders[0].DiscountAmount], [null, null, 0]);
  assert.ok(warnings.some(w => w.includes('voucher DROPPED') && w.includes('INACTIVE')));
});

test('đặt đơn với vé hết hạn hoặc của user khác -> tính theo DB', async () => {
  const token = (await validate()).body.voucherHoldToken;
  voucher('TEST20').percent_off = 10;
  clock = new Date(NOW.getTime() + 10 * MIN);
  await checkout({ voucherCode: 'TEST20', voucherHoldToken: token });
  assert.equal(db.orders[0].DiscountAmount, 25000);
  clock = NOW;
  actor = OTHER;
  const otherToken = (await validate()).body.voucherHoldToken;
  actor = CUSTOMER;
  db.cart.push({ user_id: 3, product_id: 6, variant_id: 60, quantity: 1 });
  await checkout({ voucherCode: 'TEST20', voucherHoldToken: otherToken });
  assert.equal(db.orders[1].DiscountAmount, 5000);
});

test('mã bị xoá sau khi lấy vé -> voucherDropped dù vé còn hạn', async () => {
  const token = (await validate()).body.voucherHoldToken;
  db.vouchers = db.vouchers.filter(v => v.code !== 'TEST20');
  const r = await checkout({ voucherCode: 'TEST20', voucherHoldToken: token });
  assert.equal(r.status, 201);
  assert.equal(r.body.voucherDropped, true);
  assert.equal(db.orders[0].voucher_id, null);
  assert.ok(warnings.some(w => w.includes('voucher DROPPED NOT_FOUND')));
  assert.equal((await validate({ voucherHoldToken: token })).body.reason, 'NOT_FOUND');
});

test('đặt đơn đếm lượt trong transaction: hết lượt hoặc đủ lượt của khách -> voucherDropped', async () => {
  voucher('TEST20').usage_limit = 1;
  pastOrder({ user_id: 7 });
  let r = await checkout({ voucherCode: 'TEST20' });
  assert.equal(r.body.voucherDropped, true);
  assert.deepEqual(usageReads.at(-1), { id: 50, uid: 3, inTx: true });
  assert.ok(warnings.some(w => w.includes('voucher DROPPED USAGE_LIMIT')));
  Object.assign(voucher('TEST20'), { usage_limit: null, per_customer_limit: 1 });
  db.orders = [];
  pastOrder();
  db.cart.push({ user_id: 3, product_id: 6, variant_id: 60, quantity: 1 });
  r = await checkout({ voucherCode: 'TEST20' });
  assert.equal(r.body.voucherDropped, true);
  assert.ok(warnings.some(w => w.includes('voucher DROPPED CUSTOMER_LIMIT')));
});

test('vé giữ điều kiện giới hạn lượt: lượt vẫn kiểm lại lúc đặt đơn theo giới hạn trong vé', async () => {
  voucher('TEST20').per_customer_limit = 1;
  const token = (await validate()).body.voucherHoldToken;
  Object.assign(voucher('TEST20'), { per_customer_limit: null });
  pastOrder();
  const r = await checkout({ voucherCode: 'TEST20', voucherHoldToken: token });
  assert.equal(r.body.voucherDropped, true);
  assert.ok(warnings.some(w => w.includes('voucher DROPPED CUSTOMER_LIMIT')));
});

test('3 mã mặc định giữ hành vi cũ khi đặt đơn: khách cũ 3 sản phẩm dùng GIAMGIA5, GIAMGIALANDAU bị bỏ', async () => {
  pastOrder({ voucher_id: null, status: 'delivered' });
  let r = await checkout({ voucherCode: 'GIAMGIA5' });
  assert.deepEqual([r.body.voucherDropped, db.orders.at(-1).DiscountAmount, db.orders.at(-1).voucher_id], [false, 12500, 2]);
  db.cart.push({ user_id: 3, product_id: 6, variant_id: 60, quantity: 1 });
  r = await checkout({ voucherCode: 'GIAMGIALANDAU' });
  assert.equal(r.body.voucherDropped, true);
});

const SEGMENT_NAMES = /walkin|occasional|loyal|vãng lai|không thường xuyên|thân thiết/i;
const SEGMENTED = { ...TEST20, label: 'Ưu đãi riêng' };
function addSegmentVouchers() {
  db.vouchers.push({ ...SEGMENTED, id: 61, code: 'NHOMA10', percent_off: 10, audience: 'walkin' },
    { ...SEGMENTED, id: 62, code: 'NHOMB15', percent_off: 15, audience: 'occasional' },
    { ...SEGMENTED, id: 63, code: 'NHOMC20', percent_off: 20, audience: 'loyal' });
}
const completedOrders = (n, userId = 3) => {
  for (let i = 0; i < n; i++) pastOrder({ user_id: userId, voucher_id: null, status: 'completed' });
};
const OWN = { 0: 'NHOMA10', 2: 'NHOMA10', 3: 'NHOMB15', 7: 'NHOMB15', 8: 'NHOMC20' };

test('validate voucher theo nhóm: chỉ đúng nhóm hợp lệ, ngoài nhóm NOT_ELIGIBLE với thông báo chung, body không có tên nhóm', async () => {
  addSegmentVouchers();
  for (const [count, own] of Object.entries(OWN)) {
    db.orders = [];
    completedOrders(Number(count));
    for (const code of ['NHOMA10', 'NHOMB15', 'NHOMC20']) {
      const r = await validate({ code });
      assert.equal(r.status, 200);
      if (code === own) {
        assert.equal(r.body.valid, true, count + ' ' + code);
        assert.equal(typeof r.body.voucherHoldToken, 'string');
      } else {
        assert.deepEqual(r.body, { valid: false, reason: 'NOT_ELIGIBLE', message: 'Bạn chưa đủ điều kiện dùng mã này' }, count + ' ' + code);
      }
      assert.doesNotMatch(JSON.stringify(r.body), SEGMENT_NAMES);
      if (r.body.voucherHoldToken) {
        assert.doesNotMatch(Buffer.from(r.body.voucherHoldToken.split('.')[0], 'base64url').toString(), SEGMENT_NAMES);
      }
    }
  }
  assert.ok(segmentReads.every(x => x.inTx === false && x.uid === 3));
  assert.ok(warnings.every(w => !SEGMENT_NAMES.test(w)), warnings.join('\n'));
});

test('validate: mã all / new / returning không đọc nhóm khách', async () => {
  addSegmentVouchers();
  for (const code of ['TEST20', 'GIAMGIALANDAU', 'GIAMGIA5']) await validate({ code });
  assert.deepEqual(segmentReads, []);
  await validate({ code: 'NHOMA10' });
  assert.equal(segmentReads.length, 1);
});

test('vé voucher theo nhóm: dùng lại được trong 10 phút dù khách đã đổi nhóm; hết hạn thì kiểm lại', async () => {
  addSegmentVouchers();
  completedOrders(2);
  const first = await validate({ code: 'NHOMA10' });
  assert.equal(first.body.valid, true);
  const token = first.body.voucherHoldToken;
  completedOrders(1);
  clock = new Date(NOW.getTime() + 9 * MIN);
  const reads = segmentReads.length;
  const again = await validate({ code: 'NHOMA10', voucherHoldToken: token });
  assert.deepEqual([again.body.valid, again.body.voucherHoldToken], [true, token]);
  assert.equal(segmentReads.length, reads, 'vé còn hạn không cần đọc nhóm');
  const placed = await checkout({ voucherCode: 'NHOMA10', voucherHoldToken: token });
  assert.deepEqual([placed.status, placed.body.voucherDropped, db.orders.at(-1).DiscountAmount], [201, false, 25000]);
  db.cart.push({ user_id: 3, product_id: 6, variant_id: 60, quantity: 1 });
  clock = new Date(NOW.getTime() + 10 * MIN);
  assert.deepEqual((await validate({ code: 'NHOMA10', voucherHoldToken: token })).body.reason, 'NOT_ELIGIBLE');
  const late = await checkout({ voucherCode: 'NHOMA10', voucherHoldToken: token });
  assert.deepEqual([late.body.voucherDropped, db.orders.at(-1).DiscountAmount], [true, 0]);
  assert.ok(warnings.some(w => w.includes('hold IGNORED EXPIRED')));
});

test('vé voucher theo nhóm của khách khác bị từ chối, kiểm theo nhóm của chính khách', async () => {
  addSegmentVouchers();
  completedOrders(8, 4);
  actor = OTHER;
  const theirs = (await validate({ code: 'NHOMC20' })).body.voucherHoldToken;
  assert.equal(typeof theirs, 'string');
  actor = CUSTOMER;
  const r = await validate({ code: 'NHOMC20', voucherHoldToken: theirs });
  assert.equal(r.body.reason, 'NOT_ELIGIBLE');
  const placed = await checkout({ voucherCode: 'NHOMC20', voucherHoldToken: theirs });
  assert.deepEqual([placed.body.voucherDropped, db.orders.at(-1).DiscountAmount], [true, 0]);
  assert.ok(warnings.some(w => w.includes('UID_MISMATCH')));
});

test('đặt đơn voucher theo nhóm: đúng nhóm được giảm, ngoài nhóm voucherDropped và không giảm; nhóm đọc trong transaction của đơn', async () => {
  addSegmentVouchers();
  completedOrders(3);
  const refill = () => db.cart.push({ user_id: 3, product_id: 5, variant_id: 50, quantity: 2 }, { user_id: 3, product_id: 6, variant_id: 60, quantity: 1 });
  const ok = await checkout({ voucherCode: 'NHOMB15' });
  assert.equal(ok.status, 201, JSON.stringify(ok.body));
  const order = db.orders.at(-1);
  assert.deepEqual([ok.body.voucherDropped, order.voucher_id, order.VoucherCode, order.DiscountAmount], [false, 62, 'NHOMB15', 37500]);
  assert.equal(segmentReads.length, 1);
  assert.equal(segmentReads[0].inTx, true);
  assert.ok(segmentReads[0].tx instanceof Transaction);
  for (const code of ['NHOMA10', 'NHOMC20']) {
    refill();
    const r = await checkout({ voucherCode: code });
    assert.equal(r.status, 201);
    const o = db.orders.at(-1);
    assert.deepEqual([r.body.voucherDropped, o.voucher_id, o.VoucherCode, o.DiscountAmount], [true, null, null, 0], code);
    assert.doesNotMatch(JSON.stringify(r.body), SEGMENT_NAMES);
  }
  assert.ok(segmentReads.every(x => x.inTx));
  assert.ok(warnings.some(w => w.includes('voucher DROPPED NOT_ELIGIBLE')));
  assert.ok(warnings.every(w => !SEGMENT_NAMES.test(w)), warnings.join('\n'));
});
