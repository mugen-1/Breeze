'use strict';

const { test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const express = require('express');
const realSql = require('mssql');

const GROUPS = ['returns', 'shipping', 'orders', 'shopping', 'account'];
const LIST_SQL = 'SELECT f.id, f.group_code, f.question_vi, f.question_en, f.answer_vi, f.answer_en FROM dbo.faqs f ORDER BY '
  + "CASE f.group_code WHEN 'returns' THEN 1 WHEN 'shipping' THEN 2 WHEN 'orders' THEN 3 WHEN 'shopping' THEN 4 WHEN 'account' THEN 5 END, "
  + 'f.display_order, f.id;';
const XSS = '<img src=x onerror=alert(1)>';
let faqs, queries, failSql;
class Request {
  async query(raw) {
    const q = raw.replace(/\s+/g, ' ').trim();
    queries.push(q);
    if (failSql) throw new Error('PRIVATE_SQL_DETAIL Invalid object name dbo.faqs');
    assert.equal(q, LIST_SQL);
    const sorted = faqs.slice().sort((a, b) => GROUPS.indexOf(a.group_code) - GROUPS.indexOf(b.group_code)
      || a.display_order - b.display_order || a.id - b.id);
    return { recordset: sorted, recordsets: [sorted], rowsAffected: [sorted.length] };
  }
}
require.cache[require.resolve('../db')] = { exports: { sql: realSql, getPool: async () => ({ request: () => new Request() }) } };
const app = express();
app.use('/api/faqs', require('../routes/faqs'));
let server, base;
before(async () => {
  server = app.listen(0, '127.0.0.1');
  await new Promise(resolve => server.once('listening', resolve));
  base = 'http://127.0.0.1:' + server.address().port + '/api/faqs';
});
after(async () => { await new Promise(resolve => server.close(resolve)); });

const faq = (id, group, order, over = {}) => ({ id, group_code: group, question_vi: 'Hỏi ' + id, question_en: 'Q ' + id,
  answer_vi: 'Đáp ' + id, answer_en: 'A ' + id, display_order: order, created_at: new Date(0), updated_at: new Date(0), ...over });
beforeEach(() => {
  queries = []; failSql = false;
  faqs = [faq(1, 'account', 0), faq(2, 'returns', 20), faq(3, 'shopping', 5), faq(9, 'returns', 10), faq(4, 'returns', 10),
    faq(5, 'orders', 1, { question_en: null, answer_en: null, answer_vi: XSS }), faq(6, 'shipping', 9999)];
});
const get = async (headers = {}) => {
  const r = await fetch(base, { headers });
  const text = await r.text();
  return { status: r.status, cache: r.headers.get('cache-control'), text, body: JSON.parse(text) };
};

test('GET /api/faqs không cần token: 200, no-store, sắp theo nhóm -> display_order -> id', async () => {
  for (const headers of [{}, { Authorization: 'Bearer rác' }]) {
    const r = await get(headers);
    assert.deepEqual([r.status, r.cache, r.body.status], [200, 'no-store', 'ok']);
    assert.deepEqual(Object.keys(r.body), ['status', 'faqs']);
    assert.deepEqual(r.body.faqs.map(f => f.id), [4, 9, 2, 6, 5, 3, 1]);
  }
  assert.equal(queries.length, 2, 'mỗi lần gọi đúng 1 câu SQL');
});

test('mỗi câu chỉ có 6 khoá, không lộ display_order / created_at / updated_at', async () => {
  const r = await get();
  for (const f of r.body.faqs) assert.deepEqual(Object.keys(f), ['id', 'group_code', 'question_vi', 'question_en', 'answer_vi', 'answer_en']);
  assert.doesNotMatch(r.text, /display_order|created_at|updated_at/);
});

test('tiếng Anh trống trả null; HTML trả nguyên văn', async () => {
  const f = (await get()).body.faqs.find(x => x.id === 5);
  assert.deepEqual(f, { id: 5, group_code: 'orders', question_vi: 'Hỏi 5', question_en: null, answer_vi: XSS, answer_en: null });
});

test('bảng trống -> mảng rỗng', async () => {
  faqs = [];
  assert.deepEqual((await get()).body, { status: 'ok', faqs: [] });
});

test('lỗi DB -> 500 thông báo chung, không lộ chi tiết, vẫn no-store', async t => {
  t.mock.method(console, 'error', () => {});
  failSql = true;
  const r = await get();
  assert.deepEqual([r.status, r.cache, r.body], [500, 'no-store', { status: 'error', message: 'Không tải được câu hỏi thường gặp' }]);
  assert.doesNotMatch(r.text, /PRIVATE|dbo\./);
});

test('server.js mount /api/faqs sau rate limit chung, không thêm bucket riêng', () => {
  const src = fs.readFileSync(path.join(__dirname, '..', 'server.js'), 'utf8');
  const limiter = src.indexOf("app.use('/api', buildApiLimiter());");
  const mount = src.indexOf("app.use('/api/faqs', faqsRouter);");
  assert.ok(limiter > 0 && mount > limiter);
  assert.doesNotMatch(fs.readFileSync(path.join(__dirname, '..', 'middleware', 'security.js'), 'utf8'), /faqs/);
});
