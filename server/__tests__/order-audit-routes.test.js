'use strict';

// log đơn hàng phía quản trị qua HTTP: PUT /api/admin/orders/:id/status (kể cả huỷ qua cancelOrder),
// PATCH /shipping-status, DELETE /orders/:id; cộng route khách POST /api/orders/:id/cancel (JSON giữ nguyên, 0 log).
// Router + requireBackOffice/requirePermission + lib/audit.js THẬT; chỉ thay xác thực và SQL (SQL giả có transaction).
const { test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');
const realSql = require('mssql');
const availability = require('./helpers/back-in-stock').createAvailability();
const { EventEmitter } = require('node:events');
const notify = require('./helpers/fake-notifications');
const { hub } = require('../lib/notification-events');

const XSS = '<img src=x onerror=alert(1)>';
let db, actor, events, failAudit, failNotify, onBegin, published, unsubscribe;
const clone = x => structuredClone(x);
const rs = (recordset = [], affected = recordset.length) => ({ recordset, recordsets: [recordset], rowsAffected: [affected] });
class Transaction extends EventEmitter {
  async begin() { if (onBegin) { const fn = onBegin; onBegin = null; fn(db); } this.data = clone(db); events.push('begin'); }
  async commit() { db = this.data; events.push('commit'); this.emit('commit'); }
  async rollback() { this.data = null; events.push('rollback'); this.emit('rollback'); }
}
class Request {
  constructor(tx) { this.tx = tx; this.p = {}; }
  input(name, type, value) { this.p[name] = value; return this; }
  async query(raw) { return handle(raw.replace(/\s+/g, ' ').trim(), this.p, this.tx ? this.tx.data : db, !!this.tx); }
}
const ord = d => d.orders.find(o => o.id === 7);
function handle(q, p, d, inTx) {
  if (!d) throw new Error('SQL sau rollback');
  const available = availability.handle(q, p); if (available) return available;
  if (q.includes('dbo.notifications') && failNotify) throw new Error('thông báo giả lỗi');
  const notified = notify.handle(q, p, { rows: d.notifications });
  if (notified) return notified;
  const o = d.orders.find(x => x.id === p.id);
  if (q.startsWith('INSERT INTO dbo.audit_logs')) {
    assert.ok(inTx, 'audit phải chạy trong transaction');
    if (failAudit) throw new Error('audit giả lỗi');
    d.audit.push({ actor_user_id: p.actor_user_id, actor_email: p.actor_email, actor_role: p.actor_role, action: p.action,
      entity_type: p.entity_type, entity_id: p.entity_id, before_json: p.before_json, after_json: p.after_json,
      before: p.before_json && JSON.parse(p.before_json), after: p.after_json && JSON.parse(p.after_json) });
    return rs([{ id: String(d.audit.length) }]);
  }
  if (q.startsWith('SELECT status, shipping_version, shipping_status FROM dbo.orders')) { // PUT/PATCH: dòng khoá
    assert.match(q, /WITH \(UPDLOCK, HOLDLOCK\)/); assert.ok(inTx);
    return rs(o ? [{ status: o.status, shipping_version: o.shipping_version, shipping_status: o.shipping_status }] : []);
  }
  if (q.startsWith('SELECT id, user_id, status FROM dbo.orders')) { // cancelOrder: dòng khoá
    return rs(o && (p.uid === undefined || o.user_id === p.uid) ? [{ id: o.id, user_id: o.user_id, status: o.status }] : []);
  }
  if (q.startsWith('SELECT id, status FROM dbo.orders')) return rs(o ? [{ id: o.id, status: o.status }] : []); // DELETE: khoá
  if (q.startsWith('SELECT order_code, user_id')) { // DELETE: snapshot (3 SELECT, trả nguyên dòng — route phải tự lọc cột)
    return { recordsets: [o ? [clone(o)] : [], d.items.filter(i => i.order_id === p.id).map(clone),
      d.payments.filter(x => x.order_id === p.id).map(clone)] };
  }
  if (q.startsWith('SELECT product_id, variant_id, quantity FROM dbo.order_items')) {
    return rs(d.items.filter(i => i.order_id === p.id).map(({ product_id, variant_id, quantity }) => ({ product_id, variant_id, quantity })));
  }
  if (q.startsWith('UPDATE dbo.products SET stock = stock + @qty')) { d.products.find(x => x.id === p.pid).stock += p.qty; return rs([], 1); }
  if (q.startsWith('UPDATE dbo.product_variants SET stock = stock + @qty')) {
    const v = d.variants.find(x => x.id === p.vid), was = v.stock; v.stock += p.qty;
    return rs([{ stock_before: was, stock_after: v.stock }], 1);
  }
  if (q.startsWith('INSERT INTO dbo.inventory_movements')) { d.movements.push({ type: p.type, oid: p.oid, delta: p.delta }); return rs([], 1); }
  if (q.startsWith("UPDATE dbo.orders SET status = 'cancelled'")) { // cancelOrder
    if (!o || o.status !== p.current) return rs([]);
    Object.assign(o, { status: 'cancelled', cancel_reason: p.reason, cancelled_at: 'db-time',
      shipping_status: o.shipping_version === 2 ? 'cancelled' : o.shipping_status });
    return rs([{ id: o.id, status: o.status, total_amount: o.total_amount, created_at: o.created_at,
      cancel_reason: o.cancel_reason, cancelled_at: o.cancelled_at, order_code: o.order_code }]);
  }
  if (q.startsWith('UPDATE dbo.orders SET status = @status, shipping_status = @shippingStatus')) {
    if (q.includes('AND status = @current') && o.status !== p.current) return rs([]);
    Object.assign(o, { status: p.status, shipping_status: p.shippingStatus });
    return rs([q.includes('INSERTED.shipping_version')
      ? { id: o.id, order_code: o.order_code, status: o.status, shipping_version: o.shipping_version, shipping_status: o.shipping_status,
        ...(q.includes('INSERTED.created_at') ? { created_at: o.created_at } : {}),
        ...(q.includes('INSERTED.user_id') ? { user_id: o.user_id } : {}) }
      : { id: o.id, status: o.status, total_amount: o.total_amount, created_at: o.created_at, user_id: o.user_id,
        order_code: o.order_code, shipping_status: o.shipping_status }]);
  }
  if (q.startsWith("UPDATE dbo.payment_transactions SET status = 'paid'")) {
    for (const x of d.payments) if (x.order_id === p.oid && x.payment_method === 'cod' && x.status === 'pending') Object.assign(x, { status: 'paid', paid_at: 'now' });
    return rs([], 1);
  }
  if (q.startsWith("UPDATE dbo.payment_transactions SET status = 'cancelled'")) {
    for (const x of d.payments) if (x.order_id === p.oid && x.status === 'pending') x.status = 'cancelled';
    return rs([], 1);
  }
  if (q.startsWith('DELETE FROM dbo.orders')) {
    if (!o) return rs([]);
    d.orders = d.orders.filter(x => x.id !== p.id); d.items = d.items.filter(i => i.order_id !== p.id);
    d.payments = d.payments.filter(x => x.order_id !== p.id); return rs([{ id: p.id }]);
  }
  // Job thống kê theo ngày: lưu trong dữ liệu của transaction (rollback thì mất theo), trả id giả.
  if (q.includes('INSERT INTO dbo.jobs')) { (d.jobs || (d.jobs = [])).push({ type: p.type, payload: JSON.parse(p.payload), dedupe: p.dedupe }); return rs([{ id: d.jobs.length }]); }
  throw new Error('Unexpected SQL: ' + q);
}
require.cache[require.resolve('../db')] = { exports: {
  sql: { ...realSql, Transaction, Request }, getPool: async () => ({ request: () => new Request(null) }),
} };
require.cache[require.resolve('../middleware/auth')] = { exports: {
  verifyFirebaseToken: (req, res, next) => { req.user = actor; next(); },
} };
const app = express();
app.use(express.json());
app.use('/api/admin', require('../routes/admin'));
app.use('/api/orders', require('../routes/orders'));
let server, base;
before(async () => {
  unsubscribe = hub.subscribe(notice => published.push(notice));
  server = app.listen(0, '127.0.0.1');
  await new Promise(resolve => server.once('listening', resolve));
  base = 'http://127.0.0.1:' + server.address().port;
});
after(async () => { unsubscribe(); await new Promise(resolve => server.close(resolve)); });
const ADMIN = { id: 1, email: 'admin@example.test', role: 'admin' };
const STAFF = { id: 2, email: 'staff@example.test', role: 'staff' };
const CUSTOMER = { id: 3, email: 'khach@example.test', role: 'customer', is_blacklisted: false };
const CREATED = '2026-11-16T01:00:00.000Z';
function reset(status = 'pending', shipping = 'pending_pickup', method = 'cod') {
  db = { audit: [], movements: [], notifications: [],
    orders: [{ id: 7, order_code: 1007, user_id: 3, status, total_amount: 105000, currency: 'VND', PaymentMethod: method,
      VoucherCode: null, DiscountAmount: 0, shipping_name: 'Khách', shipping_phone: '0901234567', shipping_address: '12 Test',
      shipping_ward: 'P1', shipping_district: 'Q1', shipping_city: 'HCM', delivery_note: XSS, shipping_method: 'GHN_STANDARD',
      shipping_fee: 5000, shipping_status: shipping, shipping_tracking_code: 'GHN-1007', cancel_reason: null, cancelled_at: null,
      shipping_version: 2, created_at: CREATED }],
    items: [{ id: 1, order_id: 7, product_id: 5, variant_id: 50, product_name: 'Áo ' + XSS, size_snapshot: 'M', color_snapshot: null,
      quantity: 2, unit_price: 50000, line_total: 100000 }],
    payments: [{ id: 9, order_id: 7, transaction_code: 'PAY-1007-001', payment_method: method, amount: 105000, status: 'pending',
      created_at: CREATED, paid_at: null, card_number: '4111111111111111', gateway_token: 'tok_secret' }],
    products: [{ id: 5, stock: 3 }], variants: [{ id: 50, product_id: 5, stock: 3 }] };
}
beforeEach(() => { reset(); actor = ADMIN; events = []; failAudit = false; failNotify = false; onBegin = null; published = []; });
async function call(method, path, body) {
  const r = await fetch(base + path, { method, headers: { 'Content-Type': 'application/json' },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
  return { status: r.status, body: await r.json() };
}
const putStatus = status => call('PUT', '/api/admin/orders/7/status', { status });
const patchShip = s => call('PATCH', '/api/admin/orders/7/shipping-status', { shipping_status: s });
const del = () => call('DELETE', '/api/admin/orders/7');
const quiet = t => t.mock.method(console, 'error', () => {});
const oneRow = (action, who = ADMIN) => {
  assert.equal(db.audit.length, 1, 'đúng 1 dòng log');
  const r = db.audit[0];
  assert.deepEqual([r.actor_user_id, r.actor_role, r.actor_email, r.action, r.entity_type, r.entity_id],
    [who.id, who.role, who.email, action, 'order', '7']);
  return r;
};
const stockNow = () => [db.products[0].stock, db.variants[0].stock];

// ---------------- ORDER_STATUS_CHANGE (thường) ----------------
for (const who of [ADMIN, STAFF]) {
  test(`ORDER_STATUS_CHANGE (${who.role}) pending -> confirmed: JSON như cũ, 1 dòng order{order_code,status,shipping_status}`, async () => {
    actor = who;
    const r = await putStatus('confirmed');
    assert.deepEqual(r, { status: 200, body: { status: 'ok', order: { id: 7, status: 'confirmed',
      allowed_next_statuses: ['processing', 'cancelled'], total_amount: 105000, created_at: CREATED } } });
    const log = oneRow('ORDER_STATUS_CHANGE', who);
    assert.deepEqual([log.before, log.after], [{ order: { order_code: 1007, status: 'pending', shipping_status: 'pending_pickup' } },
      { order: { order_code: 1007, status: 'confirmed', shipping_status: 'pending_pickup' } }]);
  });
}
test('ORDER_STATUS_CHANGE: 400 status sai / 404 / 409 không chuyển được / 409 đặt lại đúng trạng thái -> 0 dòng', async () => {
  assert.equal((await putStatus('flying')).status, 400);
  assert.equal((await call('PUT', '/api/admin/orders/8/status', { status: 'confirmed' })).status, 404);
  assert.equal((await putStatus('completed')).status, 409);
  assert.equal((await putStatus('pending')).status, 409, 'đặt lại đúng trạng thái hiện tại (pending -> pending)');
  reset('confirmed'); assert.equal((await putStatus('confirmed')).status, 409);
  reset('cancelled', 'cancelled'); assert.equal((await putStatus('cancelled')).status, 409, 'huỷ lại đơn đã huỷ');
  actor = CUSTOMER; assert.equal((await putStatus('confirmed')).status, 403);
  assert.equal(db.audit.length, 0);
});
test('ORDER_STATUS_CHANGE: audit() lỗi -> rollback, đơn + thanh toán không đổi, 500 như cũ', async (t) => {
  quiet(t); reset('shipping', 'out_for_delivery'); failAudit = true; const original = clone(db);
  assert.deepEqual(await putStatus('completed'), { status: 500, body: { status: 'error', message: 'Không cập nhật được trạng thái đơn' } });
  assert.deepEqual(db, original);
});
test('ORDER_STATUS_CHANGE: before lấy từ dòng KHOÁ trong tx (request khác vừa đổi pending -> confirmed ngay trước)', async () => {
  onBegin = d => { ord(d).status = 'confirmed'; };
  assert.equal((await putStatus('processing')).status, 200);
  assert.equal(db.audit[0].before.order.status, 'confirmed');
});

// ---------------- ORDER_STATUS_CHANGE (huỷ qua cancelOrder) ----------------
test('admin huỷ đơn: JSON như cũ (không lộ order_code), 1 dòng có cancel_reason + restored, kho cộng lại', async () => {
  const r = await putStatus('cancelled');
  assert.deepEqual(r, { status: 200, body: { status: 'ok', order: { id: 7, status: 'cancelled', total_amount: 105000,
    created_at: CREATED, cancel_reason: null, cancelled_at: 'db-time', allowed_next_statuses: [] } } });
  const log = oneRow('ORDER_STATUS_CHANGE');
  assert.deepEqual([log.before, log.after], [{ order: { order_code: 1007, status: 'pending' } },
    { order: { order_code: 1007, status: 'cancelled', cancel_reason: null }, restored: [{ product_id: 5, variant_id: 50, quantity: 2 }] }]);
  assert.deepEqual(stockNow(), [5, 5]);
});
test('admin huỷ đơn: audit() lỗi -> rollback, đơn / TỒN KHO / thanh toán không đổi, 500 như cũ', async (t) => {
  quiet(t); failAudit = true; const original = clone(db);
  assert.deepEqual(await putStatus('cancelled'), { status: 500, body: { status: 'error', message: 'Không cập nhật được trạng thái đơn' } });
  assert.deepEqual(db, original); assert.deepEqual(stockNow(), [3, 3]);
});
test('admin huỷ đơn: before từ dòng khoá trong cancelOrder (request khác vừa xác nhận đơn)', async () => {
  onBegin = d => { ord(d).status = 'confirmed'; };
  assert.equal((await putStatus('cancelled')).status, 200);
  assert.equal(db.audit[0].before.order.status, 'confirmed');
});
test('khách tự huỷ (POST /api/orders/:id/cancel): JSON giữ nguyên đúng các khoá cũ, KHÔNG có order_code, 1 dòng ORDER_CANCEL_BY_CUSTOMER', async () => {
  actor = CUSTOMER;
  const r = await call('POST', '/api/orders/7/cancel', { reason: 'wrong_item' });
  assert.deepEqual(r, { status: 200, body: { status: 'ok', order: { id: 7, status: 'cancelled', total_amount: 105000,
    created_at: CREATED, cancel_reason: 'Đặt nhầm sản phẩm', cancelled_at: 'db-time', can_cancel: false } } });
  assert.deepEqual(db.audit.map(a => a.action), ['ORDER_CANCEL_BY_CUSTOMER']);
  assert.deepEqual(stockNow(), [5, 5]);
});

// ---------------- ORDER_SHIPPING_CHANGE ----------------
for (const who of [ADMIN, STAFF]) {
  test(`ORDER_SHIPPING_CHANGE (${who.role}) delivered: JSON như cũ, 1 dòng gộp status shipping -> completed`, async () => {
    actor = who; reset('shipping', 'out_for_delivery');
    const r = await patchShip('delivered');
    assert.deepEqual(r, { status: 200, body: { status: 'ok', order: { id: 7, order_code: 1007, status: 'completed', shipping_version: 2,
      shipping_status: 'delivered', allowed_next_statuses: [], allowed_shipping_statuses: [] } } });
    const log = oneRow('ORDER_SHIPPING_CHANGE', who);
    assert.deepEqual([log.before, log.after], [{ order: { order_code: 1007, status: 'shipping', shipping_status: 'out_for_delivery' } },
      { order: { order_code: 1007, status: 'completed', shipping_status: 'delivered' } }]);
    assert.equal(db.payments[0].status, 'paid', 'completeCodPayment vẫn chạy, không có dòng log riêng');
  });
}
test('ORDER_SHIPPING_CHANGE: 400 / 404 / 409 (nhảy bước, lặp lại bước hiện tại) -> 0 dòng; audit lỗi -> 500 như cũ, không đổi', async (t) => {
  reset('processing', 'pending_pickup');
  assert.equal((await patchShip('teleport')).status, 400);
  assert.equal((await call('PATCH', '/api/admin/orders/8/shipping-status', { shipping_status: 'picked_up' })).status, 404);
  assert.equal((await patchShip('delivered')).status, 409);
  reset('shipping', 'picked_up'); assert.equal((await patchShip('picked_up')).status, 409);
  assert.equal(db.audit.length, 0);
  quiet(t); failAudit = true; const original = clone(db);
  assert.deepEqual(await patchShip('in_transit'), { status: 500, body: { status: 'error', message: 'Không cập nhật được vận chuyển' } });
  assert.deepEqual(db, original);
});

// ---------------- ORDER_DELETE ----------------
test('ORDER_DELETE pending (cộng kho): JSON như cũ, 1 dòng snapshot đủ order/items/payments/restored, after null, không thẻ/token', async () => {
  assert.deepEqual(await del(), { status: 200, body: { status: 'ok', deletedId: 7, restoredStock: true } });
  const log = oneRow('ORDER_DELETE');
  assert.equal(log.after_json, null);
  assert.deepEqual(log.before.order, { order_code: 1007, user_id: 3, status: 'pending', total_amount: 105000, currency: 'VND',
    PaymentMethod: 'cod', VoucherCode: null, DiscountAmount: 0, shipping_name: 'Khách', shipping_phone: '0901234567',
    shipping_address: '12 Test', shipping_ward: 'P1', shipping_district: 'Q1', shipping_city: 'HCM', delivery_note: XSS,
    shipping_method: 'GHN_STANDARD', shipping_fee: 5000, shipping_status: 'pending_pickup', shipping_tracking_code: 'GHN-1007',
    cancel_reason: null, created_at: CREATED });
  assert.deepEqual(log.before.items, [{ product_id: 5, variant_id: 50, product_name: 'Áo ' + XSS, size_snapshot: 'M',
    color_snapshot: null, quantity: 2, unit_price: 50000 }]);
  assert.deepEqual(log.before.payments, [{ transaction_code: 'PAY-1007-001', payment_method: 'cod', amount: 105000, status: 'pending', paid_at: null }]);
  assert.deepEqual(log.before.restored, [{ product_id: 5, variant_id: 50, quantity: 2 }]);
  assert.doesNotMatch(log.before_json, /4111|tok_secret|card|token/i);
  assert.ok(log.before_json.includes(XSS));
  assert.deepEqual(stockNow(), [5, 5]); assert.equal(db.orders.length, 0);
});
for (const status of ['completed', 'cancelled']) {
  test(`ORDER_DELETE ${status} (KHÔNG cộng kho): restored [], tồn không đổi, JSON như cũ`, async () => {
    reset(status, status === 'completed' ? 'delivered' : 'cancelled');
    assert.deepEqual(await del(), { status: 200, body: { status: 'ok', deletedId: 7, restoredStock: false } });
    const log = oneRow('ORDER_DELETE');
    assert.deepEqual([log.before.order.status, log.before.restored, log.before.items.length], [status, [], 1]);
    assert.deepEqual(stockNow(), [3, 3]);
  });
}
test('ORDER_DELETE: staff -> 403, khách -> 403, 404 -> 0 dòng, đơn còn', async () => {
  actor = STAFF; const r = await del();
  assert.equal(r.status, 403); assert.equal(r.body.code, 'FORBIDDEN');
  actor = CUSTOMER; assert.equal((await del()).status, 403);
  actor = ADMIN; assert.equal((await call('DELETE', '/api/admin/orders/8')).status, 404);
  assert.equal(db.audit.length, 0); assert.equal(db.orders.length, 1);
});
test('ORDER_DELETE: audit() lỗi -> rollback: đơn/items/thanh toán còn, TỒN KHO không đổi, 500 như cũ', async (t) => {
  quiet(t); failAudit = true; const original = clone(db);
  assert.deepEqual(await del(), { status: 500, body: { status: 'error', message: 'Không xoá được đơn hàng' } });
  assert.deepEqual(db, original); assert.deepEqual(stockNow(), [3, 3]);
});
test('ORDER_DELETE: snapshot từ dòng khoá trong tx (request khác vừa xác nhận đơn ngay trước)', async () => {
  onBegin = d => { ord(d).status = 'confirmed'; };
  assert.equal((await del()).status, 200);
  assert.equal(db.audit[0].before.order.status, 'confirmed');
});

// ---------------- Thống kê tính sẵn: job stats.recompute_day trong cùng transaction ----------------
// Đơn tạo lúc 17:30 UTC = 00:30 ngày hôm sau giờ VN: job phải tính lại NGÀY TẠO đơn theo giờ VN.
const statsJob = day => ({ type: 'stats.recompute_day', payload: { day }, dedupe: 'stats:' + day });
const AFTER_MIDNIGHT_VN = '2026-11-16T17:30:00.000Z';
for (const [name, setup, run] of [
  ['đổi trạng thái', () => {}, () => putStatus('confirmed')],
  ['admin huỷ đơn', () => {}, () => putStatus('cancelled')],
  ['trạng thái giao hàng', () => reset('processing', 'pending_pickup'), () => patchShip('picked_up')],
  ['xoá đơn', () => {}, () => del()],
  ['khách tự huỷ', () => { actor = CUSTOMER; }, () => call('POST', '/api/orders/7/cancel', { reason: 'wrong_item' })],
]) {
  test(`thống kê: ${name} đưa đúng 1 job tính lại ngày tạo đơn (giờ VN) cùng transaction`, async () => {
    setup(); db.orders[0].created_at = AFTER_MIDNIGHT_VN;
    assert.equal((await run()).status, 200);
    assert.deepEqual(db.jobs, [statsJob('2026-11-17')]);
  });
  test(`thống kê: ${name} lỗi audit -> rollback, không còn job`, async t => {
    quiet(t); setup(); failAudit = true;
    assert.equal((await run()).status, 500);
    assert.equal(db.jobs, undefined);
  });
}

const noticeRows = () => notify.summarize(db.notifications);
const status = (orderCode, state) => ({ userId: 3, type: 'order_status', refId: '7', data: { orderCode, status: state } });
test('thông báo: PUT pending -> confirmed tạo đúng 1 order_status cho chủ đơn, publish sau commit', async () => {
  assert.equal((await putStatus('confirmed')).status, 200);
  assert.deepEqual(noticeRows(), [status('1007', 'confirmed')]);
  assert.deepEqual(published, [{ userId: 3 }]);
  assert.deepEqual(events, ['begin', 'commit']);
});
test('thông báo: PUT processing -> shipping kéo theo shipping_status vẫn chỉ 1 thông báo order_status', async () => {
  reset('processing', 'pending_pickup');
  assert.equal((await putStatus('shipping')).status, 200);
  assert.equal(db.orders[0].shipping_status, 'picked_up');
  assert.deepEqual(noticeRows(), [status('1007', 'shipping')]);
  assert.equal(published.length, 1);
});
test('thông báo: PUT shipping -> completed (kéo theo delivered) chỉ 1 thông báo', async () => {
  reset('shipping', 'out_for_delivery');
  assert.equal((await putStatus('completed')).status, 200);
  assert.deepEqual(noticeRows(), [status('1007', 'completed')]);
});
for (const [from, to, shipping] of [['paid', 'processing', 'pending_pickup'], ['shipped', 'completed', 'out_for_delivery'], ['paid', 'cancelled', 'pending_pickup']]) {
  test(`thông báo: đơn cũ '${from}' -> '${to}' qua được bộ kiểm dữ liệu và tạo 1 thông báo`, async () => {
    reset(from, shipping);
    assert.equal((await putStatus(to)).status, 200);
    assert.deepEqual(noticeRows(), [status('1007', to)]);
  });
}
test('thông báo: đơn cũ không có order_code dùng mã đơn làm nhãn như giao diện đang làm', async () => {
  reset('pending', 'pending_pickup'); db.orders[0].order_code = null;
  assert.equal((await putStatus('confirmed')).status, 200);
  assert.deepEqual(noticeRows(), [status('7', 'confirmed')]);
});
test('thông báo: PATCH vận chuyển tạo đúng 1 order_shipping với status kéo theo', async () => {
  reset('processing', 'pending_pickup');
  assert.equal((await patchShip('picked_up')).status, 200);
  assert.deepEqual(noticeRows(), [{ userId: 3, type: 'order_shipping', refId: '7', data: { orderCode: '1007', status: 'shipping', shippingStatus: 'picked_up' } }]);
  assert.deepEqual(published, [{ userId: 3 }]);
  reset('shipping', 'out_for_delivery'); published = [];
  assert.equal((await patchShip('delivered')).status, 200);
  assert.deepEqual(noticeRows(), [{ userId: 3, type: 'order_shipping', refId: '7', data: { orderCode: '1007', status: 'completed', shippingStatus: 'delivered' } }]);
});
test('thông báo: PATCH trên đơn cũ giữ trạng thái shipped vẫn qua được bộ kiểm dữ liệu', async () => {
  reset('shipped', 'picked_up');
  assert.equal((await patchShip('in_transit')).status, 200);
  assert.deepEqual(noticeRows().map(row => row.data), [{ orderCode: '1007', status: 'shipped', shippingStatus: 'in_transit' }]);
});
test('thông báo: chuỗi pending -> confirmed -> processing -> shipping -> completed và 1 đơn huỷ, thông báo khách khác không đổi', async () => {
  const other = { id: '900', user_id: 4, type: 'order_status', ref_id: '55', data: { orderCode: '2000', status: 'confirmed' } };
  db.notifications.push(structuredClone(other));
  for (const next of ['confirmed', 'processing', 'shipping']) assert.equal((await putStatus(next)).status, 200);
  assert.equal((await patchShip('in_transit')).status, 200);
  assert.equal((await patchShip('out_for_delivery')).status, 200);
  assert.equal((await patchShip('delivered')).status, 200);
  const mine = noticeRows().filter(row => row.userId === 3);
  assert.deepEqual(mine.map(row => [row.type, row.data.status, row.data.shippingStatus || null]), [
    ['order_status', 'confirmed', null], ['order_status', 'processing', null], ['order_status', 'shipping', null],
    ['order_shipping', 'shipping', 'in_transit'], ['order_shipping', 'shipping', 'out_for_delivery'], ['order_shipping', 'completed', 'delivered']]);
  reset(); db.notifications.push(structuredClone(other));
  assert.equal((await putStatus('cancelled')).status, 200);
  assert.deepEqual(noticeRows().filter(row => row.userId === 3), [status('1007', 'cancelled')]);
  assert.deepEqual(db.notifications.find(row => row.id === '900'), other);
});
test('thông báo: admin huỷ đơn tạo đúng 1 thông báo, khách tự huỷ không tạo', async () => {
  assert.equal((await putStatus('cancelled')).status, 200);
  assert.deepEqual(noticeRows(), [status('1007', 'cancelled')]);
  reset(); actor = CUSTOMER; published = [];
  assert.equal((await call('POST', '/api/orders/7/cancel', { reason: 'wrong_item' })).status, 200);
  assert.deepEqual(db.notifications, []);
  assert.deepEqual(published, []);
});
test('thông báo: đơn không có chủ (user_id NULL) không lỗi và không tạo thông báo', async () => {
  db.orders[0].user_id = null;
  assert.equal((await putStatus('confirmed')).status, 200);
  assert.equal((await putStatus('processing')).status, 200);
  assert.equal((await patchShip('picked_up')).status, 200);
  assert.deepEqual(db.notifications, []);
  reset(); db.orders[0].user_id = null;
  assert.equal((await putStatus('cancelled')).status, 200);
  assert.deepEqual([db.notifications, published], [[], []]);
});
test('thông báo: lỗi khi ghi thông báo -> rollback toàn bộ, 500 như cũ, không publish', async (t) => {
  quiet(t); failNotify = true; const original = clone(db);
  assert.deepEqual(await putStatus('confirmed'), { status: 500, body: { status: 'error', message: 'Không cập nhật được trạng thái đơn' } });
  assert.deepEqual(db, original);
  reset('processing', 'pending_pickup'); failNotify = true; const shipOriginal = clone(db);
  assert.deepEqual(await patchShip('picked_up'), { status: 500, body: { status: 'error', message: 'Không cập nhật được vận chuyển' } });
  assert.deepEqual(db, shipOriginal);
  reset(); failNotify = true; const cancelOriginal = clone(db);
  assert.deepEqual(await putStatus('cancelled'), { status: 500, body: { status: 'error', message: 'Không cập nhật được trạng thái đơn' } });
  assert.deepEqual(db, cancelOriginal);
  assert.deepEqual(published, []);
});
test('thông báo: audit lỗi thì không còn thông báo nào và không publish', async (t) => {
  quiet(t); failAudit = true;
  assert.equal((await putStatus('confirmed')).status, 500);
  assert.deepEqual([db.notifications, published], [[], []]);
});
test('thông báo: xoá đơn gỡ thông báo order_status + order_shipping của đơn, giữ nguyên của đơn/khách khác, publish đúng chủ', async () => {
  const keep = [{ id: '901', user_id: 3, type: 'order_status', ref_id: '8', data: { orderCode: '1008', status: 'confirmed' } },
    { id: '902', user_id: 4, type: 'order_status', ref_id: '9', data: { orderCode: '1009', status: 'confirmed' } },
    { id: '903', user_id: 3, type: 'review_new', ref_id: '7', data: { productId: 5, rating: 4 } }];
  db.notifications.push({ id: '801', user_id: 3, type: 'order_status', ref_id: '7', data: { orderCode: '1007', status: 'confirmed' } },
    { id: '802', user_id: 3, type: 'order_shipping', ref_id: '7', data: { orderCode: '1007', status: 'shipping', shippingStatus: 'picked_up' } },
    ...structuredClone(keep));
  assert.deepEqual(await del(), { status: 200, body: { status: 'ok', deletedId: 7, restoredStock: true } });
  assert.deepEqual(db.notifications, keep);
  assert.deepEqual(published, [{ userId: 3 }]);
});
test('thông báo: xoá đơn lỗi audit -> thông báo của đơn vẫn còn, không publish', async (t) => {
  quiet(t);
  db.notifications.push({ id: '801', user_id: 3, type: 'order_status', ref_id: '7', data: { orderCode: '1007', status: 'confirmed' } });
  failAudit = true; const original = clone(db);
  assert.equal((await del()).status, 500);
  assert.deepEqual(db, original);
  assert.deepEqual(published, []);
});
test('thông báo: xoá đơn không có thông báo nào vẫn chạy bình thường, không publish', async () => {
  assert.equal((await del()).status, 200);
  assert.deepEqual([db.notifications, published], [[], []]);
});
