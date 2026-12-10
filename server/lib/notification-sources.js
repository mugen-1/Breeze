'use strict';
const { createForUser, createForReviewers, removeForRef } = require('./notifications');

const ORDER_TYPES = Object.freeze(['order_status', 'order_shipping']);
const REVIEW_TYPES = Object.freeze(['review_new']);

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

function removeOrderNotifications(tx, orderId) {
  return removeForRef(tx, ORDER_TYPES, orderId);
}

function removeReviewNotifications(tx, reviewId) {
  return removeForRef(tx, REVIEW_TYPES, reviewId);
}

module.exports = {
  orderCodeText, notifyOrderStatus, notifyOrderShipping, notifyReviewCreated, removeOrderNotifications, removeReviewNotifications,
};
