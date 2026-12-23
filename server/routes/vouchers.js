const express = require('express');
const router = express.Router();
const { getPool } = require('../db');
const { verifyFirebaseToken } = require('../middleware/auth');
const { buildUserActionLimiter } = require('../middleware/security');
const {
  findByCode, listActive, usageCounts, usageCountsByVoucher, calcDiscount, isFirstTimeCustomer,
  needsCustomerHistory, needsSegment, needsUsage, checkEligibility,
} = require('../lib/vouchers');
const { segmentOfCustomer } = require('../lib/customer-segments');
const { holdKey, issue, applyHold, HOLD_MS } = require('../lib/voucher-hold');

const { priceCart } = require('../lib/cart-pricing');
const { sqlNow } = require('../lib/flash-sale-db');

const vnd = n => Math.max(0, Math.round(Number(n) || 0)).toLocaleString('vi-VN');

const FAIL_MESSAGE = {
  NOT_FOUND:       'Mã giảm giá không hợp lệ',
  INACTIVE:        'Mã giảm giá đã ngưng áp dụng',
  EMPTY_CART:      'Giỏ hàng trống, không thể áp dụng mã',
  NOT_FIRST_ORDER: 'Mã này chỉ dành cho khách hàng mua lần đầu',
  RETURNING_ONLY:  'Mã này chỉ dành cho khách đã từng đặt hàng',
  TOO_FEW_ITEMS:   (c) => `Mã này chỉ áp dụng cho đơn từ ${c.limit} sản phẩm trở lên`,
  TOO_MANY_ITEMS:  (c) => `Mã này chỉ áp dụng cho đơn tối đa ${c.limit} sản phẩm`,
  MIN_SUBTOTAL:    (c) => `Đơn hàng cần thêm ${vnd(c.missing)}₫ để áp dụng mã`,
  USAGE_LIMIT:     'Mã giảm giá đã hết lượt sử dụng',
  CUSTOMER_LIMIT:  (c) => `Bạn đã dùng mã này đủ ${c.limit} lần`,
  NOT_ELIGIBLE:    'Bạn chưa đủ điều kiện dùng mã này',
};

function fail(check) {
  const m = FAIL_MESSAGE[check.reason];
  const message = (typeof m === 'function' ? m(check) : m) || 'Không thể áp dụng mã giảm giá';
  const body = { valid: false, reason: check.reason, message };
  if (check.reason === 'MIN_SUBTOTAL') body.missing = check.missing;
  return body;
}

async function cartTotals(pool, userId, token, now) {
  const cart = await priceCart(pool, { uid: userId, now, token });
  return { subtotal: Math.round(Number(cart.subtotal)), itemCount: cart.itemCount };
}

const NO_USAGE = { total: 0, byUser: 0 };

function missingOf(check, itemCount) {
  if (check.reason === 'TOO_FEW_ITEMS') return check.limit - itemCount;
  if (check.reason === 'MIN_SUBTOTAL') return check.missing;
  return null;
}

function toAvailable(voucher, ctx) {
  const check = checkEligibility(voucher, ctx);
  return {
    code: voucher.code,
    label: voucher.label,
    percentOff: voucher.percentOff,
    maxDiscount: voucher.maxDiscount,
    minItems: voucher.minItems,
    maxItems: voucher.maxItems,
    audience: needsSegment(voucher) ? null : voucher.audience,
    eligible: check.ok,
    reason: check.ok ? null : check.reason,
    missing: check.ok ? null : missingOf(check, ctx.itemCount),
    estimatedDiscount: check.ok ? calcDiscount(voucher, ctx.subtotal) : null,
  };
}

function byAvailability(a, b) {
  if (a.eligible !== b.eligible) return a.eligible ? -1 : 1;
  if (a.percentOff !== b.percentOff) return b.percentOff - a.percentOff;
  return a.code < b.code ? -1 : a.code > b.code ? 1 : 0;
}

const validateLimiter = buildUserActionLimiter({
  windowMs: 60 * 1000,
  limit: 20,
  message: 'Bạn thử mã giảm giá quá nhiều lần, vui lòng đợi một phút rồi thử lại',
});

const availableLimiter = buildUserActionLimiter({
  windowMs: 60 * 1000,
  limit: 60,
  message: 'Bạn tải danh sách mã giảm giá quá nhiều lần, vui lòng đợi một phút rồi thử lại',
});

router.use(verifyFirebaseToken);

router.get('/available', availableLimiter, async (req, res) => {
  res.set('Cache-Control', 'no-store');
  const uid = req.user.id;
  try {
    const pool = await getPool();
    const active = await listActive(pool);
    const now = await sqlNow(pool);
    const { subtotal, itemCount } = await cartTotals(pool, uid, req.get('X-Price-Hold-Token'), now);
    const isFirstTime = active.some(needsCustomerHistory) ? await isFirstTimeCustomer(uid, pool) : false;
    const segment = active.some(needsSegment) ? await segmentOfCustomer(pool, uid) : null;
    const usage = await usageCountsByVoucher(pool, active.filter(needsUsage).map(v => v.id), uid);
    const vouchers = active.map(v => {
      const used = usage.get(v.id) || NO_USAGE;
      return toAvailable(v, { subtotal, itemCount, isFirstTime, segment, usedTotal: used.total, usedByUser: used.byUser });
    }).sort(byAvailability);
    return res.json({ vouchers });
  } catch (err) {
    console.error('[vouchers] available error:', err.message);
    return res.status(500).json({ status: 'error', message: 'Không tải được danh sách mã giảm giá' });
  }
});

router.post('/validate', validateLimiter, async (req, res) => {
  const body = req.body || {};
  const rawCode = body.code;
  const uid = req.user.id;

  let pool;
  try {
    pool = await getPool();
  } catch (err) {
    console.error('[vouchers] pool error:', err.message);
    return res.status(500).json({ status: 'error', message: 'Lỗi kết nối cơ sở dữ liệu' });
  }

  try {
    const live = await findByCode(pool, rawCode);
    if (!live) {
      console.warn('[vouchers] validate FAIL NOT_FOUND uid=%s code=%j', uid, rawCode);
      return res.json(fail({ reason: 'NOT_FOUND' }));
    }

    const now = await sqlNow(pool);
    const key = holdKey();
    const { voucher, held, ignored } = applyHold(live, body.voucherHoldToken, { uid, code: rawCode, now }, key);
    if (ignored) console.warn('[vouchers] hold IGNORED %s uid=%s code=%s', ignored, uid, live.code);

    const { subtotal, itemCount } = await cartTotals(pool, uid, body.priceHoldToken, now);
    const isFirstTime = needsCustomerHistory(voucher) ? await isFirstTimeCustomer(uid, pool) : false;
    const segment = needsSegment(voucher) ? await segmentOfCustomer(pool, uid) : null;
    const used = needsUsage(voucher) ? await usageCounts(pool, voucher.id, uid) : { total: 0, byUser: 0 };
    const check = checkEligibility(voucher, {
      subtotal, itemCount, isFirstTime, segment, usedTotal: used.total, usedByUser: used.byUser,
    });
    if (!check.ok) {
      console.warn('[vouchers] validate FAIL %s uid=%s code=%s items=%s', check.reason, uid, voucher.code, itemCount);
      return res.json(fail(check));
    }

    const discountAmount = calcDiscount(voucher, subtotal);
    const voucherHoldToken = held ? held.token : issue({ uid, voucher, issuedAt: now }, key);
    const holdExpiresAt = held ? held.expiresAt : (voucherHoldToken ? new Date(now.getTime() + HOLD_MS) : null);
    return res.json({
      valid: true,
      code: voucher.code,
      label: voucher.label,
      percentOff: voucher.percentOff,
      discountAmount,
      subtotal,
      total: Math.max(0, subtotal - discountAmount),
      voucherHoldToken,
      holdExpiresAt: holdExpiresAt ? holdExpiresAt.toISOString() : null,
    });
  } catch (err) {
    console.error('[vouchers] validate error:', err.message);
    return res.status(500).json({ status: 'error', message: 'Không kiểm tra được mã giảm giá' });
  }
});

module.exports = router;
