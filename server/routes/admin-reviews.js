'use strict';
// Mounted after the Admin router's Firebase and back-office middleware.
const router = require('express').Router();
const { requirePermission } = require('../middleware/requirePermission');
const { getPool } = require('../db');
const { parseId } = require('../lib/review-create');
const { ReviewError } = require('../lib/review-media');
const { parseAdminQuery, visibilityInput, listAdminReviews, adminReviewDetail, setReviewVisibility } = require('../lib/review-admin');
const { audit } = require('../lib/audit');
const { replyInput, createReply, updateReply, removeReply } = require('../lib/review-reply');
const { reviewVisibility, reviewReply } = require('../lib/user-review-audit');
const { notifyReviewReplied, removeReviewReplyNotification } = require('../lib/notification-sources');
router.use((req, res, next) => { res.set('Cache-Control', 'no-store'); next(); });
router.use(requirePermission('review:moderate')); // Mọi route dưới /api/admin/reviews.
function handle(action, status = 200) {
  return async (req, res) => {
    try { res.status(status).json(await action(req)); }
    catch (error) {
      if (error instanceof ReviewError) return res.status(error.status).json({ status: 'error', code: error.code, message: error.message });
      console.error('[admin-reviews] request failed:', error.code || 'server-error');
      res.status(500).json({ status: 'error', code: 'REVIEW_ADMIN_ERROR', message: 'Không xử lý được đánh giá. Vui lòng thử lại' });
    }
  };
}
function id(req) {
  const value = parseId(req.params.reviewId, 1);
  if (value === null) throw new ReviewError(400, 'REVIEW_INVALID_INPUT', 'Mã đánh giá không hợp lệ');
  return value;
}
function replyIdOf(req) {
  const value = parseId(req.params.replyId, 1);
  if (value === null) throw new ReviewError(400, 'REVIEW_INVALID_INPUT', 'Mã phản hồi không hợp lệ');
  return value;
}
router.get('/', handle(async req => { const options = parseAdminQuery(req.query); return listAdminReviews(await getPool(), options); }));
router.get('/:reviewId', handle(async req => { const rid = id(req); return adminReviewDetail(await getPool(), rid, req.user); }));
router.patch('/:reviewId/visibility', handle(async req => {
  const rid = id(req), hidden = visibilityInput(req.body);
  // Audit REVIEW_VISIBILITY trong cùng tx (hook onCommitting); đã đúng trạng thái đích -> lib không gọi hook -> 0 dòng.
  return setReviewVisibility(await getPool(), rid, hidden, { onCommitting: (tx, result, ctx) => audit(tx, req, {
    action: 'REVIEW_VISIBILITY', entityType: 'review', entityId: rid,
    ...reviewVisibility({ productId: ctx.product_id, wasHidden: ctx.before.isHidden, isHidden: result.isHidden }) }) });
}));
const REPLY_ACTIONS = { create: 'REVIEW_REPLY_CREATE', update: 'REVIEW_REPLY_UPDATE', delete: 'REVIEW_REPLY_DELETE' };
function onReplyChange(req, rid) {
  return async (tx, result, ctx) => {
    await audit(tx, req, {
      action: REPLY_ACTIONS[ctx.action], entityType: 'review', entityId: rid,
      ...reviewReply(ctx) });
    if (ctx.action === 'create') await notifyReviewReplied(tx, { userId: ctx.userId, reviewId: rid, productId: ctx.productId, replyId: ctx.replyId });
    if (ctx.action === 'delete') await removeReviewReplyNotification(tx, { reviewId: rid, replyId: ctx.replyId });
  };
}
router.post('/:reviewId/replies', handle(async req => {
  const rid = id(req), content = replyInput(req.body);
  return createReply(await getPool(), { reviewId: rid, actor: req.user, content, onCommitting: onReplyChange(req, rid) });
}, 201));
router.put('/:reviewId/replies/:replyId', handle(async req => {
  const rid = id(req), replyId = replyIdOf(req), content = replyInput(req.body);
  return updateReply(await getPool(), { reviewId: rid, replyId, actor: req.user, content, onCommitting: onReplyChange(req, rid) });
}));
router.delete('/:reviewId/replies/:replyId', handle(async req => {
  const rid = id(req), replyId = replyIdOf(req);
  return removeReply(await getPool(), { reviewId: rid, replyId, actor: req.user, onCommitting: onReplyChange(req, rid) });
}));
module.exports = router;
