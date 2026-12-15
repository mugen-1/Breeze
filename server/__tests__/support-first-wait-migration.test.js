'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const FILE = '033_support_first_wait_text.sql';
const OLD = 'quý khách vui lòng đợi ít phút';
const NEW = 'quý khách chờ giây lát, chúng tôi sẽ trả lời ngay';
const raw = fs.readFileSync(path.join(__dirname, '..', 'db', 'migrations', FILE), 'utf8');
const flat = raw.replace(/\s+/g, ' ');
const setup = fs.readFileSync(path.join(__dirname, '..', 'scripts', 'setup-db.js'), 'utf8');
const lib = fs.readFileSync(path.join(__dirname, '..', 'lib', 'customer-support.js'), 'utf8');
const n20 = fs.readFileSync(path.join(__dirname, '..', 'db', 'migrations', '020_customer_support.sql'), 'utf8').replace(/\s+/g, ' ');
const escape = s => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

test('033 đăng ký trong setup-db.js ngay sau 032, không destructive', () => {
  const at32 = setup.indexOf("file: 'db/migrations/032_vouchers.sql'");
  const at33 = setup.indexOf(`file: 'db/migrations/${FILE}'`);
  assert.ok(at32 >= 0 && at33 > at32, 'setup-db.js phải đăng ký 033 sau 032');
  const between = setup.slice(setup.indexOf('}', at32) + 1, at33);
  assert.doesNotMatch(between, /file:/, '033 phải đứng ngay sau 032');
  const entry = setup.slice(at33, setup.indexOf('}', at33));
  assert.doesNotMatch(entry, /destructive/);
});

test('--before-variants bỏ qua 033 (cần support_messages của 020), vẫn chạy 011', () => {
  const m = setup.match(/if \(BEFORE_VARIANTS && (\/.+\/)\.test\(\w+\.file\)\)/);
  assert.ok(m, 'không tìm thấy regex BEFORE_VARIANTS');
  const re = new RegExp(m[1].slice(1, -1));
  for (const f of ['020_customer_support', '032_vouchers', FILE.replace('.sql', '')]) {
    assert.ok(re.test(`db/migrations/${f}.sql`), f + ' phải bị bỏ qua');
  }
  for (const f of ['001_cart_items', '011_inventory_movements']) {
    assert.ok(!re.test(`db/migrations/${f}.sql`), f + ' vẫn phải chạy');
  }
});

test('033 chạy lại an toàn: XACT_ABORT + TRY/CATCH + transaction, THROW khi thiếu bảng, chỉ dựng lại khi chưa có 2 câu', () => {
  assert.match(raw, /^SET XACT_ABORT ON;$/m);
  assert.match(raw, /BEGIN TRY\s+BEGIN TRANSACTION;/);
  assert.match(raw, /COMMIT TRANSACTION;\s+END TRY/);
  assert.match(raw, /BEGIN CATCH\s+IF @@TRANCOUNT > 0 ROLLBACK TRANSACTION;\s+THROW;\s+END CATCH;/);
  assert.match(flat, /IF OBJECT_ID\('dbo\.support_messages', 'U'\) IS NULL THROW 51330, '[^']+', 1;/);
  assert.ok(flat.indexOf('THROW 51330') < flat.indexOf('DROP CONSTRAINT'), 'kiểm bảng trước khi đổi constraint');
  const guard = flat.slice(flat.indexOf('IF NOT EXISTS'), flat.indexOf(' BEGIN IF EXISTS'));
  assert.match(guard, /name = 'CK_support_messages_system' AND parent_object_id = OBJECT_ID\('dbo\.support_messages'\)/);
  for (const s of [OLD, NEW]) {
    assert.ok(guard.includes(`definition COLLATE Latin1_General_100_BIN2 LIKE N'%${s}%'`), 'guard kiểm câu: ' + s);
  }
  assert.match(flat, /IF EXISTS \(SELECT 1 FROM sys\.check_constraints WHERE name = 'CK_support_messages_system' AND parent_object_id = OBJECT_ID\('dbo\.support_messages'\)\) ALTER TABLE dbo\.support_messages DROP CONSTRAINT CK_support_messages_system;/);
});

test('CHECK mới: WITH CHECK, nhánh admin/customer giữ nguyên, first_wait nhận câu cũ HOẶC câu mới (BIN2 + DATALENGTH)', () => {
  assert.match(flat, /ALTER TABLE dbo\.support_messages WITH CHECK ADD CONSTRAINT CK_support_messages_system CHECK \(/);
  assert.doesNotMatch(flat, /NOCHECK/);
  const human = "(sender_kind IN ('customer', 'admin') AND system_code IS NULL) OR";
  assert.ok(n20.includes('CONSTRAINT CK_support_messages_system CHECK ( ' + human), '020 có nhánh admin/customer');
  assert.ok(flat.includes('CHECK ( ' + human + " (sender_kind = 'system' AND system_code IS NOT NULL AND system_code = 'first_wait' AND (("));
  for (const s of [OLD, NEW]) {
    assert.match(flat, new RegExp(escape(`body COLLATE Latin1_General_100_BIN2 = N'${s}' AND DATALENGTH(body) = DATALENGTH(N'${s}')`)), s);
  }
  assert.match(flat, new RegExp(escape(`DATALENGTH(N'${OLD}')) OR (body COLLATE`)));
  assert.equal((flat.match(/ADD CONSTRAINT/g) || []).length, 1);
});

test('033 không sửa dữ liệu, không đụng UX_support_messages_first_wait, không comment', () => {
  assert.doesNotMatch(flat, /\bUPDATE\b|\bINSERT\b|\bDELETE\b|\bMERGE\b|\bTRUNCATE\b|\bDROP\s+(TABLE|INDEX)\b/i);
  assert.doesNotMatch(flat, /UX_support_messages_first_wait|CREATE\s+(UNIQUE\s+)?INDEX/i);
  assert.doesNotMatch(raw, /--|\/\*/);
});

test('server chèn đúng câu mới, không dấu chấm cuối, và câu đó được 033 cho phép', () => {
  assert.ok(lib.includes(`const FIRST_WAIT_TEXT = '${NEW}';`));
  assert.ok(!NEW.endsWith('.') && NEW === NEW.trim() && NEW === NEW.normalize('NFC'));
  assert.ok(flat.includes(`N'${NEW}'`) && flat.includes(`N'${OLD}'`));
});
