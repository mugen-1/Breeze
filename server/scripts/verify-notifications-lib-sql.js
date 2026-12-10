'use strict';
const path = require('node:path');
require('dotenv').config({ path: path.join(__dirname, '..', '.env'), quiet: true });
const assert = require('node:assert/strict');

const dbName = process.env.DB_NAME;
if (!dbName || dbName.trim().toLowerCase() === 'breezeshopdb') throw Error('Unsafe database: đặt DB_NAME trỏ DB sao chép, không phải BreezeShopDB');
const { sql, config } = require('../db');
if (config.database !== dbName) throw Error('db.js không nhận DB_NAME');
const { hub } = require('../lib/notification-events');
const notifications = require('../lib/notifications');

const { NotificationError, createForUser, createForReviewers, list, unreadCount, markRead, markAllRead, removeForRef } = notifications;
const UID_PREFIX = 'verify-notifications-lib-' + process.pid + '-' + Date.now() + '-';
const REF_BASE = 6000000000 + Math.floor(Math.random() * 1000000000) * 10;
const ORDER_TYPES = "'order_status','order_shipping'";

let pool, checks = 0, refSeq = 0;
const refs = new Set();
const published = [];
function check(name, value) { assert.ok(value, name); checks++; console.log('PASS: ' + name); }
function same(name, actual, expected) { assert.deepEqual(actual, expected, name); checks++; console.log('PASS: ' + name); }
async function rows(text) { return (await pool.request().query(text)).recordset; }
async function scalar(text) { return Object.values((await rows(text))[0])[0]; }
async function failsWith(name, work, status, code) {
  let error = null;
  try { await work(); } catch (e) { error = e; }
  check(name + ' (' + (error ? error.status + ' ' + error.code : 'không lỗi') + ')',
    error instanceof NotificationError && error.status === status && error.code === code);
}
function nextRef() { const ref = REF_BASE + (++refSeq); refs.add(ref); return ref; }
function take() { return published.splice(0); }
async function inTx(work, finish = 'commit') {
  const tx = new sql.Transaction(pool);
  await tx.begin();
  try {
    const value = await work(tx);
    await tx[finish]();
    return value;
  } catch (error) {
    try { await tx.rollback(); } catch (_) { void 0; }
    throw error;
  }
}
const count = where => scalar('SELECT COUNT(*) AS n FROM dbo.notifications WHERE ' + where + ';');
const orderData = (orderCode, status) => ({ orderCode, status });
const shippingData = (orderCode, status, shippingStatus) => ({ orderCode, status, shippingStatus });
const reviewData = (productId, rating) => ({ productId, rating });
const ids = list => list.map(item => item.id);
const sorted = list => [...list].sort((a, b) => a - b);

async function createUser(suffix, role, blacklisted) {
  const id = await scalar(`INSERT INTO dbo.users (firebase_uid, email, display_name, role, IsBlacklisted) OUTPUT INSERTED.id
    VALUES ('${UID_PREFIX}${suffix}', NULL, N'verify notifications lib ${suffix}', '${role}', ${blacklisted ? 1 : 0});`);
  return { id, role };
}
async function rawNotification(userId, type, ref, data) {
  return String(await scalar(`INSERT INTO dbo.notifications (user_id, type, ref_id, data) OUTPUT INSERTED.id
    VALUES (${userId}, '${type}', ${ref}, N'${JSON.stringify(data)}');`));
}
async function readAt(id) { return scalar(`SELECT CONVERT(VARCHAR(40), read_at, 126) AS v FROM dbo.notifications WHERE id = ${id};`); }

async function cleanup() {
  if (!pool) return null;
  if (refs.size) await pool.request().query(`DELETE FROM dbo.notifications WHERE ref_id IN (${[...refs].join(',')});`);
  await pool.request().query(`DELETE FROM dbo.users WHERE firebase_uid LIKE '${UID_PREFIX}%';`);
  await pool.request().query(`DELETE FROM dbo.products WHERE slug LIKE '${UID_PREFIX}%';`);
  return (await rows(`SELECT
      (SELECT COUNT(*) FROM dbo.users WHERE firebase_uid LIKE '${UID_PREFIX}%') AS users,
      (SELECT COUNT(*) FROM dbo.products WHERE slug LIKE '${UID_PREFIX}%') AS products,
      (SELECT COUNT(*) FROM dbo.notifications WHERE ref_id >= ${REF_BASE} AND ref_id <= ${REF_BASE + refSeq + 10}) AS notifications,
      (SELECT COUNT(*) FROM dbo.notifications n WHERE NOT EXISTS (SELECT 1 FROM dbo.users u WHERE u.id = n.user_id)) AS orphans;`))[0];
}

async function main() {
  let unsubscribe = null;
  try {
    console.log('Database:', dbName);
    pool = await new sql.ConnectionPool(config).connect();
    same('đang nối đúng DB_NAME', await scalar('SELECT DB_NAME() AS db;'), dbName);
    check('đã có dbo.notifications (cần chạy migration trước)', await scalar("SELECT OBJECT_ID('dbo.notifications','U') AS id;"));
    unsubscribe = hub.subscribe(notice => published.push(notice));

    const custA = await createUser('cust-a', 'customer', false);
    const custB = await createUser('cust-b', 'customer', false);
    const admin = await createUser('admin', 'admin', false);
    const staff = await createUser('staff', 'staff', false);
    const blockedCustomer = await createUser('blocked-customer', 'customer', true);
    const blockedStaff = await createUser('blocked-staff', 'staff', true);
    const categoryId = await scalar('SELECT TOP 1 id FROM dbo.categories ORDER BY id;');
    const productId = await scalar(`INSERT INTO dbo.products (slug, name_vi, name_en, price, category_id) OUTPUT INSERTED.id
      VALUES ('${UID_PREFIX}product', N'Áo kiểm thử', N'Test shirt', 1000, ${categoryId});`);
    const missingProductId = 2147483000;
    check('đã dựng user test và sản phẩm test', custA.id && custB.id && admin.id && staff.id && blockedCustomer.id && blockedStaff.id && productId);

    const refRollback = nextRef();
    const rolledBack = await inTx(async tx => {
      const made = await createForUser(tx, { userId: custA.id, type: 'order_status', refId: refRollback, data: orderData('BRZ-RB', 'confirmed') });
      same('trong tx chưa commit: chưa publish', take(), []);
      return made;
    }, 'rollback');
    check('rollback: createForUser vẫn trả id trong tx', rolledBack && typeof rolledBack.id === 'string');
    same('rollback: 0 dòng', await count(`ref_id = ${refRollback}`), 0);
    same('rollback: 0 publish', take(), []);

    const refNull = nextRef();
    const nothing = await inTx(tx => createForUser(tx, { userId: null, type: 'order_status', refId: refNull, data: orderData('BRZ-NULL', 'confirmed') }));
    same('userId null: trả null', nothing, null);
    same('userId null + dữ liệu đúng: 0 dòng, 0 publish', [await count(`ref_id = ${refNull}`), take()], [0, []]);
    for (const absent of [null, undefined]) {
      for (const [type, data] of [['order_status', orderData('BRZ-NULL', 'bogus')], ['promo', orderData('BRZ-NULL', 'confirmed')], ['review_new', { productId: 1 }]]) {
        let error = null;
        try { await inTx(tx => createForUser(tx, { userId: absent, type, refId: refNull, data })); } catch (e) { error = e; }
        check(`userId ${absent} + type ${type} dữ liệu sai -> TypeError`, error instanceof TypeError);
      }
    }
    same('userId null + dữ liệu sai: 0 dòng, 0 publish', [await count(`ref_id = ${refNull}`), take()], [0, []]);

    const refFirst = nextRef();
    const first = await inTx(async tx => {
      const made = await createForUser(tx, { userId: custA.id, type: 'order_status', refId: refFirst, data: orderData('BRZ-1', 'confirmed') });
      same('commit: trong tx chưa publish', take(), []);
      return made;
    });
    same('commit: đúng 1 dòng', await count(`ref_id = ${refFirst} AND user_id = ${custA.id}`), 1);
    same('commit: đúng 1 publish { userId }', take(), [{ userId: custA.id }]);
    same('commit: dòng mới chưa đọc, dữ liệu JSON đúng', (await rows(`SELECT type, ref_id, data, read_at FROM dbo.notifications WHERE id = ${first.id};`))[0],
      { type: 'order_status', ref_id: String(refFirst), data: JSON.stringify(orderData('BRZ-1', 'confirmed')), read_at: null });

    await inTx(async tx => {
      for (let i = 0; i < 7; i++) {
        const ship = i % 2 === 1;
        await createForUser(tx, { userId: custA.id, type: ship ? 'order_shipping' : 'order_status', refId: nextRef(),
          data: ship ? shippingData('BRZ-A-' + i, 'shipping', 'in_transit') : orderData('BRZ-A-' + i, 'processing') });
      }
    });
    take();
    const invisibleForA = await rawNotification(custA.id, 'review_new', nextRef(), reviewData(productId, 4));
    const visibleIds = (await rows(`SELECT id FROM dbo.notifications WHERE user_id = ${custA.id} AND type IN (${ORDER_TYPES}) ORDER BY id DESC;`)).map(r => String(r.id));
    same('khách A có 8 thông báo nhìn thấy', visibleIds.length, 8);

    const userA = { id: custA.id, role: 'customer' };
    const page1 = await list(pool, userA, { limit: 3 });
    same('trang 1: 3 mục mới nhất, nextBefore = id cuối', [ids(page1.items), page1.nextBefore], [visibleIds.slice(0, 3), visibleIds[2]]);
    const page2 = await list(pool, userA, { limit: '3', before: page1.nextBefore });
    same('trang 2: 3 mục tiếp theo, không trùng', [ids(page2.items), page2.nextBefore], [visibleIds.slice(3, 6), visibleIds[5]]);
    const page3 = await list(pool, userA, { limit: 3, before: page2.nextBefore });
    same('trang 3: 2 mục còn lại, nextBefore null', [ids(page3.items), page3.nextBefore], [visibleIds.slice(6), null]);
    const fits = await list(pool, userA, { limit: 3, before: visibleIds[4] });
    same('trang vừa khít limit: nextBefore null', [ids(fits.items), fits.nextBefore], [visibleIds.slice(5), null]);
    const everything = await list(pool, userA);
    same('mặc định lấy hết 8 mục (limit 20), không thấy review_new', [ids(everything.items), everything.items.some(item => item.type === 'review_new')], [visibleIds, false]);
    const beforeTop = await list(pool, userA, { before: visibleIds[0] });
    same('before loại trừ chính mục đó', ids(beforeTop.items), visibleIds.slice(1));
    await failsWith('limit quá 50 -> 400', () => list(pool, userA, { limit: 51 }), 400, 'NOTIFICATION_INVALID_INPUT');
    await failsWith('before sai -> 400', () => list(pool, userA, { before: 'abc' }), 400, 'NOTIFICATION_INVALID_INPUT');
    const sample = everything.items.find(item => item.type === 'order_shipping');
    check('mục không có user_id, id và refId là chuỗi, createdAt là Date, data đã parse',
      !('user_id' in sample) && !('userId' in sample) && typeof sample.id === 'string' && typeof sample.refId === 'string' &&
      sample.createdAt instanceof Date && sample.data.shippingStatus === 'in_transit' && sample.read === false && !('product' in sample));
    same('unread khớp COUNT thực (8) và unreadCount', [page1.unread, await unreadCount(pool, userA), await count(`user_id = ${custA.id} AND read_at IS NULL AND type IN (${ORDER_TYPES})`)], [8, 8, 8]);

    const refB1 = nextRef(), refB2 = nextRef();
    const bRow = await inTx(async tx => {
      const made = await createForUser(tx, { userId: custB.id, type: 'order_status', refId: refB1, data: orderData('BRZ-B1', 'pending') });
      await createForUser(tx, { userId: custB.id, type: 'order_shipping', refId: refB2, data: shippingData('BRZ-B2', 'shipping', 'picked_up') });
      return made;
    });
    take();
    await failsWith('A markRead thông báo của B -> 404', () => markRead(pool, userA, bRow.id), 404, 'NOTIFICATION_NOT_FOUND');
    same('dữ liệu B không đổi sau khi A thử đọc, không publish', [await readAt(bRow.id), await count(`user_id = ${custB.id} AND read_at IS NULL`), take()], [null, 2, []]);
    await failsWith('markRead id không tồn tại -> 404', () => markRead(pool, userA, '9000000000000000000'), 404, 'NOTIFICATION_NOT_FOUND');
    await failsWith('markRead id sai định dạng -> 400', () => markRead(pool, userA, '1; DROP TABLE dbo.notifications'), 400, 'NOTIFICATION_INVALID_INPUT');
    await failsWith('A markRead review_new của chính mình (loại không nhìn thấy) -> 404', () => markRead(pool, userA, invisibleForA), 404, 'NOTIFICATION_NOT_FOUND');
    same('review_new của A vẫn chưa đọc', await readAt(invisibleForA), null);

    const target = page1.items[0].id;
    same('A markRead thông báo của mình: { id, unread: 7 }', await markRead(pool, userA, target), { id: target, unread: 7 });
    check('read_at đã được ghi', (await readAt(target)) !== null);
    same('markRead publish đúng 1 lần cho A', take(), [{ userId: custA.id }]);
    const stamp = await readAt(target);
    same('markRead lần 2 idempotent: cùng kết quả', await markRead(pool, userA, target), { id: target, unread: 7 });
    same('markRead lần 2: read_at không đổi, không publish', [await readAt(target), take()], [stamp, []]);
    same('list phản ánh read = true cho mục đã đọc', (await list(pool, userA, { limit: 1 })).items[0].read, true);

    same('A markAllRead: { updated: 7, unread: 0 }', await markAllRead(pool, userA), { updated: 7, unread: 0 });
    same('markAllRead publish đúng 1 lần cho A', take(), [{ userId: custA.id }]);
    same('markAllRead không đụng loại không nhìn thấy và thông báo của B', [await readAt(invisibleForA), await count(`user_id = ${custB.id} AND read_at IS NULL`)], [null, 2]);
    same('markAllRead lần 2: { updated: 0, unread: 0 }, không publish', [await markAllRead(pool, userA), take()], [{ updated: 0, unread: 0 }, []]);
    same('unread của A = 0, của B = 2', [await unreadCount(pool, userA), await unreadCount(pool, { id: custB.id, role: 'customer' })], [0, 2]);

    const refReview = nextRef();
    let during = null;
    const made = await inTx(async tx => {
      const result = await createForReviewers(tx, { refId: refReview, data: reviewData(productId, 5) });
      during = take();
      return result;
    });
    same('createForReviewers: chưa publish khi tx còn mở', during, []);
    const recipients = await rows(`SELECT n.user_id, u.role, u.IsBlacklisted FROM dbo.notifications n JOIN dbo.users u ON u.id = n.user_id
      WHERE n.ref_id = ${refReview} AND n.type = 'review_new';`);
    const recipientIds = recipients.map(r => r.user_id).sort((a, b) => a - b);
    check('createForReviewers: có admin và staff test', recipientIds.includes(admin.id) && recipientIds.includes(staff.id));
    check('createForReviewers: không tạo cho khách, cho khách bị blacklist, cho staff bị blacklist',
      ![custA.id, custB.id, blockedCustomer.id, blockedStaff.id].some(id => recipientIds.includes(id)));
    check('createForReviewers: mọi người nhận có role admin hoặc staff và không bị blacklist',
      recipients.every(r => ['admin', 'staff'].includes(r.role) && r.IsBlacklisted === false));
    same('createForReviewers trả đúng danh sách người nhận', [...made.userIds].sort((a, b) => a - b), recipientIds);
    const afterCommit = take();
    same('createForReviewers: publish đúng 1 lần cho mỗi người nhận, sau commit', afterCommit.map(n => n.userId).sort((a, b) => a - b), recipientIds);
    check('publish chỉ có khoá userId', afterCommit.every(n => Object.keys(n).join() === 'userId' && Number.isInteger(n.userId)));

    const refReviewRollback = nextRef();
    await inTx(tx => createForReviewers(tx, { refId: refReviewRollback, data: reviewData(productId, 2) }), 'rollback');
    same('createForReviewers rollback: 0 dòng, 0 publish', [await count(`ref_id = ${refReviewRollback}`), take()], [0, []]);

    const userStaff = { id: staff.id, role: 'staff' }, userAdmin = { id: admin.id, role: 'admin' };
    const refOrderForStaff = nextRef();
    await inTx(async tx => {
      await createForUser(tx, { userId: staff.id, type: 'order_status', refId: refOrderForStaff, data: orderData('BRZ-S', 'confirmed') });
      await createForUser(tx, { userId: admin.id, type: 'order_shipping', refId: refOrderForStaff, data: shippingData('BRZ-S', 'shipping', 'picked_up') });
    });
    take();
    for (const [name, user] of [['staff', userStaff], ['admin', userAdmin]]) {
      const view = await list(pool, user);
      check(name + ' chỉ thấy review_new, không thấy order_*', view.items.length >= 1 && view.items.every(item => item.type === 'review_new'));
      same(name + ': unread khớp COUNT thực', [view.unread, await unreadCount(pool, user)],
        [await count(`user_id = ${user.id} AND read_at IS NULL AND type = 'review_new'`), await count(`user_id = ${user.id} AND read_at IS NULL AND type = 'review_new'`)]);
      const hidden = String(await scalar(`SELECT id FROM dbo.notifications WHERE user_id = ${user.id} AND type IN (${ORDER_TYPES});`));
      await failsWith(name + ' markRead order_* của chính mình -> 404', () => markRead(pool, user, hidden), 404, 'NOTIFICATION_NOT_FOUND');
      same(name + ': order_* của chính mình vẫn chưa đọc sau lần markRead bị từ chối', await readAt(hidden), null);
      same(name + ': markAllRead không đụng order_*', [(await markAllRead(pool, user)).updated >= 1, await readAt(hidden)], [true, null]);
    }
    const customerView = await list(pool, { id: custB.id, role: 'customer' });
    check('khách không thấy review_new, thấy 2 thông báo đơn', customerView.items.length === 2 && customerView.items.every(item => item.type !== 'review_new'));

    const staffItem = (await list(pool, userStaff)).items.find(item => item.refId === String(refReview));
    same('review_new kèm product theo productId', staffItem.product, { name: 'Áo kiểm thử', nameEn: 'Test shirt' });
    same('review_new: data không chứa nội dung bình luận', staffItem.data, reviewData(productId, 5));
    await pool.request().query(`UPDATE dbo.products SET name_vi = N'Áo đã đổi tên', name_en = N'Renamed shirt' WHERE id = ${productId};`);
    const renamed = (await list(pool, userStaff)).items.find(item => item.refId === String(refReview));
    same('LEFT JOIN products: product đổi tên thì list theo tên mới', renamed.product, { name: 'Áo đã đổi tên', nameEn: 'Renamed shirt' });
    await pool.request().query(`UPDATE dbo.products SET name_en = NULL WHERE id = ${productId};`);
    same('LEFT JOIN products: name_en NULL -> nameEn null', (await list(pool, userStaff)).items.find(item => item.refId === String(refReview)).product,
      { name: 'Áo đã đổi tên', nameEn: null });

    const refMissingProduct = nextRef();
    await inTx(tx => createForReviewers(tx, { refId: refMissingProduct, data: reviewData(missingProductId, 3) }));
    take();
    const missing = (await list(pool, userAdmin)).items.find(item => item.refId === String(refMissingProduct));
    check('LEFT JOIN products: sản phẩm không tồn tại -> product null, mục vẫn có', missing && missing.product === null && missing.data.productId === missingProductId);

    const missingRecipients = sorted((await rows(`SELECT DISTINCT user_id FROM dbo.notifications WHERE ref_id = ${refMissingProduct};`)).map(r => r.user_id));
    check('ref có người nhận (admin và staff test)', missingRecipients.includes(admin.id) && missingRecipients.includes(staff.id));
    const rolledRemoval = await inTx(tx => removeForRef(tx, ['review_new'], refMissingProduct), 'rollback');
    check('removeForRef rollback: dòng còn nguyên', rolledRemoval.deleted > 0 && (await count(`ref_id = ${refMissingProduct}`)) === rolledRemoval.deleted);
    same('removeForRef rollback: 0 publish', take(), []);
    let duringRemoval = null;
    const removedReview = await inTx(async tx => {
      const result = await removeForRef(tx, ['review_new'], refMissingProduct);
      duringRemoval = take();
      return result;
    });
    same('removeForRef: chưa publish khi tx còn mở', duringRemoval, []);
    check('removeForRef review_new: xoá mọi dòng của ref', removedReview.deleted > 0 && (await count(`ref_id = ${refMissingProduct}`)) === 0);
    same('removeForRef trả userIds duy nhất của những người bị xoá', sorted(removedReview.userIds), missingRecipients);
    const removalNotices = take();
    same('removeForRef commit: publish đúng một lần cho mỗi người bị xoá', sorted(removalNotices.map(n => n.userId)), missingRecipients);
    check('removeForRef: publish chỉ có khoá userId', removalNotices.every(n => Object.keys(n).join() === 'userId'));
    check('removeForRef không đụng ref khác', (await count(`ref_id = ${refReview}`)) > 0);

    const refOrder1 = nextRef(), refOrder2 = nextRef();
    await inTx(async tx => {
      await createForUser(tx, { userId: custA.id, type: 'order_status', refId: refOrder1, data: orderData('BRZ-R1', 'cancelled') });
      await createForUser(tx, { userId: custA.id, type: 'order_shipping', refId: refOrder1, data: shippingData('BRZ-R1', 'cancelled', 'cancelled') });
      await createForUser(tx, { userId: custB.id, type: 'order_status', refId: refOrder1, data: orderData('BRZ-R1', 'cancelled') });
      await createForUser(tx, { userId: custA.id, type: 'order_status', refId: refOrder1, data: orderData('BRZ-R1', 'cancelled') });
      await createForUser(tx, { userId: custA.id, type: 'order_status', refId: refOrder2, data: orderData('BRZ-R2', 'confirmed') });
    });
    take();
    const removedStatus = await inTx(tx => removeForRef(tx, ['order_status'], refOrder1));
    same('removeForRef theo type: chỉ xoá order_status của ref, mọi người', [removedStatus.deleted,
      await count(`ref_id = ${refOrder1}`), await count(`ref_id = ${refOrder1} AND type = 'order_shipping'`)], [3, 1, 1]);
    same('removeForRef: A có 2 dòng bị xoá nhưng userIds chỉ liệt kê A một lần cùng B', sorted(removedStatus.userIds), sorted([custA.id, custB.id]));
    same('removeForRef commit: publish đúng A và B, mỗi người một lần', sorted(take().map(n => n.userId)), sorted([custA.id, custB.id]));
    const removedRest = await inTx(tx => removeForRef(tx, ['order_shipping', 'order_status'], refOrder1));
    same('removeForRef nhiều type: xoá nốt order_shipping', [removedRest.deleted, await count(`ref_id = ${refOrder1}`)], [1, 0]);
    same('removeForRef nốt: userIds và publish chỉ có A', [removedRest.userIds, take()], [[custA.id], [{ userId: custA.id }]]);
    const removedNone = await inTx(tx => removeForRef(tx, ['order_status'], refOrder1));
    same('removeForRef không còn dòng nào: { deleted: 0, userIds: [] }, không publish', [removedNone, take()], [{ deleted: 0, userIds: [] }, []]);
    same('removeForRef không đụng ref đơn khác', await count(`ref_id = ${refOrder2}`), 1);

    const final = await cleanup();
    same('dọn dữ liệu test: không còn user, sản phẩm, thông báo test, không có thông báo mồ côi', final,
      { users: 0, products: 0, notifications: 0, orphans: 0 });
    console.log(`\nOK: ${checks} kiểm tra đều đạt trên SQL Server thật (${dbName}).`);
  } finally {
    if (unsubscribe) unsubscribe();
    if (pool) {
      try {
        const left = await cleanup();
        if (left && (left.users || left.products || left.notifications)) {
          console.error('Còn dữ liệu test chưa xoá, xoá tay: firebase_uid / slug LIKE ' + UID_PREFIX + '%, ref_id từ ' + REF_BASE);
        }
      } catch (e) { console.error('Không dọn được dữ liệu test, xoá tay: firebase_uid / slug LIKE ' + UID_PREFIX + '%, ref_id từ ' + REF_BASE, e.message); }
      await pool.close();
    }
  }
}

main().catch(error => { console.error('FAIL:', error.message); process.exitCode = 1; });
