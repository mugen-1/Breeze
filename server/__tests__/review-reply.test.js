'use strict';
const { test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict'), express = require('express'), realSql = require('mssql');
const { EventEmitter } = require('node:events');
const notify = require('./helpers/fake-notifications'), { hub } = require('../lib/notification-events');
const T0 = '2026-12-01T01:00:00.000Z', T1 = '2026-12-02T02:00:00.000Z', NOW = '2026-12-29T03:00:00.000Z';
const CUSTOMER = 1, ADMIN = 10, ADMIN2 = 11, STAFF = 20, STAFF2 = 21, DELETED = 77;
const TOKENS = { customer: CUSTOMER, admin: ADMIN, staff: STAFF };
let db, queries, commits, rollbacks, failAudit, failNotify, afterFirstRead, published, commitsAtPublish, unsubscribe, server, base;
const rs = (recordset = []) => ({ recordset, recordsets: [recordset], rowsAffected: [recordset.length] });
const flat = text => text.replace(/\s+/g, ' ').trim();
const repliesOf = (d, rid) => d.replies.filter(x => x.review_id === rid).sort((a, b) => a.id - b.id).map(x => {
  const author = d.users.find(u => u.id === x.replied_by);
  return { ...pick(x, 'id,content,replied_by,replied_role,created_at'), author_id: author ? author.id : null, author_name: author ? author.display_name : null };
});
const pick = (row, cols) => Object.fromEntries(cols.split(',').map(c => [c.trim(), row[c.trim()]]));
class Transaction extends EventEmitter {
  async begin() { this.data = structuredClone(db); }
  async commit() { db = this.data; commits++; this.emit('commit'); }
  async rollback() { this.data = null; rollbacks++; this.emit('rollback'); }
}
class Request {
  constructor(tx) { this.tx = tx; this.p = {}; }
  input(name, type, value) { this.p[name] = value; return this; }
  async query(raw) {
    const q = flat(raw), p = this.p, d = this.tx ? this.tx.data : db;
    if (q.startsWith('SELECT id FROM dbo.users WITH (UPDLOCK, HOLDLOCK) WHERE firebase_uid')) return rs([{ id: Number(p.uid) }]);
    if (q.startsWith('MERGE dbo.users')) { commits--; return rs(d.users.filter(u => u.id === Number(p.uid))); }
    queries.push({ q, p, tx: !!this.tx });
    if (q.includes('dbo.notifications')) {
      assert.ok(this.tx, 'thông báo phải nằm trong transaction');
      if (failNotify) throw Error('PRIVATE notification');
      return notify.handle(q, p, { rows: d.notifications });
    }
    if (q === 'SELECT user_id FROM dbo.reviews WHERE id=@rid;') {
      const found = rs(d.reviews.filter(r => r.id === p.rid).map(r => ({ user_id: r.user_id })));
      if (afterFirstRead) afterFirstRead(d);
      return found;
    }
    if (q === 'SELECT id FROM dbo.users WITH (UPDLOCK,HOLDLOCK) WHERE id=@uid;') return rs(d.users.filter(u => u.id === p.uid).map(u => ({ id: u.id })));
    const locked = q.match(/^SELECT ([a-z_,]+) FROM dbo\.reviews WITH \(UPDLOCK,HOLDLOCK\) WHERE id=@rid;$/);
    if (locked) return rs(d.reviews.filter(r => r.id === p.rid).map(r => pick(r, locked[1])));
    if (q === 'INSERT INTO dbo.review_replies(review_id,content,replied_by,replied_role) OUTPUT INSERTED.id VALUES(@rid,@content,@author,@role);') {
      assert.ok(this.tx, 'INSERT phải nằm trong transaction');
      const row = { id: ++d.replyId, review_id: p.rid, content: p.content, replied_by: p.author, replied_role: p.role, created_at: new Date(NOW) };
      d.replies.push(row);
      return rs([{ id: row.id }]);
    }
    if (q === 'SELECT content,replied_by FROM dbo.review_replies WHERE id=@reply AND review_id=@rid;') {
      return rs(d.replies.filter(x => x.id === p.reply && x.review_id === p.rid).map(x => pick(x, 'content,replied_by')));
    }
    if (q === 'UPDATE dbo.review_replies SET content=@content WHERE id=@reply AND review_id=@rid;') {
      assert.ok(this.tx, 'UPDATE phải nằm trong transaction');
      d.replies.find(x => x.id === p.reply && x.review_id === p.rid).content = p.content;
      return rs();
    }
    if (q === 'DELETE FROM dbo.review_replies WHERE id=@reply AND review_id=@rid;') {
      assert.ok(this.tx, 'DELETE phải nằm trong transaction');
      d.replies = d.replies.filter(x => !(x.id === p.reply && x.review_id === p.rid));
      return rs();
    }
    if (q === flat(REPLIES_SQL)) return rs(repliesOf(d, p.rid));
    if (q.startsWith('INSERT INTO dbo.audit_logs')) {
      assert.ok(this.tx, 'audit phải nằm trong transaction');
      if (failAudit) throw Error('PRIVATE audit');
      d.audit.push({ ...p });
      return rs([{ id: String(d.audit.length) }]);
    }
    if (q.startsWith('SELECT r.id,r.product_id') && q.endsWith(flat(REPLIES_SQL))) return { recordsets: [d.reviews.filter(r => r.id === p.rid), [], repliesOf(d, p.rid)] };
    if (q.startsWith('DECLARE @total')) return { recordsets: [[{ total: d.reviews.length, page: 1 }], d.reviews] };
    throw Error('Unexpected test SQL ' + q);
  }
}
require.cache[require.resolve('../db')] = { exports: { sql: { ...realSql, Request, Transaction }, getPool: async () => ({ request: () => new Request() }) } };
require.cache[require.resolve('../firebase')] = { exports: { getAuth: () => ({ async verifyIdToken(token) {
  if (!TOKENS[token]) throw Error('PRIVATE_TOKEN');
  return { uid: String(TOKENS[token]), email_verified: false };
} }) } };
const { REPLIES_SQL, canManageReply, createReply, updateReply, removeReply } = require('../lib/review-reply');
const app = express(); app.use(express.json({ strict: false })); app.use('/api/admin', require('../routes/admin'));
before(async () => { unsubscribe = hub.subscribe(notice => { published.push(notice); commitsAtPublish.push(commits); }); server = app.listen(0, '127.0.0.1'); await new Promise(r => server.once('listening', r)); base = 'http://127.0.0.1:' + server.address().port; });
after(async () => { unsubscribe(); await new Promise(r => server.close(r)); });
beforeEach(() => {
  const user = (id, role, display_name) => ({ id, role, display_name, email: 'PRIVATE_' + id + '@example.test', firebase_uid: 'PRIVATE_UID_' + id });
  const notice = (id, user_id, type, ref_id) => ({ id: String(id), user_id, type, ref_id: String(ref_id), data: {} });
  db = { audit: [], replies: [], replyId: 100, notifications: [notice(-1, ADMIN, 'review_new', 9), notice(-2, STAFF, 'review_new', 9), notice(-3, CUSTOMER, 'review_reply', 8), notice(-4, CUSTOMER, 'order_status', 9)], users: [user(CUSTOMER, 'customer', 'Khách'), user(ADMIN, 'admin', 'Quản trị A'), user(ADMIN2, 'admin', 'Quản trị B'),
    user(STAFF, 'staff', 'Nhân viên A'), user(STAFF2, 'staff', 'Nhân viên B')],
  reviews: [{ id: 9, user_id: CUSTOMER, product_id: 7, variant_id: 71, rating: 2, comment: 'Vải mỏng', size_snapshot: 'M', color_snapshot: 'Đen',
    display_name: 'Khách', name_vi: 'Áo', name_en: 'Shirt', product_images: '[]', verified_purchase: true, is_hidden: false,
    created_at: new Date(T0), updated_at: new Date(T0) },
  { id: 8, user_id: CUSTOMER, product_id: 5, variant_id: 51, rating: 5, comment: 'Đẹp', size_snapshot: null, color_snapshot: null,
    display_name: 'Khách', name_vi: 'Mũ', name_en: 'Hat', product_images: '[]', verified_purchase: true, is_hidden: false,
    created_at: new Date(T0), updated_at: new Date(T0) }] };
  queries = []; commits = 0; rollbacks = 0; failAudit = false; failNotify = false; published = []; commitsAtPublish = []; afterFirstRead = null;
});
const review = () => db.reviews[0];
const roleOf = id => db.users.find(u => u.id === id)?.role || 'staff';
const seed = (repliedBy, content = 'Phản hồi cũ', { id = 50, review_id = 9, role = roleOf(repliedBy) } = {}) => {
  db.replies.push({ id, review_id, content, replied_by: repliedBy, replied_role: role, created_at: new Date(T1) });
  return id;
};
const replyRow = id => db.replies.find(x => x.id === id);
const writes = () => queries.filter(x => /^(UPDATE|DELETE|INSERT)/.test(x.q));
const replyWrites = () => writes().filter(x => x.q.includes('dbo.review_replies'));
const json = value => (value === null ? null : JSON.parse(value));
async function call(method, token, { body, tail = '/9/replies' } = {}) {
  const r = await fetch(base + '/api/admin/reviews' + tail, { method,
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: 'Bearer ' + token } : {}) },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
  return { status: r.status, body: await r.json() };
}
const post = (token, content, tail) => call('POST', token, { body: { content }, tail });
const put = (token, content, id = 50) => call('PUT', token, { body: { content }, tail: '/9/replies/' + id });
const remove = (token, id = 50) => call('DELETE', token, { tail: '/9/replies/' + id });
const dto = (id, content, repliedBy, canManage, { role = roleOf(repliedBy), repliedAt = T1 } = {}) => {
  const author = db.users.find(u => u.id === repliedBy);
  return { id, content, repliedAt, author: { displayName: author ? author.display_name : null, role, deleted: !author }, canManage };
};
function unchanged(snapshot) {
  assert.deepEqual(db, snapshot);
  assert.equal(writes().length, 0);
  assert.equal(commits, 0);
  assert.deepEqual(published, []);
}

for (const method of ['POST', 'PUT', 'DELETE']) test(method + ': thiếu / sai token 401, customer 403, không chạm SQL', async () => {
  seed(STAFF); const snapshot = structuredClone(db), body = method === 'DELETE' ? undefined : { content: 'x' };
  const tail = method === 'POST' ? '/9/replies' : '/9/replies/50';
  for (const token of [null, 'expired']) assert.equal((await call(method, token, { body, tail })).status, 401);
  assert.equal((await call(method, 'customer', { body, tail })).status, 403);
  assert.equal(queries.length, 0);
  unchanged(snapshot);
});
test('route cũ PUT / DELETE /:reviewId/reply không còn', async () => {
  const paths = require('../routes/admin-reviews').stack.filter(x => x.route).map(x => Object.keys(x.route.methods)[0] + ' ' + x.route.path);
  assert.deepEqual(paths.filter(x => /repl/.test(x)), ['post /:reviewId/replies', 'put /:reviewId/replies/:replyId', 'delete /:reviewId/replies/:replyId']);
});

for (const [token, id] of [['admin', ADMIN], ['staff', STAFF]]) test(token + ' trả lời được, đúng 1 dòng log', async () => {
  const reviews = structuredClone(db.reviews), r = await post(token, '  Cảm ơn bạn  ');
  assert.equal(r.status, 201);
  assert.deepEqual(r.body, { replies: [dto(101, 'Cảm ơn bạn', id, true, { role: token, repliedAt: NOW })] });
  assert.deepEqual(db.replies, [{ id: 101, review_id: 9, content: 'Cảm ơn bạn', replied_by: id, replied_role: token, created_at: new Date(NOW) }]);
  assert.deepEqual(db.reviews, reviews);
  assert.equal(db.audit.length, 1);
  const log = db.audit[0];
  assert.deepEqual([log.action, log.entity_type, log.entity_id, log.actor_user_id, log.actor_role], ['REVIEW_REPLY_CREATE', 'review', '9', id, token]);
  assert.deepEqual([json(log.before_json), json(log.after_json)], [null, { reply: { id: 101, product_id: 7, content: 'Cảm ơn bạn' } }]);
  assert.equal(commits, 1);
});

const WRITERS = [['POST', '/9/replies'], ['PUT', '/9/replies/50']];
for (const [method, tail] of WRITERS) {
  for (const body of [null, [], 'x', {}, { content: null }, { content: 1 }, { content: ['x'] }, { content: 'x', isHidden: true }, { text: 'x' }]) test(method + ' body sai ' + JSON.stringify(body), async () => {
    seed(STAFF); const snapshot = structuredClone(db), r = await call(method, 'admin', { body, tail });
    assert.deepEqual([r.status, r.body.code], [400, 'REVIEW_INVALID_INPUT']);
    assert.equal(queries.length, 0);
    unchanged(snapshot);
  });
  for (const [name, content] of [['rỗng', ''], ['toàn khoảng trắng', ' \n\t '], ['1001 ký tự', 'Đ'.repeat(1001)]]) test(method + ' nội dung ' + name + ' bị chặn', async () => {
    const r = await call(method, 'admin', { body: { content }, tail });
    assert.deepEqual([r.status, r.body.code], [400, 'REVIEW_INVALID_REPLY']);
    assert.equal(queries.length, 0);
  });
  test(method + ' 1000 ký tự được nhận, khoảng trắng hai đầu không tính', async () => {
    seed(STAFF);
    assert.equal((await call(method, 'admin', { body: { content: ' ' + 'Đ'.repeat(1000) + ' ' }, tail })).status, method === 'POST' ? 201 : 200);
    assert.equal(db.replies.at(method === 'POST' ? -1 : 0).content.length, 1000);
  });
}
for (const id of ['0', '-1', 'bad', '1.5', '2147483648']) test('mã đánh giá / mã phản hồi sai ' + id, async () => {
  const body = { content: 'x' };
  for (const r of [await call('POST', 'admin', { body, tail: '/' + id + '/replies' }), await call('PUT', 'admin', { body, tail: '/' + id + '/replies/50' }),
    await call('DELETE', 'admin', { tail: '/' + id + '/replies/50' }), await put('admin', 'x', id), await remove('admin', id)])
    assert.deepEqual([r.status, r.body.code], [400, 'REVIEW_INVALID_INPUT']);
  assert.equal(queries.length, 0);
});
test('đánh giá không tồn tại: 404 cho tạo, sửa, xoá', async () => {
  for (const r of [await post('admin', 'x', '/99/replies'), await call('PUT', 'admin', { body: { content: 'x' }, tail: '/99/replies/50' }), await call('DELETE', 'admin', { tail: '/99/replies/50' })])
    assert.deepEqual([r.status, r.body.code], [404, 'REVIEW_NOT_FOUND']);
  assert.deepEqual([commits, rollbacks, db.audit.length], [0, 3, 0]);
});

const RULES = [
  ['admin', 'của mình', ADMIN, true], ['admin', 'của staff', STAFF, true], ['admin', 'của admin khác', ADMIN2, true], ['admin', 'của tài khoản đã xoá', DELETED, true],
  ['staff', 'của mình', STAFF, true], ['staff', 'của admin', ADMIN, false], ['staff', 'của staff khác', STAFF2, false], ['staff', 'của tài khoản đã xoá', DELETED, false],
];
for (const [token, label, owner, allowed] of RULES) {
  const actor = TOKENS[token];
  test(token + ' SỬA phản hồi ' + label + ': ' + (allowed ? 'được' : '403'), async () => {
    seed(owner); const snapshot = structuredClone(db);
    const r = await put(token, 'Nội dung mới');
    if (!allowed) {
      assert.deepEqual([r.status, r.body.code], [403, 'REVIEW_REPLY_FORBIDDEN']);
      assert.equal(rollbacks, 1);
      return unchanged(snapshot);
    }
    assert.equal(r.status, 200);
    assert.deepEqual(r.body, { replies: [dto(50, 'Nội dung mới', owner, true)] });
    assert.deepEqual(db.replies, [{ ...snapshot.replies[0], content: 'Nội dung mới' }]);
    assert.deepEqual(db.reviews, snapshot.reviews);
    assert.equal(db.audit.length, 1);
    const log = db.audit[0];
    assert.deepEqual([log.action, log.entity_id, log.actor_user_id, log.actor_role], ['REVIEW_REPLY_UPDATE', '9', actor, token]);
    assert.deepEqual([json(log.before_json), json(log.after_json)],
      [{ reply: { id: 50, product_id: 7, content: 'Phản hồi cũ' } }, { reply: { id: 50, product_id: 7, content: 'Nội dung mới' } }]);
  });
  test(token + ' XOÁ phản hồi ' + label + ': ' + (allowed ? 'được' : '403'), async () => {
    seed(owner); const snapshot = structuredClone(db);
    const r = await remove(token);
    if (!allowed) {
      assert.deepEqual([r.status, r.body.code], [403, 'REVIEW_REPLY_FORBIDDEN']);
      assert.equal(rollbacks, 1);
      return unchanged(snapshot);
    }
    assert.deepEqual([r.status, r.body], [200, { replies: [] }]);
    assert.deepEqual([db.replies, db.reviews], [[], snapshot.reviews]);
    assert.equal(db.audit.length, 1);
    const log = db.audit[0];
    assert.deepEqual([log.action, log.entity_id, log.actor_user_id, log.actor_role], ['REVIEW_REPLY_DELETE', '9', actor, token]);
    assert.deepEqual([json(log.before_json), json(log.after_json)], [{ reply: { id: 50, product_id: 7, content: 'Phản hồi cũ' } }, null]);
  });
  test('GET chi tiết: ' + token + ' xem phản hồi ' + label + ', canManage = ' + allowed, async () => {
    seed(owner);
    const r = await call('GET', token, { tail: '/9' });
    assert.equal(r.status, 200);
    assert.deepEqual(r.body.replies, [dto(50, 'Phản hồi cũ', owner, allowed)]);
    assert.doesNotMatch(JSON.stringify(r.body), /PRIVATE|email|firebase|replied_|repliedBy|author_id/);
  });
  test('canManageReply: ' + token + ' ' + label, () => assert.equal(canManageReply({ id: actor, role: token }, owner), allowed));
}
test('canManageReply: customer không bao giờ được, kể cả trùng id', () => {
  assert.equal(canManageReply({ id: CUSTOMER, role: 'customer' }, CUSTOMER), false);
});

test('kết quả tạo / sửa / xoá không lộ email, id tài khoản, firebase_uid', async () => {
  seed(STAFF2);
  for (const r of [await post('staff', 'Một'), await put('admin', 'Hai'), await remove('admin')]) {
    assert.doesNotMatch(JSON.stringify(r.body), /PRIVATE|email|firebase|replied_|repliedBy|author_id/);
    for (const reply of r.body.replies) {
      assert.deepEqual(Object.keys(reply), ['id', 'content', 'repliedAt', 'author', 'canManage']);
      assert.deepEqual(Object.keys(reply.author), ['displayName', 'role', 'deleted']);
    }
  }
});

test('staff gửi kèm role=admin trong body hoặc query không được thêm quyền', async () => {
  seed(ADMIN); const snapshot = structuredClone(db);
  assert.equal((await call('PUT', 'staff', { body: { content: 'x', role: 'admin' }, tail: '/9/replies/50' })).status, 400);
  assert.equal((await call('POST', 'staff', { body: { content: 'x', role: 'admin' } })).status, 400);
  assert.equal((await put('staff', 'x', '50?role=admin')).status, 403);
  assert.equal((await call('DELETE', 'staff', { body: { role: 'admin' }, tail: '/9/replies/50' })).status, 403);
  assert.equal((await remove('staff', '50?role=admin')).status, 403);
  assert.equal((await call('GET', 'staff', { tail: '/9?role=admin' })).body.replies[0].canManage, false);
  unchanged(snapshot);
  assert.equal((await post('staff', 'x', '/9/replies?role=admin')).status, 201);
  assert.equal(replyRow(101).replied_role, 'staff');
});

test('staff gửi trước, admin gửi sau: còn đủ 2, đúng thứ tự, nội dung của staff không đổi, admin nhận cả hai', async () => {
  const first = await post('staff', 'Của staff'), staffRow = structuredClone(replyRow(101));
  assert.equal(first.body.replies.length, 1);
  const second = await post('admin', 'Của admin');
  assert.deepEqual(second.body.replies, [dto(101, 'Của staff', STAFF, true, { repliedAt: NOW }), dto(102, 'Của admin', ADMIN, true, { repliedAt: NOW })]);
  assert.deepEqual(replyRow(101), staffRow);
  assert.deepEqual(db.replies.map(x => x.content), ['Của staff', 'Của admin']);
  assert.deepEqual((await call('GET', 'staff', { tail: '/9' })).body.replies.map(x => [x.id, x.author.role, x.canManage]), [[101, 'staff', true], [102, 'admin', false]]);
});
test('phản hồi của người khác vừa xuất hiện dưới khoá: người gửi vẫn nhận đủ cả hai', async () => {
  afterFirstRead = d => d.replies.push({ id: 60, review_id: 9, content: 'Vừa ghi', replied_by: STAFF2, replied_role: 'staff', created_at: new Date(T1) });
  const r = await post('staff', 'x');
  assert.deepEqual(r.body.replies.map(x => [x.id, x.content, x.canManage]), [[60, 'Vừa ghi', false], [101, 'x', true]]);
});
test('một người trả lời 2 lần, kể cả cùng nội dung: 2 phản hồi, 2 thông báo, 2 dòng log', async () => {
  await post('staff', 'Cảm ơn'); await post('staff', 'Cảm ơn');
  assert.deepEqual(db.replies.map(x => [x.id, x.replied_by]), [[101, STAFF], [102, STAFF]]);
  assert.deepEqual(replyNotices(), [notice(101), notice(102)]);
  assert.deepEqual(db.audit.map(x => json(x.after_json).reply.id), [101, 102]);
  assert.deepEqual(published, [{ userId: CUSTOMER }, { userId: CUSTOMER }]);
});
test('sửa / xoá một phản hồi không đụng phản hồi khác và thông báo của nó', async () => {
  await post('staff', 'Một'); await post('staff', 'Hai'); await post('admin', 'Ba');
  const others = structuredClone([replyRow(102), replyRow(103)]), notices = structuredClone(db.notifications);
  assert.deepEqual((await put('staff', 'Một mới', 101)).body.replies.map(x => x.content), ['Một mới', 'Hai', 'Ba']);
  assert.deepEqual([replyRow(102), replyRow(103)], others);
  assert.deepEqual(db.notifications, notices);
  assert.deepEqual((await remove('staff', 101)).body.replies.map(x => x.id), [102, 103]);
  assert.deepEqual(db.replies, others);
  assert.deepEqual(db.notifications, notices.filter(x => x.data.replyId !== 101));
});
for (const [name, act] of [['sửa', () => put('admin', 'x', 60)], ['xoá', () => remove('admin', 60)]]) test('replyId thuộc đánh giá khác: ' + name + ' 404, không đổi gì', async () => {
  seed(STAFF); seed(STAFF, 'Của đánh giá 8', { id: 60, review_id: 8 }); seedNotice(60, 8);
  const snapshot = structuredClone(db), r = await act();
  assert.deepEqual([r.status, r.body.code], [404, 'REVIEW_REPLY_NOT_FOUND']);
  unchanged(snapshot);
});
test('author.role giữ nguyên khi tài khoản đã đổi role hoặc đã xoá', async () => {
  await post('staff', 'Của staff'); await post('admin', 'Của admin');
  const roles = async () => (await call('GET', 'admin', { tail: '/9' })).body.replies.map(x => [x.author.role, x.author.deleted]);
  assert.deepEqual(await roles(), [['staff', false], ['admin', false]]);
  db.users.find(u => u.id === STAFF).role = 'admin';
  assert.deepEqual(await roles(), [['staff', false], ['admin', false]]);
  db.users = db.users.filter(u => u.id !== STAFF);
  assert.deepEqual(await roles(), [['staff', true], ['admin', false]]);
});

test('sửa y hệt: trả kết quả bình thường, 0 UPDATE, 0 dòng log', async () => {
  seed(STAFF); const snapshot = structuredClone(db);
  const r = await put('staff', '  Phản hồi cũ ');
  assert.equal(r.status, 200);
  assert.deepEqual(r.body.replies, [dto(50, 'Phản hồi cũ', STAFF, true)]);
  assert.equal(writes().length, 0);
  assert.deepEqual(db, snapshot);
});
test('sửa y hệt phản hồi của người khác: staff vẫn bị 403', async () => {
  seed(ADMIN); const snapshot = structuredClone(db);
  assert.equal((await put('staff', 'Phản hồi cũ')).status, 403);
  unchanged(snapshot);
});
for (const [name, act] of [['sửa', () => put('admin', 'x')], ['xoá', () => remove('admin')]]) test(name + ' phản hồi không tồn tại: 404', async () => {
  const snapshot = structuredClone(db), r = await act();
  assert.deepEqual([r.status, r.body.code], [404, 'REVIEW_REPLY_NOT_FOUND']);
  unchanged(snapshot);
});
test('xoá rồi trả lời lại được, đứng tên người trả lời mới', async () => {
  seed(ADMIN);
  assert.equal((await remove('admin')).status, 200);
  assert.equal((await post('staff', 'Lần hai')).status, 201);
  assert.deepEqual(db.replies.map(x => x.replied_by), [STAFF]);
  assert.deepEqual(db.audit.map(x => x.action), ['REVIEW_REPLY_DELETE', 'REVIEW_REPLY_CREATE']);
});

for (const token of ['admin', 'staff']) test('đánh giá ẩn: ' + token + ' không tạo / sửa được, xoá được', async () => {
  review().is_hidden = true; seed(TOKENS[token]);
  const snapshot = structuredClone(db);
  for (const r of [await post(token, 'x'), await put(token, 'x'), await put(token, 'Phản hồi cũ')])
    assert.deepEqual([r.status, r.body.code], [409, 'REVIEW_HIDDEN']);
  unchanged(snapshot);
  assert.equal((await remove(token)).status, 200);
  assert.deepEqual([db.replies.length, review().is_hidden, db.audit.length], [0, true, 1]);
});
test('đánh giá ẩn kiểm trước phản hồi và quyền: sửa phản hồi của admin hoặc phản hồi không có đều nhận 409', async () => {
  seed(ADMIN); review().is_hidden = true;
  assert.equal((await put('staff', 'x')).body.code, 'REVIEW_HIDDEN');
  assert.equal((await put('staff', 'x', 999)).body.code, 'REVIEW_HIDDEN');
});

test('chỉ ghi dbo.review_replies, UPDATE chỉ đổi content, không đổi dòng nào trong dbo.reviews', async () => {
  const reviews = structuredClone(db.reviews);
  await post('staff', 'Một'); await put('admin', 'Hai', 101); await remove('admin', 101);
  assert.deepEqual(replyWrites().map(x => x.q), [
    'INSERT INTO dbo.review_replies(review_id,content,replied_by,replied_role) OUTPUT INSERTED.id VALUES(@rid,@content,@author,@role);',
    'UPDATE dbo.review_replies SET content=@content WHERE id=@reply AND review_id=@rid;',
    'DELETE FROM dbo.review_replies WHERE id=@reply AND review_id=@rid;']);
  assert.ok(!writes().some(x => /dbo\.reviews\b/.test(x.q)));
  assert.deepEqual(db.reviews, reviews);
});

const locks = () => queries.filter(x => x.q.includes('UPDLOCK')).map(x => (x.q.includes('dbo.users') ? 'users:' + x.p.uid : 'reviews:' + x.p.rid));
for (const [name, act, ok] of [['POST', () => post('admin', 'x'), 201], ['PUT', () => put('admin', 'x'), 200], ['DELETE', () => remove('admin'), 200]]) {
  test(name + ': khoá users trước, reviews sau, rồi mới tới review_replies, trong transaction', async () => {
    seed(STAFF);
    assert.equal((await act()).status, ok);
    assert.deepEqual(locks(), ['users:' + CUSTOMER, 'reviews:9']);
    assert.equal(queries[0].q, 'SELECT user_id FROM dbo.reviews WHERE id=@rid;');
    assert.ok(queries.findIndex(x => x.q.includes('dbo.review_replies')) > queries.findIndex(x => x.q.includes('dbo.reviews WITH (UPDLOCK,HOLDLOCK)')));
    assert.ok(queries.every(x => x.tx));
  });
  test(name + ': user_id null vẫn làm được, chỉ khoá reviews', async () => {
    seed(STAFF); review().user_id = null;
    assert.equal((await act()).status, ok);
    assert.deepEqual(locks(), ['reviews:9']);
  });
  test(name + ': đánh giá mất giữa hai lần đọc: 404', async () => {
    seed(STAFF); afterFirstRead = d => { d.reviews = []; };
    const r = await act();
    assert.deepEqual([r.status, r.body.code, commits], [404, 'REVIEW_NOT_FOUND', 0]);
  });
}
test('chỉ dùng giá trị đọc dưới khoá: đánh giá vừa bị ẩn thì 409, phản hồi vừa bị xoá thì 404', async () => {
  seed(STAFF);
  afterFirstRead = d => { d.reviews[0].is_hidden = true; };
  assert.equal((await post('staff', 'x')).status, 409);
  afterFirstRead = d => { d.replies = []; };
  assert.equal((await put('staff', 'x')).body.code, 'REVIEW_REPLY_NOT_FOUND');
  assert.equal(writes().length, 0);
});

const ACTS = [['tạo', () => post('admin', 'x')], ['sửa', () => put('admin', 'x')], ['xoá', () => remove('admin')]];
for (const [name, act] of ACTS) test('audit() lỗi khi ' + name + ': rollback, dữ liệu không đổi', async t => {
  t.mock.method(console, 'error', () => {});
  seed(STAFF); seedNotice();
  failAudit = true;
  const snapshot = structuredClone(db), r = await act();
  assert.equal(r.status, 500);
  assert.doesNotMatch(JSON.stringify(r.body), /PRIVATE/);
  assert.deepEqual(db, snapshot);
  assert.deepEqual([commits, rollbacks, published], [0, 1, []]);
});

test('hook nhận ctx đủ action, replyId, userId, productId, before, after', async () => {
  const calls = [], onCommitting = async (tx, result, ctx) => { calls.push([result.replies.map(x => x.content), ctx]); };
  const actor = { id: ADMIN, role: 'admin' };
  await createReply({}, { reviewId: 9, actor, content: 'Một', onCommitting });
  await updateReply({}, { reviewId: 9, replyId: 101, actor, content: 'Một', onCommitting });
  await updateReply({}, { reviewId: 9, replyId: 101, actor, content: 'Hai', onCommitting });
  review().user_id = null;
  await removeReply({}, { reviewId: 9, replyId: 101, actor, onCommitting });
  assert.deepEqual(calls, [
    [['Một'], { action: 'create', replyId: 101, userId: CUSTOMER, productId: 7, before: null, after: 'Một' }],
    [['Hai'], { action: 'update', replyId: 101, userId: CUSTOMER, productId: 7, before: 'Một', after: 'Hai' }],
    [[], { action: 'delete', replyId: 101, userId: null, productId: 7, before: 'Hai', after: null }]]);
});

test('GET chi tiết: chưa có phản hồi thì replies = [], không còn khoá reply; danh sách không có cả hai', async () => {
  const detail = (await call('GET', 'staff', { tail: '/9' })).body;
  assert.deepEqual(detail.replies, []);
  assert.ok(!Object.hasOwn(detail, 'reply'));
  seed(ADMIN);
  const list = (await call('GET', 'staff', { tail: '' })).body;
  assert.equal(list.reviews.length, 2);
  for (const row of list.reviews) assert.ok(!Object.hasOwn(row, 'reply') && !Object.hasOwn(row, 'replies'));
  assert.doesNotMatch(queries.at(-1).q, /review_replies|replied_/);
});
test('replies của POST / PUT / DELETE giống hệt replies của GET chi tiết', async () => {
  seed(ADMIN);
  for (const act of [() => post('staff', 'Cảm ơn'), () => put('staff', 'Mới', 101), () => remove('staff', 101)]) {
    const { replies } = (await act()).body;
    assert.deepEqual((await call('GET', 'staff', { tail: '/9' })).body.replies, replies);
  }
});

const others = () => db.notifications.filter(x => Number(x.id) < 0).map(x => x.id);
const replyNotices = () => notify.summarize(db.notifications.filter(x => x.type === 'review_reply' && x.ref_id === '9'));
const notice = (replyId, productId = 7) => ({ userId: CUSTOMER, type: 'review_reply', refId: '9', data: { productId, replyId } });
const seedNotice = (replyId = 50, ref = 9) => db.notifications.push({ id: '9000' + replyId, user_id: CUSTOMER, type: 'review_reply', ref_id: String(ref), data: { productId: 7, replyId }, read_at: new Date(T1) });

for (const token of ['admin', 'staff']) test('thông báo: ' + token + ' trả lời -> khách nhận đúng 1, phát sau commit cho đúng khách', async () => {
  assert.equal((await post(token, 'Cảm ơn')).status, 201);
  assert.deepEqual(replyNotices(), [notice(101)]);
  assert.deepEqual(others(), ['-1', '-2', '-3', '-4']);
  assert.deepEqual([published, commitsAtPublish], [[{ userId: CUSTOMER }], [1]]);
});
test('thông báo: productId = 0 vẫn tạo được', async () => {
  review().product_id = 0;
  assert.equal((await post('staff', 'Cảm ơn')).status, 201);
  assert.deepEqual(replyNotices(), [notice(101, 0)]);
});
for (const [name, token, content] of [['sửa', 'staff', 'Mới'], ['sửa y hệt', 'staff', 'Phản hồi cũ'], ['admin sửa phản hồi của staff', 'admin', 'Mới']]) test('thông báo: ' + name + ' không thêm, không đổi thông báo cũ', async () => {
  seed(STAFF); seedNotice();
  const before = structuredClone(db.notifications);
  assert.equal((await put(token, content)).status, 200);
  assert.deepEqual(db.notifications, before);
  assert.deepEqual(published, []);
  assert.ok(!queries.some(x => x.q.includes('dbo.notifications')));
});
test('thông báo: xoá phản hồi -> mất thông báo dù đã đọc, review_new cùng mã, phản hồi khác và đánh giá khác còn nguyên', async () => {
  seed(STAFF); seedNotice(); seed(STAFF, 'Khác', { id: 51 }); seedNotice(51); seedNotice(50, 8);
  assert.equal((await remove('staff')).status, 200);
  assert.deepEqual(replyNotices(), [notice(51)]);
  assert.ok(db.notifications.some(x => x.ref_id === '8' && x.data.replyId === 50));
  assert.deepEqual(others(), ['-1', '-2', '-3', '-4']);
  assert.deepEqual([published, commitsAtPublish], [[{ userId: CUSTOMER }], [1]]);
});
test('thông báo: xoá rồi trả lời lại -> đúng 1 thông báo mới', async () => {
  await post('staff', 'Lần một');
  await remove('staff', 101);
  await post('admin', 'Lần hai');
  assert.deepEqual(replyNotices(), [notice(102)]);
});
test('thông báo: user_id null -> trả lời và xoá thành công, 0 thông báo', async () => {
  review().user_id = null;
  assert.equal((await post('staff', 'Cảm ơn')).status, 201);
  assert.deepEqual([replyRow(101).content, db.audit.length, replyNotices().length], ['Cảm ơn', 1, 0]);
  assert.equal((await remove('staff', 101)).status, 200);
  assert.deepEqual(others(), ['-1', '-2', '-3', '-4']);
  assert.deepEqual(published, []);
});
test('thông báo: bị từ chối 400 / 403 / 404 / 409 thì không đổi gì', async () => {
  const cases = [
    [400, () => {}, () => post('staff', ' ')], [404, () => {}, () => post('staff', 'x', '/99/replies')],
    [404, () => {}, () => remove('staff')], [409, () => { review().is_hidden = true; }, () => post('staff', 'x')],
    [403, () => { review().is_hidden = false; seed(ADMIN); seedNotice(); }, () => put('staff', 'x')], [403, () => {}, () => remove('staff')]];
  for (const [status, prepare, act] of cases) {
    prepare();
    const snapshot = structuredClone(db);
    assert.equal((await act()).status, status);
    unchanged(snapshot);
  }
});
for (const [name, act] of [['INSERT', () => post('staff', 'x')], ['DELETE', () => remove('staff')]]) {
  test('thông báo: ' + name + ' lỗi -> rollback cả phản hồi lẫn nhật ký, không phát', async t => {
    t.mock.method(console, 'error', () => {});
    seed(STAFF); seedNotice();
    failNotify = true;
    const snapshot = structuredClone(db), r = await act();
    assert.equal(r.status, 500);
    assert.doesNotMatch(JSON.stringify(r.body), /PRIVATE/);
    assert.ok(queries.some(x => x.q.startsWith('INSERT INTO dbo.audit_logs')));
    assert.deepEqual(db, snapshot);
    assert.deepEqual([commits, rollbacks, published], [0, 1, []]);
  });
}
test('thông báo: commit lỗi -> không phát', async t => {
  t.mock.method(console, 'error', () => {});
  const commit = Transaction.prototype.commit;
  t.mock.method(Transaction.prototype, 'commit', async function () {
    if (this.data.notifications.some(x => Number(x.id) > 0)) throw Error('PRIVATE commit');
    return commit.call(this);
  });
  assert.equal((await post('staff', 'x')).status, 500);
  assert.deepEqual([replyNotices(), db.replies, published, rollbacks], [[], [], [], 1]);
});
