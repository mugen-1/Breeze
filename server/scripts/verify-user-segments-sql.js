'use strict';
const path = require('node:path');
const util = require('node:util');
const crypto = require('node:crypto');
require('dotenv').config({ path: path.join(__dirname, '..', '.env'), quiet: true });
const assert = require('node:assert/strict');

const REQUIRED_DB = 'BreezeShopDB_Segment';
const dbName = process.env.DB_NAME;
if (dbName !== REQUIRED_DB) throw Error('Unsafe database: đặt DB_NAME=' + REQUIRED_DB + ' (đang là ' + dbName + ')');
process.env.FLASH_HOLD_SECRET = crypto.randomBytes(32).toString('hex');
const { getPool, sql, config } = require('../db');
if (config.database !== dbName) throw Error('db.js không nhận DB_NAME');
const shipping = require('../__tests__/helpers/shipping');

const UID_PREFIX = 'verify-user-segments-' + process.pid + '-' + Date.now() + '-';
const SEGMENTS = ['walkin', 'occasional', 'loyal'];
const EXTRA_AMOUNT = 777000;

let pool, server, checks = 0;
const results = [], serverErrors = [];
const routeOrders = new Set(), testUsers = [], completedByScript = new Map();
function check(name, value) { assert.ok(value, name); checks++; console.log('  PASS: ' + name); }
function same(name, actual, expected) { assert.deepEqual(actual, expected, name); checks++; console.log('  PASS: ' + name); }
const rows = async text => (await pool.request().query(text)).recordset;
const scalar = async text => { const r = await rows(text); return r.length ? Object.values(r[0])[0] : null; };
const segmentOfCount = n => (n >= 8 ? 'loyal' : n >= 3 ? 'occasional' : 'walkin');

async function scenario(name, work) {
  console.log('\n== ' + name);
  try {
    await work();
    results.push({ name, ok: true });
    console.log('PASS: ' + name);
  } catch (error) {
    results.push({ name, ok: false, error: error.message });
    console.log('FAIL: ' + name + ' -> ' + error.message);
  }
}

function installStubs() {
  require.cache[require.resolve('../middleware/auth')] = { exports: {
    async verifyFirebaseToken(req, res, next) {
      const id = Number(req.headers['x-test-user']);
      req.user = id ? (await pool.request().input('id', sql.Int, id)
        .query(`SELECT id, email, role, phone, firebase_uid, display_name, IsBlacklisted AS is_blacklisted
          FROM dbo.users WHERE id = @id;`)).recordset[0] : null;
      if (!req.user) return res.status(401).json({ status: 'error' });
      req.user.is_blacklisted = !!req.user.is_blacklisted;
      next();
    },
  } };
}

async function main() {
  pool = await getPool();
  const current = await scalar('SELECT DB_NAME() AS d;');
  console.log('DB_NAME() = ' + current);
  if (current !== REQUIRED_DB) throw Error('Sai DB, dừng: ' + current);
  installStubs();
  const savedError = console.error;
  console.error = (...a) => { serverErrors.push(util.format(...a)); };
  const express = require('express');
  const app = express(); app.use(express.json());
  app.use('/api/cart', require('../routes/cart'));
  app.use('/api/orders', require('../routes/orders'));
  app.use('/api/admin', require('../routes/admin'));
  server = app.listen(0, '127.0.0.1'); await new Promise(resolve => server.once('listening', resolve));
  const base = `http://127.0.0.1:${server.address().port}/api`;
  const call = async (who, method, url, body) => {
    const r = await fetch(base + url, { method, headers: { 'Content-Type': 'application/json', 'x-test-user': String(who) },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
    return { status: r.status, body: await r.json() };
  };

  let seq = 0;
  const mkUser = async (role, blacklisted = false) => {
    const id = (await pool.request().input('tag', sql.VarChar(128), UID_PREFIX + (++seq)).input('role', sql.VarChar(20), role)
      .input('bl', sql.Bit, blacklisted)
      .query(`INSERT INTO dbo.users (firebase_uid, email, role, display_name, IsBlacklisted) OUTPUT INSERTED.id
        VALUES (@tag, NULL, @role, N'Người thử nhóm khách', @bl);`)).recordset[0].id;
    testUsers.push(id);
    return id;
  };
  const addOrders = async (uid, status, n, amount) => {
    for (let i = 0; i < n; i++) {
      await pool.request().input('uid', sql.Int, uid).input('status', sql.VarChar(20), status).input('amount', sql.Int, amount)
        .query('INSERT INTO dbo.orders (user_id, status, total_amount) VALUES (@uid, @status, @amount);');
    }
  };
  const list = async (who, query) => {
    const r = await call(who, 'GET', '/admin/users' + query);
    assert.equal(r.status, 200, query + ' -> ' + JSON.stringify(r.body));
    return r.body;
  };
  const allPages = async (who, segment, limit) => {
    const seen = [];
    let page = 1, first = null;
    for (;;) {
      const body = await list(who, `?limit=${limit}&page=${page}${segment ? '&segment=' + segment : ''}`);
      if (!first) first = body;
      assert.equal(body.total, first.total);
      assert.deepEqual(body.segment_counts, first.segment_counts);
      seen.push(...body.users);
      if (page >= body.total_pages) break;
      page++;
    }
    return { users: seen, total: first.total, segment_counts: first.segment_counts };
  };
  const expectedIds = async segment => (await rows(`SELECT u.id FROM dbo.users u
      CROSS APPLY (SELECT COUNT(*) AS n FROM dbo.orders o WHERE o.user_id = u.id AND o.status = 'completed') x
      WHERE ${segment ? `u.role = 'customer' AND CASE WHEN x.n >= 8 THEN 'loyal' WHEN x.n >= 3 THEN 'occasional' ELSE 'walkin' END = '${segment}'` : '1 = 1'}
      ORDER BY u.id;`)).map(r => r.id);
  const customerCount = () => scalar("SELECT COUNT(*) AS n FROM dbo.users WHERE role = 'customer';");

  const goods = await rows(`SELECT TOP (1) p.id, v.id AS vid FROM dbo.products p
    JOIN dbo.product_variants v ON v.product_id = p.id AND v.is_base = 1
    WHERE p.is_active = 1 AND v.is_active = 1 AND v.stock >= 10 AND p.stock >= 10
      AND NOT EXISTS (SELECT 1 FROM dbo.product_colors pc WHERE pc.product_id = p.id)
      AND NOT EXISTS (SELECT 1 FROM dbo.product_variants nv WHERE nv.product_id = p.id AND nv.is_base = 0)
    ORDER BY p.id;`);
  if (!goods.length) throw Error('không có sản phẩm BASE đủ tồn kho để thử');
  const A = goods[0];
  const stockOf = async () => (await rows(`SELECT p.stock AS p, v.stock AS v FROM dbo.products p
    JOIN dbo.product_variants v ON v.id = ${A.vid} WHERE p.id = ${A.id};`))[0];
  const stockBefore = await stockOf();
  const auditBefore = await scalar('SELECT COUNT_BIG(*) AS n FROM dbo.audit_logs;');
  const jobBefore = await scalar('SELECT ISNULL(MAX(id), 0) AS n FROM dbo.jobs;');
  console.log('Sản phẩm thử: product ' + A.id + ', variant ' + A.vid + ', tồn ' + JSON.stringify(stockBefore));

  try {
    const ADMIN = await mkUser('admin');
    const STAFF = await mkUser('staff');
    await addOrders(ADMIN, 'completed', 9, 50000);
    await addOrders(STAFF, 'completed', 4, 50000);
    const C = {};
    const amountOf = n => 10000 * (n + 1);
    for (const n of [0, 2, 3, 7, 8]) {
      C[n] = await mkUser('customer', n === 3);
      await addOrders(C[n], 'completed', n, amountOf(n));
    }
    await addOrders(C[2], 'shipping', 1, EXTRA_AMOUNT);
    await addOrders(C[2], 'pending', 1, EXTRA_AMOUNT);
    await addOrders(C[7], 'cancelled', 2, EXTRA_AMOUNT);
    await addOrders(C[7], 'confirmed', 1, EXTRA_AMOUNT);
    const MIXED = await mkUser('customer');
    await addOrders(MIXED, 'completed', 2, 40000);
    await addOrders(MIXED, 'shipping', 3, EXTRA_AMOUNT);
    await addOrders(MIXED, 'pending', 2, EXTRA_AMOUNT);
    await addOrders(MIXED, 'cancelled', 4, EXTRA_AMOUNT);
    const SHIFT = await mkUser('customer');
    await addOrders(SHIFT, 'completed', 2, 30000);
    console.log('Người thử: admin ' + ADMIN + ', staff ' + STAFF + ', khách ' + JSON.stringify(C) + ', MIXED ' + MIXED + ', SHIFT ' + SHIFT);

    const everyone = async () => Object.fromEntries((await allPages(ADMIN, null, 100)).users.map(u => [u.id, u]));

    await scenario('a. khách 0/2/3/7/8 đơn hoàn tất: đúng nhóm, đúng số đơn, đúng khi lọc', async () => {
      const byId = await everyone();
      for (const n of [0, 2, 3, 7, 8]) {
        const u = byId[C[n]];
        same(`khách ${n} đơn -> ${segmentOfCount(n)}, ${n} đơn, ${n * amountOf(n)}`,
          [u.segment, u.completed_orders, u.total_spent], [segmentOfCount(n), n, n * amountOf(n)]);
      }
      const filtered = {};
      for (const s of SEGMENTS) filtered[s] = new Set((await allPages(ADMIN, s, 100)).users.map(u => u.id));
      for (const n of [0, 2, 3, 7, 8]) {
        same(`khách ${n} đơn chỉ có trong bộ lọc ${segmentOfCount(n)}`,
          SEGMENTS.filter(s => filtered[s].has(C[n])), [segmentOfCount(n)]);
      }
      same('khách bị chặn vẫn có trong bộ lọc occasional', [byId[C[3]].is_blacklisted, filtered.occasional.has(C[3])], [true, true]);
      for (const s of SEGMENTS) {
        const users = (await allPages(ADMIN, s, 100)).users;
        same(`bộ lọc ${s} chỉ có role customer đúng nhóm`, users.filter(u => u.role !== 'customer' || u.segment !== s).length, 0);
      }
    });

    await scenario('b. đơn shipping/pending/cancelled không cộng vào số đơn và tổng chi', async () => {
      const byId = await everyone();
      same('MIXED: 2 đơn hoàn tất, 80000, walkin', [byId[MIXED].completed_orders, byId[MIXED].total_spent, byId[MIXED].segment],
        [2, 80000, 'walkin']);
      same('MIXED có 11 đơn trong DB', await scalar(`SELECT COUNT(*) AS n FROM dbo.orders WHERE user_id = ${MIXED};`), 11);
      same('khách 2 đơn có thêm shipping, pending: vẫn 2 đơn, 60000', [byId[C[2]].completed_orders, byId[C[2]].total_spent], [2, 60000]);
      same('khách 7 đơn có thêm cancelled, confirmed: vẫn 7 đơn, occasional', [byId[C[7]].completed_orders, byId[C[7]].segment],
        [7, 'occasional']);
    });

    await scenario('c. total_spent và completed_orders của danh sách bằng trang chi tiết với mọi khách', async () => {
      const byId = await everyone();
      const customers = Object.values(byId).filter(u => u.role === 'customer');
      same('số khách trong danh sách bằng số role customer', customers.length, await customerCount());
      let mismatch = 0;
      for (const u of customers) {
        const d = await call(ADMIN, 'GET', `/admin/users/${u.id}/detail?limit=1`);
        assert.equal(d.status, 200, 'detail ' + u.id);
        if (d.body.statistics.total_spent !== u.total_spent || d.body.statistics.completed_orders !== u.completed_orders) mismatch++;
      }
      console.log('  số khách đã so: ' + customers.length);
      same('không khách nào lệch', mismatch, 0);
      same('admin, staff có 3 trường null', Object.values(byId).filter(u => u.role !== 'customer')
        .filter(u => u.segment !== null || u.completed_orders !== null || u.total_spent !== null).length, 0);
    });

    await scenario('d. segment_counts: tổng bằng số khách, không đổi theo bộ lọc và trang', async () => {
      const first = (await list(ADMIN, '')).segment_counts;
      same('đủ 3 khoá', Object.keys(first), SEGMENTS);
      same('tổng bằng số role customer', first.walkin + first.occasional + first.loyal, await customerCount());
      for (const q of ['?page=2&limit=3', '?segment=walkin', '?segment=occasional&limit=1&page=2', '?segment=loyal&limit=2', '?page=999']) {
        same('segment_counts không đổi: ' + q, (await list(ADMIN, q)).segment_counts, first);
      }
    });

    await scenario('e. total của từng bộ lọc bằng segment_counts của nhóm đó', async () => {
      const counts = (await list(ADMIN, '')).segment_counts;
      for (const s of SEGMENTS) {
        const body = await list(ADMIN, '?limit=4&segment=' + s);
        same(`total ${s} = ${counts[s]}`, [body.total, body.total_pages], [counts[s], Math.ceil(counts[s] / 4)]);
        same(`total ${s} khớp SQL độc lập`, body.total, (await expectedIds(s)).length);
      }
      same('không lọc: total bằng số tài khoản', (await list(ADMIN, '')).total, await scalar('SELECT COUNT(*) AS n FROM dbo.users;'));
    });

    await scenario('f. lật trang với limit nhỏ: không trùng, không sót', async () => {
      for (const s of [...SEGMENTS, null]) {
        const { users } = await allPages(ADMIN, s, 2);
        const ids = users.map(u => u.id);
        same(`${s || 'không lọc'}: không trùng`, ids.length, new Set(ids).size);
        same(`${s || 'không lọc'}: đúng tập id`, [...ids].sort((a, b) => a - b), await expectedIds(s));
      }
    });

    await scenario('g. admin và staff có đơn cũ: null, không vào bộ lọc; nhóm sai -> 400', async () => {
      const byId = await everyone();
      for (const id of [ADMIN, STAFF]) {
        same('tài khoản ' + byId[id].role + ' có 3 trường null', [byId[id].segment, byId[id].completed_orders, byId[id].total_spent],
          [null, null, null]);
      }
      for (const s of SEGMENTS) {
        const ids = (await allPages(ADMIN, s, 100)).users.map(u => u.id);
        same('bộ lọc ' + s + ' không có admin, staff', ids.filter(id => id === ADMIN || id === STAFF), []);
      }
      for (const q of ['?segment=vip', '?segment=LOYAL', '?segment=loyal&segment=walkin']) {
        same('400: ' + q, await call(ADMIN, 'GET', '/admin/users' + q),
          { status: 400, body: { status: 'error', message: 'Nhóm khách hàng không hợp lệ' } });
      }
    });

    await scenario('h. đổi 1 đơn shipping sang completed: nhóm và tổng chi đổi ngay', async () => {
      assert.equal((await call(SHIFT, 'POST', '/cart', { product_id: A.id, quantity: 1 })).status, 200);
      const placed = await call(SHIFT, 'POST', '/orders', { ...shipping, paymentMethod: 'cod' });
      assert.equal(placed.status, 201, JSON.stringify(placed.body));
      const oid = placed.body.order.id;
      routeOrders.add(oid);
      const original = (await rows(`SELECT status, shipping_status, total_amount FROM dbo.orders WHERE id = ${oid};`))[0];
      completedByScript.set(oid, original.shipping_status);
      await rows(`UPDATE dbo.orders SET status = 'shipping', shipping_status = 'in_transit' WHERE id = ${oid};`);
      const before = await list(ADMIN, '?limit=100&segment=walkin');
      const row = before.users.find(u => u.id === SHIFT);
      same('đơn đang shipping: vẫn walkin, 2 đơn, 60000', [row.segment, row.completed_orders, row.total_spent], ['walkin', 2, 60000]);
      await rows(`UPDATE dbo.orders SET status = 'completed', shipping_status = 'delivered' WHERE id = ${oid};`);
      const byId = await everyone();
      same('sau khi hoàn tất: occasional, 3 đơn, cộng tiền đơn mới',
        [byId[SHIFT].segment, byId[SHIFT].completed_orders, byId[SHIFT].total_spent],
        ['occasional', 3, 60000 + Number(original.total_amount)]);
      const after = await list(ADMIN, '?limit=100&segment=occasional');
      check('có trong bộ lọc occasional', after.users.some(u => u.id === SHIFT));
      check('không còn trong bộ lọc walkin', !(await allPages(ADMIN, 'walkin', 100)).users.some(u => u.id === SHIFT));
      same('segment_counts dịch 1 khách từ walkin sang occasional', after.segment_counts,
        { ...before.segment_counts, walkin: before.segment_counts.walkin - 1, occasional: before.segment_counts.occasional + 1 });
      const d = await call(ADMIN, 'GET', `/admin/users/${SHIFT}/detail?limit=1`);
      same('chi tiết khớp danh sách', d.body.statistics.total_spent, byId[SHIFT].total_spent);
    });

    await scenario('i. admin và staff nhận cùng kết quả', async () => {
      for (const q of ['', '?limit=3&page=2', '?segment=walkin', '?segment=occasional&limit=2', '?segment=loyal&limit=1&page=2']) {
        same('cùng response: ' + (q || 'không tham số'), await list(STAFF, q), await list(ADMIN, q));
      }
    });
  } finally {
    console.log('\n== dọn dẹp');
    const ids = [...routeOrders];
    if (ids.length) {
      for (const [oid, shippingStatus] of completedByScript) {
        await pool.request().input('id', sql.Int, oid).input('ss', sql.VarChar(30), shippingStatus)
          .query("UPDATE dbo.orders SET status = 'pending', shipping_status = @ss WHERE id = @id AND status IN ('completed', 'shipping');");
      }
      const open = await rows(`SELECT id, user_id FROM dbo.orders WHERE id IN (${ids.join(',')}) AND status <> 'cancelled';`);
      for (const o of open) {
        const c = await call(o.user_id, 'POST', `/orders/${o.id}/cancel`, { reason: 'no_longer_needed' });
        if (c.status !== 200) console.log('  không huỷ được đơn ' + o.id + ': ' + c.status);
      }
      await rows(`DELETE FROM dbo.inventory_movements WHERE order_id IN (${ids.join(',')});`);
    }
    const users = testUsers.length ? testUsers.join(',') : '0';
    await rows(`DELETE FROM dbo.orders WHERE user_id IN (${users});
      DELETE FROM dbo.cart_items WHERE user_id IN (${users});
      DELETE FROM dbo.notifications WHERE user_id IN (${users});
      DELETE FROM dbo.jobs WHERE id > ${jobBefore};
      DELETE FROM dbo.users WHERE firebase_uid LIKE '${UID_PREFIX}%';`);
    const left = (await rows(`SELECT
      (SELECT COUNT(*) FROM dbo.users WHERE firebase_uid LIKE '${UID_PREFIX}%') AS users,
      (SELECT COUNT(*) FROM dbo.orders WHERE user_id IN (${users})${ids.length ? ` OR id IN (${ids.join(',')})` : ''}) AS orders,
      (SELECT COUNT(*) FROM dbo.inventory_movements WHERE order_id IN (${ids.length ? ids.join(',') : 0})) AS movements,
      (SELECT COUNT(*) FROM dbo.cart_items WHERE user_id IN (${users})) AS cart,
      (SELECT COUNT(*) FROM dbo.notifications WHERE user_id IN (${users})) AS notifications,
      (SELECT COUNT(*) FROM dbo.jobs WHERE id > ${jobBefore}) AS jobs;`))[0];
    const stockAfter = await stockOf();
    const auditAfter = await scalar('SELECT COUNT_BIG(*) AS n FROM dbo.audit_logs;');
    console.log('  còn lại = ' + JSON.stringify(left));
    console.log('  đơn qua route: ' + ids.length + ', tồn trước ' + JSON.stringify(stockBefore) + ', tồn sau ' + JSON.stringify(stockAfter));
    console.log('  audit_logs trước / sau: ' + auditBefore + ' / ' + auditAfter + ' (thêm ' + (Number(auditAfter) - Number(auditBefore))
      + ' dòng, bảng chỉ thêm nên giữ lại)');
    console.error = savedError;
    const clean = Object.values(left).every(n => n === 0) && stockAfter.p === stockBefore.p && stockAfter.v === stockBefore.v;
    results.push({ name: 'dọn dẹp sạch, tồn kho như cũ', ok: clean, error: clean ? undefined : 'chưa sạch' });
  }

  const passed = results.filter(r => r.ok).length;
  console.log('\n== tổng kết');
  for (const r of results) console.log((r.ok ? 'PASS' : 'FAIL') + ': ' + r.name + (r.ok ? '' : ' -> ' + r.error));
  console.log(`Kịch bản: ${passed}/${results.length} PASS, ${checks} kiểm tra đạt`);
  if (serverErrors.length) console.log('Lỗi server:\n' + serverErrors.join('\n'));
  if (passed !== results.length || serverErrors.length) process.exitCode = 1;
}

main()
  .catch(error => { console.log('FAIL:', error.message); process.exitCode = 1; })
  .finally(async () => {
    if (server) await new Promise(resolve => server.close(resolve));
    try { if (pool && pool.connected) await pool.close(); } catch (_) { void 0; }
  });
