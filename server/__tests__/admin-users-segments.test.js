'use strict';

const { test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');
const realSql = require('mssql');
const { segmentCase } = require('../lib/customer-segments');

const SEG_SQL = segmentCase('c.completed_orders').replace(/\s+/g, ' ').trim();
const STATS_APPLY = "FROM dbo.users u CROSS APPLY (SELECT COALESCE(SUM(CASE WHEN o.status = 'completed' THEN 1 ELSE 0 END), 0) AS completed_orders, COALESCE(SUM(CASE WHEN o.status = 'completed' THEN o.total_amount ELSE 0 END), 0) AS total_spent FROM dbo.orders o WHERE o.user_id = u.id) c";
const OLD_FIELDS = ['id', 'email', 'display_name', 'role', 'created_at', 'last_login', 'is_blacklisted'];
let state, server, base;
const result = rows => ({ recordset: rows, rowsAffected: [rows.length] });

function statsOf(userId) {
  const done = state.orders.filter(o => o.user_id === userId && o.status === 'completed');
  return { completed: done.length, spent: done.reduce((n, o) => n + o.total_amount, 0) };
}
function expectedSegment(count) {
  if (count >= 8) return 'loyal';
  if (count >= 3) return 'occasional';
  return 'walkin';
}
function customersIn(segment) {
  return state.users.filter(u => u.role === 'customer' && expectedSegment(statsOf(u.id).completed) === segment);
}
function assertNoLiteralSegment(q) {
  assert.doesNotMatch(q.split(SEG_SQL).join(''), /'(walkin|occasional|loyal)'/);
}

class Transaction { async begin() {} async commit() {} async rollback() {} }
class Request {
  constructor() { this.params = {}; }
  input(name, type, value) { this.params[name] = value; return this; }
  async query(raw) {
    const q = raw.replace(/\s+/g, ' ').trim(), p = this.params;
    if (q.startsWith('SELECT id FROM dbo.users WITH')) return result([{ id: 99 }]);
    if (q.startsWith('MERGE dbo.users')) return result([{ id: 99, role: state.role }]);
    state.queries.push({ q, p });
    if (state.fail) throw Object.assign(new Error('PRIVATE_DATABASE_DETAIL'), { code: 'EQUERY' });
    assert.doesNotMatch(q, /firebase_uid|password|token|credential/i);
    assertNoLiteralSegment(q);
    const filtered = q.includes(`WHERE u.role = 'customer' AND ${SEG_SQL} = @segment`);
    assert.equal(filtered, Object.hasOwn(p, 'segment'));
    const rows = filtered ? customersIn(p.segment) : state.users;
    if (q === 'SELECT COUNT(*) AS total FROM dbo.users;') return result([{ total: state.users.length }]);
    if (q.startsWith('SELECT COUNT(*) AS total ')) {
      assert.ok(filtered);
      assert.ok(q.includes(STATS_APPLY));
      return result([{ total: rows.length }]);
    }
    if (q.includes('GROUP BY')) {
      assert.ok(q.includes(STATS_APPLY));
      assert.ok(q.includes(`SELECT ${SEG_SQL} AS segment, COUNT(*) AS customers`));
      assert.ok(q.includes(`WHERE u.role = 'customer' GROUP BY ${SEG_SQL}`));
      assert.ok(!Object.hasOwn(p, 'segment'));
      const groups = {};
      for (const u of state.users.filter(x => x.role === 'customer')) {
        const s = expectedSegment(statsOf(u.id).completed);
        groups[s] = (groups[s] || 0) + 1;
      }
      return result(Object.entries(groups).map(([segment, customers]) => ({ segment, customers })));
    }
    assert.ok(q.startsWith('SELECT u.id, u.email, u.display_name, u.role, u.created_at, u.last_login, u.IsBlacklisted AS is_blacklisted,'));
    assert.ok(q.includes(STATS_APPLY));
    assert.ok(q.includes(`CASE WHEN u.role = 'customer' THEN ${SEG_SQL} END AS segment`));
    assert.match(q, /ORDER BY u\.created_at DESC, u\.id DESC OFFSET @offset ROWS FETCH NEXT @limit ROWS ONLY;$/);
    assert.ok(Number.isInteger(p.offset) && p.offset >= 0);
    assert.ok(p.limit >= 1 && p.limit <= 100);
    return result([...rows]
      .sort((a, b) => b.created_at.localeCompare(a.created_at) || b.id - a.id)
      .slice(p.offset, p.offset + p.limit)
      .map(u => {
        const s = statsOf(u.id), customer = u.role === 'customer';
        return { ...Object.fromEntries(OLD_FIELDS.map(k => [k, u[k]])),
          segment: customer ? expectedSegment(s.completed) : null,
          completed_orders: customer ? s.completed : null,
          total_spent: customer ? s.spent : null };
      }));
  }
}
require.cache[require.resolve('../db')] = { exports: {
  getPool: async () => ({ request: () => new Request() }), sql: { ...realSql, Request, Transaction }
} };
require.cache[require.resolve('../firebase')] = { exports: { getAuth: () => ({
  async verifyIdToken(token, revoked) {
    assert.equal(revoked, true);
    if (token !== 'active') throw Object.assign(new Error('private token'), { code: 'auth/id-token-expired' });
    return { uid: 'admin-test', email_verified: false };
  }
}) } };
const app = express();
app.use('/api/admin', require('../routes/admin'));
before(async () => {
  server = app.listen(0, '127.0.0.1');
  await new Promise(resolve => server.once('listening', resolve));
  base = 'http://127.0.0.1:' + server.address().port;
});
after(async () => { await new Promise(resolve => server.close(resolve)); });

function user(id, role, extra = {}) {
  return { id, email: id + '@example.test', display_name: 'User ' + id, role,
    created_at: '2026-10-' + String(10 + id).padStart(2, '0'), last_login: null,
    is_blacklisted: false, firebase_uid: 'PRIVATE_UID', password: 'PRIVATE_PASSWORD', ...extra };
}
function addOrders(userId, status, count, amount) {
  for (let i = 0; i < count; i++) {
    state.orders.push({ id: state.orders.length + 1, user_id: userId, status, total_amount: amount });
  }
}
beforeEach(() => {
  state = { role: 'admin', queries: [], orders: [], users: [
    user(1, 'customer'),
    user(2, 'customer'),
    user(3, 'customer', { is_blacklisted: true }),
    user(4, 'customer'),
    user(5, 'customer'),
    user(6, 'admin'),
    user(7, 'staff'),
  ] };
  addOrders(2, 'completed', 2, 100000);
  addOrders(2, 'shipping', 3, 999000);
  addOrders(3, 'completed', 3, 200000);
  addOrders(3, 'cancelled', 5, 999000);
  addOrders(4, 'completed', 7, 50000);
  addOrders(4, 'pending', 2, 999000);
  addOrders(5, 'completed', 8, 10000);
  addOrders(6, 'completed', 9, 70000);
  addOrders(7, 'completed', 4, 30000);
});
async function call(path, token = 'active') {
  const response = await fetch(base + path, { headers: { Authorization: 'Bearer ' + token } });
  return { status: response.status, body: await response.json() };
}

test('list without segment keeps old fields and adds segment, completed orders and total spent', async () => {
  const r = await call('/api/admin/users');
  assert.equal(r.status, 200);
  assert.deepEqual(Object.keys(r.body), ['page', 'limit', 'total', 'total_pages', 'segment_counts', 'users']);
  assert.equal(r.body.page, 1);
  assert.equal(r.body.limit, 20);
  assert.equal(r.body.total, 7);
  assert.equal(r.body.total_pages, 1);
  assert.deepEqual(r.body.users.map(u => u.id), [7, 6, 5, 4, 3, 2, 1]);
  const byId = Object.fromEntries(r.body.users.map(u => [u.id, u]));
  for (const u of r.body.users) {
    const source = state.users.find(x => x.id === u.id);
    for (const k of OLD_FIELDS) assert.deepEqual(u[k], source[k]);
    assert.ok(!('firebase_uid' in u) && !('password' in u));
  }
  assert.deepEqual([byId[1].segment, byId[1].completed_orders, byId[1].total_spent], ['walkin', 0, 0]);
  assert.deepEqual([byId[2].segment, byId[2].completed_orders, byId[2].total_spent], ['walkin', 2, 200000]);
  assert.deepEqual([byId[3].segment, byId[3].completed_orders, byId[3].total_spent], ['occasional', 3, 600000]);
  assert.deepEqual([byId[4].segment, byId[4].completed_orders, byId[4].total_spent], ['occasional', 7, 350000]);
  assert.deepEqual([byId[5].segment, byId[5].completed_orders, byId[5].total_spent], ['loyal', 8, 80000]);
  for (const id of [6, 7]) {
    assert.deepEqual([byId[id].segment, byId[id].completed_orders, byId[id].total_spent], [null, null, null]);
  }
  assert.equal(state.queries.length, 3);
  assert.ok(state.queries.every(x => !Object.hasOwn(x.p, 'segment')));
});

test('empty segment parameter lists every account', async () => {
  const r = await call('/api/admin/users?segment=');
  assert.equal(r.status, 200);
  assert.equal(r.body.total, 7);
  assert.deepEqual(r.body.users.map(u => u.role).sort(), ['admin', 'customer', 'customer', 'customer', 'customer', 'customer', 'staff']);
  assert.equal(state.queries.length, 3);
});

for (const [segment, ids] of [['walkin', [2, 1]], ['occasional', [4, 3]], ['loyal', [5]]]) {
  test('segment filter returns only customers of ' + segment, async () => {
    const r = await call('/api/admin/users?segment=' + segment);
    assert.equal(r.status, 200);
    assert.deepEqual(r.body.users.map(u => u.id), ids);
    assert.ok(r.body.users.every(u => u.role === 'customer' && u.segment === segment));
    assert.equal(r.body.total, ids.length);
    assert.equal(r.body.total_pages, 1);
    assert.equal(state.queries.length, 3);
    const withParam = state.queries.filter(x => Object.hasOwn(x.p, 'segment'));
    assert.equal(withParam.length, 2);
    assert.ok(withParam.every(x => x.p.segment === segment));
  });
}

test('segment filter includes blacklisted customers', async () => {
  const r = await call('/api/admin/users?segment=occasional');
  assert.equal(r.body.users.find(u => u.id === 3).is_blacklisted, true);
});

test('admin and staff with completed orders never appear in a segment', async () => {
  const r = await call('/api/admin/users?segment=loyal');
  assert.ok(!r.body.users.some(u => u.id === 6 || u.id === 7));
  const occasional = await call('/api/admin/users?segment=occasional');
  assert.ok(!occasional.body.users.some(u => u.id === 7));
});

test('segment filter keeps page, limit and order', async () => {
  const first = await call('/api/admin/users?segment=occasional&limit=1&page=1');
  const second = await call('/api/admin/users?segment=occasional&limit=1&page=2');
  const third = await call('/api/admin/users?segment=occasional&limit=1&page=3');
  assert.deepEqual([first.body.users.map(u => u.id), second.body.users.map(u => u.id), third.body.users], [[4], [3], []]);
  for (const r of [first, second, third]) {
    assert.equal(r.body.limit, 1);
    assert.equal(r.body.total, 2);
    assert.equal(r.body.total_pages, 2);
  }
  assert.equal(second.body.page, 2);
});

for (const query of ['segment=vip', 'segment=LOYAL', 'segment=%20loyal', 'segment=loyal&segment=walkin',
  'segment=loyal&segment=loyal', 'segment=walkin&segment=']) {
  test('invalid segment is rejected before any query: ' + query, async () => {
    const r = await call('/api/admin/users?' + query);
    assert.equal(r.status, 400);
    assert.deepEqual(r.body, { status: 'error', message: 'Nhóm khách hàng không hợp lệ' });
    assert.equal(state.queries.length, 0);
  });
}

test('segment counts always have all three keys and ignore the filter and page', async () => {
  state.users = state.users.filter(u => u.id !== 5);
  const expected = { walkin: 2, occasional: 2, loyal: 0 };
  for (const query of ['', '?page=2&limit=1', '?segment=walkin', '?segment=loyal', '?segment=occasional&limit=1&page=2']) {
    const r = await call('/api/admin/users' + query);
    assert.equal(r.status, 200);
    assert.deepEqual(r.body.segment_counts, expected);
  }
  const loyal = await call('/api/admin/users?segment=loyal');
  assert.equal(loyal.body.total, 0);
  assert.equal(loyal.body.total_pages, 0);
  assert.deepEqual(loyal.body.users, []);
});

test('segment counts are zero when there are no customers', async () => {
  state.users = state.users.filter(u => u.role !== 'customer');
  const r = await call('/api/admin/users');
  assert.deepEqual(r.body.segment_counts, { walkin: 0, occasional: 0, loyal: 0 });
});

test('staff can list users by segment', async () => {
  state.role = 'staff';
  const r = await call('/api/admin/users?segment=walkin');
  assert.equal(r.status, 200);
  assert.deepEqual(r.body.users.map(u => u.id), [2, 1]);
});

test('customer is rejected without running list queries', async () => {
  state.role = 'customer';
  for (const query of ['', '?segment=loyal']) {
    const r = await call('/api/admin/users' + query);
    assert.equal(r.status, 403);
  }
  assert.equal(state.queries.length, 0);
});

test('missing token is rejected', async () => {
  const r = await call('/api/admin/users?segment=loyal', 'expired');
  assert.equal(r.status, 401);
  assert.equal(state.queries.length, 0);
});

test('database error returns the existing 500 message', async () => {
  state.fail = true;
  for (const query of ['', '?segment=loyal']) {
    const r = await call('/api/admin/users' + query);
    assert.equal(r.status, 500);
    assert.deepEqual(r.body, { status: 'error', message: 'Không tải được danh sách người dùng' });
    assert.doesNotMatch(JSON.stringify(r.body), /PRIVATE_DATABASE_DETAIL/);
  }
});
