'use strict';
const path = require('node:path');
const util = require('node:util');
require('dotenv').config({ path: path.join(__dirname, '..', '.env'), quiet: true });
const assert = require('node:assert/strict');

const dbName = process.env.DB_NAME;
if (!dbName || dbName.trim().toLowerCase() === 'breezeshopdb') throw Error('Unsafe database: đặt DB_NAME trỏ DB sao chép, không phải BreezeShopDB');
const { getPool, sql, config } = require('../db');
if (config.database !== dbName) throw Error('db.js không nhận DB_NAME');

const PREFIX = 'verify-wishlist-demand-' + process.pid + '-' + Date.now() + '-';
const serverErrors = [];
let pool, server, base, checks = 0;

function same(name, actual, expected) { assert.deepEqual(actual, expected, name); checks++; console.log('PASS: ' + name); }
function check(name, value) { same(name, !!value, true); }
const rows = async text => (await pool.request().query(text)).recordset;
const scalar = async text => { const r = await rows(text); return r.length ? Object.values(r[0])[0] : null; };

async function call(who, method, url) {
  const r = await fetch(base + '/api/' + url, { method, headers: { 'x-test-user': String(who) }, signal: AbortSignal.timeout(30000) });
  const text = await r.text();
  let body = null;
  try { body = JSON.parse(text); } catch (_) { body = text; }
  return { status: r.status, body, cache: r.headers.get('cache-control') };
}

async function mkUser(name, role = 'customer') {
  return (await pool.request().input('uid', sql.VarChar(128), PREFIX + name).input('name', sql.NVarChar(150), 'verify demand ' + name)
    .input('role', sql.VarChar(20), role)
    .query('INSERT INTO dbo.users (firebase_uid, email, display_name, role) OUTPUT INSERTED.id VALUES (@uid, NULL, @name, @role);')).recordset[0].id;
}

async function mkSizedProduct(categoryId) {
  const pid = (await pool.request().input('slug', sql.VarChar(160), PREFIX + 'ao').input('cat', sql.Int, categoryId)
    .query(`INSERT INTO dbo.products (slug, name_vi, name_en, price, category_id, stock) OUTPUT INSERTED.id
      VALUES (@slug, N'verify demand áo', N'verify demand shirt', 100000, @cat, 0);`)).recordset[0].id;
  const add = async (size, stock, isBase) => (await pool.request().input('pid', sql.Int, pid).input('size', sql.NVarChar(40), size)
    .input('stock', sql.Int, stock).input('base', sql.Bit, isBase).input('sku', sql.VarChar(80), 'VERIFY-WD-' + pid + '-' + (size || 'BASE'))
    .query(`INSERT INTO dbo.product_variants (product_id, sku, size, is_base, stock) OUTPUT INSERTED.id
      VALUES (@pid, @sku, @size, @base, @stock);`)).recordset[0].id;
  return { pid, base: await add(null, 0, true), m: await add('M', 0, false), l: await add('L', 0, false), s: await add('S', 2, false) };
}

async function cleanup() {
  await pool.request().query(`
    DECLARE @users TABLE (id INT PRIMARY KEY);
    INSERT INTO @users SELECT id FROM dbo.users WHERE firebase_uid LIKE '${PREFIX}%';
    DECLARE @products TABLE (id INT PRIMARY KEY);
    INSERT INTO @products SELECT id FROM dbo.products WHERE slug LIKE '${PREFIX}%';
    DELETE FROM dbo.notifications WHERE user_id IN (SELECT id FROM @users);
    DELETE FROM dbo.wishlists WHERE user_id IN (SELECT id FROM @users) OR product_id IN (SELECT id FROM @products);
    DELETE FROM dbo.product_variants WHERE product_id IN (SELECT id FROM @products);
    DELETE FROM dbo.products WHERE id IN (SELECT id FROM @products);
    DELETE FROM dbo.users WHERE id IN (SELECT id FROM @users);`);
  return (await rows(`SELECT
      (SELECT COUNT(*) FROM dbo.users WHERE firebase_uid LIKE '${PREFIX}%') AS users,
      (SELECT COUNT(*) FROM dbo.products WHERE slug LIKE '${PREFIX}%') AS products,
      (SELECT COUNT(*) FROM dbo.product_variants WHERE sku LIKE 'VERIFY-WD-%') AS variants,
      (SELECT COUNT(*) FROM dbo.wishlists w WHERE NOT EXISTS (SELECT 1 FROM dbo.users u WHERE u.id = w.user_id)) AS orphans;`))[0];
}

async function main() {
  const savedError = console.error;
  try {
    pool = await getPool();
    const current = await scalar('SELECT DB_NAME() AS d;');
    console.log('DB_NAME() = ' + current);
    if (current !== dbName) throw Error('Sai DB, dừng: ' + current);
    if (!(await scalar("SELECT OBJECT_ID('dbo.wishlists', 'U') AS id;"))) throw Error('Thiếu dbo.wishlists: chạy 034_wishlists.sql trước');
    const apparel = await scalar("SELECT id FROM dbo.categories WHERE slug = 'sanpham-ao';");
    if (apparel === null) throw Error('Thiếu danh mục sanpham-ao');
    const auditBefore = await scalar('SELECT COUNT(*) AS n FROM dbo.audit_logs;');
    const notifBefore = await scalar('SELECT COUNT(*) AS n FROM dbo.notifications;');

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
      adminEmailSet: () => new Set(),
    } };
    console.error = (...a) => { serverErrors.push(util.format(...a)); };
    const express = require('express');
    const app = express();
    app.use(express.json());
    app.use('/api/wishlist', require('../routes/wishlist'));
    app.use('/api/admin', require('../routes/admin'));
    server = app.listen(0, '127.0.0.1');
    await new Promise(resolve => server.once('listening', resolve));
    base = 'http://127.0.0.1:' + server.address().port;

    const A = await mkUser('a'), B = await mkUser('b'), C = await mkUser('c'), D = await mkUser('d'), E = await mkUser('e');
    const S = await mkUser('staff', 'staff'), ADM = await mkUser('admin', 'admin');
    console.log(`Tài khoản test: khách ${[A, B, C, D, E].join(', ')}; staff ${S}; admin ${ADM}`);
    const p = await mkSizedProduct(apparel);
    console.log(`Sản phẩm test ${p.pid}: BASE ${p.base}, M ${p.m}, L ${p.l}, S ${p.s}`);

    const like = async (who, vid) => same(`khách ${who} thả tim biến thể ${vid}`, (await call(who, 'PUT', 'wishlist/' + vid)).status, 200);
    for (const who of [A, B, C]) await like(who, p.m);
    for (const who of [D, E]) await like(who, p.l);
    await like(A, p.s);
    await pool.request().query(`INSERT INTO dbo.wishlists (user_id, product_id, variant_id) VALUES
      (${S}, ${p.pid}, ${p.m}), (${ADM}, ${p.pid}, ${p.l}), (${A}, ${p.pid}, ${p.base});`);

    const mine = async (who = ADM) => {
      const r = await call(who, 'GET', 'admin/wishlist');
      assert.equal(r.status, 200, 'GET /api/admin/wishlist phải 200');
      assert.ok(r.body.items.length < 50 || r.body.items.some(i => i.product_id === p.pid),
        'DB sao chép có từ 50 biến thể hết hàng được thả tim trở lên, không kiểm được');
      return r.body.items.filter(i => i.product_id === p.pid).map(i => [i.size, i.likes]);
    };

    const first = await call(ADM, 'GET', 'admin/wishlist');
    same('admin xem được, no-store', [first.status, first.cache], [200, 'no-store']);
    same('staff cũng xem được', (await call(S, 'GET', 'admin/wishlist')).status, 200);
    same('khách bị chặn 403', (await call(A, 'GET', 'admin/wishlist')).status, 403);
    same('đếm đúng số khách theo từng size, bỏ size còn hàng và BASE, bỏ tim của staff / admin', await mine(), [['M', 3], ['L', 2]]);
    const row = first.body.items.find(i => i.variant_id === p.m);
    same('dòng có đúng các trường, không có thông tin khách', Object.keys(row).sort(),
      ['color', 'first_liked_at', 'likes', 'name_en', 'name_vi', 'product_id', 'size', 'variant_id']);
    same('tên và size đúng', [row.name_vi, row.name_en, row.size, row.color], ['verify demand áo', 'verify demand shirt', 'M', null]);
    check('first_liked_at là thời điểm hợp lệ', Number.isFinite(new Date(row.first_liked_at).getTime()));

    same('khách bỏ tim -> số giảm', (await call(E, 'DELETE', 'wishlist/' + p.l)).status, 200);
    same('sau khi bỏ tim: L còn 1', await mine(), [['M', 3], ['L', 1]]);

    await pool.request().input('id', sql.Int, C).query("UPDATE dbo.users SET role = 'staff' WHERE id = @id;");
    same('tài khoản đổi sang staff thì không còn được đếm', await mine(), [['M', 2], ['L', 1]]);

    await pool.request().input('id', sql.Int, p.m).query('UPDATE dbo.product_variants SET stock = 4, updated_at = SYSUTCDATETIME() WHERE id = @id;');
    same('nhập hàng cho size M thì M biến mất khỏi kết quả', await mine(), [['L', 1]]);
    await pool.request().input('id', sql.Int, p.l).query('UPDATE dbo.product_variants SET is_active = 0 WHERE id = @id;');
    same('tắt size L thì L cũng biến mất', await mine(), []);

    check('không có lỗi 500 ở server', serverErrors.length === 0);
    same('không ghi audit_logs vì chỉ đọc', await scalar('SELECT COUNT(*) AS n FROM dbo.audit_logs;'), auditBefore);
    same('không tạo thông báo', await scalar('SELECT COUNT(*) AS n FROM dbo.notifications;'), notifBefore);
    same('dọn dữ liệu test: không còn tài khoản, sản phẩm, biến thể, tim mồ côi', await cleanup(),
      { users: 0, products: 0, variants: 0, orphans: 0 });
    console.log(`\nOK: ${checks} kiểm tra đều đạt trên SQL Server thật (${dbName}).`);
  } finally {
    console.error = savedError;
    if (serverErrors.length) console.error('Lỗi server ghi nhận:\n' + serverErrors.join('\n'));
    if (server) await new Promise(resolve => server.close(resolve));
    if (pool) {
      try {
        const left = await cleanup();
        if (left.users || left.products || left.variants) console.error('Còn dữ liệu test chưa xoá, xoá tay theo tiền tố ' + PREFIX);
      } catch (e) { console.error('Không dọn được dữ liệu test, xoá tay theo tiền tố ' + PREFIX, e.message); }
      await pool.close();
    }
  }
}

main().catch(error => { console.error('FAIL:', error.message); process.exitCode = 1; });
