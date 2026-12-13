'use strict';
const path = require('node:path');
const crypto = require('node:crypto');
require('dotenv').config({ path: path.join(__dirname, '..', '.env'), quiet: true });
const assert = require('node:assert/strict');

const REQUIRED_DB = 'BreezeShopDB_Voucher';
const dbName = process.env.DB_NAME;
if (dbName !== REQUIRED_DB) throw Error('Unsafe database: đặt DB_NAME=' + REQUIRED_DB + ' (đang là ' + dbName + ')');
process.env.FLASH_HOLD_SECRET = crypto.randomBytes(32).toString('hex');
const { getPool, sql, config } = require('../db');
if (config.database !== dbName) throw Error('db.js không nhận DB_NAME');
const vouchers = require('../lib/vouchers');
const vh = require('../lib/voucher-hold');
const shipping = require('../__tests__/helpers/shipping');

const MIN = 60000;
const TAG = Date.now().toString(36).toUpperCase();
const UID_PREFIX = 'verify-vouchers-checkout-' + process.pid + '-' + Date.now() + '-';
const CODE = suffix => 'TEST' + TAG + suffix;

let pool, server, checks = 0;
const serverErrors = [], warnings = [], results = [];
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
        .query('SELECT id, email, role, phone, firebase_uid, IsBlacklisted AS is_blacklisted FROM dbo.users WHERE id=@id;')).recordset[0];
      if (!req.user) return res.status(401).json({ status: 'error' });
      req.user.is_blacklisted = !!req.user.is_blacklisted;
      next();
    },
  } };
  const savedError = console.error, savedWarn = console.warn;
  console.error = (...a) => { serverErrors.push(require('node:util').format(...a)); };
  console.warn = (...a) => { warnings.push(require('node:util').format(...a)); };
  const express = require('express');
  const app = express(); app.use(express.json());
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
  let userSeq = 0;
  const mkCustomer = async () => (await pool.request().input('tag', sql.VarChar(128), UID_PREFIX + (++userSeq))
    .input('email', sql.VarChar(255), `voucher.checkout.${process.pid}.${userSeq}@example.test`)
    .query(`INSERT INTO dbo.users (firebase_uid, email, role) OUTPUT INSERTED.id VALUES (@tag, @email, 'customer');`)).recordset[0].id;
  const mkVoucher = async (suffix, percent, extra = '') => {
    const code = CODE(suffix);
    const id = await scalar(`INSERT INTO dbo.vouchers (code, label, percent_off, audience${extra ? ', ' + extra.split('=')[0] : ''})
      OUTPUT INSERTED.id VALUES ('${code}', N'Voucher thử ${suffix}', ${percent}, 'all'${extra ? ', ' + extra.split('=')[1] : ''});`);
    return { id, code };
  };

  const goods = await rows(`SELECT TOP (1) p.id, v.id AS vid, v.stock FROM dbo.products p
    JOIN dbo.product_variants v ON v.product_id = p.id AND v.is_base = 1
    WHERE p.is_active = 1 AND v.is_active = 1 AND v.stock >= 40 AND p.stock >= 40
      AND NOT EXISTS (SELECT 1 FROM dbo.product_colors pc WHERE pc.product_id = p.id)
      AND NOT EXISTS (SELECT 1 FROM dbo.product_variants nv WHERE nv.product_id = p.id AND nv.is_base = 0)
    ORDER BY p.id;`);
  if (!goods.length) throw Error('không có sản phẩm BASE đủ tồn kho để thử');
  const A = goods[0];
  const stockBefore = await scalar(`SELECT stock FROM dbo.product_variants WHERE id = ${A.vid};`);
  console.log('Sản phẩm thử: product ' + A.id + ', variant ' + A.vid + ', tồn ' + stockBefore);

  const fillCart = async (uid, qty) => assert.equal((await call(uid, 'POST', '/cart', { product_id: A.id, quantity: qty })).status, 200);
  const validate = (uid, code, token) => call(uid, 'POST', '/vouchers/validate',
    { code, ...(token === undefined ? {} : { voucherHoldToken: token }) });
  const order = async (uid, extra = {}) => {
    const r = await call(uid, 'POST', '/orders', { ...shipping, paymentMethod: 'cod', ...extra });
    if (r.body && r.body.order && r.body.order.id) testOrders.add(r.body.order.id);
    return r;
  };
  const orderRow = id => rows(`SELECT id, user_id, status, VoucherCode, voucher_id, DiscountAmount FROM dbo.orders WHERE id = ${id};`)
    .then(r => ({ ...r[0], DiscountAmount: Number(r[0].DiscountAmount) }));
  const pct = (subtotal, p) => Math.round(subtotal * p / 100);
  const sqlNowMs = async () => (await scalar('SELECT SYSUTCDATETIME() AS now;')).getTime();

  try {
    await scenario('a. khách cũ, 3 sản phẩm: validate GIAMGIA5 -> valid, có voucherHoldToken', async () => {
      const r = await mkCustomer();
      await fillCart(r, 1);
      const first = await order(r);
      same('đơn đầu (không mã) 201', first.status, 201);
      await fillCart(r, 3);
      const v = await validate(r, 'giamgia5');
      show('validate =', { ...v.body, voucherHoldToken: v.body.voucherHoldToken && v.body.voucherHoldToken.slice(0, 16) + '...' });
      same('valid, mã GIAMGIA5, 5%', [v.status, v.body.valid, v.body.code, v.body.percentOff], [200, true, 'GIAMGIA5', 5]);
      same('giảm 5% tạm tính', v.body.discountAmount, pct(v.body.subtotal, 5));
      check('có voucherHoldToken', typeof v.body.voucherHoldToken === 'string' && v.body.voucherHoldToken.length > 0);
      same('vé trỏ đúng voucher_id GIAMGIA5', vh.peekVoucherId(v.body.voucherHoldToken), (await vouchers.findByCode(pool, 'GIAMGIA5')).id);
      check('holdExpiresAt là ISO', !Number.isNaN(Date.parse(v.body.holdExpiresAt)));
    });

    await scenario('b. per_customer_limit = 1: đặt đơn ghi voucher_id -> CUSTOMER_LIMIT -> huỷ đơn -> valid lại', async () => {
      const V = await mkVoucher('PC', 10, 'per_customer_limit=1');
      const b = await mkCustomer();
      await fillCart(b, 1);
      const o = await order(b, { voucherCode: V.code });
      same('đặt đơn 201, không bỏ mã', [o.status, o.body.voucherDropped], [201, false]);
      const row = await orderRow(o.body.order.id);
      show('đơn =', row);
      same('đơn ghi voucher_id + VoucherCode', [row.voucher_id, row.VoucherCode], [V.id, V.code]);
      await fillCart(b, 1);
      const again = await validate(b, V.code);
      show('validate lại =', again.body);
      same('validate lại -> CUSTOMER_LIMIT', [again.body.valid, again.body.reason, again.body.message],
        [false, 'CUSTOMER_LIMIT', 'Bạn đã dùng mã này đủ 1 lần']);
      const c = await call(b, 'POST', `/orders/${o.body.order.id}/cancel`, { reason: 'no_longer_needed' });
      same('huỷ đơn bằng route khách 200', c.status, 200);
      same('đơn đã cancelled', (await orderRow(o.body.order.id)).status, 'cancelled');
      const after = await validate(b, V.code);
      show('validate sau huỷ =', { valid: after.body.valid, code: after.body.code, discountAmount: after.body.discountAmount });
      same('lượt được trả -> valid', after.body.valid, true);
    });

    await scenario('c. usage_limit = 1: 2 khách đặt cùng lúc -> đúng 1 đơn có voucher, đơn kia voucherDropped', async () => {
      const V = await mkVoucher('UL', 10, 'usage_limit=1');
      const c1 = await mkCustomer(), c2 = await mkCustomer();
      await fillCart(c1, 1); await fillCart(c2, 1);
      const [o1, o2] = await Promise.all([order(c1, { voucherCode: V.code }), order(c2, { voucherCode: V.code })]);
      same('cả 2 đơn 201', [o1.status, o2.status], [201, 201]);
      const dropped = [o1.body.voucherDropped, o2.body.voucherDropped];
      show('voucherDropped =', dropped);
      same('đúng 1 đơn bị bỏ mã', dropped.filter(Boolean).length, 1);
      same('DB: đúng 1 đơn mang voucher_id này', await scalar(`SELECT COUNT(*) FROM dbo.orders WHERE voucher_id = ${V.id};`), 1);
      check('log server ghi lý do USAGE_LIMIT', warnings.some(w => w.includes('voucher DROPPED USAGE_LIMIT') && w.includes(V.code)));
    });

    await scenario('d. vé giữ điều kiện khi admin ngưng mã và giảm %', async () => {
      const V = await mkVoucher('HD', 20);
      const d = await mkCustomer();
      await fillCart(d, 1);
      const v1 = await validate(d, V.code);
      same('validate lần đầu valid 20%', [v1.body.valid, v1.body.percentOff], [true, 20]);
      const token = v1.body.voucherHoldToken;
      await rows(`UPDATE dbo.vouchers SET is_active = 0, percent_off = 5, updated_at = SYSUTCDATETIME() WHERE id = ${V.id};`);
      const v2 = await validate(d, V.code, token);
      show('validate kèm vé sau khi ngưng =', { valid: v2.body.valid, percentOff: v2.body.percentOff, sameToken: v2.body.voucherHoldToken === token,
        holdExpiresAt: v2.body.holdExpiresAt });
      same('vẫn valid theo 20% trong vé, trả lại đúng vé cũ, cùng hạn',
        [v2.body.valid, v2.body.percentOff, v2.body.voucherHoldToken, v2.body.holdExpiresAt], [true, 20, token, v1.body.holdExpiresAt]);
      const noTicket = await validate(d, V.code);
      same('validate không vé -> INACTIVE', noTicket.body.reason, 'INACTIVE');
      const o = await order(d, { voucherCode: V.code, voucherHoldToken: token });
      const row = await orderRow(o.body.order.id);
      show('đơn kèm vé =', row);
      same('đặt đơn kèm vé tính theo 20% cũ', [o.status, o.body.voucherDropped, row.voucher_id, row.DiscountAmount],
        [201, false, V.id, pct(o.body.order.subtotal, 20)]);
      await fillCart(d, 1);
      const before = warnings.length;
      const o2 = await order(d, { voucherCode: V.code });
      const row2 = await orderRow(o2.body.order.id);
      same('đặt đơn không vé -> voucherDropped, không ghi mã', [o2.status, o2.body.voucherDropped, row2.voucher_id, row2.DiscountAmount],
        [201, true, null, 0]);
      check('lý do bỏ mã là INACTIVE', warnings.slice(before).some(w => w.includes('voucher DROPPED INACTIVE')));
    });

    await scenario('e. vé cấp cách đây 11 phút -> bị bỏ qua, tính theo DB', async () => {
      const V = await mkVoucher('EX', 10);
      const e = await mkCustomer();
      await fillCart(e, 1);
      const live = await vouchers.findByCode(pool, V.code);
      const old = vh.issue({ uid: e, voucher: live, issuedAt: new Date((await sqlNowMs()) - 11 * MIN) }, vh.holdKey());
      await rows(`UPDATE dbo.vouchers SET percent_off = 15 WHERE id = ${V.id};`);
      const before = warnings.length;
      const v = await validate(e, V.code, old);
      show('validate kèm vé cũ =', { valid: v.body.valid, percentOff: v.body.percentOff, newToken: v.body.voucherHoldToken !== old });
      same('tính theo DB 15%, cấp vé mới', [v.body.valid, v.body.percentOff, v.body.voucherHoldToken !== old], [true, 15, true]);
      check('server ghi vé bị bỏ qua EXPIRED', warnings.slice(before).some(w => w.includes('hold IGNORED EXPIRED')));
      await rows(`UPDATE dbo.vouchers SET is_active = 0 WHERE id = ${V.id};`);
      same('mã ngưng + vé cũ -> INACTIVE', (await validate(e, V.code, old)).body.reason, 'INACTIVE');
      const o = await order(e, { voucherCode: V.code, voucherHoldToken: old });
      same('đặt đơn với vé cũ -> voucherDropped', [o.status, o.body.voucherDropped], [201, true]);
    });

    await scenario('f. vé của user khác -> bị bỏ qua', async () => {
      const V = await mkVoucher('OU', 25);
      const f = await mkCustomer(), g = await mkCustomer();
      await fillCart(f, 1); await fillCart(g, 1);
      const theirs = (await validate(g, V.code)).body.voucherHoldToken;
      check('khách G có vé', typeof theirs === 'string');
      await rows(`UPDATE dbo.vouchers SET is_active = 0 WHERE id = ${V.id};`);
      const before = warnings.length;
      const v = await validate(f, V.code, theirs);
      show('khách F validate kèm vé của G =', v.body);
      same('vé người khác bị bỏ qua -> INACTIVE theo DB', v.body.reason, 'INACTIVE');
      check('server ghi UID_MISMATCH', warnings.slice(before).some(w => w.includes('hold IGNORED UID_MISMATCH')));
      const o = await order(f, { voucherCode: V.code, voucherHoldToken: theirs });
      same('đặt đơn với vé người khác -> voucherDropped', [o.status, o.body.voucherDropped], [201, true]);
      const mine = await validate(g, V.code, theirs);
      same('chính chủ vẫn dùng được vé', [mine.body.valid, mine.body.percentOff], [true, 25]);
    });
  } finally {
    console.log('\n== dọn dẹp');
    const ids = [...testOrders];
    if (ids.length) {
      const open = await rows(`SELECT id, user_id FROM dbo.orders WHERE id IN (${ids.join(',')}) AND status <> 'cancelled';`);
      for (const o of open) {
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
    show('còn lại sau dọn dẹp =', left);
    console.log('  đơn thử đã tạo: ' + ids.length + ', tồn trước: ' + stockBefore + ', tồn sau: ' + left.stock);
    console.log('  audit_logs của các đơn thử được giữ nguyên (bảng chỉ thêm)');
    console.error = savedError; console.warn = savedWarn;
    if (left.users || left.vouchers || left.orders || left.stock !== stockBefore) console.log('FAIL: dọn dẹp chưa sạch');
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
