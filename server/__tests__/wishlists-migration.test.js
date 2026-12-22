'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const FILE = '034_wishlists.sql';
const raw = fs.readFileSync(path.join(__dirname, '..', 'db', 'migrations', FILE), 'utf8');
const code = raw.replace(/\/\*[\s\S]*?\*\//g, '').replace(/--[^\n]*/g, '');
const flat = code.replace(/\s+/g, ' ');
const setup = fs.readFileSync(path.join(__dirname, '..', 'scripts', 'setup-db.js'), 'utf8');
const tableOf = name => {
  const start = code.indexOf('CREATE TABLE dbo.' + name + ' (');
  assert.ok(start >= 0, 'thiếu CREATE TABLE dbo.' + name);
  return code.slice(start, code.indexOf('\n        );', start));
};
const dropList = () => {
  const start = setup.indexOf('const DROP_DEPENDENTS_SQL = [');
  return setup.slice(start, setup.indexOf('].join(', start));
};

test('034 đăng ký trong setup-db.js ngay sau 033, không destructive', () => {
  const at33 = setup.indexOf("file: 'db/migrations/033_support_first_wait_text.sql'");
  const at34 = setup.indexOf(`file: 'db/migrations/${FILE}'`);
  assert.ok(at33 >= 0 && at34 > at33, 'setup-db.js phải đăng ký 034 sau 033');
  const between = setup.slice(setup.indexOf('}', at33) + 1, at34);
  assert.doesNotMatch(between, /file:/, '034 phải đứng ngay sau 033');
  const entry = setup.slice(at34, setup.indexOf('}', at34));
  assert.doesNotMatch(entry, /destructive/);
});

test('--before-variants bỏ qua 034 (cần product_variants và notifications), vẫn chạy 011', () => {
  const m = setup.match(/if \(BEFORE_VARIANTS && (\/.+\/)\.test\(\w+\.file\)\)/);
  assert.ok(m, 'không tìm thấy regex BEFORE_VARIANTS');
  const re = new RegExp(m[1].slice(1, -1));
  for (const f of ['012_product_variants', '031_notifications', '033_support_first_wait_text', FILE.replace('.sql', '')]) {
    assert.ok(re.test(`db/migrations/${f}.sql`), f + ' phải bị bỏ qua');
  }
  for (const f of ['001_cart_items', '011_inventory_movements']) {
    assert.ok(!re.test(`db/migrations/${f}.sql`), f + ' vẫn phải chạy');
  }
});

test('--fresh DROP dbo.wishlists trước dbo.product_variants và trước schema.sql', () => {
  const list = dropList();
  const wishlists = list.indexOf("IF OBJECT_ID('dbo.wishlists','U') IS NOT NULL DROP TABLE dbo.wishlists;");
  const variants = list.indexOf("IF OBJECT_ID('dbo.product_variants','U') IS NOT NULL DROP TABLE dbo.product_variants;");
  assert.ok(wishlists >= 0, 'DROP_DEPENDENTS_SQL phải DROP dbo.wishlists');
  assert.ok(variants > wishlists, 'dbo.wishlists phải DROP trước dbo.product_variants');
  assert.equal((list.match(/DROP TABLE dbo\.wishlists;/g) || []).length, 1);
  const dropDependents = setup.indexOf('file: TMP_SQL, destructive: true');
  const schema = setup.indexOf("file: 'db/schema.sql'");
  assert.ok(dropDependents >= 0 && schema > dropDependents, 'lệnh gỡ bảng phụ thuộc phải chạy trước schema.sql');
});

test('034 chạy lại an toàn: XACT_ABORT + TRY/CATCH + một transaction, kiểm tồn tại trước khi tạo bảng và index', () => {
  assert.match(code, /^SET XACT_ABORT ON;$/m);
  assert.match(code, /BEGIN TRY\s+BEGIN TRANSACTION;/);
  assert.match(code, /COMMIT TRANSACTION;\s+END TRY/);
  assert.match(code, /BEGIN CATCH\s+IF @@TRANCOUNT > 0 ROLLBACK TRANSACTION;\s+THROW;\s+END CATCH;/);
  assert.equal((code.match(/BEGIN TRANSACTION/g) || []).length, 1);
  assert.equal((code.match(/COMMIT TRANSACTION/g) || []).length, 1);
  assert.match(code, /IF OBJECT_ID\('dbo\.wishlists', 'U'\) IS NULL\s+CREATE TABLE dbo\.wishlists \(/);
  assert.match(code, /IF NOT EXISTS \(SELECT 1 FROM sys\.indexes\s+WHERE name = 'IX_wishlists_variant' AND object_id = OBJECT_ID\('dbo\.wishlists'\)\)\s+CREATE INDEX IX_wishlists_variant/);
});

test('034 THROW khi thiếu dbo.users, dbo.product_variants, dbo.notifications với 3 mã riêng, trước CREATE TABLE', () => {
  const expected = { users: 51340, product_variants: 51341, notifications: 51342 };
  for (const [t, n] of Object.entries(expected)) {
    assert.match(code, new RegExp(`IF OBJECT_ID\\('dbo\\.${t}', 'U'\\) IS NULL\\s+THROW ${n}, '[^']+', 1;`), t);
  }
  const numbers = code.match(/THROW (5\d{4})/g);
  assert.equal(numbers.length, 3);
  assert.equal(new Set(numbers).size, 3, 'mỗi bảng phụ thuộc một mã lỗi riêng');
  const firstCreate = code.indexOf('CREATE TABLE');
  assert.ok(code.lastIndexOf('THROW 5', firstCreate) >= 0 && code.indexOf('THROW 5', firstCreate) < 0, 'kiểm phụ thuộc trước khi tạo bảng');
});

test('wishlists: cột, kiểu, NULL / NOT NULL, mặc định created_at, đúng thứ tự', () => {
  const table = tableOf('wishlists');
  assert.match(table, /\bid\s+INT IDENTITY\(1,1\) NOT NULL CONSTRAINT PK_wishlists PRIMARY KEY,/);
  assert.match(table, /\buser_id\s+INT\s+NOT NULL,/);
  assert.match(table, /\bproduct_id\s+INT\s+NOT NULL,/);
  assert.match(table, /\bvariant_id\s+INT\s+NOT NULL,/);
  assert.match(table, /\bcreated_at\s+DATETIME2\(3\)\s+NOT NULL CONSTRAINT DF_wishlists_created_at DEFAULT SYSUTCDATETIME\(\),/);
  const columns = table.match(/^\s{12}(\w+)\s/gm).map(s => s.trim()).filter(c => c !== 'CONSTRAINT');
  assert.deepEqual(columns, ['id', 'user_id', 'product_id', 'variant_id', 'created_at']);
});

test('wishlists: UNIQUE (user_id, variant_id), FK user ON DELETE CASCADE, FK (product_id, variant_id) NO ACTION', () => {
  const table = tableOf('wishlists');
  assert.match(table, /CONSTRAINT UQ_wishlists_user_variant UNIQUE \(user_id, variant_id\)/);
  assert.match(table, /CONSTRAINT FK_wishlists_user FOREIGN KEY \(user_id\)\s+REFERENCES dbo\.users\(id\) ON DELETE CASCADE/);
  assert.match(table, /CONSTRAINT FK_wishlists_variant_product FOREIGN KEY \(product_id, variant_id\)\s+REFERENCES dbo\.product_variants\(product_id, id\) ON DELETE NO ACTION/);
  assert.equal((table.match(/REFERENCES/g) || []).length, 2, 'đúng 2 FK');
  assert.equal((table.match(/ON DELETE CASCADE/g) || []).length, 1, 'chỉ FK tới users xoá theo');
  const named = table.match(/CONSTRAINT (\w+)/g).map(s => s.split(' ')[1]);
  assert.deepEqual(named.sort(), ['DF_wishlists_created_at', 'FK_wishlists_user', 'FK_wishlists_variant_product', 'PK_wishlists', 'UQ_wishlists_user_variant']);
});

test('wishlists: index IX_wishlists_variant theo variant_id, INCLUDE user_id', () => {
  assert.match(flat, /CREATE INDEX IX_wishlists_variant ON dbo\.wishlists\(variant_id\) INCLUDE \(user_id\);/);
  assert.equal((code.match(/CREATE INDEX/g) || []).length, 1);
});

test("CK_notifications_type dựng lại cùng tên với đủ 5 loại, chỉ khi chưa có 'back_in_stock'", () => {
  assert.match(code, /IF NOT EXISTS \(SELECT 1 FROM sys\.check_constraints\s+WHERE name = 'CK_notifications_type' AND parent_object_id = OBJECT_ID\('dbo\.notifications'\)\s+AND definition LIKE N'%''back_in_stock''%'\)\s+BEGIN/);
  assert.match(code, /IF EXISTS \(SELECT 1 FROM sys\.check_constraints\s+WHERE name = 'CK_notifications_type' AND parent_object_id = OBJECT_ID\('dbo\.notifications'\)\)\s+ALTER TABLE dbo\.notifications DROP CONSTRAINT CK_notifications_type;/);
  assert.match(flat, /ALTER TABLE dbo\.notifications WITH CHECK ADD CONSTRAINT CK_notifications_type CHECK \(type IN \('order_status', 'order_shipping', 'review_new', 'voucher_new', 'back_in_stock'\)\);/);
  assert.doesNotMatch(flat, /NOCHECK/);
  const guard = code.indexOf("LIKE N'%''back_in_stock''%'"), drop = code.indexOf('DROP CONSTRAINT CK_notifications_type');
  const add = code.indexOf('ADD CONSTRAINT CK_notifications_type');
  assert.ok(guard >= 0 && drop > guard && add > drop);
});

test('031 và 032 giữ nguyên danh sách loại thông báo cũ', () => {
  const read = f => fs.readFileSync(path.join(__dirname, '..', 'db', 'migrations', f), 'utf8');
  assert.doesNotMatch(read('031_notifications.sql'), /back_in_stock/);
  assert.doesNotMatch(read('032_vouchers.sql'), /back_in_stock/);
});

test('034 không sửa / xoá dữ liệu, không đụng audit_logs', () => {
  assert.doesNotMatch(code, /\bINSERT\b|\bUPDATE\b|\bDELETE\s+FROM\b|\bTRUNCATE\b|\bMERGE\b|\bDROP\s+TABLE\b/i);
  assert.equal((code.match(/\bDROP\b/g) || []).length, 1, 'chỉ DROP CONSTRAINT CK_notifications_type');
  assert.doesNotMatch(code, /audit_logs/);
});

test('thứ tự trong 034: phụ thuộc -> wishlists -> index -> CK_notifications_type', () => {
  const at = s => code.indexOf(s);
  const seq = [at('THROW 51342'), at('CREATE TABLE dbo.wishlists ('), at('CREATE INDEX IX_wishlists_variant'), at('ADD CONSTRAINT CK_notifications_type')];
  assert.ok(seq.every(i => i >= 0), 'thiếu một câu lệnh');
  for (let i = 1; i < seq.length; i++) assert.ok(seq[i] > seq[i - 1], 'sai thứ tự ở vị trí ' + i);
});

test('034 không có chú thích', () => {
  assert.doesNotMatch(raw, /--|\/\*/);
});
