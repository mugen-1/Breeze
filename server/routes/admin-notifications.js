'use strict';
const router = require('express').Router();
const { getPool } = require('../db');
const { requireAnyPermission } = require('../middleware/requirePermission');
const { unreadCount } = require('../lib/notifications');
const { adminUnread } = require('../lib/customer-support');
const { can } = require('../lib/permissions');
const { noStore, handle, handleStream, emptyQuery, actor, mountShared } = require('../middleware/notifications');
const { stream } = require('../middleware/notification-stream');

const SUPPORT_PERMISSION = 'support:reply';
const guard = requireAnyPermission('review:moderate', SUPPORT_PERMISSION);

router.use(noStore);
router.get('/unread', guard, handle(async req => {
  emptyQuery(req);
  const pool = await getPool(), user = actor(req);
  return {
    notifications: await unreadCount(pool, user),
    support: can(user.role, SUPPORT_PERMISSION) ? await adminUnread(pool) : null,
  };
}));
router.get('/events', guard, handleStream((req, res) => stream.open(req, res, { kind: 'admin', userId: req.user.id, role: req.user.role })));
mountShared(router, [guard]);

module.exports = router;
