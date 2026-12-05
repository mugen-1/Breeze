'use strict';
const router = require('express').Router();
const { getPool } = require('../db');
const { verifyFirebaseToken } = require('../middleware/auth');
const { buildUserActionLimiter } = require('../middleware/security');
const { priceCart } = require('../lib/cart-pricing');
const { sqlNow } = require('../lib/flash-sale-db');
const ph = require('../lib/price-hold');

const holdLimiter = buildUserActionLimiter({
  windowMs: 60 * 1000,
  limit: 20,
  message: 'Bạn thao tác quá nhiều lần, vui lòng đợi một phút rồi thử lại',
});

router.use(verifyFirebaseToken);

router.post('/price-hold', holdLimiter, async (req, res) => {
  res.set('Cache-Control', 'no-store');
  try {
    const pool = await getPool();
    const now = await sqlNow(pool);
    const cart = await priceCart(pool, { uid: req.user.id, now, token: null });
    const round = cart.liveRound;
    const secret = round ? ph.holdSecret() : null;
    const token = round ? ph.issue({ uid: req.user.id, saleId: round.saleId, versionId: round.versionId, roundAt: round.roundAt,
      issuedAt: now, cartLines: cart.lines }, secret) : null;
    res.json({ token, hold_until: token ? ph.holdUntil(round.endsAt).toISOString() : null,
      items: cart.lines, subtotal: cart.subtotal });
  } catch (err) {
    console.error('[checkout] price-hold error:', err.message);
    res.status(500).json({ status: 'error', message: 'Không tải được giá giỏ hàng' });
  }
});

module.exports = router;
