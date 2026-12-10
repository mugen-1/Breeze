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

const UID_PREFIX = 'verify-support-unread-' + process.pid + '-' + Date.now() + '-';
const tokens = new Map();
const notices = [];
let pool, server, base, unsubscribe, checks = 0;

function same(label, actual, expected) { assert.deepEqual(actual, expected, label); checks++; console.log('PASS: ' + label); }
function check(label, value) { same(label, !!value, true); }
async function rows(text) { return (await pool.request().query(text)).recordset; }
async function scalar(text) { return Object.values((await rows(text))[0])[0]; }
const message = text => ({ text, clientMessageId: randomUUID() });
const take = () => notices.splice(0);

async function call(method, url, token, body, headers = {}) {
  const response = await fetch(base + '/api/' + url, {
    method,
    headers: { ...(token ? { Authorization: 'Bearer ' + token } : {}), ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}), ...headers },
    body: body === undefined ? undefined : JSON.stringify(body),
    signal: AbortSignal.timeout(10000),
  });
  return { status: response.status, body: await response.json(), cookie: response.headers.get('set-cookie') };
}
async function createUser(name, role = 'customer') {
  const uid = UID_PREFIX + name;
  tokens.set(name, uid);
  return scalar(`INSERT INTO dbo.users (firebase_uid, email, display_name, role) OUTPUT INSERTED.id
    VALUES ('${uid}', NULL, N'verify support unread ${name}', '${role}');`);
}
const send = (token, text) => call('POST', 'support/messages', token, message(text));
const route = cid => 'admin/support/conversations/' + cid;
const reply = (cid, text) => call('POST', route(cid) + '/messages', 'admin', message(text));
const readAs = (token, messageId) => call('POST', 'support/read', token, { messageId });
const customerCount = async token => (await call('GET', 'support/unread', token)).body.unread;
const adminCount = async (token = 'admin') => (await call('GET', 'admin/support/unread', token)).body.unread;
const cursorOf = uid => scalar(`SELECT CONVERT(VARCHAR(20), customer_read_message_id) AS v FROM dbo.support_conversations WHERE user_id = ${uid};`);
const conversationOf = uid => scalar(`SELECT CONVERT(VARCHAR(20), id) AS v FROM dbo.support_conversations WHERE user_id = ${uid};`);
const sqlCustomerUnread = uid => scalar(`SELECT COUNT(*) AS n FROM dbo.support_messages m
  JOIN dbo.support_conversations c ON c.id = m.conversation_id
  WHERE c.user_id = ${uid} AND m.sender_kind = 'admin' AND m.id > ISNULL(c.customer_read_message_id, 0);`);
const sqlAdminUnread = () => scalar(`SELECT COUNT(DISTINCT c.id) AS n FROM dbo.support_conversations c
  JOIN dbo.support_messages m ON m.conversation_id = c.id AND m.sender_kind = 'customer' AND m.id > ISNULL(c.admin_read_message_id, 0)
  WHERE c.user_id IS NOT NULL OR EXISTS (SELECT 1 FROM dbo.support_guest_sessions g
    WHERE g.conversation_id = c.id AND g.revoked_at IS NULL AND g.expires_at > SYSUTCDATETIME());`);
async function inboxUnread() {
  let page = 1, total = 0, pages = 1;
  while (page <= pages) {
    const body = (await call('GET', 'admin/support/conversations?limit=100&page=' + page, 'admin')).body;
    pages = body.totalPages;
    total += body.conversations.filter(c => c.unread).length;
    page++;
  }
  return total;
}
async function guestStart(name, text) {
  const result = await call('POST', 'support/guest-session', null,
    { ...message(text), name: 'Khách ' + name, email: UID_PREFIX + name + '@example.test' });
  const cookie = String(result.cookie).split(';')[0];
  return { status: result.status, cid: result.body.conversationId, mid: result.body.message.id, cookie };
}
const merge = (token, cookie) => call('POST', 'support/session', token, {}, { Cookie: cookie });
const state = async () => (await rows(`SELECT CONVERT(VARCHAR(20), c.id) AS cid, CONVERT(VARCHAR(20), c.customer_read_message_id) AS cursor_id,
  (SELECT COUNT(*) FROM dbo.support_messages m WHERE m.conversation_id = c.id) AS messages
  FROM dbo.support_conversations c WHERE c.user_id IN (SELECT id FROM dbo.users WHERE firebase_uid LIKE '${UID_PREFIX}%') ORDER BY c.id;`));

const seenUserIds = new Set();
async function cleanup() {
  if (!pool) return null;
  const known = [...(await rows(`SELECT id FROM dbo.users WHERE firebase_uid LIKE '${UID_PREFIX}%';`)).map(r => r.id)];
  for (const id of known) seenUserIds.add(id);
  await pool.request().query(`
    DELETE FROM dbo.support_conversations WHERE id IN (SELECT conversation_id FROM dbo.support_guest_sessions WHERE email LIKE '${UID_PREFIX}%')
      OR user_id IN (SELECT id FROM dbo.users WHERE firebase_uid LIKE '${UID_PREFIX}%');
    DELETE FROM dbo.support_admin_actors WHERE original_user_id IN (SELECT id FROM dbo.users WHERE firebase_uid LIKE '${UID_PREFIX}%');
    DELETE FROM dbo.users WHERE firebase_uid LIKE '${UID_PREFIX}%';`);
  const ids = [...seenUserIds].concat(-1).join(',');
  return (await rows(`SELECT
    (SELECT COUNT(*) FROM dbo.users WHERE firebase_uid LIKE '${UID_PREFIX}%') AS users,
    (SELECT COUNT(*) FROM dbo.support_guest_sessions WHERE email LIKE '${UID_PREFIX}%') AS guests,
    (SELECT COUNT(*) FROM dbo.support_conversations WHERE user_id IN (${ids})) AS conversations,
    (SELECT COUNT(*) FROM dbo.support_admin_actors WHERE original_user_id IN (${ids})) AS actors;`))[0];
}

async function main() {
  try {
    console.log('Database:', dbName);
    pool = await new sql.ConnectionPool(config).connect();
    same('đang nối đúng DB_NAME', await scalar('SELECT DB_NAME() AS db;'), dbName);
    check('có cột customer_read_message_id (đã chạy migration 031 trên DB này)',
      await scalar("SELECT COUNT(*) AS n FROM sys.columns WHERE object_id = OBJECT_ID('dbo.support_conversations') AND name = 'customer_read_message_id';"));
    require.cache[require.resolve('../db')].exports = { ...db, getPool: async () => pool };
    require.cache[require.resolve('../firebase')] = { exports: { getAuth: () => ({ verifyIdToken: async (token, revoked) => {
      assert.equal(revoked, true);
      if (!tokens.has(token)) throw Error('Rejected fixture token');
      return { uid: tokens.get(token) };
    } }) } };
    process.env.ADMIN_EMAILS = '';
    const app = express();
    app.use(express.json({ limit: '100kb' }));
    app.use('/api/support', require('../routes/support'));
    app.use('/api/admin', require('../routes/admin'));
    server = app.listen(0, '127.0.0.1');
    await new Promise(resolve => server.once('listening', resolve));
    base = 'http://127.0.0.1:' + server.address().port;
    unsubscribe = require('../lib/support-events').hub.subscribe(n => notices.push(n));

    const userA = await createUser('a'), userB = await createUser('b');
    await createUser('c');
    await createUser('admin', 'admin');
    await createUser('staff', 'staff');

    same('khách chưa có hội thoại: GET /support/unread = 0', (await call('GET', 'support/unread', 'c')).body, { unread: 0 });
    same('khách chưa có hội thoại: GET /support/conversation vẫn { conversation: null }', (await call('GET', 'support/conversation', 'c')).body, { conversation: null });
    const noConversation = await readAs('c', '1');
    same('khách chưa có hội thoại: đánh dấu đã đọc -> 404 SUPPORT_NOT_FOUND', [noConversation.status, noConversation.body.code], [404, 'SUPPORT_NOT_FOUND']);

    const adminBase = await adminCount();
    same('adminUnread khớp COUNT thực trước khi thêm dữ liệu test', adminBase, await sqlAdminUnread());
    same('adminUnread khớp số hội thoại unread trong hộp thư', adminBase, await inboxUnread());

    const first = (await send('a', 'Tin đầu của khách A')).body;
    const cidA = first.conversationId, m1 = first.message.id;
    check('hội thoại có tin system first_wait (để kiểm tin system không tính)', first.systemMessage);
    same('tin của chính khách và tin system không làm tăng unread khách', [await customerCount('a'), await sqlCustomerUnread(userA)], [0, 0]);
    same('tin khách mới làm adminUnread tăng 1 hội thoại, khớp COUNT thực và hộp thư',
      [await adminCount(), await sqlAdminUnread(), await inboxUnread()], [adminBase + 1, adminBase + 1, adminBase + 1]);

    const r1 = (await reply(cidA, 'Admin trả lời 1')).body.message.id, r2 = (await reply(cidA, 'Admin trả lời 2')).body.message.id;
    same('admin trả lời: unread khách tăng theo số tin admin', [await customerCount('a'), await sqlCustomerUnread(userA)], [2, 2]);
    const current = (await call('GET', 'support/conversation', 'a')).body;
    same('GET /support/conversation của khách có customerReadMessageId và unread', [current.customerReadMessageId, current.unread], [null, 2]);
    same('GET /support/conversation giữ nguyên trường conversation cũ', Object.keys(current.conversation).sort(), ['createdAt', 'id', 'kind', 'updatedAt']);
    const history = (await call('GET', 'support/conversation/messages', 'a')).body;
    same('history của khách có customerReadMessageId và unread', [history.customerReadMessageId, history.unread], [null, 2]);
    check('history của khách không lộ readMessageId của admin', !('readMessageId' in history) && !('messageCount' in history));
    const adminHistory = (await call('GET', route(cidA) + '/messages', 'admin')).body;
    check('history của admin giữ nguyên: không có trường của khách', !('customerReadMessageId' in adminHistory) && !('unread' in adminHistory) && 'readMessageId' in adminHistory && 'messageCount' in adminHistory);
    same('admin reply không đổi adminUnread (khách vẫn chưa được đọc)', await adminCount(), adminBase + 1);

    take();
    const adminBeforeRead = await adminCount();
    const read1 = await readAs('a', r1);
    same('khách đọc đến r1: con trỏ tiến, còn 1 tin chưa đọc', [read1.status, read1.body], [200, { conversationId: cidA, readMessageId: r1, unread: 1 }]);
    same('con trỏ SQL = r1, GET /support/unread = 1', [await cursorOf(userA), await customerCount('a')], [r1, 1]);
    same('đọc thành công publish đúng một thông báo audience customer', take(), [{ audience: 'customer', conversationId: cidA, customerId: userA }]);
    same('khách đọc không làm đổi adminUnread', await adminCount(), adminBeforeRead);

    const backwards = await readAs('a', m1);
    same('đánh dấu tin cũ hơn không lùi con trỏ', [backwards.status, backwards.body.readMessageId, backwards.body.unread, await cursorOf(userA)], [200, r1, 1, r1]);
    same('đánh dấu lùi không publish', take(), []);
    const repeated = await readAs('a', r1);
    same('đọc lại đúng mốc hiện tại giữ nguyên và không publish', [repeated.body, take()], [{ conversationId: cidA, readMessageId: r1, unread: 1 }, []]);

    const read2 = await readAs('a', r2);
    same('đọc đến r2: unread về 0', [read2.body.readMessageId, read2.body.unread, await customerCount('a'), await sqlCustomerUnread(userA)], [r2, 0, 0, 0]);
    take();

    const r3 = (await reply(cidA, 'Admin trả lời 3')).body.message.id;
    same('admin trả lời thêm: unread khách tăng lại 1', [await customerCount('a'), await sqlCustomerUnread(userA)], [1, 1]);
    const racing = await Promise.all([readAs('a', r3), readAs('a', r1)]);
    same('hai lần đọc song song đều thành công', racing.map(r => r.status), [200, 200]);
    same('con trỏ dừng ở r3, không bao giờ lùi dù hai yêu cầu chạy song song', [await cursorOf(userA), await customerCount('a')], [r3, 0]);
    take();

    const onB = (await send('b', 'Tin của khách B')).body;
    const stateBefore = await state();
    const crossA = await readAs('a', onB.message.id), crossB = await readAs('b', m1);
    same('khách A dùng tin của hội thoại B: 404 SUPPORT_NOT_FOUND', [crossA.status, crossA.body.code], [404, 'SUPPORT_NOT_FOUND']);
    same('khách B dùng tin của hội thoại A: 404 SUPPORT_NOT_FOUND', [crossB.status, crossB.body.code], [404, 'SUPPORT_NOT_FOUND']);
    same('id tin không tồn tại: 404', (await readAs('a', '9223372036854775807')).status, 404);
    same('các yêu cầu bị từ chối không đổi con trỏ, không publish', [await state(), take().filter(n => n.audience === 'customer')], [stateBefore, []]);

    const guestRead = await call('POST', 'support/read', null, { messageId: m1 });
    same('khách vãng lai đánh dấu đã đọc: 401', [guestRead.status, guestRead.body.code], [401, 'SUPPORT_AUTH_REQUIRED']);
    same('khách vãng lai đọc số chưa đọc: 401', (await call('GET', 'support/unread', null)).status, 401);
    same('token không hợp lệ: 401', [(await readAs('invalid', m1)).status, (await call('GET', 'support/unread', 'invalid')).status], [401, 401]);
    const adminRead = await readAs('admin', m1);
    same('phía quản trị đánh dấu đã đọc kiểu khách: 403 SUPPORT_CUSTOMER_ONLY', [adminRead.status, adminRead.body.code], [403, 'SUPPORT_CUSTOMER_ONLY']);
    same('phía quản trị đọc /support/unread của khách: 403', [(await call('GET', 'support/unread', 'admin')).status, (await call('GET', 'support/unread', 'staff')).status], [403, 403]);
    same('khách không dùng được /admin/support/unread: 403', (await call('GET', 'admin/support/unread', 'a')).status, 403);
    same('chưa đăng nhập không dùng được /admin/support/unread: 401', (await call('GET', 'admin/support/unread', null)).status, 401);
    same('staff dùng được /admin/support/unread, cùng số với admin', [(await call('GET', 'admin/support/unread', 'staff')).status, await adminCount('staff')], [200, await adminCount()]);

    for (const body of [{}, { messageId: 1 }, { messageId: '0' }, { messageId: ['1'] }, { messageId: r3, userId: userB },
      { messageId: r3, messageCount: '3' }, { messageId: r3, unread: 0 }]) {
      same('đầu vào sai/giả mạo ' + JSON.stringify(body) + ' -> 400', (await call('POST', 'support/read', 'a', body)).status, 400);
    }
    same('/support/read từ chối tham số trên URL', (await call('POST', 'support/read?messageId=' + r3, 'a', { messageId: r3 })).status, 400);
    same('/support/unread từ chối tham số trên URL', (await call('GET', 'support/unread?userId=' + userB, 'a')).status, 400);
    same('/admin/support/unread từ chối tham số trên URL', (await call('GET', 'admin/support/unread?x=1', 'admin')).status, 400);
    same('/support/read từ chối Origin lạ', (await call('POST', 'support/read', 'a', { messageId: r3 }, { Origin: 'https://untrusted.example' })).status, 403);
    same('/support/read yêu cầu JSON', (await call('POST', 'support/read', 'a', { messageId: r3 }, { 'Content-Type': 'text/plain' })).status, 415);
    same('mọi yêu cầu bị từ chối không đổi con trỏ', [await cursorOf(userA), await cursorOf(userB)], [r3, null]);

    const beforeAdminRead = await adminCount();
    await call('POST', route(cidA) + '/read', 'admin', { messageId: m1 });
    same('admin đọc hội thoại A: adminUnread giảm 1, khớp COUNT thực và hộp thư',
      [await adminCount(), await sqlAdminUnread(), await inboxUnread()], [beforeAdminRead - 1, beforeAdminRead - 1, beforeAdminRead - 1]);
    same('admin đọc không làm đổi unread của khách', [await customerCount('a'), await cursorOf(userA)], [0, r3]);

    const guest1 = await guestStart('g1', 'Khách vãng lai 1');
    same('khách vãng lai tạo hội thoại', guest1.status, 201);
    const h1 = (await reply(guest1.cid, 'Admin trả lời khách vãng lai 1')).body.message.id;
    const h2 = (await reply(guest1.cid, 'Admin trả lời khách vãng lai 2')).body.message.id;
    const guestHistory = (await call('GET', 'support/conversation/messages', null, undefined, { Cookie: guest1.cookie })).body;
    same('response của khách vãng lai giữ nguyên, không có trường chưa đọc', Object.keys(guestHistory).sort(), ['conversation', 'historyRevision', 'messages', 'nextBefore']);
    const guestCurrent = (await call('GET', 'support/conversation', null, undefined, { Cookie: guest1.cookie })).body;
    same('GET /support/conversation của khách vãng lai chỉ có conversation', Object.keys(guestCurrent), ['conversation']);
    const userD = await createUser('d');
    same('tài khoản chưa có hội thoại: unread = 0 trước khi gộp', await customerCount('d'), 0);
    const adopted = await merge('d', guest1.cookie);
    same('nhận hội thoại khách vãng lai vào tài khoản chưa có hội thoại', [adopted.status, adopted.body.merged, adopted.body.conversationId], [200, true, guest1.cid]);
    same('gộp: tin admin khách đã thấy khi còn là khách không thành chưa đọc', [await customerCount('d'), await sqlCustomerUnread(userD)], [0, 0]);
    same('gộp: con trỏ = tin admin mới nhất của hội thoại nhận về', await cursorOf(userD), h2);
    const adoptedHistory = (await call('GET', 'support/conversation/messages', 'd')).body;
    same('history sau gộp báo customerReadMessageId và unread = 0', [adoptedHistory.customerReadMessageId, adoptedHistory.unread], [h2, 0]);
    check('h1 và h2 vẫn nằm trong hội thoại sau gộp', [h1, h2].every(id => adoptedHistory.messages.some(m => m.id === id)));
    await reply(guest1.cid, 'Admin trả lời sau khi gộp');
    same('tin admin đến sau khi gộp vẫn tính là chưa đọc', await customerCount('d'), 1);

    const guest2 = await guestStart('g2', 'Khách vãng lai 2');
    const guestSeen = (await reply(guest2.cid, 'Admin trả lời khách vãng lai (cũ)')).body.message.id;
    const userE = await createUser('e');
    const eFirst = (await send('e', 'Tin của tài khoản E')).body;
    const e1 = (await reply(eFirst.conversationId, 'E: tin admin 1')).body.message.id;
    await readAs('e', e1);
    const e2 = (await reply(eFirst.conversationId, 'E: tin admin 2')).body.message.id;
    same('trước gộp: tài khoản có hội thoại, 1 tin admin chưa đọc', [await customerCount('e'), await cursorOf(userE)], [1, e1]);
    const joined = await merge('e', guest2.cookie);
    same('gộp vào hội thoại sẵn có', [joined.status, joined.body.merged, joined.body.conversationId], [200, true, eFirst.conversationId]);
    same('gộp vào hội thoại có sẵn: tin admin khách đã thấy không thành chưa đọc, tin chưa đọc của tài khoản vẫn giữ',
      [await customerCount('e'), await sqlCustomerUnread(userE), await cursorOf(userE)], [1, 1, e1]);
    check('guestSeen đã nằm trong hội thoại đích và nhỏ hơn e2', BigInt(guestSeen) < BigInt(e2) &&
      (await call('GET', 'support/conversation/messages', 'e')).body.messages.some(m => m.id === guestSeen));

    const userF = await createUser('f');
    const fFirst = (await send('f', 'Tin của tài khoản F')).body;
    await reply(fFirst.conversationId, 'F: tin admin chưa đọc');
    same('trước gộp: F có 1 tin admin chưa đọc', await customerCount('f'), 1);
    const guest3 = await guestStart('g3', 'Khách vãng lai 3');
    const guestLater = (await reply(guest3.cid, 'Admin trả lời khách vãng lai (mới hơn)')).body.message.id;
    const mixed = await merge('f', guest3.cookie);
    same('gộp khi tin khách đã thấy mới hơn tin chưa đọc của tài khoản: gộp thành công', [mixed.status, mixed.body.merged], [200, true]);
    same('gộp khi hai tập đã đọc xen kẽ: ưu tiên tin khách đã thấy, con trỏ đặt đúng tin admin mới nhất của khách vãng lai',
      [await cursorOf(userF), await customerCount('f'), await sqlCustomerUnread(userF)], [guestLater, 0, 0]);

    const guest4 = await guestStart('g4', 'Khách vãng lai 4');
    await reply(guest4.cid, 'Admin trả lời khách vãng lai 4');
    const userG = await createUser('g');
    const gFirst = (await send('g', 'Tin của tài khoản G')).body;
    const gHistory = (await call('GET', 'support/conversation/messages', 'g')).body;
    const gSystem = gHistory.messages.find(m => m.kind === 'system').id;
    same('khách đánh dấu đã đọc chính tin system của mình', (await readAs('g', gSystem)).body.readMessageId, gSystem);
    const gMerge = await merge('g', guest4.cookie);
    same('gộp khi con trỏ trỏ vào tin system bị xoá lúc gộp: vẫn thành công (không vỡ khoá ngoại)', [gMerge.status, gMerge.body.merged], [200, true]);
    const gCursor = await cursorOf(userG);
    check('con trỏ sau gộp trỏ tin còn tồn tại trong hội thoại đích', gCursor && await scalar(`SELECT COUNT(*) AS n FROM dbo.support_messages
      WHERE conversation_id = ${gFirst.conversationId} AND id = ${gCursor};`));
    same('con trỏ không còn là tin system đã bị xoá', gCursor === gSystem, false);
    same('gộp xong: unread khớp COUNT thực', [await customerCount('g'), await sqlCustomerUnread(userG)], [0, 0]);

    const unreadAfter = await adminCount();
    same('adminUnread vẫn khớp COUNT thực và hộp thư ở cuối', [unreadAfter, await sqlAdminUnread()], [await sqlAdminUnread(), await inboxUnread()]);

    const final = await cleanup();
    same('dọn dữ liệu test: không còn user, phiên khách, hội thoại, actor admin của test', final, { users: 0, guests: 0, conversations: 0, actors: 0 });
    console.log(`\nOK: ${checks} kiểm tra đều đạt trên SQL Server thật (${dbName}).`);
  } finally {
    if (unsubscribe) unsubscribe();
    try { if (server) await new Promise(resolve => server.close(resolve)); } catch (_) { void 0; }
    if (pool) {
      try {
        const left = await cleanup();
        if (left && (left.users || left.guests)) console.error('Còn dữ liệu test chưa xoá, xoá tay: firebase_uid / email LIKE ' + UID_PREFIX + '%');
      } catch (e) { console.error('Không dọn được dữ liệu test, xoá tay: firebase_uid / email LIKE ' + UID_PREFIX + '%', e.message); }
      await pool.close();
    }
  }
}

main().catch(error => { console.error('FAIL:', error.stack || error.message); process.exitCode = 1; });
