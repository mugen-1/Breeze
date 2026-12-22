'use strict';
const path = require('node:path');
const util = require('node:util');
require('dotenv').config({ path: path.join(__dirname, '..', '.env'), quiet: true });
const assert = require('node:assert/strict');

const dbName = process.env.DB_NAME;
if (!dbName || dbName.trim().toLowerCase() === 'breezeshopdb') throw Error('Unsafe database: đặt DB_NAME trỏ DB sao chép, không phải BreezeShopDB');
const { getPool, sql, config } = require('../db');
if (config.database !== dbName) throw Error('db.js không nhận DB_NAME');

const PREFIX = 'verify-wishlist-api-' + process.pid + '-' + Date.now() + '-';
const BASE_ONLY = `p.is_active = 1 AND v.is_active = 1 AND v.is_base = 1
      AND NOT EXISTS (SELECT 1 FROM dbo.product_colors pc WHERE pc.product_id = p.id)
      AND NOT EXISTS (SELECT 1 FROM dbo.product_variants nv WHERE nv.product_id = p.id AND nv.is_base = 0)`;

let pool, server, checks = 0;
const serverErrors = [];
function check(name, value) { assert.ok(value, name); checks++; console.log('PASS: ' + name); }
function same(name, actual, expected) { assert.deepEqual(actual, expected, name); checks++; console.log('PASS: ' + name); }
const rows = async text => (await pool.request().query(text)).recordset;
const scalar = async text => { const r = await rows(text); return r.length ? Object.values(r[0])[0] : null; };
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

async function mkUser(suffix) {
  return (await pool.request().input('uid', sql.VarChar(128), PREFIX + suffix).input('name', sql.NVarChar(150), 'verify wishlist ' + suffix)
    .query(`INSERT INTO dbo.users (firebase_uid, email, display_name) OUTPUT INSERTED.id VALUES (@uid, NULL, @name);`)).recordset[0].id;
}

async function pickVariant(inStock) {
  const found = (await rows(`SELECT TOP (1) p.id AS pid, v.id AS vid FROM dbo.products p
    JOIN dbo.product_variants v ON v.product_id = p.id
    WHERE ${BASE_ONLY} AND v.stock ${inStock ? '> 0' : '= 0'} ORDER BY p.id;`))[0];
  if (found) return { ...found, created: false };
  const kind = inStock ? 'in' : 'out';
  const category = await scalar('SELECT TOP (1) id FROM dbo.categories ORDER BY id;');
  const stock = inStock ? 3 : 0;
  const pid = (await pool.request().input('slug', sql.VarChar(160), PREFIX + kind).input('cat', sql.Int, category).input('stock', sql.Int, stock)
    .query(`INSERT INTO dbo.products (slug, name_vi, price, category_id, stock) OUTPUT INSERTED.id
      VALUES (@slug, N'verify wishlist ${kind}', 100000, @cat, @stock);`)).recordset[0].id;
  const vid = (await pool.request().input('pid', sql.Int, pid).input('stock', sql.Int, stock)
    .query(`INSERT INTO dbo.product_variants (product_id, sku, is_base, stock) OUTPUT INSERTED.id
      VALUES (@pid, CONCAT('VERIFY-WL-', @pid), 1, @stock);`)).recordset[0].id;
  return { pid, vid, created: true };
}

async function snapshot(list) {
  const ids = list.map(x => x.vid).join(',');
  return rows(`SELECT v.id, v.stock, v.is_active, p.stock AS product_stock, p.is_active AS product_active, p.updated_at
    FROM dbo.product_variants v JOIN dbo.products p ON p.id = v.product_id WHERE v.id IN (${ids}) ORDER BY v.id;`);
}

async function cleanup() {
  await pool.request().query(`
    DELETE FROM dbo.wishlists WHERE user_id IN (SELECT id FROM dbo.users WHERE firebase_uid LIKE '${PREFIX}%')
      OR product_id IN (SELECT id FROM dbo.products WHERE slug LIKE '${PREFIX}%');
    DELETE FROM dbo.users WHERE firebase_uid LIKE '${PREFIX}%';
    DELETE FROM dbo.product_variants WHERE product_id IN (SELECT id FROM dbo.products WHERE slug LIKE '${PREFIX}%');
    DELETE FROM dbo.products WHERE slug LIKE '${PREFIX}%';`);
  return (await rows(`SELECT
      (SELECT COUNT(*) FROM dbo.users WHERE firebase_uid LIKE '${PREFIX}%') AS users,
      (SELECT COUNT(*) FROM dbo.products WHERE slug LIKE '${PREFIX}%') AS products,
      (SELECT COUNT(*) FROM dbo.wishlists w WHERE NOT EXISTS (SELECT 1 FROM dbo.users u WHERE u.id = w.user_id)) AS orphans;`))[0];
}

async function main() {
  let blocker = null;
  const savedError = console.error;
  try {
    pool = await getPool();
    const current = await scalar('SELECT DB_NAME() AS d;');
    console.log('DB_NAME() = ' + current);
    if (current !== dbName) throw Error('Sai DB, dừng: ' + current);
    if (!(await scalar("SELECT OBJECT_ID('dbo.wishlists', 'U') AS id;"))) throw Error('Thiếu dbo.wishlists: chạy 034_wishlists.sql trước');

    require.cache[require.resolve('../middleware/auth')] = { exports: {
      async verifyFirebaseToken(req, res, next) {
        const id = Number(req.headers['x-test-user']);
        if (!id) return res.status(401).json({ status: 'error' });
        req.user = (await pool.request().input('id', sql.Int, id)
          .query('SELECT id, email, role, display_name, firebase_uid, IsBlacklisted AS is_blacklisted FROM dbo.users WHERE id = @id;')).recordset[0];
        if (!req.user) return res.status(401).json({ status: 'error' });
        req.user.is_blacklisted = !!req.user.is_blacklisted;
        next();
      },
    } };
    console.error = (...a) => { serverErrors.push(util.format(...a)); };
    const express = require('express');
    const app = express();
    app.use(express.json());
    app.use('/api/wishlist', require('../routes/wishlist'));
    server = app.listen(0, '127.0.0.1');
    await new Promise(resolve => server.once('listening', resolve));
    const base = `http://127.0.0.1:${server.address().port}/api/wishlist`;
    const call = async (who, method, tail = '') => {
      const r = await fetch(base + tail, { method, headers: { 'x-test-user': String(who) } });
      const text = await r.text();
      return { status: r.status, body: JSON.parse(text), text };
    };
    const count = (uid, vid) => scalar(`SELECT COUNT(*) AS n FROM dbo.wishlists WHERE user_id = ${uid} AND variant_id = ${vid};`);
    const createdAt = (uid, vid) => scalar(`SELECT CONVERT(VARCHAR(30), created_at, 126) AS t FROM dbo.wishlists
      WHERE user_id = ${uid} AND variant_id = ${vid};`);

    const A = await mkUser('a'), B = await mkUser('b');
    console.log(`Khách test: A ${A}, B ${B}`);
    const inStock = await pickVariant(true), soldOut = await pickVariant(false);
    console.log(`Biến thể còn hàng: product ${inStock.pid} / variant ${inStock.vid}${inStock.created ? ' (tạo mới)' : ''}`);
    console.log(`Biến thể hết hàng: product ${soldOut.pid} / variant ${soldOut.vid}${soldOut.created ? ' (tạo mới)' : ''}`);
    const before = await snapshot([inStock, soldOut]);

    const put1 = await call(A, 'PUT', '/' + inStock.vid);
    same('thả tim: 200 + product_id, variant_id, liked', [put1.status, put1.body],
      [200, { product_id: inStock.pid, variant_id: inStock.vid, liked: true }]);
    same('thả tim: có đúng 1 dòng', await count(A, inStock.vid), 1);
    const firstAt = await createdAt(A, inStock.vid);
    const put2 = await call(A, 'PUT', '/' + inStock.vid);
    same('thả trùng: 200, vẫn 1 dòng', [put2.status, await count(A, inStock.vid)], [200, 1]);
    same('thả trùng: created_at không đổi', await createdAt(A, inStock.vid), firstAt);
    const del1 = await call(A, 'DELETE', '/' + inStock.vid);
    same('bỏ tim: 200 + liked false, không còn dòng', [del1.status, del1.body, await count(A, inStock.vid)],
      [200, { variant_id: inStock.vid, liked: false }, 0]);
    const del2 = await call(A, 'DELETE', '/' + inStock.vid);
    same('bỏ tim lần hai: vẫn 200', [del2.status, del2.body, await count(A, inStock.vid)],
      [200, { variant_id: inStock.vid, liked: false }, 0]);

    const burst = await Promise.all(Array.from({ length: 10 }, () => call(A, 'PUT', '/' + inStock.vid)));
    same('10 PUT cùng lúc: đều 200', burst.map(r => r.status), Array(10).fill(200));
    same('10 PUT cùng lúc: chỉ 1 dòng', await count(A, inStock.vid), 1);

    const putB = await call(B, 'PUT', '/' + soldOut.vid);
    same('khách B thả tim biến thể hết hàng: 200', [putB.status, putB.body.liked], [200, true]);
    const listA = await call(A, 'GET');
    same('khách A chỉ thấy tim của mình', listA.body.items.map(i => i.variant_id), [inStock.vid]);
    const idsA = await call(A, 'GET', '/ids');
    same('GET /ids của A chỉ có tim của A', idsA.body.items, [{ product_id: inStock.pid, variant_id: inStock.vid }]);
    const delOther = await call(A, 'DELETE', '/' + soldOut.vid);
    same('A bỏ tim biến thể B đã thả: 200 nhưng tim của B còn nguyên', [delOther.status, await count(B, soldOut.vid)], [200, 1]);

    same('status biến thể còn hàng = available', listA.body.items[0].status, 'available');
    const listB = await call(B, 'GET');
    same('status biến thể hết hàng = sold_out', listB.body.items.map(i => [i.variant_id, i.status]), [[soldOut.vid, 'sold_out']]);
    check('GET không trả số tồn kho', !/stock/.test(listA.text) && !/stock/.test(listB.text));

    blocker = new sql.Transaction(pool);
    await blocker.begin();
    await new sql.Request(blocker).input('pid', sql.Int, inStock.pid)
      .query('SELECT id FROM dbo.products WITH (UPDLOCK, HOLDLOCK) WHERE id = @pid;');
    const waiting = call(B, 'PUT', '/' + inStock.vid);
    const early = await Promise.race([waiting.then(() => 'done'), sleep(1500).then(() => 'pending')]);
    same('sản phẩm đang bị transaction khác khoá: PUT phải chờ', early, 'pending');
    same('trong lúc chờ: chưa có dòng nào được ghi', await count(B, inStock.vid), 0);
    await blocker.commit();
    blocker = null;
    const released = await waiting;
    same('transaction kia kết thúc: PUT trả 200, có 1 dòng', [released.status, released.body.liked, await count(B, inStock.vid)], [200, true, 1]);
    check('không có deadlock (1205) hay lỗi 500 ở server', !serverErrors.some(line => /1205|deadlock/i.test(line)) && serverErrors.length === 0);

    same('tồn kho và trạng thái sản phẩm dùng để kiểm không đổi', await snapshot([inStock, soldOut]), before);
    same('dọn dữ liệu test: không còn khách, sản phẩm test, tim mồ côi', await cleanup(), { users: 0, products: 0, orphans: 0 });
    console.log(`\nOK: ${checks} kiểm tra đều đạt trên SQL Server thật (${dbName}).`);
  } finally {
    console.error = savedError;
    if (serverErrors.length) console.error('Lỗi server ghi nhận:\n' + serverErrors.join('\n'));
    if (blocker) { try { await blocker.rollback(); } catch (_) { } }
    if (server) await new Promise(resolve => server.close(resolve));
    if (pool) {
      try {
        const left = await cleanup();
        if (left.users || left.products) console.error('Còn dữ liệu test chưa xoá, xoá tay theo tiền tố ' + PREFIX);
      } catch (e) { console.error('Không dọn được dữ liệu test, xoá tay theo tiền tố ' + PREFIX, e.message); }
      await pool.close();
    }
  }
}

main().catch(error => { console.error('FAIL:', error.message); process.exitCode = 1; });
