'use strict';
const { sql } = require('../db');
const { ROLES } = require('./roles');
const { can } = require('./permissions');
const { ALL_STATUSES } = require('./order-state');
const { STEPS } = require('./shipping-state');
const { hub } = require('./notification-events');
const { isSegment, segmentCase } = require('./customer-segments');

const TYPES = Object.freeze(['order_status', 'order_shipping', 'review_new', 'voucher_new', 'back_in_stock', 'review_reply']);
const CUSTOMER_TYPES = Object.freeze(['order_status', 'order_shipping', 'voucher_new', 'back_in_stock', 'review_reply']);
const REVIEWER_TYPES = Object.freeze(['review_new']);
const REVIEW_PERMISSION = 'review:moderate';
const MAX_DATA_LENGTH = 1000;
const DEFAULT_LIMIT = 20;
const MAX_LIMIT = 50;
const BIGINT_MAX = 9223372036854775807n;
const INT_MAX = 2147483647;
const SEGMENT_OF_COMPLETED = segmentCase('c.completed');

class NotificationError extends Error {
  constructor(status, code, message) { super(message); this.status = status; this.code = code; }
}

const invalidInput = () => new NotificationError(400, 'NOTIFICATION_INVALID_INPUT', 'Tham số thông báo không hợp lệ');
const notFound = () => new NotificationError(404, 'NOTIFICATION_NOT_FOUND', 'Không tìm thấy thông báo');

const isPositiveInteger = value => Number.isSafeInteger(value) && value > 0;
const isOrderCode = value => typeof value === 'string' && value.length >= 1 && value.length <= 40;
const isOrderStatus = value => typeof value === 'string' && ALL_STATUSES.includes(value);
const isShippingStatus = value => typeof value === 'string' && (STEPS.includes(value) || value === 'cancelled');
const isRating = value => Number.isInteger(value) && value >= 1 && value <= 5;
const isVoucherCode = value => typeof value === 'string' && /^[A-Z0-9]{3,30}$/.test(value);
const isPercentOff = value => Number.isInteger(value) && value >= 1 && value <= 50;
const isMaxDiscount = value => value === null || isPositiveInteger(value);
const isProductId = value => Number.isInteger(value) && value >= 0 && value <= INT_MAX;
const isVariantSize = value => value === null || (typeof value === 'string' && value.length >= 1 && value.length <= 40);
const isColorLabel = value => value === null || (typeof value === 'string' && value.length >= 1 && value.length <= 80);

const SCHEMAS = Object.freeze({
  order_status: Object.freeze({
    orderCode: isOrderCode,
    status: isOrderStatus,
  }),
  order_shipping: Object.freeze({
    orderCode: isOrderCode,
    status: isOrderStatus,
    shippingStatus: isShippingStatus,
  }),
  review_new: Object.freeze({
    productId: isPositiveInteger,
    rating: isRating,
  }),
  voucher_new: Object.freeze({
    code: isVoucherCode,
    percentOff: isPercentOff,
    maxDiscount: isMaxDiscount,
  }),
  back_in_stock: Object.freeze({
    productId: isProductId,
    size: isVariantSize,
    color: isColorLabel,
  }),
  review_reply: Object.freeze({
    productId: isProductId,
    replyId: isPositiveInteger,
  }),
});

function checkType(type) {
  if (typeof type !== 'string' || !TYPES.includes(type)) throw new TypeError('Loại thông báo không hợp lệ');
}

function serialize(type, data) {
  checkType(type);
  const schema = SCHEMAS[type];
  if (data === null || typeof data !== 'object' || Array.isArray(data)) throw new TypeError('Dữ liệu thông báo phải là object');
  const proto = Object.getPrototypeOf(data);
  if (proto !== Object.prototype && proto !== null) throw new TypeError('Dữ liệu thông báo phải là object thuần');
  const expected = Object.keys(schema);
  const keys = Reflect.ownKeys(data);
  if (keys.length !== expected.length || !keys.every(key => typeof key === 'string' && expected.includes(key))) {
    throw new TypeError('Dữ liệu thông báo ' + type + ' sai danh sách trường');
  }
  const clean = {};
  for (const key of expected) {
    if (!schema[key](data[key])) throw new TypeError('Dữ liệu thông báo ' + type + ' sai giá trị ở trường ' + key);
    clean[key] = data[key];
  }
  const json = JSON.stringify(clean);
  if (typeof json !== 'string' || json.length > MAX_DATA_LENGTH) throw new TypeError('Dữ liệu thông báo vượt ' + MAX_DATA_LENGTH + ' ký tự');
  return json;
}

function checkRef(refId) {
  if (isPositiveInteger(refId)) return String(refId);
  if (typeof refId === 'string' && /^[1-9]\d{0,18}$/.test(refId) && BigInt(refId) <= BIGINT_MAX) return refId;
  throw new TypeError('refId không hợp lệ');
}

function checkUserId(userId) {
  if (!isPositiveInteger(userId) || userId > 2147483647) throw new TypeError('userId không hợp lệ');
  return userId;
}

function checkActor(user) {
  if (!user || typeof user !== 'object') throw new TypeError('user không hợp lệ');
  checkUserId(user.id);
  return user;
}

function parseBigId(value) {
  if (isPositiveInteger(value)) return String(value);
  if (typeof value === 'string' && /^[1-9]\d{0,18}$/.test(value) && BigInt(value) <= BIGINT_MAX) return value;
  throw invalidInput();
}

function parseLimit(value) {
  if (value === undefined || value === null) return DEFAULT_LIMIT;
  const number = typeof value === 'number' ? value : (typeof value === 'string' && /^[1-9]\d{0,9}$/.test(value) ? Number(value) : NaN);
  if (!Number.isSafeInteger(number) || number < 1 || number > MAX_LIMIT) throw invalidInput();
  return number;
}

function parseBefore(value) {
  if (value === undefined || value === null) return null;
  return parseBigId(value);
}

function visibleTypes(role) {
  if (role === 'customer') return [...CUSTOMER_TYPES];
  if (can(role, REVIEW_PERMISSION)) return [...REVIEWER_TYPES];
  return [];
}

function reviewerRoles() {
  return ROLES.filter(role => can(role, REVIEW_PERMISSION));
}

function inList(request, prefix, values, type) {
  return values.map((value, index) => {
    request.input(prefix + index, type, value);
    return '@' + prefix + index;
  }).join(', ');
}

function publishAfterCommit(tx, userIds) {
  const onCommit = () => {
    tx.removeListener('rollback', onRollback);
    for (const userId of userIds) hub.publish({ userId });
  };
  const onRollback = () => {
    tx.removeListener('commit', onCommit);
  };
  tx.once('commit', onCommit);
  tx.once('rollback', onRollback);
}

async function createForUser(tx, { userId, type, refId, data } = {}) {
  const json = serialize(type, data);
  if (userId === null || userId === undefined) return null;
  checkUserId(userId);
  const ref = checkRef(refId);
  const result = await new sql.Request(tx)
    .input('uid', sql.Int, userId)
    .input('type', sql.VarChar(30), type)
    .input('ref', sql.BigInt, ref)
    .input('data', sql.NVarChar(MAX_DATA_LENGTH), json)
    .query(`INSERT INTO dbo.notifications (user_id, type, ref_id, data)
      OUTPUT INSERTED.id
      VALUES (@uid, @type, @ref, @data);`);
  publishAfterCommit(tx, [userId]);
  return { id: String(result.recordset[0].id) };
}

async function createForReviewers(tx, { refId, data } = {}) {
  const type = 'review_new';
  const json = serialize(type, data);
  const ref = checkRef(refId);
  const roles = reviewerRoles();
  if (!roles.length) return { userIds: [] };
  const request = new sql.Request(tx)
    .input('type', sql.VarChar(30), type)
    .input('ref', sql.BigInt, ref)
    .input('data', sql.NVarChar(MAX_DATA_LENGTH), json);
  const roleList = inList(request, 'role', roles, sql.VarChar(20));
  const result = await request.query(`INSERT INTO dbo.notifications (user_id, type, ref_id, data)
    OUTPUT INSERTED.user_id
    SELECT u.id, @type, @ref, @data
    FROM dbo.users u
    WHERE u.role IN (${roleList}) AND u.IsBlacklisted = 0;`);
  const userIds = result.recordset.map(row => row.user_id);
  if (userIds.length) publishAfterCommit(tx, userIds);
  return { userIds };
}

async function createForCustomers(tx, { refId, data, segment } = {}) {
  const type = 'voucher_new';
  const json = serialize(type, data);
  const ref = checkRef(refId);
  if (segment !== undefined && !isSegment(segment)) throw new TypeError('Nhóm khách không hợp lệ');
  const request = new sql.Request(tx)
    .input('type', sql.VarChar(30), type)
    .input('ref', sql.BigInt, ref)
    .input('data', sql.NVarChar(MAX_DATA_LENGTH), json)
    .input('role', sql.VarChar(20), 'customer');
  if (segment !== undefined) request.input('segment', sql.VarChar(10), segment);
  const result = await request.query(segment === undefined
    ? `INSERT INTO dbo.notifications (user_id, type, ref_id, data)
      OUTPUT INSERTED.user_id
      SELECT u.id, @type, @ref, @data
      FROM dbo.users u
      WHERE u.role = @role;`
    : `INSERT INTO dbo.notifications (user_id, type, ref_id, data)
      OUTPUT INSERTED.user_id
      SELECT u.id, @type, @ref, @data
      FROM dbo.users u
      CROSS APPLY (SELECT COUNT(*) AS completed FROM dbo.orders o WHERE o.user_id = u.id AND o.status = 'completed') c
      WHERE u.role = @role AND ${SEGMENT_OF_COMPLETED} = @segment;`);
  const userIds = result.recordset.map(row => row.user_id);
  if (userIds.length) publishAfterCommit(tx, userIds);
  return { userIds };
}

async function createBackInStock(tx, entries) {
  if (!Array.isArray(entries)) throw new TypeError('entries phải là mảng');
  const type = 'back_in_stock';
  const prepared = entries.map(entry => {
    if (!entry || typeof entry !== 'object') throw new TypeError('entry không hợp lệ');
    if (!isPositiveInteger(entry.variantId) || entry.variantId > INT_MAX) throw new TypeError('variantId không hợp lệ');
    const json = serialize(type, { productId: entry.productId, size: entry.size, color: entry.color });
    return { variantId: entry.variantId, ref: checkRef(entry.variantId), json };
  });
  let created = 0;
  const users = new Set();
  for (const item of prepared) {
    const result = await new sql.Request(tx)
      .input('type', sql.VarChar(30), type)
      .input('ref', sql.BigInt, item.ref)
      .input('data', sql.NVarChar(MAX_DATA_LENGTH), item.json)
      .input('vid', sql.Int, item.variantId)
      .input('role', sql.VarChar(20), 'customer')
      .query(`INSERT INTO dbo.notifications (user_id, type, ref_id, data)
        OUTPUT INSERTED.user_id
        SELECT w.user_id, @type, @ref, @data
        FROM dbo.wishlists w
        JOIN dbo.users u ON u.id = w.user_id
        WHERE w.variant_id = @vid AND u.role = @role;`);
    created += result.recordset.length;
    for (const row of result.recordset) users.add(row.user_id);
  }
  const userIds = [...users];
  if (userIds.length) publishAfterCommit(tx, userIds);
  return { created, userIds };
}

async function list(pool, user, options = {}) {
  checkActor(user);
  const opts = options === null || typeof options !== 'object' ? {} : options;
  const before = parseBefore(opts.before);
  const limit = parseLimit(opts.limit);
  const types = visibleTypes(user.role);
  if (!types.length) return { items: [], nextBefore: null, unread: 0 };
  const request = pool.request()
    .input('uid', sql.Int, user.id)
    .input('fetch', sql.Int, limit + 1);
  if (before !== null) request.input('before', sql.BigInt, before);
  const typeList = inList(request, 'type', types, sql.VarChar(30));
  const page = before === null ? '' : ' AND n.id < @before';
  const result = await request.query(`
    SELECT TOP (@fetch) n.id, n.type, n.ref_id, n.data, n.read_at, n.created_at, p.name_vi, p.name_en
    FROM dbo.notifications n
    LEFT JOIN dbo.products p
      ON n.type = 'review_new' AND p.id = TRY_CAST(JSON_VALUE(n.data, '$.productId') AS INT)
        OR n.type = 'back_in_stock' AND p.id = TRY_CAST(JSON_VALUE(n.data, '$.productId') AS INT)
        OR n.type = 'review_reply' AND p.id = TRY_CAST(JSON_VALUE(n.data, '$.productId') AS INT)
    WHERE n.user_id = @uid AND n.type IN (${typeList})${page}
    ORDER BY n.id DESC
    OPTION (RECOMPILE);
    SELECT COUNT(*) AS unread FROM dbo.notifications
    WHERE user_id = @uid AND read_at IS NULL AND type IN (${typeList});`);
  const rows = result.recordsets[0].slice();
  const more = rows.length > limit;
  if (more) rows.length = limit;
  const items = rows.map(row => {
    const item = {
      id: String(row.id),
      type: row.type,
      refId: String(row.ref_id),
      data: JSON.parse(row.data),
      read: row.read_at !== null && row.read_at !== undefined,
      createdAt: row.created_at,
    };
    if (row.type === 'review_new' || row.type === 'back_in_stock' || row.type === 'review_reply') item.product = row.name_vi === null || row.name_vi === undefined ? null : { name: row.name_vi, nameEn: row.name_en };
    return item;
  });
  return { items, nextBefore: more ? items[items.length - 1].id : null, unread: Number(result.recordsets[1][0].unread) };
}

async function unreadCount(pool, user) {
  checkActor(user);
  const types = visibleTypes(user.role);
  if (!types.length) return 0;
  const request = pool.request().input('uid', sql.Int, user.id);
  const typeList = inList(request, 'type', types, sql.VarChar(30));
  const result = await request.query(`SELECT COUNT(*) AS unread FROM dbo.notifications
    WHERE user_id = @uid AND read_at IS NULL AND type IN (${typeList});`);
  return Number(result.recordset[0].unread);
}

async function markRead(pool, user, id) {
  checkActor(user);
  const notificationId = parseBigId(id);
  const types = visibleTypes(user.role);
  if (!types.length) throw notFound();
  const request = pool.request()
    .input('id', sql.BigInt, notificationId)
    .input('uid', sql.Int, user.id);
  const typeList = inList(request, 'type', types, sql.VarChar(30));
  const result = await request.query(`
    UPDATE dbo.notifications SET read_at = SYSUTCDATETIME()
    WHERE id = @id AND user_id = @uid AND read_at IS NULL AND type IN (${typeList});
    SELECT
      CAST(CASE WHEN EXISTS (SELECT 1 FROM dbo.notifications
        WHERE id = @id AND user_id = @uid AND type IN (${typeList})) THEN 1 ELSE 0 END AS BIT) AS owned,
      (SELECT COUNT(*) FROM dbo.notifications
        WHERE user_id = @uid AND read_at IS NULL AND type IN (${typeList})) AS unread;`);
  const changed = result.rowsAffected[0] > 0;
  const summary = result.recordset[0];
  if (!changed && !summary.owned) throw notFound();
  if (changed) hub.publish({ userId: user.id });
  return { id: notificationId, unread: Number(summary.unread) };
}

async function markAllRead(pool, user) {
  checkActor(user);
  const types = visibleTypes(user.role);
  if (!types.length) return { updated: 0, unread: 0 };
  const request = pool.request().input('uid', sql.Int, user.id);
  const typeList = inList(request, 'type', types, sql.VarChar(30));
  const result = await request.query(`
    UPDATE dbo.notifications SET read_at = SYSUTCDATETIME()
    WHERE user_id = @uid AND read_at IS NULL AND type IN (${typeList});
    SELECT COUNT(*) AS unread FROM dbo.notifications
    WHERE user_id = @uid AND read_at IS NULL AND type IN (${typeList});`);
  const updated = result.rowsAffected[0];
  if (updated > 0) hub.publish({ userId: user.id });
  return { updated, unread: Number(result.recordset[0].unread) };
}

async function removeForRef(tx, types, refId) {
  if (!Array.isArray(types) || !types.length) throw new TypeError('types phải là mảng không rỗng');
  for (const type of types) checkType(type);
  const unique = [...new Set(types)];
  const ref = checkRef(refId);
  const request = new sql.Request(tx).input('ref', sql.BigInt, ref);
  const typeList = inList(request, 'type', unique, sql.VarChar(30));
  const result = await request.query(`DELETE FROM dbo.notifications
    OUTPUT DELETED.user_id
    WHERE type IN (${typeList}) AND ref_id = @ref;`);
  const userIds = [...new Set(result.recordset.map(row => row.user_id))];
  if (userIds.length) publishAfterCommit(tx, userIds);
  return { deleted: result.rowsAffected[0], userIds };
}

async function removeForReply(tx, { reviewId, replyId } = {}) {
  const ref = checkRef(reviewId);
  if (!isPositiveInteger(replyId) || replyId > INT_MAX) throw new TypeError('replyId không hợp lệ');
  const result = await new sql.Request(tx)
    .input('type', sql.VarChar(30), 'review_reply')
    .input('ref', sql.BigInt, ref)
    .input('reply', sql.Int, replyId)
    .query(`DELETE FROM dbo.notifications
      OUTPUT DELETED.user_id
      WHERE type = @type AND ref_id = @ref AND TRY_CAST(JSON_VALUE(data, '$.replyId') AS INT) = @reply;`);
  const userIds = [...new Set(result.recordset.map(row => row.user_id))];
  if (userIds.length) publishAfterCommit(tx, userIds);
  return { deleted: result.rowsAffected[0], userIds };
}

module.exports = {
  NotificationError, TYPES, MAX_DATA_LENGTH,
  visibleTypes, createForUser, createForReviewers, createForCustomers, createBackInStock, list, unreadCount, markRead, markAllRead, removeForRef, removeForReply,
};
