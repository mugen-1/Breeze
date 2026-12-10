'use strict';
const router = require('express').Router();
const { getPool } = require('../db');
const { verifyFirebaseToken } = require('../middleware/auth');
const { unreadCount } = require('../lib/notifications');
const { customerUnread } = require('../lib/customer-support');
const { noStore, handle, handleStream, emptyQuery, actor, mountShared } = require('../middleware/notifications');
const { stream } = require('../middleware/notification-stream');

function customerOnly(req, res, next) {
  if (req.user.role !== 'customer') {
    return res.status(403).json({ status: 'error', code: 'NOTIFICATION_CUSTOMER_ONLY', message: 'Admin sử dụng thông báo quản trị' });
  }
  next();
}

router.use(noStore);
router.use(verifyFirebaseToken);
router.use(customerOnly);
router.get('/unread', handle(async req => {
  emptyQuery(req);
  const pool = await getPool(), user = actor(req);
  return { notifications: await unreadCount(pool, user), support: await customerUnread(pool, user.id) };
}));
router.get('/events', handleStream((req, res) => stream.open(req, res, { kind: 'customer', userId: req.user.id, role: req.user.role })));
mountShared(router);

module.exports = router;
