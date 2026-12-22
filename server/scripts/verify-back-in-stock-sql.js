'use strict';
const path = require('node:path');
const util = require('node:util');
require('dotenv').config({ path: path.join(__dirname, '..', '.env'), quiet: true });
const assert = require('node:assert/strict');

const dbName = process.env.DB_NAME;
if (!dbName || dbName.trim().toLowerCase() === 'breezeshopdb') throw Error('Unsafe database: đặt DB_NAME trỏ DB sao chép, không phải BreezeShopDB');
const { getPool, sql, config } = require('../db');
if (config.database !== dbName) throw Error('db.js không nhận DB_NAME');

const PREFIX = 'verify-back-in-stock-' + process.pid + '-' + Date.now() + '-';
const NOTIFY_MARK = 'FROM dbo.wishlists w';
const serverErrors = [];
const published = [];
let pool, server, base, unsubscribe, checks = 0, auditBefore = null, bisBefore = null;

function same(label, actual, expected) { assert.deepEqual(actual, expected, label); checks++; console.log('PASS: ' + label); }
function check(label, value) { same(label, !!value, true); }
const rows = async text => (await pool.request().query(text)).recordset;
const scalar = async text => { const r = await rows(text); return r.length ? Object.values(r[0])[0] : null; };
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
const take = () => published.splice(0).map(n => n.userId).sort((a, b) => a - b);

async function call(who, method, url, body) {
  const response = await fetch(base + '/api/' + url, {
    method,
    headers: { 'x-test-user': String(who), ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
    signal: AbortSignal.timeout(30000),
  });
  const text = await response.text();
  let parsed = null;
  try { parsed = JSON.parse(text); } catch (_) { parsed = text; }
  return { status: response.status, body: parsed };
}
async function ok(label, promise, status = 200) {
  const r = await promise;
  if (r.status !== status) console.log(label, '->', r.status, JSON.stringify(r.body));
  same(label, r.status, status);
  return r.body;
}

async function mkUser(name, role = 'customer') {
  return (await pool.request().input('uid', sql.VarChar(128), PREFIX + name).input('name', sql.NVarChar(150), 'verify back in stock ' + name)
    .input('role', sql.VarChar(20), role)
    .query('INSERT INTO dbo.users (firebase_uid, email, display_name, role) OUTPUT INSERTED.id VALUES (@uid, NULL, @name, @role);')).recordset[0].id;
}
async function mkProduct(tag, categoryId, stock = 0) {
  const id = (await pool.request().input('slug', sql.VarChar(160), PREFIX + tag).input('cat', sql.Int, categoryId).input('stock', sql.Int, stock)
    .query(`INSERT INTO dbo.products (slug, name_vi, price, category_id, stock) OUTPUT INSERTED.id
      VALUES (@slug, N'verify back in stock ${tag}', 100000, @cat, @stock);`)).recordset[0].id;
  const baseId = (await pool.request().input('pid', sql.Int, id).input('stock', sql.Int, stock)
    .query(`INSERT INTO dbo.product_variants (product_id, sku, is_base, stock) OUTPUT INSERTED.id
      VALUES (@pid, CONCAT('VERIFY-BIS-', @pid), 1, @stock);`)).recordset[0].id;
  await pool.request().input('pid', sql.Int, id).input('vid', sql.Int, baseId).input('stock', sql.Int, stock)
    .query(`INSERT INTO dbo.inventory_movements (product_id, variant_id, movement_type, quantity_delta, stock_before, stock_after)
      VALUES (@pid, @vid, 'PRODUCT_CREATE', @stock, 0, @stock);`);
  return { id, base: baseId };
}
const variantsOf = async pid => rows(`SELECT id, size, color, stock, is_active, is_base FROM dbo.product_variants
  WHERE product_id = ${pid} ORDER BY id;`);
const findVariant = async (pid, size, color = null) => (await variantsOf(pid)).find(v => !v.is_base && v.size === size && v.color === color);
const stockOf = async vid => scalar(`SELECT stock FROM dbo.product_variants WHERE id = ${vid};`);
const productStock = async pid => scalar(`SELECT stock FROM dbo.products WHERE id = ${pid};`);
const ledger = async pid => scalar(`SELECT COUNT(*) AS n FROM dbo.inventory_movements WHERE product_id = ${pid};`);
const bis = async vid => (await rows(`SELECT user_id, data FROM dbo.notifications WHERE type = 'back_in_stock' AND ref_id = ${vid}
  ORDER BY user_id, id;`)).map(r => [r.user_id, JSON.parse(r.data)]);
const bisUsers = async vid => (await bis(vid)).map(r => r[0]);
const allBis = () => scalar("SELECT COUNT(*) AS n FROM dbo.notifications WHERE type = 'back_in_stock';");

let supplierId, adminId;
async function mkReceipt(items) {
  const id = (await pool.request().input('sid', sql.Int, supplierId).input('uid', sql.Int, adminId).input('note', sql.NVarChar(500), PREFIX)
    .query(`INSERT INTO dbo.purchase_receipts (supplier_id, status, note, created_by, submitted_by, submitted_at, approved_by, approved_at)
      OUTPUT INSERTED.id
      VALUES (@sid, 'approved', @note, @uid, @uid, SYSUTCDATETIME(), @uid, SYSUTCDATETIME());`)).recordset[0].id;
  for (const item of items) {
    await pool.request().input('rid', sql.Int, id).input('vid', sql.Int, item.vid).input('qty', sql.Int, item.qty)
      .query(`INSERT INTO dbo.purchase_receipt_items (receipt_id, product_id, variant_id, quantity, unit_cost, name_snapshot, sku_snapshot,
          size_snapshot, color_snapshot)
        SELECT @rid, v.product_id, v.id, @qty, 1000, N'verify back in stock', v.sku, v.size, v.color
        FROM dbo.product_variants v WHERE v.id = @vid;`);
  }
  return id;
}
const receive = rid => call(adminId, 'POST', `admin/receipts/${rid}/receive`);
const receiptStatus = rid => scalar(`SELECT status FROM dbo.purchase_receipts WHERE id = ${rid};`);

let codes = [];
async function freeCodes(count) {
  const used = new Set((await rows('SELECT order_code FROM dbo.orders WHERE order_code IS NOT NULL;')).map(r => r.order_code));
  const found = [];
  for (let code = 1100; code >= 1001 && found.length < count; code--) if (!used.has(code)) found.push(code);
  if (found.length < count) throw Error('Không đủ order_code trống trong 1001-1100');
  return found;
}
async function mkOrder(userId, vid) {
  const code = codes.shift();
  const id = (await pool.request().input('user', sql.Int, userId).input('code', sql.Int, code).input('tag', sql.NVarChar(200), PREFIX + code)
    .query(`INSERT INTO dbo.orders (user_id, status, total_amount, shipping_name, shipping_phone, shipping_address, shipping_version,
        shipping_ward, shipping_district, shipping_city, shipping_method, shipping_fee, order_code, shipping_provider, shipping_service,
        shipping_eta, shipping_tracking_code, shipping_status)
      OUTPUT INSERTED.id
      VALUES (@user, 'pending', 100000, @tag, '0900000000', N'1 Test', 2, N'P1', N'Q1', N'HCM', 'GHN_STANDARD', 20000, @code, N'GHN',
        N'Giao tiêu chuẩn', N'2-4 ngày', CONCAT('GHN-BIS-', @code), 'pending_pickup');`)).recordset[0].id;
  await pool.request().input('order', sql.Int, id).input('vid', sql.Int, vid)
    .query(`INSERT INTO dbo.order_items (order_id, product_id, product_name, unit_price, quantity, line_total, variant_id, size_snapshot, color_snapshot)
      SELECT @order, v.product_id, N'verify back in stock', 80000, 1, 80000, v.id, v.size, v.color FROM dbo.product_variants v WHERE v.id = @vid;`);
  return id;
}

async function withLockedProduct(pid, work) {
  const blocker = new sql.Transaction(pool);
  await blocker.begin();
  await new sql.Request(blocker).input('pid', sql.Int, pid).query('SELECT id FROM dbo.products WITH (UPDLOCK, HOLDLOCK) WHERE id = @pid;');
  const pending = work();
  await sleep(400);
  await blocker.commit();
  return Promise.all(pending);
}

function failNotifications() {
  const original = sql.Request.prototype.query;
  sql.Request.prototype.query = function (text, ...rest) {
    if (typeof text === 'string' && text.includes('INSERT INTO dbo.notifications') && text.includes(NOTIFY_MARK)) {
      return Promise.reject(new Error('back in stock insert failed'));
    }
    return original.call(this, text, ...rest);
  };
  return () => { sql.Request.prototype.query = original; };
}

async function cleanup() {
  if (!pool) return null;
  await pool.request().query(`
    DECLARE @users TABLE (id INT PRIMARY KEY);
    INSERT INTO @users SELECT id FROM dbo.users WHERE firebase_uid LIKE '${PREFIX}%';
    DECLARE @products TABLE (id INT PRIMARY KEY);
    INSERT INTO @products SELECT id FROM dbo.products WHERE slug LIKE '${PREFIX}%';
    DECLARE @orders TABLE (id INT PRIMARY KEY);
    INSERT INTO @orders SELECT id FROM dbo.orders WHERE shipping_name LIKE '${PREFIX}%';
    DECLARE @receipts TABLE (id INT PRIMARY KEY);
    INSERT INTO @receipts SELECT id FROM dbo.purchase_receipts WHERE note = '${PREFIX}';
    DELETE FROM dbo.notifications WHERE user_id IN (SELECT id FROM @users)
      OR (type = 'back_in_stock' AND ref_id IN (SELECT v.id FROM dbo.product_variants v WHERE v.product_id IN (SELECT id FROM @products)))
      OR (type IN ('order_status', 'order_shipping') AND ref_id IN (SELECT id FROM @orders));
    DELETE FROM dbo.wishlists WHERE user_id IN (SELECT id FROM @users) OR product_id IN (SELECT id FROM @products);
    DELETE FROM dbo.inventory_movements WHERE product_id IN (SELECT id FROM @products) OR order_id IN (SELECT id FROM @orders)
      OR receipt_id IN (SELECT id FROM @receipts);
    DELETE FROM dbo.order_items WHERE order_id IN (SELECT id FROM @orders);
    DELETE FROM dbo.payment_transactions WHERE order_id IN (SELECT id FROM @orders);
    DELETE FROM dbo.orders WHERE id IN (SELECT id FROM @orders);
    DELETE FROM dbo.purchase_receipt_items WHERE receipt_id IN (SELECT id FROM @receipts);
    DELETE FROM dbo.purchase_receipts WHERE id IN (SELECT id FROM @receipts);
    DELETE FROM dbo.suppliers WHERE name = '${PREFIX}';
    DELETE FROM dbo.product_color_images WHERE color_id IN (SELECT id FROM dbo.product_colors WHERE product_id IN (SELECT id FROM @products));
    DELETE FROM dbo.product_variants WHERE product_id IN (SELECT id FROM @products);
    DELETE FROM dbo.product_colors WHERE product_id IN (SELECT id FROM @products);
    DELETE FROM dbo.products WHERE id IN (SELECT id FROM @products);
    DELETE FROM dbo.users WHERE id IN (SELECT id FROM @users);`);
  return (await rows(`SELECT
    (SELECT COUNT(*) FROM dbo.users WHERE firebase_uid LIKE '${PREFIX}%') AS users,
    (SELECT COUNT(*) FROM dbo.products WHERE slug LIKE '${PREFIX}%') AS products,
    (SELECT COUNT(*) FROM dbo.orders WHERE shipping_name LIKE '${PREFIX}%') AS orders,
    (SELECT COUNT(*) FROM dbo.purchase_receipts WHERE note = '${PREFIX}') AS receipts,
    (SELECT COUNT(*) FROM dbo.suppliers WHERE name = '${PREFIX}') AS suppliers,
    (SELECT COUNT(*) FROM dbo.notifications WHERE type = 'back_in_stock') AS back_in_stock;`))[0];
}

async function main() {
  const savedError = console.error;
  try {
    pool = await getPool();
    const current = await scalar('SELECT DB_NAME() AS d;');
    console.log('DB_NAME() = ' + current);
    if (current !== dbName) throw Error('Sai DB, dừng: ' + current);
    for (const table of ['wishlists', 'notifications', 'purchase_receipts', 'audit_logs']) {
      if (!(await scalar(`SELECT OBJECT_ID('dbo.${table}', 'U') AS id;`))) throw Error('Thiếu dbo.' + table + ' trên ' + current);
    }
    const apparelCat = await scalar("SELECT id FROM dbo.categories WHERE slug = 'sanpham-ao';");
    const plainCat = await scalar("SELECT TOP (1) id FROM dbo.categories WHERE slug NOT IN ('sanpham-ao', 'sanpham-quan', 'sanpham-giay') ORDER BY id;");
    if (apparelCat === null || plainCat === null) throw Error('Thiếu danh mục sanpham-ao hoặc danh mục không có size');
    auditBefore = await scalar('SELECT COUNT(*) AS n FROM dbo.audit_logs;');
    bisBefore = await allBis();

    require.cache[require.resolve('../middleware/auth')] = { exports: {
      async verifyFirebaseToken(req, res, next) {
        const id = Number(req.headers['x-test-user']);
        if (!id) return res.status(401).json({ status: 'error' });
        req.user = (await pool.request().input('id', sql.Int, id)
          .query('SELECT id, email, role, display_name, firebase_uid, IsBlacklisted AS is_blacklisted FROM dbo.users WHERE id = @id;')).recordset[0];
        if (!req.user) return res.status(401).json({ status: 'error' });
        req.user.is_blacklisted = !!req.user.is_blacklisted;
        next();
      },
      adminEmailSet: () => new Set(),
    } };
    console.error = (...a) => { serverErrors.push(util.format(...a)); };
    const express = require('express');
    const app = express();
    app.use(express.json());
    app.use('/api/wishlist', require('../routes/wishlist'));
    app.use('/api/orders', require('../routes/orders'));
    app.use('/api/admin', require('../routes/admin'));
    server = app.listen(0, '127.0.0.1');
    await new Promise(resolve => server.once('listening', resolve));
    base = 'http://127.0.0.1:' + server.address().port;
    unsubscribe = require('../lib/notification-events').hub.subscribe(n => published.push(n));

    const A = await mkUser('a'), B = await mkUser('b'), C = await mkUser('c'), D = await mkUser('d'), E = await mkUser('e');
    const S = await mkUser('staff', 'staff');
    adminId = await mkUser('admin', 'admin');
    supplierId = (await pool.request().input('code', sql.VarChar(20), 'BIS' + Date.now().toString(36).toUpperCase())
      .input('name', sql.NVarChar(200), PREFIX)
      .query('INSERT INTO dbo.suppliers (code, name) OUTPUT INSERTED.id VALUES (@code, @name);')).recordset[0].id;
    codes = await freeCodes(8);
    console.log(`Khách test: A ${A}, B ${B}, C ${C}, D ${D}, E ${E}; staff ${S}; admin ${adminId}`);
    const like = (who, vid) => ok(`khách ${who} thả tim biến thể ${vid}`, call(who, 'PUT', 'wishlist/' + vid));

    const plain = await mkProduct('plain', plainCat);
    await like(A, plain.base); await like(B, plain.base);
    take();
    const r1 = await mkReceipt([{ vid: plain.base, qty: 5 }]);
    await ok('nhận phiếu 0 -> 5', receive(r1));
    same('nhận phiếu 0 -> 5: A và B mỗi người 1 thông báo, data đúng 3 trường', await bis(plain.base),
      [[A, { productId: plain.id, size: null, color: null }], [B, { productId: plain.id, size: null, color: null }]]);
    same('nhận phiếu 0 -> 5: publish sau commit mỗi khách đúng 1 lần', take(), [A, B]);
    const r2 = await mkReceipt([{ vid: plain.base, qty: 3 }]);
    await ok('nhận phiếu khi đang còn hàng (5 -> 8)', receive(r2));
    same('đang còn hàng: không thêm thông báo, không publish', [await bisUsers(plain.base), await stockOf(plain.base), take()], [[A, B], 8, []]);

    for (const mode of ['customer', 'admin-cancel', 'admin-delete']) {
      const p = await mkProduct('order-' + mode, plainCat);
      await like(C, p.base);
      const order = await mkOrder(A, p.base);
      take();
      if (mode === 'customer') await ok('khách huỷ đơn', call(A, 'POST', `orders/${order}/cancel`, { reason: 'wrong_item' }));
      if (mode === 'admin-cancel') await ok('admin huỷ đơn', call(adminId, 'PUT', `admin/orders/${order}/status`, { status: 'cancelled' }));
      if (mode === 'admin-delete') await ok('admin xoá đơn chưa rời kho', call(adminId, 'DELETE', `admin/orders/${order}`));
      same(mode + ': tồn 0 -> 1 và khách đang thả tim nhận 1 thông báo', [await stockOf(p.base), await bisUsers(p.base)], [1, [C]]);
      check(mode + ': khách thả tim được publish', take().includes(C));
    }

    const chain = await mkProduct('chain', plainCat);
    await like(D, chain.base);
    const chainOrder = await mkOrder(A, chain.base);
    await ok('huỷ đơn kéo tồn 0 -> 1', call(A, 'POST', `orders/${chainOrder}/cancel`, { reason: 'no_longer_needed' }));
    await ok('rồi nhận phiếu 1 -> 11', receive(await mkReceipt([{ vid: chain.base, qty: 10 }])));
    same('huỷ đơn 0 -> 1 rồi nhận phiếu 1 -> 11: tổng cộng 1 thông báo', [await stockOf(chain.base), await bisUsers(chain.base)], [11, [D]]);

    const adjusted = await mkProduct('base-stock', plainCat);
    await like(A, adjusted.base);
    await ok('admin sửa tồn BASE 0 -> 4', call(adminId, 'PUT', `admin/products/${adjusted.id}`, { stock: 4, stock_reason: 'Kiểm kê' }));
    await ok('admin sửa tồn BASE 4 -> 9', call(adminId, 'PUT', `admin/products/${adjusted.id}`, { stock: 9, stock_reason: 'Kiểm kê' }));
    same('admin sửa tồn BASE: chỉ lần 0 -> 4 báo', await bis(adjusted.base), [[A, { productId: adjusted.id, size: null, color: null }]]);
    await ok('admin chỉ sửa tên, không đụng tồn', call(adminId, 'PUT', `admin/products/${adjusted.id}`, { name_vi: 'verify back in stock đổi tên' }));
    same('sửa tên: không thêm thông báo', (await bis(adjusted.base)).length, 1);

    const sized = await mkProduct('sized', apparelCat, 5);
    await ok('cấu hình size M, L', call(adminId, 'POST', `admin/products/${sized.id}/sizes`, { sizes: ['M', 'L'] }));
    const sizedM = await findVariant(sized.id, 'M'), sizedL = await findVariant(sized.id, 'L');
    await like(A, sizedM.id); await like(B, sizedL.id);
    await ok('admin sửa tồn size M 0 -> 3', call(adminId, 'PUT', `admin/products/${sized.id}/sizes/${sizedM.id}`,
      { stock: 3, expected_stock: 0, reason: 'Kiểm kê' }));
    same('sửa tồn size M: A (thả tim M) nhận, B (thả tim L) không', [await bis(sizedM.id), await bisUsers(sizedL.id)],
      [[[A, { productId: sized.id, size: 'M', color: null }]], []]);
    await ok('phân bổ BASE -> size L 2 cái', call(adminId, 'POST', `admin/products/${sized.id}/size-allocation`,
      { allocations: [{ variant_id: sizedL.id, quantity: 2 }] }));
    same('phân bổ size: B nhận thông báo size L', await bis(sizedL.id), [[B, { productId: sized.id, size: 'L', color: null }]]);
    same('phân bổ size: BASE đã có size không bao giờ được báo', await bisUsers(sized.base), []);

    const colored = await mkProduct('colored', apparelCat, 9);
    await ok('cấu hình size M cho sản phẩm có màu', call(adminId, 'POST', `admin/products/${colored.id}/sizes`, { sizes: ['M'] }));
    const coloredM = await findVariant(colored.id, 'M');
    await ok('phân bổ BASE -> size M 9 cái', call(adminId, 'POST', `admin/products/${colored.id}/size-allocation`,
      { allocations: [{ variant_id: coloredM.id, quantity: 9 }] }));
    const colors = {};
    for (const label of ['Đỏ', 'Xanh', 'Đen']) {
      const body = await ok('tạo màu ' + label, call(adminId, 'POST', `admin/products/${colored.id}/colors`, { label }));
      colors[label] = body.colors.find(c => c.label === label).id;
    }
    const red = await findVariant(colored.id, 'M', 'do'), blue = await findVariant(colored.id, 'M', 'xanh'), black = await findVariant(colored.id, 'M', 'den');
    await like(A, red.id); await like(B, blue.id); await like(D, black.id);
    take();
    await ok('phân bổ size M -> M Đỏ 2 cái', call(adminId, 'POST', `admin/products/${colored.id}/color-allocation`, { allocations: [
      { source_variant_id: coloredM.id, target_variant_id: red.id, quantity: 2, expected_source_stock: 9, expected_target_stock: 0 }] }));
    same('phân bổ màu: A nhận thông báo kèm nhãn màu', await bis(red.id), [[A, { productId: colored.id, size: 'M', color: 'Đỏ' }]]);
    same('phân bổ màu: publish đúng A', take(), [A]);
    await ok('admin sửa tồn M Xanh 0 -> 4', call(adminId, 'PUT', `admin/products/${colored.id}/color-variants/${blue.id}`,
      { stock: 4, expected_stock: 0, reason: 'Kiểm kê' }));
    same('sửa tồn màu: B nhận thông báo M Xanh', await bis(blue.id), [[B, { productId: colored.id, size: 'M', color: 'Xanh' }]]);

    await ok('tắt màu Đen', call(adminId, 'PUT', `admin/products/${colored.id}/colors/${colors['Đen']}`, { is_active: false }));
    await ok('nhận phiếu M Đen khi màu đang tắt', receive(await mkReceipt([{ vid: black.id, qty: 2 }])));
    same('màu đang tắt: có tồn nhưng không báo', [await stockOf(black.id), await bisUsers(black.id)], [2, []]);
    await ok('bật lại màu Đen', call(adminId, 'PUT', `admin/products/${colored.id}/colors/${colors['Đen']}`, { is_active: true }));
    same('bật lại màu khi còn hàng: D nhận thông báo', await bis(black.id), [[D, { productId: colored.id, size: 'M', color: 'Đen' }]]);
    await ok('đổi tên màu Đen (không đổi trạng thái)', call(adminId, 'PUT', `admin/products/${colored.id}/colors/${colors['Đen']}`, { label: 'Đen tuyền' }));
    same('đổi tên màu: không báo lại', (await bis(black.id)).length, 1);

    const sizeOff = await mkProduct('size-off', apparelCat);
    await ok('cấu hình size S', call(adminId, 'POST', `admin/products/${sizeOff.id}/sizes`, { sizes: ['S'] }));
    const small = await findVariant(sizeOff.id, 'S');
    await like(E, small.id);
    await ok('tắt size S', call(adminId, 'PUT', `admin/products/${sizeOff.id}/sizes/${small.id}`, { is_active: false }));
    await ok('nhận phiếu size S khi đang tắt', receive(await mkReceipt([{ vid: small.id, qty: 3 }])));
    same('biến thể đang tắt: có tồn nhưng không báo', [await stockOf(small.id), await bisUsers(small.id)], [3, []]);
    await ok('bật lại size S', call(adminId, 'PUT', `admin/products/${sizeOff.id}/sizes/${small.id}`, { is_active: true }));
    same('bật lại biến thể khi còn hàng: E nhận thông báo', await bisUsers(small.id), [E]);

    const productOff = await mkProduct('product-off', plainCat);
    const emptyOff = await mkProduct('product-off-empty', plainCat);
    await like(A, productOff.base); await like(A, emptyOff.base);
    for (const p of [productOff, emptyOff]) await ok('tắt sản phẩm ' + p.id, call(adminId, 'PUT', `admin/products/${p.id}`, { is_active: false }));
    await ok('nhận phiếu khi sản phẩm đang tắt', receive(await mkReceipt([{ vid: productOff.base, qty: 2 }])));
    same('sản phẩm đang tắt: có tồn nhưng không báo', [await stockOf(productOff.base), await bisUsers(productOff.base)], [2, []]);
    for (const p of [productOff, emptyOff]) await ok('bật lại sản phẩm ' + p.id, call(adminId, 'PUT', `admin/products/${p.id}`, { is_active: true }));
    same('bật lại sản phẩm: còn hàng thì báo, hết hàng thì không', [await bisUsers(productOff.base), await bisUsers(emptyOff.base)], [[A], []]);

    await ok('B bỏ tim', call(B, 'DELETE', 'wishlist/' + plain.base));
    await ok('admin đưa tồn về 0', call(adminId, 'PUT', `admin/products/${plain.id}`, { stock: 0, stock_reason: 'Kiểm kê' }));
    same('hết hàng: không báo', (await bis(plain.base)).length, 2);
    await ok('nhận phiếu lần hai 0 -> 2', receive(await mkReceipt([{ vid: plain.base, qty: 2 }])));
    same('hết rồi về lại: A nhận thông báo thứ hai; B đã bỏ tim không nhận; tim của A vẫn còn', [await bisUsers(plain.base),
      await scalar(`SELECT COUNT(*) AS n FROM dbo.wishlists WHERE user_id = ${A} AND variant_id = ${plain.base};`)], [[A, A, B], 1]);

    const crowd = await mkProduct('crowd', apparelCat);
    await ok('cấu hình size M, L', call(adminId, 'POST', `admin/products/${crowd.id}/sizes`, { sizes: ['M', 'L'] }));
    const crowdM = await findVariant(crowd.id, 'M'), crowdL = await findVariant(crowd.id, 'L');
    for (const who of [A, B, C, E]) await like(who, crowdM.id);
    await like(D, crowdL.id);
    await pool.request().query(`UPDATE dbo.users SET IsBlacklisted = 1 WHERE id = ${C};
      UPDATE dbo.users SET role = 'staff' WHERE id = ${E};
      INSERT INTO dbo.wishlists (user_id, product_id, variant_id) VALUES (${S}, ${crowd.id}, ${crowdM.id});`);
    take();
    await ok('nhận phiếu size M', receive(await mkReceipt([{ vid: crowdM.id, qty: 4 }])));
    same('3 khách cùng thả tim M đều nhận (kể cả khách bị blacklist); khách thả tim L, tài khoản staff và khách vừa đổi sang staff không nhận',
      [await bisUsers(crowdM.id), await bisUsers(crowdL.id)], [[A, B, C], []]);
    same('publish mỗi khách đúng 1 lần', take(), [A, B, C]);
    await pool.request().query(`UPDATE dbo.users SET IsBlacklisted = 0 WHERE id = ${C}; UPDATE dbo.users SET role = 'customer' WHERE id = ${E};`);

    const race = await mkProduct('race', plainCat);
    serverErrors.length = 0;
    let raceQty = 0;
    for (let round = 0; round < 6; round++) {
      const rid = await mkReceipt([{ vid: race.base, qty: round + 1 }]);
      raceQty += round + 1;
      const wish = round % 2 === 0 ? 'PUT' : 'DELETE';
      const results = round < 3
        ? await withLockedProduct(race.id, () => [receive(rid), call(B, wish, 'wishlist/' + race.base)])
        : await Promise.all([receive(rid), call(B, wish, 'wishlist/' + race.base)]);
      same(`vòng ${round + 1}: nhận phiếu và ${wish} wishlist cùng sản phẩm chạy song song -> 200 / 200`, results.map(r => r.status), [200, 200]);
    }
    same('nhận phiếu song song wishlist: không deadlock (1205), tồn đúng', [serverErrors.filter(e => /deadlock|1205/i.test(e)), await stockOf(race.base)], [[], raceQty]);
    check('nhận phiếu song song wishlist: tối đa 1 thông báo (chỉ lần 0 -> có hàng)', (await bisUsers(race.base)).length <= 1);

    const twin = await mkProduct('twin', plainCat);
    await like(A, twin.base);
    const twinA = await mkReceipt([{ vid: twin.base, qty: 3 }]), twinB = await mkReceipt([{ vid: twin.base, qty: 4 }]);
    take();
    const twinResults = await withLockedProduct(twin.id, () => [receive(twinA), receive(twinB)]);
    same('2 phiếu cùng sản phẩm nhận song song -> 200 / 200', twinResults.map(r => r.status), [200, 200]);
    same('2 phiếu song song: tồn biến thể + sản phẩm đúng, 2 dòng sổ kho, đúng 1 thông báo, 1 publish',
      [await stockOf(twin.base), await productStock(twin.id),
        await scalar(`SELECT COUNT(*) AS n FROM dbo.inventory_movements WHERE variant_id = ${twin.base} AND movement_type = 'PURCHASE_RECEIPT';`),
        await bisUsers(twin.base), take()], [7, 7, 2, [A], [A]]);

    const broken = await mkProduct('broken', plainCat);
    await like(A, broken.base);
    const brokenReceipt = await mkReceipt([{ vid: broken.base, qty: 5 }]);
    const brokenOrder = await mkOrder(A, broken.base);
    const snapshot = async () => [await stockOf(broken.base), await productStock(broken.id), await ledger(broken.id),
      await receiptStatus(brokenReceipt), await scalar(`SELECT status FROM dbo.orders WHERE id = ${brokenOrder};`), await allBis(),
      await scalar('SELECT COUNT(*) AS n FROM dbo.audit_logs;')];
    const beforeBroken = await snapshot();
    take();
    let restore = failNotifications();
    let brokenReceive, brokenCancel, brokenAdjust;
    try {
      brokenReceive = await receive(brokenReceipt);
      brokenCancel = await call(A, 'POST', `orders/${brokenOrder}/cancel`, { reason: 'wrong_item' });
      brokenAdjust = await call(adminId, 'PUT', `admin/products/${broken.id}`, { stock: 6, stock_reason: 'Kiểm kê' });
    } finally { restore(); }
    same('ghi thông báo lỗi giữa chừng: nhận phiếu / khách huỷ / admin sửa tồn đều 500',
      [brokenReceive.status, brokenCancel.status, brokenAdjust.status], [500, 500, 500]);
    same('lỗi giữa chừng: tồn, sổ kho, trạng thái phiếu, trạng thái đơn, thông báo, audit đều không đổi; không publish',
      [await snapshot(), take()], [beforeBroken, []]);
    await ok('hết lỗi: nhận lại phiếu đó', receive(brokenReceipt));
    same('hết lỗi: phiếu received, A nhận đúng 1 thông báo', [await receiptStatus(brokenReceipt), await bisUsers(broken.base)], ['received', [A]]);

    const auditAdded = (await scalar('SELECT COUNT(*) AS n FROM dbo.audit_logs;')) - auditBefore;
    const final = await cleanup();
    same('dọn dữ liệu test: không còn khách, sản phẩm, đơn, phiếu, NCC test; số thông báo back_in_stock về mức ban đầu', final,
      { users: 0, products: 0, orders: 0, receipts: 0, suppliers: 0, back_in_stock: bisBefore });
    console.log(`audit_logs thêm ${auditAdded} dòng trên ${dbName} (append-only, không xoá được, để nguyên)`);
    console.log(`\nOK: ${checks} kiểm tra đều đạt trên SQL Server thật (${dbName}).`);
  } finally {
    console.error = savedError;
    if (unsubscribe) unsubscribe();
    try { if (server) await new Promise(resolve => server.close(resolve)); } catch (_) { void 0; }
    if (pool) {
      try {
        const left = await cleanup();
        if (left && (left.users || left.products || left.orders || left.receipts || left.suppliers)) {
          console.error('Còn dữ liệu test chưa xoá, xoá tay theo tiền tố ' + PREFIX);
        }
      } catch (e) { console.error('Không dọn được dữ liệu test, xoá tay theo tiền tố ' + PREFIX, e.message); }
      await pool.close();
    }
  }
}

main().catch(error => { console.error('FAIL:', error.stack || error.message); if (serverErrors.length) console.error(serverErrors.join('\n')); process.exitCode = 1; });
