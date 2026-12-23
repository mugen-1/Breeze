'use strict';
const crypto = require('node:crypto');
const { holdSecret } = require('./price-hold');
const { normalizeCode, isValidCodeFormat, needsSegment } = require('./vouchers');

const VERSION = 1;
const HOLD_MS = 10 * 60 * 1000;
const MAX_TOKEN_LENGTH = 2048;
const SKEW_MS = 60 * 1000;
const INT_MAX = 2147483647;
const KEY_LABEL = 'breeze-voucher-hold';
const AUDIENCES = ['all', 'new', 'returning'];
const PART_RE = /^[A-Za-z0-9_-]+$/;

const sign = (part, key) => crypto.createHmac('sha256', key).update(part).digest('base64url');
const msOf = v => (v instanceof Date ? v.getTime() : NaN);
const isId = n => Number.isInteger(n) && n > 0 && n <= INT_MAX;
const isPositiveMs = n => Number.isSafeInteger(n) && n > 0;
const isLimit = n => n === null || (Number.isInteger(n) && n > 0 && n <= INT_MAX);
const isMin = n => Number.isInteger(n) && n >= 0 && n <= INT_MAX;

function holdKey(env = process.env) {
  const secret = holdSecret(env);
  if (!secret) return null;
  return crypto.createHmac('sha256', secret).update(KEY_LABEL).digest();
}

function issue({ uid, voucher, issuedAt }, key) {
  if (!key) return null;
  const payload = {
    v: VERSION,
    uid,
    vid: voucher.id,
    code: voucher.code,
    iat: msOf(issuedAt),
    t: {
      p: voucher.percentOff,
      md: voucher.maxDiscount,
      ms: voucher.minSubtotal,
      a: needsSegment(voucher) ? 'all' : voucher.audience,
      mi: voucher.minItems,
      ma: voucher.maxItems,
      ul: voucher.usageLimit,
      pc: voucher.perCustomerLimit,
      l: voucher.label,
    },
  };
  const part = Buffer.from(JSON.stringify(payload)).toString('base64url');
  return part + '.' + sign(part, key);
}

function splitToken(token) {
  if (typeof token !== 'string' || token.length > MAX_TOKEN_LENGTH) return null;
  const parts = token.split('.');
  if (parts.length !== 2 || !PART_RE.test(parts[0]) || !PART_RE.test(parts[1])) return null;
  return parts;
}

function parsePayload(part) {
  try {
    const p = JSON.parse(Buffer.from(part, 'base64url').toString('utf8'));
    return p && typeof p === 'object' && !Array.isArray(p) ? p : null;
  } catch (_) {
    return null;
  }
}

function wellFormed(p) {
  const t = p.t;
  return Number.isInteger(p.v)
    && isId(p.uid)
    && isId(p.vid)
    && isPositiveMs(p.iat)
    && isValidCodeFormat(p.code)
    && !!t && typeof t === 'object' && !Array.isArray(t)
    && Number.isInteger(t.p) && t.p >= 1 && t.p <= 50
    && isLimit(t.md)
    && isMin(t.ms)
    && AUDIENCES.includes(t.a)
    && isLimit(t.mi)
    && isLimit(t.ma)
    && isLimit(t.ul)
    && isLimit(t.pc)
    && typeof t.l === 'string' && t.l.length >= 1 && t.l.length <= 120;
}

function verify(token, ctx, key) {
  const r = inspect(token, ctx, key);
  return r.ok ? { ok: true, voucher: r.voucher } : r;
}

function applyHold(live, token, { uid, code, now }, key) {
  if (!live || token == null || token === '') return { voucher: live, held: null, ignored: null };
  const r = inspect(token, { uid, code, now }, key);
  if (!r.ok) return { voucher: live, held: null, ignored: r.reason };
  if (r.voucher.id !== live.id) return { voucher: live, held: null, ignored: 'VOUCHER_MISMATCH' };
  return { voucher: r.voucher, held: { token, expiresAt: new Date(r.iat + HOLD_MS) }, ignored: null };
}

function inspect(token, { uid, code, now }, key) {
  const no = reason => ({ ok: false, reason });
  if (!key) return no('NO_KEY');
  const parts = splitToken(token);
  if (!parts) return no('MALFORMED');
  const given = Buffer.from(parts[1], 'base64url'), expected = Buffer.from(sign(parts[0], key), 'base64url');
  if (given.length !== expected.length || !crypto.timingSafeEqual(given, expected)) return no('BAD_SIGNATURE');
  const p = parsePayload(parts[0]);
  if (!p || !wellFormed(p)) return no('MALFORMED');
  if (p.v !== VERSION) return no('BAD_VERSION');
  if (p.uid !== uid) return no('UID_MISMATCH');
  if (p.code !== normalizeCode(code)) return no('CODE_MISMATCH');
  const nowMs = msOf(now);
  if (!Number.isFinite(nowMs)) return no('MALFORMED');
  if (p.iat > nowMs + SKEW_MS) return no('NOT_YET');
  if (nowMs >= p.iat + HOLD_MS) return no('EXPIRED');
  const t = p.t;
  return {
    ok: true,
    iat: p.iat,
    voucher: {
      id: p.vid,
      code: p.code,
      label: t.l,
      percentOff: t.p,
      maxDiscount: t.md,
      minSubtotal: t.ms,
      audience: t.a,
      minItems: t.mi,
      maxItems: t.ma,
      usageLimit: t.ul,
      perCustomerLimit: t.pc,
      isDefault: false,
      isActive: true,
    },
  };
}

function peekVoucherId(token) {
  if (typeof token !== 'string' || token.length > MAX_TOKEN_LENGTH) return null;
  const part = token.split('.')[0];
  if (!PART_RE.test(part)) return null;
  const p = parsePayload(part);
  return p && isId(p.vid) ? p.vid : null;
}

module.exports = { VERSION, HOLD_MS, MAX_TOKEN_LENGTH, holdKey, issue, verify, applyHold, peekVoucherId };
