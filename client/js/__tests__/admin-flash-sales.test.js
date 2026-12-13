const fs = require('fs');
const path = require('path');
const { check, eq, note } = require('./helpers/assert');
const { load, wait } = require('./helpers/sandbox');
const { El, makeDoc } = require('./helpers/dom');
const { adminMe, staffMe } = require('./helpers/me');

const ROOT = path.join(__dirname, '..', '..');
const read = rel => {
  const file = path.join(ROOT, rel);
  if (!fs.existsSync(file)) throw new Error('KHÔNG đọc được ' + rel + ' — test phải FAIL, không skip');
  return fs.readFileSync(file, 'utf8');
};
const html = read('admin.html'), src = read('js/admin-flash-sales.js'), adminJs = read('js/admin.js');
console.log('admin-flash-sales.js');

const XSS = '<img src=x onerror=alert(1)>';
const NOW = '2026-12-10T02:20:00.000Z';
const resp = (status, body) => ({ ok: status >= 200 && status < 300, status, json: async () => body });
const row = over => Object.assign({ stopped_at: null, item_count: 2, created_by_name: 'Quản trị', created_by_deleted: false }, over);
const A1 = row({ id: 1, name: 'Sale ' + XSS, starts_at: '2026-12-10T02:00:00.000Z', duration_min: 30, status: 'scheduled' });
const A2 = row({ id: 2, name: 'Đang chạy', starts_at: '2026-12-01T02:00:00.000Z', duration_min: 45, status: 'active', item_count: 3,
  created_by_name: null, created_by_deleted: true });
const A3 = row({ id: 3, name: 'Chờ ngưng', starts_at: '2026-12-05T02:00:00.000Z', duration_min: 15, status: 'stopping',
  stopped_at: '2026-12-10T02:30:00.000Z', item_count: 0, created_by_name: null });
const A4 = row({ id: 4, name: 'Đã ngưng', starts_at: '2026-11-20T02:00:00.000Z', duration_min: 60, status: 'stopped',
  stopped_at: '2026-11-25T02:00:00.000Z', item_count: 1 });
const ALL = [A1, A2, A3, A4];
const listBody = (list, extra) => Object.assign({ status: 'ok', page: 1, limit: 20, total: list.length, totalPages: list.length ? 1 : 0,
  flash_sales: list, server_now: NOW }, extra || {});

const IT = {
  a: { product_id: 10, flash_price: 99000, name_vi: 'Áo ' + XSS, name_en: 'Shirt', image: 'img/a.jpg', price: 200000, sale_price: 150000, is_active: true },
  b: { product_id: 11, flash_price: 133333, name_vi: 'Quần', name_en: null, image: null, price: 200000, sale_price: null, is_active: true },
  e: { product_id: 12, flash_price: 50000, name_vi: 'Mũ', name_en: 'Hat', image: null, price: 100000, sale_price: 80000, is_active: false },
  c: { product_id: 13, flash_price: 70000, name_vi: 'Giày', name_en: 'Shoes', image: 'img/c.jpg', price: 140000, sale_price: 120000, is_active: true }
};
const ver = over => Object.assign({ created_at: '2026-11-30T00:00:00.000Z', created_by_name: 'Quản trị', created_by_deleted: false,
  updated_by_name: null, updated_by_deleted: false, updated_at: null, voided_by_stop: false, valid_until: null }, over);
const V1 = ver({ id: 20, version_no: 1, name: 'Đang chạy', duration_min: 45, valid_from: '2026-12-01T02:00:00.000Z',
  valid_until: '2026-12-10T05:00:00.000Z', items: [IT.a, IT.b, IT.e] });
const V2 = ver({ id: 21, version_no: 2, name: 'Đang chạy mới', duration_min: 30, valid_from: '2026-12-10T05:00:00.000Z',
  created_by_name: null, created_by_deleted: true, updated_by_name: 'Nhân viên', updated_at: '2026-12-09T01:30:00.000Z',
  items: [{ ...IT.a, flash_price: 85000 }, IT.c] });
const detailOf = over => Object.assign({ id: 2, name: 'Đang chạy', starts_at: '2026-12-01T02:00:00.000Z', duration_min: 45, status: 'active',
  created_at: '2026-11-30T00:00:00.000Z', created_by_name: 'Quản trị', created_by_deleted: false,
  updated_at: '2026-12-09T01:30:00.000Z', updated_by_name: 'Nhân viên', updated_by_deleted: false,
  stop_requested_at: null, stopped_at: null, stop_requested_by_name: null, stop_requested_by_deleted: false,
  items: V1.items, current_version: V1, pending_version: { ...V2, effective_from: V2.valid_from }, versions: [V1, V2],
  current_round: { kind: 'program', version_id: 20, starts_at: '2026-12-10T02:00:00.000Z', ends_at: '2026-12-10T02:45:00.000Z' },
  next_round_starts: ['2026-12-10T03:45:00.000Z', '2026-12-10T05:30:00.000Z', '2026-12-10T07:15:00.000Z'],
  warnings: [{ version_id: 20, product_id: 11, code: 'FLASH_PRODUCT_NOT_ON_SALE' }, { version_id: 20, product_id: 12, code: 'FLASH_PRODUCT_INACTIVE' }]
}, over);
const ACTIVE = detailOf();
const VA1 = ver({ id: 10, version_no: 1, name: 'Sale ' + XSS, duration_min: 30, valid_from: '2026-12-10T02:00:00.000Z', items: [IT.a, IT.c] });
const SCHED = detailOf({ id: 1, name: VA1.name, starts_at: VA1.valid_from, duration_min: 30, status: 'scheduled', updated_at: null,
  updated_by_name: null, items: VA1.items, current_version: null, pending_version: { ...VA1, effective_from: VA1.valid_from }, versions: [VA1],
  current_round: { kind: 'default', version_id: null, starts_at: '2026-12-10T00:00:00.000Z', ends_at: '2026-12-10T01:30:00.000Z' },
  next_round_starts: ['2026-12-10T02:00:00.000Z', '2026-12-10T03:30:00.000Z', '2026-12-10T05:00:00.000Z'], warnings: [] });
const VS1 = ver({ id: 30, version_no: 1, name: 'Chờ ngưng', duration_min: 15, valid_from: '2026-12-05T02:00:00.000Z',
  valid_until: '2026-12-10T02:30:00.000Z', items: [IT.a] });
const VS2 = ver({ id: 31, version_no: 2, name: 'Chờ ngưng', duration_min: 15, valid_from: '2026-12-10T05:00:00.000Z',
  valid_until: '2026-12-10T05:00:00.000Z', voided_by_stop: true, items: [] });
const STOPPING = detailOf({ id: 3, name: 'Chờ ngưng', starts_at: VS1.valid_from, duration_min: 15, status: 'stopping', updated_at: null,
  updated_by_name: null, stop_requested_at: '2026-12-10T02:10:00.000Z', stopped_at: '2026-12-10T02:30:00.000Z',
  stop_requested_by_name: null, stop_requested_by_deleted: true, items: VS1.items, current_version: VS1, pending_version: null,
  versions: [VS1, VS2], current_round: { kind: 'program', version_id: 30, starts_at: '2026-12-10T02:15:00.000Z', ends_at: '2026-12-10T02:30:00.000Z' },
  next_round_starts: [], warnings: [] });
const DETAILS = { 1: SCHED, 2: ACTIVE, 3: STOPPING };
const STOPPED_AT = { 1: '2026-12-10T02:20:00.000Z', 2: '2026-12-10T02:45:00.000Z' };
const ADMIN = adminMe().permissions, STAFF = staffMe().permissions;
const PROD = (id, over) => Object.assign({ id, name_vi: 'Sản phẩm ' + id, name_en: 'Product ' + id, price: 200000, sale_price: 150000,
  image: null, stock: 3 }, over);
const ELIG = [PROD(10, { name_vi: 'Áo ' + XSS, name_en: 'Shirt', image: 'img/a.jpg' }),
  PROD(13, { name_vi: 'Giày', name_en: 'Shoes', price: 140000, sale_price: 120000 })]
  .concat([20, 21, 22, 23, 24, 25, 26, 27, 28, 29, 30].map(id => PROD(id)));
const EFFECTIVE = { 1: '2026-12-10T02:00:00.000Z', 2: '2026-12-10T05:00:00.000Z' };

function api(over) {
  over = over || {};
  return (url, o) => {
    const m = (o && o.method) || 'GET';
    if (url.startsWith('/api/admin/flash-sales?')) {
      const page = Number(/page=(\d+)/.exec(url)[1]);
      return resp(200, listBody(over.list || ALL, over.paged ? { page, total: 45, totalPages: 3 } : {}));
    }
    if (url === '/api/admin/flash-sales/eligible-products') {
      return over.eligible ? over.eligible() : resp(200, { status: 'ok', products: ELIG });
    }
    if (url === '/api/admin/flash-sales' && m === 'POST') {
      return over.create ? over.create(o) : resp(201, { status: 'ok', flash_sale: { ...SCHED, name: JSON.parse(o.body).name }, server_now: NOW });
    }
    const id = Number(/flash-sales\/(\d+)/.exec(url)[1]);
    if (m === 'PUT') {
      return over.update ? over.update(id, o) : resp(200, { status: 'ok', flash_sale: DETAILS[id], server_now: NOW, effective_from: EFFECTIVE[id] });
    }
    if (m === 'POST') {
      if (over.stop) return over.stop(id);
      const status = id === 1 ? 'stopped' : 'stopping';
      return resp(200, { status: 'ok', flash_sale: { ...DETAILS[id], status, stopped_at: STOPPED_AT[id] }, server_now: NOW, stopped_at: STOPPED_AT[id] });
    }
    if (over.detail) return over.detail(id);
    return DETAILS[id] ? resp(200, { status: 'ok', flash_sale: DETAILS[id], server_now: NOW }) : resp(404, { status: 'error', code: 'FLASH_SALE_NOT_FOUND' });
  };
}
function setup(opts) {
  opts = opts || {};
  const doc = makeDoc(); doc.body.classList.add('adm-authed');
  const i18n = load('i18n.js').win.__i18n; i18n.current = opts.lang || 'vi';
  const calls = [], toasts = [];
  let responder = opts.responder || api();
  const r = load('admin-flash-sales.js', { doc, deps: ['utils-format.js', 'utils-i18n.js'], globals: opts.globals,
    window: { __i18n: i18n, ProfileToast: msg => toasts.push(msg), AuthHelper: { apiFetch: (url, o) => {
      calls.push({ url, method: (o && o.method) || 'GET', body: o && o.body ? JSON.parse(o.body) : null });
      return Promise.resolve(responder(url, o)); } } } });
  doc.fire('DOMContentLoaded');
  const get = id => doc.getElementById(id);
  return { ...r, doc, get, i18n, calls, toasts, api: r.win.BreezeAdminFlashSales, util: r.win.BreezeAdminFlashSales.util,
    respond: fn => { responder = fn; } };
}
const walk = (n, fn) => { fn(n); (n.children || []).forEach(c => walk(c, fn)); };
const allText = n => (n.textContent || '') + (n.children || []).map(allText).join('');
const findAll = (root, pred) => { const out = []; walk(root, n => { if (pred(n)) out.push(n); }); return out; };
const rows = r => r.get('fls-body').children.filter(x => x.getAttribute('data-flash-sale-id') !== null);
const btns = x => findAll(x, n => n.tagName === 'BUTTON');
const byAction = (x, action) => btns(x).filter(b => b.getAttribute('data-action') === action)[0];
const stopOf = x => byAction(x, 'fls-stop');
const editOf = x => byAction(x, 'fls-edit');
const viewPairs = r => r.get('fls-view').children.map(g => [g.children[0].textContent, allText(g.children[1])]);
const lines = (r, id) => r.get(id).children.map(li => li.children.length ? li.children.map(c => c.textContent) : li.textContent);
const lastUrl = r => r.calls[r.calls.length - 1].url;
const posts = r => r.calls.filter(c => c.method === 'POST');

(async function () {
  let r = setup();
  const U = r.util;
  eq('listUrl: limit 20, status, page; q mã hoá ký tự đặc biệt', [U.listUrl(1, '', 'all'), U.listUrl(3, 'a&b=1 %#/?' + XSS, 'active')],
    ['/api/admin/flash-sales?page=1&limit=20&status=all',
      '/api/admin/flash-sales?page=3&limit=20&status=active&q=a%26b%3D1%20%25%23%2F%3F%3Cimg%20src%3Dx%20onerror%3Dalert(1)%3E']);
  eq('giờ VN từ ISO Z (dd/mm/yyyy HH:mm và HH:mm)', [U.formatVnTime('2026-12-10T02:00:00Z'), U.formatVnTime('2026-12-31T17:30:00.000Z'),
    U.formatVnTime('rác'), U.formatVnTime(null), U.formatVnClock('2026-12-10T02:45:00.000Z'), U.formatVnClock('2026-12-31T17:05:00Z'),
    U.formatVnClock(null)], ['10/12/2026 09:00', '01/01/2027 00:30', '—', '—', '09:45', '00:05', '—']);
  eq('thời lượng: "30 phút"', [U.durationText(30), U.durationText(15), U.durationText(null)], ['30 phút', '15 phút', '—']);
  eq('-% làm tròn XUỐNG', [U.discountPct(200000, 133333), U.discountPct(200000, 99000), U.discountPct(0, 1),
    U.discountPct(100, 100), U.discountPct(100, 0)], [33, 50, 0, 0, 0]);
  eq('statusKey: 4 trạng thái', ALL.map(U.statusKey), ['scheduled', 'active', 'stopping', 'stopped']);
  eq('người tạo: đã xoá / chưa đặt tên / có tên', [U.actorText(null, true), U.actorText(null, false), U.actorText('', false), U.actorText('A', false)],
    ['Tài khoản đã xóa', '—', '—', 'A']);
  eq('lỗi tải -> khoá: 403 / 404 / khác', [U.errorKey(403), U.errorKey(404), U.errorKey(500)],
    ['admFlash.err.forbidden', 'admFlash.err.notFound', 'admFlash.err.generic']);
  eq('lỗi ngưng -> khoá', [U.actionError(409, { code: 'FLASH_SALE_STOPPED' }), U.actionError(503, { code: 'FLASH_SALE_BUSY' }),
    U.actionError(403, { code: 'FORBIDDEN' }), U.actionError(404, { code: 'FLASH_SALE_NOT_FOUND' }), U.actionError(500, null)],
  [{ key: 'admFlash.err.stopped', reload: true }, { key: 'admFlash.err.busy' }, { key: 'admFlash.err.forbidden' },
    { key: 'admFlash.err.gone' }, { key: 'admFlash.err.action' }]);
  eq('khác biệt bản chờ: tên, thời lượng, thêm, bỏ, đổi giá', U.pendingDiff(V1, V2).map(d => r.sandbox.t(d.key, d.params)), [
    'Tên: Đang chạy → Đang chạy mới', 'Thời lượng: 45 → 30 phút', 'Thêm: Giày (70.000₫)', 'Bỏ: Quần', 'Bỏ: Mũ',
    'Đổi giá: Áo ' + XSS + ' 99.000₫ → 85.000₫']);
  eq('khác biệt bản chờ: giống hệt -> rỗng; thiếu bản -> rỗng', [U.pendingDiff(V1, { ...V1, id: 99, version_no: 2 }), U.pendingDiff(null, V1)], [[], []]);

  const ids = [...src.matchAll(/\$\('([^']+)'\)/g)].map(m => m[1]);
  eq('mọi id script dùng có trong admin.html', [...new Set(ids)].filter(id => !html.includes('id="' + id + '"')), []);
  check('menu: Flash Sale ngay dưới Mã giảm giá trong nhóm Giảm giá, data-perm flash:read, aria-controls, icon fa-bolt aria-hidden',
    /data-nav="vouchers"[\s\S]*?<\/button>\s*<button type="button" class="adm-nav-item" data-nav="flashsales" data-perm="flash:read" aria-controls="view-flashsales">\s*<i class="fa fa-bolt" aria-hidden="true"><\/i> <span data-i18n="admFlash.title">/.test(html));
  check('section ẩn mặc định, có h1 tabindex=-1, nhãn cho ô tìm / ô trạng thái',
    /<section id="view-flashsales" style="display:none;" aria-labelledby="fls-title">/.test(html)
    && /<h1 class="adm-page-title" tabindex="-1" id="fls-title"/.test(html)
    && html.includes('<label for="fls-q"') && html.includes('<label for="fls-status"'));
  eq('ô trạng thái: Tất cả + 4 trạng thái', [...html.matchAll(/<option value="([a-z]+)" data-i18n="admFlash\.[^"]+">/g)].map(m => m[1]),
    ['all', 'scheduled', 'active', 'stopping', 'stopped']);
  eq('cột bảng: Tên, Bắt đầu, Thời lượng, Số SP, Trạng thái, Người tạo, Thao tác',
    [...html.slice(html.indexOf('id="view-flashsales"'), html.indexOf('id="fls-body"')).matchAll(/data-i18n="(admFlash\.th[A-Za-z]+)"/g)].map(m => m[1]),
    ['admFlash.thName', 'admFlash.thStart', 'admFlash.thDuration', 'admFlash.thItems', 'admFlash.thStatus', 'admFlash.thCreatedBy', 'admFlash.thActions']);
  check('nút Tạo chương trình: data-perm="flash:manage" (staff không thấy), không hidden tĩnh, mở #fls-editor',
    /<button type="button" class="adm-btn small" id="fls-add" data-perm="flash:manage" aria-haspopup="dialog" aria-controls="fls-editor">/.test(html)
    && !/id="fls-add"[^>]*hidden/.test(html) && html.includes('<span data-i18n="admFlash.add">Tạo chương trình</span>'));
  check('form: bỏ ô giờ kết thúc và hộp lỗi ends_at', !html.includes('fls-f-end') && !html.includes('fls-e-ends_at'));
  check('modal xem: role=dialog + aria-modal + aria-labelledby, hộp lỗi role=alert, khối bản chờ / cảnh báo / lịch sử ẩn sẵn, nút Đóng',
    /id="fls-modal" role="dialog" aria-modal="true" aria-labelledby="fls-modal-title"/.test(html) && /id="fls-modal-err" role="alert"/.test(html)
    && /id="fls-pending" hidden/.test(html) && /id="fls-warnings" hidden/.test(html) && /id="fls-history-wrap" hidden/.test(html)
    && /<ol class="fls-history" id="fls-history" aria-labelledby="fls-history-title">/.test(html) && /id="fls-close" data-i18n="com.close"/.test(html));
  check('ngưng xác nhận bằng modal của trang (alertdialog), nút đỏ "Ngưng chương trình", nút "Quay lại"',
    /id="fls-confirm" role="alertdialog" aria-modal="true" aria-labelledby="fls-confirm-title" aria-describedby="fls-confirm-msg fls-confirm-note"/.test(html)
    && /id="fls-confirm-title" data-i18n="admFlash.stopTitle">Ngưng chương trình\?</.test(html)
    && /id="fls-confirm-err" role="alert"/.test(html) && /id="fls-confirm-back" data-i18n="admFlash.back"/.test(html)
    && /class="adm-btn small danger" id="fls-confirm-ok" data-i18n="admFlash.stopBtn">Ngưng chương trình</.test(html));
  check('CSS sau admin-receipts.css, script sau admin-receipts.js và trước admin.js, đúng dạng để có ?v=',
    html.indexOf('href="css/admin-receipts.css"') < html.indexOf('<link rel="stylesheet" href="css/admin-flash-sales.css">')
    && html.indexOf('<script src="js/admin-receipts.js"></script>') < html.indexOf('<script src="js/admin-flash-sales.js"></script>')
    && html.indexOf('js/admin-flash-sales.js') < html.indexOf('js/admin.js'));
  check('script không dùng innerHTML / on*= / confirm() / alert() / eval; không có chú thích',
    !/innerHTML|\bonclick\b|\bconfirm\(|\balert\(|\beval\(|new Function/.test(src) && !/\/\*|^\s*\/\//m.test(src) && src.length > 4000);
  check('không còn API / trường cũ: /cancel, /end, planned_ends_at, cancelled_*, ended_early*; ends_at chỉ của current_round',
    !/\/cancel|\/end['"]|planned_ends_at|cancelled_|ended_early|endedEarly/.test(src)
    && [...src.matchAll(/(\w+)\.ends_at/g)].every(m => m[1] === 'r' || m[1] === 'round'));
  check('admin.js gắn tab: NAV_VIEWS, load với BẢN SAO quyền, reset khi rời phiên', /flashsales: 'view-flashsales'/.test(adminJs)
    && /t === 'flashsales' && window\.BreezeAdminFlashSales\) window\.BreezeAdminFlashSales\.load\(1, _perms\.slice\(\)\)/.test(adminJs)
    && /which !== 'panel' && window\.BreezeAdminFlashSales\) window\.BreezeAdminFlashSales\.reset\(\)/.test(adminJs));
  const css = read('css/admin-flash-sales.css');
  check('CSS: [hidden] thắng display trong trang + modal; badge 4 trạng thái dùng token có sẵn; không badge cũ; không chú thích',
    /#view-flashsales \[hidden\], #fls-modal \[hidden\], #fls-editor \[hidden\], #fls-confirm \[hidden\] \{ display:none !important; \}/.test(css)
    && ['scheduled', 'active', 'stopping', 'stopped'].every(k => new RegExp('\\.pill\\.fls-st-' + k + ' \\{ background:var\\(--c-[a-z-]+\\); color:var\\(--c-[a-z-]+\\);').test(css))
    && !/fls-st-(upcoming|running|ended|endedEarly|cancelled)/.test(css) && !css.includes('/*'));
  check('không sửa admin.css (không có chữ flash)', !/fls-|flash/i.test(read('css/admin.css')));

  const UI = r.i18n.UI;
  const used = new Set([...src.matchAll(/'(admFlash\.[A-Za-z_.]+)'/g)].map(m => m[1]).filter(k => !k.endsWith('.'))
    .concat([...html.matchAll(/data-i18n(?:-[a-z]+)?="(admFlash\.[A-Za-z_.]+)"/g)].map(m => m[1]))
    .concat(['scheduled', 'active', 'stopping', 'stopped'].map(k => 'admFlash.st.' + k))
    .concat(['FLASH_PRODUCT_INACTIVE', 'FLASH_PRODUCT_NOT_ON_SALE'].map(k => 'admFlash.warn.' + k)));
  eq('mọi khoá admFlash.* đang dùng có đủ VI và EN, không rỗng', [...used].filter(k => typeof UI.vi[k] !== 'string' || !UI.vi[k].trim()
    || typeof UI.en[k] !== 'string' || !UI.en[k].trim()), []);
  const ph = s => [...String(s).matchAll(/\{(\w+)\}/g)].map(m => m[1]).sort().join(',');
  eq('placeholder giống nhau VI/EN', Object.keys(UI.vi).filter(k => k.startsWith('admFlash.') && ph(UI.vi[k]) !== ph(UI.en[k])), []);
  eq('khoá admFlash.* VI và EN trùng khớp', [Object.keys(UI.vi).filter(k => k.startsWith('admFlash.') && !(k in UI.en)),
    Object.keys(UI.en).filter(k => k.startsWith('admFlash.') && !(k in UI.vi))], [[], []]);
  check('chữ mới dùng "Hủy", không "Huỷ"', Object.keys(UI.vi).filter(k => k.startsWith('admFlash.')).every(k => !/[Hh]uỷ/.test(UI.vi[k])));
  const GONE = ['st.upcoming', 'st.running', 'st.ended', 'st.endedEarly', 'st.cancelled', 'thEnd', 'f.window', 'f.plannedEnd',
    'f.endedEarlyBy', 'f.cancelledBy', 'f.end', 'cancel', 'cancelAria', 'cancelTitle', 'cancelMsg', 'cancelNote', 'cancelBtn', 'end', 'endAria',
    'endTitle', 'endMsg', 'endNote', 'endBtn', 'toastCancelled', 'toastEnded', 'err.notCancellable', 'err.notRunning', 'err.endBeforeStart',
    'err.overlap', 'err.notEditable', 'durationNow', 'dur.day', 'dur.hour', 'dur.min', 'toastUpdated', 'err.row.ineligible'];
  eq('đã xoá khoá i18n cũ (hủy / kết thúc sớm / giờ kết thúc / badge cũ / trùng giờ)', GONE.map(k => 'admFlash.' + k)
    .filter(k => k in UI.vi || k in UI.en), []);
  note(used.size + ' khoá admFlash kiểm VI/EN');

  r = setup();
  await r.api.load(1, STAFF); await wait();
  eq('tải danh sách khi mở tab: đúng URL', lastUrl(r), '/api/admin/flash-sales?page=1&limit=20&status=all');
  eq('cột: tên, bắt đầu giờ VN, thời lượng, số SP, badge, người tạo', rows(r).map(x => [x.children[0].textContent, x.children[1].textContent,
    x.children[2].textContent, x.children[3].textContent, x.children[4].children[0].textContent, x.children[5].textContent]), [
    ['Sale ' + XSS, '10/12/2026 09:00', '30 phút', '2', 'Chờ bắt đầu', 'Quản trị'],
    ['Đang chạy', '01/12/2026 09:00', '45 phút', '3', 'Đang chạy', 'Tài khoản đã xóa'],
    ['Chờ ngưng', '05/12/2026 09:00', '15 phút', '0', 'Chờ ngưng', '—'],
    ['Đã ngưng', '20/11/2026 09:00', '60 phút', '1', 'Đã ngưng', 'Quản trị']]);
  eq('badge 4 màu theo class trạng thái', rows(r).map(x => x.children[4].children[0].className),
    ['pill fls-st-scheduled', 'pill fls-st-active', 'pill fls-st-stopping', 'pill fls-st-stopped']);
  eq('"Tài khoản đã xóa" in nghiêng (class fls-deleted)', rows(r).map(x => x.children[5].className), ['', 'fls-deleted', '', '']);
  eq('staff (flash:read + flash:write, không flash:manage): "Sửa" ở chờ bắt đầu / đang chạy, không Ngưng',
    rows(r).map(x => btns(x).map(b => b.textContent)), [['Xem', 'Sửa'], ['Xem', 'Sửa'], ['Xem'], ['Xem']]);
  eq('nút Xem: aria-label có tên chương trình', btns(rows(r)[0])[0].getAttribute('aria-label'), 'Xem chương trình Sale ' + XSS);
  check('tên chứa <img onerror> chỉ là chữ, không tạo thẻ', findAll(rows(r)[0], n => n.tagName === 'IMG').length === 0
    && rows(r)[0].children[0].children.length === 0);
  eq('pager hiện cả khi chỉ 1 trang', [r.get('fls-pager').hidden, r.get('fls-page').textContent], [false, 'Trang 1 / 1']);

  r.get('fls-q').value = '  50% & <b>  '; r.get('fls-status').value = 'active';
  r.get('fls-search-form').fire('submit'); await wait();
  eq('Tìm: trim q, mã hoá, đọc trạng thái, về trang 1', lastUrl(r), '/api/admin/flash-sales?page=1&limit=20&status=active&q=50%25%20%26%20%3Cb%3E');
  for (const st of ['scheduled', 'stopping', 'stopped', 'all']) {
    r.get('fls-status').value = st; r.get('fls-status').fire('change'); await wait();
    eq('lọc ' + st + ' -> tải lại trang 1, giữ từ khoá', lastUrl(r), '/api/admin/flash-sales?page=1&limit=20&status=' + st + '&q=50%25%20%26%20%3Cb%3E');
  }

  r = setup({ responder: () => resp(200, listBody([], { total: 0, totalPages: 0 })) });
  await r.api.load(1, STAFF); await wait();
  eq('rỗng (không lọc)', allText(r.get('fls-body')), 'Chưa có chương trình Flash Sale nào.');
  check('danh sách rỗng -> ẩn pager', r.get('fls-pager').hidden === true);
  r.get('fls-status').value = 'stopping'; r.get('fls-status').fire('change'); await wait();
  eq('lọc không ra', allText(r.get('fls-body')), 'Không có chương trình Flash Sale phù hợp.');

  r = setup({ responder: api({ paged: true }) });
  await r.api.load(1, STAFF); await wait();
  eq('nhiều trang -> hiện pager, Trước khoá, Sau mở', [r.get('fls-pager').hidden, r.get('fls-prev').disabled, r.get('fls-next').disabled,
    r.get('fls-page').textContent], [false, true, false, 'Trang 1 / 3']);
  r.get('fls-next').click(); await wait();
  eq('Sau -> page=2', lastUrl(r), '/api/admin/flash-sales?page=2&limit=20&status=all');

  r = setup({ responder: () => resp(500, { status: 'error', code: 'FLASH_SALE_ADMIN_ERROR', message: 'SQL nội bộ' }) });
  await r.api.load(1, STAFF); await wait();
  check('lỗi 500 -> câu chung + nút Thử lại, không lộ message server', allText(r.get('fls-body')).startsWith('Không tải được danh sách Flash Sale.')
    && !allText(r.get('fls-body')).includes('SQL') && btns(r.get('fls-body')).length === 1);
  r.respond(api());
  btns(r.get('fls-body'))[0].click(); await wait();
  eq('Thử lại -> tải lại', rows(r).length, 4);
  r = setup({ responder: () => resp(403, { status: 'error', code: 'FORBIDDEN' }) });
  await r.api.load(1, STAFF); await wait();
  eq('lỗi 403 -> thông báo không có quyền, không nút Thử lại', [allText(r.get('fls-body')), btns(r.get('fls-body')).length],
    ['Tài khoản không có quyền thực hiện thao tác này.', 0]);
  r = setup();
  await r.api.load(1, ['product:read', 'flash:manage']); await wait();
  eq('thiếu flash:read -> không gọi API', r.calls.length, 0);

  r = setup();
  await r.api.load(1, STAFF); await wait();
  const viewBtn = btns(rows(r)[1])[0];
  viewBtn.click(); viewBtn.click(); await wait();
  eq('Xem -> 1 GET chi tiết (bấm 2 lần), mở modal, focus Đóng', [r.calls.filter(c => c.url === '/api/admin/flash-sales/2').length,
    r.get('fls-modal').classList.contains('open'), !!r.get('fls-close')._focused], [1, true, true]);
  eq('tiêu đề modal theo tên chương trình', r.get('fls-modal-title').textContent, 'Chương trình Flash Sale: Đang chạy');
  eq('chi tiết: tên, trạng thái, giờ bắt đầu, thời lượng, vòng hiện tại, 3 vòng kế tiếp, người tạo, người sửa gần nhất', viewPairs(r), [
    ['Tên chương trình', 'Đang chạy'], ['Trạng thái', 'Đang chạy'], ['Giờ bắt đầu (giờ Việt Nam)', '01/12/2026 09:00'],
    ['Thời lượng mỗi vòng', '45 phút'], ['Vòng hiện tại', 'Đang chạy — tới 09:45'],
    ['Giờ bắt đầu 3 vòng kế tiếp', '10/12/2026 10:45, 10/12/2026 12:30, 10/12/2026 14:15'],
    ['Người tạo', 'Quản trị · 30/11/2026 07:00'], ['Sửa lần cuối', 'Nhân viên · 09/12/2026 08:30']]);
  eq('bản chờ: tiêu đề giờ áp dụng + tóm tắt khác biệt so với bản hiện hành', [r.get('fls-pending').hidden,
    r.get('fls-pending-title').textContent, lines(r, 'fls-pending-diff')], [false, 'Thay đổi chờ áp dụng từ 12:00', [
    'Tên: Đang chạy → Đang chạy mới', 'Thời lượng: 45 → 30 phút', 'Thêm: Giày (70.000₫)', 'Bỏ: Quần', 'Bỏ: Mũ',
    'Đổi giá: Áo ' + XSS + ' 99.000₫ → 85.000₫']]);
  eq('cảnh báo sản phẩm ngừng bán / rời Khuyến Mãi', [r.get('fls-warnings').hidden, lines(r, 'fls-warnings')],
    [false, ['Quần không còn trong mục Khuyến Mãi.', 'Mũ đã ngừng bán.']]);
  eq('bảng sản phẩm bản hiện hành: tên theo ngôn ngữ, giá gốc / KM / flash, -% làm tròn xuống, nhãn ngừng bán / rời KM',
    r.get('fls-items').children.map(x => [allText(x.children[1]), x.children[2].textContent, x.children[3].textContent,
      x.children[4].textContent, x.children[5].textContent]), [
      ['Áo ' + XSS, '200.000₫', '150.000₫', '99.000₫', '-50%'], ['QuầnRời Khuyến Mãi', '200.000₫', '—', '133.333₫', '-33%'],
      ['MũNgừng bán', '100.000₫', '80.000₫', '50.000₫', '-50%']]);
  eq('ảnh: chỉ dòng có ảnh, src/alt qua setAttribute', findAll(r.get('fls-items'), n => n.tagName === 'IMG')
    .map(i => [i.getAttribute('src'), i.getAttribute('alt')]), [['img/a.jpg', 'Áo ' + XSS]]);
  eq('lịch sử phiên bản: số, áp dụng từ – tới, người tạo / sửa', [r.get('fls-history-wrap').hidden, lines(r, 'fls-history')], [false, [
    ['Phiên bản 1', '01/12/2026 09:00 – 10/12/2026 12:00', 'Tạo: Quản trị'],
    ['Phiên bản 2', 'Từ 10/12/2026 12:00', 'Tạo: Tài khoản đã xóa', 'Sửa: Nhân viên']]]);
  check('XSS trong modal chỉ là chữ: chỉ 1 thẻ IMG (ảnh sản phẩm)', findAll(r.get('fls-modal'), n => n.tagName === 'IMG').length
    + findAll(r.get('fls-view'), n => n.tagName === 'IMG').length + findAll(r.get('fls-pending-diff'), n => n.tagName === 'IMG').length === 0
    && findAll(r.get('fls-items'), n => n.tagName === 'IMG').length === 1);
  r.get('fls-modal').fire('keydown', { key: 'Escape' });
  eq('Esc đóng modal, xoá nội dung, trả focus về nút Xem', [r.get('fls-modal').classList.contains('open'), r.get('fls-view').children.length,
    !!viewBtn._focused], [false, 0, true]);

  btns(rows(r)[2])[0].click(); await wait();
  eq('chương trình chờ ngưng: người bấm ngưng (đã xoá) + giờ ngưng có hiệu lực; không vòng kế tiếp; không bản chờ; chưa sửa -> "—"',
    [viewPairs(r).map(p => p.join(': ')), r.get('fls-pending').hidden], [[
      'Tên chương trình: Chờ ngưng', 'Trạng thái: Chờ ngưng', 'Giờ bắt đầu (giờ Việt Nam): 05/12/2026 09:00', 'Thời lượng mỗi vòng: 15 phút',
      'Vòng hiện tại: Chờ ngưng — tới 09:30', 'Giờ bắt đầu 3 vòng kế tiếp: —', 'Người tạo: Quản trị · 30/11/2026 07:00', 'Sửa lần cuối: —',
      'Người bấm ngưng: Tài khoản đã xóa · 10/12/2026 09:10', 'Ngưng có hiệu lực lúc: 10/12/2026 09:30'], true]);
  eq('lịch sử: bản chờ bị ngưng -> nhãn "Đã hủy do ngưng" + class gạch', [lines(r, 'fls-history'),
    r.get('fls-history').children.map(li => li.className)], [[
      ['Phiên bản 1', '05/12/2026 09:00 – 10/12/2026 09:30', 'Tạo: Quản trị'],
      ['Phiên bản 2', '10/12/2026 12:00 – 10/12/2026 12:00', 'Tạo: Quản trị', 'Đã hủy do ngưng']], ['', 'fls-voided-row']]);
  eq('không cảnh báo -> ẩn khối cảnh báo', [r.get('fls-warnings').hidden, r.get('fls-warnings').children.length], [true, 0]);
  r.get('fls-close').click();
  check('nút Đóng đóng modal', !r.get('fls-modal').classList.contains('open'));

  btns(rows(r)[0])[0].click(); await wait();
  eq('chưa bắt đầu: vòng mặc định; bản 1 không coi là thay đổi chờ; bảng sản phẩm của bản 1',
    [viewPairs(r)[4], r.get('fls-pending').hidden, r.get('fls-items').children.map(x => allText(x.children[1]))],
    [['Vòng hiện tại', 'Flash Sale mặc định — tới 08:30'], true, ['Áo ' + XSS, 'Giày']]);
  r.get('fls-close').click();

  const VA2 = ver({ ...VA1, id: 11, version_no: 2, valid_from: '2026-12-10T03:30:00.000Z' });
  r.respond(api({ detail: () => resp(200, { status: 'ok', flash_sale: { ...SCHED, versions: [{ ...VA1, valid_until: VA2.valid_from }, VA2],
    pending_version: { ...VA2, effective_from: VA2.valid_from } } }) }));
  btns(rows(r)[0])[0].click(); await wait();
  eq('chưa bắt đầu + có bản 2 chờ: so với bản 1; giống hệt -> "Không có khác biệt"', [r.get('fls-pending').hidden,
    r.get('fls-pending-title').textContent, lines(r, 'fls-pending-diff')], [false, 'Thay đổi chờ áp dụng từ 10:30', ['Không có khác biệt']]);
  r.get('fls-close').click();

  for (const [status, text] of [[500, 'Không tải được dữ liệu. Vui lòng thử lại.'], [403, 'Tài khoản không có quyền thực hiện thao tác này.'],
    [404, 'Không tìm thấy chương trình Flash Sale.']]) {
    r.respond(api({ detail: () => resp(status, { status: 'error', message: 'SQL nội bộ' }) }));
    btns(rows(r)[0])[0].click(); await wait();
    eq('chi tiết lỗi ' + status + ' -> câu theo mã, ẩn mọi khối dữ liệu', [r.get('fls-modal-err').textContent, r.get('fls-items-wrap').hidden,
      r.get('fls-view').hidden, r.get('fls-pending').hidden, r.get('fls-warnings').hidden, r.get('fls-history-wrap').hidden],
    [text, true, true, true, true, true]);
    r.get('fls-close').click();
  }

  const V0 = ver({ id: 19, version_no: 1, name: 'Bản đầu', duration_min: 60, valid_from: '2026-11-25T02:00:00.000Z',
    valid_until: V1.valid_from, items: [IT.c] });
  r.respond(api({ detail: () => resp(200, { status: 'ok', flash_sale: { ...ACTIVE, versions: [V0, { ...V1, version_no: 2 }, { ...V2, version_no: 3 }] } }) }));
  btns(rows(r)[1])[0].click(); await wait();
  eq('đã chạy và có 3 phiên bản: bản chờ so với bản HIỆN HÀNH, không so với bản 1', lines(r, 'fls-pending-diff').slice(0, 2),
    ['Tên: Đang chạy → Đang chạy mới', 'Thời lượng: 45 → 30 phút']);
  r.get('fls-close').click();

  r.respond(api());
  btns(rows(r)[1])[0].click(); await wait();
  const callsBefore = r.calls.length;
  r.i18n.current = 'en'; r.doc.fire('langchange');
  eq('đổi EN: badge, người tạo đã xoá, nút Xem, không gọi API', [rows(r).map(x => x.children[4].children[0].textContent),
    rows(r)[1].children[5].textContent, allText(rows(r)[1].children[6]), rows(r)[0].children[2].textContent, r.calls.length - callsBefore],
  [['Scheduled', 'Active', 'Stopping', 'Stopped'], 'Deleted account', 'ViewEdit', '30 min', 0]);
  eq('đổi EN: nhãn chi tiết', viewPairs(r).map(p => p[0]), ['Program name', 'Status', 'Start time (Vietnam time)', 'Round duration',
    'Current round', 'Next 3 rounds start at', 'Created by', 'Last edited']);
  eq('đổi EN: bản chờ, cảnh báo, sản phẩm (rơi về VI khi không có EN), lịch sử', [r.get('fls-pending-title').textContent,
    lines(r, 'fls-pending-diff').slice(0, 3), lines(r, 'fls-warnings'), r.get('fls-items').children.map(x => allText(x.children[1])),
    lines(r, 'fls-history')[1]], ['Pending changes from 12:00', ['Name: Đang chạy → Đang chạy mới', 'Duration: 45 → 30 min',
    'Added: Shoes (70.000₫)'], ['Quần is no longer on sale.', 'Hat has been discontinued.'], ['Shirt', 'QuầnOff sale', 'HatNot for sale'],
    ['Version 2', 'From 10/12/2026 12:00', 'Created: Deleted account', 'Edited: Nhân viên']]);
  r.i18n.current = 'vi'; r.doc.fire('langchange');

  r.api.reset();
  eq('reset (rời phiên): đóng modal, xoá bộ lọc', [r.get('fls-modal').classList.contains('open'), r.get('fls-q').value, r.get('fls-status').value],
    [false, '', 'all']);

  const NAV = [...html.matchAll(/<button type="button" class="adm-nav-item[^"]*" data-nav="([a-z]+)"(?: data-perm="([a-z_:|]+)")?/g)].map(m => [m[1], m[2] || null]);
  function setupAdmin(me) {
    const doc = makeDoc(), calls = [];
    const navs = NAV.map(([nav, perm]) => { const b = El('button'); b.classList.add('adm-nav-item'); b.setAttribute('data-nav', nav);
      if (perm) b.setAttribute('data-perm', perm); if (nav === 'dashboard') b.classList.add('active'); return b; });
    const addPerm = /id="fls-add" data-perm="([^"]+)"/.exec(html), add = doc.getElementById('fls-add');
    if (addPerm) add.setAttribute('data-perm', addPerm[1]);
    doc._qsa['.adm-nav-item'] = navs; doc._qsa['[data-perm]'] = navs.concat(addPerm ? [add] : []);
    doc.querySelector = s => s === '.adm-nav-item.active' ? navs.find(n => n.classList.contains('active')) || null : null;
    let auth;
    const i18n = load('i18n.js').win.__i18n; i18n.current = 'vi';
    load('admin.js', { doc, deps: ['routes.js', 'utils-format.js', 'order-shipping.js', 'utils-i18n.js', 'order-payment.js', 'admin-flash-sales.js'],
      globals: { setTimeout: () => 0, clearTimeout() {}, fetch: async () => ({ json: async () => [] }) },
      window: { location: { href: 'admin.html', pathname: '/admin.html', search: '' }, __i18n: i18n,
        AuthHelper: { onChange(fn) { auth = fn; }, apiFetch(u) { calls.push(u);
          const data = u === '/api/me' ? me : u.startsWith('/api/admin/flash-sales') ? listBody([]) : { orders: [], products: [], users: [], total: 0, total_pages: 1, current: {}, dailyRevenue: [] };
          return Promise.resolve({ ok: true, status: 200, json: async () => data }); } } } });
    doc.fire('DOMContentLoaded');
    return { calls, addHidden: () => add.hidden, visible: () => navs.filter(n => !n.hidden).map(n => n.getAttribute('data-nav')),
      active: () => { const a = navs.find(n => n.classList.contains('active')); return a && a.getAttribute('data-nav'); },
      login: async () => { auth({ uid: 'u1' }); await wait(50); } };
  }
  for (const [who, me] of [['admin', adminMe()], ['staff', staffMe()]]) {
    const a = setupAdmin(me); await a.login();
    check(who + ': menu có Flash Sale (có flash:read)', a.visible().includes('flashsales'));
  }
  let a = setupAdmin({ role: 'staff', permissions: ['flash:read'] }); await a.login();
  eq('chỉ flash:read -> chỉ hiện Flash Sale, mở thẳng tab, gọi API danh sách', [a.visible(), a.active(),
    a.calls.some(u => u.startsWith('/api/admin/flash-sales?'))], [['flashsales'], 'flashsales', true]);
  a = setupAdmin({ role: 'staff', permissions: ['product:read', 'flash:write', 'flash:manage'] }); await a.login();
  check('thiếu flash:read -> menu ẩn Flash Sale, không gọi API Flash Sale', !a.visible().includes('flashsales')
    && !a.calls.some(u => u.startsWith('/api/admin/flash-sales')));

  r = setup({ responder: api({ paged: true }) });
  await r.api.load(1, ADMIN); await wait();
  eq('admin: "Sửa" + "Ngưng chương trình" chỉ ở chờ bắt đầu / đang chạy', rows(r).map(x => btns(x).map(b => b.textContent)),
    [['Xem', 'Sửa', 'Ngưng chương trình'], ['Xem', 'Sửa', 'Ngưng chương trình'], ['Xem'], ['Xem']]);
  eq('nút Ngưng: data-action, aria-label có tên, class chữ đỏ, aria-haspopup', [stopOf(rows(r)[0]).getAttribute('data-action'),
    stopOf(rows(r)[0]).getAttribute('aria-label'), stopOf(rows(r)[0]).className, stopOf(rows(r)[0]).getAttribute('aria-haspopup')],
  ['fls-stop', 'Ngưng chương trình Sale ' + XSS, 'adm-btn ghost small fls-danger', 'dialog']);
  const rs = setup();
  await rs.api.load(1, STAFF); await wait();
  check('staff: không có nút Ngưng', rows(rs).every(x => !btns(x).some(b => b.getAttribute('data-action') === 'fls-stop')));

  r.get('fls-q').value = 'Sale'; r.get('fls-status').value = 'all'; r.get('fls-search-form').fire('submit'); await wait();
  r.get('fls-next').click(); await wait();
  eq('đang ở trang 2 với từ khoá', lastUrl(r), '/api/admin/flash-sales?page=2&limit=20&status=all&q=Sale');

  let releaseDetail;
  r.respond(api({ detail: id => new Promise(res => { releaseDetail = () => res(resp(200, { status: 'ok', flash_sale: DETAILS[id] })); }) }));
  let stopBtn = stopOf(rows(r)[0]);
  stopBtn.click(); stopBtn.click(); await wait();
  eq('bấm Ngưng: mở modal ngay ở trạng thái đang tải, 1 GET chi tiết, nút đỏ khoá, focus Quay lại', [r.get('fls-confirm').classList.contains('open'),
    r.get('fls-confirm-title').textContent, r.get('fls-confirm-msg').textContent, r.get('fls-confirm-ok').disabled,
    r.calls.filter(c => c.url === '/api/admin/flash-sales/1').length, !!r.get('fls-confirm-back')._focused],
  [true, 'Ngưng chương trình?', 'Đang tải…', true, 1, true]);
  releaseDetail(); await wait();
  eq('chưa vào vòng chương trình -> "Chương trình sẽ dừng ngay"; câu không mở lại có tên; nút đỏ mở, "Quay lại"', [
    r.get('fls-confirm-msg').textContent, r.get('fls-confirm-note').textContent, r.get('fls-confirm-ok').textContent,
    r.get('fls-confirm-ok').disabled, r.get('fls-confirm-back').textContent, r.get('fls-confirm-err').textContent],
  ['Chương trình sẽ dừng ngay.', 'Chương trình "Sale ' + XSS + '" không thể mở lại sau khi ngưng.', 'Ngưng chương trình', false, 'Quay lại', '']);
  check('tên XSS trong modal xác nhận chỉ là chữ', r.get('fls-confirm-note').children.length === 0 && r.get('fls-confirm-msg').children.length === 0);
  r.get('fls-confirm-ok')._focused = false; r.get('fls-confirm-back')._focused = false;
  r.get('fls-confirm').fire('keydown', { key: 'Tab' });
  check('Tab trong modal: focus giữ trong modal (về nút đầu)', !!r.get('fls-confirm-back')._focused);
  stopBtn._focused = false;
  r.get('fls-confirm').fire('keydown', { key: 'Escape' });
  eq('Esc đóng, trả focus về nút Ngưng, không gọi POST', [r.get('fls-confirm').classList.contains('open'), !!stopBtn._focused, posts(r).length],
    [false, true, 0]);
  r.respond(api({ paged: true }));
  stopBtn.click(); await wait(); r.get('fls-confirm-back').click();
  check('nút Quay lại đóng modal', !r.get('fls-confirm').classList.contains('open'));

  stopOf(rows(r)[1]).click(); await wait();
  eq('đang trong vòng chương trình -> "Vòng đang chạy sẽ tiếp tục tới HH:mm rồi dừng"', r.get('fls-confirm-msg').textContent,
    'Vòng đang chạy sẽ tiếp tục tới 09:45 rồi dừng.');
  r.get('fls-confirm-back').click();
  r.respond(api({ paged: true, detail: () => resp(200, { status: 'ok', flash_sale: { ...ACTIVE,
    current_round: { kind: 'default', version_id: null, starts_at: '2026-12-10T02:45:00.000Z', ends_at: '2026-12-10T03:45:00.000Z' } } }) }));
  stopOf(rows(r)[1]).click(); await wait();
  eq('đang chạy nhưng giữa 2 vòng (vòng mặc định) -> "Chương trình sẽ dừng ngay"', r.get('fls-confirm-msg').textContent, 'Chương trình sẽ dừng ngay.');
  r.get('fls-confirm-back').click();

  for (const [label, detail, text] of [
    ['500', () => resp(500, { message: 'SQL nội bộ' }), 'Không tải được dữ liệu. Vui lòng thử lại.'],
    ['404', () => resp(404, { code: 'FLASH_SALE_NOT_FOUND' }), 'Chương trình Flash Sale không còn tồn tại.'],
    ['403', () => resp(403, { code: 'FORBIDDEN' }), 'Tài khoản không có quyền thực hiện thao tác này.'],
    ['đã ngưng ở chỗ khác', () => resp(200, { status: 'ok', flash_sale: { ...ACTIVE, status: 'stopping' } }), 'Chương trình đã ngưng hoặc đang chờ ngưng.']]) {
    r.respond(api({ paged: true, detail }));
    stopOf(rows(r)[1]).click(); await wait();
    eq('tải chi tiết cho modal Ngưng lỗi ' + label + ' -> báo trong modal, nút đỏ khoá, không POST', [r.get('fls-confirm').classList.contains('open'),
      r.get('fls-confirm-err').textContent, r.get('fls-confirm-msg').textContent, r.get('fls-confirm-ok').disabled, posts(r).length],
    [true, text, '', true, 0]);
    r.get('fls-confirm-ok').click(); await wait();
    eq('lỗi ' + label + ': bấm nút khoá cũng không POST', posts(r).length, 0);
    r.get('fls-confirm-back').click();
  }

  let releaseStop;
  r.respond(api({ paged: true, stop: id => new Promise(res => { releaseStop = () => res(resp(200, { status: 'ok',
    flash_sale: { ...DETAILS[id], status: 'stopped' }, stopped_at: STOPPED_AT[id] })); }) }));
  stopBtn = stopOf(rows(r)[0]);
  stopBtn.click(); await wait();
  r.get('fls-confirm-ok').click(); r.get('fls-confirm-ok').click(); await wait();
  eq('chống bấm 2 lần: 1 POST đúng URL, nút đỏ khoá + "Đang xử lý…", Quay lại khoá', [posts(r).map(c => c.url),
    r.get('fls-confirm-ok').disabled, r.get('fls-confirm-ok').textContent, r.get('fls-confirm-back').disabled],
  [['/api/admin/flash-sales/1/stop'], true, 'Đang xử lý…', true]);
  r.get('fls-confirm').fire('keydown', { key: 'Escape' });
  r.get('fls-confirm-back').click();
  check('đang gửi: Esc / Quay lại không đóng', r.get('fls-confirm').classList.contains('open'));
  releaseStop(); await wait(); await wait();
  eq('dừng ngay xong: đóng modal, toast có tên, tải lại GIỮ trang 2 + từ khoá', [r.get('fls-confirm').classList.contains('open'),
    r.toasts.at(-1), lastUrl(r)], [false, 'Đã ngưng chương trình "Sale ' + XSS + '"', '/api/admin/flash-sales?page=2&limit=20&status=all&q=Sale']);

  r.respond(api({ paged: true }));
  stopOf(rows(r)[1]).click(); await wait();
  r.get('fls-confirm-ok').click(); await wait(); await wait();
  eq('chờ ngưng: POST /2/stop, toast giờ ngưng, giữ trang', [posts(r).at(-1).url, r.toasts.at(-1), lastUrl(r)],
    ['/api/admin/flash-sales/2/stop', 'Chương trình "Đang chạy" sẽ ngưng lúc 09:45', '/api/admin/flash-sales?page=2&limit=20&status=all&q=Sale']);

  r.respond(api({ paged: true, stop: () => resp(409, { status: 'error', code: 'FLASH_SALE_STOPPED', message: 'câu server' }) }));
  stopOf(rows(r)[0]).click(); await wait();
  let before = r.calls.length;
  r.get('fls-confirm-ok').click(); await wait(); await wait();
  eq('409 FLASH_SALE_STOPPED -> đóng modal, toast, tải lại danh sách', [r.get('fls-confirm').classList.contains('open'), r.toasts.at(-1),
    r.calls.slice(before).map(c => c.method)], [false, 'Chương trình đã ngưng hoặc đang chờ ngưng.', ['POST', 'GET']]);
  for (const [status, body, text] of [[503, { code: 'FLASH_SALE_BUSY' }, 'Hệ thống đang bận, vui lòng thử lại.'],
    [403, { code: 'FORBIDDEN' }, 'Tài khoản không có quyền thực hiện thao tác này.'],
    [404, { code: 'FLASH_SALE_NOT_FOUND' }, 'Chương trình Flash Sale không còn tồn tại.'],
    [500, { message: 'SQL nội bộ' }, 'Không thực hiện được. Vui lòng thử lại.']]) {
    r.respond(api({ paged: true, stop: () => resp(status, body) }));
    stopOf(rows(r)[0]).click(); await wait();
    before = r.calls.length;
    r.get('fls-confirm-ok').click(); await wait();
    eq(status + ' -> giữ modal mở, báo lỗi theo mã, mở khoá nút, không tải lại', [r.get('fls-confirm').classList.contains('open'),
      r.get('fls-confirm-err').textContent, r.get('fls-confirm-ok').disabled, r.get('fls-confirm-ok').textContent,
      r.calls.slice(before).map(c => c.method)], [true, text, false, 'Ngưng chương trình', ['POST']]);
    if (status !== 500) r.get('fls-confirm-back').click();
  }
  r.i18n.current = 'en'; r.doc.fire('langchange');
  eq('đổi EN khi modal mở: tiêu đề, câu, nút, lỗi', [r.get('fls-confirm-title').textContent, r.get('fls-confirm-msg').textContent,
    r.get('fls-confirm-note').textContent, r.get('fls-confirm-ok').textContent, r.get('fls-confirm-back').textContent, r.get('fls-confirm-err').textContent],
  ['Stop this program?', 'The program will stop immediately.', 'Program "Sale ' + XSS + '" cannot be reopened once stopped.', 'Stop program',
    'Go back', 'Could not complete the action. Please try again.']);
  eq('đổi EN: nút trên dòng', rows(r).slice(0, 2).map(x => btns(x).map(b => b.textContent)), [['View', 'Edit', 'Stop program'], ['View', 'Edit', 'Stop program']]);
  r.api.reset();
  eq('reset khi modal Ngưng mở: đóng modal', r.get('fls-confirm').classList.contains('open'), false);

  const FU = setup().util;
  eq('parseDuration: số phút nguyên 15–60', ['15', '60', ' 30 ', '14', '61', '30.5', '3e1', '', 'abc'].map(FU.parseDuration),
    [15, 60, 30, null, null, null, null, null, null]);
  eq('parsePrice: số nguyên dương, cho phép dấu chấm hàng nghìn', ['85000', '85.000', '1.250.000', ' 99 000 ', '8.5', '0', '-1', '2147483648', 'abc'].map(FU.parsePrice),
    [85000, 85000, 1250000, 99000, null, null, null, null, null]);
  eq('vnInputToMs / msToVnInput: giờ Việt Nam', [FU.vnInputToMs('2026-12-10T09:50'), FU.vnInputToMs('2026-02-30T10:00'), FU.vnInputToMs('2026-12-10 09:50'),
    FU.msToVnInput(Date.parse('2026-12-10T02:50:00.000Z'))], [Date.parse('2026-12-10T02:50:00.000Z'), null, null, '2026-12-10T09:50']);
  const now0 = Date.parse(NOW);
  eq('startWindow: (now, now + 60 phút] làm tròn phút', [FU.startWindow(now0), FU.startWindow(now0 + 30000)].map(w => [FU.msToVnInput(w.min), FU.msToVnInput(w.max)]),
    [['2026-12-10T09:21', '2026-12-10T10:20'], ['2026-12-10T09:21', '2026-12-10T10:20']]);
  eq('startError theo mốc giờ truyền vào', ['', 'abc', '2026-12-10T09:50:30', '2026-12-10T09:20', '2026-12-10T09:21', '2026-12-10T10:20', '2026-12-10T10:21']
    .map(v => FU.startError(v, now0)), ['admFlash.err.timeRequired', 'admFlash.err.time', 'admFlash.err.startWholeMinute', 'admFlash.err.startNotFuture',
    null, null, 'admFlash.err.startTooFar']);
  eq('joinStart: ngày + giờ 2 số + phút 2 số, 24h', [['2026-12-10', '16', '06'], ['2026-12-10', '01', '05'], ['2026-12-10', '00', '00'],
    ['', '16', '06'], ['2026-12-10', '', '06'], ['2026-12-10', '16', ''], ['2026-12-10', '1', '05'], ['2026-12-10', '01', '5'],
    ['2026-12-10', '1a', '05'], ['2026-12-10', '24', '00'], ['2026-12-10', '23', '60'], [null, null, null]].map(a => FU.joinStart(...a)),
  [{ raw: '2026-12-10T16:06', error: null }, { raw: '2026-12-10T01:05', error: null }, { raw: '2026-12-10T00:00', error: null },
    { raw: '', error: 'admFlash.err.timeRequired' }, { raw: '', error: 'admFlash.err.timeRequired' }, { raw: '', error: 'admFlash.err.timeRequired' },
    { raw: '', error: 'admFlash.err.timeTwoDigits' }, { raw: '', error: 'admFlash.err.timeTwoDigits' }, { raw: '', error: 'admFlash.err.timeTwoDigits' },
    { raw: '', error: 'admFlash.err.time' }, { raw: '', error: 'admFlash.err.time' }, { raw: '', error: 'admFlash.err.timeRequired' }]);
  eq('filterEligible: theo mã đúng hoặc tên VI / EN, tối đa 20', [FU.filterEligible(ELIG, '13').map(p => p.id), FU.filterEligible(ELIG, 'shoes').map(p => p.id),
    FU.filterEligible(ELIG, '').length, FU.filterEligible(ELIG.concat(ELIG, ELIG), 'sản phẩm').length], [[13], [13], 0, 20]);
  eq('tên mặc định', FU.DEFAULT_NAME, 'Black Friday');

  const isOpen = x => x.get('fls-editor').classList.contains('open');
  const formLines = x => x.get('fls-lines').children.filter(n => n.getAttribute('data-product-id') !== null);
  const lineIds = x => formLines(x).map(n => Number(n.getAttribute('data-product-id')));
  const results = x => x.get('fls-product-results').children;
  const resultBtn = (x, id) => results(x).filter(b => b.getAttribute('data-product-id') === String(id))[0];
  const search = (x, q) => { x.get('fls-product-q').value = q; x.get('fls-product-q').fire('input'); };
  const pick = (x, id) => resultBtn(x, id).click();
  const priceIn = (x, i) => findAll(formLines(x)[i], n => n.tagName === 'INPUT')[0];
  const pctOf = x => formLines(x).map(n => findAll(n, c => c.className === 'num fls-pct')[0].textContent);
  const remover = (x, i) => findAll(formLines(x)[i], n => n.className === 'rcp-remove')[0];
  const rowErr = (x, i) => findAll(formLines(x)[i], n => n.className === 'rcp-row-err').map(n => n.textContent);
  const typePrice = (x, i, v) => { const inp = priceIn(x, i); inp.value = v; inp.fire('input'); };
  const setVal = (x, id, v) => { x.get(id).value = v; x.get(id).fire('input'); };
  const START_IDS = ['fls-f-start', 'fls-f-start-h', 'fls-f-start-m'];
  const setStart = (x, v) => { const s = String(v); setVal(x, START_IDS[0], s.slice(0, 10)); setVal(x, START_IDS[1], s.slice(11, 13));
    setVal(x, START_IDS[2], s.slice(14, 16)); };
  const startVals = x => START_IDS.map(id => x.get(id).value);
  const startAttr = (x, name) => START_IDS.map(id => name === 'disabled' ? x.get(id).disabled : x.get(id).getAttribute(name));
  const fieldErr = (x, f) => x.get('fls-e-' + f).hidden ? null : x.get('fls-e-' + f).textContent;
  const allFieldErrs = x => ['name', 'starts_at', 'duration_min', 'items'].map(f => fieldErr(x, f));
  const writes = x => x.calls.filter(c => c.method === 'POST' || c.method === 'PUT');
  const send = async x => { x.get('fls-form').fire('submit'); await wait(); await wait(); };
  const INPUTS = ['fls-f-name', 'fls-f-start', 'fls-f-start-h', 'fls-f-start-m', 'fls-f-duration', 'fls-product-q', 'fls-editor-err', 'fls-editor-cancel'];
  const unfocus = x => INPUTS.forEach(id => { x.get(id)._focused = false; });
  const focused = x => INPUTS.filter(id => x.get(id)._focused);
  const genErr = x => x.get('fls-editor-err').style.display === 'block' ? x.get('fls-editor-err').textContent : null;
  const PREVIEW_TAIL = ', sau đó Flash Sale 60 phút, rồi lặp lại';

  for (const [who, me, hidden] of [['admin', adminMe(), false], ['staff', staffMe(), true]]) {
    const a2 = setupAdmin(me); await a2.login();
    eq(who + ': nút "Tạo chương trình" (data-perm flash:manage) ' + (hidden ? 'ẩn' : 'hiện'), a2.addHidden(), hidden);
  }
  const rs2 = setup();
  await rs2.api.load(1, STAFF); await wait();
  eq('staff: "Sửa" có, "Ngưng" không', rows(rs2).map(x => [!!editOf(x), !!stopOf(x)]), [[true, false], [true, false], [false, false], [false, false]]);
  rs2.get('fls-add').click(); await wait();
  eq('staff bấm Tạo (nút ẩn nhưng vẫn bị gọi): không mở form, không gọi API sản phẩm', [isOpen(rs2),
    rs2.calls.some(c => c.url.includes('eligible-products'))], [false, false]);
  editOf(rows(rs2)[1]).click(); await wait(); await wait();
  check('staff: Sửa mở form có dữ liệu', isOpen(rs2) && rs2.get('fls-f-name').value === 'Đang chạy mới');
  await send(rs2);
  eq('staff: lưu sửa -> PUT /2, toast', [writes(rs2).map(c => c.method + ' ' + c.url), rs2.toasts.at(-1)],
    [['PUT /api/admin/flash-sales/2'], 'Đã lưu, áp dụng từ 12:00']);

  let f = setup({ responder: api({ paged: true }) });
  const M = n => f.sandbox.money(n);
  await f.api.load(1, ADMIN); await wait();
  f.get('fls-q').value = 'Sale'; f.get('fls-status').value = 'scheduled'; f.get('fls-search-form').fire('submit'); await wait();
  f.get('fls-next').click(); await wait();
  const filtered = '/api/admin/flash-sales?page=2&limit=20&status=scheduled&q=Sale';
  eq('đang ở trang 2 có bộ lọc', lastUrl(f), filtered);
  f.get('fls-add').click(); f.get('fls-add').click(); await wait();
  eq('Tạo: mở form, tiêu đề, điền sẵn "Black Friday", ngày hôm nay theo giờ server, giờ / phút / thời lượng trống, focus ô tên, 1 GET sản phẩm Khuyến Mãi', [isOpen(f),
    f.get('fls-editor-title').textContent, f.get('fls-f-name').value, startVals(f), f.get('fls-f-duration').value,
    !!f.get('fls-f-name')._focused, f.calls.filter(c => c.url === '/api/admin/flash-sales/eligible-products').length, f.get('fls-form').hidden,
    f.get('fls-editor-loading').hidden, genErr(f)],
  [true, 'Tạo chương trình Flash Sale', 'Black Friday', ['2026-12-10', '', ''], '', true, 1, false, true, null]);
  eq('giờ bắt đầu: gợi ý, mở khoá 3 ô, min / max ô ngày theo giờ server, không có dòng "áp dụng từ"', [f.get('fls-h-start').textContent,
    startAttr(f, 'disabled'), f.get('fls-f-start').getAttribute('min'), f.get('fls-f-start').getAttribute('max'), f.get('fls-h-effective').hidden],
  ['Trong vòng 60 phút tới (giờ Việt Nam)', [false, false, false], '2026-12-10', '2026-12-10', true]);
  eq('ô ngày type=date (không có phần chọn giờ); ô giờ / phút là ô chữ 2 ký tự, bàn phím số, có nhãn', [/<input type="date" id="fls-f-start" /.test(html),
    html.includes('datetime-local'), START_IDS.slice(1).map(id => new RegExp('<input type="text" id="' + id + '" class="fls-start-num" inputmode="numeric" maxlength="2" ').test(html)),
    START_IDS.map(id => new RegExp('id="' + id + '"[^>]*aria-describedby="fls-h-start fls-e-starts_at"').test(html))],
  [true, false, [true, true], [true, true, true]]);
  check('chưa đủ giờ / thời lượng -> ẩn dòng xem trước', f.get('fls-h-preview').hidden);
  setVal(f, 'fls-f-start-h', 'a1b6x'); setVal(f, 'fls-f-start-m', '0-6:9');
  eq('ô giờ / phút: chỉ giữ chữ số, tối đa 2 số', [f.get('fls-f-start-h').value, f.get('fls-f-start-m').value], ['16', '06']);
  setVal(f, 'fls-f-duration', '30');
  eq('gõ 16:06 (24h) -> xem trước 16:06', f.get('fls-h-preview').textContent, 'Black Friday chạy 16:06–16:36' + PREVIEW_TAIL);
  setVal(f, 'fls-f-start-h', '9');
  check('giờ 1 số -> ẩn dòng xem trước', f.get('fls-h-preview').hidden);
  f.get('fls-f-start-m')._focused = false; f.doc.activeElement = f.get('fls-f-start-h');
  setVal(f, 'fls-f-start-h', '10');
  const jumped = !!f.get('fls-f-start-m')._focused;
  f.get('fls-f-start-m')._focused = false; f.doc.activeElement = f.get('fls-f-start-m');
  setVal(f, 'fls-f-start-h', '11');
  eq('gõ đủ 2 số giờ khi đang ở ô giờ -> nhảy sang ô phút; giá trị gán khi không ở ô giờ -> không nhảy', [jumped, !!f.get('fls-f-start-m')._focused], [true, false]);
  f.doc.activeElement = null;
  setVal(f, 'fls-f-duration', '');
  setStart(f, '2026-12-10T09:50'); setVal(f, 'fls-f-duration', '30');
  eq('dòng xem trước', [f.get('fls-h-preview').hidden, f.get('fls-h-preview').textContent], [false, 'Black Friday chạy 09:50–10:20' + PREVIEW_TAIL]);
  setVal(f, 'fls-f-name', XSS);
  eq('xem trước: tên XSS chỉ là chữ', [f.get('fls-h-preview').textContent, f.get('fls-h-preview').children.length], [XSS + ' chạy 09:50–10:20' + PREVIEW_TAIL, 0]);
  setVal(f, 'fls-f-duration', '61');
  check('thời lượng sai -> ẩn dòng xem trước', f.get('fls-h-preview').hidden);
  setVal(f, 'fls-f-duration', '30'); setVal(f, 'fls-f-name', 'Black Friday');

  eq('chưa gõ tìm -> gợi ý; chưa có dòng', [allText(f.get('fls-product-results')), allText(f.get('fls-lines'))],
    ['Gõ tên hoặc mã sản phẩm để tìm.', 'Chưa có sản phẩm nào trong chương trình.']);
  search(f, 'zzz');
  eq('không khớp', allText(f.get('fls-product-results')), 'Không có sản phẩm Khuyến Mãi phù hợp.');
  search(f, '13');
  eq('tìm theo mã: 1 kết quả, chữ = tên · giá Khuyến Mãi', results(f).map(b => b.textContent), ['Giày · ' + M(120000)]);
  pick(f, 13);
  eq('thêm dòng: 1 dòng, focus ô giá, nút kết quả khoá + "(đã thêm)"', [lineIds(f), !!priceIn(f, 0)._focused, resultBtn(f, 13).disabled,
    resultBtn(f, 13).textContent], [[13], true, true, 'Giày · ' + M(120000) + ' (đã thêm)']);
  resultBtn(f, 13).click();
  eq('chặn trùng: bấm lại vẫn 1 dòng', lineIds(f), [13]);
  search(f, 'shirt'); pick(f, 10);
  eq('tên XSS trong kết quả / dòng chỉ là chữ', [results(f)[0].children.length, findAll(formLines(f)[1], n => n.className === 'fls-product-name')[0].textContent],
    [0, 'Áo ' + XSS]);
  typePrice(f, 0, '100000');
  eq('"-X%" xem trực tiếp, làm tròn xuống (140000 -> 100000 = 28,57%)', pctOf(f), ['-28%', '—']);
  typePrice(f, 0, '140000'); typePrice(f, 1, 'abc');
  eq('giá không thấp hơn giá gốc / không phải số -> "—"', pctOf(f), ['—', '—']);
  typePrice(f, 0, '85.000');
  eq('giá có dấu chấm hàng nghìn', pctOf(f)[0], '-39%');

  setVal(f, 'fls-f-name', '   '); setStart(f, '2026-12-10T10:21'); setVal(f, 'fls-f-duration', '14');
  typePrice(f, 0, '140000'); typePrice(f, 1, '');
  unfocus(f);
  await send(f);
  eq('lỗi phía máy: không gửi, lỗi dưới từng ô + từng dòng, focus ô đầu tiên lỗi', [writes(f).length, allFieldErrs(f), rowErr(f, 0), rowErr(f, 1),
    focused(f), f.get('fls-f-name').getAttribute('aria-invalid'), startAttr(f, 'aria-invalid'), priceIn(f, 0).getAttribute('aria-invalid')],
  [0, ['Tên chương trình từ 1 đến 120 ký tự.', 'Giờ bắt đầu chỉ được trong vòng 60 phút tới.', 'Thời lượng phải là số phút nguyên từ 15 đến 60.', null],
    ['Giá flash phải thấp hơn giá gốc.'], ['Nhập giá flash là số nguyên dương.'], ['fls-f-name'], 'true', ['true', 'true', 'true'], 'true']);
  setVal(f, 'fls-f-name', 'x'.repeat(121));
  await send(f);
  eq('tên 121 ký tự -> lỗi tên', fieldErr(f, 'name'), 'Tên chương trình từ 1 đến 120 ký tự.');
  setVal(f, 'fls-f-name', 'Black Friday'); setVal(f, 'fls-f-duration', '30'); typePrice(f, 0, '100000'); typePrice(f, 1, '99000');
  const TWO = 'Giờ và phút phải gõ đủ 2 số, ví dụ 01:05.';
  for (const [d, h, m, text, focus] of [['', '', '', 'Vui lòng chọn ngày giờ.', 'fls-f-start'],
    ['', '09', '50', 'Vui lòng chọn ngày giờ.', 'fls-f-start'], ['2026-12-10', '', '', 'Vui lòng chọn ngày giờ.', 'fls-f-start-h'],
    ['2026-12-10', '09', '', 'Vui lòng chọn ngày giờ.', 'fls-f-start-m'], ['2026-12-10', '9', '50', TWO, 'fls-f-start-h'],
    ['2026-12-10', '09', '5', TWO, 'fls-f-start-m'], ['2026-12-10', '24', '00', 'Thời gian không hợp lệ.', 'fls-f-start-h'],
    ['2026-12-10', '09', '60', 'Thời gian không hợp lệ.', 'fls-f-start-m'], ['2026-02-30', '10', '00', 'Thời gian không hợp lệ.', 'fls-f-start-h'],
    ['2026-12-10', '09', '20', 'Giờ bắt đầu phải sau thời điểm hiện tại.', 'fls-f-start-h'],
    ['2026-12-10', '08', '00', 'Giờ bắt đầu phải sau thời điểm hiện tại.', 'fls-f-start-h'],
    ['2026-12-10', '10', '21', 'Giờ bắt đầu chỉ được trong vòng 60 phút tới.', 'fls-f-start-h']]) {
    setVal(f, 'fls-f-start', d); setVal(f, 'fls-f-start-h', h); setVal(f, 'fls-f-start-m', m); unfocus(f);
    await send(f);
    eq('giờ bắt đầu ngày "' + d + '" giờ "' + h + '" phút "' + m + '" -> lỗi dưới ô giờ, focus ' + focus + ', không gửi',
      [allFieldErrs(f), focused(f), writes(f).length], [[null, text, null, null], [focus], 0]);
  }
  for (const v of ['15.5', 'abc', '', '0', '90']) {
    setStart(f, '2026-12-10T09:50'); setVal(f, 'fls-f-duration', v); unfocus(f);
    await send(f);
    eq('thời lượng "' + v + '" -> lỗi dưới ô thời lượng, focus', [allFieldErrs(f), focused(f), writes(f).length],
      [[null, null, 'Thời lượng phải là số phút nguyên từ 15 đến 60.', null], ['fls-f-duration'], 0]);
  }
  setVal(f, 'fls-f-duration', '30');

  let releaseCreate;
  f.respond(api({ paged: true, create: o => new Promise(res => { releaseCreate = () => res(resp(201, { status: 'ok',
    flash_sale: { ...SCHED, name: JSON.parse(o.body).name }, server_now: NOW })); }) }));
  f.get('fls-add')._focused = false;
  f.get('fls-form').fire('submit'); f.get('fls-form').fire('submit'); await wait();
  eq('chống bấm 2 lần: 1 POST, body đúng hợp đồng (giờ VN "YYYY-MM-DDTHH:mm")', [writes(f).length, writes(f)[0].method, writes(f)[0].url, writes(f)[0].body],
    [1, 'POST', '/api/admin/flash-sales', { name: 'Black Friday', starts_at: '2026-12-10T09:50', duration_min: 30,
      items: [{ product_id: 13, flash_price: 100000 }, { product_id: 10, flash_price: 99000 }] }]);
  check('body không có ends_at', !('ends_at' in writes(f)[0].body));
  eq('đang gửi: nút Lưu khoá "Đang lưu…", Hủy khoá, ô nhập + nút xoá dòng khoá', [f.get('fls-editor-save').disabled, f.get('fls-editor-save').textContent,
    f.get('fls-editor-cancel').disabled, f.get('fls-f-name').disabled, startAttr(f, 'disabled'), f.get('fls-f-duration').disabled,
    f.get('fls-product-q').disabled, priceIn(f, 0).disabled, remover(f, 0).disabled], [true, 'Đang lưu…', true, true, [true, true, true], true, true, true, true]);
  f.get('fls-editor').fire('keydown', { key: 'Escape' }); f.get('fls-editor-cancel').click();
  f.get('fls-editor').fire('click', { target: f.get('fls-editor') });
  remover(f, 0).click();
  eq('đang gửi: Esc / Hủy / bấm nền không đóng, không xoá dòng', [isOpen(f), lineIds(f)], [true, [13, 10]]);
  releaseCreate(); await wait(); await wait();
  eq('tạo xong: đóng form, toast có tên, tải lại GIỮ trang + bộ lọc, focus về nút Tạo', [isOpen(f), f.toasts.at(-1), lastUrl(f), !!f.get('fls-add')._focused],
    [false, 'Đã tạo chương trình "Black Friday"', filtered, true]);

  f.respond(api({ paged: true }));
  f.get('fls-add').click(); await wait();
  eq('mở lại form Tạo: sạch (tên mặc định, ngày hôm nay, giờ / phút trống, không dòng, không lỗi)', [f.get('fls-f-name').value, startVals(f), lineIds(f),
    allFieldErrs(f), genErr(f)], ['Black Friday', ['2026-12-10', '', ''], [], [null, null, null, null], null]);
  search(f, 'sản phẩm');
  eq('tìm theo tên: 11 kết quả', results(f).length, 11);
  [20, 21, 22, 23, 24, 25, 26, 27, 28].forEach(id => pick(f, id));
  search(f, '13'); pick(f, 13);
  search(f, 'sản phẩm');
  eq('đủ 10 dòng: hiện câu giới hạn, mọi nút kết quả khoá', [lineIds(f).length, f.get('fls-h-limit').hidden, f.get('fls-h-limit').textContent,
    results(f).every(b => b.disabled)], [10, false, 'Đã đủ 10 sản phẩm — xoá bớt dòng để thêm sản phẩm khác.', true]);
  resultBtn(f, 29).click();
  eq('bấm nút khoá vẫn không thêm dòng thứ 11', lineIds(f).length, 10);
  f.get('fls-product-q')._focused = false;
  remover(f, 0).click();
  eq('xoá dòng: còn 9, ẩn câu giới hạn, mở khoá nút, focus ô tìm', [lineIds(f), f.get('fls-h-limit').hidden, resultBtn(f, 20).disabled,
    !!f.get('fls-product-q')._focused], [[21, 22, 23, 24, 25, 26, 27, 28, 13], true, false, true]);
  eq('aria-label nút xoá / ô giá có tên', [remover(f, 8).getAttribute('aria-label'), priceIn(f, 8).getAttribute('aria-label')],
    ['Xoá Giày khỏi chương trình', 'Giá flash của Giày']);
  f.get('fls-add')._focused = false;
  f.get('fls-editor').fire('keydown', { key: 'Escape' });
  eq('Esc đóng form, không gửi, trả focus về nút Tạo', [isOpen(f), writes(f).length, !!f.get('fls-add')._focused], [false, 1, true]);
  f.get('fls-add').click(); await wait();
  unfocus(f);
  setStart(f, '2026-12-10T09:50'); setVal(f, 'fls-f-duration', '30');
  await send(f);
  eq('không có dòng nào -> lỗi sản phẩm, focus ô tìm', [allFieldErrs(f), focused(f), writes(f).length],
    [[null, null, null, 'Chọn ít nhất 1 sản phẩm Khuyến Mãi.'], ['fls-product-q'], 1]);
  search(f, '13'); pick(f, 13);
  eq('thêm dòng -> xoá lỗi sản phẩm', fieldErr(f, 'items'), null);
  typePrice(f, 0, '100000');

  for (const [code, field, text, focus] of [
    ['FLASH_SALE_START_TOO_FAR', 'starts_at', 'Giờ bắt đầu chỉ được trong vòng 60 phút tới.', 'fls-f-start-h'],
    ['FLASH_SALE_START_NOT_WHOLE_MINUTE', 'starts_at', 'Giờ bắt đầu phải tròn phút.', 'fls-f-start-h'],
    ['FLASH_SALE_START_NOT_FUTURE', 'starts_at', 'Giờ bắt đầu phải sau thời điểm hiện tại.', 'fls-f-start-h'],
    ['FLASH_SALE_INVALID_TIME', 'starts_at', 'Thời gian không hợp lệ.', 'fls-f-start-h'],
    ['FLASH_SALE_INVALID_NAME', 'name', 'Tên chương trình từ 1 đến 120 ký tự.', 'fls-f-name'],
    ['FLASH_SALE_INVALID_DURATION', 'duration_min', 'Thời lượng phải là số phút nguyên từ 15 đến 60.', 'fls-f-duration'],
    ['FLASH_SALE_INVALID_ITEMS', 'items', 'Chương trình Flash Sale phải có từ 1 đến 10 sản phẩm.', 'fls-product-q'],
    ['MA_LA', 'duration_min', 'Thời lượng phải là số phút nguyên từ 15 đến 60.', 'fls-f-duration']]) {
    f.respond(api({ paged: true, create: () => resp(400, { status: 'error', code, field, message: 'câu server ' + code }) }));
    unfocus(f);
    const before = f.calls.length;
    await send(f);
    eq('400 ' + code + ' -> lỗi dưới ô ' + field + ', focus, form mở, mở khoá Lưu, không tải lại', [isOpen(f), allFieldErrs(f).filter(Boolean), focused(f),
      f.get('fls-editor-save').disabled, f.get('fls-editor-save').textContent, genErr(f), f.calls.slice(before).map(c => c.method)],
    [true, [text], [focus], false, 'Lưu', null, ['POST']]);
  }
  check('không hiện nguyên câu server', !allText(f.get('fls-editor')).includes('câu server'));

  search(f, 'shirt'); pick(f, 10); typePrice(f, 1, '99000');
  f.respond(api({ paged: true, create: () => resp(400, { status: 'error', code: 'FLASH_SALE_INVALID_ITEMS', field: 'items', message: 'x',
    items: [{ index: 1, product_id: 10, code: 'FLASH_PRICE_NOT_BELOW_PRICE' }, { index: 0, product_id: 13, code: 'FLASH_PRODUCT_NOT_ON_SALE' },
      { index: 7, product_id: 99, code: 'FLASH_PRODUCT_NOT_FOUND' }] }) }));
  unfocus(f); priceIn(f, 1)._focused = false;
  await send(f);
  eq('lỗi theo dòng từ server: đúng dòng theo index, dòng rời Khuyến Mãi bị đánh dấu + khoá ô giá, focus ô giá còn sửa được', [rowErr(f, 0), rowErr(f, 1),
    findAll(formLines(f)[0], n => n.className === 'pill fls-inactive')[0].textContent, formLines(f)[0].className, priceIn(f, 0).disabled, !!priceIn(f, 1)._focused,
    fieldErr(f, 'items')],
  [['Sản phẩm không còn trong mục Khuyến Mãi hoặc đã ngừng bán — xoá dòng này để lưu', 'Sản phẩm không còn trong mục Khuyến Mãi.'],
    ['Giá flash phải thấp hơn giá gốc.'], 'Rời Khuyến Mãi', 'rcp-row-bad', true, true, null]);
  typePrice(f, 1, '98000');
  f.respond(api({ paged: true }));
  remover(f, 0)._focused = false;
  const sentBefore = writes(f).length;
  await send(f);
  eq('còn dòng không đủ điều kiện -> chặn lưu, báo ở ô sản phẩm, focus nút xoá dòng đó', [writes(f).length - sentBefore, fieldErr(f, 'items'), !!remover(f, 0)._focused],
    [0, 'Xoá các dòng sản phẩm không còn đủ điều kiện để lưu.', true]);
  remover(f, 0).click();
  for (const [items, expected] of [[[{ index: 0, code: 'MA_LA' }], [['Dòng này không hợp lệ.'], null]],
    [[{ index: 5, code: 'FLASH_PRODUCT_INACTIVE' }, { index: 'x' }], [[], 'Chương trình Flash Sale phải có từ 1 đến 10 sản phẩm.']]]) {
    f.respond(api({ paged: true, create: () => resp(400, { status: 'error', code: 'FLASH_SALE_INVALID_ITEMS', field: 'items', items }) }));
    await send(f);
    eq('lỗi dòng mã lạ / index sai -> ' + JSON.stringify(expected), [rowErr(f, 0), fieldErr(f, 'items')], expected);
  }

  const conflict = { id: 2, name: 'Đang chạy ' + XSS, starts_at: '2026-12-01T02:00:00.000Z', duration_min: 45, status: 'active', stopped_at: null };
  for (const [c, text] of [[conflict, 'Đang có chương trình "Đang chạy ' + XSS + '" (Đang chạy). Hãy ngưng chương trình đó trước khi tạo mới.'],
    [{ ...conflict, status: 'stopping' }, 'Đang có chương trình "Đang chạy ' + XSS + '" (Chờ ngưng). Hãy ngưng chương trình đó trước khi tạo mới.'],
    [null, 'Đang có chương trình chưa ngưng. Hãy ngưng chương trình đó trước khi tạo mới.']]) {
    f.respond(api({ paged: true, create: () => resp(409, { status: 'error', code: 'FLASH_SALE_ACTIVE_EXISTS', message: 'câu server', conflict: c }) }));
    unfocus(f);
    await send(f);
    eq('409 ACTIVE_EXISTS (' + (c ? c.status : 'không có conflict') + ') -> báo chung có tên + trạng thái, focus khung lỗi, form mở', [genErr(f), focused(f),
      isOpen(f), allFieldErrs(f), f.get('fls-editor-err').children.length], [text, ['fls-editor-err'], true, [null, null, null, null], 0]);
  }
  f.respond(api({ paged: true, create: () => resp(409, { status: 'error', code: 'FLASH_SALE_ACTIVE_EXISTS', message: 'câu server', conflict }) }));
  await send(f);
  f.i18n.current = 'en'; f.doc.fire('langchange');
  eq('đổi EN khi form mở: tiêu đề, gợi ý, nút, lỗi chung, xem trước', [f.get('fls-editor-title').textContent, f.get('fls-h-start').textContent,
    f.get('fls-editor-save').textContent, genErr(f), f.get('fls-h-preview').textContent],
  ['Create flash sale program', 'Within the next 60 minutes (Vietnam time)', 'Save',
    'Program "Đang chạy ' + XSS + '" is still open (Active). Stop that program before creating a new one.',
    'Black Friday runs 09:50–10:20, then the default Flash Sale for 60 minutes, and repeats']);
  for (const [status, body, text] of [[503, { code: 'FLASH_SALE_BUSY', message: 'câu server' }, 'The system is busy, please try again.'],
    [403, { code: 'FORBIDDEN', message: 'câu server' }, 'Your account is not allowed to do this.'],
    [400, { code: 'X', message: 'câu server' }, 'Some data is invalid. Please check again.'],
    [500, { message: 'câu server' }, 'Could not save. Please try again.']]) {
    f.respond(api({ paged: true, create: () => resp(status, body) }));
    await send(f);
    eq('EN ' + status + ' -> câu theo mã, không có câu server', [genErr(f), allText(f.get('fls-editor')).includes('câu server')], [text, false]);
  }
  f.respond(api({ paged: true, create: () => resp(400, { status: 'error', code: 'FLASH_SALE_START_TOO_FAR', field: 'starts_at', message: 'câu server' }) }));
  await send(f);
  eq('EN lỗi ô', fieldErr(f, 'starts_at'), 'Start time must be within the next 60 minutes.');
  f.i18n.current = 'vi'; f.doc.fire('langchange');
  for (const [status, body, text] of [[503, { code: 'FLASH_SALE_BUSY' }, 'Hệ thống đang bận, vui lòng thử lại.'],
    [403, { code: 'FORBIDDEN' }, 'Tài khoản không có quyền thực hiện thao tác này.'],
    [404, { code: 'FLASH_SALE_NOT_FOUND' }, 'Chương trình Flash Sale không còn tồn tại.'],
    [500, { message: 'câu server' }, 'Không lưu được. Vui lòng thử lại.']]) {
    f.respond(api({ paged: true, create: () => resp(status, body) }));
    unfocus(f);
    await send(f);
    eq(status + ' -> báo chung theo mã, focus khung lỗi, mở khoá Lưu', [genErr(f), focused(f), f.get('fls-editor-save').disabled, isOpen(f)],
      [text, ['fls-editor-err'], false, true]);
  }
  f.respond(api({ paged: true, create: () => Promise.reject(new Error('mạng')) }));
  await send(f);
  eq('lỗi mạng -> "Không lưu được", form mở', [genErr(f), isOpen(f), f.get('fls-editor-save').disabled], ['Không lưu được. Vui lòng thử lại.', true, false]);
  f.respond(api({ paged: true }));
  stopOf(rows(f)[0]).click(); await wait();
  check('form đang mở: bấm Ngưng không mở modal khác', !f.get('fls-confirm').classList.contains('open'));
  f.api.reset();
  eq('reset (rời phiên) khi form mở: đóng form', isOpen(f), false);

  const RealDate = Date, TZ0 = process.env.TZ;
  for (const [label, tz, skew] of [['máy giờ New York, đồng hồ nhanh 3 giờ', 'America/New_York', 3 * 3600000],
    ['máy giờ UTC, đồng hồ chậm 5 giờ', 'UTC', -5 * 3600000], ['máy giờ Tokyo, đồng hồ chậm 50 phút', 'Asia/Tokyo', -50 * 60000]]) {
    process.env.TZ = tz;
    class SkewDate extends RealDate { static now() { return RealDate.now() + skew; } }
    const z = setup({ globals: { Date: SkewDate } });
    await z.api.load(1, ADMIN); await wait();
    z.get('fls-add').click(); await wait();
    eq(label + ': ngày điền sẵn + min / max ô ngày theo giờ server', [z.get('fls-f-start').value, z.get('fls-f-start').getAttribute('min'),
      z.get('fls-f-start').getAttribute('max')], ['2026-12-10', '2026-12-10', '2026-12-10']);
    setVal(z, 'fls-f-duration', '30'); search(z, '13'); pick(z, 13); typePrice(z, 0, '100000');
    for (const [v, text] of [['2026-12-10T09:20', 'Giờ bắt đầu phải sau thời điểm hiện tại.'], ['2026-12-10T10:21', 'Giờ bắt đầu chỉ được trong vòng 60 phút tới.']]) {
      setStart(z, v);
      await send(z);
      eq(label + ': "' + v + '" bị chặn theo giờ server', [fieldErr(z, 'starts_at'), writes(z).length], [text, 0]);
    }
    setStart(z, '2026-12-10T10:20');
    eq(label + ': xem trước theo giờ VN', z.get('fls-h-preview').textContent, 'Black Friday chạy 10:20–10:50' + PREVIEW_TAIL);
    await send(z);
    eq(label + ': mép trên (now + 60 phút) được gửi, giờ VN nguyên văn', writes(z).map(c => c.body.starts_at), ['2026-12-10T10:20']);
  }
  if (TZ0 === undefined) delete process.env.TZ; else process.env.TZ = TZ0;

  let releaseEdit;
  const SCHED_FUT = { ...SCHED, starts_at: '2026-12-10T02:40:00.000Z',
    pending_version: { ...VA1, valid_from: '2026-12-10T02:40:00.000Z', effective_from: '2026-12-10T02:40:00.000Z' } };
  const e = setup({ responder: api({ detail: id => id === 1 ? new Promise(res => { releaseEdit = () => res(resp(200, { status: 'ok',
    flash_sale: SCHED_FUT, server_now: '2026-12-10T02:30:00.000Z' })); }) : resp(200, { status: 'ok', flash_sale: DETAILS[id], server_now: NOW }) }) });
  await e.api.load(1, ADMIN); await wait();
  let editBtn = editOf(rows(e)[0]);
  editBtn.click(); editBtn.click(); await wait();
  eq('Sửa: mở ngay ở trạng thái đang tải, tiêu đề có tên, form ẩn, Lưu khoá, focus Hủy, 1 GET chi tiết + 1 GET sản phẩm', [isOpen(e),
    e.get('fls-editor-title').textContent, e.get('fls-editor-title').children.length, e.get('fls-editor-loading').hidden, e.get('fls-form').hidden,
    e.get('fls-editor-save').disabled, !!e.get('fls-editor-cancel')._focused, e.calls.filter(c => c.url === '/api/admin/flash-sales/1').length,
    e.calls.filter(c => c.url.endsWith('eligible-products')).length],
  [true, 'Sửa chương trình: Sale ' + XSS, 0, false, true, true, true, 1, 1]);
  await send(e);
  eq('đang tải: bấm Lưu không gửi', writes(e).length, 0);
  releaseEdit(); await wait();
  eq('chưa chạy: hiện bản 1, giờ bắt đầu sửa được (giờ VN), không có dòng "áp dụng từ"', [e.get('fls-f-name').value, startVals(e),
    startAttr(e, 'disabled'), e.get('fls-h-start').textContent, e.get('fls-f-duration').value, lineIds(e), formLines(e).map((n, i) => priceIn(e, i).value),
    e.get('fls-h-effective').hidden, e.get('fls-form').hidden, !!e.get('fls-f-name')._focused],
  ['Sale ' + XSS, ['2026-12-10', '09', '40'], [false, false, false], 'Trong vòng 60 phút tới (giờ Việt Nam)', '30', [10, 13], ['99000', '70000'], true, false, true]);
  eq('mở Sửa sau 10 phút: min / max ô ngày theo giờ server của lần tải chi tiết', [e.get('fls-f-start').getAttribute('min'), e.get('fls-f-start').getAttribute('max')],
    ['2026-12-10', '2026-12-10']);
  eq('xem trước khi sửa chương trình chưa chạy', e.get('fls-h-preview').textContent, 'Sale ' + XSS + ' chạy 09:40–10:10' + PREVIEW_TAIL);
  await send(e);
  eq('PUT chưa chạy: có starts_at', [writes(e).map(c => c.method + ' ' + c.url), writes(e)[0].body], [['PUT /api/admin/flash-sales/1'],
    { name: 'Sale ' + XSS, starts_at: '2026-12-10T09:40', duration_min: 30, items: [{ product_id: 10, flash_price: 99000 }, { product_id: 13, flash_price: 70000 }] }]);
  eq('sửa tại chỗ trước giờ bắt đầu -> toast "Đã lưu", tải lại', [e.toasts.at(-1), lastUrl(e), isOpen(e), !!editBtn._focused],
    ['Đã lưu', '/api/admin/flash-sales?page=1&limit=20&status=all', false, true]);

  editBtn = editOf(rows(e)[1]);
  editBtn.click(); await wait(); await wait();
  eq('đang chạy + có bản chờ: form hiện BẢN CHỜ (mới nhất)', [e.get('fls-editor-title').textContent, e.get('fls-f-name').value, e.get('fls-f-duration').value,
    lineIds(e), formLines(e).map((n, i) => priceIn(e, i).value)], ['Sửa chương trình: Đang chạy', 'Đang chạy mới', '30', [10, 13], ['85000', '70000']]);
  eq('đã chạy: khoá giờ bắt đầu + câu giải thích, bỏ min / max, "áp dụng từ vòng kế tiếp" theo dữ liệu server', [startAttr(e, 'disabled'),
    startVals(e), e.get('fls-h-start').textContent, e.get('fls-f-start').getAttribute('min'), e.get('fls-h-effective').hidden,
    e.get('fls-h-effective').textContent], [[true, true, true], ['2026-12-01', '09', '00'], 'Không đổi được giờ bắt đầu sau khi chương trình đã chạy', null, false,
    'Thay đổi sẽ áp dụng từ vòng kế tiếp lúc 12:00']);
  eq('xem trước khi đã chạy: tính từ giờ áp dụng', e.get('fls-h-preview').textContent, 'Đang chạy mới chạy 12:00–12:30' + PREVIEW_TAIL);
  setVal(e, 'fls-f-start', 'rác');
  e.i18n.current = 'en'; e.doc.fire('langchange');
  eq('đổi EN khi sửa: tiêu đề, câu khoá, áp dụng từ, xem trước', [e.get('fls-editor-title').textContent, e.get('fls-h-start').textContent,
    e.get('fls-h-effective').textContent, e.get('fls-h-preview').textContent], ['Edit flash sale program: Đang chạy',
    'The start time cannot be changed after the program has run', 'Changes will apply from the next round at 12:00',
    'Đang chạy mới runs 12:00–12:30, then the default Flash Sale for 60 minutes, and repeats']);
  e.i18n.current = 'vi'; e.doc.fire('langchange');
  await send(e);
  eq('PUT đã chạy: KHÔNG gửi starts_at (ô khoá dù có giá trị rác)', [writes(e).at(-1).url, writes(e).at(-1).body, 'starts_at' in writes(e).at(-1).body],
    ['/api/admin/flash-sales/2', { name: 'Đang chạy mới', duration_min: 30, items: [{ product_id: 10, flash_price: 85000 }, { product_id: 13, flash_price: 70000 }] }, false]);
  eq('toast "Đã lưu, áp dụng từ HH:mm" theo effective_from server trả về', e.toasts.at(-1), 'Đã lưu, áp dụng từ 12:00');

  e.respond(api({ detail: () => resp(200, { status: 'ok', flash_sale: { ...ACTIVE, pending_version: null, versions: [V1] }, server_now: NOW }),
    update: () => resp(200, { status: 'ok', flash_sale: { ...ACTIVE, pending_version: null }, server_now: NOW, effective_from: '2026-12-10T05:30:00.000Z' }) }));
  editBtn = editOf(rows(e)[1]);
  editBtn.click(); await wait(); await wait();
  eq('đang chạy, không bản chờ: hiện bản hiện hành; áp dụng từ vòng kế tiếp (next_round_starts[0])', [e.get('fls-f-name').value, e.get('fls-f-duration').value,
    lineIds(e), e.get('fls-h-effective').textContent], ['Đang chạy', '45', [10, 11, 12], 'Thay đổi sẽ áp dụng từ vòng kế tiếp lúc 10:45']);
  eq('dòng không còn đủ điều kiện: đỏ + nhãn + câu + khoá ô giá', [1, 2].map(i => [formLines(e)[i].className,
    findAll(formLines(e)[i], n => n.className === 'pill fls-inactive')[0].textContent, rowErr(e, i), priceIn(e, i).disabled]),
  [['rcp-row-bad', 'Rời Khuyến Mãi', ['Sản phẩm không còn trong mục Khuyến Mãi hoặc đã ngừng bán — xoá dòng này để lưu'], true],
    ['rcp-row-bad', 'Ngừng bán', ['Sản phẩm không còn trong mục Khuyến Mãi hoặc đã ngừng bán — xoá dòng này để lưu'], true]]);
  remover(e, 1)._focused = false;
  await send(e);
  eq('chặn lưu tới khi xoá dòng: không PUT, lỗi sản phẩm, focus nút xoá dòng đầu tiên không đủ điều kiện', [writes(e).length, fieldErr(e, 'items'),
    !!remover(e, 1)._focused], [2, 'Xoá các dòng sản phẩm không còn đủ điều kiện để lưu.', true]);
  remover(e, 1).click();
  await send(e);
  eq('còn 1 dòng không đủ điều kiện -> vẫn chặn', [writes(e).length, lineIds(e)], [2, [10, 12]]);
  remover(e, 1).click();
  await send(e);
  eq('xoá hết dòng không đủ điều kiện -> PUT chỉ dòng còn lại, không starts_at; toast theo effective_from server trả về (không tự tính)', [writes(e).at(-1).body, e.toasts.at(-1)],
    [{ name: 'Đang chạy', duration_min: 45, items: [{ product_id: 10, flash_price: 99000 }] }, 'Đã lưu, áp dụng từ 12:30']);

  e.respond(api({ update: () => resp(400, { status: 'error', code: 'FLASH_SALE_START_LOCKED', field: 'starts_at', message: 'câu server' }) }));
  editBtn = editOf(rows(e)[0]);
  editBtn.click(); await wait(); await wait();
  setStart(e, '2026-12-10T09:50');
  await send(e);
  eq('400 START_LOCKED (vừa chạy ở chỗ khác) -> lỗi dưới ô giờ, khoá ô giờ', [fieldErr(e, 'starts_at'), startAttr(e, 'disabled'), e.get('fls-h-start').textContent],
    ['Chương trình đã chạy nên không đổi được giờ bắt đầu.', [true, true, true], 'Không đổi được giờ bắt đầu sau khi chương trình đã chạy']);
  e.respond(api({ update: () => resp(200, { status: 'ok', flash_sale: SCHED, server_now: NOW, effective_from: NOW }) }));
  await send(e);
  check('lần gửi sau khi bị khoá: không gửi starts_at', !('starts_at' in writes(e).at(-1).body));

  e.respond(api({ update: () => resp(409, { status: 'error', code: 'FLASH_SALE_STOPPED', message: 'câu server' }) }));
  editOf(rows(e)[1]).click(); await wait(); await wait();
  before = e.calls.length;
  await send(e);
  eq('409 FLASH_SALE_STOPPED khi sửa -> đóng form, toast, tải lại', [isOpen(e), e.toasts.at(-1), e.calls.slice(before).map(c => c.method)],
    [false, 'Chương trình đã ngưng hoặc đang chờ ngưng.', ['PUT', 'GET']]);
  e.respond(api({ update: () => resp(404, { status: 'error', code: 'FLASH_SALE_NOT_FOUND', message: 'câu server' }) }));
  editOf(rows(e)[1]).click(); await wait(); await wait();
  await send(e);
  eq('404 khi lưu sửa -> báo chung, form mở', [genErr(e), isOpen(e)], ['Chương trình Flash Sale không còn tồn tại.', true]);
  e.get('fls-editor-cancel').click();

  for (const [label, detail, text] of [
    ['404', () => resp(404, { code: 'FLASH_SALE_NOT_FOUND', message: 'câu server' }), 'Chương trình Flash Sale không còn tồn tại.'],
    ['403', () => resp(403, { code: 'FORBIDDEN' }), 'Tài khoản không có quyền thực hiện thao tác này.'],
    ['500', () => resp(500, { message: 'câu server' }), 'Không tải được dữ liệu. Vui lòng thử lại.'],
    ['đã ngưng ở chỗ khác', () => resp(200, { status: 'ok', flash_sale: { ...ACTIVE, status: 'stopping' }, server_now: NOW }), 'Chương trình đã ngưng hoặc đang chờ ngưng.'],
    ['lỗi mạng', () => Promise.reject(new Error('mạng')), 'Không tải được dữ liệu. Vui lòng thử lại.']]) {
    e.respond(api({ detail }));
    editBtn = editOf(rows(e)[1]);
    editBtn.click(); await wait(); await wait();
    eq('tải chi tiết để sửa lỗi ' + label + ' -> báo trong form, ẩn ô nhập, Lưu khoá, focus Hủy', [isOpen(e), genErr(e), e.get('fls-form').hidden,
      e.get('fls-editor-save').disabled, !!e.get('fls-editor-cancel')._focused], [true, text, true, true, true]);
    before = e.calls.length;
    await send(e);
    eq('lỗi ' + label + ': bấm Lưu không gửi', e.calls.length, before);
    editBtn._focused = false;
    e.get('fls-editor').fire('click', { target: e.get('fls-editor') });
    eq('bấm nền đóng form, trả focus về nút Sửa', [isOpen(e), !!editBtn._focused], [false, true]);
  }
})();
