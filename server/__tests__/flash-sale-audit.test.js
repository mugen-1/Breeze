'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const realSql = require('mssql');

require.cache[require.resolve('../db')] = { exports: { sql: realSql } };
const { buildAuditRow } = require('../lib/audit');
const fa = require('../lib/flash-sale-audit');

const D = iso => new Date(iso);
const SALE = { id: 3, flash_sale_id: 3, version_no: 1, name: 'Sale 12.12', starts_at: D('2026-12-12T02:07:00Z'), duration_min: 30,
  valid_from: D('2026-12-12T02:07:00Z'), valid_until: null, created_by: 9, updated_by: 9, created_at: D('2026-12-01T00:00:00Z'),
  stop_requested_by: null, stop_requested_at: null, stopped_at: null };
const ITEMS = [{ product_id: 7, flash_price: 99000, name_vi: 'Áo', price: 200000, version_id: 11 }, { product_id: 0, flash_price: 50000 }];
const SORTED = [{ product_id: 0, flash_price: 50000 }, { product_id: 7, flash_price: 99000 }];
const SALE_OUT = { name: 'Sale 12.12', starts_at: '2026-12-12T02:07:00.000Z', duration_min: 30 };
const NEXT = D('2026-12-12T05:37:00Z');
const req = { user: { id: 9, email: 'admin@example.test', role: 'admin' }, ip: '203.0.113.9', socket: {}, headers: {} };
const logged = (action, snap) => {
  const r = buildAuditRow(req, { action, entityType: 'flash_sale', entityId: SALE.id, ...snap });
  return { before: r.before_json === null ? null : JSON.parse(r.before_json), after: JSON.parse(r.after_json) };
};
const keysDeep = v => (Array.isArray(v) ? v.flatMap(keysDeep)
  : v && typeof v === 'object' ? Object.entries(v).flatMap(([k, x]) => [k, ...keysDeep(x)]) : []);
const ALLOWED = new Set(['flash_sale', 'items', 'name', 'starts_at', 'duration_min', 'product_id', 'flash_price', 'effective_from',
  'status', 'stopped_at']);
const ISO_Z = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/;

test('danh sách trường cho phép', () => {
  assert.deepEqual([...fa.SALE_FIELDS], ['name', 'starts_at', 'duration_min']);
  assert.deepEqual([...fa.ITEM_FIELDS], ['product_id', 'flash_price']);
  assert.deepEqual([...fa.STOP_STATUSES], ['stopping', 'stopped']);
  assert.ok(Object.isFrozen(fa.SALE_FIELDS) && Object.isFrozen(fa.ITEM_FIELDS) && Object.isFrozen(fa.STOP_STATUSES));
  assert.deepEqual(Object.keys(fa).sort(),
    ['ITEM_FIELDS', 'SALE_FIELDS', 'STOP_STATUSES', 'createSnapshot', 'stopSnapshot', 'updateSnapshot']);
});

test('createSnapshot: before null; after { flash_sale: { name, starts_at ISO Z, duration_min }, items sắp theo product_id }', () => {
  const s = fa.createSnapshot(SALE, ITEMS);
  assert.deepEqual(s, { before: null, after: { flash_sale: SALE_OUT, items: SORTED } });
  assert.deepEqual(logged('FLASH_SALE_CREATE', s), s);
  assert.equal(ITEMS[0].product_id, 7, 'mảng gốc giữ nguyên thứ tự');
  assert.deepEqual(fa.createSnapshot({ name: 'A', starts_at: null }, []).after,
    { flash_sale: { name: 'A', starts_at: null, duration_min: null }, items: [] });
  assert.equal(fa.createSnapshot({ ...SALE, starts_at: '2026-12-12T09:07:00+07:00' }, []).after.flash_sale.starts_at,
    '2026-12-12T02:07:00.000Z', 'giờ ghi về UTC có Z');
});

test('updateSnapshot: cùng dạng + effective_from (ISO Z) ở after; items sắp theo product_id', () => {
  const changed = [{ product_id: 7, flash_price: 89000 }, { product_id: 0, flash_price: 50000 }];
  const s = fa.updateSnapshot(SALE, ITEMS, { ...SALE, duration_min: 45 }, changed, NEXT);
  assert.deepEqual(s, {
    before: { flash_sale: SALE_OUT, items: SORTED },
    after: { flash_sale: { ...SALE_OUT, duration_min: 45 }, items: [{ product_id: 0, flash_price: 50000 }, { product_id: 7, flash_price: 89000 }],
      effective_from: '2026-12-12T05:37:00.000Z' } });
  assert.match(s.after.effective_from, ISO_Z);
});

test('updateSnapshot qua buildAuditRow: chỉ khoá đổi + effective_from; đổi tên -> flash_sale; đổi giá -> items', () => {
  const changed = [{ product_id: 7, flash_price: 89000 }, { product_id: 0, flash_price: 50000 }];
  assert.deepEqual(logged('FLASH_SALE_UPDATE', fa.updateSnapshot(SALE, ITEMS, SALE, changed, NEXT)), {
    before: { items: SORTED },
    after: { items: [{ product_id: 0, flash_price: 50000 }, { product_id: 7, flash_price: 89000 }], effective_from: '2026-12-12T05:37:00.000Z' } });
  assert.deepEqual(logged('FLASH_SALE_UPDATE', fa.updateSnapshot(SALE, ITEMS, { ...SALE, name: 'Sale Tết' }, ITEMS, NEXT)), {
    before: { flash_sale: SALE_OUT },
    after: { flash_sale: { ...SALE_OUT, name: 'Sale Tết' }, effective_from: '2026-12-12T05:37:00.000Z' } });
});

test('sửa tại chỗ bản đang chờ: before = bản chờ cũ; đổi starts_at -> effective_from = giờ mới', () => {
  const pendingOld = { ...SALE, starts_at: D('2026-12-12T02:07:00Z') };
  const pendingNew = { ...SALE, starts_at: D('2026-12-12T02:30:00Z') };
  const s = logged('FLASH_SALE_UPDATE', fa.updateSnapshot(pendingOld, ITEMS, pendingNew, ITEMS, pendingNew.starts_at));
  assert.deepEqual(s, { before: { flash_sale: SALE_OUT },
    after: { flash_sale: { ...SALE_OUT, starts_at: '2026-12-12T02:30:00.000Z' }, effective_from: '2026-12-12T02:30:00.000Z' } });
});

test('không đổi gì (kể cả gửi lại items khác thứ tự, trường ngoài danh sách khác) -> diff {} / {}', () => {
  const s = fa.updateSnapshot(SALE, ITEMS, { ...SALE, updated_by: 1, version_no: 2, valid_from: NEXT }, [...ITEMS].reverse(), NEXT);
  assert.ok(!('effective_from' in s.after), 'không đổi -> không ghi effective_from');
  assert.deepEqual(logged('FLASH_SALE_UPDATE', s), { before: {}, after: {} });
});

test('stopSnapshot: before { status }, after { status stopping | stopped, stopped_at ISO Z }', () => {
  const at = D('2026-12-12T02:37:00.123Z');
  const stopping = fa.stopSnapshot('active', 'stopping', at);
  assert.deepEqual(stopping, { before: { flash_sale: { status: 'active' } },
    after: { flash_sale: { status: 'stopping', stopped_at: '2026-12-12T02:37:00.123Z' } } });
  assert.deepEqual(logged('FLASH_SALE_STOP', stopping), stopping);
  const stopped = fa.stopSnapshot('scheduled', 'stopped', at);
  assert.deepEqual(logged('FLASH_SALE_STOP', stopped), { before: { flash_sale: { status: 'scheduled' } },
    after: { flash_sale: { status: 'stopped', stopped_at: '2026-12-12T02:37:00.123Z' } } });
  for (const bad of ['cancelled', 'ended', 'active', '', undefined]) {
    assert.throws(() => fa.stopSnapshot('active', bad, at), /trạng thái sau khi ngưng không hợp lệ/, String(bad));
  }
});

test('action cũ FLASH_SALE_CANCEL / FLASH_SALE_END bị buildAuditRow từ chối', () => {
  for (const action of ['FLASH_SALE_CANCEL', 'FLASH_SALE_END']) {
    assert.throws(() => logged(action, fa.stopSnapshot('active', 'stopping', NEXT)), /action không hợp lệ/, action);
  }
});

test('không có khoá ngoài danh sách cho phép (không người thao tác, id, created_at, giá gốc, version…) — quét cả dòng log', () => {
  const changed = [{ product_id: 7, flash_price: 1 }];
  const all = [['FLASH_SALE_CREATE', fa.createSnapshot(SALE, ITEMS)],
    ['FLASH_SALE_UPDATE', fa.updateSnapshot(SALE, ITEMS, { ...SALE, name: 'B', duration_min: 15 }, changed, NEXT)],
    ['FLASH_SALE_STOP', fa.stopSnapshot('active', 'stopping', NEXT)]];
  for (const [action, s] of all) {
    for (const v of [s, logged(action, s)]) {
      assert.deepEqual(keysDeep(v).filter(k => !ALLOWED.has(k) && k !== 'before' && k !== 'after'), [], action);
    }
  }
});
