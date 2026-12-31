'use strict';

const { test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const express = require('express');
const realSql = require('mssql');

const GROUPS = ['returns', 'shipping', 'orders', 'shopping', 'account'];
const FIELDS = ['group_code', 'question_vi', 'question_en', 'answer_vi', 'answer_en', 'display_order'];
const COLS = ['id', ...FIELDS, 'created_at', 'updated_at'];
const LIST = COLS.map(c => 'f.' + c).join(', ');
const OUTPUT = COLS.map(c => 'INSERTED.' + c).join(', ');
const ORDER_SQL = "ORDER BY CASE f.group_code WHEN 'returns' THEN 1 WHEN 'shipping' THEN 2 WHEN 'orders' THEN 3 WHEN 'shopping' THEN 4 "
  + "WHEN 'account' THEN 5 END, f.display_order, f.id OFFSET ((@actualPage - 1) * @limit) ROWS FETCH NEXT @limit ROWS ONLY;";
const DETAIL_SQL = `SELECT ${LIST} FROM dbo.faqs f WHERE f.id = @id;`;
const LOCK_SQL = `SELECT ${LIST} FROM dbo.faqs f WITH (UPDLOCK, HOLDLOCK) WHERE f.id = @id;`;
const INSERT_SQL = `INSERT INTO dbo.faqs (${FIELDS.join(', ')}) OUTPUT ${OUTPUT} VALUES (${FIELDS.map(f => '@' + f).join(', ')});`;
const UPDATE_SQL = `UPDATE dbo.faqs SET ${FIELDS.map(f => `${f} = @${f}`).join(', ')}, updated_at = SYSUTCDATETIME() OUTPUT ${OUTPUT} WHERE id = @id;`;
const DELETE_SQL = 'DELETE FROM dbo.faqs WHERE id = @id;';
const USERS = { admin: 1, staff: 2, customer: 3 };

let db, role, failAudit, failSql, routeSql, finished;
const rs = (recordset = [], recordsets, affected) => ({ recordset, recordsets: recordsets || [recordset],
  rowsAffected: [affected === undefined ? recordset.length : affected] });
const escRe = s => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
function like(value, pattern) {
  if (value == null) return false;
  let re = '';
  for (let i = 0; i < pattern.length; i++) {
    const c = pattern[i];
    if (c === '%') re += '.*';
    else if (c === '_') re += '.';
    else if (c === '[') { const j = pattern.indexOf(']', i + 2); re += escRe(pattern.slice(i + 1, j)); i = j; }
    else re += escRe(c);
  }
  return new RegExp('^' + re + '$', 'is').test(value);
}
const NOW = new Date('2026-12-29T05:00:00.000Z');

class Transaction extends EventEmitter {
  async begin() { this.data = structuredClone(db); this.faq = false; }
  async commit() { db = this.data; this.data = null; if (this.faq) finished.push('commit'); }
  async rollback() { this.data = null; if (this.faq) finished.push('rollback'); }
}
class Request {
  constructor(tx) { this.tx = tx; this.p = {}; this.types = {}; }
  input(name, type, value) { this.p[name] = value; this.types[name] = type; return this; }
  async query(raw) {
    const q = raw.replace(/\s+/g, ' ').trim(), p = this.p;
    if (q.startsWith('INSERT INTO dbo.SecurityEvents')) return rs([]);
    if (q.startsWith('SELECT id FROM dbo.users WITH')) return rs([{ id: USERS[role] }]);
    if (q.startsWith('MERGE dbo.users')) {
      return rs([{ id: USERS[role], firebase_uid: 'faq-test', email: role + '@example.test', display_name: role, role, created_at: null,
        last_login: null, phone: null, dob: null, gender: null, country: null, avatar_url: null, is_blacklisted: false }]);
    }
    const d = this.tx ? this.tx.data : db;
    if (!d) throw new Error('SQL sau commit/rollback');
    routeSql.push({ q, p, tx: !!this.tx });
    if (failSql) throw new Error('PRIVATE_SQL_DETAIL');
    if (q.startsWith('INSERT INTO dbo.audit_logs')) {
      assert.ok(this.tx && this.tx.faq, 'audit phải chạy trong transaction của thao tác');
      if (failAudit) throw new Error('audit giả lỗi');
      d.audit.push({ ...p });
      return rs([{ id: String(d.audit.length) }]);
    }
    if (q.startsWith('DECLARE @total INT = (SELECT COUNT(*) FROM dbo.faqs f')) {
      assert.ok(q.endsWith(ORDER_SQL), q);
      let list = d.faqs.slice();
      if (q.includes('f.group_code = @group')) list = list.filter(f => f.group_code === p.group);
      if (q.includes('(f.question_vi LIKE @q OR f.question_en LIKE @q)')) list = list.filter(f => like(f.question_vi, p.q) || like(f.question_en, p.q));
      list.sort((a, b) => GROUPS.indexOf(a.group_code) - GROUPS.indexOf(b.group_code) || a.display_order - b.display_order || a.id - b.id);
      const total = list.length, page = total === 0 ? 1 : Math.min(p.page, Math.ceil(total / p.limit));
      const rows = list.slice((page - 1) * p.limit, page * p.limit);
      return rs(rows, [[{ total, page }], rows]);
    }
    if (q === DETAIL_SQL) return rs(d.faqs.filter(f => f.id === p.id));
    assert.ok(this.tx, 'phải chạy trong transaction: ' + q);
    this.tx.faq = true;
    if (q === LOCK_SQL) return rs(d.faqs.filter(f => f.id === p.id));
    if (q === INSERT_SQL) {
      const row = { id: d.nextId++, ...Object.fromEntries(FIELDS.map(f => [f, p[f]])), created_at: NOW, updated_at: NOW };
      d.faqs.push(row);
      return rs([row]);
    }
    if (q === UPDATE_SQL) {
      const row = d.faqs.find(f => f.id === p.id);
      if (!row) return rs([]);
      for (const f of FIELDS) row[f] = p[f];
      row.updated_at = NOW;
      return rs([row]);
    }
    if (q === DELETE_SQL) {
      const n = d.faqs.length;
      d.faqs = d.faqs.filter(f => f.id !== p.id);
      return rs([], undefined, n - d.faqs.length);
    }
    throw new Error('Unexpected SQL: ' + q);
  }
}
require.cache[require.resolve('../db')] = { exports: {
  sql: { ...realSql, Transaction, Request }, getPool: async () => ({ request: () => new Request(null) }),
} };
require.cache[require.resolve('../firebase')] = { exports: { getAuth: () => ({ async verifyIdToken(token) {
  if (token !== 'active') throw Object.assign(Error('PRIVATE_TOKEN'), { code: 'auth/invalid-id-token' });
  return { uid: 'faq-test', email: role + '@example.test', email_verified: false };
} }) } };
const app = express();
app.use(require('../middleware/securityLogger').securityLogger);
app.use(express.json());
app.use('/api/admin', require('../routes/admin'));
let server, base;
const savedAdmins = process.env.ADMIN_EMAILS;
before(async () => {
  process.env.ADMIN_EMAILS = '';
  server = app.listen(0, '127.0.0.1');
  await new Promise(resolve => server.once('listening', resolve));
  base = 'http://127.0.0.1:' + server.address().port + '/api/admin/faqs';
});
after(async () => {
  if (savedAdmins === undefined) delete process.env.ADMIN_EMAILS; else process.env.ADMIN_EMAILS = savedAdmins;
  await new Promise(resolve => server.close(resolve));
});

const OLD = new Date('2026-01-01T00:00:00.000Z');
const seed = (id, group, order, over = {}) => ({ id, group_code: group, question_vi: 'Hỏi ' + id, question_en: 'Ask ' + id,
  answer_vi: 'Đáp ' + id, answer_en: 'Answer ' + id, display_order: order, created_at: OLD, updated_at: OLD, ...over });
const XSS = '<img src=x onerror=alert(1)>';
const body = (over = {}) => ({ group_code: 'orders', question_vi: 'Câu mới?', question_en: 'New?', answer_vi: 'Trả lời', answer_en: 'Reply',
  display_order: 15, ...over });
const bodyOf = row => Object.fromEntries(FIELDS.map(f => [f, row[f]]));
beforeEach(() => {
  db = { audit: [], nextId: 20, faqs: [seed(1, 'account', 0), seed(2, 'returns', 20, { question_vi: 'Giảm 50%_[a] không?' }), seed(3, 'shopping', 5),
    seed(9, 'returns', 10), seed(4, 'returns', 10, { question_en: null, answer_en: null }), seed(6, 'shipping', 9999)] };
  role = 'admin'; failAudit = false; failSql = false; routeSql = []; finished = [];
});
const call = async (method, tail = '', data, token = 'active') => {
  const r = await fetch(base + tail, { method, headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: 'Bearer ' + token } : {}) },
    ...(data === undefined ? {} : { body: JSON.stringify(data) }) });
  return { status: r.status, body: await r.json(), cache: r.headers.get('cache-control') };
};
const quiet = t => t.mock.method(console, 'error', () => {});
const ERROR_500 = { status: 'error', code: 'FAQ_ADMIN_ERROR', message: 'Không xử lý được câu hỏi thường gặp. Vui lòng thử lại' };
const NOT_FOUND = { status: 'error', code: 'FAQ_NOT_FOUND', message: 'Không tìm thấy câu hỏi' };
const FORBIDDEN = { status: 'error', code: 'FORBIDDEN', message: 'Tài khoản không có quyền thực hiện thao tác này' };
const oneLog = (action, id) => {
  assert.equal(db.audit.length, 1, 'đúng 1 dòng audit');
  const a = db.audit[0];
  assert.deepEqual([a.action, a.entity_type, a.entity_id, a.actor_user_id, a.actor_role, a.before_json, a.after_json],
    [action, 'faq', String(id), USERS[role], role, null, null]);
};
const WRITES = [['POST', '', body()], ['PUT', '/2', body()], ['DELETE', '/2', undefined]];

test('GET /: sắp theo nhóm -> display_order -> id, đủ mọi cột, no-store; staff cũng xem được', async () => {
  for (const who of ['admin', 'staff']) {
    role = who;
    const r = await call('GET');
    assert.deepEqual([r.status, r.cache], [200, 'no-store']);
    const { faqs, ...meta } = r.body;
    assert.deepEqual(meta, { status: 'ok', page: 1, limit: 20, total: 6, totalPages: 1 });
    assert.deepEqual(faqs.map(f => f.id), [4, 9, 2, 6, 3, 1]);
    assert.deepEqual(faqs[0], { ...seed(4, 'returns', 10, { question_en: null, answer_en: null }),
      created_at: OLD.toISOString(), updated_at: OLD.toISOString() });
  }
  assert.equal(db.audit.length, 0, 'đọc không ghi log');
});

test('GET /: lọc group, tìm q trong câu hỏi VI và EN, % _ [ khớp nguyên văn, qua tham số', async () => {
  const ids = async query => (await call('GET', query)).body.faqs.map(f => f.id);
  assert.deepEqual(await ids('?group=returns'), [4, 9, 2]);
  assert.deepEqual(await ids('?q=' + encodeURIComponent('HỎI 3')), [3], 'VI');
  assert.deepEqual(await ids('?q=ask'), [9, 2, 6, 3, 1], 'EN');
  assert.deepEqual(await ids('?q=' + encodeURIComponent('50%_[a]')), [2]);
  assert.deepEqual(await ids('?q=' + encodeURIComponent('5_%')), []);
  assert.deepEqual(await ids('?q=' + encodeURIComponent('Đáp')), [], 'không tìm trong câu trả lời');
  assert.deepEqual(await ids('?q=ask&group=returns'), [9, 2]);
  assert.ok(routeSql.every(x => !x.q.includes('50%') && !x.q.includes("'%")), 'q đi qua tham số');
});

test('GET /: phân trang giống voucher, trang quá lớn về trang cuối; tham số sai -> 400', async () => {
  const p2 = (await call('GET', '?limit=4&page=2')).body;
  assert.deepEqual([p2.page, p2.limit, p2.total, p2.totalPages, p2.faqs.map(f => f.id)], [2, 4, 6, 2, [3, 1]]);
  assert.equal((await call('GET', '?limit=4&page=99')).body.page, 2);
  const none = (await call('GET', '?group=orders')).body;
  assert.deepEqual([none.page, none.total, none.totalPages, none.faqs], [1, 0, 0, []]);
  for (const [query, field] of [['?page=0', 'page'], ['?limit=51', 'limit'], ['?group=payment', 'group'], ['?q=' + 'a'.repeat(101), 'q'], ['?q=a&q=b', 'q']]) {
    const r = await call('GET', query);
    assert.deepEqual([r.status, r.body.code, r.body.field], [400, 'FAQ_INVALID_INPUT', field], query);
  }
});

test('GET /:id: 200 đủ cột; không có -> 404 FAQ_NOT_FOUND; id sai -> 400', async () => {
  const r = await call('GET', '/3');
  assert.deepEqual([r.status, r.body], [200, { status: 'ok', faq: { ...seed(3, 'shopping', 5), created_at: OLD.toISOString(), updated_at: OLD.toISOString() } }]);
  const missing = await call('GET', '/999');
  assert.deepEqual([missing.status, missing.body], [404, NOT_FOUND]);
  for (const id of ['0', 'abc', '2147483648']) {
    const bad = await call('GET', '/' + id);
    assert.deepEqual([bad.status, bad.body.code, bad.body.field], [400, 'FAQ_INVALID_INPUT', 'id']);
  }
});

test('POST: 201, lưu nguyên văn HTML, EN trống thành NULL, xuống dòng thành \\n, đúng 1 dòng log', async () => {
  for (const who of ['admin', 'staff']) {
    role = who; db.audit = []; finished = [];
    const r = await call('POST', '', body({ question_vi: ' ' + XSS + ' ', question_en: '  ', answer_vi: 'a\r\nb' + XSS, answer_en: null }));
    assert.equal(r.status, 201);
    const { id, created_at, updated_at, ...rest } = r.body.faq;
    assert.deepEqual(rest, body({ question_vi: XSS, question_en: null, answer_vi: 'a\nb' + XSS, answer_en: null }));
    assert.deepEqual([created_at, updated_at], [NOW.toISOString(), NOW.toISOString()]);
    assert.deepEqual(bodyOf(db.faqs.find(f => f.id === id)), rest);
    assert.deepEqual(finished, ['commit']);
    oneLog('FAQ_CREATE', id);
  }
});

test('POST / PUT dữ liệu sai -> 400 kèm field, không mở transaction, không ghi gì', async () => {
  for (const [method, tail] of [['POST', ''], ['PUT', '/2']]) {
    for (const [field, value] of [['group_code', 'payment'], ['question_vi', ' '], ['question_vi', 'a\nb'], ['question_en', 'a'.repeat(301)],
      ['answer_vi', null], ['answer_en', 'a'.repeat(2001)], ['display_order', '10'], ['display_order', 10000]]) {
      const r = await call(method, tail, body({ [field]: value }));
      assert.deepEqual([r.status, r.body.status, r.body.code, r.body.field], [400, 'error', 'FAQ_INVALID_INPUT', field], method + ' ' + field);
    }
    const partial = await call(method, tail, { question_vi: 'Chỉ một trường' });
    assert.deepEqual([partial.status, partial.body.field], [400, 'group_code'], 'phải gửi đủ trường');
  }
  assert.deepEqual([routeSql.length, finished, db.audit.length], [0, [], 0]);
});

test('PUT: 200, sửa đủ 6 trường, updated_at đổi, created_at giữ, khoá dòng trước khi sửa, đúng 1 dòng log', async () => {
  role = 'staff';
  const r = await call('PUT', '/2', body());
  assert.deepEqual([r.status, r.body.faq], [200, { id: 2, ...body(), created_at: OLD.toISOString(), updated_at: NOW.toISOString() }]);
  assert.deepEqual(routeSql.map(x => x.q.split(' ')[0]), ['SELECT', 'UPDATE', 'INSERT']);
  assert.equal(routeSql[0].q, LOCK_SQL);
  assert.ok(routeSql.every(x => x.tx));
  assert.deepEqual(finished, ['commit']);
  oneLog('FAQ_UPDATE', 2);
});

test('PUT giống hệt hiện tại (kể cả khác khoảng trắng đầu cuối, EN rỗng thay NULL): 200, không UPDATE, 0 dòng log', async () => {
  const current = db.faqs.find(f => f.id === 4);
  for (const data of [bodyOf(current), { ...bodyOf(current), question_vi: '  Hỏi 4 ', question_en: '', answer_en: ' ' }]) {
    const r = await call('PUT', '/4', data);
    assert.equal(r.status, 200);
    assert.equal(r.body.faq.updated_at, OLD.toISOString());
  }
  assert.deepEqual(routeSql.map(x => x.q), [LOCK_SQL, LOCK_SQL]);
  assert.equal(db.audit.length, 0);
  await call('PUT', '/4', { ...bodyOf(current), question_vi: 'hỏi 4' });
  assert.equal(db.audit.length, 1, 'chỉ khác hoa thường vẫn là thay đổi');
});

test('DELETE: admin xoá hẳn, đúng 1 dòng log; xoá lần hai -> 404, không thêm log', async () => {
  const r = await call('DELETE', '/2');
  assert.deepEqual([r.status, r.body], [200, { status: 'ok', id: 2 }]);
  assert.ok(!db.faqs.some(f => f.id === 2));
  assert.equal(db.faqs.length, 5);
  assert.equal(routeSql[0].q, LOCK_SQL);
  oneLog('FAQ_DELETE', 2);
  const again = await call('DELETE', '/2');
  assert.deepEqual([again.status, again.body, db.audit.length], [404, NOT_FOUND, 1]);
});

test('PUT / DELETE id không tồn tại -> 404, rollback, 0 dòng log; id sai -> 400', async () => {
  for (const [method, data] of [['PUT', body()], ['DELETE', undefined]]) {
    finished = [];
    const r = await call(method, '/999', data);
    assert.deepEqual([r.status, r.body, finished], [404, NOT_FOUND, ['rollback']], method);
    assert.equal((await call(method, '/abc', data)).body.field, 'id');
  }
  assert.equal(db.audit.length, 0);
});

test('staff xoá -> 403, không chạm SQL, câu hỏi còn nguyên', async () => {
  role = 'staff';
  const r = await call('DELETE', '/2');
  assert.deepEqual([r.status, r.body], [403, FORBIDDEN]);
  assert.deepEqual([routeSql.length, db.faqs.length, db.audit.length], [0, 6, 0]);
});

test('khách -> 403, không token / token sai -> 401, ở mọi route', async () => {
  for (const [method, tail, data] of [['GET', ''], ['GET', '/2'], ...WRITES]) {
    role = 'customer';
    assert.equal((await call(method, tail, data)).status, 403, method + tail);
    role = 'admin';
    assert.equal((await call(method, tail, data, null)).status, 401, method + tail);
    assert.equal((await call(method, tail, data, 'expired')).status, 401, method + tail);
  }
  assert.equal(routeSql.length, 0);
});

test('audit lỗi -> 500, rollback, dữ liệu không đổi, không lộ chi tiết', async t => {
  quiet(t);
  failAudit = true;
  const before = structuredClone(db.faqs);
  for (const [method, tail, data] of WRITES) {
    finished = [];
    const r = await call(method, tail, data);
    assert.deepEqual([r.status, r.body, finished], [500, ERROR_500, ['rollback']], method);
    assert.deepEqual(db.faqs, before, method);
  }
  assert.equal(db.audit.length, 0);
});

test('lỗi SQL -> 500 thông báo chung ở mọi route', async t => {
  quiet(t);
  failSql = true;
  for (const [method, tail, data] of [['GET', ''], ['GET', '/2'], ...WRITES]) {
    const r = await call(method, tail, data);
    assert.deepEqual([r.status, r.body], [500, ERROR_500], method + tail);
  }
});
