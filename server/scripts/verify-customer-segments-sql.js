'use strict';
const path = require('node:path');
require('dotenv').config({ path: path.join(__dirname, '..', '.env'), quiet: true });
const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');

const dbName = process.env.DB_NAME;
if (!dbName || dbName.trim().toLowerCase() === 'breezeshopdb') throw Error('Unsafe database: đặt DB_NAME trỏ DB sao chép, không phải BreezeShopDB');
const { sql, config } = require('../db');
if (config.database !== dbName) throw Error('db.js không nhận DB_NAME');
const { segmentOf, segmentCase, segmentOfCustomer, completedOrders } = require('../lib/customer-segments');
const serverDir = path.join(__dirname, '..');
const MIGRATION = 'db/migrations/035_voucher_segments.sql';
const VOUCHERS = 'db/migrations/032_vouchers.sql';
const UID_PREFIX = 'verify-segments-' + process.pid + '-' + Date.now() + '-';
const CODE_PREFIX = 'VSEG' + process.pid + String(Date.now()).slice(-6);
const AUDIENCES = ['all', 'new', 'returning', 'walkin', 'occasional', 'loyal'];
const OTHER_STATUSES = ['pending', 'confirmed', 'processing', 'shipping', 'paid', 'shipped', 'cancelled'];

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

async function audienceCheck() {
  const list = await rows(`SELECT definition, is_disabled, is_not_trusted FROM sys.check_constraints
    WHERE name = 'CK_vouchers_audience' AND parent_object_id = OBJECT_ID('dbo.vouchers');`);
  assert.equal(list.length, 1, 'phải có đúng một CK_vouchers_audience');
  const { definition, is_disabled, is_not_trusted } = list[0];
  return { definition, values: (definition.match(/'[^']*'/g) || []).map(s => s.slice(1, -1)).sort(), is_disabled, is_not_trusted };
}
async function voucherRows() {
  return rows(`SELECT * FROM dbo.vouchers WHERE code NOT LIKE '${CODE_PREFIX}%' ORDER BY id;`);
}
const voucherSql = (suffix, audience) =>
  `INSERT INTO dbo.vouchers (code, label, percent_off, audience) VALUES ('${CODE_PREFIX}${suffix}', N'verify segments', 5, '${audience}');`;

async function createUser(suffix) {
  return scalar(`INSERT INTO dbo.users (firebase_uid, email, display_name) OUTPUT INSERTED.id
    VALUES ('${UID_PREFIX}${suffix}', NULL, N'verify segments ${suffix}');`);
}
async function addOrders(userId, status, count) {
  const ids = [];
  for (let i = 0; i < count; i++) {
    ids.push(await scalar(`INSERT INTO dbo.orders (user_id, status, total_amount) OUTPUT INSERTED.id
      VALUES (${userId}, '${status}', 100000);`));
  }
  return ids;
}

async function cleanup() {
  await pool.request().query(`DELETE o FROM dbo.orders o
      JOIN dbo.users u ON u.id = o.user_id WHERE u.firebase_uid LIKE '${UID_PREFIX}%';
    DELETE FROM dbo.users WHERE firebase_uid LIKE '${UID_PREFIX}%';
    DELETE FROM dbo.vouchers WHERE code LIKE '${CODE_PREFIX}%';`);
  return (await rows(`SELECT
      (SELECT COUNT(*) FROM dbo.users WHERE firebase_uid LIKE '${UID_PREFIX}%') AS users,
      (SELECT COUNT(*) FROM dbo.orders o WHERE o.user_id IS NOT NULL
         AND NOT EXISTS (SELECT 1 FROM dbo.users u WHERE u.id = o.user_id)) AS orphans,
      (SELECT COUNT(*) FROM dbo.vouchers WHERE code LIKE '${CODE_PREFIX}%') AS vouchers;`))[0];
}

async function main() {
  try {
    console.log('Database:', dbName);
    pool = await new sql.ConnectionPool(config).connect();
    same('đang nối đúng DB_NAME', await scalar('SELECT DB_NAME() AS db;'), dbName);
    check('có dbo.vouchers', await scalar("SELECT OBJECT_ID('dbo.vouchers','U') AS id;"));
    const vouchersBefore = await voucherRows();

    node(['db/run-sql.js', MIGRATION]);
    const first = await audienceCheck();
    same('035 lần 1: CK_vouchers_audience đủ 6 giá trị', first.values, [...AUDIENCES].sort());
    same('035 lần 1: CHECK đang bật và trusted', [first.is_disabled, first.is_not_trusted], [false, false]);
    node(['db/run-sql.js', MIGRATION]);
    const second = await audienceCheck();
    same('035 lần 2 chạy lại không lỗi, định nghĩa CHECK giống lần 1', second, first);
    same('voucher có sẵn không đổi dòng nào sau 035', await voucherRows(), vouchersBefore);

    node(['db/run-sql.js', VOUCHERS]);
    same('chạy lại 032 sau 035: CHECK vẫn đủ 6 giá trị, vẫn bật và trusted', await audienceCheck(), first);
    same('chạy lại 032 sau 035: voucher có sẵn vẫn không đổi', await voucherRows(), vouchersBefore);

    for (const [i, audience] of AUDIENCES.entries()) await accepts('vouchers nhận audience ' + audience, voucherSql(i, audience));
    await rejects("vouchers chặn audience 'vip'", voucherSql(7, 'vip'));
    await rejects("vouchers chặn audience 'LOYAL' (phân biệt hoa thường)", voucherSql(8, 'LOYAL'));
    await rejects('vouchers chặn audience rỗng', voucherSql(9, ''));

    const expected = { 0: 'walkin', 2: 'walkin', 3: 'occasional', 7: 'occasional', 8: 'loyal' };
    for (const [count, segment] of Object.entries(expected)) {
      const userId = await createUser('n' + count);
      await addOrders(userId, 'completed', Number(count));
      same(`khách ${count} đơn completed: đếm đúng`, await completedOrders(pool, userId), Number(count));
      same(`khách ${count} đơn completed vào nhóm ${segment}`, await segmentOfCustomer(pool, userId), segment);
    }

    const mixed = await createUser('mixed');
    await addOrders(mixed, 'completed', 2);
    const others = {};
    for (const status of OTHER_STATUSES) others[status] = (await addOrders(mixed, status, 1))[0];
    same('khách 2 đơn completed kèm đơn ở mọi trạng thái khác: chỉ đếm 2', await completedOrders(pool, mixed), 2);
    same('khách 2 đơn completed kèm đơn ở mọi trạng thái khác vẫn là walkin', await segmentOfCustomer(pool, mixed), 'walkin');

    const tx = new sql.Transaction(pool);
    await tx.begin();
    try {
      same('đọc nhóm qua transaction cho cùng kết quả', await segmentOfCustomer(tx, mixed), 'walkin');
    } finally { await tx.rollback(); }

    await accepts('đổi 1 đơn shipping thành completed',
      `UPDATE dbo.orders SET status = 'completed' WHERE id = ${others.shipping} AND status = 'shipping';`);
    same('sau khi đổi: khách có 3 đơn completed', await completedOrders(pool, mixed), 3);
    same('sau khi đổi: khách chuyển sang occasional ngay lần đọc kế tiếp', await segmentOfCustomer(pool, mixed), 'occasional');

    const numbers = Array.from({ length: 21 }, (_, n) => `(${n})`).join(', ');
    const fromSql = await rows(`SELECT n, ${segmentCase('n')} AS segment FROM (VALUES ${numbers}) AS v(n) ORDER BY n;`);
    same('segmentCase trong SQL cho kết quả giống segmentOf với mọi số từ 0 đến 20',
      fromSql.map(r => [r.n, r.segment]), Array.from({ length: 21 }, (_, n) => [n, segmentOf(n)]));

    same('dọn dữ liệu test: không còn khách, đơn mồ côi hay voucher test', await cleanup(), { users: 0, orphans: 0, vouchers: 0 });
    same('voucher có sẵn vẫn không đổi sau khi dọn', await voucherRows(), vouchersBefore);
    console.log(`\nOK: ${checks} kiểm tra đều đạt trên SQL Server thật (${dbName}).`);
  } finally {
    if (pool) {
      try {
        const left = await cleanup();
        if (left.users || left.vouchers) {
          console.error('Còn dữ liệu test chưa xoá, xoá tay: firebase_uid LIKE ' + UID_PREFIX + '%, code LIKE ' + CODE_PREFIX + '%');
        }
      } catch (e) {
        console.error('Không dọn được dữ liệu test, xoá tay: firebase_uid LIKE ' + UID_PREFIX + '%, code LIKE ' + CODE_PREFIX + '%', e.message);
      }
      await pool.close();
    }
  }
}

main().catch(error => { console.error('FAIL:', error.message); process.exitCode = 1; });
