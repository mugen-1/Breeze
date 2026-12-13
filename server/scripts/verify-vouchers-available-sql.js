'use strict';
const path = require('node:path');
const crypto = require('node:crypto');
const util = require('node:util');
require('dotenv').config({ path: path.join(__dirname, '..', '.env'), quiet: true });
const assert = require('node:assert/strict');

const REQUIRED_DB = 'BreezeShopDB_Voucher';
const dbName = process.env.DB_NAME;
if (dbName !== REQUIRED_DB) throw Error('Unsafe database: đặt DB_NAME=' + REQUIRED_DB + ' (đang là ' + dbName + ')');
process.env.FLASH_HOLD_SECRET = crypto.randomBytes(32).toString('hex');
const { getPool, sql, config } = require('../db');
if (config.database !== dbName) throw Error('db.js không nhận DB_NAME');
const shipping = require('../__tests__/helpers/shipping');

const TAG = Date.now().toString(36).toUpperCase();
const UID_PREFIX = 'verify-vouchers-available-' + process.pid + '-' + Date.now() + '-';
const CODE = suffix => 'TEST' + TAG + suffix;
const FIELDS = ['audience', 'code', 'eligible', 'estimatedDiscount', 'label', 'maxDiscount', 'maxItems', 'minItems', 'missing', 'percentOff', 'reason'];

let pool, server, checks = 0;
const serverErrors = [], results = [], testOrders = new Set();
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
        .query('SELECT id, email, role, phone, firebase_uid, IsBlacklisted AS is_blacklisted FROM dbo.users WHERE id=@id;')).recordset[0];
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
  app.use('/api/cart', require('../routes/cart'));
  app.use('/api/orders', require('../routes/orders'));
  app.use('/api/vouchers', require('../routes/vouchers'));
  server = app.listen(0, '127.0.0.1'); await new Promise(resolve => server.once('listening', resolve));
  const base = `http://127.0.0.1:${server.address().port}/api`;
  const call = async (who, method, url, body) => {
    const r = await fetch(base + url, { method, headers: { 'Content-Type': 'application/json', ...(who ? { 'x-test-user': String(who) } : {}) },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
    return { status: r.status, body: await r.json() };
  };
  let userSeq = 0;
  const mkCustomer = async () => (await pool.request().input('tag', sql.VarChar(128), UID_PREFIX + (++userSeq))
    .input('email', sql.VarChar(255), `voucher.available.${process.pid}.${userSeq}@example.test`)
    .query(`INSERT INTO dbo.users (firebase_uid, email, role) OUTPUT INSERTED.id VALUES (@tag, @email, 'customer');`)).recordset[0].id;
  const mkVoucher = async (suffix, percent, extra = {}) => {
    const keys = Object.keys(extra);
    await rows(`INSERT INTO dbo.vouchers (code, label, percent_off${keys.map(k => ', ' + k).join('')})
      VALUES ('${CODE(suffix)}', N'Voucher thử ${suffix}', ${percent}${keys.map(k => ", '" + extra[k] + "'").join('')});`);
    return CODE(suffix);
  };

  const A = (await rows(`SELECT TOP (1) p.id, v.id AS vid FROM dbo.products p
    JOIN dbo.product_variants v ON v.product_id = p.id AND v.is_base = 1
    WHERE p.is_active = 1 AND v.is_active = 1 AND v.stock >= 20 AND p.stock >= 20
      AND NOT EXISTS (SELECT 1 FROM dbo.product_colors pc WHERE pc.product_id = p.id)
      AND NOT EXISTS (SELECT 1 FROM dbo.product_variants nv WHERE nv.product_id = p.id AND nv.is_base = 0)
    ORDER BY p.id;`))[0];
  if (!A) throw Error('không có sản phẩm BASE đủ tồn kho để thử');
  const stockBefore = await scalar(`SELECT stock FROM dbo.product_variants WHERE id = ${A.vid};`);
  const fixedVouchers = () => rows(`SELECT * FROM dbo.vouchers WHERE code NOT LIKE '${CODE('')}%' ORDER BY id;`);
  const vouchersBefore = await fixedVouchers();
  console.log('Sản phẩm thử: product ' + A.id + ', variant ' + A.vid + ', tồn ' + stockBefore);

  const addCart = async (who, quantity) => assert.equal((await call(who, 'POST', '/cart', { product_id: A.id, quantity })).status, 200);
  const list = async who => {
    const r = await call(who, 'GET', '/vouchers/available');
    assert.equal(r.status, 200, JSON.stringify(r.body));
    return r.body.vouchers;
  };
  const pick = (vouchers, code) => {
    const v = vouchers.find(x => x.code === code);
    return v && [v.eligible, v.reason, v.missing];
  };
  const order = async (who, voucherCode) => {
    const r = await call(who, 'POST', '/orders', { ...shipping, paymentMethod: 'cod', voucherCode });
    if (r.body && r.body.order && r.body.order.id) testOrders.add(r.body.order.id);
    return r;
  };

  try {
    const codes = {};
    await scenario('a. chưa đăng nhập -> 401; chỉ trả mã đang bật, đủ trường, không lộ trường nội bộ', async () => {
      codes.ALL = await mkVoucher('ALL', 20, { max_discount: 1000 });
      codes.OFF = await mkVoucher('OFF', 50, { is_active: 0 });
      codes.MIN = await mkVoucher('MIN', 45, { min_items: 5 });
      codes.MAX = await mkVoucher('MAX', 40, { max_items: 1 });
      codes.SUB = await mkVoucher('SUB', 35, { min_subtotal: 2000000000 });
      codes.NEW = await mkVoucher('NEW', 30, { audience: 'new' });
      codes.RET = await mkVoucher('RET', 30, { audience: 'returning' });
      codes.ONE = await mkVoucher('ONE', 25, { per_customer_limit: 1 });
      codes.CAP = await mkVoucher('CAP', 25, { usage_limit: 1 });
      same('không có người dùng -> 401', (await call(0, 'GET', '/vouchers/available')).status, 401);
      const uid = await mkCustomer();
      await addCart(uid, 2);
      const vouchers = await list(uid);
      const active = (await rows('SELECT code FROM dbo.vouchers WHERE is_active = 1;')).map(r => r.code).sort();
      same('đúng bằng các mã is_active = 1 trong DB', vouchers.map(v => v.code).sort(), active);
      same('mã đã ngưng không có mặt', pick(vouchers, codes.OFF), undefined);
      check('mỗi mã đúng ' + FIELDS.length + ' trường', vouchers.every(v => util.isDeepStrictEqual(Object.keys(v).sort(), FIELDS)));
      show('mã đủ điều kiện =', vouchers.find(v => v.code === codes.ALL));
      show('mã chưa đủ =', vouchers.find(v => v.code === codes.MIN));
    });

    await scenario('b. khách mới, 2 sản phẩm: đúng lý do từng mã, đúng thứ tự, khớp validate', async () => {
      const uid = await mkCustomer();
      await addCart(uid, 2);
      const vouchers = await list(uid);
      const subtotal = (await call(uid, 'POST', '/vouchers/validate', { code: codes.ALL })).body.subtotal;
      same('NEW / ONE / CAP / ALL dùng được', ['NEW', 'ONE', 'CAP', 'ALL'].map(k => pick(vouchers, codes[k])), Array(4).fill([true, null, null]));
      same('RETURNING_ONLY', pick(vouchers, codes.RET), [false, 'RETURNING_ONLY', null]);
      same('TOO_FEW_ITEMS thiếu 3', pick(vouchers, codes.MIN), [false, 'TOO_FEW_ITEMS', 3]);
      same('TOO_MANY_ITEMS', pick(vouchers, codes.MAX), [false, 'TOO_MANY_ITEMS', null]);
      same('MIN_SUBTOTAL thiếu đúng số tiền', pick(vouchers, codes.SUB), [false, 'MIN_SUBTOTAL', 2000000000 - subtotal]);
      const sorted = [...vouchers].sort((x, y) => Number(y.eligible) - Number(x.eligible) || y.percentOff - x.percentOff || (x.code < y.code ? -1 : 1));
      same('thứ tự: đủ điều kiện trước, % giảm dần, mã A-Z', vouchers.map(v => v.code), sorted.map(v => v.code));
      for (const v of vouchers.filter(x => x.code.startsWith(CODE('')))) {
        const r = (await call(uid, 'POST', '/vouchers/validate', { code: v.code })).body;
        same('khớp validate: ' + v.code.slice(-3), [v.eligible, v.eligible ? v.estimatedDiscount : v.reason], [r.valid, r.valid ? r.discountAmount : r.reason]);
      }
    });

    await scenario('c. đặt đơn thật: hết lượt của khách, hết tổng lượt, đổi nhóm khách; huỷ đơn -> trả lượt', async () => {
      const c1 = await mkCustomer(), c2 = await mkCustomer();
      await addCart(c1, 1);
      const o1 = await order(c1, codes.ONE);
      same('đơn kèm mã ONE 201', [o1.status, o1.body.voucherDropped], [201, false]);
      await addCart(c1, 1);
      const o2 = await order(c1, codes.CAP);
      same('đơn kèm mã CAP 201', [o2.status, o2.body.voucherDropped], [201, false]);
      await addCart(c1, 2); await addCart(c2, 2);
      const v1 = await list(c1), v2 = await list(c2);
      same('khách 1: ONE -> CUSTOMER_LIMIT, CAP -> USAGE_LIMIT', [pick(v1, codes.ONE), pick(v1, codes.CAP)],
        [[false, 'CUSTOMER_LIMIT', null], [false, 'USAGE_LIMIT', null]]);
      same('khách 1 đã mua: NEW -> NOT_FIRST_ORDER, RET dùng được', [pick(v1, codes.NEW), pick(v1, codes.RET)],
        [[false, 'NOT_FIRST_ORDER', null], [true, null, null]]);
      same('khách 2: ONE vẫn dùng được, CAP -> USAGE_LIMIT', [pick(v2, codes.ONE), pick(v2, codes.CAP)], [[true, null, null], [false, 'USAGE_LIMIT', null]]);
      same('huỷ đơn CAP 200', (await call(c1, 'POST', `/orders/${o2.body.order.id}/cancel`, { reason: 'no_longer_needed' })).status, 200);
      same('huỷ xong CAP dùng lại được cho khách 2', pick(await list(c2), codes.CAP), [true, null, null]);
    });

    await scenario('d. giỏ trống -> mọi mã EMPTY_CART; gọi danh sách không ghi gì vào DB', async () => {
      const uid = await mkCustomer();
      const snap = () => rows(`SELECT (SELECT COUNT(*) FROM dbo.orders) AS orders, (SELECT COUNT(*) FROM dbo.audit_logs) AS logs,
        (SELECT CHECKSUM_AGG(CHECKSUM(*)) FROM dbo.vouchers) AS vouchers, (SELECT COUNT(*) FROM dbo.cart_items) AS cart;`);
      const before = await snap();
      const vouchers = await list(uid);
      check('có mã và tất cả EMPTY_CART', vouchers.length > 0 && vouchers.every(v => !v.eligible && v.reason === 'EMPTY_CART' && v.estimatedDiscount === null));
      same('orders, audit_logs, vouchers, cart_items không đổi', await snap(), before);
    });

    await scenario('e. ngưng rồi xoá mã -> biến mất khỏi danh sách ngay', async () => {
      const uid = await mkCustomer();
      const code = await mkVoucher('BYE', 10);
      check('đang bật -> có', (await list(uid)).some(v => v.code === code));
      await rows(`UPDATE dbo.vouchers SET is_active = 0 WHERE code = '${code}';`);
      check('ngưng -> không còn', !(await list(uid)).some(v => v.code === code));
      await rows(`UPDATE dbo.vouchers SET is_active = 1 WHERE code = '${code}';`);
      check('mở lại -> có', (await list(uid)).some(v => v.code === code));
      await rows(`DELETE FROM dbo.vouchers WHERE code = '${code}';`);
      check('xoá -> không còn', !(await list(uid)).some(v => v.code === code));
    });
  } finally {
    console.log('\n== dọn dẹp');
    const ids = [...testOrders];
    if (ids.length) {
      for (const o of await rows(`SELECT id, user_id FROM dbo.orders WHERE id IN (${ids.join(',')}) AND status <> 'cancelled';`)) {
        const c = await call(o.user_id, 'POST', `/orders/${o.id}/cancel`, { reason: 'no_longer_needed' });
        if (c.status !== 200) console.log('  không huỷ được đơn ' + o.id + ': ' + c.status);
      }
      await rows(`DELETE FROM dbo.inventory_movements WHERE order_id IN (${ids.join(',')});
        DELETE FROM dbo.orders WHERE id IN (${ids.join(',')});`);
    }
    await rows(`DELETE FROM dbo.cart_items WHERE user_id IN (SELECT id FROM dbo.users WHERE firebase_uid LIKE '${UID_PREFIX}%');
      DELETE FROM dbo.users WHERE firebase_uid LIKE '${UID_PREFIX}%';
      DELETE FROM dbo.vouchers WHERE code LIKE '${CODE('')}%';`);
    const left = (await rows(`SELECT
      (SELECT COUNT(*) FROM dbo.users WHERE firebase_uid LIKE '${UID_PREFIX}%') AS users,
      (SELECT COUNT(*) FROM dbo.vouchers WHERE code LIKE '${CODE('')}%') AS vouchers,
      (SELECT COUNT(*) FROM dbo.orders WHERE id IN (${ids.length ? ids.join(',') : 0})) AS orders,
      (SELECT stock FROM dbo.product_variants WHERE id = ${A.vid}) AS stock;`))[0];
    const vouchersSame = util.isDeepStrictEqual(await fixedVouchers(), vouchersBefore);
    show('còn lại sau dọn dẹp =', left);
    console.log('  đơn thử đã tạo: ' + ids.length + ', tồn trước: ' + stockBefore + ', tồn sau: ' + left.stock);
    console.log('  các mã có sẵn giống hệt ban đầu: ' + vouchersSame);
    console.log('  audit_logs được giữ nguyên (bảng chỉ thêm)');
    console.error = savedError; console.warn = savedWarn;
    if (left.users || left.vouchers || left.orders || left.stock !== stockBefore || !vouchersSame) {
      results.push({ name: 'dọn dẹp', ok: false, error: 'chưa sạch' });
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
