'use strict';
const path = require('node:path');
const util = require('node:util');
require('dotenv').config({ path: path.join(__dirname, '..', '.env'), quiet: true });
const assert = require('node:assert/strict');

const REQUIRED_DB = 'BreezeShopDB_Voucher';
const dbName = process.env.DB_NAME;
if (dbName !== REQUIRED_DB) throw Error('Unsafe database: đặt DB_NAME=' + REQUIRED_DB + ' (đang là ' + dbName + ')');
const { getPool, sql, config } = require('../db');
if (config.database !== dbName) throw Error('db.js không nhận DB_NAME');

const TAG = Date.now().toString(36).toUpperCase();
const UID_PREFIX = 'verify-voucher-notifications-' + process.pid + '-' + Date.now() + '-';
const CODE = suffix => 'TESTN' + TAG + suffix;
const MINE = `type = 'voucher_new' AND JSON_VALUE(data, '$.code') LIKE '${CODE('')}%'`;

let pool, server, checks = 0, failAudit = false, breakNotify = false;
const results = [], serverErrors = [], auditEntries = [], statements = [], published = [];
function same(name, actual, expected) { assert.deepEqual(actual, expected, name); checks++; console.log('  PASS: ' + name); }
const rows = async text => (await pool.request().query(text)).recordset;
const scalar = async text => Object.values((await rows(text))[0])[0];

async function scenario(name, work) {
  console.log('\n== ' + name);
  try {
    await work();
    results.push({ name, ok: true });
    console.log('PASS: ' + name);
  } catch (error) {
    results.push({ name, ok: false, error: error.message });
    console.log('FAIL: ' + name + ' -> ' + error.message);
  }
}

function installStubs() {
  const auditModule = require('../lib/audit');
  require.cache[require.resolve('../lib/audit')].exports = { ...auditModule, async audit(tx, req, entry) {
    auditEntries.push({ ...entry, hasTx: !!tx, role: req.user.role });
    if (failAudit) throw Error('ghi log giả lỗi');
  } };
  require.cache[require.resolve('../middleware/auth')] = { exports: {
    async verifyFirebaseToken(req, res, next) {
      const id = Number(req.headers['x-test-user']);
      req.user = id ? (await pool.request().input('id', sql.Int, id)
        .query('SELECT id, email, role, display_name FROM dbo.users WHERE id = @id;')).recordset[0] : null;
      if (!req.user) return res.status(401).json({ status: 'error' });
      next();
    },
  } };
  const query = sql.Request.prototype.query;
  sql.Request.prototype.query = function (text, ...rest) {
    if (typeof text !== 'string' || !/INSERT INTO dbo\.notifications/.test(text)) return query.call(this, text, ...rest);
    statements.push(text.replace(/\s+/g, ' ').trim());
    return query.call(this, breakNotify ? text.replace('@type,', "'voucher_broken',") : text, ...rest);
  };
}

async function main() {
  pool = await getPool();
  const current = await scalar('SELECT DB_NAME() AS d;');
  console.log('DB_NAME() = ' + current);
  if (current !== REQUIRED_DB) throw Error('Sai DB, dừng: ' + current);
  installStubs();
  const savedError = console.error;
  console.error = (...a) => { serverErrors.push(util.format(...a)); };
  const offHub = require('../lib/notification-events').hub.subscribe(notice => published.push(notice.userId));
  const express = require('express');
  const app = express(); app.use(express.json());
  app.use('/api/admin', require('../routes/admin'));
  app.use('/api/notifications', require('../routes/notifications'));
  server = app.listen(0, '127.0.0.1'); await new Promise(resolve => server.once('listening', resolve));
  const base = `http://127.0.0.1:${server.address().port}/api`;
  const call = async (who, method, url, body) => {
    const r = await fetch(base + url, { method, headers: { 'Content-Type': 'application/json', 'x-test-user': String(who) },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
    return { status: r.status, body: await r.json() };
  };
  let seq = 0;
  const mkUser = async (role, blacklisted) => (await pool.request().input('tag', sql.VarChar(128), UID_PREFIX + (++seq))
    .input('role', sql.VarChar(20), role).input('blocked', sql.Bit, !!blacklisted)
    .query(`INSERT INTO dbo.users (firebase_uid, email, role, display_name, IsBlacklisted) OUTPUT INSERTED.id
      VALUES (@tag, NULL, @role, N'Người thử thông báo', @blocked);`)).recordset[0].id;
  const take = list => list.splice(0);
  const sorted = list => [...list].sort((a, b) => a - b);
  const customerIds = async () => (await rows("SELECT id FROM dbo.users WHERE role = 'customer' ORDER BY id;")).map(r => r.id);
  const noticesOf = async id => rows(`SELECT n.user_id, u.role, n.type, n.data, n.read_at FROM dbo.notifications n
    JOIN dbo.users u ON u.id = n.user_id WHERE n.type = 'voucher_new' AND n.ref_id = ${id} ORDER BY n.user_id;`);
  const mineCount = () => scalar(`SELECT COUNT(*) AS n FROM dbo.notifications WHERE ${MINE};`);
  const voucherCount = code => scalar(`SELECT COUNT(*) AS n FROM dbo.vouchers WHERE code = '${code}';`);
  const reset = () => { take(auditEntries); take(statements); take(published); take(serverErrors); };

  const auditBefore = await scalar('SELECT COUNT_BIG(*) AS n FROM dbo.audit_logs;');
  const othersBefore = await scalar(`SELECT COUNT_BIG(*) AS n FROM dbo.notifications WHERE NOT (${MINE});`);
  const testUsers = [];
  try {
    const ADMIN = await mkUser('admin'), STAFF = await mkUser('staff'), CUSTOMER = await mkUser('customer'), BLOCKED = await mkUser('customer', true);
    testUsers.push(ADMIN, STAFF, CUSTOMER, BLOCKED);
    const create = (who, suffix, extra) => call(who, 'POST', '/admin/vouchers', { code: CODE(suffix), label: 'Mã thử thông báo', percent_off: 20, ...extra });
    let created;

    await scenario('a. admin tạo mã: mỗi khách đúng 1 thông báo, không có cho admin / staff, một câu INSERT', async () => {
      const expected = await customerIds();
      const r = await create(ADMIN, 'A', { max_discount: 100000 });
      assert.equal(r.status, 201, JSON.stringify(r.body));
      created = r.body.voucher.id;
      const notices = await noticesOf(created);
      console.log('  số khách = ' + expected.length + ', số thông báo = ' + notices.length);
      same('số thông báo bằng số khách, đúng từng người', notices.map(n => n.user_id), expected);
      same('không có vai trò nào khác customer', [...new Set(notices.map(n => n.role))], ['customer']);
      same('có cả khách thường và khách bị chặn', [CUSTOMER, BLOCKED].map(id => notices.some(n => n.user_id === id)), [true, true]);
      same('admin và staff không nhận', [ADMIN, STAFF].map(id => notices.some(n => n.user_id === id)), [false, false]);
      same('nội dung lưu đúng', [...new Set(notices.map(n => n.data))], [JSON.stringify({ code: CODE('A'), percentOff: 20, maxDiscount: 100000 })]);
      same('đúng một câu INSERT', statements.length, 1);
      same('log tạo mã nằm trong transaction, có số người nhận', auditEntries.map(e => [e.action, e.hasTx, e.after.notified_customers]),
        [['VOUCHER_CREATE', true, expected.length]]);
      same('phát sự kiện cho đúng các khách sau khi lưu', sorted(take(published)), expected);
    });

    await scenario('b. khách đọc được qua API: chưa đọc = 1, đánh dấu đã đọc -> 0', async () => {
      const unread = await call(CUSTOMER, 'GET', '/notifications/unread');
      same('chưa đọc = 1', [unread.status, unread.body.notifications], [200, 1]);
      const list = await call(CUSTOMER, 'GET', '/notifications?limit=20');
      const item = list.body.items[0];
      same('danh sách có voucher_new', [list.body.items.length, item.type, item.refId, item.read, item.data],
        [1, 'voucher_new', String(created), false, { code: CODE('A'), percentOff: 20, maxDiscount: 100000 }]);
      const read = await call(CUSTOMER, 'POST', '/notifications/' + item.id + '/read', {});
      same('đánh dấu đã đọc -> còn 0', [read.status, read.body.unread], [200, 0]);
    });

    await scenario('c. sửa, ngưng, bật lại, xoá: không thêm, không xoá thông báo', async () => {
      const before = await mineCount();
      reset();
      for (const [label, method, tail, body] of [['sửa', 'PUT', '', { percent_off: 25, max_discount: 5000 }], ['ngưng', 'PATCH', '/status', { is_active: false }],
        ['bật lại', 'PATCH', '/status', { is_active: true }], ['xoá', 'DELETE', '', undefined]]) {
        const r = await call(ADMIN, method, '/admin/vouchers/' + created + tail, body);
        same(label + ' -> 200, số thông báo giữ nguyên', [r.status, await mineCount(), statements.length], [200, before, 0]);
      }
      same('mã đã xoá, thông báo vẫn còn', [await voucherCount(CODE('A')), (await noticesOf(created)).length], [0, before]);
    });

    await scenario('d. staff tạo mã: cũng gửi đủ; không có mức giảm tối đa -> maxDiscount null', async () => {
      reset();
      const expected = await customerIds();
      const r = await create(STAFF, 'B');
      const notices = await noticesOf(r.body.voucher.id);
      same('201, đủ khách, một câu INSERT', [r.status, notices.map(n => n.user_id), statements.length], [201, expected, 1]);
      same('maxDiscount null', JSON.parse(notices[0].data), { code: CODE('B'), percentOff: 20, maxDiscount: null });
      same('log ghi vai trò staff', auditEntries.map(e => [e.action, e.role]), [['VOUCHER_CREATE', 'staff']]);
    });

    await scenario('e. 409 và dữ liệu sai: không thêm thông báo', async () => {
      reset();
      const before = await mineCount();
      const dup = await create(ADMIN, 'B'), bad = await create(ADMIN, 'C', { percent_off: 99 });
      same('409 và 400', [dup.status, dup.body.code, bad.status, bad.body.code], [409, 'VOUCHER_CODE_EXISTS', 400, 'VOUCHER_INVALID_INPUT']);
      same('số thông báo giữ nguyên, không có câu INSERT', [await mineCount(), statements.length, take(published)], [before, 0, []]);
    });

    await scenario('f. SQL Server từ chối câu chèn thông báo: mã cũng không được tạo', async () => {
      reset();
      const before = await mineCount();
      breakNotify = true;
      let r;
      try { r = await create(ADMIN, 'D'); } finally { breakNotify = false; }
      same('500, đã thử chèn', [r.status, r.body.code, statements.length], [500, 'VOUCHER_ADMIN_ERROR', 1]);
      same('lỗi đến từ CK_notifications_type', /CK_notifications_type/.test(take(serverErrors).join('\n')), true);
      same('không có mã, không có thông báo, không phát sự kiện', [await voucherCount(CODE('D')), await mineCount(), take(published)], [0, before, []]);
    });

    await scenario('g. ghi log lỗi sau khi đã chèn thông báo: rollback cả mã và thông báo', async () => {
      reset();
      const before = await mineCount();
      failAudit = true;
      let r;
      try { r = await create(ADMIN, 'E'); } finally { failAudit = false; }
      take(serverErrors);
      same('500, đã chèn thông báo trước đó', [r.status, statements.length], [500, 1]);
      same('không có mã, không có thông báo, không phát sự kiện', [await voucherCount(CODE('E')), await mineCount(), take(published)], [0, before, []]);
    });

    await scenario('h. không ghi gì vào audit_logs', async () => {
      same('0 dòng của tài khoản thử', await scalar(`SELECT COUNT(*) AS n FROM dbo.audit_logs WHERE actor_user_id IN (${testUsers.join(',')});`), 0);
      console.log('  tổng audit_logs trước / sau: ' + auditBefore + ' / ' + await scalar('SELECT COUNT_BIG(*) AS n FROM dbo.audit_logs;'));
    });
  } finally {
    console.log('\n== dọn dẹp');
    offHub();
    await rows(`DELETE FROM dbo.notifications WHERE ${MINE};
      DELETE FROM dbo.vouchers WHERE code LIKE '${CODE('')}%';
      DELETE FROM dbo.users WHERE firebase_uid LIKE '${UID_PREFIX}%';`);
    const left = (await rows(`SELECT
      (SELECT COUNT(*) FROM dbo.notifications WHERE ${MINE}) AS notifications,
      (SELECT COUNT(*) FROM dbo.vouchers WHERE code LIKE '${CODE('')}%') AS vouchers,
      (SELECT COUNT(*) FROM dbo.users WHERE firebase_uid LIKE '${UID_PREFIX}%') AS users;`))[0];
    console.log('  còn lại = ' + JSON.stringify(left));
    console.log('  thông báo khác trước / sau: ' + othersBefore + ' / ' + await scalar('SELECT COUNT_BIG(*) AS n FROM dbo.notifications;'));
    console.error = savedError;
    if (left.notifications || left.vouchers || left.users) results.push({ name: 'dọn dẹp', ok: false, error: 'chưa sạch' });
  }

  const passed = results.filter(r => r.ok).length;
  console.log('\n== tổng kết');
  for (const r of results) console.log((r.ok ? 'PASS' : 'FAIL') + ': ' + r.name + (r.ok ? '' : ' -> ' + r.error));
  console.log(`Kịch bản: ${passed}/${results.length} PASS, ${checks} kiểm tra đạt`);
  if (serverErrors.length) console.log('Lỗi server:\n' + serverErrors.join('\n'));
  if (passed !== results.length || serverErrors.length) process.exitCode = 1;
}

main()
  .catch(error => { console.log('FAIL:', error.message); process.exitCode = 1; })
  .finally(async () => {
    if (server) await new Promise(resolve => server.close(resolve));
    try { if (pool && pool.connected) await pool.close(); } catch (_) { void 0; }
  });
