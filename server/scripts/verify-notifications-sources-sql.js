'use strict';
const path = require('node:path');
require('dotenv').config({ path: path.join(__dirname, '..', '.env'), quiet: true });
const assert = require('node:assert/strict');
const express = require('express');

const dbName = process.env.DB_NAME;
if (!dbName || dbName.trim().toLowerCase() === 'breezeshopdb') throw Error('Unsafe database: đặt DB_NAME trỏ DB sao chép, không phải BreezeShopDB');
const db = require('../db');
const { sql, config } = db;
if (config.database !== dbName) throw Error('db.js không nhận DB_NAME');

const PREFIX = 'verify-notifications-sources-' + process.pid + '-' + Date.now() + '-';
const tokens = new Map();
const published = [];
let pool, server, base, unsubscribe, checks = 0, baselineNotifications = null;

function same(label, actual, expected) { assert.deepEqual(actual, expected, label); checks++; console.log('PASS: ' + label); }
function check(label, value) { same(label, !!value, true); }
async function rows(text) { return (await pool.request().query(text)).recordset; }
async function scalar(text) { return Object.values((await rows(text))[0])[0]; }
const take = () => published.splice(0);

async function call(method, url, token, body) {
  const response = await fetch(base + '/api/' + url, {
    method,
    headers: { ...(token ? { Authorization: 'Bearer ' + token } : {}), ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
    signal: AbortSignal.timeout(15000),
  });
  return { status: response.status, body: await response.json() };
}
async function createUser(name, role = 'customer', blacklisted = 0) {
  const uid = PREFIX + name;
  tokens.set(name, uid);
  return scalar(`INSERT INTO dbo.users (firebase_uid, email, display_name, role, IsBlacklisted) OUTPUT INSERTED.id
    VALUES ('${uid}', NULL, N'verify sources ${name}', '${role}', ${blacklisted});`);
}
async function freeCodes(count) {
  const used = new Set((await rows('SELECT order_code FROM dbo.orders WHERE order_code IS NOT NULL;')).map(r => r.order_code));
  const found = [];
  for (let code = 1100; code >= 1001 && found.length < count; code--) if (!used.has(code)) found.push(code);
  if (found.length < count) throw Error('Không đủ order_code trống trong 1001-1100');
  return found;
}
async function createProduct(tag) {
  const slug = PREFIX + tag;
  const productId = (await pool.request().input('slug', sql.VarChar(160), slug).query(`INSERT INTO dbo.products (slug, name_vi, price, category_id, stock)
    OUTPUT INSERTED.id VALUES (@slug, N'verify sources ${tag}', 100000, 1, 5);`)).recordset[0].id;
  await pool.request().input('p', sql.Int, productId).query(`
    INSERT INTO dbo.product_variants (product_id, sku, is_base, stock) VALUES (@p, CONCAT('BASE-', @p), 1, 0);
    INSERT INTO dbo.product_colors (product_id, color_key, label) VALUES (@p, 'black', N'Black');`);
  const variantId = (await pool.request().input('p', sql.Int, productId).query(`INSERT INTO dbo.product_variants (product_id, sku, is_base, size, color, stock)
    OUTPUT INSERTED.id VALUES (@p, CONCAT('BLACK-M-', @p), 0, 'M', 'black', 5);`)).recordset[0].id;
  await pool.request().input('p', sql.Int, productId).input('v', sql.Int, variantId).query(`
    INSERT INTO dbo.inventory_movements (product_id, variant_id, movement_type, quantity_delta, stock_before, stock_after)
    SELECT @p, id, 'PRODUCT_CREATE', 0, 0, 0 FROM dbo.product_variants WHERE product_id = @p AND is_base = 1;
    INSERT INTO dbo.inventory_movements (product_id, variant_id, movement_type, quantity_delta, stock_before, stock_after)
    VALUES (@p, @v, 'PRODUCT_CREATE', 5, 0, 5);`);
  return { productId, variantId, size: 'M', color: 'Black' };
}
async function createOrder({ userId, status, shippingStatus, code, item }) {
  const id = (await pool.request()
    .input('user', sql.Int, userId).input('status', sql.VarChar(20), status).input('shipping', sql.VarChar(30), shippingStatus)
    .input('code', sql.Int, code).input('tag', sql.NVarChar(200), PREFIX + code)
    .query(`INSERT INTO dbo.orders (user_id, status, total_amount, shipping_name, shipping_phone, shipping_address, shipping_version,
        shipping_ward, shipping_district, shipping_city, shipping_method, shipping_fee, order_code, shipping_provider, shipping_service,
        shipping_eta, shipping_tracking_code, shipping_status)
      OUTPUT INSERTED.id
      VALUES (@user, @status, 100000, @tag, '0900000000', N'1 Test', 2, N'P1', N'Q1', N'HCM', 'GHN_STANDARD', 20000, @code, N'GHN',
        N'Giao tiêu chuẩn', N'2-4 ngày', CONCAT('GHN-BR-', @code), @shipping);`)).recordset[0].id;
  if (item) {
    await pool.request().input('order', sql.Int, id).input('product', sql.Int, item.productId).input('variant', sql.Int, item.variantId)
      .input('size', sql.NVarChar(80), item.size).input('color', sql.NVarChar(160), item.color)
      .query(`INSERT INTO dbo.order_items (order_id, product_id, product_name, unit_price, quantity, line_total, variant_id, size_snapshot, color_snapshot)
        VALUES (@order, @product, N'verify sources', 80000, 1, 80000, @variant, @size, @color);`);
  }
  return id;
}
const notices = userId => rows(`SELECT CONVERT(VARCHAR(20), n.id) AS id, n.type, CONVERT(VARCHAR(20), n.ref_id) AS ref_id, n.data, n.read_at
  FROM dbo.notifications n WHERE n.user_id = ${userId} ORDER BY n.id;`);
const brief = list => list.map(row => {
  const data = JSON.parse(row.data);
  return [row.type, row.ref_id, data.orderCode, data.status, data.shippingStatus || null];
});
const forRef = (type, ref) => rows(`SELECT user_id, data FROM dbo.notifications WHERE type = '${type}' AND ref_id = ${ref} ORDER BY user_id;`);
const orderState = id => rows(`SELECT status, shipping_status FROM dbo.orders WHERE id = ${id};`).then(r => r[0]);
const publishedFor = userId => published.filter(n => n.userId === userId).length;
const put = (token, id, status) => call('PUT', `admin/orders/${id}/status`, token, { status });
const patch = (token, id, shippingStatus) => call('PATCH', `admin/orders/${id}/shipping-status`, token, { shipping_status: shippingStatus });

async function cleanup() {
  if (!pool) return null;
  await pool.request().query(`
    DECLARE @users TABLE (id INT PRIMARY KEY);
    INSERT INTO @users SELECT id FROM dbo.users WHERE firebase_uid LIKE '${PREFIX}%';
    DECLARE @reviews TABLE (id INT PRIMARY KEY);
    INSERT INTO @reviews SELECT id FROM dbo.reviews WHERE user_id IN (SELECT id FROM @users);
    DECLARE @orders TABLE (id INT PRIMARY KEY);
    INSERT INTO @orders SELECT id FROM dbo.orders WHERE shipping_name LIKE '${PREFIX}%';
    DELETE FROM dbo.notifications WHERE (type = 'review_new' AND ref_id IN (SELECT id FROM @reviews))
      OR (type IN ('order_status', 'order_shipping') AND ref_id IN (SELECT id FROM @orders))
      OR user_id IN (SELECT id FROM @users);
    DELETE FROM dbo.reviews WHERE id IN (SELECT id FROM @reviews);
    DELETE FROM dbo.order_items WHERE order_id IN (SELECT id FROM @orders);
    DECLARE @products TABLE (id INT PRIMARY KEY);
    INSERT INTO @products SELECT id FROM dbo.products WHERE slug LIKE '${PREFIX}%';
    DELETE FROM dbo.inventory_movements WHERE order_id IN (SELECT id FROM @orders) OR product_id IN (SELECT id FROM @products);
    DELETE FROM dbo.orders WHERE id IN (SELECT id FROM @orders);
    DELETE FROM dbo.product_variants WHERE product_id IN (SELECT id FROM @products);
    DELETE FROM dbo.product_colors WHERE product_id IN (SELECT id FROM @products);
    DELETE FROM dbo.products WHERE id IN (SELECT id FROM @products);
    DELETE FROM dbo.users WHERE id IN (SELECT id FROM @users);`);
  return (await rows(`SELECT
    (SELECT COUNT(*) FROM dbo.users WHERE firebase_uid LIKE '${PREFIX}%') AS users,
    (SELECT COUNT(*) FROM dbo.orders WHERE shipping_name LIKE '${PREFIX}%') AS orders,
    (SELECT COUNT(*) FROM dbo.products WHERE slug LIKE '${PREFIX}%') AS products,
    (SELECT COUNT(*) FROM dbo.reviews r WHERE r.comment LIKE '${PREFIX}%') AS reviews,
    (SELECT COUNT(*) FROM dbo.notifications) AS notifications;`))[0];
}

async function main() {
  try {
    console.log('Database:', dbName);
    pool = await new sql.ConnectionPool(config).connect();
    same('đang nối đúng DB_NAME', await scalar('SELECT DB_NAME() AS db;'), dbName);
    check('có bảng notifications (đã chạy migration 031 trên DB này)', await scalar("SELECT COUNT(*) AS n FROM sys.tables WHERE name = 'notifications';"));
    baselineNotifications = await scalar('SELECT COUNT(*) AS n FROM dbo.notifications;');

    require.cache[require.resolve('../db')].exports = { ...db, getPool: async () => pool };
    require.cache[require.resolve('../firebase')] = { exports: { getAuth: () => ({ verifyIdToken: async (token, revoked) => {
      assert.equal(revoked, true);
      if (!tokens.has(token)) throw Error('Rejected fixture token');
      return { uid: tokens.get(token) };
    } }) } };
    process.env.ADMIN_EMAILS = '';
    const app = express();
    app.use(express.json({ limit: '100kb' }));
    app.use('/api/orders', require('../routes/orders'));
    app.use('/api/products', require('../routes/products'));
    app.use('/api/admin', require('../routes/admin'));
    server = app.listen(0, '127.0.0.1');
    await new Promise(resolve => server.once('listening', resolve));
    base = 'http://127.0.0.1:' + server.address().port;
    unsubscribe = require('../lib/notification-events').hub.subscribe(n => published.push(n));
    const sources = require('../lib/notification-sources');

    const customerA = await createUser('a'), customerB = await createUser('b'), customerS = await createUser('s');
    const adminId = await createUser('admin', 'admin'), staffId = await createUser('staff', 'staff');
    const blockedStaff = await createUser('blocked-staff', 'staff', 1);
    const codes = await freeCodes(12);
    const stocked = await createProduct('x'), stockedSecond = await createProduct('y');
    const pending = (userId, code) => createOrder({ userId, status: 'pending', shippingStatus: 'pending_pickup', code, item: stocked });

    const chain = await pending(customerA, codes[0]);
    const code = String(codes[0]);
    same('chuỗi pending -> confirmed -> processing', [(await put('admin', chain, 'confirmed')).status, (await put('admin', chain, 'processing')).status], [200, 200]);
    same('mỗi lần đổi trạng thái đúng 1 thông báo order_status cho chủ đơn', brief(await notices(customerA)), [
      ['order_status', String(chain), code, 'confirmed', null], ['order_status', String(chain), code, 'processing', null]]);
    for (const target of ['picked_up', 'in_transit', 'out_for_delivery', 'delivered']) {
      same('PATCH vận chuyển ' + target + ' -> 200', (await patch('staff', chain, target)).status, 200);
    }
    same('đơn đi hết chuỗi: processing -> shipping (qua PATCH picked_up) -> completed (qua PATCH delivered)', await orderState(chain), { status: 'completed', shipping_status: 'delivered' });
    same('4 lần PATCH tạo thêm đúng 4 thông báo order_shipping kèm status kéo theo', brief(await notices(customerA)).slice(2), [
      ['order_shipping', String(chain), code, 'shipping', 'picked_up'], ['order_shipping', String(chain), code, 'shipping', 'in_transit'],
      ['order_shipping', String(chain), code, 'shipping', 'out_for_delivery'], ['order_shipping', String(chain), code, 'completed', 'delivered']]);
    same('mỗi thông báo có đúng 1 sự kiện publish sau commit (6 thông báo, 6 publish tới chủ đơn)', publishedFor(customerA), 6);
    take();

    const dragged = await pending(customerA, codes[1]);
    for (const target of ['confirmed', 'processing']) await put('admin', dragged, target);
    const beforeDrag = (await notices(customerA)).length;
    same('PUT processing -> shipping kéo shipping_status theo', [(await put('staff', dragged, 'shipping')).status, await orderState(dragged)],
      [200, { status: 'shipping', shipping_status: 'picked_up' }]);
    same('PUT kéo theo shipping_status vẫn chỉ thêm đúng 1 thông báo (order_status, không có order_shipping)',
      brief((await notices(customerA)).slice(beforeDrag)), [['order_status', String(dragged), String(codes[1]), 'shipping', null]]);
    same('PUT shipping -> completed kéo shipping_status delivered, thêm đúng 1 thông báo', [(await put('admin', dragged, 'completed')).status, await orderState(dragged),
      brief((await notices(customerA)).slice(beforeDrag + 1))], [200, { status: 'completed', shipping_status: 'delivered' },
      [['order_status', String(dragged), String(codes[1]), 'completed', null]]]);
    take();

    const cancelled = await pending(customerA, codes[2]);
    const beforeCancel = (await notices(customerA)).length;
    same('admin huỷ đơn -> 200, đơn cancelled', [(await put('admin', cancelled, 'cancelled')).status, await orderState(cancelled)], [200, { status: 'cancelled', shipping_status: 'cancelled' }]);
    same('admin huỷ đơn tạo đúng 1 thông báo order_status cancelled', brief((await notices(customerA)).slice(beforeCancel)),
      [['order_status', String(cancelled), String(codes[2]), 'cancelled', null]]);
    same('admin huỷ đơn publish đúng 1 lần cho chủ đơn', take().map(n => n.userId), [customerA]);
    const own = await pending(customerA, codes[3]);
    const beforeOwn = await notices(customerA);
    const ownCancel = await call('POST', `orders/${own}/cancel`, 'a', { reason: 'wrong_item' });
    same('khách tự huỷ đơn -> 200', [ownCancel.status, (await orderState(own)).status], [200, 'cancelled']);
    same('khách tự huỷ đơn KHÔNG tạo thông báo nào', [await notices(customerA), take().length], [beforeOwn, 0]);

    const otherOrder = await pending(customerB, codes[4]);
    await put('admin', otherOrder, 'confirmed');
    const snapshotB = await notices(customerB);
    same('khách B có đúng 1 thông báo của đơn của B', brief(snapshotB), [['order_status', String(otherOrder), String(codes[4]), 'confirmed', null]]);

    take();
    const orphan = await createOrder({ userId: null, status: 'pending', shippingStatus: 'pending_pickup', code: codes[5] });
    const totalBefore = await scalar('SELECT COUNT(*) AS n FROM dbo.notifications;');
    same('đơn không có chủ (user_id NULL): đổi trạng thái vẫn 200', (await put('admin', orphan, 'confirmed')).status, 200);
    same('đơn không có chủ: không thêm thông báo nào, không publish', [await scalar('SELECT COUNT(*) AS n FROM dbo.notifications;'), take().length], [totalBefore, 0]);

    const legacyPaid = await createOrder({ userId: customerA, status: 'paid', shippingStatus: 'pending_pickup', code: codes[6] });
    const legacyShipped = await createOrder({ userId: customerA, status: 'shipped', shippingStatus: 'picked_up', code: codes[7] });
    const beforeLegacy = (await notices(customerA)).length;
    same('đơn cũ paid -> processing qua bộ kiểm dữ liệu', (await put('admin', legacyPaid, 'processing')).status, 200);
    same('đơn cũ shipped giữ trạng thái khi PATCH in_transit, vẫn qua bộ kiểm dữ liệu', (await patch('admin', legacyShipped, 'in_transit')).status, 200);
    same('đơn cũ tạo đúng 2 thông báo với status hợp lệ', brief((await notices(customerA)).slice(beforeLegacy)), [
      ['order_status', String(legacyPaid), String(codes[6]), 'processing', null],
      ['order_shipping', String(legacyShipped), String(codes[7]), 'shipped', 'in_transit']]);
    take();

    same('thông báo của khách B không đổi sau mọi thao tác trên đơn của A', await notices(customerB), snapshotB);

    const removable = await pending(customerA, codes[8]);
    await put('admin', removable, 'confirmed');
    await put('admin', removable, 'processing');
    await patch('admin', removable, 'picked_up');
    const keepA = (await notices(customerA)).filter(row => row.ref_id !== String(removable));
    same('đơn sắp xoá đang có 3 thông báo', (await rows(`SELECT 1 AS x FROM dbo.notifications WHERE ref_id = ${removable} AND type IN ('order_status','order_shipping');`)).length, 3);
    take();
    same('admin xoá đơn -> 200', (await call('DELETE', `admin/orders/${removable}`, 'admin')).status, 200);
    same('xoá đơn: thông báo của đơn đó biến mất, thông báo đơn khác của khách A còn nguyên',
      [(await rows(`SELECT 1 AS x FROM dbo.notifications WHERE ref_id = ${removable} AND type IN ('order_status','order_shipping');`)).length, await notices(customerA)], [0, keepA]);
    same('xoá đơn publish cho chủ đơn để cập nhật số chưa đọc', publishedFor(customerA) >= 1, true);
    take();

    const rollbackOrder = await pending(customerA, codes[9]);
    const beforeRollback = await notices(customerA);
    const tx = new sql.Transaction(pool);
    await tx.begin();
    await new sql.Request(tx).query(`UPDATE dbo.orders SET status = 'confirmed' WHERE id = ${rollbackOrder};`);
    await sources.notifyOrderStatus(tx, { userId: customerA, orderId: rollbackOrder, orderCode: codes[9], status: 'confirmed' });
    await tx.rollback();
    same('rollback transaction: đơn không đổi, không có thông báo, không có publish',
      [(await orderState(rollbackOrder)).status, await notices(customerA), take().length], ['pending', beforeRollback, 0]);

    const target = { product_id: stocked.productId, variant_id: stocked.variantId };
    const item = stocked;
    await createOrder({ userId: customerA, status: 'completed', shippingStatus: 'delivered', code: codes[10], item });
    const expectedReviewers = (await rows("SELECT id FROM dbo.users WHERE role IN ('admin', 'staff') AND IsBlacklisted = 0 ORDER BY id;")).map(r => r.id);
    check('người nhận dự kiến gồm admin + staff test, không có staff bị khoá', expectedReviewers.includes(adminId) && expectedReviewers.includes(staffId) && !expectedReviewers.includes(blockedStaff));
    take();
    const created = await call('POST', `products/${target.product_id}/reviews`, 'a', { rating: 4, variant_id: target.variant_id, comment: PREFIX + 'nội dung bí mật' });
    same('khách viết đánh giá -> 201', created.status, 201);
    const reviewId = created.body.id;
    const reviewRows = await forRef('review_new', reviewId);
    same('đánh giá mới: đúng tập admin + staff không bị khoá nhận thông báo, không người nào khác', reviewRows.map(r => r.user_id), expectedReviewers);
    same('đánh giá mới: dữ liệu chỉ có productId + rating', [...new Set(reviewRows.map(r => r.data))].map(JSON.parse), [{ productId: target.product_id, rating: 4 }]);
    same('đánh giá mới: không lộ nội dung bình luận, publish tới đúng từng người nhận', [reviewRows.some(r => r.data.includes('bí mật')),
      take().map(n => n.userId).sort((a, b) => a - b)], [false, expectedReviewers]);
    same('khách viết đánh giá không nhận thông báo review_new', (await notices(customerA)).filter(r => r.type === 'review_new').length, 0);

    const edited = await call('PATCH', `products/${target.product_id}/reviews/${reviewId}`, 'a', { rating: 2, variant_id: target.variant_id, comment: PREFIX + 'đã sửa' });
    same('sửa đánh giá -> 200', edited.status, 200);
    same('sửa đánh giá: tập thông báo y nguyên, không publish', [(await forRef('review_new', reviewId)), take().length], [reviewRows, 0]);

    const second = { product_id: stockedSecond.productId, variant_id: stockedSecond.variantId };
    await createOrder({ userId: customerS, status: 'completed', shippingStatus: 'delivered', code: codes[11], item: stockedSecond });
    const secondReview = await call('POST', `products/${second.product_id}/reviews`, 's', { rating: 5, variant_id: second.variant_id, comment: PREFIX + 'thứ hai' });
    same('khách S viết đánh giá khác -> 201', secondReview.status, 201);
    const secondRows = await forRef('review_new', secondReview.body.id);
    take();

    same('chủ đánh giá xoá -> 200', (await call('DELETE', `products/${target.product_id}/reviews/${reviewId}`, 'a')).status, 200);
    same('xoá đánh giá: thông báo review_new của đánh giá đó biến mất', await forRef('review_new', reviewId), []);
    same('xoá đánh giá: thông báo của đánh giá khác còn nguyên', await forRef('review_new', secondReview.body.id), secondRows);
    same('xoá đánh giá publish tới từng người nhận cũ', take().map(n => n.userId).sort((a, b) => a - b), expectedReviewers);

    const final = await cleanup();
    same('dọn dữ liệu test: không còn user, đơn, đánh giá của test; số thông báo về đúng mức ban đầu', final,
      { users: 0, orders: 0, products: 0, reviews: 0, notifications: baselineNotifications });
    console.log(`\nOK: ${checks} kiểm tra đều đạt trên SQL Server thật (${dbName}).`);
  } finally {
    if (unsubscribe) unsubscribe();
    try { if (server) await new Promise(resolve => server.close(resolve)); } catch (_) { void 0; }
    if (pool) {
      try {
        const left = await cleanup();
        if (left && (left.users || left.orders || left.products || left.reviews)) console.error('Còn dữ liệu test chưa xoá, xoá tay: firebase_uid / shipping_name LIKE ' + PREFIX + '%');
      } catch (e) { console.error('Không dọn được dữ liệu test, xoá tay: firebase_uid / shipping_name LIKE ' + PREFIX + '%', e.message); }
      await pool.close();
    }
  }
}

main().catch(error => { console.error('FAIL:', error.stack || error.message); process.exitCode = 1; });
