'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const F = require('../lib/faqs');

const XSS = '<img src=x onerror=alert(1)>';
const valid = (over = {}) => ({ group_code: 'orders', question_vi: 'Câu hỏi?', question_en: 'Question?', answer_vi: 'Trả lời',
  answer_en: 'Answer', display_order: 10, ...over });
const without = field => { const b = valid(); delete b[field]; return b; };
const rejects = (body, field, message) => assert.throws(() => F.parseFaqInput(body), err => {
  assert.ok(err instanceof F.FaqError);
  assert.deepEqual([err.status, err.code, err.field], [400, 'FAQ_INVALID_INPUT', field], JSON.stringify(body).slice(0, 80));
  if (message) assert.match(err.message, message);
  return true;
});

test('FAQ_GROUPS đúng thứ tự, khớp CHECK của migration 037, không sửa được', () => {
  assert.deepEqual([...F.FAQ_GROUPS], ['returns', 'shipping', 'orders', 'shopping', 'account']);
  assert.ok(Object.isFrozen(F.FAQ_GROUPS));
  const migration = fs.readFileSync(path.join(__dirname, '..', 'db', 'migrations', '037_faqs.sql'), 'utf8');
  assert.ok(migration.includes(`group_code IN (${F.FAQ_GROUPS.map(g => `'${g}'`).join(', ')})`));
});

test('lib/faqs.js không chạm DB', () => {
  const src = fs.readFileSync(path.join(__dirname, '..', 'lib', 'faqs.js'), 'utf8');
  assert.doesNotMatch(src, /require\('\.\.\/db'\)|require\('mssql'\)|\.query\(/);
});

test('FAQ_ORDER_SQL: thứ tự nhóm, rồi display_order, rồi id', () => {
  assert.equal(F.FAQ_ORDER_SQL, "CASE f.group_code WHEN 'returns' THEN 1 WHEN 'shipping' THEN 2 WHEN 'orders' THEN 3 "
    + "WHEN 'shopping' THEN 4 WHEN 'account' THEN 5 END, f.display_order, f.id");
});

test('FaqError giữ status, code, message, field; không có field thì không gắn', () => {
  const a = new F.FaqError(400, 'X', 'lỗi', 'q');
  assert.ok(a instanceof Error);
  assert.deepEqual([a.status, a.code, a.message, a.field], [400, 'X', 'lỗi', 'q']);
  assert.equal(Object.hasOwn(new F.FaqError(404, 'X', 'lỗi'), 'field'), false);
});

test('dữ liệu hợp lệ: trả đúng 6 trường, bỏ trường lạ', () => {
  assert.deepEqual(F.parseFaqInput(valid({ id: 9, created_at: 'x', la: 1 })), valid());
  for (const group of F.FAQ_GROUPS) assert.equal(F.parseFaqInput(valid({ group_code: group })).group_code, group);
});

test('body không phải object -> 400; thiếu body -> báo group_code', () => {
  for (const body of [[], 'x', 1, true]) rejects(body, undefined);
  for (const body of [undefined, null, {}]) rejects(body === undefined ? {} : body, 'group_code');
  assert.throws(() => F.parseFaqInput(undefined), { field: 'group_code' });
});

test('group_code: bắt buộc, thuộc FAQ_GROUPS, phân biệt hoa thường', () => {
  rejects(without('group_code'), 'group_code');
  for (const v of [null, '', 'payment', 'Orders', ' orders', 1, ['orders'], {}]) rejects(valid({ group_code: v }), 'group_code');
});

for (const [field, max, required] of [['question_vi', 300, true], ['answer_vi', 2000, true], ['question_en', 300, false], ['answer_en', 2000, false]]) {
  test(`${field}: ${required ? 'bắt buộc' : 'không bắt buộc, trống thành NULL'}, chuỗi, tối đa ${max} ký tự`, () => {
    const blanks = [null, '', '   ', '\t', '\r\n', ' \r\n\t \n '];
    if (required) {
      rejects(without(field), field, /không được để trống/);
      for (const v of blanks) rejects(valid({ [field]: v }), field, /không được để trống/);
    } else {
      assert.equal(F.parseFaqInput(without(field))[field], null);
      for (const v of blanks) assert.equal(F.parseFaqInput(valid({ [field]: v }))[field], null, JSON.stringify(v));
    }
    for (const v of [1, true, [], {}, ['a']]) rejects(valid({ [field]: v }), field, /phải là chuỗi/);
    assert.equal(F.parseFaqInput(valid({ [field]: 'ấ'.repeat(max) }))[field].length, max);
    assert.equal(F.parseFaqInput(valid({ [field]: '  ' + 'a'.repeat(max) + '\n ' }))[field].length, max, 'đếm sau khi trim');
    rejects(valid({ [field]: 'a'.repeat(max + 1) }), field, new RegExp('tối đa ' + max));
  });

  test(field + ': lưu nguyên văn, không escape HTML', () => {
    for (const v of [XSS, 'a & b "c" \'d\'', '1–2 ngày, 15.000₫']) assert.equal(F.parseFaqInput(valid({ [field]: v }))[field], v);
  });
}

test('câu hỏi không được có xuống dòng (\\n, \\r\\n, \\r); xuống dòng ở hai đầu được trim', () => {
  for (const field of ['question_vi', 'question_en']) {
    for (const nl of ['\n', '\r\n', '\r']) rejects(valid({ [field]: 'a' + nl + 'b' }), field, /xuống dòng/);
    assert.equal(F.parseFaqInput(valid({ [field]: '\r\n a \n' }))[field], 'a');
  }
});

test('câu trả lời: \\r\\n và \\r thành \\n, giữ xuống dòng, đếm độ dài sau khi đổi', () => {
  for (const field of ['answer_vi', 'answer_en']) {
    assert.equal(F.parseFaqInput(valid({ [field]: ' a\r\nb\rc\n\nd ' }))[field], 'a\nb\nc\n\nd');
    assert.equal(F.parseFaqInput(valid({ [field]: 'a' + '\r\n'.repeat(1998) + 'b' }))[field].length, 2000);
  }
});

test('display_order: bắt buộc, kiểu number, số nguyên 0–9999', () => {
  rejects(without('display_order'), 'display_order', /không được để trống/);
  for (const v of [-1, 10000, 1.5, NaN, Infinity, '10', '', true, [], {}]) rejects(valid({ display_order: v }), 'display_order');
  rejects(valid({ display_order: null }), 'display_order');
  for (const v of [0, 1, 9999]) assert.equal(F.parseFaqInput(valid({ display_order: v })).display_order, v);
});

test('isSameFaq: so cả 6 trường, phân biệt hoa thường và NULL', () => {
  const row = { id: 1, ...valid({ question_en: null }), created_at: new Date(), updated_at: new Date() };
  const values = F.parseFaqInput(valid({ question_en: '' }));
  assert.equal(F.isSameFaq(row, values), true);
  for (const [f, v] of [['group_code', 'account'], ['question_vi', 'câu hỏi?'], ['question_en', 'x'], ['answer_vi', 'y'],
    ['answer_en', null], ['display_order', 11]]) assert.equal(F.isSameFaq(row, { ...values, [f]: v }), false, f);
});

test('parseId: chỉ số nguyên dương trong phạm vi INT', () => {
  assert.equal(F.parseId('1'), 1);
  assert.equal(F.parseId('2147483647'), 2147483647);
  for (const v of ['0', '-1', '01', '1.5', 'abc', '', ' 1', '2147483648', undefined, null, 1]) {
    assert.throws(() => F.parseId(v), { status: 400, code: 'FAQ_INVALID_INPUT', field: 'id' });
  }
});

test('parseListQuery: mặc định, giới hạn, tham số sai', () => {
  assert.deepEqual(F.parseListQuery({}), { page: 1, limit: 20, group: null, q: null });
  assert.deepEqual(F.parseListQuery(undefined), { page: 1, limit: 20, group: null, q: null });
  assert.deepEqual(F.parseListQuery({ page: '2', limit: '50', group: 'account', q: '  thẻ ' }), { page: 2, limit: 50, group: 'account', q: 'thẻ' });
  assert.deepEqual(F.parseListQuery({ page: '', limit: '', group: '', q: '   ' }), { page: 1, limit: 20, group: null, q: null });
  assert.equal(F.parseListQuery({ q: 'a'.repeat(100) }).q.length, 100);
  for (const [query, field] of [[{ page: '0' }, 'page'], [{ page: 'x' }, 'page'], [{ limit: '51' }, 'limit'], [{ limit: '0' }, 'limit'],
    [{ group: 'payment' }, 'group'], [{ group: ['orders', 'account'] }, 'group'], [{ q: 'a'.repeat(101) }, 'q'], [{ q: ['a'] }, 'q']]) {
    assert.throws(() => F.parseListQuery(query), { status: 400, code: 'FAQ_INVALID_INPUT', field });
  }
});

test('searchPattern: escape % _ [, không có từ khoá -> null', () => {
  assert.equal(F.searchPattern(null), null);
  assert.equal(F.searchPattern('50%_[a]'), '%50[%][_][[]a]%');
});

test('toPublicFaq chỉ 6 khoá; toFaqDto đủ 9 khoá, thời gian ISO', () => {
  const at = new Date('2026-12-29T01:02:03.004Z');
  const row = { id: 3, ...valid(), created_at: at, updated_at: at, la: 1 };
  assert.deepEqual(Object.keys(F.toPublicFaq(row)), ['id', 'group_code', 'question_vi', 'question_en', 'answer_vi', 'answer_en']);
  assert.deepEqual(F.toFaqDto(row), { id: 3, ...valid(), created_at: at.toISOString(), updated_at: at.toISOString() });
});
