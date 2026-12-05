'use strict';
const path = require('node:path');
const crypto = require('node:crypto');
require('dotenv').config({ path: path.join(__dirname, '..', '.env'), quiet: true });
const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');

const realDb = process.env.DB_NAME;
const dbName = 'BreezeFlashCheckoutTest_' + process.pid + '_' + Date.now();
if (!/^BreezeFlashCheckoutTest_[0-9]+_[0-9]+$/.test(dbName) || dbName === realDb) throw Error('Unsafe test database');
process.env.DB_NAME = dbName;
process.env.FLASH_HOLD_SECRET = crypto.randomBytes(32).toString('hex');
const { getPool, sql, config } = require('../db');
if (config.database !== dbName) throw Error('db.js không nhận DB tạm');
const ph = require('../lib/price-hold');
const shipping = require('../__tests__/helpers/shipping');
const quoted = '[' + dbName + ']', serverDir = path.join(__dirname, '..');
const MIN = 60000, D = 15, FLASH = 99000;

let pool, server, created = false, checks = 0;
const serverErrors = [];
function check(name, value) { assert.ok(value, name); checks++; console.log('PASS: ' + name); }
function same(name, actual, expected) { assert.deepEqual(actual, expected, name); checks++; console.log('PASS: ' + name); }
function adminSql(query) {
  execFileSync('sqlcmd', ['-E', '-S', config.server, '-d', 'master', '-No', '-b', '-Q', query], { stdio: 'pipe' });
}
const wait = ms => new Promise(r => setTimeout(r, ms));
const rows = async text => (await pool.request().query(text)).recordset;
const sqlNowMs = async () => (await rows('SELECT SYSUTCDATETIME() AS now;'))[0].now.getTime();

async function main() {
  try {
    adminSql('CREATE DATABASE ' + quoted + ';'); created = true;
    adminSql('ALTER AUTHORIZATION ON DATABASE::' + quoted + ' TO [' + String(config.user).replace(/]/g, ']]') + '];');
    console.log('Created disposable database:', dbName);
    execFileSync(process.execPath, ['scripts/setup-db.js', '--fresh'], { cwd: serverDir, env: { ...process.env, DB_NAME: dbName },
      stdio: 'pipe', maxBuffer: 4 * 1024 * 1024 });
    pool = await getPool();
    same('pool trỏ vào DB tạm', (await rows('SELECT DB_NAME() AS d;'))[0].d, dbName);

    require.cache[require.resolve('../middleware/auth')] = { exports: {
      async verifyFirebaseToken(req, res, next) {
        const id = Number(req.headers['x-test-user']); if (!id) return res.status(401).json({ status: 'error' });
        req.user = (await pool.request().input('id', sql.Int, id)
          .query('SELECT id, email, role, phone, firebase_uid FROM dbo.users WHERE id=@id;')).recordset[0];
        if (!req.user) return res.status(401).json({ status: 'error' });
        next();
      },
    } };
    const savedError = console.error;
    console.error = (...a) => { serverErrors.push(a.map(String).join(' ')); };
    const express = require('express');
    const app = express(); app.use(express.json());
    app.use('/api/cart', require('../routes/cart'));
    app.use('/api/orders', require('../routes/orders'));
    app.use('/api/checkout', require('../routes/checkout'));
    app.use('/api/vouchers', require('../routes/vouchers'));
    server = app.listen(0, '127.0.0.1'); await new Promise(resolve => server.once('listening', resolve));
    const base = `http://127.0.0.1:${server.address().port}/api`;
    const call = async (who, method, url, body) => {
      const r = await fetch(base + url, { method, headers: { 'Content-Type': 'application/json', 'x-test-user': String(who) },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
      return { status: r.status, body: await r.json() };
    };
    let userSeq = 0;
    const mkCustomer = async () => (await pool.request().input('tag', sql.VarChar(128), `flash-co-${process.pid}-${++userSeq}`)
      .input('email', sql.VarChar(255), `khach${userSeq}.co@example.test`)
      .query(`INSERT INTO dbo.users (firebase_uid, email, role) OUTPUT INSERTED.id VALUES (@tag, @email, 'customer');`)).recordset[0].id;

    const goods = (await rows(`SELECT TOP (2) p.id, v.id AS vid FROM dbo.products p
      JOIN dbo.product_variants v ON v.product_id = p.id AND v.is_base = 1
      WHERE p.is_active = 1 AND v.is_active = 1
        AND NOT EXISTS (SELECT 1 FROM dbo.product_colors pc WHERE pc.product_id = p.id)
        AND NOT EXISTS (SELECT 1 FROM dbo.product_variants nv WHERE nv.product_id = p.id AND nv.is_base = 0)
      ORDER BY p.id;`));
    same('có 2 sản phẩm BASE để thử', goods.length, 2);
    const [A, B] = goods;
    await rows(`UPDATE dbo.products SET price = 200000, sale_price = 150000, stock = 1000 WHERE id = ${A.id};
      UPDATE dbo.products SET price = 100000, sale_price = NULL, stock = 1000 WHERE id = ${B.id};
      UPDATE dbo.product_variants SET stock = 1000 WHERE id IN (${A.vid}, ${B.vid});`);
    const byA = (a, b) => [a, b].filter(Boolean).sort((x, y) => x[0] - y[0]);

    const SID = (await rows(`INSERT INTO dbo.flash_sales (created_by) OUTPUT INSERTED.id VALUES (1);`))[0].id;
    const VID = (await rows(`INSERT INTO dbo.flash_sale_versions (flash_sale_id, version_no, name, duration_min, valid_from, created_by)
      OUTPUT INSERTED.id VALUES (${SID}, 1, N'Vòng thử', ${D}, '2026-01-01T00:00:00', 1);`))[0].id;
    await rows(`INSERT INTO dbo.flash_sale_items (version_id, product_id, flash_price) VALUES (${VID}, ${A.id}, ${FLASH});`);
    const versionRow = async () => (await rows(`SELECT id, flash_sale_id, valid_from, valid_until, duration_min
      FROM dbo.flash_sale_versions WHERE id = ${VID};`))[0];
    const place = async minutesAgo => {
      await rows(`UPDATE dbo.flash_sale_versions SET valid_from = DATEADD(MINUTE, -${minutesAgo},
        DATEADD(MINUTE, DATEDIFF(MINUTE, 0, SYSUTCDATETIME()), 0)) WHERE id = ${VID};`);
      const v = await versionRow();
      same(`lùi valid_from ${minutesAgo} phút: vẫn tròn phút (CHECK)`, v.valid_from.getTime() % MIN, 0);
      return v;
    };
    const steady = async () => { while ((await sqlNowMs()) % MIN > 45000) await wait(500); };
    const fillCart = async (uid, a, b) => {
      for (const [g, q] of [[A, a], [B, b]]) {
        if (q) assert.equal((await call(uid, 'POST', '/cart', { product_id: g.id, quantity: q })).status, 200);
      }
    };
    const order = (uid, extra = {}) => call(uid, 'POST', '/orders', { ...shipping, paymentMethod: 'cod', ...extra });
    const lines = async orderId => (await rows(`SELECT product_id, unit_price, quantity, flash_sale_id FROM dbo.order_items
      WHERE order_id = ${orderId} ORDER BY product_id;`)).map(r => [r.product_id, Number(r.unit_price), r.flash_sale_id]);
    const auditOrder = async orderId => JSON.parse((await rows(`SELECT after_json FROM dbo.audit_logs
      WHERE action = 'ORDER_PLACE' AND entity_id = '${orderId}';`))[0].after_json).order;
    const cartOf = async uid => rows(`SELECT product_id, variant_id, quantity FROM dbo.cart_items WHERE user_id = ${uid};`);
    const mint = async (uid, v, raMs, iatMs) => ph.issue({ uid, saleId: v.flash_sale_id, versionId: v.id, roundAt: new Date(raMs),
      issuedAt: new Date(iatMs), cartLines: await cartOf(uid) }, process.env.FLASH_HOLD_SECRET);
    const reasonOf = async (uid, token) => ph.verify(token, { uid, now: new Date(await sqlNowMs()), cartLines: await cartOf(uid),
      version: await versionRow() }, process.env.FLASH_HOLD_SECRET);
    const validate = (uid, token) => call(uid, 'POST', '/vouchers/validate', { code: 'GIAMGIALANDAU', subtotal: 1, discount: 999999,
      ...(token ? { priceHoldToken: token } : {}) });
    const sameAsOrder = async (name, uid, token, expected) => {
      const v = await validate(uid, token);
      assert.equal(v.status, 200, JSON.stringify(v.body));
      const o = await order(uid, { voucherCode: 'GIAMGIALANDAU', ...(token ? { priceHoldToken: token } : {}), expectedSubtotal: v.body.subtotal });
      same(name + ': voucher subtotal = ' + expected + ', khớp subtotal + giảm giá của đơn đặt ngay sau',
        [v.body.valid, v.body.subtotal, o.status, o.body.order.subtotal, Number(o.body.order.discount_amount)],
        [true, expected, 201, expected, v.body.discountAmount]);
    };

    await place(5);
    const c1 = await mkCustomer();
    await fillCart(c1, 1, 1);
    const o1 = await order(c1);
    same('trong vòng: đơn 201', o1.status, 201);
    same('trong vòng: dòng A giá flash + flash_sale_id = id chương trình, dòng B giá thường', await lines(o1.body.order.id),
      byA([A.id, FLASH, SID], [B.id, 100000, null]));
    const a1 = await auditOrder(o1.body.order.id);
    same('trong vòng: ORDER_PLACE thêm flash_sale_id + flash_items', [a1.flash_sale_id, a1.flash_items, a1.items_count], [SID, 1, 2]);
    const c9 = await mkCustomer();
    await fillCart(c9, 1, 1);
    await sameAsOrder('voucher trong vòng (không vé)', c9, null, FLASH + 100000);

    const c2 = await mkCustomer(), c3 = await mkCustomer(), c4 = await mkCustomer(), c5 = await mkCustomer();
    const c10 = await mkCustomer(), c11 = await mkCustomer();
    await fillCart(c2, 2, 1); await fillCart(c3, 1, 0); await fillCart(c4, 1, 0); await fillCart(c5, 1, 0);
    await fillCart(c10, 1, 1); await fillCart(c11, 1, 1);
    await steady();
    const vEnd = await place(D - 1);
    const roundEnds = vEnd.valid_from.getTime() + D * MIN;
    const hold = await call(c2, 'POST', '/checkout/price-hold');
    check('price-hold trong vòng: có vé, hold_until = hết vòng + 10 phút, subtotal theo giá flash', hold.status === 200
      && typeof hold.body.token === 'string' && hold.body.hold_until === new Date(roundEnds + ph.HOLD_MS).toISOString()
      && hold.body.subtotal === FLASH * 2 + 100000);
    const payload = JSON.parse(Buffer.from(hold.body.token.split('.')[0], 'base64url').toString());
    same('vé v2 gắn đúng chương trình, phiên bản, vòng', [payload.v, payload.uid, payload.sid, payload.vid, payload.ra],
      [2, c2, SID, VID, vEnd.valid_from.getTime()]);
    const hold3 = await call(c3, 'POST', '/checkout/price-hold');
    const hold10 = await call(c10, 'POST', '/checkout/price-hold');
    check('price-hold khách 3 + khách 10: có vé', typeof hold3.body.token === 'string' && typeof hold10.body.token === 'string');
    check('cả 3 vé lấy TRƯỚC hết vòng (giờ SQL)', (await sqlNowMs()) < roundEnds);

    while ((await sqlNowMs()) <= roundEnds + 50) await wait(200);
    const o4 = await order(c4);
    same('hết vòng, không vé: đơn giá thường, flash_sale_id NULL', [o4.status, await lines(o4.body.order.id)], [201, [[A.id, 150000, null]]]);
    same('hết vòng, không vé: ORDER_PLACE đúng 4 trường', Object.keys(await auditOrder(o4.body.order.id)),
      ['order_code', 'total_amount', 'payment_method', 'items_count']);
    const o2 = await order(c2, { priceHoldToken: hold.body.token, expectedSubtotal: hold.body.subtotal });
    same('vé lấy trong vòng -> sau hết vòng vẫn giá flash (đọc lại từ phiên bản)', [o2.status, await lines(o2.body.order.id)],
      [201, byA([A.id, FLASH, SID], [B.id, 100000, null])]);
    same('vé của người khác (sai uid, cùng giỏ): lib báo UID_MISMATCH', (await reasonOf(c5, hold3.body.token)).reason, 'UID_MISMATCH');
    const o5 = await order(c5, { priceHoldToken: hold3.body.token });
    same('vé của người khác -> giá thường', await lines(o5.body.order.id), [[A.id, 150000, null]]);
    assert.equal((await call(c3, 'POST', '/cart', { product_id: A.id, quantity: 2 })).status, 200);
    same('giỏ đổi: lib báo CART_CHANGED', (await reasonOf(c3, hold3.body.token)).reason, 'CART_CHANGED');
    const o3 = await order(c3, { priceHoldToken: hold3.body.token });
    same('giỏ đổi số lượng sau khi lấy vé -> giá thường', await lines(o3.body.order.id), [[A.id, 150000, null]]);
    await sameAsOrder('voucher có vé sau hết vòng', c10, hold10.body.token, FLASH + 100000);
    await sameAsOrder('voucher không vé sau hết vòng', c11, null, 150000 + 100000);

    const c6 = await mkCustomer();
    await fillCart(c6, 1, 0);
    const v20 = await place(20);
    const from20 = v20.valid_from.getTime();
    const good = await mint(c6, v20, from20, from20 + 5 * MIN);
    same('lùi valid_from 20 phút: vé ký đúng vòng vừa hết (5 phút trước) hợp lệ', (await reasonOf(c6, good)).ok, true);
    const o6 = await order(c6, { priceHoldToken: good });
    same('vé hợp lệ (vòng đã hết < 10 phút) -> giá flash', await lines(o6.body.order.id), [[A.id, FLASH, SID]]);

    const c7 = await mkCustomer();
    await fillCart(c7, 1, 0);
    const v30 = await place(30);
    const from30 = v30.valid_from.getTime();
    const expired = await mint(c7, v30, from30, from30 + MIN);
    same('lùi valid_from 30 phút: vé quá hết vòng + 10 phút -> lib báo EXPIRED', (await reasonOf(c7, expired)).reason, 'EXPIRED');
    const o7 = await order(c7, { priceHoldToken: expired });
    same('vé quá 10 phút -> giá thường', await lines(o7.body.order.id), [[A.id, 150000, null]]);

    const wrongRound = [];
    const vW = await place(20);
    const fromW = vW.valid_from.getTime();
    for (const [name, ra, reason] of [['ra lệch neo 1 phút', fromW + MIN, 'ROUND_MISMATCH'],
      ['ra trước valid_from 1 chu kỳ', fromW - (D + 60) * MIN, 'ROUND_MISMATCH']]) {
      const c = await mkCustomer();
      await fillCart(c, 1, 0);
      const t = await mint(c, vW, ra, ra + MIN);
      same('sai vòng (' + name + '): lib báo ' + reason, (await reasonOf(c, t)).reason, reason);
      const o = await order(c, { priceHoldToken: t });
      wrongRound.push(await lines(o.body.order.id));
    }
    same('sai vòng -> giá thường', wrongRound, [[[A.id, 150000, null]], [[A.id, 150000, null]]]);

    await place(5);
    const c8 = await mkCustomer();
    await fillCart(c8, 1, 1);
    const snapshot = async () => (await rows(`SELECT (SELECT last_code FROM dbo.order_code_counter WHERE id = 1) AS code,
      (SELECT COUNT(*) FROM dbo.orders) AS orders, (SELECT COUNT(*) FROM dbo.order_items) AS items,
      (SELECT COUNT(*) FROM dbo.audit_logs) AS audit,
      (SELECT SUM(stock) FROM dbo.product_variants WHERE id IN (${A.vid}, ${B.vid})) AS stock,
      (SELECT COUNT(*) FROM dbo.inventory_movements) AS moves,
      (SELECT COUNT(*) FROM dbo.cart_items WHERE user_id = ${c8}) AS cart;`))[0];
    const before = await snapshot();
    const pc = await order(c8, { expectedSubtotal: 1 });
    same('PRICE_CHANGED: 409 kèm subtotal + items giá server (giá flash trong vòng)', [pc.status, pc.body.error, pc.body.subtotal,
      pc.body.items.map(i => [i.product_id, i.quantity, i.unit_price, i.line_total, i.flash && i.flash.sale_id])],
    [409, 'PRICE_CHANGED', FLASH + 100000, byA([A.id, 1, FLASH, FLASH, SID], [B.id, 1, 100000, 100000, null])]);
    same('PRICE_CHANGED: DB không đổi (mã đơn, đơn, dòng đơn, audit, kho, sổ kho, giỏ)', await snapshot(), before);
    const okc = await order(c8, { expectedSubtotal: FLASH + 100000 });
    same('gửi lại đúng subtotal -> 201, mã đơn tăng đúng 1', [okc.status, okc.body.order.order_code], [201, before.code + 1]);

    console.error = savedError;
    same('không có lỗi server nào', serverErrors, []);
    console.log(`\nOK: ${checks} kiểm tra đều đạt trên SQL Server thật (${dbName}).`);
  } finally {
    if (server) await new Promise(resolve => server.close(resolve));
    try { if (pool && pool.connected) await pool.close(); } catch (_) { }
    if (created) {
      try {
        adminSql(`ALTER DATABASE ${quoted} SET SINGLE_USER WITH ROLLBACK IMMEDIATE; DROP DATABASE ${quoted};`);
        console.log('Dropped disposable database:', dbName);
      } catch (e) { console.log('Không xoá được DB tạm, xoá tay:', dbName, e.message); }
    }
  }
}

main().catch(error => { console.log('FAIL:', error.message); if (serverErrors.length) console.log(serverErrors.join('\n')); process.exitCode = 1; });
