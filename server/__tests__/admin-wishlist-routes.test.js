'use strict';
const { test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');
const realSql = require('mssql');

let state, server, base;
const result = (recordset = []) => ({ recordset, rowsAffected: [recordset.length] });

function demandRows(q) {
  const byRole = q.includes("WHERE u.role = 'customer'");
  const byStock = q.includes('WHERE v.stock = 0');
  const liked = new Map();
  for (const w of state.wishlists) {
    const user = state.users.find(u => u.id === w.user_id);
    if (!user || (byRole && user.role !== 'customer')) continue;
    const cur = liked.get(w.variant_id) || { likes: 0, first: null };
    cur.likes++;
    if (!cur.first || w.created_at < cur.first) cur.first = w.created_at;
    liked.set(w.variant_id, cur);
  }
  const rows = [];
  for (const [variantId, l] of liked) {
    const v = state.variants[variantId];
    if (!v || (byStock && v.stock !== 0)) continue;
    const p = state.products[v.product_id];
    const color = v.color == null ? null : p.colors[v.color] || null;
    rows.push({
      variant_id: variantId, likes: l.likes, first_liked_at: l.first,
      product_id: v.product_id, size: v.size, color: v.color, is_base: v.is_base, is_active: v.is_active, stock: v.stock,
      color_active: color ? color.is_active : null, color_label: color ? color.label : null,
      slug: p.slug, name_vi: p.name_vi, name_en: p.name_en, product_active: p.is_active, category_slug: p.category_slug,
      size_configured: p.size_configured, color_configured: p.color_configured,
    });
  }
  return rows.sort((a, b) => b.likes - a.likes || a.first_liked_at - b.first_liked_at || a.variant_id - b.variant_id);
}

class Transaction { async begin() {} async commit() {} async rollback() {} }
class Request {
  constructor() { this.params = {}; }
  input(name, type, value) { this.params[name] = value; return this; }
  async query(raw) {
    const q = raw.replace(/\s+/g, ' ').trim(), p = this.params;
    if (q.startsWith('SELECT id FROM dbo.users WITH')) return result([{ id: 1 }]);
    if (q.startsWith('MERGE dbo.users')) {
      const user = state.accounts[p.uid];
      return result([{ id: user.id, firebase_uid: p.uid, email: null, display_name: 'Tên', role: user.role, created_at: null,
        last_login: null, phone: null, dob: null, gender: null, country: null, avatar_url: null, is_blacklisted: false }]);
    }
    if (q.startsWith('WITH liked AS (')) {
      state.queries.push(q);
      if (state.fail) throw Object.assign(Error('PRIVATE_SQL_DETAIL Invalid object name dbo.wishlists'), { number: 208 });
      return result(demandRows(q));
    }
    throw new Error('Unexpected SQL in test: ' + q.slice(0, 100));
  }
}
require.cache[require.resolve('../db')] = { exports: {
  sql: { ...realSql, Request, Transaction }, getPool: async () => ({ request: () => new Request() }),
} };
require.cache[require.resolve('../firebase')] = { exports: { getAuth: () => ({ async verifyIdToken(token) {
  if (!state.accounts[token]) throw Object.assign(Error('PRIVATE_TOKEN'), { code: 'auth/invalid-id-token' });
  return { uid: token, email_verified: false };
} }) } };

const app = express();
app.use(express.json());
app.use('/api/admin', require('../routes/admin'));

before(async () => {
  process.env.ADMIN_EMAILS = '';
  server = app.listen(0, '127.0.0.1');
  await new Promise(resolve => server.once('listening', resolve));
  base = 'http://127.0.0.1:' + server.address().port + '/api/admin/wishlist';
});
after(async () => { await new Promise(resolve => server.close(resolve)); });

const at = minute => new Date(Date.UTC(2026, 11, 1, 0, minute));
const product = (id, extra) => ({ id, slug: 'sp-' + id, name_vi: 'Sản phẩm ' + id, name_en: 'Product ' + id, is_active: true,
  category_slug: 'phu-kien', size_configured: 0, color_configured: 0, colors: {}, ...extra });
const variant = (id, product_id, extra) => ({ id, product_id, size: null, color: null, is_base: false, is_active: true, stock: 0, ...extra });

function seed() {
  state.products = {
    0: product(0, { category_slug: 'sanpham-ao', size_configured: 1, name_vi: 'Áo <b>đậm</b>', name_en: 'Shirt' }),
    5: product(5, { color_configured: 1, colors: { den: { label: 'Đen', is_active: true }, trang: { label: 'Trắng', is_active: false } } }),
    6: product(6, { is_active: false }),
    7: product(7, { name_en: null }),
    8: product(8, { category_slug: 'sanpham-quan', size_configured: 1, color_configured: 1, colors: { xanh: { label: 'Xanh', is_active: true } } }),
  };
  state.variants = {
    1: variant(1, 0, { is_base: true }),
    2: variant(2, 0, { size: 'M' }),
    3: variant(3, 0, { size: 'L', stock: 5 }),
    4: variant(4, 0, { size: 'S', is_active: false }),
    51: variant(51, 5, { color: 'den' }),
    52: variant(52, 5, { color: 'trang' }),
    53: variant(53, 5, { is_base: true }),
    61: variant(61, 6, { is_base: true }),
    71: variant(71, 7, { is_base: true }),
    81: variant(81, 8, { size: 'M', color: 'xanh' }),
  };
  const like = (user_id, variant_id, minute) => ({ user_id, variant_id, created_at: at(minute) });
  state.wishlists = [
    like(11, 2, 5), like(12, 2, 9), like(13, 2, 1),
    like(11, 51, 2), like(12, 51, 3), like(14, 51, 4),
    like(11, 81, 2), like(12, 81, 3),
    like(13, 71, 0), like(31, 71, 0), like(32, 71, 0), like(33, 71, 0),
    like(11, 1, 0), like(12, 1, 0), like(13, 1, 0), like(14, 1, 0),
    like(11, 3, 0), like(12, 3, 0), like(13, 3, 0), like(14, 3, 0),
    like(11, 4, 0), like(12, 4, 0), like(13, 4, 0), like(14, 4, 0),
    like(11, 52, 0), like(12, 52, 0), like(13, 52, 0), like(14, 52, 0),
    like(11, 53, 0), like(12, 53, 0), like(13, 53, 0), like(14, 53, 0),
    like(11, 61, 0), like(12, 61, 0), like(13, 61, 0), like(14, 61, 0),
    like(31, 81, 0), like(32, 81, 0), like(33, 81, 0),
  ];
}

beforeEach(() => {
  state = {
    accounts: { admin: { id: 31, role: 'admin' }, staff: { id: 32, role: 'staff' }, customer: { id: 11, role: 'customer' } },
    users: [
      { id: 11, role: 'customer' }, { id: 12, role: 'customer' }, { id: 13, role: 'customer' }, { id: 14, role: 'customer' },
      { id: 31, role: 'admin' }, { id: 32, role: 'staff' }, { id: 33, role: 'staff' },
    ],
    queries: [], fail: false,
  };
  seed();
});

async function call(token) {
  const headers = token ? { Authorization: 'Bearer ' + token } : {};
  const r = await fetch(base, { headers });
  return { status: r.status, body: await r.json(), cache: r.headers.get('cache-control') };
}

test('admin và staff xem được, no-store', async () => {
  for (const who of ['admin', 'staff']) {
    const r = await call(who);
    assert.equal(r.status, 200, who);
    assert.equal(r.cache, 'no-store', who);
    assert.ok(Array.isArray(r.body.items), who);
  }
});

test('customer bị chặn 403, không chạm truy vấn', async () => {
  const r = await call('customer');
  assert.equal(r.status, 403);
  assert.equal(state.queries.length, 0);
});

test('không token hoặc token sai -> 401, không chạm truy vấn', async () => {
  assert.equal((await call(null)).status, 401);
  assert.equal((await call('khong-co')).status, 401);
  assert.equal(state.queries.length, 0);
});

test('chỉ có biến thể hết hàng đang bán, đúng thứ tự, đúng số khách và nhãn màu', async () => {
  const r = await call('admin');
  assert.deepEqual(r.body.items.map(i => i.variant_id), [2, 51, 81, 71]);
  assert.deepEqual(r.body.items[0], {
    product_id: 0, variant_id: 2, name_vi: 'Áo <b>đậm</b>', name_en: 'Shirt', size: 'M', color: null, likes: 3,
    first_liked_at: '2026-12-01T00:01:00.000Z',
  });
  assert.deepEqual(r.body.items[1], {
    product_id: 5, variant_id: 51, name_vi: 'Sản phẩm 5', name_en: 'Product 5', size: null, color: 'Đen', likes: 3,
    first_liked_at: '2026-12-01T00:02:00.000Z',
  });
  assert.deepEqual([r.body.items[2].size, r.body.items[2].color, r.body.items[2].likes], ['M', 'Xanh', 2]);
  assert.deepEqual([r.body.items[3].size, r.body.items[3].color, r.body.items[3].likes, r.body.items[3].name_en], [null, null, 1, null]);
});

test('loại còn hàng, biến thể tắt, màu tắt, sản phẩm ẩn, BASE của sản phẩm có size hoặc có màu', async () => {
  const ids = (await call('admin')).body.items.map(i => i.variant_id);
  for (const id of [3, 4, 52, 61, 1, 53]) assert.ok(!ids.includes(id), 'không được có biến thể ' + id);
});

test('chỉ đếm tim của khách: tim của admin / staff không tính', async () => {
  const items = (await call('admin')).body.items;
  assert.equal(items.find(i => i.variant_id === 71).likes, 1);
  assert.equal(items.find(i => i.variant_id === 81).likes, 2);
  assert.match(state.queries[0], /JOIN dbo\.users u ON u\.id = w\.user_id WHERE u\.role = 'customer'/);
  state.wishlists = state.wishlists.filter(w => w.variant_id !== 71 || w.user_id !== 13);
  assert.ok(!(await call('admin')).body.items.some(i => i.variant_id === 71), 'chỉ còn tim của nhân viên -> không hiện');
});

test('bằng số tim: thả tim sớm hơn đứng trước; bằng cả ngày: variant_id nhỏ đứng trước', async () => {
  state.wishlists = [
    { user_id: 11, variant_id: 81, created_at: at(7) }, { user_id: 11, variant_id: 51, created_at: at(7) },
    { user_id: 11, variant_id: 2, created_at: at(8) }, { user_id: 12, variant_id: 71, created_at: at(3) },
  ];
  assert.deepEqual((await call('admin')).body.items.map(i => i.variant_id), [71, 51, 81, 2]);
});

test('tối đa 50 dòng, cắt sau khi đã lọc biến thể đang bán', async () => {
  state.wishlists = [];
  for (let i = 0; i < 10; i++) {
    const id = 1000 + i;
    state.variants[id] = variant(id, 7, { is_base: true, is_active: false });
    for (const u of [11, 12, 13, 14]) state.wishlists.push({ user_id: u, variant_id: id, created_at: at(0) });
  }
  for (let i = 0; i < 60; i++) {
    const id = 2000 + i;
    state.products[100 + i] = product(100 + i);
    state.variants[id] = variant(id, 100 + i, { is_base: true });
    state.wishlists.push({ user_id: 11, variant_id: id, created_at: at(i) });
  }
  const items = (await call('admin')).body.items;
  assert.equal(items.length, 50);
  assert.deepEqual(items.map(i => i.variant_id), Array.from({ length: 50 }, (_, i) => 2000 + i));
});

test('product_id = 0 hợp lệ', async () => {
  const first = (await call('staff')).body.items[0];
  assert.equal(first.product_id, 0);
  assert.equal(first.variant_id, 2);
});

test('kết quả không có trường nào về khách', async () => {
  const items = (await call('admin')).body.items;
  assert.ok(items.length > 0);
  for (const item of items) {
    assert.deepEqual(Object.keys(item).sort(),
      ['color', 'first_liked_at', 'likes', 'name_en', 'name_vi', 'product_id', 'size', 'variant_id']);
  }
  const text = JSON.stringify(items);
  assert.ok(!/user_id|email|display_name|firebase/.test(text));
});

test('lỗi SQL -> 500 WISHLIST_ADMIN_ERROR, không lộ thông điệp gốc', async t => {
  t.mock.method(console, 'error', () => {});
  state.fail = true;
  const r = await call('admin');
  assert.equal(r.status, 500);
  assert.equal(r.cache, 'no-store');
  assert.equal(r.body.code, 'WISHLIST_ADMIN_ERROR');
  assert.ok(!JSON.stringify(r.body).includes('PRIVATE'));
  assert.ok(!JSON.stringify(r.body).includes('dbo.'));
});

test('truy vấn chỉ lấy biến thể hết hàng và dùng lại cột cấu hình size / màu', async () => {
  await call('admin');
  const { SIZE_CONFIGURED_SQL, COLOR_CONFIGURED_SQL } = require('../lib/size-variants');
  const q = state.queries[0];
  assert.match(q, /WHERE v\.stock = 0 ORDER BY l\.likes DESC, l\.first_liked_at ASC, l\.variant_id ASC;$/);
  assert.ok(q.includes(SIZE_CONFIGURED_SQL.replace(/\s+/g, ' ')));
  assert.ok(q.includes(COLOR_CONFIGURED_SQL.replace(/\s+/g, ' ')));
});
