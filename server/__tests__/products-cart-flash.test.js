'use strict';

const { test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');
const realSql = require('mssql');

const ENDS = new Date('2026-12-10T01:00:00.000Z');
let running, queries;
const rs = recordset => ({ recordset, recordsets: [recordset], rowsAffected: [recordset.length] });
const PRODUCT = { id: 5, slug: 'ao', is_active: true, size_configured: 0, color_configured: 0, category_slug: 'sale', name_vi: 'Áo',
  name_en: 'Shirt', price: 200000, sale_price: 150000, stock: 4, images: '["img/a.jpg"]', description_vi: 'mô tả', description_en: 'desc' };
const flCols = () => (running ? { flash_sale_id: 7, flash_price: 99000, flash_ends_at: ENDS }
  : { flash_sale_id: null, flash_price: null, flash_ends_at: null });
const FL_SELECT = 'fl.flash_sale_id, fl.flash_price, fl.flash_ends_at';
const assertFlashApply = q => assert.match(q, /OUTER APPLY \(SELECT TOP \(1\) fi\.flash_price, v\.flash_sale_id, v\.id AS flash_version_id, r\.round_at AS flash_round_at, DATEADD\(MINUTE, v\.duration_min, r\.round_at\) AS flash_ends_at FROM dbo\.flash_sale_versions v CROSS APPLY \(SELECT SYSUTCDATETIME\(\) AS t\) n CROSS APPLY \(SELECT DATEADD\(SECOND, CAST\(DATEDIFF_BIG\(SECOND, v\.valid_from, n\.t\) \/ \(\(v\.duration_min \+ 60\) \* 60\) \* \(\(v\.duration_min \+ 60\) \* 60\) AS INT\), v\.valid_from\) AS round_at\) r JOIN dbo\.flash_sale_items fi ON fi\.version_id = v\.id AND fi\.product_id = p\.id WHERE v\.valid_from <= n\.t AND \(v\.valid_until IS NULL OR n\.t < v\.valid_until\) AND n\.t < DATEADD\(MINUTE, v\.duration_min, r\.round_at\) ORDER BY v\.valid_from DESC\) fl/);

class Request {
  constructor() { this.p = {}; }
  input(name, type, value) { this.p[name] = value; return this; }
  async query(raw) {
    const q = raw.replace(/\s+/g, ' ').trim();
    queries.push(q);
    if (q.startsWith('SELECT p.id, p.slug, p.is_active,')) {
      assertFlashApply(q);
      assert.ok(q.includes(FL_SELECT), 'SELECT phải có 3 cột fl');
      return rs([{ ...PRODUCT, ...flCols(), effective_price: running ? 99000 : 150000 }]);
    }
    if (q.startsWith('SELECT v.id, v.product_id, v.size, v.color, v.stock, v.is_base')) {
      return rs([{ id: 50, product_id: 5, size: null, color: null, stock: 4, is_base: true, is_active: true, color_active: null, color_label: null }]);
    }
    if (q.startsWith('SELECT c.id, c.product_id, c.color_key')) return rs([]);
    if (q.startsWith('SELECT ci.product_id, ci.variant_id, ci.quantity,')) {
      assertFlashApply(q);
      assert.ok(q.includes(FL_SELECT), 'SELECT giỏ phải có 3 cột fl');
      return rs([{ product_id: 5, variant_id: 50, quantity: 2, name_vi: 'Áo', name_en: 'Shirt', images: '["img/a.jpg"]', stock: 4,
        size: null, color: null, is_base: true, color_label: null, color_active: null, color_image: null, slug: 'ao', is_active: true,
        variant_active: true, category_slug: 'sale', size_configured: 0, color_configured: 0, price: 200000, sale_price: 150000,
        unit_price: running ? 99000 : 150000, ...flCols() }]);
    }
    throw new Error('Unexpected SQL: ' + q);
  }
}
require.cache[require.resolve('../db')] = { exports: { sql: realSql, getPool: async () => ({ request: () => new Request() }) } };
require.cache[require.resolve('../middleware/auth')] = { exports: {
  verifyFirebaseToken: (req, res, next) => { req.user = { id: 1, role: 'customer' }; next(); },
} };
const app = express();
app.use(express.json());
app.use('/api/products', require('../routes/products'));
app.use('/api/cart', require('../routes/cart'));
let server, base;
before(async () => {
  server = app.listen(0, '127.0.0.1');
  await new Promise(resolve => server.once('listening', resolve));
  base = 'http://127.0.0.1:' + server.address().port + '/api';
});
after(async () => { await new Promise(resolve => server.close(resolve)); });
beforeEach(() => { running = false; queries = []; });
const get = async path => (await fetch(base + path)).json();
const FLASH = { sale_id: 7, flash_price: 99000, ends_at: ENDS.toISOString() };

test('/api/products (danh sách): có đợt chạy -> flash có giá trị; không có -> flash null; sale_price giữ nguyên', async () => {
  running = true;
  const [p] = await get('/products?onsale=1&min=1&max=100000&sort=price_asc');
  assert.deepEqual([p.flash, p.sale_price, p.price], [FLASH, 150000, 200000]);
  assert.ok(!('effective_price' in p), 'không lộ effective_price');
  assert.match(queries[0], /AND COALESCE\(fl\.flash_price, \(CASE WHEN p\.sale_price IS NOT NULL THEN p\.sale_price ELSE p\.price END\)\) >= @minv/);
  assert.match(queries[0], /ORDER BY effective_price ASC, p\.id ASC;$/);
  assert.match(queries[0], /AND p\.sale_price IS NOT NULL/);
  running = false;
  const [q] = await get('/products?onsale=1');
  assert.deepEqual([q.flash, q.sale_price], [null, 150000]);
});

test('/api/products/:id: câu chi tiết có flashApply; flash theo trạng thái đợt; các trường cũ giữ nguyên', async () => {
  running = true;
  const p = await get('/products/5');
  assert.deepEqual(p, { id: 5, category_slug: 'sale', name_vi: 'Áo', name_en: 'Shirt', price: 200000, sale_price: 150000, stock: 4,
    available: true, size_configured: false, color_configured: false, colors: [],
    variants: [{ id: 50, size: null, color: null, color_label: null, available: true }], images: ['img/a.jpg'],
    description_vi: 'mô tả', description_en: 'desc', flash: FLASH });
  assert.match(queries[0], /WHERE p\.id = @id AND p\.is_active = 1;$/);
  running = false;
  assert.equal((await get('/products/5')).flash, null);
});

test('/api/cart: có đợt chạy -> flash có giá trị và unit_price = flash_price; không có -> flash null, giá thường', async () => {
  running = true;
  const c = await get('/cart');
  assert.deepEqual([c.items[0].flash, c.items[0].unit_price, c.items[0].line_total, c.total], [FLASH, 99000, 198000, 198000]);
  assert.equal(c.items[0].unit_price, c.items[0].flash.flash_price);
  running = false;
  const d = await get('/cart');
  assert.deepEqual([d.items[0].flash, d.items[0].unit_price, d.total], [null, 150000, 300000]);
});
