'use strict';

const { test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const express = require('express');
const realSql = require('mssql');
const fakeNotifications = require('./helpers/fake-notifications');
const { hub } = require('../lib/notification-events');

let db, actor, events, failAudit, failNotify, insertInactive, routeSql, security, published;
const clone = x => structuredClone(x);
const rs = (recordset = [], recordsets, affected) => ({ recordset, recordsets: recordsets || [recordset],
  rowsAffected: [affected === undefined ? recordset.length : affected] });
const escRe = s => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
function like(value, pattern, caseSensitive) {
  if (value == null) return false;
  let re = '';
  for (let i = 0; i < pattern.length; i++) {
    const c = pattern[i];
    if (c === '%') re += '.*';
    else if (c === '_') re += '.';
    else if (c === '[') { const j = pattern.indexOf(']', i + 2); re += escRe(pattern.slice(i + 1, j)); i = j; }
    else re += escRe(c);
  }
  return new RegExp('^' + re + '$', caseSensitive ? 's' : 'is').test(value);
}
const COLS = ['id', 'code', 'label', 'percent_off', 'max_discount', 'min_subtotal', 'audience', 'min_items', 'max_items',
  'usage_limit', 'per_customer_limit', 'is_default', 'is_active', 'created_by', 'created_at', 'updated_at'];
const pickCols = v => Object.fromEntries(COLS.map(c => [c, v[c]]));
const USED_SQL = "(SELECT COUNT(*) FROM dbo.orders o WHERE o.voucher_id = v.id AND o.status <> 'cancelled') AS used_count";
const NAME_SQL = 'CASE WHEN v.is_default = 1 THEN NULL ELSE u.display_name END AS created_by_name';
const USED_IN_ORDERS_SQL = '(SELECT COUNT(*) FROM dbo.orders o WHERE o.voucher_id = v.id) AS used_in_orders';
const CODE_IN_ORDERS_SQL = "SELECT TOP 1 id FROM dbo.orders WHERE VoucherCode IS NOT NULL AND UPPER(REPLACE(VoucherCode, N' ', N'')) COLLATE Latin1_General_100_BIN2 = @code AND NOT EXISTS (SELECT 1 FROM dbo.vouchers WHERE code = @code);";
const DETACH_SQL = 'UPDATE dbo.orders SET voucher_id = NULL WHERE voucher_id = @id;';
const DELETE_SQL = 'DELETE FROM dbo.vouchers WHERE id = @id;';
let clock = 0;
const tick = () => new Date(Date.UTC(2026, 11, 12, 0, 0, ++clock));

function view(d, v, detail) {
  const user = d.users.find(u => u.id === v.created_by);
  const out = { ...pickCols(v),
    used_count: d.orders.filter(o => o.voucher_id === v.id && o.status !== 'cancelled').length,
    created_by_name: v.is_default ? null : (user ? user.display_name : null) };
  if (detail) out.used_in_orders = d.orders.filter(o => o.voucher_id === v.id).length;
  return out;
}

class Transaction extends EventEmitter {
  async begin() { this.data = clone(db); events.push('begin'); }
  async commit() { db = this.data; this.data = null; events.push('commit'); this.emit('commit'); }
  async rollback() { this.data = null; events.push('rollback'); this.emit('rollback'); }
}
class Request {
  constructor(tx) { this.tx = tx; this.p = {}; }
  input(name, type, value) { this.p[name] = value; return this; }
  async query(raw) {
    const q = raw.replace(/\s+/g, ' ').trim(), p = this.p;
    if (q.startsWith('INSERT INTO dbo.SecurityEvents')) { security.push({ ...p }); return rs([]); }
    const d = this.tx ? this.tx.data : db;
    if (!d) throw new Error('SQL sau commit/rollback');
    routeSql.push({ q, tx: !!this.tx });
    if (q.startsWith('INSERT INTO dbo.audit_logs')) {
      assert.ok(this.tx, 'audit phải chạy trong transaction');
      if (failAudit) throw new Error('audit giả lỗi');
      d.audit.push({ actor_user_id: p.actor_user_id, actor_role: p.actor_role, actor_email: p.actor_email, action: p.action,
        entity_type: p.entity_type, entity_id: p.entity_id, before: JSON.parse(p.before_json), after: JSON.parse(p.after_json) });
      return rs([{ id: String(d.audit.length) }]);
    }
    if (/\bdbo\.notifications\b/.test(q)) {
      assert.ok(this.tx, 'thông báo phải ghi trong transaction');
      if (failNotify) throw new Error('thông báo giả lỗi');
      const out = fakeNotifications.handle(q, p, { rows: d.notifications, users: d.users, orders: d.orders });
      assert.ok(out, 'câu SQL thông báo lạ: ' + q);
      return out;
    }
    if (q.startsWith('DECLARE @total INT = (SELECT COUNT(*) FROM dbo.vouchers v')) {
      let list = d.vouchers.slice();
      if (q.includes('v.is_active = 1')) list = list.filter(v => v.is_active);
      if (q.includes('v.is_active = 0')) list = list.filter(v => !v.is_active);
      if (q.includes('(v.code LIKE @q_code OR v.label LIKE @q)')) {
        list = list.filter(v => like(v.code, p.q_code, true) || like(v.label, p.q));
      }
      list.sort((a, b) => Number(b.is_default) - Number(a.is_default) || b.created_at - a.created_at || b.id - a.id);
      const total = list.length, pages = Math.ceil(total / p.limit);
      const page = total === 0 ? 1 : Math.min(p.page, pages);
      assert.match(q, /ORDER BY v\.is_default DESC, v\.created_at DESC, v\.id DESC OFFSET \(\(@actualPage - 1\) \* @limit\) ROWS FETCH NEXT @limit ROWS ONLY;$/);
      assert.match(q, /LEFT JOIN dbo\.users u ON u\.id = v\.created_by/);
      assert.ok(q.includes(USED_SQL) && q.includes(NAME_SQL), 'used_count / created_by_name: ' + q);
      const rows = list.slice((page - 1) * p.limit, page * p.limit).map(v => view(d, v, false));
      return rs(rows, [[{ total, page }], rows]);
    }
    if (/^SELECT v\.id, v\.code, .* AS used_in_orders FROM dbo\.vouchers v LEFT JOIN dbo\.users u ON u\.id = v\.created_by WHERE v\.id = @id;$/.test(q)) {
      assert.ok(q.includes(USED_SQL) && q.includes(NAME_SQL), 'used_count / created_by_name: ' + q);
      assert.ok(q.includes(USED_IN_ORDERS_SQL), 'used_in_orders tính cả đơn đã huỷ: ' + q);
      return rs(d.vouchers.filter(v => v.id === p.id).map(v => view(d, v, true)));
    }
    if (/^SELECT v\.id, v\.code, .* FROM dbo\.vouchers v WITH \(UPDLOCK, HOLDLOCK\) WHERE v\.id = @id;$/.test(q)) {
      assert.ok(this.tx, 'khoá dòng phải trong transaction');
      return rs(d.vouchers.filter(v => v.id === p.id).map(pickCols));
    }
    if (q.startsWith('INSERT INTO dbo.vouchers (code, label, percent_off, max_discount, min_subtotal, audience, min_items, max_items, usage_limit, per_customer_limit, is_default, is_active, created_by) OUTPUT INSERTED.id,')) {
      assert.ok(this.tx, 'INSERT phải trong transaction');
      assert.ok(q.endsWith('VALUES (@code, @label, @percent_off, @max_discount, @min_subtotal, @audience, @min_items, @max_items, @usage_limit, @per_customer_limit, 0, 1, @created_by);'), q);
      if (d.vouchers.some(v => v.code === p.code)) throw Object.assign(new Error('Violation of UNIQUE KEY constraint UQ_vouchers_code'), { number: 2627 });
      const row = { id: d.nextId++, code: p.code, label: p.label, percent_off: p.percent_off, max_discount: p.max_discount,
        min_subtotal: p.min_subtotal, audience: p.audience, min_items: p.min_items, max_items: p.max_items, usage_limit: p.usage_limit,
        per_customer_limit: p.per_customer_limit, is_default: false, is_active: !insertInactive, created_by: p.created_by, created_at: tick(), updated_at: null };
      d.vouchers.push(row);
      return rs([pickCols(row)]);
    }
    const upd = q.match(/^UPDATE dbo\.vouchers SET (.+), updated_at = SYSUTCDATETIME\(\) OUTPUT INSERTED\.id, .* WHERE id = @id;$/);
    if (upd) {
      assert.ok(this.tx, 'UPDATE phải trong transaction');
      const v = d.vouchers.find(x => x.id === p.id); if (!v) return rs([]);
      for (const part of upd[1].split(', ')) {
        const m = part.match(/^(\w+) = @(\w+)$/); assert.ok(m, 'SET lạ: ' + part);
        v[m[1]] = m[1] === 'is_active' ? !!p[m[2]] : p[m[2]];
      }
      v.updated_at = tick();
      return rs([pickCols(v)]);
    }
    if (q === CODE_IN_ORDERS_SQL) {
      assert.ok(this.tx, 'kiểm mã của đơn cũ trong transaction');
      return rs(d.orders.filter(o => o.VoucherCode != null && o.VoucherCode.replace(/ /g, '').toUpperCase() === p.code
        && !d.vouchers.some(v => v.code === p.code))
        .slice(0, 1).map(o => ({ id: o.id })));
    }
    if (q === DETACH_SQL) {
      assert.ok(this.tx, 'gỡ liên kết trong transaction');
      const linked = d.orders.filter(o => o.voucher_id === p.id);
      for (const o of linked) o.voucher_id = null;
      return rs([], undefined, linked.length);
    }
    if (q === DELETE_SQL) {
      assert.ok(this.tx, 'DELETE phải trong transaction');
      if (d.orders.some(o => o.voucher_id === p.id)) {
        throw Object.assign(new Error('The DELETE statement conflicted with the REFERENCE constraint "FK_orders_voucher"'), { number: 547 });
      }
      const before = d.vouchers.length;
      d.vouchers = d.vouchers.filter(v => v.id !== p.id);
      return rs([], undefined, before - d.vouchers.length);
    }
    throw new Error('Unexpected SQL: ' + q);
  }
}
require.cache[require.resolve('../db')] = { exports: {
  sql: { ...realSql, Transaction, Request }, getPool: async () => ({ request: () => new Request(null) }),
} };
require.cache[require.resolve('../middleware/auth')] = { exports: {
  verifyFirebaseToken: (req, res, next) => { req.user = actor; next(); },
} };
const app = express();
app.use(require('../middleware/securityLogger').securityLogger);
app.use(express.json());
app.use('/api/admin', require('../routes/admin'));
let server, base, unsubscribe;
before(async () => {
  server = app.listen(0, '127.0.0.1');
  await new Promise(resolve => server.once('listening', resolve));
  base = 'http://127.0.0.1:' + server.address().port + '/api/admin/vouchers';
  unsubscribe = hub.subscribe(notice => published.push(notice.userId));
});
after(async () => { unsubscribe(); await new Promise(resolve => server.close(resolve)); });

const ADMIN = { id: 1, email: 'admin@example.test', role: 'admin' };
const STAFF = { id: 2, email: 'staff@example.test', role: 'staff' };
const CUSTOMER = { id: 3, email: 'khach@example.test', role: 'customer' };
const XSS = '<img src=x onerror=alert(1)>';
const seed = (id, code, label, over = {}) => ({ id, code, label, percent_off: 10, max_discount: null, min_subtotal: 0, audience: 'all',
  min_items: null, max_items: null, usage_limit: null, per_customer_limit: null, is_default: false, is_active: true, created_by: null,
  created_at: new Date(Date.UTC(2026, 0, id)), updated_at: null, ...over });
beforeEach(() => {
  db = {
    audit: [], nextId: 10,
    notifications: [],
    users: [{ id: 1, display_name: 'Quản trị A', role: 'admin' }, { id: 2, display_name: 'Nhân viên B', role: 'staff' },
      { id: 3, display_name: 'Khách A', role: 'customer' }, { id: 7, display_name: 'Khách B', role: 'customer' },
      { id: 8, display_name: 'Khách bị chặn', role: 'customer', blacklisted: true }, { id: 9, display_name: 'Quản trị C', role: 'admin' }],
    vouchers: [
      seed(1, 'GIAMGIALANDAU', 'Ưu đãi khách hàng mới', { percent_off: 15, audience: 'new', is_default: true }),
      seed(2, 'GIAMGIA5', 'Giảm 5% tổng đơn', { percent_off: 5, audience: 'returning', max_items: 5, is_default: true }),
      seed(4, 'SALE50', 'Sale 50%_[a]', { percent_off: 50, created_by: 1 }),
      seed(5, 'TET2027', 'Tết', { created_by: 2, is_active: false }),
      seed(6, 'GONE01', 'Người tạo đã xoá', { created_by: 77 }),
    ],
    orders: [
      { id: 100, voucher_id: 4, status: 'completed', VoucherCode: 'SALE50', DiscountAmount: 50000, total_amount: 50000 },
      { id: 101, voucher_id: 4, status: 'pending', VoucherCode: 'SALE50', DiscountAmount: 10000, total_amount: 10000 },
      { id: 102, voucher_id: 4, status: 'cancelled', VoucherCode: 'SALE50', DiscountAmount: 20000, total_amount: 20000 },
      { id: 103, voucher_id: 5, status: 'cancelled', VoucherCode: 'TET2027', DiscountAmount: 1000, total_amount: 9000 },
      { id: 104, voucher_id: 2, status: 'completed', VoucherCode: 'GIAMGIA5', DiscountAmount: 500, total_amount: 9500 },
      { id: 105, voucher_id: null, status: 'completed', VoucherCode: 'old sale 1', DiscountAmount: 700, total_amount: 6300 },
      { id: 106, voucher_id: null, status: 'completed', VoucherCode: null, DiscountAmount: 0, total_amount: 7000 },
    ],
  };
  actor = ADMIN; events = []; published = []; failAudit = false; failNotify = false; insertInactive = false; routeSql = []; security = []; clock = 0;
});
const call = async (method, path = '', body) => {
  const r = await fetch(base + path, { method, headers: { 'Content-Type': 'application/json' },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
  return { status: r.status, body: await r.json(), cache: r.headers.get('cache-control') };
};
const quiet = t => t.mock.method(console, 'error', () => {});
const expectInvalid = (r, field) => {
  assert.equal(r.status, 400, JSON.stringify(r.body));
  assert.deepEqual([r.body.status, r.body.code, r.body.field], ['error', 'VOUCHER_INVALID_INPUT', field]);
  assert.ok(typeof r.body.message === 'string' && r.body.message.length > 0);
};
const oneLog = (action, entityId, who = ADMIN) => {
  assert.equal(db.audit.length, 1, 'đúng 1 dòng audit: ' + JSON.stringify(db.audit));
  const log = db.audit[0];
  assert.deepEqual([log.action, log.entity_type, log.entity_id, log.actor_user_id, log.actor_role, log.actor_email],
    [action, 'voucher', String(entityId), who.id, who.role, who.email]);
  return log;
};
const voucherOf = id => db.vouchers.find(v => v.id === id);
const ERROR_500 = { status: 'error', code: 'VOUCHER_ADMIN_ERROR', message: 'Không xử lý được mã giảm giá. Vui lòng thử lại' };
const FORBIDDEN = { status: 'error', code: 'FORBIDDEN', message: 'Tài khoản không có quyền thực hiện thao tác này' };
async function securityRows(expected) {
  for (let i = 0; i < 50 && security.length < expected; i++) await new Promise(r => setTimeout(r, 5));
  await new Promise(r => setTimeout(r, 30));
  return security;
}

test('GET /: mã mặc định trước rồi created_at DESC; used_count bỏ đơn đã huỷ; created_by_name; no-store; staff cũng được', async () => {
  for (const who of [ADMIN, STAFF]) {
    actor = who;
    const r = await call('GET');
    assert.equal(r.status, 200, who.role);
    assert.equal(r.cache, 'no-store');
    assert.deepEqual([r.body.status, r.body.page, r.body.limit, r.body.total, r.body.totalPages], ['ok', 1, 20, 5, 1]);
    assert.deepEqual(r.body.vouchers.map(v => v.id), [2, 1, 6, 5, 4]);
    const byId = Object.fromEntries(r.body.vouchers.map(v => [v.id, v]));
    assert.deepEqual([byId[4].used_count, byId[5].used_count, byId[2].used_count, byId[1].used_count], [2, 0, 1, 0]);
    assert.deepEqual([byId[4].created_by_name, byId[5].created_by_name, byId[6].created_by_name, byId[1].created_by_name],
      ['Quản trị A', 'Nhân viên B', null, null]);
    assert.deepEqual(byId[2], { id: 2, code: 'GIAMGIA5', label: 'Giảm 5% tổng đơn', percent_off: 5, max_discount: null, min_subtotal: 0,
      audience: 'returning', min_items: null, max_items: 5, usage_limit: null, per_customer_limit: null, is_default: true, is_active: true,
      created_by: null, created_at: '2026-01-02T00:00:00.000Z', updated_at: null, used_count: 1, created_by_name: null });
    assert.equal(Object.hasOwn(byId[2], 'used_in_orders'), false, 'danh sách không có used_in_orders');
  }
  assert.equal(db.audit.length, 0, 'đọc không ghi log');
});

test('GET /: lọc status; q theo mã (không phân biệt hoa/thường, bỏ khoảng trắng) hoặc mô tả; % _ [ khớp nguyên văn', async () => {
  const ids = async query => (await call('GET', query)).body.vouchers.map(v => v.id);
  assert.deepEqual(await ids('?status=active'), [2, 1, 6, 4]);
  assert.deepEqual(await ids('?status=inactive'), [5]);
  assert.deepEqual(await ids('?q=giamgia'), [2, 1], 'mã chữ thường');
  assert.deepEqual(await ids('?q=' + encodeURIComponent('tet 20')), [5], 'mã có khoảng trắng');
  assert.deepEqual(await ids('?q=' + encodeURIComponent('khách hàng')), [1], 'mô tả');
  assert.deepEqual(await ids('?q=' + encodeURIComponent('50%_[a]')), [4], '% _ [ khớp nguyên văn');
  assert.deepEqual(await ids('?q=' + encodeURIComponent('5_%')), [], '_ và % không phải ký tự đại diện');
  assert.deepEqual(await ids('?q=giam&status=inactive'), []);
  assert.deepEqual(await ids('?q=' + encodeURIComponent('   ')), [2, 1, 6, 5, 4]);
  const sqlText = routeSql.map(x => x.q).join('\n');
  assert.ok(!sqlText.includes('khách hàng') && !sqlText.includes('50%'), 'q đi qua tham số');
});

test('GET /: phân trang; page vượt số trang -> trang cuối; tham số sai -> 400', async () => {
  const p = await call('GET', '?limit=2&page=3');
  assert.deepEqual([p.body.page, p.body.limit, p.body.total, p.body.totalPages, p.body.vouchers.map(v => v.id)], [3, 2, 5, 3, [4]]);
  const over = await call('GET', '?limit=2&page=99');
  assert.deepEqual([over.body.page, over.body.vouchers.map(v => v.id)], [3, [4]]);
  const empty = await call('GET', '?q=khongco&page=5');
  assert.deepEqual([empty.body.page, empty.body.total, empty.body.totalPages, empty.body.vouchers], [1, 0, 0, []]);
  assert.equal((await call('GET', '?limit=50')).status, 200);
  for (const [query, field] of [['?limit=51', 'limit'], ['?limit=0', 'limit'], ['?page=0', 'page'], ['?status=deleted', 'status'],
    ['?q=' + 'x'.repeat(101), 'q'], ['?status=active&status=all', 'status']]) expectInvalid(await call('GET', query), field);
});

test('GET /:id: chi tiết có used_count + used_in_orders (tính cả đơn đã huỷ), không có can_delete; 404; id sai -> 400', async () => {
  actor = STAFF;
  const got = {};
  for (const id of [4, 5, 6, 1, 2]) {
    const r = await call('GET', '/' + id);
    assert.equal(r.status, 200);
    assert.equal(Object.hasOwn(r.body.voucher, 'can_delete'), false);
    got[id] = [r.body.voucher.code, r.body.voucher.used_count, r.body.voucher.used_in_orders, r.body.voucher.is_default];
  }
  assert.deepEqual(got, { 4: ['SALE50', 2, 3, false], 5: ['TET2027', 0, 1, false], 6: ['GONE01', 0, 0, false],
    1: ['GIAMGIALANDAU', 0, 0, true], 2: ['GIAMGIA5', 1, 1, true] });
  assert.deepEqual(await call('GET', '/99').then(x => [x.status, x.body]), [404,
    { status: 'error', code: 'VOUCHER_NOT_FOUND', message: 'Không tìm thấy mã giảm giá' }]);
  for (const id of ['0', 'abc', '1.5', '2147483648']) expectInvalid(await call('GET', '/' + id), 'id');
});

test('POST / (admin): 201, chuẩn hoá, is_default 0, is_active 1, created_by = người tạo; đúng 1 dòng VOUCHER_CREATE cùng tx', async () => {
  const r = await call('POST', '', { code: ' test 10 ', label: ' Giảm ' + XSS + ' ', percent_off: 10, max_discount: 50000,
    min_items: 2, max_items: 4, is_default: true, is_active: false, created_by: 99, id: 1 });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  assert.deepEqual({ ...r.body.voucher, created_at: undefined }, { id: 10, code: 'TEST10', label: 'Giảm ' + XSS, percent_off: 10,
    max_discount: 50000, min_subtotal: 0, audience: 'all', min_items: 2, max_items: 4, usage_limit: null, per_customer_limit: null,
    is_default: false, is_active: true, created_by: 1, created_at: undefined, updated_at: null, used_count: 0,
    created_by_name: 'Quản trị A', used_in_orders: 0 });
  const log = oneLog('VOUCHER_CREATE', 10);
  assert.equal(log.before, null);
  assert.deepEqual(log.after, { id: 10, code: 'TEST10', label: 'Giảm ' + XSS, percent_off: 10, max_discount: 50000, min_subtotal: 0,
    audience: 'all', min_items: 2, max_items: 4, usage_limit: null, per_customer_limit: null, is_default: false, is_active: true, notified_customers: 3 });
  assert.deepEqual(events, ['begin', 'commit']);
  assert.equal(voucherOf(10).created_by, 1);
});

test('POST / (staff): được tạo, log ghi actor staff', async () => {
  actor = STAFF;
  const r = await call('POST', '', { code: 'STAFF01', label: 'Mã của NV', percent_off: 5, audience: 'new' });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  assert.deepEqual([r.body.voucher.created_by, r.body.voucher.created_by_name, r.body.voucher.audience], [2, 'Nhân viên B', 'new']);
  oneLog('VOUCHER_CREATE', 10, STAFF);
});

test('POST /: dữ liệu sai -> 400 đúng field, không mở transaction, không chạm SQL', async () => {
  const ok = { code: 'NEW01', label: 'A', percent_off: 10 };
  for (const [body, field] of [
    [{ label: 'A', percent_off: 10 }, 'code'], [{ ...ok, code: 'AB' }, 'code'], [{ ...ok, code: 'NEW-01' }, 'code'],
    [{ ...ok, code: 'gıamgıa' }, 'code'], [{ ...ok, label: '  ' }, 'label'], [{ ...ok, label: 'x'.repeat(121) }, 'label'],
    [{ ...ok, percent_off: 0 }, 'percent_off'], [{ ...ok, percent_off: 51 }, 'percent_off'], [{ ...ok, percent_off: 10.5 }, 'percent_off'],
    [{ ...ok, percent_off: '15' }, 'percent_off'], [{ ...ok, max_discount: 0 }, 'max_discount'], [{ ...ok, min_subtotal: -1 }, 'min_subtotal'],
    [{ ...ok, audience: 'vip' }, 'audience'], [{ ...ok, min_items: 1000 }, 'min_items'], [{ ...ok, min_items: 5, max_items: 4 }, 'max_items'],
    [{ ...ok, usage_limit: 1000001 }, 'usage_limit'], [{ ...ok, per_customer_limit: 0 }, 'per_customer_limit'],
  ]) expectInvalid(await call('POST', '', body), field);
  assert.deepEqual([events, routeSql, db.audit, db.vouchers.length], [[], [], [], 5]);
});

test('POST /: trùng mã (kể cả khác hoa/thường) -> 409 VOUCHER_CODE_EXISTS, rollback, 0 dòng log', async () => {
  const r = await call('POST', '', { code: 'giamgia5', label: 'Trùng', percent_off: 5 });
  assert.deepEqual([r.status, r.body], [409, { status: 'error', code: 'VOUCHER_CODE_EXISTS', message: 'Mã giảm giá đã tồn tại', field: 'code' }]);
  assert.deepEqual([events, db.audit.length, db.vouchers.length], [['begin', 'rollback'], 0, 5]);
});

test('POST /: trùng VoucherCode của đơn cũ (khác hoa/thường, có khoảng trắng) -> 409 field code, lý do USED_IN_ORDERS, không INSERT', async () => {
  const r = await call('POST', '', { code: 'oldsale1', label: 'Dùng lại mã cũ', percent_off: 5 });
  assert.deepEqual([r.status, r.body], [409, { status: 'error', code: 'VOUCHER_CODE_EXISTS',
    message: 'Mã này đã từng dùng trong đơn hàng, hãy đặt tên khác', field: 'code', reason: 'USED_IN_ORDERS' }]);
  assert.deepEqual([events, db.audit.length, db.vouchers.length], [['begin', 'rollback'], 0, 5]);
  assert.ok(!routeSql.some(x => x.q.startsWith('INSERT INTO dbo.vouchers')), 'kiểm đơn cũ trước khi INSERT');
  assert.equal((await call('POST', '', { code: 'OLDSALE2', label: 'Mã khác', percent_off: 5 })).status, 201);
  const check = routeSql.findIndex(x => x.q === CODE_IN_ORDERS_SQL && x.tx);
  assert.ok(check >= 0 && check < routeSql.findIndex(x => x.q.startsWith('INSERT INTO dbo.vouchers')));
});

test('POST /: mã đang tồn tại và đã có đơn -> vẫn báo đã tồn tại, không kèm lý do đơn cũ', async () => {
  const r = await call('POST', '', { code: 'sale50', label: 'Trùng', percent_off: 5 });
  assert.deepEqual([r.status, r.body], [409, { status: 'error', code: 'VOUCHER_CODE_EXISTS', message: 'Mã giảm giá đã tồn tại', field: 'code' }]);
});

test('POST /: mã vừa bị xoá nhưng còn trong đơn cũ -> báo đã từng dùng trong đơn hàng', async () => {
  assert.equal((await call('DELETE', '/4')).status, 200);
  const r = await call('POST', '', { code: 'SALE50', label: 'Tạo lại', percent_off: 5 });
  assert.deepEqual([r.status, r.body], [409, { status: 'error', code: 'VOUCHER_CODE_EXISTS',
    message: 'Mã này đã từng dùng trong đơn hàng, hãy đặt tên khác', field: 'code', reason: 'USED_IN_ORDERS' }]);
});

test('POST /: audit() lỗi -> 500, rollback, mã không được tạo', async t => {
  quiet(t); failAudit = true;
  const r = await call('POST', '', { code: 'NEW02', label: 'Không lưu', percent_off: 5 });
  assert.deepEqual([r.status, r.body], [500, ERROR_500]);
  assert.deepEqual([events, db.audit.length, db.vouchers.length], [['begin', 'rollback'], 0, 5]);
});

const CUSTOMER_IDS = [3, 7, 8];
const noticesOf = () => fakeNotifications.summarize(db.notifications);
const notifyWrites = () => routeSql.filter(x => /\bdbo\.notifications\b/.test(x.q));

test('POST /: mỗi khách đúng 1 thông báo voucher_new (gồm khách bị chặn), không có cho admin / staff; một câu INSERT cùng transaction', async () => {
  const r = await call('POST', '', { code: 'notify 20', label: 'Có thông báo', percent_off: 20, max_discount: 100000 });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  assert.deepEqual(noticesOf(), CUSTOMER_IDS.map(userId => ({ userId, type: 'voucher_new', refId: '10',
    data: { code: 'NOTIFY20', percentOff: 20, maxDiscount: 100000 } })));
  const writes = notifyWrites();
  assert.deepEqual([writes.length, writes[0].tx], [1, true]);
  assert.match(writes[0].q, /^INSERT INTO dbo\.notifications .* SELECT u\.id, @type, @ref, @data FROM dbo\.users u WHERE u\.role = @role;$/);
  const order = ['INSERT INTO dbo.vouchers', 'INSERT INTO dbo.notifications', 'INSERT INTO dbo.audit_logs']
    .map(head => routeSql.findIndex(x => x.q.startsWith(head)));
  assert.ok(order[0] >= 0 && order[0] < order[1] && order[1] < order[2], JSON.stringify(order));
  assert.equal(oneLog('VOUCHER_CREATE', 10).after.notified_customers, 3);
  assert.deepEqual(published, CUSTOMER_IDS);
});

test('POST / (staff): cũng gửi thông báo; mã không có mức giảm tối đa -> maxDiscount null', async () => {
  actor = STAFF;
  assert.equal((await call('POST', '', { code: 'STAFF02', label: 'Mã của NV', percent_off: 5 })).status, 201);
  assert.deepEqual(noticesOf().map(n => [n.userId, n.data]), CUSTOMER_IDS.map(id => [id, { code: 'STAFF02', percentOff: 5, maxDiscount: null }]));
  assert.equal(oneLog('VOUCHER_CREATE', 10, STAFF).after.notified_customers, 3);
});

test('POST /: không có khách nào -> vẫn tạo được mã, 0 thông báo', async () => {
  db.users = db.users.filter(u => u.role !== 'customer');
  assert.equal((await call('POST', '', { code: 'NOBODY1', label: 'Chưa có khách', percent_off: 5 })).status, 201);
  assert.deepEqual([db.notifications, oneLog('VOUCHER_CREATE', 10).after.notified_customers, published], [[], 0, []]);
});

test('POST /: mã vừa chèn không ở trạng thái áp dụng -> tạo được nhưng không gửi', async () => {
  insertInactive = true;
  const r = await call('POST', '', { code: 'PAUSED1', label: 'Đang ngưng', percent_off: 5 });
  assert.deepEqual([r.status, r.body.voucher.is_active], [201, false]);
  assert.deepEqual([notifyWrites(), db.notifications, published], [[], [], []]);
  assert.equal(oneLog('VOUCHER_CREATE', 10).after.notified_customers, 0);
});

test('POST /: chèn thông báo lỗi -> 500, rollback, không có mã, không có log, không phát sự kiện', async t => {
  quiet(t); failNotify = true;
  const r = await call('POST', '', { code: 'NOTIFYX', label: 'Không lưu', percent_off: 5 });
  assert.deepEqual([r.status, r.body], [500, ERROR_500]);
  assert.deepEqual([events, db.vouchers.length, db.audit, db.notifications, published], [['begin', 'rollback'], 5, [], [], []]);
});

test('POST /: audit lỗi sau khi chèn thông báo -> rollback cả thông báo, không phát sự kiện', async t => {
  quiet(t); failAudit = true;
  assert.equal((await call('POST', '', { code: 'AUDITX1', label: 'Không lưu', percent_off: 5 })).status, 500);
  assert.equal(notifyWrites().length, 1, 'đã chèn thông báo trước khi audit lỗi');
  assert.deepEqual([events, db.vouchers.length, db.notifications, published], [['begin', 'rollback'], 5, [], []]);
});

test('POST / bị 409 hoặc dữ liệu sai -> không thêm thông báo', async () => {
  const bodies = [[{ code: 'GIAMGIA5', label: 'Trùng', percent_off: 5 }, 409], [{ code: 'OLDSALE1', label: 'Mã cũ', percent_off: 5 }, 409],
    [{ code: 'NEW03', label: 'Sai', percent_off: 99 }, 400], [{ code: 'A', label: 'Sai', percent_off: 5 }, 400]];
  for (const [body, status] of bodies) assert.equal((await call('POST', '', body)).status, status, body.code);
  assert.deepEqual([notifyWrites(), db.notifications, published], [[], [], []]);
});

test('sửa, ngưng, bật lại, xoá mã -> không thêm và không xoá thông báo đã gửi', async () => {
  assert.equal((await call('POST', '', { code: 'KEEP01', label: 'Giữ', percent_off: 5 })).status, 201);
  const before = clone(db.notifications);
  routeSql = []; published = [];
  for (const [method, path, body] of [['PUT', '/10', { percent_off: 12, max_discount: 5000 }], ['PATCH', '/10/status', { is_active: false }],
    ['PATCH', '/10/status', { is_active: true }], ['DELETE', '/10', undefined], ['PUT', '/4', { label: 'Đổi' }], ['PATCH', '/5/status', { is_active: true }]]) {
    assert.equal((await call(method, path, body)).status, 200, method + ' ' + path);
    assert.deepEqual([db.notifications, notifyWrites(), published], [before, [], []], method + ' ' + path);
  }
  assert.equal(db.notifications.length, 3);
});

test('PUT /:id (staff): sửa label, percent_off, usage_limit; khoá UPDLOCK trước UPDATE; 1 dòng VOUCHER_UPDATE chỉ cột đổi', async () => {
  actor = STAFF;
  const r = await call('PUT', '/4', { label: ' Sale mới ', percent_off: 40, usage_limit: 100, min_subtotal: 0 });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.deepEqual([r.body.voucher.label, r.body.voucher.percent_off, r.body.voucher.usage_limit, r.body.voucher.used_count],
    ['Sale mới', 40, 100, 2]);
  assert.ok(r.body.voucher.updated_at, 'updated_at có giá trị');
  const log = oneLog('VOUCHER_UPDATE', 4, STAFF);
  assert.deepEqual([log.before, log.after], [{ label: 'Sale 50%_[a]', percent_off: 50, usage_limit: null },
    { label: 'Sale mới', percent_off: 40, usage_limit: 100 }]);
  assert.deepEqual(events, ['begin', 'commit']);
  const lock = routeSql.find(x => x.q.includes('WITH (UPDLOCK, HOLDLOCK)'));
  assert.ok(lock && lock.tx, 'đọc dòng có khoá UPDLOCK trong transaction');
  assert.ok(routeSql.indexOf(lock) < routeSql.findIndex(x => x.q.startsWith('UPDATE dbo.vouchers')), 'khoá trước UPDATE');
  assert.ok(/updated_at = SYSUTCDATETIME\(\)/.test(routeSql.find(x => x.q.startsWith('UPDATE dbo.vouchers')).q));
});

test('PUT /:id: không đổi gì -> 200, vẫn đúng 1 dòng VOUCHER_UPDATE {} / {}', async () => {
  const r = await call('PUT', '/4', { code: 'sale50', label: 'Sale 50%_[a]', percent_off: 50 });
  assert.equal(r.status, 200);
  const log = oneLog('VOUCHER_UPDATE', 4);
  assert.deepEqual([log.before, log.after], [{}, {}]);
});

test('PUT /:id: code khác mã hiện tại -> 400 VOUCHER_CODE_IMMUTABLE, rollback, 0 dòng, mã không đổi', async () => {
  const before = clone(voucherOf(4));
  const r = await call('PUT', '/4', { code: 'SALE60', label: 'Đổi' });
  assert.deepEqual([r.status, r.body], [400, { status: 'error', code: 'VOUCHER_CODE_IMMUTABLE',
    message: 'Mã giảm giá không sửa được sau khi tạo', field: 'code' }]);
  assert.deepEqual([events, db.audit.length, voucherOf(4)], [['begin', 'rollback'], 0, before]);
});

test('PUT /:id mã mặc định: đổi audience / max_items / usage_limit -> 200 như mã thường; code vẫn không đổi được', async () => {
  actor = STAFF;
  const ok = await call('PUT', '/2', { code: 'GIAMGIA5', audience: 'all', max_items: 9, usage_limit: 100 });
  assert.deepEqual([ok.status, ok.body.voucher.audience, ok.body.voucher.max_items, ok.body.voucher.usage_limit, ok.body.voucher.percent_off,
    ok.body.voucher.is_default], [200, 'all', 9, 100, 5, true]);
  const log = oneLog('VOUCHER_UPDATE', 2, STAFF);
  assert.deepEqual([log.before, log.after], [{ max_items: 5, audience: 'returning', usage_limit: null }, { max_items: 9, audience: 'all', usage_limit: 100 }]);
  db.audit = []; events = [];
  const before = clone(voucherOf(2));
  const r = await call('PUT', '/2', { code: 'GIAMGIA6', max_items: 3 });
  assert.deepEqual([r.status, r.body.code, r.body.field], [400, 'VOUCHER_CODE_IMMUTABLE', 'code']);
  expectInvalid(await call('PUT', '/2', { min_items: 10 }), 'max_items');
  assert.deepEqual([db.audit.length, voucherOf(2), events.filter(e => e === 'commit')], [0, before, []]);
});

test('PUT /:id: min_items > max_items sau khi gộp -> 400 field max_items; trường sai -> 400', async () => {
  db.vouchers.find(v => v.id === 4).min_items = 6;
  expectInvalid(await call('PUT', '/4', { max_items: 5 }), 'max_items');
  for (const [body, field] of [[{ label: '' }, 'label'], [{ percent_off: null }, 'percent_off'], [{ audience: 'ALL' }, 'audience'],
    [{ max_discount: -1 }, 'max_discount'], [{ code: '' }, 'code']]) expectInvalid(await call('PUT', '/4', body), field);
  assert.equal(db.audit.length, 0);
  assert.equal(events.filter(e => e === 'commit').length, 0);
});

test('PUT /:id: body không có trường sửa được -> 400, không mở transaction; chỉ gửi code trùng -> 400 sau khi khoá', async () => {
  for (const body of [{}, { is_active: false, id: 5, created_by: 2 }]) {
    const r = await call('PUT', '/4', body);
    assert.deepEqual([r.status, r.body.code, r.body.message], [400, 'VOUCHER_INVALID_INPUT', 'Không có trường hợp lệ nào để cập nhật']);
  }
  assert.deepEqual([events, routeSql], [[], []]);
  const same = await call('PUT', '/4', { code: 'SALE50' });
  assert.deepEqual([same.status, same.body.code], [400, 'VOUCHER_INVALID_INPUT']);
  assert.deepEqual(events, ['begin', 'rollback']);
});

test('PUT /:id: không có -> 404; audit() lỗi -> 500, rollback, mã không đổi', async t => {
  const nf = await call('PUT', '/99', { label: 'A' });
  assert.deepEqual([nf.status, nf.body.code], [404, 'VOUCHER_NOT_FOUND']);
  quiet(t); failAudit = true; events = [];
  const before = clone(voucherOf(4));
  const r = await call('PUT', '/4', { label: 'Không lưu' });
  assert.deepEqual([r.status, r.body], [500, ERROR_500]);
  assert.deepEqual([events, db.audit.length, voucherOf(4)], [['begin', 'rollback'], 0, before]);
});

test('PATCH /:id/status: ngưng -> 200, 1 dòng VOUCHER_STATUS; lặp lại -> 200, không UPDATE, không ghi log; mở lại -> 1 dòng', async () => {
  const r = await call('PATCH', '/4/status', { is_active: false });
  assert.deepEqual([r.status, r.body.status, r.body.voucher.is_active], [200, 'ok', false]);
  const log = oneLog('VOUCHER_STATUS', 4);
  assert.deepEqual([log.before, log.after], [{ is_active: true }, { is_active: false }]);
  assert.ok(routeSql.some(x => x.q.includes('WITH (UPDLOCK, HOLDLOCK)') && x.tx), 'khoá dòng');
  db.audit = []; events = []; routeSql = [];
  const again = await call('PATCH', '/4/status', { is_active: false });
  assert.deepEqual([again.status, again.body.voucher.is_active, db.audit.length, events], [200, false, 0, ['begin', 'commit']]);
  assert.ok(!routeSql.some(x => x.q.startsWith('UPDATE')), 'không UPDATE khi đã đúng trạng thái');
  const back = await call('PATCH', '/5/status', { is_active: true });
  assert.deepEqual([back.status, back.body.voucher.is_active], [200, true]);
  assert.deepEqual([db.audit[0].action, db.audit[0].before, db.audit[0].after], ['VOUCHER_STATUS', { is_active: false }, { is_active: true }]);
  const def = await call('PATCH', '/1/status', { is_active: false });
  assert.deepEqual([def.status, def.body.voucher.is_active], [200, false], 'mã mặc định ngưng được');
});

test('PATCH /:id/status: is_active không phải boolean -> 400; không có -> 404; audit() lỗi -> 500 rollback', async t => {
  for (const body of [{}, { is_active: 0 }, { is_active: 'false' }, { is_active: null }]) expectInvalid(await call('PATCH', '/4/status', body), 'is_active');
  assert.deepEqual([events, routeSql], [[], []]);
  assert.equal((await call('PATCH', '/99/status', { is_active: false })).status, 404);
  quiet(t); failAudit = true; events = [];
  const r = await call('PATCH', '/4/status', { is_active: false });
  assert.deepEqual([r.status, r.body, events, voucherOf(4).is_active, db.audit.length], [500, ERROR_500, ['begin', 'rollback'], true, 0]);
});

test('DELETE /:id: mã chưa dùng -> 200, 1 dòng VOUCHER_DELETE (before = dòng bị xoá, after null), mã biến mất', async () => {
  const before = clone(voucherOf(6));
  const r = await call('DELETE', '/6');
  assert.deepEqual([r.status, r.body], [200, { status: 'ok', id: 6 }]);
  const log = oneLog('VOUCHER_DELETE', 6);
  assert.deepEqual([log.before, log.after], [{ id: 6, code: 'GONE01', label: before.label, percent_off: 10, max_discount: null,
    min_subtotal: 0, audience: 'all', min_items: null, max_items: null, usage_limit: null, per_customer_limit: null,
    is_default: false, is_active: true, orders_detached: 0 }, null]);
  assert.equal(voucherOf(6), undefined);
  assert.deepEqual(events, ['begin', 'commit']);
  const lock = routeSql.find(x => x.q.includes('WITH (UPDLOCK, HOLDLOCK)'));
  assert.ok(routeSql.indexOf(lock) < routeSql.findIndex(x => x.q.startsWith('DELETE')), 'khoá trước DELETE');
  assert.equal((await call('GET', '/6')).status, 404);
});

test('DELETE /:id: mã có đơn (kể cả đơn huỷ) -> 200, gỡ voucher_id TRƯỚC khi xoá trong cùng transaction, không đụng cột khác của đơn', async () => {
  const before = clone(db.orders);
  const r = await call('DELETE', '/4');
  assert.deepEqual([r.status, r.body], [200, { status: 'ok', id: 4 }]);
  assert.equal(voucherOf(4), undefined);
  assert.deepEqual(db.orders, before.map(o => (o.voucher_id === 4 ? { ...o, voucher_id: null } : o)));
  const at = pred => routeSql.findIndex(pred);
  const order = [at(x => x.q.includes('WITH (UPDLOCK, HOLDLOCK)')), at(x => x.q === DETACH_SQL), at(x => x.q === DELETE_SQL),
    at(x => x.q.startsWith('INSERT INTO dbo.audit_logs'))];
  assert.ok(order.every((v, i) => v >= 0 && (i === 0 || v > order[i - 1])), 'khoá -> gỡ -> xoá -> audit: ' + order);
  assert.ok(routeSql.every(x => x.tx), 'mọi câu trong transaction');
  assert.deepEqual(routeSql.filter(x => /^UPDATE dbo\.orders/.test(x.q)).map(x => x.q), [DETACH_SQL]);
  assert.deepEqual(events, ['begin', 'commit']);
  const log = oneLog('VOUCHER_DELETE', 4);
  assert.deepEqual([log.before.code, log.before.orders_detached, log.after], ['SALE50', 3, null]);
});

test('DELETE /:id: mã mặc định -> 200, kể cả khi đã có đơn', async () => {
  const unused = await call('DELETE', '/1');
  assert.deepEqual([unused.status, unused.body, voucherOf(1)], [200, { status: 'ok', id: 1 }, undefined]);
  const used = await call('DELETE', '/2');
  assert.deepEqual([used.status, voucherOf(2), db.orders.find(o => o.id === 104)], [200, undefined,
    { id: 104, voucher_id: null, status: 'completed', VoucherCode: 'GIAMGIA5', DiscountAmount: 500, total_amount: 9500 }]);
  assert.deepEqual(db.audit.map(l => [l.action, l.before.code, l.before.is_default, l.before.orders_detached]),
    [['VOUCHER_DELETE', 'GIAMGIALANDAU', true, 0], ['VOUCHER_DELETE', 'GIAMGIA5', true, 1]]);
});

test('DELETE /:id: audit() lỗi -> 500, rollback, mã còn và voucher_id của đơn không bị gỡ', async t => {
  quiet(t); failAudit = true;
  const before = clone(db.orders);
  const r = await call('DELETE', '/4');
  assert.deepEqual([r.status, r.body, events], [500, ERROR_500, ['begin', 'rollback']]);
  assert.ok(routeSql.some(x => x.q === DETACH_SQL), 'đã chạy câu gỡ trước khi lỗi');
  assert.deepEqual([db.orders, !!voucherOf(4), db.audit.length], [before, true, 0]);
});

test('không còn mã lỗi VOUCHER_DEFAULT_LOCKED / VOUCHER_IN_USE trong route và thư viện', () => {
  const fs = require('node:fs'), path = require('node:path');
  for (const f of ['routes/admin-vouchers.js', 'lib/voucher-admin.js']) {
    assert.doesNotMatch(fs.readFileSync(path.join(__dirname, '..', f), 'utf8'), /VOUCHER_DEFAULT_LOCKED|VOUCHER_IN_USE|can_delete|547/, f);
  }
});

test('DELETE /:id: không có -> 404; id sai -> 400; audit() lỗi -> 500, rollback, mã vẫn còn', async t => {
  assert.equal((await call('DELETE', '/99')).status, 404);
  expectInvalid(await call('DELETE', '/abc'), 'id');
  quiet(t); failAudit = true; events = [];
  const r = await call('DELETE', '/6');
  assert.deepEqual([r.status, r.body, events, !!voucherOf(6), db.audit.length], [500, ERROR_500, ['begin', 'rollback'], true, 0]);
});

test('staff: PATCH status / DELETE -> 403 FORBIDDEN, không chạm SQL, mỗi lần 1 dòng SecurityEvents PERMISSION_DENIED', async () => {
  actor = STAFF;
  for (const [method, path, body] of [['PATCH', '/4/status', { is_active: false }], ['DELETE', '/6']]) {
    security = [];
    const r = await call(method, path, body);
    assert.deepEqual([r.status, r.body], [403, FORBIDDEN], method);
    const rows = await securityRows(1);
    assert.deepEqual(rows.map(x => [x.event_type, x.status_code, x.method]), [['PERMISSION_DENIED', 403, method]], method);
  }
  assert.deepEqual([routeSql, events, db.audit.length, db.vouchers.length, voucherOf(4).is_active], [[], [], 0, 5, true]);
});

test('customer: mọi route -> 403 ở cổng chung, không chạm SQL', async () => {
  actor = CUSTOMER;
  for (const [method, path, body] of [['GET', ''], ['GET', '/4'], ['POST', '', { code: 'NEW03', label: 'A', percent_off: 5 }],
    ['PUT', '/4', { label: 'B' }], ['PATCH', '/4/status', { is_active: false }], ['DELETE', '/6']]) {
    const r = await call(method, path, body);
    assert.deepEqual([r.status, r.body.message], [403, 'Chỉ tài khoản quản trị mới được phép thao tác này'], method + path);
  }
  assert.deepEqual([routeSql, db.audit.length], [[], 0]);
});

const SEGMENT_NAMES = /walkin|occasional|loyal|vãng lai|không thường xuyên|thân thiết/i;
function seedCompleted() {
  let id = 500;
  const add = (userId, status, n) => { for (let i = 0; i < n; i++) db.orders.push({ id: id++, user_id: userId, voucher_id: null, status, VoucherCode: null, DiscountAmount: 0, total_amount: 1000 }); };
  add(7, 'completed', 8);
  add(3, 'completed', 3);
  for (const status of ['pending', 'confirmed', 'processing', 'shipping', 'paid', 'shipped', 'cancelled']) add(8, status, 1);
  add(8, 'completed', 2);
  add(1, 'completed', 9);
  add(2, 'completed', 9);
}

test('POST / audience là nhóm: chỉ khách đúng nhóm nhận voucher_new, admin / staff không nhận, notified_customers đúng số người nhận', async () => {
  seedCompleted();
  const expected = { walkin: [8], occasional: [3], loyal: [7] };
  let n = 0;
  for (const [audience, ids] of Object.entries(expected)) {
    db.notifications = []; db.audit = []; published = []; routeSql = [];
    const code = 'NHOM' + (++n) + '10';
    const r = await call('POST', '', { code, label: 'Ưu đãi riêng', percent_off: 10, audience });
    assert.equal(r.status, 201, JSON.stringify(r.body));
    assert.equal(r.body.voucher.audience, audience, 'API admin trả đúng audience');
    assert.deepEqual(noticesOf().map(x => x.userId), ids, audience);
    assert.deepEqual(noticesOf().map(x => x.data), ids.map(() => ({ code, percentOff: 10, maxDiscount: null })));
    assert.doesNotMatch(JSON.stringify(noticesOf()), SEGMENT_NAMES);
    const writes = notifyWrites();
    assert.equal(writes.length, 1);
    assert.equal(writes[0].tx, true);
    assert.match(writes[0].q, / = @segment;$/);
    const log = oneLog('VOUCHER_CREATE', r.body.voucher.id);
    assert.equal(log.after.notified_customers, ids.length);
    assert.equal(log.after.audience, audience);
    assert.deepEqual(published, ids);
  }
});

test('POST / audience all / new / returning: mọi khách đều nhận như cũ, câu SQL không lọc nhóm', async () => {
  seedCompleted();
  let n = 0;
  for (const audience of ['all', 'new', 'returning']) {
    db.notifications = []; db.audit = []; routeSql = [];
    const r = await call('POST', '', { code: 'MOI' + (++n) + '10', label: 'Cho mọi khách', percent_off: 10, audience });
    assert.equal(r.status, 201);
    assert.deepEqual(noticesOf().map(x => x.userId), CUSTOMER_IDS, audience);
    assert.match(notifyWrites()[0].q, /FROM dbo\.users u WHERE u\.role = @role;$/);
    assert.equal(oneLog('VOUCHER_CREATE', r.body.voucher.id).after.notified_customers, 3);
  }
});

test('voucher theo nhóm: sửa audience, ngưng, bật lại không gửi lại thông báo', async () => {
  seedCompleted();
  assert.equal((await call('POST', '', { code: 'NHOMSUA', label: 'Sửa', percent_off: 5, audience: 'loyal' })).status, 201);
  const before = clone(db.notifications);
  assert.deepEqual(before.map(x => x.user_id), [7]);
  routeSql = []; published = [];
  for (const [method, path, body] of [['PUT', '/10', { audience: 'walkin' }], ['PUT', '/10', { audience: 'all' }],
    ['PATCH', '/10/status', { is_active: false }], ['PATCH', '/10/status', { is_active: true }]]) {
    assert.equal((await call(method, path, body)).status, 200, method + ' ' + JSON.stringify(body));
    assert.deepEqual([db.notifications, notifyWrites(), published], [before, [], []]);
  }
});

test('POST /: audience sai -> 400 field audience, thông báo liệt kê đủ 6 giá trị, không mở transaction', async () => {
  for (const audience of ['vip', 'LOYAL', '']) {
    const r = await call('POST', '', { code: 'SAI01', label: 'Sai', percent_off: 5, audience });
    expectInvalid(r, 'audience');
    assert.equal(r.body.message, 'Đối tượng áp dụng phải là all, new, returning, walkin, occasional hoặc loyal');
  }
  assert.deepEqual([events, routeSql], [[], []]);
});
