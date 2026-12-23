'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const FILE = '035_voucher_segments.sql';
const raw = fs.readFileSync(path.join(__dirname, '..', 'db', 'migrations', FILE), 'utf8');
const code = raw.replace(/\/\*[\s\S]*?\*\//g, '').replace(/--[^\n]*/g, '');
const flat = code.replace(/\s+/g, ' ');
const setup = fs.readFileSync(path.join(__dirname, '..', 'scripts', 'setup-db.js'), 'utf8');
const AUDIENCES = ['all', 'new', 'returning', 'walkin', 'occasional', 'loyal'];

test('035 đăng ký trong setup-db.js ngay sau 034, không destructive', () => {
  const at34 = setup.indexOf("file: 'db/migrations/034_wishlists.sql'");
  const at35 = setup.indexOf(`file: 'db/migrations/${FILE}'`);
  assert.ok(at34 >= 0 && at35 > at34, 'setup-db.js phải đăng ký 035 sau 034');
  const between = setup.slice(setup.indexOf('}', at34) + 1, at35);
  assert.doesNotMatch(between, /file:/, '035 phải đứng ngay sau 034');
  const entry = setup.slice(at35, setup.indexOf('}', at35));
  assert.doesNotMatch(entry, /destructive/);
  assert.equal(setup.split(`file: 'db/migrations/${FILE}'`).length, 2, '035 chỉ đăng ký một lần');
});

test('--before-variants bỏ qua 035 (cần dbo.vouchers), vẫn chạy 001 và 011', () => {
  const m = setup.match(/if \(BEFORE_VARIANTS && (\/.+\/)\.test\(\w+\.file\)\)/);
  assert.ok(m, 'không tìm thấy regex BEFORE_VARIANTS');
  const re = new RegExp(m[1].slice(1, -1));
  for (const f of ['012_product_variants', '032_vouchers', '034_wishlists', FILE.replace('.sql', '')]) {
    assert.ok(re.test(`db/migrations/${f}.sql`), f + ' phải bị bỏ qua');
  }
  for (const f of ['001_cart_items', '011_inventory_movements']) {
    assert.ok(!re.test(`db/migrations/${f}.sql`), f + ' vẫn phải chạy');
  }
});

test('035 chạy lại an toàn: XACT_ABORT + TRY/CATCH + một transaction', () => {
  assert.match(code, /^SET XACT_ABORT ON;$/m);
  assert.match(code, /BEGIN TRY\s+BEGIN TRANSACTION;/);
  assert.match(code, /COMMIT TRANSACTION;\s+END TRY/);
  assert.match(code, /BEGIN CATCH\s+IF @@TRANCOUNT > 0 ROLLBACK TRANSACTION;\s+THROW;\s+END CATCH;/);
  assert.equal((code.match(/BEGIN TRANSACTION/g) || []).length, 1);
  assert.equal((code.match(/COMMIT TRANSACTION/g) || []).length, 1);
});

test('035 THROW 51350 khi thiếu dbo.vouchers, trước khi đổi constraint', () => {
  assert.match(code, /IF OBJECT_ID\('dbo\.vouchers', 'U'\) IS NULL\s+THROW 51350, '[^']+', 1;/);
  assert.equal((code.match(/THROW 5\d{4}/g) || []).length, 1);
  const thrown = code.indexOf('THROW 51350');
  assert.ok(thrown >= 0 && thrown < code.indexOf('DROP CONSTRAINT') && thrown < code.indexOf('ADD CONSTRAINT'));
});

test('CK_vouchers_audience dựng lại cùng tên với đủ 6 giá trị, WITH CHECK, chỉ khi thiếu nhóm mới', () => {
  assert.match(code, /IF NOT EXISTS \(SELECT 1 FROM sys\.check_constraints\s+WHERE name = 'CK_vouchers_audience' AND parent_object_id = OBJECT_ID\('dbo\.vouchers'\)\s+AND definition LIKE N'%''walkin''%'\s+AND definition LIKE N'%''occasional''%'\s+AND definition LIKE N'%''loyal''%'\)\s+BEGIN/);
  assert.match(code, /IF EXISTS \(SELECT 1 FROM sys\.check_constraints\s+WHERE name = 'CK_vouchers_audience' AND parent_object_id = OBJECT_ID\('dbo\.vouchers'\)\)\s+ALTER TABLE dbo\.vouchers DROP CONSTRAINT CK_vouchers_audience;/);
  assert.match(flat, /ALTER TABLE dbo\.vouchers WITH CHECK ADD CONSTRAINT CK_vouchers_audience CHECK \(audience IN \('all', 'new', 'returning', 'walkin', 'occasional', 'loyal'\)\);/);
  const list = flat.match(/CHECK \(audience IN \(([^)]*)\)\)/)[1].split(',').map(s => s.trim().slice(1, -1));
  assert.deepEqual(list, AUDIENCES);
  assert.doesNotMatch(flat, /NOCHECK/);
  const guard = code.indexOf("LIKE N'%''loyal''%'");
  const drop = code.indexOf('DROP CONSTRAINT CK_vouchers_audience');
  const add = code.indexOf('ADD CONSTRAINT CK_vouchers_audience');
  assert.ok(guard >= 0 && drop > guard && add > drop);
  assert.equal((code.match(/ADD CONSTRAINT/g) || []).length, 1);
});

test('035 không đổi kiểu cột, không sửa dữ liệu, không đụng audit_logs', () => {
  assert.doesNotMatch(code, /\bINSERT\b|\bUPDATE\b|\bDELETE\b|\bTRUNCATE\b|\bMERGE\b|\bDROP\s+TABLE\b/i);
  assert.doesNotMatch(code, /ALTER\s+COLUMN|\bADD\s+(?!CONSTRAINT)\w+\s+(VAR)?CHAR/i);
  assert.equal((code.match(/\bDROP\b/g) || []).length, 1, 'chỉ DROP CONSTRAINT CK_vouchers_audience');
  assert.doesNotMatch(code, /audit_logs/);
  assert.doesNotMatch(code, /\bEXEC\b/i);
});

test('032 giữ nguyên danh sách audience cũ', () => {
  const v032 = fs.readFileSync(path.join(__dirname, '..', 'db', 'migrations', '032_vouchers.sql'), 'utf8');
  assert.match(v032, /CONSTRAINT CK_vouchers_audience CHECK \(audience IN \('all', 'new', 'returning'\)\)/);
  assert.doesNotMatch(v032, /walkin|occasional|loyal/);
});

test('035 không có chú thích', () => {
  assert.doesNotMatch(raw, /--|\/\*/);
});
