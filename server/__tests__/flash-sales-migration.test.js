'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const FILE = '030_flash_sales.sql';
const raw = fs.readFileSync(path.join(__dirname, '..', 'db', 'migrations', FILE), 'utf8');
const code = raw.replace(/\/\*[\s\S]*?\*\//g, '').replace(/--[^\n]*/g, '');
const flat = code.replace(/\s+/g, ' ');
const setup = fs.readFileSync(path.join(__dirname, '..', 'scripts', 'setup-db.js'), 'utf8');
const tableOf = name => {
  const start = code.indexOf('CREATE TABLE dbo.' + name + ' (');
  assert.ok(start >= 0, 'thiếu CREATE TABLE dbo.' + name);
  return code.slice(start, code.indexOf('\n        );', start));
};

test('030 đăng ký trong setup-db.js ngay sau 029, không destructive', () => {
  const at29 = setup.indexOf("file: 'db/migrations/029_suppliers_purchase_receipts.sql'");
  const at30 = setup.indexOf(`file: 'db/migrations/${FILE}'`);
  assert.ok(at29 >= 0 && at30 > at29, 'setup-db.js phải đăng ký 030 sau 029');
  const between = setup.slice(setup.indexOf('}', at29) + 1, at30);
  assert.doesNotMatch(between, /file:/, '030 phải đứng ngay sau 029');
  const entry = setup.slice(at30, setup.indexOf('}', at30));
  assert.doesNotMatch(entry, /destructive/);
});

test('--before-variants bỏ qua cả 029 và 030 (cần product_variants), chain chạy chúng ở chế độ đầy đủ', () => {
  const m = setup.match(/if \(BEFORE_VARIANTS && (\/.+\/)\.test\(step\.file\)\)/);
  assert.ok(m, 'không tìm thấy regex BEFORE_VARIANTS');
  const re = new RegExp(m[1].slice(1, -1));
  for (const f of ['029_suppliers_purchase_receipts', FILE.replace('.sql', '')]) {
    assert.ok(re.test(`db/migrations/${f}.sql`), f + ' phải bị bỏ qua');
  }
  assert.ok(!re.test('db/migrations/011_inventory_movements.sql'), '011 vẫn phải chạy');
});

test('--fresh gỡ flash_sale_items -> flash_sale_versions -> flash_sales ngay sau order_items, trước product_variants', () => {
  const pos = name => setup.indexOf(`IF OBJECT_ID('dbo.${name}','U') IS NOT NULL DROP TABLE dbo.${name};`);
  const orderItems = pos('order_items'), items = pos('flash_sale_items'), versions = pos('flash_sale_versions');
  const sales = pos('flash_sales'), variants = pos('product_variants');
  assert.ok(orderItems >= 0 && items > orderItems && versions > items && sales > versions && variants > sales);
  const drops = setup.slice(orderItems, variants).match(/DROP TABLE dbo\.\w+/g);
  assert.deepEqual(drops, ['DROP TABLE dbo.order_items', 'DROP TABLE dbo.flash_sale_items',
    'DROP TABLE dbo.flash_sale_versions', 'DROP TABLE dbo.flash_sales']);
});

test('030 idempotent: XACT_ABORT + TRY/CATCH, không sửa/xoá dữ liệu, không đụng audit_logs', () => {
  assert.match(code, /^SET XACT_ABORT ON;$/m);
  assert.match(code, /BEGIN TRY\s+BEGIN TRANSACTION;/);
  assert.match(code, /BEGIN CATCH\s+IF @@TRANCOUNT > 0 ROLLBACK TRANSACTION;\s+THROW;\s+END CATCH;/);
  for (const t of ['flash_sales', 'flash_sale_versions', 'flash_sale_items']) {
    assert.match(code, new RegExp(`IF OBJECT_ID\\('dbo\\.${t}', 'U'\\) IS NULL\\s+CREATE TABLE dbo\\.${t} \\(`), t);
  }
  for (const ix of ['UX_flash_sales_one_open', 'IX_flash_sale_items_product']) {
    assert.match(code, new RegExp(`IF NOT EXISTS \\(SELECT 1 FROM sys\\.indexes\\s+WHERE name = '${ix}'`), ix);
  }
  assert.match(code, /IF COL_LENGTH\('dbo\.order_items', 'flash_sale_id'\) IS NULL\s+ALTER TABLE dbo\.order_items ADD flash_sale_id INT NULL;/);
  assert.doesNotMatch(code, /\bUPDATE\s+dbo\.|\bDELETE\s+FROM\b|\bTRUNCATE\b|\bINSERT\b|\bDROP\b|\bMERGE\b/i);
  assert.doesNotMatch(code, /audit_logs/);
});

test('030 không còn cột / ràng buộc của mô hình đợt theo khung giờ', () => {
  for (const old of ['starts_at', 'ends_at', 'planned_ends_at', 'cancelled_by', 'cancelled_at', 'ended_early_by',
    'ended_early_at', 'IX_flash_sales_time', 'CK_flash_sales_duration', 'CK_flash_sales_window']) {
    assert.doesNotMatch(code, new RegExp('\\b' + old + '\\b'), old);
  }
  for (const old of ['updated_by', 'updated_at']) {
    assert.doesNotMatch(tableOf('flash_sales'), new RegExp('\\b' + old + '\\b'), 'flash_sales.' + old);
  }
});

test('flash_sales (chương trình): người tạo + mốc ngưng, giờ DATETIME2(3), người thao tác không có FK tới users', () => {
  const table = tableOf('flash_sales');
  assert.doesNotMatch(table, /REFERENCES/);
  assert.match(table, /\bid\s+INT IDENTITY\(1,1\) NOT NULL CONSTRAINT PK_flash_sales PRIMARY KEY/);
  assert.match(table, /\bcreated_by\s+INT\s+NOT NULL/);
  assert.match(table, /\bcreated_at\s+DATETIME2\(3\)\s+NOT NULL CONSTRAINT DF_flash_sales_created_at DEFAULT SYSUTCDATETIME\(\)/);
  assert.match(table, /\bstop_requested_by\s+INT\s+NULL/);
  for (const c of ['stop_requested_at', 'stopped_at']) {
    assert.match(table, new RegExp(`\\b${c}\\s+DATETIME2\\(3\\)\\s+NULL`), c);
  }
  assert.doesNotMatch(table, /\bname\b/);
});

test('flash_sales: 3 cột ngưng cùng NULL hoặc cùng có, ghi rõ IS NOT NULL; stopped_at >= stop_requested_at', () => {
  assert.match(flat, /CONSTRAINT CK_flash_sales_stop CHECK \( \(stop_requested_by IS NULL AND stop_requested_at IS NULL AND stopped_at IS NULL\) OR \(stop_requested_by IS NOT NULL AND stop_requested_at IS NOT NULL AND stopped_at IS NOT NULL AND stopped_at >= stop_requested_at\)\)/);
});

test('UX_flash_sales_one_open: filtered UNIQUE, tối đa 1 chương trình chưa bấm ngưng', () => {
  assert.match(code, /CREATE UNIQUE INDEX UX_flash_sales_one_open ON dbo\.flash_sales\(stop_requested_at\) WHERE stop_requested_at IS NULL;/);
});

test('flash_sale_versions: cột, FK tới flash_sales, UNIQUE (chương trình, số phiên bản), người tạo / người sửa không có FK', () => {
  const table = tableOf('flash_sale_versions');
  assert.match(table, /\bid\s+INT IDENTITY\(1,1\) NOT NULL CONSTRAINT PK_flash_sale_versions PRIMARY KEY/);
  for (const c of ['flash_sale_id', 'version_no', 'duration_min', 'created_by']) {
    assert.match(table, new RegExp(`\\b${c}\\s+INT\\s+NOT NULL`), c);
  }
  assert.match(table, /\bname\s+NVARCHAR\(120\)\s+NOT NULL/);
  assert.match(table, /\bvalid_from\s+DATETIME2\(3\)\s+NOT NULL/);
  assert.match(table, /\bvalid_until\s+DATETIME2\(3\)\s+NULL/);
  assert.match(table, /\bcreated_at\s+DATETIME2\(3\)\s+NOT NULL CONSTRAINT DF_flash_sale_versions_created_at DEFAULT SYSUTCDATETIME\(\)/);
  assert.match(table, /\bupdated_by\s+INT\s+NULL,/);
  assert.match(table, /\bupdated_at\s+DATETIME2\(3\)\s+NULL,/);
  assert.doesNotMatch(table, /updated_at[^\n]*DEFAULT/);
  assert.match(table, /CONSTRAINT UQ_flash_sale_versions_no UNIQUE \(flash_sale_id, version_no\)/);
  assert.match(table, /FK_flash_sale_versions_sale FOREIGN KEY \(flash_sale_id\)\s+REFERENCES dbo\.flash_sales\(id\) ON DELETE NO ACTION/);
  assert.equal((table.match(/REFERENCES/g) || []).length, 1, 'chỉ FK tới flash_sales, created_by / updated_by không có FK');
});

test('flash_sale_versions: CHECK tên, thời lượng 15–60 phút, valid_from tròn phút, valid_until >= valid_from', () => {
  assert.match(flat, /CONSTRAINT CK_flash_sale_versions_name CHECK \(LEN\(name\) > 0\)/);
  assert.match(flat, /CONSTRAINT CK_flash_sale_versions_duration CHECK \(duration_min BETWEEN 15 AND 60\)/);
  assert.match(flat, /CONSTRAINT CK_flash_sale_versions_minute CHECK \(DATEPART\(SECOND, valid_from\) = 0 AND DATEPART\(MILLISECOND, valid_from\) = 0\)/);
  assert.match(flat, /CONSTRAINT CK_flash_sale_versions_window CHECK \(valid_until IS NULL OR \(valid_until IS NOT NULL AND valid_until >= valid_from\)\)/);
});

test('flash_sale_versions: updated_by + updated_at cùng NULL hoặc cùng có, ghi rõ IS NOT NULL', () => {
  assert.match(flat, /CONSTRAINT CK_flash_sale_versions_updated CHECK \( \(updated_by IS NULL AND updated_at IS NULL\) OR \(updated_by IS NOT NULL AND updated_at IS NOT NULL\)\)/);
});

test('flash_sale_items: PK (phiên bản, sản phẩm), FK tới flash_sale_versions + products, giá > 0, index product_id', () => {
  const table = tableOf('flash_sale_items');
  assert.match(table, /\bversion_id\s+INT\s+NOT NULL/);
  assert.match(table, /\bproduct_id\s+INT\s+NOT NULL/);
  assert.match(table, /\bflash_price\s+INT\s+NOT NULL/);
  assert.doesNotMatch(table, /\bflash_sale_id\b/);
  assert.match(table, /PK_flash_sale_items PRIMARY KEY \(version_id, product_id\)/);
  assert.match(table, /FK_flash_sale_items_version FOREIGN KEY \(version_id\)\s+REFERENCES dbo\.flash_sale_versions\(id\) ON DELETE NO ACTION/);
  assert.match(table, /FK_flash_sale_items_product FOREIGN KEY \(product_id\)\s+REFERENCES dbo\.products\(id\) ON DELETE NO ACTION/);
  assert.match(table, /CK_flash_sale_items_price CHECK \(flash_price > 0\)/);
  assert.match(code, /CREATE INDEX IX_flash_sale_items_product ON dbo\.flash_sale_items\(product_id\);/);
});

test('thứ tự tạo bảng: flash_sales -> flash_sale_versions -> flash_sale_items -> FK order_items', () => {
  const at = s => code.indexOf(s);
  const sales = at('CREATE TABLE dbo.flash_sales ('), versions = at('CREATE TABLE dbo.flash_sale_versions (');
  const items = at('CREATE TABLE dbo.flash_sale_items ('), fk = at('FK_order_items_flash_sale');
  assert.ok(sales >= 0 && versions > sales && items > versions && fk > items);
});

test('order_items.flash_sale_id: FK tới flash_sales (id chương trình), thêm qua EXEC (cột mới trong cùng batch)', () => {
  assert.match(code, /EXEC\(N'ALTER TABLE dbo\.order_items WITH CHECK ADD CONSTRAINT FK_order_items_flash_sale\s+FOREIGN KEY \(flash_sale_id\) REFERENCES dbo\.flash_sales\(id\) ON DELETE NO ACTION;'\);/);
});
