'use strict';
const { test, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const realSql = require('mssql');

const OLD = 'quý khách vui lòng đợi ít phút';
const NEW = 'quý khách chờ giây lát, chúng tôi sẽ trả lời ngay';
let db, txs;

class Transaction {
  constructor() { this.id = txs.length + 1; this.state = 'new'; txs.push(this); }
  async begin() { this.state = 'open'; }
  async commit() { this.state = 'committed'; }
  async rollback() { this.state = 'rolledback'; }
}
const rs = rows => ({ recordset: rows, rowsAffected: [rows.length] });
const customers = cid => db.messages.filter(m => m.conversation_id === cid && m.sender_kind === 'customer');
const dto = m => ({ id: m.id, sender_kind: m.sender_kind, body: m.body, created_at: m.created_at, admin_actor_id: null,
  original_user_id: null, admin_name: null, customer_name: 'Khách' });
function insert(tx, row) {
  if (row.sender_kind === 'system' && !(row.system_code === 'first_wait' && (row.body === OLD || row.body === NEW))) {
    throw Object.assign(new Error('CHECK CK_support_messages_system'), { number: 547 });
  }
  const m = { id: db.messages.length + 1, created_at: new Date(Date.UTC(2026, 11, 15, 8, 0, db.messages.length)), tx: tx.id, ...row };
  db.messages.push(m);
  return m;
}
class Request {
  constructor(tx) { this.tx = tx; this.p = {}; }
  input(name, type, value) { this.p[name] = value; return this; }
  async query(raw) {
    const q = raw.replace(/\s+/g, ' ').trim(), p = this.p;
    assert.equal(this.tx && this.tx.state, 'open', 'mọi câu SQL nằm trong transaction đang mở');
    if (q === 'SELECT role FROM dbo.users WITH (UPDLOCK,HOLDLOCK) WHERE id=@uid;') return rs([{ role: 'customer' }]);
    if (q === 'SELECT * FROM dbo.support_conversations WITH (UPDLOCK,HOLDLOCK) WHERE user_id=@uid;') {
      return rs(db.conversations.filter(c => c.user_id === p.uid));
    }
    if (q === 'INSERT INTO dbo.support_conversations(user_id) OUTPUT INSERTED.* VALUES(@uid);') {
      const c = { id: 10, user_id: p.uid, created_at: new Date(0), updated_at: new Date(0) };
      db.conversations.push(c);
      return rs([c]);
    }
    if (q.startsWith('SELECT id,body FROM dbo.support_messages WHERE conversation_id=@cid AND sender_kind=@kind')) {
      return rs(db.messages.filter(m => m.conversation_id === p.cid && m.sender_kind === p.kind && m.client_message_id === p.key));
    }
    if (q.startsWith('INSERT INTO dbo.support_messages(conversation_id,sender_kind,admin_actor_id,body,client_message_id) OUTPUT INSERTED.id')) {
      const m = insert(this.tx, { conversation_id: p.cid, sender_kind: p.kind, body: p.text, client_message_id: p.key, system_code: null });
      return rs([{ id: m.id }]);
    }
    if (q.startsWith("INSERT INTO dbo.support_messages(conversation_id,sender_kind,body,system_code) SELECT @cid,'system',@text,'first_wait'")) {
      assert.ok(q.includes("WHERE (SELECT COUNT_BIG(*) FROM dbo.support_messages WHERE conversation_id=@cid AND sender_kind='customer')=1"));
      assert.ok(q.endsWith("AND NOT EXISTS(SELECT 1 FROM dbo.support_messages WHERE conversation_id=@cid AND system_code='first_wait');"));
      const already = db.messages.some(m => m.conversation_id === p.cid && m.system_code === 'first_wait');
      if (customers(p.cid).length === 1 && !already) {
        insert(this.tx, { conversation_id: p.cid, sender_kind: 'system', body: p.text, client_message_id: null, system_code: 'first_wait' });
        return rs([]);
      }
      return rs([]);
    }
    if (q.startsWith('SELECT m.id,m.sender_kind,m.body') && q.endsWith('WHERE m.id=@mid;')) {
      return rs(db.messages.filter(m => m.id === p.mid).map(dto));
    }
    if (q.startsWith('SELECT m.id,m.sender_kind,m.body') && q.includes("WHERE m.conversation_id=@cid AND m.system_code='first_wait'")) {
      const earlier = customers(p.cid).some(m => m.id < p.mid);
      return rs(earlier ? [] : db.messages.filter(m => m.conversation_id === p.cid && m.system_code === 'first_wait').map(dto));
    }
    throw new Error('Unexpected SQL: ' + q);
  }
}
require.cache[require.resolve('../db')] = { exports: { sql: { ...realSql, Request, Transaction }, getPool: async () => ({}) } };
const support = require('../lib/customer-support');
const who = { kind: 'customer', userId: 4 };
const send = (text, key = randomUUID()) => support.send({}, who, null, support.messageInput({ text, clientMessageId: key }));

beforeEach(() => { db = { conversations: [], messages: [] }; txs = []; });

test('tin khách đầu tiên -> systemMessage đúng câu mới, chèn ngay sau tin khách trong cùng transaction', async () => {
  const first = await send('hello');
  assert.equal(first.replayed, false);
  assert.equal(first.message.text, 'hello');
  assert.deepEqual(first.systemMessage && [first.systemMessage.kind, first.systemMessage.text, first.systemMessage.senderName],
    ['system', NEW, null]);
  assert.equal(first.systemMessage.text, 'quý khách chờ giây lát, chúng tôi sẽ trả lời ngay');
  assert.deepEqual(db.messages.map(m => [m.sender_kind, m.body, m.system_code]),
    [['customer', 'hello', null], ['system', NEW, 'first_wait']]);
  assert.equal(new Set(db.messages.map(m => m.tx)).size, 1, 'tin khách và tin chờ cùng một transaction');
  assert.deepEqual(txs.map(t => t.state), ['committed']);
  assert.ok(Number(first.systemMessage.id) > Number(first.message.id));
});

test('tin khách thứ hai -> không có systemMessage, không thêm tin chờ', async () => {
  await send('hello');
  const second = await send('còn hàng không?');
  assert.equal(second.replayed, false);
  assert.equal('systemMessage' in second, false);
  assert.deepEqual(db.messages.map(m => [m.sender_kind, m.body]),
    [['customer', 'hello'], ['system', NEW], ['customer', 'còn hàng không?']]);
});

test('gửi lại cùng clientMessageId -> không tạo thêm tin khách hay tin chờ', async () => {
  const key = randomUUID();
  const first = await send('hello', key);
  const replay = await send('hello', key);
  assert.equal(replay.replayed, true);
  assert.equal(replay.message.id, first.message.id);
  assert.equal(replay.systemMessage && replay.systemMessage.id, first.systemMessage.id);
  assert.equal(db.messages.length, 2);
  const secondKey = randomUUID();
  await send('tin hai', secondKey);
  const replaySecond = await send('tin hai', secondKey);
  assert.equal(replaySecond.replayed, true);
  assert.equal('systemMessage' in replaySecond, false);
  assert.equal(db.messages.length, 3);
  assert.equal(db.messages.filter(m => m.system_code === 'first_wait').length, 1);
});

test('hội thoại đã có tin chờ câu cũ -> không chèn thêm, tin cũ giữ nguyên câu cũ', async () => {
  db.conversations.push({ id: 10, user_id: 4, created_at: new Date(0), updated_at: new Date(0) });
  db.messages.push({ id: 1, conversation_id: 10, sender_kind: 'customer', body: 'hello', client_message_id: randomUUID(), system_code: null, created_at: new Date(0) },
    { id: 2, conversation_id: 10, sender_kind: 'system', body: OLD, client_message_id: null, system_code: 'first_wait', created_at: new Date(0) });
  const next = await send('alo');
  assert.equal('systemMessage' in next, false);
  assert.deepEqual(db.messages.filter(m => m.system_code === 'first_wait').map(m => m.body), [OLD]);
});
