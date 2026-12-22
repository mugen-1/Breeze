'use strict';
const { test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');
const realSql = require('mssql');

let state, server, base;
const result = (recordset = [], rowsAffected = [recordset.length]) => ({ recordset, rowsAffected });
const sqlError = (number, message) => Object.assign(Error(message), { number, code: 'EREQUEST' });

function kindOf(q) {
  if (q === 'SELECT product_id FROM dbo.product_variants WHERE id = @vid;') return 'find-variant';
  if (q.startsWith('SELECT p.id, p.slug, p.is_active,') && q.includes('FROM dbo.products p WITH (UPDLOCK, HOLDLOCK)')) return 'lock-product';
  if (q.startsWith('SELECT v.id, v.product_id,') && q.includes('FROM dbo.product_variants v WITH (UPDLOCK, HOLDLOCK)')) return 'lock-variant';
  if (q.startsWith('INSERT INTO dbo.wishlists (user_id, product_id, variant_id)')) return 'insert';
  if (q === 'DELETE FROM dbo.wishlists WHERE user_id = @uid AND variant_id = @vid;') return 'delete';
  if (q === 'SELECT product_id, variant_id FROM dbo.wishlists WHERE user_id = @uid;') return 'ids';
  if (q.startsWith('SELECT w.id, w.product_id, w.variant_id, w.created_at,')) return 'list';
  return null;
}

function listRow(w) {
  const v = state.variants[w.variant_id], p = state.products[v.product_id];
  const color = v.color == null ? null : p.colors[v.color];
  const flash = state.flash[p.id] || null;
  return {
    id: w.id, product_id: w.product_id, variant_id: w.variant_id, created_at: w.created_at,
    name_vi: p.name_vi, name_en: p.name_en, images: p.images, slug: p.slug, is_active: p.is_active,
    stock: v.stock, size: v.size, color: v.color, is_base: v.is_base, variant_active: v.is_active,
    color_label: color ? color.label : null, color_active: color ? color.is_active : null, color_image: color ? color.image : null,
    category_slug: p.category_slug, size_configured: p.size_configured, color_configured: p.color_configured,
    price: p.price, sale_price: p.sale_price, unit_price: flash ? flash.flash_price : (p.sale_price ?? p.price),
    flash_sale_id: flash ? flash.sale_id : null, flash_price: flash ? flash.flash_price : null, flash_ends_at: flash ? flash.ends_at : null,
  };
}

function run(q, p, tx) {
  const kind = kindOf(q);
  if (!kind) throw new Error('Unexpected SQL in test: ' + q.slice(0, 100));
  if (tx) tx.log.push(kind);
  state.queries.push({ kind, q, p: { ...p }, inTx: !!tx });
  if (state.failOn === kind) throw sqlError(208, 'PRIVATE_SQL_DETAIL');
  if (kind === 'find-variant') {
    const v = state.variants[p.vid];
    return result(v ? [{ product_id: v.product_id }] : []);
  }
  if (kind === 'lock-product') {
    const x = state.products[p.pid];
    return result(x ? [{ id: x.id, slug: x.slug, is_active: x.is_active, category_slug: x.category_slug,
      size_configured: x.size_configured, color_configured: x.color_configured }] : []);
  }
  if (kind === 'lock-variant') {
    const v = state.variants[p.vid];
    if (!v || v.product_id !== p.pid) return result([]);
    const color = v.color == null ? null : state.products[v.product_id].colors[v.color];
    return result([{ id: v.id, product_id: v.product_id, size: v.size, color: v.color, is_base: v.is_base, is_active: v.is_active,
      color_active: color ? color.is_active : null }]);
  }
  if (kind === 'insert') {
    if (state.insertError) throw sqlError(state.insertError, 'PRIVATE_DUPLICATE_DETAIL');
    if (state.wishlists.some(w => w.user_id === p.uid && w.variant_id === p.vid)) return result([], [0]);
    state.wishlists.push({ id: ++state.seq, user_id: p.uid, product_id: p.pid, variant_id: p.vid, created_at: new Date(Date.UTC(2026, 11, 1, 0, state.seq)) });
    return result([], [1]);
  }
  if (kind === 'delete') {
    const keep = state.wishlists.filter(w => !(w.user_id === p.uid && w.variant_id === p.vid));
    const gone = state.wishlists.length - keep.length;
    state.wishlists = keep;
    return result([], [gone]);
  }
  if (kind === 'ids') {
    return result(state.wishlists.filter(w => w.user_id === p.uid).map(w => ({ product_id: w.product_id, variant_id: w.variant_id })));
  }
  assert.ok(q.includes('ORDER BY w.created_at DESC, w.id DESC;'));
  const mine = state.wishlists.filter(w => w.user_id === p.uid)
    .sort((a, b) => b.created_at - a.created_at || b.id - a.id);
  return result(mine.map(listRow));
}

class Transaction {
  constructor() { this.log = []; state.txs.push(this); }
  async begin() { this.log.push('begin'); }
  async commit() { this.log.push('commit'); }
  async rollback() { this.log.push('rollback'); }
}
class Request {
  constructor(tx) { this.params = {}; this.tx = tx instanceof Transaction ? tx : null; }
  input(name, type, value) { this.params[name] = value; return this; }
  async query(raw) {
    const q = raw.replace(/\s+/g, ' ').trim(), p = this.params;
    if (q.startsWith('SELECT id FROM dbo.users WITH')) return result([{ id: 1 }]);
    if (q.startsWith('MERGE dbo.users')) {
      const user = state.users[p.uid];
      return result([{ id: user.id, firebase_uid: p.uid, email: null, display_name: 'Tên', role: user.role, created_at: null,
        last_login: null, phone: null, dob: null, gender: null, country: null, avatar_url: null, is_blacklisted: !!user.blacklisted }]);
    }
    return run(q, p, this.tx);
  }
}
require.cache[require.resolve('../db')] = { exports: {
  sql: { ...realSql, Request, Transaction }, getPool: async () => ({ request: () => new Request() }),
} };
require.cache[require.resolve('../firebase')] = { exports: { getAuth: () => ({ async verifyIdToken(token) {
  if (!state.users[token]) throw Object.assign(Error('PRIVATE_TOKEN'), { code: 'auth/invalid-id-token' });
  return { uid: token, email_verified: false };
} }) } };

const app = express();
app.use(express.json({ limit: '100kb' }));
app.use('/api/wishlist', require('../routes/wishlist'));

before(async () => {
  process.env.ADMIN_EMAILS = '';
  server = app.listen(0, '127.0.0.1');
  await new Promise(resolve => server.once('listening', resolve));
  base = 'http://127.0.0.1:' + server.address().port;
});
after(async () => { await new Promise(resolve => server.close(resolve)); });

const product = (id, extra) => ({ id, slug: 'sp-' + id, name_vi: 'Sản phẩm ' + id, name_en: 'Product ' + id,
  images: JSON.stringify(['img/p' + id + '-1.jpg', 'img/p' + id + '-2.jpg']), is_active: true, category_slug: 'phu-kien',
  size_configured: 0, color_configured: 0, price: 200000, sale_price: null, colors: {}, ...extra });
const variant = (id, product_id, extra) => ({ id, product_id, size: null, color: null, is_base: false, is_active: true, stock: 5, ...extra });

beforeEach(() => {
  state = {
    users: {
      a: { id: 11, role: 'customer' }, b: { id: 12, role: 'customer' }, v: { id: 13, role: 'customer' },
      r: { id: 14, role: 'customer' }, bl: { id: 15, role: 'customer', blacklisted: true }, x: { id: 16, role: 'customer' },
      admin: { id: 21, role: 'admin' }, staff: { id: 22, role: 'staff' },
    },
    products: {
      0: product(0, { sale_price: 150000 }),
      1: product(1, { category_slug: 'sanpham-ao', size_configured: 1 }),
      2: product(2, { category_slug: 'sanpham-ao', size_configured: 1, color_configured: 1,
        colors: { red: { label: 'Đỏ', is_active: true, image: 'img/p2-red.jpg' }, blue: { label: 'Xanh', is_active: false, image: null } } }),
      3: product(3, { is_active: false }),
    },
    variants: {
      100: variant(100, 0, { is_base: true, stock: 4 }),
      110: variant(110, 1, { is_base: true, stock: 0 }),
      111: variant(111, 1, { size: 'M', stock: 3 }),
      112: variant(112, 1, { size: 'L', stock: 0 }),
      113: variant(113, 1, { size: 'S', is_active: false }),
      120: variant(120, 2, { size: 'M', color: 'red', stock: 2 }),
      121: variant(121, 2, { size: 'M', color: 'blue', stock: 7 }),
      130: variant(130, 3, { is_base: true, stock: 9 }),
    },
    flash: {},
    wishlists: [], seq: 0, txs: [], queries: [], failOn: null, insertError: null,
  };
});

async function call(method, path, { token = 'a', body } = {}) {
  const response = await fetch(base + path, {
    method,
    headers: { ...(token ? { Authorization: 'Bearer ' + token } : {}), ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}) },
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  });
  const text = await response.text();
  let json = null;
  try { json = JSON.parse(text); } catch (_) { json = null; }
  return { status: response.status, body: json, text, headers: response.headers };
}
const wish = (method, tail = '', options) => call(method, '/api/wishlist' + tail, options);
const quiet = async work => {
  const saved = console.error, lines = [];
  console.error = (...args) => lines.push(args);
  try { return { value: await work(), lines }; } finally { console.error = saved; }
};
const KINDS = ['find-variant', 'lock-product', 'lock-variant', 'insert'];
const wishTxs = () => state.txs.filter(tx => tx.log.some(e => KINDS.includes(e))).map(tx => tx.log);
const rowsOf = userId => state.wishlists.filter(w => w.user_id === userId).map(w => w.variant_id).sort();
const ROUTES = [['GET', '/ids'], ['GET', ''], ['PUT', '/111'], ['DELETE', '/111']];

test('không token: 401 ở cả 4 route, không chạy SQL', async () => {
  for (const [method, tail] of ROUTES) {
    const r = await wish(method, tail, { token: null });
    assert.equal(r.status, 401, method + tail);
    assert.equal(r.headers.get('cache-control'), 'no-store');
  }
  assert.deepEqual(state.queries, []);
});

test('admin và staff: 403 WISHLIST_CUSTOMER_ONLY ở cả 4 route, không chạy SQL', async () => {
  for (const token of ['admin', 'staff']) {
    for (const [method, tail] of ROUTES) {
      const r = await wish(method, tail, { token });
      assert.deepEqual([r.status, r.body.code], [403, 'WISHLIST_CUSTOMER_ONLY'], token + ' ' + method + tail);
    }
  }
  assert.deepEqual(state.queries, []);
});

test('PUT thả tim thành công: trả product_id, variant_id, liked; Cache-Control no-store', async () => {
  const r = await wish('PUT', '/111');
  assert.equal(r.status, 200);
  assert.equal(r.headers.get('cache-control'), 'no-store');
  assert.deepEqual(r.body, { product_id: 1, variant_id: 111, liked: true });
  assert.deepEqual(state.wishlists.map(w => [w.user_id, w.product_id, w.variant_id]), [[11, 1, 111]]);
});

test('PUT thả trùng: vẫn 200, không thêm dòng, created_at giữ nguyên', async () => {
  await wish('PUT', '/111');
  const created = state.wishlists[0].created_at;
  const again = await wish('PUT', '/111');
  assert.deepEqual([again.status, again.body], [200, { product_id: 1, variant_id: 111, liked: true }]);
  assert.equal(state.wishlists.length, 1);
  assert.equal(state.wishlists[0].created_at, created);
});

test('PUT biến thể hết hàng vẫn thả tim được', async () => {
  const r = await wish('PUT', '/112');
  assert.deepEqual([r.status, r.body], [200, { product_id: 1, variant_id: 112, liked: true }]);
});

test('PUT biến thể ngừng bán, sản phẩm ẩn, không tồn tại: 404 WISHLIST_VARIANT_NOT_FOUND, không INSERT', async () => {
  for (const id of ['113', '130', '999']) {
    const r = await wish('PUT', '/' + id);
    assert.deepEqual([r.status, r.body.code], [404, 'WISHLIST_VARIANT_NOT_FOUND'], id);
  }
  const logs = wishTxs();
  assert.equal(logs.length, 3);
  for (const log of logs) assert.deepEqual([log.includes('insert'), log.includes('commit'), log[log.length - 1]], [false, false, 'rollback']);
  assert.deepEqual(state.wishlists, []);
});

test('PUT màu đang tắt: 404; màu đang bật: 200', async () => {
  const off = await wish('PUT', '/121');
  assert.deepEqual([off.status, off.body.code], [404, 'WISHLIST_VARIANT_NOT_FOUND']);
  const on = await wish('PUT', '/120');
  assert.deepEqual([on.status, on.body], [200, { product_id: 2, variant_id: 120, liked: true }]);
});

test('PUT biến thể BASE của sản phẩm đã có size: 404', async () => {
  const r = await wish('PUT', '/110');
  assert.deepEqual([r.status, r.body.code], [404, 'WISHLIST_VARIANT_NOT_FOUND']);
  assert.deepEqual(state.wishlists, []);
});

test('PUT sản phẩm có product_id = 0 được nhận', async () => {
  const r = await wish('PUT', '/100');
  assert.deepEqual([r.status, r.body], [200, { product_id: 0, variant_id: 100, liked: true }]);
  assert.deepEqual(state.wishlists.map(w => [w.product_id, w.variant_id]), [[0, 100]]);
  const ids = await wish('GET', '/ids');
  assert.deepEqual(ids.body, { items: [{ product_id: 0, variant_id: 100 }] });
});

test('PUT khách bị blacklist vẫn thả tim được', async () => {
  const r = await wish('PUT', '/111', { token: 'bl' });
  assert.deepEqual([r.status, r.body.liked], [200, true]);
});

test('PUT chạy trong transaction: khoá sản phẩm, rồi biến thể, rồi mới INSERT, rồi commit', async () => {
  await wish('PUT', '/111');
  assert.deepEqual(wishTxs(), [['begin', 'find-variant', 'lock-product', 'lock-variant', 'insert', 'commit']]);
  assert.ok(state.queries.every(x => x.inTx), 'mọi câu SQL của PUT chạy qua transaction');
  const lockProduct = state.queries.find(x => x.kind === 'lock-product');
  assert.equal(lockProduct.p.pid, 1);
  const insert = state.queries.find(x => x.kind === 'insert');
  assert.deepEqual([insert.p.uid, insert.p.pid, insert.p.vid], [11, 1, 111]);
});

test('PUT lỗi giữa chừng: rollback, không commit, 500 không lộ chi tiết SQL', async () => {
  for (const point of ['lock-product', 'lock-variant', 'insert']) {
    state.txs = [];
    state.failOn = point;
    const { value: r, lines } = await quiet(() => wish('PUT', '/111'));
    assert.deepEqual([r.status, r.body.code], [500, 'WISHLIST_ERROR'], point);
    assert.ok(!r.text.includes('PRIVATE_SQL_DETAIL'));
    const logs = wishTxs();
    assert.equal(logs.length, 1, point);
    assert.deepEqual([logs[0][0], logs[0][logs[0].length - 1], logs[0].includes('commit')], ['begin', 'rollback', false], point);
    assert.equal(lines.length, 1);
  }
  assert.deepEqual(state.wishlists, []);
});

test('PUT gặp lỗi 2627 hoặc 2601 khi INSERT: coi như đã thả tim, 200', async () => {
  for (const number of [2627, 2601]) {
    state.txs = [];
    state.insertError = number;
    const r = await wish('PUT', '/111');
    assert.deepEqual([r.status, r.body], [200, { product_id: 1, variant_id: 111, liked: true }], String(number));
    assert.ok(!r.text.includes('PRIVATE_DUPLICATE_DETAIL'));
    assert.deepEqual(wishTxs(), [['begin', 'find-variant', 'lock-product', 'lock-variant', 'insert', 'rollback']]);
  }
});

test('DELETE bỏ tim đang có: 200, liked false, chỉ xoá tim của khách đang đăng nhập', async () => {
  await wish('PUT', '/111');
  await wish('PUT', '/111', { token: 'b' });
  const r = await wish('DELETE', '/111');
  assert.deepEqual([r.status, r.body], [200, { variant_id: 111, liked: false }]);
  assert.deepEqual(rowsOf(11), []);
  assert.deepEqual(rowsOf(12), [111]);
  const del = state.queries.filter(x => x.kind === 'delete');
  assert.equal(del.length, 1);
  assert.deepEqual(del[0].p, { uid: 11, vid: 111 });
  assert.ok(del[0].q.includes('WHERE user_id = @uid AND variant_id = @vid'));
});

test('DELETE chưa từng thả tim, hoặc biến thể đã ngừng bán: vẫn 200', async () => {
  const never = await wish('DELETE', '/112');
  assert.deepEqual([never.status, never.body], [200, { variant_id: 112, liked: false }]);
  state.wishlists.push({ id: 50, user_id: 11, product_id: 1, variant_id: 113, created_at: new Date('2026-11-01T00:00:00Z') });
  const stopped = await wish('DELETE', '/113');
  assert.deepEqual([stopped.status, stopped.body], [200, { variant_id: 113, liked: false }]);
  assert.deepEqual(rowsOf(11), []);
  assert.ok(state.queries.filter(x => x.kind === 'delete').every(x => x.p.uid === 11));
});

test('GET /ids: chỉ product_id + variant_id của chính khách', async () => {
  await wish('PUT', '/111');
  await wish('PUT', '/120');
  await wish('PUT', '/112', { token: 'b' });
  const r = await wish('GET', '/ids');
  assert.equal(r.status, 200);
  assert.equal(r.headers.get('cache-control'), 'no-store');
  assert.deepEqual(r.body.items.sort((x, y) => x.variant_id - y.variant_id), [{ product_id: 1, variant_id: 111 }, { product_id: 2, variant_id: 120 }]);
  assert.deepEqual(state.queries.filter(x => x.kind === 'ids').map(x => x.p), [{ uid: 11 }]);
});

test('GET: mới thả tim trước, đủ trường, đủ 3 status, có giá flash, không có số tồn kho', async () => {
  for (const id of ['100', '111', '112', '120']) assert.equal((await wish('PUT', '/' + id)).status, 200);
  state.wishlists.push({ id: 90, user_id: 11, product_id: 1, variant_id: 113, created_at: new Date('2026-11-01T00:00:00Z') });
  state.wishlists.push({ id: 91, user_id: 11, product_id: 2, variant_id: 121, created_at: new Date('2026-11-01T00:00:00Z') });
  state.wishlists.push({ id: 92, user_id: 12, product_id: 1, variant_id: 111, created_at: new Date('2026-12-30T00:00:00Z') });
  state.flash[2] = { sale_id: 7, flash_price: 99000, ends_at: new Date('2026-12-01T10:15:00Z') };
  const r = await wish('GET', '');
  assert.equal(r.status, 200);
  assert.equal(r.headers.get('cache-control'), 'no-store');
  assert.deepEqual(r.body.items.map(i => i.variant_id), [120, 112, 111, 100, 121, 113]);
  const KEYS = ['product_id', 'variant_id', 'name_vi', 'name_en', 'image', 'size', 'color', 'color_key', 'price', 'sale_price',
    'unit_price', 'flash', 'status', 'created_at'];
  for (const item of r.body.items) assert.deepEqual(Object.keys(item).sort(), [...KEYS].sort());
  assert.ok(!/stock/.test(r.text), 'không trả số tồn kho');
  const by = id => r.body.items.find(i => i.variant_id === id);
  assert.deepEqual(by(120), { product_id: 2, variant_id: 120, name_vi: 'Sản phẩm 2', name_en: 'Product 2', image: 'img/p2-red.jpg',
    size: 'M', color: 'Đỏ', color_key: 'red', price: 200000, sale_price: null, unit_price: 99000,
    flash: { sale_id: 7, flash_price: 99000, ends_at: '2026-12-01T10:15:00.000Z' }, status: 'available', created_at: by(120).created_at });
  assert.deepEqual(by(100), { product_id: 0, variant_id: 100, name_vi: 'Sản phẩm 0', name_en: 'Product 0', image: 'img/p0-1.jpg',
    size: null, color: null, color_key: null, price: 200000, sale_price: 150000, unit_price: 150000, flash: null,
    status: 'available', created_at: by(100).created_at });
  assert.equal(by(111).status, 'available');
  assert.equal(by(112).status, 'sold_out');
  assert.equal(by(113).status, 'discontinued');
  assert.deepEqual([by(121).status, by(121).color, by(121).image], ['discontinued', 'Xanh', 'img/p2-1.jpg']);
  assert.ok(!Number.isNaN(Date.parse(by(120).created_at)));
});

test('mọi dạng variantId sai: 400 WISHLIST_INVALID_INPUT, không chạy câu SQL nào', async () => {
  const bad = ['0', '1.5', '1e3', '01', '+1', '-1', '%201', '1%20', '%20', 'abc', '2147483648', '99999999999', '0x10', '1,2'];
  for (const raw of bad) {
    for (const method of ['PUT', 'DELETE']) {
      const r = await wish(method, '/' + raw, { token: 'v' });
      assert.deepEqual([r.status, r.body.code], [400, 'WISHLIST_INVALID_INPUT'], method + ' ' + raw);
    }
  }
  assert.deepEqual(state.queries, []);
  const max = await wish('DELETE', '/2147483647', { token: 'v' });
  assert.equal(max.status, 200);
});

test('user_id gửi trong body / query bị bỏ qua', async () => {
  const put = await wish('PUT', '/111?user_id=12', { token: 'x', body: { user_id: 12, product_id: 2 } });
  assert.deepEqual([put.status, put.body], [200, { product_id: 1, variant_id: 111, liked: true }]);
  assert.deepEqual(rowsOf(16), [111]);
  assert.deepEqual(rowsOf(12), []);
  state.wishlists.push({ id: 70, user_id: 12, product_id: 1, variant_id: 112, created_at: new Date('2026-11-01T00:00:00Z') });
  const ids = await wish('GET', '/ids?user_id=12', { token: 'x' });
  assert.deepEqual(ids.body.items, [{ product_id: 1, variant_id: 111 }]);
  const list = await wish('GET', '?user_id=12', { token: 'x', body: undefined });
  assert.deepEqual(list.body.items.map(i => i.variant_id), [111]);
  const del = await wish('DELETE', '/112?user_id=12', { token: 'x', body: { user_id: 12 } });
  assert.equal(del.status, 200);
  assert.deepEqual(rowsOf(12), [112]);
  assert.ok(state.queries.every(x => x.p.uid === undefined || x.p.uid === 16));
});

test('PUT và DELETE dùng chung giới hạn 60 lần / phút / khách: lần 61 nhận 429', async () => {
  for (let i = 0; i < 30; i++) {
    assert.equal((await wish('PUT', '/100', { token: 'r' })).status, 200);
    assert.equal((await wish('DELETE', '/100', { token: 'r' })).status, 200);
  }
  const over = await wish('PUT', '/100', { token: 'r' });
  assert.equal(over.status, 429);
  const overDelete = await wish('DELETE', '/100', { token: 'r' });
  assert.equal(overDelete.status, 429);
  assert.equal((await wish('GET', '/ids', { token: 'r' })).status, 200, 'GET không dùng giới hạn này');
  assert.equal((await wish('PUT', '/100', { token: 'b' })).status, 200, 'khách khác không bị ảnh hưởng');
});

test('lỗi SQL ở GET / DELETE: 500 WISHLIST_ERROR, không lộ thông điệp gốc', async () => {
  for (const [kind, method, tail] of [['ids', 'GET', '/ids'], ['list', 'GET', ''], ['delete', 'DELETE', '/111']]) {
    state.failOn = kind;
    const { value: r, lines } = await quiet(() => wish(method, tail));
    assert.deepEqual([r.status, r.body.code, r.body.status], [500, 'WISHLIST_ERROR', 'error'], kind);
    assert.ok(!r.text.includes('PRIVATE_SQL_DETAIL'));
    assert.equal(lines.length, 1);
    assert.match(String(lines[0][0]), /^\[wishlist\] /);
  }
});
