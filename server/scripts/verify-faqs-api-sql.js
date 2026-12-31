'use strict';
const path = require('node:path');
require('dotenv').config({ path: path.join(__dirname, '..', '.env'), quiet: true });
const assert = require('node:assert/strict');

const dbName = process.env.DB_NAME;
if (!dbName || dbName.trim().toLowerCase() === 'breezeshopdb') throw Error('Unsafe database: đặt DB_NAME trỏ DB sao chép, không phải BreezeShopDB');
const { getPool, sql, config } = require('../db');
if (config.database !== dbName) throw Error('db.js không nhận DB_NAME');

const GROUPS = ['returns', 'shipping', 'orders', 'shopping', 'account'];
const USERS = {
  admin: { id: 2147480001, email: 'verify-faq-admin@example.test', role: 'admin' },
  staff: { id: 2147480002, email: 'verify-faq-staff@example.test', role: 'staff' },
  customer: { id: 2147480003, email: 'verify-faq-khach@example.test', role: 'customer' },
};
const XSS = '<img src=x onerror=alert(1)>';
const FULL = { group_code: 'orders', question_vi: 'Đặt hàng rồi có đổi địa chỉ được không? ₫ – ' + XSS, question_en: 'Can I change the address?',
  answer_vi: 'Dòng một: Ưu đãi, Nguyễn, thưởng thức.\r\nDòng hai: 15.000₫ ' + XSS, answer_en: 'Line one\rLine two', display_order: 5 };
const STORED = { ...FULL, answer_vi: FULL.answer_vi.replace('\r\n', '\n'), answer_en: 'Line one\nLine two' };

let pool, server, checks = 0;
const created = [];
function check(name, value) { assert.ok(value, name); checks++; console.log('PASS: ' + name); }
function same(name, actual, expected) { assert.deepEqual(actual, expected, name); checks++; console.log('PASS: ' + name); }
const rows = async text => (await pool.request().query(text)).recordset;
const scalar = async text => Object.values((await rows(text))[0])[0];
const allFaqs = () => rows(`SELECT id, group_code, question_vi, question_en, answer_vi, answer_en, display_order,
  CONVERT(VARCHAR(33), created_at, 126) AS created_at, CONVERT(VARCHAR(33), updated_at, 126) AS updated_at FROM dbo.faqs ORDER BY id;`);
const fieldsOf = f => Object.fromEntries(Object.keys(FULL).map(k => [k, f[k]]));
const sorted = list => list.slice().sort((a, b) => GROUPS.indexOf(a.group_code) - GROUPS.indexOf(b.group_code)
  || a.display_order - b.display_order || a.id - b.id).map(f => f.id);

async function cleanup() {
  if (created.length) await pool.request().query(`DELETE FROM dbo.faqs WHERE id IN (${created.join(',')});`);
}

async function main() {
  let before = null;
  try {
    pool = await getPool();
    same('đang nối đúng DB_NAME', await scalar('SELECT DB_NAME() AS d;'), dbName);
    before = await allFaqs();
    same('trước khi chạy có đúng 20 câu', before.length, 20);
    const lastLog = await scalar('SELECT CONVERT(VARCHAR(20), ISNULL(MAX(id), 0)) AS id FROM dbo.audit_logs;');
    const logs = () => rows(`SELECT actor_user_id, actor_role, action, entity_type, entity_id, before_json, after_json
      FROM dbo.audit_logs WHERE id > ${lastLog} AND entity_type = 'faq' ORDER BY id;`);

    require.cache[require.resolve('../middleware/auth')] = { exports: {
      verifyFirebaseToken(req, res, next) {
        req.user = USERS[req.headers['x-test-role']];
        if (!req.user) return res.status(401).json({ status: 'error' });
        next();
      },
    } };
    const express = require('express');
    const app = express();
    app.use(express.json());
    app.use('/api/faqs', require('../routes/faqs'));
    app.use('/api/admin', require('../routes/admin'));
    server = app.listen(0, '127.0.0.1');
    await new Promise(resolve => server.once('listening', resolve));
    const call = async (role, method, url, data) => {
      const r = await fetch(`http://127.0.0.1:${server.address().port}/api${url}`, { method,
        headers: { 'Content-Type': 'application/json', ...(role ? { 'x-test-role': role } : {}) },
        ...(data === undefined ? {} : { body: JSON.stringify(data) }) });
      const out = { status: r.status, body: await r.json(), cache: r.headers.get('cache-control') };
      if (method === 'POST' && r.status === 201) created.push(out.body.faq.id);
      return out;
    };

    const pub = await call(null, 'GET', '/faqs');
    same('GET /api/faqs không token: 200, no-store, 20 câu', [pub.status, pub.cache, pub.body.faqs.length], [200, 'no-store', 20]);
    same('GET /api/faqs: đúng thứ tự nhóm, display_order, id', pub.body.faqs.map(f => f.id), sorted(before));
    same('GET /api/faqs: chỉ 6 khoá', [...new Set(pub.body.faqs.flatMap(f => Object.keys(f)))],
      ['id', 'group_code', 'question_vi', 'question_en', 'answer_vi', 'answer_en']);
    const ship = pub.body.faqs.find(f => f.answer_vi.includes('15.000₫'));
    same('GET /api/faqs: tiếng Việt và ₫ đúng dấu', [ship.question_vi, ship.answer_vi],
      ['Phí giao hàng là bao nhiêu?', 'Phí giao hàng là 15.000₫ với GHTK, 20.000₫ với GHN và 35.000₫ với BREEZE EXPRESS.']);
    console.log('JSON mẫu GET /api/faqs (2 câu đầu):\n' + JSON.stringify({ status: pub.body.status, faqs: pub.body.faqs.slice(0, 2) }, null, 2));

    const list = await call('staff', 'GET', '/admin/faqs?limit=7&page=3');
    same('admin GET /: phân trang', [list.status, list.body.page, list.body.limit, list.body.total, list.body.totalPages, list.body.faqs.map(f => f.id)],
      [200, 3, 7, 20, 3, sorted(before).slice(14)]);
    same('admin GET /: trang quá lớn về trang cuối', (await call('staff', 'GET', '/admin/faqs?limit=7&page=99')).body.page, 3);
    same('admin GET /?group=orders', (await call('admin', 'GET', '/admin/faqs?group=orders')).body.faqs.map(f => f.id),
      sorted(before.filter(f => f.group_code === 'orders')));
    const find = async q => (await call('admin', 'GET', '/admin/faqs?q=' + encodeURIComponent(q))).body.faqs.map(f => f.question_vi);
    same('tìm tiếng Việt', await find('xoá tài khoản'), ['Tôi có thể xoá tài khoản không?']);
    same('tìm tiếng Anh', await find('delete my account'), ['Tôi có thể xoá tài khoản không?']);
    for (const q of ['%', '_', '[a']) same('ký tự LIKE khớp nguyên văn: ' + q, await find(q), []);

    const add = await call('staff', 'POST', '/admin/faqs', FULL);
    const id = created[0];
    same('staff thêm: 201, dữ liệu nguyên văn, xuống dòng thành \\n', [add.status, fieldsOf(add.body.faq)], [201, STORED]);
    same('đọc lại từ SQL trùng từng ký tự', fieldsOf((await allFaqs()).find(f => f.id === id)), STORED);
    const noEn = await call('admin', 'POST', '/admin/faqs', { ...FULL, question_en: '  ', answer_en: undefined, display_order: 5 });
    same('EN trống lưu NULL', [noEn.status, noEn.body.faq.question_en, noEn.body.faq.answer_en], [201, null, null]);
    const mixed = await call(null, 'GET', '/faqs');
    same('thêm xong: 22 câu, vẫn đúng thứ tự', mixed.body.faqs.map(f => f.id), sorted(await allFaqs()));
    same('cùng display_order thì sắp theo id, đứng đầu nhóm orders', mixed.body.faqs.filter(f => f.group_code === 'orders').slice(0, 2).map(f => f.id), created);

    const stamp = async () => (await allFaqs()).find(f => f.id === id).updated_at;
    const stampBefore = await stamp();
    const noop = await call('staff', 'PUT', '/admin/faqs/' + id, FULL);
    same('PUT giống hệt: 200, updated_at không đổi, không thêm log', [noop.status, await stamp(), (await logs()).length], [200, stampBefore, 2]);
    const edited = { ...STORED, group_code: 'account', question_vi: 'Sửa lại: đổi địa chỉ thế nào?', display_order: 9999 };
    const put = await call('staff', 'PUT', '/admin/faqs/' + id, edited);
    same('staff sửa: 200, đủ trường mới', [put.status, fieldsOf(put.body.faq)], [200, edited]);
    check('sửa: updated_at tăng, created_at giữ', put.body.faq.updated_at > put.body.faq.created_at
      && put.body.faq.created_at === add.body.faq.created_at);
    same('GET /:id trả đúng câu vừa sửa', (await call('staff', 'GET', '/admin/faqs/' + id)).body.faq, put.body.faq);
    same('câu vừa sửa xuống cuối danh sách công khai', (await call(null, 'GET', '/faqs')).body.faqs.at(-1).id, id);

    const bad = await call('admin', 'POST', '/admin/faqs', { ...FULL, question_vi: 'a\nb' });
    same('dữ liệu sai: 400 kèm field', [bad.status, bad.body.code, bad.body.field], [400, 'FAQ_INVALID_INPUT', 'question_vi']);
    same('quyền: staff xoá 403, khách 403, không token 401', [(await call('staff', 'DELETE', '/admin/faqs/' + id)).status,
      (await call('customer', 'GET', '/admin/faqs')).status, (await call(null, 'GET', '/admin/faqs')).status], [403, 403, 401]);

    const burst = await Promise.all([1, 2, 3, 4].map(() => call('admin', 'DELETE', '/admin/faqs/' + id)));
    same('4 lệnh xoá cùng lúc: đúng 1 lần 200, còn lại 404', burst.map(r => r.status).sort(), [200, 404, 404, 404]);
    same('xoá câu thứ hai: 200', (await call('admin', 'DELETE', '/admin/faqs/' + created[1])).body, { status: 'ok', id: created[1] });
    const gone = await call('admin', 'PUT', '/admin/faqs/' + id, FULL);
    same('sửa câu đã xoá: 404 FAQ_NOT_FOUND', [gone.status, gone.body.code], [404, 'FAQ_NOT_FOUND']);

    const entry = (role, action, faqId) => ({ actor_user_id: USERS[role].id, actor_role: role, action, entity_type: 'faq',
      entity_id: String(faqId), before_json: null, after_json: null });
    same('audit_logs: đúng 5 dòng, before / after NULL', await logs(), [entry('staff', 'FAQ_CREATE', id), entry('admin', 'FAQ_CREATE', created[1]),
      entry('staff', 'FAQ_UPDATE', id), entry('admin', 'FAQ_DELETE', id), entry('admin', 'FAQ_DELETE', created[1])]);
    await cleanup();
    same('bảng faqs trở lại đúng 20 câu ban đầu', await allFaqs(), before);
    console.log(`\nOK: ${checks} kiểm tra đều đạt trên SQL Server thật (${dbName}).`);
  } finally {
    if (server) { server.closeAllConnections(); await new Promise(resolve => server.close(resolve)); }
    if (pool) {
      try { await cleanup(); }
      catch (e) { console.error('Không dọn được, xoá tay dbo.faqs id: ' + created.join(', '), e.message); }
      await pool.close();
    }
  }
}

main().catch(error => { console.error('FAIL:', error.message); process.exitCode = 1; });
