'use strict';
const { test, before, after, beforeEach, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');
const realSql = require('mssql');

let state, server, base, verifications = 0;
const result = (recordset = [], rowsAffected = [recordset.length]) => ({ recordset, rowsAffected });

function typesOf(params) {
  return Object.keys(params).filter(key => /^type\d+$/.test(key)).map(key => params[key]);
}
function visible(params, row) {
  return row.user_id === params.uid && typesOf(params).includes(row.type);
}
function unreadOf(params) {
  return state.rows.filter(row => visible(params, row) && row.read_at === null).length;
}

class Transaction { async begin() {} async commit() {} async rollback() {} }
class Request {
  constructor() { this.params = {}; }
  input(name, type, value) { this.params[name] = value; return this; }
  async query(raw) {
    const q = raw.replace(/\s+/g, ' ').trim(), p = this.params;
    if (q.startsWith('SELECT id FROM dbo.users WITH')) return result([{ id: 1 }]);
    if (q.startsWith('MERGE dbo.users')) {
      const user = state.users[p.uid];
      return result([{ id: user.id, firebase_uid: p.uid, email: 'private@example.test', display_name: 'Tên', role: user.role,
        created_at: null, last_login: null, phone: null, dob: null, gender: null, country: null, avatar_url: null, is_blacklisted: false }]);
    }
    state.queries.push({ q, p: { ...p } });
    if (state.fail) throw Object.assign(Error('PRIVATE_SQL_DETAIL'), { code: 'EREQUEST' });
    if (q === 'SELECT role FROM dbo.users WHERE id = @id;') {
      const found = Object.values(state.users).find(user => user.id === p.id);
      return result(found ? [{ role: found.role }] : []);
    }
    if (q.startsWith('SELECT TOP (@fetch) n.id')) {
      const paged = q.includes(' AND n.id < @before ');
      assert.equal(paged, 'before' in p);
      const rows = state.rows.filter(row => visible(p, row) && (!paged || BigInt(row.id) < BigInt(p.before)))
        .sort((a, b) => b.id - a.id).slice(0, p.fetch);
      return { recordsets: [rows.map(row => ({ ...row, name_vi: row.type === 'review_new' ? 'Áo thun' : null, name_en: row.type === 'review_new' ? 'T-shirt' : null })),
        [{ unread: unreadOf(p) }]] };
    }
    if (q.startsWith('SELECT COUNT(*) AS unread FROM dbo.notifications')) return result([{ unread: unreadOf(p) }]);
    if (q.startsWith('UPDATE dbo.notifications SET read_at = SYSUTCDATETIME() WHERE id = @id')) {
      const hit = state.rows.filter(row => String(row.id) === String(p.id) && visible(p, row) && row.read_at === null);
      for (const row of hit) row.read_at = new Date('2026-12-09T00:00:00Z');
      const owned = state.rows.some(row => String(row.id) === String(p.id) && visible(p, row));
      return { recordset: [{ owned, unread: unreadOf(p) }], rowsAffected: [hit.length] };
    }
    if (q.startsWith('UPDATE dbo.notifications SET read_at = SYSUTCDATETIME() WHERE user_id = @uid')) {
      const hit = state.rows.filter(row => visible(p, row) && row.read_at === null);
      for (const row of hit) row.read_at = new Date('2026-12-09T00:00:00Z');
      return { recordset: [{ unread: unreadOf(p) }], rowsAffected: [hit.length] };
    }
    if (q.startsWith('SELECT COUNT(*) AS n FROM dbo.support_conversations c JOIN')) return result([{ n: state.support.customer }]);
    if (q.startsWith('SELECT COUNT(*) AS n FROM dbo.support_conversations c WHERE')) return result([{ n: state.support.admin }]);
    throw new Error('Unexpected SQL in test: ' + q.slice(0, 100));
  }
}
require.cache[require.resolve('../db')] = { exports: {
  sql: { ...realSql, Request, Transaction }, getPool: async () => ({ request: () => new Request() }),
} };
require.cache[require.resolve('../firebase')] = { exports: { getAuth: () => ({ async verifyIdToken(token, revoked) {
  verifications++;
  assert.equal(revoked, true);
  if (!state.users[token]) throw Object.assign(Error('PRIVATE_TOKEN'), { code: 'auth/invalid-id-token' });
  return { uid: token, email_verified: false };
} }) } };

const { setPermissionsForTest, PERMISSIONS } = require('../lib/permissions');
const app = express();
app.use(express.json({ limit: '100kb' }));
app.use('/api/notifications', require('../routes/notifications'));
app.use('/api/admin', require('../routes/admin'));

before(async () => {
  process.env.ADMIN_EMAILS = '';
  server = app.listen(0, '127.0.0.1');
  await new Promise(resolve => server.once('listening', resolve));
  base = 'http://127.0.0.1:' + server.address().port;
});
after(async () => { await new Promise(resolve => server.close(resolve)); });
afterEach(() => setPermissionsForTest());
beforeEach(() => {
  state = {
    users: {
      a: { id: 11, role: 'customer' }, b: { id: 12, role: 'customer' }, c: { id: 13, role: 'customer' },
      admin: { id: 21, role: 'admin' }, staff: { id: 22, role: 'staff' },
    },
    rows: [
      { id: 101, user_id: 11, type: 'order_status', ref_id: 5001, data: JSON.stringify({ orderCode: 'BRZ-1', status: 'confirmed' }), read_at: null, created_at: new Date('2026-12-01T01:00:00Z') },
      { id: 102, user_id: 11, type: 'order_shipping', ref_id: 5001, data: JSON.stringify({ orderCode: 'BRZ-1', status: 'shipping', shippingStatus: 'in_transit' }), read_at: null, created_at: new Date('2026-12-01T02:00:00Z') },
      { id: 103, user_id: 11, type: 'order_status', ref_id: 5002, data: JSON.stringify({ orderCode: 'BRZ-2', status: 'cancelled' }), read_at: new Date('2026-12-01T03:00:00Z'), created_at: new Date('2026-12-01T03:00:00Z') },
      { id: 201, user_id: 12, type: 'order_status', ref_id: 6001, data: JSON.stringify({ orderCode: 'BRZ-9', status: 'confirmed' }), read_at: null, created_at: new Date('2026-12-02T01:00:00Z') },
      { id: 202, user_id: 12, type: 'order_status', ref_id: 6002, data: JSON.stringify({ orderCode: 'BRZ-10', status: 'confirmed' }), read_at: null, created_at: new Date('2026-12-02T02:00:00Z') },
      { id: 301, user_id: 21, type: 'review_new', ref_id: 7001, data: JSON.stringify({ productId: 7, rating: 4 }), read_at: null, created_at: new Date('2026-12-03T01:00:00Z') },
      { id: 302, user_id: 22, type: 'review_new', ref_id: 7001, data: JSON.stringify({ productId: 7, rating: 4 }), read_at: null, created_at: new Date('2026-12-03T01:00:00Z') },
    ],
    support: { customer: 3, admin: 5 },
    queries: [], fail: false,
  };
  setPermissionsForTest();
});

async function call(method, path, { token = 'a', body, headers = {}, raw } = {}) {
  const hasBody = body !== undefined || raw !== undefined;
  const response = await fetch(base + path, {
    method,
    headers: { ...(token ? { Authorization: 'Bearer ' + token } : {}), ...(hasBody && !raw ? { 'Content-Type': 'application/json' } : {}), ...headers },
    ...(hasBody ? { body: raw !== undefined ? raw : JSON.stringify(body) } : {}),
  });
  const text = await response.text();
  let json = null;
  try { json = JSON.parse(text); } catch (_) { json = null; }
  return { status: response.status, body: json, text, headers: response.headers };
}
const customer = (method, tail, options) => call(method, '/api/notifications' + tail, options);
const backOffice = (method, tail, options) => call(method, '/api/admin/notifications' + tail, options);
const row = id => state.rows.find(r => r.id === id);
const snapshot = () => JSON.stringify(state.rows);
const noQueries = () => assert.deepEqual(state.queries, []);
const quiet = async work => {
  const saved = console.error, lines = [];
  console.error = (...args) => lines.push(args);
  try { return { value: await work(), lines }; } finally { console.error = saved; }
};

test('voucher_new: khách thấy, đếm chưa đọc, đánh dấu đã đọc; admin / staff không thấy', async () => {
  const data = { code: 'SALE50', percentOff: 20, maxDiscount: null };
  const notice = (id, user_id) => ({ id, user_id, type: 'voucher_new', ref_id: 12, data: JSON.stringify(data), read_at: null, created_at: new Date('2026-12-04T01:00:00Z') });
  state.rows.push(notice(401, 11), notice(402, 21));
  const before = (await customer('GET', '/unread')).body.notifications;
  const listed = await customer('GET', '');
  assert.deepEqual(listed.body.items[0], { id: '401', type: 'voucher_new', refId: '12', data, read: false, createdAt: '2026-12-04T01:00:00.000Z' });
  assert.equal(listed.body.unread, before);
  const marked = await customer('POST', '/401/read', { body: {} });
  assert.deepEqual([marked.status, marked.body.unread], [200, before - 1]);
  assert.ok(row(401).read_at);
  const admin = await backOffice('GET', '', { token: 'admin' });
  assert.ok(!admin.body.items.some(item => item.type === 'voucher_new'));
  assert.equal((await backOffice('POST', '/402/read', { token: 'admin', body: {} })).status, 404);
});

test('khách xem danh sách của chính mình, mới nhất trước, không có user_id, Cache-Control no-store', async () => {
  const r = await customer('GET', '');
  assert.equal(r.status, 200);
  assert.equal(r.headers.get('cache-control'), 'no-store');
  assert.deepEqual(r.body.items.map(item => item.id), ['103', '102', '101']);
  assert.deepEqual([r.body.unread, r.body.nextBefore], [2, null]);
  assert.deepEqual(Object.keys(r.body.items[0]).sort(), ['createdAt', 'data', 'id', 'read', 'refId', 'type']);
  assert.doesNotMatch(r.text, /user_id|userId|PRIVATE|private@example/);
  assert.equal(state.queries[0].p.uid, 11);
});

test('phân trang theo limit và before', async () => {
  const first = await customer('GET', '?limit=2');
  assert.deepEqual([first.body.items.map(i => i.id), first.body.nextBefore], [['103', '102'], '102']);
  const second = await customer('GET', '?limit=2&before=102');
  assert.deepEqual([second.body.items.map(i => i.id), second.body.nextBefore], [['101'], null]);
});

test('khách không chọn được người khác: userId trên URL bị từ chối, SQL luôn dùng id từ phiên', async () => {
  const forged = await customer('GET', '?userId=12');
  assert.equal(forged.status, 400);
  assert.equal(forged.body.code, 'NOTIFICATION_INVALID_INPUT');
  noQueries();
  const other = await customer('GET', '', { token: 'b' });
  assert.deepEqual(other.body.items.map(i => i.id), ['202', '201']);
  assert.equal(state.queries[0].p.uid, 12);
});

for (const query of ['?foo=1', '?limit=0', '?limit=51', '?limit=abc', '?limit=1.5', '?limit=', '?limit=1&limit=2', '?before=0', '?before=abc',
  '?before=', '?before=1&before=2', '?before=9223372036854775808', '?role=admin']) {
  test('danh sách từ chối tham số sai ' + query + ' bằng 400 trước khi chạy SQL', async () => {
    const r = await customer('GET', query);
    assert.equal(r.status, 400);
    assert.equal(r.body.code, 'NOTIFICATION_INVALID_INPUT');
    noQueries();
  });
}

test('GET /unread trả { notifications, support } theo người dùng', async () => {
  const r = await customer('GET', '/unread');
  assert.equal(r.status, 200);
  assert.deepEqual(r.body, { notifications: 2, support: 3 });
  assert.equal(r.headers.get('cache-control'), 'no-store');
  const other = await customer('GET', '/unread', { token: 'b' });
  assert.deepEqual(other.body, { notifications: 2, support: 3 });
});

test('GET /unread từ chối mọi tham số URL', async () => {
  for (const query of ['?userId=12', '?x=1', '?limit=1']) {
    const r = await customer('GET', '/unread' + query);
    assert.equal(r.status, 400, query);
    assert.equal(r.body.code, 'NOTIFICATION_INVALID_INPUT');
  }
  noQueries();
});

test('đánh dấu đã đọc thông báo của chính mình, lặp lại vẫn 200 và không đổi', async () => {
  const r = await customer('POST', '/101/read', { body: {} });
  assert.deepEqual([r.status, r.body], [200, { id: '101', unread: 1 }]);
  assert.notEqual(row(101).read_at, null);
  const again = await customer('POST', '/101/read', { body: {} });
  assert.deepEqual([again.status, again.body], [200, { id: '101', unread: 1 }]);
  assert.equal(row(102).read_at, null);
});

test('khách A đánh dấu thông báo của B: 404, dữ liệu của B không đổi', async () => {
  const before = snapshot();
  const r = await customer('POST', '/201/read', { body: {} });
  assert.deepEqual([r.status, r.body.code], [404, 'NOTIFICATION_NOT_FOUND']);
  assert.equal(snapshot(), before);
  assert.equal(row(201).read_at, null);
  const missing = await customer('POST', '/999999/read', { body: {} });
  assert.deepEqual([missing.status, missing.body.code], [404, 'NOTIFICATION_NOT_FOUND']);
});

for (const id of ['abc', '0', '-1', '1.5', '1e3', '9223372036854775808', '01', '%20']) {
  test('mã thông báo sai định dạng "' + id + '" -> 400, không chạy SQL', async () => {
    const r = await customer('POST', '/' + id + '/read', { body: {} });
    assert.equal(r.status, 400);
    assert.equal(r.body.code, 'NOTIFICATION_INVALID_INPUT');
    noQueries();
  });
}

test('read-all chỉ đánh dấu thông báo của chính mình', async () => {
  const r = await customer('POST', '/read-all', { body: {} });
  assert.deepEqual([r.status, r.body], [200, { updated: 2, unread: 0 }]);
  assert.deepEqual([row(101), row(102)].map(x => x.read_at !== null), [true, true]);
  assert.deepEqual([row(201), row(202), row(301)].map(x => x.read_at), [null, null, null]);
  const again = await customer('POST', '/read-all', { body: {} });
  assert.deepEqual(again.body, { updated: 0, unread: 0 });
});

for (const [method, tail, body] of [['GET', ''], ['GET', '/unread'], ['POST', '/read-all', {}], ['POST', '/301/read', {}]]) {
  test('phía quản trị gọi ' + method + ' /api/notifications' + tail + ' -> 403 NOTIFICATION_CUSTOMER_ONLY, không chạy SQL', async () => {
    for (const token of ['admin', 'staff']) {
      const r = await customer(method, tail, { token, body });
      assert.equal(r.status, 403, token);
      assert.equal(r.body.code, 'NOTIFICATION_CUSTOMER_ONLY');
      assert.equal(r.headers.get('cache-control'), 'no-store');
    }
    noQueries();
    assert.equal(row(301).read_at, null);
  });
  test('không token / token sai gọi ' + method + ' /api/notifications' + tail + ' -> 401', async () => {
    for (const token of [null, 'unknown']) assert.equal((await customer(method, tail, { token, body })).status, 401);
    noQueries();
  });
  test('khách gọi ' + method + ' /api/admin/notifications' + tail + ' -> 403 ở cổng quản trị, không chạy SQL', async () => {
    const r = await backOffice(method, tail, { token: 'a', body });
    assert.equal(r.status, 403);
    assert.equal(r.body.message, 'Chỉ tài khoản quản trị mới được phép thao tác này');
    noQueries();
  });
}

for (const tail of ['/read-all', '/101/read']) {
  test('POST ' + tail + ' từ chối body không rỗng, query lạ, sai content-type, origin lạ', async () => {
    const before = snapshot();
    const cases = [
      [{ body: { a: 1 } }, 400, 'NOTIFICATION_INVALID_INPUT'],
      [{ body: [] }, 400, 'NOTIFICATION_INVALID_INPUT'],
      [{ body: { userId: 12 } }, 400, 'NOTIFICATION_INVALID_INPUT'],
      [{ raw: 'x=1', headers: { 'Content-Type': 'text/plain' } }, 415, 'NOTIFICATION_JSON_REQUIRED'],
      [{ raw: 'x=1', headers: { 'Content-Type': 'application/x-www-form-urlencoded' } }, 415, 'NOTIFICATION_JSON_REQUIRED'],
      [{ body: {}, headers: { Origin: 'https://untrusted.example' } }, 403, 'NOTIFICATION_ORIGIN_BLOCKED'],
      [{ body: {}, headers: { 'Sec-Fetch-Site': 'cross-site' } }, 403, 'NOTIFICATION_ORIGIN_BLOCKED'],
    ];
    for (const [options, status, code] of cases) {
      const r = await customer('POST', tail, options);
      assert.deepEqual([r.status, r.body.code], [status, code], JSON.stringify(options));
    }
    const query = await customer('POST', tail + '?x=1', { body: {} });
    assert.deepEqual([query.status, query.body.code], [400, 'NOTIFICATION_INVALID_INPUT']);
    const queryId = await customer('POST', tail + '?userId=12', { body: {} });
    assert.equal(queryId.status, 400);
    noQueries();
    assert.equal(snapshot(), before);
  });
}

test('POST chấp nhận origin được phép', async () => {
  const r = await customer('POST', '/101/read', { body: {}, headers: { Origin: 'http://localhost:3000' } });
  assert.equal(r.status, 200);
});

test('giới hạn 120 lần mỗi phút cho mỗi người dùng trên từng route POST', async () => {
  const statuses = [];
  for (let i = 0; i < 121; i++) statuses.push((await customer('POST', '/read-all', { body: {}, token: 'c' })).status);
  assert.deepEqual([statuses.slice(0, 120).every(code => code === 200), statuses[120]], [true, 429]);
  const other = await customer('POST', '/read-all', { body: {}, token: 'b' });
  assert.equal(other.status, 200);
  const sameUserOtherRoute = await customer('POST', '/101/read', { body: {}, token: 'c' });
  assert.equal(sameUserOtherRoute.status, 404);
});

test('lỗi SQL: 500 NOTIFICATION_ERROR, log chỉ mã ngắn, không lộ chi tiết hay token', async () => {
  state.fail = true;
  const { value, lines } = await quiet(() => customer('GET', ''));
  assert.deepEqual([value.status, value.body.code], [500, 'NOTIFICATION_ERROR']);
  assert.deepEqual(value.body, { status: 'error', code: 'NOTIFICATION_ERROR', message: 'Không xử lý được thông báo. Vui lòng thử lại' });
  assert.doesNotMatch(value.text, /PRIVATE|EREQUEST/);
  assert.deepEqual(lines, [['[notifications] request failed:', 'EREQUEST']]);
});

test('admin: danh sách chỉ có thông báo đánh giá của chính mình, kèm tên sản phẩm, không có user_id', async () => {
  const r = await backOffice('GET', '', { token: 'admin' });
  assert.equal(r.status, 200);
  assert.equal(r.headers.get('cache-control'), 'no-store');
  assert.deepEqual(r.body.items.map(item => [item.id, item.type, item.product]), [['301', 'review_new', { name: 'Áo thun', nameEn: 'T-shirt' }]]);
  assert.equal(r.body.unread, 1);
  assert.doesNotMatch(r.text, /user_id|userId|PRIVATE|private@example/);
  assert.equal(state.queries[0].p.uid, 21);
  const staff = await backOffice('GET', '', { token: 'staff' });
  assert.deepEqual(staff.body.items.map(item => item.id), ['302']);
});

test('admin /unread: support là số khi role có support:reply', async () => {
  for (const token of ['admin', 'staff']) {
    const r = await backOffice('GET', '/unread', { token });
    assert.equal(r.status, 200, token);
    assert.deepEqual(r.body, { notifications: 1, support: 5 }, token);
  }
});

test('admin /unread: support là null khi role không có support:reply, và không đếm hộp thư', async () => {
  setPermissionsForTest({ admin: PERMISSIONS, staff: PERMISSIONS.filter(p => p !== 'support:reply') });
  const r = await backOffice('GET', '/unread', { token: 'staff' });
  assert.deepEqual([r.status, r.body], [200, { notifications: 1, support: null }]);
  assert.ok(!state.queries.some(entry => entry.q.includes('support_conversations')));
  const admin = await backOffice('GET', '/unread', { token: 'admin' });
  assert.deepEqual(admin.body, { notifications: 1, support: 5 });
});

test('admin /unread: role chỉ có support:reply vẫn có số hộp thư, thông báo là 0', async () => {
  setPermissionsForTest({ admin: PERMISSIONS, staff: ['support:reply'] });
  const r = await backOffice('GET', '/unread', { token: 'staff' });
  assert.deepEqual([r.status, r.body], [200, { notifications: 0, support: 5 }]);
  const list = await backOffice('GET', '', { token: 'staff' });
  assert.deepEqual([list.status, list.body], [200, { items: [], nextBefore: null, unread: 0 }]);
});

test('admin /unread từ chối tham số URL', async () => {
  const r = await backOffice('GET', '/unread?userId=22', { token: 'admin' });
  assert.deepEqual([r.status, r.body.code], [400, 'NOTIFICATION_INVALID_INPUT']);
  noQueries();
});

test('admin đánh dấu đã đọc: của mình được, của người khác 404 và không đổi', async () => {
  const own = await backOffice('POST', '/301/read', { token: 'admin', body: {} });
  assert.deepEqual([own.status, own.body], [200, { id: '301', unread: 0 }]);
  const before = snapshot();
  const foreign = await backOffice('POST', '/302/read', { token: 'admin', body: {} });
  assert.deepEqual([foreign.status, foreign.body.code], [404, 'NOTIFICATION_NOT_FOUND']);
  const customerRow = await backOffice('POST', '/201/read', { token: 'admin', body: {} });
  assert.equal(customerRow.status, 404);
  assert.equal(snapshot(), before);
  const all = await backOffice('POST', '/read-all', { token: 'staff', body: {} });
  assert.deepEqual([all.status, all.body], [200, { updated: 1, unread: 0 }]);
  assert.deepEqual([row(201), row(202)].map(x => x.read_at), [null, null]);
});

test('admin POST từ chối body không rỗng, query lạ, sai content-type, origin lạ', async () => {
  const before = snapshot();
  for (const [options, status] of [[{ body: { a: 1 } }, 400], [{ raw: 'x', headers: { 'Content-Type': 'text/plain' } }, 415],
    [{ body: {}, headers: { Origin: 'https://untrusted.example' } }, 403]]) {
    const r = await backOffice('POST', '/read-all', { token: 'admin', ...options });
    assert.equal(r.status, status, JSON.stringify(options));
  }
  assert.equal((await backOffice('POST', '/301/read?x=1', { token: 'admin', body: {} })).status, 400);
  assert.equal((await backOffice('GET', '?foo=1', { token: 'admin' })).status, 400);
  assert.equal((await backOffice('POST', '/abc/read', { token: 'admin', body: {} })).status, 400);
  noQueries();
  assert.equal(snapshot(), before);
});

test('role quản trị không có cả review:moderate lẫn support:reply bị chặn 403 ở từng route', async () => {
  setPermissionsForTest({ admin: PERMISSIONS, staff: ['order:read'] });
  for (const [method, tail, body] of [['GET', ''], ['GET', '/unread'], ['POST', '/read-all', {}], ['POST', '/302/read', {}]]) {
    const r = await backOffice(method, tail, { token: 'staff', body });
    assert.equal(r.status, 403, method + tail);
    assert.equal(r.body.code, 'FORBIDDEN');
  }
  noQueries();
});

test('mọi response thành công của cả hai phía không chứa khoá user_id / userId', async () => {
  const calls = [
    customer('GET', ''), customer('GET', '/unread'), customer('POST', '/102/read', { body: {} }), customer('POST', '/read-all', { body: {} }),
    backOffice('GET', '', { token: 'admin' }), backOffice('GET', '/unread', { token: 'admin' }),
    backOffice('POST', '/301/read', { token: 'admin', body: {} }), backOffice('POST', '/read-all', { token: 'staff', body: {} }),
  ];
  for (const r of await Promise.all(calls)) {
    assert.equal(r.status, 200);
    assert.doesNotMatch(r.text, /user_id|userId/);
  }
});

const { stream: eventStream } = require('../middleware/notification-stream');
const { hub: notificationHub } = require('../lib/notification-events');
const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
async function until(condition, label) {
  const end = Date.now() + 3000;
  while (Date.now() < end) { if (condition()) return; await pause(10); }
  throw Error('Timed out: ' + label);
}
const openEvents = [];
afterEach(async () => {
  for (const close of openEvents.splice(0)) close();
  await until(() => eventStream.size === 0, 'stream connections released');
});
async function events(path, { token = 'a', headers = {} } = {}) {
  const controller = new AbortController();
  const response = await fetch(base + path, { headers: { Accept: 'text/event-stream', ...(token ? { Authorization: 'Bearer ' + token } : {}), ...headers }, signal: controller.signal });
  openEvents.push(() => controller.abort());
  const decoder = new TextDecoder();
  let buffer = '', pending = null;
  const reader = response.body.getReader();
  const pull = () => {
    pending = pending || reader.read().then(chunk => { pending = null; return chunk; }, () => { pending = null; return { done: true }; });
    return pending;
  };
  async function frame(timeout = 2000) {
    const end = Date.now() + timeout;
    while (!buffer.includes('\n\n')) {
      const left = end - Date.now();
      if (left <= 0) throw Error('no frame in time');
      const chunk = await Promise.race([pull(), pause(left).then(() => null)]);
      if (chunk === null) throw Error('no frame in time');
      if (chunk.done) throw Error('stream ended');
      buffer += decoder.decode(chunk.value, { stream: true });
    }
    const at = buffer.indexOf('\n\n'), text = buffer.slice(0, at + 2);
    buffer = buffer.slice(at + 2);
    const match = /^event: (\S+)\ndata: (.*)\n\n$/s.exec(text);
    return { name: match[1], data: JSON.parse(match[2]), text };
  }
  return { status: response.status, headers: response.headers, frame, response, close: () => controller.abort() };
}

test('SSE khách: 200 text/event-stream, ready có số thông báo và số CSKH của chính khách, không có định danh', async () => {
  const r = await events('/api/notifications/events', { token: 'a' });
  assert.equal(r.status, 200);
  assert.match(r.headers.get('content-type'), /^text\/event-stream/);
  assert.match(r.headers.get('cache-control'), /no-store/);
  const ready = await r.frame();
  assert.deepEqual([ready.name, ready.data], ['ready', { notifications: 2, support: 3 }]);
  assert.doesNotMatch(ready.text, /user_id|userId|11|PRIVATE/);
});

test('SSE quản trị: admin và staff nhận ready với số thông báo và số hộp thư', async () => {
  for (const token of ['admin', 'staff']) {
    const r = await events('/api/admin/notifications/events', { token });
    assert.equal(r.status, 200, token);
    const ready = await r.frame();
    assert.deepEqual([ready.name, ready.data], ['ready', { notifications: 1, support: 5 }], token);
  }
});

test('SSE quản trị: role chỉ có review:moderate nhận support là null và không đếm hộp thư', async () => {
  setPermissionsForTest({ admin: PERMISSIONS, staff: ['review:moderate'] });
  const r = await events('/api/admin/notifications/events', { token: 'staff' });
  assert.equal(r.status, 200);
  assert.deepEqual((await r.frame()).data, { notifications: 1, support: null });
  assert.ok(!state.queries.some(entry => entry.q.includes('support_conversations')));
});

test('SSE: không token 401; sai phía 403; role không còn quyền nào 403', async () => {
  for (const path of ['/api/notifications/events', '/api/admin/notifications/events']) {
    assert.equal((await call('GET', path, { token: null, headers: { Accept: 'text/event-stream' } })).status, 401, path);
  }
  const wrongCustomerSide = await call('GET', '/api/notifications/events', { token: 'admin', headers: { Accept: 'text/event-stream' } });
  assert.deepEqual([wrongCustomerSide.status, wrongCustomerSide.body.code], [403, 'NOTIFICATION_CUSTOMER_ONLY']);
  assert.equal((await call('GET', '/api/admin/notifications/events', { token: 'a', headers: { Accept: 'text/event-stream' } })).status, 403);
  setPermissionsForTest({ admin: PERMISSIONS, staff: ['order:read'] });
  const none = await call('GET', '/api/admin/notifications/events', { token: 'staff', headers: { Accept: 'text/event-stream' } });
  assert.deepEqual([none.status, none.body.code], [403, 'FORBIDDEN']);
  assert.equal(eventStream.size, 0);
});

test('SSE: tham số URL 400, sai Accept 406, origin lạ hoặc cross-site 403, đều trả JSON lỗi và không mở luồng', async () => {
  for (const [path, token] of [['/api/notifications/events', 'a'], ['/api/admin/notifications/events', 'admin']]) {
    const stream = { Accept: 'text/event-stream' };
    const bad = await call('GET', path + '?token=x', { token, headers: stream });
    assert.deepEqual([bad.status, bad.body.code], [400, 'NOTIFICATION_INVALID_INPUT'], path);
    const noAccept = await call('GET', path, { token });
    assert.deepEqual([noAccept.status, noAccept.body.code], [406, 'NOTIFICATION_STREAM_REQUIRED'], path);
    const origin = await call('GET', path, { token, headers: { ...stream, Origin: 'https://untrusted.example' } });
    assert.deepEqual([origin.status, origin.body.code], [403, 'NOTIFICATION_ORIGIN_BLOCKED'], path);
    const site = await call('GET', path, { token, headers: { ...stream, 'Sec-Fetch-Site': 'cross-site' } });
    assert.equal(site.status, 403, path);
  }
  assert.equal(eventStream.size, 0);
});

test('SSE: tối đa 4 kết nối mỗi người, kết nối thứ 5 nhận 429 kèm Retry-After 30', async () => {
  for (let i = 0; i < 4; i++) assert.equal((await events('/api/notifications/events', { token: 'a' })).status, 200);
  const fifth = await call('GET', '/api/notifications/events', { token: 'a', headers: { Accept: 'text/event-stream' } });
  assert.deepEqual([fifth.status, fifth.body.code, fifth.headers.get('retry-after')], [429, 'NOTIFICATION_STREAM_LIMIT', '30']);
  assert.equal((await events('/api/notifications/events', { token: 'b' })).status, 200);
});

test('SSE: tín hiệu từ hub chỉ đánh thức đúng khách, change mang số mới, khách khác không nhận gì', async () => {
  const mine = await events('/api/notifications/events', { token: 'a' }), other = await events('/api/notifications/events', { token: 'b' });
  assert.equal((await mine.frame()).name, 'ready'); assert.equal((await other.frame()).name, 'ready');
  row(101).read_at = new Date('2026-12-09T00:00:00Z');
  notificationHub.publish({ userId: 11 });
  const change = await mine.frame();
  assert.deepEqual([change.name, change.data], ['change', { notifications: 1, support: 3 }]);
  await assert.rejects(() => other.frame(200), /no frame in time/);
  state.support.customer = 0;
  const supportHub = require('../lib/support-events').hub;
  supportHub.publish({ audience: 'customer', conversationId: '5', customerId: 11 });
  assert.deepEqual((await mine.frame()).data, { notifications: 1, support: 0 });
  supportHub.publish({ audience: 'admin', conversationId: '5' });
  await assert.rejects(() => mine.frame(200), /no frame in time/);
});

test('SSE: đóng kết nối phía client thì không còn đăng ký nào trên hai hub', async () => {
  const before = [notificationHub.size, require('../lib/support-events').hub.size];
  const r = await events('/api/notifications/events', { token: 'a' });
  await r.frame();
  assert.deepEqual([notificationHub.size, require('../lib/support-events').hub.size], [before[0] + 1, before[1] + 1]);
  r.close();
  await until(() => eventStream.size === 0, 'client abort');
  assert.deepEqual([notificationHub.size, require('../lib/support-events').hub.size], before);
});

test('SSE: Firebase chỉ được gọi lúc mở, không gọi lại khi có tín hiệu', async () => {
  const start = verifications;
  const r = await events('/api/notifications/events', { token: 'a' });
  await r.frame();
  assert.equal(verifications - start, 1);
  const queriesBefore = state.queries.length;
  for (let i = 0; i < 5; i++) notificationHub.publish({ userId: 11 });
  await pause(60);
  assert.equal(verifications - start, 1);
  const added = state.queries.slice(queriesBefore).map(entry => entry.q);
  assert.ok(added.length >= 1 && added.every(q => q.startsWith('SELECT role FROM dbo.users') || q.startsWith('SELECT COUNT(*)')), added.join(' | '));
});
