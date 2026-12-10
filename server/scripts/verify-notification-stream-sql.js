'use strict';
const path = require('node:path');
require('dotenv').config({ path: path.join(__dirname, '..', '.env'), quiet: true });
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const express = require('express');

const dbName = process.env.DB_NAME;
if (!dbName || dbName.trim().toLowerCase() === 'breezeshopdb') throw Error('Unsafe database: đặt DB_NAME trỏ DB sao chép, không phải BreezeShopDB');
const db = require('../db');
const { sql, config } = db;
if (config.database !== dbName) throw Error('db.js không nhận DB_NAME');

const PREFIX = 'verify-notification-stream-' + process.pid + '-' + Date.now() + '-';
const LATENCY_LIMIT_MS = 500;
const tokens = new Map();
const clients = [];
let pool, server, base, checks = 0, verifications = 0, baselineNotifications = null;

function same(label, actual, expected) { assert.deepEqual(actual, expected, label); checks++; console.log('PASS: ' + label); }
function check(label, value) { same(label, !!value, true); }
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
async function rows(text) { return (await pool.request().query(text)).recordset; }
async function scalar(text) { return Object.values((await rows(text))[0])[0]; }
async function until(condition, label) {
  const end = Date.now() + 8000;
  while (Date.now() < end) { if (await condition()) return; await sleep(20); }
  throw Error('Timed out: ' + label);
}

async function call(method, url, token, body) {
  const response = await fetch(base + '/api/' + url, {
    method,
    headers: { ...(token ? { Authorization: 'Bearer ' + token } : {}), ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
    signal: AbortSignal.timeout(15000),
  });
  return { status: response.status, body: await response.json(), at: performance.now() };
}

async function openClient(label, url, token) {
  const controller = new AbortController();
  const client = { label, frames: [], cursor: 0, pings: 0, controller };
  const response = await fetch(base + '/api/' + url, { headers: { Accept: 'text/event-stream', Authorization: 'Bearer ' + token }, signal: controller.signal });
  client.status = response.status;
  client.contentType = response.headers.get('content-type');
  if (response.status !== 200) { client.body = await response.json(); return client; }
  client.ended = false;
  client.pump = (async () => {
    const decoder = new TextDecoder(), reader = response.body.getReader();
    let buffer = '';
    try {
      for (;;) {
        const chunk = await reader.read();
        if (chunk.done) break;
        buffer += decoder.decode(chunk.value, { stream: true });
        let at;
        while ((at = buffer.indexOf('\n\n')) >= 0) {
          const block = buffer.slice(0, at);
          buffer = buffer.slice(at + 2);
          const match = /^event: (\S+)\ndata: (.*)$/s.exec(block);
          if (match) client.frames.push({ name: match[1], data: JSON.parse(match[2]), at: performance.now() });
          else if (block.startsWith(':')) client.pings++;
        }
      }
    } catch (_) { void 0; }
    client.ended = true;
  })();
  clients.push(client);
  return client;
}
async function next(client, name, label) {
  await until(() => client.frames.length > client.cursor, client.label + ' nhận ' + name + ' (' + label + ')');
  const frame = client.frames[client.cursor++];
  assert.equal(frame.name, name, client.label + ': ' + label);
  return frame;
}
async function silent(client, label, ms = 600) {
  await sleep(ms);
  same(client.label + ' không nhận gì: ' + label, client.frames.length - client.cursor, 0);
}
function fast(frame, after, label) {
  const latency = Math.max(0, frame.at - after);
  check(label + ' (' + Math.round(latency) + ' ms, giới hạn ' + LATENCY_LIMIT_MS + ' ms)', latency <= LATENCY_LIMIT_MS);
}

async function createUser(name, role = 'customer') {
  const uid = PREFIX + name;
  tokens.set(name, uid);
  return scalar(`INSERT INTO dbo.users (firebase_uid, email, display_name, role) OUTPUT INSERTED.id
    VALUES ('${uid}', NULL, N'verify stream ${name}', '${role}');`);
}
async function freeCode() {
  const used = new Set((await rows('SELECT order_code FROM dbo.orders WHERE order_code IS NOT NULL;')).map(r => r.order_code));
  for (let code = 1100; code >= 1001; code--) if (!used.has(code)) return code;
  throw Error('Không còn order_code trống trong 1001-1100');
}
async function createProduct(tag) {
  const productId = (await pool.request().input('slug', sql.VarChar(160), PREFIX + tag).query(`INSERT INTO dbo.products (slug, name_vi, price, category_id, stock)
    OUTPUT INSERTED.id VALUES (@slug, N'verify stream ${tag}', 100000, 1, 5);`)).recordset[0].id;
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
  await pool.request().input('order', sql.Int, id).input('product', sql.Int, item.productId).input('variant', sql.Int, item.variantId)
    .input('size', sql.NVarChar(80), item.size).input('color', sql.NVarChar(160), item.color)
    .query(`INSERT INTO dbo.order_items (order_id, product_id, product_name, unit_price, quantity, line_total, variant_id, size_snapshot, color_snapshot)
      VALUES (@order, @product, N'verify stream', 80000, 1, 80000, @variant, @size, @color);`);
  return id;
}
const sqlUnread = userId => scalar(`SELECT COUNT(*) AS n FROM dbo.notifications WHERE user_id = ${userId} AND read_at IS NULL;`);
const sqlCustomerUnread = userId => scalar(`SELECT COUNT(*) AS n FROM dbo.support_messages m
  JOIN dbo.support_conversations c ON c.id = m.conversation_id
  WHERE c.user_id = ${userId} AND m.sender_kind = 'admin' AND m.id > ISNULL(c.customer_read_message_id, 0);`);
const sqlAdminUnread = () => scalar(`SELECT COUNT(DISTINCT c.id) AS n FROM dbo.support_conversations c
  JOIN dbo.support_messages m ON m.conversation_id = c.id AND m.sender_kind = 'customer' AND m.id > ISNULL(c.admin_read_message_id, 0)
  WHERE c.user_id IS NOT NULL OR EXISTS (SELECT 1 FROM dbo.support_guest_sessions g
    WHERE g.conversation_id = c.id AND g.revoked_at IS NULL AND g.expires_at > SYSUTCDATETIME());`);
const message = text => ({ text, clientMessageId: randomUUID() });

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
    DELETE FROM dbo.support_conversations WHERE user_id IN (SELECT id FROM @users);
    DELETE FROM dbo.support_admin_actors WHERE original_user_id IN (SELECT id FROM @users);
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
    (SELECT COUNT(*) FROM dbo.notifications) AS notifications;`))[0];
}

async function main() {
  try {
    console.log('Database:', dbName);
    pool = await new sql.ConnectionPool(config).connect();
    same('đang nối đúng DB_NAME', await scalar('SELECT DB_NAME() AS db;'), dbName);
    check('có bảng notifications và cột customer_read_message_id (đã chạy migration 031)', await scalar(`SELECT COUNT(*) AS n FROM sys.tables WHERE name = 'notifications';`)
      && await scalar("SELECT COUNT(*) AS n FROM sys.columns WHERE object_id = OBJECT_ID('dbo.support_conversations') AND name = 'customer_read_message_id';"));
    baselineNotifications = await scalar('SELECT COUNT(*) AS n FROM dbo.notifications;');

    require.cache[require.resolve('../db')].exports = { ...db, getPool: async () => pool };
    require.cache[require.resolve('../firebase')] = { exports: { getAuth: () => ({ verifyIdToken: async (token, revoked) => {
      assert.equal(revoked, true);
      verifications++;
      if (!tokens.has(token)) throw Error('Rejected fixture token');
      return { uid: tokens.get(token), exp: Math.floor(Date.now() / 1000) + 3600 };
    } }) } };
    process.env.ADMIN_EMAILS = '';
    const { stream } = require('../middleware/notification-stream');
    const notificationHub = require('../lib/notification-events').hub, supportHub = require('../lib/support-events').hub;
    const hubBase = [notificationHub.size, supportHub.size];
    const app = express();
    app.use(express.json({ limit: '100kb' }));
    app.use('/api/notifications', require('../routes/notifications'));
    app.use('/api/support', require('../routes/support'));
    app.use('/api/products', require('../routes/products'));
    app.use('/api/admin', require('../routes/admin'));
    server = app.listen(0, '127.0.0.1');
    await new Promise(resolve => server.once('listening', resolve));
    base = 'http://127.0.0.1:' + server.address().port;

    const customerA = await createUser('a'), customerB = await createUser('b'), customerLost = await createUser('lost'), customerSwitch = await createUser('switch');
    const adminId = await createUser('admin', 'admin'), staffId = await createUser('staff', 'staff');
    const product = await createProduct('x');
    const orderId = await createOrder({ userId: customerA, status: 'pending', shippingStatus: 'pending_pickup', code: await freeCode(), item: product });
    const reviewOrder = await createOrder({ userId: customerA, status: 'completed', shippingStatus: 'delivered', code: await freeCode(), item: product });
    check('có đơn chờ xử lý và đơn đã hoàn tất của khách A', orderId && reviewOrder);

    same('không có token -> 401 ở cả hai luồng', [(await openClient('x', 'notifications/events', 'nobody')).status, (await openClient('x', 'admin/notifications/events', 'nobody')).status], [401, 401]);
    same('khách không mở được luồng quản trị, quản trị không mở được luồng khách', [(await openClient('x', 'admin/notifications/events', 'a')).status, (await openClient('x', 'notifications/events', 'admin')).status], [403, 403]);
    const withQuery = await openClient('x', 'notifications/events?token=must-not-be-used', 'a');
    same('luồng từ chối tham số URL', [withQuery.status, withQuery.body.code], [400, 'NOTIFICATION_INVALID_INPUT']);
    same('chưa kết nối nào được giữ mở sau các lần từ chối', [stream.size, notificationHub.size, supportHub.size], [0, hubBase[0], hubBase[1]]);

    const a1 = await openClient('khách A (tab 1)', 'notifications/events', 'a');
    const a2 = await openClient('khách A (tab 2)', 'notifications/events', 'a');
    const b = await openClient('khách B', 'notifications/events', 'b');
    const admin = await openClient('admin', 'admin/notifications/events', 'admin');
    const staff = await openClient('staff', 'admin/notifications/events', 'staff');
    same('5 luồng mở được với text/event-stream', [a1, a2, b, admin, staff].map(c => [c.status, c.contentType]), Array(5).fill([200, 'text/event-stream; charset=utf-8']));
    same('mỗi tab một kết nối: server giữ 5 luồng, mỗi luồng đăng ký 1 chỗ trên mỗi hub',
      [stream.size, notificationHub.size - hubBase[0], supportHub.size - hubBase[1]], [5, 5, 5]);
    const adminSupportBase = await sqlAdminUnread();
    same('ready của khách A khớp COUNT thực', [(await next(a1, 'ready', 'ready')).data, (await next(a2, 'ready', 'ready')).data],
      Array(2).fill({ notifications: await sqlUnread(customerA), support: await sqlCustomerUnread(customerA) }));
    same('ready của khách B khớp COUNT thực', (await next(b, 'ready', 'ready')).data, { notifications: 0, support: 0 });
    same('ready của admin và staff khớp COUNT thực (thông báo, hộp thư CSKH dùng chung)',
      [(await next(admin, 'ready', 'ready')).data, (await next(staff, 'ready', 'ready')).data], Array(2).fill({ notifications: 0, support: adminSupportBase }));

    const afterOpen = verifications;
    for (let i = 0; i < 20; i++) { notificationHub.publish({ userId: customerA }); supportHub.publish({ conversationId: '0', customerId: customerA }); }
    await sleep(500);
    same('20 tín hiệu không gọi Firebase lần nào (chỉ đọc SQL), và số không đổi thì không có change',
      [verifications - afterOpen, ...[a1, a2, b, admin, staff].map(c => c.frames.length - c.cursor)], [0, 0, 0, 0, 0, 0]);

    const statusChange = await call('PUT', `admin/orders/${orderId}/status`, 'admin', { status: 'confirmed' });
    same('admin xác nhận đơn của khách A -> 200', statusChange.status, 200);
    const toA1 = await next(a1, 'change', 'đơn đổi trạng thái'), toA2 = await next(a2, 'change', 'đơn đổi trạng thái');
    same('cả hai tab của khách A nhận change với thông báo tăng 1', [toA1.data, toA2.data], Array(2).fill({ notifications: 1, support: 0 }));
    fast(toA1, statusChange.at, 'change tới tab 1 sau khi admin đổi trạng thái');
    fast(toA2, statusChange.at, 'change tới tab 2 sau khi admin đổi trạng thái');
    same('số trong change khớp COUNT thực', await sqlUnread(customerA), 1);
    await silent(b, 'đơn của người khác đổi trạng thái');
    await silent(admin, 'đơn của khách đổi trạng thái');
    await silent(staff, 'đơn của khách đổi trạng thái');

    const list = await call('GET', 'notifications', 'a');
    const noticeId = list.body.items[0].id;
    const read = await call('POST', `notifications/${noticeId}/read`, 'a', {});
    same('khách A đánh dấu đã đọc -> 200', read.status, 200);
    const afterRead1 = await next(a1, 'change', 'đã đọc'), afterRead2 = await next(a2, 'change', 'đã đọc');
    same('đã đọc: cả hai tab về 0', [afterRead1.data, afterRead2.data], Array(2).fill({ notifications: 0, support: 0 }));
    fast(afterRead1, read.at, 'change sau khi đánh dấu đã đọc');
    await silent(b, 'khách A đã đọc');

    const first = await call('POST', 'support/messages', 'a', message('Khách A cần hỗ trợ'));
    same('khách A gửi tin CSKH đầu tiên -> 201', first.status, 201);
    const conversationId = first.body.conversationId, customerMessageId = first.body.message.id;
    const adminSeesQuestion = await next(admin, 'change', 'khách gửi tin CSKH'), staffSeesQuestion = await next(staff, 'change', 'khách gửi tin CSKH');
    same('admin và staff thấy hộp thư tăng 1 so với COUNT thực', [adminSeesQuestion.data, staffSeesQuestion.data, await sqlAdminUnread()],
      [{ notifications: 0, support: adminSupportBase + 1 }, { notifications: 0, support: adminSupportBase + 1 }, adminSupportBase + 1]);
    fast(adminSeesQuestion, first.at, 'change tới admin sau khi khách gửi tin CSKH');
    await silent(a1, 'chính khách gửi tin (số chưa đọc của khách không đổi)');
    await silent(b, 'khách khác gửi tin CSKH');

    const answer = await call('POST', `admin/support/conversations/${conversationId}/messages`, 'admin', message('Admin trả lời khách A'));
    same('admin trả lời -> 201', answer.status, 201);
    const answerId = answer.body.message.id;
    const customerSeesAnswer1 = await next(a1, 'change', 'admin trả lời'), customerSeesAnswer2 = await next(a2, 'change', 'admin trả lời');
    same('cả hai tab khách A thấy CSKH tăng 1 và khớp COUNT thực', [customerSeesAnswer1.data, customerSeesAnswer2.data, await sqlCustomerUnread(customerA)],
      [{ notifications: 0, support: 1 }, { notifications: 0, support: 1 }, 1]);
    fast(customerSeesAnswer1, answer.at, 'change tới khách A sau khi admin trả lời');
    await silent(b, 'admin trả lời khách khác');

    const customerRead = await call('POST', 'support/read', 'a', { messageId: answerId });
    same('khách A đọc tin trả lời -> 200', customerRead.status, 200);
    same('khách A đọc xong: CSKH về 0 ở cả hai tab',
      [(await next(a1, 'change', 'khách đọc')).data, (await next(a2, 'change', 'khách đọc')).data], Array(2).fill({ notifications: 0, support: 0 }));
    await silent(admin, 'khách đọc tin (tín hiệu dành cho khách)');
    await silent(staff, 'khách đọc tin (tín hiệu dành cho khách)');

    const adminRead = await call('POST', `admin/support/conversations/${conversationId}/read`, 'admin', { messageId: customerMessageId });
    same('admin đọc hội thoại -> 200', adminRead.status, 200);
    same('admin đọc xong: hộp thư của admin và staff về mức ban đầu',
      [(await next(admin, 'change', 'admin đọc')).data, (await next(staff, 'change', 'admin đọc')).data, await sqlAdminUnread()],
      [{ notifications: 0, support: adminSupportBase }, { notifications: 0, support: adminSupportBase }, adminSupportBase]);
    await silent(a1, 'admin đọc hội thoại (tín hiệu dành cho quản trị)');

    const review = await call('POST', `products/${product.productId}/reviews`, 'a', { rating: 4, variant_id: product.variantId, comment: 'đánh giá thử luồng' });
    same('khách A viết đánh giá -> 201', review.status, 201);
    const adminSeesReview = await next(admin, 'change', 'đánh giá mới'), staffSeesReview = await next(staff, 'change', 'đánh giá mới');
    same('admin và staff nhận thông báo đánh giá mới (tăng 1), khớp COUNT thực',
      [adminSeesReview.data, staffSeesReview.data, await sqlUnread(adminId), await sqlUnread(staffId)],
      [{ notifications: 1, support: adminSupportBase }, { notifications: 1, support: adminSupportBase }, 1, 1]);
    fast(adminSeesReview, review.at, 'change tới admin sau khi khách đăng đánh giá');
    fast(staffSeesReview, review.at, 'change tới staff sau khi khách đăng đánh giá');
    await silent(a1, 'chính khách đăng đánh giá');
    await silent(a2, 'chính khách đăng đánh giá');
    await silent(b, 'khách khác khi có đánh giá mới');

    const adminNotice = (await call('GET', 'admin/notifications', 'admin')).body.items[0].id;
    const adminRead2 = await call('POST', `admin/notifications/${adminNotice}/read`, 'admin', {});
    same('admin đánh dấu đã đọc thông báo đánh giá -> 200', adminRead2.status, 200);
    same('admin về 0, luồng staff không bị đánh thức',
      [(await next(admin, 'change', 'admin đã đọc')).data], [{ notifications: 0, support: adminSupportBase }]);
    await silent(staff, 'thông báo của admin được đọc');

    const removed = await call('DELETE', `products/${product.productId}/reviews/${review.body.id}`, 'a');
    same('khách A xoá đánh giá -> 200', removed.status, 200);
    same('thông báo của đánh giá bị gỡ: staff về 0 trên luồng, khớp COUNT thực',
      [(await next(staff, 'change', 'đánh giá bị xoá')).data, await sqlUnread(staffId)], [{ notifications: 0, support: adminSupportBase }, 0]);
    await silent(admin, 'thông báo đã đọc bị gỡ (số không đổi)');

    const lost = await openClient('khách bị xoá', 'notifications/events', 'lost');
    await next(lost, 'ready', 'ready');
    await pool.request().query(`DELETE FROM dbo.users WHERE id = ${customerLost};`);
    notificationHub.publish({ userId: customerLost });
    const lostFrame = await next(lost, 'auth-lost', 'user bị xoá');
    await until(() => lost.ended, 'luồng của user bị xoá đóng');
    same('người dùng bị xoá giữa chừng: auth-lost 401 rồi đóng', [lostFrame.data, lost.ended], [{ status: 401 }, true]);
    const switched = await openClient('khách đổi role', 'notifications/events', 'switch');
    await next(switched, 'ready', 'ready');
    await pool.request().query(`UPDATE dbo.users SET role = 'admin' WHERE id = ${customerSwitch};`);
    notificationHub.publish({ userId: customerSwitch });
    const switchedFrame = await next(switched, 'auth-lost', 'đổi role');
    await until(() => switched.ended, 'luồng của user đổi role đóng');
    same('role đổi sang phía quản trị: auth-lost 403 rồi đóng', [switchedFrame.data, switched.ended], [{ status: 403 }, true]);

    same('suốt vòng đời, 5 luồng chính chỉ nhận ready và change (không auth-lost, không unavailable)', [a1, a2, b, admin, staff].map(c => c.frames.filter(f => f.name !== 'ready' && f.name !== 'change').length), [0, 0, 0, 0, 0]);
    for (const client of [a1, a2, b, admin, staff]) client.controller.abort();
    await until(() => stream.size === 0, 'mọi kết nối đã đóng');
    same('tắt kết nối: server không còn luồng, hai hub về lại số subscriber ban đầu', [stream.size, notificationHub.size, supportHub.size], [0, hubBase[0], hubBase[1]]);

    const final = await cleanup();
    same('dọn dữ liệu test: không còn user, đơn, sản phẩm test; số thông báo về mức ban đầu', final,
      { users: 0, orders: 0, products: 0, notifications: baselineNotifications });
    console.log(`\nOK: ${checks} kiểm tra đều đạt trên SQL Server thật (${dbName}).`);
  } finally {
    for (const client of clients) client.controller.abort();
    try { require('../middleware/notification-stream').stream.closeAll(); } catch (_) { void 0; }
    try { if (server) await new Promise(resolve => server.close(resolve)); } catch (_) { void 0; }
    if (pool) {
      try {
        const left = await cleanup();
        if (left && (left.users || left.orders || left.products)) console.error('Còn dữ liệu test chưa xoá, xoá tay: firebase_uid / shipping_name / slug LIKE ' + PREFIX + '%');
      } catch (e) { console.error('Không dọn được dữ liệu test, xoá tay: firebase_uid / shipping_name / slug LIKE ' + PREFIX + '%', e.message); }
      await pool.close();
    }
  }
}

main().catch(error => { console.error('FAIL:', error.stack || error.message); process.exitCode = 1; });
