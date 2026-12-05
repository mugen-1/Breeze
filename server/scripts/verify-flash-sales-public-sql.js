'use strict';
const path = require('node:path');
require('dotenv').config({ path: path.join(__dirname, '..', '.env'), quiet: true });
const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');

const realDb = process.env.DB_NAME;
const dbName = 'BreezeFlashPublicTest_' + process.pid + '_' + Date.now();
if (!/^BreezeFlashPublicTest_[0-9]+_[0-9]+$/.test(dbName) || dbName === realDb) throw Error('Unsafe test database');
process.env.DB_NAME = dbName;
const { getPool, sql, config } = require('../db');
if (config.database !== dbName) throw Error('db.js không nhận DB tạm');
const F = require('../lib/flash-sale');
const quoted = '[' + dbName + ']', serverDir = path.join(__dirname, '..');
const MIN = 60000, VN = 7 * 3600000;

let pool, server, created = false, checks = 0;
const serverErrors = [];
function check(name, value) { assert.ok(value, name); checks++; console.log('PASS: ' + name); }
function same(name, actual, expected) { assert.deepEqual(actual, expected, name); checks++; console.log('PASS: ' + name); }
function adminSql(query) {
  execFileSync('sqlcmd', ['-E', '-S', config.server, '-d', 'master', '-No', '-b', '-Q', query], { stdio: 'pipe' });
}
const rows = async (text, inputs = {}) => {
  const r = pool.request();
  for (const [k, [type, v]] of Object.entries(inputs)) r.input(k, type, v);
  return (await r.query(text)).recordset;
};
const iso = d => (d === null ? null : new Date(d).toISOString());
const sqlNowMs = async () => (await rows('SELECT SYSUTCDATETIME() AS now;'))[0].now.getTime();
const vnInput = ms => new Date(ms + VN).toISOString().slice(0, 16);
const ISO_Z = /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/;

async function main() {
  try {
    adminSql('CREATE DATABASE ' + quoted + ';'); created = true;
    adminSql('ALTER AUTHORIZATION ON DATABASE::' + quoted + ' TO [' + String(config.user).replace(/]/g, ']]') + '];');
    console.log('Created disposable database:', dbName);
    execFileSync(process.execPath, ['scripts/setup-db.js', '--fresh'], { cwd: serverDir, env: { ...process.env, DB_NAME: dbName },
      stdio: 'pipe', maxBuffer: 4 * 1024 * 1024 });
    pool = await getPool();
    same('pool trỏ vào DB tạm', (await rows('SELECT DB_NAME() AS d;'))[0].d, dbName);

    require.cache[require.resolve('../middleware/auth')] = { exports: {
      async verifyFirebaseToken(req, res, next) {
        const id = Number(req.headers['x-test-user']); if (!id) return res.status(401).json({ status: 'error' });
        req.user = (await pool.request().input('id', sql.Int, id).query('SELECT id, email, role FROM dbo.users WHERE id=@id;')).recordset[0];
        if (!req.user) return res.status(401).json({ status: 'error' });
        next();
      },
    } };
    const savedError = console.error;
    console.error = (...a) => { serverErrors.push(a.map(String).join(' ')); };
    const express = require('express');
    const app = express(); app.use(express.json());
    app.use('/api/admin', require('../routes/admin'));
    app.use('/api/products', require('../routes/products'));
    app.use('/api/cart', require('../routes/cart'));
    app.use('/api/flash-sales', require('../routes/flash-sales'));
    server = app.listen(0, '127.0.0.1'); await new Promise(resolve => server.once('listening', resolve));
    const base = `http://127.0.0.1:${server.address().port}/api`;
    const call = async (who, method, url, body) => {
      const r = await fetch(base + url, { method, headers: { 'Content-Type': 'application/json', ...(who ? { 'x-test-user': String(who) } : {}) },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
      return { status: r.status, cache: r.headers.get('cache-control'), body: await r.json() };
    };
    const mkUser = async role => (await rows('INSERT INTO dbo.users (firebase_uid, email, role) OUTPUT INSERTED.id VALUES (@tag, @email, @role);',
      { tag: [sql.VarChar(128), `flash-pub-${role}-${process.pid}`], email: [sql.VarChar(255), `${role}.pub@example.test`],
        role: [sql.VarChar(20), role] }))[0].id;
    const admin = await mkUser('admin'), customer = await mkUser('customer');

    const goods = (await rows(`SELECT TOP (4) p.id FROM dbo.products p
      JOIN dbo.product_variants v ON v.product_id = p.id AND v.is_base = 1
      WHERE p.is_active = 1 AND v.is_active = 1 AND v.stock >= 2
        AND NOT EXISTS (SELECT 1 FROM dbo.product_colors pc WHERE pc.product_id = p.id)
        AND NOT EXISTS (SELECT 1 FROM dbo.product_variants nv WHERE nv.product_id = p.id AND nv.is_base = 0)
      ORDER BY p.id;`)).map(r => r.id);
    same('có 4 sản phẩm BASE còn hàng để thử', goods.length, 4);
    const [pA, pB, pC, pD] = goods;
    await rows(`UPDATE dbo.products SET price = 200000, sale_price = 150000 WHERE id IN (${pA}, ${pB}, ${pC});
      UPDATE dbo.products SET price = 180000, sale_price = NULL WHERE id = ${pD};`);

    const allVersions = async () => rows(`SELECT id, flash_sale_id, version_no, name, duration_min, valid_from, valid_until
      FROM dbo.flash_sale_versions ORDER BY flash_sale_id, version_no;`);
    const current = async () => {
      const r = await call(null, 'GET', '/flash-sales/current');
      assert.equal(r.status, 200, JSON.stringify(r.body));
      assert.equal(r.cache, 'no-store');
      return r.body;
    };
    const asLib = async (name, body) => {
      const now = new Date(body.server_now), vs = await allVersions();
      const r = F.roundAt(vs, now), n = F.nextProgram(vs, now);
      const title = r.kind === 'program' ? vs.find(v => v.id === r.versionId).name : null;
      same(name + ': round + next_program khớp roundAt() / nextProgram() của lib tới ms',
        [body.round.kind, body.round.flash_sale_id, body.round.title, body.round.starts_at, body.round.ends_at, body.next_program],
        [r.kind, r.saleId, title, iso(r.startsAt), iso(r.endsAt),
          n ? { flash_sale_id: n.saleId, name: n.name, starts_at: iso(n.startsAt) } : null]);
      return r;
    };
    const anchor = async (id, minutesAgo) => {
      await rows(`DECLARE @d INT = DATEDIFF(MINUTE, (SELECT valid_from FROM dbo.flash_sale_versions WHERE flash_sale_id = @id
          AND version_no = 1), DATEADD(MINUTE, DATEDIFF(MINUTE, 0, SYSUTCDATETIME()), 0)) - @ago;
        UPDATE dbo.flash_sale_versions SET valid_from = DATEADD(MINUTE, @d, valid_from), valid_until = DATEADD(MINUTE, @d, valid_until)
          WHERE flash_sale_id = @id;
        UPDATE dbo.flash_sales SET stop_requested_at = DATEADD(MINUTE, @d, stop_requested_at), stopped_at = DATEADD(MINUTE, @d, stopped_at)
          WHERE id = @id;`, { id: [sql.Int, id], ago: [sql.Int, minutesAgo] });
      return (await rows(`SELECT valid_from FROM dbo.flash_sale_versions WHERE flash_sale_id = ${id} AND version_no = 1;`))[0]
        .valid_from.getTime();
    };
    const newest = async () => (await rows(`SELECT TOP (10) id FROM dbo.products WHERE is_active = 1 AND sale_price IS NOT NULL
      ORDER BY created_at DESC, id DESC;`)).map(r => r.id);
    const productFlash = async id => (await call(null, 'GET', `/products/${id}`)).body.flash;
    const cartLine = async id => (await call(customer, 'GET', '/cart')).body.items.find(i => i.product_id === id);

    const c0 = await current();
    check('không có chương trình: 200, server_now ISO Z, giờ ISO Z, không cần đăng nhập', ISO_Z.test(c0.server_now)
      && ISO_Z.test(c0.round.starts_at) && ISO_Z.test(c0.round.ends_at));
    const r0 = await asLib('không có chương trình', c0);
    same('không có chương trình: vòng mặc định theo giờ tròn', [r0.kind, new Date(c0.round.starts_at).getTime() % 3600000,
      new Date(c0.round.ends_at).getTime() - new Date(c0.round.starts_at).getTime()], ['default', 0, 3600000]);
    same('vòng mặc định: TOP 10 sale_price IS NOT NULL, is_active = 1, created_at DESC; flash_price null, flash null, title null',
      [c0.round.items.map(i => i.id), c0.round.items.every(i => i.flash_price === null && i.flash === null), c0.round.title],
      [await newest(), true, null]);
    check('item vòng mặc định có đủ trường như /api/products', ['id', 'category_slug', 'name_vi', 'name_en', 'images', 'price',
      'sale_price', 'stock', 'available', 'variants', 'colors', 'flash', 'flash_price'].every(k => k in c0.round.items[0]));

    const startAt = Math.floor((await sqlNowMs()) / MIN) * MIN + 5 * MIN;
    const p1 = await call(admin, 'POST', '/admin/flash-sales', { name: 'Sale trưa', starts_at: vnInput(startAt), duration_min: 20,
      items: [{ product_id: pA, flash_price: 90000 }, { product_id: pB, flash_price: 95000 }, { product_id: pC, flash_price: 3000 }] });
    same('tạo chương trình -> 201', p1.status, 201);
    const s1 = p1.body.flash_sale.id;
    const c1 = await current();
    await asLib('trước S', c1);
    same('trước S: vòng mặc định, next_program = S (<= 60 phút)', [c1.round.kind, c1.next_program],
      ['default', { flash_sale_id: s1, name: 'Sale trưa', starts_at: iso(startAt) }]);
    check('trước S: vòng mặc định kết thúc ở S hoặc giờ tròn kế tiếp', new Date(c1.round.ends_at).getTime() <= startAt);
    same('trước S: /api/products/:id flash null', await productFlash(pA), null);
    await rows(`UPDATE dbo.flash_sale_versions SET valid_from = DATEADD(MINUTE, 70, valid_from) WHERE flash_sale_id = ${s1};`);
    const cFar = await current();
    await asLib('S cách > 60 phút', cFar);
    same('S cách > 60 phút: next_program null', cFar.next_program, null);

    same('khách thêm pA x2 vào giỏ', (await call(customer, 'POST', '/cart', { product_id: pA, quantity: 2 })).status, 200);
    same('khách thêm pD x1 vào giỏ', (await call(customer, 'POST', '/cart', { product_id: pD, quantity: 1 })).status, 200);
    same('ngừng bán pC (admin) -> 200', (await call(admin, 'PUT', `/admin/products/${pC}`, { is_active: false })).status, 200);
    const from1 = await anchor(s1, 5);
    const c2 = await current();
    const r2 = await asLib('trong vòng chương trình', c2);
    const ends2 = iso(from1 + 20 * MIN);
    same('trong vòng: program, title = tên phiên bản, giờ vòng đúng', [c2.round.kind, c2.round.flash_sale_id, c2.round.title,
      c2.round.starts_at, c2.round.ends_at, c2.next_program], ['program', s1, 'Sale trưa', iso(from1), ends2, null]);
    same('trong vòng: bỏ sản phẩm ngừng bán, sắp theo id, flash_price + flash', c2.round.items.map(i => [i.id, i.flash_price, i.flash]),
      [[pA, 90000], [pB, 95000]].sort((a, b) => a[0] - b[0]).map(([id, fp]) => [id, fp, { sale_id: s1, flash_price: fp, ends_at: ends2 }]));
    const [fA, lineA, fD, lineD] = [await productFlash(pA), await cartLine(pA), await productFlash(pD), await cartLine(pD)];
    same('trong vòng: flash_price /current = fl.flash_price /api/products = unit_price /api/cart', [fA.flash_price, lineA.unit_price,
      lineA.flash], [c2.round.items.find(i => i.id === pA).flash_price, 90000, { sale_id: s1, flash_price: 90000, ends_at: ends2 }]);
    same('trong vòng: sản phẩm ngoài chương trình -> flash null, giá thường', [fD, lineD.flash, lineD.unit_price], [null, null, 180000]);
    same('trong vòng: lib đồng ý đây là vòng chương trình', r2.kind, 'program');

    const e1 = await call(admin, 'PUT', `/admin/flash-sales/${s1}`, { name: 'Tên mới', duration_min: 30,
      items: [{ product_id: pB, flash_price: 80000 }] });
    same('sửa khi đang chạy -> bản chờ ở vòng kế tiếp', [e1.status, e1.body.effective_from], [200, iso(from1 + 80 * MIN)]);
    const c3 = await current();
    await asLib('có bản chờ, đang trong vòng bản cũ', c3);
    same('vòng đang chạy không đổi (title / sản phẩm bản cũ), next_program null (> 60 phút)', [c3.round.title,
      c3.round.items.map(i => i.id), c3.next_program], ['Sale trưa', [pA, pB].sort((a, b) => a - b), null]);
    const from1b = await anchor(s1, 30);
    const c4 = await current();
    await asLib('khoảng nghỉ', c4);
    same('khoảng nghỉ: vòng mặc định tới vòng kế tiếp; next_program lấy tên bản chờ', [c4.round.kind, c4.round.starts_at,
      c4.round.ends_at, c4.next_program], ['default', iso(from1b + 20 * MIN), iso(from1b + 80 * MIN),
      { flash_sale_id: s1, name: 'Tên mới', starts_at: iso(from1b + 80 * MIN) }]);
    same('khoảng nghỉ: sản phẩm vòng mặc định', [c4.round.items.map(i => i.id), c4.round.items.every(i => i.flash_price === null)],
      [await newest(), true]);
    same('khoảng nghỉ: /api/products flash null, giỏ giá thường', [await productFlash(pA), (await cartLine(pA)).unit_price, (await cartLine(pA)).flash],
      [null, 150000, null]);

    const from1c = await anchor(s1, 5);
    const st = await call(admin, 'POST', `/admin/flash-sales/${s1}/stop`);
    same('ngưng giữa vòng -> stopping, stopped_at = hết vòng', [st.status, st.body.flash_sale.status, st.body.stopped_at],
      [200, 'stopping', iso(from1c + 20 * MIN)]);
    const c5 = await current();
    await asLib('stopping', c5);
    same('stopping: vòng đang chạy giữ tới stopped_at, next_program null', [c5.round.kind, c5.round.ends_at, c5.next_program],
      ['program', iso(from1c + 20 * MIN), null]);
    same('stopping: /api/products vẫn flash tới hết vòng', (await productFlash(pA)).flash_price, 90000);
    const from1d = await anchor(s1, 30);
    const c6 = await current();
    const r6 = await asLib('sau ngưng', c6);
    same('sau ngưng: vòng mặc định, không có next_program (bản chờ đã rỗng)', [r6.kind, c6.next_program], ['default', null]);
    check('sau ngưng: vòng mặc định bắt đầu ở lúc ngưng hoặc giờ tròn sau đó', new Date(c6.round.starts_at).getTime() >= from1d + 20 * MIN
      || new Date(c6.round.starts_at).getTime() % 3600000 === 0);
    same('sau ngưng: /api/products flash null, giỏ giá thường', [await productFlash(pA), (await cartLine(pA)).unit_price], [null, 150000]);

    const p2 = await call(admin, 'POST', '/admin/flash-sales', { name: 'Toàn hàng ngừng bán', starts_at: vnInput(startAt + 10 * MIN),
      duration_min: 15, items: [{ product_id: pB, flash_price: 1000 }] });
    same('tạo chương trình 2 (chương trình 1 đã ngưng) -> 201', p2.status, 201);
    same('ngừng bán pB -> 200', (await call(admin, 'PUT', `/admin/products/${pB}`, { is_active: false })).status, 200);
    await anchor(p2.body.flash_sale.id, 3);
    const c7 = await current();
    await asLib('chương trình toàn sản phẩm ngừng bán', c7);
    same('vòng chương trình vẫn trả, items rỗng', [c7.round.kind, c7.round.title, c7.round.items], ['program', 'Toàn hàng ngừng bán', []]);

    console.error = savedError;
    same('không có lỗi server nào', serverErrors, []);
    console.log(`\nOK: ${checks} kiểm tra đều đạt trên SQL Server thật (${dbName}).`);
  } finally {
    if (server) await new Promise(resolve => server.close(resolve));
    try { if (pool && pool.connected) await pool.close(); } catch (_) { }
    if (created) {
      try {
        adminSql(`ALTER DATABASE ${quoted} SET SINGLE_USER WITH ROLLBACK IMMEDIATE; DROP DATABASE ${quoted};`);
        console.log('Dropped disposable database:', dbName);
      } catch (e) { console.log('Không xoá được DB tạm, xoá tay:', dbName, e.message); }
    }
  }
}

main().catch(error => { console.log('FAIL:', error.message); if (serverErrors.length) console.log(serverErrors.join('\n')); process.exitCode = 1; });
