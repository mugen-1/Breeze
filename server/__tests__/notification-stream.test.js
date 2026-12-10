'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict'), { EventEmitter } = require('node:events');
const fs = require('node:fs'), path = require('node:path');
const realSql = require('mssql');

const firebaseCalls = [];
require.cache[require.resolve('../firebase')] = { exports: { getAuth: () => { firebaseCalls.push('getAuth'); throw Error('Firebase must not be used inside the stream'); } } };

const dbState = { roles: {}, unread: 0, customer: 0, admin: 0, queries: [] };
class Request {
  constructor() { this.params = {}; }
  input(name, type, value) { this.params[name] = value; return this; }
  async query(raw) {
    const q = raw.replace(/\s+/g, ' ').trim(), p = this.params;
    dbState.queries.push({ q, p: { ...p } });
    if (dbState.fail) throw Object.assign(Error('PRIVATE_SQL_DETAIL'), { code: 'EREQUEST' });
    if (q === 'SELECT role FROM dbo.users WHERE id = @id;') {
      return { recordset: p.id in dbState.roles ? [{ role: dbState.roles[p.id] }] : [] };
    }
    if (q.startsWith('SELECT COUNT(*) AS unread FROM dbo.notifications')) return { recordset: [{ unread: dbState.unread }] };
    if (q.startsWith('SELECT COUNT(*) AS n FROM dbo.support_conversations c JOIN')) return { recordset: [{ n: dbState.customer }] };
    if (q.startsWith('SELECT COUNT(*) AS n FROM dbo.support_conversations c WHERE')) return { recordset: [{ n: dbState.admin }] };
    throw Error('Unexpected SQL in test: ' + q.slice(0, 80));
  }
}
require.cache[require.resolve('../db')] = { exports: { sql: realSql, getPool: async () => ({ request: () => new Request() }) } };

const { createHub } = require('../lib/support-events');
const { hub: realNotificationHub } = require('../lib/notification-events');
const { createStream, stream: sharedStream } = require('../middleware/notification-stream');

const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
const customerScope = (userId = 1) => ({ kind: 'customer', userId, role: 'customer' });
const adminScope = (userId = 9, role = 'admin') => ({ kind: 'admin', userId, role });
const request = (extra = {}) => ({ headers: { accept: 'text/event-stream' }, query: {}, ...extra });
const frame = (name, data) => 'event: ' + name + '\ndata: ' + JSON.stringify(data) + '\n\n';
const changes = res => res.frames.filter(x => x.startsWith('event: change'));

class Response extends EventEmitter {
  constructor() { super(); this.frames = []; this.headers = {}; this.writableEnded = false; this.destroyed = false; }
  status(code) { this.statusCode = code; return this; }
  set(name, value) { if (typeof name === 'object') Object.assign(this.headers, name); else this.headers[name] = value; return this; }
  flushHeaders() { this.headersSent = true; }
  write(text) { this.frames.push(text); return !this.blocked; }
  end() { this.writableEnded = true; this.emit('close'); }
}

function fixture(t, options = {}) {
  const hub = options.hub || createHub(), supportHub = options.supportHub || createHub();
  const state = { checks: 0, counts: 0, role: 'customer', exists: true, data: { notifications: 2, support: 1 },
    failCheck: null, failCount: null, gate: null, perms: ['support:reply', 'review:moderate'] };
  const stream = createStream({
    hub, supportHub,
    check: async () => { state.checks++; if (state.failCheck) throw state.failCheck; return state.exists ? { role: state.role } : null; },
    count: async () => { state.counts++; const snapshot = { ...state.data }; if (state.gate) await state.gate; if (state.failCount) throw state.failCount; return snapshot; },
    can: (role, permission) => state.perms.includes(permission),
    ...options,
  });
  t.after(() => stream.closeAll());
  return { stream, hub, supportHub, state, res: new Response() };
}

test('headers, ready with the exact counts, subscription to both hubs, cleanup on socket close', async t => {
  const { stream, hub, supportHub, state, res } = fixture(t);
  await stream.open(request(), res, customerScope());
  assert.equal(res.statusCode, 200);
  assert.equal(res.headers['Content-Type'], 'text/event-stream; charset=utf-8');
  assert.match(res.headers['Cache-Control'], /no-store.*no-transform/);
  assert.equal(res.headers.Connection, 'keep-alive');
  assert.equal(res.headers['X-Accel-Buffering'], 'no');
  assert.deepEqual(res.frames, [frame('ready', { notifications: 2, support: 1 })]);
  assert.deepEqual([stream.size, hub.size, supportHub.size, state.counts, state.checks], [1, 1, 1, 1, 0]);
  res.destroyed = true; res.emit('close');
  assert.deepEqual([stream.size, hub.size, supportHub.size, res.listenerCount('close'), res.listenerCount('error')], [0, 0, 0, 0, 0]);
});

test('ready and change carry only the two counters, never identifiers or content', async t => {
  const { stream, hub, state, res } = fixture(t);
  await stream.open(request(), res, customerScope(77));
  state.data = { notifications: 5, support: null };
  hub.publish({ userId: 77 }); await wait(5);
  for (const text of res.frames) assert.match(text, /^event: (ready|change)\ndata: \{"notifications":\d+,"support":(\d+|null)\}\n\n$/);
  assert.doesNotMatch(res.frames.join(''), /77|userId|conversation|PRIVATE/);
});

test('subscribes before the first count, so a signal during that count is applied afterwards', async t => {
  const { stream, hub, supportHub, state, res } = fixture(t);
  let release; state.gate = new Promise(resolve => { release = resolve; });
  const opening = stream.open(request(), res, customerScope());
  await wait(5);
  assert.deepEqual([hub.size, supportHub.size, state.counts, res.frames.length], [1, 1, 1, 0]);
  state.data = { notifications: 3, support: 1 };
  hub.publish({ userId: 1 });
  release(); await opening; await wait(5);
  assert.deepEqual(res.frames, [frame('ready', { notifications: 2, support: 1 }), frame('change', { notifications: 3, support: 1 })]);
});

test('a change reaches only the signalled user and never another user\'s stream', async t => {
  const shared = { hub: createHub(), supportHub: createHub() };
  const one = fixture(t, shared), two = fixture(t, shared);
  await one.stream.open(request(), one.res, customerScope(1));
  await two.stream.open(request(), two.res, customerScope(2));
  one.state.data = { notifications: 3, support: 1 }; two.state.data = { notifications: 9, support: 1 };
  shared.hub.publish({ userId: 2 }); await wait(5);
  assert.equal(one.state.counts, 1); assert.deepEqual(changes(one.res), []);
  assert.deepEqual(changes(two.res), [frame('change', { notifications: 9, support: 1 })]);
  shared.hub.publish({ userId: 1 }); await wait(5);
  assert.deepEqual(changes(one.res), [frame('change', { notifications: 3, support: 1 })]);
  assert.equal(changes(two.res).length, 1);
});

test('the signal hub in use is the notification hub of the library', async t => {
  const stream = createStream({ check: async () => ({ role: 'customer' }), count: async () => ({ notifications: 4, support: 0 }) });
  t.after(() => stream.closeAll());
  const res = new Response();
  await stream.open(request(), res, customerScope(5));
  assert.equal(realNotificationHub.size >= 1, true);
  res.emit('close');
  assert.equal(realNotificationHub.size, 0);
});

test('customer scope ignores support hints for admins and for other customers, and accepts its own', async t => {
  const { stream, supportHub, state, res } = fixture(t);
  await stream.open(request(), res, customerScope(1));
  supportHub.publish({ audience: 'admin', conversationId: '10' });
  supportHub.publish({ audience: 'admin', conversationId: '10', customerId: 1 });
  supportHub.publish({ audience: 'customer', conversationId: '10', customerId: 2 });
  supportHub.publish({ conversationId: '10', customerId: null });
  supportHub.publish({ conversationId: '10' });
  await wait(5);
  assert.deepEqual([state.counts, state.checks, changes(res).length], [1, 0, 0]);
  state.data = { notifications: 2, support: 2 };
  supportHub.publish({ audience: 'customer', conversationId: '10', customerId: 1 }); await wait(5);
  state.data = { notifications: 2, support: 3 };
  supportHub.publish({ conversationId: '10', customerId: 1 }); await wait(5);
  assert.deepEqual(changes(res), [frame('change', { notifications: 2, support: 2 }), frame('change', { notifications: 2, support: 3 })]);
});

test('admin scope ignores customer-audience hints and accepts admin, guest and shared hints and its own notices', async t => {
  const { stream, hub, supportHub, state, res } = fixture(t);
  state.role = 'admin';
  await stream.open(request(), res, adminScope(9));
  supportHub.publish({ audience: 'customer', conversationId: '10', customerId: 5 }); await wait(5);
  assert.deepEqual([state.counts, state.checks, changes(res).length], [1, 0, 0]);
  state.data = { notifications: 2, support: 2 };
  supportHub.publish({ audience: 'admin', conversationId: '10' }); await wait(5);
  state.data = { notifications: 2, support: 3 };
  supportHub.publish({ conversationId: '11', customerId: null }); await wait(5);
  state.data = { notifications: 2, support: 4 };
  supportHub.publish({ conversationId: '12', customerId: 5 }); await wait(5);
  state.data = { notifications: 6, support: 4 };
  hub.publish({ userId: 8 }); await wait(5);
  assert.equal(changes(res).length, 3);
  hub.publish({ userId: 9 }); await wait(5);
  assert.deepEqual(changes(res).slice(-1), [frame('change', { notifications: 6, support: 4 })]);
});

test('an unchanged result sends no change frame', async t => {
  const { stream, hub, supportHub, state, res } = fixture(t);
  await stream.open(request(), res, customerScope());
  hub.publish({ userId: 1 }); await wait(5);
  supportHub.publish({ customerId: 1 }); await wait(5);
  assert.deepEqual([state.counts, changes(res).length, res.frames.length], [3, 0, 1]);
  state.data = { notifications: 1, support: 1 };
  hub.publish({ userId: 1 }); await wait(5);
  assert.equal(changes(res).length, 1);
});

test('50 signals during a count cause at most 2 further count passes', async t => {
  const { stream, hub, state, res } = fixture(t);
  await stream.open(request(), res, customerScope());
  let release; state.gate = new Promise(resolve => { release = resolve; });
  hub.publish({ userId: 1 }); await wait(5);
  assert.equal(state.counts, 2);
  for (let i = 0; i < 49; i++) hub.publish({ userId: 1 });
  state.data = { notifications: 3, support: 1 }; state.gate = null;
  release(); await wait(20);
  assert.ok(state.counts - 1 <= 2, 'count passes: ' + (state.counts - 1));
  assert.equal(state.counts, 3);
  assert.deepEqual(changes(res), [frame('change', { notifications: 3, support: 1 })]);
});

test('mixed burst of notice and support signals runs one count pass at a time', async t => {
  const hub = createHub(), supportHub = createHub();
  let inFlight = 0, peak = 0;
  const stream = createStream({ hub, supportHub, check: async () => ({ role: 'customer' }), count: async () => {
    inFlight++; peak = Math.max(peak, inFlight); await wait(3); inFlight--; return { notifications: 1, support: 1 };
  } });
  t.after(() => stream.closeAll());
  await stream.open(request(), new Response(), customerScope(1));
  for (let i = 0; i < 25; i++) { hub.publish({ userId: 1 }); supportHub.publish({ customerId: 1 }); }
  await wait(40);
  assert.equal(peak, 1);
});

test('rejections: URL parameters 400, wrong media type 406, untrusted origin or cross-site 403, with no SQL work', async t => {
  const { stream, state } = fixture(t);
  for (const query of [{ token: 'secret' }, { userId: '2' }, { role: 'admin' }]) {
    await assert.rejects(() => stream.open(request({ query }), new Response(), customerScope()), e => e.status === 400 && e.code === 'NOTIFICATION_INVALID_INPUT');
  }
  await assert.rejects(() => stream.open(request({ headers: {} }), new Response(), customerScope()), e => e.status === 406);
  await assert.rejects(() => stream.open(request({ headers: { accept: 'application/json' } }), new Response(), customerScope()), e => e.status === 406);
  await assert.rejects(() => stream.open(request({ headers: { accept: 'text/event-stream', origin: 'https://untrusted.example' } }), new Response(), customerScope()), e => e.status === 403);
  await assert.rejects(() => stream.open(request({ headers: { accept: 'text/event-stream', 'sec-fetch-site': 'cross-site' } }), new Response(), customerScope()), e => e.status === 403);
  assert.deepEqual([state.checks, state.counts, stream.size], [0, 0, 0]);
});

test('trusted origin and a combined Accept header are accepted', async t => {
  const { stream, res } = fixture(t);
  await stream.open(request({ headers: { accept: 'application/json, text/event-stream;q=0.9', origin: 'http://localhost:3000', 'sec-fetch-site': 'same-origin' } }), res, customerScope());
  assert.equal(res.statusCode, 200);
});

test('scope that does not belong on this side of the shop is refused with 403 before any stream starts', async t => {
  const { stream, hub, state } = fixture(t);
  for (const scope of [{ kind: 'customer', userId: 1, role: 'admin' }, { kind: 'customer', userId: 1, role: 'staff' }, { kind: 'admin', userId: 9, role: 'customer' },
    { kind: 'admin', userId: 9, role: 'unknown' }]) {
    await assert.rejects(() => stream.open(request(), new Response(), scope), e => e.status === 403);
  }
  state.perms = [];
  await assert.rejects(() => stream.open(request(), new Response(), adminScope(9, 'staff')), e => e.status === 403);
  assert.deepEqual([stream.size, hub.size, state.counts], [0, 0, 0]);
});

test('capacity: 4 per user by default, 429 with Retry-After 30, other users unaffected, released on disconnect', async t => {
  const { stream, state } = fixture(t);
  const open = [];
  for (let i = 0; i < 4; i++) { const res = new Response(); await stream.open(request(), res, customerScope(1)); open.push(res); }
  const rejected = new Response();
  await assert.rejects(() => stream.open(request(), rejected, customerScope(1)), e => e.status === 429 && e.code === 'NOTIFICATION_STREAM_LIMIT');
  assert.equal(rejected.headers['Retry-After'], '30');
  await stream.open(request(), new Response(), customerScope(2));
  assert.equal(stream.size, 5);
  open[0].emit('close');
  await stream.open(request(), new Response(), customerScope(1));
  assert.equal(stream.size, 5);
  assert.equal(state.counts, 6);
});

test('total capacity is bounded and a rejected open leaves nothing subscribed', async t => {
  const { stream, hub, supportHub } = fixture(t, { maxTotal: 2 });
  await stream.open(request(), new Response(), customerScope(1));
  await stream.open(request(), new Response(), customerScope(2));
  const rejected = new Response();
  await assert.rejects(() => stream.open(request(), rejected, customerScope(3)), e => e.status === 429);
  assert.equal(rejected.headers['Retry-After'], '30');
  assert.deepEqual([stream.size, hub.size, supportHub.size], [2, 2, 2]);
});

test('ping comments are sent on the interval and run no query', async t => {
  const { stream, state, res } = fixture(t, { pingMs: 5 });
  await stream.open(request(), res, customerScope());
  const pings = () => res.frames.filter(x => x === ': keep-alive\n\n').length;
  for (let i = 0; i < 100 && pings() < 2; i++) await wait(10);
  assert.ok(pings() >= 2);
  assert.deepEqual([state.counts, state.checks], [1, 0]);
});

test('default ping interval is 15 seconds', async t => {
  const { stream, res } = fixture(t);
  await stream.open(request(), res, customerScope());
  await wait(30);
  assert.deepEqual(res.frames.filter(x => x.startsWith(':')), []);
});

test('stream closes itself after the lifetime and releases every subscription', async t => {
  const { stream, hub, supportHub, res } = fixture(t, { lifetimeMs: 1000 });
  await stream.open(request(), res, customerScope());
  await wait(1060);
  assert.ok(res.writableEnded);
  assert.deepEqual([stream.size, hub.size, supportHub.size, res.listenerCount('close'), res.listenerCount('error')], [0, 0, 0, 0, 0]);
});

test('stream closes about 5 seconds before the token expires when that is sooner than the lifetime', async t => {
  const { stream, res } = fixture(t);
  const exp = Math.floor(Date.now() / 1000) + 5;
  await stream.open(request({ firebaseToken: { exp } }), res, customerScope());
  assert.equal(res.writableEnded, false);
  await wait(1080);
  assert.ok(res.writableEnded);
  assert.equal(stream.size, 0);
});

test('a token that outlives the lifetime does not extend the stream', async t => {
  const { stream, res } = fixture(t, { lifetimeMs: 1000 });
  await stream.open(request({ firebaseToken: { exp: Math.floor(Date.now() / 1000) + 3600 } }), res, customerScope());
  await wait(1060);
  assert.ok(res.writableEnded);
});

test('client disconnect and socket error both unsubscribe and stop reacting to signals', async t => {
  const { stream, hub, supportHub, state, res } = fixture(t);
  const second = new Response();
  await stream.open(request(), res, customerScope(1));
  await stream.open(request(), second, customerScope(2));
  res.destroyed = true; res.emit('close');
  second.emit('error', Error('socket'));
  assert.deepEqual([stream.size, hub.size, supportHub.size], [0, 0, 0]);
  assert.deepEqual([res.listenerCount('close'), res.listenerCount('error'), second.listenerCount('close'), second.listenerCount('error')], [0, 0, 0, 0]);
  const counts = state.counts;
  hub.publish({ userId: 1 }); supportHub.publish({ customerId: 1 }); await wait(5);
  assert.equal(state.counts, counts);
});

test('disconnect during the first count leaves no frame and no subscriber', async t => {
  const { stream, hub, supportHub, state, res } = fixture(t);
  let release; state.gate = new Promise(resolve => { release = resolve; });
  const opening = stream.open(request(), res, customerScope());
  await wait(5);
  res.destroyed = true; res.emit('close');
  release(); await opening;
  assert.deepEqual([res.frames, stream.size, hub.size, supportHub.size], [[], 0, 0, 0]);
});

test('slow consumer closes the stream instead of buffering', async t => {
  const { stream, hub, supportHub, res } = fixture(t);
  res.blocked = true;
  await stream.open(request(), res, customerScope());
  assert.deepEqual([stream.size, hub.size, supportHub.size, res.writableEnded], [0, 0, 0, true]);
});

test('closeAll ends every connection', async t => {
  const { stream, hub } = fixture(t);
  const a = new Response(), b = new Response();
  await stream.open(request(), a, customerScope(1));
  await stream.open(request(), b, customerScope(2));
  stream.closeAll();
  assert.deepEqual([stream.size, hub.size, a.writableEnded, b.writableEnded], [0, 0, true, true]);
});

test('user removed in the middle: auth-lost 401 then close, no change frame', async t => {
  const { stream, hub, supportHub, state, res } = fixture(t);
  await stream.open(request(), res, customerScope());
  state.exists = false; state.data = { notifications: 9, support: 9 };
  hub.publish({ userId: 1 }); await wait(5);
  assert.ok(res.frames.includes(frame('auth-lost', { status: 401 })));
  assert.deepEqual([changes(res).length, stream.size, hub.size, supportHub.size, state.counts], [0, 0, 0, 0, 1]);
});

test('role changed to the other side in the middle: auth-lost 403 for customer and for admin scope', async t => {
  const customer = fixture(t), admin = fixture(t);
  admin.state.role = 'admin';
  await customer.stream.open(request(), customer.res, customerScope());
  await admin.stream.open(request(), admin.res, adminScope(9));
  customer.state.role = 'staff'; admin.state.role = 'customer';
  customer.hub.publish({ userId: 1 }); admin.hub.publish({ userId: 9 }); await wait(5);
  for (const f of [customer, admin]) {
    assert.ok(f.res.frames.includes(frame('auth-lost', { status: 403 })));
    assert.deepEqual([changes(f.res).length, f.stream.size, f.state.counts], [0, 0, 1]);
  }
});

test('an unknown role is treated as lost', async t => {
  const { stream, hub, state, res } = fixture(t);
  await stream.open(request(), res, customerScope());
  state.role = 'ghost';
  hub.publish({ userId: 1 }); await wait(5);
  assert.ok(res.frames.includes(frame('auth-lost', { status: 403 })));
});

test('admin who holds neither permission anymore receives nothing, and resumes when a permission returns', async t => {
  const { stream, hub, state, res } = fixture(t);
  state.role = 'staff';
  await stream.open(request(), res, adminScope(9, 'staff'));
  state.perms = []; state.data = { notifications: 7, support: 7 };
  hub.publish({ userId: 9 }); await wait(5);
  assert.deepEqual([state.counts, state.checks, changes(res).length, stream.size], [1, 1, 0, 1]);
  state.perms = ['review:moderate'];
  hub.publish({ userId: 9 }); await wait(5);
  assert.deepEqual(changes(res), [frame('change', { notifications: 7, support: 7 })]);
});

test('admin holding only the review permission ignores support hints and still follows its own notices', async t => {
  const { stream, hub, supportHub, state, res } = fixture(t);
  state.role = 'staff'; state.perms = ['review:moderate'];
  await stream.open(request(), res, adminScope(9, 'staff'));
  supportHub.publish({ audience: 'admin', conversationId: '10' });
  supportHub.publish({ conversationId: '11', customerId: null }); await wait(5);
  assert.deepEqual([state.counts, state.checks], [1, 0]);
  state.data = { notifications: 3, support: null };
  hub.publish({ userId: 9 }); await wait(5);
  assert.deepEqual(changes(res), [frame('change', { notifications: 3, support: null })]);
});

test('count failure after the connection sends unavailable, closes and unsubscribes', async t => {
  const { stream, hub, supportHub, state, res } = fixture(t);
  await stream.open(request(), res, customerScope());
  state.failCount = Error('PRIVATE SQL error');
  hub.publish({ userId: 1 }); await wait(5);
  assert.ok(res.frames.includes(frame('unavailable', {})));
  assert.doesNotMatch(res.frames.join(''), /PRIVATE/);
  assert.deepEqual([stream.size, hub.size, supportHub.size, res.writableEnded], [0, 0, 0, true]);
});

test('role lookup failure sends unavailable and closes', async t => {
  const { stream, hub, state, res } = fixture(t);
  await stream.open(request(), res, customerScope());
  state.failCheck = Error('PRIVATE pool error');
  hub.publish({ userId: 1 }); await wait(5);
  assert.ok(res.frames.includes(frame('unavailable', {})));
  assert.doesNotMatch(res.frames.join(''), /PRIVATE/);
  assert.equal(stream.size, 0);
});

test('count failure on the very first count sends unavailable instead of ready', async t => {
  const { stream, hub, supportHub, state, res } = fixture(t);
  state.failCount = Error('PRIVATE SQL error');
  await stream.open(request(), res, customerScope());
  assert.deepEqual(res.frames, [frame('unavailable', {})]);
  assert.deepEqual([stream.size, hub.size, supportHub.size], [0, 0, 0]);
});

test('errors are not logged with tokens or content', async t => {
  const lines = [], saved = [console.error, console.warn, console.log];
  console.error = (...a) => lines.push(a.join(' ')); console.warn = console.error; console.log = console.error;
  t.after(() => { [console.error, console.warn, console.log] = saved; });
  const { stream, hub, state, res } = fixture(t);
  await stream.open(request({ headers: { accept: 'text/event-stream', authorization: 'Bearer SECRET_TOKEN' } }), res, customerScope());
  state.failCount = Error('PRIVATE SQL error'); hub.publish({ userId: 1 }); await wait(5);
  assert.doesNotMatch(lines.join('\n'), /SECRET_TOKEN|PRIVATE/);
});

test('Firebase is never consulted during the whole stream lifecycle', async t => {
  const { stream, hub, supportHub, state, res } = fixture(t, { pingMs: 5 });
  await stream.open(request({ headers: { accept: 'text/event-stream', authorization: 'Bearer abc' }, firebaseToken: { exp: Math.floor(Date.now() / 1000) + 3600 } }), res, customerScope());
  for (let i = 0; i < 5; i++) { state.data = { notifications: 2 + i, support: 1 }; hub.publish({ userId: 1 }); supportHub.publish({ customerId: 1 }); await wait(5); }
  state.exists = false; hub.publish({ userId: 1 }); await wait(10);
  assert.deepEqual(firebaseCalls, []);
  const source = fs.readFileSync(path.join(__dirname, '..', 'middleware', 'notification-stream.js'), 'utf8');
  assert.doesNotMatch(source, /verifyIdToken|require\('\.\.\/firebase'\)|getAuth/);
});

test('default role lookup and counters read SQL only: customer scope', async t => {
  dbState.queries = []; dbState.fail = false; dbState.roles = { 1: 'customer' }; dbState.unread = 4; dbState.customer = 3; dbState.admin = 8;
  const hub = createHub(), supportHub = createHub(), stream = createStream({ hub, supportHub });
  t.after(() => stream.closeAll());
  const res = new Response();
  await stream.open(request(), res, customerScope(1));
  assert.deepEqual(res.frames, [frame('ready', { notifications: 4, support: 3 })]);
  dbState.unread = 5; dbState.customer = 0;
  hub.publish({ userId: 1 }); await wait(10);
  assert.deepEqual(changes(res), [frame('change', { notifications: 5, support: 0 })]);
  const lookups = dbState.queries.filter(x => x.q === 'SELECT role FROM dbo.users WHERE id = @id;');
  assert.deepEqual(lookups.map(x => x.p), [{ id: 1 }]);
  assert.ok(dbState.queries.every(x => !/support_conversations c WHERE/.test(x.q)));
  assert.deepEqual(firebaseCalls, []);
});

test('default counters: admin scope reads the shared support counter only with support:reply', async t => {
  dbState.queries = []; dbState.fail = false; dbState.roles = { 9: 'admin' }; dbState.unread = 2; dbState.customer = 3; dbState.admin = 8;
  const hub = createHub(), supportHub = createHub(), stream = createStream({ hub, supportHub });
  t.after(() => stream.closeAll());
  const res = new Response();
  await stream.open(request(), res, adminScope(9));
  assert.deepEqual(res.frames, [frame('ready', { notifications: 2, support: 8 })]);
  supportHub.publish({ audience: 'customer', customerId: 4 }); await wait(5);
  assert.equal(dbState.queries.filter(x => x.q === 'SELECT role FROM dbo.users WHERE id = @id;').length, 0);
  dbState.admin = 9;
  supportHub.publish({ conversationId: '10', customerId: 4 }); await wait(10);
  assert.deepEqual(changes(res), [frame('change', { notifications: 2, support: 9 })]);

  const reviewOnly = createStream({ hub, supportHub, can: (role, permission) => permission === 'review:moderate' });
  t.after(() => reviewOnly.closeAll());
  dbState.queries = [];
  const second = new Response();
  await reviewOnly.open(request(), second, adminScope(9));
  assert.deepEqual(second.frames, [frame('ready', { notifications: 2, support: null })]);
  assert.ok(dbState.queries.every(x => !/support_conversations/.test(x.q)));
});

test('default counters: SQL failure sends unavailable without leaking the error', async t => {
  dbState.queries = []; dbState.fail = true;
  const hub = createHub(), supportHub = createHub(), stream = createStream({ hub, supportHub });
  t.after(() => { dbState.fail = false; stream.closeAll(); });
  const res = new Response();
  await stream.open(request(), res, customerScope(1));
  assert.deepEqual(res.frames, [frame('unavailable', {})]);
  assert.doesNotMatch(res.frames.join(''), /PRIVATE/);
});

test('the shared instance exposes the same interface the server shuts down', () => {
  assert.equal(typeof sharedStream.open, 'function');
  assert.equal(typeof sharedStream.closeAll, 'function');
  assert.equal(sharedStream.size, 0);
});
