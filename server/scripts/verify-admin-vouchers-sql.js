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
const shipping = require('../__tests__/helpers/shipping');

const TAG = Date.now().toString(36).toUpperCase();
const UID_PREFIX = 'verify-admin-vouchers-' + process.pid + '-' + Date.now() + '-';
const CODE = suffix => 'TEST' + TAG + suffix;
const VOUCHER_COLS = 'id, code, label, percent_off, max_discount, min_subtotal, audience, min_items, max_items, usage_limit, '
  + 'per_customer_limit, is_default, is_active, created_by, created_at, updated_at';

let pool, server, checks = 0;
const serverErrors = [], results = [];
const testOrders = new Set();
function check(name, value) { assert.ok(value, name); checks++; console.log('  PASS: ' + name); }
function same(name, actual, expected) { assert.deepEqual(actual, expected, name); checks++; console.log('  PASS: ' + name); }
const rows = async text => (await pool.request().query(text)).recordset;
const scalar = async text => { const r = await rows(text); return r.length ? Object.values(r[0])[0] : null; };
const show = (label, value) => console.log('  ' + label + ' ' + JSON.stringify(value));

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

async function main() {
  pool = await getPool();
  const current = await scalar('SELECT DB_NAME() AS d;');
  console.log('DB_NAME() = ' + current);
  if (current !== REQUIRED_DB) throw Error('Sai DB, dừng: ' + current);

  require.cache[require.resolve('../middleware/auth')] = { exports: {
    async verifyFirebaseToken(req, res, next) {
      const id = Number(req.headers['x-test-user']); if (!id) return res.status(401).json({ status: 'error' });
      req.user = (await pool.request().input('id', sql.Int, id)
        .query(`SELECT id, email, role, display_name, phone, firebase_uid, IsBlacklisted AS is_blacklisted
          FROM dbo.users WHERE id = @id;`)).recordset[0];
      if (!req.user) return res.status(401).json({ status: 'error' });
      req.user.is_blacklisted = !!req.user.is_blacklisted;
      next();
    },
  } };
  const savedError = console.error, savedWarn = console.warn;
  console.error = (...a) => { serverErrors.push(util.format(...a)); };
  console.warn = () => {};
  const express = require('express');
  const app = express(); app.use(express.json());
  app.use('/api/admin', require('../routes/admin'));
  app.use('/api/cart', require('../routes/cart'));
  app.use('/api/orders', require('../routes/orders'));
  app.use('/api/vouchers', require('../routes/vouchers'));
  server = app.listen(0, '127.0.0.1'); await new Promise(resolve => server.once('listening', resolve));
  const base = `http://127.0.0.1:${server.address().port}/api`;
  const call = async (who, method, url, body) => {
    const r = await fetch(base + url, { method, headers: { 'Content-Type': 'application/json', 'x-test-user': String(who) },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
    return { status: r.status, body: await r.json() };
  };
  const admin = (method, url, body) => call(ADMIN, method, '/admin/vouchers' + url, body);
  const staff = (method, url, body) => call(STAFF, method, '/admin/vouchers' + url, body);

  let userSeq = 0;
  const mkUser = async (role, name) => (await pool.request().input('tag', sql.VarChar(128), UID_PREFIX + (++userSeq))
    .input('email', sql.VarChar(255), `admin.vouchers.${process.pid}.${userSeq}@example.test`)
    .input('role', sql.VarChar(20), role).input('name', sql.NVarChar(100), name)
    .query(`INSERT INTO dbo.users (firebase_uid, email, role, display_name) OUTPUT INSERTED.id
      VALUES (@tag, @email, @role, @name);`)).recordset[0].id;
  const voucherRow = async code => (await pool.request().input('code', sql.VarChar(30), code)
    .query(`SELECT ${VOUCHER_COLS} FROM dbo.vouchers WHERE code = @code;`)).recordset[0];

  const ADMIN = await mkUser('admin', 'Admin thử');
  const STAFF = await mkUser('staff', 'Staff thử');
  const CUSTOMER = await mkUser('customer', 'Khách thử');
  console.log(`User thử: admin ${ADMIN}, staff ${STAFF}, khách ${CUSTOMER}`);
  const auditStart = await scalar('SELECT COALESCE(MAX(id), 0) FROM dbo.audit_logs;');
  const DEFAULT_CODES = ['GIAMGIALANDAU', 'GIAMGIA5', 'GIAMGIA10'];
  const readDefaults = async () => { const out = {}; for (const c of DEFAULT_CODES) out[c] = await voucherRow(c); return out; };
  const defaultsBefore = await readDefaults();
  for (const c of DEFAULT_CODES) {
    if (!defaultsBefore[c]) throw Error('không thấy ' + c + ' trong DB');
    show(c + ' ban đầu =', defaultsBefore[c]);
  }
  const giamgia5Before = defaultsBefore.GIAMGIA5;

  const goods = await rows(`SELECT TOP (1) p.id, v.id AS vid FROM dbo.products p
    JOIN dbo.product_variants v ON v.product_id = p.id AND v.is_base = 1
    WHERE p.is_active = 1 AND v.is_active = 1 AND v.stock >= 10 AND p.stock >= 10
      AND NOT EXISTS (SELECT 1 FROM dbo.product_colors pc WHERE pc.product_id = p.id)
      AND NOT EXISTS (SELECT 1 FROM dbo.product_variants nv WHERE nv.product_id = p.id AND nv.is_base = 0)
    ORDER BY p.id;`);
  if (!goods.length) throw Error('không có sản phẩm BASE đủ tồn kho để thử');
  const P = goods[0];
  const stockBefore = await scalar(`SELECT stock FROM dbo.product_variants WHERE id = ${P.vid};`);
  console.log('Sản phẩm thử: product ' + P.id + ', variant ' + P.vid + ', tồn ' + stockBefore);
  const fillCart = async qty => assert.equal((await call(CUSTOMER, 'POST', '/cart', { product_id: P.id, quantity: qty })).status, 200);
  const validate = code => call(CUSTOMER, 'POST', '/vouchers/validate', { code });

  const ids = {};
  try {
    await scenario('a. admin tạo mã TEST -> 201; tạo lại cùng mã khác hoa/thường -> 409', async () => {
      const r = await admin('POST', '', { code: CODE('A'), label: 'Mã thử A', percent_off: 10 });
      show('tạo =', r.body);
      same('201, is_default false, is_active true, created_by = admin, created_by_name',
        [r.status, r.body.voucher.code, r.body.voucher.is_default, r.body.voucher.is_active, r.body.voucher.created_by,
          r.body.voucher.created_by_name, r.body.voucher.used_count, r.body.voucher.used_in_orders],
        [201, CODE('A'), false, true, ADMIN, 'Admin thử', 0, 0]);
      ids.A = r.body.voucher.id;
      const row = await voucherRow(CODE('A'));
      same('DB có dòng mới đúng giá trị', [row.label, row.percent_off, row.min_subtotal, row.audience, row.is_default, row.is_active, row.created_by],
        ['Mã thử A', 10, 0, 'all', false, true, ADMIN]);
      same('mỗi khách nhận đúng 1 thông báo voucher_new',
        await scalar(`SELECT COUNT(*) AS n FROM dbo.notifications WHERE type = 'voucher_new' AND ref_id = ${ids.A};`),
        await scalar("SELECT COUNT(*) AS n FROM dbo.users WHERE role = 'customer';"));
      const dup = await admin('POST', '', { code: CODE('a').toLowerCase(), label: 'Trùng', percent_off: 5 });
      show('tạo trùng =', dup.body);
      same('mã đang tồn tại -> 409, câu "đã tồn tại", không kèm reason', [dup.status, dup.body],
        [409, { status: 'error', code: 'VOUCHER_CODE_EXISTS', message: 'Mã giảm giá đã tồn tại', field: 'code' }]);
    });

    await scenario('b. staff sửa label, percent_off, usage_limit -> 200; staff PATCH status / DELETE -> 403', async () => {
      const r = await staff('PUT', '/' + ids.A, { label: 'Mã thử A (staff sửa)', percent_off: 12, usage_limit: 50 });
      show('staff sửa =', { status: r.status, label: r.body.voucher && r.body.voucher.label, percent_off: r.body.voucher && r.body.voucher.percent_off,
        usage_limit: r.body.voucher && r.body.voucher.usage_limit });
      same('200 đúng giá trị mới', [r.status, r.body.voucher.label, r.body.voucher.percent_off, r.body.voucher.usage_limit],
        [200, 'Mã thử A (staff sửa)', 12, 50]);
      const row = await voucherRow(CODE('A'));
      same('DB đã đổi, updated_at có giá trị', [row.label, row.percent_off, row.usage_limit, row.updated_at instanceof Date],
        ['Mã thử A (staff sửa)', 12, 50, true]);
      const p = await staff('PATCH', '/' + ids.A + '/status', { is_active: false });
      const d = await staff('DELETE', '/' + ids.A);
      show('staff PATCH / DELETE =', [p.status, p.body.code, d.status, d.body.code]);
      same('403 FORBIDDEN cả hai', [p.status, p.body.code, d.status, d.body.code], [403, 'FORBIDDEN', 403, 'FORBIDDEN']);
      const after = await voucherRow(CODE('A'));
      same('mã vẫn còn và vẫn hoạt động', [!!after, after.is_active], [true, true]);
    });

    await scenario('c. GIAMGIA5: đổi max_items -> 200 rồi trả lại ngay; đổi code -> 400; mã TEST có is_default = 1: DELETE -> 200', async () => {
      const id = giamgia5Before.id, orig = giamgia5Before.max_items, next = orig === 9 ? 8 : 9;
      const r = await admin('PUT', '/' + id, { max_items: next });
      same('đổi max_items -> 200', [r.status, r.body.voucher && r.body.voucher.max_items], [200, next]);
      const back = await admin('PUT', '/' + id, { max_items: orig });
      same('trả lại giá trị cũ -> 200', [back.status, back.body.voucher && back.body.voucher.max_items], [200, orig]);
      const rename = await admin('PUT', '/' + id, { code: 'GIAMGIA6' });
      same('đổi code -> 400 VOUCHER_CODE_IMMUTABLE', [rename.status, rename.body.code], [400, 'VOUCHER_CODE_IMMUTABLE']);
      const row = await voucherRow('GIAMGIA5');
      same('thông số GIAMGIA5 như ban đầu (trừ updated_at)', { ...row, updated_at: null }, { ...giamgia5Before, updated_at: null });
      ids.D = (await pool.request().input('code', sql.VarChar(30), CODE('D')).input('label', sql.NVarChar(120), 'Mã thử D')
        .query(`INSERT INTO dbo.vouchers (code, label, percent_off, is_default) OUTPUT INSERTED.id VALUES (@code, @label, 5, 1);`)).recordset[0].id;
      const del = await admin('DELETE', '/' + ids.D);
      show('xoá mã TEST is_default = 1 =', del.body);
      same('DELETE -> 200', [del.status, del.body], [200, { status: 'ok', id: ids.D }]);
      same('DB không còn dòng', await voucherRow(CODE('D')), undefined);
    });

    await scenario('d. admin ngưng -> validate của khách báo INACTIVE; mở lại -> valid', async () => {
      await fillCart(1);
      const before = await validate(CODE('A'));
      same('đang hoạt động -> valid', [before.status, before.body.valid, before.body.percentOff], [200, true, 12]);
      const off = await admin('PATCH', '/' + ids.A + '/status', { is_active: false });
      same('ngưng -> 200, is_active false', [off.status, off.body.voucher.is_active], [200, false]);
      const again = await admin('PATCH', '/' + ids.A + '/status', { is_active: false });
      same('ngưng lần 2 -> 200', [again.status, again.body.voucher.is_active], [200, false]);
      const list = await staff('GET', '?q=' + encodeURIComponent(CODE('').toLowerCase()) + '&status=inactive');
      same('danh sách lọc theo mã chữ thường + inactive thấy đúng mã A', [list.status, list.body.vouchers.map(v => v.code)], [200, [CODE('A')]]);
      const v1 = await validate(CODE('A'));
      show('validate khi ngưng =', v1.body);
      same('INACTIVE', [v1.body.valid, v1.body.reason], [false, 'INACTIVE']);
      const on = await admin('PATCH', '/' + ids.A + '/status', { is_active: true });
      same('mở lại -> 200', [on.status, on.body.voucher.is_active], [200, true]);
      const v2 = await validate(CODE('A'));
      same('mở lại -> valid', [v2.body.valid, v2.body.code], [true, CODE('A')]);
    });

    await scenario('e. mã TEST chưa dùng: used_in_orders = 0, DELETE -> 200, GET -> 404', async () => {
      const c = await admin('POST', '', { code: CODE('E'), label: 'Mã thử E', percent_off: 5 });
      same('tạo 201', c.status, 201);
      ids.E = c.body.voucher.id;
      const g = await staff('GET', '/' + ids.E);
      same('GET (staff) used_in_orders 0, used_count 0', [g.status, g.body.voucher.used_in_orders, g.body.voucher.used_count], [200, 0, 0]);
      const d = await admin('DELETE', '/' + ids.E);
      same('DELETE -> 200', [d.status, d.body], [200, { status: 'ok', id: ids.E }]);
      const gone = await admin('GET', '/' + ids.E);
      same('GET -> 404 VOUCHER_NOT_FOUND', [gone.status, gone.body.code], [404, 'VOUCHER_NOT_FOUND']);
      same('DB không còn dòng', await voucherRow(CODE('E')), undefined);
    });

    await scenario('f. mã TEST đã có 1 đơn: DELETE -> 200, đơn giữ nguyên; tạo lại mã -> 409; đặt đơn kèm mã đã xoá -> voucherDropped', async () => {
      const c = await admin('POST', '', { code: CODE('F'), label: 'Mã thử F', percent_off: 7 });
      same('tạo 201', c.status, 201);
      ids.F = c.body.voucher.id;
      await fillCart(1);
      const placeOrder = async extra => {
        const o = await call(CUSTOMER, 'POST', '/orders', { ...shipping, paymentMethod: 'cod', voucherCode: CODE('F'), ...extra });
        if (o.body && o.body.order && o.body.order.id) testOrders.add(o.body.order.id);
        return o;
      };
      const orderRow = async id => (await rows(`SELECT * FROM dbo.orders WHERE id = ${id};`))[0];
      const o = await placeOrder();
      same('đặt đơn thật 201, không bỏ mã', [o.status, o.body.voucherDropped], [201, false]);
      const before = await orderRow(o.body.order.id);
      show('đơn trước khi xoá mã =', { VoucherCode: before.VoucherCode, DiscountAmount: before.DiscountAmount, total_amount: before.total_amount, voucher_id: before.voucher_id });
      same('đơn trỏ tới mã, có giảm giá', [before.voucher_id, before.VoucherCode, Number(before.DiscountAmount) > 0], [ids.F, CODE('F'), true]);
      await fillCart(1);
      const held = await validate(CODE('F'));
      same('khách đang áp mã ở checkout -> valid', [held.status, held.body.valid], [200, true]);
      const g = await admin('GET', '/' + ids.F);
      same('used_count 1, used_in_orders 1', [g.body.voucher.used_count, g.body.voucher.used_in_orders], [1, 1]);
      const live = await admin('POST', '', { code: CODE('F'), label: 'Trùng F', percent_off: 5 });
      show('tạo trùng khi mã còn tồn tại và đã có đơn =', live.body);
      same('mã còn tồn tại dù đã có đơn -> vẫn câu "đã tồn tại", không kèm reason', [live.status, live.body],
        [409, { status: 'error', code: 'VOUCHER_CODE_EXISTS', message: 'Mã giảm giá đã tồn tại', field: 'code' }]);
      const d = await admin('DELETE', '/' + ids.F);
      show('xoá =', d.body);
      same('DELETE -> 200', [d.status, d.body], [200, { status: 'ok', id: ids.F }]);
      same('DB không còn dòng', await voucherRow(CODE('F')), undefined);
      const after = await orderRow(o.body.order.id);
      show('đơn sau khi xoá mã =', { VoucherCode: after.VoucherCode, DiscountAmount: after.DiscountAmount, total_amount: after.total_amount, voucher_id: after.voucher_id });
      same('đơn giữ nguyên mọi cột, chỉ voucher_id = NULL', after, { ...before, voucher_id: null });
      const again = await admin('POST', '', { code: CODE('F').toLowerCase(), label: 'Tạo lại F', percent_off: 5 });
      show('tạo lại =', again.body);
      same('mã đã xoá còn trên đơn cũ -> 409, reason USED_IN_ORDERS, câu riêng', [again.status, again.body],
        [409, { status: 'error', code: 'VOUCHER_CODE_EXISTS', message: 'Mã này đã từng dùng trong đơn hàng, hãy đặt tên khác',
          field: 'code', reason: 'USED_IN_ORDERS' }]);
      const token = held.body.voucherHoldToken;
      console.log('  có vé giữ mã cấp trước khi xoá: ' + !!token);
      const o2 = await placeOrder(token ? { voucherHoldToken: token } : {});
      same('đặt đơn kèm mã đã xoá -> 201, voucherDropped', [o2.status, o2.body.voucherDropped], [201, true]);
      const second = await orderRow(o2.body.order.id);
      same('đơn mới không có mã, không giảm', [second.VoucherCode, second.voucher_id, Number(second.DiscountAmount)], [null, null, 0]);
    });

    await scenario('g. audit_logs có đủ dòng VOUCHER_* đúng thứ tự, đúng actor role', async () => {
      const logs = await rows(`SELECT action, entity_type, entity_id, actor_role, actor_user_id, before_json, after_json
        FROM dbo.audit_logs WHERE id > ${auditStart} AND entity_type = 'voucher' ORDER BY id;`);
      const g5 = String(giamgia5Before.id);
      same('chuỗi hành động', logs.map(l => [l.action, l.entity_id, l.actor_role, l.actor_user_id]), [
        ['VOUCHER_CREATE', String(ids.A), 'admin', ADMIN],
        ['VOUCHER_UPDATE', String(ids.A), 'staff', STAFF],
        ['VOUCHER_UPDATE', g5, 'admin', ADMIN],
        ['VOUCHER_UPDATE', g5, 'admin', ADMIN],
        ['VOUCHER_DELETE', String(ids.D), 'admin', ADMIN],
        ['VOUCHER_STATUS', String(ids.A), 'admin', ADMIN],
        ['VOUCHER_STATUS', String(ids.A), 'admin', ADMIN],
        ['VOUCHER_CREATE', String(ids.E), 'admin', ADMIN],
        ['VOUCHER_DELETE', String(ids.E), 'admin', ADMIN],
        ['VOUCHER_CREATE', String(ids.F), 'admin', ADMIN],
        ['VOUCHER_DELETE', String(ids.F), 'admin', ADMIN],
      ]);
      const json = s => (s == null ? null : JSON.parse(s));
      same('VOUCHER_UPDATE của staff chỉ có cột đổi', [json(logs[1].before_json), json(logs[1].after_json)],
        [{ label: 'Mã thử A', percent_off: 10, usage_limit: null }, { label: 'Mã thử A (staff sửa)', percent_off: 12, usage_limit: 50 }]);
      const orig = giamgia5Before.max_items, next = orig === 9 ? 8 : 9;
      same('GIAMGIA5 đổi rồi trả lại', [json(logs[2].after_json), json(logs[3].after_json)], [{ max_items: next }, { max_items: orig }]);
      same('VOUCHER_STATUS ngưng rồi mở lại', [json(logs[5].after_json), json(logs[6].after_json)], [{ is_active: false }, { is_active: true }]);
      same('VOUCHER_DELETE: before = dòng bị xoá kèm orders_detached, after null', [4, 8, 10].map(i => {
        const b = json(logs[i].before_json);
        return [b.id, b.code, b.is_default, b.orders_detached, logs[i].after_json];
      }), [[ids.D, CODE('D'), true, 0, null], [ids.E, CODE('E'), false, 0, null], [ids.F, CODE('F'), false, 1, null]]);
      same('VOUCHER_CREATE: before null, after có mã và số khách được thông báo',
        [logs[0].before_json, json(logs[0].after_json).code, json(logs[0].after_json).notified_customers],
        [null, CODE('A'), await scalar("SELECT COUNT(*) AS n FROM dbo.users WHERE role = 'customer';")]);
    });
  } finally {
    console.log('\n== dọn dẹp');
    const orderIds = [...testOrders];
    if (orderIds.length) {
      const open = await rows(`SELECT id, user_id FROM dbo.orders WHERE id IN (${orderIds.join(',')}) AND status <> 'cancelled';`);
      for (const o of open) {
        const c = await call(o.user_id, 'POST', `/orders/${o.id}/cancel`, { reason: 'no_longer_needed' });
        if (c.status !== 200) console.log('  không huỷ được đơn ' + o.id + ': ' + c.status);
      }
      await rows(`DELETE FROM dbo.inventory_movements WHERE order_id IN (${orderIds.join(',')});
        DELETE FROM dbo.orders WHERE id IN (${orderIds.join(',')});`);
    }
    const g = giamgia5Before;
    await pool.request().input('id', sql.Int, g.id).input('label', sql.NVarChar(120), g.label)
      .input('percent_off', sql.TinyInt, g.percent_off).input('max_discount', sql.Int, g.max_discount)
      .input('min_subtotal', sql.Int, g.min_subtotal).input('audience', sql.VarChar(10), g.audience)
      .input('min_items', sql.Int, g.min_items).input('max_items', sql.Int, g.max_items)
      .input('usage_limit', sql.Int, g.usage_limit).input('per_customer_limit', sql.Int, g.per_customer_limit)
      .input('is_active', sql.Bit, g.is_active).input('updated', sql.DateTime2(3), g.updated_at)
      .query(`UPDATE dbo.vouchers SET label = @label, percent_off = @percent_off, max_discount = @max_discount,
        min_subtotal = @min_subtotal, audience = @audience, min_items = @min_items, max_items = @max_items,
        usage_limit = @usage_limit, per_customer_limit = @per_customer_limit, is_active = @is_active, updated_at = @updated
        WHERE id = @id;`);
    await rows(`DELETE FROM dbo.cart_items WHERE user_id IN (SELECT id FROM dbo.users WHERE firebase_uid LIKE '${UID_PREFIX}%');
      DELETE FROM dbo.notifications WHERE type = 'voucher_new' AND JSON_VALUE(data, '$.code') LIKE '${CODE('')}%';
      DELETE FROM dbo.vouchers WHERE code LIKE '${CODE('')}%';
      DELETE FROM dbo.users WHERE firebase_uid LIKE '${UID_PREFIX}%';`);
    const left = (await rows(`SELECT
      (SELECT COUNT(*) FROM dbo.users WHERE firebase_uid LIKE '${UID_PREFIX}%') AS users,
      (SELECT COUNT(*) FROM dbo.vouchers WHERE code LIKE '${CODE('')}%') AS vouchers,
      (SELECT COUNT(*) FROM dbo.notifications WHERE type = 'voucher_new' AND JSON_VALUE(data, '$.code') LIKE '${CODE('')}%') AS notifications,
      (SELECT COUNT(*) FROM dbo.orders WHERE id IN (${orderIds.length ? orderIds.join(',') : 0})) AS orders,
      (SELECT stock FROM dbo.product_variants WHERE id = ${P.vid}) AS stock;`))[0];
    show('còn lại sau dọn dẹp =', left);
    const defaultsSame = util.isDeepStrictEqual(await readDefaults(), defaultsBefore);
    console.log('  3 mã mặc định sau dọn dẹp giống hệt ban đầu (mọi cột, kể cả updated_at): ' + defaultsSame);
    console.log('  đơn thử đã tạo: ' + orderIds.length + ', tồn trước: ' + stockBefore + ', tồn sau: ' + left.stock);
    console.log('  audit_logs được giữ nguyên (bảng chỉ thêm)');
    console.error = savedError; console.warn = savedWarn;
    if (left.users || left.vouchers || left.notifications || left.orders || left.stock !== stockBefore || !defaultsSame) {
      console.log('FAIL: dọn dẹp chưa sạch');
      process.exitCode = 1;
    }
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
