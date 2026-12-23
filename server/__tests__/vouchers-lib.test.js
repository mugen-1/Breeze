'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { sql } = require('../db');
const V = require('../lib/vouchers');

const voucher = (over = {}) => ({
  id: 1, code: 'TEST10', label: 'Thử', percentOff: 10, maxDiscount: null, minSubtotal: 0, audience: 'all',
  minItems: null, maxItems: null, usageLimit: null, perCustomerLimit: null, isDefault: false, isActive: true, ...over,
});

const DEFAULTS = {
  GIAMGIALANDAU: voucher({ id: 1, code: 'GIAMGIALANDAU', label: 'Ưu đãi khách hàng mới', percentOff: 15, audience: 'new', isDefault: true }),
  GIAMGIA5: voucher({ id: 2, code: 'GIAMGIA5', label: 'Giảm 5% tổng đơn', percentOff: 5, audience: 'returning', maxItems: 5, isDefault: true }),
  GIAMGIA10: voucher({ id: 3, code: 'GIAMGIA10', label: 'Giảm 10% tổng đơn', percentOff: 10, audience: 'returning', minItems: 6, isDefault: true }),
};

function fakeSource(recordset = []) {
  const calls = [];
  const source = {
    calls,
    request() {
      const call = { inputs: {}, text: null };
      calls.push(call);
      const req = {
        input(name, type, value) { call.inputs[name] = { type, value }; return req; },
        async query(text) { call.text = text.replace(/\s+/g, ' ').trim(); return { recordset }; },
      };
      return req;
    },
  };
  return source;
}

const ROW = {
  id: 2, code: 'GIAMGIA5', label: 'Giảm 5% tổng đơn', percent_off: 5, max_discount: null, min_subtotal: 0,
  audience: 'returning', min_items: null, max_items: 5, usage_limit: null, per_customer_limit: null,
  is_default: true, is_active: true,
};

test('normalizeCode bỏ mọi khoảng trắng, in hoa, null/undefined thành chuỗi rỗng', () => {
  assert.equal(V.normalizeCode('  giam gia5 '), 'GIAMGIA5');
  assert.equal(V.normalizeCode('a\tb\nc'), 'ABC');
  assert.equal(V.normalizeCode(null), '');
  assert.equal(V.normalizeCode(undefined), '');
  assert.equal(V.normalizeCode(''), '');
  assert.equal(V.normalizeCode(5), '5');
});

test('isValidCodeFormat chỉ nhận 3–30 ký tự A-Z, 0-9', () => {
  assert.equal(V.isValidCodeFormat('AB'), false);
  assert.equal(V.isValidCodeFormat('ABC'), true);
  assert.equal(V.isValidCodeFormat('A'.repeat(30)), true);
  assert.equal(V.isValidCodeFormat('A'.repeat(31)), false);
  assert.equal(V.isValidCodeFormat('GIAMGIA5'), true);
  assert.equal(V.isValidCodeFormat('123'), true);
  for (const bad of ['giamgia5', 'GiamGia5', 'GIAM GIA5', 'GIAMGIA5 ', ' GIAMGIA5', 'GIẢMGIA5', 'ÀBC', 'ĐBC', 'GIAM-GIA', 'GIAM_GIA', '', null, undefined, 123]) {
    assert.equal(V.isValidCodeFormat(bad), false, String(bad));
  }
});

test('fromRow đổi dòng DB sang object: số là Number, NULL giữ null, bit thành boolean', () => {
  assert.deepEqual(V.fromRow(ROW), {
    id: 2, code: 'GIAMGIA5', label: 'Giảm 5% tổng đơn', percentOff: 5, maxDiscount: null, minSubtotal: 0,
    audience: 'returning', minItems: null, maxItems: 5, usageLimit: null, perCustomerLimit: null, isDefault: true, isActive: true,
  });
  const full = V.fromRow({ ...ROW, id: '7', percent_off: '20', max_discount: '50000', min_subtotal: '300000', min_items: '2',
    max_items: '9', usage_limit: '100', per_customer_limit: '1', is_default: 0, is_active: false });
  assert.deepEqual(full, {
    id: 7, code: 'GIAMGIA5', label: 'Giảm 5% tổng đơn', percentOff: 20, maxDiscount: 50000, minSubtotal: 300000,
    audience: 'returning', minItems: 2, maxItems: 9, usageLimit: 100, perCustomerLimit: 1, isDefault: false, isActive: false,
  });
  assert.equal(V.fromRow({ ...ROW, is_active: 1 }).isActive, true);
  assert.equal(V.fromRow(undefined), null);
});

test('needsCustomerHistory theo audience, needsUsage khi có giới hạn lượt', () => {
  assert.equal(V.needsCustomerHistory(voucher({ audience: 'new' })), true);
  assert.equal(V.needsCustomerHistory(voucher({ audience: 'returning' })), true);
  assert.equal(V.needsCustomerHistory(voucher({ audience: 'all' })), false);
  assert.equal(V.needsCustomerHistory(null), false);
  assert.equal(V.needsUsage(voucher()), false);
  assert.equal(V.needsUsage(voucher({ usageLimit: 10 })), true);
  assert.equal(V.needsUsage(voucher({ perCustomerLimit: 1 })), true);
  assert.equal(V.needsUsage(null), false);
});

test('calcDiscount làm tròn theo Math.round', () => {
  assert.equal(V.calcDiscount(voucher({ percentOff: 5 }), 333333), 16667);
  assert.equal(V.calcDiscount(voucher({ percentOff: 15 }), 199999), 30000);
  assert.equal(V.calcDiscount(voucher({ percentOff: 10 }), 333333), 33333);
  assert.equal(V.calcDiscount(voucher({ percentOff: 5 }), 10), 1);
  assert.equal(V.calcDiscount(voucher({ percentOff: 15 }), 333333.4), 50000);
});

test('calcDiscount bị chặn bởi maxDiscount', () => {
  assert.equal(V.calcDiscount(voucher({ percentOff: 50, maxDiscount: 20000 }), 1000000), 20000);
  assert.equal(V.calcDiscount(voucher({ percentOff: 10, maxDiscount: 20000 }), 100000), 10000);
  assert.equal(V.calcDiscount(voucher({ percentOff: 10, maxDiscount: 20000 }), 200000), 20000);
});

test('calcDiscount không vượt tổng tiền hàng; subtotal 0, âm, không phải số hoặc không có voucher thì 0', () => {
  assert.equal(V.calcDiscount(voucher({ percentOff: 200 }), 50000), 50000);
  assert.equal(V.calcDiscount(voucher({ percentOff: 50 }), 1), 1);
  assert.equal(V.calcDiscount(voucher(), 0), 0);
  assert.equal(V.calcDiscount(voucher(), -5000), 0);
  assert.equal(V.calcDiscount(voucher(), 'abc'), 0);
  assert.equal(V.calcDiscount(null, 100000), 0);
});

test('checkEligibility: mỗi lý do từ chối một trường hợp', () => {
  const ctx = (over = {}) => ({ subtotal: 500000, itemCount: 3, isFirstTime: false, usedTotal: 0, usedByUser: 0, ...over });
  assert.deepEqual(V.checkEligibility(null, ctx()), { ok: false, reason: 'NOT_FOUND' });
  assert.deepEqual(V.checkEligibility(voucher({ isActive: false }), ctx()), { ok: false, reason: 'INACTIVE' });
  assert.deepEqual(V.checkEligibility(voucher(), ctx({ subtotal: 0 })), { ok: false, reason: 'EMPTY_CART' });
  assert.deepEqual(V.checkEligibility(voucher(), ctx({ itemCount: 0 })), { ok: false, reason: 'EMPTY_CART' });
  assert.deepEqual(V.checkEligibility(voucher({ audience: 'new' }), ctx()), { ok: false, reason: 'NOT_FIRST_ORDER' });
  assert.deepEqual(V.checkEligibility(voucher({ audience: 'returning' }), ctx({ isFirstTime: true })), { ok: false, reason: 'RETURNING_ONLY' });
  assert.deepEqual(V.checkEligibility(voucher({ minItems: 4 }), ctx()), { ok: false, reason: 'TOO_FEW_ITEMS', limit: 4 });
  assert.deepEqual(V.checkEligibility(voucher({ maxItems: 2 }), ctx()), { ok: false, reason: 'TOO_MANY_ITEMS', limit: 2 });
  assert.deepEqual(V.checkEligibility(voucher({ minSubtotal: 800000 }), ctx()),
    { ok: false, reason: 'MIN_SUBTOTAL', limit: 800000, missing: 300000 });
  assert.deepEqual(V.checkEligibility(voucher({ usageLimit: 10 }), ctx({ usedTotal: 10 })), { ok: false, reason: 'USAGE_LIMIT' });
  assert.deepEqual(V.checkEligibility(voucher({ perCustomerLimit: 1 }), ctx({ usedByUser: 1 })),
    { ok: false, reason: 'CUSTOMER_LIMIT', limit: 1 });
  assert.deepEqual(V.checkEligibility(voucher(), ctx()), { ok: true });
});

test('checkEligibility: đúng ở biên, khách mới dùng mã cho khách mới, ctx thiếu số lượt coi là 0', () => {
  const ctx = (over = {}) => ({ subtotal: 500000, itemCount: 3, isFirstTime: false, ...over });
  assert.deepEqual(V.checkEligibility(voucher({ audience: 'new' }), ctx({ isFirstTime: true })), { ok: true });
  assert.deepEqual(V.checkEligibility(voucher({ minItems: 3, maxItems: 3 }), ctx()), { ok: true });
  assert.deepEqual(V.checkEligibility(voucher({ minSubtotal: 500000 }), ctx()), { ok: true });
  assert.deepEqual(V.checkEligibility(voucher({ usageLimit: 10, perCustomerLimit: 2 }), ctx({ usedTotal: 9, usedByUser: 1 })), { ok: true });
  assert.deepEqual(V.checkEligibility(voucher({ usageLimit: 1, perCustomerLimit: 1 }), ctx()), { ok: true });
  assert.deepEqual(V.checkEligibility(voucher(), undefined), { ok: false, reason: 'EMPTY_CART' });
});

test('checkEligibility: vi phạm nhiều điều kiện thì trả lý do đứng trước theo thứ tự ưu tiên', () => {
  const all = voucher({ isActive: false, audience: 'new', minItems: 10, maxItems: 1, minSubtotal: 9000000, usageLimit: 1, perCustomerLimit: 1 });
  const bad = { subtotal: 0, itemCount: 0, isFirstTime: false, usedTotal: 5, usedByUser: 5 };
  const chain = [
    [all, bad, 'INACTIVE'],
    [{ ...all, isActive: true }, bad, 'EMPTY_CART'],
    [{ ...all, isActive: true }, { ...bad, subtotal: 100000, itemCount: 5 }, 'NOT_FIRST_ORDER'],
    [{ ...all, isActive: true, audience: 'returning' }, { ...bad, subtotal: 100000, itemCount: 5, isFirstTime: true }, 'RETURNING_ONLY'],
    [{ ...all, isActive: true, audience: 'all' }, { ...bad, subtotal: 100000, itemCount: 5 }, 'TOO_FEW_ITEMS'],
    [{ ...all, isActive: true, audience: 'all', minItems: null }, { ...bad, subtotal: 100000, itemCount: 5 }, 'TOO_MANY_ITEMS'],
    [{ ...all, isActive: true, audience: 'all', minItems: null, maxItems: null }, { ...bad, subtotal: 100000, itemCount: 5 }, 'MIN_SUBTOTAL'],
    [{ ...all, isActive: true, audience: 'all', minItems: null, maxItems: null, minSubtotal: 0 }, { ...bad, subtotal: 100000, itemCount: 5 }, 'USAGE_LIMIT'],
    [{ ...all, isActive: true, audience: 'all', minItems: null, maxItems: null, minSubtotal: 0, usageLimit: null }, { ...bad, subtotal: 100000, itemCount: 5 }, 'CUSTOMER_LIMIT'],
  ];
  for (const [v, c, reason] of chain) assert.equal(V.checkEligibility(v, c).reason, reason, reason);
});

test('3 mã mặc định cho kết quả và số tiền giảm giống hệt bản cũ', () => {
  const cases = [
    ['GIAMGIALANDAU', true, 333333, 1, { ok: true }, 50000],
    ['GIAMGIALANDAU', true, 333333, 5, { ok: true }, 50000],
    ['GIAMGIALANDAU', true, 333333, 6, { ok: true }, 50000],
    ['GIAMGIALANDAU', true, 199999, 1, { ok: true }, 30000],
    ['GIAMGIALANDAU', true, 0, 0, { ok: false, reason: 'EMPTY_CART' }],
    ['GIAMGIALANDAU', false, 333333, 1, { ok: false, reason: 'NOT_FIRST_ORDER' }],
    ['GIAMGIALANDAU', false, 333333, 5, { ok: false, reason: 'NOT_FIRST_ORDER' }],
    ['GIAMGIALANDAU', false, 333333, 6, { ok: false, reason: 'NOT_FIRST_ORDER' }],
    ['GIAMGIALANDAU', false, 0, 0, { ok: false, reason: 'EMPTY_CART' }],
    ['GIAMGIA5', true, 333333, 1, { ok: false, reason: 'RETURNING_ONLY' }],
    ['GIAMGIA5', true, 333333, 5, { ok: false, reason: 'RETURNING_ONLY' }],
    ['GIAMGIA5', true, 333333, 6, { ok: false, reason: 'RETURNING_ONLY' }],
    ['GIAMGIA5', true, 0, 0, { ok: false, reason: 'EMPTY_CART' }],
    ['GIAMGIA5', false, 333333, 1, { ok: true }, 16667],
    ['GIAMGIA5', false, 333333, 5, { ok: true }, 16667],
    ['GIAMGIA5', false, 199999, 1, { ok: true }, 10000],
    ['GIAMGIA5', false, 333333, 6, { ok: false, reason: 'TOO_MANY_ITEMS', limit: 5 }],
    ['GIAMGIA5', false, 0, 0, { ok: false, reason: 'EMPTY_CART' }],
    ['GIAMGIA10', true, 333333, 1, { ok: false, reason: 'RETURNING_ONLY' }],
    ['GIAMGIA10', true, 333333, 5, { ok: false, reason: 'RETURNING_ONLY' }],
    ['GIAMGIA10', true, 333333, 6, { ok: false, reason: 'RETURNING_ONLY' }],
    ['GIAMGIA10', true, 0, 0, { ok: false, reason: 'EMPTY_CART' }],
    ['GIAMGIA10', false, 333333, 1, { ok: false, reason: 'TOO_FEW_ITEMS', limit: 6 }],
    ['GIAMGIA10', false, 333333, 5, { ok: false, reason: 'TOO_FEW_ITEMS', limit: 6 }],
    ['GIAMGIA10', false, 199999, 1, { ok: false, reason: 'TOO_FEW_ITEMS', limit: 6 }],
    ['GIAMGIA10', false, 333333, 6, { ok: true }, 33333],
    ['GIAMGIA10', false, 0, 0, { ok: false, reason: 'EMPTY_CART' }],
  ];
  for (const [code, isFirstTime, subtotal, itemCount, expected, discount] of cases) {
    const v = DEFAULTS[code];
    const name = `${code} ${isFirstTime ? 'khách mới' : 'khách cũ'} ${itemCount} sp ${subtotal}`;
    assert.deepEqual(V.checkEligibility(v, { subtotal, itemCount, isFirstTime }), expected, name);
    if (expected.ok) assert.equal(V.calcDiscount(v, subtotal), discount, name);
  }
  for (const v of Object.values(DEFAULTS)) {
    assert.equal(V.needsCustomerHistory(v), true, v.code);
    assert.equal(V.needsUsage(v), false, v.code);
  }
});

test('findByCode chuẩn hoá mã, truyền @code kiểu VarChar(30), không khoá khi lock = false', async () => {
  const src = fakeSource([ROW]);
  const v = await V.findByCode(src, ' giam gia5 ');
  assert.deepEqual(v, V.fromRow(ROW));
  assert.equal(src.calls.length, 1);
  const { inputs, text } = src.calls[0];
  assert.equal(inputs.code.value, 'GIAMGIA5');
  assert.equal(inputs.code.type.type, sql.VarChar);
  assert.equal(inputs.code.type.length, 30);
  assert.match(text, /FROM dbo\.vouchers WHERE code = @code;$/);
  assert.doesNotMatch(text, /UPDLOCK|HOLDLOCK/);
  assert.doesNotMatch(text, /is_active\s*=/);
});

test('findByCode với lock = true đọc WITH (UPDLOCK, HOLDLOCK)', async () => {
  const src = fakeSource([ROW]);
  await V.findByCode(src, 'GIAMGIA5', { lock: true });
  assert.match(src.calls[0].text, /FROM dbo\.vouchers WITH \(UPDLOCK, HOLDLOCK\) WHERE code = @code;$/);
});

test('findByCode trả voucher đã tắt (không lọc is_active) và null khi không có dòng', async () => {
  const off = await V.findByCode(fakeSource([{ ...ROW, is_active: false }]), 'GIAMGIA5');
  assert.equal(off.isActive, false);
  assert.equal(await V.findByCode(fakeSource([]), 'KHONGCO'), null);
});

test('findByCode mã sai định dạng trả null và không query', async () => {
  for (const raw of ['ab', '', null, undefined, 'GIẢM5', 'GIAM-5', 'A'.repeat(31)]) {
    const src = fakeSource([ROW]);
    assert.equal(await V.findByCode(src, raw), null, String(raw));
    assert.equal(src.calls.length, 0, String(raw));
  }
});

test('listActive chỉ lấy is_active = 1, sắp is_default DESC, percent_off DESC, id', async () => {
  const src = fakeSource([ROW, { ...ROW, id: 3, code: 'GIAMGIA10', percent_off: 10 }]);
  const list = await V.listActive(src);
  assert.deepEqual(list.map(v => v.code), ['GIAMGIA5', 'GIAMGIA10']);
  assert.match(src.calls[0].text, /FROM dbo\.vouchers WHERE is_active = 1 ORDER BY is_default DESC, percent_off DESC, id;$/);
});

test("usageCounts đếm đơn không huỷ trong 1 câu query, trả total và byUser", async () => {
  const src = fakeSource([{ total: 7, byUser: 2 }]);
  assert.deepEqual(await V.usageCounts(src, 3, 42), { total: 7, byUser: 2 });
  assert.equal(src.calls.length, 1);
  const { inputs, text } = src.calls[0];
  assert.deepEqual([inputs.id.value, inputs.uid.value], [3, 42]);
  assert.equal(inputs.id.type, sql.Int);
  assert.equal(inputs.uid.type, sql.Int);
  assert.match(text, /FROM dbo\.orders WHERE voucher_id = @id AND status <> 'cancelled';$/);
  assert.match(text, /COUNT\(\*\) AS total/);
  assert.match(text, /user_id = @uid/);
});

test('usageCounts với userId null thì byUser = 0', async () => {
  const src = fakeSource([{ total: 4, byUser: 4 }]);
  assert.deepEqual(await V.usageCounts(src, 3, null), { total: 4, byUser: 0 });
  assert.equal(src.calls[0].inputs.uid.value, null);
  assert.deepEqual(await V.usageCounts(fakeSource([]), 3, undefined), { total: 0, byUser: 0 });
});

test('usageCountsByVoucher đếm nhiều mã trong 1 câu query, mã không có đơn thì 0', async () => {
  const src = fakeSource([{ voucher_id: 3, total: 7, byUser: 2 }]);
  const counts = await V.usageCountsByVoucher(src, [3, 9], 42);
  assert.deepEqual([...counts], [[3, { total: 7, byUser: 2 }], [9, { total: 0, byUser: 0 }]]);
  assert.equal(src.calls.length, 1);
  const { inputs, text } = src.calls[0];
  assert.deepEqual([inputs.ids.value, inputs.uid.value, inputs.uid.type], ['[3,9]', 42, sql.Int]);
  assert.match(text, /status <> 'cancelled' GROUP BY voucher_id;$/);
  assert.match(text, /user_id = @uid/);
});

test('usageCountsByVoucher không có mã nào thì không query', async () => {
  const src = fakeSource([]);
  assert.equal((await V.usageCountsByVoucher(src, [], 42)).size, 0);
  assert.equal(src.calls.length, 0);
});

test("isFirstTimeCustomer giữ tiêu chí cũ: không có đơn nào khác 'cancelled'", async () => {
  const none = fakeSource([{ c: 0 }]);
  assert.equal(await V.isFirstTimeCustomer(42, none), true);
  assert.equal(none.calls[0].inputs.uid.value, 42);
  assert.equal(none.calls[0].inputs.uid.type, sql.Int);
  assert.equal(none.calls[0].text, "SELECT COUNT(*) AS c FROM dbo.orders WHERE user_id = @uid AND status <> 'cancelled';");
  assert.equal(await V.isFirstTimeCustomer(42, fakeSource([{ c: 2 }])), false);
  const nobody = fakeSource([{ c: 0 }]);
  assert.equal(await V.isFirstTimeCustomer(null, nobody), false);
  assert.equal(nobody.calls.length, 0);
});

test('nguồn là transaction cũng tạo request qua source.request()', async () => {
  const tx = fakeSource([ROW]);
  tx.begin = async () => {};
  await V.findByCode(tx, 'GIAMGIA5', { lock: true });
  await V.usageCounts(tx, 2, 1);
  await V.isFirstTimeCustomer(1, tx);
  assert.equal(tx.calls.length, 3);
});

test('needsSegment: true chỉ với 3 nhóm khách', () => {
  for (const audience of ['walkin', 'occasional', 'loyal']) assert.equal(V.needsSegment(voucher({ audience })), true, audience);
  for (const audience of ['all', 'new', 'returning', 'LOYAL', '', undefined]) assert.equal(V.needsSegment(voucher({ audience })), false, String(audience));
  assert.equal(V.needsSegment(null), false);
  assert.equal(V.needsCustomerHistory(voucher({ audience: 'loyal' })), false);
});

test('checkEligibility theo nhóm: 3 nhóm khách x 3 loại voucher nhóm, chỉ đúng nhóm được dùng', () => {
  const ctx = { subtotal: 500000, itemCount: 3, isFirstTime: false };
  const segments = ['walkin', 'occasional', 'loyal'];
  for (const audience of segments) {
    for (const segment of segments) {
      const expected = audience === segment ? { ok: true } : { ok: false, reason: 'NOT_ELIGIBLE' };
      assert.deepEqual(V.checkEligibility(voucher({ audience }), { ...ctx, segment }), expected, `${audience} / ${segment}`);
    }
  }
});

test('checkEligibility theo nhóm: thiếu hoặc sai segment bị từ chối, kể cả khách mới', () => {
  const ctx = { subtotal: 500000, itemCount: 3 };
  for (const audience of ['walkin', 'occasional', 'loyal']) {
    for (const segment of [undefined, null, '', 'LOYAL', 'all', 3]) {
      assert.deepEqual(V.checkEligibility(voucher({ audience }), { ...ctx, segment }), { ok: false, reason: 'NOT_ELIGIBLE' },
        `${audience} / ${String(segment)}`);
    }
    assert.deepEqual(V.checkEligibility(voucher({ audience }), { ...ctx, isFirstTime: true }), { ok: false, reason: 'NOT_ELIGIBLE' });
    assert.deepEqual(V.checkEligibility(voucher({ audience }), undefined), { ok: false, reason: 'EMPTY_CART' });
  }
});

test('checkEligibility theo nhóm: kiểm nhóm trước số sản phẩm, sau giỏ trống và trạng thái', () => {
  const ctx = { subtotal: 500000, itemCount: 3, segment: 'walkin' };
  const v = over => voucher({ audience: 'loyal', ...over });
  assert.deepEqual(V.checkEligibility(v({ minItems: 9 }), ctx), { ok: false, reason: 'NOT_ELIGIBLE' });
  assert.deepEqual(V.checkEligibility(v({ maxItems: 1 }), ctx), { ok: false, reason: 'NOT_ELIGIBLE' });
  assert.deepEqual(V.checkEligibility(v({ minSubtotal: 900000 }), ctx), { ok: false, reason: 'NOT_ELIGIBLE' });
  assert.deepEqual(V.checkEligibility(v({ usageLimit: 1 }), { ...ctx, usedTotal: 1 }), { ok: false, reason: 'NOT_ELIGIBLE' });
  assert.deepEqual(V.checkEligibility(v({ isActive: false }), ctx), { ok: false, reason: 'INACTIVE' });
  assert.deepEqual(V.checkEligibility(v(), { ...ctx, itemCount: 0 }), { ok: false, reason: 'EMPTY_CART' });
  const own = { ...ctx, segment: 'loyal' };
  assert.deepEqual(V.checkEligibility(v({ minItems: 9 }), own), { ok: false, reason: 'TOO_FEW_ITEMS', limit: 9 });
  assert.deepEqual(V.checkEligibility(v({ usageLimit: 1 }), { ...own, usedTotal: 1 }), { ok: false, reason: 'USAGE_LIMIT' });
});

test('checkEligibility: all / new / returning không đổi dù có segment', () => {
  const base = { subtotal: 500000, itemCount: 3 };
  for (const segment of [undefined, 'walkin', 'occasional', 'loyal']) {
    for (const isFirstTime of [true, false]) {
      const ctx = { ...base, isFirstTime, segment };
      const name = `${String(segment)} / ${isFirstTime}`;
      assert.deepEqual(V.checkEligibility(voucher({ audience: 'all' }), ctx), { ok: true }, 'all ' + name);
      assert.deepEqual(V.checkEligibility(voucher({ audience: 'new' }), ctx),
        isFirstTime ? { ok: true } : { ok: false, reason: 'NOT_FIRST_ORDER' }, 'new ' + name);
      assert.deepEqual(V.checkEligibility(voucher({ audience: 'returning' }), ctx),
        isFirstTime ? { ok: false, reason: 'RETURNING_ONLY' } : { ok: true }, 'returning ' + name);
      assert.deepEqual(V.checkEligibility(DEFAULTS.GIAMGIALANDAU, ctx),
        isFirstTime ? { ok: true } : { ok: false, reason: 'NOT_FIRST_ORDER' }, 'GIAMGIALANDAU ' + name);
    }
  }
});
