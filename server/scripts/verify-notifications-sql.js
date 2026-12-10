'use strict';
const path = require('node:path');
require('dotenv').config({ path: path.join(__dirname, '..', '.env'), quiet: true });
const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');

const dbName = process.env.DB_NAME;
if (!dbName || dbName.trim().toLowerCase() === 'breezeshopdb') throw Error('Unsafe database: đặt DB_NAME trỏ DB sao chép, không phải BreezeShopDB');
const { sql, config } = require('../db');
if (config.database !== dbName) throw Error('db.js không nhận DB_NAME');
const serverDir = path.join(__dirname, '..');
const MIGRATION = 'db/migrations/031_notifications.sql';
const UID_PREFIX = 'verify-notifications-' + process.pid + '-' + Date.now() + '-';

let pool, checks = 0;
function check(name, value) { assert.ok(value, name); checks++; console.log('PASS: ' + name); }
function same(name, actual, expected) { assert.deepEqual(actual, expected, name); checks++; console.log('PASS: ' + name); }
function node(args) {
  return execFileSync(process.execPath, args, { cwd: serverDir, env: { ...process.env, DB_NAME: dbName },
    stdio: 'pipe', maxBuffer: 4 * 1024 * 1024 });
}
async function rows(text) { return (await pool.request().query(text)).recordset; }
async function rejects(name, text, numbers = [547]) {
  let error = null;
  try { await pool.request().query(text); } catch (e) { error = e; }
  check(name + ' (lỗi ' + (error ? error.number : 'không có') + ')', error && numbers.includes(error.number));
}
async function accepts(name, text) { await pool.request().query(text); check(name, true); }
async function scalar(text) { return Object.values((await rows(text))[0])[0]; }

async function createUser(suffix) {
  return scalar(`INSERT INTO dbo.users (firebase_uid, email, display_name) OUTPUT INSERTED.id
    VALUES ('${UID_PREFIX}${suffix}', NULL, N'verify notifications ${suffix}');`);
}
const notificationSql = (userId, cols = {}) => {
  const all = { user_id: String(userId), type: "'order_status'", ref_id: '1', data: `N'{"status":"confirmed"}'`, ...cols };
  return `INSERT INTO dbo.notifications (${Object.keys(all).join(',')}) VALUES (${Object.values(all).join(',')});`;
};
async function createConversation(userId) {
  const cid = await scalar(`INSERT INTO dbo.support_conversations (user_id) OUTPUT INSERTED.id VALUES (${userId});`);
  const mid = await scalar(`INSERT INTO dbo.support_messages (conversation_id, sender_kind, body) OUTPUT INSERTED.id
    VALUES (${cid}, 'customer', N'xin chào');`);
  return { cid: String(cid), mid: String(mid) };
}

async function schemaState() {
  const columns = (await rows(`SELECT c.name, t.name AS type, c.max_length, c.scale, c.is_nullable, c.is_identity, c.collation_name
      FROM sys.columns c JOIN sys.types t ON t.user_type_id = c.user_type_id
      WHERE c.object_id = OBJECT_ID('dbo.notifications') ORDER BY c.column_id;`))
    .map(c => [c.name, c.type, c.max_length, c.scale, c.is_nullable, c.is_identity, c.collation_name]);
  const constraints = (await rows(`SELECT name, is_disabled, is_not_trusted FROM sys.check_constraints
      WHERE parent_object_id = OBJECT_ID('dbo.notifications')
    UNION ALL SELECT name, is_disabled, is_not_trusted FROM sys.foreign_keys
      WHERE parent_object_id = OBJECT_ID('dbo.notifications') OR name = 'FK_support_conversations_customer_read';`))
    .map(c => [c.name, c.is_disabled, c.is_not_trusted]).sort((a, b) => (a[0] < b[0] ? -1 : 1));
  const indexes = (await rows(`SELECT i.name, i.is_primary_key, i.has_filter, i.filter_definition,
      STRING_AGG(CONCAT(c.name, CASE WHEN ic.is_included_column = 1 THEN '+' WHEN ic.is_descending_key = 1 THEN ' DESC' ELSE '' END), ',')
        WITHIN GROUP (ORDER BY ic.is_included_column, ic.key_ordinal, c.name) AS cols
      FROM sys.indexes i JOIN sys.index_columns ic ON ic.object_id = i.object_id AND ic.index_id = i.index_id
      JOIN sys.columns c ON c.object_id = ic.object_id AND c.column_id = ic.column_id
      WHERE i.object_id = OBJECT_ID('dbo.notifications')
      GROUP BY i.name, i.is_primary_key, i.has_filter, i.filter_definition ORDER BY i.name;`))
    .map(i => [i.name, i.is_primary_key, i.has_filter, i.filter_definition, i.cols]);
  return { columns, constraints, indexes };
}

async function cleanup() {
  await pool.request().query(`DELETE FROM dbo.users WHERE firebase_uid LIKE '${UID_PREFIX}%';`);
  return (await rows(`SELECT
      (SELECT COUNT(*) FROM dbo.users WHERE firebase_uid LIKE '${UID_PREFIX}%') AS users,
      (SELECT COUNT(*) FROM dbo.notifications n WHERE NOT EXISTS (SELECT 1 FROM dbo.users u WHERE u.id = n.user_id)) AS orphans;`))[0];
}

async function main() {
  try {
    console.log('Database:', dbName);
    node(['db/run-sql.js', MIGRATION]);
    pool = await new sql.ConnectionPool(config).connect();
    same('đang nối đúng DB_NAME', await scalar('SELECT DB_NAME() AS db;'), dbName);
    check('031 lần 1: có dbo.notifications', await scalar("SELECT OBJECT_ID('dbo.notifications','U') AS id;"));
    const first = await schemaState();
    node(['db/run-sql.js', MIGRATION]);
    same('031 lần 2 chạy lại không lỗi, schema giữ nguyên', await schemaState(), first);

    same('cột dbo.notifications đúng kiểu / NULL / IDENTITY / collation', first.columns, [
      ['id', 'bigint', 8, 0, false, true, null],
      ['user_id', 'int', 4, 0, false, false, null],
      ['type', 'varchar', 30, 0, false, false, 'Latin1_General_100_BIN2'],
      ['ref_id', 'bigint', 8, 0, false, false, null],
      ['data', 'nvarchar', 2000, 0, false, false, first.columns[4][6]],
      ['read_at', 'datetime2', 7, 3, true, false, null],
      ['created_at', 'datetime2', 7, 3, false, false, null],
    ]);
    same('CHECK + FK đủ, đang bật và trusted', first.constraints, [
      ['CK_notifications_data', false, false], ['CK_notifications_read', false, false], ['CK_notifications_type', false, false],
      ['FK_notifications_user', false, false], ['FK_support_conversations_customer_read', false, false]]);
    same('index: PK, danh sách (DESC + INCLUDE), chưa đọc (lọc), tham chiếu', first.indexes, [
      ['IX_notifications_ref', false, false, null, 'type,ref_id'],
      ['IX_notifications_unread', false, true, '([read_at] IS NULL)', 'user_id,type,read_at+'],
      ['IX_notifications_user_list', false, false, null, 'user_id,id DESC,created_at+,read_at+,ref_id+,type+'],
      ['PK_notifications', true, false, null, 'id']]);
    same('FK_notifications_user: users(id) ON DELETE CASCADE', (await rows(`SELECT OBJECT_NAME(referenced_object_id) AS ref,
        delete_referential_action_desc AS action FROM sys.foreign_keys WHERE name = 'FK_notifications_user';`))[0],
      { ref: 'users', action: 'CASCADE' });
    same('FK_support_conversations_customer_read: (id, customer_read_message_id) -> support_messages(conversation_id, id) NO ACTION',
      await rows(`SELECT pc.name AS col, rc.name AS ref_col, OBJECT_NAME(fk.referenced_object_id) AS ref, fk.delete_referential_action_desc AS action
        FROM sys.foreign_keys fk JOIN sys.foreign_key_columns k ON k.constraint_object_id = fk.object_id
        JOIN sys.columns pc ON pc.object_id = k.parent_object_id AND pc.column_id = k.parent_column_id
        JOIN sys.columns rc ON rc.object_id = k.referenced_object_id AND rc.column_id = k.referenced_column_id
        WHERE fk.name = 'FK_support_conversations_customer_read' ORDER BY k.constraint_column_id;`),
      [{ col: 'id', ref_col: 'conversation_id', ref: 'support_messages', action: 'NO_ACTION' },
        { col: 'customer_read_message_id', ref_col: 'id', ref: 'support_messages', action: 'NO_ACTION' }]);
    same('support_conversations.customer_read_message_id BIGINT NULL', (await rows(`SELECT t.name AS type, c.is_nullable
        FROM sys.columns c JOIN sys.types t ON t.user_type_id = c.user_type_id
        WHERE c.object_id = OBJECT_ID('dbo.support_conversations') AND c.name = 'customer_read_message_id';`))[0],
      { type: 'bigint', is_nullable: true });

    const userA = await createUser('a'), userB = await createUser('b');
    for (const type of ['order_status', 'order_shipping', 'review_new']) {
      await accepts('nhận type ' + type, notificationSql(userA, { type: `'${type}'` }));
    }
    await accepts('nhận thông báo của user B', notificationSql(userB));
    same('created_at tự điền, read_at mặc định NULL', (await rows(`SELECT COUNT(*) AS n,
        SUM(CASE WHEN created_at IS NULL THEN 1 ELSE 0 END) AS no_created, SUM(CASE WHEN read_at IS NULL THEN 1 ELSE 0 END) AS unread
        FROM dbo.notifications WHERE user_id = ${userA};`))[0], { n: 3, no_created: 0, unread: 3 });
    await rejects('CHECK type chặn loại lạ', notificationSql(userA, { type: "'promo'" }));
    await rejects('CHECK type phân biệt hoa thường (BIN2)', notificationSql(userA, { type: "'Order_Status'" }));
    await rejects('CHECK ISJSON chặn chuỗi không phải JSON', notificationSql(userA, { data: "N'not json'" }));
    await rejects('CHECK ISJSON chặn chuỗi rỗng', notificationSql(userA, { data: "N''" }));
    await rejects('CHECK read_at >= created_at chặn read_at trước created_at',
      notificationSql(userA, { created_at: 'SYSUTCDATETIME()', read_at: 'DATEADD(SECOND, -1, SYSUTCDATETIME())' }));
    await accepts('read_at = created_at được nhận',
      notificationSql(userA, { created_at: "CAST('2030-01-01T10:00:00.000' AS DATETIME2(3))", read_at: "CAST('2030-01-01T10:00:00.000' AS DATETIME2(3))" }));
    const missingUser = await scalar('SELECT ISNULL(MAX(id), 0) + 1000000 AS id FROM dbo.users;');
    await rejects('FK chặn user_id không tồn tại', notificationSql(missingUser));
    await rejects('NOT NULL chặn data NULL', notificationSql(userA, { data: 'NULL' }), [515]);

    const convA = await createConversation(userA), convB = await createConversation(userB);
    await rejects('FK customer_read chặn tin của hội thoại khác',
      `UPDATE dbo.support_conversations SET customer_read_message_id = ${convB.mid} WHERE id = ${convA.cid};`);
    await rejects('FK customer_read chặn id tin không tồn tại',
      `UPDATE dbo.support_conversations SET customer_read_message_id = ${convA.mid} + 1000000 WHERE id = ${convA.cid};`);
    await accepts('customer_read_message_id trỏ tin của chính hội thoại được nhận',
      `UPDATE dbo.support_conversations SET customer_read_message_id = ${convA.mid} WHERE id = ${convA.cid};`);
    await accepts('admin_read_message_id cùng lúc trỏ tin của hội thoại B được nhận',
      `UPDATE dbo.support_conversations SET admin_read_message_id = ${convB.mid}, customer_read_message_id = ${convB.mid} WHERE id = ${convB.cid};`);

    await accepts('xoá user A (có thông báo + hội thoại đang có customer_read_message_id)', `DELETE FROM dbo.users WHERE id = ${userA};`);
    same('xoá user A: thông báo của A bị xoá theo', await scalar(`SELECT COUNT(*) AS n FROM dbo.notifications WHERE user_id = ${userA};`), 0);
    same('xoá user A: hội thoại của A bị xoá theo', await scalar(`SELECT COUNT(*) AS n FROM dbo.support_conversations WHERE id = ${convA.cid};`), 0);
    same('xoá user A: thông báo của user B còn nguyên', await scalar(`SELECT COUNT(*) AS n FROM dbo.notifications WHERE user_id = ${userB};`), 1);
    same('xoá user A: hội thoại của user B còn nguyên', await scalar(`SELECT COUNT(*) AS n FROM dbo.support_conversations WHERE id = ${convB.cid};`), 1);

    same('dọn dữ liệu test: không còn user test, không có thông báo mồ côi', await cleanup(), { users: 0, orphans: 0 });
    console.log(`\nOK: ${checks} kiểm tra đều đạt trên SQL Server thật (${dbName}).`);
  } finally {
    if (pool) {
      try {
        const left = await cleanup();
        if (left.users) console.error('Còn user test chưa xoá, xoá tay: firebase_uid LIKE ' + UID_PREFIX + '%');
      } catch (e) { console.error('Không dọn được dữ liệu test, xoá tay: firebase_uid LIKE ' + UID_PREFIX + '%', e.message); }
      await pool.close();
    }
  }
}

main().catch(error => { console.error('FAIL:', error.message); process.exitCode = 1; });
