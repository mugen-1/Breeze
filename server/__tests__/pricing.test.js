'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { REGULAR_PRICE, EFFECTIVE_PRICE, flashApply } = require('../lib/pricing');

const OLD_CASE = '(CASE WHEN p.sale_price IS NOT NULL THEN p.sale_price ELSE p.price END)';
const flat = s => s.replace(/\s+/g, ' ').trim();
const ROUTES = ['products', 'cart', 'vouchers', 'orders'];
const routeSrc = name => fs.readFileSync(path.join(__dirname, '..', 'routes', name + '.js'), 'utf8');

test('REGULAR_PRICE là nguyên chuỗi CASE cũ; EFFECTIVE_PRICE bọc nó trong COALESCE với giá flash', () => {
  assert.equal(REGULAR_PRICE, OLD_CASE);
  assert.equal(EFFECTIVE_PRICE, 'COALESCE(fl.flash_price, ' + OLD_CASE + ')');
  assert.match(EFFECTIVE_PRICE, /CASE WHEN p.sale_price IS NOT NULL THEN p.sale_price ELSE p.price END/);
});

const round = t => 'DATEADD(SECOND, CAST(DATEDIFF_BIG(SECOND, v.valid_from, ' + t +
  ') / ((v.duration_min + 60) * 60) * ((v.duration_min + 60) * 60) AS INT), v.valid_from)';
const expected = (t, nowApply, alias = 'p') => flat(`OUTER APPLY (SELECT TOP (1) fi.flash_price, v.flash_sale_id,
  v.id AS flash_version_id, r.round_at AS flash_round_at, DATEADD(MINUTE, v.duration_min, r.round_at) AS flash_ends_at
  FROM dbo.flash_sale_versions v${nowApply} CROSS APPLY (SELECT ${round(t)} AS round_at) r
  JOIN dbo.flash_sale_items fi ON fi.version_id = v.id AND fi.product_id = ${alias}.id
  WHERE v.valid_from <= ${t} AND (v.valid_until IS NULL OR ${t} < v.valid_until)
  AND ${t} < DATEADD(MINUTE, v.duration_min, r.round_at) ORDER BY v.valid_from DESC) fl`);

test('flashApply() mặc định: lấy SYSUTCDATETIME() MỘT lần qua CROSS APPLY, mọi phép so dùng n.t', () => {
  assert.equal(flat(flashApply()), expected('n.t', ' CROSS APPLY (SELECT SYSUTCDATETIME() AS t) n'));
  assert.equal(flashApply(), flashApply('SYSUTCDATETIME()', 'p'));
  assert.equal((flashApply().match(/SYSUTCDATETIME\(\)/g) || []).length, 1);
  assert.equal((flat(flashApply()).match(/\bn\.t\b/g) || []).length, 4);
});

test('flashApply: công thức vòng theo giây (DATEDIFF_BIG SECOND, DATEADD SECOND + CAST INT), không dùng MILLISECOND', () => {
  for (const s of [flat(flashApply()), flat(flashApply('@now'))]) {
    assert.match(s, /DATEDIFF_BIG\(SECOND, v\.valid_from, /);
    assert.match(s, /DATEADD\(SECOND, CAST\(/);
    assert.match(s, / AS INT\), v\.valid_from\) AS round_at\) r/);
    assert.match(s, /\/ \(\(v\.duration_min \+ 60\) \* 60\) \* \(\(v\.duration_min \+ 60\) \* 60\)/);
    assert.doesNotMatch(s, /MILLISECOND/);
    assert.doesNotMatch(s, /DATEDIFF\(/);
  }
});

test('flashApply: đầu ra giữ tên fl.flash_price / flash_sale_id / flash_ends_at, thêm flash_version_id / flash_round_at', () => {
  const s = flat(flashApply());
  assert.match(s, /^OUTER APPLY \(SELECT TOP \(1\) fi\.flash_price, v\.flash_sale_id, v\.id AS flash_version_id, r\.round_at AS flash_round_at, DATEADD\(MINUTE, v\.duration_min, r\.round_at\) AS flash_ends_at FROM/);
  assert.match(s, /\) fl$/);
  for (const old of ['dbo.flash_sales ', 'cancelled_at', 'starts_at', 'fi.flash_sale_id', 'fs.']) {
    assert.ok(!s.includes(old), old);
  }
});

test('flashApply: phiên bản có hiệu lực [valid_from, valid_until), vòng chương trình khi now < round_at + duration_min', () => {
  const s = flat(flashApply('@now'));
  assert.match(s, /WHERE v\.valid_from <= @now AND \(v\.valid_until IS NULL OR @now < v\.valid_until\) AND @now < DATEADD\(MINUTE, v\.duration_min, r\.round_at\) ORDER BY v\.valid_from DESC\) fl$/);
  assert.match(s, /JOIN dbo\.flash_sale_items fi ON fi\.version_id = v\.id AND fi\.product_id = p\.id/);
});

test('flashApply(@now, alias): dùng thẳng tham số và alias, không còn SYSUTCDATETIME() / CROSS APPLY lấy giờ', () => {
  assert.equal(flat(flashApply('@now', 'prod')), expected('@now', '', 'prod'));
  const s = flat(flashApply('@now'));
  assert.doesNotMatch(s, /SYSUTCDATETIME/);
  assert.doesNotMatch(s, /\bn\.t\b/);
  assert.match(flat(flashApply('@now_1')), /v\.valid_from <= @now_1 AND \(v\.valid_until IS NULL OR @now_1 < v\.valid_until\)/);
  assert.match(flat(flashApply('@_t')), /DATEDIFF_BIG\(SECOND, v\.valid_from, @_t\)/);
});

test('flashApply từ chối nowExpr ngoài whitelist (chống chèn SQL)', () => {
  const bad = ['SYSUTCDATETIME(); DROP TABLE dbo.users', 'SYSUTCDATETIME()--', 'sysutcdatetime()', ' SYSUTCDATETIME()',
    'GETDATE()', '@1x', '@', '@now;', '@now --', '@now OR 1=1', '@@SPID', 'now', '', ' ', '@ now', "@now'", '@nów',
    null, 5, {}, ['@now']];
  for (const v of bad) assert.throws(() => flashApply(v), /nowExpr không hợp lệ/, String(v));
});

test('flashApply từ chối alias không phải tên định danh', () => {
  for (const a of ['', 'p.id', 'p;', 'p --', '1p', 'p q', '[p]', null, 3]) {
    assert.throws(() => flashApply('SYSUTCDATETIME()', a), /alias không hợp lệ/, String(a));
  }
});

test('4 route dùng pricing.js: không còn chuỗi CASE giá viết tay trong routes/', () => {
  const dir = path.join(__dirname, '..', 'routes');
  for (const f of fs.readdirSync(dir).filter(n => n.endsWith('.js'))) {
    const src = fs.readFileSync(path.join(dir, f), 'utf8');
    assert.doesNotMatch(src, /CASE\s+WHEN\s+p\.sale_price/i, f);
    assert.doesNotMatch(src, /const EFFECTIVE_PRICE\s*=/, f);
  }
  for (const name of ['products', 'cart']) {
    const src = routeSrc(name);
    assert.match(src, /const \{ EFFECTIVE_PRICE, flashApply \} = require\('\.\.\/lib\/pricing'\);/, name);
    assert.match(src, /\$\{EFFECTIVE_PRICE\}/, name);
  }
  const orders = routeSrc('orders');
  assert.match(orders, /const \{ PRICE_COLS, PRICE_FROM, priceLines, resolveHold \} = require\('\.\.\/lib\/cart-pricing'\);/);
  assert.doesNotMatch(orders, /require\('\.\.\/lib\/pricing'\)/);
  const vouchers = routeSrc('vouchers');
  assert.match(vouchers, /const \{ priceCart \} = require\('\.\.\/lib\/cart-pricing'\);/);
  assert.doesNotMatch(vouchers, /require\('\.\.\/lib\/pricing'\)/);
  assert.match(fs.readFileSync(path.join(__dirname, '..', 'lib', 'cart-pricing.js'), 'utf8'),
    /const \{ EFFECTIVE_PRICE, flashApply \} = require\('\.\/pricing'\);/);
});

test('mỗi câu dùng giá có flashApply() ngay sau dbo.products p (orders giữ UPDLOCK, HOLDLOCK)', () => {
  const after = (src, marker) => {
    const at = src.indexOf(marker);
    assert.ok(at >= 0, marker);
    return src.slice(at + marker.length).trimStart();
  };
  assert.match(after(routeSrc('products'), 'FROM dbo.products p\n'), /^\$\{flashApply\(\)\}\s+JOIN dbo\.categories c/);
  assert.match(after(routeSrc('cart'), 'JOIN dbo.products p ON p.id = ci.product_id\n'), /^\$\{flashApply\(\)\}\s+JOIN dbo\.product_variants v/);
  const cartPricing = fs.readFileSync(path.join(__dirname, '..', 'lib', 'cart-pricing.js'), 'utf8');
  assert.match(after(cartPricing, 'JOIN dbo.products p ON p.id = ci.product_id\n'), /^\$\{PRICE_FROM\}\s+WHERE ci\.user_id = @uid/);
  const orders = routeSrc('orders');
  assert.match(after(orders, '${PRICE_COLS}\n'), /^FROM dbo\.products p WITH \(UPDLOCK, HOLDLOCK\)\s+\$\{PRICE_FROM\}\s+WHERE p\.id = @pid/);
  assert.equal((orders.match(/\$\{PRICE_FROM\}/g) || []).length, 1, 'orders: đúng 1 chỗ chèn PRICE_FROM');
  const expectedCount = { products: 2, cart: 1, vouchers: 0, orders: 0 };
  for (const name of ROUTES) {
    assert.equal((routeSrc(name).match(/\$\{flashApply\(\)\}/g) || []).length, expectedCount[name], name + ': số chỗ chèn');
  }
  assert.match(routeSrc('products'), /SELECT \$\{SELECT_COLS\}\s+FROM dbo\.products p \$\{flashApply\(\)\}\s+JOIN dbo\.categories c ON c\.id = p\.category_id\s+WHERE p\.id = @id AND p\.is_active = 1;/);
});

test('products: lọc min/max + sắp xếp theo giá áp dụng; onsale vẫn lọc theo p.sale_price', () => {
  const src = routeSrc('products');
  assert.match(src, /where \+= ` AND \$\{EFFECTIVE_PRICE\} >= @minv`;/);
  assert.match(src, /where \+= ` AND \$\{EFFECTIVE_PRICE\} <= @maxv`;/);
  assert.match(src, /SELECT \$\{SELECT_COLS\}, \$\{EFFECTIVE_PRICE\} AS effective_price/);
  assert.match(src, /price_asc: 'effective_price ASC, p\.id ASC'/);
  assert.match(src, /saleFilter = 'p\.sale_price IS NOT NULL'/);
  assert.match(src, /saleFilter = 'p\.sale_price IS NULL'/);
});
