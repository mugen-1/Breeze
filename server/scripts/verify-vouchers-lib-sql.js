'use strict';
const path = require('node:path');
require('dotenv').config({ path: path.join(__dirname, '..', '.env'), quiet: true });
const assert = require('node:assert/strict');

const REQUIRED_DB = 'BreezeShopDB_Voucher';
const dbName = process.env.DB_NAME;
if (dbName !== REQUIRED_DB) throw Error('Unsafe database: đặt DB_NAME=' + REQUIRED_DB + ' (đang là ' + dbName + ')');
const { sql, config } = require('../db');
if (config.database !== dbName) throw Error('db.js không nhận DB_NAME');
const vouchers = require('../lib/vouchers');

const { findByCode, listActive, usageCounts, isFirstTimeCustomer } = vouchers;
const CODES = ['GIAMGIALANDAU', 'GIAMGIA5', 'GIAMGIA10'];

let pool, checks = 0;
function check(name, value) { assert.ok(value, name); checks++; console.log('PASS: ' + name); }
function same(name, actual, expected) { assert.deepEqual(actual, expected, name); checks++; console.log('PASS: ' + name); }
async function rows(text, params = {}) {
  const request = pool.request();
  for (const [k, v] of Object.entries(params)) request.input(k, sql.Int, v);
  return (await request.query(text)).recordset;
}
async function scalar(text, params) { const r = await rows(text, params); return r.length ? Object.values(r[0])[0] : null; }
const show = (label, value) => console.log(label + ' ' + JSON.stringify(value));

async function snapshot() {
  return (await rows(`SELECT
      (SELECT COUNT(*) FROM dbo.vouchers) AS vouchers,
      (SELECT CHECKSUM_AGG(CHECKSUM(*)) FROM dbo.vouchers) AS vouchers_sum,
      (SELECT COUNT(*) FROM dbo.orders) AS orders,
      (SELECT CHECKSUM_AGG(CHECKSUM(id, voucher_id, status, user_id)) FROM dbo.orders) AS orders_sum;`))[0];
}

async function main() {
  console.log('Database:', dbName);
  pool = await new sql.ConnectionPool(config).connect();
  same('đang nối đúng DB_NAME', await scalar('SELECT DB_NAME() AS db;'), REQUIRED_DB);
  const before = await snapshot();

  console.log('\n== listActive');
  const active = await listActive(pool);
  for (const v of active) show('  ', v);
  const expectedOrder = (await rows(`SELECT code FROM dbo.vouchers WHERE is_active = 1
    ORDER BY is_default DESC, percent_off DESC, id;`)).map(r => r.code);
  same('listActive đúng danh sách và thứ tự', active.map(v => v.code), expectedOrder);
  check('listActive chỉ có voucher đang bật', active.every(v => v.isActive === true));

  console.log('\n== findByCode');
  const found = {};
  for (const raw of ['giamgia5 ', 'GIAMGIA10', 'KHONGCO', 'ab']) {
    const v = await findByCode(pool, raw);
    found[raw] = v;
    show('  findByCode(' + JSON.stringify(raw) + ') =', v);
  }
  same("'giamgia5 ' chuẩn hoá thành GIAMGIA5", found['giamgia5 '] && found['giamgia5 '].code, 'GIAMGIA5');
  same('GIAMGIA10 tìm thấy', found.GIAMGIA10 && found.GIAMGIA10.code, 'GIAMGIA10');
  same('KHONGCO không có', found.KHONGCO, null);
  same("'ab' sai định dạng trả null", found.ab, null);

  console.log('\n== findByCode lock = true trong transaction rồi ROLLBACK');
  const tx = new sql.Transaction(pool);
  await tx.begin();
  try {
    const locked = await findByCode(tx, 'GIAMGIA5', { lock: true });
    show('  findByCode("GIAMGIA5", { lock: true }) =', locked);
    same('đọc có khoá trả cùng dòng', locked, found['giamgia5 ']);
    const trancount = (await new sql.Request(tx).query('SELECT @@TRANCOUNT AS n;')).recordset[0].n;
    same('đang trong transaction', trancount, 1);
  } finally {
    await tx.rollback();
  }
  console.log('  ROLLBACK xong');

  console.log('\n== usageCounts');
  for (const code of CODES) {
    const v = await findByCode(pool, code);
    const userId = await scalar(`SELECT TOP 1 user_id FROM dbo.orders
      WHERE voucher_id = @id AND user_id IS NOT NULL AND status <> 'cancelled' ORDER BY id;`, { id: v.id });
    const counts = await usageCounts(pool, v.id, userId);
    const anon = await usageCounts(pool, v.id, null);
    show('  ' + code + ' (voucher_id ' + v.id + ', user ' + userId + ') =', counts);
    const total = await scalar(`SELECT COUNT(*) FROM dbo.orders WHERE voucher_id = @id AND status <> 'cancelled';`, { id: v.id });
    const byUser = userId == null ? 0 : await scalar(`SELECT COUNT(*) FROM dbo.orders
      WHERE voucher_id = @id AND user_id = @uid AND status <> 'cancelled';`, { id: v.id, uid: userId });
    const cancelled = await scalar(`SELECT COUNT(*) FROM dbo.orders WHERE voucher_id = @id AND status = 'cancelled';`, { id: v.id });
    console.log('    đơn huỷ có voucher_id này (không tính): ' + cancelled);
    same(code + ' usageCounts khớp đếm độc lập', counts, { total, byUser });
    same(code + ' userId null thì byUser = 0', anon, { total, byUser: 0 });
  }

  console.log('\n== isFirstTimeCustomer');
  const fresh = await scalar(`SELECT TOP 1 u.id FROM dbo.users u
    WHERE NOT EXISTS (SELECT 1 FROM dbo.orders o WHERE o.user_id = u.id) ORDER BY u.id;`);
  const buyer = await scalar(`SELECT TOP 1 user_id FROM dbo.orders
    WHERE user_id IS NOT NULL AND status <> 'cancelled' ORDER BY id;`);
  check('có user chưa có đơn', fresh != null);
  check('có user đã có đơn', buyer != null);
  const freshResult = await isFirstTimeCustomer(fresh, pool);
  const buyerResult = await isFirstTimeCustomer(buyer, pool);
  show('  user chưa có đơn ' + fresh + ' =', freshResult);
  show('  user đã có đơn ' + buyer + ' =', buyerResult);
  same('user chưa có đơn là khách mới', freshResult, true);
  same('user đã có đơn không phải khách mới', buyerResult, false);

  same('không ghi dữ liệu nào', await snapshot(), before);
  console.log('\nOK: ' + checks + ' kiểm tra');
}

main()
  .then(async () => { await pool.close(); process.exit(0); })
  .catch(async error => {
    console.error('FAIL:', error.message);
    if (pool) await pool.close().catch(() => {});
    process.exit(1);
  });
