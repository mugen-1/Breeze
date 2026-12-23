'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const V = require('../lib/voucher-admin');
const A = require('../lib/voucher-audit');

const XSS = '<img src=x onerror=alert(1)>';
const create = body => V.parseVoucherCreate(body).values;
const fails = (fn, field, code = 'VOUCHER_INVALID_INPUT', status = 400) => assert.throws(fn, e => {
  assert.ok(e instanceof V.VoucherAdminError, 'phải là VoucherAdminError: ' + e);
  assert.deepEqual([e.status, e.code, e.field], [status, code, field]);
  assert.ok(typeof e.message === 'string' && e.message.length > 0);
  return true;
});
const bad = (body, field) => fails(() => V.parseVoucherCreate(body), field);
const base = (over = {}) => ({ code: 'TEST10', label: 'Giảm 10%', percent_off: 10, ...over });
const current = (over = {}) => ({ id: 7, code: 'TEST10', label: 'Giảm 10%', percent_off: 10, max_discount: null, min_subtotal: 0,
  audience: 'all', min_items: null, max_items: null, usage_limit: null, per_customer_limit: null, is_default: false,
  is_active: true, ...over });
const update = (body, cur = current()) => V.parseVoucherUpdate(body, cur).updates;
const badUpdate = (body, field, code, cur = current()) => fails(() => V.parseVoucherUpdate(body, cur), field, code);

test('tạo: chỉ code + label + percent_off -> giá trị mặc định đúng; code bỏ khoảng trắng + chữ hoa; label trim', () => {
  assert.deepEqual(create({ code: ' test 10 ', label: '  Giảm 10%  ', percent_off: 10 }), { code: 'TEST10', label: 'Giảm 10%',
    percent_off: 10, max_discount: null, min_subtotal: 0, audience: 'all', min_items: null, max_items: null, usage_limit: null,
    per_customer_limit: null });
});

test('tạo: đủ trường hợp lệ; XSS trong label lưu nguyên văn', () => {
  assert.deepEqual(create(base({ label: XSS, max_discount: 50000, min_subtotal: 300000, audience: 'returning', min_items: 2,
    max_items: 5, usage_limit: 100, per_customer_limit: 1 })), { code: 'TEST10', label: XSS, percent_off: 10, max_discount: 50000,
    min_subtotal: 300000, audience: 'returning', min_items: 2, max_items: 5, usage_limit: 100, per_customer_limit: 1 });
});

test('tạo: bỏ qua is_default, is_active, created_by, id và trường lạ trong body', () => {
  const v = create(base({ is_default: true, is_active: false, created_by: 1, id: 99, foo: 'x' }));
  assert.deepEqual(Object.keys(v), [...V.FIELDS]);
});

test('code: 3–30 ký tự A-Z 0-9 sau khi bỏ khoảng trắng + chữ hoa; bắt buộc; phải là chuỗi', () => {
  for (const ok of ['abc', 'A'.repeat(30), '123', ' giam gia 5 ']) assert.equal(create(base({ code: ok })).code, ok.replace(/\s+/g, '').toUpperCase());
  for (const v of ['AB', 'A'.repeat(31), 'TEST-10', 'TEST_10', 'TEST.10', 'GIẢMGIÁ']) bad(base({ code: v }), 'code');
  for (const v of ['gıamgıa5', 'testß', 'ſale']) {
    assert.ok(/^[A-Z0-9]{3,30}$/.test(v.replace(/\s+/g, '').toUpperCase()), 'ca đối chứng: ' + v + ' viết hoa thì lọt regex');
    bad(base({ code: v }), 'code');
  }
  for (const v of ['', '   ', null, undefined, 12345, ['TEST10'], { code: 'TEST10' }]) bad(base({ code: v }), 'code');
});

test('label: 1–120 ký tự sau trim; bắt buộc; phải là chuỗi', () => {
  assert.equal(create(base({ label: 'x'.repeat(120) })).label.length, 120);
  assert.equal(create(base({ label: ' ' + 'x'.repeat(120) + ' ' })).label.length, 120, 'đếm sau trim');
  assert.equal(create(base({ label: 'A' })).label, 'A');
  bad(base({ label: 'x'.repeat(121) }), 'label');
  for (const v of ['', '   ', null, undefined, 5, true]) bad(base({ label: v }), 'label');
});

test('percent_off: số nguyên 1–50, bắt buộc; thập phân, âm, NaN, chuỗi số bị từ chối', () => {
  for (const ok of [1, 25, 50]) assert.equal(create(base({ percent_off: ok })).percent_off, ok);
  for (const v of [0, 51, -1, 1.5, NaN, Infinity, '15', '', null, undefined, true]) bad(base({ percent_off: v }), 'percent_off');
});

test('max_discount: null hoặc số nguyên 1–100000000', () => {
  for (const v of [null, undefined]) assert.equal(create(base({ max_discount: v })).max_discount, null);
  for (const ok of [1, 100000000]) assert.equal(create(base({ max_discount: ok })).max_discount, ok);
  for (const v of [0, 100000001, -5, 1000.5, NaN, '50000', '']) bad(base({ max_discount: v }), 'max_discount');
});

test('min_subtotal: số nguyên 0–1000000000, mặc định 0', () => {
  for (const v of [null, undefined]) assert.equal(create(base({ min_subtotal: v })).min_subtotal, 0);
  for (const ok of [0, 1, 1000000000]) assert.equal(create(base({ min_subtotal: ok })).min_subtotal, ok);
  for (const v of [-1, 1000000001, 0.5, NaN, '0']) bad(base({ min_subtotal: v }), 'min_subtotal');
});

test('audience: all | new | returning, mặc định all; giá trị khác bị từ chối', () => {
  for (const v of [null, undefined]) assert.equal(create(base({ audience: v })).audience, 'all');
  for (const ok of ['all', 'new', 'returning']) assert.equal(create(base({ audience: ok })).audience, ok);
  for (const v of ['ALL', 'vip', '', ' new', 1, ['all']]) bad(base({ audience: v }), 'audience');
});

test('min_items, max_items: null hoặc số nguyên 1–999; cả hai có giá trị thì min <= max (lỗi ở max_items)', () => {
  for (const f of ['min_items', 'max_items']) {
    assert.equal(create(base({ [f]: null }))[f], null);
    for (const ok of [1, 999]) assert.equal(create(base({ [f]: ok }))[f], ok);
    for (const v of [0, 1000, -1, 2.5, NaN, '3']) bad(base({ [f]: v }), f);
  }
  assert.deepEqual([create(base({ min_items: 3, max_items: 3 })).min_items, create(base({ min_items: 3, max_items: 3 })).max_items], [3, 3]);
  assert.equal(create(base({ min_items: 6 })).max_items, null);
  bad(base({ min_items: 6, max_items: 5 }), 'max_items');
});

test('usage_limit, per_customer_limit: null hoặc số nguyên 1–1000000', () => {
  for (const f of ['usage_limit', 'per_customer_limit']) {
    assert.equal(create(base({ [f]: null }))[f], null);
    for (const ok of [1, 1000000]) assert.equal(create(base({ [f]: ok }))[f], ok);
    for (const v of [0, 1000001, -1, 1.1, NaN, '10']) bad(base({ [f]: v }), f);
  }
});

test('body không phải object -> 400 không có field', () => {
  for (const body of ['x', 5, [], true]) bad(body, undefined);
  bad(undefined, 'code');
  bad(null, 'code');
});

test('sửa: chỉ cập nhật trường có trong body; trường nullable gửi null -> null', () => {
  assert.deepEqual(update({ label: ' Mới ', usage_limit: 50 }), { label: 'Mới', usage_limit: 50 });
  assert.deepEqual(update({ max_discount: null, min_items: null }, current({ max_discount: 1000, min_items: 2 })),
    { max_discount: null, min_items: null });
  assert.deepEqual(update({ audience: 'new', min_subtotal: 0 }), { audience: 'new', min_subtotal: 0 });
});

test('sửa: trường bắt buộc gửi null / rỗng -> 400 (không thành NULL hay mặc định)', () => {
  for (const [body, field] of [[{ label: null }, 'label'], [{ label: '  ' }, 'label'], [{ percent_off: null }, 'percent_off'],
    [{ min_subtotal: null }, 'min_subtotal'], [{ audience: null }, 'audience'], [{ percent_off: 51 }, 'percent_off'],
    [{ usage_limit: 0 }, 'usage_limit'], [{ per_customer_limit: '1' }, 'per_customer_limit']]) badUpdate(body, field);
});

test('sửa: code trùng mã hiện tại (sau chuẩn hoá) được chấp nhận; khác -> VOUCHER_CODE_IMMUTABLE; sai định dạng -> lỗi code', () => {
  assert.deepEqual(update({ code: ' test 10 ', label: 'A' }), { label: 'A' });
  badUpdate({ code: 'TEST11', label: 'A' }, 'code', 'VOUCHER_CODE_IMMUTABLE');
  badUpdate({ code: 'TEST11' }, 'code', 'VOUCHER_CODE_IMMUTABLE');
  badUpdate({ code: 'T-1' }, 'code');
  badUpdate({ code: null }, 'code');
});

test('sửa: không có trường hợp lệ nào -> 400 VOUCHER_INVALID_INPUT', () => {
  for (const body of [{}, { code: 'TEST10' }, { is_active: false, is_default: true, created_by: 1, id: 3 }, { foo: 1 }, undefined]) {
    fails(() => V.parseVoucherUpdate(body, current()), undefined);
  }
  assert.equal(V.hasUpdateFields({}), false);
  assert.equal(V.hasUpdateFields({ is_active: true, id: 1 }), false);
  assert.equal(V.hasUpdateFields({ code: 'X' }), true);
  assert.equal(V.hasUpdateFields({ max_items: null }), true);
  assert.throws(() => V.hasUpdateFields('x'), V.VoucherAdminError);
});

test('mã mặc định: sửa được mọi trường như mã thường; chỉ code không đổi được', () => {
  const def = current({ code: 'GIAMGIA5', label: 'Giảm 5% tổng đơn', percent_off: 5, audience: 'returning', max_items: 5, is_default: true });
  const all = { label: 'Giảm 6%', percent_off: 6, max_discount: 50000, min_subtotal: 1000, audience: 'all', min_items: 2, max_items: 9,
    usage_limit: 100, per_customer_limit: 1 };
  assert.deepEqual(update(all, def), all);
  assert.deepEqual(update({ code: 'giamgia5', max_items: null }, def), { max_items: null });
  assert.deepEqual(update({ label: 'A', is_active: false, is_default: false }, def), { label: 'A' }, 'is_default / is_active bị bỏ qua');
  badUpdate({ code: 'GIAMGIA6', label: 'A' }, 'code', 'VOUCHER_CODE_IMMUTABLE', def);
  badUpdate({ min_items: 6 }, 'max_items', 'VOUCHER_INVALID_INPUT', def);
});

test('sửa: min_items <= max_items kiểm sau khi gộp với giá trị hiện tại', () => {
  badUpdate({ max_items: 5 }, 'max_items', 'VOUCHER_INVALID_INPUT', current({ min_items: 6 }));
  badUpdate({ min_items: 6 }, 'max_items', 'VOUCHER_INVALID_INPUT', current({ max_items: 5 }));
  badUpdate({ min_items: 8, max_items: 7 }, 'max_items');
  assert.deepEqual(update({ max_items: 6 }, current({ min_items: 6 })), { max_items: 6 });
  assert.deepEqual(update({ min_items: null }, current({ min_items: 9, max_items: 5 })), { min_items: null });
  assert.deepEqual(update({ min_items: 9, max_items: null }, current({ max_items: 5 })), { min_items: 9, max_items: null });
});

test('parseStatusInput: is_active phải là boolean thật', () => {
  assert.equal(V.parseStatusInput({ is_active: false }), false);
  assert.equal(V.parseStatusInput({ is_active: true }), true);
  for (const body of [{}, { is_active: 0 }, { is_active: 'false' }, { is_active: null }, undefined]) {
    fails(() => V.parseStatusInput(body), 'is_active');
  }
});

test('parseId: số nguyên dương trong giới hạn INT', () => {
  assert.equal(V.parseId('1'), 1);
  assert.equal(V.parseId('2147483647'), 2147483647);
  for (const v of ['0', '-1', 'abc', '1.5', '01', '2147483648', '', undefined, 5]) fails(() => V.parseId(v), 'id');
});

test('parseListQuery: mặc định page 1, limit 20, status all; giới hạn limit 50; q trim, tối đa 100 ký tự', () => {
  assert.deepEqual(V.parseListQuery({}), { page: 1, limit: 20, status: 'all', q: null });
  assert.deepEqual(V.parseListQuery(undefined), { page: 1, limit: 20, status: 'all', q: null });
  assert.deepEqual(V.parseListQuery({ page: '3', limit: '50', status: 'inactive', q: '  giam  ' }),
    { page: 3, limit: 50, status: 'inactive', q: 'giam' });
  assert.deepEqual(V.parseListQuery({ q: '   ', page: '', limit: '' }), { page: 1, limit: 20, status: 'all', q: null });
  for (const [query, field] of [[{ limit: '51' }, 'limit'], [{ limit: '0' }, 'limit'], [{ page: '0' }, 'page'], [{ page: 'x' }, 'page'],
    [{ status: 'deleted' }, 'status'], [{ status: ['all', 'active'] }, 'status'], [{ q: 'x'.repeat(101) }, 'q']]) {
    fails(() => V.parseListQuery(query), field);
  }
});

test('searchPatterns: mẫu mô tả giữ nguyên; mẫu mã bỏ khoảng trắng + chữ hoa; % _ [ được thoát', () => {
  assert.equal(V.searchPatterns(null), null);
  assert.deepEqual(V.searchPatterns('giam gia'), { text: '%giam gia%', code: '%GIAMGIA%' });
  assert.deepEqual(V.searchPatterns('5%_[a]'), { text: '%5[%][_][[]a]%', code: '%5[%][_][[]A]%' });
});

test('toVoucherDto: đủ cột, boolean, ISO, used_count, created_by_name; used_in_orders chỉ ở chi tiết', () => {
  const row = { ...current({ id: 3, max_discount: 20000, is_default: 1, is_active: 0 }), created_by: null,
    created_at: new Date(Date.UTC(2026, 0, 2)), updated_at: null, used_count: 4, created_by_name: null, used_in_orders: 6 };
  const dto = V.toVoucherDto(row);
  assert.deepEqual(dto, { id: 3, code: 'TEST10', label: 'Giảm 10%', percent_off: 10, max_discount: 20000, min_subtotal: 0,
    audience: 'all', min_items: null, max_items: null, usage_limit: null, per_customer_limit: null, is_default: true, is_active: false,
    created_by: null, created_at: '2026-01-02T00:00:00.000Z', updated_at: null, used_count: 4, created_by_name: null });
  assert.deepEqual(V.toVoucherDto(row, { detail: true }), { ...dto, used_in_orders: 6 });
  assert.equal(V.toVoucherDto({ ...row, used_in_orders: undefined }, { detail: true }).used_in_orders, 0);
  assert.equal(V.toVoucherDto({ ...row, used_count: undefined, created_by: 5, created_by_name: 'NV A' }).used_count, 0);
});

test('voucher-audit: voucherColumns 12 cột nghiệp vụ (boolean thật), rowSnapshot thêm id, statusChange chỉ is_active', () => {
  const row = { ...current({ id: 9, is_default: 0, is_active: 1 }), created_by: 2, created_at: new Date(), updated_at: null };
  assert.deepEqual(A.voucherColumns(row), { code: 'TEST10', label: 'Giảm 10%', percent_off: 10, max_discount: null, min_subtotal: 0,
    audience: 'all', min_items: null, max_items: null, usage_limit: null, per_customer_limit: null, is_default: false, is_active: true });
  assert.deepEqual(Object.keys(A.rowSnapshot(row)), ['id', ...A.VOUCHER_COLUMNS]);
  assert.equal(A.rowSnapshot(row).id, 9);
  assert.deepEqual(A.createdSnapshot(row, 12), { ...A.rowSnapshot(row), notified_customers: 12 });
  assert.deepEqual(A.statusChange(1, false), { before: { is_active: true }, after: { is_active: false } });
});

test('audience: nhận all, new, returning và 3 nhóm khách; vip, LOYAL, rỗng bị từ chối, thông báo liệt kê đủ 6 giá trị', () => {
  const { SEGMENTS } = require('../lib/customer-segments');
  assert.deepEqual([...V.AUDIENCES], ['all', 'new', 'returning', ...SEGMENTS]);
  assert.ok(Object.isFrozen(V.AUDIENCES));
  for (const ok of V.AUDIENCES) {
    assert.equal(create(base({ audience: ok })).audience, ok);
    assert.equal(update({ audience: ok }).audience, ok);
  }
  for (const v of ['vip', 'LOYAL', '', 'Walkin', ' loyal', 'occasional ']) {
    bad(base({ audience: v }), 'audience');
    badUpdate({ audience: v }, 'audience');
  }
  assert.throws(() => V.parseVoucherCreate(base({ audience: 'vip' })),
    e => e.message === 'Đối tượng áp dụng phải là all, new, returning, walkin, occasional hoặc loyal');
});
