'use strict';
require('dotenv').config({ path: require('node:path').join(__dirname, '..', '.env'), quiet: true });
const path = require('node:path'), assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process'), express = require('express');
const db = require('../db'), { sql, config } = db;
const dbName = 'BreezeReviewReplyTest_' + process.pid + '_' + Date.now();
if (!/^BreezeReviewReplyTest_[0-9]+_[0-9]+$/.test(dbName) || dbName === config.database) throw Error('Unsafe test database');
const quoted = '[' + dbName + ']', serverDir = path.join(__dirname, '..'), ids = {}, ROUNDS = 25;
const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
let pool, server, base, created = false, checks = 0;
function adminSql(query) { execFileSync('sqlcmd', ['-E', '-S', config.server, '-d', 'master', '-No', '-b', '-Q', query], { stdio: 'pipe' }); }
function same(label, actual, expected) { assert.deepEqual(actual, expected, label); checks++; console.log('PASS: ' + label); }
function check(label, value) { same(label, !!value, true); }
async function rows(query, params = {}) {
  const request = pool.request();
  for (const [name, value] of Object.entries(params)) request.input(name, value);
  return (await request.query(query)).recordset;
}
async function user(token, role = 'customer') {
  ids[token] = (await rows(`INSERT INTO dbo.users(firebase_uid,display_name,email,role) OUTPUT INSERTED.id
    VALUES(@uid,@name,@email,@role);`, { uid: 'review-reply-fixture-' + token, name: 'Tên ' + token, email: token + '@example.test', role }))[0].id;
  return ids[token];
}
const dropUser = token => rows('UPDATE dbo.orders SET user_id=NULL WHERE user_id=@id; DELETE FROM dbo.users WHERE id=@id;', { id: ids[token] });
async function product() {
  const id = (await rows(`INSERT INTO dbo.products(slug,name_vi,price,category_id,stock) OUTPUT INSERTED.id
    VALUES('review-reply-fixture',N'Áo kiểm thử',100,(SELECT TOP(1) id FROM dbo.categories ORDER BY id),0);`))[0].id;
  const variants = await rows(`INSERT INTO dbo.product_variants(product_id,sku,size,stock,is_base) OUTPUT INSERTED.id,INSERTED.size
    VALUES(@pid,'REPLY-BASE',NULL,0,1),(@pid,'REPLY-M',N'M',0,0);`, { pid: id });
  return { id, variant: variants.find(v => v.size === 'M').id };
}
async function purchase(token, p) {
  const oid = (await rows("INSERT INTO dbo.orders(user_id,status,total_amount) OUTPUT INSERTED.id VALUES(@uid,'completed',100);", { uid: ids[token] }))[0].id;
  await rows(`INSERT INTO dbo.order_items(order_id,product_id,variant_id,product_name,size_snapshot,unit_price,quantity,line_total)
    VALUES(@oid,@pid,@vid,N'Áo kiểm thử',N'M',100,1,100);`, { oid, pid: p.id, vid: p.variant });
}
async function call(method, route, body, token) {
  const headers = token ? { Authorization: 'Bearer ' + token } : {};
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  const r = await fetch(base + '/api/' + route, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
  return { status: r.status, body: await r.json() };
}
const replyRoute = (rid, replyId) => 'admin/reviews/' + rid + '/replies' + (replyId === undefined ? '' : '/' + replyId);
const send = (rid, content, token) => call('POST', replyRoute(rid), { content }, token);
const edit = (rid, replyId, content, token) => call('PUT', replyRoute(rid, replyId), { content }, token);
const remove = (rid, replyId, token) => call('DELETE', replyRoute(rid, replyId), undefined, token);
const detail = async (rid, token) => (await call('GET', 'admin/reviews/' + rid, undefined, token)).body;
const stored = rid => rows('SELECT id,content,replied_by,replied_role FROM dbo.review_replies WHERE review_id=@rid ORDER BY id;', { rid });
const notices = async rid => (await rows("SELECT user_id,data FROM dbo.notifications WHERE type='review_reply' AND ref_id=@rid ORDER BY id;", { rid }))
  .map(row => ({ userId: row.user_id, ...JSON.parse(row.data) }));
const logs = async (rid, after = 0) => (await rows(`SELECT id,actor_user_id,actor_email,actor_role,action,entity_type,before_json,after_json
  FROM dbo.audit_logs WHERE entity_id=@rid AND action LIKE 'REVIEW_REPLY%' AND id>@after ORDER BY id;`, { rid: String(rid), after }))
  .map(row => ({ id: Number(row.id), actor: [row.actor_user_id, row.actor_email, row.actor_role], action: row.action, entity: row.entity_type,
    before: JSON.parse(row.before_json), after: JSON.parse(row.after_json) }));
const lastLog = async () => Number((await rows('SELECT COALESCE(MAX(id),0) AS id FROM dbo.audit_logs;'))[0].id);
async function main() {
  try {
    adminSql('CREATE DATABASE ' + quoted + ';'); created = true;
    adminSql('ALTER AUTHORIZATION ON DATABASE::' + quoted + ' TO [' + String(config.user).replace(/]/g, ']]') + '];');
    console.log('Created disposable database:', dbName);
    execFileSync(process.execPath, ['scripts/setup-db.js', '--fresh'], { cwd: serverDir, env: { ...process.env, DB_NAME: dbName }, stdio: 'pipe', maxBuffer: 1024 * 1024 });
    pool = await new sql.ConnectionPool({ ...config, database: dbName }).connect();
    same('pool targets the disposable database', (await rows('SELECT DB_NAME() AS name;'))[0].name, dbName);
    require.cache[require.resolve('../db')].exports = { ...db, getPool: async () => pool };
    require.cache[require.resolve('../firebase')] = { exports: { getAuth: () => ({ verifyIdToken: async token => {
      if (!Object.hasOwn(ids, token)) throw Error('Fixture token rejected');
      return { uid: 'review-reply-fixture-' + token, email: token + '@example.test', email_verified: true };
    } }) } };
    const security = require('../middleware/security');
    require.cache[require.resolve('../middleware/security')].exports = { ...security, buildUserActionLimiter: () => ((req, res, next) => next()) };
    const app = express(); app.use(express.json()); app.use('/api/admin', require('../routes/admin')); app.use('/api/products', require('../routes/products'));
    server = app.listen(0, '127.0.0.1'); await new Promise(resolve => server.once('listening', resolve)); base = 'http://127.0.0.1:' + server.address().port;

    for (const token of ['admin1', 'admin2']) await user(token, 'admin');
    for (const token of ['staff1', 'staff2', 'gone']) await user(token, 'staff');
    for (const token of ['owner', 'leaver']) await user(token);
    const p = await product(), reviews = 'products/' + p.id + '/reviews';
    for (const token of ['owner', 'leaver']) await purchase(token, p);
    const review = async (token = 'owner') => {
      const r = await call('POST', reviews, { rating: 4, variant_id: p.variant, comment: 'Bản đầu' }, token);
      assert.equal(r.status, 201, 'fixture review'); return r.body.id;
    };
    const saveReview = (rid, comment) => call('PATCH', reviews + '/' + rid, { rating: 5, variant_id: p.variant, comment }, 'owner');

    let rid = await review();
    same('guest and customer cannot reply', [(await send(rid, 'x')).status, (await send(rid, 'x', 'owner')).status], [401, 403]);
    const first = await send(rid, 'Staff trả lời', 'staff1'), second = await send(rid, 'Admin trả lời', 'admin1');
    same('staff then admin both create', [first.status, second.status], [201, 201]);
    same('both replies are stored in order with the right author and role', (await stored(rid)).map(r => [r.content, r.replied_by, r.replied_role]),
      [['Staff trả lời', ids.staff1, 'staff'], ['Admin trả lời', ids.admin1, 'admin']]);
    same('Admin API returns both replies in order', (await detail(rid, 'admin2')).replies.map(r => [r.content, r.author.displayName, r.author.role, r.author.deleted]),
      [['Staff trả lời', 'Tên staff1', 'staff', false], ['Admin trả lời', 'Tên admin1', 'admin', false]]);

    const [staffReply, adminReply] = (await stored(rid)).map(r => r.id);
    same('two creates make two notifications for the customer', await notices(rid),
      [staffReply, adminReply].map(replyId => ({ userId: ids.owner, productId: p.id, replyId })));
    same('edit succeeds', (await edit(rid, staffReply, 'Staff đã sửa', 'staff1')).status, 200);
    same('saving the same text succeeds', (await edit(rid, staffReply, 'Staff đã sửa', 'staff1')).status, 200);
    same('edit adds no notification', (await notices(rid)).length, 2);
    const open = await call('GET', reviews), publicReplies = open.body.reviews.find(r => r.id === rid).replies;
    same('public API lists both replies in order', publicReplies.map(r => r.content), ['Staff đã sửa', 'Admin trả lời']);
    check('public replies expose only content and repliedAt', publicReplies.every(r => Object.keys(r).sort().join() === 'content,repliedAt' && !Number.isNaN(Date.parse(r.repliedAt))));
    check('public JSON never names the staff', !/Tên (staff|admin)|@example|"role"|replied_|canManage/.test(JSON.stringify(open.body)));
    same('owner endpoint reports hasReply', (await call('GET', reviews + '/me', undefined, 'owner')).body.review.hasReply, true);
    same('delete succeeds', (await remove(rid, staffReply, 'staff1')).status, 200);
    same('delete removes exactly its own notification', (await notices(rid)).map(n => n.replyId), [adminReply]);
    const snapshot = (id, content) => ({ reply: { id, product_id: p.id, content } });
    const staffActor = [ids.staff1, 'staff1@example.test', 'staff'], adminActor = [ids.admin1, 'admin1@example.test', 'admin'];
    same('audit has the right action, actor and before/after; unchanged save adds no row', (await logs(rid)).map(({ id, ...row }) => row), [
      { actor: staffActor, action: 'REVIEW_REPLY_CREATE', entity: 'review', before: null, after: snapshot(staffReply, 'Staff trả lời') },
      { actor: adminActor, action: 'REVIEW_REPLY_CREATE', entity: 'review', before: null, after: snapshot(adminReply, 'Admin trả lời') },
      { actor: staffActor, action: 'REVIEW_REPLY_UPDATE', entity: 'review', before: snapshot(staffReply, 'Staff trả lời'), after: snapshot(staffReply, 'Staff đã sửa') },
      { actor: staffActor, action: 'REVIEW_REPLY_DELETE', entity: 'review', before: snapshot(staffReply, 'Staff đã sửa'), after: null },
    ]);
    await send(rid, 'Thêm một', 'staff2');
    same('customer deletes the replied review', (await call('DELETE', reviews + '/' + rid, undefined, 'owner')).status, 200);
    same('customer delete removes every reply and notification', [await stored(rid), await notices(rid)], [[], []]);

    rid = await review();
    const authors = ['admin1', 'admin2', 'staff1', 'staff2', 'gone'], target = {};
    for (const token of authors) { await send(rid, 'Của ' + token, token); target[token] = (await stored(rid)).at(-1).id; }
    await dropUser('gone');
    same('reply of a deleted account stays and is marked deleted', (await detail(rid, 'admin1')).replies.at(-1).author, { displayName: null, role: 'staff', deleted: true });
    const allowed = { admin1: authors, admin2: authors, staff1: ['staff1'], staff2: ['staff2'] };
    for (const actor of Object.keys(allowed)) {
      const list = (await detail(rid, actor)).replies;
      same(actor + ' canManage matches the permission table', authors.filter(token => list.find(r => r.id === target[token]).canManage), allowed[actor]);
      for (const token of authors) {
        const may = allowed[actor].includes(token), before = await stored(rid), mark = await lastLog(), noticeCount = (await notices(rid)).length;
        const put = await edit(rid, target[token], 'Sửa bởi ' + actor, actor);
        if (may) same(actor + ' may edit reply of ' + token, [put.status, (await stored(rid)).find(r => r.id === target[token]).content], [200, 'Sửa bởi ' + actor]);
        else {
          const del = await remove(rid, target[token], actor);
          same(actor + ' may not edit or delete reply of ' + token, [put.status, put.body.code, del.status, del.body.code], [403, 'REVIEW_REPLY_FORBIDDEN', 403, 'REVIEW_REPLY_FORBIDDEN']);
          same('refusal for ' + actor + ' on ' + token + ' writes nothing', [await stored(rid), await logs(rid, mark), (await notices(rid)).length], [before, [], noticeCount]);
        }
      }
    }
    for (const [actor, token] of [['staff1', 'staff1'], ['admin1', 'admin1'], ['admin1', 'admin2'], ['admin1', 'staff2'], ['admin1', 'gone']]) {
      const removed = await remove(rid, target[token], actor);
      same(actor + ' may delete reply of ' + token, [removed.status, (await stored(rid)).some(r => r.id === target[token])], [200, false]);
    }
    same('all replies removed leaves no notification', await notices(rid), []);
    same('missing reply returns 404', [(await edit(rid, target.gone, 'x', 'admin1')).body.code, (await remove(rid, target.gone, 'admin1')).body.code], ['REVIEW_REPLY_NOT_FOUND', 'REVIEW_REPLY_NOT_FOUND']);

    const together = await Promise.all([send(rid, 'Cùng lúc 1', 'staff1'), send(rid, 'Cùng lúc 2', 'admin1')]);
    same('two simultaneous replies both succeed', together.map(r => r.status), [201, 201]);
    const pair = await stored(rid);
    same('both simultaneous replies are kept', pair.map(r => r.content).sort(), ['Cùng lúc 1', 'Cùng lúc 2']);
    same('simultaneous replies make two notifications', (await notices(rid)).map(n => n.replyId).sort((a, b) => a - b), pair.map(r => r.id));

    const long = 'Cảm ơn quý khách đã ủng hộ! 😀👨‍👩‍👧 Ưu đãi ở Huế, Đà Nẵng, Buôn Ma Thuột 🇻🇳\n'.repeat(20).slice(0, 992).replace(/[\ud800-\udbff]$/, '.').padEnd(996, 'ợ') + '😍🎉';
    same('fixture text is exactly 1000 UTF-16 units', long.length, 1000);
    const longSent = await send(rid, long, 'staff1');
    const longId = (await stored(rid)).at(-1).id;
    same('1000 characters are accepted and read back unchanged from SQL, Admin and public API', [longSent.status, (await stored(rid)).at(-1).content === long,
      (await detail(rid, 'staff1')).replies.at(-1).content === long, (await call('GET', reviews)).body.reviews.find(r => r.id === rid).replies.at(-1).content === long,
      (await logs(rid)).at(-1).after.reply.content === long], [201, true, true, true, true]);
    same('1001 characters are rejected', (await send(rid, long + 'x', 'staff1')).body.code, 'REVIEW_INVALID_REPLY');

    same('hide succeeds', (await call('PATCH', 'admin/reviews/' + rid + '/visibility', { isHidden: true }, 'admin1')).status, 200);
    const hiddenBefore = await stored(rid), hiddenMark = await lastLog();
    same('hidden review refuses create and edit', [(await send(rid, 'x', 'admin1')).body.code, (await edit(rid, longId, 'x', 'staff1')).body.code], ['REVIEW_HIDDEN', 'REVIEW_HIDDEN']);
    same('refused create and edit write nothing', [await stored(rid), await logs(rid, hiddenMark)], [hiddenBefore, []]);
    check('replies of a hidden review are not public', !(await call('GET', reviews)).body.reviews.some(r => r.id === rid));
    same('hidden review still allows delete', [(await remove(rid, longId, 'staff1')).status, (await stored(rid)).length], [200, 2]);
    await call('DELETE', reviews + '/' + rid, undefined, 'owner');

    const orphan = await review('leaver'); await dropUser('leaver');
    same('review survives without its customer', (await rows('SELECT user_id FROM dbo.reviews WHERE id=@rid;', { rid: orphan }))[0].user_id, null);
    same('review without customer can be answered, with no notification', [(await send(orphan, 'Vẫn trả lời được', 'staff1')).status, (await stored(orphan)).length, await notices(orphan)], [201, 1, []]);

    rid = await review();
    const editRace = { saved: 0, replied: 0 };
    for (let i = 0; i < ROUNDS; i++) {
      const text = 'Khách sửa lần ' + i, delay = (i % 13) * 3 - 18, mark = await lastLog();
      const previous = (await rows('SELECT comment FROM dbo.reviews WHERE id=@rid;', { rid }))[0].comment;
      const [saved, replied] = await Promise.all([wait(Math.max(0, delay)).then(() => saveReview(rid, text)), wait(Math.max(0, -delay)).then(() => send(rid, 'Trả lời lần ' + i, 'staff1'))]);
      assert.equal(replied.status, 201, 'edit race ' + i + ' reply');
      const comment = (await rows('SELECT comment FROM dbo.reviews WHERE id=@rid;', { rid }))[0].comment;
      if (saved.status === 200) {
        const order = (await rows("SELECT action FROM dbo.audit_logs WHERE entity_id=@rid AND id>@mark ORDER BY id;", { rid: String(rid), mark })).map(r => r.action);
        assert.deepEqual([comment, order], [text, ['REVIEW_UPDATE', 'REVIEW_REPLY_CREATE']], 'edit race ' + i + ' saved first'); editRace.saved++;
      } else {
        assert.deepEqual([saved.status, saved.body.code, comment], [409, 'REVIEW_REPLIED', previous], 'edit race ' + i + ' refused'); editRace.replied++;
      }
      const [only, extra] = await stored(rid); assert.ok(only && !extra, 'edit race ' + i + ' one reply');
      assert.equal((await remove(rid, only.id, 'admin1')).status, 200, 'edit race ' + i + ' cleanup');
    }
    same(ROUNDS + ' reply/edit races finish without deadlock', editRace.saved + editRace.replied, ROUNDS);
    check('edit races covered both orders: ' + JSON.stringify(editRace), editRace.saved > 0 && editRace.replied > 0);
    await call('DELETE', reviews + '/' + rid, undefined, 'owner');

    const deleteRace = { repliedFirst: 0, deletedFirst: 0 };
    for (let i = 0; i < ROUNDS; i++) {
      const id = await review(), delay = (i % 13) * 3 - 18;
      const [gone, replied] = await Promise.all([wait(Math.max(0, delay)).then(() => call('DELETE', reviews + '/' + id, undefined, 'owner')), wait(Math.max(0, -delay)).then(() => send(id, 'Trả lời ' + i, 'staff1'))]);
      assert.equal(gone.status, 200, 'delete race ' + i + ' delete');
      if (replied.status === 201) deleteRace.repliedFirst++;
      else { assert.deepEqual([replied.status, replied.body.code], [404, 'REVIEW_NOT_FOUND'], 'delete race ' + i + ' reply'); deleteRace.deletedFirst++; }
      assert.deepEqual([await stored(id), await notices(id)], [[], []], 'delete race ' + i + ' leftovers');
    }
    same(ROUNDS + ' reply/delete races finish without deadlock', deleteRace.repliedFirst + deleteRace.deletedFirst, ROUNDS);
    check('delete races covered both orders: ' + JSON.stringify(deleteRace), deleteRace.repliedFirst > 0 && deleteRace.deletedFirst > 0);
    same('no orphan reply or notification in the whole database', await rows(`SELECT
      (SELECT COUNT(*) FROM dbo.review_replies rr WHERE NOT EXISTS (SELECT 1 FROM dbo.reviews r WHERE r.id=rr.review_id)) AS replies,
      (SELECT COUNT(*) FROM dbo.notifications n WHERE n.type='review_reply' AND NOT EXISTS (SELECT 1 FROM dbo.review_replies rr
        WHERE rr.review_id=n.ref_id AND rr.id=TRY_CAST(JSON_VALUE(n.data,'$.replyId') AS INT))) AS notifications;`), [{ replies: 0, notifications: 0 }]);
    console.log('SQL REVIEW REPLY VERIFY:', checks, 'checks passed; no production fixtures.');
  } finally {
    if (server) await new Promise(resolve => server.close(resolve));
    if (pool) await pool.close();
    if (created) { adminSql('ALTER DATABASE ' + quoted + ' SET SINGLE_USER WITH ROLLBACK IMMEDIATE; DROP DATABASE ' + quoted + ';'); console.log('Dropped disposable database:', dbName); }
  }
}
main().catch(error => { console.error('Review reply SQL verification FAILED:', error.message); process.exitCode = 1; });
