'use strict';
const path = require('node:path');
const util = require('node:util');
const crypto = require('node:crypto');
require('dotenv').config({ path: path.join(__dirname, '..', '.env'), quiet: true });
const assert = require('node:assert/strict');

const REQUIRED_DB = 'BreezeShopDB_Segment';
const dbName = process.env.DB_NAME;
if (dbName !== REQUIRED_DB) throw Error('Unsafe database: đặt DB_NAME=' + REQUIRED_DB + ' (đang là ' + dbName + ')');
process.env.FLASH_HOLD_SECRET = crypto.randomBytes(32).toString('hex');
const { getPool, sql, config } = require('../db');
if (config.database !== dbName) throw Error('db.js không nhận DB_NAME');
const shipping = require('../__tests__/helpers/shipping');

const TAG = Date.now().toString(36).toUpperCase();
const UID_PREFIX = 'verify-voucher-segments-' + process.pid + '-' + Date.now() + '-';
const CODE = suffix => 'TSEG' + TAG + suffix;
const MINE = `type = 'voucher_new' AND JSON_VALUE(data, '$.code') LIKE '${CODE('')}%'`;
const SEGMENT_NAMES = /walkin|occasional|loyal|vãng lai|không thường xuyên|thân thiết/i;
const SEGMENTS = ['walkin', 'occasional', 'loyal'];
const PERCENT = { walkin: 10, occasional: 15, loyal: 20 };
const SUFFIX = { walkin: 'A', occasional: 'B', loyal: 'C' };
const NOT_ELIGIBLE = { valid: false, reason: 'NOT_ELIGIBLE', message: 'Bạn chưa đủ điều kiện dùng mã này' };

let pool, server, checks = 0;
const results = [], serverErrors = [], warnings = [], customerBodies = [];
const routeOrders = new Set(), testUsers = [], customers = new Set(), completedByScript = new Map();
function check(name, value) { assert.ok(value, name); checks++; console.log('  PASS: ' + name); }
function same(name, actual, expected) { assert.deepEqual(actual, expected, name); checks++; console.log('  PASS: ' + name); }
const rows = async text => (await pool.request().query(text)).recordset;
const scalar = async text => { const r = await rows(text); return r.length ? Object.values(r[0])[0] : null; };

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
  require.cache[require.resolve('../middleware/auth')] = { exports: {
    async verifyFirebaseToken(req, res, next) {
      const id = Number(req.headers['x-test-user']);
      req.user = id ? (await pool.request().input('id', sql.Int, id)
        .query(`SELECT id, email, role, phone, firebase_uid, display_name, IsBlacklisted AS is_blacklisted
          FROM dbo.users WHERE id = @id;`)).recordset[0] : null;
      if (!req.user) return res.status(401).json({ status: 'error' });
      req.user.is_blacklisted = !!req.user.is_blacklisted;
      next();
    },
  } };
}

async function main() {
  pool = await getPool();
  const current = await scalar('SELECT DB_NAME() AS d;');
  console.log('DB_NAME() = ' + current);
  if (current !== REQUIRED_DB) throw Error('Sai DB, dừng: ' + current);
  installStubs();
  const savedError = console.error, savedWarn = console.warn;
  console.error = (...a) => { serverErrors.push(util.format(...a)); };
  console.warn = (...a) => { warnings.push(util.format(...a)); };
  const express = require('express');
  const app = express(); app.use(express.json());
  app.use('/api/cart', require('../routes/cart'));
  app.use('/api/orders', require('../routes/orders'));
  app.use('/api/vouchers', require('../routes/vouchers'));
  app.use('/api/admin', require('../routes/admin'));
  app.use('/api/notifications', require('../routes/notifications'));
  server = app.listen(0, '127.0.0.1'); await new Promise(resolve => server.once('listening', resolve));
  const base = `http://127.0.0.1:${server.address().port}/api`;
  const call = async (who, method, url, body) => {
    const r = await fetch(base + url, { method, headers: { 'Content-Type': 'application/json', 'x-test-user': String(who) },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
    const out = { status: r.status, body: await r.json() };
    if (customers.has(who)) customerBodies.push(out.body);
    return out;
  };

  let seq = 0;
  const mkUser = async role => {
    const id = (await pool.request().input('tag', sql.VarChar(128), UID_PREFIX + (++seq)).input('role', sql.VarChar(20), role)
      .query(`INSERT INTO dbo.users (firebase_uid, email, role, display_name) OUTPUT INSERTED.id
        VALUES (@tag, NULL, @role, N'Người thử voucher');`)).recordset[0].id;
    testUsers.push(id);
    if (role === 'customer') customers.add(id);
    return id;
  };
  const addOrders = async (uid, status, n) => {
    for (let i = 0; i < n; i++) {
      await pool.request().input('uid', sql.Int, uid).input('status', sql.VarChar(20), status)
        .query('INSERT INTO dbo.orders (user_id, status, total_amount) VALUES (@uid, @status, 100000);');
    }
  };
  const completedOf = uid => scalar(`SELECT COUNT(*) AS n FROM dbo.orders WHERE user_id = ${uid} AND status = 'completed';`);
  const recipients = async segment => (await rows(`SELECT u.id FROM dbo.users u
      CROSS APPLY (SELECT COUNT(*) AS n FROM dbo.orders o WHERE o.user_id = u.id AND o.status = 'completed') x
      WHERE u.role = 'customer'${segment ? ` AND CASE WHEN x.n >= 8 THEN 'loyal' WHEN x.n >= 3 THEN 'occasional' ELSE 'walkin' END = '${segment}'` : ''}
      ORDER BY u.id;`)).map(r => r.id);
  const noticesOf = id => rows(`SELECT n.user_id, u.role, n.data FROM dbo.notifications n JOIN dbo.users u ON u.id = n.user_id
    WHERE n.type = 'voucher_new' AND n.ref_id = ${id} ORDER BY n.user_id;`);
  const notifiedOf = id => scalar(`SELECT TOP 1 CAST(JSON_VALUE(after_json, '$.notified_customers') AS INT) AS n FROM dbo.audit_logs
    WHERE action = 'VOUCHER_CREATE' AND entity_type = 'voucher' AND entity_id = '${id}' ORDER BY id DESC;`);

  const goods = await rows(`SELECT TOP (1) p.id, v.id AS vid FROM dbo.products p
    JOIN dbo.product_variants v ON v.product_id = p.id AND v.is_base = 1
    WHERE p.is_active = 1 AND v.is_active = 1 AND v.stock >= 40 AND p.stock >= 40
      AND NOT EXISTS (SELECT 1 FROM dbo.product_colors pc WHERE pc.product_id = p.id)
      AND NOT EXISTS (SELECT 1 FROM dbo.product_variants nv WHERE nv.product_id = p.id AND nv.is_base = 0)
    ORDER BY p.id;`);
  if (!goods.length) throw Error('không có sản phẩm BASE đủ tồn kho để thử');
  const A = goods[0];
  const stockOf = async () => (await rows(`SELECT p.stock AS p, v.stock AS v FROM dbo.products p
    JOIN dbo.product_variants v ON v.id = ${A.vid} WHERE p.id = ${A.id};`))[0];
  const stockBefore = await stockOf();
  const auditBefore = await scalar('SELECT COUNT_BIG(*) AS n FROM dbo.audit_logs;');
  const jobBefore = await scalar('SELECT ISNULL(MAX(id), 0) AS n FROM dbo.jobs;');
  console.log('Sản phẩm thử: product ' + A.id + ', variant ' + A.vid + ', tồn ' + JSON.stringify(stockBefore));

  const fillCart = async uid => assert.equal((await call(uid, 'POST', '/cart', { product_id: A.id, quantity: 1 })).status, 200);
  const validate = (uid, code, token) => call(uid, 'POST', '/vouchers/validate', { code, ...(token ? { voucherHoldToken: token } : {}) });
  const available = async uid => {
    const r = await call(uid, 'GET', '/vouchers/available');
    assert.equal(r.status, 200, JSON.stringify(r.body));
    return Object.fromEntries(r.body.vouchers.map(v => [v.code, v]));
  };
  const order = async (uid, extra = {}) => {
    const r = await call(uid, 'POST', '/orders', { ...shipping, paymentMethod: 'cod', ...extra });
    if (r.body && r.body.order && r.body.order.id) routeOrders.add(r.body.order.id);
    return r;
  };
  const orderRow = async id => {
    const r = (await rows(`SELECT voucher_id, VoucherCode, DiscountAmount FROM dbo.orders WHERE id = ${id};`))[0];
    return [r.voucher_id, r.VoucherCode, Number(r.DiscountAmount)];
  };
  const pct = (subtotal, p) => Math.round(subtotal * p / 100);
  const created = {};
  const createVoucher = async (who, key, audience, percent, suffix = key) => {
    const r = await call(who, 'POST', '/admin/vouchers', { code: CODE(suffix), label: 'Ưu đãi thử ' + suffix, percent_off: percent, audience });
    assert.equal(r.status, 201, JSON.stringify(r.body));
    created[key] = { id: r.body.voucher.id, code: r.body.voucher.code, audience, percent };
    return created[key];
  };
  const own = seg => created[seg];

  async function onlyOwnGroup(uid, segment) {
    await fillCart(uid);
    const list = await available(uid);
    for (const s of SEGMENTS) {
      const v = list[own(s).code];
      same(`/available ${own(s).code}: ${s === segment ? 'dùng được' : 'NOT_ELIGIBLE'}, audience null`,
        [!!v, v && v.eligible, v && v.reason, v && v.audience], [true, s === segment, s === segment ? null : 'NOT_ELIGIBLE', null]);
    }
    let subtotal;
    for (const s of SEGMENTS) {
      const r = await validate(uid, own(s).code);
      if (s === segment) {
        same(`/validate mã đúng nhóm hợp lệ, giảm ${own(s).percent}%`, [r.body.valid, r.body.discountAmount],
          [true, pct(r.body.subtotal, own(s).percent)]);
        subtotal = r.body.subtotal;
      } else {
        same('/validate mã nhóm khác -> NOT_ELIGIBLE', r.body, NOT_ELIGIBLE);
      }
    }
    const placed = await order(uid, { voucherCode: own(segment).code });
    same('đặt đơn mã đúng nhóm: 201, không bỏ mã', [placed.status, placed.body.voucherDropped], [201, false]);
    same('đơn ghi voucher_id và số tiền giảm', await orderRow(placed.body.order.id), [own(segment).id, own(segment).code, pct(subtotal, own(segment).percent)]);
    for (const s of SEGMENTS.filter(x => x !== segment)) {
      await fillCart(uid);
      const r = await order(uid, { voucherCode: own(s).code });
      same(`đặt đơn mã nhóm ${s}: voucherDropped, không giảm`,
        [r.status, r.body.voucherDropped, await orderRow(r.body.order.id)], [201, true, [null, null, 0]]);
    }
  }

  try {
    const ADMIN = await mkUser('admin'), STAFF = await mkUser('staff');
    const C = {};
    for (const n of [2, 3, 7, 8]) { C[n] = await mkUser('customer'); await addOrders(C[n], 'completed', n); }
    const MIXED = await mkUser('customer'), FRESH = await mkUser('customer'), FIRST = await mkUser('customer');
    await addOrders(MIXED, 'completed', 2); await addOrders(MIXED, 'shipping', 1); await addOrders(MIXED, 'cancelled', 1);
    same('số đơn completed của khách thử', await Promise.all([C[2], C[3], C[7], C[8], MIXED, FRESH, FIRST].map(completedOf)),
      [2, 3, 7, 8, 2, 0, 0]);

    await scenario('a. tạo voucher cho từng nhóm: chỉ khách đúng nhóm nhận, số người nhận khớp notified_customers', async () => {
      const mine = { walkin: [C[2], MIXED, FRESH, FIRST], occasional: [C[3], C[7]], loyal: [C[8]] };
      for (const s of SEGMENTS) {
        const expected = await recipients(s);
        const v = await createVoucher(s === 'walkin' ? ADMIN : STAFF, s, s, PERCENT[s], SUFFIX[s]);
        const notices = await noticesOf(v.id);
        console.log(`  ${s}: ${expected.length} khách thuộc nhóm, ${notices.length} thông báo`);
        same('người nhận đúng bằng danh sách khách thuộc nhóm', notices.map(n => n.user_id), expected);
        same('khách thử của nhóm có trong danh sách', mine[s].every(id => expected.includes(id)), true);
        same('khách thử nhóm khác không nhận', Object.entries(mine).filter(([k]) => k !== s).flatMap(([, ids]) => ids)
          .some(id => notices.some(n => n.user_id === id)), false);
        same('chỉ role customer, admin / staff không nhận', [[...new Set(notices.map(n => n.role))].join(),
          notices.some(n => n.user_id === ADMIN || n.user_id === STAFF)], [expected.length ? 'customer' : '', false]);
        same('notified_customers bằng số người nhận', await notifiedOf(v.id), notices.length);
        same('dữ liệu thông báo đúng 3 trường', [...new Set(notices.map(n => n.data))],
          expected.length ? [JSON.stringify({ code: v.code, percentOff: v.percent, maxDiscount: null })] : []);
      }
    });

    await scenario('b. tạo voucher all, new, returning: mọi khách đều nhận như cũ', async () => {
      const everyone = await recipients(null);
      for (const [key, audience] of [['ALL', 'all'], ['NEW', 'new'], ['RET', 'returning']]) {
        const v = await createVoucher(ADMIN, key, audience, 5);
        const notices = await noticesOf(v.id);
        same(audience + ': mọi khách nhận, đúng số notified_customers', [notices.map(n => n.user_id), await notifiedOf(v.id)],
          [everyone, everyone.length]);
      }
    });

    await scenario('c. khách 2, 3, 7, 8 đơn completed: chỉ dùng được voucher đúng nhóm ở /available, /validate và khi đặt đơn', async () => {
      for (const [n, s] of [[2, 'walkin'], [3, 'occasional'], [7, 'occasional'], [8, 'loyal']]) {
        console.log('  -- khách ' + n + ' đơn completed');
        await onlyOwnGroup(C[n], s);
      }
    });

    await scenario('d. khách 2 đơn completed kèm đơn shipping và cancelled: dùng voucher walkin, không dùng được occasional', async () => {
      same('chỉ đếm 2 đơn completed', await completedOf(MIXED), 2);
      await onlyOwnGroup(MIXED, 'walkin');
    });

    await scenario('e. khách chưa mua đơn nào: dùng được voucher walkin và voucher new', async () => {
      await fillCart(FRESH);
      const list = await available(FRESH);
      same('/available: walkin, GIAMGIALANDAU, mã new dùng được; occasional, loyal không',
        [list[own('walkin').code].eligible, list.GIAMGIALANDAU && list.GIAMGIALANDAU.eligible, list[CODE('NEW')].eligible,
          list[own('occasional').code].reason, list[own('loyal').code].reason], [true, true, true, 'NOT_ELIGIBLE', 'NOT_ELIGIBLE']);
      same('/validate walkin và GIAMGIALANDAU hợp lệ', [(await validate(FRESH, own('walkin').code)).body.valid,
        (await validate(FRESH, 'GIAMGIALANDAU')).body.valid], [true, true]);
      same('/validate loyal -> NOT_ELIGIBLE', (await validate(FRESH, own('loyal').code)).body, NOT_ELIGIBLE);
      const placed = await order(FRESH, { voucherCode: own('walkin').code });
      same('đặt đơn mã walkin được giảm', [placed.status, placed.body.voucherDropped, (await orderRow(placed.body.order.id))[0]],
        [201, false, own('walkin').id]);
    });

    await scenario('f. đơn đầu dùng mã new, đơn hoàn tất: tính 1 đơn completed, vẫn là walkin', async () => {
      await fillCart(FIRST);
      const placed = await order(FIRST, { voucherCode: 'GIAMGIALANDAU' });
      const gid = await scalar("SELECT id FROM dbo.vouchers WHERE code = 'GIAMGIALANDAU';");
      same('đặt đơn đầu với GIAMGIALANDAU được giảm', [placed.status, placed.body.voucherDropped, (await orderRow(placed.body.order.id))[0]],
        [201, false, gid]);
      const oid = placed.body.order.id;
      completedByScript.set(oid, await scalar(`SELECT shipping_status FROM dbo.orders WHERE id = ${oid};`));
      await rows(`UPDATE dbo.orders SET status = 'completed', shipping_status = 'delivered' WHERE id = ${oid} AND user_id = ${FIRST};`);
      same('đơn đó được đếm là 1 đơn completed', await completedOf(FIRST), 1);
      await fillCart(FIRST);
      const list = await available(FIRST);
      same('/available: walkin dùng được, occasional NOT_ELIGIBLE, GIAMGIALANDAU NOT_FIRST_ORDER',
        [list[own('walkin').code].eligible, list[own('occasional').code].reason, list.GIAMGIALANDAU.reason],
        [true, 'NOT_ELIGIBLE', 'NOT_FIRST_ORDER']);
      same('/validate walkin hợp lệ', (await validate(FIRST, own('walkin').code)).body.valid, true);
    });

    await scenario('g. khách ngoài nhóm gửi thẳng mã qua /validate và /api/orders: không được giảm', async () => {
      for (const [uid, s] of [[C[8], 'walkin'], [C[2], 'loyal'], [C[3], 'loyal'], [MIXED, 'occasional']]) {
        await fillCart(uid);
        same('/validate -> NOT_ELIGIBLE', (await validate(uid, own(s).code)).body, NOT_ELIGIBLE);
        const r = await order(uid, { voucherCode: own(s).code });
        same('đặt đơn -> voucherDropped, đơn không ghi mã, không giảm', [r.status, r.body.voucherDropped, await orderRow(r.body.order.id)],
          [201, true, [null, null, 0]]);
      }
      await fillCart(C[8]);
      const token = (await validate(C[8], own('loyal').code)).body.voucherHoldToken;
      check('khách loyal có vé giữ mã', typeof token === 'string');
      await fillCart(C[2]);
      const before = warnings.length;
      same('khách khác dùng vé đó ở /validate -> NOT_ELIGIBLE', (await validate(C[2], own('loyal').code, token)).body, NOT_ELIGIBLE);
      const r = await order(C[2], { voucherCode: own('loyal').code, voucherHoldToken: token });
      same('khách khác dùng vé đó khi đặt đơn -> không giảm', [r.body.voucherDropped, await orderRow(r.body.order.id)], [true, [null, null, 0]]);
      check('server ghi UID_MISMATCH', warnings.slice(before).some(w => w.includes('UID_MISMATCH')));
    });

    await scenario('h. response phía khách, vé giữ mã, dữ liệu thông báo và log không chứa tên nhóm', async () => {
      const list = await call(C[8], 'GET', '/notifications?limit=50');
      same('khách loyal thấy thông báo của mã loyal', [list.status, list.body.items.some(i => i.type === 'voucher_new'
        && i.data.code === own('loyal').code)], [200, true]);
      console.log('  số response phía khách đã kiểm: ' + customerBodies.length);
      same('không response nào chứa tên nhóm', customerBodies.filter(b => SEGMENT_NAMES.test(JSON.stringify(b))).length, 0);
      const tokens = customerBodies.map(b => b && b.voucherHoldToken).filter(t => typeof t === 'string');
      check('có vé giữ mã để kiểm', tokens.length > 0);
      same('payload vé không chứa tên nhóm', tokens.filter(t => SEGMENT_NAMES.test(Buffer.from(t.split('.')[0], 'base64url').toString())).length, 0);
      const data = (await rows(`SELECT data FROM dbo.notifications WHERE ${MINE};`)).map(r => r.data);
      check('có thông báo voucher_new của mã thử', data.length > 0);
      same('dữ liệu thông báo không chứa tên nhóm, chỉ 3 trường', [data.filter(d => SEGMENT_NAMES.test(d)).length,
        [...new Set(data.map(d => Object.keys(JSON.parse(d)).join()))]], [0, ['code,percentOff,maxDiscount']]);
      same('log server không chứa tên nhóm', warnings.filter(w => SEGMENT_NAMES.test(w)).length, 0);
    });
  } finally {
    console.log('\n== dọn dẹp');
    const ids = [...routeOrders];
    if (ids.length) {
      for (const [oid, shippingStatus] of completedByScript) {
        await pool.request().input('id', sql.Int, oid).input('ss', sql.VarChar(30), shippingStatus)
          .query("UPDATE dbo.orders SET status = 'pending', shipping_status = @ss WHERE id = @id AND status = 'completed';");
      }
      const open = await rows(`SELECT id, user_id FROM dbo.orders WHERE id IN (${ids.join(',')}) AND status <> 'cancelled';`);
      for (const o of open) {
        const c = await call(o.user_id, 'POST', `/orders/${o.id}/cancel`, { reason: 'no_longer_needed' });
        if (c.status !== 200) console.log('  không huỷ được đơn ' + o.id + ': ' + c.status);
      }
      await rows(`DELETE FROM dbo.inventory_movements WHERE order_id IN (${ids.join(',')});`);
    }
    const users = testUsers.length ? testUsers.join(',') : '0';
    await rows(`DELETE FROM dbo.orders WHERE user_id IN (${users});
      DELETE FROM dbo.cart_items WHERE user_id IN (${users});
      DELETE FROM dbo.notifications WHERE ${MINE};
      DELETE FROM dbo.jobs WHERE id > ${jobBefore};
      DELETE FROM dbo.vouchers WHERE code LIKE '${CODE('')}%';
      DELETE FROM dbo.users WHERE firebase_uid LIKE '${UID_PREFIX}%';`);
    const left = (await rows(`SELECT
      (SELECT COUNT(*) FROM dbo.users WHERE firebase_uid LIKE '${UID_PREFIX}%') AS users,
      (SELECT COUNT(*) FROM dbo.orders WHERE user_id IN (${users})${ids.length ? ` OR id IN (${ids.join(',')})` : ''}) AS orders,
      (SELECT COUNT(*) FROM dbo.inventory_movements WHERE order_id IN (${ids.length ? ids.join(',') : 0})) AS movements,
      (SELECT COUNT(*) FROM dbo.cart_items WHERE user_id IN (${users})) AS cart,
      (SELECT COUNT(*) FROM dbo.notifications WHERE ${MINE}) AS notifications,
      (SELECT COUNT(*) FROM dbo.vouchers WHERE code LIKE '${CODE('')}%') AS vouchers,
      (SELECT COUNT(*) FROM dbo.jobs WHERE id > ${jobBefore}) AS jobs;`))[0];
    const stockAfter = await stockOf();
    const auditAfter = await scalar('SELECT COUNT_BIG(*) AS n FROM dbo.audit_logs;');
    console.log('  còn lại = ' + JSON.stringify(left));
    console.log('  đơn qua route: ' + ids.length + ', tồn trước ' + JSON.stringify(stockBefore) + ', tồn sau ' + JSON.stringify(stockAfter));
    console.log('  audit_logs trước / sau: ' + auditBefore + ' / ' + auditAfter + ' (thêm ' + (Number(auditAfter) - Number(auditBefore))
      + ' dòng, bảng chỉ thêm nên giữ lại)');
    console.error = savedError; console.warn = savedWarn;
    const clean = Object.values(left).every(n => n === 0) && stockAfter.p === stockBefore.p && stockAfter.v === stockBefore.v;
    results.push({ name: 'dọn dẹp sạch, tồn kho như cũ', ok: clean, error: clean ? undefined : 'chưa sạch' });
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
