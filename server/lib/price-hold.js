'use strict';
const crypto = require('node:crypto');
const { BREAK_MINUTES } = require('./flash-sale');

const VERSION = 2;
const HOLD_MS = 10 * 60 * 1000;
const MIN_SECRET_LENGTH = 32;
const BREAK_MS = BREAK_MINUTES * 60000;
const INT_MAX = 2147483647;
let warned = false;

function holdSecret(env = process.env) {
  const s = env.FLASH_HOLD_SECRET;
  if (typeof s === 'string' && s.length >= MIN_SECRET_LENGTH) return s;
  if (!warned) {
    warned = true;
    console.warn('[price-hold] FLASH_HOLD_SECRET thiếu hoặc ngắn hơn ' + MIN_SECRET_LENGTH + ' ký tự: không cấp vé giữ giá Flash Sale');
  }
  return null;
}

function cartSignature(lines) {
  const text = (lines || []).map(l => [Number(l.product_id), Number(l.variant_id), Number(l.quantity)])
    .sort((a, b) => a[0] - b[0] || a[1] - b[1] || a[2] - b[2])
    .map(x => x.join(':')).join('\n');
  return crypto.createHash('sha256').update(text).digest('hex');
}

const sign = (part, secret) => crypto.createHmac('sha256', secret).update(part).digest('base64url');
const msOf = v => (v instanceof Date ? v.getTime() : NaN);
const isId = n => Number.isInteger(n) && n > 0 && n <= INT_MAX;

function issue({ uid, saleId, versionId, roundAt, issuedAt, cartLines }, secret) {
  if (!secret) return null;
  const payload = { v: VERSION, uid, sid: saleId, vid: versionId, ra: msOf(roundAt), iat: msOf(issuedAt), cs: cartSignature(cartLines) };
  const part = Buffer.from(JSON.stringify(payload)).toString('base64url');
  return part + '.' + sign(part, secret);
}

function verify(token, { uid, now, cartLines, version }, secret) {
  const no = reason => ({ ok: false, reason });
  if (!secret) return no('NO_SECRET');
  if (typeof token !== 'string' || token.length > 1024) return no('MALFORMED');
  const parts = token.split('.');
  if (parts.length !== 2 || !/^[A-Za-z0-9_-]+$/.test(parts[0]) || !/^[A-Za-z0-9_-]+$/.test(parts[1])) return no('MALFORMED');
  const given = Buffer.from(parts[1], 'base64url'), expected = Buffer.from(sign(parts[0], secret), 'base64url');
  if (given.length !== expected.length || !crypto.timingSafeEqual(given, expected)) return no('BAD_SIGNATURE');
  let p;
  try { p = JSON.parse(Buffer.from(parts[0], 'base64url').toString('utf8')); } catch (_) { return no('MALFORMED'); }
  if (!p || typeof p !== 'object' || p.v !== VERSION) return no('BAD_VERSION');
  if (!Number.isInteger(p.uid) || p.uid !== uid) return no('UID_MISMATCH');
  if (!isId(p.sid) || !isId(p.vid) || !Number.isInteger(p.ra) || !Number.isInteger(p.iat)) return no('MALFORMED');
  if (!version || version.id !== p.vid) return no('VERSION_MISMATCH');
  if (version.flash_sale_id !== p.sid) return no('SALE_MISMATCH');
  const fromMs = msOf(version.valid_from), nowMs = msOf(now);
  const untilMs = version.valid_until === null || version.valid_until === undefined ? null : msOf(version.valid_until);
  const durMs = Number(version.duration_min) * 60000;
  if (!Number.isFinite(fromMs) || !Number.isFinite(nowMs) || Number.isNaN(untilMs) || !Number.isInteger(version.duration_min)
    || version.duration_min <= 0) return no('MALFORMED');
  const cycleMs = durMs + BREAK_MS;
  if (p.ra < fromMs || (p.ra - fromMs) % cycleMs !== 0 || (untilMs !== null && !(p.ra < untilMs))) return no('ROUND_MISMATCH');
  const endsMs = p.ra + durMs;
  if (!(p.ra <= p.iat && p.iat < endsMs)) return no('ISSUED_OUTSIDE_ROUND');
  if (!(nowMs < endsMs + HOLD_MS)) return no('EXPIRED');
  if (typeof p.cs !== 'string' || p.cs !== cartSignature(cartLines)) return no('CART_CHANGED');
  return { ok: true, saleId: p.sid, versionId: p.vid, roundEndsAt: new Date(endsMs) };
}

const holdUntil = roundEndsAt => new Date(msOf(roundEndsAt) + HOLD_MS);

function peekVersionId(token) {
  if (typeof token !== 'string' || token.length > 1024) return null;
  const part = token.split('.')[0];
  if (!/^[A-Za-z0-9_-]+$/.test(part)) return null;
  try {
    const p = JSON.parse(Buffer.from(part, 'base64url').toString('utf8'));
    return p && isId(p.vid) ? p.vid : null;
  } catch (_) {
    return null;
  }
}

module.exports = { VERSION, HOLD_MS, MIN_SECRET_LENGTH, holdSecret, cartSignature, issue, verify, holdUntil, peekVersionId };
