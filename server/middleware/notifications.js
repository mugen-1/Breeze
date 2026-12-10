'use strict';
const { allowedOrigins, buildUserActionLimiter } = require('./security');
const { NotificationError, list, markRead, markAllRead } = require('../lib/notifications');
const { getPool } = require('../db');

const LIST_KEYS = ['before', 'limit'];

function invalidInput() {
  return new NotificationError(400, 'NOTIFICATION_INVALID_INPUT', 'Tham số thông báo không hợp lệ');
}

function noStore(req, res, next) {
  res.set('Cache-Control', 'no-store');
  next();
}

function jsonMutation(req, res, next) {
  const origin = req.headers.origin;
  if (req.headers['sec-fetch-site'] === 'cross-site' || (origin && !allowedOrigins().includes(origin))) {
    return res.status(403).json({ status: 'error', code: 'NOTIFICATION_ORIGIN_BLOCKED', message: 'Nguồn gửi yêu cầu không hợp lệ' });
  }
  if (!req.is('application/json')) {
    return res.status(415).json({ status: 'error', code: 'NOTIFICATION_JSON_REQUIRED', message: 'Yêu cầu dữ liệu JSON' });
  }
  next();
}

function respondError(res, error) {
  if (error instanceof NotificationError) {
    return res.status(error.status).json({ status: 'error', code: error.code, message: error.message });
  }
  console.error('[notifications] request failed:', error && error.code ? error.code : 'server-error');
  res.status(500).json({ status: 'error', code: 'NOTIFICATION_ERROR', message: 'Không xử lý được thông báo. Vui lòng thử lại' });
}

function handle(action) {
  return async (req, res) => {
    try {
      res.json(await action(req));
    } catch (error) {
      respondError(res, error);
    }
  };
}

function handleStream(action) {
  return async (req, res) => {
    try {
      await action(req, res);
    } catch (error) {
      if (res.headersSent) return res.end();
      respondError(res, error);
    }
  };
}

function emptyQuery(req) {
  if (Object.keys(req.query).length) throw invalidInput();
}

function emptyInput(req) {
  if (!req.body || typeof req.body !== 'object' || Array.isArray(req.body) || Object.keys(req.body).length) throw invalidInput();
  emptyQuery(req);
}

function listOptions(req) {
  if (Object.keys(req.query).some(key => !LIST_KEYS.includes(key))) throw invalidInput();
  return { before: req.query.before, limit: req.query.limit };
}

function actor(req) {
  return { id: req.user.id, role: req.user.role };
}

function mountShared(router, guards = []) {
  router.get('/', ...guards, handle(async req => list(await getPool(), actor(req), listOptions(req))));
  router.post('/read-all', ...guards, jsonMutation, buildUserActionLimiter({ limit: 120 }), handle(async req => {
    emptyInput(req);
    return markAllRead(await getPool(), actor(req));
  }));
  router.post('/:id/read', ...guards, jsonMutation, buildUserActionLimiter({ limit: 120 }), handle(async req => {
    emptyInput(req);
    return markRead(await getPool(), actor(req), req.params.id);
  }));
}

module.exports = { noStore, jsonMutation, handle, handleStream, emptyQuery, emptyInput, listOptions, actor, mountShared };
