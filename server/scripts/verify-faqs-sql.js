'use strict';
const path = require('node:path');
require('dotenv').config({ path: path.join(__dirname, '..', '.env'), quiet: true });
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { execFileSync } = require('node:child_process');

const dbName = process.env.DB_NAME;
if (!dbName || dbName.trim().toLowerCase() === 'breezeshopdb') throw Error('Unsafe database: đặt DB_NAME trỏ DB sao chép, không phải BreezeShopDB');
const { sql, config } = require('../db');
if (config.database !== dbName) throw Error('db.js không nhận DB_NAME');
const serverDir = path.join(__dirname, '..');
const MIGRATION = 'db/migrations/037_faqs.sql';
const GROUPS = ['returns', 'shipping', 'orders', 'shopping', 'account'];
const TEXT = "N'((?:[^']|'')*)'";
const ROW = new RegExp(`\\('([a-z]+)', (\\d+),\\s+${TEXT}, ${TEXT},\\s+${TEXT},\\s+${TEXT}\\)`, 'g');
const SEED = [...fs.readFileSync(path.join(serverDir, MIGRATION), 'utf8').matchAll(ROW)]
  .map(m => [m[1], Number(m[2]), ...m.slice(3).map(s => s.replace(/''/g, "'"))]);

let pool, checks = 0;
function check(name, value) { assert.ok(value, name); checks++; console.log('PASS: ' + name); }
function same(name, actual, expected) { assert.deepEqual(actual, expected, name); checks++; console.log('PASS: ' + name); }
function migrate() {
  return execFileSync(process.execPath, ['db/run-sql.js', MIGRATION], { cwd: serverDir, env: { ...process.env, DB_NAME: dbName },
    stdio: 'pipe', maxBuffer: 4 * 1024 * 1024 });
}
async function rows(text) { return (await pool.request().query(text)).recordset; }
async function scalar(text) { return Object.values((await rows(text))[0])[0]; }
async function rejects(name, text, constraint) {
  let error = null;
  try { await pool.request().query(text); } catch (e) { error = e; }
  check(name + ' (lỗi ' + (error ? error.number : 'không có') + ')',
    error && error.number === 547 && error.message.includes(constraint));
}
async function accepts(name, text) { await pool.request().query(text); check(name, true); }
const insertSql = ({ group = "'orders'", order = '10', question = "N'Câu hỏi'", answer = "N'Trả lời'" } = {}) =>
  `INSERT INTO dbo.faqs (group_code, display_order, question_vi, answer_vi) VALUES (${group}, ${order}, ${question}, ${answer});`;

const tableExists = async () => (await scalar("SELECT OBJECT_ID('dbo.faqs', 'U') AS id;")) !== null;
const allRows = () => rows(`SELECT id, group_code, question_vi, question_en, answer_vi, answer_en, display_order,
    CONVERT(VARCHAR(33), created_at, 126) AS created_at, CONVERT(VARCHAR(33), updated_at, 126) AS updated_at
    FROM dbo.faqs ORDER BY id;`);
const identity = async () => Number(await scalar("SELECT IDENT_CURRENT('dbo.faqs') AS n;"));
const content = async () => (await rows(`SELECT group_code, display_order, question_vi, question_en, answer_vi, answer_en
    FROM dbo.faqs ORDER BY id;`)).map(r => Object.values(r));
const count = () => scalar('SELECT COUNT(*) AS n FROM dbo.faqs;');

async function schemaState() {
  const columns = (await rows(`SELECT c.name, t.name AS type, c.max_length, c.scale, c.is_nullable, c.is_identity,
      OBJECT_NAME(c.default_object_id) AS df, OBJECT_DEFINITION(c.default_object_id) AS df_def
      FROM sys.columns c JOIN sys.types t ON t.user_type_id = c.user_type_id
      WHERE c.object_id = OBJECT_ID('dbo.faqs') ORDER BY c.column_id;`))
    .map(c => [c.name, c.type, c.max_length, c.scale, c.is_nullable, c.is_identity, c.df, c.df_def]);
  const constraints = (await rows(`SELECT name, is_disabled, is_not_trusted FROM sys.check_constraints
      WHERE parent_object_id = OBJECT_ID('dbo.faqs') ORDER BY name;`))
    .map(c => [c.name, c.is_disabled, c.is_not_trusted]);
  const indexes = (await rows(`SELECT i.name, i.is_primary_key, i.is_unique,
      STRING_AGG(c.name, ',') WITHIN GROUP (ORDER BY ic.key_ordinal) AS cols
      FROM sys.indexes i JOIN sys.index_columns ic ON ic.object_id = i.object_id AND ic.index_id = i.index_id
      JOIN sys.columns c ON c.object_id = ic.object_id AND c.column_id = ic.column_id
      WHERE i.object_id = OBJECT_ID('dbo.faqs')
      GROUP BY i.name, i.is_primary_key, i.is_unique ORDER BY i.name;`))
    .map(i => [i.name, i.is_primary_key, i.is_unique, i.cols]);
  const others = await scalar(`SELECT (SELECT COUNT(*) FROM sys.foreign_keys
      WHERE parent_object_id = OBJECT_ID('dbo.faqs') OR referenced_object_id = OBJECT_ID('dbo.faqs'))
    + (SELECT COUNT(*) FROM sys.triggers WHERE parent_id = OBJECT_ID('dbo.faqs')) AS n;`);
  return { columns, constraints, indexes, others };
}

async function restore(before) {
  if (!before) {
    await pool.request().query("IF OBJECT_ID('dbo.faqs', 'U') IS NOT NULL DROP TABLE dbo.faqs;");
    return;
  }
  if (!(await tableExists())) migrate();
  await pool.request().input('rows', sql.NVarChar(sql.MAX), JSON.stringify(before.rows)).input('ident', sql.Int, before.identity).query(`
    SET XACT_ABORT ON;
    BEGIN TRANSACTION;
    DELETE FROM dbo.faqs;
    SET IDENTITY_INSERT dbo.faqs ON;
    INSERT INTO dbo.faqs (id, group_code, question_vi, question_en, answer_vi, answer_en, display_order, created_at, updated_at)
    SELECT id, group_code, question_vi, question_en, answer_vi, answer_en, display_order, created_at, updated_at
    FROM OPENJSON(@rows) WITH (id INT, group_code VARCHAR(20), question_vi NVARCHAR(300), question_en NVARCHAR(300),
      answer_vi NVARCHAR(2000), answer_en NVARCHAR(2000), display_order INT, created_at DATETIME2(3), updated_at DATETIME2(3));
    SET IDENTITY_INSERT dbo.faqs OFF;
    DBCC CHECKIDENT ('dbo.faqs', RESEED, @ident) WITH NO_INFOMSGS;
    COMMIT TRANSACTION;`);
}

async function main() {
  let before = null, captured = false;
  try {
    console.log('Database:', dbName);
    pool = await new sql.ConnectionPool(config).connect();
    same('đang nối đúng DB_NAME', await scalar('SELECT DB_NAME() AS db;'), dbName);
    same('đọc đủ 20 câu mẫu từ file 037', SEED.length, 20);

    if (await tableExists()) before = { rows: await allRows(), identity: await identity() };
    captured = true;
    await pool.request().query("IF OBJECT_ID('dbo.faqs', 'U') IS NOT NULL DROP TABLE dbo.faqs;");

    migrate();
    same('037 lần 1: tạo bảng và nạp 20 câu', await count(), 20);
    const first = await schemaState(), firstRows = await allRows();
    migrate();
    same('037 lần 2: vẫn đúng 20 câu, không dòng nào đổi', await allRows(), firstRows);
    same('037 lần 2: schema giữ nguyên', await schemaState(), first);

    same('cột dbo.faqs đúng kiểu / NULL / IDENTITY / mặc định', first.columns, [
      ['id', 'int', 4, 0, false, true, null, null],
      ['group_code', 'varchar', 20, 0, false, false, null, null],
      ['question_vi', 'nvarchar', 600, 0, false, false, null, null],
      ['question_en', 'nvarchar', 600, 0, true, false, null, null],
      ['answer_vi', 'nvarchar', 4000, 0, false, false, null, null],
      ['answer_en', 'nvarchar', 4000, 0, true, false, null, null],
      ['display_order', 'int', 4, 0, false, false, null, null],
      ['created_at', 'datetime2', 7, 3, false, false, 'DF_faqs_created_at', '(sysutcdatetime())'],
      ['updated_at', 'datetime2', 7, 3, false, false, 'DF_faqs_updated_at', '(sysutcdatetime())'],
    ]);
    same('4 CHECK đều đang bật và trusted', first.constraints, [
      ['CK_faqs_answer_vi', false, false], ['CK_faqs_group', false, false],
      ['CK_faqs_order', false, false], ['CK_faqs_question_vi', false, false]]);
    same('index: PK và IX_faqs_group_order, không UNIQUE nào khác', first.indexes, [
      ['IX_faqs_group_order', false, false, 'group_code,display_order,id'], ['PK_faqs', true, true, 'id']]);
    same('không FK, không TRIGGER', first.others, 0);

    const stored = await content();
    same('mỗi nhóm 4 câu, thứ tự 10/20/30/40', stored.map(r => [r[0], r[1]]),
      GROUPS.flatMap(g => [10, 20, 30, 40].map(n => [g, n])));
    same('20 câu đọc lại trùng từng ký tự với file 037', stored, SEED);
    const find = (group, order) => stored.find(r => r[0] === group && r[1] === order);
    same('tiếng Việt đúng dấu: câu hỏi returns 10', find('returns', 10)[2], 'Khi nào tôi được đổi hoặc trả hàng?');
    same('tiếng Việt đúng dấu, ký hiệu ₫: shipping 30', find('shipping', 30)[4],
      'Phí giao hàng là 15.000₫ với GHTK, 20.000₫ với GHN và 35.000₫ với BREEZE EXPRESS.');
    same('dấu gạch ngang –: shipping 20', find('shipping', 20)[4],
      'Thời gian dự kiến là 1–2 ngày với BREEZE EXPRESS, 2–4 ngày với GHN và 3–5 ngày với GHTK.');

    await rejects('nhóm lạ bị chặn', insertSql({ group: "'payment'" }), 'CK_faqs_group');
    await rejects('nhóm rỗng bị chặn', insertSql({ group: "''" }), 'CK_faqs_group');
    await rejects('thứ tự -1 bị chặn', insertSql({ order: '-1' }), 'CK_faqs_order');
    await rejects('thứ tự 10000 bị chặn', insertSql({ order: '10000' }), 'CK_faqs_order');
    const blanks = [['rỗng', "N''"], ['toàn khoảng trắng', "N'   '"], ['toàn tab', 'NCHAR(9) + NCHAR(9)'],
      ['toàn xuống dòng', 'NCHAR(13) + NCHAR(10)'], ['trộn khoảng trắng, tab, xuống dòng', "N' ' + NCHAR(9) + NCHAR(13) + NCHAR(10) + N' '"]];
    for (const [label, value] of blanks) {
      await rejects('question_vi ' + label + ' bị chặn', insertSql({ question: value }), 'CK_faqs_question_vi');
      await rejects('answer_vi ' + label + ' bị chặn', insertSql({ answer: value }), 'CK_faqs_answer_vi');
    }
    same('dữ liệu sai không để lại dòng nào', await count(), 20);
    for (const group of GROUPS) await accepts('nhận nhóm ' + group, insertSql({ group: `'${group}'` }));
    await accepts('nhận thứ tự 0, bỏ trống tiếng Anh', insertSql({ order: '0' }));
    await accepts('nhận thứ tự 9999', insertSql({ order: '9999' }));

    await pool.request().query('DELETE FROM dbo.faqs;');
    migrate();
    same('xoá hết rồi chạy lại 037: không nạp lại', await count(), 0);
    same('xoá hết rồi chạy lại 037: schema giữ nguyên', await schemaState(), first);

    await restore(before);
    if (before) {
      same('bảng faqs trở về đúng dữ liệu trước khi chạy', await allRows(), before.rows);
      same('IDENTITY trở về đúng giá trị trước khi chạy', await identity(), before.identity);
    } else {
      check('trước khi chạy chưa có bảng faqs: đã xoá bảng', !(await tableExists()));
    }
    captured = false;
    console.log(`\nOK: ${checks} kiểm tra đều đạt trên SQL Server thật (${dbName}).`);
  } finally {
    if (pool) {
      if (captured) {
        try { await restore(before); console.error('Đã trả bảng faqs về dữ liệu trước khi chạy.'); }
        catch (e) { console.error('KHÔNG trả lại được bảng faqs:', e.message, before ? JSON.stringify(before) : ''); }
      }
      await pool.close();
    }
  }
}

main().catch(error => { console.error('FAIL:', error.message); process.exitCode = 1; });
