'use strict';
const router = require('express').Router();
const { getPool } = require('../db');
const { requirePermission } = require('../middleware/requirePermission');
const { readDemand } = require('../lib/wishlist-demand');

router.use((req, res, next) => { res.set('Cache-Control', 'no-store'); next(); });

router.get('/', requirePermission('product:read'), async (req, res) => {
  try {
    res.json(await readDemand(await getPool()));
  } catch (err) {
    console.error('[admin-wishlist] list error:', err && err.message);
    res.status(500).json({ status: 'error', code: 'WISHLIST_ADMIN_ERROR', message: 'Không tải được danh sách yêu thích. Vui lòng thử lại' });
  }
});

module.exports = router;
