'use strict';
const { test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const realSql = require('mssql');
const { PRODUCT_SQL, VARIANT_SQL, NOTIFY_SQL } = require('./helpers/back-in-stock');

let db, calls, failInsert;
const rs = rows => ({ recordset: rows, recordsets: [rows], rowsAffected: [rows.length] });

function productRow(id) {
  const p = db.products.find(x => x.id === id);
  if (!p) return [];
  return [{ id: p.id, slug: p.slug, is_active: p.is_active, category_slug: p.category_slug,
    size_configured: db.variants.some(v => v.product_id === id && !v.is_base && v.size != null) ? 1 : 0,
    color_configured: db.colors.some(c => c.product_id === id) ? 1 : 0 }];
}
function variantRows(productId) {
  return db.variants.filter(v => v.product_id === productId).sort((a, b) => a.id - b.id).map(v => {
    const c = db.colors.find(x => x.product_id === v.product_id && x.color_key === v.color);
    return { ...v, color_active: c ? c.is_active : null, color_label: c ? c.label : null };
  });
}

class FakeRequest {
  constructor(parent) { this.parent = parent; this.p = {}; }
  input(name, type, value) { this.p[name] = value; return this; }
  async query(raw) {
    const q = raw.replace(/\s+/g, ' ').trim(), p = this.p;
    calls.push({ q, p: { ...p }, parent: this.parent });
    if (q.startsWith(PRODUCT_SQL)) return rs(productRow(p.pid));
    if (q.startsWith(VARIANT_SQL)) return rs(variantRows(p.pid));
    if (q.startsWith(NOTIFY_SQL)) {
      if (failInsert) throw new Error('ghi thông báo giả lỗi');
      const users = db.wishlists.filter(w => w.variant_id === p.vid)
        .filter(w => (db.users.find(u => u.id === w.user_id) || {}).role === p.role).map(w => w.user_id);
      for (const userId of users) db.notifications.push({ user_id: userId, type: p.type, ref_id: p.ref, data: JSON.parse(p.data) });
      return rs(users.map(userId => ({ user_id: userId })));
    }
    if (q.startsWith('SELECT TOP (@fetch) n.id')) {
      return { recordsets: [db.listRows, [{ unread: db.listRows.length }]], recordset: db.listRows };
    }
    throw new Error('Unexpected SQL: ' + q);
  }
}
class FakeTx extends EventEmitter {
  async commit() { this.emit('commit'); }
  async rollback() { this.emit('rollback'); }
}

const originalRequest = realSql.Request;
realSql.Request = FakeRequest;
const { hub } = require('../lib/notification-events');
const { captureAvailability, notifyBackInStock } = require('../lib/back-in-stock');
const { createBackInStock, createForUser, list } = require('../lib/notifications');

let published, unsubscribe, warnings;
const onWarning = w => warnings.push(w);
before(() => {
  unsubscribe = hub.subscribe(notice => published.push(notice));
  process.on('warning', onWarning);
});
after(() => {
  unsubscribe();
  process.removeListener('warning', onWarning);
  realSql.Request = originalRequest;
});

const variant = (id, productId, extra) => ({ id, product_id: productId, size: null, color: null, is_base: false, is_active: true, stock: 0, ...extra });
beforeEach(() => {
  calls = []; failInsert = false; published = []; warnings = [];
  db = {
    products: [
      { id: 0, slug: 'tui-0', is_active: true, category_slug: 'tui-xach' },
      { id: 1, slug: 'ao-1', is_active: true, category_slug: 'sanpham-ao' },
      { id: 2, slug: 'ao-2', is_active: true, category_slug: 'sanpham-ao' },
      { id: 3, slug: 'ao-3', is_active: true, category_slug: 'sanpham-ao' },
    ],
    variants: [
      variant(100, 0, { is_base: true }),
      variant(110, 1, { is_base: true }), variant(111, 1, { size: 'M' }), variant(112, 1, { size: 'L' }), variant(113, 1, { size: 'S', stock: 5 }),
      variant(120, 2, { is_base: true }), variant(121, 2, { size: 'M', color: 'do' }), variant(122, 2, { size: 'M', color: 'xanh' }),
      variant(130, 3, { is_base: true }),
      ...['S', 'M', 'L', 'XL'].flatMap((size, i) => [0, 1, 2].map(j => variant(300 + i * 3 + j, 3, { size, color: ['den', 'trang', 'be'][j] }))),
    ],
    colors: [
      { product_id: 2, color_key: 'do', label: 'Đỏ', is_active: true }, { product_id: 2, color_key: 'xanh', label: 'Xanh', is_active: true },
      { product_id: 3, color_key: 'den', label: 'Đen', is_active: true }, { product_id: 3, color_key: 'trang', label: 'Trắng', is_active: true },
      { product_id: 3, color_key: 'be', label: 'Be', is_active: true },
    ],
    users: [{ id: 11, role: 'customer' }, { id: 12, role: 'customer' }, { id: 13, role: 'customer' },
      { id: 21, role: 'admin' }, { id: 22, role: 'staff' }],
    wishlists: [], notifications: [], listRows: [],
  };
});

const v = id => db.variants.find(x => x.id === id);
const like = (userId, variantId) => db.wishlists.push({ user_id: userId, variant_id: variantId });
async function change(productIds, mutate, tx = new FakeTx()) {
  const before = await captureAvailability(tx, productIds);
  mutate();
  const result = await notifyBackInStock(tx, productIds, before);
  return { tx, result };
}
const sent = () => db.notifications.map(n => [n.user_id, n.ref_id, n.data]);

test('tồn 0 lên 5: khách đang thả tim nhận 1 thông báo; 5 lên 10 và 0 lên 0 không báo', async () => {
  like(11, 111);
  const up = await change([1], () => { v(111).stock = 5; });
  assert.deepEqual(up.result, { created: 1, userIds: [11] });
  assert.deepEqual(sent(), [[11, '111', { productId: 1, size: 'M', color: null }]]);
  const more = await change([1], () => { v(111).stock = 10; });
  assert.deepEqual(more.result, { created: 0, userIds: [] });
  const none = await change([1], () => { v(112).stock = 0; });
  assert.deepEqual(none.result, { created: 0, userIds: [] });
  assert.equal(db.notifications.length, 1);
  assert.equal(calls.filter(c => c.q.startsWith(NOTIFY_SQL)).length, 1);
});

test('thả tim M mà L về: không báo; thả tim cả M và L, cả hai về: 2 thông báo riêng', async () => {
  like(11, 111);
  await change([1], () => { v(112).stock = 4; });
  assert.deepEqual(db.notifications, []);
  v(112).stock = 0;
  like(11, 112);
  const both = await change([1], () => { v(111).stock = 2; v(112).stock = 3; });
  assert.deepEqual(both.result, { created: 2, userIds: [11] });
  assert.deepEqual(sent(), [[11, '111', { productId: 1, size: 'M', color: null }], [11, '112', { productId: 1, size: 'L', color: null }]]);
});

test('bỏ tim trước khi hàng về: không báo; giữ tim thì hết rồi về lại vẫn báo lần hai', async () => {
  like(11, 111); like(12, 111);
  db.wishlists = db.wishlists.filter(w => w.user_id !== 12);
  await change([1], () => { v(111).stock = 1; });
  await change([1], () => { v(111).stock = 0; });
  await change([1], () => { v(111).stock = 6; });
  assert.deepEqual(db.notifications.map(n => n.user_id), [11, 11]);
  assert.equal(db.wishlists.length, 1, 'không tự xoá tim');
});

test('sản phẩm, biến thể hoặc màu đang tắt: không báo; mở lại khi còn hàng thì báo, mở lại khi hết hàng thì không', async () => {
  like(11, 111); like(11, 121); like(11, 112);
  db.products.find(p => p.id === 1).is_active = false;
  await change([1], () => { v(111).stock = 3; });
  assert.deepEqual(db.notifications, [], 'sản phẩm đang tắt');
  await change([1], () => { db.products.find(p => p.id === 1).is_active = true; });
  assert.deepEqual(sent(), [[11, '111', { productId: 1, size: 'M', color: null }]], 'mở lại sản phẩm khi còn hàng');

  db.notifications = [];
  v(112).is_active = false;
  await change([1], () => { v(112).stock = 2; });
  assert.deepEqual(db.notifications, [], 'biến thể đang tắt');
  await change([1], () => { v(112).is_active = true; });
  assert.deepEqual(db.notifications.map(n => n.ref_id), ['112'], 'mở lại biến thể khi còn hàng');

  db.notifications = [];
  db.colors.find(c => c.color_key === 'do').is_active = false;
  await change([2], () => { v(121).stock = 4; });
  assert.deepEqual(db.notifications, [], 'màu đang tắt');
  await change([2], () => { db.colors.find(c => c.color_key === 'do').is_active = true; });
  assert.deepEqual(sent(), [[11, '121', { productId: 2, size: 'M', color: 'Đỏ' }]], 'mở lại màu khi còn hàng');

  db.notifications = [];
  v(121).stock = 0;
  db.colors.find(c => c.color_key === 'do').is_active = false;
  await change([2], () => { db.colors.find(c => c.color_key === 'do').is_active = true; });
  assert.deepEqual(db.notifications, [], 'mở lại khi hết hàng');
});

test('BASE của sản phẩm đã có size không bao giờ được báo', async () => {
  like(11, 110);
  await change([1], () => { v(110).stock = 9; });
  assert.deepEqual(db.notifications, []);
});

test('product_id = 0 hoạt động bình thường', async () => {
  like(12, 100);
  const r = await change([0], () => { v(100).stock = 1; });
  assert.deepEqual(r.result, { created: 1, userIds: [12] });
  assert.deepEqual(sent(), [[12, '100', { productId: 0, size: null, color: null }]]);
  assert.deepEqual(calls.filter(c => c.q.startsWith(PRODUCT_SQL)).map(c => c.p.pid), [0, 0]);
});

test('chỉ gửi cho tài khoản customer: admin / staff đang có tim không nhận; 3 khách cùng tim một size đều nhận', async () => {
  for (const userId of [11, 12, 13, 21, 22]) like(userId, 111);
  like(11, 112);
  const r = await change([1], () => { v(111).stock = 2; });
  assert.deepEqual(r.result, { created: 3, userIds: [11, 12, 13] });
  const insert = calls.find(c => c.q.startsWith(NOTIFY_SQL));
  assert.equal(insert.p.role, 'customer');
  assert.match(insert.q, /JOIN dbo\.users u ON u\.id = w\.user_id WHERE w\.variant_id = @vid AND u\.role = @role;$/);
  assert.doesNotMatch(insert.q, /IsBlacklisted/, 'khách bị blacklist vẫn nhận');
});

test('mỗi biến thể một câu INSERT ... SELECT, theo variant_id tăng dần, mọi giá trị qua tham số', async () => {
  like(11, 112); like(11, 111);
  await change([1], () => { v(112).stock = 1; v(111).stock = 1; });
  const inserts = calls.filter(c => c.q.startsWith(NOTIFY_SQL));
  assert.deepEqual(inserts.map(c => [c.p.vid, c.p.ref, c.p.type]), [[111, '111', 'back_in_stock'], [112, '112', 'back_in_stock']]);
  for (const c of inserts) {
    assert.match(c.q, /^INSERT INTO dbo\.notifications \(user_id, type, ref_id, data\) OUTPUT INSERTED\.user_id SELECT w\.user_id, @type, @ref, @data FROM dbo\.wishlists w/);
    assert.doesNotMatch(c.q, /back_in_stock|111|112|customer/);
  }
});

test('12 biến thể về cùng lúc: một listener commit, một listener rollback, không có MaxListenersExceededWarning', async () => {
  const ids = db.variants.filter(x => x.product_id === 3 && !x.is_base).map(x => x.id);
  assert.equal(ids.length, 12);
  for (const id of ids) { like(11, id); like(12, id); }
  const { tx, result } = await change([3], () => { for (const id of ids) v(id).stock = 2; });
  assert.deepEqual([result.created, result.userIds], [24, [11, 12]]);
  assert.equal(calls.filter(c => c.q.startsWith(NOTIFY_SQL)).length, 12);
  assert.deepEqual([tx.listenerCount('commit'), tx.listenerCount('rollback')], [1, 1]);
  await new Promise(resolve => setImmediate(resolve));
  assert.ok(!warnings.some(w => w.name === 'MaxListenersExceededWarning'));
  assert.deepEqual(published, []);
  await tx.commit();
  assert.deepEqual(published, [{ userId: 11 }, { userId: 12 }]);
  assert.deepEqual([tx.listenerCount('commit'), tx.listenerCount('rollback')], [0, 0]);
});

test('rollback: không publish; commit: mỗi khách được publish đúng một lần', async () => {
  like(11, 111); like(11, 112); like(12, 111);
  const rolled = await change([1], () => { v(111).stock = 1; v(112).stock = 1; });
  await rolled.tx.rollback();
  await rolled.tx.commit();
  assert.deepEqual(published, []);
  v(111).stock = 0; v(112).stock = 0;
  const committed = await change([1], () => { v(111).stock = 1; v(112).stock = 1; });
  await committed.tx.commit();
  assert.deepEqual(published, [{ userId: 11 }, { userId: 12 }]);
});

test('không có biến thể nào vừa mua được: không ghi, không đăng ký listener', async () => {
  like(11, 113);
  const { tx, result } = await change([1, 1], () => { v(113).stock = 9; });
  assert.deepEqual(result, { created: 0, userIds: [] });
  assert.ok(!calls.some(c => c.q.startsWith(NOTIFY_SQL)));
  assert.deepEqual([tx.listenerCount('commit'), tx.listenerCount('rollback')], [0, 0]);
});

test('captureAvailability: khoá từng sản phẩm WITH (UPDLOCK, HOLDLOCK) theo id tăng dần, lọc trùng, rồi mới đọc biến thể', async () => {
  const tx = new FakeTx();
  v(113).stock = 5; v(100).stock = 2;
  const set = await captureAvailability(tx, [2, 0, 1, 2, 0, 99]);
  assert.ok(set instanceof Set);
  assert.deepEqual([...set].sort((a, b) => a - b), [100, 113]);
  const kinds = calls.map(c => (c.q.startsWith(PRODUCT_SQL) ? 'product:' : 'variants:') + c.p.pid);
  assert.deepEqual(kinds, ['product:0', 'product:1', 'product:2', 'product:99', 'variants:0', 'variants:1', 'variants:2']);
  for (const c of calls.filter(x => x.q.startsWith(PRODUCT_SQL))) assert.match(c.q, /FROM dbo\.products p WITH \(UPDLOCK, HOLDLOCK\) WHERE p\.id = @pid;$/);
  assert.ok(calls.every(c => c.parent === tx), 'mọi câu chạy trên tx của nơi gọi');
});

test('productIds / before sai: TypeError, không truy vấn', async () => {
  for (const bad of [null, 5, 'x', [-1], [1.5], ['1'], [2147483648]]) {
    await assert.rejects(captureAvailability(new FakeTx(), bad), TypeError, JSON.stringify(bad));
  }
  for (const bad of [null, [], {}, [111]]) await assert.rejects(notifyBackInStock(new FakeTx(), [1], bad), TypeError);
  assert.equal(calls.length, 0);
});

test('lỗi khi ghi thông báo: ném ra cho nơi gọi, không nuốt lỗi, không publish', async () => {
  like(11, 111);
  const tx = new FakeTx();
  const before = await captureAvailability(tx, [1]);
  v(111).stock = 4;
  failInsert = true;
  await assert.rejects(notifyBackInStock(tx, [1], before), /ghi thông báo giả lỗi/);
  await tx.rollback();
  assert.deepEqual([published, tx.listenerCount('commit')], [[], 0]);
});

const GOOD = { productId: 0, size: 'M', color: 'Đỏ' };
const BAD_DATA = [
  {}, { productId: 1, size: 'M' }, { productId: 1, color: null }, { size: null, color: null },
  { ...GOOD, extra: 1 }, { ...GOOD, variantId: 5 },
  { ...GOOD, productId: -1 }, { ...GOOD, productId: 1.5 }, { ...GOOD, productId: '1' }, { ...GOOD, productId: null },
  { ...GOOD, productId: 2147483648 }, { ...GOOD, productId: NaN },
  { ...GOOD, size: '' }, { ...GOOD, size: 'x'.repeat(41) }, { ...GOOD, size: 5 }, { ...GOOD, size: undefined },
  { ...GOOD, color: '' }, { ...GOOD, color: 'x'.repeat(81) }, { ...GOOD, color: ['Đỏ'] }, { ...GOOD, color: undefined },
];

test('schema back_in_stock: đúng 3 trường productId (>= 0), size (1-40 hoặc null), color (1-80 hoặc null)', async () => {
  const tx = new FakeTx();
  for (const data of [GOOD, { productId: 2147483647, size: null, color: null }, { productId: 5, size: 'x'.repeat(40), color: 'x'.repeat(80) }]) {
    calls = [];
    await createForUser(tx, { userId: 11, type: 'back_in_stock', refId: 111, data }).catch(() => null);
    assert.equal(calls.length, 1, JSON.stringify(data));
    assert.equal(calls[0].p.data, JSON.stringify(data));
  }
  calls = [];
  for (const data of BAD_DATA) {
    await assert.rejects(createForUser(new FakeTx(), { userId: 11, type: 'back_in_stock', refId: 111, data }), TypeError, JSON.stringify(data));
  }
  assert.equal(calls.length, 0);
});

test('createBackInStock: entry sai bị từ chối trước khi ghi bất kỳ dòng nào', async () => {
  const ok = { variantId: 111, productId: 1, size: 'M', color: null };
  const bad = [null, 'x', { ...ok, variantId: 0 }, { ...ok, variantId: '111' }, { ...ok, variantId: 2147483648 },
    ...BAD_DATA.filter(d => !('extra' in d) && !('variantId' in d)).map(d => ({ variantId: 111, ...d }))];
  for (const entry of bad) {
    const tx = new FakeTx();
    await assert.rejects(createBackInStock(tx, [ok, entry]), TypeError, JSON.stringify(entry));
    assert.equal(tx.listenerCount('commit'), 0);
  }
  await assert.rejects(createBackInStock(new FakeTx(), null), TypeError);
  assert.equal(calls.length, 0);
  assert.deepEqual(await createBackInStock(new FakeTx(), []), { created: 0, userIds: [] });
  assert.equal(calls.length, 0);
});

test('list: back_in_stock có trong danh sách của khách, kèm product như review_new', async () => {
  db.listRows = [
    { id: '9', type: 'back_in_stock', ref_id: '111', data: JSON.stringify({ productId: 0, size: 'M', color: 'Đỏ' }), read_at: null,
      created_at: new Date('2026-12-22T01:00:00Z'), name_vi: 'Túi', name_en: 'Bag' },
    { id: '8', type: 'back_in_stock', ref_id: '112', data: JSON.stringify({ productId: 7, size: null, color: null }), read_at: null,
      created_at: new Date('2026-12-22T00:00:00Z'), name_vi: null, name_en: null },
  ];
  const page = await list({ request: () => new FakeRequest(null) }, { id: 11, role: 'customer' }, {});
  assert.deepEqual(page.items.map(i => [i.type, i.refId, i.data, i.product]), [
    ['back_in_stock', '111', { productId: 0, size: 'M', color: 'Đỏ' }, { name: 'Túi', nameEn: 'Bag' }],
    ['back_in_stock', '112', { productId: 7, size: null, color: null }, null],
  ]);
  const q = calls[0].q;
  assert.match(q, /OR n\.type = 'back_in_stock' AND p\.id = TRY_CAST\(JSON_VALUE\(n\.data, '\$\.productId'\) AS INT\)/);
  assert.ok(Object.values(calls[0].p).includes('back_in_stock'));
});
