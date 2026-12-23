'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { sql } = require('../db');
const S = require('../lib/customer-segments');

function fakeSource(recordset = []) {
  const calls = [];
  return {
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
}

function evalCase(text, count) {
  const m = text.match(/^CASE ((?:WHEN \(n\) >= \d+ THEN '\w+' )+)ELSE '(\w+)' END$/);
  assert.ok(m, 'sai dạng CASE: ' + text);
  const branches = [...m[1].matchAll(/WHEN \(n\) >= (\d+) THEN '(\w+)'/g)].map(b => [Number(b[1]), b[2]]);
  for (const [min, segment] of branches) if (count >= min) return segment;
  return m[2];
}

test('SEGMENTS đúng 3 nhóm theo thứ tự và không sửa được', () => {
  assert.deepEqual([...S.SEGMENTS], ['walkin', 'occasional', 'loyal']);
  assert.ok(Object.isFrozen(S.SEGMENTS));
  assert.throws(() => { S.SEGMENTS.push('vip'); }, TypeError);
  assert.throws(() => { S.SEGMENTS[0] = 'vip'; }, TypeError);
  assert.deepEqual([...S.SEGMENTS], ['walkin', 'occasional', 'loyal']);
});

test('isSegment chỉ nhận đúng 3 chuỗi nhóm', () => {
  for (const s of ['walkin', 'occasional', 'loyal']) assert.equal(S.isSegment(s), true, s);
  for (const v of ['all', 'new', 'returning', 'LOYAL', 'Walkin', ' loyal', 'loyal ', '', 'vip', null, undefined, 0, ['loyal'], {}]) {
    assert.equal(S.isSegment(v), false, String(v));
  }
});

test('segmentOf xếp nhóm đúng ranh giới 0, 1, 2, 3, 7, 8, 100', () => {
  const expected = { 0: 'walkin', 1: 'walkin', 2: 'walkin', 3: 'occasional', 7: 'occasional', 8: 'loyal', 100: 'loyal' };
  for (const [count, segment] of Object.entries(expected)) assert.equal(S.segmentOf(Number(count)), segment, count);
});

test('segmentOf ném TypeError khi số đơn không phải số nguyên không âm', () => {
  for (const v of [-1, 1.5, NaN, Infinity, -Infinity, '3', null, undefined, true, {}, [], 3n]) {
    assert.throws(() => S.segmentOf(v), TypeError, String(v));
  }
});

test('segmentCase dùng đúng ngưỡng như segmentOf', () => {
  const text = S.segmentCase('n');
  for (let n = 0; n <= 100; n++) assert.equal(evalCase(text, n), S.segmentOf(n), 'số đơn ' + n);
  assert.equal(text, "CASE WHEN (n) >= 8 THEN 'loyal' WHEN (n) >= 3 THEN 'occasional' ELSE 'walkin' END");
});

test('segmentCase bọc biểu thức trong ngoặc và từ chối biểu thức rỗng', () => {
  const text = S.segmentCase('COUNT(o.id)');
  assert.equal((text.match(/\(COUNT\(o\.id\)\)/g) || []).length, 2);
  for (const v of ['', '   ', null, undefined, 5, {}]) assert.throws(() => S.segmentCase(v), TypeError, String(v));
});

test("completedOrders chỉ đếm đơn 'completed' của đúng khách, tham số hoá", async () => {
  const src = fakeSource([{ c: 5 }]);
  assert.equal(await S.completedOrders(src, 42), 5);
  assert.equal(src.calls.length, 1);
  const call = src.calls[0];
  assert.equal(call.text, "SELECT COUNT(*) AS c FROM dbo.orders WHERE user_id = @uid AND status = 'completed';");
  assert.deepEqual(Object.keys(call.inputs), ['uid']);
  assert.equal(call.inputs.uid.type, sql.Int);
  assert.equal(call.inputs.uid.value, 42);
  assert.doesNotMatch(call.text, /42/);
  for (const s of ['pending', 'confirmed', 'processing', 'shipping', 'paid', 'shipped', 'cancelled']) {
    assert.doesNotMatch(call.text, new RegExp(`'${s}'`), s);
  }
  assert.doesNotMatch(call.text, /<>|NOT IN|\bIN \(/);
});

test('completedOrders trả 0 khi không có dòng nào', async () => {
  assert.equal(await S.completedOrders(fakeSource([]), 1), 0);
  assert.equal(await S.completedOrders(fakeSource([{ c: 0 }]), 1), 0);
});

test('segmentOfCustomer xếp nhóm từ số đơn completed', async () => {
  const cases = [[0, 'walkin'], [2, 'walkin'], [3, 'occasional'], [7, 'occasional'], [8, 'loyal']];
  for (const [count, segment] of cases) {
    const src = fakeSource([{ c: count }]);
    assert.equal(await S.segmentOfCustomer(src, 9), segment, String(count));
    assert.equal(src.calls.length, 1);
    assert.equal(src.calls[0].inputs.uid.value, 9);
  }
});

test('nguồn là pool hoặc transaction đều tạo request qua source.request()', async () => {
  const pool = fakeSource([{ c: 3 }]);
  pool.connect = async () => pool;
  const tx = fakeSource([{ c: 8 }]);
  tx.begin = async () => {};
  tx.commit = async () => {};
  assert.equal(await S.completedOrders(pool, 1), 3);
  assert.equal(await S.segmentOfCustomer(pool, 1), 'occasional');
  assert.equal(await S.completedOrders(tx, 1), 8);
  assert.equal(await S.segmentOfCustomer(tx, 1), 'loyal');
  assert.equal(pool.calls.length, 2);
  assert.equal(tx.calls.length, 2);
});

test('ngưỡng 3 và 8 chỉ khai báo một nơi trong customer-segments.js', () => {
  const src = fs.readFileSync(path.join(__dirname, '..', 'lib', 'customer-segments.js'), 'utf8');
  assert.equal((src.match(/\b3\b/g) || []).length, 1);
  assert.equal((src.match(/\b8\b/g) || []).length, 1);
  assert.match(src, /MIN_ORDERS = Object\.freeze\(\{ walkin: 0, occasional: 3, loyal: 8 \}\)/);
});
