'use strict';
const { test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const realSql = require('mssql');
const support = require('../lib/customer-support');
const { mergeGuest } = require('../lib/support-session');
const { hub } = require('../lib/support-events');

const originalRequest = realSql.Request;
const originalTransaction = realSql.Transaction;
let calls, order, notices, respond, unsubscribe;

class FakeRequest {
  constructor() { this.params = {}; }
  input(name, type, value) { this.params[name] = value; return this; }
  async query(text) {
    const q = text.replace(/\s+/g, ' ').trim();
    calls.push({ q, p: { ...this.params } });
    return respond(q, this.params);
  }
  async batch(text) { return this.query(text); }
}
class FakeTransaction extends EventEmitter {
  async begin() { order.push('begin'); }
  async commit() { order.push('commit'); }
  async rollback() { order.push('rollback'); }
}
const fakePool = { request: () => new FakeRequest() };

before(() => {
  realSql.Request = FakeRequest;
  realSql.Transaction = FakeTransaction;
  unsubscribe = hub.subscribe(notice => { notices.push(notice); order.push('publish'); });
});
after(() => {
  realSql.Request = originalRequest;
  realSql.Transaction = originalTransaction;
  unsubscribe();
});
beforeEach(() => {
  calls = [];
  order = [];
  notices = [];
  respond = () => { throw new Error('unexpected query'); };
});

const conversation = extra => ({ id: '10', user_id: 4, history_revision: '1', admin_read_message_id: null,
  customer_read_message_id: null, created_at: new Date(0), updated_at: new Date(0), ...extra });

function script(options = {}) {
  const { role = 'customer', row = conversation(), owns = true, unread = 0, failUpdate = false, guestRow = null } = options;
  return q => {
    if (q.startsWith('SELECT role FROM dbo.users WITH (UPDLOCK,HOLDLOCK)')) return { recordset: [{ role }] };
    if (q.startsWith('SELECT * FROM dbo.support_conversations WITH (UPDLOCK,HOLDLOCK) WHERE user_id=@uid')) return { recordset: row ? [row] : [] };
    if (q.startsWith('SELECT conversation_id FROM dbo.support_guest_sessions WHERE token_hash=@hash')) return { recordset: [{ conversation_id: '10' }] };
    if (q.startsWith('SELECT * FROM dbo.support_conversations WITH (UPDLOCK,HOLDLOCK) WHERE id=@cid')) return { recordset: [guestRow || row] };
    if (q.startsWith('SELECT display_name,email FROM dbo.support_guest_sessions')) return { recordset: [{ display_name: 'Khách', email: 'k@example.test' }] };
    if (q.startsWith('SELECT id FROM dbo.support_messages WHERE conversation_id=@cid AND id=@mid')) return { recordset: owns ? [{ id: '1' }] : [] };
    if (q.startsWith('UPDATE dbo.support_conversations SET customer_read_message_id=@mid')) {
      if (failUpdate) throw new Error('fixture update failure');
      return { recordset: [], rowsAffected: [1] };
    }
    if (q.startsWith("SELECT COUNT(*) AS n FROM dbo.support_messages WHERE conversation_id=@cid AND sender_kind='admin'")) return { recordset: [{ n: unread }] };
    if (q.startsWith('SELECT TOP (@limit) m.id')) return { recordset: [] };
    if (q.startsWith('SELECT CONVERT(varchar(20),COUNT_BIG(*)) AS n FROM dbo.support_messages')) return { recordset: [{ n: '0' }] };
    throw new Error('unexpected query: ' + q.slice(0, 80));
  };
}
const customer = { kind: 'customer', userId: 4 };
const updates = () => calls.filter(c => c.q.startsWith('UPDATE dbo.support_conversations SET customer_read_message_id'));
const forbidden = error => error instanceof support.SupportError && error.status === 403 && error.code === 'SUPPORT_CUSTOMER_ONLY';

test('chỉ khách đăng nhập được đánh dấu đã đọc: khách vãng lai, admin và principal rỗng bị 403 trước mọi truy cập SQL', async () => {
  for (const who of [{ kind: 'guest', hash: Buffer.alloc(32) }, { kind: 'admin', userId: 1 }, {}, null]) {
    await assert.rejects(support.markCustomerRead(fakePool, who, '5'), forbidden);
  }
  assert.deepEqual([calls.length, order, notices], [0, [], []]);
});

test('mã tin không hợp lệ bị 400, không mở transaction', async () => {
  for (const value of ['0', '-1', 'abc', '1 OR 1=1', '9223372036854775808', 5, null, undefined, ['5']]) {
    await assert.rejects(support.markCustomerRead(fakePool, customer, value), e => e.status === 400 && e.code === 'SUPPORT_INVALID_INPUT');
  }
  assert.deepEqual([calls.length, order], [0, []]);
});

test('lần đầu đọc: ghi con trỏ, trả về { conversationId, readMessageId, unread } và publish audience customer SAU commit', async () => {
  respond = script({ unread: 2 });
  const result = await support.markCustomerRead(fakePool, customer, '5');
  assert.deepEqual(result, { conversationId: '10', readMessageId: '5', unread: 2 });
  assert.equal(updates().length, 1);
  assert.equal(updates()[0].p.mid, '5');
  assert.equal(updates()[0].p.cid, '10');
  assert.deepEqual(notices, [{ audience: 'customer', conversationId: '10', customerId: 4 }]);
  assert.deepEqual(order, ['begin', 'commit', 'publish']);
});

test('con trỏ chỉ tiến: id lớn hơn con trỏ hiện tại thì cập nhật', async () => {
  respond = script({ row: conversation({ customer_read_message_id: '5' }) });
  const result = await support.markCustomerRead(fakePool, customer, '9');
  assert.equal(result.readMessageId, '9');
  assert.equal(updates().length, 1);
  assert.equal(notices.length, 1);
});

test('con trỏ không lùi: id nhỏ hơn con trỏ giữ nguyên, không UPDATE, không publish', async () => {
  respond = script({ row: conversation({ customer_read_message_id: '8' }), unread: 1 });
  const result = await support.markCustomerRead(fakePool, customer, '5');
  assert.deepEqual(result, { conversationId: '10', readMessageId: '8', unread: 1 });
  assert.deepEqual([updates().length, notices.length], [0, 0]);
  assert.deepEqual(order, ['begin', 'commit']);
});

test('đọc lại đúng mốc hiện tại không đổi gì và không publish', async () => {
  respond = script({ row: conversation({ customer_read_message_id: '8' }) });
  const result = await support.markCustomerRead(fakePool, customer, '8');
  assert.equal(result.readMessageId, '8');
  assert.deepEqual([updates().length, notices.length], [0, 0]);
});

test('so sánh id bằng BigInt, không mất độ chính xác ở số lớn', async () => {
  respond = script({ row: conversation({ customer_read_message_id: '9007199254740993' }) });
  const back = await support.markCustomerRead(fakePool, customer, '9007199254740992');
  assert.equal(back.readMessageId, '9007199254740993');
  assert.equal(updates().length, 0);
  const forward = await support.markCustomerRead(fakePool, customer, '9007199254740994');
  assert.equal(forward.readMessageId, '9007199254740994');
  assert.equal(updates().length, 1);
});

test('tin không thuộc hội thoại của khách: 404 SUPPORT_NOT_FOUND, rollback, không ghi, không publish', async () => {
  respond = script({ owns: false });
  await assert.rejects(support.markCustomerRead(fakePool, customer, '5'),
    e => e instanceof support.SupportError && e.status === 404 && e.code === 'SUPPORT_NOT_FOUND');
  assert.equal(updates().length, 0);
  assert.deepEqual([notices.length, order], [0, ['begin', 'rollback']]);
  const lookup = calls.find(c => c.q.startsWith('SELECT id FROM dbo.support_messages'));
  assert.equal(lookup.p.cid, '10');
});

test('khách chưa có hội thoại: 404 SUPPORT_NOT_FOUND', async () => {
  respond = script({ row: null });
  await assert.rejects(support.markCustomerRead(fakePool, customer, '5'), e => e.status === 404 && e.code === 'SUPPORT_NOT_FOUND');
  assert.deepEqual([updates().length, notices.length], [0, 0]);
});

test('role SQL hiện tại không còn là customer: bị chặn, không ghi, không publish', async () => {
  respond = script({ role: 'admin' });
  await assert.rejects(support.markCustomerRead(fakePool, customer, '5'), e => e.status === 403);
  assert.deepEqual([updates().length, notices.length], [0, 0]);
});

test('UPDATE lỗi thì rollback và không publish', async () => {
  respond = script({ failUpdate: true });
  await assert.rejects(support.markCustomerRead(fakePool, customer, '5'), /fixture update failure/);
  assert.deepEqual([notices.length, order], [0, ['begin', 'rollback']]);
});

test('customerUnread chỉ đếm tin admin sau con trỏ của chính khách; tin system và tin của khách không tính', async () => {
  respond = (q, params) => {
    assert.match(q, /FROM dbo\.support_conversations c JOIN dbo\.support_messages m ON m\.conversation_id=c\.id/);
    assert.match(q, /c\.user_id=@uid AND m\.sender_kind='admin' AND m\.id>COALESCE\(c\.customer_read_message_id,0\)/);
    assert.equal(params.uid, 4);
    return { recordset: [{ n: 3 }] };
  };
  assert.equal(await support.customerUnread(fakePool, 4), 3);
  assert.equal(calls.length, 1);
});

test('customerUnread trả 0 khi người dùng chưa có hội thoại', async () => {
  respond = () => ({ recordset: [{ n: 0 }] });
  assert.equal(await support.customerUnread(fakePool, 4), 0);
});

test('adminUnread đếm hội thoại (không đếm tin) theo đúng điều kiện cột unread của hộp thư', async () => {
  respond = q => {
    assert.match(q, /^SELECT COUNT\(\*\) AS n FROM dbo\.support_conversations c WHERE/);
    assert.match(q, /EXISTS \(SELECT 1 FROM dbo\.support_messages m WHERE m\.conversation_id=c\.id AND m\.sender_kind='customer' AND \(c\.admin_read_message_id IS NULL OR m\.id>c\.admin_read_message_id\)\)/);
    assert.match(q, /c\.user_id IS NOT NULL OR EXISTS \(SELECT 1 FROM dbo\.support_guest_sessions g WHERE g\.conversation_id=c\.id AND g\.revoked_at IS NULL AND g\.expires_at>SYSUTCDATETIME\(\)\)/);
    return { recordset: [{ n: 7 }] };
  };
  assert.equal(await support.adminUnread(fakePool), 7);
  assert.equal(calls.length, 1);
});

test('currentConversation của khách thêm customerReadMessageId (chuỗi hoặc null) và unread, giữ nguyên trường cũ', async () => {
  respond = script({ row: conversation({ customer_read_message_id: '8' }), unread: 2 });
  const read = await support.currentConversation(fakePool, customer);
  assert.deepEqual(Object.keys(read.conversation), ['id', 'kind', 'createdAt', 'updatedAt']);
  assert.equal(read.conversation.id, '10');
  assert.equal(read.customerReadMessageId, '8');
  assert.equal(read.unread, 2);
  respond = script({ unread: 0 });
  const fresh = await support.currentConversation(fakePool, customer);
  assert.equal(fresh.customerReadMessageId, null);
  assert.equal(fresh.unread, 0);
});

test('currentConversation của admin và khách vãng lai giữ nguyên response cũ', async () => {
  respond = script({ role: 'admin' });
  const admin = await support.currentConversation(fakePool, { kind: 'admin', userId: 1 });
  assert.deepEqual(Object.keys(admin), ['conversation']);
  respond = script({ guestRow: conversation({ user_id: null }) });
  const guest = await support.currentConversation(fakePool, { kind: 'guest', hash: Buffer.alloc(32) });
  assert.deepEqual(Object.keys(guest), ['conversation']);
  assert.equal(guest.conversation.kind, 'guest');
  assert.ok(!calls.some(c => c.q.includes("sender_kind='admin'")));
});

test('history của khách có customerReadMessageId + unread, không có readMessageId/messageCount của admin', async () => {
  respond = script({ row: conversation({ customer_read_message_id: '3' }), unread: 4 });
  const result = await support.history(fakePool, customer, null, { limit: 50, before: null });
  assert.equal(result.customerReadMessageId, '3');
  assert.equal(result.unread, 4);
  assert.ok(!('readMessageId' in result) && !('messageCount' in result));
  assert.deepEqual(Object.keys(result).sort(), ['conversation', 'customerReadMessageId', 'historyRevision', 'messages', 'nextBefore', 'unread']);
});

test('history của admin giữ nguyên: readMessageId + messageCount, không có trường dành cho khách', async () => {
  respond = script({ role: 'admin', row: conversation({ admin_read_message_id: '6', customer_read_message_id: '3' }) });
  const result = await support.history(fakePool, { kind: 'admin', userId: 1 }, '10', { limit: 50, before: null });
  assert.deepEqual(Object.keys(result).sort(), ['conversation', 'historyRevision', 'messageCount', 'messages', 'nextBefore', 'readMessageId']);
  assert.equal(result.readMessageId, '6');
  assert.ok(!calls.some(c => c.q.includes("sender_kind='admin' AND id>@mid")));
});

test('history của khách vãng lai giữ nguyên: không có trường chưa đọc nào', async () => {
  respond = script({ guestRow: conversation({ user_id: null, customer_read_message_id: '3' }) });
  const result = await support.history(fakePool, { kind: 'guest', hash: Buffer.alloc(32) }, null, { limit: 50, before: null });
  assert.deepEqual(Object.keys(result).sort(), ['conversation', 'historyRevision', 'messages', 'nextBefore']);
});

test('customerReadInput nhận đúng một khoá messageId là chuỗi id hợp lệ', () => {
  assert.deepEqual(support.customerReadInput({ messageId: '9223372036854775807' }), { messageId: '9223372036854775807' });
  const bad = body => assert.throws(() => support.customerReadInput(body), e => e.status === 400 && e.code === 'SUPPORT_INVALID_INPUT');
  for (const body of [null, [], 'x', 4, {}, { messageId: 1 }, { messageId: '0' }, { messageId: '9223372036854775808' }, { messageId: ['1'] },
    { messageId: '1', messageCount: '1' }, { messageId: '1', userId: 2 }, { messageId: '1', unread: 0 }]) bad(body);
});

function mergeScript(own) {
  const statements = [];
  const rows = { 3: conversation({ id: '3', user_id: 4 }), 7: conversation({ id: '7', user_id: null }) };
  respond = (q, params) => {
    if (q.startsWith('SELECT role FROM dbo.users')) return { recordset: [{ role: 'customer' }] };
    if (q.startsWith('SELECT conversation_id FROM dbo.support_guest_sessions WHERE token_hash=@hash')) return { recordset: [{ conversation_id: '7' }] };
    if (q.startsWith('SELECT id FROM dbo.support_conversations WHERE user_id=@uid')) return { recordset: own ? [{ id: '3' }] : [] };
    if (q.startsWith('SELECT * FROM dbo.support_conversations WITH (UPDLOCK,HOLDLOCK) WHERE id=@cid')) return { recordset: [rows[params.cid]] };
    if (q.startsWith('SELECT id FROM dbo.support_guest_sessions WITH (UPDLOCK,HOLDLOCK)')) return { recordset: [{ id: '1' }] };
    statements.push(q);
    return { recordset: [] };
  };
  return statements;
}

test('gộp khách vào tài khoản chưa có hội thoại: tin admin khách đã thấy được đánh dấu đã đọc ngay trong lệnh nhận hội thoại', async () => {
  const statements = mergeScript(false);
  const result = await mergeGuest(fakePool, customer, Buffer.alloc(32));
  assert.deepEqual(result, { merged: true, conversationId: '7' });
  assert.equal(statements.length, 1);
  const [adopt] = statements;
  assert.match(adopt, /UPDATE dbo\.support_conversations SET user_id=@uid,history_revision=history_revision\+1, customer_read_message_id=\(SELECT MAX\(id\) FROM dbo\.support_messages WHERE conversation_id=@cid AND sender_kind='admin'\) WHERE id=@cid;/);
  assert.ok(adopt.indexOf('DELETE FROM dbo.support_guest_sessions') < adopt.indexOf('customer_read_message_id'));
});

test('gộp vào hội thoại sẵn có: con trỏ khách được xoá trước khi chuyển tin và tính lại sau khi xoá hội thoại nguồn', async () => {
  const statements = mergeScript(true);
  const result = await mergeGuest(fakePool, customer, Buffer.alloc(32));
  assert.deepEqual(result, { merged: true, conversationId: '3' });
  assert.equal(statements.length, 1);
  const [merge] = statements;
  const at = text => { const i = merge.indexOf(text); assert.ok(i >= 0, text); return i; };
  assert.match(merge, /DECLARE @bound BIGINT=CASE WHEN @targetRead IS NULL THEN @sourceSeen WHEN @sourceSeen IS NULL OR @targetRead>=@sourceSeen THEN @targetRead ELSE @sourceSeen END;/);
  assert.ok(at('DECLARE @targetRead') < at('customer_read_message_id=NULL'));
  assert.ok(at('DECLARE @sourceSeen') < at('customer_read_message_id=NULL'));
  assert.ok(at('customer_read_message_id=NULL') < at('DELETE FROM dbo.support_messages WHERE conversation_id IN (@source,@target) AND system_code'));
  assert.ok(at('customer_read_message_id=NULL') < at('UPDATE dbo.support_messages SET conversation_id=@target'));
  assert.ok(at('DELETE FROM dbo.support_conversations WHERE id=@source') < at('DECLARE @customerCursor'));
  assert.match(merge, /DECLARE @customerCursor BIGINT=\(SELECT MAX\(id\) FROM dbo\.support_messages WHERE conversation_id=@target AND id<=@bound\);/);
  assert.match(merge, /SET admin_read_message_id=@cursor,customer_read_message_id=@customerCursor,/);
});
