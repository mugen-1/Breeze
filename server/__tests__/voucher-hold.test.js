'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const vh = require('../lib/voucher-hold');
const ph = require('../lib/price-hold');

const SECRET = 'k'.repeat(32);
const KEY = vh.holdKey({ FLASH_HOLD_SECRET: SECRET });
const MIN = 60000;
const IAT = new Date('2026-12-12T09:00:00.000Z');
const at = n => new Date(IAT.getTime() + n);
const VOUCHER = {
  id: 9, code: 'SALE50K', label: 'Giảm 20% tối đa 50.000₫', percentOff: 20, maxDiscount: 50000, minSubtotal: 300000,
  audience: 'returning', minItems: 2, maxItems: 9, usageLimit: 100, perCustomerLimit: 1, isDefault: true, isActive: false,
};
const HELD = { ...VOUCHER, isDefault: false, isActive: true };
const DEFAULT5 = {
  id: 2, code: 'GIAMGIA5', label: 'Giảm 5% tổng đơn', percentOff: 5, maxDiscount: null, minSubtotal: 0, audience: 'returning',
  minItems: null, maxItems: 5, usageLimit: null, perCustomerLimit: null, isDefault: true, isActive: true,
};
const mk = (over = {}, key = KEY) => vh.issue({ uid: 3, voucher: VOUCHER, issuedAt: IAT, ...over }, key);
const check = (token, over = {}, key = KEY) => vh.verify(token, { uid: 3, code: 'SALE50K', now: at(MIN), ...over }, key);
const flip = (s, i) => s.slice(0, i) + (s[i] === 'A' ? 'B' : 'A') + s.slice(i + 1);
const payloadOf = t => JSON.parse(Buffer.from(t.split('.')[0], 'base64url').toString());
const signedPart = (part, key = KEY) => part + '.' + crypto.createHmac('sha256', key).update(part).digest('base64url');
const signed = (payload, key = KEY) => signedPart(Buffer.from(JSON.stringify(payload)).toString('base64url'), key);
const withT = over => { const p = payloadOf(mk()); return signed({ ...p, t: { ...p.t, ...over } }); };

test('issue rồi verify trả đúng voucher, đủ từng trường, isDefault = false, isActive = true', () => {
  const t = mk();
  assert.match(t, /^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/);
  assert.deepEqual(check(t), { ok: true, voucher: HELD });
  assert.deepEqual(Object.keys(check(t).voucher), ['id', 'code', 'label', 'percentOff', 'maxDiscount', 'minSubtotal', 'audience',
    'minItems', 'maxItems', 'usageLimit', 'perCustomerLimit', 'isDefault', 'isActive']);
  const p = payloadOf(t);
  assert.deepEqual(p, {
    v: 1, uid: 3, vid: 9, code: 'SALE50K', iat: IAT.getTime(),
    t: { p: 20, md: 50000, ms: 300000, a: 'returning', mi: 2, ma: 9, ul: 100, pc: 1, l: 'Giảm 20% tối đa 50.000₫' },
  });
  assert.equal(vh.VERSION, 1);
  assert.equal(vh.HOLD_MS, 10 * 60 * 1000);
  assert.equal(vh.MAX_TOKEN_LENGTH, 2048);
});

test('vé của mã mặc định giữ nguyên các trường NULL', () => {
  const t = mk({ voucher: DEFAULT5 });
  assert.deepEqual(check(t, { code: 'GIAMGIA5' }), { ok: true, voucher: { ...DEFAULT5, isDefault: false } });
});

test('holdKey: thiếu hoặc secret ngắn thì null; có thì là HMAC riêng, khác secret gốc', () => {
  assert.equal(vh.holdKey({}), null);
  assert.equal(vh.holdKey({ FLASH_HOLD_SECRET: 'k'.repeat(31) }), null);
  assert.equal(vh.holdKey({ FLASH_HOLD_SECRET: 123 }), null);
  assert.ok(Buffer.isBuffer(KEY));
  assert.equal(KEY.length, 32);
  assert.ok(!KEY.equals(Buffer.from(SECRET)));
  assert.ok(KEY.equals(crypto.createHmac('sha256', SECRET).update('breeze-voucher-hold').digest()));
  assert.ok(!KEY.equals(vh.holdKey({ FLASH_HOLD_SECRET: 'x'.repeat(32) })));
});

test('vé ký bằng secret gốc (không qua holdKey) hoặc vé giữ giá flash sale bị BAD_SIGNATURE', () => {
  assert.equal(check(mk({}, SECRET)).reason, 'BAD_SIGNATURE');
  const flash = ph.issue({ uid: 3, saleId: 7, versionId: 9, roundAt: IAT, issuedAt: IAT, cartLines: [] }, SECRET);
  assert.equal(check(flash).reason, 'BAD_SIGNATURE');
  assert.equal(vh.verify(mk(), { uid: 3, code: 'SALE50K', now: at(MIN) }, vh.holdKey({ FLASH_HOLD_SECRET: 'x'.repeat(32) })).reason, 'BAD_SIGNATURE');
});

test('sửa 1 ký tự payload hoặc chữ ký -> BAD_SIGNATURE (so sánh timing-safe)', (t) => {
  const tok = mk(), [part, sig] = tok.split('.');
  for (const i of [0, 5, part.length - 1]) assert.equal(check(flip(part, i) + '.' + sig).reason, 'BAD_SIGNATURE', 'payload ' + i);
  for (const i of [0, 10, sig.length - 2]) assert.equal(check(part + '.' + flip(sig, i)).reason, 'BAD_SIGNATURE', 'chữ ký ' + i);
  const forged = Buffer.from(JSON.stringify({ ...payloadOf(tok), t: { ...payloadOf(tok).t, p: 50 } })).toString('base64url');
  assert.equal(check(forged + '.' + sig).reason, 'BAD_SIGNATURE');
  assert.equal(check(part + '.' + sig.slice(0, -4)).reason, 'BAD_SIGNATURE', 'chữ ký ngắn hơn');
  const spy = t.mock.method(crypto, 'timingSafeEqual');
  check(tok);
  assert.equal(spy.mock.callCount(), 1);
});

test('sai uid -> UID_MISMATCH; sai code -> CODE_MISMATCH', () => {
  const t = mk();
  assert.equal(check(t, { uid: 4 }).reason, 'UID_MISMATCH');
  assert.equal(check(t, { uid: '3' }).reason, 'UID_MISMATCH');
  assert.equal(check(t, { uid: null }).reason, 'UID_MISMATCH');
  assert.equal(check(t, { code: 'SALE50' }).reason, 'CODE_MISMATCH');
  assert.equal(check(t, { code: '' }).reason, 'CODE_MISMATCH');
  assert.equal(check(t, { code: null }).reason, 'CODE_MISMATCH');
});

test('code khác hoa/thường hoặc có dấu cách vẫn khớp sau chuẩn hoá', () => {
  const t = mk();
  for (const code of ['sale50k', 'Sale50K', ' SALE50K ', 'sale 50k', 'S A L E 5 0 K', '\tsale50k\n']) {
    assert.deepEqual(check(t, { code }), { ok: true, voucher: HELD }, JSON.stringify(code));
  }
});

test('biên thời gian: iat + HOLD_MS - 1 còn hạn, iat + HOLD_MS hết hạn, iat > now + 60s chưa tới, iat = now + 60s hợp lệ', () => {
  const t = mk();
  assert.equal(check(t, { now: at(0) }).ok, true);
  assert.equal(check(t, { now: at(vh.HOLD_MS - 1) }).ok, true);
  assert.deepEqual(check(t, { now: at(vh.HOLD_MS) }), { ok: false, reason: 'EXPIRED' });
  assert.deepEqual(check(t, { now: at(vh.HOLD_MS + 5 * MIN) }), { ok: false, reason: 'EXPIRED' });
  assert.equal(check(t, { now: at(-MIN) }).ok, true);
  assert.deepEqual(check(t, { now: at(-MIN - 1) }), { ok: false, reason: 'NOT_YET' });
  assert.deepEqual(check(t, { now: at(-10 * MIN) }), { ok: false, reason: 'NOT_YET' });
});

test('now không phải Date hợp lệ -> MALFORMED', () => {
  const t = mk();
  for (const now of [undefined, null, IAT.getTime(), new Date('x')]) assert.equal(check(t, { now }).reason, 'MALFORMED', String(now));
});

test('MALFORMED: không phải chuỗi, rỗng, 3 phần, ký tự lạ, quá dài', () => {
  const t = mk();
  for (const bad of [null, undefined, 5, {}, '', '.', 'abc', t + '.x', 'a.b.c', 'ab$c.def', 'abc.de+f', 'abc.de/f', 'abc.de=', t + ' ']) {
    assert.deepEqual(check(bad), { ok: false, reason: 'MALFORMED' }, String(bad));
  }
  const long = 'A'.repeat(vh.MAX_TOKEN_LENGTH) + '.' + t.split('.')[1];
  assert.equal(check(long).reason, 'MALFORMED');
  assert.ok(signedPart('A'.repeat(vh.MAX_TOKEN_LENGTH - 44)).length <= vh.MAX_TOKEN_LENGTH);
  assert.notEqual(check(signedPart('A'.repeat(vh.MAX_TOKEN_LENGTH - 44))).reason, 'BAD_SIGNATURE');
});

test('MALFORMED: JSON hỏng, không phải object, thiếu hoặc sai kiểu trường (vé có chữ ký đúng)', () => {
  const p = payloadOf(mk());
  const cases = [
    signedPart(Buffer.from('{khong phai json').toString('base64url')),
    signed([1, 2]),
    signed('chuoi'),
    signed(null),
    signed({ ...p, uid: undefined }),
    signed({ ...p, uid: '3' }),
    signed({ ...p, uid: 0 }),
    signed({ ...p, uid: 1.5 }),
    signed({ ...p, vid: 0 }),
    signed({ ...p, vid: undefined }),
    signed({ ...p, iat: 0 }),
    signed({ ...p, iat: -1 }),
    signed({ ...p, iat: null }),
    signed({ ...p, code: 'sale50k' }),
    signed({ ...p, code: undefined }),
    signed({ ...p, v: '1' }),
    signed({ ...p, t: undefined }),
    signed({ ...p, t: [] }),
    withT({ p: 0 }),
    withT({ p: 51 }),
    withT({ p: 5.5 }),
    withT({ p: '5' }),
    withT({ a: 'vip' }),
    withT({ a: undefined }),
    withT({ l: '' }),
    withT({ l: 'x'.repeat(121) }),
    withT({ l: 5 }),
    withT({ md: 0 }),
    withT({ md: undefined }),
    withT({ ms: -1 }),
    withT({ ms: null }),
    withT({ mi: 0 }),
    withT({ ma: -2 }),
    withT({ ul: 0 }),
    withT({ pc: '1' }),
  ];
  cases.forEach((tok, i) => assert.deepEqual(check(tok), { ok: false, reason: 'MALFORMED' }, 'case ' + i));
  assert.equal(check(withT({ p: 1 })).ok, true);
  assert.equal(check(withT({ p: 50 })).ok, true);
  assert.equal(check(withT({ l: 'x'.repeat(120) })).ok, true);
  assert.equal(check(withT({ ms: 0, md: null, mi: null, ma: null, ul: null, pc: null, a: 'all' })).ok, true);
});

test('thứ tự lý do: BAD_VERSION -> UID_MISMATCH -> CODE_MISMATCH -> NOT_YET', () => {
  const p = payloadOf(mk());
  assert.equal(check(signed({ ...p, v: 2 }), { uid: 4, code: 'KHAC' }).reason, 'BAD_VERSION');
  assert.equal(check(mk(), { uid: 4, code: 'KHAC', now: at(-10 * MIN) }).reason, 'UID_MISMATCH');
  assert.equal(check(mk(), { code: 'KHAC', now: at(-10 * MIN) }).reason, 'CODE_MISMATCH');
  assert.equal(check(mk(), { now: at(-10 * MIN) }).reason, 'NOT_YET');
});

test('key null: issue trả null, verify trả NO_KEY', () => {
  assert.equal(mk({}, null), null);
  assert.equal(vh.issue({ uid: 3, voucher: VOUCHER, issuedAt: IAT }, undefined), null);
  assert.equal(vh.issue({ uid: 3, voucher: VOUCHER, issuedAt: IAT }), null);
  assert.deepEqual(check(mk(), {}, null), { ok: false, reason: 'NO_KEY' });
  assert.deepEqual(check('rac', {}, null), { ok: false, reason: 'NO_KEY' });
});

test('peekVoucherId đọc vid không xác thực; vé sai dạng trả null', () => {
  assert.equal(vh.peekVoucherId(mk()), 9);
  assert.equal(vh.peekVoucherId(mk({}, SECRET)), 9);
  assert.equal(vh.peekVoucherId(mk().split('.')[0]), 9);
  for (const bad of [null, undefined, 5, '', 'ab$c.def', 'A'.repeat(vh.MAX_TOKEN_LENGTH + 1),
    signedPart(Buffer.from('{hong').toString('base64url')), signed({ vid: 0 }), signed({ vid: '9' }), signed([9])]) {
    assert.equal(vh.peekVoucherId(bad), null, String(bad).slice(0, 30));
  }
});

test('applyHold: vé hợp lệ cùng id với mã đang có -> dùng voucher trong vé, trả lại đúng vé và hạn tính từ lúc cấp', () => {
  const t = mk();
  const live = { ...VOUCHER, percentOff: 5, isActive: false };
  assert.deepEqual(vh.applyHold(live, t, { uid: 3, code: 'sale50k', now: at(MIN) }, KEY),
    { voucher: HELD, held: { token: t, expiresAt: at(vh.HOLD_MS) }, ignored: null });
});

test('applyHold: không có vé, mã không còn, vé không hợp lệ hoặc khác id -> dùng dữ liệu hiện tại', () => {
  const t = mk(), live = { ...VOUCHER, percentOff: 5 };
  const ctx = { uid: 3, code: 'SALE50K', now: at(MIN) };
  assert.deepEqual(vh.applyHold(live, undefined, ctx, KEY), { voucher: live, held: null, ignored: null });
  assert.deepEqual(vh.applyHold(live, '', ctx, KEY), { voucher: live, held: null, ignored: null });
  assert.deepEqual(vh.applyHold(null, t, ctx, KEY), { voucher: null, held: null, ignored: null });
  assert.deepEqual(vh.applyHold(live, t, { ...ctx, uid: 4 }, KEY), { voucher: live, held: null, ignored: 'UID_MISMATCH' });
  assert.deepEqual(vh.applyHold(live, t, { ...ctx, now: at(vh.HOLD_MS) }, KEY), { voucher: live, held: null, ignored: 'EXPIRED' });
  assert.deepEqual(vh.applyHold(live, t, ctx, null), { voucher: live, held: null, ignored: 'NO_KEY' });
  assert.deepEqual(vh.applyHold(live, 'rac', ctx, KEY), { voucher: live, held: null, ignored: 'MALFORMED' });
  assert.deepEqual(vh.applyHold({ ...live, id: 10 }, t, ctx, KEY), { voucher: { ...live, id: 10 }, held: null, ignored: 'VOUCHER_MISMATCH' });
});

test('verify không lộ iat nội bộ', () => {
  assert.deepEqual(Object.keys(check(mk())).sort(), ['ok', 'voucher']);
});

const SEGMENT_NAMES = /walkin|occasional|loyal|vãng lai|không thường xuyên|thân thiết/i;
const SEGMENTED = { ...VOUCHER, id: 21, code: 'NHOMB15', label: 'Ưu đãi riêng 15%', audience: 'loyal', isDefault: false, isActive: true };
const segCtx = { uid: 3, code: 'NHOMB15', now: at(MIN) };

test('vé của voucher theo nhóm: payload giải mã ra không có tên nhóm, t.a là all', () => {
  for (const audience of ['walkin', 'occasional', 'loyal']) {
    const t = vh.issue({ uid: 3, voucher: { ...SEGMENTED, audience }, issuedAt: IAT }, KEY);
    const payload = payloadOf(t);
    assert.equal(payload.t.a, 'all', audience);
    assert.doesNotMatch(JSON.stringify(payload), SEGMENT_NAMES, audience);
    assert.doesNotMatch(Buffer.from(t.split('.')[0], 'base64url').toString(), SEGMENT_NAMES, audience);
    assert.equal(vh.verify(t, segCtx, KEY).voucher.audience, 'all');
  }
  for (const audience of ['all', 'new', 'returning']) {
    assert.equal(payloadOf(vh.issue({ uid: 3, voucher: { ...SEGMENTED, audience }, issuedAt: IAT }, KEY)).t.a, audience);
  }
});

test('vé của voucher theo nhóm: còn hạn thì dùng lại được dù khách đã đổi nhóm', () => {
  const { checkEligibility } = require('../lib/vouchers');
  const t = vh.issue({ uid: 3, voucher: SEGMENTED, issuedAt: IAT }, KEY);
  const r = vh.applyHold(SEGMENTED, t, { ...segCtx, now: at(vh.HOLD_MS - 1) }, KEY);
  assert.equal(r.ignored, null);
  const ctx = { subtotal: 500000, itemCount: 3, isFirstTime: false, segment: 'walkin' };
  assert.deepEqual(checkEligibility(r.voucher, ctx), { ok: true });
  assert.deepEqual(checkEligibility(r.voucher, { ...ctx, segment: undefined }), { ok: true });
});

test('vé của voucher theo nhóm: hết hạn thì kiểm lại theo voucher hiện tại; vé của khách khác bị từ chối', () => {
  const { checkEligibility } = require('../lib/vouchers');
  const t = vh.issue({ uid: 3, voucher: SEGMENTED, issuedAt: IAT }, KEY);
  const ctx = { subtotal: 500000, itemCount: 3, isFirstTime: false };
  const expired = vh.applyHold(SEGMENTED, t, { ...segCtx, now: at(vh.HOLD_MS) }, KEY);
  assert.deepEqual([expired.voucher, expired.ignored], [SEGMENTED, 'EXPIRED']);
  assert.deepEqual(checkEligibility(expired.voucher, { ...ctx, segment: 'occasional' }), { ok: false, reason: 'NOT_ELIGIBLE' });
  assert.deepEqual(checkEligibility(expired.voucher, { ...ctx, segment: 'loyal' }), { ok: true });
  const other = vh.applyHold(SEGMENTED, t, { ...segCtx, uid: 4 }, KEY);
  assert.deepEqual([other.voucher, other.ignored], [SEGMENTED, 'UID_MISMATCH']);
  assert.deepEqual(checkEligibility(other.voucher, { ...ctx, segment: 'walkin' }), { ok: false, reason: 'NOT_ELIGIBLE' });
  assert.equal(vh.verify(t, { ...segCtx, uid: 4 }, KEY).reason, 'UID_MISMATCH');
});
