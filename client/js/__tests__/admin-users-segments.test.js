const fs = require('fs');
const path = require('path');
const { check, eq } = require('./helpers/assert');
const { load, wait } = require('./helpers/sandbox');
const { El, makeDoc } = require('./helpers/dom');
const { adminMe, staffMe } = require('./helpers/me');

const html = fs.readFileSync(path.join(__dirname, '..', '..', 'admin.html'), 'utf8');
const section = (html.match(/<section id="view-users"[\s\S]*?<\/section>/) || [''])[0];
const SEGS = ['walkin', 'occasional', 'loyal'];
const COUNTS = { walkin: 6, occasional: 5, loyal: 2 };
const USERS = [
  { id: 11, email: 'c0@example.test', display_name: 'Khách 0', role: 'customer', created_at: '2026-10-01', last_login: null,
    is_blacklisted: false, segment: 'walkin', completed_orders: 0, total_spent: 0 },
  { id: 12, email: 'c5@example.test', display_name: 'Khách 5', role: 'customer', created_at: '2026-10-02', last_login: null,
    is_blacklisted: true, segment: 'occasional', completed_orders: 5, total_spent: 7949000 },
  { id: 13, email: 'c9@example.test', display_name: 'Khách 9', role: 'customer', created_at: '2026-10-03', last_login: null,
    is_blacklisted: false, segment: 'loyal', completed_orders: 9, total_spent: 12000000 },
  { id: 14, email: 'cx@example.test', display_name: 'Khách lạ', role: 'customer', created_at: '2026-10-04', last_login: null,
    is_blacklisted: false, segment: '<b>vip</b>', completed_orders: 1, total_spent: 1000 },
  { id: 1, email: 'boss@example.test', display_name: 'Chủ', role: 'admin', created_at: '2026-09-01', last_login: null,
    is_blacklisted: false, segment: null, completed_orders: null, total_spent: null },
  { id: 2, email: 'nv@example.test', display_name: 'Nhân viên', role: 'staff', created_at: '2026-09-02', last_login: null,
    is_blacklisted: false, segment: null, completed_orders: null, total_spent: null },
];

function setup(opts) {
  opts = opts || {};
  const doc = makeDoc(), g = id => doc.getElementById(id), calls = [], pending = [];
  const i18n = load('i18n.js').win.__i18n; i18n.current = opts.lang || 'vi';
  const net = { counts: COUNTS, status: 200, defer: false, empty: false };
  const usersNav = El('button');
  usersNav.setAttribute('data-nav', 'users'); usersNav.classList.add('active'); usersNav.classList.add('adm-nav-item');
  doc._qsa['.adm-nav-item'] = [usersNav];
  doc.querySelector = s => s === '.adm-nav-item.active' ? usersNav : null;
  const sel = g('user-segment');
  const options = [''].concat(SEGS).map(v => {
    const o = El('option'); o.value = v; o.textContent = v ? i18n.t('admVch.aud.' + v) : i18n.t('adm.userSegmentAll'); return o;
  });
  sel.querySelectorAll = s => s === 'option' ? options : [];
  let blacklistButton = null;
  g('user-body').querySelectorAll = s => {
    if (s !== '[data-blacklist]') return [];
    const ids = [...g('user-body').innerHTML.matchAll(/data-blacklist="(\d+)"/g)].map(m => m[1]);
    if (!ids.length) return [];
    blacklistButton = El('button'); blacklistButton.setAttribute('data-blacklist', ids[0]); return [blacklistButton];
  };
  const usersBody = url => {
    const segment = (url.match(/[?&]segment=([^&]*)/) || [])[1] || null;
    const list = net.empty ? [] : segment ? USERS.filter(u => u.segment === segment) : USERS;
    const body = { page: Number(url.match(/page=(\d+)/)[1]), limit: 20, total: list.length, total_pages: 3, users: list };
    if (net.counts) body.segment_counts = net.counts;
    return body;
  };
  let auth;
  const r = load('admin.js', { doc, deps: ['routes.js', 'utils-format.js', 'order-shipping.js', 'utils-i18n.js', 'order-payment.js'],
    globals: { setTimeout: () => 0, clearTimeout() {}, fetch: async () => ({ json: async () => [] }) },
    window: { __i18n: i18n, location: { href: 'admin.html', pathname: '/admin.html', search: '' }, AuthHelper: {
      onChange(fn) { auth = fn; },
      apiFetch(url, o) {
        calls.push({ url, method: (o && o.method) || 'GET' });
        if (url.startsWith('/api/admin/users?')) {
          if (net.defer) return new Promise((resolve, reject) => pending.push({ url,
            ok: () => resolve({ ok: true, status: 200, json: async () => usersBody(url) }),
            fail: () => resolve({ ok: false, status: 500, json: async () => ({}) }), reject }));
          return Promise.resolve({ ok: net.status === 200, status: net.status, json: async () => usersBody(url) });
        }
        let data = {};
        if (url === '/api/me') data = opts.me || adminMe();
        else if (url.startsWith('/api/admin/stats/')) data = [];
        else if (url.startsWith('/api/admin/stats?')) data = { current: { revenue: 0, orders: 0 }, dailyRevenue: [] };
        else if (url.startsWith('/api/admin/products')) data = { products: [] };
        else if (url.startsWith('/api/admin/orders?')) data = { orders: [], total: 0, total_pages: 1 };
        else if (url.startsWith('/api/admin/blacklist?')) data = { orders: [], total: 0, total_pages: 1 };
        return Promise.resolve({ ok: true, status: 200, json: async () => data });
      }
    } } });
  doc.fire('DOMContentLoaded');
  const rows = () => g('user-body').innerHTML.split('<tr>').slice(1)
    .map(row => [...row.matchAll(/<td[^>]*>([\s\S]*?)<\/td>/g)].map(m => m[1]));
  const byEmail = email => rows().find(c => c[0] === email);
  const usersCalls = () => calls.filter(c => c.url.startsWith('/api/admin/users?')).map(c => c.url);
  const pick = async value => { sel.value = value; sel.fire('change'); await wait(); };
  const pager = async id => { const l = g(id)._l.click || []; l[l.length - 1]({ target: g(id) }); await wait(); };
  return { r, doc, g, i18n, calls, pending, net, sel, options, rows, byEmail, usersCalls, pick, pager,
    optionTexts: () => options.map(o => o.textContent),
    blacklistButton: () => blacklistButton,
    login: async () => { auth({ uid: 'u1' }); await wait(50); } };
}

(async function () {
  console.log('admin-users-segments');

  const ths = [...section.matchAll(/<th\b([^>]*)>([^<]*)<\/th>/g)].map(m => [(m[1].match(/data-i18n="([^"]+)"/) || [])[1], m[2]]);
  eq('bảng người dùng: 10 cột đúng thứ tự, đủ data-i18n', ths, [['adm.thEmail', 'Email'], ['adm.thName', 'Tên'], ['adm.thRole', 'Vai trò'],
    ['adm.thSegment', 'Nhóm'], ['adm.thCompletedOrders', 'Đơn hoàn tất'], ['adm.thTotalSpent', 'Tổng chi tiêu'], ['adm.thCreated', 'Ngày tạo'],
    ['adm.thLastLogin', 'Đăng nhập gần nhất'], ['adm.thBl', 'Blacklist'], ['adm.thActions', 'Thao tác']]);
  eq('mọi colspan trong bảng người dùng là 10', [...section.matchAll(/colspan="(\d+)"/g)].map(m => m[1]), ['10']);
  const selectHtml = (section.match(/<select id="user-segment" class="status-sel">([\s\S]*?)<\/select>/) || ['', ''])[1];
  eq('bộ lọc nhóm: 4 lựa chọn đúng thứ tự, đủ data-i18n', [...selectHtml.matchAll(/<option value="([^"]*)" data-i18n="([^"]+)">([^<]+)<\/option>/g)]
    .map(m => [m[1], m[2], m[3]]), [['', 'adm.userSegmentAll', 'Tất cả'], ['walkin', 'admVch.aud.walkin', 'Khách vãng lai'],
    ['occasional', 'admVch.aud.occasional', 'Khách đến không thường xuyên'], ['loyal', 'admVch.aud.loyal', 'Khách hàng thân thiết']]);
  eq('bộ lọc nhóm: đúng 4 option', (selectHtml.match(/<option\b/g) || []).length, 4);
  check('bộ lọc nhóm nằm trong adm-toolbar, có label for user-segment, đứng trước bảng',
    /<div class="adm-toolbar">\s*<label for="user-segment" data-i18n="adm.userSegment">Nhóm khách<\/label>\s*<select id="user-segment" class="status-sel">/.test(section)
    && section.indexOf('id="user-segment"') < section.indexOf('<table'));
  check('khung bảng cuộn ngang bằng bàn phím: tabindex 0, role region, aria-labelledby trỏ tới tiêu đề mục',
    /<div class="adm-table-wrap" tabindex="0" role="region" aria-labelledby="admin-users-title">/.test(section)
    && /<h1 class="adm-page-title" tabindex="-1" id="admin-users-title" data-i18n="adm.users">/.test(section));
  check('bộ lọc không gắn data-perm riêng: mọi tài khoản có user:read đều thấy', !/id="user-segment"[^>]*data-perm/.test(section) && !/class="adm-toolbar"[^>]*data-perm/.test(section));

  const UI = load('i18n.js').win.__i18n.UI;
  const KEYS = ['adm.userSegment', 'adm.userSegmentAll', 'adm.thSegment', 'adm.thCompletedOrders', 'adm.thTotalSpent', 'adm.emptySegment'];
  eq('6 khoá mới: VI / EN', KEYS.map(k => [UI.vi[k], UI.en[k]]), [['Nhóm khách', 'Customer group'], ['Tất cả', 'All'], ['Nhóm', 'Group'],
    ['Đơn hoàn tất', 'Completed orders'], ['Tổng chi tiêu', 'Total spent'], ['Không có khách nào trong nhóm này', 'No customers in this group']]);
  const adminSrc = fs.readFileSync(path.join(__dirname, '..', 'admin.js'), 'utf8');
  check('tên nhóm dùng lại khoá admVch.aud.*, không có bản dịch thứ hai', !KEYS.concat(Object.keys(UI.vi)).some(k => /^adm\.(seg|segment)(Walkin|Occasional|Loyal)/i.test(k))
    && /tr\('admVch\.aud\.' \+/.test(adminSrc));

  let t = setup();
  t.net.defer = true;
  await t.login();
  eq('chưa có số liệu: option chỉ hiện tên nhóm', t.optionTexts(), ['Tất cả', 'Khách vãng lai', 'Khách đến không thường xuyên', 'Khách hàng thân thiết']);
  eq('đang tải: skeleton đủ 10 cột', t.rows().map(c => c.length), Array(8).fill(10));
  t.pending.shift().ok(); await wait();
  t.net.defer = false;
  eq('tải lần đầu không gửi segment', t.usersCalls(), ['/api/admin/users?page=1&limit=20']);
  eq('option hiện số khách từ segment_counts (VI)', t.optionTexts(),
    ['Tất cả', 'Khách vãng lai (6)', 'Khách đến không thường xuyên (5)', 'Khách hàng thân thiết (2)']);
  eq('dòng khách: nhóm, số đơn hoàn tất, tổng chi tiêu', ['c0@example.test', 'c5@example.test', 'c9@example.test'].map(e => t.byEmail(e).slice(3, 6)),
    [['Khách vãng lai', '0', '0₫'], ['Khách đến không thường xuyên', '5', '7.949.000₫'], ['Khách hàng thân thiết', '9', '12.000.000₫']]);
  eq('dòng admin và staff hiện — ở cả 3 cột', ['boss@example.test', 'nv@example.test'].map(e => t.byEmail(e).slice(3, 6)), [['—', '—', '—'], ['—', '—', '—']]);
  eq('giá trị nhóm lạ hiện —, không đưa chữ thô vào HTML', [t.byEmail('cx@example.test')[3], t.g('user-body').innerHTML.includes('<b>vip')], ['—', false]);
  eq('mỗi dòng đủ 10 ô, cột cũ giữ đúng chỗ', t.rows().map(c => [c.length, c[0], c[2].includes('pill role-')]),
    USERS.map(u => [10, u.email, true]));
  check('cột Nhóm là chữ thường, không dùng pill', t.rows().every(c => !c[3].includes('pill')));

  await t.pager('user-pg-next');
  eq('không lọc: sang trang 2 không có segment', t.usersCalls().at(-1), '/api/admin/users?page=2&limit=20');
  for (const s of SEGS) {
    await t.pick(s);
    eq('chọn ' + s + ': về trang 1, gửi đúng segment', t.usersCalls().at(-1), '/api/admin/users?page=1&limit=20&segment=' + s);
    eq('chọn ' + s + ': bảng chỉ có khách nhóm đó', t.rows().map(c => c[0]), USERS.filter(u => u.segment === s).map(u => u.email));
    eq('chọn ' + s + ': lựa chọn hiện tại giữ nguyên sau khi cập nhật số', t.sel.value, s);
  }
  await t.pager('user-pg-next');
  eq('đang lọc loyal: sang trang 2 giữ segment', t.usersCalls().at(-1), '/api/admin/users?page=2&limit=20&segment=loyal');
  await t.pager('user-pg-prev');
  eq('đang lọc loyal: về trang 1 giữ segment', t.usersCalls().at(-1), '/api/admin/users?page=1&limit=20&segment=loyal');
  t.i18n.current = 'en'; t.doc.fire('langchange'); await wait();
  eq('đổi ngôn ngữ: tải lại vẫn giữ segment và trang', t.usersCalls().at(-1), '/api/admin/users?page=1&limit=20&segment=loyal');
  eq('option hiện số khách (EN), lựa chọn không đổi', [t.optionTexts().slice(1), t.sel.value],
    [['Walk-in customers (6)', 'Occasional customers (5)', 'Loyal customers (2)'], 'loyal']);
  eq('cột nhóm theo EN', t.byEmail('c9@example.test').slice(3, 6), ['Loyal customers', '9', '12.000.000₫']);
  t.i18n.current = 'vi'; t.doc.fire('langchange'); await wait();
  eq('đổi lại VI: option VI kèm số, lựa chọn không đổi', [t.optionTexts().slice(1), t.sel.value],
    [['Khách vãng lai (6)', 'Khách đến không thường xuyên (5)', 'Khách hàng thân thiết (2)'], 'loyal']);

  t.net.counts = { walkin: 7, occasional: 4, loyal: 2 };
  t.blacklistButton().fire('click');
  check('thêm blacklist vẫn cần xác nhận', t.g('confirm-modal').classList.contains('open'));
  t.g('confirm-ok').fire('click'); await wait(); await wait();
  eq('sau khi thêm blacklist: gọi POST rồi tải lại giữ segment', t.calls.slice(-2).map(c => [c.method, c.url]),
    [['POST', '/api/admin/users/13/blacklist'], ['GET', '/api/admin/users?page=1&limit=20&segment=loyal']]);
  eq('số khách trên option cập nhật theo response mới, lựa chọn không đổi', [t.optionTexts().slice(1), t.sel.value],
    [['Khách vãng lai (7)', 'Khách đến không thường xuyên (4)', 'Khách hàng thân thiết (2)'], 'loyal']);

  await t.pick('');
  eq('chọn Tất cả: về trang 1, URL không có segment', t.usersCalls().at(-1), '/api/admin/users?page=1&limit=20');
  eq('chọn Tất cả: bảng có mọi tài khoản', t.rows().length, USERS.length);
  await t.pick('vip');
  eq('giá trị lạ trên bộ lọc coi như Tất cả', t.usersCalls().at(-1), '/api/admin/users?page=1&limit=20');

  t = setup();
  await t.login();
  t.net.defer = true;
  await t.pick('walkin'); await t.pick('loyal');
  const [first, second] = t.pending.splice(0);
  eq('hai lần đổi bộ lọc gọi 2 request', [first.url, second.url],
    ['/api/admin/users?page=1&limit=20&segment=walkin', '/api/admin/users?page=1&limit=20&segment=loyal']);
  second.ok(); await wait();
  first.ok(); await wait();
  eq('response cũ về sau bị bỏ qua: chỉ hiện kết quả lần chọn cuối', [t.rows().map(c => c[0]), t.sel.value], [['c9@example.test'], 'loyal']);
  await t.pick('walkin'); await t.pick('occasional');
  const [old1, new1] = t.pending.splice(0);
  new1.ok(); await wait();
  old1.fail(); await wait();
  eq('response cũ là lỗi HTTP cũng bị bỏ qua', t.rows().map(c => c[0]), ['c5@example.test']);
  await t.pick('loyal'); await t.pick('walkin');
  const [old2, new2] = t.pending.splice(0);
  new2.ok(); await wait();
  old2.reject(new Error('offline')); await wait();
  eq('response cũ mất mạng cũng bị bỏ qua', t.rows().map(c => c[0]), ['c0@example.test']);
  await t.pick('occasional'); await t.pick('loyal');
  const [old3, new3] = t.pending.splice(0);
  old3.ok(); await wait();
  check('response cũ về trước response mới: không vẽ', t.rows().map(c => c[0]).join() !== 'c5@example.test');
  new3.ok(); await wait();
  eq('... rồi vẽ kết quả mới khi về', t.rows().map(c => c[0]), ['c9@example.test']);
  t.net.defer = false;

  for (const lang of ['vi', 'en']) {
    t = setup({ lang });
    await t.login();
    t.net.empty = true;
    await t.pick('occasional');
    eq('lọc mà không có khách (' + lang + '): đúng câu, colspan 10', t.g('user-body').innerHTML,
      '<tr><td colspan="10" class="adm-empty">' + (lang === 'vi' ? 'Không có khách nào trong nhóm này' : 'No customers in this group') + '</td></tr>');
    await t.pick('');
    eq('không lọc mà rỗng (' + lang + '): giữ câu cũ', t.g('user-body').innerHTML,
      '<tr><td colspan="10" class="adm-empty">' + (lang === 'vi' ? 'Chưa có người dùng nào.' : 'No users yet.') + '</td></tr>');
    t.net.status = 500;
    await t.pick('loyal');
    eq('lỗi tải khi lọc (' + lang + '): đúng câu lỗi, colspan 10', t.g('user-body').innerHTML,
      '<tr><td colspan="10" class="adm-empty">' + (lang === 'vi' ? 'Không tải được người dùng.' : 'Could not load users.') + '</td></tr>');
    eq('lỗi tải vẫn giữ lựa chọn và số trên option (' + lang + ')', [t.sel.value, t.optionTexts()[3]],
      ['loyal', lang === 'vi' ? 'Khách hàng thân thiết (2)' : 'Loyal customers (2)']);
  }

  t = setup();
  t.net.counts = null;
  await t.login();
  eq('response không có segment_counts: option chỉ hiện tên', t.optionTexts().slice(1), ['Khách vãng lai', 'Khách đến không thường xuyên', 'Khách hàng thân thiết']);
  t.net.counts = { walkin: 0, occasional: 0, loyal: 0 };
  await t.pick('loyal');
  eq('nhóm rỗng hiện (0)', t.optionTexts().slice(1), ['Khách vãng lai (0)', 'Khách đến không thường xuyên (0)', 'Khách hàng thân thiết (0)']);

  const a = setup();
  await a.login();
  const s = setup({ me: staffMe() });
  await s.login();
  eq('staff tải danh sách như admin', s.usersCalls(), a.usersCalls());
  eq('staff thấy 3 cột giống admin', s.rows().map(c => c.slice(0, 6)), a.rows().map(c => c.slice(0, 6)));
  eq('staff thấy số khách trên option giống admin', s.optionTexts(), a.optionTexts());
  await s.pick('occasional');
  eq('staff lọc được nhóm', [s.usersCalls().at(-1), s.rows().map(c => c[0])],
    ['/api/admin/users?page=1&limit=20&segment=occasional', ['c5@example.test']]);
})().catch(e => { console.error(e); process.exitCode = 1; });
