'use strict';
const { getPool, sql } = require('../db');
const { hub } = require('../lib/notification-events');
const { hub: supportHub } = require('../lib/support-events');
const { NotificationError, unreadCount } = require('../lib/notifications');
const { customerUnread, adminUnread } = require('../lib/customer-support');
const { can } = require('../lib/permissions');
const { isBackOffice } = require('../lib/roles');
const { allowedOrigins } = require('./security');

const SUPPORT_PERMISSION = 'support:reply';
const REVIEW_PERMISSION = 'review:moderate';
const TOKEN_GRACE_MS = 5000;

const fail = (status, code, message) => new NotificationError(status, code, message);

async function readRole(scope) {
  const pool = await getPool();
  const result = await pool.request().input('id', sql.Int, scope.userId).query('SELECT role FROM dbo.users WHERE id = @id;');
  return result.recordset.length ? { role: result.recordset[0].role } : null;
}

function createStream(options = {}) {
  const connections = new Set();
  const bus = options.hub || hub, supportBus = options.supportHub || supportHub;
  const check = options.check || readRole, permitted = options.can || can;
  const pingMs = options.pingMs || 15000, lifetimeMs = options.lifetimeMs || 120000;
  const maxTotal = options.maxTotal || 200, maxPerUser = options.maxPerUser || 4;

  async function defaultCount(scope, role) {
    const pool = await getPool();
    const notifications = await unreadCount(pool, { id: scope.userId, role });
    if (scope.kind === 'customer') return { notifications, support: await customerUnread(pool, scope.userId) };
    return { notifications, support: permitted(role, SUPPORT_PERMISSION) ? await adminUnread(pool) : null };
  }
  const count = options.count || defaultCount;

  function standing(kind, role) {
    if (kind === 'customer') return role === 'customer' ? 'ok' : 'lost';
    if (!isBackOffice(role)) return 'lost';
    return permitted(role, SUPPORT_PERMISSION) || permitted(role, REVIEW_PERMISSION) ? 'ok' : 'idle';
  }

  async function open(req, res, scope) {
    if (Object.keys(req.query).length) throw fail(400, 'NOTIFICATION_INVALID_INPUT', 'Luồng thông báo không nhận tham số URL');
    if (!String(req.headers.accept || '').split(',').some(v => v.trim().split(';')[0] === 'text/event-stream')) {
      throw fail(406, 'NOTIFICATION_STREAM_REQUIRED', 'Yêu cầu luồng sự kiện');
    }
    if (req.headers['sec-fetch-site'] === 'cross-site' || (req.headers.origin && !allowedOrigins().includes(req.headers.origin))) {
      throw fail(403, 'NOTIFICATION_ORIGIN_BLOCKED', 'Nguồn gửi yêu cầu không hợp lệ');
    }
    if (standing(scope.kind, scope.role) !== 'ok') throw fail(403, 'NOTIFICATION_FORBIDDEN', 'Không có quyền nhận thông báo');
    if (connections.size >= maxTotal || [...connections].filter(c => c.userId === scope.userId).length >= maxPerUser) {
      res.set('Retry-After', '30');
      throw fail(429, 'NOTIFICATION_STREAM_LIMIT', 'Quá nhiều kết nối thông báo');
    }
    let ended = false, running = false, dirty = false, ready = false, last = null, role = scope.role;
    let unsubscribeNotices, unsubscribeSupport, pingTimer, lifetimeTimer;
    const connection = { userId: scope.userId, close: () => close() };
    function close() {
      if (ended) return;
      ended = true;
      if (unsubscribeNotices) unsubscribeNotices();
      if (unsubscribeSupport) unsubscribeSupport();
      connections.delete(connection);
      clearInterval(pingTimer); clearTimeout(lifetimeTimer);
      res.removeListener('close', close); res.removeListener('error', close);
      if (!res.writableEnded && !res.destroyed) res.end();
    }
    function write(frame) {
      if (ended || res.destroyed || res.writableEnded) { close(); return false; }
      try { if (!res.write(frame)) { close(); return false; } return true; }
      catch (_) { close(); return false; }
    }
    function event(name, data) { return write('event: ' + name + '\ndata: ' + JSON.stringify(data) + '\n\n'); }
    async function drain() {
      if (ended || running) return;
      running = true;
      try {
        while (!ended && (dirty || !ready)) {
          dirty = false;
          if (ready) {
            const current = await check(scope);
            if (ended) break;
            const state = current ? standing(scope.kind, current.role) : 'missing';
            if (state === 'missing' || state === 'lost') {
              event('auth-lost', { status: state === 'missing' ? 401 : 403 });
              close();
              break;
            }
            role = current.role;
            if (state === 'idle') { last = null; continue; }
          }
          const data = await count(scope, role);
          if (ended) break;
          if (!ready) { ready = true; last = data; event('ready', data); }
          else if (last === null || data.notifications !== last.notifications || data.support !== last.support) { last = data; event('change', data); }
        }
      } catch (_) {
        if (!ended) { event('unavailable', {}); close(); }
      } finally { running = false; }
    }
    connections.add(connection);
    res.on('close', close); res.on('error', close);
    res.status(200).set({ 'Content-Type': 'text/event-stream; charset=utf-8', 'Cache-Control': 'no-store, no-transform',
      Connection: 'keep-alive', 'X-Accel-Buffering': 'no' });
    try { res.flushHeaders(); } catch (_) { close(); return; }
    unsubscribeNotices = bus.subscribe(notice => {
      if (notice.userId !== scope.userId) return;
      dirty = true; drain();
    });
    unsubscribeSupport = supportBus.subscribe(notice => {
      if (scope.kind === 'customer') {
        if (notice.audience === 'admin' || notice.customerId !== scope.userId) return;
      } else if (notice.audience === 'customer' || !permitted(role, SUPPORT_PERMISSION)) return;
      dirty = true; drain();
    });
    pingTimer = setInterval(() => write(': keep-alive\n\n'), pingMs);
    const remaining = req.firebaseToken && typeof req.firebaseToken.exp === 'number' ? req.firebaseToken.exp * 1000 - Date.now() - TOKEN_GRACE_MS : lifetimeMs;
    lifetimeTimer = setTimeout(close, Math.max(1000, Math.min(lifetimeMs, remaining)));
    await drain();
  }
  return { open, closeAll() { for (const c of [...connections]) c.close(); }, get size() { return connections.size; } };
}

module.exports = { createStream, stream: createStream() };
