'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const FILE = '037_faqs.sql';
const code = fs.readFileSync(path.join(__dirname, '..', 'db', 'migrations', FILE), 'utf8');
const flat = code.replace(/\s+/g, ' ');
const setup = fs.readFileSync(path.join(__dirname, '..', 'scripts', 'setup-db.js'), 'utf8');
const GROUPS = ['returns', 'shipping', 'orders', 'shopping', 'account'];

const table = flat.match(/IF OBJECT_ID\('dbo\.faqs', 'U'\) IS NULL BEGIN CREATE TABLE dbo\.faqs \((.+?)\); SET @faqs_created = 1; END;/);
const seed = flat.match(/IF @faqs_created = 1 INSERT INTO dbo\.faqs \(([^)]*)\) VALUES (.+?); COMMIT TRANSACTION;/);
const TEXT = "N'((?:[^']|'')*)'";
const ROW = new RegExp(`\\('([a-z]+)', (\\d+), ${TEXT}, ${TEXT}, ${TEXT}, ${TEXT}\\)`, 'g');
const rows = seed ? [...seed[2].matchAll(ROW)] : [];
const notBlank = column => `CHECK ( LEN(REPLACE(REPLACE(REPLACE(${column}, NCHAR(9), N' '), NCHAR(10), N' '), NCHAR(13), N' ')) > 0)`;

test('037 đăng ký trong setup-db.js ngay sau 036, không destructive', () => {
  const at36 = setup.indexOf("file: 'db/migrations/036_review_replies.sql'");
  const at37 = setup.indexOf(`file: 'db/migrations/${FILE}'`);
  assert.ok(at36 >= 0 && at37 > at36, 'setup-db.js phải đăng ký 037 sau 036');
  const between = setup.slice(setup.indexOf('}', at36) + 1, at37);
  assert.doesNotMatch(between, /file:/, '037 phải đứng ngay sau 036');
  const entry = setup.slice(at37, setup.indexOf('}', at37));
  assert.doesNotMatch(entry, /destructive/);
  assert.equal(setup.split(`file: 'db/migrations/${FILE}'`).length, 2, '037 chỉ đăng ký một lần');
});

test('--before-variants bỏ qua 037, vẫn chạy 001 và 011', () => {
  const m = setup.match(/if \(BEFORE_VARIANTS && (\/.+\/)\.test\(\w+\.file\)\)/);
  assert.ok(m, 'không tìm thấy regex BEFORE_VARIANTS');
  const re = new RegExp(m[1].slice(1, -1));
  for (const f of ['012_product_variants', '035_voucher_segments', '036_review_replies', '037_faqs']) {
    assert.ok(re.test(`db/migrations/${f}.sql`), f + ' phải bị bỏ qua');
  }
  for (const f of ['001_cart_items', '011_inventory_movements']) {
    assert.ok(!re.test(`db/migrations/${f}.sql`), f + ' vẫn phải chạy');
  }
});

test('setup-db: DROP dbo.faqs nằm trong DROP_DEPENDENTS_SQL, một lần', () => {
  const start = setup.indexOf('const DROP_DEPENDENTS_SQL = [');
  const list = setup.slice(start, setup.indexOf('].join(', start));
  const drop = "IF OBJECT_ID('dbo.faqs','U') IS NOT NULL DROP TABLE dbo.faqs;";
  assert.ok(start >= 0 && list.includes(drop));
  assert.equal(setup.split(drop).length, 2);
});

test('037 chạy lại an toàn: XACT_ABORT + TRY/CATCH + một transaction', () => {
  assert.match(code, /^SET XACT_ABORT ON;$/m);
  assert.match(code, /BEGIN TRY\s+BEGIN TRANSACTION;/);
  assert.match(code, /COMMIT TRANSACTION;\s+END TRY/);
  assert.match(code, /BEGIN CATCH\s+IF @@TRANCOUNT > 0 ROLLBACK TRANSACTION;\s+THROW;\s+END CATCH;/);
  assert.equal((code.match(/BEGIN TRANSACTION/g) || []).length, 1);
  assert.equal((code.match(/COMMIT TRANSACTION/g) || []).length, 1);
});

test('037 tạo dbo.faqs đúng cột, chỉ khi chưa có', () => {
  assert.ok(table, 'không tìm thấy CREATE TABLE có OBJECT_ID bảo vệ');
  assert.equal((code.match(/CREATE TABLE/g) || []).length, 1);
  assert.deepEqual(table[1].split(' CONSTRAINT CK_')[0].trim().replace(/,$/, '').split(/, (?=[a-z_]+ [A-Z])/), [
    'id INT IDENTITY(1,1) NOT NULL CONSTRAINT PK_faqs PRIMARY KEY',
    'group_code VARCHAR(20) NOT NULL',
    'question_vi NVARCHAR(300) NOT NULL',
    'question_en NVARCHAR(300) NULL',
    'answer_vi NVARCHAR(2000) NOT NULL',
    'answer_en NVARCHAR(2000) NULL',
    'display_order INT NOT NULL',
    'created_at DATETIME2(3) NOT NULL CONSTRAINT DF_faqs_created_at DEFAULT SYSUTCDATETIME()',
    'updated_at DATETIME2(3) NOT NULL CONSTRAINT DF_faqs_updated_at DEFAULT SYSUTCDATETIME()',
  ]);
});

test('037 có đúng 4 CHECK: nhóm, thứ tự, câu hỏi và câu trả lời tiếng Việt không toàn khoảng trắng', () => {
  assert.ok(table[1].includes("CONSTRAINT CK_faqs_group CHECK (group_code IN ('returns', 'shipping', 'orders', 'shopping', 'account'))"));
  assert.ok(table[1].includes('CONSTRAINT CK_faqs_order CHECK (display_order BETWEEN 0 AND 9999)'));
  assert.ok(table[1].includes('CONSTRAINT CK_faqs_question_vi ' + notBlank('question_vi')));
  assert.ok(table[1].includes('CONSTRAINT CK_faqs_answer_vi ' + notBlank('answer_vi')));
  assert.equal((code.match(/\bCHECK\b/g) || []).length, 4);
});

test('037 index (group_code, display_order, id), chỉ khi chưa có', () => {
  assert.match(flat, /IF NOT EXISTS \(SELECT 1 FROM sys\.indexes WHERE name = 'IX_faqs_group_order' AND object_id = OBJECT_ID\('dbo\.faqs'\)\) CREATE INDEX IX_faqs_group_order ON dbo\.faqs\(group_code, display_order, id\);/);
  assert.equal((code.match(/CREATE INDEX/g) || []).length, 1);
});

test('037 chỉ nạp câu mẫu khi bảng vừa được tạo trong lần chạy này', () => {
  assert.match(code, /DECLARE @faqs_created BIT = 0;/);
  assert.ok(table && seed, 'INSERT phải nằm sau IF @faqs_created = 1');
  assert.equal((code.match(/SET @faqs_created/g) || []).length, 1);
  assert.equal((code.match(/\bINSERT\b/g) || []).length, 1);
  assert.equal(seed[1], 'group_code, display_order, question_vi, question_en, answer_vi, answer_en');
});

test('037 đủ 20 câu mẫu: mỗi nhóm 4 câu, thứ tự 10/20/30/40, đủ VI và EN, vừa độ dài cột', () => {
  assert.equal(rows.length, 20);
  assert.equal(seed[2].replace(ROW, '').replace(/[,\s]/g, ''), '', 'mọi dòng VALUES phải đúng dạng, chuỗi có tiền tố N');
  assert.deepEqual(rows.map(r => [r[1], Number(r[2])]), GROUPS.flatMap(g => [10, 20, 30, 40].map(n => [g, n])));
  for (const r of rows) {
    const [qVi, qEn, aVi, aEn] = r.slice(3).map(s => s.replace(/''/g, "'"));
    for (const text of [qVi, qEn, aVi, aEn]) assert.ok(text.trim() && text === text.trim(), r[1] + ' ' + r[2]);
    assert.ok(qVi.length <= 300 && qEn.length <= 300 && aVi.length <= 2000 && aEn.length <= 2000);
    assert.notEqual(qVi, qEn);
    assert.notEqual(aVi, aEn);
  }
  assert.equal(new Set(rows.map(r => r[3])).size, 20);
  assert.equal(new Set(rows.map(r => r[4])).size, 20);
});

test('037 không đụng bảng khác, không UNIQUE / FK / TRIGGER, không sửa xoá dữ liệu', () => {
  assert.deepEqual([...new Set(code.match(/dbo\.\w+/g))], ['dbo.faqs']);
  const ddl = code.replace(/N'(?:[^']|'')*'/g, "N''");
  assert.doesNotMatch(ddl, /\bUNIQUE\b|\bFOREIGN\b|\bREFERENCES\b|\bTRIGGER\b/i);
  assert.doesNotMatch(ddl, /\bUPDATE\b|\bDELETE\b|\bTRUNCATE\b|\bMERGE\b|\bDROP\b|\bALTER\b/i);
});

test('037 không có chú thích', () => {
  assert.doesNotMatch(code, /--|\/\*/);
});
