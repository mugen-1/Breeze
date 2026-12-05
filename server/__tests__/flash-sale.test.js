'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const fl = require('../lib/flash-sale');

const D = iso => new Date(iso);
const NOW = D('2026-12-10T00:00:00.000Z');
const MIN = 60 * 1000;
const plus = (base, ms) => new Date(base.getTime() + ms);
const isoPlus = (base, ms) => plus(base, ms).toISOString();

function throwsFs(fn, expected) {
  let err = null;
  try { fn(); } catch (e) { err = e; }
  assert.ok(err instanceof fl.FlashSaleError, 'phải ném FlashSaleError, nhận: ' + (err && err.message));
  for (const [k, v] of Object.entries(expected)) assert.deepEqual(err[k], v, k);
  return err;
}
const START = '2026-12-10T07:30';
const body = (over = {}) => ({ name: 'Black Friday', starts_at: START, duration_min: 30,
  items: [{ product_id: 5, flash_price: 99000 }], ...over });
const UNLOCKED = { startLocked: false }, LOCKED = { startLocked: true };
const lockedBody = (over = {}) => { const b = body(over); delete b.starts_at; return b; };

test('hằng số xuất ra đúng giá trị, khớp CHECK của migration 030', () => {
  assert.equal(fl.NAME_MAX, 120);
  assert.equal(fl.ITEMS_MIN, 1);
  assert.equal(fl.ITEMS_MAX, 10);
  assert.equal(fl.DURATION_MIN_MINUTES, 15);
  assert.equal(fl.DURATION_MAX_MINUTES, 60);
  assert.equal(fl.BREAK_MINUTES, 60);
  assert.equal(fl.START_WINDOW_MS, 60 * MIN);
  assert.equal(fl.NEXT_PROGRAM_WINDOW_MS, 60 * MIN);
  assert.equal(fl.VN_OFFSET_MS, 7 * 3600 * 1000);
  const sqlText = fs.readFileSync(path.join(__dirname, '..', 'db', 'migrations', '030_flash_sales.sql'), 'utf8');
  assert.match(sqlText, new RegExp(`duration_min BETWEEN ${fl.DURATION_MIN_MINUTES} AND ${fl.DURATION_MAX_MINUTES}`));
  assert.match(sqlText, new RegExp(`name\\s+NVARCHAR\\(${fl.NAME_MAX}\\)`));
});

test('lib thuần: không require db, không đọc đồng hồ của Node, không có chú thích', () => {
  const raw = fs.readFileSync(path.join(__dirname, '..', 'lib', 'flash-sale.js'), 'utf8');
  assert.doesNotMatch(raw, /require\(/);
  assert.doesNotMatch(raw, /Date\.now\(/);
  assert.doesNotMatch(raw, /new Date\(\s*\)/);
  assert.doesNotMatch(raw, /^\s*\/\/|\/\*/m);
});

test('module chỉ xuất đúng danh sách hàm của mô hình vòng lặp', () => {
  for (const gone of ['overlaps', 'canEdit', 'canCancel', 'canEnd', 'DURATION_MIN_MS', 'DURATION_MAX_MS']) {
    assert.equal(fl[gone], undefined, gone);
  }
  for (const fn of ['parseTime', 'utcToVnInput', 'parseCreate', 'parseUpdate', 'checkProducts', 'parseListQuery',
    'parseId', 'roundAt', 'nextProgramStart', 'nextProgram', 'nextRoundStarts', 'stopEffectiveAt', 'editPlan', 'statusOf']) {
    assert.equal(typeof fl[fn], 'function', fn);
  }
});

test('giờ VN (datetime-local) -> UTC: trừ 7 giờ, có hoặc không có giây', () => {
  assert.equal(fl.parseTime('2026-12-10T09:00', 'starts_at').toISOString(), '2026-12-10T02:00:00.000Z');
  assert.equal(fl.parseTime('2026-12-10T09:00:30', 'starts_at').toISOString(), '2026-12-10T02:00:30.000Z');
  assert.equal(fl.parseTime('2026-12-10T05:30', 'x').toISOString(), '2026-12-09T22:30:00.000Z');
  assert.equal(fl.parseTime('2027-01-01T00:00', 'x').toISOString(), '2026-12-31T17:00:00.000Z');
  assert.equal(fl.parseTime('2028-02-29T12:00', 'x').toISOString(), '2028-02-29T05:00:00.000Z');
});

test('ISO có Z và có offset -> đúng thời điểm; mili-giây 1–3 chữ số', () => {
  assert.equal(fl.parseTime('2026-12-10T02:00:00Z', 'x').toISOString(), '2026-12-10T02:00:00.000Z');
  assert.equal(fl.parseTime('2026-12-10T02:00Z', 'x').toISOString(), '2026-12-10T02:00:00.000Z');
  assert.equal(fl.parseTime('2026-12-10T09:00:00+07:00', 'x').toISOString(), '2026-12-10T02:00:00.000Z');
  assert.equal(fl.parseTime('2026-12-09T21:00:00-05:00', 'x').toISOString(), '2026-12-10T02:00:00.000Z');
  assert.equal(fl.parseTime('2026-12-10T02:00:00.5Z', 'x').toISOString(), '2026-12-10T02:00:00.500Z');
  assert.equal(fl.parseTime('2026-12-10T02:00:00.123Z', 'x').toISOString(), '2026-12-10T02:00:00.123Z');
  assert.equal(fl.parseTime('2026-12-10T16:00:00+14:00', 'x').toISOString(), '2026-12-10T02:00:00.000Z');
  assert.equal(fl.parseTime('2026-12-09T14:00:00-12:00', 'x').toISOString(), '2026-12-10T02:00:00.000Z');
});

test('ngày / giờ không tồn tại, chuỗi rác, kiểu khác -> 400 FLASH_SALE_INVALID_TIME kèm field', () => {
  const bads = ['2026-02-31T10:00', '2027-02-29T10:00', '2026-04-31T10:00', '2026-13-01T10:00', '2026-00-10T10:00',
    '2026-12-00T10:00', '2026-12-10T24:00', '2026-12-10T23:60', '2026-12-10T10:00:60', '', ' ', 'abc',
    '2026-12-10', '2026-12-10 09:00', '2026-12-10T9:00', '2026-12-10T09:00.000',
    '2026-12-10T09:00:00.1234Z', '2026-12-10T02:00:00.Z', '2026-12-10T02:00:00+0700', '2026-12-10T02:00:00+07',
    '2026-12-10T02:00:00+14:30', '2026-12-10T02:00:00+15:00', '2026-12-10T02:00:00+07:60', '1999-12-31T23:00',
    '10000-01-01T00:00', '2026-12-10T09:00 ', ' 2026-12-10T09:00', '２０２６-12-10T09:00'];
  for (const raw of bads) {
    throwsFs(() => fl.parseTime(raw, 'starts_at'),
      { status: 400, code: 'FLASH_SALE_INVALID_TIME', field: 'starts_at' });
  }
  for (const raw of [undefined, null, 1765332000000, new Date('2026-12-10T02:00:00Z'), {}, []]) {
    throwsFs(() => fl.parseTime(raw, 'starts_at'), { status: 400, code: 'FLASH_SALE_INVALID_TIME', field: 'starts_at' });
  }
});

test('utcToVnInput: UTC -> "YYYY-MM-DDTHH:mm" giờ VN, đi vòng được với parseTime', () => {
  assert.equal(fl.utcToVnInput(D('2026-12-10T02:00:00Z')), '2026-12-10T09:00');
  assert.equal(fl.utcToVnInput(D('2026-12-31T17:00:00Z')), '2027-01-01T00:00');
  assert.equal(fl.utcToVnInput(D('2026-12-09T22:30:59.999Z')), '2026-12-10T05:30');
  for (const s of ['2026-12-10T09:00', '2027-01-01T00:00', '2028-02-29T23:59']) {
    assert.equal(fl.utcToVnInput(fl.parseTime(s, 'x')), s);
  }
  assert.throws(() => fl.utcToVnInput('2026-12-10T02:00:00Z'), TypeError);
  assert.throws(() => fl.utcToVnInput(new Date('rác')), TypeError);
});

test('tạo: kết quả đúng 4 khoá; giờ VN form -> UTC; bỏ qua trường lạ (ends_at, status…)', () => {
  const r = fl.parseCreate({ ...body(), ends_at: '2026-12-10T09:00', status: 'active', extra: 1 }, NOW);
  assert.deepEqual(Object.keys(r).sort(), ['durationMin', 'items', 'name', 'startsAt']);
  assert.deepEqual([r.name, r.startsAt.toISOString(), r.durationMin], ['Black Friday', '2026-12-10T00:30:00.000Z', 30]);
});

test('tên: trim; rỗng / chỉ khoảng trắng / không phải chuỗi -> FLASH_SALE_INVALID_NAME', () => {
  assert.equal(fl.parseCreate(body({ name: '  Sale 12.12  ' }), NOW).name, 'Sale 12.12');
  for (const name of ['', '   ', '\t\n', ' 　', undefined, null, 123, ['x'], { a: 1 }]) {
    throwsFs(() => fl.parseCreate(body({ name }), NOW), { status: 400, code: 'FLASH_SALE_INVALID_NAME', field: 'name' });
    throwsFs(() => fl.parseUpdate(body({ name }), NOW, UNLOCKED), { code: 'FLASH_SALE_INVALID_NAME', field: 'name' });
  }
});

test('tên: 120 ký tự tiếng Việt có dấu đạt, 121 bị chặn; dạng tổ hợp (NFD) đếm sau khi NFC', () => {
  const vi120 = 'Đợt giảm giá ưu đãi '.repeat(6);
  assert.equal(vi120.length, 120);
  assert.equal(fl.parseCreate(body({ name: vi120 }), NOW).name, vi120.trim());
  const full120 = 'Ữ'.repeat(120);
  assert.equal(fl.parseCreate(body({ name: full120 }), NOW).name, full120);
  throwsFs(() => fl.parseCreate(body({ name: 'Ữ'.repeat(121) }), NOW), { code: 'FLASH_SALE_INVALID_NAME', field: 'name' });
  const nfd = full120.normalize('NFD');
  assert.equal(nfd.length, 360);
  assert.equal(fl.parseCreate(body({ name: nfd }), NOW).name, full120);
  assert.equal(fl.parseCreate(body({ name: '  ' + full120 + '  ' }), NOW).name, full120);
});

test('tên: đếm đơn vị UTF-16 như NVARCHAR(120) — 60 emoji đạt, 61 emoji (122 đơn vị) bị chặn', () => {
  assert.equal(fl.parseCreate(body({ name: '🔥'.repeat(60) }), NOW).name.length, 120);
  throwsFs(() => fl.parseCreate(body({ name: '🔥'.repeat(61) }), NOW), { code: 'FLASH_SALE_INVALID_NAME' });
});

test('tên chứa HTML / script được lưu nguyên văn (thoát ký tự là việc của giao diện)', () => {
  const xss = '<img src=x onerror=alert(1)> "Sale" & <script>alert(1)</script>';
  assert.equal(fl.parseCreate(body({ name: xss }), NOW).name, xss);
  assert.equal(fl.parseUpdate(lockedBody({ name: xss }), NOW, LOCKED).name, xss);
});

test('giờ bắt đầu S: S = now bị chặn, now + 1 phút đạt, đúng now + 60 phút đạt, now + 61 phút bị chặn', () => {
  throwsFs(() => fl.parseCreate(body({ starts_at: NOW.toISOString() }), NOW),
    { status: 400, code: 'FLASH_SALE_START_NOT_FUTURE', field: 'starts_at' });
  throwsFs(() => fl.parseCreate(body({ starts_at: isoPlus(NOW, -MIN) }), NOW), { code: 'FLASH_SALE_START_NOT_FUTURE' });
  assert.equal(fl.parseCreate(body({ starts_at: isoPlus(NOW, MIN) }), NOW).startsAt.getTime(), NOW.getTime() + MIN);
  assert.equal(fl.parseCreate(body({ starts_at: isoPlus(NOW, 60 * MIN) }), NOW).startsAt.getTime(), NOW.getTime() + 60 * MIN);
  throwsFs(() => fl.parseCreate(body({ starts_at: isoPlus(NOW, 61 * MIN) }), NOW),
    { status: 400, code: 'FLASH_SALE_START_TOO_FAR', field: 'starts_at' });
  assert.equal(fl.parseCreate(body({ starts_at: '2026-12-10T08:00' }), NOW).startsAt.toISOString(), '2026-12-10T01:00:00.000Z');
  throwsFs(() => fl.parseCreate(body({ starts_at: '2026-12-10T08:01' }), NOW), { code: 'FLASH_SALE_START_TOO_FAR' });
});

test('giờ bắt đầu S: now lẻ mili-giây — S = now + 60 phút + 1 ms bị chặn, S = now + 1 ms đạt, S = now − 1 ms bị chặn', () => {
  const now = D('2026-12-09T23:59:59.999Z');
  throwsFs(() => fl.parseCreate(body({ starts_at: '2026-12-10T01:00:00Z' }), now), { code: 'FLASH_SALE_START_TOO_FAR' });
  assert.equal(fl.parseCreate(body({ starts_at: '2026-12-10T00:59:00Z' }), now).startsAt.toISOString(), '2026-12-10T00:59:00.000Z');
  assert.equal(fl.parseCreate(body({ starts_at: '2026-12-10T00:00:00Z' }), now).startsAt.toISOString(), '2026-12-10T00:00:00.000Z');
  const now2 = D('2026-12-10T00:00:00.001Z');
  throwsFs(() => fl.parseCreate(body({ starts_at: '2026-12-10T00:00:00Z' }), now2), { code: 'FLASH_SALE_START_NOT_FUTURE' });
  assert.equal(fl.parseCreate(body({ starts_at: '2026-12-10T01:00:00Z' }), now2).startsAt.toISOString(), '2026-12-10T01:00:00.000Z');
});

test('giờ bắt đầu S phải tròn phút: lẻ giây / lẻ mili-giây -> FLASH_SALE_START_NOT_WHOLE_MINUTE', () => {
  for (const s of ['2026-12-10T07:30:30', '2026-12-10T00:30:00.001Z', '2026-12-10T00:30:59.999Z', '2026-12-10T00:30:01Z']) {
    throwsFs(() => fl.parseCreate(body({ starts_at: s }), NOW),
      { status: 400, code: 'FLASH_SALE_START_NOT_WHOLE_MINUTE', field: 'starts_at' });
  }
  assert.equal(fl.parseCreate(body({ starts_at: '2026-12-10T07:30:00' }), NOW).startsAt.toISOString(), '2026-12-10T00:30:00.000Z');
  assert.equal(fl.parseCreate(body({ starts_at: '2026-12-10T00:30:00.000Z' }), NOW).startsAt.toISOString(), '2026-12-10T00:30:00.000Z');
});

test('thời lượng D: 15 và 60 đạt; 14, 61, 0, số lẻ, chuỗi, NULL, thiếu -> FLASH_SALE_INVALID_DURATION field duration_min', () => {
  assert.equal(fl.parseCreate(body({ duration_min: 15 }), NOW).durationMin, 15);
  assert.equal(fl.parseCreate(body({ duration_min: 60 }), NOW).durationMin, 60);
  assert.equal(fl.parseCreate(body({ duration_min: 45.0 }), NOW).durationMin, 45);
  for (const d of [14, 61, 0, -0, -15, 30.5, '30', null, undefined, NaN, Infinity, [30], { v: 30 }]) {
    throwsFs(() => fl.parseCreate(body({ duration_min: d }), NOW),
      { status: 400, code: 'FLASH_SALE_INVALID_DURATION', field: 'duration_min' });
    throwsFs(() => fl.parseUpdate(lockedBody({ duration_min: d }), NOW, LOCKED), { code: 'FLASH_SALE_INVALID_DURATION' });
  }
});

test('thứ tự lỗi cấp ô: name -> starts_at -> duration_min -> items', () => {
  const all = { name: '', starts_at: 'x', duration_min: 5, items: [] };
  throwsFs(() => fl.parseCreate(all, NOW), { code: 'FLASH_SALE_INVALID_NAME' });
  throwsFs(() => fl.parseCreate({ ...all, name: 'A' }, NOW), { code: 'FLASH_SALE_INVALID_TIME', field: 'starts_at' });
  throwsFs(() => fl.parseCreate({ ...all, name: 'A', starts_at: '2026-12-10T00:30:30Z' }, NOW), { code: 'FLASH_SALE_START_NOT_WHOLE_MINUTE' });
  throwsFs(() => fl.parseCreate({ ...all, name: 'A', starts_at: isoPlus(NOW, -MIN) }, NOW), { code: 'FLASH_SALE_START_NOT_FUTURE' });
  throwsFs(() => fl.parseCreate({ ...all, name: 'A', starts_at: isoPlus(NOW, 2 * 60 * MIN) }, NOW), { code: 'FLASH_SALE_START_TOO_FAR' });
  throwsFs(() => fl.parseCreate({ ...all, name: 'A', starts_at: START }, NOW), { code: 'FLASH_SALE_INVALID_DURATION' });
  throwsFs(() => fl.parseCreate({ ...all, name: 'A', starts_at: START, duration_min: 15 }, NOW),
    { code: 'FLASH_SALE_INVALID_ITEMS', field: 'items', items: undefined });
});

test('body không phải object -> báo lỗi tên trước (không ném lỗi lạ); now sai kiểu là lỗi lập trình', () => {
  for (const b of [undefined, null, 'x', 5, []]) {
    throwsFs(() => fl.parseCreate(b, NOW), { code: 'FLASH_SALE_INVALID_NAME' });
    throwsFs(() => fl.parseUpdate(b, NOW, UNLOCKED), { code: 'FLASH_SALE_INVALID_NAME' });
  }
  assert.throws(() => fl.parseCreate(body(), '2026-12-10T00:00:00Z'), TypeError);
  assert.throws(() => fl.parseCreate(body(), undefined), TypeError);
  assert.throws(() => fl.parseUpdate(body(), undefined, UNLOCKED), TypeError);
});

test('sửa: starts_at tuỳ chọn — không gửi -> startsAt null (giữ S cũ), dù khoá hay chưa', () => {
  const b = lockedBody();
  for (const opt of [LOCKED, UNLOCKED]) {
    const r = fl.parseUpdate(b, NOW, opt);
    assert.deepEqual(Object.keys(r).sort(), ['durationMin', 'items', 'name', 'startsAt']);
    assert.equal(r.startsAt, null);
    assert.equal(fl.parseUpdate({ ...b, starts_at: undefined }, NOW, opt).startsAt, null);
  }
});

test('sửa khi đã chạy lần đầu (startLocked): gửi starts_at -> 400 FLASH_SALE_START_LOCKED, kể cả giá trị hợp lệ / null', () => {
  for (const s of [START, isoPlus(NOW, MIN), 'rác', null, '']) {
    throwsFs(() => fl.parseUpdate(body({ starts_at: s }), NOW, LOCKED),
      { status: 400, code: 'FLASH_SALE_START_LOCKED', field: 'starts_at' });
  }
  throwsFs(() => fl.parseUpdate(body({ name: '', starts_at: START }), NOW, LOCKED), { code: 'FLASH_SALE_INVALID_NAME' });
});

test('sửa trước lần chạy đầu: starts_at gửi lên kiểm đúng luật S như khi tạo (tính theo now lúc sửa)', () => {
  assert.equal(fl.parseUpdate(body(), NOW, UNLOCKED).startsAt.toISOString(), '2026-12-10T00:30:00.000Z');
  assert.equal(fl.parseUpdate(body({ starts_at: isoPlus(NOW, 60 * MIN) }), NOW, UNLOCKED).startsAt.getTime(), NOW.getTime() + 60 * MIN);
  throwsFs(() => fl.parseUpdate(body({ starts_at: NOW.toISOString() }), NOW, UNLOCKED), { code: 'FLASH_SALE_START_NOT_FUTURE' });
  throwsFs(() => fl.parseUpdate(body({ starts_at: isoPlus(NOW, 61 * MIN) }), NOW, UNLOCKED), { code: 'FLASH_SALE_START_TOO_FAR' });
  throwsFs(() => fl.parseUpdate(body({ starts_at: '2026-12-10T07:30:30' }), NOW, UNLOCKED), { code: 'FLASH_SALE_START_NOT_WHOLE_MINUTE' });
  throwsFs(() => fl.parseUpdate(body({ starts_at: null }), NOW, UNLOCKED), { code: 'FLASH_SALE_INVALID_TIME', field: 'starts_at' });
});

test('sửa: options.startLocked phải là boolean (lỗi lập trình)', () => {
  for (const opt of [undefined, null, {}, { startLocked: 1 }, { startLocked: 'true' }]) {
    assert.throws(() => fl.parseUpdate(body(), NOW, opt), TypeError);
  }
});

const items = n => Array.from({ length: n }, (_, i) => ({ product_id: i, flash_price: 1000 + i }));

test('số dòng: 0 và 11 bị chặn, 1 và 10 đạt; không phải mảng bị chặn', () => {
  for (const it of [[], items(11), undefined, null, {}, 'x', { 0: { product_id: 1, flash_price: 1 }, length: 1 }]) {
    throwsFs(() => fl.parseCreate(body({ items: it }), NOW), { status: 400, code: 'FLASH_SALE_INVALID_ITEMS', field: 'items' });
    throwsFs(() => fl.parseUpdate(lockedBody({ items: it }), NOW, LOCKED), { code: 'FLASH_SALE_INVALID_ITEMS', field: 'items' });
  }
  assert.equal(fl.parseCreate(body({ items: items(1) }), NOW).items.length, 1);
  assert.equal(fl.parseCreate(body({ items: items(10) }), NOW).items.length, 10);
});

test('items trả đúng thứ tự gửi lên, chỉ 2 khoá; bỏ qua trường lạ', () => {
  const r = fl.parseCreate(body({ items: [
    { product_id: 9, flash_price: 500, name: 'x', price: 1 }, { product_id: 0, flash_price: 1 }] }), NOW);
  assert.deepEqual(r.items, [{ product_id: 9, flash_price: 500 }, { product_id: 0, flash_price: 1 }]);
});

test('product_id 0 hợp lệ, -0 coi là 0, 1.0 là số nguyên; giá tối đa 2147483647', () => {
  const r = fl.parseCreate(body({ items: [{ product_id: -0, flash_price: 1.0 }, { product_id: 2147483647, flash_price: 2147483647 }] }), NOW);
  assert.ok(Object.is(r.items[0].product_id, 0));
  assert.deepEqual(r.items, [{ product_id: 0, flash_price: 1 }, { product_id: 2147483647, flash_price: 2147483647 }]);
});

test('lỗi theo dòng gom mọi dòng; product_id sai, flash_price 0 / âm / số lẻ / chuỗi / quá INT', () => {
  const err = throwsFs(() => fl.parseCreate(body({ items: [
    { product_id: 1, flash_price: 100 },
    { product_id: '2', flash_price: 100 },
    { product_id: -1, flash_price: 100 },
    { product_id: 1.5, flash_price: 100 },
    { product_id: 2147483648, flash_price: 100 },
    { product_id: 3, flash_price: 0 },
    { product_id: 4, flash_price: -1 },
    { product_id: 5, flash_price: 99.5 },
    { product_id: 6, flash_price: '100' },
    { product_id: 7, flash_price: 2147483648 },
  ] }), NOW), { status: 400, code: 'FLASH_SALE_INVALID_ITEMS', field: 'items' });
  assert.deepEqual(err.items, [
    { index: 1, product_id: null, code: 'FLASH_ITEM_INVALID_PRODUCT_ID' },
    { index: 2, product_id: null, code: 'FLASH_ITEM_INVALID_PRODUCT_ID' },
    { index: 3, product_id: null, code: 'FLASH_ITEM_INVALID_PRODUCT_ID' },
    { index: 4, product_id: null, code: 'FLASH_ITEM_INVALID_PRODUCT_ID' },
    { index: 5, product_id: 3, code: 'FLASH_ITEM_INVALID_PRICE' },
    { index: 6, product_id: 4, code: 'FLASH_ITEM_INVALID_PRICE' },
    { index: 7, product_id: 5, code: 'FLASH_ITEM_INVALID_PRICE' },
    { index: 8, product_id: 6, code: 'FLASH_ITEM_INVALID_PRICE' },
    { index: 9, product_id: 7, code: 'FLASH_ITEM_INVALID_PRICE' },
  ]);
});

test('dòng không phải object, thiếu khoá, NaN / Infinity -> lỗi theo dòng', () => {
  const err = throwsFs(() => fl.parseCreate(body({ items: [null, 'x', 5, {}, { product_id: NaN, flash_price: 1 },
    { product_id: 8, flash_price: Infinity }, { product_id: 9 }] }), NOW), { code: 'FLASH_SALE_INVALID_ITEMS' });
  assert.deepEqual(err.items.map(e => [e.index, e.code]), [
    [0, 'FLASH_ITEM_INVALID_PRODUCT_ID'], [1, 'FLASH_ITEM_INVALID_PRODUCT_ID'], [2, 'FLASH_ITEM_INVALID_PRODUCT_ID'],
    [3, 'FLASH_ITEM_INVALID_PRODUCT_ID'], [4, 'FLASH_ITEM_INVALID_PRODUCT_ID'], [5, 'FLASH_ITEM_INVALID_PRICE'],
    [6, 'FLASH_ITEM_INVALID_PRICE']]);
});

test('trùng product_id: lần đầu hợp lệ, chỉ đánh dấu các lần lặp sau; 1 dòng chỉ 1 mã (trùng trước giá)', () => {
  const err = throwsFs(() => fl.parseCreate(body({ items: [
    { product_id: 0, flash_price: 100 }, { product_id: 0, flash_price: 200 }, { product_id: 3, flash_price: 1 },
    { product_id: 0, flash_price: -5 }, { product_id: -0, flash_price: 1 }] }), NOW), { code: 'FLASH_SALE_INVALID_ITEMS' });
  assert.deepEqual(err.items, [
    { index: 1, product_id: 0, code: 'FLASH_ITEM_DUPLICATE_PRODUCT' },
    { index: 3, product_id: 0, code: 'FLASH_ITEM_DUPLICATE_PRODUCT' },
    { index: 4, product_id: 0, code: 'FLASH_ITEM_DUPLICATE_PRODUCT' },
  ]);
  const err2 = throwsFs(() => fl.parseCreate(body({ items: [{ product_id: 1, flash_price: 0 }, { product_id: 1, flash_price: 5 }] }), NOW),
    { code: 'FLASH_SALE_INVALID_ITEMS' });
  assert.deepEqual(err2.items.map(e => e.code), ['FLASH_ITEM_INVALID_PRICE', 'FLASH_ITEM_DUPLICATE_PRODUCT']);
});

const P = (id, over = {}) => ({ id, is_active: true, price: 200000, sale_price: 150000, ...over });

test('checkProducts: đủ điều kiện (price - 1 đạt) với Map lẫn object', () => {
  const its = [{ product_id: 0, flash_price: 199999 }, { product_id: 7, flash_price: 1 }];
  assert.doesNotThrow(() => fl.checkProducts(its, new Map([[0, P(0)], [7, P(7)]])));
  assert.doesNotThrow(() => fl.checkProducts(its, { 0: P(0), 7: P(7) }));
  assert.doesNotThrow(() => fl.checkProducts([{ product_id: 1, flash_price: 180000 }], new Map([[1, P(1, { sale_price: 0 })]])));
});

test('checkProducts: không tồn tại / inactive / không có sale_price / flash_price >= price -> gom theo dòng', () => {
  const its = [1, 2, 3, 4, 5, 6, 7].map(id => ({ product_id: id, flash_price: 200000 - 1 }));
  its[3].flash_price = 200000; its[4].flash_price = 250000;
  const map = new Map([[2, P(2, { is_active: false })], [3, P(3, { sale_price: null })], [4, P(4)], [5, P(5)],
    [6, P(6, { is_active: 0 })], [7, P(7, { sale_price: undefined })]]);
  const err = throwsFs(() => fl.checkProducts(its, map), { status: 400, code: 'FLASH_SALE_INVALID_ITEMS', field: 'items' });
  assert.deepEqual(err.items, [
    { index: 0, product_id: 1, code: 'FLASH_PRODUCT_NOT_FOUND' },
    { index: 1, product_id: 2, code: 'FLASH_PRODUCT_INACTIVE' },
    { index: 2, product_id: 3, code: 'FLASH_PRODUCT_NOT_ON_SALE' },
    { index: 3, product_id: 4, code: 'FLASH_PRICE_NOT_BELOW_PRICE' },
    { index: 4, product_id: 5, code: 'FLASH_PRICE_NOT_BELOW_PRICE' },
    { index: 5, product_id: 6, code: 'FLASH_PRODUCT_INACTIVE' },
    { index: 6, product_id: 7, code: 'FLASH_PRODUCT_NOT_ON_SALE' },
  ]);
});

test('checkProducts: 1 dòng nhiều lỗi chỉ báo 1 mã theo ưu tiên INACTIVE -> NOT_ON_SALE -> PRICE', () => {
  const its = [{ product_id: 1, flash_price: 300000 }, { product_id: 2, flash_price: 300000 }];
  const err = throwsFs(() => fl.checkProducts(its, new Map([
    [1, P(1, { is_active: false, sale_price: null })], [2, P(2, { sale_price: null })]])), {});
  assert.deepEqual(err.items.map(e => e.code), ['FLASH_PRODUCT_INACTIVE', 'FLASH_PRODUCT_NOT_ON_SALE']);
  const err2 = throwsFs(() => fl.checkProducts([{ product_id: 1, flash_price: 1 }], Object.create({ 1: P(1) })), {});
  assert.equal(err2.items[0].code, 'FLASH_PRODUCT_NOT_FOUND');
});

test('parseListQuery: mặc định, đủ 5 trạng thái mới, q trim', () => {
  assert.deepEqual(fl.parseListQuery({}), { page: 1, limit: 20, status: 'all', q: null });
  assert.deepEqual(fl.parseListQuery(undefined), { page: 1, limit: 20, status: 'all', q: null });
  assert.deepEqual([...fl.LIST_STATUSES], ['scheduled', 'active', 'stopping', 'stopped', 'all']);
  for (const s of ['scheduled', 'active', 'stopping', 'stopped', 'all']) assert.equal(fl.parseListQuery({ status: s }).status, s);
  assert.deepEqual(fl.parseListQuery({ page: '3', limit: '50', q: '  Tết  ' }), { page: 3, limit: 50, status: 'all', q: 'Tết' });
  assert.equal(fl.parseListQuery({ q: '   ' }).q, null);
  assert.equal(fl.parseListQuery({ q: 'Đ'.repeat(120) }).q.length, 120);
});

test('parseListQuery: tham số sai (kể cả trạng thái của mô hình cũ) -> 400 FLASH_SALE_INVALID_INPUT kèm field', () => {
  const cases = [[{ page: '0' }, 'page'], [{ page: '-1' }, 'page'], [{ page: '1.5' }, 'page'], [{ page: 'abc' }, 'page'],
    [{ page: '2147483648' }, 'page'], [{ limit: '0' }, 'limit'], [{ limit: '51' }, 'limit'],
    [{ status: 'upcoming' }, 'status'], [{ status: 'running' }, 'status'], [{ status: 'ended' }, 'status'],
    [{ status: 'cancelled' }, 'status'], [{ status: 'ALL' }, 'status'], [{ q: 'Đ'.repeat(121) }, 'q'],
    [{ q: ['a', 'b'] }, 'q'], [{ status: ['all'] }, 'status']];
  for (const [query, field] of cases) {
    throwsFs(() => fl.parseListQuery(query), { status: 400, code: 'FLASH_SALE_INVALID_INPUT', field });
  }
});

test('parseId: số nguyên dương dạng chuỗi; sai -> 400 FLASH_SALE_INVALID_INPUT field id', () => {
  assert.equal(fl.parseId('1'), 1);
  assert.equal(fl.parseId('2147483647'), 2147483647);
  for (const raw of ['0', '-1', '01', '1.5', '1e3', 'abc', '', ' 1', '2147483648', undefined, null, 5]) {
    throwsFs(() => fl.parseId(raw), { status: 400, code: 'FLASH_SALE_INVALID_INPUT', field: 'id' });
  }
});

const T = hm => D(`2026-12-10T${hm}Z`);
const S = T('00:40:00.000');
const V = (over = {}) => ({ id: 11, flash_sale_id: 1, version_no: 1, name: 'Black Friday', duration_min: 30,
  valid_from: S, valid_until: null, ...over });
const iso = d => (d === null ? null : d.toISOString());
const round = (versions, now) => {
  const r = fl.roundAt(versions, now);
  return [r.kind, r.saleId, r.versionId, iso(r.startsAt), iso(r.endsAt)];
};
const dflt = (from, to) => ['default', null, null, T(from).toISOString(), T(to).toISOString()];
const prog = (from, to, vid = 11, sid = 1) => ['program', sid, vid, T(from).toISOString(), T(to).toISOString()];

test('roundAt: không có chương trình -> vòng mặc định theo giờ tròn (giờ tròn VN = giờ tròn UTC)', () => {
  assert.deepEqual(round([], T('00:20:00.000')), dflt('00:00:00.000', '01:00:00.000'));
  assert.deepEqual(round([], T('00:00:00.000')), dflt('00:00:00.000', '01:00:00.000'));
  assert.deepEqual(round([], T('00:59:59.999')), dflt('00:00:00.000', '01:00:00.000'));
  assert.deepEqual(round([], T('01:00:00.000')), dflt('01:00:00.000', '02:00:00.000'));
  assert.equal(fl.utcToVnInput(T('01:00:00.000')).slice(-2), '00');
});

test('roundAt: trước S -> vòng mặc định, đồng hồ đếm tới min(giờ tròn kế tiếp, S)', () => {
  assert.deepEqual(round([V()], T('00:20:00.000')), dflt('00:00:00.000', '00:40:00.000'));
  assert.deepEqual(round([V()], T('00:39:59.999')), dflt('00:00:00.000', '00:40:00.000'));
  const late = V({ valid_from: T('01:30:00.000') });
  assert.deepEqual(round([late], T('00:50:00.000')), dflt('00:00:00.000', '01:00:00.000'));
  assert.deepEqual(round([late], T('01:00:00.000')), dflt('01:00:00.000', '01:30:00.000'));
});

test('roundAt: đầu vòng / cuối vòng − 1 ms / đúng mốc hết vòng / hết khoảng nghỉ (D = 30, chu kỳ 90 phút)', () => {
  const vs = [V()];
  assert.deepEqual(round(vs, T('00:40:00.000')), prog('00:40:00.000', '01:10:00.000'));
  assert.deepEqual(round(vs, T('01:09:59.999')), prog('00:40:00.000', '01:10:00.000'));
  assert.deepEqual(round(vs, T('01:10:00.000')), dflt('01:10:00.000', '02:10:00.000'));
  assert.deepEqual(round(vs, T('02:09:59.999')), dflt('01:10:00.000', '02:10:00.000'));
  assert.deepEqual(round(vs, T('02:10:00.000')), prog('02:10:00.000', '02:40:00.000'));
  assert.deepEqual(round(vs, T('03:40:00.000')), prog('03:40:00.000', '04:10:00.000'));
});

test('roundAt: D = 15 (chu kỳ 75 phút) và D = 60 (chu kỳ 120 phút)', () => {
  const v15 = [V({ duration_min: 15 })], v60 = [V({ duration_min: 60 })];
  assert.deepEqual(round(v15, T('00:54:59.999')), prog('00:40:00.000', '00:55:00.000'));
  assert.deepEqual(round(v15, T('00:55:00.000')), dflt('00:55:00.000', '01:55:00.000'));
  assert.deepEqual(round(v15, T('01:55:00.000')), prog('01:55:00.000', '02:10:00.000'));
  assert.deepEqual(round(v60, T('01:39:59.999')), prog('00:40:00.000', '01:40:00.000'));
  assert.deepEqual(round(v60, T('01:40:00.000')), dflt('01:40:00.000', '02:40:00.000'));
  assert.deepEqual(round(v60, T('02:40:00.000')), prog('02:40:00.000', '03:40:00.000'));
});

test('roundAt: khớp công thức SQL theo giây (floor((now − valid_from) / 1000)) ở mốc lẻ mili-giây', () => {
  const vs = [V()];
  assert.deepEqual(round(vs, T('01:09:59.500')), prog('00:40:00.000', '01:10:00.000'));
  assert.deepEqual(round(vs, T('02:09:59.001')), dflt('01:10:00.000', '02:10:00.000'));
  assert.deepEqual(round(vs, T('02:10:00.999')), prog('02:10:00.000', '02:40:00.000'));
});

test('roundAt: chu kỳ chạy 1 năm sau S vẫn đúng (365 ngày = 5840 chu kỳ 90 phút)', () => {
  const year = 365 * 24 * 60 * MIN;
  assert.equal(year % (90 * MIN), 0);
  const vs = [V()];
  const r1 = fl.roundAt(vs, plus(S, year + 10 * MIN));
  assert.deepEqual([r1.kind, iso(r1.startsAt), iso(r1.endsAt)], ['program', iso(plus(S, year)), iso(plus(S, year + 30 * MIN))]);
  const r2 = fl.roundAt(vs, plus(S, year + 45 * MIN));
  assert.deepEqual([r2.kind, iso(r2.startsAt), iso(r2.endsAt)], ['default', iso(plus(S, year + 30 * MIN)), iso(plus(S, year + 90 * MIN))]);
  const r3 = fl.roundAt(vs, plus(S, year - 1));
  assert.deepEqual([r3.kind, iso(r3.endsAt)], ['default', iso(plus(S, year))]);
  assert.deepEqual(fl.nextRoundStarts(vs, plus(S, year + MIN), 2).map(iso), [iso(plus(S, year + 90 * MIN)), iso(plus(S, year + 180 * MIN))]);
});

test('nextProgramStart / nextRoundStarts: luôn SAU now; đúng mốc đầu vòng thì vòng kế tiếp là chu kỳ sau', () => {
  const vs = [V()];
  assert.equal(iso(fl.nextProgramStart(vs, T('00:20:00.000'))), T('00:40:00.000').toISOString());
  assert.equal(iso(fl.nextProgramStart(vs, T('00:40:00.000'))), T('02:10:00.000').toISOString());
  assert.equal(iso(fl.nextProgramStart(vs, T('01:30:00.000'))), T('02:10:00.000').toISOString());
  assert.equal(fl.nextProgramStart([], T('00:20:00.000')), null);
  assert.deepEqual(fl.nextRoundStarts(vs, T('00:20:00.000'), 3).map(iso),
    [T('00:40:00.000'), T('02:10:00.000'), T('03:40:00.000')].map(iso));
  assert.deepEqual(fl.nextRoundStarts(vs, T('00:20:00.000'), 0), []);
  assert.deepEqual(fl.nextRoundStarts([], T('00:20:00.000'), 3), []);
  for (const n of [-1, 1.5, '3', undefined]) assert.throws(() => fl.nextRoundStarts(vs, T('00:20:00.000'), n), TypeError);
});

test('nextProgram: chỉ trả khi vòng chương trình kế tiếp bắt đầu trong <= 60 phút (M7)', () => {
  const vs = [V()];
  assert.deepEqual(fl.nextProgram(vs, T('00:20:00.000')),
    { saleId: 1, versionId: 11, name: 'Black Friday', startsAt: T('00:40:00.000') });
  assert.equal(fl.nextProgram([V({ valid_from: T('01:20:00.000') })], T('00:20:00.000')).startsAt.toISOString(), '2026-12-10T01:20:00.000Z');
  assert.equal(fl.nextProgram([V({ valid_from: T('01:20:00.000') })], T('00:19:59.999')), null);
  assert.equal(fl.nextProgram(vs, T('01:10:00.000')).startsAt.toISOString(), '2026-12-10T02:10:00.000Z');
  assert.equal(fl.nextProgram(vs, T('01:09:59.999')), null);
  assert.equal(fl.nextProgram(vs, T('00:40:00.000')), null);
  assert.equal(fl.nextProgram([], T('00:20:00.000')), null);
});

test('editPlan: trước S -> sửa tại chỗ phiên bản 1, được đổi S', () => {
  assert.deepEqual(fl.editPlan([V()], T('00:20:00.000')),
    { mode: 'in_place', versionId: 11, versionNo: 1, effectiveFrom: S, startLocked: false });
});

test('editPlan: đã chạy -> phiên bản mới neo đúng giờ bắt đầu vòng chương trình kế tiếp; vòng đang chạy giữ nguyên', () => {
  const expectNew = { mode: 'new_version', closeVersionId: 11, versionNo: 2, effectiveFrom: T('02:10:00.000'), startLocked: true };
  for (const now of ['00:40:00.000', '00:50:00.000', '01:09:59.999', '01:10:00.000', '01:30:00.000', '02:09:59.999']) {
    assert.deepEqual(fl.editPlan([V()], T(now)), expectNew, now);
  }
  assert.deepEqual(fl.editPlan([V()], T('02:10:00.000')).effectiveFrom, T('03:40:00.000'));
});

test('editPlan: đã có bản chờ (valid_from > now) -> sửa tại chỗ bản chờ, không đổi S', () => {
  const vs = [V({ valid_until: T('02:10:00.000') }), V({ id: 12, version_no: 2, valid_from: T('02:10:00.000') })];
  assert.deepEqual(fl.editPlan(vs, T('01:30:00.000')),
    { mode: 'in_place', versionId: 12, versionNo: 2, effectiveFrom: T('02:10:00.000'), startLocked: true });
  assert.deepEqual(fl.editPlan(vs.slice().reverse(), T('01:30:00.000')).versionId, 12);
  assert.throws(() => fl.editPlan([], T('01:30:00.000')), TypeError);
});

test('đổi D giữa chu kỳ: bản cũ chạy hết vòng + khoảng nghỉ, bản mới (D = 15) neo đúng vòng kế tiếp rồi lặp theo chu kỳ 75 phút', () => {
  const edit = fl.editPlan([V()], T('00:50:00.000'));
  const vs = [V({ valid_until: edit.effectiveFrom }),
    V({ id: 12, version_no: edit.versionNo, duration_min: 15, valid_from: edit.effectiveFrom, name: 'Black Friday 2' })];
  assert.deepEqual(round(vs, T('00:50:00.000')), prog('00:40:00.000', '01:10:00.000', 11));
  assert.deepEqual(round(vs, T('01:30:00.000')), dflt('01:10:00.000', '02:10:00.000'));
  assert.deepEqual(round(vs, T('02:10:00.000')), prog('02:10:00.000', '02:25:00.000', 12));
  assert.deepEqual(round(vs, T('02:25:00.000')), dflt('02:25:00.000', '03:25:00.000'));
  assert.deepEqual(round(vs, T('03:25:00.000')), prog('03:25:00.000', '03:40:00.000', 12));
  assert.deepEqual(fl.nextRoundStarts(vs, T('00:20:00.000'), 4).map(iso),
    ['00:40:00.000', '02:10:00.000', '03:25:00.000', '04:40:00.000'].map(t => T(t).toISOString()));
  assert.equal(fl.nextProgram(vs, T('01:30:00.000')).name, 'Black Friday 2');
});

test('sửa tại chỗ trước S (đổi S và D): vòng tính theo bản đã sửa', () => {
  const vs = [V({ valid_from: T('00:30:00.000'), duration_min: 60 })];
  assert.deepEqual(round(vs, T('00:20:00.000')), dflt('00:00:00.000', '00:30:00.000'));
  assert.deepEqual(round(vs, T('01:29:59.999')), prog('00:30:00.000', '01:30:00.000'));
  assert.deepEqual(round(vs, T('01:30:00.000')), dflt('01:30:00.000', '02:30:00.000'));
});

test('ngưng trong vòng chương trình: có hiệu lực lúc hết vòng đó; sau đó về giờ tròn ngay', () => {
  assert.deepEqual(fl.stopEffectiveAt([V()], T('00:50:00.000')), T('01:10:00.000'));
  assert.deepEqual(fl.stopEffectiveAt([V()], T('00:40:00.000')), T('01:10:00.000'));
  const vs = [V({ valid_until: T('01:10:00.000') })];
  assert.deepEqual(round(vs, T('01:09:59.999')), prog('00:40:00.000', '01:10:00.000'));
  assert.deepEqual(round(vs, T('01:10:00.000')), dflt('01:10:00.000', '02:00:00.000'));
  assert.deepEqual(round(vs, T('02:10:00.000')), dflt('02:00:00.000', '03:00:00.000'));
  assert.equal(fl.nextProgramStart(vs, T('01:10:00.000')), null);
  assert.equal(fl.nextProgram(vs, T('01:10:00.000')), null);
});

test('ngưng trong khoảng nghỉ: có hiệu lực ngay; khoảng nghỉ bị cắt, rồi về giờ tròn ngay (câu 2)', () => {
  assert.deepEqual(fl.stopEffectiveAt([V()], T('01:30:00.000')), T('01:30:00.000'));
  assert.deepEqual(fl.stopEffectiveAt([V()], T('01:10:00.000')), T('01:10:00.000'));
  const vs = [V({ valid_until: T('01:30:00.000') })];
  assert.deepEqual(round(vs, T('01:20:00.000')), dflt('01:10:00.000', '01:30:00.000'));
  assert.deepEqual(round(vs, T('01:30:00.000')), dflt('01:30:00.000', '02:00:00.000'));
  assert.deepEqual(round(vs, T('02:00:00.000')), dflt('02:00:00.000', '03:00:00.000'));
});

test('ngưng trước S: có hiệu lực ngay, phiên bản bị bỏ (valid_until = valid_from) không bao giờ chạy', () => {
  assert.deepEqual(fl.stopEffectiveAt([V()], T('00:20:00.000')), T('00:20:00.000'));
  const vs = [V({ valid_until: S })];
  assert.deepEqual(round(vs, T('00:40:00.000')), dflt('00:00:00.000', '01:00:00.000'));
  assert.deepEqual(round(vs, T('00:20:00.000')), dflt('00:00:00.000', '01:00:00.000'));
  assert.equal(fl.nextProgramStart(vs, T('00:20:00.000')), null);
});

test('ngưng khi có bản chờ: bản chờ bị bỏ, sau giờ ngưng không còn vòng chương trình nào', () => {
  const vs = [V({ valid_until: T('01:10:00.000') }),
    V({ id: 12, version_no: 2, valid_from: T('02:10:00.000'), valid_until: T('02:10:00.000') })];
  assert.deepEqual(round(vs, T('02:15:00.000')), dflt('02:00:00.000', '03:00:00.000'));
  assert.deepEqual(round(vs, T('01:20:00.000')), dflt('01:10:00.000', '02:00:00.000'));
  assert.equal(fl.nextProgram(vs, T('01:20:00.000')), null);
});

test('chương trình mới sau chương trình đã ngưng: vòng tính đúng theo chương trình mới', () => {
  const old = V({ valid_until: T('01:10:00.000') });
  const fresh = V({ id: 21, flash_sale_id: 2, valid_from: T('01:50:00.000'), duration_min: 20, name: 'Tết' });
  assert.deepEqual(round([old, fresh], T('01:20:00.000')), dflt('01:10:00.000', '01:50:00.000'));
  assert.deepEqual(round([old, fresh], T('01:50:00.000')), prog('01:50:00.000', '02:10:00.000', 21, 2));
  assert.deepEqual(fl.nextProgram([old, fresh], T('01:20:00.000')),
    { saleId: 2, versionId: 21, name: 'Tết', startsAt: T('01:50:00.000') });
});

test('statusOf: scheduled / active / stopping / stopped', () => {
  const open = { stop_requested_at: null, stopped_at: null };
  assert.equal(fl.statusOf(open, [V()], T('00:39:59.999')), 'scheduled');
  assert.equal(fl.statusOf(open, [V()], T('00:40:00.000')), 'active');
  assert.equal(fl.statusOf(open, [V()], T('01:30:00.000')), 'active');
  const stopping = { stop_requested_at: T('00:50:00.000'), stopped_at: T('01:10:00.000') };
  assert.equal(fl.statusOf(stopping, [V({ valid_until: T('01:10:00.000') })], T('01:09:59.999')), 'stopping');
  assert.equal(fl.statusOf(stopping, [V({ valid_until: T('01:10:00.000') })], T('01:10:00.000')), 'stopped');
  const stoppedBeforeS = { stop_requested_at: T('00:20:00.000'), stopped_at: T('00:20:00.000') };
  assert.equal(fl.statusOf(stoppedBeforeS, [V({ valid_until: S })], T('00:20:00.000')), 'stopped');
  const vs = [V({ id: 12, version_no: 2, valid_from: T('02:10:00.000') }), V({ valid_until: T('02:10:00.000') })];
  assert.equal(fl.statusOf(open, vs, T('00:50:00.000')), 'active');
});

test('statusOf / roundAt / editPlan: dữ liệu sai kiểu là lỗi lập trình (TypeError)', () => {
  assert.throws(() => fl.statusOf({ stop_requested_at: T('00:20:00.000'), stopped_at: null }, [V()], NOW), TypeError);
  assert.throws(() => fl.statusOf({ stopped_at: '2026-12-10' }, [V()], NOW), TypeError);
  assert.throws(() => fl.statusOf({}, [], NOW), TypeError);
  assert.throws(() => fl.statusOf(null, [V()], NOW), TypeError);
  for (const bad of [V({ duration_min: 14 }), V({ duration_min: 61 }), V({ valid_from: '2026-12-10T00:40:00Z' }),
    V({ valid_until: new Date('rác') }), null]) {
    assert.throws(() => fl.roundAt([bad], NOW), TypeError);
  }
  assert.throws(() => fl.roundAt('x', NOW), TypeError);
  assert.throws(() => fl.roundAt([V()], '2026-12-10T00:00:00Z'), TypeError);
  assert.throws(() => fl.stopEffectiveAt([V()], undefined), TypeError);
  assert.throws(() => fl.nextProgram([V()], null), TypeError);
});
