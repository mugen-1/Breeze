'use strict';
const { test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');
const realSql = require('mssql');

const SQL_SECRET = 'Invalid object name dbo.flash_sales_bi_mat';
let state;
const config = { PROMO_NAME_OVERRIDE: '', PROMO_FALLBACK_NAME: 'Flash Sale' };

class Request {
  input() { return this; }
  async query(raw) {
    state.queries.push(raw);
    if (state.failQuery) throw Object.assign(new Error(SQL_SECRET), { number: 208 });
    return { recordset: state.rows, rowsAffected: [state.rows.length] };
  }
}
const pool = { request: () => new Request() };
require.cache[require.resolve('../db')] = { exports: { sql: realSql, getPool: async () => {
  state.getPoolCalls++;
  if (state.failPool) throw Object.assign(new Error(SQL_SECRET), { code: 'ESOCKET' });
  return pool;
} } };
require.cache[require.resolve('../firebase')] = { exports: {
  getAuth: () => ({ async verifyIdToken() { state.verifyCalls++; throw Object.assign(new Error('PRIVATE_TOKEN'), { code: 'auth/invalid-id-token' }); } }),
} };
require.cache[require.resolve('../config/chat-promo')] = { exports: config };

const app = express();
app.use(express.json());
app.use('/api/support', require('../routes/support'));
let server, base;
before(async () => {
  server = app.listen(0, '127.0.0.1');
  await new Promise(resolve => server.once('listening', resolve));
  base = 'http://127.0.0.1:' + server.address().port + '/api/support';
});
after(async () => { await new Promise(resolve => server.close(resolve)); });
beforeEach(() => {
  state = { queries: [], rows: [], failQuery: false, failPool: false, getPoolCalls: 0, verifyCalls: 0 };
  config.PROMO_NAME_OVERRIDE = '';
  config.PROMO_FALLBACK_NAME = 'Flash Sale';
});

async function get(path = '/promo', headers = {}) {
  const r = await fetch(base + path, { headers });
  const raw = await r.text();
  return { status: r.status, cache: r.headers.get('cache-control'), raw, body: JSON.parse(raw) };
}
const text = name => 'hiện tại chúng tôi đang có chương trình ' + name + '.';

test('200: tên chương trình mới nhất từ DB, đúng body, no-store, một câu SQL dùng giờ SQL', async () => {
  state.rows = [{ name: 'Sale trưa' }];
  const r = await get();
  assert.deepEqual([r.status, r.cache], [200, 'no-store']);
  assert.deepEqual(r.body, { text: text('Sale trưa'), name: 'Sale trưa' });
  assert.deepEqual(Object.keys(r.body), ['text', 'name']);
  assert.equal(state.queries.length, 1);
  const q = state.queries[0].replace(/\s+/g, ' ').trim();
  assert.ok(q.startsWith('DECLARE @now DATETIME2(3) = SYSUTCDATETIME(); SELECT TOP (1) lv.name FROM dbo.flash_sales fs'), q);
  assert.equal((q.match(/SYSUTCDATETIME\(\)/g) || []).length, 1);
  assert.ok(q.includes('WHERE flash_sale_id = fs.id AND version_no = 1) v1'));
  assert.ok(q.includes('ORDER BY version_no DESC) lv'));
  assert.ok(q.endsWith('WHERE v1.valid_from <= @now AND (fs.stopped_at IS NULL OR fs.stopped_at > @now) ORDER BY fs.created_at DESC, fs.id DESC;'), q);
});

test('200: không có chương trình đang chạy -> tên fallback', async () => {
  const r = await get();
  assert.deepEqual([r.status, r.body], [200, { text: text('Flash Sale'), name: 'Flash Sale' }]);
});

test('khách vãng lai, cookie khách hỏng, header Authorization bất kỳ: không verify token, không 401/403', async () => {
  state.rows = [{ name: 'Sale trưa' }];
  for (const headers of [{}, { Authorization: 'Bearer rác' }, { Authorization: '' }, { Cookie: 'breeze_support_guest=hong' }]) {
    const r = await get('/promo', headers);
    assert.deepEqual([r.status, r.body.name], [200, 'Sale trưa'], JSON.stringify(headers));
  }
  assert.equal(state.verifyCalls, 0);
});

for (const qs of ['?a=1', '?a', '?name=x&text=y', '?x[]=1']) {
  test('có query string -> 400 SUPPORT_INVALID_INPUT, không đụng DB: ' + qs, async () => {
    const r = await get('/promo' + qs);
    assert.deepEqual([r.status, r.cache], [400, 'no-store']);
    assert.deepEqual(r.body, { status: 'error', code: 'SUPPORT_INVALID_INPUT', message: 'Dữ liệu chat không hợp lệ' });
    assert.deepEqual([state.getPoolCalls, state.queries.length], [0, 0]);
  });
}

for (const where of ['query', 'pool']) {
  test('DB lỗi (' + where + ') -> 500 SUPPORT_PROMO_UNAVAILABLE, không lộ chi tiết SQL', async (t) => {
    const error = t.mock.method(console, 'error', () => {});
    if (where === 'query') state.failQuery = true; else state.failPool = true;
    const r = await get();
    assert.deepEqual([r.status, r.cache], [500, 'no-store']);
    assert.deepEqual(r.body, { status: 'error', code: 'SUPPORT_PROMO_UNAVAILABLE', message: 'Không tải được chương trình' });
    assert.ok(!r.raw.includes('flash_sales') && !r.raw.includes('Invalid object'), r.raw);
    assert.equal(error.mock.callCount(), 1);
    const logged = error.mock.calls[0].arguments.join(' ');
    assert.ok(!logged.includes(SQL_SECRET), logged);
  });
}

test('override hợp lệ -> không gọi getPool, không query; tên override đã trim', async () => {
  config.PROMO_NAME_OVERRIDE = '  Tết rộn ràng  ';
  state.rows = [{ name: 'Sale trưa' }];
  const r = await get();
  assert.deepEqual([r.status, r.body], [200, { text: text('Tết rộn ràng'), name: 'Tết rộn ràng' }]);
  assert.deepEqual([state.getPoolCalls, state.queries.length], [0, 0]);
  state.failPool = true;
  assert.equal((await get()).status, 200, 'DB sập vẫn trả override');
});

test('override không hợp lệ -> bỏ qua, đọc DB như không có override', async (t) => {
  t.mock.method(console, 'warn', () => {});
  config.PROMO_NAME_OVERRIDE = 'x'.repeat(121);
  state.rows = [{ name: 'Sale trưa' }];
  const r = await get();
  assert.deepEqual([r.status, r.body.name], [200, 'Sale trưa']);
  assert.deepEqual([state.getPoolCalls, state.queries.length], [1, 1]);
});
