const fs = require('fs');
const path = require('path');
const { check, eq } = require('./helpers/assert');
const { load, wait } = require('./helpers/sandbox');
const { El, makeDoc } = require('./helpers/dom');
const { adminMe, staffMe } = require('./helpers/me');

const ROOT = path.join(__dirname, '..', '..');
const read = rel => {
  const file = path.join(ROOT, rel);
  if (!fs.existsSync(file)) throw new Error('KHÔNG đọc được ' + rel);
  return fs.readFileSync(file, 'utf8');
};
const html = read('admin.html'), src = read('js/admin-wishlist.js'), css = read('css/admin-wishlist.css'), adminJs = read('js/admin.js');
const rawHtml = fs.readFileSync(path.join(ROOT, 'admin.html'));
console.log('admin-wishlist.js');

const XSS = '<img src=x onerror=alert(1)>';
const resp = (status, body) => ({ ok: status >= 200 && status < 300, status, json: async () => body });
const I1 = { product_id: 5, variant_id: 51, name_vi: 'Áo thun', name_en: 'T-shirt', size: 'M', color: 'Đen', likes: 1200, first_liked_at: '2026-11-26T17:30:00.000Z' };
const I2 = { product_id: 0, variant_id: 2, name_vi: 'Quần ' + XSS, name_en: '', size: 'L', color: null, likes: 3, first_liked_at: '2026-12-01T00:05:00.000Z' };
const I3 = { product_id: 7, variant_id: 70, name_vi: '', name_en: 'Cap', size: null, color: 'Trắng', likes: 2, first_liked_at: null };
const I4 = { product_id: 8, variant_id: 80, name_vi: 'Mũ', name_en: null, size: null, color: null, likes: 1, first_liked_at: 'rác' };
const listBody = items => ({ items });

function deferred() { let resolve; const promise = new Promise(r => { resolve = r; }); return { promise, resolve }; }

function setup(opts) {
  opts = opts || {};
  const doc = makeDoc();
  if (opts.authed !== false) doc.body.classList.add('adm-authed');
  const i18n = load('i18n.js').win.__i18n; i18n.current = opts.lang || 'vi';
  const calls = [];
  let responder = opts.responder || (() => resp(200, listBody([I1, I2, I3, I4])));
  const r = load('admin-wishlist.js', { doc, deps: ['utils-format.js', 'utils-i18n.js'],
    window: { __i18n: i18n, AuthHelper: { apiFetch: (url, o) => { calls.push({ url, method: (o && o.method) || 'GET' }); return Promise.resolve(responder(url, o)); } } } });
  doc.fire('DOMContentLoaded');
  const get = id => doc.getElementById(id);
  return { ...r, doc, get, i18n, calls, api: r.win.BreezeAdminWishlist, util: r.win.BreezeAdminWishlist.util,
    respond: fn => { responder = fn; } };
}
const walk = (n, fn) => { fn(n); (n.children || []).forEach(c => walk(c, fn)); };
const findAll = (root, pred) => { const out = []; walk(root, n => { if (pred(n)) out.push(n); }); return out; };
const rows = r => r.get('wish-body').children.filter(row => row.getAttribute('data-variant-id') !== null);
const cells = row => row.children.map(td => td.textContent);
const only = r => { const c = r.get('wish-body').children; return c.length === 1 ? c[0].children[0] : null; };

(async function () {
  const UI = load('i18n.js').win.__i18n.UI;
  const KEYS = ['admWish.title', 'admWish.searchLabel', 'admWish.search', 'admWish.searchBtn', 'admWish.noMatch', 'admWish.thProduct', 'admWish.thVariant', 'admWish.thLikes', 'admWish.thFirst', 'admWish.empty', 'admWish.loadError', 'admWish.retry'];
  eq('chữ tiếng Việt của mục Yêu thích', KEYS.map(k => UI.vi[k]), ['Yêu thích', 'Tìm kiếm', 'Tên sản phẩm...', 'Tìm', 'Không tìm thấy sản phẩm phù hợp', 'Sản phẩm', 'Size/màu', 'Số khách thả tim', 'Thả tim sớm nhất',
    'Chưa có sản phẩm hết hàng nào được khách thả tim', 'Không tải được danh sách yêu thích.', 'Thử lại']);
  eq('chữ tiếng Anh của mục Yêu thích', KEYS.map(k => UI.en[k]), ['Favorites', 'Search', 'Product name...', 'Search', 'No matching products', 'Product', 'Size/color', 'Customers who liked', 'First liked',
    'No out-of-stock products have been liked by customers yet', 'Could not load favorites.', 'Retry']);
  const usedKeys = [...new Set([...src.matchAll(/'(admWish\.[A-Za-z]+)'/g)].map(m => m[1])
    .concat([...html.matchAll(/data-i18n="(admWish\.[A-Za-z]+)"/g)].map(m => m[1])))];
  eq('mọi khoá admWish đang dùng có đủ VI và EN', usedKeys.filter(k => !UI.vi[k] || !UI.en[k]), []);

  const NAV = [...html.matchAll(/data-nav="([a-z]+)"(?: data-perm="([a-z_:|]+)")?/g)].map(m => [m[1], m[2] || null]);
  const at = NAV.findIndex(n => n[0] === 'reviews');
  eq('nút Yêu thích nằm ngay sau Đánh giá, cần product:read', NAV[at + 1], ['wishlist', 'product:read']);
  check('nút có icon fa-heart-o và chữ Yêu thích',
    /data-nav="wishlist" data-perm="product:read" aria-controls="view-wishlist">\s*<i class="fa fa-heart-o" aria-hidden="true"><\/i> <span data-i18n="admWish\.title">Yêu thích<\/span>/.test(html));
  const usersGroup = html.slice(html.indexOf('data-i18n="adm.navGroupUsers"'));
  check('nút thuộc nhóm Người dùng', usersGroup.indexOf('data-nav="wishlist"') > 0
    && usersGroup.indexOf('data-nav="wishlist"') < usersGroup.indexOf('adm-nav-group', usersGroup.indexOf('data-nav="reviews"')));
  const section = html.slice(html.indexOf('<section id="view-wishlist"'), html.indexOf('</section>', html.indexOf('<section id="view-wishlist"')));
  check('có mục view-wishlist, tiêu đề Yêu thích', section.length > 0 && /<h1 class="adm-page-title"[^>]*data-i18n="admWish\.title">Yêu thích<\/h1>/.test(section));
  const form = section.slice(section.indexOf('<form'), section.indexOf('</form>'));
  check('trên bảng là ô tìm kiếm có nhãn, chữ gợi ý Tên sản phẩm... và nút Tìm', form.length > 0 && section.indexOf('<form') < section.indexOf('<table')
    && /<form class="adm-toolbar sup-filters" id="wish-search-form" role="search" novalidate>/.test(form)
    && /<label for="wish-q" data-i18n="admWish\.searchLabel">Tìm kiếm<\/label>/.test(form)
    && /<input type="text" id="wish-q" maxlength="100" autocomplete="off" placeholder="Tên sản phẩm\.\.\." data-i18n-ph="admWish\.search">/.test(form)
    && /<button type="submit" class="adm-btn small" id="wish-search-btn" data-i18n="admWish\.searchBtn">Tìm<\/button>/.test(form));
  check('không còn dòng tiêu đề, không có ô Trạng thái', !/<h2|adm-section-head|<select|admWish\.heading/.test(section));
  eq('bảng đúng 4 cột theo thứ tự', [...section.matchAll(/<th[^>]*data-i18n="([^"]+)">([^<]+)<\/th>/g)].map(m => [m[1], m[2]]),
    [['admWish.thProduct', 'Sản phẩm'], ['admWish.thVariant', 'Size/màu'], ['admWish.thLikes', 'Số khách thả tim'], ['admWish.thFirst', 'Thả tim sớm nhất']]);
  const table = section.slice(section.indexOf('<table'), section.indexOf('</table>'));
  check('bảng không có nút, liên kết hay phân trang', table.length > 0 && !/<button|<a |<input|<select/.test(table) && !/adm-pager/.test(section));
  check('không có handler inline trong mục Yêu thích', !/\son[a-z]+=/.test(section));
  check('CSS riêng nạp sau admin.css', html.includes('<link rel="stylesheet" href="css/admin-wishlist.css">')
    && html.indexOf('css/admin.css') < html.indexOf('css/admin-wishlist.css'));
  check('script nạp trước admin.js', html.includes('<script src="js/admin-wishlist.js"></script>')
    && html.indexOf('js/admin-wishlist.js') < html.indexOf('js/admin.js"'));
  check('admin.html không có BOM', !(rawHtml[0] === 0xEF && rawHtml[1] === 0xBB && rawHtml[2] === 0xBF));
  check('script không dùng innerHTML, eval, comment', !/innerHTML|\beval\(|new Function|\/\*|^\s*\/\//m.test(src));
  check('CSS chỉ dùng màu token', !/#[0-9a-fA-F]{3,8}\b|rgba?\(|hsla?\(/.test(css) && /var\(--c-/.test(css));
  check('admin.js: NAV_VIEWS có wishlist, showView gọi load, showState gọi reset, đổi ngôn ngữ không về Tổng quan',
    /wishlist: 'view-wishlist'/.test(adminJs) && /t === 'wishlist' && window\.BreezeAdminWishlist\) window\.BreezeAdminWishlist\.load\(\)/.test(adminJs)
    && /which !== 'panel' && window\.BreezeAdminWishlist\) window\.BreezeAdminWishlist\.reset\(\)/.test(adminJs) && /case 'wishlist': break;/.test(adminJs));

  let r = setup();
  eq('size và màu', r.util.variantLabel(I1), 'M / Đen');
  eq('chỉ size', r.util.variantLabel(I2), 'L');
  eq('chỉ màu', r.util.variantLabel(I3), 'Trắng');
  eq('không size không màu', r.util.variantLabel(I4), '—');
  eq('tên tiếng Việt', [r.util.productName(I1), r.util.productName(I3)], ['Áo thun', 'Cap']);
  r.i18n.current = 'en';
  eq('tên tiếng Anh, thiếu thì lấy tiếng Việt', [r.util.productName(I1), r.util.productName(I2), r.util.productName(I4)], ['T-shirt', 'Quần ' + XSS, 'Mũ']);
  r.i18n.current = 'vi';
  eq('giờ VN dd/MM/yyyy HH:mm', [r.util.formatVnTime(I1.first_liked_at), r.util.formatVnTime(I2.first_liked_at), r.util.formatVnTime(null), r.util.formatVnTime('rác')],
    ['27/11/2026 00:30', '01/12/2026 07:05', '—', '—']);

  const pending = deferred();
  r = setup({ responder: () => pending.promise });
  const p = r.api.load();
  eq('đang tải: một dòng Đang tải, aria-busy', [only(r) && only(r).textContent, only(r) && only(r).getAttribute('colspan'), r.get('wish-body').getAttribute('aria-busy')],
    [UI.vi['com.loading'], '4', 'true']);
  pending.resolve(resp(200, listBody([I1, I2, I3, I4])));
  await p;
  eq('gọi đúng API một lần', r.calls, [{ url: '/api/admin/wishlist', method: 'GET' }]);
  eq('có dữ liệu: 4 dòng đúng thứ tự server', rows(r).map(row => row.getAttribute('data-variant-id')), ['51', '2', '70', '80']);
  eq('nội dung 4 cột', rows(r).map(cells), [
    ['Áo thun', 'M / Đen', (1200).toLocaleString('vi-VN'), '27/11/2026 00:30'],
    ['Quần ' + XSS, 'L', '3', '01/12/2026 07:05'],
    ['Cap', 'Trắng', '2', '—'],
    ['Mũ', '—', '1', '—']]);
  const nameCell = rows(r)[1].children[0];
  check('tên chứa thẻ HTML chỉ nằm ở textContent, không tạo phần tử', nameCell.textContent === 'Quần ' + XSS && nameCell.children.length === 0 && nameCell.innerHTML === ''
    && findAll(r.get('wish-body'), n => n.tagName === 'IMG').length === 0);
  check('bảng có dữ liệu không có nút', findAll(r.get('wish-body'), n => n.tagName === 'BUTTON' || n.tagName === 'A').length === 0);
  eq('aria-busy tắt sau khi tải', r.get('wish-body').getAttribute('aria-busy'), 'false');

  r.i18n.current = 'en'; r.doc.fire('langchange');
  eq('đổi ngôn ngữ: vẽ lại tên theo tiếng Anh', rows(r).map(row => row.children[0].textContent), ['T-shirt', 'Quần ' + XSS, 'Cap', 'Mũ']);
  eq('đổi ngôn ngữ không gọi lại API', r.calls.length, 1);

  r = setup({ responder: () => resp(200, listBody([])) });
  await r.api.load();
  eq('rỗng: câu thông báo', [only(r) && only(r).textContent, only(r) && only(r).className], [UI.vi['admWish.empty'], 'adm-empty']);
  r.i18n.current = 'en'; r.doc.fire('langchange');
  eq('rỗng: đổi ngôn ngữ', only(r).textContent, UI.en['admWish.empty']);

  for (const [label, fn] of [['HTTP 500', () => resp(500, { code: 'WISHLIST_ADMIN_ERROR' })], ['thân không phải danh sách', () => resp(200, { items: 'x' })],
    ['mạng lỗi', () => Promise.reject(new Error('net'))], ['JSON hỏng', () => ({ ok: true, status: 200, json: async () => { throw new Error('bad'); } })]]) {
    r = setup({ responder: fn });
    await r.api.load();
    const td = only(r);
    eq('lỗi (' + label + '): câu lỗi và nút Thử lại', [td && td.textContent, td && td.children.map(b => [b.tagName, b.textContent, b.type])],
      [UI.vi['admWish.loadError'], [['BUTTON', UI.vi['admWish.retry'], 'button']]]);
  }
  r = setup({ responder: () => resp(500, null) });
  await r.api.load();
  r.respond(() => resp(200, listBody([I1])));
  only(r).children[0].click();
  await wait(10);
  eq('Thử lại: gọi lại API và hiện dữ liệu', [r.calls.length, rows(r).map(row => row.getAttribute('data-variant-id'))], [2, ['51']]);
  r.i18n.current = 'en';
  r.respond(() => resp(500, null));
  await r.api.load();
  eq('lỗi theo ngôn ngữ đang dùng', [only(r).textContent, only(r).children[0].textContent], [UI.en['admWish.loadError'], UI.en['admWish.retry']]);

  r = setup();
  await r.api.load();
  await r.api.load();
  eq('mở lại mục thì tải lại', r.calls.length, 2);

  const search = (r, q) => { r.get('wish-q').value = q; r.get('wish-search-form').fire('submit'); };
  r = setup();
  await r.api.load();
  search(r, '  áo THUN ');
  eq('tìm theo tên tiếng Việt, không phân biệt hoa thường, bỏ khoảng trắng hai đầu', rows(r).map(row => row.getAttribute('data-variant-id')), ['51']);
  search(r, 'cap');
  eq('tìm theo tên tiếng Anh khi đang xem tiếng Việt', rows(r).map(row => row.getAttribute('data-variant-id')), ['70']);
  search(r, '<img');
  eq('chuỗi tìm chứa ký tự HTML chỉ so như chữ', rows(r).map(row => row.getAttribute('data-variant-id')), ['2']);
  eq('tìm kiếm không gọi lại API', r.calls.length, 1);
  search(r, 'không có');
  eq('không khớp: câu không tìm thấy', [rows(r).length, only(r) && only(r).textContent], [0, UI.vi['admWish.noMatch']]);
  r.i18n.current = 'en'; r.doc.fire('langchange');
  eq('không khớp: đổi ngôn ngữ', only(r).textContent, UI.en['admWish.noMatch']);
  r.i18n.current = 'vi';
  search(r, '   ');
  eq('ô tìm trống thì hiện lại toàn bộ', rows(r).length, 4);
  search(r, 'mũ');
  await r.api.load();
  eq('mở lại mục vẫn giữ từ khoá đang tìm', [r.calls.length, rows(r).map(row => row.getAttribute('data-variant-id'))], [2, ['80']]);
  r.api.reset();
  eq('rời trang quản trị: xoá từ khoá và ô tìm', [r.get('wish-q').value, rows(r).length], ['', 0]);
  await r.api.load();
  eq('sau khi xoá từ khoá thì hiện toàn bộ', rows(r).length, 4);
  r = setup({ responder: () => resp(200, listBody([])) });
  await r.api.load();
  search(r, 'áo');
  eq('danh sách rỗng mà đang tìm: câu không tìm thấy', only(r).textContent, UI.vi['admWish.noMatch']);

  const first = deferred(), second = deferred();
  const queue = [first, second];
  r = setup({ responder: () => queue.shift().promise });
  const p1 = r.api.load(), p2 = r.api.load();
  second.resolve(resp(200, listBody([I3])));
  await p2;
  first.resolve(resp(200, listBody([I1, I2])));
  await p1;
  eq('kết quả về muộn của lần tải trước bị bỏ qua', rows(r).map(row => row.getAttribute('data-variant-id')), ['70']);

  const late = deferred();
  r = setup({ responder: () => late.promise });
  const p3 = r.api.load();
  r.api.reset();
  late.resolve(resp(200, listBody([I1])));
  await p3;
  eq('rời trang quản trị: bỏ kết quả đang chờ, bảng trống', [rows(r).length, r.calls.length], [0, 1]);

  r = setup({ authed: false });
  await r.api.load();
  eq('chưa vào trang quản trị thì không gọi API', r.calls.length, 0);

  r = setup({ responder: () => resp(200, listBody([null, 'x', I1])) });
  await r.api.load();
  eq('bỏ qua phần tử hỏng trong danh sách', rows(r).map(row => row.getAttribute('data-variant-id')), ['51']);

  const navBlock = html.slice(html.indexOf('<nav'), html.indexOf('</nav>'));
  const PERM = Object.fromEntries([...navBlock.matchAll(/data-nav="([a-z]+)" data-perm="([a-z_:|]+)"/g)].map(m => [m[1], m[2]]));
  const navKeys = [...navBlock.matchAll(/data-nav="([a-z]+)"/g)].map(m => m[1]);
  function adminSetup(me) {
    const doc = makeDoc();
    const navs = navKeys.map(nav => {
      const b = El('button'); b.classList.add('adm-nav-item'); b.setAttribute('data-nav', nav); b.setAttribute('data-perm', PERM[nav]);
      if (nav === 'dashboard') { b.classList.add('active'); b.setAttribute('aria-current', 'page'); }
      return b;
    });
    doc._qsa['.adm-nav-item'] = navs; doc._qsa['[data-perm]'] = navs; doc._qsa['.adm-nav-group'] = [];
    doc.querySelector = s => s === '.adm-nav-item.active' ? navs.find(n => n.classList.contains('active')) || null : null;
    const wl = { load: 0, reset: 0 }, api = [];
    let auth;
    load('admin.js', { doc, deps: ['routes.js', 'utils-format.js', 'order-shipping.js', 'utils-i18n.js', 'order-payment.js'],
      globals: { setTimeout: () => 0, clearTimeout() {}, fetch: async () => ({ json: async () => [] }) },
      window: { location: { href: 'admin.html', pathname: '/admin.html', search: '' }, __i18n: { current: 'vi', t: k => k },
        BreezeAdminWishlist: { load() { wl.load++; }, reset() { wl.reset++; } },
        AuthHelper: { onChange(fn) { auth = fn; }, apiFetch(u) {
          api.push(u);
          const data = u === '/api/me' ? me : { orders: [], products: [], users: [], total: 0, total_pages: 1, current: {}, dailyRevenue: [] };
          return Promise.resolve({ ok: true, status: 200, json: async () => data }); } } } });
    doc.fire('DOMContentLoaded');
    const btn = navs.find(n => n.getAttribute('data-nav') === 'wishlist');
    return { doc, btn, wl, api, login: async () => { auth({ uid: 'u1' }); await wait(50); } };
  }
  for (const [who, me] of [['admin', adminMe()], ['staff', staffMe()], ['staff chỉ có product:read', { role: 'staff', permissions: ['product:read'] }]]) {
    const a = adminSetup(me); await a.login();
    check(who + ': thấy nút Yêu thích', a.btn && a.btn.hidden === false);
  }
  const noPerm = adminSetup({ role: 'staff', permissions: ['order:read', 'review:moderate'] }); await noPerm.login();
  check('thiếu product:read thì ẩn nút Yêu thích', noPerm.btn.hidden === true);

  const a = adminSetup(adminMe()); await a.login();
  a.btn.click(); a.btn.click();
  eq('mỗi lần mở mục Yêu thích đều gọi tải lại', a.wl.load, 2);
  check('mở mục Yêu thích: hiện view-wishlist, nút được đánh dấu', a.doc.getElementById('view-wishlist').style.display === 'block'
    && a.btn.classList.contains('active') && a.btn.getAttribute('aria-current') === 'page');
  const before = a.api.length, loadsBefore = a.wl.load;
  a.doc.fire('langchange');
  await wait(10);
  eq('đổi ngôn ngữ khi đang ở Yêu thích: không tải Tổng quan, không tải lại danh sách', [a.api.length - before, a.wl.load - loadsBefore], [0, 0]);
})();
