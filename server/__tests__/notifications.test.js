'use strict';

const { test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const realSql = require('mssql');
const { setPermissionsForTest } = require('../lib/permissions');
const { ALL_STATUSES } = require('../lib/order-state');
const { STEPS } = require('../lib/shipping-state');
const { hub } = require('../lib/notification-events');
const { createHub } = require('../lib/support-events');
const notifications = require('../lib/notifications');

const { NotificationError, TYPES, visibleTypes, createForUser, createForReviewers, createForCustomers, list, unreadCount,
  markRead, markAllRead, removeForRef, removeForReply } = notifications;

const { notifyVoucherCreated, notifyReviewReplied, removeReviewNotifications, removeReviewReplyNotification } = require('../lib/notification-sources');

const originalRequest = realSql.Request;
let calls, respond, published, unsubscribe;

class FakeRequest {
  constructor(parent) { this.parent = parent; this.params = {}; }
  input(name, type, value) { this.params[name] = value; return this; }
  async query(text) {
    const q = text.replace(/\s+/g, ' ').trim();
    calls.push({ q, p: { ...this.params }, parent: this.parent });
    return respond(q, this.params);
  }
}
class FakeTx extends EventEmitter {}
const fakePool = { request: () => new FakeRequest(fakePool) };

before(() => {
  realSql.Request = FakeRequest;
  unsubscribe = hub.subscribe(notice => published.push(notice));
});
after(() => {
  realSql.Request = originalRequest;
  unsubscribe();
  setPermissionsForTest();
});
beforeEach(() => {
  calls = [];
  published = [];
  respond = () => { throw new Error('unexpected query'); };
  setPermissionsForTest();
});

const VALID = {
  order_status: { orderCode: 'BRZ-0001', status: 'confirmed' },
  order_shipping: { orderCode: 'BRZ-0001', status: 'shipping', shippingStatus: 'in_transit' },
  review_new: { productId: 7, rating: 5 },
  voucher_new: { code: 'SALE50', percentOff: 20, maxDiscount: 100000 },
  back_in_stock: { productId: 0, size: 'M', color: 'Đỏ' },
  review_reply: { productId: 7, replyId: 3 },
};
const inserted = id => () => ({ recordset: [{ id }] });
const forUser = (tx, type, extra = {}) => createForUser(tx, { userId: 4, type, refId: 9, data: VALID[type], ...extra });

test('NotificationError mang status, code, message như ReviewError', () => {
  const error = new NotificationError(404, 'NOTIFICATION_NOT_FOUND', 'không có');
  assert.ok(error instanceof Error);
  assert.deepEqual([error.status, error.code, error.message], [404, 'NOTIFICATION_NOT_FOUND', 'không có']);
});

test('lib/notification-events.js dùng hub riêng, tạo từ createHub của support-events', () => {
  assert.equal(typeof hub.publish, 'function');
  assert.equal(typeof hub.subscribe, 'function');
  const other = createHub();
  assert.notEqual(hub, other);
  const seen = [];
  const off = hub.subscribe(notice => seen.push(notice));
  hub.publish({ userId: 12 });
  off();
  hub.publish({ userId: 13 });
  assert.deepEqual(seen, [{ userId: 12 }]);
  assert.equal(hub.size, 1);
});

test('createForUser: dữ liệu hợp lệ của từng type được ghi bằng tham số, trả { id }', async () => {
  assert.deepEqual([...TYPES], ['order_status', 'order_shipping', 'review_new', 'voucher_new', 'back_in_stock', 'review_reply']);
  for (const type of TYPES) {
    calls = [];
    respond = inserted('15');
    const tx = new FakeTx();
    assert.deepEqual(await forUser(tx, type), { id: '15' });
    assert.equal(calls.length, 1);
    assert.equal(calls[0].parent, tx);
    assert.deepEqual(calls[0].p, { uid: 4, type, ref: '9', data: JSON.stringify(VALID[type]) });
    assert.match(calls[0].q, /^INSERT INTO dbo\.notifications \(user_id, type, ref_id, data\) OUTPUT INSERTED\.id VALUES \(@uid, @type, @ref, @data\);$/);
    assert.doesNotMatch(calls[0].q, /BRZ|confirmed|productId|review_new|SALE50|voucher_new/);
  }
});

test('order_status / order_shipping nhận mọi trạng thái đơn và mọi trạng thái vận chuyển hợp lệ', async () => {
  respond = inserted('1');
  for (const status of ALL_STATUSES) {
    await createForUser(new FakeTx(), { userId: 1, type: 'order_status', refId: 1, data: { orderCode: 'A', status } });
  }
  for (const shippingStatus of [...STEPS, 'cancelled']) {
    await createForUser(new FakeTx(), { userId: 1, type: 'order_shipping', refId: 1,
      data: { orderCode: 'A', status: 'processing', shippingStatus } });
  }
  assert.equal(calls.length, ALL_STATUSES.length + STEPS.length + 1);
});

test('orderCode nhận đúng 1 đến 40 ký tự', async () => {
  respond = inserted('1');
  for (const orderCode of ['A', 'x'.repeat(40), '\u0001'.repeat(40)]) {
    await createForUser(new FakeTx(), { userId: 1, type: 'order_status', refId: 1, data: { orderCode, status: 'pending' } });
  }
  assert.equal(calls.length, 3);
  for (const orderCode of ['', 'x'.repeat(41)]) {
    await assert.rejects(createForUser(new FakeTx(), { userId: 1, type: 'order_status', refId: 1,
      data: { orderCode, status: 'pending' } }), TypeError);
  }
  assert.equal(calls.length, 3);
});

const BAD_DATA = [
  ['order_status', { orderCode: 'A' }],
  ['order_status', { status: 'pending' }],
  ['order_status', {}],
  ['order_status', { orderCode: 'A', status: 'pending', extra: 1 }],
  ['order_status', { orderCode: 'A', status: 'pending', shippingStatus: 'picked_up' }],
  ['order_status', { orderCode: 5, status: 'pending' }],
  ['order_status', { orderCode: null, status: 'pending' }],
  ['order_status', { orderCode: ['A'], status: 'pending' }],
  ['order_status', { orderCode: 'A', status: 'done' }],
  ['order_status', { orderCode: 'A', status: 'PENDING' }],
  ['order_status', { orderCode: 'A', status: 'constructor' }],
  ['order_status', { orderCode: 'A', status: undefined }],
  ['order_status', { orderCode: 'A', status: 1 }],
  ['order_shipping', { orderCode: 'A', status: 'shipping' }],
  ['order_shipping', { orderCode: 'A', shippingStatus: 'picked_up' }],
  ['order_shipping', { orderCode: 'A', status: 'shipping', shippingStatus: 'teleported' }],
  ['order_shipping', { orderCode: 'A', status: 'shipping', shippingStatus: 'Cancelled' }],
  ['order_shipping', { orderCode: 'A', status: 'shipping', shippingStatus: 3 }],
  ['order_shipping', { orderCode: 'A', status: 'nope', shippingStatus: 'cancelled' }],
  ['order_shipping', { orderCode: 'A', status: 'shipping', shippingStatus: 'picked_up', extra: true }],
  ['review_new', { productId: 7 }],
  ['review_new', { rating: 5 }],
  ['review_new', { productId: 7, rating: 5, comment: 'sản phẩm tốt' }],
  ['review_new', { productId: 0, rating: 5 }],
  ['voucher_new', { code: 'SALE50', percentOff: 20 }],
  ['voucher_new', { code: 'SALE50', maxDiscount: null }],
  ['voucher_new', { percentOff: 20, maxDiscount: null }],
  ['voucher_new', { code: 'SALE50', percentOff: 20, maxDiscount: null, label: 'x' }],
  ['voucher_new', { code: 'sale50', percentOff: 20, maxDiscount: null }],
  ['voucher_new', { code: 'AB', percentOff: 20, maxDiscount: null }],
  ['voucher_new', { code: 'A'.repeat(31), percentOff: 20, maxDiscount: null }],
  ['voucher_new', { code: 'SALE-50', percentOff: 20, maxDiscount: null }],
  ['voucher_new', { code: 12345, percentOff: 20, maxDiscount: null }],
  ['voucher_new', { code: 'SALE50', percentOff: 0, maxDiscount: null }],
  ['voucher_new', { code: 'SALE50', percentOff: 51, maxDiscount: null }],
  ['voucher_new', { code: 'SALE50', percentOff: 10.5, maxDiscount: null }],
  ['voucher_new', { code: 'SALE50', percentOff: '20', maxDiscount: null }],
  ['voucher_new', { code: 'SALE50', percentOff: 20, maxDiscount: 0 }],
  ['voucher_new', { code: 'SALE50', percentOff: 20, maxDiscount: '100000' }],
  ['voucher_new', { code: 'SALE50', percentOff: 20, maxDiscount: undefined }],
  ['review_new', { productId: -3, rating: 5 }],
  ['review_new', { productId: 1.5, rating: 5 }],
  ['review_new', { productId: '7', rating: 5 }],
  ['review_new', { productId: NaN, rating: 5 }],
  ['review_new', { productId: Infinity, rating: 5 }],
  ['review_new', { productId: Number.MAX_SAFE_INTEGER + 1, rating: 5 }],
  ['review_new', { productId: 7, rating: 0 }],
  ['review_new', { productId: 7, rating: 6 }],
  ['review_new', { productId: 7, rating: 3.5 }],
  ['review_new', { productId: 7, rating: '5' }],
  ['review_new', { productId: 7, rating: null }],
  ['review_reply', {}],
  ['review_reply', { productId: 7 }],
  ['review_reply', { replyId: 3 }],
  ['review_reply', { productId: 7, replyId: 3, content: 'Cảm ơn' }],
  ['review_reply', { productId: 7, replyId: 3, rating: 5 }],
  ['review_reply', { reviewId: 7, replyId: 3 }],
  ['review_reply', { productId: -1, replyId: 3 }],
  ['review_reply', { productId: 1.5, replyId: 3 }],
  ['review_reply', { productId: '7', replyId: 3 }],
  ['review_reply', { productId: null, replyId: 3 }],
  ['review_reply', { productId: undefined, replyId: 3 }],
  ['review_reply', { productId: 2147483648, replyId: 3 }],
  ['review_reply', { productId: 7, replyId: 0 }],
  ['review_reply', { productId: 7, replyId: -1 }],
  ['review_reply', { productId: 7, replyId: 1.5 }],
  ['review_reply', { productId: 7, replyId: '3' }],
  ['review_reply', { productId: 7, replyId: null }],
  ['review_reply', null],
  ['order_status', null],
  ['order_status', undefined],
  ['order_status', 'confirmed'],
  ['order_status', 7],
  ['order_status', [VALID.order_status]],
  ['order_status', new (class Order { constructor() { this.orderCode = 'A'; this.status = 'pending'; } })()],
  ['order_status', Object.create({ orderCode: 'A', status: 'pending' })],
  ['order_status', { orderCode: 'A', status: 'pending', [Symbol('x')]: 1 }],
  ['promo', { orderCode: 'A', status: 'pending' }],
  ['Order_Status', VALID.order_status],
  ['', VALID.order_status],
  [undefined, VALID.order_status],
  [null, VALID.order_status],
  [['order_status'], VALID.order_status],
];

test('createForUser: key lạ, thiếu key, sai kiểu, sai giá trị, sai type -> TypeError, không ghi, không đăng ký listener', async () => {
  respond = inserted('1');
  for (const [type, data] of BAD_DATA) {
    const tx = new FakeTx();
    await assert.rejects(createForUser(tx, { userId: 4, type, refId: 9, data }), TypeError, JSON.stringify([type, String(data)]));
    assert.equal(tx.listenerCount('commit'), 0);
    assert.equal(tx.listenerCount('rollback'), 0);
  }
  assert.equal(calls.length, 0);
  assert.deepEqual(published, []);
});

test('createForReviewers: dữ liệu sai -> TypeError, không ghi', async () => {
  respond = () => ({ recordset: [{ user_id: 1 }] });
  for (const [type, data] of BAD_DATA.filter(item => item[0] === 'review_new')) {
    await assert.rejects(createForReviewers(new FakeTx(), { refId: 3, data }), TypeError);
  }
  for (const data of [VALID.order_status, VALID.order_shipping, null, undefined, 'x']) {
    await assert.rejects(createForReviewers(new FakeTx(), { refId: 3, data }), TypeError);
  }
  assert.equal(calls.length, 0);
});

test('createForUser: JSON sau kiểm vượt 1000 ký tự bị chặn trước khi ghi', async t => {
  respond = inserted('1');
  const real = JSON.stringify;
  let first = true;
  const stub = t.mock.method(JSON, 'stringify', (...args) => {
    if (first) { first = false; return 'x'.repeat(1001); }
    return real(...args);
  });
  let promise;
  try { promise = forUser(new FakeTx(), 'order_status'); } finally { stub.mock.restore(); }
  await assert.rejects(promise, TypeError);
  assert.equal(calls.length, 0);
  assert.equal(notifications.MAX_DATA_LENGTH, 1000);
  assert.ok(JSON.stringify({ orderCode: '\u0001'.repeat(40), status: 'confirmed' }).length < 1000);
});

test('createForUser: refId và userId sai -> TypeError, không ghi', async () => {
  respond = inserted('1');
  for (const refId of [0, -1, 1.5, '0', '-4', 'abc', '', null, undefined, {}, '9223372036854775808', Number.MAX_SAFE_INTEGER + 1]) {
    await assert.rejects(createForUser(new FakeTx(), { userId: 4, type: 'order_status', refId, data: VALID.order_status }), TypeError);
  }
  for (const userId of [0, -1, 1.5, '4', NaN, {}, 2147483648]) {
    await assert.rejects(createForUser(new FakeTx(), { userId, type: 'order_status', refId: 9, data: VALID.order_status }), TypeError);
  }
  assert.equal(calls.length, 0);
  await createForUser(new FakeTx(), { userId: 4, type: 'order_status', refId: '9223372036854775807', data: VALID.order_status });
  assert.equal(calls[0].p.ref, '9223372036854775807');
});

test('createForUser: userId null hoặc undefined + dữ liệu đúng -> null, không ghi, không đăng ký listener', async () => {
  for (const type of TYPES) {
    for (const userId of [null, undefined]) {
      const tx = new FakeTx();
      assert.equal(await createForUser(tx, { userId, type, refId: 9, data: VALID[type] }), null);
      assert.equal(tx.listenerCount('commit'), 0);
      assert.equal(tx.listenerCount('rollback'), 0);
    }
  }
  assert.equal(calls.length, 0);
  assert.deepEqual(published, []);
});

test('createForUser: userId null hoặc undefined + type hoặc dữ liệu sai -> TypeError, không ghi', async () => {
  respond = inserted('1');
  for (const userId of [null, undefined]) {
    for (const [type, data] of BAD_DATA) {
      const tx = new FakeTx();
      await assert.rejects(createForUser(tx, { userId, type, refId: 9, data }), TypeError, JSON.stringify([type, String(data)]));
      assert.equal(tx.listenerCount('commit'), 0);
      assert.equal(tx.listenerCount('rollback'), 0);
    }
  }
  assert.equal(calls.length, 0);
  assert.deepEqual(published, []);
});

test('createForUser: chỉ publish { userId } sau commit, đúng một lần', async () => {
  respond = inserted('1');
  const tx = new FakeTx();
  await forUser(tx, 'order_status');
  assert.deepEqual(published, []);
  tx.emit('commit');
  assert.deepEqual(published, [{ userId: 4 }]);
  assert.ok(Number.isInteger(published[0].userId));
  assert.deepEqual(Object.keys(published[0]), ['userId']);
  tx.emit('commit');
  assert.equal(published.length, 1);
  assert.equal(tx.listenerCount('commit'), 0);
  assert.equal(tx.listenerCount('rollback'), 0);
});

test('createForUser: rollback gỡ listener, không bao giờ publish, commit muộn cũng không publish', async () => {
  respond = inserted('1');
  const tx = new FakeTx();
  await forUser(tx, 'order_shipping');
  assert.equal(tx.listenerCount('commit'), 1);
  tx.emit('rollback', false);
  assert.equal(tx.listenerCount('commit'), 0);
  assert.equal(tx.listenerCount('rollback'), 0);
  tx.emit('commit');
  assert.deepEqual(published, []);
});

test('createForUser: INSERT lỗi -> ném lại lỗi, không đăng ký listener, không publish', async () => {
  respond = () => { throw new Error('insert failed'); };
  const tx = new FakeTx();
  await assert.rejects(forUser(tx, 'order_status'), /insert failed/);
  assert.equal(tx.listenerCount('commit'), 0);
  tx.emit('commit');
  assert.deepEqual(published, []);
});

test('createForUser: nhiều thông báo trong một tx -> publish từng người sau commit theo thứ tự tạo', async () => {
  respond = inserted('1');
  const tx = new FakeTx();
  await createForUser(tx, { userId: 4, type: 'order_status', refId: 9, data: VALID.order_status });
  await createForUser(tx, { userId: 8, type: 'order_shipping', refId: 9, data: VALID.order_shipping });
  assert.deepEqual(published, []);
  tx.emit('commit');
  assert.deepEqual(published, [{ userId: 4 }, { userId: 8 }]);
  assert.equal(tx.listenerCount('rollback'), 0);
});

test('createForReviewers: INSERT ... SELECT theo role có review:moderate trong ma trận, bỏ user bị blacklist', async () => {
  respond = () => ({ recordset: [{ user_id: 2 }, { user_id: 5 }] });
  const tx = new FakeTx();
  const result = await createForReviewers(tx, { refId: 31, data: VALID.review_new });
  assert.deepEqual(result, { userIds: [2, 5] });
  assert.equal(calls.length, 1);
  assert.equal(calls[0].parent, tx);
  assert.deepEqual(calls[0].p, { type: 'review_new', ref: '31', data: JSON.stringify(VALID.review_new), role0: 'staff', role1: 'admin' });
  assert.match(calls[0].q, /^INSERT INTO dbo\.notifications \(user_id, type, ref_id, data\) OUTPUT INSERTED\.user_id SELECT u\.id, @type, @ref, @data FROM dbo\.users u WHERE u\.role IN \(@role0, @role1\) AND u\.IsBlacklisted = 0;$/);
  assert.doesNotMatch(calls[0].q, /admin|staff|customer|review_new/);
  assert.deepEqual(published, []);
  tx.emit('commit');
  assert.deepEqual(published, [{ userId: 2 }, { userId: 5 }]);
});

test('createForReviewers: danh sách role lấy từ ma trận quyền, không gõ cứng', async () => {
  respond = () => ({ recordset: [{ user_id: 9 }] });
  setPermissionsForTest({ customer: [], staff: ['review:moderate'], admin: ['dashboard:read'] });
  assert.deepEqual(await createForReviewers(new FakeTx(), { refId: 1, data: VALID.review_new }), { userIds: [9] });
  assert.deepEqual([calls[0].p.role0, calls[0].p.role1], ['staff', undefined]);
  assert.match(calls[0].q, /u\.role IN \(@role0\) /);

  calls = [];
  setPermissionsForTest({ customer: [], staff: [], admin: ['review:moderate'] });
  await createForReviewers(new FakeTx(), { refId: 1, data: VALID.review_new });
  assert.deepEqual([calls[0].p.role0, calls[0].p.role1], ['admin', undefined]);
});

test('createForReviewers: không role nào có quyền -> không truy vấn', async () => {
  setPermissionsForTest({ customer: [], staff: [], admin: [] });
  const tx = new FakeTx();
  assert.deepEqual(await createForReviewers(tx, { refId: 1, data: VALID.review_new }), { userIds: [] });
  assert.equal(calls.length, 0);
  assert.equal(tx.listenerCount('commit'), 0);
});

test('createForReviewers: không có người nhận -> không đăng ký listener; rollback -> không publish', async () => {
  respond = () => ({ recordset: [] });
  const none = new FakeTx();
  assert.deepEqual(await createForReviewers(none, { refId: 1, data: VALID.review_new }), { userIds: [] });
  assert.equal(none.listenerCount('commit'), 0);

  respond = () => ({ recordset: [{ user_id: 2 }, { user_id: 3 }] });
  const tx = new FakeTx();
  await createForReviewers(tx, { refId: 1, data: VALID.review_new });
  tx.emit('rollback', true);
  tx.emit('commit');
  assert.deepEqual(published, []);
  assert.equal(tx.listenerCount('commit'), 0);
});

test('createForCustomers: đúng một câu INSERT ... SELECT theo role customer, gồm cả khách bị chặn, publish sau commit', async () => {
  respond = () => ({ recordset: [{ user_id: 3 }, { user_id: 8 }, { user_id: 9 }] });
  const tx = new FakeTx();
  assert.deepEqual(await createForCustomers(tx, { refId: 12, data: VALID.voucher_new }), { userIds: [3, 8, 9] });
  assert.equal(calls.length, 1);
  assert.equal(calls[0].parent, tx);
  assert.deepEqual(calls[0].p, { type: 'voucher_new', ref: '12', data: JSON.stringify(VALID.voucher_new), role: 'customer' });
  assert.equal(calls[0].q, 'INSERT INTO dbo.notifications (user_id, type, ref_id, data) OUTPUT INSERTED.user_id '
    + 'SELECT u.id, @type, @ref, @data FROM dbo.users u WHERE u.role = @role;');
  assert.deepEqual(published, []);
  tx.emit('commit');
  assert.deepEqual(published, [{ userId: 3 }, { userId: 8 }, { userId: 9 }]);
});

test('createForCustomers: maxDiscount null được nhận; dữ liệu hoặc refId sai -> TypeError, không ghi', async () => {
  respond = () => ({ recordset: [] });
  const data = { code: 'TET2027', percentOff: 5, maxDiscount: null };
  assert.deepEqual(await createForCustomers(new FakeTx(), { refId: 1, data }), { userIds: [] });
  assert.equal(calls[0].p.data, '{"code":"TET2027","percentOff":5,"maxDiscount":null}');
  calls = [];
  for (const [, bad] of BAD_DATA.filter(item => item[0] === 'voucher_new')) {
    await assert.rejects(createForCustomers(new FakeTx(), { refId: 1, data: bad }), TypeError, JSON.stringify(bad));
  }
  for (const refId of [0, null, undefined, 'abc']) await assert.rejects(createForCustomers(new FakeTx(), { refId, data }), TypeError);
  assert.equal(calls.length, 0);
});

test('createForCustomers: rollback hoặc INSERT lỗi -> không publish; không có khách -> không đăng ký listener', async () => {
  respond = () => ({ recordset: [{ user_id: 3 }] });
  const tx = new FakeTx();
  await createForCustomers(tx, { refId: 12, data: VALID.voucher_new });
  tx.emit('rollback');
  tx.emit('commit');
  respond = () => { throw new Error('INSERT hỏng'); };
  const broken = new FakeTx();
  await assert.rejects(createForCustomers(broken, { refId: 12, data: VALID.voucher_new }), /INSERT hỏng/);
  respond = () => ({ recordset: [] });
  const empty = new FakeTx();
  await createForCustomers(empty, { refId: 12, data: VALID.voucher_new });
  assert.deepEqual([broken.listenerCount('commit'), empty.listenerCount('commit'), published], [0, 0, []]);
});

test('notifyVoucherCreated: chỉ gửi khi isActive đúng true, trả số người nhận', async () => {
  respond = () => ({ recordset: [{ user_id: 3 }, { user_id: 8 }] });
  const voucher = { voucherId: 12, code: 'SALE50', percentOff: 20, maxDiscount: 100000 };
  assert.equal(await notifyVoucherCreated(new FakeTx(), { ...voucher, isActive: true }), 2);
  assert.deepEqual([calls.length, calls[0].p.ref, calls[0].p.data], [1, '12', JSON.stringify(VALID.voucher_new)]);
  for (const isActive of [false, undefined, null, 0]) assert.equal(await notifyVoucherCreated(new FakeTx(), { ...voucher, isActive }), 0);
  assert.equal(calls.length, 1);
});

test('review_reply: productId = 0 và 2147483647 hợp lệ', async () => {
  respond = inserted('1');
  for (const productId of [0, 2147483647]) await createForUser(new FakeTx(), { userId: 4, type: 'review_reply', refId: 9, data: { productId, replyId: 3 } });
  assert.deepEqual(calls.map(c => c.p.data), ['{"productId":0,"replyId":3}', '{"productId":2147483647,"replyId":3}']);
});

test('notifyReviewReplied: một dòng cho đúng khách, chỉ lưu productId và replyId, publish sau commit', async () => {
  respond = inserted('31');
  const tx = new FakeTx();
  assert.deepEqual(await notifyReviewReplied(tx, { userId: 41, reviewId: 91, productId: 0, replyId: 5 }), { id: '31' });
  assert.equal(calls.length, 1);
  assert.equal(calls[0].parent, tx);
  assert.deepEqual(calls[0].p, { uid: 41, type: 'review_reply', ref: '91', data: '{"productId":0,"replyId":5}' });
  assert.deepEqual(published, []);
  tx.emit('commit');
  assert.deepEqual(published, [{ userId: 41 }]);
});

test('notifyReviewReplied: đánh giá không còn tài khoản khách -> null, không ghi, không lỗi', async () => {
  const tx = new FakeTx();
  assert.equal(await notifyReviewReplied(tx, { userId: null, reviewId: 91, productId: 7, replyId: 5 }), null);
  assert.equal(calls.length, 0);
  assert.equal(tx.listenerCount('commit'), 0);
});

test('removeReviewReplyNotification chỉ xoá đúng phản hồi, publish sau commit; removeReviewNotifications xoá cả hai loại', async () => {
  respond = () => ({ rowsAffected: [2], recordset: [{ user_id: 41 }, { user_id: 41 }] });
  const tx = new FakeTx();
  assert.deepEqual(await removeReviewReplyNotification(tx, { reviewId: 91, replyId: 5 }), { deleted: 2, userIds: [41] });
  assert.equal(calls[0].parent, tx);
  assert.equal(calls[0].q, "DELETE FROM dbo.notifications OUTPUT DELETED.user_id WHERE type = @type AND ref_id = @ref AND TRY_CAST(JSON_VALUE(data, '$.replyId') AS INT) = @reply;");
  assert.deepEqual(published, []);
  tx.emit('commit');
  assert.deepEqual(published, [{ userId: 41 }]);
  await removeReviewNotifications(new FakeTx(), 91);
  assert.deepEqual(calls.map(c => c.p), [{ type: 'review_reply', ref: '91', reply: 5 }, { ref: '91', type0: 'review_new', type1: 'review_reply' }]);
});

test('removeForReply: rollback hoặc không xoá dòng nào thì không publish; tham số sai bị chặn trước SQL', async () => {
  respond = () => ({ rowsAffected: [1], recordset: [{ user_id: 41 }] });
  const tx = new FakeTx();
  await removeForReply(tx, { reviewId: 91, replyId: 5 });
  tx.emit('rollback'); tx.emit('commit');
  respond = () => ({ rowsAffected: [0], recordset: [] });
  const empty = new FakeTx();
  assert.deepEqual(await removeForReply(empty, { reviewId: 91, replyId: 6 }), { deleted: 0, userIds: [] });
  empty.emit('commit');
  assert.deepEqual(published, []);
  calls = [];
  for (const bad of [undefined, {}, { reviewId: 91 }, { replyId: 5 }, { reviewId: 0, replyId: 5 }]) await assert.rejects(removeForReply(new FakeTx(), bad), TypeError);
  for (const replyId of [0, -1, 1.5, '5', null, 2147483648]) await assert.rejects(removeForReply(new FakeTx(), { reviewId: 91, replyId }), TypeError);
  assert.equal(calls.length, 0);
});

test('visibleTypes: customer -> order_* và voucher_new, role có review:moderate -> review_new, còn lại rỗng', () => {
  assert.deepEqual(visibleTypes('customer'), ['order_status', 'order_shipping', 'voucher_new', 'back_in_stock', 'review_reply']);
  assert.deepEqual(visibleTypes('staff'), ['review_new']);
  assert.deepEqual(visibleTypes('admin'), ['review_new']);
  for (const role of ['ghost', '', undefined, null, 7, 'ADMIN']) assert.deepEqual(visibleTypes(role), []);
  const first = visibleTypes('customer');
  first.push('review_new');
  assert.deepEqual(visibleTypes('customer'), ['order_status', 'order_shipping', 'voucher_new', 'back_in_stock', 'review_reply']);
});

test('visibleTypes: theo ma trận quyền hiện hành', () => {
  setPermissionsForTest({ customer: [], staff: [], admin: ['review:moderate'] });
  assert.deepEqual(visibleTypes('staff'), []);
  assert.deepEqual(visibleTypes('admin'), ['review_new']);
  assert.deepEqual(visibleTypes('customer'), ['order_status', 'order_shipping', 'voucher_new', 'back_in_stock', 'review_reply']);
  setPermissionsForTest({ customer: [], staff: ['review:moderate'], admin: [] });
  assert.deepEqual(visibleTypes('staff'), ['review_new']);
  assert.deepEqual(visibleTypes('admin'), []);
});

const customer = { id: 41, role: 'customer' };
const staff = { id: 42, role: 'staff' };
const row = (id, type, extra = {}) => ({
  id: String(id), type, ref_id: '77', data: JSON.stringify(VALID[type]), read_at: null,
  created_at: new Date('2026-12-09T01:02:03.004Z'), name_vi: null, name_en: null, ...extra,
});
const listResult = (rows, unread = 0) => ({ recordsets: [rows, [{ unread }]], recordset: rows });

test('list: before / limit sai -> NotificationError 400, không truy vấn', async () => {
  const badBefore = ['abc', '0', '-1', '1.5', '', ' 5', '5 ', '9223372036854775808', 0, -3, 1.5, {}, true, [], NaN];
  const badLimit = ['0', '51', 51, 0, -1, 'x', '', 1.5, '1.5', [], {}, true, NaN, '007', '1e1'];
  for (const before of badBefore) {
    await assert.rejects(list(fakePool, customer, { before }), error => error instanceof NotificationError &&
      error.status === 400 && error.code === 'NOTIFICATION_INVALID_INPUT', 'before=' + String(before));
  }
  for (const limit of badLimit) {
    await assert.rejects(list(fakePool, customer, { limit }), error => error instanceof NotificationError &&
      error.status === 400, 'limit=' + String(limit));
  }
  await assert.rejects(list(fakePool, { id: 1, role: 'ghost' }, { limit: 0 }), NotificationError);
  assert.equal(calls.length, 0);
});

test('list: user sai -> TypeError, không truy vấn', async () => {
  for (const user of [null, undefined, 'x', {}, { id: 0, role: 'customer' }, { id: '4', role: 'customer' }]) {
    await assert.rejects(list(fakePool, user, {}), TypeError);
  }
  assert.equal(calls.length, 0);
});

test('list: role không thấy loại nào -> rỗng, không truy vấn', async () => {
  assert.deepEqual(await list(fakePool, { id: 5, role: 'ghost' }, {}), { items: [], nextBefore: null, unread: 0 });
  assert.equal(calls.length, 0);
});

test('list: mặc định 20, tối đa 50, before nhận tới giới hạn BIGINT; type và giá trị đều qua tham số', async () => {
  respond = () => listResult([]);
  await list(fakePool, customer);
  await list(fakePool, customer, { limit: '50', before: '9223372036854775807' });
  await list(fakePool, customer, { limit: 1, before: 123456789 });
  assert.deepEqual(calls.map(c => [c.p.fetch, c.p.before]), [[21, undefined], [51, '9223372036854775807'], [2, '123456789']]);
  assert.ok(!('before' in calls[0].p));
  assert.doesNotMatch(calls[0].q, /@before/);
  for (const call of calls.slice(1)) assert.match(call.q, /type IN \(@type0, @type1, @type2, @type3, @type4\) AND n\.id < @before ORDER BY n\.id DESC/);
  for (const call of calls) {
    assert.equal(call.p.uid, 41);
    assert.equal(call.p.type0, 'order_status');
    assert.equal(call.p.type1, 'order_shipping');
    assert.equal(call.p.type2, 'voucher_new');
    assert.equal(call.p.type3, 'back_in_stock');
    assert.equal(call.p.type4, 'review_reply');
    assert.match(call.q, /TOP \(@fetch\)/);
    assert.match(call.q, /ORDER BY n\.id DESC OPTION \(RECOMPILE\);/);
    assert.doesNotMatch(call.q, /IS NULL OR/);
    assert.match(call.q, /LEFT JOIN dbo\.products p ON n\.type = 'review_new' AND p\.id = TRY_CAST\(JSON_VALUE\(n\.data, '\$\.productId'\) AS INT\)/);
    assert.match(call.q, /read_at IS NULL AND type IN \(@type0, @type1, @type2, @type3, @type4\)/);
    assert.doesNotMatch(call.q, /41|123456789|order_status/);
  }
});

test('list: phân trang keyset, trả nextBefore là id cuối trang khi còn thêm', async () => {
  respond = () => listResult([row(30, 'order_status'), row(29, 'order_shipping'), row(28, 'order_status')], 6);
  const page = await list(fakePool, customer, { limit: 2 });
  assert.equal(page.items.length, 2);
  assert.deepEqual(page.items.map(item => item.id), ['30', '29']);
  assert.equal(page.nextBefore, '29');
  assert.equal(page.unread, 6);

  respond = () => listResult([row(30, 'order_status'), row(29, 'order_shipping')], 2);
  const last = await list(fakePool, customer, { limit: 2 });
  assert.equal(last.items.length, 2);
  assert.equal(last.nextBefore, null);
});

test('list: item đúng hình dạng, không có user_id, id / refId là chuỗi, review_new kèm product', async () => {
  const createdAt = new Date('2026-12-09T01:02:03.004Z');
  respond = () => listResult([
    row(9, 'order_status', { read_at: new Date('2026-12-09T02:00:00.000Z') }),
    row(8, 'order_shipping'),
  ], 1);
  const orders = await list(fakePool, customer, {});
  assert.deepEqual(orders.items, [
    { id: '9', type: 'order_status', refId: '77', data: VALID.order_status, read: true, createdAt },
    { id: '8', type: 'order_shipping', refId: '77', data: VALID.order_shipping, read: false, createdAt },
  ]);
  assert.ok(!('product' in orders.items[0]));
  assert.ok(!('user_id' in orders.items[0]) && !('userId' in orders.items[0]));
  assert.equal(orders.unread, 1);

  respond = () => listResult([
    row(7, 'review_new', { name_vi: 'Áo thun', name_en: 'T-shirt' }),
    row(6, 'review_new'),
    row(5, 'review_new', { name_vi: 'Quần', name_en: null }),
  ], 3);
  const reviews = await list(fakePool, staff, {});
  assert.deepEqual(reviews.items.map(item => item.product), [{ name: 'Áo thun', nameEn: 'T-shirt' }, null, { name: 'Quần', nameEn: null }]);
  assert.deepEqual(reviews.items[0].data, VALID.review_new);
  assert.deepEqual(calls.at(-1).p.type0, 'review_new');
  assert.equal(calls.at(-1).p.type1, undefined);
  assert.equal(calls.at(-1).p.uid, 42);
});

test('list: review_reply kèm product như back_in_stock, thiếu sản phẩm thì product = null', async () => {
  respond = () => listResult([
    row(9, 'review_reply', { name_vi: 'Áo thun', name_en: 'T-shirt' }),
    row(8, 'review_reply', { data: '{"productId":0,"replyId":3}', name_vi: 'Mũ', name_en: null }),
    row(7, 'review_reply'),
  ], 3);
  const page = await list(fakePool, customer, {});
  assert.deepEqual(page.items.map(item => [item.type, item.refId, item.data, item.product]), [
    ['review_reply', '77', { productId: 7, replyId: 3 }, { name: 'Áo thun', nameEn: 'T-shirt' }],
    ['review_reply', '77', { productId: 0, replyId: 3 }, { name: 'Mũ', nameEn: null }],
    ['review_reply', '77', { productId: 7, replyId: 3 }, null],
  ]);
  assert.match(calls[0].q, /OR n\.type = 'review_reply' AND p\.id = TRY_CAST\(JSON_VALUE\(n\.data, '\$\.productId'\) AS INT\)/);
});

test('unreadCount: chỉ đếm type nhìn thấy, role không thấy gì -> 0 không truy vấn', async () => {
  respond = () => ({ recordset: [{ unread: 4 }] });
  assert.equal(await unreadCount(fakePool, customer), 4);
  assert.match(calls[0].q, /^SELECT COUNT\(\*\) AS unread FROM dbo\.notifications WHERE user_id = @uid AND read_at IS NULL AND type IN \(@type0, @type1, @type2, @type3, @type4\);$/);
  assert.deepEqual(calls[0].p, { uid: 41, type0: 'order_status', type1: 'order_shipping', type2: 'voucher_new', type3: 'back_in_stock', type4: 'review_reply' });
  calls = [];
  assert.equal(await unreadCount(fakePool, { id: 1, role: 'ghost' }), 0);
  assert.equal(calls.length, 0);
});

test('markRead: id sai định dạng -> 400, không truy vấn', async () => {
  for (const id of ['abc', '0', '-1', '1.5', '', ' 7', '9223372036854775808', 0, -1, 1.5, null, undefined, {}, [], NaN, '7; DROP TABLE dbo.notifications']) {
    await assert.rejects(markRead(fakePool, customer, id), error => error instanceof NotificationError &&
      error.status === 400 && error.code === 'NOTIFICATION_INVALID_INPUT', 'id=' + String(id));
  }
  assert.equal(calls.length, 0);
});

test('markRead: role không thấy loại nào -> 404 NOTIFICATION_NOT_FOUND, không truy vấn', async () => {
  await assert.rejects(markRead(fakePool, { id: 3, role: 'ghost' }, '5'), error => error instanceof NotificationError &&
    error.status === 404 && error.code === 'NOTIFICATION_NOT_FOUND');
  assert.equal(calls.length, 0);
});

test('markRead: cập nhật được -> trả { id, unread } và publish một lần cho chính user', async () => {
  respond = () => ({ rowsAffected: [1, 1], recordset: [{ owned: true, unread: 2 }] });
  assert.deepEqual(await markRead(fakePool, customer, '123456789'), { id: '123456789', unread: 2 });
  assert.deepEqual(published, [{ userId: 41 }]);
  assert.equal(calls.length, 1);
  assert.deepEqual(calls[0].p, { id: '123456789', uid: 41, type0: 'order_status', type1: 'order_shipping', type2: 'voucher_new', type3: 'back_in_stock', type4: 'review_reply' });
  assert.match(calls[0].q, /UPDATE dbo\.notifications SET read_at = SYSUTCDATETIME\(\) WHERE id = @id AND user_id = @uid AND read_at IS NULL AND type IN \(@type0, @type1, @type2, @type3, @type4\);/);
  assert.doesNotMatch(calls[0].q, /123456789|41/);
});

test('markRead: đã đọc trước đó -> trả bình thường, không publish (idempotent)', async () => {
  respond = () => ({ rowsAffected: [0, 1], recordset: [{ owned: true, unread: 5 }] });
  assert.deepEqual(await markRead(fakePool, customer, 77), { id: '77', unread: 5 });
  assert.deepEqual(published, []);
});

test('markRead: không thuộc user, không tồn tại, hoặc type không nhìn thấy -> 404, không publish', async () => {
  respond = () => ({ rowsAffected: [0, 1], recordset: [{ owned: false, unread: 5 }] });
  await assert.rejects(markRead(fakePool, customer, '77'), error => error instanceof NotificationError &&
    error.status === 404 && error.code === 'NOTIFICATION_NOT_FOUND');
  await assert.rejects(markRead(fakePool, staff, '77'), NotificationError);
  assert.deepEqual(published, []);
  assert.equal(calls[1].p.type0, 'review_new');
  assert.equal(calls[1].p.type1, undefined);
  assert.match(calls[1].q, /EXISTS \(SELECT 1 FROM dbo\.notifications WHERE id = @id AND user_id = @uid AND type IN \(@type0\)\)/);
});

test('markAllRead: trả { updated, unread }, publish khi có thay đổi, không publish khi không có', async () => {
  respond = () => ({ rowsAffected: [3, 1], recordset: [{ unread: 0 }] });
  assert.deepEqual(await markAllRead(fakePool, customer), { updated: 3, unread: 0 });
  assert.deepEqual(published, [{ userId: 41 }]);
  assert.deepEqual(calls[0].p, { uid: 41, type0: 'order_status', type1: 'order_shipping', type2: 'voucher_new', type3: 'back_in_stock', type4: 'review_reply' });
  assert.match(calls[0].q, /UPDATE dbo\.notifications SET read_at = SYSUTCDATETIME\(\) WHERE user_id = @uid AND read_at IS NULL AND type IN \(@type0, @type1, @type2, @type3, @type4\);/);

  published = [];
  respond = () => ({ rowsAffected: [0, 1], recordset: [{ unread: 0 }] });
  assert.deepEqual(await markAllRead(fakePool, customer), { updated: 0, unread: 0 });
  assert.deepEqual(published, []);

  calls = [];
  assert.deepEqual(await markAllRead(fakePool, { id: 2, role: 'ghost' }), { updated: 0, unread: 0 });
  assert.equal(calls.length, 0);
  assert.deepEqual(published, []);
});

test('removeForRef: types phải là mảng con không rỗng của các type hợp lệ, refId hợp lệ', async () => {
  respond = () => ({ rowsAffected: [0] });
  for (const types of [undefined, null, 'order_status', [], ['promo'], [1], [null], ['order_status', 'promo'], {}, [['order_status']]]) {
    await assert.rejects(removeForRef(new FakeTx(), types, 5), TypeError);
  }
  for (const refId of [0, -1, '', 'abc', null, undefined, 1.5]) {
    await assert.rejects(removeForRef(new FakeTx(), ['order_status'], refId), TypeError);
  }
  assert.equal(calls.length, 0);
});

test('removeForRef: DELETE ... OUTPUT DELETED.user_id theo type + ref_id bằng tham số, bỏ type trùng', async () => {
  respond = () => ({ rowsAffected: [3], recordset: [{ user_id: 6 }, { user_id: 9 }, { user_id: 6 }] });
  const tx = new FakeTx();
  assert.deepEqual(await removeForRef(tx, ['order_status', 'order_shipping', 'order_status'], 424242), { deleted: 3, userIds: [6, 9] });
  assert.equal(calls[0].parent, tx);
  assert.deepEqual(calls[0].p, { ref: '424242', type0: 'order_status', type1: 'order_shipping' });
  assert.equal(calls[0].q, 'DELETE FROM dbo.notifications OUTPUT DELETED.user_id WHERE type IN (@type0, @type1) AND ref_id = @ref;');

  calls = [];
  await removeForRef(new FakeTx(), ['review_new'], '9');
  assert.deepEqual(calls[0].p, { ref: '9', type0: 'review_new' });
});

test('removeForRef: publish { userId } cho từng người bị xoá, duy nhất, chỉ sau commit', async () => {
  respond = () => ({ rowsAffected: [3], recordset: [{ user_id: 6 }, { user_id: 9 }, { user_id: 6 }] });
  const tx = new FakeTx();
  await removeForRef(tx, ['order_status'], 5);
  assert.deepEqual(published, []);
  assert.equal(tx.listenerCount('commit'), 1);
  tx.emit('commit');
  assert.deepEqual(published, [{ userId: 6 }, { userId: 9 }]);
  tx.emit('commit');
  assert.equal(published.length, 2);
  assert.equal(tx.listenerCount('commit'), 0);
  assert.equal(tx.listenerCount('rollback'), 0);
});

test('removeForRef: rollback gỡ listener, không publish, commit muộn cũng không publish', async () => {
  respond = () => ({ rowsAffected: [2], recordset: [{ user_id: 6 }, { user_id: 9 }] });
  const tx = new FakeTx();
  await removeForRef(tx, ['review_new'], 5);
  tx.emit('rollback', false);
  assert.equal(tx.listenerCount('commit'), 0);
  assert.equal(tx.listenerCount('rollback'), 0);
  tx.emit('commit');
  assert.deepEqual(published, []);
});

test('removeForRef: không xoá dòng nào -> { deleted: 0, userIds: [] }, không đăng ký listener', async () => {
  respond = () => ({ rowsAffected: [0], recordset: [] });
  const tx = new FakeTx();
  assert.deepEqual(await removeForRef(tx, ['order_status'], 5), { deleted: 0, userIds: [] });
  assert.equal(tx.listenerCount('commit'), 0);
  assert.equal(tx.listenerCount('rollback'), 0);
});

test('removeForRef: DELETE lỗi -> ném lại lỗi, không đăng ký listener, không publish', async () => {
  respond = () => { throw new Error('delete failed'); };
  const tx = new FakeTx();
  await assert.rejects(removeForRef(tx, ['order_status'], 5), /delete failed/);
  assert.equal(tx.listenerCount('commit'), 0);
  tx.emit('commit');
  assert.deepEqual(published, []);
});

const OLD_CUSTOMERS_SQL = 'INSERT INTO dbo.notifications (user_id, type, ref_id, data) OUTPUT INSERTED.user_id '
  + 'SELECT u.id, @type, @ref, @data FROM dbo.users u WHERE u.role = @role;';
const SEGMENT_CUSTOMERS_SQL = 'INSERT INTO dbo.notifications (user_id, type, ref_id, data) OUTPUT INSERTED.user_id '
  + 'SELECT u.id, @type, @ref, @data FROM dbo.users u '
  + "CROSS APPLY (SELECT COUNT(*) AS completed FROM dbo.orders o WHERE o.user_id = u.id AND o.status = 'completed') c "
  + 'WHERE u.role = @role AND ' + require('../lib/customer-segments').segmentCase('c.completed') + ' = @segment;';

test('createForCustomers có segment: một câu INSERT ... SELECT lọc theo số đơn completed, nhóm truyền bằng tham số', async () => {
  for (const segment of ['walkin', 'occasional', 'loyal']) {
    calls = []; published = [];
    respond = () => ({ recordset: [{ user_id: 5 }, { user_id: 6 }] });
    const tx = new FakeTx();
    assert.deepEqual(await createForCustomers(tx, { refId: 12, data: VALID.voucher_new, segment }), { userIds: [5, 6] });
    assert.equal(calls.length, 1);
    assert.equal(calls[0].parent, tx);
    assert.equal(calls[0].q, SEGMENT_CUSTOMERS_SQL);
    assert.deepEqual(calls[0].p, { type: 'voucher_new', ref: '12', data: JSON.stringify(VALID.voucher_new), role: 'customer', segment });
    assert.doesNotMatch(calls[0].q, new RegExp(`= '${segment}'`));
    assert.match(calls[0].q, /CASE WHEN \(c\.completed\) >= 8 THEN 'loyal' WHEN \(c\.completed\) >= 3 THEN 'occasional' ELSE 'walkin' END = @segment;$/);
    assert.deepEqual(published, []);
    tx.emit('commit');
    assert.deepEqual(published, [{ userId: 5 }, { userId: 6 }]);
  }
});

test('createForCustomers có segment: khách chưa có đơn nào đếm 0 nên rơi vào walkin', () => {
  assert.match(SEGMENT_CUSTOMERS_SQL, /CROSS APPLY \(SELECT COUNT\(\*\) AS completed FROM dbo\.orders o WHERE o\.user_id = u\.id AND o\.status = 'completed'\) c/);
  assert.doesNotMatch(SEGMENT_CUSTOMERS_SQL, /GROUP BY|OUTER APPLY|LEFT JOIN|INNER JOIN/);
  assert.match(SEGMENT_CUSTOMERS_SQL, /ELSE 'walkin' END = @segment;$/);
});

test('createForCustomers không truyền segment: câu SQL và tham số y như cũ', async () => {
  respond = () => ({ recordset: [{ user_id: 3 }] });
  assert.deepEqual(await createForCustomers(new FakeTx(), { refId: 12, data: VALID.voucher_new }), { userIds: [3] });
  assert.deepEqual(await createForCustomers(new FakeTx(), { refId: 12, data: VALID.voucher_new, segment: undefined }), { userIds: [3] });
  for (const call of calls) {
    assert.equal(call.q, OLD_CUSTOMERS_SQL);
    assert.deepEqual(Object.keys(call.p), ['type', 'ref', 'data', 'role']);
  }
});

test('createForCustomers: segment không hợp lệ -> TypeError, không truy vấn, không đăng ký listener', async () => {
  respond = () => ({ recordset: [{ user_id: 3 }] });
  for (const segment of ['vip', 'LOYAL', '', 'all', 'new', 'returning', null, 3, ['loyal']]) {
    const tx = new FakeTx();
    await assert.rejects(createForCustomers(tx, { refId: 12, data: VALID.voucher_new, segment }), TypeError, String(segment));
    assert.equal(tx.listenerCount('commit'), 0);
  }
  assert.equal(calls.length, 0);
});

test('createForCustomers có segment: rollback hoặc INSERT lỗi -> không publish', async () => {
  respond = () => ({ recordset: [{ user_id: 3 }] });
  const tx = new FakeTx();
  await createForCustomers(tx, { refId: 12, data: VALID.voucher_new, segment: 'loyal' });
  tx.emit('rollback');
  tx.emit('commit');
  respond = () => { throw new Error('INSERT hỏng'); };
  const broken = new FakeTx();
  await assert.rejects(createForCustomers(broken, { refId: 12, data: VALID.voucher_new, segment: 'loyal' }), /INSERT hỏng/);
  broken.emit('commit');
  assert.deepEqual([broken.listenerCount('commit'), published], [0, []]);
});

test('notifyVoucherCreated: audience là nhóm thì chỉ gửi nhóm đó; all / new / returning gửi mọi khách như cũ', async () => {
  respond = () => ({ recordset: [{ user_id: 3 }, { user_id: 8 }] });
  const voucher = { voucherId: 12, code: 'SALE50', percentOff: 20, maxDiscount: 100000, isActive: true };
  for (const audience of ['walkin', 'occasional', 'loyal']) {
    calls = [];
    assert.equal(await notifyVoucherCreated(new FakeTx(), { ...voucher, audience }), 2);
    assert.deepEqual([calls.length, calls[0].q, calls[0].p.segment, calls[0].p.data], [1, SEGMENT_CUSTOMERS_SQL, audience, JSON.stringify(VALID.voucher_new)]);
    assert.doesNotMatch(calls[0].p.data, /walkin|occasional|loyal/);
  }
  for (const audience of ['all', 'new', 'returning', undefined]) {
    calls = [];
    assert.equal(await notifyVoucherCreated(new FakeTx(), { ...voucher, audience }), 2);
    assert.deepEqual([calls.length, calls[0].q, Object.hasOwn(calls[0].p, 'segment')], [1, OLD_CUSTOMERS_SQL, false], String(audience));
  }
  calls = [];
  assert.equal(await notifyVoucherCreated(new FakeTx(), { ...voucher, audience: 'loyal', isActive: false }), 0);
  assert.equal(calls.length, 0);
});
