'use strict';
const path = require('node:path');
require('dotenv').config({ path: path.join(__dirname, '..', '.env'), quiet: true });
const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');

const realDb = process.env.DB_NAME;
const dbName = 'BreezeFlashApiTest_' + process.pid + '_' + Date.now();
if (!/^BreezeFlashApiTest_[0-9]+_[0-9]+$/.test(dbName) || dbName === realDb) throw Error('Unsafe test database');
process.env.DB_NAME = dbName;
const { getPool, sql, config } = require('../db');
if (config.database !== dbName) throw Error('db.js không nhận DB tạm');
const quoted = '[' + dbName + ']', serverDir = path.join(__dirname, '..');
const MIN = 60000, VN = 7 * 3600000, RACE_ROUNDS = 12, PARALLEL_ROUNDS = 6;

let pool, server, created = false, checks = 0;
const serverErrors = [];
function check(name, value) { assert.ok(value, name); checks++; console.log('PASS: ' + name); }
function same(name, actual, expected) { assert.deepEqual(actual, expected, name); checks++; console.log('PASS: ' + name); }
function adminSql(query) {
  execFileSync('sqlcmd', ['-E', '-S', config.server, '-d', 'master', '-No', '-b', '-Q', query], { stdio: 'pipe' });
}
const wait = ms => new Promise(r => setTimeout(r, ms));
const rows = async (text, inputs = {}) => {
  const r = pool.request();
  for (const [k, [type, v]] of Object.entries(inputs)) r.input(k, type, v);
  return (await r.query(text)).recordset;
};
const iso = d => (d === null ? null : d.toISOString());
const auditOf = async (action, id) => (await rows(`SELECT actor_role, actor_user_id, before_json, after_json FROM dbo.audit_logs
  WHERE action = @a AND entity_type = 'flash_sale' AND entity_id = @id ORDER BY id;`,
{ a: [sql.VarChar(50), action], id: [sql.VarChar(50), String(id)] }))
  .map(r => ({ role: r.actor_role, user: r.actor_user_id, before: JSON.parse(r.before_json), after: JSON.parse(r.after_json) }));
const programOf = async id => (await rows(`SELECT created_by, stop_requested_by, stop_requested_at, stopped_at
  FROM dbo.flash_sales WHERE id = ${id};`))[0];
const versionsOf = async id => rows(`SELECT id, version_no, name, duration_min, valid_from, valid_until, created_by, updated_by, updated_at
  FROM dbo.flash_sale_versions WHERE flash_sale_id = ${id} ORDER BY version_no;`);
const itemsOf = async vid => (await rows(`SELECT product_id, flash_price FROM dbo.flash_sale_items WHERE version_id = ${vid}
  ORDER BY product_id;`)).map(r => [r.product_id, r.flash_price]);
const sqlNowMs = async () => (await rows('SELECT SYSUTCDATETIME() AS now;'))[0].now.getTime();
const vnInput = ms => new Date(ms + VN).toISOString().slice(0, 16);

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
    server = app.listen(0, '127.0.0.1'); await new Promise(resolve => server.once('listening', resolve));
    const base = `http://127.0.0.1:${server.address().port}/api/admin`;
    const call = async (who, method, url, body) => {
      const r = await fetch(base + url, { method, headers: { 'Content-Type': 'application/json', 'x-test-user': String(who) },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
      return { status: r.status, body: await r.json() };
    };
    const mkUser = async (role, name) => (await rows(`INSERT INTO dbo.users (firebase_uid, email, role, display_name)
      OUTPUT INSERTED.id VALUES (@tag, @email, @role, @name);`, { tag: [sql.VarChar(128), `flash-${role}-${process.pid}`],
      email: [sql.VarChar(255), `${role}.flash@example.test`], role: [sql.VarChar(20), role], name: [sql.NVarChar(150), name] }))[0].id;
    const admin = await mkUser('admin', 'Quản trị'), staff = await mkUser('staff', 'Nhân viên'), customer = await mkUser('customer', 'Khách');

    const goods = (await rows(`SELECT TOP (4) p.id FROM dbo.products p
      JOIN dbo.product_variants v ON v.product_id = p.id AND v.is_base = 1
      WHERE p.is_active = 1 AND NOT EXISTS (SELECT 1 FROM dbo.product_colors pc WHERE pc.product_id = p.id)
        AND NOT EXISTS (SELECT 1 FROM dbo.product_variants nv WHERE nv.product_id = p.id AND nv.is_base = 0)
      ORDER BY p.id;`)).map(r => r.id);
    same('có 4 sản phẩm BASE đang bán để thử', goods.length, 4);
    const [pA, pB, pC, pRace] = goods;
    const byId = list => list.slice().sort((a, b) => a[0] - b[0]);
    await rows(`UPDATE dbo.products SET price = 200000, sale_price = 150000 WHERE id IN (${goods.join(',')});`);
    const noSale = (await rows(`SELECT TOP (1) id FROM dbo.products WHERE is_active = 1 AND id NOT IN (${goods.join(',')})
      ORDER BY id;`))[0].id;
    await rows(`UPDATE dbo.products SET sale_price = NULL WHERE id = ${noSale};`);

    const startIn = async minutes => vnInput(Math.floor((await sqlNowMs()) / MIN) * MIN + minutes * MIN);
    const program = async (who, minutes, duration, items, name) => call(who, 'POST', '/flash-sales',
      { name, starts_at: await startIn(minutes), duration_min: duration, items });
    const anchor = async (id, minutesAgo) => {
      await rows(`DECLARE @d INT = DATEDIFF(MINUTE, (SELECT valid_from FROM dbo.flash_sale_versions WHERE flash_sale_id = @id
          AND version_no = 1), DATEADD(MINUTE, DATEDIFF(MINUTE, 0, SYSUTCDATETIME()), 0)) - @ago;
        UPDATE dbo.flash_sale_versions SET valid_from = DATEADD(MINUTE, @d, valid_from), valid_until = DATEADD(MINUTE, @d, valid_until)
          WHERE flash_sale_id = @id;
        UPDATE dbo.flash_sales SET stop_requested_at = DATEADD(MINUTE, @d, stop_requested_at), stopped_at = DATEADD(MINUTE, @d, stopped_at)
          WHERE id = @id;`, { id: [sql.Int, id], ago: [sql.Int, minutesAgo] });
      return (await versionsOf(id))[0].valid_from.getTime();
    };
    const stopBeforeStart = async id => {
      const r = await call(admin, 'POST', `/flash-sales/${id}/stop`);
      assert.equal(r.status, 200, JSON.stringify(r.body));
      assert.equal(r.body.flash_sale.status, 'stopped');
    };
    let updates = 0;

    same('customer -> 403 mọi route', await Promise.all([['GET', '/flash-sales'], ['GET', '/flash-sales/eligible-products'],
      ['GET', '/flash-sales/1'], ['POST', '/flash-sales'], ['PUT', '/flash-sales/1'], ['POST', '/flash-sales/1/stop']]
      .map(([m, u]) => call(customer, m, u, m === 'GET' ? undefined : {}).then(r => r.status))), [403, 403, 403, 403, 403, 403]);
    same('staff tạo -> 403', (await program(staff, 5, 20, [{ product_id: pA, flash_price: 1 }], 'Không được')).status, 403);
    const elig = await call(staff, 'GET', '/flash-sales/eligible-products');
    check('GET eligible-products (staff): không bị /:id nuốt, có 4 sản phẩm thử, không có sản phẩm không sale',
      elig.status === 200 && goods.every(id => elig.body.products.some(p => p.id === id))
      && !elig.body.products.some(p => p.id === noSale));

    const c1 = await program(admin, 5, 20, [{ product_id: pA, flash_price: 99000 }, { product_id: pB, flash_price: 120000 }], 'Sale cuối tuần');
    same('admin tạo -> 201 scheduled, người tạo đúng, chưa có phiên bản hiện hành', [c1.status, c1.body.flash_sale.status,
      c1.body.flash_sale.created_by_name, c1.body.flash_sale.current_version, c1.body.flash_sale.pending_version.version_no],
    [201, 'scheduled', 'Quản trị', null, 1]);
    const s1 = c1.body.flash_sale.id, S1 = c1.body.flash_sale.starts_at;
    same('DB: chương trình chưa ngưng, người tạo admin', await programOf(s1),
      { created_by: admin, stop_requested_by: null, stop_requested_at: null, stopped_at: null });
    const v1 = (await versionsOf(s1))[0];
    same('DB: phiên bản 1 valid_from = S, valid_until NULL, chưa sửa', [v1.version_no, v1.name, v1.duration_min, iso(v1.valid_from),
      v1.valid_until, v1.created_by, v1.updated_by], [1, 'Sale cuối tuần', 20, S1, null, admin, null]);
    same('DB: 2 sản phẩm của phiên bản 1', await itemsOf(v1.id), byId([[pA, 99000], [pB, 120000]]));
    same('audit FLASH_SALE_CREATE: 1 dòng, admin', await auditOf('FLASH_SALE_CREATE', s1), [{ role: 'admin', user: admin, before: null,
      after: { flash_sale: { name: 'Sale cuối tuần', starts_at: S1, duration_min: 20 },
        items: byId([[pA, 99000], [pB, 120000]]).map(([product_id, flash_price]) => ({ product_id, flash_price })) } }]);
    const dup = await program(admin, 10, 20, [{ product_id: pC, flash_price: 1 }], 'Thứ hai');
    same('POST khi có chương trình scheduled -> 409 FLASH_SALE_ACTIVE_EXISTS kèm chương trình đó',
      [dup.status, dup.body.code, dup.body.conflict.id, dup.body.conflict.status], [409, 'FLASH_SALE_ACTIVE_EXISTS', s1, 'scheduled']);
    const list = await call(staff, 'GET', '/flash-sales?status=scheduled');
    check('GET danh sách (staff, scheduled): có chương trình vừa tạo, item_count 2, server_now', list.status === 200
      && list.body.server_now && list.body.flash_sales.some(s => s.id === s1 && s.item_count === 2));

    const S1b = await startIn(12);
    const e1 = await call(staff, 'PUT', `/flash-sales/${s1}`, { name: 'Sale cuối tuần 2', starts_at: S1b, duration_min: 30,
      items: [{ product_id: pC, flash_price: 100000 }, { product_id: pA, flash_price: 99000 }] });
    updates++;
    const S1bIso = new Date(new Date(S1b + ':00Z').getTime() - VN).toISOString();
    same('staff sửa trước S -> 200, effective_from = S mới, người sửa đúng', [e1.status, e1.body.effective_from,
      e1.body.flash_sale.starts_at, e1.body.flash_sale.updated_by_name], [200, S1bIso, S1bIso, 'Nhân viên']);
    const v1b = await versionsOf(s1);
    same('DB: sửa tại chỗ bản 1 (cùng id, vẫn 1 phiên bản), updated_by staff', v1b.map(v => [v.id, v.name, v.duration_min,
      iso(v.valid_from), v.updated_by, v.updated_at !== null]), [[v1.id, 'Sale cuối tuần 2', 30, S1bIso, staff, true]]);
    same('DB: sản phẩm thay toàn bộ', await itemsOf(v1.id), byId([[pA, 99000], [pC, 100000]]));
    same('audit UPDATE trước S: before / after + effective_from', await auditOf('FLASH_SALE_UPDATE', s1), [{ role: 'staff', user: staff,
      before: { flash_sale: { name: 'Sale cuối tuần', starts_at: S1, duration_min: 20 },
        items: byId([[pA, 99000], [pB, 120000]]).map(([product_id, flash_price]) => ({ product_id, flash_price })) },
      after: { flash_sale: { name: 'Sale cuối tuần 2', starts_at: S1bIso, duration_min: 30 },
        items: byId([[pA, 99000], [pC, 100000]]).map(([product_id, flash_price]) => ({ product_id, flash_price })), effective_from: S1bIso } }]);

    const from1 = await anchor(s1, 90 + 5);
    const next1 = from1 + 2 * 90 * MIN;
    const g1 = (await call(staff, 'GET', `/flash-sales/${s1}`)).body.flash_sale;
    same('lùi S: đang trong vòng 2 của chương trình, active', [g1.status, g1.current_round.kind, g1.current_round.version_id,
      g1.current_round.starts_at], ['active', 'program', v1.id, new Date(from1 + 90 * MIN).toISOString()]);
    const e2 = await call(staff, 'PUT', `/flash-sales/${s1}`, { name: 'Đang chạy sửa', duration_min: 45,
      items: [{ product_id: pB, flash_price: 110000 }] });
    updates++;
    same('sửa giữa vòng -> phiên bản mới neo đúng vòng kế tiếp, vòng đang chạy không đổi', [e2.status, e2.body.effective_from,
      e2.body.flash_sale.current_round.kind, e2.body.flash_sale.current_round.version_id, e2.body.flash_sale.name],
    [200, new Date(next1).toISOString(), 'program', v1.id, 'Sale cuối tuần 2']);
    const vs1 = await versionsOf(s1);
    same('DB: bản 1 valid_until = effective_from, bản 2 valid_from = effective_from', vs1.map(v => [v.version_no, v.valid_from.getTime(),
      v.valid_until && v.valid_until.getTime(), v.created_by]), [[1, from1, next1, admin], [2, next1, null, staff]]);
    same('DB: sản phẩm bản 1 giữ nguyên, bản 2 mới', [await itemsOf(vs1[0].id), await itemsOf(vs1[1].id)],
      [byId([[pA, 99000], [pC, 100000]]), [[pB, 110000]]]);
    same('audit UPDATE giữa vòng: effective_from = vòng kế tiếp', (await auditOf('FLASH_SALE_UPDATE', s1))[1].after.effective_from,
      new Date(next1).toISOString());
    const e3 = await call(admin, 'PUT', `/flash-sales/${s1}`, { name: 'Bản chờ sửa lại', duration_min: 45,
      items: [{ product_id: pRace, flash_price: 130000 }] });
    updates++;
    const vs1b = await versionsOf(s1);
    same('sửa lần 2 -> ghi đè tại chỗ bản chờ, không thêm phiên bản', [e3.status, e3.body.effective_from, vs1b.length, vs1b[1].id,
      vs1b[1].name, vs1b[1].updated_by], [200, new Date(next1).toISOString(), 2, vs1[1].id, 'Bản chờ sửa lại', admin]);
    same('audit UPDATE bản chờ: before = bản chờ cũ', (await auditOf('FLASH_SALE_UPDATE', s1))[2].before,
      { flash_sale: { name: 'Đang chạy sửa', starts_at: iso(vs1[0].valid_from), duration_min: 45 }, items: [{ product_id: pB, flash_price: 110000 }] });
    same('đổi starts_at khi đã chạy -> 400 FLASH_SALE_START_LOCKED', (await call(staff, 'PUT', `/flash-sales/${s1}`, { name: 'x',
      starts_at: await startIn(5), duration_min: 30, items: [{ product_id: pA, flash_price: 1 }] })).body.code, 'FLASH_SALE_START_LOCKED');
    const pc = await call(admin, 'PUT', `/products/${pRace}`, { price: 130000, sale_price: 100000 });
    same('PUT price = flash_price của bản chờ -> 409 FLASH_PRICE_CONFLICT kèm phiên bản đó', [pc.status, pc.body.error, pc.body.conflict],
      [409, 'FLASH_PRICE_CONFLICT', { flash_sale_id: s1, name: 'Bản chờ sửa lại', flash_price: 130000 }]);
    same('PUT bị 409 không đổi giá trong DB', (await rows(`SELECT price, sale_price FROM dbo.products WHERE id = ${pRace};`))[0],
      { price: 200000, sale_price: 150000 });
    const pcA = await call(admin, 'PUT', `/products/${pA}`, { price: 99000, sale_price: 50000 });
    same('PUT price = flash_price của bản đang hiệu lực -> 409', [pcA.status, pcA.body.conflict.name], [409, 'Sale cuối tuần 2']);
    same('PUT price = flash_price + 1 -> 200', (await call(admin, 'PUT', `/products/${pRace}`, { price: 130001, sale_price: 100000 })).status, 200);
    await call(admin, 'PUT', `/products/${pRace}`, { price: 200000, sale_price: 150000 });

    same('staff ngưng -> 403', (await call(staff, 'POST', `/flash-sales/${s1}/stop`)).status, 403);
    const st1 = await call(admin, 'POST', `/flash-sales/${s1}/stop`);
    const end1 = from1 + 90 * MIN + 30 * MIN;
    same('ngưng giữa vòng -> stopping, stopped_at = hết vòng', [st1.status, st1.body.stopped_at, st1.body.flash_sale.status,
      st1.body.flash_sale.stop_requested_by_name], [200, new Date(end1).toISOString(), 'stopping', 'Quản trị']);
    const p1 = await programOf(s1);
    check('DB: stop_requested_by admin, stop_requested_at <= stopped_at', p1.stop_requested_by === admin
      && p1.stop_requested_at <= p1.stopped_at && p1.stopped_at.getTime() === end1);
    same('DB: hiện hành valid_until = stopped_at, bản chờ rỗng', (await versionsOf(s1)).map(v => [v.version_no, v.valid_until.getTime()]),
      [[1, end1], [2, next1]]);
    same('audit STOP: active -> stopping', await auditOf('FLASH_SALE_STOP', s1), [{ role: 'admin', user: admin,
      before: { flash_sale: { status: 'active' } }, after: { flash_sale: { status: 'stopping', stopped_at: new Date(end1).toISOString() } } }]);
    const g1s = (await call(staff, 'GET', `/flash-sales/${s1}`)).body.flash_sale;
    same('GET khi stopping: bản rỗng không là bản chờ, lịch sử đánh dấu voided_by_stop', [g1s.status, g1s.pending_version,
      g1s.current_version.id, g1s.versions.map(v => v.voided_by_stop)], ['stopping', null, v1.id, [false, true]]);
    same('stopping: hạ price sản phẩm CHỈ có ở bản chờ đã rỗng -> 200',
      (await call(admin, 'PUT', `/products/${pRace}`, { price: 130000, sale_price: 100000 })).status, 200);
    same('DB: giá đã đổi', (await rows(`SELECT price FROM dbo.products WHERE id = ${pRace};`))[0].price, 130000);
    await call(admin, 'PUT', `/products/${pRace}`, { price: 200000, sale_price: 150000 });
    const pcRun = await call(admin, 'PUT', `/products/${pA}`, { price: 99000, sale_price: 50000 });
    same('stopping: hạ price sản phẩm có ở vòng đang chạy -> vẫn 409', [pcRun.status, pcRun.body.error, pcRun.body.conflict],
      [409, 'FLASH_PRICE_CONFLICT', { flash_sale_id: s1, name: 'Sale cuối tuần 2', flash_price: 99000 }]);
    const dup2 = await program(admin, 10, 20, [{ product_id: pC, flash_price: 1 }], 'Khi đang ngưng');
    same('POST khi đang stopping -> 409 ACTIVE_EXISTS', [dup2.status, dup2.body.code, dup2.body.conflict.status],
      [409, 'FLASH_SALE_ACTIVE_EXISTS', 'stopping']);
    same('PUT khi đang stopping -> 409 FLASH_SALE_STOPPED', (await call(staff, 'PUT', `/flash-sales/${s1}`, { name: 'x', duration_min: 30,
      items: [{ product_id: pA, flash_price: 1 }] })).body.code, 'FLASH_SALE_STOPPED');
    same('ngưng lần 2 -> 409 FLASH_SALE_STOPPED', (await call(admin, 'POST', `/flash-sales/${s1}/stop`)).body.code, 'FLASH_SALE_STOPPED');
    await anchor(s1, 24 * 60);
    same('lùi 1 ngày: stopped', (await call(staff, 'GET', `/flash-sales/${s1}`)).body.flash_sale.status, 'stopped');

    const c2 = await program(admin, 5, 20, [{ product_id: pA, flash_price: 90000 }], 'Khoảng nghỉ');
    same('đã ngưng hết -> tạo được chương trình mới', c2.status, 201);
    const s2 = c2.body.flash_sale.id;
    const from2 = await anchor(s2, 30);
    const g2 = (await call(staff, 'GET', `/flash-sales/${s2}`)).body.flash_sale;
    same('lùi S 30 phút (D 20): đang khoảng nghỉ', [g2.status, g2.current_round.kind, g2.current_round.starts_at, g2.current_round.ends_at],
      ['active', 'default', new Date(from2 + 20 * MIN).toISOString(), new Date(from2 + 80 * MIN).toISOString()]);
    const e4 = await call(staff, 'PUT', `/flash-sales/${s2}`, { name: 'Khoảng nghỉ 2', duration_min: 15,
      items: [{ product_id: pA, flash_price: 80000 }] });
    updates++;
    same('sửa trong khoảng nghỉ -> phiên bản mới ở vòng kế tiếp', [e4.status, e4.body.effective_from, e4.body.flash_sale.current_round.kind],
      [200, new Date(from2 + 80 * MIN).toISOString(), 'default']);
    const st2 = await call(admin, 'POST', `/flash-sales/${s2}/stop`);
    const p2 = await programOf(s2);
    same('ngưng trong khoảng nghỉ -> stopped ngay, stopped_at = stop_requested_at', [st2.status, st2.body.flash_sale.status,
      st2.body.stopped_at, p2.stopped_at.getTime() === p2.stop_requested_at.getTime()], [200, 'stopped', iso(p2.stopped_at), true]);
    same('DB: hiện hành valid_until = stopped_at, bản chờ rỗng', (await versionsOf(s2)).map(v => [v.version_no, v.valid_until.getTime()]),
      [[1, p2.stopped_at.getTime()], [2, from2 + 80 * MIN]]);
    same('audit STOP: active -> stopped', (await auditOf('FLASH_SALE_STOP', s2))[0].after,
      { flash_sale: { status: 'stopped', stopped_at: iso(p2.stopped_at) } });

    const c3 = await program(admin, 20, 15, [{ product_id: pB, flash_price: 1000 }], 'Trước giờ');
    const s3 = c3.body.flash_sale.id;
    const st3 = await call(admin, 'POST', `/flash-sales/${s3}/stop`);
    const v3 = (await versionsOf(s3))[0];
    same('ngưng trước S -> stopped, bản 1 rỗng (valid_until = valid_from)', [st3.status, st3.body.flash_sale.status,
      v3.valid_until.getTime() === v3.valid_from.getTime()], [200, 'stopped', true]);
    same('audit STOP: scheduled -> stopped', (await auditOf('FLASH_SALE_STOP', s3))[0].before, { flash_sale: { status: 'scheduled' } });
    same('GET danh sách stopped: 3 chương trình', (await call(staff, 'GET', '/flash-sales?status=stopped')).body.flash_sales
      .map(s => s.id), [s3, s2, s1].sort((a, b) => b - a));

    for (let i = 0; i < PARALLEL_ROUNDS; i++) {
      const [a, b] = await Promise.all([program(admin, 5 + i, 20, [{ product_id: pA, flash_price: 1000 }], 'Song song A' + i),
        program(admin, 6 + i, 20, [{ product_id: pB, flash_price: 1000 }], 'Song song B' + i)]);
      same(`song song vòng ${i + 1}: đúng 1 cái 201, 1 cái 409 ACTIVE_EXISTS`, [a.status, b.status].sort(), [201, 409]);
      const win = a.status === 201 ? a : b, lose = a.status === 201 ? b : a;
      same(`song song vòng ${i + 1}: bên 409 trỏ đúng chương trình bên 201`, [lose.body.code, lose.body.conflict.id],
        ['FLASH_SALE_ACTIVE_EXISTS', win.body.flash_sale.id]);
      await stopBeforeStart(win.body.flash_sale.id);
    }
    same('DB: không có 2 chương trình chưa ngưng', (await rows(`SELECT COUNT(*) AS n FROM dbo.flash_sales
      WHERE stopped_at IS NULL OR stopped_at > SYSUTCDATETIME();`))[0].n, 0);

    const violations = async () => (await rows(`SELECT COUNT(*) AS n FROM dbo.flash_sale_items fi
      JOIN dbo.flash_sale_versions v ON v.id = fi.version_id JOIN dbo.flash_sales fs ON fs.id = v.flash_sale_id
      JOIN dbo.products p ON p.id = fi.product_id
      WHERE (v.valid_until IS NULL OR v.valid_until > SYSUTCDATETIME()) AND (fs.stopped_at IS NULL OR fs.stopped_at > SYSUTCDATETIME())
        AND fi.flash_price >= p.price;`))[0].n;
    const settle = async (post, put) => {
      const flashWon = post.status === 201 && put.status === 409 && put.body.error === 'FLASH_PRICE_CONFLICT';
      const priceWon = put.status === 200 && post.status === 400 && post.body.items[0].code === 'FLASH_PRICE_NOT_BELOW_PRICE';
      if (flashWon) await stopBeforeStart(post.body.flash_sale.id);
      if (priceWon) assert.equal((await call(admin, 'PUT', `/products/${pRace}`, { price: 200000 })).status, 200);
      return { flashWon, priceWon };
    };
    const tally = { flash: 0, price: 0 };
    for (let i = 0; i < RACE_ROUNDS; i++) {
      const lag = (i % 4) * 4;
      const sendPost = async () => program(admin, 5, 20, [{ product_id: pRace, flash_price: 150000 }], 'Đua ' + i);
      const sendPut = () => call(admin, 'PUT', `/products/${pRace}`, { price: 150000 });
      const [post, put] = i % 2 === 0
        ? await Promise.all([sendPost(), wait(lag).then(sendPut)])
        : await Promise.all([wait(lag).then(sendPost), sendPut()]);
      check(`đua vòng ${i + 1}: không có dòng flash_price >= price`, (await violations()) === 0);
      const { flashWon, priceWon } = await settle(post, put);
      check(`đua vòng ${i + 1}: đúng 1 bên thắng (POST ${post.status}, PUT ${put.status})`, flashWon !== priceWon);
      if (flashWon) tally.flash++; else tally.price++;
    }
    for (let i = 0; i < 4; i++) {
      const starts = await startIn(5);
      const holder = new sql.Transaction(pool);
      await holder.begin();
      await new sql.Request(holder).query(`EXEC sp_getapplock @Resource = 'breeze_flash_sale_schedule', @LockMode = 'Exclusive',
        @LockOwner = 'Transaction', @LockTimeout = 5000;`);
      let settled = 0;
      const sendPost = call(admin, 'POST', '/flash-sales', { name: 'Ép khoá ' + i, starts_at: starts, duration_min: 20,
        items: [{ product_id: pRace, flash_price: 150000 }] }).finally(() => { settled++; });
      const sendPut = call(admin, 'PUT', `/products/${pRace}`, { price: 150000 }).finally(() => { settled++; });
      await wait(300);
      same(`ép khoá vòng ${i + 1}: cả POST lẫn PUT đều đang chờ applock`, settled, 0);
      await holder.commit();
      const [post, put] = await Promise.all([sendPost, sendPut]);
      check(`ép khoá vòng ${i + 1}: không có dòng flash_price >= price`, (await violations()) === 0);
      const { flashWon, priceWon } = await settle(post, put);
      check(`ép khoá vòng ${i + 1}: đúng 1 bên thắng (POST ${post.status}, PUT ${put.status})`, flashWon !== priceWon);
      if (flashWon) tally.flash++; else tally.price++;
    }
    console.log(`  (đua: POST thắng ${tally.flash} vòng, PUT thắng ${tally.price} vòng)`);
    check('đua: cả hai thứ tự đều đã xảy ra', tally.flash > 0 && tally.price > 0);

    console.error = savedError;
    same('không có lỗi server nào (không 500, không deadlock 1205)', serverErrors, []);
    const counts = Object.fromEntries((await rows(`SELECT action, COUNT(*) AS n FROM dbo.audit_logs WHERE entity_type = 'flash_sale'
      GROUP BY action;`)).map(r => [r.action, r.n]));
    same('audit: CREATE = số chương trình, STOP = số chương trình đã ngưng, UPDATE = số lần sửa thành công', counts, {
      FLASH_SALE_CREATE: (await rows('SELECT COUNT(*) AS n FROM dbo.flash_sales;'))[0].n,
      FLASH_SALE_STOP: (await rows('SELECT COUNT(*) AS n FROM dbo.flash_sales WHERE stop_requested_at IS NOT NULL;'))[0].n,
      FLASH_SALE_UPDATE: updates });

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
