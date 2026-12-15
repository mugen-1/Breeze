'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { pickPromoName, promoText } = require('../lib/chat-promo');

const FALLBACK = 'Flash Sale';

test('override hợp lệ thắng tên chương trình và fallback; đã trim', () => {
  assert.deepEqual(pickPromoName('Tết rộn ràng', 'Sale trưa', FALLBACK), { name: 'Tết rộn ràng', source: 'override' });
  assert.deepEqual(pickPromoName('  Tết rộn ràng \n', null, FALLBACK), { name: 'Tết rộn ràng', source: 'override' });
  assert.deepEqual(pickPromoName('a'.repeat(120), 'Sale trưa', FALLBACK), { name: 'a'.repeat(120), source: 'override' });
});

for (const override of ['', ' ', '   \t\n ', ' 　']) {
  test('override rỗng / toàn khoảng trắng bị bỏ qua: ' + JSON.stringify(override), (t) => {
    const warn = t.mock.method(console, 'warn', () => {});
    assert.deepEqual(pickPromoName(override, 'Sale trưa', FALLBACK), { name: 'Sale trưa', source: 'program' });
    assert.deepEqual(pickPromoName(override, null, FALLBACK), { name: FALLBACK, source: 'fallback' });
    assert.equal(warn.mock.callCount(), 0);
  });
}

test('override > 120 ký tự hoặc có ký tự điều khiển bị bỏ qua; console.warn đúng 1 lần cho cả tiến trình', (t) => {
  const warn = t.mock.method(console, 'warn', () => {});
  const invalid = ['a'.repeat(121), ' ' + 'b'.repeat(121) + ' ', 'Sale\nTết', 'Sale\tTết', 'A\x00B', 'A\x1fB', 'A\x7fB'];
  for (const override of invalid) {
    assert.deepEqual(pickPromoName(override, 'Sale trưa', FALLBACK), { name: 'Sale trưa', source: 'program' }, JSON.stringify(override));
    assert.deepEqual(pickPromoName(override, null, FALLBACK), { name: FALLBACK, source: 'fallback' }, JSON.stringify(override));
  }
  assert.equal(warn.mock.callCount(), 1);
  const message = warn.mock.calls[0].arguments.join(' ');
  assert.match(message, /PROMO_NAME_OVERRIDE/);
  assert.ok(!message.includes('aaaa') && !message.includes('Sale'), 'không in giá trị override ra log');
});

for (const programName of [null, undefined, '', '   ', '\n\t', 42, {}]) {
  test('programName không dùng được -> fallback: ' + String(JSON.stringify(programName)), () => {
    assert.deepEqual(pickPromoName('', programName, FALLBACK), { name: FALLBACK, source: 'fallback' });
  });
}

test('programName được trim, giữ nguyên nội dung', () => {
  assert.deepEqual(pickPromoName('', '  Sale trưa  ', FALLBACK), { name: 'Sale trưa', source: 'program' });
});

test('override được chuẩn hoá NFC; độ dài tính sau NFC', () => {
  const nfd = 'Tết rộn ràng'.normalize('NFD');
  assert.notEqual(nfd, 'Tết rộn ràng'.normalize('NFC'));
  const picked = pickPromoName(nfd, null, FALLBACK);
  assert.equal(picked.source, 'override');
  assert.equal(picked.name, 'Tết rộn ràng'.normalize('NFC'));
  assert.equal(picked.name, 'Tết rộn ràng');
  const long = 'ế'.repeat(60).normalize('NFD');
  assert.ok(long.length > 120);
  assert.deepEqual(pickPromoName(long, null, FALLBACK), { name: 'ế'.repeat(60).normalize('NFC'), source: 'override' });
});

test('promoText đúng từng ký tự', () => {
  const expected = 'hiện tại chúng tôi đang có chương trình Flash Sale.';
  assert.equal(promoText('Flash Sale'), expected);
  assert.deepEqual([...promoText('Flash Sale')], [...expected]);
  assert.equal(promoText('Tết rộn ràng'), 'hiện tại chúng tôi đang có chương trình Tết rộn ràng.');
});
