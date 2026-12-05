'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const ph = require('../lib/price-hold');

const SECRET = 'k'.repeat(32);
const MIN = 60000;
const FROM = new Date('2026-12-10T08:07:00.000Z');
const CYCLE = (15 + 60) * MIN;
const RA = new Date(FROM.getTime() + 2 * CYCLE);
const RE = new Date(RA.getTime() + 15 * MIN);
const at = n => new Date(RA.getTime() + n);
const VERSION = { id: 21, flash_sale_id: 7, valid_from: FROM, valid_until: null, duration_min: 15 };
const CART = [{ product_id: 5, variant_id: 50, quantity: 2 }, { product_id: 0, variant_id: 1, quantity: 1 }];
const mk = (over = {}) => ph.issue({ uid: 3, saleId: 7, versionId: 21, roundAt: RA, issuedAt: at(MIN), cartLines: CART, ...over }, SECRET);
const check = (token, over = {}, secret = SECRET) =>
  ph.verify(token, { uid: 3, now: at(2 * MIN), cartLines: CART, version: VERSION, ...over }, secret);
const OK = { ok: true, saleId: 7, versionId: 21, roundEndsAt: RE };
const flip = (s, i) => s.slice(0, i) + (s[i] === 'A' ? 'B' : 'A') + s.slice(i + 1);
const signed = payload => {
  const part = Buffer.from(JSON.stringify(payload)).toString('base64url');
  return part + '.' + crypto.createHmac('sha256', SECRET).update(part).digest('base64url');
};
const payloadOf = t => JSON.parse(Buffer.from(t.split('.')[0], 'base64url').toString());

test('cấp vé v2 -> kiểm vé hợp lệ; payload chỉ v/uid/sid/vid/ra/iat/cs, không chứa giá', () => {
  const t = mk();
  assert.match(t, /^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/);
  assert.deepEqual(check(t), OK);
  const p = payloadOf(t);
  assert.deepEqual(Object.keys(p).sort(), ['cs', 'iat', 'ra', 'sid', 'uid', 'v', 'vid']);
  assert.deepEqual([p.v, p.uid, p.sid, p.vid, p.ra, p.iat], [2, 3, 7, 21, RA.getTime(), RA.getTime() + MIN]);
  assert.equal(ph.VERSION, 2);
  assert.doesNotMatch(Buffer.from(t.split('.')[0], 'base64url').toString(), /price/i);
});

test('chữ ký giỏ không phụ thuộc thứ tự dòng; đổi số lượng / thêm dòng / bỏ dòng -> CART_CHANGED', () => {
  const t = mk();
  assert.equal(check(t, { cartLines: [...CART].reverse() }).ok, true);
  assert.equal(ph.cartSignature([...CART].reverse()), ph.cartSignature(CART));
  for (const cartLines of [[{ ...CART[0], quantity: 3 }, CART[1]], [...CART, { product_id: 9, variant_id: 90, quantity: 1 }], [CART[0]], []]) {
    assert.deepEqual(check(t, { cartLines }), { ok: false, reason: 'CART_CHANGED' });
  }
});

test('sửa 1 ký tự payload hoặc chữ ký, ký bằng secret khác, payload giả -> BAD_SIGNATURE (so sánh timing-safe)', (t) => {
  const tok = mk(), [part, sig] = tok.split('.');
  for (const i of [0, 5, part.length - 1]) assert.equal(check(flip(part, i) + '.' + sig).reason, 'BAD_SIGNATURE', 'payload ' + i);
  for (const i of [0, 10, sig.length - 2]) assert.equal(check(part + '.' + flip(sig, i)).reason, 'BAD_SIGNATURE', 'chữ ký ' + i);
  assert.equal(check(tok, {}, 'x'.repeat(32)).reason, 'BAD_SIGNATURE');
  const forged = Buffer.from(JSON.stringify({ ...payloadOf(tok), iat: 0 })).toString('base64url');
  assert.equal(check(forged + '.' + sig).reason, 'BAD_SIGNATURE');
  assert.equal(check(part + '.' + sig.slice(0, -4)).reason, 'BAD_SIGNATURE', 'chữ ký ngắn hơn');
  const spy = t.mock.method(crypto, 'timingSafeEqual');
  check(tok);
  assert.equal(spy.mock.callCount(), 1);
});

test('sai uid / phiên bản không tồn tại / vid khác / vid thuộc chương trình khác', () => {
  const t = mk();
  assert.equal(check(t, { uid: 4 }).reason, 'UID_MISMATCH');
  assert.equal(check(t, { uid: '3' }).reason, 'UID_MISMATCH');
  assert.equal(check(t, { version: null }).reason, 'VERSION_MISMATCH');
  assert.equal(check(t, { version: { ...VERSION, id: 22 } }).reason, 'VERSION_MISMATCH');
  assert.equal(check(t, { version: { ...VERSION, flash_sale_id: 8 } }).reason, 'SALE_MISMATCH');
  assert.equal(check(mk({ saleId: 8 })).reason, 'SALE_MISMATCH');
});

test('ra lệch neo chu kỳ / trước valid_from / ngoài khoảng phiên bản -> ROUND_MISMATCH', () => {
  for (const ra of [at(1), at(-1), at(MIN), at(-15 * MIN), at(60 * MIN), new Date(FROM.getTime() - CYCLE)]) {
    assert.equal(check(mk({ roundAt: ra, issuedAt: new Date(ra.getTime() + 1) }), { now: new Date(ra.getTime() + 2) }).reason,
      'ROUND_MISMATCH', ra.toISOString());
  }
  assert.deepEqual(check(mk({ roundAt: FROM, issuedAt: FROM }), { now: FROM }),
    { ...OK, roundEndsAt: new Date(FROM.getTime() + 15 * MIN) }, 'vòng đầu = valid_from');
  assert.equal(check(mk(), { version: { ...VERSION, valid_until: RA } }).reason, 'ROUND_MISMATCH', 'ra = valid_until');
  assert.equal(check(mk(), { version: { ...VERSION, valid_until: at(-CYCLE) } }).reason, 'ROUND_MISMATCH');
  assert.deepEqual(check(mk(), { version: { ...VERSION, valid_until: at(1) } }), OK, 'ra < valid_until -> hợp lệ');
  assert.deepEqual(check(mk(), { version: { ...VERSION, valid_until: RE } }), OK, 'ngưng cuối vòng không cắt vé');
  assert.equal(check(mk(), { version: { ...VERSION, valid_from: new Date(FROM.getTime() + MIN) } }).reason, 'ROUND_MISMATCH',
    'đổi valid_from');
  assert.equal(check(mk(), { version: { ...VERSION, duration_min: 30 } }).reason, 'ROUND_MISMATCH', 'đổi thời lượng -> chu kỳ khác');
});

test('iat ngoài vòng [ra, ra + D) -> ISSUED_OUTSIDE_ROUND; biên đúng tới ms', () => {
  assert.equal(check(mk({ issuedAt: RA })).ok, true);
  assert.equal(check(mk({ issuedAt: at(-1) })).reason, 'ISSUED_OUTSIDE_ROUND');
  assert.equal(check(mk({ issuedAt: new Date(RE.getTime() - 1) })).ok, true);
  assert.equal(check(mk({ issuedAt: RE })).reason, 'ISSUED_OUTSIDE_ROUND');
  assert.equal(check(mk({ issuedAt: new Date(RE.getTime() + 1) })).reason, 'ISSUED_OUTSIDE_ROUND');
});

test('hạn giữ giá: đúng hết vòng + 10 phút bị từ chối, trừ 1 ms thì đạt; sau hết vòng vẫn dùng được trong 10 phút', () => {
  const t = mk();
  assert.equal(ph.HOLD_MS, 600000);
  assert.equal(check(t, { now: new Date(RE.getTime() + ph.HOLD_MS) }).reason, 'EXPIRED');
  assert.equal(check(t, { now: new Date(RE.getTime() + ph.HOLD_MS + 1) }).reason, 'EXPIRED');
  assert.deepEqual(check(t, { now: new Date(RE.getTime() + ph.HOLD_MS - 1) }), OK);
  assert.equal(check(t, { now: new Date(RE.getTime() + 1) }).ok, true);
  assert.equal(ph.holdUntil(RE).toISOString(), new Date(RE.getTime() + 10 * MIN).toISOString());
});

test('vé v1 (không vid / ra) bị từ chối dù chữ ký đúng -> BAD_VERSION; v2 thiếu / sai kiểu trường -> MALFORMED', () => {
  const v1 = signed({ v: 1, uid: 3, sid: 7, iat: RA.getTime() + MIN, cs: ph.cartSignature(CART) });
  assert.deepEqual(check(v1), { ok: false, reason: 'BAD_VERSION' });
  assert.equal(ph.peekVersionId(v1), null);
  const base = payloadOf(mk());
  for (const over of [{ vid: undefined }, { vid: '21' }, { vid: 0 }, { vid: 2147483648 }, { sid: undefined }, { ra: undefined },
    { ra: RA.getTime() + 0.5 }, { iat: undefined }, { iat: String(RA.getTime()) }]) {
    assert.deepEqual(check(signed({ ...base, ...over })), { ok: false, reason: 'MALFORMED' }, JSON.stringify(over));
  }
});

test('vé hỏng / thiếu / sai kiểu -> ok:false, không throw', () => {
  const t = mk();
  for (const bad of [undefined, null, '', 'abc', 'a.b.c', '.', t + '.x', t.replace('.', ''), 'x'.repeat(2000), 123, {}, ['a.b']]) {
    let r;
    assert.doesNotThrow(() => { r = check(bad); });
    assert.equal(r.ok, false, String(bad).slice(0, 20));
  }
  const notJson = Buffer.from('không phải json').toString('base64url');
  const sig = crypto.createHmac('sha256', SECRET).update(notJson).digest('base64url');
  assert.deepEqual(check(notJson + '.' + sig), { ok: false, reason: 'MALFORMED' });
  assert.deepEqual(check(t, { version: { ...VERSION, valid_from: 'x' } }), { ok: false, reason: 'MALFORMED' });
  assert.deepEqual(check(t, { now: 'x' }), { ok: false, reason: 'MALFORMED' });
});

test('thiếu secret / secret < 32 ký tự: không cấp vé, mọi vé không hợp lệ, cảnh báo đúng 1 lần, không throw', (t) => {
  const warn = t.mock.method(console, 'warn', () => {});
  assert.equal(ph.holdSecret({}), null);
  assert.equal(ph.holdSecret({ FLASH_HOLD_SECRET: 'x'.repeat(31) }), null);
  assert.equal(ph.holdSecret({ FLASH_HOLD_SECRET: '' }), null);
  assert.equal(warn.mock.callCount(), 1);
  assert.equal(ph.holdSecret({ FLASH_HOLD_SECRET: SECRET }), SECRET);
  assert.equal(ph.issue({ uid: 3, saleId: 7, versionId: 21, roundAt: RA, issuedAt: RA, cartLines: CART }, null), null);
  assert.deepEqual(check(mk(), {}, null), { ok: false, reason: 'NO_SECRET' });
});

test('peekVersionId: đọc vid trong payload (chưa tin), vé hỏng -> null, không throw; không còn peekSaleId', () => {
  assert.equal(ph.peekVersionId(mk()), 21);
  assert.equal(ph.peekVersionId(mk({ versionId: 2147483647 })), 2147483647);
  assert.equal(ph.peekSaleId, undefined);
  const enc = o => Buffer.from(JSON.stringify(o)).toString('base64url') + '.x';
  for (const bad of [undefined, null, '', '...', 'x'.repeat(2000), 5, enc({ vid: 0 }), enc({ vid: -1 }), enc({ vid: '7' }),
    enc({ vid: 1.5 }), enc({ vid: 2147483648 }), enc({ sid: 7 }), enc({}), Buffer.from('rác').toString('base64url') + '.x']) {
    assert.equal(ph.peekVersionId(bad), null, String(bad).slice(0, 20));
  }
});
