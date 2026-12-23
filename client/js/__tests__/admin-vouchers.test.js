const fs = require('fs');
const path = require('path');
const { check, eq, note } = require('./helpers/assert');
const { load, wait } = require('./helpers/sandbox');
const { makeDoc, El } = require('./helpers/dom');
const { adminMe, staffMe } = require('./helpers/me');

const ROOT = path.join(__dirname, '..', '..');
const read = rel => {
  const file = path.join(ROOT, rel);
  if (!fs.existsSync(file)) throw new Error('KHÔNG đọc được ' + rel + ' — test phải FAIL, không skip');
  return fs.readFileSync(file, 'utf8');
};
const html = read('admin.html'), src = read('js/admin-vouchers.js'), css = read('css/admin-vouchers.css'), adminJs = read('js/admin.js');
console.log('admin-vouchers.js');

const XSS = '<script>alert(1)</script>';
const resp = (status, body) => ({ ok: status >= 200 && status < 300, status, json: async () => body });
const base = over => Object.assign({ max_discount: null, min_subtotal: 0, audience: 'all', min_items: null, max_items: null, usage_limit: null,
  per_customer_limit: null, is_default: false, is_active: true, created_by: null, created_at: '2026-12-12T01:00:00.000Z', updated_at: null,
  used_count: 0, created_by_name: null }, over);
const D1 = base({ id: 1, code: 'GIAMGIALANDAU', label: 'Ưu đãi khách hàng mới', percent_off: 15, audience: 'new', is_default: true, used_count: 4 });
const D2 = base({ id: 2, code: 'GIAMGIA5', label: 'Giảm 5% tổng đơn', percent_off: 5, audience: 'returning', max_items: 5, is_default: true, used_count: 3 });
const D3 = base({ id: 3, code: 'GIAMGIA10', label: 'Giảm 10% tổng đơn', percent_off: 10, audience: 'returning', min_items: 6, is_default: true,
  is_active: false });
const FULL = base({ id: 20, code: 'FULL20', label: 'Mô tả ' + XSS, percent_off: 20, max_discount: 200000, min_subtotal: 500000, audience: 'all',
  min_items: 1, max_items: 5, usage_limit: 100, per_customer_limit: 2, used_count: 7, created_by: 5, created_by_name: 'NV ' + XSS });
const ALL = [D1, D2, D3, FULL];
const listBody = (list, extra) => Object.assign({ status: 'ok', page: 1, limit: 20, total: list.length, totalPages: list.length ? 1 : 0, vouchers: list }, extra || {});
const ADMIN = adminMe().permissions, STAFF = staffMe().permissions;

function setup(opts) {
  opts = opts || {};
  const doc = makeDoc(); doc.body.classList.add('adm-authed');
  const i18n = load('i18n.js').win.__i18n; i18n.current = opts.lang || 'vi';
  const calls = [], toasts = [], native = [];
  let responder = opts.responder || (() => resp(200, listBody(ALL)));
  const r = load('admin-vouchers.js', { doc, deps: ['utils-format.js', 'utils-i18n.js'],
    globals: { confirm: (...x) => { native.push(['confirm', x]); return true; }, alert: (...x) => { native.push(['alert', x]); } },
    window: { __i18n: i18n, ProfileToast: msg => toasts.push(msg),
      confirm: (...x) => { native.push(['confirm', x]); return true; }, alert: (...x) => { native.push(['alert', x]); },
      AuthHelper: { apiFetch: (url, o) => { calls.push({ url, method: (o && o.method) || 'GET', body: o && o.body ? JSON.parse(o.body) : null });
        return Promise.resolve(responder(url, o)); } } } });
  doc.fire('DOMContentLoaded');
  const get = id => doc.getElementById(id);
  return { ...r, doc, get, i18n, calls, toasts, native, api: r.win.BreezeAdminVouchers, util: r.win.BreezeAdminVouchers.util,
    respond: fn => { responder = fn; } };
}
const walk = (n, fn) => { fn(n); (n.children || []).forEach(c => walk(c, fn)); };
const allText = n => (n.textContent || '') + (n.children || []).map(allText).join('');
const findAll = (root, pred) => { const out = []; walk(root, n => { if (pred(n)) out.push(n); }); return out; };
const rows = r => r.get('vch-body').children.filter(row => row.getAttribute('data-voucher-id') !== null);
const rowOf = (r, id) => rows(r).find(x => x.getAttribute('data-voucher-id') === String(id));
const buttons = row => findAll(row, n => n.tagName === 'BUTTON');
const btnTexts = row => buttons(row).map(b => b.textContent);
const btn = (row, text) => buttons(row).find(b => b.textContent === text);
const lines = td => td.children.length ? td.children.map(c => c.textContent) : [td.textContent];
const cells = row => ({ discount: lines(row.children[2]), conditions: lines(row.children[3]), usage: lines(row.children[4]) });
const lastCall = r => r.calls[r.calls.length - 1];

(async function () {
  const ids = [...src.matchAll(/\$\('([^']+)'\)/g)].map(m => m[1]);
  eq('mọi id script dùng có trong admin.html', [...new Set(ids)].filter(id => !html.includes('id="' + id + '"')), []);
  check('nút nav Mã giảm giá đứng đầu nhóm Giảm giá: data-perm voucher:read, aria-controls, icon fa-ticket, chữ qua data-i18n',
    /data-i18n="adm\.navGroupDiscounts">Giảm giá<\/p>\s*<button type="button" class="adm-nav-item" data-nav="vouchers" data-perm="voucher:read" aria-controls="view-vouchers">\s*<i class="fa fa-ticket" aria-hidden="true"><\/i> <span data-i18n="admVch.title">Mã giảm giá<\/span>/.test(html));
  check('bảng 7 cột đúng thứ tự', /data-i18n="admVch.thCode">Mã<\/th><th scope="col" data-i18n="admVch.thLabel">Mô tả<\/th>\s*<th scope="col" data-i18n="admVch.thDiscount">Giảm<\/th><th scope="col" data-i18n="admVch.thConditions">Điều kiện<\/th>\s*<th scope="col" data-i18n="admVch.thUsage">Lượt dùng<\/th><th scope="col" data-i18n="admVch.thStatus">Trạng thái<\/th>\s*<th scope="col" data-i18n="admVch.thActions">Thao tác<\/th>/.test(html));
  check('nút Tạo mã giảm giá cần voucher:write', /id="vch-add" data-perm="voucher:write"/.test(html));
  check('modal xác nhận: role=alertdialog + aria-modal + aria-describedby, hộp lỗi role=alert',
    /id="vch-confirm" role="alertdialog" aria-modal="true" aria-labelledby="vch-confirm-title" aria-describedby="vch-confirm-msg"/.test(html)
    && /id="vch-confirm-err" role="alert"/.test(html));
  check('ô tìm + trạng thái có <label for>', html.includes('<label for="vch-q"') && html.includes('<label for="vch-status"'));
  check('CSS nạp sau admin-flash-sales.css, script nạp sau admin-flash-sales.js và trước admin.js',
    html.includes('<link rel="stylesheet" href="css/admin-vouchers.css">') && html.indexOf('css/admin-flash-sales.css') < html.indexOf('css/admin-vouchers.css')
    && html.includes('<script src="js/admin-vouchers.js"></script>') && html.indexOf('js/admin-flash-sales.js') < html.indexOf('js/admin-vouchers.js')
    && html.indexOf('js/admin-vouchers.js') < html.indexOf('js/admin.js'));
  check('script không dùng innerHTML / confirm() / alert() / eval', !/innerHTML|\bconfirm\(|\balert\(|\beval\(|new Function/.test(src));
  check('script và CSS không có chú thích', !/\/\*|(^|\s)\/\/\s/m.test(src) && !/\/\*/.test(css));
  check('không handler inline trong markup mã giảm giá', !/id="(vch-[a-z-]+|view-vouchers)"[^>]*\son[a-z]+=/.test(html));
  check('CSS: [hidden] thắng display trong trang và 2 modal', /#view-vouchers \[hidden\], #vch-modal \[hidden\], #vch-confirm \[hidden\] \{ display:none !important; \}/.test(css));
  check('admin.js: NAV_VIEWS có vouchers; showView gọi load với bản sao quyền; langchange không nạp lại; showState gọi reset',
    /vouchers: 'view-vouchers'/.test(adminJs) && /t === 'vouchers' && window\.BreezeAdminVouchers\) window\.BreezeAdminVouchers\.load\(1, _perms\.slice\(\)\)/.test(adminJs)
    && /case 'vouchers': break;/.test(adminJs) && /which !== 'panel' && window\.BreezeAdminVouchers\) window\.BreezeAdminVouchers\.reset\(\)/.test(adminJs));

  let r = setup();
  const UI = r.i18n.UI;
  const used = new Set([...src.matchAll(/'(admVch\.[A-Za-z_.]+)'/g)].map(m => m[1]).filter(k => !k.endsWith('.'))
    .concat([...html.matchAll(/data-i18n(?:-[a-z]+)?="(admVch\.[A-Za-z_.]+)"/g)].map(m => m[1]))
    .concat(['all', 'new', 'returning'].map(a => 'admVch.aud.' + a))
    .concat(['com.loading', 'com.cancel', 'adm.pgPage', 'adm.pgPrev', 'adm.pgNext']));
  eq('mọi khoá đang dùng có đủ VI và EN, không rỗng',
    [...used].filter(k => typeof UI.vi[k] !== 'string' || !UI.vi[k].trim() || typeof UI.en[k] !== 'string' || !UI.en[k].trim()), []);
  const ph = s => [...String(s).matchAll(/\{(\w+)\}/g)].map(m => m[1]).sort().join(',');
  eq('placeholder giống nhau VI/EN', [...used].filter(k => ph(UI.vi[k]) !== ph(UI.en[k])), []);
  eq('tên mục EN là Vouchers', [UI.vi['admVch.title'], UI.en['admVch.title']], ['Mã giảm giá', 'Vouchers']);
  note(used.size + ' khoá kiểm VI/EN');

  const E = r.util.serverError, VI = k => UI.vi[k], EN = k => UI.en[k];
  eq('serverError: mỗi mã lỗi server -> đúng nhãn', [E(409, { code: 'VOUCHER_CODE_EXISTS' }), E(400, { code: 'VOUCHER_CODE_IMMUTABLE', field: 'code' }),
    E(404, { code: 'VOUCHER_NOT_FOUND' }, 'stop'), E(400, { code: 'VOUCHER_INVALID_INPUT', field: 'label' })],
    ['admVch.err.codeExists', 'admVch.err.codeImmutable', 'admVch.err.notFound', 'admVch.err.invalid']);
  eq('serverError: VOUCHER_CODE_EXISTS tách theo reason, reason lạ coi như mã đang tồn tại',
    [E(409, { code: 'VOUCHER_CODE_EXISTS', reason: 'USED_IN_ORDERS' }), E(409, { code: 'VOUCHER_CODE_EXISTS', reason: 'KHAC' }),
      E(500, { code: 'X', reason: 'USED_IN_ORDERS' })], ['admVch.err.codeUsed', 'admVch.err.codeExists', 'admVch.err.generic']);
  eq('câu báo mã đã từng dùng trong đơn: VI / EN', [VI('admVch.err.codeUsed'), EN('admVch.err.codeUsed')],
    ['Mã này đã từng dùng trong đơn hàng, hãy đặt tên khác', 'This code was already used in an order, please choose another name']);
  check('không còn nhãn, khoá, markup, CSS của luật khoá mã mặc định', !/VOUCHER_DEFAULT_LOCKED|VOUCHER_IN_USE|is_default|vch-w-label|vch-default/.test(src)
    && !/vch-w-label|vch-default-note/.test(html) && !/vch-warn|vch-default/.test(css)
    && ['defaultNote', 'labelPercentWarn', 'err.inUse', 'err.defaultLocked', 'err.defaultDelete'].every(k => !('admVch.' + k in UI.vi) && !('admVch.' + k in UI.en)));
  eq('serverError: mã lạ / thiếu / lỗi mạng -> nhãn chung theo thao tác', [E(500, { code: 'X' }, 'delete'), E(500, null, 'stop'),
    E(0, null, 'resume'), E(500, { code: 'VOUCHER_ADMIN_ERROR' }), E(400, { code: 123 }), E(400, { code: 'toString' }), E(403, { code: 'FORBIDDEN' }, 'delete')],
    ['admVch.err.delete', 'admVch.err.status', 'admVch.err.status', 'admVch.err.generic', 'admVch.err.generic', 'admVch.err.generic', 'admVch.err.forbidden']);
  eq('nhãn lỗi VI', ['codeExists', 'codeImmutable', 'notFound', 'invalid'].map(k => VI('admVch.err.' + k)),
    ['Mã giảm giá đã tồn tại', 'Không thể đổi mã giảm giá', 'Không tìm thấy mã giảm giá', 'Dữ liệu không hợp lệ']);
  eq('nhãn lỗi EN', ['codeExists', 'codeImmutable', 'notFound', 'invalid'].map(k => EN('admVch.err.' + k)),
    ['This voucher code already exists', 'Voucher code cannot be changed', 'Voucher not found', 'Invalid input']);
  check('mọi nhãn serverError trả về đều có VI + EN', ['codeExists', 'codeImmutable', 'notFound', 'invalid',
    'generic', 'delete', 'status', 'forbidden'].every(k => VI('admVch.err.' + k) && EN('admVch.err.' + k)));

  r = setup();
  await r.api.load(1, ADMIN); await wait();
  eq('gọi đúng 1 request danh sách', r.calls.map(c => [c.method, c.url]), [['GET', '/api/admin/vouchers?page=1&limit=20&status=all']]);
  eq('4 dòng, đúng thứ tự server trả', rows(r).map(x => x.getAttribute('data-voucher-id')), ['1', '2', '3', '20']);
  eq('3 mã mặc định: cột Giảm / Điều kiện / Lượt dùng', [D1, D2, D3].map(v => cells(rowOf(r, v.id))), [
    { discount: ['15%'], conditions: ['Khách mới'], usage: ['4 / Không giới hạn'] },
    { discount: ['5%'], conditions: ['Khách đã mua', 'Tối đa 5 sản phẩm'], usage: ['3 / Không giới hạn'] },
    { discount: ['10%'], conditions: ['Khách đã mua', 'Từ 6 sản phẩm'], usage: ['0 / Không giới hạn'] }]);
  eq('mã đủ trường: tối đa, khoảng số sản phẩm, đơn tối thiểu, giới hạn lượt + mỗi khách', cells(rowOf(r, 20)), {
    discount: ['20%', 'Tối đa 200.000₫'], conditions: ['Mọi khách', 'Từ 1 đến 5 sản phẩm', 'Đơn từ 500.000₫'], usage: ['7 / 100', 'Mỗi khách 2 lần'] });
  eq('cột Mã chỉ có chữ mã, không badge Mặc định ở mọi mã', rows(r).map(x => [x.children[0].children.length, allText(x.children[0]).includes('Mặc định')]),
    [[1, false], [1, false], [1, false], [1, false]]);
  check('script, CSS và i18n không còn badge Mặc định', !/vch-default['"\s]/.test(src) && !/\.vch-default\b/.test(css)
    && !('admVch.default' in UI.vi) && !('admVch.default' in UI.en));
  eq('mã + mô tả', rows(r).map(x => [x.children[0].children[0].textContent, x.children[1].textContent]),
    [['GIAMGIALANDAU', 'Ưu đãi khách hàng mới'], ['GIAMGIA5', 'Giảm 5% tổng đơn'], ['GIAMGIA10', 'Giảm 10% tổng đơn'], ['FULL20', 'Mô tả ' + XSS]]);
  eq('badge trạng thái', rows(r).map(x => [x.children[5].children[0].className, x.children[5].children[0].textContent]),
    [['pill on', 'Đang áp dụng'], ['pill on', 'Đang áp dụng'], ['pill off', 'Đã ngưng'], ['pill on', 'Đang áp dụng']]);
  eq('admin: Sửa + Ngưng / Mở lại + Xoá cho mọi mã, kể cả mã mặc định', rows(r).map(btnTexts),
    [['Sửa', 'Ngưng', 'Xoá'], ['Sửa', 'Ngưng', 'Xoá'], ['Sửa', 'Mở lại', 'Xoá'], ['Sửa', 'Ngưng', 'Xoá']]);
  eq('nút có aria-label kèm mã', buttons(rowOf(r, 20)).map(b => b.getAttribute('aria-label')), ['Sửa mã FULL20', 'Ngưng mã FULL20', 'Xoá mã FULL20']);
  check('admin: nút Tạo mã giảm giá hiện', r.get('vch-add').hidden === false);
  check('chuỗi có <script> nằm ở textContent, không phần tử SCRIPT, không innerHTML', allText(r.get('vch-body')).includes('Mô tả ' + XSS)
    && findAll(r.get('vch-body'), n => n.tagName === 'SCRIPT').length === 0 && findAll(r.get('vch-body'), n => n.innerHTML !== '').length === 0);

  r = setup();
  await r.api.load(1, STAFF); await wait();
  check('staff có voucher:read + voucher:write, không có voucher:manage', STAFF.includes('voucher:read') && STAFF.includes('voucher:write') && !STAFF.includes('voucher:manage'));
  eq('staff: mỗi dòng chỉ có Sửa, không có Ngưng / Mở lại / Xoá', rows(r).map(btnTexts), [['Sửa'], ['Sửa'], ['Sửa'], ['Sửa']]);
  check('staff: nút Tạo mã giảm giá hiện (có voucher:write)', r.get('vch-add').hidden === false);
  r = setup();
  await r.api.load(1, ['voucher:read']); await wait();
  eq('chỉ voucher:read: không có nút thao tác nào, ẩn nút Tạo', [rows(r).map(btnTexts), r.get('vch-add').hidden], [[[], [], [], []], true]);
  r = setup();
  await r.api.load(1, ['dashboard:read']); await wait();
  eq('không có voucher:read -> không gọi API', r.calls.length, 0);

  r = setup({ responder: () => resp(200, listBody([FULL], { page: 1, total: 41, totalPages: 3 })) });
  await r.api.load(1, ADMIN); await wait();
  check('pager hiện, Trước tắt, Sau bật', r.get('vch-pager').hidden === false && r.get('vch-prev').disabled === true && r.get('vch-next').disabled === false);
  r.get('vch-q').value = '  giam gia ';
  r.get('vch-search-form').fire('submit'); await wait();
  eq('tìm: trim, về trang 1', lastCall(r).url, '/api/admin/vouchers?page=1&limit=20&status=all&q=giam%20gia');
  r.get('vch-status').value = 'inactive'; r.get('vch-status').fire('change'); await wait();
  eq('lọc trạng thái giữ từ khoá', lastCall(r).url, '/api/admin/vouchers?page=1&limit=20&status=inactive&q=giam%20gia');
  r.get('vch-next').click(); await wait();
  check('Sau -> page=2', lastCall(r).url.startsWith('/api/admin/vouchers?page=2&'));
  r.respond(() => resp(200, listBody([])));
  r.get('vch-search-form').fire('submit'); await wait();
  eq('có lọc mà rỗng -> "Không tìm thấy mã phù hợp"', allText(r.get('vch-body')), 'Không tìm thấy mã phù hợp');
  r.respond(() => resp(500, { status: 'error' }));
  r.get('vch-search-form').fire('submit'); await wait();
  check('lỗi tải -> thông báo + nút Thử lại', allText(r.get('vch-body')).includes('Không tải được danh sách mã giảm giá.')
    && findAll(r.get('vch-body'), n => n.tagName === 'BUTTON' && n.textContent === 'Thử lại').length === 1);
  r.respond(() => resp(200, listBody([FULL])));
  findAll(r.get('vch-body'), n => n.tagName === 'BUTTON' && n.textContent === 'Thử lại')[0].click(); await wait();
  eq('Thử lại tải lại đúng trang hiện tại', [lastCall(r).method, rows(r).length], ['GET', 1]);
  r = setup({ responder: () => resp(200, listBody([])) });
  await r.api.load(1, ADMIN); await wait();
  eq('không lọc mà rỗng -> "Chưa có mã giảm giá nào"', [allText(r.get('vch-body')), r.get('vch-pager').hidden], ['Chưa có mã giảm giá nào', true]);

  r = setup();
  await r.api.load(1, ADMIN); await wait();
  btn(rowOf(r, 2), 'Ngưng').click();
  check('Ngưng mở modal xác nhận, focus nút Hủy', r.get('vch-confirm').classList.contains('open') && r.get('vch-confirm-cancel')._focused === true);
  eq('nội dung xác nhận ngưng', [r.get('vch-confirm-title').textContent, r.get('vch-confirm-msg').textContent, r.get('vch-confirm-ok').textContent,
    r.get('vch-confirm-ok').classList.contains('danger')], ['Ngưng mã giảm giá?',
    'Ngưng mã GIAMGIA5? Khách đang giữ mã ở trang thanh toán vẫn dùng được tối đa 10 phút.', 'Ngưng', true]);
  r.respond((url, o) => (o && o.method === 'PATCH') ? resp(200, { status: 'ok', voucher: { ...D2, is_active: false } }) : resp(200, listBody(ALL)));
  const beforePatch = r.calls.length;
  r.get('vch-confirm-ok').click(); await wait();
  eq('ngưng gọi PATCH /:id/status đúng body', r.calls.filter(c => c.method === 'PATCH').map(c => [c.url, c.body]),
    [['/api/admin/vouchers/2/status', { is_active: false }]]);
  check('ngưng xong: đóng modal, toast, tải lại trang hiện tại', !r.get('vch-confirm').classList.contains('open') && r.toasts.includes('Đã ngưng mã GIAMGIA5')
    && r.calls.slice(beforePatch).some(c => c.method === 'GET' && c.url.startsWith('/api/admin/vouchers?page=1&')));
  btn(rowOf(r, 3), 'Mở lại').click();
  eq('mở lại: tiêu đề + nút không đỏ', [r.get('vch-confirm-title').textContent, r.get('vch-confirm-ok').textContent,
    r.get('vch-confirm-ok').classList.contains('danger')], ['Mở lại mã giảm giá?', 'Mở lại', false]);
  r.respond((url, o) => (o && o.method === 'PATCH') ? resp(200, { status: 'ok', voucher: { ...D3, is_active: true } }) : resp(200, listBody(ALL)));
  r.get('vch-confirm-ok').click(); await wait();
  eq('mở lại gửi is_active true', r.calls.filter(c => c.method === 'PATCH').at(-1).body, { is_active: true });
  btn(rowOf(r, 2), 'Ngưng').click();
  r.respond((url, o) => (o && o.method === 'PATCH') ? resp(500, { status: 'error' }) : resp(200, listBody(ALL)));
  r.get('vch-confirm-ok').click(); await wait();
  eq('PATCH lỗi -> giữ modal, báo lỗi', [r.get('vch-confirm').classList.contains('open'), r.get('vch-confirm-err').textContent],
    [true, 'Không đổi được trạng thái. Vui lòng thử lại.']);
  r.get('vch-confirm-cancel').click();

  const confirmOpen = x => x.get('vch-confirm').classList.contains('open');
  const DETAIL = (v, n) => resp(200, { status: 'ok', voucher: { ...v, used_in_orders: n } });
  const nGet = r.calls.length;
  let releaseDetail;
  r.respond(() => new Promise(res => { releaseDetail = () => res(DETAIL(FULL, 0)); }));
  btn(rowOf(r, 20), 'Xoá').click(); btn(rowOf(r, 20), 'Xoá').click();
  eq('Xoá: gọi GET /:id đúng 1 lần trước, chưa mở hộp xác nhận', [r.calls.slice(nGet).map(c => [c.method, c.url]), confirmOpen(r)],
    [[['GET', '/api/admin/vouchers/20']], false]);
  releaseDetail(); await wait();
  eq('nội dung xác nhận xoá khi chưa có đơn nào dùng', [confirmOpen(r), r.get('vch-confirm-title').textContent, r.get('vch-confirm-msg').textContent,
    r.get('vch-confirm-ok').textContent, r.get('vch-confirm-ok').classList.contains('danger')],
    [true, 'Xoá mã giảm giá?', 'Xoá vĩnh viễn mã FULL20? Không thể hoàn tác.', 'Xoá', true]);
  r.get('vch-confirm-cancel').click();
  r.respond(() => DETAIL(FULL, 8));
  btn(rowOf(r, 20), 'Xoá').click(); await wait();
  const USED_VI = 'Mã FULL20 đã dùng trong 8 đơn. Các đơn đó vẫn giữ mã và số tiền đã giảm. Khách đang áp mã ở checkout sẽ mất mã ngay. Xoá vĩnh viễn? Không thể hoàn tác.';
  eq('nội dung xác nhận xoá khi đã có đơn dùng', [confirmOpen(r), r.get('vch-confirm-msg').textContent], [true, USED_VI]);
  r.i18n.current = 'en'; r.doc.fire('langchange');
  eq('nội dung xác nhận xoá khi đã có đơn dùng (EN)', r.get('vch-confirm-msg').textContent,
    'Voucher FULL20 has been used in 8 order(s). Those orders keep the code and the discounted amount. Customers applying it at checkout will lose it immediately. Delete permanently? This cannot be undone.');
  r.i18n.current = 'vi'; r.doc.fire('langchange');
  const SERVER_MSG = 'Câu tiếng Việt của server ' + XSS;
  r.respond((url, o) => (o && o.method === 'DELETE') ? resp(404, { status: 'error', code: 'VOUCHER_NOT_FOUND', message: SERVER_MSG }) : resp(200, listBody(ALL)));
  r.get('vch-confirm-ok').click(); await wait();
  eq('xoá lỗi có mã: giữ modal, hiện nhãn VI theo mã lỗi (không lấy message server)', [confirmOpen(r),
    r.get('vch-confirm-err').textContent, r.get('vch-confirm-err').style.display, r.get('vch-confirm-ok').disabled],
    [true, 'Không tìm thấy mã giảm giá', 'block', false]);
  const nCalls = r.calls.length;
  r.i18n.current = 'en'; r.doc.fire('langchange');
  eq('lỗi xoá ở chế độ EN hiện câu tiếng Anh, không gọi API', [r.get('vch-confirm-err').textContent, r.calls.length],
    ['Voucher not found', nCalls]);
  r.respond((url, o) => (o && o.method === 'DELETE') ? resp(409, { status: 'error', code: 'VOUCHER_SOMETHING_NEW', message: SERVER_MSG }) : resp(200, listBody(ALL)));
  r.get('vch-confirm-ok').click(); await wait();
  eq('mã lỗi lạ -> nhãn lỗi chung theo ngôn ngữ đang chọn (EN)', r.get('vch-confirm-err').textContent, 'Could not delete the voucher. Please try again.');
  r.i18n.current = 'vi'; r.doc.fire('langchange');
  eq('mã lỗi lạ -> nhãn lỗi chung (VI)', r.get('vch-confirm-err').textContent, 'Không xoá được mã. Vui lòng thử lại.');
  check('message server không xuất hiện ở đâu', !allText(r.get('vch-confirm')).includes('Câu tiếng Việt của server'));
  eq('DELETE đúng url, không body', r.calls.filter(c => c.method === 'DELETE').map(c => [c.url, c.body]), [['/api/admin/vouchers/20', null], ['/api/admin/vouchers/20', null]]);
  r.respond((url, o) => (o && o.method === 'DELETE') ? resp(200, { status: 'ok', id: 20 }) : resp(200, listBody([D1, D2, D3])));
  const beforeDel = r.calls.length;
  r.get('vch-confirm-ok').click(); await wait();
  check('xoá thành công: đóng modal, toast, tải lại trang hiện tại', !r.get('vch-confirm').classList.contains('open') && r.toasts.includes('Đã xoá mã FULL20')
    && r.calls.slice(beforeDel).some(c => c.method === 'GET' && c.url.startsWith('/api/admin/vouchers?page=1&')) && rows(r).length === 3);

  r = setup({ responder: () => resp(200, listBody([FULL], { page: 3, total: 41, totalPages: 3 })) });
  await r.api.load(3, ADMIN); await wait();
  r.respond(() => DETAIL(FULL, 1));
  btn(rowOf(r, 20), 'Xoá').click(); await wait();
  r.respond((url, o) => (o && o.method === 'DELETE') ? resp(200, { status: 'ok', id: 20 }) : resp(200, listBody([D1], { page: 2, total: 40, totalPages: 2 })));
  r.get('vch-confirm-ok').click(); await wait();
  eq('xoá dòng cuối của trang 3 -> lùi về trang 2', lastCall(r).url, '/api/admin/vouchers?page=2&limit=20&status=all');
  eq('không lần nào gọi confirm() / alert() của trình duyệt', r.native, []);

  r = setup();
  await r.api.load(1, ADMIN); await wait();
  r.respond((url, o) => (o && o.method === 'DELETE') ? resp(200, { status: 'ok', id: 2 }) : url === '/api/admin/vouchers/2' ? DETAIL(D2, 3) : resp(200, listBody([D1, D3, FULL])));
  btn(rowOf(r, 2), 'Xoá').click(); await wait();
  check('mã mặc định: mở được hộp xác nhận xoá, đúng số đơn', confirmOpen(r) && r.get('vch-confirm-msg').textContent.startsWith('Mã GIAMGIA5 đã dùng trong 3 đơn.'));
  r.get('vch-confirm-ok').click(); await wait();
  eq('mã mặc định: gửi DELETE và báo đã xoá', [r.calls.filter(c => c.method === 'DELETE').map(c => c.url), r.toasts.at(-1), confirmOpen(r)],
    [['/api/admin/vouchers/2'], 'Đã xoá mã GIAMGIA5', false]);
  const nGone = r.calls.length;
  r.respond(url => url === '/api/admin/vouchers/20' ? resp(404, { status: 'error', code: 'VOUCHER_NOT_FOUND' }) : resp(200, listBody([D1, D3])));
  btn(rowOf(r, 20), 'Xoá').click(); await wait();
  eq('Xoá: GET 404 -> không mở hộp, toast, tải lại danh sách', [confirmOpen(r), r.toasts.at(-1), r.calls.slice(nGone).map(c => c.url)],
    [false, 'Không tìm thấy mã giảm giá', ['/api/admin/vouchers/20', '/api/admin/vouchers?page=1&limit=20&status=all']]);
  r.respond(() => resp(200, { status: 'ok', voucher: D1 }));
  btn(rowOf(r, 1), 'Xoá').click(); await wait();
  eq('Xoá: phản hồi thiếu used_in_orders -> không mở hộp, báo lỗi', [confirmOpen(r), r.toasts.at(-1)], [false, 'Không xử lý được mã giảm giá. Vui lòng thử lại.']);
  r.respond(() => new Promise(res => { releaseDetail = () => res(DETAIL(D1, 0)); }));
  btn(rowOf(r, 1), 'Xoá').click();
  r.get('vch-add').click();
  releaseDetail(); await wait();
  check('Xoá: đang tải mà mở form Tạo thì không chồng hộp xác nhận lên', !confirmOpen(r) && r.get('vch-modal').classList.contains('open'));

  r = setup();
  await r.api.load(1, ADMIN); await wait();
  btn(rowOf(r, 2), 'Ngưng').click();
  const n = r.calls.length;
  r.i18n.current = 'en'; r.doc.fire('langchange');
  eq('đổi EN: vẽ lại bảng và modal từ dữ liệu đã tải, không gọi API', [r.calls.length, btnTexts(rowOf(r, 20)), cells(rowOf(r, 20)),
    rowOf(r, 1).children[5].children[0].textContent, allText(rowOf(r, 1).children[0]),
    r.get('vch-confirm-title').textContent], [n, ['Edit', 'Deactivate', 'Delete'], {
    discount: ['20%', 'Up to 200.000₫'], conditions: ['All customers', '1 to 5 items', 'Orders from 500.000₫'], usage: ['7 / 100', '2 per customer'] },
    'Active', 'GIAMGIALANDAU', 'Deactivate voucher?']);
  r.get('vch-confirm-cancel').click();
  r.api.reset();
  eq('reset: xoá bảng, bộ lọc, ẩn nút Tạo, không gọi API', [rows(r).length, r.get('vch-q').value, r.get('vch-status').value, r.get('vch-add').hidden, r.calls.length],
    [0, '', 'all', true, n]);

  const FIELD_IDS = ['code', 'percent_off', 'label', 'max_discount', 'audience', 'min_items', 'max_items', 'usage_limit', 'per_customer_limit'];
  const REQUIRED = FIELD_IDS.filter(f => f !== 'audience');
  const NUM5 = ['max_discount', 'min_items', 'max_items', 'usage_limit', 'per_customer_limit'];
  const modalHtml = (html.match(/<div class="modal-backdrop" id="vch-modal"[\s\S]*?<div class="modal-backdrop" id="vch-confirm"/) || [''])[0];
  check('modal tạo / sửa: role=dialog + aria-modal + aria-labelledby; vùng lỗi chung role=alert',
    /id="vch-modal" role="dialog" aria-modal="true" aria-labelledby="vch-modal-title"/.test(html) && /id="vch-modal-err" role="alert"/.test(html));
  check('nút Tạo mã có aria-haspopup=dialog + aria-controls=vch-modal',
    /id="vch-add" data-perm="voucher:write" aria-haspopup="dialog" aria-controls="vch-modal"/.test(html));
  eq('mỗi ô có label for, ô lỗi sup-field-err riêng và aria-describedby trỏ tới ô lỗi', FIELD_IDS.filter(f => !modalHtml.includes('<label for="vch-f-' + f + '"')
    || !modalHtml.includes('<p class="sup-field-err" id="vch-e-' + f + '" hidden></p>')
    || !new RegExp('id="vch-f-' + f + '"[^>]*aria-describedby="[^"]*vch-e-' + f + '"').test(modalHtml)), []);
  check('không còn phần tử đơn tối thiểu, xem trước, dòng gợi ý (markup, CSS, script, i18n)',
    !/min_subtotal|vch-preview|vch-h-|class="hint"|data-i18n="admVch\.(h|pv)\./.test(modalHtml) && !/vch-preview|vch-h-|min_subtotal/.test(css)
    && !/vch-preview|vch-h-|previewText|renderPreview|previewVoucher|admVch\.(h|pv)\.|vch-f-min_subtotal|'min_subtotal'/.test(src)
    && Object.keys(UI.vi).concat(Object.keys(UI.en)).every(k => !/^admVch\.(h|pv)\./.test(k) && k !== 'admVch.f.min_subtotal'));
  check('aria-describedby của các ô không trỏ tới gợi ý', [...modalHtml.matchAll(/aria-describedby="([^"]+)"/g)].every(m => m[1].split(' ').every(id => /^vch-(e|w)-/.test(id))));
  const attrs = f => (modalHtml.match(new RegExp('<(?:input|select)[^>]*id="vch-f-' + f + '"[^>]*>')) || [''])[0];
  check('code: text, maxlength 30', /type="text"/.test(attrs('code')) && /maxlength="30"/.test(attrs('code')));
  check('label: text, maxlength 120', /type="text"/.test(attrs('label')) && /maxlength="120"/.test(attrs('label')));
  eq('ô số: min / max / step đúng luật (0 = không giới hạn ở 5 ô)', ['percent_off'].concat(NUM5)
    .map(f => [f, (attrs(f).match(/min="(\d+)"/) || [])[1], (attrs(f).match(/max="(\d+)"/) || [])[1] || null, /step="1"/.test(attrs(f)), /type="number"/.test(attrs(f))]),
    [['percent_off', '1', '50', true, true], ['max_discount', '0', '100000000', true, true], ['min_items', '0', '999', true, true],
      ['max_items', '0', '999', true, true], ['usage_limit', '0', '1000000', true, true], ['per_customer_limit', '0', '1000000', true, true]]);
  eq('mọi ô bắt buộc có required + aria-required', REQUIRED.filter(f => !/ required aria-required="true"/.test(attrs(f))), []);
  eq('dấu * đỏ ở nhãn mọi ô bắt buộc', ['code', 'percent_off', 'label', 'max_discount', 'usage_limit', 'per_customer_limit']
    .filter(f => !new RegExp('<label for="vch-f-' + f + '"><span data-i18n="admVch\\.f\\.' + f + '">[^<]+</span> <span class="req" aria-hidden="true">\\*</span></label>').test(modalHtml)), []);
  check('nhóm Số sản phẩm có dấu * đỏ', /id="vch-l-items"><span data-i18n="admVch\.f\.items">Số sản phẩm<\/span> <span class="req" aria-hidden="true">\*<\/span><\/span>/.test(modalHtml)
    && /\.vch-group-label \.req \{ color:var\(--c-danger\); \}/.test(css));
  check('ô nhập trong modal không có placeholder', !/placeholder|data-i18n-ph/.test(modalHtml));
  eq('không còn khoá dịch admVch.ph.*', Object.keys(UI.vi).concat(Object.keys(UI.en)).filter(k => k.startsWith('admVch.ph.')), []);
  eq('nhãn ô Giảm tối đa ở cả 2 ngôn ngữ', [UI.vi['admVch.f.max_discount'], UI.en['admVch.f.max_discount'],
    modalHtml.includes('<span data-i18n="admVch.f.max_discount">Giảm tối đa (VNĐ)</span>')], ['Giảm tối đa (VNĐ)', 'Max discount (VND)', true]);
  check('Giảm tối đa và Đối tượng chung một hàng 2 cột',
    /<div class="fld-row">\s*<div class="fld">\s*<label for="vch-f-max_discount">[\s\S]*?<p class="sup-field-err" id="vch-e-max_discount" hidden><\/p>\s*<\/div>\s*<div class="fld">\s*<label for="vch-f-audience"[\s\S]*?<\/select>\s*<p class="sup-field-err" id="vch-e-audience" hidden><\/p>\s*<\/div>\s*<\/div>/.test(modalHtml));
  check('ô lỗi Từ / đến nằm ngay dưới đúng ô', ['min_items', 'max_items'].every(f =>
    new RegExp('id="vch-f-' + f + '"[^>]*>\\s*</div>\\s*<p class="sup-field-err" id="vch-e-' + f + '" hidden></p>').test(modalHtml))
    && /\.vch-range \{ display:grid; grid-template-columns:1fr 1fr;/.test(css));
  check('đối tượng: 3 lựa chọn đầu là all / new / returning', /<select id="vch-f-audience"/.test(html)
    && /<option value="all" data-i18n="admVch.aud.all">Mọi khách<\/option>\s*<option value="new" data-i18n="admVch.aud.new">Khách mới<\/option>\s*<option value="returning" data-i18n="admVch.aud.returning">Khách đã mua<\/option>/.test(html));
  check('không còn dòng ghi chú ở đầu modal', !/vch-edit-note|vch-note|admVch\.editNote/.test(html + css + src));
  check('modal: nút Hủy + nút Lưu submit form', /id="vch-cancel"/.test(html) && /type="submit" form="vch-form"[^>]*id="vch-save"/.test(html));

  const ROUTE = (r, map) => r.respond((url, o) => {
    const m = (o && o.method) || 'GET';
    const fn = map[m + ' ' + url.split('?')[0]] || map[m];
    return fn ? fn(url, o) : resp(200, listBody(ALL));
  });
  const trackFocus = r => {
    r.focused = null;
    FIELD_IDS.map(f => 'vch-f-' + f).concat(['vch-add', 'vch-cancel', 'vch-save']).forEach(id => { r.get(id).focus = () => { r.focused = id; }; });
  };
  const fill = (r, values) => {
    Object.keys(values).forEach(k => { r.get('vch-f-' + k).value = values[k]; });
    r.get('vch-form').fire('input', { target: r.get('vch-f-label') });
  };
  const typeIn = (r, f, value) => { r.get('vch-f-' + f).value = value; r.get('vch-form').fire('input', { target: r.get('vch-f-' + f) }); };
  const formValues = r => Object.fromEntries(FIELD_IDS.map(f => [f, r.get('vch-f-' + f).value]));
  const isOpen = r => r.get('vch-modal').classList.contains('open');
  const submit = r => r.get('vch-form').fire('submit');
  const fieldErr = (r, f) => r.get('vch-e-' + f).hidden ? null : r.get('vch-e-' + f).textContent;
  const allErrs = r => Object.fromEntries(FIELD_IDS.map(f => [f, fieldErr(r, f)]).filter(x => x[1] !== null));
  const invalid = r => FIELD_IDS.filter(f => r.get('vch-f-' + f).getAttribute('aria-invalid') === 'true');
  const writes = r => r.calls.filter(c => c.method === 'POST' || c.method === 'PUT');
  const VALID = { code: 'SUMMER20', percent_off: '20', label: 'Hè rực rỡ', max_discount: '200000', audience: 'all', min_items: '1', max_items: '5',
    usage_limit: '100', per_customer_limit: '1' };
  const EMPTY = Object.fromEntries(FIELD_IDS.map(f => [f, f === 'audience' ? 'all' : '']));
  const REQ = 'Không được để trống';
  const openCreate = async () => {
    const x = setup();
    await x.api.load(1, ADMIN); await wait();
    trackFocus(x);
    x.get('vch-add').click();
    return x;
  };

  r = await openCreate();
  eq('Tạo: mở form trống (audience all), tiêu đề, focus ô mã, khoá cuộn body',
    [isOpen(r), r.get('vch-modal-title').textContent, formValues(r), r.focused, r.doc.body.style.overflow, r.get('vch-f-code').readOnly],
    [true, 'Tạo mã giảm giá', EMPTY, 'vch-f-code', 'hidden', false]);
  eq('Tạo: không gọi API khi mở form', r.calls.length, 1);
  submit(r); await wait();
  eq('bấm Lưu với form trống: lỗi đỏ ở mọi ô bắt buộc cùng lúc, focus ô đầu, không gọi API',
    [allErrs(r), invalid(r), r.focused, writes(r).length, isOpen(r)],
    [Object.fromEntries(REQUIRED.map(f => [f, REQ])), REQUIRED, 'vch-f-code', 0, true]);
  typeIn(r, 'percent_off', '2');
  eq('gõ vào ô thì lỗi của ô đó biến mất, ô khác vẫn đỏ', [fieldErr(r, 'percent_off'), r.get('vch-f-percent_off').getAttribute('aria-invalid'),
    Object.keys(allErrs(r)), invalid(r)], [null, 'false', REQUIRED.filter(f => f !== 'percent_off'), REQUIRED.filter(f => f !== 'percent_off')]);
  typeIn(r, 'code', ' sum mer 20 ');
  eq('ô mã tự IN HOA và bỏ khoảng trắng khi gõ, lỗi ô mã biến mất', [r.get('vch-f-code').value, fieldErr(r, 'code')], ['SUMMER20', null]);
  r.get('vch-f-audience').value = 'new';
  r.get('vch-form').fire('change', { target: r.get('vch-f-audience') });
  eq('đổi Đối tượng không xoá lỗi ô khác', Object.keys(allErrs(r)), REQUIRED.filter(f => f !== 'percent_off' && f !== 'code'));
  fill(r, Object.assign({}, VALID, { label: '  Hè rực rỡ  ', audience: 'new', min_items: '2', max_items: '4' }));
  ROUTE(r, { 'POST /api/admin/vouchers': () => resp(201, { status: 'ok', voucher: base({ id: 30, code: 'SUMMER20', label: 'Hè rực rỡ', percent_off: 20 }) }) });
  const beforeCreate = r.calls.length;
  submit(r); await wait();
  const created = writes(r)[0];
  eq('Tạo gửi POST, số là number, label trim, code đã chuẩn hoá, không có min_subtotal', [created.method, created.url, created.body],
    ['POST', '/api/admin/vouchers', { code: 'SUMMER20', percent_off: 20, label: 'Hè rực rỡ', max_discount: 200000, audience: 'new',
      min_items: 2, max_items: 4, usage_limit: 100, per_customer_limit: 1 }]);
  check('kiểu dữ liệu: không có chuỗi số trong body', ['percent_off'].concat(NUM5).every(k => typeof created.body[k] === 'number'));
  eq('201: đóng modal, toast "Đã tạo mã X", tải lại trang 1, trả focus nút Tạo, mở khoá cuộn',
    [isOpen(r), r.toasts.at(-1), r.calls.slice(beforeCreate).filter(c => c.method === 'GET').map(c => c.url), r.focused, r.doc.body.style.overflow],
    [false, 'Đã tạo mã SUMMER20', ['/api/admin/vouchers?page=1&limit=20&status=all'], 'vch-add', '']);

  r = await openCreate();
  fill(r, Object.assign({}, VALID, Object.fromEntries(NUM5.map(f => [f, '0']))));
  ROUTE(r, { POST: () => resp(201, { status: 'ok', voucher: base({ id: 32, code: 'SUMMER20', label: 'x', percent_off: 20 }) }) });
  submit(r); await wait();
  eq('điền 0 vào 5 ô số được chấp nhận và body gửi null cho 5 ô đó', [allErrs(r), writes(r).map(c => c.body)],
    [{}, [{ code: 'SUMMER20', percent_off: 20, label: 'Hè rực rỡ', max_discount: null, audience: 'all', min_items: null, max_items: null,
      usage_limit: null, per_customer_limit: null }]]);

  r = await openCreate();
  fill(r, VALID);
  let release;
  ROUTE(r, { POST: () => new Promise(res => { release = () => res(resp(201, { status: 'ok', voucher: base({ id: 31, code: 'SUMMER20', label: 'x', percent_off: 20 }) })); }) });
  submit(r); submit(r); r.get('vch-save').click(); submit(r);
  eq('bấm Lưu nhiều lần khi đang lưu chỉ gửi 1 request', writes(r).length, 1);
  eq('đang lưu: nút Lưu / Hủy khoá, chữ "Đang lưu…", ô bị khoá', [r.get('vch-save').disabled, r.get('vch-save').textContent, r.get('vch-cancel').disabled,
    r.get('vch-f-label').disabled], [true, 'Đang lưu…', true, true]);
  r.get('vch-modal').fire('keydown', { key: 'Escape' }); r.get('vch-cancel').click();
  check('đang lưu: Esc / Hủy không đóng modal', isOpen(r));
  release(); await wait();
  check('lưu xong mới đóng', !isOpen(r) && writes(r).length === 1);

  const tryInvalid = async (values, prep) => {
    const x = await openCreate();
    fill(x, Object.assign({}, VALID, values));
    if (prep) prep(x);
    submit(x); await wait();
    const field = x.focused ? x.focused.replace('vch-f-', '') : null;
    return [writes(x).length, isOpen(x), x.focused, field && fieldErr(x, field), field && x.get('vch-f-' + field).getAttribute('aria-invalid')];
  };
  const INT = (min, max) => 'Nhập số nguyên từ ' + min + ' đến ' + max;
  eq('code quá ngắn -> lỗi dưới ô mã, focus ô mã, không gọi API', await tryInvalid({ code: 'AB' }), [0, true, 'vch-f-code', 'Mã gồm 3–30 ký tự chữ in hoa (A-Z) hoặc số', 'true']);
  eq('code có ký tự ngoài A-Z0-9 -> lỗi', await tryInvalid({ code: 'MÃ-01' }), [0, true, 'vch-f-code', 'Mã gồm 3–30 ký tự chữ in hoa (A-Z) hoặc số', 'true']);
  eq('code chỉ có khoảng trắng -> không được để trống', await tryInvalid({ code: '   ' }), [0, true, 'vch-f-code', REQ, 'true']);
  eq('percent_off = 0 vẫn lỗi', await tryInvalid({ percent_off: '0' }), [0, true, 'vch-f-percent_off', INT(1, 50), 'true']);
  eq('percent 51 -> lỗi', await tryInvalid({ percent_off: '51' }), [0, true, 'vch-f-percent_off', INT(1, 50), 'true']);
  eq('percent thập phân 12.5 -> lỗi', await tryInvalid({ percent_off: '12.5' }), [0, true, 'vch-f-percent_off', INT(1, 50), 'true']);
  eq('mô tả chỉ có khoảng trắng -> không được để trống', await tryInvalid({ label: '    ' }), [0, true, 'vch-f-label', REQ, 'true']);
  eq('mô tả 121 ký tự -> lỗi', await tryInvalid({ label: 'a'.repeat(121) }), [0, true, 'vch-f-label', 'Mô tả cần từ 1 đến 120 ký tự', 'true']);
  eq('ô số chỉ có khoảng trắng bị coi là trống', await tryInvalid({ usage_limit: '   ' }), [0, true, 'vch-f-usage_limit', REQ, 'true']);
  eq('ô number nhập dở "e" bị coi là trống', await tryInvalid({ max_discount: 'e' }), [0, true, 'vch-f-max_discount', REQ, 'true']);
  eq('ô number nhập dở "-" bị coi là trống', await tryInvalid({ min_items: '-' }), [0, true, 'vch-f-min_items', REQ, 'true']);
  eq('ô number trình duyệt báo badInput (value rỗng) bị coi là trống', await tryInvalid({ per_customer_limit: '' },
    x => { x.get('vch-f-per_customer_limit').validity = { badInput: true }; }), [0, true, 'vch-f-per_customer_limit', REQ, 'true']);
  eq('Giảm tối đa thập phân 1.5 -> lỗi', await tryInvalid({ max_discount: '1.5' }), [0, true, 'vch-f-max_discount', INT(0, 100000000), 'true']);
  eq('Giảm tối đa 100000001 -> lỗi', await tryInvalid({ max_discount: '100000001' }), [0, true, 'vch-f-max_discount', INT(0, 100000000), 'true']);
  eq('tổng lượt âm -> lỗi', await tryInvalid({ usage_limit: '-1' }), [0, true, 'vch-f-usage_limit', INT(0, 1000000), 'true']);
  eq('lượt mỗi khách 1000001 -> lỗi', await tryInvalid({ per_customer_limit: '1000001' }), [0, true, 'vch-f-per_customer_limit', INT(0, 1000000), 'true']);
  eq('số sản phẩm 1000 -> lỗi', await tryInvalid({ min_items: '1000' }), [0, true, 'vch-f-min_items', INT(0, 999), 'true']);
  eq('min_items 5, max_items 3 -> lỗi dưới ô "đến", focus ô đó, không gọi API',
    await tryInvalid({ min_items: '5', max_items: '3' }), [0, true, 'vch-f-max_items', 'Số sản phẩm "đến" phải lớn hơn hoặc bằng "từ"', 'true']);
  eq('nhiều ô sai -> focus ô sai đầu tiên theo thứ tự form', (await tryInvalid({ label: '', percent_off: '0', max_items: '' })).slice(0, 3), [0, true, 'vch-f-percent_off']);

  r = await openCreate();
  fill(r, Object.assign({}, VALID, { min_items: '5', max_items: '3' }));
  submit(r); await wait();
  eq('lỗi thứ tự chỉ hiện dưới ô "đến", ô "từ" không đỏ', [fieldErr(r, 'min_items'), invalid(r)], [null, ['max_items']]);
  for (const [lo, hi, exp] of [['3', '0', [3, null]], ['0', '3', [null, 3]], ['0', '0', [null, null]], ['4', '4', [4, 4]]]) {
    const x = await openCreate();
    fill(x, Object.assign({}, VALID, { min_items: lo, max_items: hi }));
    ROUTE(x, { POST: () => resp(201, { status: 'ok', voucher: base({ id: 33, code: 'SUMMER20', label: 'x', percent_off: 20 }) }) });
    submit(x); await wait();
    eq('min_items ' + lo + ', max_items ' + hi + ' hợp lệ', writes(x).map(c => [c.body.min_items, c.body.max_items]), [exp]);
  }

  r = await openCreate();
  fill(r, Object.assign({}, VALID, { percent_off: '0', usage_limit: '' }));
  submit(r); await wait();
  r.i18n.current = 'en'; r.doc.fire('langchange');
  eq('langchange khi modal mở: dịch lại tiêu đề và các lỗi đang hiện; giữ dữ liệu đang nhập', [r.get('vch-modal-title').textContent, allErrs(r), formValues(r)],
    ['Create voucher', { percent_off: 'Enter a whole number from 1 to 50', usage_limit: 'This field is required' },
      Object.assign({}, VALID, { percent_off: '0', usage_limit: '' })]);
  check('nhãn và placeholder trong modal dịch qua data-i18n / data-i18n-ph, đủ VI và EN',
    [...modalHtml.matchAll(/data-i18n(?:-ph)?="([^"]+)"/g)].map(m => m[1]).every(k => UI.vi[k] && UI.en[k]));
  r.i18n.current = 'vi'; r.doc.fire('langchange');
  fill(r, { percent_off: '20', usage_limit: '100' });
  ROUTE(r, { POST: () => resp(409, { status: 'error', code: 'VOUCHER_CODE_EXISTS', message: 'Câu server ' + XSS, field: 'code' }) });
  r.focused = null;
  submit(r); await wait();
  eq('409 VOUCHER_CODE_EXISTS field code: lỗi ngay dưới ô mã, focus ô mã, modal vẫn mở, không lỗi chung',
    [isOpen(r), fieldErr(r, 'code'), r.get('vch-f-code').getAttribute('aria-invalid'), r.focused, r.get('vch-modal-err').style.display],
    [true, 'Mã giảm giá đã tồn tại', 'true', 'vch-f-code', 'none']);
  r.i18n.current = 'en'; r.doc.fire('langchange');
  eq('lỗi server dưới ô dịch theo ngôn ngữ, giữ nguyên dữ liệu', [fieldErr(r, 'code'), r.get('vch-f-code').value], ['This voucher code already exists', 'SUMMER20']);
  r.i18n.current = 'vi'; r.doc.fire('langchange');
  ROUTE(r, { POST: () => resp(409, { status: 'error', code: 'VOUCHER_CODE_EXISTS', message: 'Câu server ' + XSS, field: 'code', reason: 'USED_IN_ORDERS' }) });
  r.focused = null;
  submit(r); await wait();
  eq('409 mã còn trên đơn cũ: câu riêng dưới ô mã, focus ô mã, modal vẫn mở, không lỗi chung',
    [isOpen(r), fieldErr(r, 'code'), r.focused, r.get('vch-modal-err').style.display],
    [true, 'Mã này đã từng dùng trong đơn hàng, hãy đặt tên khác', 'vch-f-code', 'none']);
  ROUTE(r, { POST: () => resp(400, { status: 'error', code: 'VOUCHER_INVALID_INPUT', message: 'x', field: 'percent_off' }) });
  r.focused = null;
  submit(r); await wait();
  eq('lỗi server có field khác -> hiện dưới đúng ô và focus ô đó', [fieldErr(r, 'percent_off'), fieldErr(r, 'code'), r.focused],
    ['Dữ liệu không hợp lệ', null, 'vch-f-percent_off']);
  ROUTE(r, { POST: () => resp(400, { status: 'error', code: 'VOUCHER_INVALID_INPUT', message: 'x', field: 'min_subtotal' }) });
  submit(r); await wait();
  eq('lỗi server ở trường form không có -> vùng lỗi chung', [r.get('vch-modal-err').style.display, allErrs(r)], ['block', {}]);
  ROUTE(r, { POST: () => resp(500, { status: 'error', code: 'VOUCHER_ADMIN_ERROR', message: 'x' }) });
  submit(r); await wait();
  eq('lỗi server không có field -> vùng lỗi chung, nhãn chung', [r.get('vch-modal-err').textContent, r.get('vch-modal-err').style.display, fieldErr(r, 'percent_off')],
    ['Không xử lý được mã giảm giá. Vui lòng thử lại.', 'block', null]);
  check('message server không hiện trong modal', !allText(r.get('vch-modal')).includes('Câu server'));

  const FRESH = Object.assign({}, FULL, { label: 'Mô tả mới nhất ' + XSS, usage_limit: 150, used_count: 9 });
  r = setup();
  await r.api.load(1, ADMIN); await wait();
  trackFocus(r);
  const editBtn = btn(rowOf(r, 20), 'Sửa');
  editBtn.focus = () => { r.focused = 'edit-20'; };
  eq('nút Sửa: aria-haspopup=dialog, aria-controls=vch-modal', [editBtn.getAttribute('aria-haspopup'), editBtn.getAttribute('aria-controls')], ['dialog', 'vch-modal']);
  let releaseGet;
  ROUTE(r, { 'GET /api/admin/vouchers/20': () => new Promise(res => { releaseGet = () => res(resp(200, { status: 'ok', voucher: FRESH })); }) });
  editBtn.click();
  check('Sửa: gọi GET /api/admin/vouchers/:id trước, chưa mở modal khi chưa có dữ liệu', lastCall(r).url === '/api/admin/vouchers/20' && !isOpen(r));
  editBtn.click();
  eq('bấm Sửa lần nữa khi đang tải không gọi thêm', r.calls.filter(c => c.url === '/api/admin/vouchers/20').length, 1);
  releaseGet(); await wait();
  eq('Sửa: form lấy dữ liệu mới nhất từ GET, mã khoá readonly, focus ô mô tả',
    [isOpen(r), r.get('vch-modal-title').textContent, formValues(r), r.get('vch-f-code').readOnly, r.get('vch-f-code').disabled,
      r.focused],
    [true, 'Sửa mã FULL20', { code: 'FULL20', percent_off: '20', label: 'Mô tả mới nhất ' + XSS, max_discount: '200000', audience: 'all',
      min_items: '1', max_items: '5', usage_limit: '150', per_customer_limit: '2' }, true, false, 'vch-f-label']);
  const nBefore = r.calls.length;
  submit(r); await wait();
  eq('không đổi gì -> "Chưa có thay đổi nào", không gọi API', [r.get('vch-modal-err').textContent, r.get('vch-modal-err').style.display, r.calls.length, isOpen(r)],
    ['Chưa có thay đổi nào', 'block', nBefore, true]);
  fill(r, { label: '  Mô tả mới nhất ' + XSS + '  ' });
  submit(r); await wait();
  eq('chỉ thêm khoảng trắng đầu / cuối mô tả vẫn là không đổi', r.calls.length, nBefore);
  fill(r, { percent_off: '25', max_discount: '0', usage_limit: '150' });
  ROUTE(r, { PUT: () => resp(200, { status: 'ok', voucher: Object.assign({}, FRESH, { percent_off: 25, max_discount: null }) }) });
  submit(r); await wait();
  eq('sửa: 5 -> 0 gửi null; PUT chỉ gửi trường đã đổi', writes(r).map(c => [c.method, c.url, c.body]),
    [['PUT', '/api/admin/vouchers/20', { percent_off: 25, max_discount: null }]]);
  eq('200: đóng modal, toast "Đã cập nhật mã X", tải lại trang hiện tại, trả focus nút Sửa',
    [isOpen(r), r.toasts.at(-1), lastCall(r).url, r.focused], [false, 'Đã cập nhật mã FULL20', '/api/admin/vouchers?page=1&limit=20&status=all', 'edit-20']);

  const NULLV = base({ id: 21, code: 'NULL21', label: 'Mã không giới hạn', percent_off: 12 });
  r = setup({ responder: () => resp(200, listBody([NULLV])) });
  await r.api.load(1, ADMIN); await wait();
  trackFocus(r);
  ROUTE(r, { 'GET /api/admin/vouchers/21': () => resp(200, { status: 'ok', voucher: NULLV }), PUT: () => resp(200, { status: 'ok', voucher: NULLV }),
    GET: () => resp(200, listBody([NULLV])) });
  btn(rowOf(r, 21), 'Sửa').click(); await wait();
  eq('sửa: null từ server hiện 0 trong 5 ô số', NUM5.map(f => r.get('vch-f-' + f).value), ['0', '0', '0', '0', '0']);
  const nNull = r.calls.length;
  submit(r); await wait();
  eq('sửa: mở rồi lưu không đổi (0 = null) -> "Chưa có thay đổi nào", không gọi API', [r.get('vch-modal-err').textContent, r.calls.length, allErrs(r)],
    ['Chưa có thay đổi nào', nNull, {}]);
  fill(r, { usage_limit: '5' });
  submit(r); await wait();
  eq('sửa: null -> 5 gửi 5', writes(r).map(c => c.body), [{ usage_limit: 5 }]);

  r = setup({ responder: () => resp(200, listBody([FULL], { page: 2, total: 21, totalPages: 2 })) });
  await r.api.load(2, ADMIN); await wait();
  ROUTE(r, { 'GET /api/admin/vouchers/20': () => resp(200, { status: 'ok', voucher: FULL }), PUT: () => resp(200, { status: 'ok', voucher: FULL }),
    GET: () => resp(200, listBody([FULL], { page: 2, total: 21, totalPages: 2 })) });
  btn(rowOf(r, 20), 'Sửa').click(); await wait();
  fill(r, { label: 'Mới' });
  submit(r); await wait();
  eq('sửa ở trang 2 -> tải lại trang 2', [writes(r).map(c => c.body), lastCall(r).url], [[{ label: 'Mới' }], '/api/admin/vouchers?page=2&limit=20&status=all']);

  r = setup();
  await r.api.load(1, ADMIN); await wait();
  ROUTE(r, { 'GET /api/admin/vouchers/20': () => resp(404, { status: 'error', code: 'VOUCHER_NOT_FOUND', message: 'x' }) });
  const before404 = r.calls.length;
  btn(rowOf(r, 20), 'Sửa').click(); await wait();
  eq('GET 404: không mở modal, toast lỗi, tải lại danh sách', [isOpen(r), r.toasts.at(-1), r.calls.slice(before404).map(c => c.url)],
    [false, 'Không tìm thấy mã giảm giá', ['/api/admin/vouchers/20', '/api/admin/vouchers?page=1&limit=20&status=all']]);

  r = setup();
  await r.api.load(1, ADMIN); await wait();
  trackFocus(r);
  ROUTE(r, { 'GET /api/admin/vouchers/2': () => resp(200, { status: 'ok', voucher: D2 }) });
  btn(rowOf(r, 2), 'Sửa').click(); await wait();
  eq('sửa mã mặc định: mở mọi ô như mã thường, chỉ mã readonly, không ô nào disabled',
    [FIELD_IDS.filter(f => r.get('vch-f-' + f).readOnly), FIELD_IDS.filter(f => r.get('vch-f-' + f).disabled), formValues(r)],
    [['code'], [], { code: 'GIAMGIA5', percent_off: '5', label: 'Giảm 5% tổng đơn', max_discount: '0', audience: 'returning', min_items: '0', max_items: '5',
      usage_limit: '0', per_customer_limit: '0' }]);
  fill(r, { max_items: '', min_items: 'e', usage_limit: '-5' });
  submit(r); await wait();
  eq('mã mặc định kiểm dữ liệu như mã thường', [allErrs(r), writes(r).length],
    [{ min_items: REQ, max_items: REQ, usage_limit: INT(0, 1000000) }, 0]);
  fill(r, { audience: 'all', min_items: '0', max_items: '9', usage_limit: '100' });
  ROUTE(r, { PUT: () => resp(200, { status: 'ok', voucher: D2 }) });
  submit(r); await wait();
  eq('mã mặc định: PUT gửi mọi trường đã đổi', writes(r).map(c => [c.url, c.body]),
    [['/api/admin/vouchers/2', { audience: 'all', max_items: 9, usage_limit: 100 }]]);

  r = setup();
  await r.api.load(1, ADMIN); await wait();
  trackFocus(r);
  ROUTE(r, { 'GET /api/admin/vouchers/20': () => resp(200, { status: 'ok', voucher: FULL }) });
  const eb = btn(rowOf(r, 20), 'Sửa');
  eb.focus = () => { r.focused = 'edit-20'; };
  eb.click(); await wait();
  r.focused = null;
  r.get('vch-modal').fire('keydown', { key: 'Tab' });
  eq('Tab giữ focus trong modal', r.focused, 'vch-f-code');
  fill(r, { label: 'Đang sửa dở' });
  const nEsc = r.calls.length;
  r.get('vch-modal').fire('keydown', { key: 'Escape' });
  eq('Esc đóng modal, trả focus nút Sửa đã mở, mở khoá cuộn, không gọi API', [isOpen(r), r.focused, r.doc.body.style.overflow, r.calls.length],
    [false, 'edit-20', '', nEsc]);
  r.get('vch-add').click();
  eq('mở lại form tạo: dữ liệu cũ bị xoá', [formValues(r), r.get('vch-f-code').readOnly, r.get('vch-e-code').hidden], [EMPTY, false, true]);
  r.get('vch-cancel').click();
  eq('nút Hủy đóng và trả focus nút Tạo', [isOpen(r), r.focused], [false, 'vch-add']);
  r.get('vch-add').click();
  submit(r); await wait();
  r.get('vch-modal').fire('click', { target: r.get('vch-modal') });
  check('bấm nền mờ đóng modal', !isOpen(r));
  r.get('vch-add').click();
  eq('mở lại form sau khi có lỗi: không còn ô đỏ', [allErrs(r), invalid(r)], [{}, []]);
  r.api.reset();
  check('reset đóng modal đang mở', !isOpen(r) && r.doc.body.style.overflow === '');

  r = setup();
  await r.api.load(1, STAFF); await wait();
  ROUTE(r, { POST: () => resp(201, { status: 'ok', voucher: base({ id: 40, code: 'STAFF1', label: 'x', percent_off: 10 }) }),
    'GET /api/admin/vouchers/20': () => resp(200, { status: 'ok', voucher: FULL }), PUT: () => resp(200, { status: 'ok', voucher: FULL }) });
  r.get('vch-add').click();
  fill(r, Object.assign({}, VALID, { code: 'STAFF1' }));
  submit(r); await wait();
  btn(rowOf(r, 20), 'Sửa').click(); await wait();
  fill(r, { usage_limit: '0' });
  submit(r); await wait();
  eq('staff tạo và sửa được', writes(r).map(c => [c.method, c.url, c.method === 'PUT' ? c.body : c.body.code]),
    [['POST', '/api/admin/vouchers', 'STAFF1'], ['PUT', '/api/admin/vouchers/20', { usage_limit: null }]]);
  eq('staff: toast tạo + cập nhật', r.toasts.slice(-2), ['Đã tạo mã STAFF1', 'Đã cập nhật mã FULL20']);

  r = setup();
  await r.api.load(1, ['voucher:read']); await wait();
  const nRead = r.calls.length;
  r.get('vch-add').click(); await wait();
  eq('không có voucher:write: bấm nút Tạo (ẩn) không mở modal, không gọi API, không có nút Sửa',
    [isOpen(r), r.calls.length, rows(r).map(btnTexts).flat()], [false, nRead, []]);
  r = setup();
  await r.api.load(1, ['voucher:read', 'voucher:manage']); await wait();
  eq('voucher:manage nhưng thiếu voucher:write: không có nút Sửa', rows(r).map(btnTexts)[3], ['Ngưng', 'Xoá']);
  r.get('vch-add').click(); await wait();
  check('voucher:manage nhưng thiếu voucher:write: không mở modal', !isOpen(r));

  r = setup();
  const U = r.util;
  eq('util.normalizeCode', [U.normalizeCode(' ab c 1 '), U.normalizeCode(null)], ['ABC1', '']);
  eq('util.changedFields so theo giá trị đã chuyển', U.changedFields({ label: 'a', percent_off: 5, max_items: null }, { label: 'a', percent_off: 6, max_items: 3 }),
    { percent_off: 5, max_items: null });
  eq('util.toPayload: 0 -> null ở 5 ô số, percent giữ số', U.toPayload(Object.assign({}, VALID, { max_discount: '0', min_items: ' 0 ', max_items: '7', usage_limit: '0',
    per_customer_limit: '0' }), FIELD_IDS), { code: 'SUMMER20', percent_off: 20, label: 'Hè rực rỡ', max_discount: null, audience: 'all', min_items: null,
    max_items: 7, usage_limit: null, per_customer_limit: null });
  eq('util.validateVoucher: chỉ kiểm các ô được truyền', U.validateVoucher(Object.assign({}, EMPTY, { label: 'x', percent_off: '9' }), ['label', 'percent_off']), {});

  const SEGS = ['walkin', 'occasional', 'loyal'];
  const selectHtml = (html.match(/<select id="vch-f-audience"[^>]*>([\s\S]*?)<\/select>/) || ['', ''])[1];
  const options = [...selectHtml.matchAll(/<option\b[^>]*>/g)].map(m => m[0]);
  eq('đối tượng: đúng 6 lựa chọn, đúng thứ tự, mỗi lựa chọn có data-i18n đúng khoá',
    options.map(o => [(o.match(/value="([^"]*)"/) || [])[1], (o.match(/data-i18n="([^"]*)"/) || [])[1]]),
    ['all', 'new', 'returning', ...SEGS].map(a => [a, 'admVch.aud.' + a]));
  eq('đối tượng: chữ mặc định của 3 nhóm trong markup', SEGS.map(a => (selectHtml.match(new RegExp('value="' + a + '" data-i18n="admVch\\.aud\\.' + a + '">([^<]+)<')) || [])[1]),
    ['Khách vãng lai', 'Khách đến không thường xuyên', 'Khách hàng thân thiết']);
  eq('khoá tên 3 nhóm: VI / EN', SEGS.map(a => [UI.vi['admVch.aud.' + a], UI.en['admVch.aud.' + a]]),
    [['Khách vãng lai', 'Walk-in customers'], ['Khách đến không thường xuyên', 'Occasional customers'], ['Khách hàng thân thiết', 'Loyal customers']]);
  check('danh sách đối tượng khai một nơi, không còn so sánh audience viết tay',
    (src.match(/var AUDIENCES = \['all', 'new', 'returning', 'walkin', 'occasional', 'loyal'\];/g) || []).length === 1
    && (src.match(/AUDIENCES\.indexOf\(/g) || []).length === 2 && !/(audience|value) [!=]== '(all|new|returning|walkin|occasional|loyal)'/.test(src));

  eq('util.validateVoucher: nhận đủ 6 đối tượng', ['all', 'new', 'returning', ...SEGS].map(a => U.validateVoucher({ audience: a }, ['audience'])),
    [{}, {}, {}, {}, {}, {}]);
  eq('util.validateVoucher: chặn đối tượng lạ', ['', 'vip', 'LOYAL', ' loyal', 'walk-in', 'toString', null, undefined]
    .map(a => U.validateVoucher({ audience: a }, ['audience'])), Array(8).fill({ audience: { key: 'admVch.v.audience' } }));
  eq('util.conditionLines: tên nhóm ở cột điều kiện, giá trị lạ không hiện', SEGS.concat(['vip', null]).map(a => U.conditionLines(base({ audience: a })).map(U.lineText)),
    [['Khách vãng lai'], ['Khách đến không thường xuyên'], ['Khách hàng thân thiết'], [], []]);

  const SEGV = SEGS.map((a, i) => base({ id: 40 + i, code: 'NHOM' + a.toUpperCase(), label: 'Mã nhóm ' + i, percent_off: 10 + i, audience: a,
    min_items: i === 1 ? 2 : null }));
  for (const lang of ['vi', 'en']) {
    r = setup({ lang, responder: () => resp(200, listBody(SEGV)) });
    await r.api.load(1, ADMIN); await wait();
    eq('bảng admin (' + lang + '): cột điều kiện hiện đúng tên nhóm', SEGV.map(v => cells(rowOf(r, v.id)).conditions), lang === 'vi'
      ? [['Khách vãng lai'], ['Khách đến không thường xuyên', 'Từ 2 sản phẩm'], ['Khách hàng thân thiết']]
      : [['Walk-in customers'], ['Occasional customers', 'At least 2 items'], ['Loyal customers']]);
  }
  r = setup({ responder: () => resp(200, listBody(SEGV)) });
  await r.api.load(1, ADMIN); await wait();
  r.i18n.current = 'en'; r.doc.fire('langchange');
  eq('đổi VI sang EN: tên nhóm đổi theo', SEGV.map(v => cells(rowOf(r, v.id)).conditions[0]), ['Walk-in customers', 'Occasional customers', 'Loyal customers']);

  for (const a of SEGS) {
    r = await openCreate();
    fill(r, Object.assign({}, VALID, { audience: a }));
    ROUTE(r, { POST: () => resp(201, { status: 'ok', voucher: base({ id: 50, code: 'SUMMER20', label: 'Hè rực rỡ', percent_off: 20, audience: a }) }) });
    submit(r); await wait();
    eq('tạo voucher nhóm ' + a + ': POST gửi đúng audience', [allErrs(r), writes(r).map(c => [c.method, c.url, c.body])],
      [{}, [['POST', '/api/admin/vouchers', { code: 'SUMMER20', percent_off: 20, label: 'Hè rực rỡ', max_discount: 200000, audience: a,
        min_items: 1, max_items: 5, usage_limit: 100, per_customer_limit: 1 }]]]);
  }

  for (const [i, a] of SEGS.entries()) {
    const v = SEGV[i], other = SEGS[(i + 1) % 3];
    r = setup({ responder: () => resp(200, listBody(SEGV)) });
    await r.api.load(1, ADMIN); await wait();
    ROUTE(r, { ['GET /api/admin/vouchers/' + v.id]: () => resp(200, { status: 'ok', voucher: v }),
      PUT: () => resp(200, { status: 'ok', voucher: Object.assign({}, v, { audience: other }) }), GET: () => resp(200, listBody(SEGV)) });
    btn(rowOf(r, v.id), 'Sửa').click(); await wait();
    eq('sửa voucher nhóm ' + a + ': form chọn đúng nhóm đang lưu', [isOpen(r), r.get('vch-f-audience').value], [true, a]);
    const n0 = r.calls.length;
    submit(r); await wait();
    eq('sửa voucher nhóm ' + a + ': không đổi gì -> không gọi API', [r.get('vch-modal-err').textContent, r.calls.length], ['Chưa có thay đổi nào', n0]);
    fill(r, { label: 'Mô tả khác' });
    submit(r); await wait();
    eq('sửa voucher nhóm ' + a + ': chỉ đổi mô tả -> không gửi audience', writes(r).map(c => c.body), [{ label: 'Mô tả khác' }]);
    btn(rowOf(r, v.id), 'Sửa').click(); await wait();
    r.get('vch-f-audience').value = other;
    r.get('vch-form').fire('change', { target: r.get('vch-f-audience') });
    submit(r); await wait();
    eq('sửa voucher nhóm ' + a + ': đổi sang ' + other + ' -> PUT gửi đúng audience', writes(r).slice(1).map(c => [c.method, c.url, c.body]),
      [['PUT', '/api/admin/vouchers/' + v.id, { audience: other }]]);
  }
  r = setup({ responder: () => resp(200, listBody([D1])) });
  await r.api.load(1, ADMIN); await wait();
  ROUTE(r, { 'GET /api/admin/vouchers/1': () => resp(200, { status: 'ok', voucher: D1 }), PUT: () => resp(200, { status: 'ok', voucher: D1 }),
    GET: () => resp(200, listBody([D1])) });
  btn(rowOf(r, 1), 'Sửa').click(); await wait();
  r.get('vch-f-audience').value = 'vip';
  r.get('vch-form').fire('change', { target: r.get('vch-f-audience') });
  submit(r); await wait();
  eq('form gửi đối tượng lạ -> lỗi dưới ô đối tượng, không gọi API', [fieldErr(r, 'audience'), writes(r).length], ['Chọn đối tượng áp dụng', 0]);

  const NAV = [...html.matchAll(/<button type="button" class="adm-nav-item[^"]*" data-nav="([a-z]+)"(?: data-perm="([a-z_:|]+)")?/g)].map(m => [m[1], m[2] || null]);
  function setupAdmin(me) {
    const doc = makeDoc(), g = id => doc.getElementById(id), calls = [];
    const navs = NAV.map(([nav, perm]) => { const b = El('button'); b.classList.add('adm-nav-item'); b.setAttribute('data-nav', nav);
      if (perm) b.setAttribute('data-perm', perm); if (nav === 'dashboard') { b.classList.add('active'); b.setAttribute('aria-current', 'page'); } return b; });
    doc._qsa['.adm-nav-item'] = navs; doc._qsa['[data-perm]'] = navs;
    doc.querySelector = s => s === '.adm-nav-item.active' ? navs.find(x => x.classList.contains('active')) || null : null;
    let auth;
    const i18n = load('i18n.js').win.__i18n; i18n.current = 'vi';
    load('admin.js', { doc, deps: ['routes.js', 'utils-format.js', 'order-shipping.js', 'utils-i18n.js', 'order-payment.js', 'admin-vouchers.js'],
      globals: { setTimeout: () => 0, clearTimeout() {}, fetch: async () => ({ json: async () => [] }) },
      window: { location: { href: 'admin.html', pathname: '/admin.html', search: '' }, __i18n: i18n,
        AuthHelper: { onChange(fn) { auth = fn; }, apiFetch(u) { calls.push(u);
          const data = u === '/api/me' ? me : u.startsWith('/api/admin/vouchers') ? listBody(ALL)
            : { orders: [], products: [], users: [], total: 0, total_pages: 1, current: {}, dailyRevenue: [] };
          return Promise.resolve({ ok: true, status: 200, json: async () => data }); } } } });
    doc.fire('DOMContentLoaded');
    return { calls, navs, nav: key => navs.find(x => x.getAttribute('data-nav') === key),
      login: async () => { auth({ uid: 'u1' }); await wait(50); } };
  }
  let a = setupAdmin({ role: 'staff', permissions: ['order:read', 'flash:read'] }); await a.login();
  check('nút nav Mã giảm giá ẩn khi không có voucher:read', a.nav('vouchers').hidden === true && a.nav('orders').hidden === false);
  a = setupAdmin(staffMe()); await a.login();
  check('staff có voucher:read: nút nav hiện', a.nav('vouchers').hidden === false);
  a.nav('vouchers').click(); await wait(20);
  check('bấm nav -> gọi API danh sách mã giảm giá', a.calls.some(u => u.startsWith('/api/admin/vouchers?page=1&limit=20&status=all')));
})();
