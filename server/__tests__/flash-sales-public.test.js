'use strict';

const { test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');
const realSql = require('mssql');
const F = require('../lib/flash-sale');

const NOW = new Date('2026-12-10T00:00:00.000Z');
const at = min => new Date(NOW.getTime() + min * 60000);
const isoAt = min => at(min).toISOString();
let db, queries, failSql, clock;
const rs = (recordset, recordsets) => ({ recordset, recordsets: recordsets || [recordset], rowsAffected: [recordset.length] });
const VERSIONS_SQL = 'DECLARE @now DATETIME2(3) = SYSUTCDATETIME(); SELECT @now AS now; SELECT v.id, v.flash_sale_id, v.version_no, '
  + 'v.name, v.duration_min, v.valid_from, v.valid_until FROM dbo.flash_sale_versions v '
  + 'WHERE v.valid_until IS NULL OR v.valid_until > DATEADD(HOUR, -1, @now) ORDER BY v.flash_sale_id, v.version_no;';

function flashOf(productId, now) {
  const r = F.roundAt(db.versions, now);
  if (r.kind !== 'program') return { flash_sale_id: null, flash_price: null, flash_ends_at: null };
  const it = db.items.find(i => i.version_id === r.versionId && i.product_id === productId);
  return it ? { flash_sale_id: r.saleId, flash_price: it.flash_price, flash_ends_at: r.endsAt }
    : { flash_sale_id: null, flash_price: null, flash_ends_at: null };
}
const productRow = (pr, now, roundFlashPrice) => ({ ...pr, category_slug: 'sale', size_configured: 0, color_configured: 0,
  ...flashOf(pr.id, now), round_flash_price: roundFlashPrice });

class Request {
  constructor() { this.p = {}; }
  input(name, type, value) { this.p[name] = value; return this; }
  async query(raw) {
    const q = raw.replace(/\s+/g, ' ').trim(), p = this.p;
    queries.push(q);
    if (failSql) throw new Error('SQL giả lỗi: chi tiết nội bộ');
    if (q === VERSIONS_SQL) {
      const floor = clock.getTime() - 3600000;
      const vs = db.versions.filter(v => v.valid_until === null || v.valid_until.getTime() > floor)
        .sort((a, b) => a.flash_sale_id - b.flash_sale_id || a.version_no - b.version_no);
      return rs([], [[{ now: clock }], vs]);
    }
    if (q.startsWith('SELECT p.id, p.slug, p.is_active,')) {
      assert.ok(q.endsWith('WHERE fi.version_id = @vid AND p.is_active = 1 ORDER BY p.id;'), q.slice(-80));
      assert.match(q, /FROM dbo\.flash_sale_items fi JOIN dbo\.products p ON p\.id = fi\.product_id OUTER APPLY/);
      assert.ok(q.includes('fi.flash_price AS round_flash_price'));
      assert.equal(p.now.getTime(), clock.getTime(), 'dùng lại @now của câu đầu');
      assert.ok(!q.includes('SYSUTCDATETIME'), 'không lấy giờ SQL lần 2');
      return rs(db.items.filter(i => i.version_id === p.vid).map(i => ({ i, pr: db.products.find(x => x.id === i.product_id) }))
        .filter(x => x.pr.is_active).sort((a, b) => a.pr.id - b.pr.id).map(({ i, pr }) => productRow(pr, p.now, i.flash_price)));
    }
    if (q.startsWith('SELECT TOP (@limit) p.id, p.slug, p.is_active,')) {
      assert.ok(q.endsWith('WHERE p.is_active = 1 AND p.sale_price IS NOT NULL ORDER BY p.created_at DESC, p.id DESC;'), q.slice(-90));
      assert.ok(q.includes('CAST(NULL AS INT) AS round_flash_price'));
      assert.equal(p.limit, 10);
      assert.equal(p.now.getTime(), clock.getTime(), 'dùng lại @now của câu đầu');
      assert.ok(!q.includes('SYSUTCDATETIME'), 'không lấy giờ SQL lần 2');
      return rs(db.products.filter(x => x.is_active && x.sale_price !== null)
        .sort((a, b) => b.created_at - a.created_at || b.id - a.id).slice(0, p.limit).map(pr => productRow(pr, p.now, null)));
    }
    if (q.startsWith('SELECT v.id, v.product_id, v.size, v.color, v.stock, v.is_base')) {
      const ids = Object.values(p);
      return rs(db.variants.filter(v => ids.includes(v.product_id)).map(v => ({ ...v, color_active: null, color_label: null })));
    }
    if (q.startsWith('SELECT c.id, c.product_id, c.color_key')) return rs([]);
    throw new Error('Unexpected SQL: ' + q);
  }
}
require.cache[require.resolve('../db')] = { exports: {
  sql: realSql, getPool: async () => ({ request: () => new Request() }),
} };
const app = express();
app.use('/api/flash-sales', require('../routes/flash-sales'));
let server, base;
before(async () => {
  server = app.listen(0, '127.0.0.1');
  await new Promise(resolve => server.once('listening', resolve));
  base = 'http://127.0.0.1:' + server.address().port + '/api/flash-sales';
});
after(async () => { await new Promise(resolve => server.close(resolve)); });

const P = (id, over = {}) => ({ id, slug: 'p' + id, is_active: true, name_vi: 'SP ' + id, name_en: 'P ' + id, price: 200000,
  sale_price: 150000, stock: 0, images: JSON.stringify(['img/p' + id + '.jpg']), description_vi: 'mô tả', description_en: 'desc',
  created_at: at(-1000 + id), ...over });
const ver = (id, sid, no, from, over = {}) => ({ id, flash_sale_id: sid, version_no: no, name: 'CT ' + sid, duration_min: 20,
  valid_from: at(from), valid_until: null, ...over });
const many = Array.from({ length: 12 }, (_, i) => P(21 + i));
beforeEach(() => {
  db = { versions: [], items: [],
    products: [P(5, { created_at: at(-2000) }), P(0, { sale_price: null }), P(9, { is_active: false, created_at: at(0) }), ...many],
    variants: [{ id: 50, product_id: 5, size: null, color: null, stock: 4, is_base: true, is_active: true },
      { id: 1, product_id: 0, size: null, color: null, stock: 0, is_base: true, is_active: true }] };
  queries = []; failSql = false; clock = at(25);
});
const get = async (headers = {}) => {
  const r = await fetch(base + '/current', { headers });
  return { status: r.status, cache: r.headers.get('cache-control'), body: await r.json() };
};
const item = (id, flashPrice, flash, over = {}) => ({ id, category_slug: 'sale', name_vi: 'SP ' + id, name_en: 'P ' + id,
  price: 200000, sale_price: 150000, stock: 0, available: false, size_configured: false, color_configured: false, colors: [],
  variants: [], images: ['img/p' + id + '.jpg'], description_vi: 'mô tả', description_en: 'desc', flash, flash_price: flashPrice, ...over });
const ITEM5 = { stock: 4, available: true, variants: [{ id: 50, size: null, color: null, color_label: null, available: true }] };
const NEWEST = [32, 31, 30, 29, 28, 27, 26, 25, 24, 23];
const program1 = (from = 40, over = {}) => {
  db.versions.push(ver(10, 1, 1, from, { name: 'Sale trưa', ...over }));
  db.items.push({ version_id: 10, product_id: 5, flash_price: 99000 }, { version_id: 10, product_id: 9, flash_price: 1 },
    { version_id: 10, product_id: 0, flash_price: 120000 });
};

test('không có chương trình -> vòng mặc định theo giờ tròn: 10 sản phẩm Khuyến Mãi mới nhất, flash_price null; no-store, không cần token', async () => {
  const r = await get({ Authorization: 'Bearer rác' });
  assert.deepEqual([r.status, r.cache], [200, 'no-store']);
  assert.deepEqual(Object.keys(r.body), ['server_now', 'round', 'next_program']);
  const { items, ...round } = r.body.round;
  assert.deepEqual([r.body.server_now, round, r.body.next_program], [isoAt(25),
    { kind: 'default', flash_sale_id: null, title: null, starts_at: isoAt(0), ends_at: isoAt(60) }, null]);
  assert.deepEqual(items.map(i => i.id), NEWEST, 'sale_price IS NOT NULL, is_active = 1, created_at DESC, TOP 10');
  assert.deepEqual(items[0], item(32, null, null));
  assert.equal((queries[0].match(/SYSUTCDATETIME\(\)/g) || []).length, 1, 'giờ SQL lấy đúng 1 lần');
  assert.ok(queries.slice(1).every(q => !q.includes('SYSUTCDATETIME')));
});

test('trước S: vòng mặc định kết thúc ở S; next_program khi S trong <= 60 phút, > 60 phút -> null', async () => {
  program1(40);
  const r = (await get()).body;
  assert.deepEqual([r.round.kind, r.round.starts_at, r.round.ends_at, r.round.items.length, r.next_program],
    ['default', isoAt(0), isoAt(40), 10, { flash_sale_id: 1, name: 'Sale trưa', starts_at: isoAt(40) }]);
  db.versions[0].valid_from = at(85);
  assert.deepEqual((await get()).body.next_program, { flash_sale_id: 1, name: 'Sale trưa', starts_at: isoAt(85) }, 'đúng 60 phút');
  db.versions[0].valid_from = at(86);
  const far = (await get()).body;
  assert.deepEqual([far.next_program, far.round.ends_at], [null, isoAt(60)], '> 60 phút -> null; vòng mặc định tới giờ tròn');
});

test('trong vòng chương trình: title = tên phiên bản, sản phẩm như /api/products + flash_price + flash, bỏ ngừng bán, sắp theo id', async () => {
  program1(40);
  clock = at(45);
  const r = (await get()).body;
  const flash = price => ({ sale_id: 1, flash_price: price, ends_at: isoAt(60) });
  assert.deepEqual(r, { server_now: isoAt(45), round: { kind: 'program', flash_sale_id: 1, title: 'Sale trưa', starts_at: isoAt(40),
    ends_at: isoAt(60), items: [item(0, 120000, flash(120000), { sale_price: null,
      variants: [{ id: 1, size: null, color: null, color_label: null, available: false }] }),
    item(5, 99000, flash(99000), ITEM5)] }, next_program: null });
  clock = at(40);
  assert.equal((await get()).body.round.kind, 'program', 'đúng mốc bắt đầu vòng');
  clock = at(60);
  const end = (await get()).body;
  assert.deepEqual([end.round.kind, end.round.starts_at, end.round.ends_at, end.round.items.map(i => i.flash_price)],
    ['default', isoAt(60), isoAt(120), Array(10).fill(null)], 'đúng mốc hết vòng -> khoảng nghỉ (nửa mở)');
});

test('khoảng nghỉ: vòng mặc định tới vòng kế tiếp; next_program; bản chờ đổi tên -> next_program lấy tên mới', async () => {
  program1(40);
  clock = at(70);
  const r = (await get()).body;
  assert.deepEqual([r.round.kind, r.round.flash_sale_id, r.round.title, r.round.starts_at, r.round.ends_at, r.next_program],
    ['default', null, null, isoAt(60), isoAt(120), { flash_sale_id: 1, name: 'Sale trưa', starts_at: isoAt(120) }]);
  assert.deepEqual(r.round.items.map(i => i.id), NEWEST);
  db.versions[0].valid_until = at(120);
  db.versions.push(ver(11, 1, 2, 120, { name: 'Tên mới', duration_min: 30 }));
  db.items.push({ version_id: 11, product_id: 5, flash_price: 90000 });
  const p = (await get()).body;
  assert.deepEqual([p.round.ends_at, p.next_program], [isoAt(120), { flash_sale_id: 1, name: 'Tên mới', starts_at: isoAt(120) }]);
  clock = at(125);
  const v2 = (await get()).body.round;
  assert.deepEqual([v2.kind, v2.title, v2.starts_at, v2.ends_at, v2.items.map(i => [i.id, i.flash_price])],
    ['program', 'Tên mới', isoAt(120), isoAt(150), [[5, 90000]]]);
});

test('stopping: vòng đang chạy giữ tới stopped_at; sau ngưng: vòng mặc định từ lúc ngưng tới giờ tròn, next_program null', async () => {
  program1(40, { valid_until: at(60) });
  clock = at(45);
  const s = (await get()).body;
  assert.deepEqual([s.round.kind, s.round.ends_at, s.round.items.length, s.next_program], ['program', isoAt(60), 2, null]);
  db.versions[0].valid_until = at(70);
  clock = at(80);
  const after = (await get()).body;
  assert.deepEqual([after.round.kind, after.round.starts_at, after.round.ends_at, after.next_program],
    ['default', isoAt(70), isoAt(120), null]);
  db.versions[0].valid_until = at(-30);
  db.versions[0].valid_from = at(-60);
  clock = at(25);
  assert.deepEqual((await get()).body.round.starts_at, isoAt(0), 'ngưng trước giờ tròn hiện tại -> bắt đầu ở giờ tròn');
  db.versions.push(ver(12, 2, 1, 50, { valid_until: at(50) }));
  assert.deepEqual([(await get()).body.next_program, (await get()).body.round.ends_at], [null, isoAt(60)], 'bản rỗng không phải vòng kế tiếp');
});

test('vòng chương trình có toàn sản phẩm ngừng bán -> vẫn vòng chương trình, items rỗng', async () => {
  db.versions.push(ver(10, 1, 1, 20, { name: 'Toàn hàng ngừng bán' }));
  db.items.push({ version_id: 10, product_id: 9, flash_price: 1 });
  const r = (await get()).body.round;
  assert.deepEqual([r.kind, r.title, r.items], ['program', 'Toàn hàng ngừng bán', []]);
  assert.equal(queries.length, 2, 'items rỗng -> không đọc biến thể');
});

test('SQL lỗi -> 500, không lộ chi tiết, vẫn no-store', async (t) => {
  t.mock.method(console, 'error', () => {});
  failSql = true;
  assert.deepEqual(await get(), { status: 500, cache: 'no-store', body: { status: 'error', message: 'Không tải được Flash Sale' } });
});
