const fs = require('fs');
const path = require('path');
const { check, eq } = require('./helpers/assert');
const { load, wait } = require('./helpers/sandbox');
const { El, makeDoc } = require('./helpers/dom');
const { adminMe, staffMe } = require('./helpers/me');

const ROOT = path.join(__dirname, '..', '..');
const read = f => fs.readFileSync(path.join(ROOT, f), 'utf8');
const html = read('admin.html'), css = read('css/admin-nav.css'), adminJs = read('js/admin.js');

console.log('admin-nav.js');

const navBlock = (html.match(/<nav class="adm-nav"[\s\S]*?<\/nav>/) || [''])[0];
const navKeys = s => [...s.matchAll(/<button type="button" class="adm-nav-item[^"]*" data-nav="([a-z]+)"/g)].map(m => m[1]);
const GROUPS = [...navBlock.matchAll(/<div class="adm-nav-group" role="group" aria-labelledby="([a-z-]+)">\s*<p class="adm-nav-heading" id="([a-z-]+)" data-i18n="([A-Za-z.]+)">([^<]+)<\/p>([\s\S]*?)<\/div>/g)]
  .map(m => ({ labelledby: m[1], id: m[2], key: m[3], text: m[4], items: navKeys(m[5]) }));
const EXPECTED = [
  ['adm.navGroupProducts', 'Quản lý sản phẩm', 'Product management', ['products', 'statistics']],
  ['adm.navGroupOrders', 'Quản lý đơn hàng', 'Order management', ['orders', 'blacklist']],
  ['adm.navGroupDiscounts', 'Giảm giá', 'Discounts', ['vouchers', 'flashsales']],
  ['adm.navGroupUsers', 'Người dùng', 'Users', ['users', 'feedback', 'reviews', 'wishlist', 'faqs']],
  ['adm.navGroupAdmin', 'Admin', 'Admin', ['suppliers', 'receipts', 'auditlog']]];

eq('menu trái: 5 nhóm đúng thứ tự, đúng tiêu đề và đúng mục', GROUPS.map(g => [g.key, g.text, g.items]), EXPECTED.map(([k, vi, , items]) => [k, vi, items]));
check('mỗi nhóm role=group, aria-labelledby trỏ đúng id tiêu đề, id không trùng',
  GROUPS.every(g => g.labelledby === g.id) && new Set(GROUPS.map(g => g.id)).size === GROUPS.length
  && GROUPS.every(g => html.split('id="' + g.id + '"').length === 2));
check('Tổng quan đứng đầu menu, ngoài mọi nhóm, chữ Tổng quan',
  /<nav class="adm-nav"[^>]*>\s*<button type="button" class="adm-nav-item active" data-nav="dashboard" data-perm="dashboard:read" aria-current="page">\s*<i class="fa fa-tachometer" aria-hidden="true"><\/i> <span data-i18n="adm.dashboard">Tổng quan<\/span>\s*<\/button>\s*<div class="adm-nav-group"/.test(navBlock));
eq('đủ 15 mục, mỗi mục một lần', navKeys(navBlock).slice().sort(),
  ['auditlog', 'blacklist', 'dashboard', 'faqs', 'feedback', 'flashsales', 'orders', 'products', 'receipts', 'reviews', 'statistics', 'suppliers', 'users', 'vouchers', 'wishlist']);
check('không còn chữ Dashboard hiển thị trong admin.html', !/>Dashboard</.test(html));

const i18n = load('i18n.js').win.__i18n;
eq('i18n tiêu đề nhóm VI', EXPECTED.map(([k]) => i18n.UI.vi[k]), EXPECTED.map(e => e[1]));
eq('i18n tiêu đề nhóm EN', EXPECTED.map(([k]) => i18n.UI.en[k]), EXPECTED.map(e => e[2]));
eq('i18n mục Tổng quan VI / EN', [i18n.UI.vi['adm.dashboard'], i18n.UI.en['adm.dashboard']], ['Tổng quan', 'Overview']);

check('admin-nav.css nạp ngay sau admin.css', html.includes('<link rel="stylesheet" type="text/css" href="css/admin.css">\n    <link rel="stylesheet" href="css/admin-nav.css">'));
check('CSS: nhóm ẩn khi [hidden], tiêu đề in hoa màu muted', /\.adm-nav-group\[hidden\] \{ display:none; \}/.test(css)
  && /\.adm-nav-heading \{[^}]*text-transform:uppercase;[^}]*color:var\(--c-muted\);/.test(css));
check('CSS và đoạn admin.js mới không có chú thích', !/\/\*/.test(css) && /document\.querySelectorAll\('\.adm-nav-group'\)\.forEach\(function \(g\) \{\n\s*g\.hidden = !Array\.prototype\.some\.call\(g\.querySelectorAll\('\.adm-nav-item'\), function \(b\) \{ return !b\.hidden; \}\);\n\s*\}\);/.test(adminJs));

const PERM = Object.fromEntries([...navBlock.matchAll(/data-nav="([a-z]+)" data-perm="([a-z_:|]+)"/g)].map(m => [m[1], m[2]]));
function setup(me) {
  const doc = makeDoc(), g = id => doc.getElementById(id);
  const navs = navKeys(navBlock).map(nav => {
    const b = El('button'); b.classList.add('adm-nav-item'); b.setAttribute('data-nav', nav); b.setAttribute('data-perm', PERM[nav]);
    if (nav === 'dashboard') { b.classList.add('active'); b.setAttribute('aria-current', 'page'); }
    return b;
  });
  const groups = GROUPS.map(gr => {
    const el = El('div'); el.setAttribute('data-key', gr.key);
    const items = navs.filter(n => gr.items.includes(n.getAttribute('data-nav')));
    el.querySelectorAll = s => s === '.adm-nav-item' ? items : [];
    return el;
  });
  doc._qsa['.adm-nav-item'] = navs; doc._qsa['[data-perm]'] = navs; doc._qsa['.adm-nav-group'] = groups;
  doc.querySelector = s => s === '.adm-nav-item.active' ? navs.find(n => n.classList.contains('active')) || null : null;
  let auth;
  load('admin.js', { doc, deps: ['routes.js', 'utils-format.js', 'order-shipping.js', 'utils-i18n.js', 'order-payment.js'],
    globals: { setTimeout: () => 0, clearTimeout() {}, fetch: async () => ({ json: async () => [] }) },
    window: { location: { href: 'admin.html', pathname: '/admin.html', search: '' }, __i18n: { current: 'vi', t: k => k },
      AuthHelper: { onChange(fn) { auth = fn; }, apiFetch(u) {
        const data = u === '/api/me' ? me : { orders: [], products: [], users: [], total: 0, total_pages: 1, current: {}, dailyRevenue: [] };
        return Promise.resolve({ ok: true, status: 200, json: async () => data }); } } } });
  doc.fire('DOMContentLoaded');
  return {
    shownGroups: () => groups.filter(x => !x.hidden).map(x => x.getAttribute('data-key')),
    active: () => { const a = navs.find(n => n.classList.contains('active')); return g('view-profile').style.display === 'block' ? 'profile' : a && a.getAttribute('data-nav'); },
    login: async () => { auth({ uid: 'u1' }); await wait(50); },
  };
}

(async function () {
  const ALL = EXPECTED.map(e => e[0]);
  for (const [who, me] of [['admin', adminMe()], ['staff', staffMe()]]) {
    const t = setup(me); await t.login();
    eq(who + ': hiện đủ 5 nhóm, mở vào Tổng quan', [t.shownGroups(), t.active()], [ALL, 'dashboard']);
  }
  const CASES = [
    [['product:read'], ['adm.navGroupProducts', 'adm.navGroupUsers'], 'products'],
    [['voucher:read', 'flash:read'], ['adm.navGroupDiscounts'], 'vouchers'],
    [['flash:read'], ['adm.navGroupDiscounts'], 'flashsales'],
    [['faq:read'], ['adm.navGroupUsers'], 'faqs'],
    [['audit:read_customer'], ['adm.navGroupAdmin'], 'auditlog'],
    [['order:read', 'support:reply'], ['adm.navGroupOrders', 'adm.navGroupUsers'], 'orders'],
    [['dashboard:read'], ['adm.navGroupProducts'], 'dashboard'],
    [[], [], 'profile']];
  for (const [perms, shown, first] of CASES) {
    const t = setup({ role: 'staff', permissions: perms }); await t.login();
    eq('quyền ' + JSON.stringify(perms) + ': nhóm không còn mục nào thì ẩn cả tiêu đề; mở vào mục đầu còn hiện', [t.shownGroups(), t.active()], [shown, first]);
  }
})();
