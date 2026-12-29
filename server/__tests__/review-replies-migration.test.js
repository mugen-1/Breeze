'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const FILE = '036_review_replies.sql';
const raw = fs.readFileSync(path.join(__dirname, '..', 'db', 'migrations', FILE), 'utf8');
const code = raw.replace(/\/\*[\s\S]*?\*\//g, '').replace(/--[^\n]*/g, '');
const flat = code.replace(/\s+/g, ' ');
const setup = fs.readFileSync(path.join(__dirname, '..', 'scripts', 'setup-db.js'), 'utf8');
const TYPES = ['order_status', 'order_shipping', 'review_new', 'voucher_new', 'back_in_stock', 'review_reply'];

test('036 đăng ký trong setup-db.js ngay sau 035, không destructive', () => {
  const at35 = setup.indexOf("file: 'db/migrations/035_voucher_segments.sql'");
  const at36 = setup.indexOf(`file: 'db/migrations/${FILE}'`);
  assert.ok(at35 >= 0 && at36 > at35, 'setup-db.js phải đăng ký 036 sau 035');
  const between = setup.slice(setup.indexOf('}', at35) + 1, at36);
  assert.doesNotMatch(between, /file:/, '036 phải đứng ngay sau 035');
  const entry = setup.slice(at36, setup.indexOf('}', at36));
  assert.doesNotMatch(entry, /destructive/);
  assert.equal(setup.split(`file: 'db/migrations/${FILE}'`).length, 2, '036 chỉ đăng ký một lần');
});

test('--before-variants bỏ qua 036, vẫn chạy 001 và 011', () => {
  const m = setup.match(/if \(BEFORE_VARIANTS && (\/.+\/)\.test\(\w+\.file\)\)/);
  assert.ok(m, 'không tìm thấy regex BEFORE_VARIANTS');
  const re = new RegExp(m[1].slice(1, -1));
  for (const f of ['012_product_variants', '034_wishlists', '035_voucher_segments', FILE.replace('.sql', '')]) {
    assert.ok(re.test(`db/migrations/${f}.sql`), f + ' phải bị bỏ qua');
  }
  for (const f of ['001_cart_items', '011_inventory_movements']) {
    assert.ok(!re.test(`db/migrations/${f}.sql`), f + ' vẫn phải chạy');
  }
});

test('036 chạy lại an toàn: XACT_ABORT + TRY/CATCH + một transaction', () => {
  assert.match(code, /^SET XACT_ABORT ON;$/m);
  assert.match(code, /BEGIN TRY\s+BEGIN TRANSACTION;/);
  assert.match(code, /COMMIT TRANSACTION;\s+END TRY/);
  assert.match(code, /BEGIN CATCH\s+IF @@TRANCOUNT > 0 ROLLBACK TRANSACTION;\s+THROW;\s+END CATCH;/);
  assert.equal((code.match(/BEGIN TRANSACTION/g) || []).length, 1);
  assert.equal((code.match(/COMMIT TRANSACTION/g) || []).length, 1);
});

test('036 THROW 51360 / 51361 khi thiếu dbo.reviews / dbo.notifications, trước mọi CREATE / ALTER', () => {
  assert.match(code, /IF OBJECT_ID\('dbo\.reviews', 'U'\) IS NULL\s+THROW 51360, '[^']+', 1;/);
  assert.match(code, /IF OBJECT_ID\('dbo\.notifications', 'U'\) IS NULL\s+THROW 51361, '[^']+', 1;/);
  assert.deepEqual(code.match(/THROW 5\d{4}/g), ['THROW 51360', 'THROW 51361']);
  assert.ok(code.indexOf('THROW 51361') < code.indexOf('ALTER'));
  assert.ok(code.indexOf('THROW 51361') < code.indexOf('CREATE'));
});

const table = flat.match(/IF OBJECT_ID\('dbo\.review_replies', 'U'\) IS NULL CREATE TABLE dbo\.review_replies \((.+?)\); IF NOT EXISTS \(SELECT 1 FROM sys\.indexes/);

test('036 tạo dbo.review_replies đúng cột, chỉ khi chưa có', () => {
  assert.ok(table, 'không tìm thấy CREATE TABLE có OBJECT_ID bảo vệ');
  assert.equal((code.match(/CREATE TABLE/g) || []).length, 1);
  assert.deepEqual(table[1].split(' CONSTRAINT FK_')[0].trim().replace(/,$/, '').split(/, (?=[a-z_]+ [A-Z])/), [
    'id INT IDENTITY(1,1) NOT NULL CONSTRAINT PK_review_replies PRIMARY KEY',
    'review_id INT NOT NULL',
    'content NVARCHAR(1000) NOT NULL',
    'replied_by INT NOT NULL',
    'replied_role VARCHAR(20) NOT NULL',
    'created_at DATETIME2(3) NOT NULL CONSTRAINT DF_review_replies_created_at DEFAULT SYSUTCDATETIME()',
  ]);
});

test('036 chỉ có một FK: review_id tới dbo.reviews ON DELETE CASCADE, không FK tới dbo.users, không TRIGGER', () => {
  assert.match(table[1], /CONSTRAINT FK_review_replies_review FOREIGN KEY \(review_id\) REFERENCES dbo\.reviews\(id\) ON DELETE CASCADE,/);
  assert.equal((code.match(/FOREIGN\s+KEY/gi) || []).length, 1);
  assert.equal((code.match(/\bREFERENCES\b/gi) || []).length, 1);
  assert.doesNotMatch(code, /dbo\.users|\bTRIGGER\b/i);
});

test('036 CHECK nội dung không toàn khoảng trắng (cả tab, xuống dòng) và vai trò admin / staff', () => {
  assert.ok(table[1].includes("CONSTRAINT CK_review_replies_content CHECK ( LEN(REPLACE(REPLACE(REPLACE(content, NCHAR(9), N' '), NCHAR(10), N' '), NCHAR(13), N' ')) > 0)"));
  assert.ok(table[1].includes("CONSTRAINT CK_review_replies_role CHECK (replied_role IN ('admin', 'staff'))"));
  assert.equal((table[1].match(/\bCHECK\b/g) || []).length, 2);
});

test('036 index (review_id, id), chỉ khi chưa có', () => {
  assert.match(flat, /IF NOT EXISTS \(SELECT 1 FROM sys\.indexes WHERE name = 'IX_review_replies_review' AND object_id = OBJECT_ID\('dbo\.review_replies'\)\) CREATE INDEX IX_review_replies_review ON dbo\.review_replies\(review_id, id\);/);
  assert.equal((code.match(/CREATE INDEX/g) || []).length, 1);
});

test('036 không đổi dbo.reviews, không còn cách lưu 3 cột', () => {
  assert.doesNotMatch(code, /ALTER TABLE dbo\.reviews\b|COL_LENGTH|reply_content|replied_at|CK_reviews_reply|\bEXEC\b/);
  assert.equal((code.match(/\bADD\s+(?!CONSTRAINT\b)/g) || []).length, 0);
});

test('setup-db --fresh xoá review_replies trước reviews', () => {
  const pos = name => setup.indexOf(`IF OBJECT_ID('dbo.${name}','U') IS NOT NULL DROP TABLE dbo.${name};`);
  assert.ok(pos('review_replies') > 0 && pos('review_replies') < pos('reviews'));
});

test('CK_notifications_type dựng lại cùng tên với đủ 6 loại, WITH CHECK, chỉ khi thiếu review_reply', () => {
  assert.match(code, /IF NOT EXISTS \(SELECT 1 FROM sys\.check_constraints\s+WHERE name = 'CK_notifications_type' AND parent_object_id = OBJECT_ID\('dbo\.notifications'\)\s+AND definition LIKE N'%''review_reply''%'\)\s+BEGIN\s+IF EXISTS \(SELECT 1 FROM sys\.check_constraints\s+WHERE name = 'CK_notifications_type' AND parent_object_id = OBJECT_ID\('dbo\.notifications'\)\)\s+ALTER TABLE dbo\.notifications DROP CONSTRAINT CK_notifications_type;\s+ALTER TABLE dbo\.notifications WITH CHECK ADD CONSTRAINT CK_notifications_type\s+CHECK \(type IN \([^)]*\)\);\s+END;/);
  const list = flat.match(/CHECK \(type IN \(([^)]*)\)\)/)[1].split(',').map(s => s.trim().slice(1, -1));
  assert.deepEqual(list, TYPES);
  assert.doesNotMatch(flat, /NOCHECK/);
  assert.equal((code.match(/ADD CONSTRAINT/g) || []).length, 1);
});

test('036 không sửa dữ liệu, không xoá bảng, không đụng audit_logs', () => {
  assert.doesNotMatch(code, /\bINSERT\b|\bUPDATE\b|(?<!ON )\bDELETE\b|\bTRUNCATE\b|\bMERGE\b|\bDROP\s+TABLE\b/i);
  assert.doesNotMatch(code, /ALTER\s+COLUMN/i);
  assert.equal((code.match(/\bDROP\b/g) || []).length, 1, 'chỉ DROP CONSTRAINT CK_notifications_type');
  assert.doesNotMatch(code, /audit_logs/);
});

test('034 giữ nguyên danh sách loại thông báo cũ', () => {
  const v034 = fs.readFileSync(path.join(__dirname, '..', 'db', 'migrations', '034_wishlists.sql'), 'utf8');
  assert.match(v034, /CHECK \(type IN \('order_status', 'order_shipping', 'review_new', 'voucher_new', 'back_in_stock'\)\)/);
  assert.doesNotMatch(v034, /review_reply/);
});

test('036 không có chú thích', () => {
  assert.doesNotMatch(raw, /--|\/\*/);
});
