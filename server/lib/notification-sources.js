'use strict';
const { createForUser, createForReviewers, createForCustomers, removeForRef, removeForReply } = require('./notifications');
const { isSegment } = require('./customer-segments');

const ORDER_TYPES = Object.freeze(['order_status', 'order_shipping']);
const REVIEW_TYPES = Object.freeze(['review_new', 'review_reply']);

function orderCodeText(orderCode, orderId) {
  return String(orderCode === null || orderCode === undefined ? orderId : orderCode);
}

function notifyOrderStatus(tx, { userId, orderId, orderCode, status }) {
  return createForUser(tx, {
    userId,
    type: 'order_status',
    refId: orderId,
    data: { orderCode: orderCodeText(orderCode, orderId), status },
  });
}

function notifyOrderShipping(tx, { userId, orderId, orderCode, status, shippingStatus }) {
  return createForUser(tx, {
    userId,
    type: 'order_shipping',
    refId: orderId,
    data: { orderCode: orderCodeText(orderCode, orderId), status, shippingStatus },
  });
}

function notifyReviewCreated(tx, { reviewId, productId, rating }) {
  return createForReviewers(tx, { refId: reviewId, data: { productId, rating } });
}

function notifyReviewReplied(tx, { userId, reviewId, productId, replyId }) {
  return createForUser(tx, { userId, type: 'review_reply', refId: reviewId, data: { productId, replyId } });
}

async function notifyVoucherCreated(tx, { voucherId, code, percentOff, maxDiscount, isActive, audience }) {
  if (isActive !== true) return 0;
  const options = { refId: voucherId, data: { code, percentOff, maxDiscount } };
  if (isSegment(audience)) options.segment = audience;
  const { userIds } = await createForCustomers(tx, options);
  return userIds.length;
}

function removeOrderNotifications(tx, orderId) {
  return removeForRef(tx, ORDER_TYPES, orderId);
}

function removeReviewNotifications(tx, reviewId) {
  return removeForRef(tx, REVIEW_TYPES, reviewId);
}

function removeReviewReplyNotification(tx, { reviewId, replyId }) {
  return removeForReply(tx, { reviewId, replyId });
}

module.exports = {
  orderCodeText, notifyOrderStatus, notifyOrderShipping, notifyReviewCreated, notifyReviewReplied, notifyVoucherCreated,
  removeOrderNotifications, removeReviewNotifications, removeReviewReplyNotification,
};
