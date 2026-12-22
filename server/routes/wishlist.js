'use strict';
const router = require('express').Router();
const { getPool } = require('../db');
const { verifyFirebaseToken } = require('../middleware/auth');
const { buildUserActionLimiter } = require('../middleware/security');
const { WishlistError, parseVariantId, listIds, list, like, unlike } = require('../lib/wishlists');

const actionLimiter = buildUserActionLimiter({ windowMs: 60 * 1000, limit: 60 });

function noStore(req, res, next) {
  res.set('Cache-Control', 'no-store');
  next();
}

function customerOnly(req, res, next) {
  if (req.user.role !== 'customer') {
    return res.status(403).json({ status: 'error', code: 'WISHLIST_CUSTOMER_ONLY', message: 'Chỉ khách hàng dùng được danh sách yêu thích' });
  }
  next();
}

function handle(name, action) {
  return async (req, res) => {
    try {
      res.json(await action(req));
    } catch (err) {
      if (err instanceof WishlistError) {
        return res.status(err.status).json({ status: 'error', code: err.code, message: err.message });
      }
      console.error('[wishlist] ' + name + ' error:', err && err.message);
      res.status(500).json({ status: 'error', code: 'WISHLIST_ERROR', message: 'Không xử lý được danh sách yêu thích. Vui lòng thử lại' });
    }
  };
}

router.use(noStore);
router.use(verifyFirebaseToken);
router.use(customerOnly);

router.get('/ids', handle('ids', async req => listIds(await getPool(), req.user.id)));
router.get('/', handle('list', async req => list(await getPool(), req.user.id)));
router.put('/:variantId', actionLimiter, handle('like', async req => {
  const variantId = parseVariantId(req.params.variantId);
  return like(await getPool(), req.user.id, variantId);
}));
router.delete('/:variantId', actionLimiter, handle('unlike', async req => {
  const variantId = parseVariantId(req.params.variantId);
  return unlike(await getPool(), req.user.id, variantId);
}));

module.exports = router;
