'use strict';

const { test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');
const realSql = require('mssql');

const NOW = new Date('2026-12-10T00:00:00.000Z');
const at = min => new Date(NOW.getTime() + min * 60000);
const isoAt = min => at(min).toISOString();
const vnAt = min => { const d = new Date(at(min).getTime() + 7 * 3600000); return d.toISOString().slice(0, 16); };
let db, actor, events, failAudit, sqlLog, clock;
const clone = x => structuredClone(x);
const rs = (recordset = [], recordsets) => ({ recordset, recordsets: recordsets || [recordset], rowsAffected: [recordset.length] });
const done = n => ({ recordset: [], recordsets: [[]], rowsAffected: [n] });
const escRe = s => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
function like(value, pattern) {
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
const live = v => v.valid_until === null || v.valid_until > v.valid_from;
const v1Of = (d, sid) => d.versions.find(v => v.flash_sale_id === sid && v.version_no === 1);
function shownOf(d, sid, now) {
  const ran = d.versions.filter(v => v.flash_sale_id === sid && live(v) && v.valid_from <= now)
    .sort((a, b) => b.valid_from - a.valid_from || b.id - a.id);
  return ran[0] || v1Of(d, sid);
}
function statusIn(d, s, now) {
  if (s.stopped_at) return s.stopped_at <= now ? 'stopped' : 'stopping';
  return now < v1Of(d, s.id).valid_from ? 'scheduled' : 'active';
}
function programRow(d, s, now) {
  const v1 = v1Of(d, s.id), cv = shownOf(d, s.id, now);
  return { id: s.id, created_by: s.created_by, created_at: s.created_at, stop_requested_at: s.stop_requested_at,
    stopped_at: s.stopped_at, v1_id: v1.id, v1_duration_min: v1.duration_min, starts_at: v1.valid_from,
    v1_valid_until: v1.valid_until, version_id: cv.id, name: cv.name, duration_min: cv.duration_min };
}
const userCols = (d, prefix, uid) => {
  const u = d.users.find(x => x.id === uid);
  return { [prefix + '_user']: u ? u.id : null, [prefix + '_display']: u ? u.display_name : null };
};
const STATUS_FRAG = {
  scheduled: 'fs.stopped_at IS NULL AND @now < v1.valid_from',
  active: 'fs.stopped_at IS NULL AND v1.valid_from <= @now',
  stopping: 'fs.stopped_at IS NOT NULL AND @now < fs.stopped_at',
  stopped: 'fs.stopped_at IS NOT NULL AND fs.stopped_at <= @now',
};
const VERSION_SELECT = 'SELECT id, flash_sale_id, version_no, name, duration_min, valid_from, valid_until FROM dbo.flash_sale_versions'
  + ' WHERE flash_sale_id = @id ORDER BY version_no;';

class Transaction {
  async begin() { this.data = clone(db); events.push('begin'); }
  async commit() { db = this.data; this.data = null; events.push('commit'); }
  async rollback() { this.data = null; events.push('rollback'); }
}
class Request {
  constructor(tx) { this.tx = tx; this.p = {}; }
  input(name, type, value) { this.p[name] = value; return this; }
  async query(raw) {
    const q = raw.replace(/\s+/g, ' ').trim(), p = this.p;
    if (q.startsWith('INSERT INTO dbo.SecurityEvents')) return rs([]);
    const d = this.tx ? this.tx.data : db;
    if (!d) throw new Error('SQL sau commit/rollback');
    sqlLog.push(q);
    const inTx = () => assert.ok(this.tx, 'phải chạy trong transaction: ' + q.slice(0, 60));
    if (q.startsWith('INSERT INTO dbo.audit_logs')) {
      inTx();
      if (failAudit) throw new Error('audit giả lỗi');
      d.audit.push({ actor_user_id: p.actor_user_id, actor_role: p.actor_role, action: p.action, entity_type: p.entity_type,
        entity_id: p.entity_id, before: JSON.parse(p.before_json), after: JSON.parse(p.after_json) });
      return rs([{ id: String(d.audit.length) }]);
    }
    if (q.startsWith('DECLARE @result INT; EXEC @result = sp_getapplock')) {
      inTx();
      assert.equal(p.resource, 'breeze_flash_sale_schedule');
      assert.equal(p.timeout, 5000);
      assert.match(q, /@LockMode = 'Exclusive', @LockOwner = 'Transaction'/);
      return rs([{ result: d.applockResult === undefined ? 0 : d.applockResult }]);
    }
    if (q === 'SELECT SYSUTCDATETIME() AS now;') { inTx(); return rs([{ now: clock }]); }
    if (q.startsWith('DECLARE @now DATETIME2(3) = SYSUTCDATETIME(); DECLARE @total INT = (SELECT COUNT(*) FROM dbo.flash_sales fs JOIN')) {
      let list = d.programs.slice();
      for (const [st, frag] of Object.entries(STATUS_FRAG)) {
        if (q.includes(' WHERE ' + frag)) list = list.filter(s => statusIn(d, s, clock) === st);
      }
      if (q.includes('cv.name LIKE @q')) list = list.filter(s => like(shownOf(d, s.id, clock).name, p.q));
      list.sort((a, b) => v1Of(d, b.id).valid_from - v1Of(d, a.id).valid_from || b.id - a.id);
      assert.match(q, /ORDER BY v1\.valid_from DESC, fs\.id DESC OFFSET \(\(@actualPage - 1\) \* @limit\) ROWS FETCH NEXT @limit ROWS ONLY;$/);
      const total = list.length, pages = Math.ceil(total / p.limit), page = total === 0 ? 1 : Math.min(p.page, pages);
      const rows = list.slice((page - 1) * p.limit, page * p.limit).map(s => {
        const row = programRow(d, s, clock);
        return { ...row, ...userCols(d, 'created', s.created_by),
          item_count: d.items.filter(i => i.version_id === row.version_id).length };
      });
      return rs(rows, [[{ total, page, now: clock }], rows]);
    }
    if (q.startsWith('SELECT SYSUTCDATETIME() AS now; SELECT fs.id, fs.created_by, fs.created_at, fs.stop_requested_by')) {
      const s = d.programs.find(x => x.id === p.id);
      const versions = d.versions.filter(v => v.flash_sale_id === p.id).sort((a, b) => a.version_no - b.version_no)
        .map(v => ({ ...v, ...userCols(d, 'created', v.created_by), ...userCols(d, 'updated', v.updated_by) }));
      const vids = versions.map(v => v.id);
      const items = d.items.filter(i => vids.includes(i.version_id))
        .sort((a, b) => a.version_id - b.version_id || a.product_id - b.product_id).map(i => {
          const pr = d.products.find(x => x.id === i.product_id);
          return { version_id: i.version_id, product_id: i.product_id, flash_price: i.flash_price, name_vi: pr.name_vi,
            name_en: pr.name_en, images: pr.images, price: pr.price, sale_price: pr.sale_price, is_active: pr.is_active };
        });
      const prog = s ? [{ ...s, ...userCols(d, 'created', s.created_by), ...userCols(d, 'stop_requested', s.stop_requested_by) }] : [];
      return rs([], [[{ now: clock }], prog, s ? versions : [], s ? items : []]);
    }
    if (q.startsWith('SELECT p.id, p.slug, p.is_active, p.name_vi, p.name_en, p.price, p.sale_price, p.images')) {
      assert.match(q, /WHERE p\.is_active = 1 AND p\.sale_price IS NOT NULL ORDER BY p\.name_vi, p\.id;$/);
      return rs(d.products.filter(x => x.is_active && x.sale_price !== null)
        .sort((a, b) => a.name_vi.localeCompare(b.name_vi) || a.id - b.id)
        .map(x => ({ ...x, category_slug: 'sale', size_configured: 0, color_configured: 0 })));
    }
    if (q.startsWith('SELECT v.id, v.product_id, v.size, v.color, v.stock, v.is_base, v.is_active, c.is_active AS color_active')) {
      const ids = Object.values(p);
      return rs(d.variants.filter(v => ids.includes(v.product_id)).map(v => ({ ...v, color_active: null })));
    }
    if (q.startsWith('SELECT id, is_active, price, sale_price FROM dbo.products WHERE id IN')) {
      inTx();
      const ids = Object.values(p);
      return rs(d.products.filter(x => ids.includes(x.id)).map(x => ({ id: x.id, is_active: x.is_active, price: x.price,
        sale_price: x.sale_price })));
    }
    if (q.startsWith('SELECT TOP (1) fs.id, fs.created_by, fs.created_at, fs.stop_requested_at, fs.stopped_at, v1.id AS v1_id')) {
      inTx();
      assert.ok(q.endsWith('WHERE fs.stopped_at IS NULL OR fs.stopped_at > @now ORDER BY fs.id DESC;'));
      assert.equal(p.now.getTime(), clock.getTime());
      const open = d.programs.filter(s => !s.stopped_at || s.stopped_at > p.now).sort((a, b) => b.id - a.id)[0];
      return rs(open ? [programRow(d, open, p.now)] : []);
    }
    if (q === 'INSERT INTO dbo.flash_sales (created_by) OUTPUT INSERTED.id VALUES (@uid);') {
      inTx();
      if (d.dupOnInsert || d.programs.some(s => s.stop_requested_at === null)) {
        throw Object.assign(new Error("Cannot insert duplicate key row in object 'dbo.flash_sales' with unique index "
          + "'UX_flash_sales_one_open'"), { number: 2601 });
      }
      const s = { id: d.nextId++, created_by: p.uid, created_at: clock, stop_requested_by: null, stop_requested_at: null,
        stopped_at: null };
      d.programs.push(s);
      return rs([{ id: s.id }]);
    }
    if (q.startsWith('INSERT INTO dbo.flash_sale_versions (flash_sale_id, version_no, name, duration_min, valid_from, created_by)')) {
      inTx();
      const v = { id: d.nextId++, flash_sale_id: p.sid, version_no: p.no, name: p.name, duration_min: p.dur, valid_from: p.from,
        valid_until: null, created_by: p.uid, created_at: clock, updated_by: null, updated_at: null };
      d.versions.push(v);
      return rs([{ id: v.id }]);
    }
    if (q === 'INSERT INTO dbo.flash_sale_items (version_id, product_id, flash_price) VALUES (@vid, @pid, @price);') {
      inTx();
      d.items.push({ version_id: p.vid, product_id: p.pid, flash_price: p.price });
      return done(1);
    }
    if (q === 'SELECT id, created_by, stop_requested_at, stopped_at FROM dbo.flash_sales WITH (UPDLOCK, HOLDLOCK) WHERE id = @id;') {
      inTx();
      const s = d.programs.find(x => x.id === p.id);
      return rs(s ? [{ id: s.id, created_by: s.created_by, stop_requested_at: s.stop_requested_at, stopped_at: s.stopped_at }] : []);
    }
    if (q === VERSION_SELECT) {
      inTx();
      return rs(d.versions.filter(v => v.flash_sale_id === p.id).sort((a, b) => a.version_no - b.version_no)
        .map(v => ({ id: v.id, flash_sale_id: v.flash_sale_id, version_no: v.version_no, name: v.name,
          duration_min: v.duration_min, valid_from: v.valid_from, valid_until: v.valid_until })));
    }
    if (q === 'SELECT product_id, flash_price FROM dbo.flash_sale_items WHERE version_id = @vid ORDER BY product_id;') {
      inTx();
      return rs(d.items.filter(i => i.version_id === p.vid).sort((a, b) => a.product_id - b.product_id)
        .map(i => ({ product_id: i.product_id, flash_price: i.flash_price })));
    }
    if (q.startsWith('UPDATE dbo.flash_sale_versions SET name = @name, duration_min = @dur, valid_from = @from, updated_by = @uid')) {
      inTx();
      const v = d.versions.find(x => x.id === p.vid); if (!v) return done(0);
      Object.assign(v, { name: p.name, duration_min: p.dur, valid_from: p.from, updated_by: p.uid, updated_at: p.now });
      return done(1);
    }
    if (q === 'DELETE FROM dbo.flash_sale_items WHERE version_id = @vid;') {
      inTx();
      const n = d.items.length; d.items = d.items.filter(i => i.version_id !== p.vid);
      return done(n - d.items.length);
    }
    if (q === 'UPDATE dbo.flash_sale_versions SET valid_until = @until WHERE id = @vid;') {
      inTx();
      const v = d.versions.find(x => x.id === p.vid); if (!v) return done(0);
      v.valid_until = p.until;
      return done(1);
    }
    if (q.startsWith('UPDATE dbo.flash_sales SET stop_requested_by = @uid, stop_requested_at = @now, stopped_at = @stopped')) {
      inTx();
      const s = d.programs.find(x => x.id === p.id); if (!s) return done(0);
      Object.assign(s, { stop_requested_by: p.uid, stop_requested_at: p.now, stopped_at: p.stopped });
      return done(1);
    }
    if (q === 'UPDATE dbo.flash_sale_versions SET valid_until = valid_from WHERE flash_sale_id = @id AND valid_from > @now;') {
      inTx();
      const vs = d.versions.filter(v => v.flash_sale_id === p.id && v.valid_from > p.now);
      vs.forEach(v => { v.valid_until = v.valid_from; });
      return done(vs.length);
    }
    if (q === 'UPDATE dbo.flash_sale_versions SET valid_until = @stopped WHERE flash_sale_id = @id AND valid_from <= @now '
      + 'AND (valid_until IS NULL OR valid_until > @now);') {
      inTx();
      const vs = d.versions.filter(v => v.flash_sale_id === p.id && v.valid_from <= p.now && (v.valid_until === null || v.valid_until > p.now));
      vs.forEach(v => { v.valid_until = p.stopped; });
      return done(vs.length);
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
let server, base;
before(async () => {
  server = app.listen(0, '127.0.0.1');
  await new Promise(resolve => server.once('listening', resolve));
  base = 'http://127.0.0.1:' + server.address().port + '/api/admin/flash-sales';
});
after(async () => { await new Promise(resolve => server.close(resolve)); });

const ADMIN = { id: 1, email: 'admin@example.test', role: 'admin' };
const STAFF = { id: 2, email: 'staff@example.test', role: 'staff' };
const CUSTOMER = { id: 3, email: 'khach@example.test', role: 'customer' };
const P = (id, over = {}) => ({ id, name_vi: 'Sản phẩm ' + id, name_en: 'Product ' + id, price: 200000, sale_price: 150000,
  is_active: true, images: JSON.stringify(['img/p' + id + '.jpg', 'img/x.jpg']), slug: 'p' + id, ...over });
const prog = (id, over = {}) => ({ id, created_by: 1, created_at: at(-3000), stop_requested_by: null, stop_requested_at: null,
  stopped_at: null, ...over });
const ver = (id, sid, no, from, over = {}) => ({ id, flash_sale_id: sid, version_no: no, name: 'CT ' + sid, duration_min: 30,
  valid_from: at(from), valid_until: null, created_by: 1, created_at: at(-3000), updated_by: null, updated_at: null, ...over });
beforeEach(() => {
  db = { nextId: 100, audit: [],
    users: [{ id: 1, display_name: 'Quản trị' }, { id: 2, display_name: 'Nhân viên' }, { id: 4, display_name: null }],
    products: [P(10, { name_vi: 'Áo thun' }), P(11, { name_vi: 'Quần jean' }), P(12, { name_vi: 'Giày', sale_price: null }),
      P(13, { name_vi: 'Túi', is_active: false }), P(0, { name_vi: 'Bông tai', images: null })],
    variants: [{ id: 1, product_id: 10, size: null, color: null, stock: 5, is_base: true, is_active: true },
      { id: 2, product_id: 11, size: null, color: null, stock: 0, is_base: true, is_active: true },
      { id: 3, product_id: 0, size: null, color: null, stock: 7, is_base: true, is_active: true },
      { id: 4, product_id: 0, size: 'S', color: null, stock: 100, is_base: false, is_active: true }],
    programs: [prog(1, { stop_requested_by: 2, stop_requested_at: at(-410), stopped_at: at(-400) }), prog(2),
      prog(3, { created_by: 99, stop_requested_by: 4, stop_requested_at: at(-1950), stopped_at: at(-1900) })],
    versions: [ver(10, 1, 1, -1000, { duration_min: 15, valid_until: at(-400) }), ver(20, 2, 1, -170),
      ver(30, 3, 1, -2000, { name: 'Giảm 50% [x]', duration_min: 60, valid_until: at(-1900) })],
    items: [{ version_id: 10, product_id: 0, flash_price: 50000 }, { version_id: 20, product_id: 10, flash_price: 90000 },
      { version_id: 20, product_id: 11, flash_price: 99000 }, { version_id: 30, product_id: 10, flash_price: 1000 }] };
  actor = STAFF; events = []; failAudit = false; sqlLog = []; clock = NOW;
});

async function call(method, path, body) {
  const r = await fetch(base + path, { method, headers: { 'Content-Type': 'application/json' },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
  const text = await r.text();
  let json; try { json = JSON.parse(text); } catch { json = { raw: text }; }
  return { status: r.status, body: json, cache: r.headers.get('cache-control') };
}
const quiet = t => t.mock.method(console, 'error', () => {});
const newProgram = (over = {}) => ({ name: 'Black Friday', starts_at: vnAt(30), duration_min: 20,
  items: [{ product_id: 10, flash_price: 90000 }, { product_id: 0, flash_price: 1 }], ...over });
const edit = (over = {}) => ({ name: 'CT 2 mới', duration_min: 45, items: [{ product_id: 10, flash_price: 85000 }], ...over });
const idx = pred => sqlLog.findIndex(pred);
const stopP2 = () => Object.assign(db.programs[1], { stop_requested_by: 1, stop_requested_at: at(-60), stopped_at: at(-50) });
const scheduledOnly = (fromMin = 30) => {
  stopP2();
  db.programs.push(prog(5, { created_by: 4 }));
  db.versions.push(ver(50, 5, 1, fromMin, { name: 'Sắp chạy', duration_min: 20 }));
  db.items.push({ version_id: 50, product_id: 11, flash_price: 70000 });
};
const ITEM = (pid, price, over = {}) => ({ product_id: pid, flash_price: price, name_vi: { 10: 'Áo thun', 11: 'Quần jean', 0: 'Bông tai' }[pid],
  name_en: 'Product ' + pid, image: pid === 0 ? null : 'img/p' + pid + '.jpg', price: 200000, sale_price: 150000, is_active: true, ...over });
const V20 = { id: 20, version_no: 1, name: 'CT 2', duration_min: 30, valid_from: isoAt(-170), valid_until: null,
  created_at: isoAt(-3000), created_by_name: 'Quản trị', created_by_deleted: false, updated_by_name: null, updated_by_deleted: false,
  updated_at: null, voided_by_stop: false, items: [ITEM(10, 90000), ITEM(11, 99000)] };

test('quyền: staff GET + PUT được; staff POST / và stop -> 403 không chạm SQL; customer 403 mọi route', async () => {
  for (const [m, path, body] of [['POST', '/', newProgram()], ['POST', '/2/stop']]) {
    sqlLog = [];
    const r = await call(m, path, body);
    assert.deepEqual([r.status, r.body.code], [403, 'FORBIDDEN'], path);
    assert.deepEqual(sqlLog, []);
  }
  for (const path of ['/', '/eligible-products', '/2']) assert.equal((await call('GET', path)).status, 200, path);
  assert.equal((await call('PUT', '/2', edit())).status, 200);
  actor = CUSTOMER; sqlLog = [];
  for (const [m, path] of [['GET', '/'], ['GET', '/eligible-products'], ['GET', '/2'], ['POST', '/'], ['PUT', '/2'],
    ['POST', '/2/stop'], ['POST', '/2/cancel'], ['POST', '/2/end']]) {
    assert.equal((await call(m, path, m === 'GET' ? undefined : {})).status, 403, m + ' ' + path);
  }
  assert.deepEqual(sqlLog, []);
  actor = ADMIN;
  for (const path of ['/2/cancel', '/2/end']) assert.equal((await call('POST', path, {})).status, 404, 'route cũ đã bỏ: ' + path);
  assert.equal((await call('POST', '/2/stop')).status, 200);
});

test('GET /: starts_at DESC, tên + thời lượng của phiên bản đang hiệu lực, trạng thái theo giờ SQL, người tạo, server_now', async () => {
  db.versions.push(ver(21, 2, 2, 10, { name: 'CT 2 chờ', duration_min: 45 }));
  db.versions[1].valid_until = at(10);
  const r = await call('GET', '/');
  assert.equal(r.status, 200);
  assert.equal(r.cache, 'no-store');
  assert.deepEqual([r.body.page, r.body.limit, r.body.total, r.body.totalPages, r.body.server_now], [1, 20, 3, 1, NOW.toISOString()]);
  assert.deepEqual(r.body.flash_sales, [
    { id: 2, name: 'CT 2', starts_at: isoAt(-170), duration_min: 30, status: 'active', stopped_at: null, item_count: 2,
      created_by_name: 'Quản trị', created_by_deleted: false },
    { id: 1, name: 'CT 1', starts_at: isoAt(-1000), duration_min: 15, status: 'stopped', stopped_at: isoAt(-400), item_count: 1,
      created_by_name: 'Quản trị', created_by_deleted: false },
    { id: 3, name: 'Giảm 50% [x]', starts_at: isoAt(-2000), duration_min: 60, status: 'stopped', stopped_at: isoAt(-1900),
      item_count: 1, created_by_name: null, created_by_deleted: true }]);
  scheduledOnly();
  const s = await call('GET', '/');
  assert.deepEqual(s.body.flash_sales.map(x => [x.id, x.name, x.status, x.created_by_name, x.created_by_deleted]),
    [[5, 'Sắp chạy', 'scheduled', null, false], [2, 'CT 2', 'stopped', 'Quản trị', false], [1, 'CT 1', 'stopped', 'Quản trị', false],
      [3, 'Giảm 50% [x]', 'stopped', null, true]], 'chưa chạy -> tên bản 1');
});

test('GET /: lọc status trong SQL theo @now, q theo tên (thoát % _ [), phân trang; tham số sai -> 400 FLASH_SALE_INVALID_INPUT', async () => {
  db.programs[0].stopped_at = at(10);
  scheduledOnly();
  db.programs[1].stopped_at = at(-50);
  for (const [status, ids] of [['scheduled', [5]], ['active', []], ['stopping', [1]], ['stopped', [2, 3]], ['all', [5, 2, 1, 3]]]) {
    const r = await call('GET', '/?status=' + status);
    assert.deepEqual(r.body.flash_sales.map(s => s.id), ids, status);
    assert.ok(r.body.flash_sales.every(s => status === 'all' || s.status === status), 'trạng thái lib khớp bộ lọc SQL: ' + status);
  }
  assert.deepEqual((await call('GET', '/?q=' + encodeURIComponent(' 50% '))).body.flash_sales.map(s => s.id), [3]);
  assert.deepEqual((await call('GET', '/?q=' + encodeURIComponent('[x]'))).body.flash_sales.map(s => s.id), [3]);
  assert.deepEqual((await call('GET', '/?q=_')).body.flash_sales, []);
  assert.deepEqual((await call('GET', '/?q=ct')).body.flash_sales.map(s => s.id), [2, 1]);
  const p2 = await call('GET', '/?limit=3&page=2');
  assert.deepEqual([p2.body.page, p2.body.totalPages, p2.body.total, p2.body.flash_sales.map(s => s.id)], [2, 2, 4, [3]]);
  const far = await call('GET', '/?limit=3&page=9');
  assert.equal(far.body.page, 2, 'trang quá số trang -> trang cuối');
  for (const qs of ['?status=running', '?status=upcoming', '?limit=51', '?page=0', '?limit=abc']) {
    const r = await call('GET', '/' + qs);
    assert.deepEqual([r.status, r.body.code], [400, 'FLASH_SALE_INVALID_INPUT'], qs);
  }
});

test('GET /eligible-products: không bị /:id nuốt; chỉ sản phẩm đang bán + có sale_price, sắp theo tên, tồn biến thể bán được', async () => {
  const r = await call('GET', '/eligible-products');
  assert.equal(r.status, 200);
  assert.deepEqual(r.body, { status: 'ok', products: [
    { id: 10, name_vi: 'Áo thun', name_en: 'Product 10', price: 200000, sale_price: 150000, image: 'img/p10.jpg', stock: 5 },
    { id: 0, name_vi: 'Bông tai', name_en: 'Product 0', price: 200000, sale_price: 150000, image: null, stock: 7 },
    { id: 11, name_vi: 'Quần jean', name_en: 'Product 11', price: 200000, sale_price: 150000, image: 'img/p11.jpg', stock: 0 }] });
  assert.ok(!sqlLog.some(q => q.includes('FROM dbo.flash_sales fs')), 'không chạy SQL chi tiết chương trình');
});

test('GET /:id: chương trình + phiên bản hiện hành + lịch sử + vòng hiện tại (khoảng nghỉ) + 3 vòng kế tiếp + người thao tác', async () => {
  const r = await call('GET', '/2');
  assert.equal(r.status, 200);
  assert.deepEqual(r.body, { status: 'ok', server_now: NOW.toISOString(), flash_sale: {
    id: 2, name: 'CT 2', starts_at: isoAt(-170), duration_min: 30, status: 'active', created_at: isoAt(-3000),
    created_by_name: 'Quản trị', created_by_deleted: false, updated_at: null, updated_by_name: null, updated_by_deleted: false,
    stop_requested_at: null, stopped_at: null, stop_requested_by_name: null, stop_requested_by_deleted: false,
    items: V20.items, current_version: V20, pending_version: null, versions: [V20],
    current_round: { kind: 'default', version_id: null, starts_at: isoAt(-50), ends_at: isoAt(10) },
    next_round_starts: [isoAt(10), isoAt(100), isoAt(190)], warnings: [] } });
  clock = at(-70);
  const inRound = (await call('GET', '/2')).body.flash_sale.current_round;
  assert.deepEqual(inRound, { kind: 'program', version_id: 20, starts_at: isoAt(-80), ends_at: isoAt(-50) });
  clock = NOW;
  const stopped = (await call('GET', '/3')).body.flash_sale;
  assert.deepEqual([stopped.status, stopped.current_version, stopped.pending_version, stopped.name, stopped.stopped_at,
    stopped.stop_requested_by_name, stopped.stop_requested_by_deleted, stopped.created_by_name, stopped.created_by_deleted,
    stopped.next_round_starts], ['stopped', null, null, 'Giảm 50% [x]', isoAt(-1900), null, false, null, true, []]);
  assert.deepEqual([(await call('GET', '/1')).body.flash_sale.stop_requested_by_name], ['Nhân viên']);
  assert.deepEqual(await call('GET', '/999').then(x => [x.status, x.body.code]), [404, 'FLASH_SALE_NOT_FOUND']);
  assert.deepEqual(await call('GET', '/abc').then(x => [x.status, x.body.code, x.body.field]), [400, 'FLASH_SALE_INVALID_INPUT', 'id']);
});

test('GET /:id: bản chờ kèm effective_from, người sửa gần nhất, cảnh báo sản phẩm rời Khuyến Mãi / ngừng bán', async () => {
  db.versions[1].valid_until = at(10);
  db.versions.push(ver(21, 2, 2, 10, { name: 'CT 2 chờ', duration_min: 45, created_by: 2, created_at: at(-5), updated_by: 4,
    updated_at: at(-1) }));
  db.items.push({ version_id: 21, product_id: 13, flash_price: 1000 });
  db.products.find(x => x.id === 11).sale_price = null;
  const f = (await call('GET', '/2')).body.flash_sale;
  assert.equal(f.pending_version.effective_from, isoAt(10));
  assert.deepEqual([f.pending_version.id, f.pending_version.name, f.pending_version.duration_min, f.current_version.id,
    f.current_version.valid_until, f.versions.map(v => v.id), f.name], [21, 'CT 2 chờ', 45, 20, isoAt(10), [20, 21], 'CT 2']);
  assert.deepEqual([f.updated_at, f.updated_by_name, f.updated_by_deleted], [isoAt(-1), null, false]);
  assert.deepEqual(f.warnings, [{ version_id: 20, product_id: 11, code: 'FLASH_PRODUCT_NOT_ON_SALE' },
    { version_id: 21, product_id: 13, code: 'FLASH_PRODUCT_INACTIVE' }]);
  assert.deepEqual(f.next_round_starts, [isoAt(10), isoAt(115), isoAt(220)], 'vòng kế tiếp theo chu kỳ của bản chờ');
  db.versions[3].updated_by = null; db.versions[3].updated_at = null;
  const g = (await call('GET', '/2')).body.flash_sale;
  assert.deepEqual([g.updated_at, g.updated_by_name, g.updated_by_deleted], [isoAt(-5), 'Nhân viên', false],
    'phiên bản mới do người sửa tạo -> người sửa gần nhất = created_by của phiên bản');
});

test('POST (admin): 201 + chi tiết; applock -> giờ SQL -> sản phẩm -> kiểm chương trình mở -> ghi; 1 dòng audit FLASH_SALE_CREATE', async () => {
  actor = ADMIN; stopP2();
  const r = await call('POST', '/', newProgram({ name: '  Black Friday  ' }));
  assert.equal(r.status, 201, JSON.stringify(r.body));
  const f = r.body.flash_sale;
  assert.deepEqual([f.id, f.name, f.starts_at, f.duration_min, f.status, f.current_version, f.pending_version.effective_from,
    f.pending_version.version_no, f.created_by_name, f.items.map(i => [i.product_id, i.flash_price])],
  [100, 'Black Friday', isoAt(30), 20, 'scheduled', null, isoAt(30), 1, 'Quản trị', [[0, 1], [10, 90000]]]);
  assert.deepEqual(f.current_round, { kind: 'default', version_id: null, starts_at: NOW.toISOString(), ends_at: isoAt(30) });
  assert.deepEqual(f.next_round_starts, [isoAt(30), isoAt(110), isoAt(190)]);
  assert.deepEqual(db.versions.at(-1), { id: 101, flash_sale_id: 100, version_no: 1, name: 'Black Friday', duration_min: 20,
    valid_from: at(30), valid_until: null, created_by: 1, created_at: NOW, updated_by: null, updated_at: null });
  const order = [q => q.includes('sp_getapplock'), q => q === 'SELECT SYSUTCDATETIME() AS now;',
    q => q.startsWith('SELECT id, is_active, price, sale_price FROM dbo.products'), q => q.startsWith('SELECT TOP (1) fs.id'),
    q => q.startsWith('INSERT INTO dbo.flash_sales'), q => q.startsWith('INSERT INTO dbo.flash_sale_versions'),
    q => q.startsWith('INSERT INTO dbo.flash_sale_items'), q => q.startsWith('INSERT INTO dbo.audit_logs')].map(idx);
  assert.ok(order.every((v, i) => v >= 0 && (i === 0 || v > order[i - 1])), 'thứ tự SQL: ' + order);
  assert.deepEqual(db.audit, [{ actor_user_id: 1, actor_role: 'admin', action: 'FLASH_SALE_CREATE', entity_type: 'flash_sale',
    entity_id: '100', before: null, after: { flash_sale: { name: 'Black Friday', starts_at: isoAt(30), duration_min: 20 },
      items: [{ product_id: 0, flash_price: 1 }, { product_id: 10, flash_price: 90000 }] } }]);
  assert.deepEqual(events, ['begin', 'commit']);
});

test('POST: 400 từng mã lỗi chính qua HTTP (parse trước kiểm chương trình mở); mỗi lỗi rollback, 0 audit, không ghi gì', async () => {
  actor = ADMIN;
  const cases = [
    [{ name: '   ' }, 'FLASH_SALE_INVALID_NAME', 'name'],
    [{ starts_at: vnAt(30).slice(0, 16) + ':30' }, 'FLASH_SALE_START_NOT_WHOLE_MINUTE', 'starts_at'],
    [{ starts_at: vnAt(0) }, 'FLASH_SALE_START_NOT_FUTURE', 'starts_at'],
    [{ starts_at: vnAt(61) }, 'FLASH_SALE_START_TOO_FAR', 'starts_at'],
    [{ starts_at: 'ngày mai' }, 'FLASH_SALE_INVALID_TIME', 'starts_at'],
    [{ duration_min: 14 }, 'FLASH_SALE_INVALID_DURATION', 'duration_min'],
    [{ duration_min: 61 }, 'FLASH_SALE_INVALID_DURATION', 'duration_min'],
    [{ duration_min: '20' }, 'FLASH_SALE_INVALID_DURATION', 'duration_min'],
    [{ items: [] }, 'FLASH_SALE_INVALID_ITEMS', 'items'],
  ];
  for (const [over, code, field] of cases) {
    events = [];
    const r = await call('POST', '/', newProgram(over));
    assert.deepEqual([r.status, r.body.status, r.body.code, r.body.field], [400, 'error', code, field], JSON.stringify(over));
    assert.deepEqual(events, ['begin', 'rollback']);
  }
  const r = await call('POST', '/', newProgram({ items: [{ product_id: 12, flash_price: 1 }, { product_id: 13, flash_price: 1 },
    { product_id: 999, flash_price: 1 }, { product_id: 10, flash_price: 200000 }] }));
  assert.deepEqual([r.status, r.body.code, r.body.items], [400, 'FLASH_SALE_INVALID_ITEMS', [
    { index: 0, product_id: 12, code: 'FLASH_PRODUCT_NOT_ON_SALE' }, { index: 1, product_id: 13, code: 'FLASH_PRODUCT_INACTIVE' },
    { index: 2, product_id: 999, code: 'FLASH_PRODUCT_NOT_FOUND' }, { index: 3, product_id: 10, code: 'FLASH_PRICE_NOT_BELOW_PRICE' }]]);
  assert.equal(idx(q => q.startsWith('SELECT TOP (1) fs.id')), -1, 'lỗi dữ liệu báo trước 409 chương trình mở');
  assert.deepEqual([db.programs.length, db.versions.length, db.items.length, db.audit.length], [3, 3, 4, 0]);
});

test('POST: 409 FLASH_SALE_ACTIVE_EXISTS khi có chương trình scheduled / active / stopping (kèm chương trình đó); hết thì tạo được', async () => {
  actor = ADMIN;
  const conflictOf = async () => {
    events = [];
    const r = await call('POST', '/', newProgram());
    assert.deepEqual(events, ['begin', 'rollback']);
    return [r.status, r.body.code, r.body.conflict];
  };
  assert.deepEqual(await conflictOf(), [409, 'FLASH_SALE_ACTIVE_EXISTS',
    { id: 2, name: 'CT 2', starts_at: isoAt(-170), duration_min: 30, status: 'active', stopped_at: null }]);
  Object.assign(db.programs[1], { stop_requested_by: 1, stop_requested_at: at(-70), stopped_at: at(10) });
  assert.deepEqual(await conflictOf(), [409, 'FLASH_SALE_ACTIVE_EXISTS',
    { id: 2, name: 'CT 2', starts_at: isoAt(-170), duration_min: 30, status: 'stopping', stopped_at: isoAt(10) }]);
  scheduledOnly(45);
  assert.deepEqual(await conflictOf(), [409, 'FLASH_SALE_ACTIVE_EXISTS',
    { id: 5, name: 'Sắp chạy', starts_at: isoAt(45), duration_min: 20, status: 'scheduled', stopped_at: null }]);
  Object.assign(db.programs[3], { stop_requested_by: 1, stop_requested_at: at(-1), stopped_at: at(-1) });
  db.programs[1].stopped_at = NOW;
  assert.equal((await call('POST', '/', newProgram())).status, 201, 'stopped_at = now -> đã ngưng');
  assert.equal(db.audit.length, 1);
});

test('POST: lỗi 2601 của UX_flash_sales_one_open -> 409 FLASH_SALE_ACTIVE_EXISTS, rollback, 0 audit', async () => {
  actor = ADMIN; stopP2(); db.dupOnInsert = true;
  const r = await call('POST', '/', newProgram());
  assert.deepEqual([r.status, r.body], [409, { status: 'error', code: 'FLASH_SALE_ACTIVE_EXISTS',
    message: 'Đang có chương trình Flash Sale chưa ngưng. Chỉ tạo được chương trình mới khi mọi chương trình đã ngưng' }]);
  assert.deepEqual([events.at(-1), db.audit.length, db.programs.length], ['rollback', 0, 3]);
});

test('applock quá hạn -> 503 FLASH_SALE_BUSY ở POST / PUT / stop, không chạy câu nào khác', async () => {
  actor = ADMIN; db.applockResult = -1;
  for (const [m, path, body] of [['POST', '/', newProgram()], ['PUT', '/2', edit()], ['POST', '/2/stop']]) {
    sqlLog = []; events = [];
    const r = await call(m, path, body);
    assert.deepEqual([r.status, r.body.code], [503, 'FLASH_SALE_BUSY'], path);
    assert.equal(sqlLog.length, 1, 'chỉ câu applock');
    assert.ok(sqlLog[0].includes('sp_getapplock'));
    assert.deepEqual(events, ['begin', 'rollback']);
  }
});

test('audit() lỗi -> rollback toàn bộ, 500 FLASH_SALE_ADMIN_ERROR, không lộ chi tiết (POST / PUT / stop)', async (t) => {
  quiet(t); actor = ADMIN; failAudit = true;
  const snapshot = clone({ programs: db.programs, versions: db.versions, items: db.items });
  for (const [m, path, body] of [['PUT', '/2', edit()], ['POST', '/2/stop']]) {
    const r = await call(m, path, body);
    assert.deepEqual([r.status, r.body], [500, { status: 'error', code: 'FLASH_SALE_ADMIN_ERROR',
      message: 'Không xử lý được chương trình Flash Sale. Vui lòng thử lại' }], path);
  }
  stopP2();
  const before = clone({ programs: db.programs, versions: db.versions, items: db.items });
  assert.equal((await call('POST', '/', newProgram())).status, 500);
  assert.deepEqual(clone({ programs: db.programs, versions: db.versions, items: db.items }), before);
  assert.notDeepEqual(before, snapshot);
  assert.equal(db.audit.length, 0);
});

test('PUT trước S (sửa tại chỗ bản 1): đổi tên / thời lượng / S / sản phẩm, ghi updated_by + updated_at; effective_from = S mới', async () => {
  scheduledOnly(30);
  const r = await call('PUT', '/5', { name: 'Sắp chạy 2', duration_min: 60, starts_at: vnAt(45),
    items: [{ product_id: 0, flash_price: 1000 }] });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(r.body.effective_from, isoAt(45));
  assert.deepEqual([r.body.flash_sale.starts_at, r.body.flash_sale.status, r.body.flash_sale.versions.length,
    r.body.flash_sale.updated_by_name], [isoAt(45), 'scheduled', 1, 'Nhân viên']);
  assert.deepEqual(db.versions.find(v => v.id === 50), { id: 50, flash_sale_id: 5, version_no: 1, name: 'Sắp chạy 2', duration_min: 60,
    valid_from: at(45), valid_until: null, created_by: 1, created_at: at(-3000), updated_by: 2, updated_at: NOW });
  assert.deepEqual(db.items.filter(i => i.version_id === 50), [{ version_id: 50, product_id: 0, flash_price: 1000 }]);
  assert.deepEqual(db.audit, [{ actor_user_id: 2, actor_role: 'staff', action: 'FLASH_SALE_UPDATE', entity_type: 'flash_sale',
    entity_id: '5', before: { flash_sale: { name: 'Sắp chạy', starts_at: isoAt(30), duration_min: 20 },
      items: [{ product_id: 11, flash_price: 70000 }] },
    after: { flash_sale: { name: 'Sắp chạy 2', starts_at: isoAt(45), duration_min: 60 }, items: [{ product_id: 0, flash_price: 1000 }],
      effective_from: isoAt(45) } }]);
  const keep = await call('PUT', '/5', { name: 'Sắp chạy 2', duration_min: 60, items: [{ product_id: 0, flash_price: 1000 }] });
  assert.equal(keep.body.effective_from, isoAt(45), 'không gửi starts_at -> giữ S');
  assert.deepEqual([db.audit[1].before, db.audit[1].after], [{}, {}], 'không đổi gì -> {} / {}');
  const far = await call('PUT', '/5', edit({ starts_at: vnAt(61) }));
  assert.deepEqual([far.status, far.body.code], [400, 'FLASH_SALE_START_TOO_FAR']);
});

test('PUT khi đang chạy (khoảng nghỉ / giữa vòng): phiên bản mới neo vòng kế tiếp, bản cũ valid_until = effective_from, vòng hiện tại không đổi', async () => {
  for (const [clk, round] of [[NOW, { kind: 'default', version_id: null, starts_at: isoAt(-50), ends_at: isoAt(10) }],
    [at(-70), { kind: 'program', version_id: 20, starts_at: isoAt(-80), ends_at: isoAt(-50) }]]) {
    const saved = clone(db);
    clock = clk;
    const r = await call('PUT', '/2', edit());
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.equal(r.body.effective_from, isoAt(10));
    const f = r.body.flash_sale;
    assert.deepEqual([f.current_round, f.name, f.current_version.id, f.current_version.valid_until, f.pending_version.id,
      f.pending_version.effective_from, f.pending_version.duration_min, f.updated_by_name],
    [round, 'CT 2', 20, isoAt(10), 100, isoAt(10), 45, 'Nhân viên']);
    assert.deepEqual(db.versions.find(v => v.id === 20).valid_until, at(10));
    assert.deepEqual(db.versions.at(-1), { id: 100, flash_sale_id: 2, version_no: 2, name: 'CT 2 mới', duration_min: 45,
      valid_from: at(10), valid_until: null, created_by: 2, created_at: clk, updated_by: null, updated_at: null });
    assert.deepEqual(db.items.filter(i => i.version_id === 20).length, 2, 'sản phẩm vòng đang chạy giữ nguyên');
    assert.deepEqual(db.audit.at(-1), { actor_user_id: 2, actor_role: 'staff', action: 'FLASH_SALE_UPDATE', entity_type: 'flash_sale',
      entity_id: '2', before: { flash_sale: { name: 'CT 2', starts_at: isoAt(-170), duration_min: 30 },
        items: [{ product_id: 10, flash_price: 90000 }, { product_id: 11, flash_price: 99000 }] },
      after: { flash_sale: { name: 'CT 2 mới', starts_at: isoAt(-170), duration_min: 45 }, items: [{ product_id: 10, flash_price: 85000 }],
        effective_from: isoAt(10) } });
    db = saved;
  }
});

test('PUT lần 2 khi đã có bản chờ: ghi đè tại chỗ bản chờ (updated_*), không tạo phiên bản thứ 3; starts_at -> 400 FLASH_SALE_START_LOCKED', async () => {
  assert.equal((await call('PUT', '/2', edit())).status, 200);
  actor = ADMIN;
  const r = await call('PUT', '/2', edit({ name: 'Lần 2', items: [{ product_id: 11, flash_price: 1 }] }));
  assert.equal(r.status, 200);
  assert.equal(r.body.effective_from, isoAt(10));
  assert.deepEqual(db.versions.filter(v => v.flash_sale_id === 2).map(v => [v.id, v.version_no, v.name, v.updated_by]),
    [[20, 1, 'CT 2', null], [100, 2, 'Lần 2', 1]]);
  assert.deepEqual(db.items.filter(i => i.version_id === 100), [{ version_id: 100, product_id: 11, flash_price: 1 }]);
  assert.deepEqual([db.audit.length, db.audit[1].before.flash_sale.name, db.audit[1].after.effective_from], [2, 'CT 2 mới', isoAt(10)],
    'before = bản chờ cũ');
  for (const path of ['/2']) {
    events = [];
    const locked = await call('PUT', path, edit({ starts_at: vnAt(30) }));
    assert.deepEqual([locked.status, locked.body.code, locked.body.field], [400, 'FLASH_SALE_START_LOCKED', 'starts_at']);
    assert.deepEqual(events, ['begin', 'rollback']);
  }
  db.versions = db.versions.filter(v => v.id !== 100); db.versions.find(v => v.id === 20).valid_until = null;
  const active = await call('PUT', '/2', edit({ starts_at: vnAt(30) }));
  assert.deepEqual([active.status, active.body.code], [400, 'FLASH_SALE_START_LOCKED'], 'đã chạy lần đầu, không có bản chờ');
  assert.equal(db.audit.length, 2);
});

test('PUT: 404; đang ngưng / đã ngưng -> 409 FLASH_SALE_STOPPED trước khi kiểm dữ liệu; lỗi dữ liệu -> 400, 0 audit', async () => {
  assert.deepEqual(await call('PUT', '/999', edit()).then(x => [x.status, x.body.code]), [404, 'FLASH_SALE_NOT_FOUND']);
  for (const id of [1, 3]) {
    const r = await call('PUT', '/' + id, { name: '' });
    assert.deepEqual([r.status, r.body.code], [409, 'FLASH_SALE_STOPPED'], 'đã ngưng ' + id);
  }
  Object.assign(db.programs[1], { stop_requested_by: 1, stop_requested_at: at(-70), stopped_at: at(10) });
  assert.deepEqual(await call('PUT', '/2', edit()).then(x => [x.status, x.body.code]), [409, 'FLASH_SALE_STOPPED'], 'đang ngưng');
  db.programs[1] = prog(2);
  for (const [body, code] of [[edit({ duration_min: 10 }), 'FLASH_SALE_INVALID_DURATION'], [edit({ items: [{ product_id: 12, flash_price: 1 }] }),
    'FLASH_SALE_INVALID_ITEMS'], [edit({ name: 'x'.repeat(121) }), 'FLASH_SALE_INVALID_NAME']]) {
    assert.deepEqual(await call('PUT', '/2', body).then(x => [x.status, x.body.code]), [400, code]);
  }
  assert.deepEqual(await call('PUT', '/0', edit()).then(x => [x.status, x.body.code, x.body.field]), [400, 'FLASH_SALE_INVALID_INPUT', 'id']);
  assert.deepEqual([db.audit.length, db.versions.length], [0, 3]);
});

test('stop trong vòng chương trình -> stopping, stopped_at = hết vòng; phiên bản hiện hành valid_until = stopped_at; lần 2 -> 409', async () => {
  actor = ADMIN; clock = at(-70);
  const r = await call('POST', '/2/stop');
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(r.body.stopped_at, isoAt(-50));
  assert.deepEqual([r.body.flash_sale.status, r.body.flash_sale.current_round.kind, r.body.flash_sale.stop_requested_by_name],
    ['stopping', 'program', 'Quản trị']);
  assert.deepEqual(db.programs[1], { ...prog(2), stop_requested_by: 1, stop_requested_at: at(-70), stopped_at: at(-50) });
  assert.deepEqual(db.versions.find(v => v.id === 20).valid_until, at(-50));
  assert.deepEqual(db.audit, [{ actor_user_id: 1, actor_role: 'admin', action: 'FLASH_SALE_STOP', entity_type: 'flash_sale',
    entity_id: '2', before: { flash_sale: { status: 'active' } }, after: { flash_sale: { status: 'stopping', stopped_at: isoAt(-50) } } }]);
  for (const [m, path, body] of [['POST', '/2/stop'], ['PUT', '/2', edit()]]) {
    assert.deepEqual(await call(m, path, body).then(x => [x.status, x.body.code]), [409, 'FLASH_SALE_STOPPED'], path);
  }
  clock = at(-50);
  assert.equal((await call('GET', '/2')).body.flash_sale.status, 'stopped');
  assert.equal(db.audit.length, 1);
});

test('stop trong khoảng nghỉ khi có bản chờ -> stopped ngay; hiện hành valid_until = now, bản chờ rỗng (valid_until = valid_from)', async () => {
  assert.equal((await call('PUT', '/2', edit())).status, 200);
  actor = ADMIN;
  const r = await call('POST', '/2/stop');
  assert.equal(r.body.stopped_at, NOW.toISOString());
  assert.deepEqual([r.body.flash_sale.status, r.body.flash_sale.pending_version, r.body.flash_sale.next_round_starts],
    ['stopped', null, []]);
  assert.deepEqual(db.versions.filter(v => v.flash_sale_id === 2).map(v => [v.id, v.valid_from, v.valid_until]),
    [[20, at(-170), NOW], [100, at(10), at(10)]]);
  assert.deepEqual(db.audit.at(-1).after, { flash_sale: { status: 'stopped', stopped_at: NOW.toISOString() } });
  assert.deepEqual(db.audit.at(-1).before, { flash_sale: { status: 'active' } });
});

test('stop trước S -> stopped ngay, bản 1 rỗng; stop 404 / id sai; tạo được chương trình mới ngay sau đó', async () => {
  actor = ADMIN; scheduledOnly(30);
  const r = await call('POST', '/5/stop');
  assert.deepEqual([r.status, r.body.stopped_at, r.body.flash_sale.status], [200, NOW.toISOString(), 'stopped']);
  assert.deepEqual([db.versions.find(v => v.id === 50).valid_from, db.versions.find(v => v.id === 50).valid_until], [at(30), at(30)]);
  assert.deepEqual(db.audit.at(-1).before, { flash_sale: { status: 'scheduled' } });
  assert.deepEqual(await call('POST', '/999/stop').then(x => [x.status, x.body.code]), [404, 'FLASH_SALE_NOT_FOUND']);
  assert.deepEqual(await call('POST', '/x/stop').then(x => [x.status, x.body.code]), [400, 'FLASH_SALE_INVALID_INPUT']);
  assert.equal((await call('POST', '/', newProgram())).status, 201);
  assert.deepEqual(db.audit.map(a => a.action), ['FLASH_SALE_STOP', 'FLASH_SALE_CREATE']);
});

test('stop giữa vòng khi có bản chờ -> stopping; GET /:id không coi bản rỗng là bản chờ, lịch sử đánh dấu voided_by_stop', async () => {
  clock = at(-70);
  assert.equal((await call('PUT', '/2', edit())).status, 200);
  actor = ADMIN;
  const r = await call('POST', '/2/stop');
  assert.deepEqual([r.status, r.body.stopped_at, r.body.flash_sale.status], [200, isoAt(-50), 'stopping']);
  assert.deepEqual(db.versions.filter(v => v.flash_sale_id === 2).map(v => [v.id, v.valid_until]), [[20, at(-50)], [100, at(10)]]);
  const f = (await call('GET', '/2')).body.flash_sale;
  assert.deepEqual([f.status, f.pending_version, f.current_version.id, f.current_version.voided_by_stop, f.name, f.next_round_starts],
    ['stopping', null, 20, false, 'CT 2', []]);
  assert.deepEqual(f.versions.map(v => [v.id, v.voided_by_stop, v.valid_from, v.valid_until]),
    [[20, false, isoAt(-170), isoAt(-50)], [100, true, isoAt(10), isoAt(10)]]);
  assert.deepEqual(f.warnings, []);
  clock = NOW;
  const later = (await call('GET', '/2')).body.flash_sale;
  assert.deepEqual([later.status, later.current_version, later.pending_version, later.versions.map(v => v.voided_by_stop)],
    ['stopped', null, null, [false, true]]);
});
