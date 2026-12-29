'use strict';
const { sql } = require('../db');
const { ReviewError } = require('./review-media');
const { commitHook } = require('./commit-hook');

const MAX_REPLY = 1000;
const REPLIES_SQL = `SELECT rr.id,rr.content,rr.replied_by,rr.replied_role,rr.created_at,
    ru.id AS author_id,ru.display_name AS author_name
  FROM dbo.review_replies rr LEFT JOIN dbo.users ru ON ru.id=rr.replied_by
  WHERE rr.review_id=@rid ORDER BY rr.id;`;
const notFound = () => new ReviewError(404, 'REVIEW_NOT_FOUND', 'Không tìm thấy đánh giá');
const hiddenReview = () => new ReviewError(409, 'REVIEW_HIDDEN', 'Đánh giá đang ẩn nên không thể trả lời hoặc sửa phản hồi');
const replyNotFound = () => new ReviewError(404, 'REVIEW_REPLY_NOT_FOUND', 'Không tìm thấy phản hồi');
const forbidden = () => new ReviewError(403, 'REVIEW_REPLY_FORBIDDEN', 'Bạn chỉ được sửa hoặc xóa phản hồi do chính mình viết');

function canManageReply(actor, repliedBy) {
  if (actor.role === 'admin') return true;
  return actor.role === 'staff' && repliedBy != null && repliedBy === actor.id;
}

function replyInput(body) {
  if (!body || typeof body !== 'object' || Array.isArray(body) ||
      Object.keys(body).length !== 1 || typeof body.content !== 'string')
    throw new ReviewError(400, 'REVIEW_INVALID_INPUT', 'Chỉ nhận nội dung phản hồi');
  const content = body.content.trim();
  if (!content || content.length > MAX_REPLY)
    throw new ReviewError(400, 'REVIEW_INVALID_REPLY', 'Phản hồi phải có từ 1 đến 1000 ký tự');
  return content;
}

function repliesDto(rows, actor) {
  return rows.map(row => ({
    id: row.id,
    content: row.content,
    repliedAt: row.created_at,
    author: { displayName: row.author_name?.trim() || null, role: row.replied_role, deleted: row.author_id == null },
    canManage: canManageReply(actor, row.replied_by),
  }));
}

async function lockReview(tx, reviewId) {
  const found = (await new sql.Request(tx).input('rid', sql.Int, reviewId)
    .query('SELECT user_id FROM dbo.reviews WHERE id=@rid;')).recordset[0];
  if (!found) throw notFound();
  if (found.user_id != null) {
    await new sql.Request(tx).input('uid', sql.Int, found.user_id)
      .query('SELECT id FROM dbo.users WITH (UPDLOCK,HOLDLOCK) WHERE id=@uid;');
  }
  const row = (await new sql.Request(tx).input('rid', sql.Int, reviewId)
    .query('SELECT user_id,product_id,is_hidden FROM dbo.reviews WITH (UPDLOCK,HOLDLOCK) WHERE id=@rid;')).recordset[0];
  if (!row) throw notFound();
  return row;
}

async function findManagedReply(tx, reviewId, replyId, actor) {
  const row = (await new sql.Request(tx).input('rid', sql.Int, reviewId).input('reply', sql.Int, replyId)
    .query('SELECT content,replied_by FROM dbo.review_replies WHERE id=@reply AND review_id=@rid;')).recordset[0];
  if (!row) throw replyNotFound();
  if (!canManageReply(actor, row.replied_by)) throw forbidden();
  return row;
}

async function currentReplies(tx, reviewId, actor) {
  const { recordset } = await new sql.Request(tx).input('rid', sql.Int, reviewId).query(REPLIES_SQL);
  return { replies: repliesDto(recordset, actor) };
}

async function inTransaction(pool, work) {
  const tx = new sql.Transaction(pool);
  try {
    await tx.begin();
    const value = await work(tx);
    await tx.commit();
    return value;
  } catch (error) {
    try { await tx.rollback(); } catch (_) {}
    throw error;
  }
}

async function createReply(pool, { reviewId, actor, content, onCommitting }) {
  const hook = commitHook({ onCommitting });
  return inTransaction(pool, async tx => {
    const review = await lockReview(tx, reviewId);
    if (review.is_hidden) throw hiddenReview();
    const { id } = (await new sql.Request(tx).input('rid', sql.Int, reviewId)
      .input('content', sql.NVarChar(1000), content).input('author', sql.Int, actor.id).input('role', sql.VarChar(20), actor.role)
      .query(`INSERT INTO dbo.review_replies(review_id,content,replied_by,replied_role)
        OUTPUT INSERTED.id VALUES(@rid,@content,@author,@role);`)).recordset[0];
    const result = await currentReplies(tx, reviewId, actor);
    if (hook) await hook(tx, result, { action: 'create', replyId: id, userId: review.user_id, productId: review.product_id, before: null, after: content });
    return result;
  });
}

async function updateReply(pool, { reviewId, replyId, actor, content, onCommitting }) {
  const hook = commitHook({ onCommitting });
  return inTransaction(pool, async tx => {
    const review = await lockReview(tx, reviewId);
    if (review.is_hidden) throw hiddenReview();
    const { content: before } = await findManagedReply(tx, reviewId, replyId, actor);
    const changed = before !== content;
    if (changed) {
      await new sql.Request(tx).input('rid', sql.Int, reviewId).input('reply', sql.Int, replyId).input('content', sql.NVarChar(1000), content)
        .query('UPDATE dbo.review_replies SET content=@content WHERE id=@reply AND review_id=@rid;');
    }
    const result = await currentReplies(tx, reviewId, actor);
    if (hook && changed) await hook(tx, result, { action: 'update', replyId, userId: review.user_id, productId: review.product_id, before, after: content });
    return result;
  });
}

async function removeReply(pool, { reviewId, replyId, actor, onCommitting }) {
  const hook = commitHook({ onCommitting });
  return inTransaction(pool, async tx => {
    const review = await lockReview(tx, reviewId);
    const { content: before } = await findManagedReply(tx, reviewId, replyId, actor);
    await new sql.Request(tx).input('rid', sql.Int, reviewId).input('reply', sql.Int, replyId)
      .query('DELETE FROM dbo.review_replies WHERE id=@reply AND review_id=@rid;');
    const result = await currentReplies(tx, reviewId, actor);
    if (hook) await hook(tx, result, { action: 'delete', replyId, userId: review.user_id, productId: review.product_id, before, after: null });
    return result;
  });
}

module.exports = { REPLIES_SQL, canManageReply, replyInput, repliesDto, createReply, updateReply, removeReply };
