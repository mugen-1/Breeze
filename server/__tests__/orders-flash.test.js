'use strict';

const { test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');
const realSql = require('mssql');
const shipping = require('./helpers/shipping');
const { voucherRows } = require('./helpers/vouchers');

process.env.FLASH_HOLD_SECRET = 's'.repeat(40);
const MIN = 60000;
const NOW = new Date('2026-12-10T12:00:00.000Z');
const ms = n => new Date(NOW.getTime() + n);
const RA = ms(-20 * MIN);
const RE = ms(-5 * MIN);
const IN = ms(-10 * MIN);
const VERSION = { id: 21, flash_sale_id: 7, valid_from: RA, valid_until: null, duration_min: 15, items: { 5: 70000 } };
let db, actor, events, nowCalls, nowSeen, clock = NOW;
const clone = x => structuredClone(x);
const rs = (recordset = [], affected = recordset.length) => ({ recordset, recordsets: [recordset], rowsAffected: [affected] });

function liveRound(d, pid, now) {
  const t = now.getTime();
  for (const v of Object.values(d.versions)) {
    const from = v.valid_from.getTime();
    if (from > t || (v.valid_until && t >= v.valid_until.getTime())) continue;
    const c = (v.duration_min + 60) * MIN, ra = from + Math.floor((t - from) / c) * c, re = ra + v.duration_min * MIN;
    if (t < re && v.items[pid] !== undefined) return { v, ra, re };
  }
  return null;
}
function priceRow(d, pid, holdVid, p) {
  const prod = d.products.find(x => x.id === pid);
  assert.ok(p.now instanceof Date && p.now.getTime() === clock.getTime(), 'giá phải tính theo @now lấy từ SQL');
  nowSeen.push(p.now);
  const live = liveRound(d, pid, p.now);
  const hv = holdVid !== null && holdVid !== undefined ? d.versions[holdVid] : null;
  return { unit_price: live ? live.v.items[pid] : prod.price, flash_sale_id: live ? live.v.flash_sale_id : null,
    flash_version_id: live ? live.v.id : null, flash_round_at: live ? new Date(live.ra) : null,
    flash_price: live ? live.v.items[pid] : null, flash_ends_at: live ? new Date(live.re) : null,
    hold_flash_price: hv && hv.items[pid] !== undefined ? hv.items[pid] : null };
}
const assertPriceSql = q => {
  assert.match(q, /CASE WHEN p\.sale_price IS NOT NULL THEN p\.sale_price ELSE p\.price END/);
  assert.match(q, /fl\.flash_sale_id, fl\.flash_version_id, fl\.flash_round_at, fl\.flash_price, fl\.flash_ends_at, hl\.hold_flash_price/);
  assert.match(q, /WHERE v\.valid_from <= @now AND \(v\.valid_until IS NULL OR @now < v\.valid_until\) AND @now < DATEADD\(MINUTE, v\.duration_min, r\.round_at\)/);
  assert.match(q, /OUTER APPLY \(SELECT hi\.flash_price AS hold_flash_price FROM dbo\.flash_sale_items hi WHERE hi\.version_id = @holdVid AND hi\.product_id = p\.id\) hl/);
  assert.doesNotMatch(q, /SYSUTCDATETIME|holdSid|ends_at FROM dbo\.flash_sales/);
};
class Transaction {
  async begin() { this.data = clone(db); events.push('begin'); }
  async commit() { db = this.data; events.push('commit'); }
  async rollback() { this.data = null; events.push('rollback'); }
}
class Request {
  constructor(tx) { this.tx = tx; this.p = {}; }
  input(name, type, value) { this.p[name] = value; return this; }
  async query(raw) {
    const q = raw.replace(/\s+/g, ' ').trim(), p = this.p;
    const d = this.tx && this.tx.data ? this.tx.data : db;
    if (q === 'SELECT SYSUTCDATETIME() AS now;') { nowCalls++; return rs([{ now: clock }]); }
    const vouchers = voucherRows(q, p);
    if (vouchers) return rs(vouchers);
    if (q.startsWith('INSERT INTO dbo.audit_logs')) {
      d.audit.push({ action: p.action, after: JSON.parse(p.after_json) });
      return rs([{ id: String(d.audit.length) }]);
    }
    if (q.startsWith('SELECT ci.product_id, ci.variant_id, ci.quantity FROM dbo.cart_items')) {
      return rs(d.cart.filter(c => c.user_id === p.uid).map(({ product_id, variant_id, quantity }) => ({ product_id, variant_id, quantity })));
    }
    if (q.startsWith('SELECT ci.product_id, ci.variant_id, ci.quantity, COALESCE(fl.flash_price')) {
      assertPriceSql(q);
      return rs(d.cart.filter(c => c.user_id === p.uid).sort((a, b) => a.product_id - b.product_id)
        .map(c => ({ product_id: c.product_id, variant_id: c.variant_id, quantity: c.quantity, ...priceRow(d, c.product_id, p.holdVid, p) })));
    }
    if (q === 'SELECT id, flash_sale_id, valid_from, valid_until, duration_min FROM dbo.flash_sale_versions WHERE id = @vid;') {
      d.versionReads++;
      const v = d.versions[p.vid];
      return rs(v ? [{ id: v.id, flash_sale_id: v.flash_sale_id, valid_from: v.valid_from, valid_until: v.valid_until,
        duration_min: v.duration_min }] : []);
    }
    if (q.startsWith('UPDATE dbo.order_code_counter')) return rs(d.lastCode < p.lastCode ? [{ order_code: ++d.lastCode }] : []);
    if (q.includes('FROM dbo.products p WITH (UPDLOCK, HOLDLOCK)')) {
      assertPriceSql(q);
      const x = d.products.find(y => y.id === p.pid);
      return rs(x ? [{ name_vi: x.name_vi, is_active: true, slug: 's' + x.id, category_slug: 'tui-xach', size_configured: 0,
        color_configured: 0, ...priceRow(d, x.id, p.holdVid, p) }] : []);
    }
    if (q.includes('FROM dbo.product_variants v WITH (UPDLOCK, HOLDLOCK)')) {
      const v = d.variants.find(y => y.id === p.vid && y.product_id === p.pid);
      return rs(v ? [{ stock: v.stock, is_active: true, is_base: true, size: null, color: null, color_label: null, color_active: null }] : []);
    }
    if (q.startsWith('UPDATE dbo.products SET stock = stock - @qty')) {
      const x = d.products.find(y => y.id === p.pid); x.stock -= p.qty; return rs([], 1);
    }
    if (q.startsWith('UPDATE dbo.product_variants SET stock = stock - @qty')) {
      const v = d.variants.find(y => y.id === p.vid), was = v.stock; v.stock -= p.qty;
      return rs([{ stock_before: was, stock_after: v.stock }], 1);
    }
    if (q.startsWith('INSERT INTO dbo.orders')) {
      const o = { id: 100 + d.orders.length, total_amount: p.total, created_at: '2026-12-10T12:00:00.000Z', status: 'pending',
        VoucherCode: p.vcode, DiscountAmount: p.discount, PaymentMethod: p.pmethod };
      d.orders.push(o);
      return rs([o]);
    }
    if (q.startsWith('INSERT INTO dbo.order_items')) {
      assert.match(q, /line_total, flash_sale_id\) VALUES \(@oid, @pid, @vid, @pname, @size, @color, @uprice, @qty, @ltotal, @fsid\);$/);
      d.items.push({ product_id: p.pid, unit_price: p.uprice, quantity: p.qty, line_total: p.ltotal, flash_sale_id: p.fsid });
      return rs([], 1);
    }
    if (q.startsWith('INSERT INTO dbo.inventory_movements')) { d.movements++; return rs([], 1); }
    if (q.startsWith('INSERT INTO dbo.payment_transactions')) return rs([{ id: 1, order_id: p.oid, status: 'pending' }]);
    if (q.startsWith('DELETE FROM dbo.cart_items WHERE user_id = @uid')) { d.cart = d.cart.filter(c => c.user_id !== p.uid); return rs([], 1); }
    if (q.includes('INSERT INTO dbo.jobs')) return rs([{ id: 1 }]);
    if (q.startsWith('SELECT COUNT(*) AS c FROM dbo.orders WHERE user_id = @uid')) return rs([{ c: d.orders.length }]);
    throw new Error('Unexpected SQL: ' + q);
  }
}
require.cache[require.resolve('../db')] = { exports: {
  sql: { ...realSql, Transaction, Request }, getPool: async () => ({ request: () => new Request(null) }),
} };
require.cache[require.resolve('../middleware/auth')] = { exports: {
  verifyFirebaseToken: (req, res, next) => { req.user = actor; next(); },
} };
const ph = require('../lib/price-hold');
const { priceLines } = require('../lib/cart-pricing');
const app = express();
app.use(express.json());
app.use('/api/orders', require('../routes/orders'));
app.use('/api/checkout', require('../routes/checkout'));
app.use('/api/vouchers', require('../routes/vouchers'));
let server, base;
before(async () => {
  server = app.listen(0, '127.0.0.1');
  await new Promise(resolve => server.once('listening', resolve));
  base = 'http://127.0.0.1:' + server.address().port + '/api';
});
after(async () => { await new Promise(resolve => server.close(resolve)); });

const CUSTOMER = { id: 3, email: 'k@example.test', role: 'customer', is_blacklisted: false };
function reset() {
  db = { audit: [], items: [], orders: [], movements: 0, lastCode: 1000, versionReads: 0, versions: { 21: clone(VERSION) },
    products: [{ id: 5, name_vi: 'Túi', price: 100000, stock: 10 }, { id: 6, name_vi: 'Ví', price: 50000, stock: 10 }],
    variants: [{ id: 50, product_id: 5, stock: 10 }, { id: 60, product_id: 6, stock: 10 }],
    cart: [{ user_id: 3, product_id: 5, variant_id: 50, quantity: 2 }, { user_id: 3, product_id: 6, variant_id: 60, quantity: 1 }] };
  actor = CUSTOMER; events = []; nowCalls = 0; nowSeen = []; clock = NOW;
}
beforeEach(reset);
const call = async (path, body) => {
  const r = await fetch(base + path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body || {}) });
  return { status: r.status, body: await r.json() };
};
const checkout = extra => call('/orders', { ...shipping, paymentMethod: 'cod', ...extra });
const CART = () => db.cart.map(({ product_id, variant_id, quantity }) => ({ product_id, variant_id, quantity }));
const ticket = (over = {}) => ph.issue({ uid: 3, saleId: 7, versionId: 21, roundAt: RA, issuedAt: IN, cartLines: CART(), ...over },
  process.env.FLASH_HOLD_SECRET);
const stockNow = () => db.variants.map(v => v.stock);
const flip = t => t.slice(0, -2) + (t.endsWith('AA') ? 'BB' : 'AA');

test('priceLines: vé hợp lệ -> giá flash của phiên bản trong vé, ends_at = hết vòng trong vé; đang chạy -> giá @now; còn lại giá thường', () => {
  const rows = [
    { product_id: 5, variant_id: 50, quantity: 2, unit_price: 100000, flash_sale_id: null, hold_flash_price: 70000 },
    { product_id: 6, variant_id: 60, quantity: 1, unit_price: 40000, flash_sale_id: 9, flash_price: 40000, flash_ends_at: ms(5) },
    { product_id: 8, variant_id: 80, quantity: 3, unit_price: 30000, flash_sale_id: null, hold_flash_price: null }];
  const hold = { saleId: 7, versionId: 21, roundEndsAt: RE };
  assert.deepEqual(priceLines(rows, hold), { subtotal: 140000 + 40000 + 90000, lines: [
    { product_id: 5, variant_id: 50, quantity: 2, unit_price: 70000, line_total: 140000, flash: { sale_id: 7, flash_price: 70000, ends_at: RE.toISOString() } },
    { product_id: 6, variant_id: 60, quantity: 1, unit_price: 40000, line_total: 40000, flash: { sale_id: 9, flash_price: 40000, ends_at: ms(5).toISOString() } },
    { product_id: 8, variant_id: 80, quantity: 3, unit_price: 30000, line_total: 90000, flash: null }] });
  for (const none of [null, undefined, { saleId: null, versionId: null, roundEndsAt: null }]) {
    assert.equal(priceLines(rows, none).lines[0].unit_price, 100000, 'không có vé hợp lệ -> bỏ qua cột hold');
  }
  assert.deepEqual(priceLines([], hold), { lines: [], subtotal: 0 });
});

test('đặt đơn trong vòng: dòng flash có unit_price = flash_price + flash_sale_id = id chương trình; @now lấy 1 lần; ORDER_PLACE thêm flash', async () => {
  clock = IN;
  const r = await checkout();
  assert.equal(r.status, 201, JSON.stringify(r.body));
  assert.equal(r.body.order.subtotal, 70000 * 2 + 50000);
  assert.deepEqual(db.items.map(i => [i.product_id, i.unit_price, i.line_total, i.flash_sale_id]), [[5, 70000, 140000, 7], [6, 50000, 50000, null]]);
  assert.equal(nowCalls, 1);
  assert.ok(nowSeen.length >= 2 && nowSeen.every(x => x === nowSeen[0]), 'mọi câu giá dùng CÙNG một @now');
  assert.deepEqual(db.audit[0].after.order, { order_code: 1001, total_amount: r.body.order.total_amount, payment_method: 'cod',
    items_count: 2, flash_sale_id: 7, flash_items: 1 });
});

test('đơn thường (ngoài vòng, không vé): flash_sale_id null, ORDER_PLACE giữ đúng 4 trường, không đọc phiên bản', async () => {
  const r = await checkout();
  assert.equal(r.status, 201);
  assert.deepEqual(db.items.map(i => [i.unit_price, i.flash_sale_id]), [[100000, null], [50000, null]]);
  assert.deepEqual(Object.keys(db.audit[0].after.order), ['order_code', 'total_amount', 'payment_method', 'items_count']);
  assert.equal(db.versionReads, 0);
});

test('vé hợp lệ, vòng đã hết (trong 10 phút): vẫn giá flash đọc lại từ phiên bản trong vé', async () => {
  const r = await checkout({ priceHoldToken: ticket() });
  assert.equal(r.status, 201);
  assert.deepEqual(db.items.map(i => [i.unit_price, i.flash_sale_id]), [[70000, 7], [50000, null]]);
  assert.equal(db.audit[0].after.order.flash_sale_id, 7);
  assert.equal(db.versionReads, 1);
});

test('vé không hợp lệ -> giá thường: giỏ đổi, sai uid, quá 10 phút, sai vòng, vid khác chương trình, phiên bản không có, sửa chữ ký, sai kiểu, vé v1', async () => {
  const v1 = () => {
    const crypto = require('node:crypto');
    const part = Buffer.from(JSON.stringify({ v: 1, uid: 3, sid: 7, iat: IN.getTime(), cs: ph.cartSignature(CART()) })).toString('base64url');
    return part + '.' + crypto.createHmac('sha256', process.env.FLASH_HOLD_SECRET).update(part).digest('base64url');
  };
  const cases = [
    ['giỏ đổi', () => { const t = ticket(); db.cart[0].quantity = 3; return t; }],
    ['sai uid', () => ticket({ uid: 4 })],
    ['quá 10 phút', () => { clock = new Date(RE.getTime() + ph.HOLD_MS); return ticket(); }],
    ['sai vòng (ra lệch neo)', () => ticket({ roundAt: new Date(RA.getTime() + MIN) })],
    ['sai vòng (iat ngoài vòng)', () => ticket({ issuedAt: RE })],
    ['vid thuộc chương trình khác', () => ticket({ saleId: 8 })],
    ['phiên bản không tồn tại', () => { db.versions[99] = { ...clone(VERSION), id: 99 }; const t = ticket({ versionId: 99 }); delete db.versions[99]; return t; }],
    ['sửa chữ ký', () => flip(ticket())],
    ['sai kiểu', () => 12345],
    ['vé v1', v1],
  ];
  for (const [name, mk] of cases) {
    reset();
    const token = mk();
    const r = await checkout({ priceHoldToken: token });
    assert.equal(r.status, 201, name);
    assert.equal(db.items[0].unit_price, 100000, name);
    assert.equal(db.items[0].flash_sale_id, null, name);
  }
});

test('PRICE_CHANGED: expectedSubtotal lệch -> 409 kèm giá server, rollback cả mã đơn; 0 audit, 0 trừ kho, giỏ còn', async () => {
  clock = IN;
  const r = await checkout({ expectedSubtotal: 250000 });
  assert.deepEqual(r, { status: 409, body: { status: 'error', error: 'PRICE_CHANGED',
    message: 'Giá sản phẩm đã thay đổi, vui lòng kiểm tra lại đơn hàng', subtotal: 190000, items: [
      { product_id: 5, variant_id: 50, quantity: 2, unit_price: 70000, line_total: 140000,
        flash: { sale_id: 7, flash_price: 70000, ends_at: RE.toISOString() } },
      { product_id: 6, variant_id: 60, quantity: 1, unit_price: 50000, line_total: 50000, flash: null }] } });
  assert.deepEqual([db.lastCode, db.audit.length, db.orders.length, db.items.length, db.movements, db.cart.length, stockNow()],
    [1000, 0, 0, 0, 0, 2, [10, 10]]);
  assert.equal(events.at(-1), 'rollback');
  const ok = await checkout({ expectedSubtotal: 190000 });
  assert.equal(ok.status, 201);
  assert.equal(db.lastCode, 1001);
});

test('expectedSubtotal sai kiểu -> 400 trước transaction; null / không gửi -> như cũ', async () => {
  for (const bad of ['190000', 1.5, -1, true, {}, [190000], 2 ** 53]) {
    const r = await checkout({ expectedSubtotal: bad });
    assert.deepEqual([r.status, r.body.message], [400, 'expectedSubtotal phải là số nguyên không âm'], JSON.stringify(bad));
  }
  assert.deepEqual(events, []);
  assert.equal((await checkout({ expectedSubtotal: null })).status, 201);
});

test('price-hold trong vòng: vé v2 gắn đúng vòng (vid, ra), hold_until = hết vòng + 10 phút, items + subtotal', async () => {
  clock = IN;
  const r = await call('/checkout/price-hold');
  assert.equal(r.status, 200);
  assert.deepEqual([r.body.hold_until, r.body.subtotal], [new Date(RE.getTime() + ph.HOLD_MS).toISOString(), 190000]);
  assert.deepEqual(r.body.items.map(i => [i.product_id, i.quantity, i.unit_price, i.line_total, i.flash && i.flash.sale_id]),
    [[5, 2, 70000, 140000, 7], [6, 1, 50000, 50000, null]]);
  const p = JSON.parse(Buffer.from(r.body.token.split('.')[0], 'base64url').toString());
  assert.deepEqual([p.v, p.uid, p.sid, p.vid, p.ra, p.iat], [2, 3, 7, 21, RA.getTime(), IN.getTime()]);
  const { items, ...version } = VERSION;
  assert.ok(items);
  assert.deepEqual(ph.verify(r.body.token, { uid: 3, now: NOW, cartLines: CART(), version }, process.env.FLASH_HOLD_SECRET),
    { ok: true, saleId: 7, versionId: 21, roundEndsAt: RE });
  assert.equal(nowCalls, 1);
});

test('price-hold: ngoài vòng -> token null; thiếu secret -> token null nhưng vẫn trả giá; giỏ rỗng', async (t) => {
  let r = await call('/checkout/price-hold');
  assert.deepEqual([r.body.token, r.body.hold_until, r.body.subtotal], [null, null, 250000]);
  clock = IN;
  const saved = process.env.FLASH_HOLD_SECRET;
  t.mock.method(console, 'warn', () => {});
  process.env.FLASH_HOLD_SECRET = 'ngắn';
  try {
    r = await call('/checkout/price-hold');
    assert.deepEqual([r.body.token, r.body.hold_until, r.body.subtotal], [null, null, 190000]);
  } finally { process.env.FLASH_HOLD_SECRET = saved; }
  db.cart = [];
  r = await call('/checkout/price-hold');
  assert.deepEqual(r.body, { token: null, hold_until: null, items: [], subtotal: 0 });
});

test('vé lấy từ price-hold trong vòng dùng được khi đặt đơn sau hết vòng; vòng kế tiếp cùng phiên bản không nhận vé cũ', async () => {
  clock = IN;
  const hold = (await call('/checkout/price-hold')).body;
  clock = NOW;
  const r = await checkout({ priceHoldToken: hold.token, expectedSubtotal: hold.subtotal });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  assert.deepEqual(db.items.map(i => [i.unit_price, i.flash_sale_id]), [[70000, 7], [50000, null]]);
  reset();
  clock = IN;
  const old = (await call('/checkout/price-hold')).body;
  clock = new Date(RA.getTime() + 75 * MIN + MIN);
  const n = await checkout({ priceHoldToken: old.token });
  assert.equal(n.status, 201);
  assert.deepEqual(db.items.map(i => [i.unit_price, i.flash_sale_id]), [[70000, 7], [50000, null]], 'vòng kế tiếp: giá theo @now');
  reset();
  clock = IN;
  const late = (await call('/checkout/price-hold')).body;
  db.versions[21].valid_until = NOW;
  clock = new Date(RE.getTime() + ph.HOLD_MS);
  const e = await checkout({ priceHoldToken: late.token });
  assert.deepEqual(db.items.map(i => [i.unit_price, i.flash_sale_id]), [[100000, null], [50000, null]], 'hết hạn 10 phút: giá thường');
  assert.equal(e.status, 201);
});

const validate = token => call('/vouchers/validate', { code: 'GIAMGIALANDAU', subtotal: 1, discount: 999999,
  ...(token === undefined ? {} : { priceHoldToken: token }) });

test('voucher validate: trong vòng -> subtotal theo giá flash; có vé sau hết vòng -> vẫn giá flash; không vé / vé hỏng -> giá thường', async () => {
  clock = IN;
  let r = await validate();
  assert.deepEqual([r.status, r.body.valid, r.body.subtotal, r.body.discountAmount, r.body.total], [200, true, 190000, 28500, 161500]);
  const hold = (await call('/checkout/price-hold')).body;
  clock = NOW;
  r = await validate(hold.token);
  assert.deepEqual([r.body.valid, r.body.subtotal, r.body.total], [true, 190000, 161500], 'vé hợp lệ sau hết vòng');
  r = await validate();
  assert.deepEqual([r.body.subtotal, r.body.total], [250000, 212500], 'không vé');
  r = await validate(flip(hold.token));
  assert.equal(r.body.subtotal, 250000, 'vé hỏng');
  r = await validate(12345);
  assert.equal(r.body.subtotal, 250000, 'vé sai kiểu');
});

test('voucher validate dùng chung luật giá với đặt đơn: subtotal voucher = subtotal đơn đặt ngay sau đó (cùng vé)', async () => {
  clock = IN;
  const hold = (await call('/checkout/price-hold')).body;
  clock = NOW;
  const v = await validate(hold.token);
  const o = await checkout({ priceHoldToken: hold.token, voucherCode: 'GIAMGIALANDAU', expectedSubtotal: v.body.subtotal });
  assert.equal(o.status, 201, JSON.stringify(o.body));
  assert.deepEqual([o.body.order.subtotal, o.body.order.discount_amount], [v.body.subtotal, v.body.discountAmount]);
});
