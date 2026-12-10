'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const FILE = '031_notifications.sql';
const raw = fs.readFileSync(path.join(__dirname, '..', 'db', 'migrations', FILE), 'utf8');
const code = raw.replace(/\/\*[\s\S]*?\*\//g, '').replace(/--[^\n]*/g, '');
const flat = code.replace(/\s+/g, ' ');
const setup = fs.readFileSync(path.join(__dirname, '..', 'scripts', 'setup-db.js'), 'utf8');
const tableOf = name => {
  const start = code.indexOf('CREATE TABLE dbo.' + name + ' (');
  assert.ok(start >= 0, 'thiếu CREATE TABLE dbo.' + name);
  return code.slice(start, code.indexOf('\n        );', start));
};

test('031 đăng ký trong setup-db.js ngay sau 030, không destructive', () => {
  const at30 = setup.indexOf("file: 'db/migrations/030_flash_sales.sql'");
  const at31 = setup.indexOf(`file: 'db/migrations/${FILE}'`);
  assert.ok(at30 >= 0 && at31 > at30, 'setup-db.js phải đăng ký 031 sau 030');
  const between = setup.slice(setup.indexOf('}', at30) + 1, at31);
  assert.doesNotMatch(between, /file:/, '031 phải đứng ngay sau 030');
  const entry = setup.slice(at31, setup.indexOf('}', at31));
  assert.doesNotMatch(entry, /destructive/);
});

test('--before-variants bỏ qua cả 030 và 031 (cần bảng CSKH của 020), vẫn chạy 011', () => {
  const m = setup.match(/if \(BEFORE_VARIANTS && (\/.+\/)\.test\(\w+\.file\)\)/);
  assert.ok(m, 'không tìm thấy regex BEFORE_VARIANTS');
  const re = new RegExp(m[1].slice(1, -1));
  for (const f of ['020_customer_support', '030_flash_sales', FILE.replace('.sql', '')]) {
    assert.ok(re.test(`db/migrations/${f}.sql`), f + ' phải bị bỏ qua');
  }
  for (const f of ['001_cart_items', '011_inventory_movements']) {
    assert.ok(!re.test(`db/migrations/${f}.sql`), f + ' vẫn phải chạy');
  }
});

test('--fresh gỡ notifications và FK customer_read trước khi DROP support_messages và users', () => {
  const list = setup.slice(setup.indexOf('const DROP_DEPENDENTS_SQL = ['), setup.indexOf('].join(', setup.indexOf('const DROP_DEPENDENTS_SQL = [')));
  const notif = list.indexOf("IF OBJECT_ID('dbo.notifications','U') IS NOT NULL DROP TABLE dbo.notifications;");
  const fk = list.indexOf("ALTER TABLE dbo.support_conversations DROP CONSTRAINT FK_support_conversations_customer_read;");
  const messages = list.indexOf("IF OBJECT_ID('dbo.support_messages','U') IS NOT NULL DROP TABLE dbo.support_messages;");
  assert.ok(notif >= 0, 'DROP_DEPENDENTS_SQL phải DROP dbo.notifications');
  assert.ok(fk >= 0 && messages > fk, 'FK_support_conversations_customer_read phải gỡ trước khi DROP support_messages');
  assert.match(list, /IF EXISTS \(SELECT 1 FROM sys\.foreign_keys WHERE name='FK_support_conversations_customer_read' AND parent_object_id=OBJECT_ID\('dbo\.support_conversations'\)\)/);
  const dropDependents = setup.indexOf('file: TMP_SQL, destructive: true');
  const schema = setup.indexOf("file: 'db/schema.sql'");
  assert.ok(dropDependents >= 0 && schema > dropDependents, 'lệnh gỡ bảng phụ thuộc phải chạy trước schema.sql (DROP users)');
});

test('031 idempotent: XACT_ABORT + TRY/CATCH, kiểm tồn tại trước khi tạo, không sửa/xoá dữ liệu', () => {
  assert.match(code, /^SET XACT_ABORT ON;$/m);
  assert.match(code, /BEGIN TRY\s+BEGIN TRANSACTION;/);
  assert.match(code, /COMMIT TRANSACTION;\s+END TRY/);
  assert.match(code, /BEGIN CATCH\s+IF @@TRANCOUNT > 0 ROLLBACK TRANSACTION;\s+THROW;\s+END CATCH;/);
  assert.match(code, /IF OBJECT_ID\('dbo\.notifications', 'U'\) IS NULL\s+CREATE TABLE dbo\.notifications \(/);
  for (const ix of ['IX_notifications_user_list', 'IX_notifications_unread', 'IX_notifications_ref']) {
    assert.match(code, new RegExp(`IF NOT EXISTS \\(SELECT 1 FROM sys\\.indexes\\s+WHERE name = '${ix}' AND object_id = OBJECT_ID\\('dbo\\.notifications'\\)\\)`), ix);
  }
  assert.match(code, /IF COL_LENGTH\('dbo\.support_conversations', 'customer_read_message_id'\) IS NULL\s+ALTER TABLE dbo\.support_conversations ADD customer_read_message_id BIGINT NULL;/);
  assert.match(code, /IF NOT EXISTS \(SELECT 1 FROM sys\.foreign_keys\s+WHERE name = 'FK_support_conversations_customer_read' AND parent_object_id = OBJECT_ID\('dbo\.support_conversations'\)\)/);
  assert.doesNotMatch(code, /\bUPDATE\s+dbo\.|\bDELETE\s+FROM\b|\bTRUNCATE\b|\bINSERT\b|\bDROP\b|\bMERGE\b/i);
  assert.doesNotMatch(code, /audit_logs/);
});

test('031 THROW khi thiếu dbo.users, dbo.support_conversations, dbo.support_messages', () => {
  for (const t of ['users', 'support_conversations', 'support_messages']) {
    assert.match(code, new RegExp(`IF OBJECT_ID\\('dbo\\.${t}', 'U'\\) IS NULL\\s+THROW 5\\d{4}, '[^']+', 1;`), t);
  }
  const numbers = code.match(/THROW (5\d{4})/g);
  assert.equal(new Set(numbers).size, 3, 'mỗi bảng phụ thuộc một mã lỗi riêng');
  const firstCreate = code.indexOf('CREATE TABLE');
  assert.ok(code.lastIndexOf('THROW 5', firstCreate) >= 0 && code.indexOf('THROW 5', firstCreate) < 0, 'kiểm phụ thuộc trước khi tạo bảng');
});

test('notifications: cột, kiểu, NULL / NOT NULL, mặc định created_at', () => {
  const table = tableOf('notifications');
  assert.match(table, /\bid\s+BIGINT IDENTITY\(1,1\) NOT NULL CONSTRAINT PK_notifications PRIMARY KEY/);
  assert.match(table, /\buser_id\s+INT\s+NOT NULL/);
  assert.match(table, /\btype\s+VARCHAR\(30\) COLLATE Latin1_General_100_BIN2 NOT NULL/);
  assert.match(table, /\bref_id\s+BIGINT\s+NOT NULL/);
  assert.match(table, /\bdata\s+NVARCHAR\(1000\)\s+NOT NULL/);
  assert.match(table, /\bread_at\s+DATETIME2\(3\)\s+NULL/);
  assert.match(table, /\bcreated_at\s+DATETIME2\(3\)\s+NOT NULL CONSTRAINT DF_notifications_created_at DEFAULT SYSUTCDATETIME\(\)/);
  const columns = table.match(/^\s{12}(\w+)\s/gm).map(s => s.trim()).filter(c => c !== 'CONSTRAINT');
  assert.deepEqual(columns, ['id', 'user_id', 'type', 'ref_id', 'data', 'read_at', 'created_at']);
});

test('notifications: chỉ FK user_id -> users ON DELETE CASCADE, ref_id không có FK', () => {
  const table = tableOf('notifications');
  assert.match(table, /CONSTRAINT FK_notifications_user FOREIGN KEY \(user_id\)\s+REFERENCES dbo\.users\(id\) ON DELETE CASCADE/);
  assert.equal((table.match(/REFERENCES/g) || []).length, 1, 'chỉ 1 FK tới users');
  assert.doesNotMatch(table, /FOREIGN KEY \(ref_id\)/);
});

test('notifications: CHECK type, ISJSON(data), read_at >= created_at', () => {
  assert.match(flat, /CONSTRAINT CK_notifications_type CHECK \(type IN \('order_status', 'order_shipping', 'review_new'\)\)/);
  assert.match(flat, /CONSTRAINT CK_notifications_data CHECK \(ISJSON\(data\) = 1\)/);
  assert.match(flat, /CONSTRAINT CK_notifications_read CHECK \(read_at IS NULL OR read_at >= created_at\)/);
});

test('notifications: 3 index danh sách / chưa đọc (lọc) / tham chiếu', () => {
  assert.match(flat, /CREATE INDEX IX_notifications_user_list ON dbo\.notifications\(user_id, id DESC\) INCLUDE \(type, ref_id, read_at, created_at\);/);
  assert.match(flat, /CREATE INDEX IX_notifications_unread ON dbo\.notifications\(user_id, type\) INCLUDE \(read_at\) WHERE read_at IS NULL;/);
  assert.match(flat, /CREATE INDEX IX_notifications_ref ON dbo\.notifications\(type, ref_id\);/);
});

test('support_conversations.customer_read_message_id: FK (id, cột) tới support_messages(conversation_id, id), thêm qua EXEC', () => {
  assert.match(code, /EXEC\(N'ALTER TABLE dbo\.support_conversations WITH CHECK ADD CONSTRAINT FK_support_conversations_customer_read\s+FOREIGN KEY \(id, customer_read_message_id\) REFERENCES dbo\.support_messages\(conversation_id, id\) ON DELETE NO ACTION;'\);/);
  const col = code.indexOf('ADD customer_read_message_id'), fk = code.indexOf('FK_support_conversations_customer_read');
  assert.ok(col >= 0 && fk > col, 'thêm cột trước rồi mới thêm FK');
});

test('thứ tự trong 031: kiểm phụ thuộc -> notifications -> index -> cột customer_read -> FK', () => {
  const at = s => code.indexOf(s);
  const checks = at('THROW 51312'), table = at('CREATE TABLE dbo.notifications ('), list = at('CREATE INDEX IX_notifications_user_list');
  const col = at('ADD customer_read_message_id BIGINT NULL'), fk = at('ADD CONSTRAINT FK_support_conversations_customer_read');
  assert.ok(checks >= 0 && table > checks && list > table && col > list && fk > col);
});
