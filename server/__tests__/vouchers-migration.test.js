'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const FILE = '032_vouchers.sql';
const raw = fs.readFileSync(path.join(__dirname, '..', 'db', 'migrations', FILE), 'utf8');
const code = raw.replace(/\/\*[\s\S]*?\*\//g, '').replace(/--[^\n]*/g, '');
const flat = code.replace(/\s+/g, ' ');
const setup = fs.readFileSync(path.join(__dirname, '..', 'scripts', 'setup-db.js'), 'utf8');
const tableOf = name => {
  const start = code.indexOf('CREATE TABLE dbo.' + name + ' (');
  assert.ok(start >= 0, 'thiếu CREATE TABLE dbo.' + name);
  return code.slice(start, code.indexOf('\n        );', start));
};
const DEFAULTS = [
  { code: 'GIAMGIALANDAU', label: 'Ưu đãi khách hàng mới', percent: 15, audience: 'new', minItems: 'NULL', maxItems: 'NULL' },
  { code: 'GIAMGIA5', label: 'Giảm 5% tổng đơn', percent: 5, audience: 'returning', minItems: 'NULL', maxItems: '5' },
  { code: 'GIAMGIA10', label: 'Giảm 10% tổng đơn', percent: 10, audience: 'returning', minItems: '6', maxItems: 'NULL' },
];

test('032 đăng ký trong setup-db.js ngay sau 031, không destructive', () => {
  const at31 = setup.indexOf("file: 'db/migrations/031_notifications.sql'");
  const at32 = setup.indexOf(`file: 'db/migrations/${FILE}'`);
  assert.ok(at31 >= 0 && at32 > at31, 'setup-db.js phải đăng ký 032 sau 031');
  const between = setup.slice(setup.indexOf('}', at31) + 1, at32);
  assert.doesNotMatch(between, /file:/, '032 phải đứng ngay sau 031');
  const entry = setup.slice(at32, setup.indexOf('}', at32));
  assert.doesNotMatch(entry, /destructive/);
});

test('--before-variants bỏ qua 032 (cần notifications của 031), vẫn chạy 011', () => {
  const m = setup.match(/if \(BEFORE_VARIANTS && (\/.+\/)\.test\(\w+\.file\)\)/);
  assert.ok(m, 'không tìm thấy regex BEFORE_VARIANTS');
  const re = new RegExp(m[1].slice(1, -1));
  for (const f of ['030_flash_sales', '031_notifications', FILE.replace('.sql', '')]) {
    assert.ok(re.test(`db/migrations/${f}.sql`), f + ' phải bị bỏ qua');
  }
  for (const f of ['001_cart_items', '011_inventory_movements']) {
    assert.ok(!re.test(`db/migrations/${f}.sql`), f + ' vẫn phải chạy');
  }
});

test('032 chạy lại an toàn: XACT_ABORT + TRY/CATCH, kiểm tồn tại trước khi tạo bảng, cột, FK, index', () => {
  assert.match(code, /^SET XACT_ABORT ON;$/m);
  assert.match(code, /BEGIN TRY\s+BEGIN TRANSACTION;/);
  assert.match(code, /COMMIT TRANSACTION;\s+END TRY/);
  assert.match(code, /BEGIN CATCH\s+IF @@TRANCOUNT > 0 ROLLBACK TRANSACTION;\s+THROW;\s+END CATCH;/);
  assert.match(code, /IF OBJECT_ID\('dbo\.vouchers', 'U'\) IS NULL\s+BEGIN\s+CREATE TABLE dbo\.vouchers \(/);
  assert.match(code, /IF COL_LENGTH\('dbo\.orders', 'voucher_id'\) IS NULL\s+ALTER TABLE dbo\.orders ADD voucher_id INT NULL;/);
  assert.match(code, /IF NOT EXISTS \(SELECT 1 FROM sys\.foreign_keys\s+WHERE name = 'FK_orders_voucher' AND parent_object_id = OBJECT_ID\('dbo\.orders'\)\)/);
  assert.match(code, /IF NOT EXISTS \(SELECT 1 FROM sys\.indexes\s+WHERE name = 'IX_orders_voucher' AND object_id = OBJECT_ID\('dbo\.orders'\)\)/);
  assert.doesNotMatch(code, /\bDELETE\s+FROM\b|\bTRUNCATE\b|\bMERGE\b|\bDROP\s+TABLE\b/i);
  assert.doesNotMatch(code, /audit_logs/);
});

test('032 THROW khi thiếu dbo.users, dbo.orders, cột orders.VoucherCode, dbo.notifications', () => {
  for (const t of ['users', 'orders', 'notifications']) {
    assert.match(code, new RegExp(`IF OBJECT_ID\\('dbo\\.${t}', 'U'\\) IS NULL\\s+THROW 5\\d{4}, '[^']+', 1;`), t);
  }
  assert.match(code, /IF COL_LENGTH\('dbo\.orders', 'VoucherCode'\) IS NULL\s+THROW 5\d{4}, '[^']+', 1;/);
  const numbers = code.match(/THROW (5\d{4})/g);
  assert.equal(numbers.length, 4);
  assert.equal(new Set(numbers).size, 4, 'mỗi phụ thuộc một mã lỗi riêng');
  const firstCreate = code.indexOf('CREATE TABLE');
  assert.ok(code.lastIndexOf('THROW 5', firstCreate) >= 0 && code.indexOf('THROW 5', firstCreate) < 0, 'kiểm phụ thuộc trước khi tạo bảng');
});

test('vouchers: cột, kiểu, NULL / NOT NULL và mặc định đúng thứ tự', () => {
  const table = tableOf('vouchers');
  assert.match(table, /\bid\s+INT IDENTITY\(1,1\) NOT NULL CONSTRAINT PK_vouchers PRIMARY KEY/);
  assert.match(table, /\bcode\s+VARCHAR\(30\) COLLATE Latin1_General_100_BIN2 NOT NULL,/);
  assert.match(table, /\blabel\s+NVARCHAR\(120\)\s+NOT NULL,/);
  assert.match(table, /\bpercent_off\s+TINYINT\s+NOT NULL,/);
  assert.match(table, /\bmax_discount\s+INT\s+NULL,/);
  assert.match(table, /\bmin_subtotal\s+INT\s+NOT NULL CONSTRAINT DF_vouchers_min_subtotal DEFAULT 0,/);
  assert.match(table, /\baudience\s+VARCHAR\(10\) COLLATE Latin1_General_100_BIN2 NOT NULL CONSTRAINT DF_vouchers_audience DEFAULT 'all',/);
  assert.match(table, /\bmin_items\s+INT\s+NULL,/);
  assert.match(table, /\bmax_items\s+INT\s+NULL,/);
  assert.match(table, /\busage_limit\s+INT\s+NULL,/);
  assert.match(table, /\bper_customer_limit\s+INT\s+NULL,/);
  assert.match(table, /\bis_default\s+BIT\s+NOT NULL CONSTRAINT DF_vouchers_is_default DEFAULT 0,/);
  assert.match(table, /\bis_active\s+BIT\s+NOT NULL CONSTRAINT DF_vouchers_is_active DEFAULT 1,/);
  assert.match(table, /\bcreated_by\s+INT\s+NULL,/);
  assert.match(table, /\bcreated_at\s+DATETIME2\(3\)\s+NOT NULL CONSTRAINT DF_vouchers_created_at DEFAULT SYSUTCDATETIME\(\),/);
  assert.match(table, /\bupdated_at\s+DATETIME2\(3\)\s+NULL,/);
  const columns = table.match(/^\s{12}(\w+)\s/gm).map(s => s.trim()).filter(c => c !== 'CONSTRAINT');
  assert.deepEqual(columns, [
    'id', 'code', 'label', 'percent_off', 'max_discount', 'min_subtotal', 'audience', 'min_items', 'max_items',
    'usage_limit', 'per_customer_limit', 'is_default', 'is_active', 'created_by', 'created_at', 'updated_at',
  ]);
});

test('vouchers: mã duy nhất, created_by trỏ users và tự về NULL khi xoá người tạo', () => {
  const table = tableOf('vouchers');
  assert.match(table, /CONSTRAINT UQ_vouchers_code UNIQUE \(code\)/);
  assert.match(table, /CONSTRAINT FK_vouchers_created_by FOREIGN KEY \(created_by\)\s+REFERENCES dbo\.users\(id\) ON DELETE SET NULL/);
  assert.equal((table.match(/REFERENCES/g) || []).length, 1, 'chỉ 1 FK tới users');
});

test('vouchers: CHECK chặn mã sai dạng, nhãn rỗng, phần trăm ngoài 1–50 và các giới hạn âm / bằng 0', () => {
  const table = tableOf('vouchers').replace(/\s+/g, ' ');
  const checks = {
    CK_vouchers_code: "LEN(code) BETWEEN 3 AND 30 AND code NOT LIKE '%[^A-Z0-9]%'",
    CK_vouchers_label: 'LEN(LTRIM(RTRIM(label))) > 0',
    CK_vouchers_percent_off: 'percent_off BETWEEN 1 AND 50',
    CK_vouchers_max_discount: 'max_discount IS NULL OR max_discount > 0',
    CK_vouchers_min_subtotal: 'min_subtotal >= 0',
    CK_vouchers_audience: "audience IN ('all', 'new', 'returning')",
    CK_vouchers_min_items: 'min_items IS NULL OR min_items >= 1',
    CK_vouchers_max_items: 'max_items IS NULL OR max_items >= 1',
    CK_vouchers_items_range: 'min_items IS NULL OR max_items IS NULL OR min_items <= max_items',
    CK_vouchers_usage_limit: 'usage_limit IS NULL OR usage_limit > 0',
    CK_vouchers_per_customer_limit: 'per_customer_limit IS NULL OR per_customer_limit > 0',
  };
  for (const [name, body] of Object.entries(checks)) {
    assert.ok(table.includes(`CONSTRAINT ${name} CHECK (${body})`), name);
  }
  assert.equal((table.match(/CONSTRAINT CK_vouchers_\w+ CHECK/g) || []).length, Object.keys(checks).length);
  const named = table.match(/CONSTRAINT (\w+)/g).map(s => s.split(' ')[1]);
  for (const n of named) assert.match(n, /^(PK|UQ|FK|CK|DF)_vouchers_?/, n);
});

test('orders.voucher_id: FK tới vouchers không xoá theo, index lọc theo voucher, thêm qua EXEC sau khi có cột', () => {
  assert.match(flat, /EXEC\(N'ALTER TABLE dbo\.orders WITH CHECK ADD CONSTRAINT FK_orders_voucher FOREIGN KEY \(voucher_id\) REFERENCES dbo\.vouchers\(id\) ON DELETE NO ACTION;'\);/);
  assert.match(flat, /EXEC\(N'CREATE INDEX IX_orders_voucher ON dbo\.orders\(voucher_id, user_id\) INCLUDE \(status\) WHERE voucher_id IS NOT NULL;'\);/);
  const col = code.indexOf('ADD voucher_id INT NULL');
  assert.ok(col >= 0 && code.indexOf('FK_orders_voucher') > col && code.indexOf('IX_orders_voucher') > col);
  const afterCol = code.slice(col + 'ADD voucher_id INT NULL;'.length);
  assert.doesNotMatch(afterCol.replace(/EXEC\(N'[\s\S]*?'\);/g, ''), /voucher_id/, 'mọi câu dùng voucher_id sau khi thêm cột phải bọc EXEC');
});

test('3 mã mặc định đúng thông số và chỉ thêm khi bảng vừa được tạo trong lần chạy này', () => {
  assert.equal((flat.match(/@vouchers_created\b/g) || []).length, 3, 'khai báo, đánh dấu, kiểm');
  assert.match(flat, /^SET XACT_ABORT ON; DECLARE @vouchers_created BIT = 0; BEGIN TRY/);
  assert.match(code, /CREATE TABLE dbo\.vouchers \([\s\S]*?\n {8}\);\s+SET @vouchers_created = 1;\s+END;/);
  const start = flat.indexOf('IF @vouchers_created = 1 BEGIN');
  assert.ok(start >= 0, 'thêm mã mặc định phải nằm trong IF @vouchers_created = 1');
  const block = flat.slice(start, flat.indexOf(' END;', start));
  assert.doesNotMatch(flat, /SELECT 1 FROM dbo\.vouchers/, 'không dựa vào mã đã có hay chưa');
  const cols = '(code, label, percent_off, max_discount, min_subtotal, audience, min_items, max_items, usage_limit, per_customer_limit, is_default, is_active, created_by)';
  for (const v of DEFAULTS) {
    const values = `('${v.code}', N'${v.label}', ${v.percent}, NULL, 0, '${v.audience}', ${v.minItems}, ${v.maxItems}, NULL, NULL, 1, 1, NULL)`;
    assert.ok(block.includes(`INSERT INTO dbo.vouchers ${cols} VALUES ${values};`), v.code);
  }
  assert.equal((code.match(/INSERT INTO dbo\.vouchers/g) || []).length, DEFAULTS.length);
});

test('3 mã mặc định mang đúng giá trị từng cột', () => {
  const re = /INSERT INTO dbo\.vouchers \(([^)]+)\) VALUES \((.+?)\);/g;
  const rows = {};
  for (const m of flat.matchAll(re)) {
    const cols = m[1].split(',').map(s => s.trim());
    const vals = m[2].match(/N?'(?:[^']|'')*'|[^,\s]+/g).map(s => {
      if (s === 'NULL') return null;
      if (/^N?'/.test(s)) return s.replace(/^N?'|'$/g, '').replace(/''/g, "'");
      return Number(s);
    });
    assert.equal(vals.length, cols.length);
    const row = Object.fromEntries(cols.map((c, i) => [c, vals[i]]));
    rows[row.code] = row;
  }
  const common = { max_discount: null, min_subtotal: 0, usage_limit: null, per_customer_limit: null, is_default: 1, is_active: 1, created_by: null };
  assert.deepEqual(rows, {
    GIAMGIALANDAU: { code: 'GIAMGIALANDAU', label: 'Ưu đãi khách hàng mới', percent_off: 15, audience: 'new', min_items: null, max_items: null, ...common },
    GIAMGIA5: { code: 'GIAMGIA5', label: 'Giảm 5% tổng đơn', percent_off: 5, audience: 'returning', min_items: null, max_items: 5, ...common },
    GIAMGIA10: { code: 'GIAMGIA10', label: 'Giảm 10% tổng đơn', percent_off: 10, audience: 'returning', min_items: 6, max_items: null, ...common },
  });
});

test('--fresh gỡ FK_orders_voucher trước khi DROP dbo.vouchers, cả hai trước schema.sql', () => {
  const start = setup.indexOf('const DROP_DEPENDENTS_SQL = [');
  const list = setup.slice(start, setup.indexOf('].join(', start));
  const notif = list.indexOf("IF OBJECT_ID('dbo.notifications','U') IS NOT NULL DROP TABLE dbo.notifications;");
  const fk = list.indexOf("IF EXISTS (SELECT 1 FROM sys.foreign_keys WHERE name='FK_orders_voucher' AND parent_object_id=OBJECT_ID('dbo.orders')) ALTER TABLE dbo.orders DROP CONSTRAINT FK_orders_voucher;");
  const vouchers = list.indexOf("IF OBJECT_ID('dbo.vouchers','U') IS NOT NULL DROP TABLE dbo.vouchers;");
  assert.ok(notif >= 0, 'thiếu DROP dbo.notifications');
  assert.ok(fk > notif, 'FK_orders_voucher phải gỡ ngay sau DROP dbo.notifications');
  assert.ok(vouchers > fk, 'FK_orders_voucher phải gỡ trước khi DROP dbo.vouchers');
  const lines = list.split('\n').map(s => s.trim()).filter(s => s.startsWith('"'));
  const iNotif = lines.findIndex(s => s.includes('DROP TABLE dbo.notifications'));
  assert.ok(lines[iNotif + 1].includes('DROP CONSTRAINT FK_orders_voucher'));
  assert.ok(lines[iNotif + 2].includes('DROP TABLE dbo.vouchers'));
  const dropDependents = setup.indexOf('file: TMP_SQL, destructive: true');
  const schema = setup.indexOf("file: 'db/schema.sql'");
  assert.ok(dropDependents >= 0 && schema > dropDependents);
});

test('đơn cũ được gán voucher_id theo VoucherCode đã bỏ khoảng trắng và in hoa, chỉ đơn chưa có voucher_id', () => {
  assert.match(flat, /EXEC\(N'UPDATE o SET o\.voucher_id = v\.id FROM dbo\.orders AS o INNER JOIN dbo\.vouchers AS v ON v\.code = UPPER\(REPLACE\(o\.VoucherCode, N'' '', N''''\)\) COLLATE Latin1_General_100_BIN2 WHERE o\.voucher_id IS NULL AND o\.VoucherCode IS NOT NULL;'\);/);
  assert.equal((code.match(/\bUPDATE\b/g) || []).length, 1, 'chỉ một câu UPDATE');
  const seed = code.lastIndexOf('INSERT INTO dbo.vouchers'), upd = code.indexOf('UPDATE o SET');
  assert.ok(upd > seed, 'gán voucher_id sau khi đã có 3 mã mặc định');
});

test("CK_notifications_type được tạo lại cùng tên, thêm 'voucher_new', chỉ khi chưa có", () => {
  assert.match(code, /IF NOT EXISTS \(SELECT 1 FROM sys\.check_constraints\s+WHERE name = 'CK_notifications_type' AND parent_object_id = OBJECT_ID\('dbo\.notifications'\)\s+AND definition LIKE N'%''voucher_new''%'\)/);
  assert.match(code, /IF EXISTS \(SELECT 1 FROM sys\.check_constraints\s+WHERE name = 'CK_notifications_type' AND parent_object_id = OBJECT_ID\('dbo\.notifications'\)\)\s+ALTER TABLE dbo\.notifications DROP CONSTRAINT CK_notifications_type;/);
  assert.match(flat, /ALTER TABLE dbo\.notifications WITH CHECK ADD CONSTRAINT CK_notifications_type CHECK \(type IN \('order_status', 'order_shipping', 'review_new', 'voucher_new'\)\);/);
  const drop = code.indexOf('DROP CONSTRAINT CK_notifications_type'), add = code.indexOf('ADD CONSTRAINT CK_notifications_type');
  assert.ok(drop >= 0 && add > drop);
});

test('031 giữ nguyên danh sách loại thông báo cũ', () => {
  const n31 = fs.readFileSync(path.join(__dirname, '..', 'db', 'migrations', '031_notifications.sql'), 'utf8');
  assert.match(n31, /CONSTRAINT CK_notifications_type CHECK \(type IN \('order_status', 'order_shipping', 'review_new'\)\)/);
  assert.doesNotMatch(n31, /voucher_new/);
});

test('thứ tự trong 032: phụ thuộc -> vouchers -> cột orders -> FK -> index -> mã mặc định -> gán đơn cũ -> thông báo', () => {
  const at = s => code.indexOf(s);
  const seq = [
    at('THROW 51323'), at('CREATE TABLE dbo.vouchers ('), at('ADD voucher_id INT NULL'), at('ADD CONSTRAINT FK_orders_voucher'),
    at('CREATE INDEX IX_orders_voucher'), at("VALUES ('GIAMGIALANDAU'"), at('UPDATE o SET'), at('ADD CONSTRAINT CK_notifications_type'),
  ];
  assert.ok(seq.every(i => i >= 0), 'thiếu một câu lệnh');
  for (let i = 1; i < seq.length; i++) assert.ok(seq[i] > seq[i - 1], 'sai thứ tự ở vị trí ' + i);
});

test('032 không có chú thích', () => {
  assert.doesNotMatch(raw, /--|\/\*/);
});
