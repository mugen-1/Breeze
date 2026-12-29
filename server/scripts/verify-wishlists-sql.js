'use strict';
const path = require('node:path');
require('dotenv').config({ path: path.join(__dirname, '..', '.env'), quiet: true });
const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');

const dbName = process.env.DB_NAME;
if (!dbName || dbName.trim().toLowerCase() === 'breezeshopdb') throw Error('Unsafe database: đặt DB_NAME trỏ DB sao chép, không phải BreezeShopDB');
const { sql, config } = require('../db');
if (config.database !== dbName) throw Error('db.js không nhận DB_NAME');
const serverDir = path.join(__dirname, '..');
const MIGRATION = 'db/migrations/034_wishlists.sql';
const VOUCHERS = 'db/migrations/032_vouchers.sql';
const UID_PREFIX = 'verify-wishlists-' + process.pid + '-' + Date.now() + '-';
const TYPES = ['back_in_stock', 'order_shipping', 'order_status', 'review_new', 'review_reply', 'voucher_new'];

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

async function createUser(suffix) {
  return scalar(`INSERT INTO dbo.users (firebase_uid, email, display_name) OUTPUT INSERTED.id
    VALUES ('${UID_PREFIX}${suffix}', NULL, N'verify wishlists ${suffix}');`);
}
const wishSql = (userId, productId, variantId) =>
  `INSERT INTO dbo.wishlists (user_id, product_id, variant_id) VALUES (${userId}, ${productId}, ${variantId});`;
const notificationSql = (userId, type) =>
  `INSERT INTO dbo.notifications (user_id, type, ref_id, data) VALUES (${userId}, '${type}', 1, N'{}');`;
async function notificationTypes() {
  const def = await scalar(`SELECT definition FROM sys.check_constraints
    WHERE name = 'CK_notifications_type' AND parent_object_id = OBJECT_ID('dbo.notifications');`);
  return (def.match(/'[^']+'/g) || []).map(s => s.slice(1, -1)).sort();
}

async function schemaState() {
  const columns = (await rows(`SELECT c.name, t.name AS type, c.max_length, c.scale, c.is_nullable, c.is_identity,
      OBJECT_NAME(c.default_object_id) AS df, OBJECT_DEFINITION(c.default_object_id) AS df_def
      FROM sys.columns c JOIN sys.types t ON t.user_type_id = c.user_type_id
      WHERE c.object_id = OBJECT_ID('dbo.wishlists') ORDER BY c.column_id;`))
    .map(c => [c.name, c.type, c.max_length, c.scale, c.is_nullable, c.is_identity, c.df, c.df_def]);
  const constraints = (await rows(`SELECT name, is_disabled, is_not_trusted FROM sys.check_constraints
      WHERE parent_object_id = OBJECT_ID('dbo.notifications')
    UNION ALL SELECT name, is_disabled, is_not_trusted FROM sys.foreign_keys
      WHERE parent_object_id = OBJECT_ID('dbo.wishlists');`))
    .map(c => [c.name, c.is_disabled, c.is_not_trusted]).sort((a, b) => (a[0] < b[0] ? -1 : 1));
  const indexes = (await rows(`SELECT i.name, i.is_primary_key, i.is_unique_constraint, i.is_unique,
      STRING_AGG(CONCAT(c.name, CASE WHEN ic.is_included_column = 1 THEN '+' ELSE '' END), ',')
        WITHIN GROUP (ORDER BY ic.is_included_column, ic.key_ordinal, c.name) AS cols
      FROM sys.indexes i JOIN sys.index_columns ic ON ic.object_id = i.object_id AND ic.index_id = i.index_id
      JOIN sys.columns c ON c.object_id = ic.object_id AND c.column_id = ic.column_id
      WHERE i.object_id = OBJECT_ID('dbo.wishlists')
      GROUP BY i.name, i.is_primary_key, i.is_unique_constraint, i.is_unique ORDER BY i.name;`))
    .map(i => [i.name, i.is_primary_key, i.is_unique_constraint, i.is_unique, i.cols]);
  const foreignKeys = (await rows(`SELECT fk.name, pc.name AS col, OBJECT_NAME(fk.referenced_object_id) AS ref, rc.name AS ref_col,
      fk.delete_referential_action_desc AS on_delete, fk.update_referential_action_desc AS on_update
      FROM sys.foreign_keys fk JOIN sys.foreign_key_columns k ON k.constraint_object_id = fk.object_id
      JOIN sys.columns pc ON pc.object_id = k.parent_object_id AND pc.column_id = k.parent_column_id
      JOIN sys.columns rc ON rc.object_id = k.referenced_object_id AND rc.column_id = k.referenced_column_id
      WHERE fk.parent_object_id = OBJECT_ID('dbo.wishlists') ORDER BY fk.name, k.constraint_column_id;`))
    .map(f => [f.name, f.col, f.ref, f.ref_col, f.on_delete, f.on_update]);
  return { columns, constraints, indexes, foreignKeys, types: await notificationTypes() };
}

async function stockOf(ids) {
  return rows(`SELECT id, stock FROM dbo.product_variants WHERE id IN (${ids.join(',')}) ORDER BY id;`);
}

async function cleanup() {
  await pool.request().query(`DELETE FROM dbo.users WHERE firebase_uid LIKE '${UID_PREFIX}%';`);
  return (await rows(`SELECT
      (SELECT COUNT(*) FROM dbo.users WHERE firebase_uid LIKE '${UID_PREFIX}%') AS users,
      (SELECT COUNT(*) FROM dbo.wishlists w WHERE NOT EXISTS (SELECT 1 FROM dbo.users u WHERE u.id = w.user_id)) AS orphans;`))[0];
}

async function main() {
  try {
    console.log('Database:', dbName);
    pool = await new sql.ConnectionPool(config).connect();
    same('đang nối đúng DB_NAME', await scalar('SELECT DB_NAME() AS db;'), dbName);
    node(['db/run-sql.js', MIGRATION]);
    check('034 lần 1: có dbo.wishlists', await scalar("SELECT OBJECT_ID('dbo.wishlists','U') AS id;"));
    const first = await schemaState();
    node(['db/run-sql.js', MIGRATION]);
    same('034 lần 2 chạy lại không lỗi, schema giữ nguyên', await schemaState(), first);

    same('cột dbo.wishlists đúng kiểu / NULL / IDENTITY / mặc định', first.columns, [
      ['id', 'int', 4, 0, false, true, null, null],
      ['user_id', 'int', 4, 0, false, false, null, null],
      ['product_id', 'int', 4, 0, false, false, null, null],
      ['variant_id', 'int', 4, 0, false, false, null, null],
      ['created_at', 'datetime2', 7, 3, false, false, 'DF_wishlists_created_at', '(sysutcdatetime())'],
    ]);
    same('CHECK của notifications và FK của wishlists đều đang bật và trusted', first.constraints, [
      ['CK_notifications_data', false, false], ['CK_notifications_read', false, false], ['CK_notifications_type', false, false],
      ['FK_wishlists_user', false, false], ['FK_wishlists_variant_product', false, false]]);
    same('index: PK, UNIQUE (user_id, variant_id), IX_wishlists_variant INCLUDE user_id', first.indexes, [
      ['IX_wishlists_variant', false, false, false, 'variant_id,user_id+'],
      ['PK_wishlists', true, false, true, 'id'],
      ['UQ_wishlists_user_variant', false, true, true, 'user_id,variant_id']]);
    same('FK: user_id -> users CASCADE, (product_id, variant_id) -> product_variants(product_id, id) NO ACTION', first.foreignKeys, [
      ['FK_wishlists_user', 'user_id', 'users', 'id', 'CASCADE', 'NO_ACTION'],
      ['FK_wishlists_variant_product', 'product_id', 'product_variants', 'product_id', 'NO_ACTION', 'NO_ACTION'],
      ['FK_wishlists_variant_product', 'variant_id', 'product_variants', 'id', 'NO_ACTION', 'NO_ACTION']]);
    same('CK_notifications_type đủ 6 loại', first.types, TYPES);

    const pair = await rows(`SELECT TOP 2 v.id, v.product_id FROM dbo.product_variants v
      WHERE v.product_id = (SELECT TOP 1 product_id FROM dbo.product_variants GROUP BY product_id HAVING COUNT(*) >= 2 ORDER BY product_id)
      ORDER BY v.id;`);
    check('có sản phẩm với ít nhất 2 biến thể để kiểm', pair.length === 2);
    const productId = pair[0].product_id, v1 = pair[0].id, v2 = pair[1].id;
    const other = await rows(`SELECT TOP 1 id, product_id FROM dbo.product_variants WHERE product_id <> ${productId} ORDER BY id;`);
    check('có biến thể của sản phẩm khác để kiểm', other.length === 1);
    const stockBefore = await stockOf([v1, v2, other[0].id]);

    const userA = await createUser('a'), userB = await createUser('b');
    await accepts('khách A thả tim biến thể 1', wishSql(userA, productId, v1));
    await rejects('thả tim trùng cùng khách + cùng biến thể bị chặn', wishSql(userA, productId, v1), [2601, 2627]);
    await accepts('cùng khách, biến thể khác của cùng sản phẩm được nhận', wishSql(userA, productId, v2));
    await accepts('khách B thả tim cùng biến thể 1 được nhận', wishSql(userB, productId, v1));
    await rejects('variant_id không thuộc product_id bị chặn', wishSql(userA, productId, other[0].id));
    await rejects('variant_id không tồn tại bị chặn', wishSql(userA, productId, `${v1} + 100000000`));
    same('created_at tự điền', await scalar(`SELECT COUNT(*) AS n FROM dbo.wishlists
        WHERE user_id IN (${userA}, ${userB}) AND created_at IS NOT NULL;`), 3);

    for (const type of TYPES) await accepts('notifications nhận type ' + type, notificationSql(userA, type));
    await rejects('notifications chặn loại lạ', notificationSql(userA, 'price_drop'));
    await rejects('notifications phân biệt hoa thường', notificationSql(userA, 'Back_In_Stock'));

    await accepts('xoá khách A', `DELETE FROM dbo.users WHERE id = ${userA};`);
    same('xoá khách A: tim của A mất theo', await scalar(`SELECT COUNT(*) AS n FROM dbo.wishlists WHERE user_id = ${userA};`), 0);
    same('xoá khách A: tim của B còn nguyên', await rows(`SELECT product_id, variant_id FROM dbo.wishlists WHERE user_id = ${userB};`),
      [{ product_id: productId, variant_id: v1 }]);

    node(['db/run-sql.js', VOUCHERS]);
    same("chạy lại 032 sau 034: CK_notifications_type vẫn có 'back_in_stock'", await notificationTypes(), TYPES);
    same('chạy lại 032 sau 034: schema wishlists và CHECK giữ nguyên', await schemaState(), first);

    same('tồn kho các biến thể dùng để kiểm không đổi', await stockOf([v1, v2, other[0].id]), stockBefore);
    same('dọn dữ liệu test: không còn khách test, không có tim mồ côi', await cleanup(), { users: 0, orphans: 0 });
    console.log(`\nOK: ${checks} kiểm tra đều đạt trên SQL Server thật (${dbName}).`);
  } finally {
    if (pool) {
      try {
        const left = await cleanup();
        if (left.users) console.error('Còn khách test chưa xoá, xoá tay: firebase_uid LIKE ' + UID_PREFIX + '%');
      } catch (e) { console.error('Không dọn được dữ liệu test, xoá tay: firebase_uid LIKE ' + UID_PREFIX + '%', e.message); }
      await pool.close();
    }
  }
}

main().catch(error => { console.error('FAIL:', error.message); process.exitCode = 1; });
