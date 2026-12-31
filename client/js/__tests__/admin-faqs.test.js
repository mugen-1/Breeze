const fs = require('fs');
const path = require('path');
const { check, eq, note } = require('./helpers/assert');
const { load, wait } = require('./helpers/sandbox');
const { makeDoc, El } = require('./helpers/dom');
const { adminMe, staffMe } = require('./helpers/me');
const { FAQ_GROUPS, FIELDS: SERVER_FIELDS, QUESTION_MAX, ANSWER_MAX, ORDER_MAX, parseFaqInput } = require('../../../server/lib/faqs');

const ROOT = path.join(__dirname, '..', '..');
const read = rel => {
  const file = path.join(ROOT, rel);
  if (!fs.existsSync(file)) throw new Error('KHÔNG đọc được ' + rel + ' — test phải FAIL, không skip');
  return fs.readFileSync(file, 'utf8');
};
const html = read('admin.html'), src = read('js/admin-faqs.js'), css = read('css/admin-faqs.css'), adminJs = read('js/admin.js');
const tokens = read('css/tokens.css');
console.log('admin-faqs.js');

const XSS = '<img src=x onerror=alert(1)>';
const FIELD_IDS = ['group_code', 'display_order', 'question_vi', 'answer_vi', 'question_en', 'answer_en'];
const REQUIRED = ['group_code', 'display_order', 'question_vi', 'answer_vi'];
const GROUP_VI = { returns: 'Đổi trả', shipping: 'Giao hàng', orders: 'Đơn hàng và thanh toán', shopping: 'Mua sắm và ưu đãi', account: 'Tài khoản' };
const GROUP_EN = { returns: 'Returns', shipping: 'Delivery', orders: 'Orders and payment', shopping: 'Shopping and offers', account: 'Account' };
const resp = (status, body) => ({ ok: status >= 200 && status < 300, status, json: async () => body });
const faq = over => Object.assign({ question_en: null, answer_en: null, created_at: '2026-12-29T01:00:00.000Z', updated_at: null }, over);
const F1 = faq({ id: 1, group_code: 'returns', display_order: 10, question_vi: 'Đổi hàng thế nào?', answer_vi: 'Dòng một\nDòng hai', question_en: 'How to exchange?', answer_en: 'Line one' });
const F2 = faq({ id: 2, group_code: 'orders', display_order: 0, question_vi: 'Câu ' + XSS, answer_vi: 'Đáp ' + XSS });
const ALL = [F1, F2];
const listBody = (list, extra) => Object.assign({ status: 'ok', page: 1, limit: 20, total: list.length, totalPages: list.length ? 1 : 0, faqs: list }, extra || {});
const ADMIN = adminMe().permissions, STAFF = staffMe().permissions;
const LIST1 = '/api/admin/faqs?page=1&limit=20';

function setup(opts) {
  opts = opts || {};
  const doc = makeDoc(); doc.body.classList.add('adm-authed');
  const nav = El('button'); doc._qs['.adm-nav-item[data-nav="faqs"]'] = nav;
  const i18n = load('i18n.js').win.__i18n; i18n.current = opts.lang || 'vi';
  const calls = [], toasts = [];
  let responder = opts.responder || (() => resp(200, listBody(ALL)));
  const r = load('admin-faqs.js', { doc, deps: ['utils-i18n.js'],
    window: { __i18n: i18n, ProfileToast: (msg, ok) => toasts.push([msg, ok !== false]),
      AuthHelper: { apiFetch: (url, o) => { calls.push({ url, method: (o && o.method) || 'GET', body: o && o.body ? JSON.parse(o.body) : null });
        try { return Promise.resolve(responder(url, o)); } catch (e) { return Promise.reject(e); } } } } });
  doc.fire('DOMContentLoaded');
  const get = id => doc.getElementById(id);
  const out = { ...r, doc, get, nav, i18n, calls, toasts, focused: null, api: r.win.BreezeAdminFaqs, util: r.win.BreezeAdminFaqs.util,
    respond: fn => { responder = fn; } };
  FIELD_IDS.map(f => 'faq-f-' + f).concat(['faq-add', 'faq-cancel', 'faq-save', 'faq-confirm-cancel', 'faq-confirm-ok']).forEach(id => {
    get(id).focus = () => { out.focused = id; };
  });
  nav.focus = () => { out.focused = 'nav'; };
  get('faq-body').querySelector = s => {
    const m = s.match(/^tr\[data-faq-id="(\d+)"\]$/), row = m && rowOf(out, m[1]);
    if (row) row.querySelector = () => { const b = buttons(row)[0]; if (b) b.focus = () => { out.focused = 'edit-' + m[1]; }; return b || null; };
    return row || null;
  };
  return out;
}
const walk = (n, fn) => { fn(n); (n.children || []).forEach(c => walk(c, fn)); };
const allText = n => (n.textContent || '') + (n.children || []).map(allText).join('');
const findAll = (root, pred) => { const out = []; walk(root, n => { if (pred(n)) out.push(n); }); return out; };
const rows = r => r.get('faq-body').children.filter(row => row.getAttribute('data-faq-id') !== null);
const rowOf = (r, id) => rows(r).find(x => x.getAttribute('data-faq-id') === String(id));
const buttons = row => findAll(row, n => n.tagName === 'BUTTON');
const btnTexts = row => buttons(row).map(b => b.textContent);
const btn = (row, text) => buttons(row).find(b => b.textContent === text);
const lastCall = r => r.calls[r.calls.length - 1];
const writes = r => r.calls.filter(c => c.method !== 'GET');
const isOpen = (r, id) => r.get(id || 'faq-modal').classList.contains('open');
const submit = r => r.get('faq-form').fire('submit');
const formValues = r => Object.fromEntries(FIELD_IDS.map(f => [f, r.get('faq-f-' + f).value]));
const fieldErr = (r, f) => r.get('faq-e-' + f).hidden ? null : r.get('faq-e-' + f).textContent;
const allErrs = r => Object.fromEntries(FIELD_IDS.map(f => [f, fieldErr(r, f)]).filter(x => x[1] !== null));
const invalid = r => FIELD_IDS.filter(f => r.get('faq-f-' + f).getAttribute('aria-invalid') === 'true');
const general = r => r.get('faq-modal-err').style.display === 'block' ? r.get('faq-modal-err').textContent : null;
const confirmErr = r => r.get('faq-confirm-err').style.display === 'block' ? r.get('faq-confirm-err').textContent : null;
const typeIn = (r, f, value) => { r.get('faq-f-' + f).value = value; r.get('faq-form').fire('input', { target: r.get('faq-f-' + f) }); };
const fill = (r, values) => Object.keys(values).forEach(k => typeIn(r, k, values[k]));
const route = (r, map) => r.respond((url, o) => {
  const m = (o && o.method) || 'GET', fn = map[m + ' ' + url.split('?')[0]] || map[m];
  return fn ? fn(url, o) : resp(200, listBody(ALL));
});
const opened = async (perms, opts) => { const r = setup(opts); await r.api.load(1, perms || ADMIN); await wait(); return r; };
const openCreate = async () => { const r = await opened(); r.get('faq-add').click(); return r; };
const openEdit = async fresh => {
  const r = await opened();
  route(r, { 'GET /api/admin/faqs/1': () => resp(200, { status: 'ok', faq: fresh || F1 }) });
  btn(rowOf(r, 1), 'Sửa').click(); await wait();
  return r;
};
const openDelete = async (id, opts) => { const r = await opened(ADMIN, opts); btn(rowOf(r, id), 'Xoá').click(); return r; };
const VALID = { group_code: 'shipping', display_order: '30', question_vi: 'Bao lâu nhận hàng?', answer_vi: 'Từ 1 đến 5 ngày', question_en: '', answer_en: '' };
const VALID_BODY = { group_code: 'shipping', display_order: 30, question_vi: 'Bao lâu nhận hàng?', answer_vi: 'Từ 1 đến 5 ngày', question_en: null, answer_en: null };

(async function () {
  const block = (start, end) => { const i = html.indexOf(start); return i < 0 ? '' : html.slice(i, html.indexOf(end, i)); };
  const section = block('<section id="view-faqs"', '</section>');
  const modal = block('id="faq-modal"', 'id="faq-confirm"');
  const confirm = block('id="faq-confirm"', 'id="fls-modal"');
  const markup = section + modal + confirm;

  const ids = [...src.matchAll(/\$\('(faq-[a-z_-]+)'\)/g)].map(m => m[1]).concat(FIELD_IDS.flatMap(f => ['faq-f-' + f, 'faq-e-' + f]));
  eq('mọi id script dùng có đúng một lần trong admin.html', [...new Set(ids)].filter(id => html.split('id="' + id + '"').length !== 2), []);
  check('mục menu nằm ngay dưới Yêu thích: data-nav, data-perm, aria-controls, icon',
    /data-i18n="admWish\.title">Yêu thích<\/span>\s*<\/button>\s*<button type="button" class="adm-nav-item" data-nav="faqs" data-perm="faq:read" aria-controls="view-faqs">\s*<i class="fa fa-question-circle-o" aria-hidden="true"><\/i> <span data-i18n="admFaq\.title">Câu hỏi thường gặp<\/span>\s*<\/button>\s*<\/div>/.test(html));
  check('view ẩn mặc định, h1 nhận được focus', /^<section id="view-faqs" style="display:none;" aria-labelledby="faq-title">\s*<h1 class="adm-page-title" tabindex="-1" id="faq-title"/.test(section));
  eq('bảng 5 cột đúng thứ tự', [...section.matchAll(/<th scope="col"[^>]*>([^<]+)</g)].map(m => m[1]), ['Nhóm', 'Thứ tự', 'Câu hỏi', 'Câu trả lời', 'Thao tác']);
  check('nút Thêm câu hỏi cần faq:write', /id="faq-add" data-perm="faq:write"/.test(section));
  const optionsOf = (s, id) => [...block('<select id="' + id + '"', '</select>').matchAll(/<option value="([^"]*)" data-i18n="([^"]+)">([^<]+)</g)].map(m => [m[1], m[2], m[3]]);
  const groupOptions = FAQ_GROUPS.map(g => [g, 'faq.group.' + g, GROUP_VI[g]]);
  eq('ô lọc nhóm: Tất cả + 5 nhóm khớp server', optionsOf(html, 'faq-group'), [['', 'admFaq.groupAll', 'Tất cả']].concat(groupOptions));
  eq('ô chọn nhóm trong form: Chọn nhóm + 5 nhóm khớp server', optionsOf(html, 'faq-f-group_code'), [['', 'admFaq.groupPick', 'Chọn nhóm']].concat(groupOptions));
  eq('thứ tự ô trong form', [...modal.matchAll(/<(?:input|select|textarea)[^>]*id="faq-f-([a-z_]+)"/g)].map(m => m[1]), FIELD_IDS);
  eq('form phủ đúng các trường của server', FIELD_IDS.slice().sort(), SERVER_FIELDS.slice().sort());
  check('câu hỏi là input text maxlength 300, câu trả lời là textarea maxlength 2000',
    ['vi', 'en'].every(l => new RegExp('<input type="text" id="faq-f-question_' + l + '" maxlength="' + QUESTION_MAX + '"').test(modal)
      && new RegExp('<textarea id="faq-f-answer_' + l + '" maxlength="' + ANSWER_MAX + '"').test(modal)));
  check('ô Thứ tự là number 0–9999', new RegExp('<input type="number" id="faq-f-display_order" min="0" max="' + ORDER_MAX + '" step="1"').test(modal));
  eq('chỉ 4 ô bắt buộc có dấu * và required', FIELD_IDS.filter(f => {
    const part = modal.slice(modal.indexOf('<label for="faq-f-' + f + '"'), modal.indexOf('id="faq-e-' + f + '"', modal.indexOf('<label for="faq-f-' + f + '"')));
    const star = part.includes('class="req"'), required = part.includes('aria-required="true"');
    if (star !== required) throw new Error('lệch * và required ở ' + f);
    return star;
  }), REQUIRED);
  check('ghi chú nằm dưới ô Thứ tự và dưới phần tiếng Anh, có aria-describedby',
    /id="faq-e-display_order" hidden><\/p>\s*<p class="hint" id="faq-order-hint" data-i18n="admFaq\.orderHint">Số nhỏ hiển thị trước<\/p>/.test(modal)
    && /id="faq-e-answer_en" hidden><\/p>\s*<p class="hint" id="faq-en-hint" data-i18n="admFaq\.enHint">Để trống thì khách xem tiếng Anh sẽ thấy bản tiếng Việt<\/p>/.test(modal)
    && modal.includes('aria-describedby="faq-e-display_order faq-order-hint"') && modal.includes('aria-describedby="faq-e-answer_en faq-en-hint"'));
  check('modal và hộp xoá có role, aria-modal, nhãn, hộp lỗi role=alert',
    /^id="faq-modal" role="dialog" aria-modal="true" aria-labelledby="faq-modal-title"/.test(modal) && /id="faq-modal-err" role="alert"/.test(modal)
    && /^id="faq-confirm" role="alertdialog" aria-modal="true" aria-labelledby="faq-confirm-title" aria-describedby="faq-confirm-msg"/.test(confirm)
    && /id="faq-confirm-err" role="alert"/.test(confirm));
  check('nút Lưu nằm ngoài vùng cuộn và gửi đúng form', /<\/form>\s*<div class="modal-foot">[\s\S]*type="submit" form="faq-form"[^>]*id="faq-save"/.test(modal));
  check('CSS nạp ngay sau admin-wishlist.css; script sau admin-wishlist.js và trước admin.js',
    html.includes('<link rel="stylesheet" href="css/admin-wishlist.css">\n    <link rel="stylesheet" href="css/admin-faqs.css">')
    && html.includes('<script src="js/admin-wishlist.js"></script>\n    <script src="js/admin-faqs.js"></script>') && html.indexOf('js/admin-faqs.js') < html.indexOf('js/admin.js"'));
  check('script không dùng innerHTML / confirm() / alert() / eval', !/innerHTML|insertAdjacent|\bconfirm\(|\balert\(|\beval\(|new Function/.test(src));
  check('script và CSS không có chú thích, markup không có chú thích', !/\/\*|(^|\s)\/\/\s/m.test(src) && !/\/\*/.test(css) && !/<!--/.test(markup));
  check('markup không handler inline, chỉ một style display:none của section', !/\son[a-z]+=/.test(markup) && markup.split('style=').length === 2);
  check('CSS không hardcode màu, mọi biến có trong tokens.css', !/#[0-9a-f]{3,8}\b(?=[^{}]*;)|rgba?\(|hsla?\(/i.test(css.replace(/#(faq|view)-/g, '.'))
    && [...css.matchAll(/var\((--[a-z-]+)\)/g)].every(m => tokens.includes(m[1] + ':')));
  check('CSS: câu trả lời tối đa 2 dòng', /\.faq-answer-text \{[^}]*-webkit-line-clamp:2;[^}]*overflow:hidden;/.test(css));
  check('CSS: form cuộn bên trong hộp có chiều cao tối đa', /\.faq-card \{[^}]*flex-direction:column; max-height:/.test(css) && /#faq-form \{[^}]*min-height:0; overflow-y:auto;/.test(css));
  check('CSS: [hidden] thắng display trong trang và 2 hộp', /#view-faqs \[hidden\], #faq-modal \[hidden\], #faq-confirm \[hidden\] \{ display:none !important; \}/.test(css));
  check('admin.html: UTF-8 không BOM, chỉ xuống dòng LF', html.charCodeAt(0) !== 0xFEFF && !html.includes('\r'));
  check('admin.js: NAV_VIEWS, showView truyền bản sao quyền, langchange không nạp lại, mất quyền thì reset',
    /faqs: 'view-faqs'/.test(adminJs) && /t === 'faqs' && window\.BreezeAdminFaqs\) window\.BreezeAdminFaqs\.load\(1, _perms\.slice\(\)\)/.test(adminJs)
    && /case 'faqs': break;/.test(adminJs) && /which !== 'panel' && window\.BreezeAdminFaqs\) window\.BreezeAdminFaqs\.reset\(\)/.test(adminJs));

  let r = setup();
  const UI = r.i18n.UI;
  const used = new Set([...src.matchAll(/'(admFaq\.[A-Za-z_.]+)'/g)].map(m => m[1])
    .concat([...markup.matchAll(/data-i18n(?:-[a-z]+)?="([^"]+)"/g)].map(m => m[1]))
    .concat(FAQ_GROUPS.map(g => 'faq.group.' + g)).concat(['com.loading', 'com.cancel', 'adm.pgPage']));
  eq('mọi khoá đang dùng có đủ VI và EN, không rỗng',
    [...used].filter(k => typeof UI.vi[k] !== 'string' || !UI.vi[k].trim() || typeof UI.en[k] !== 'string' || !UI.en[k].trim()), []);
  const own = lang => Object.keys(UI[lang]).filter(k => /^(admFaq|faq\.group)\./.test(k)).sort();
  eq('khoá admFaq.* và faq.group.* giống nhau ở VI và EN', own('vi'), own('en'));
  eq('không có khoá admFaq thừa', own('vi').filter(k => !used.has(k)), []);
  const ph = s => [...String(s).matchAll(/\{(\w+)\}/g)].map(m => m[1]).sort().join(',');
  eq('placeholder giống nhau VI/EN', [...used].filter(k => ph(UI.vi[k]) !== ph(UI.en[k])), []);
  eq('5 mã nhóm khớp server/lib/faqs.js', [...r.util.GROUPS], [...FAQ_GROUPS]);
  eq('tên nhóm VI', Object.fromEntries(FAQ_GROUPS.map(g => [g, UI.vi['faq.group.' + g]])), GROUP_VI);
  eq('tên nhóm EN', Object.fromEntries(FAQ_GROUPS.map(g => [g, UI.en['faq.group.' + g]])), GROUP_EN);
  eq('ghi chú EN đúng câu', [UI.en['admFaq.orderHint'], UI.en['admFaq.enHint']],
    ['Smaller numbers appear first', 'If left blank, English visitors will see the Vietnamese version']);
  note(used.size + ' khoá kiểm VI/EN');

  const E = r.util.serverError;
  eq('serverError: mã lỗi server, 403, mã lạ, lỗi mạng', [E(404, { code: 'FAQ_NOT_FOUND' }, 'save'), E(400, { code: 'FAQ_INVALID_INPUT' }, 'save'), E(403, { code: 'FORBIDDEN' }, 'delete'),
    E(500, { code: 'FAQ_ADMIN_ERROR' }, 'load'), E(500, null, 'save'), E(0, null, 'delete'), E(400, { code: 'toString' }, 'save')],
    ['admFaq.err.notFound', 'admFaq.err.invalid', 'admFaq.err.forbidden', 'admFaq.err.load', 'admFaq.err.save', 'admFaq.err.delete', 'admFaq.err.save']);

  let release;
  r = setup({ responder: () => new Promise(res => { release = () => res(resp(200, listBody(ALL))); }) });
  r.api.load(1, ADMIN);
  eq('đang tải: dòng Đang tải, aria-busy, nút trang khoá', [allText(r.get('faq-body')), r.get('faq-body').getAttribute('aria-busy'), r.get('faq-prev').disabled, r.get('faq-next').disabled],
    [UI.vi['com.loading'], 'true', true, true]);
  release(); await wait();
  eq('gọi 1 request, chọn Tất cả thì không gửi group', r.calls.map(c => [c.method, c.url]), [['GET', LIST1]]);
  eq('các cột hiện bản VI, đúng thứ tự server trả', rows(r).map(x => x.children.slice(0, 4).map(allText)),
    [['Đổi trả', '10', 'Đổi hàng thế nào?', 'Dòng một\nDòng hai'], ['Đơn hàng và thanh toán', '0', 'Câu ' + XSS, 'Đáp ' + XSS]]);
  check('chuỗi <img onerror> hiện nguyên chữ, không tạo phần tử IMG, không innerHTML', allText(r.get('faq-body')).includes(XSS)
    && findAll(r.get('faq-body'), n => n.tagName === 'IMG' || n.innerHTML !== '').length === 0);
  check('câu trả lời nằm trong khối cắt 2 dòng', rows(r)[0].children[3].children[0].className === 'faq-answer-text');
  eq('admin: Sửa + Xoá, thấy nút Thêm', [rows(r).map(btnTexts), r.get('faq-add').hidden], [[['Sửa', 'Xoá'], ['Sửa', 'Xoá']], false]);
  eq('nút có aria-label kèm câu hỏi và trỏ đúng hộp', buttons(rowOf(r, 1)).map(b => [b.getAttribute('aria-label'), b.getAttribute('aria-controls')]),
    [['Sửa câu hỏi: Đổi hàng thế nào?', 'faq-modal'], ['Xoá câu hỏi: Đổi hàng thế nào?', 'faq-confirm']]);

  r = await opened(STAFF);
  eq('staff: chỉ có Sửa, không có Xoá, thấy nút Thêm', [rows(r).map(btnTexts), r.get('faq-add').hidden], [[['Sửa'], ['Sửa']], false]);
  r = await opened(['faq:read']);
  eq('chỉ faq:read: không nút thao tác, ẩn nút Thêm', [rows(r).map(btnTexts), r.get('faq-add').hidden], [[[], []], true]);
  r.get('faq-add').click();
  check('chỉ faq:read: không mở được form', !isOpen(r));
  r = await opened(['product:read']);
  eq('không có faq:read: không gọi API', r.calls.length, 0);

  r = await opened(ADMIN, { responder: () => resp(200, listBody(ALL, { total: 45, totalPages: 3 })) });
  eq('phân trang: hiện, Trước khoá, Sau mở', [r.get('faq-pager').hidden, r.get('faq-prev').disabled, r.get('faq-next').disabled, r.get('faq-page').textContent.endsWith('1 / 3')], [false, true, false, true]);
  r.respond(() => resp(200, listBody(ALL, { page: 2, total: 45, totalPages: 3 })));
  r.get('faq-next').click(); await wait();
  eq('Sau -> page=2, cả hai nút mở', [lastCall(r).url, r.get('faq-prev').disabled, r.get('faq-next').disabled], ['/api/admin/faqs?page=2&limit=20', false, false]);
  r.get('faq-group').value = 'orders'; r.get('faq-group').fire('change'); await wait();
  eq('lọc nhóm: về trang 1', lastCall(r).url, LIST1 + '&group=orders');
  r.get('faq-q').value = '  đổi & trả '; r.get('faq-search-form').fire('submit'); await wait();
  eq('tìm: cắt khoảng trắng, mã hoá, giữ nhóm', lastCall(r).url, LIST1 + '&group=orders&q=' + encodeURIComponent('đổi & trả'));
  r.respond(() => resp(200, listBody([])));
  r.get('faq-search-form').fire('submit'); await wait();
  eq('có lọc mà rỗng', [allText(r.get('faq-body')), r.get('faq-pager').hidden], ['Không tìm thấy câu hỏi phù hợp', true]);
  r.get('faq-q').value = ''; r.get('faq-group').value = ''; r.get('faq-search-form').fire('submit'); r.get('faq-group').fire('change'); await wait();
  eq('không lọc mà rỗng', [allText(r.get('faq-body')), lastCall(r).url], ['Chưa có câu hỏi nào', LIST1]);
  for (const [name, fn] of [['500', () => resp(500, { status: 'error' })], ['mất mạng', () => { throw new Error('offline'); }], ['403', () => resp(403, { code: 'FORBIDDEN' })]]) {
    r = await opened(ADMIN, { responder: fn });
    const retry = findAll(r.get('faq-body'), n => n.tagName === 'BUTTON');
    eq('danh sách lỗi ' + name + ': báo lỗi + nút Thử lại', [allText(r.get('faq-body')), retry.length], ['Không tải được danh sách câu hỏi.Thử lại', 1]);
    r.respond(() => resp(200, listBody(ALL)));
    retry[0].click(); await wait();
    eq('Thử lại sau lỗi ' + name + ' -> có dữ liệu', rows(r).length, 2);
  }

  r = await opened();
  const slow = [];
  r.respond(url => new Promise(res => slow.push(() => res(resp(200, listBody(url.includes('group=orders') ? [F2] : [F1]))))));
  r.get('faq-group').value = 'returns'; r.get('faq-group').fire('change');
  r.get('faq-group').value = 'orders'; r.get('faq-group').fire('change');
  slow[1](); await wait(); slow[0](); await wait();
  eq('trả lời cũ về muộn không đè kết quả mới', rows(r).map(x => x.getAttribute('data-faq-id')), ['2']);

  r = await openCreate();
  eq('Thêm: form trống, tiêu đề, focus ô Nhóm, khoá cuộn nền, không gọi API', [isOpen(r), r.get('faq-modal-title').textContent, Object.values(formValues(r)), r.focused, r.doc.body.style.overflow, r.calls.length],
    [true, 'Thêm câu hỏi', ['', '', '', '', '', ''], 'faq-f-group_code', 'hidden', 1]);
  submit(r); await wait();
  const REQ = 'Không được để trống';
  eq('Lưu form trống: 4 ô bắt buộc đỏ, tiếng Anh không đỏ, focus ô đầu, không gửi', [allErrs(r), invalid(r), r.focused, writes(r).length],
    [Object.fromEntries(REQUIRED.map(f => [f, REQ])), REQUIRED, 'faq-f-group_code', 0]);
  typeIn(r, 'question_vi', 'x');
  eq('gõ vào ô nào thì chỉ lỗi ô đó mất', invalid(r), REQUIRED.filter(f => f !== 'question_vi'));
  for (const f of REQUIRED) {
    r = await openCreate();
    fill(r, Object.assign({}, VALID, { [f]: f === 'group_code' || f === 'display_order' ? '' : '  \n ' }));
    submit(r); await wait();
    eq('trống riêng ô ' + f, [allErrs(r), r.focused, writes(r).length], [{ [f]: REQ }, 'faq-f-' + f, 0]);
  }
  const ORDER_ERR = 'Nhập số nguyên từ 0 đến 9999';
  for (const v of ['-1', '1.5', '10000', '1e2', 'abc']) {
    r = await openCreate(); fill(r, Object.assign({}, VALID, { display_order: v })); submit(r); await wait();
    eq('thứ tự ' + v + ' bị chặn', [allErrs(r), writes(r).length], [{ display_order: ORDER_ERR }, 0]);
  }
  for (const [f, max] of [['question_vi', 300], ['question_en', 300], ['answer_vi', 2000], ['answer_en', 2000]]) {
    eq(f + ': ' + max + ' ký tự được, ' + (max + 1) + ' bị chặn', [Object.keys(r.util.validateFaq(Object.assign({}, VALID, { [f]: 'a'.repeat(max) }))),
      Object.keys(r.util.validateFaq(Object.assign({}, VALID, { [f]: 'a'.repeat(max + 1) })))], [[], [f]]);
  }
  eq('nhóm lạ bị chặn', Object.keys(r.util.validateFaq(Object.assign({}, VALID, { group_code: 'khac' }))), ['group_code']);
  for (const v of ['0', '9999']) {
    const p = r.util.toPayload(Object.assign({}, VALID, { display_order: v }));
    eq('thứ tự ' + v + ' hợp lệ, gửi number', [Object.keys(r.util.validateFaq(Object.assign({}, VALID, { display_order: v }))), p.display_order], [[], Number(v)]);
  }

  r = await openCreate();
  fill(r, Object.assign({}, VALID, { question_vi: '  Bao lâu nhận hàng? ', answer_vi: 'Dòng một\nDòng hai\n' }));
  route(r, { POST: () => new Promise(res => { release = () => res(resp(201, { status: 'ok', faq: faq({ id: 9 }) })); }) });
  submit(r); submit(r); r.get('faq-save').click(); submit(r);
  eq('bấm Lưu nhiều lần chỉ gửi 1 POST', writes(r).length, 1);
  eq('đang lưu: khoá nút và ô, chữ Đang lưu', [r.get('faq-save').disabled, r.get('faq-cancel').disabled, r.get('faq-save').textContent, FIELD_IDS.every(f => r.get('faq-f-' + f).disabled)], [true, true, 'Đang lưu…', true]);
  r.get('faq-modal').fire('keydown', { key: 'Escape' }); r.get('faq-cancel').click();
  check('đang lưu: Esc / Hủy không đóng', isOpen(r));
  const body = writes(r)[0].body;
  eq('POST gửi đủ 6 trường, giữ xuống dòng, ô tiếng Anh trống là null', [writes(r)[0].url, body],
    ['/api/admin/faqs', Object.assign({}, VALID_BODY, { answer_vi: 'Dòng một\nDòng hai' })]);
  const parsed = parseFaqInput(body);
  eq('bộ kiểm của server nhận nguyên body', Object.fromEntries(FIELD_IDS.map(f => [f, parsed[f]])), body);
  route(r, {}); release(); await wait();
  eq('201: đóng form, toast, về trang 1, focus nút Thêm, mở khoá cuộn', [isOpen(r), r.toasts, lastCall(r).url, r.focused, r.doc.body.style.overflow],
    [false, [['Đã thêm câu hỏi', true]], LIST1, 'faq-add', '']);

  r = await opened();
  btn(rowOf(r, 1), 'Sửa').focus = () => { r.focused = 'trigger'; };
  const FRESH = Object.assign({}, F1, { answer_vi: 'Mới nhất ' + XSS + '\nDòng hai', answer_en: null });
  route(r, { 'GET /api/admin/faqs/1': () => new Promise(res => { release = () => res(resp(200, { status: 'ok', faq: FRESH })); }) });
  const editBtn = btn(rowOf(r, 1), 'Sửa');
  editBtn.click(); editBtn.click();
  eq('Sửa: gọi GET /:id một lần, chưa mở khi chưa có dữ liệu', [r.calls.filter(c => c.url === '/api/admin/faqs/1').length, isOpen(r)], [1, false]);
  release(); await wait();
  eq('Sửa: điền dữ liệu mới nhất, null thành ô trống', [isOpen(r), r.get('faq-modal-title').textContent, formValues(r)],
    [true, 'Sửa câu hỏi', { group_code: 'returns', display_order: '10', question_vi: 'Đổi hàng thế nào?', answer_vi: FRESH.answer_vi, question_en: 'How to exchange?', answer_en: '' }]);
  const n = r.calls.length;
  submit(r); await wait();
  eq('không đổi gì: báo, không gọi API', [general(r), r.calls.length, isOpen(r)], ['Chưa có thay đổi nào', n, true]);
  typeIn(r, 'question_vi', ' Đổi hàng thế nào?  '); submit(r); await wait();
  eq('chỉ thêm khoảng trắng đầu / cuối vẫn là không đổi', [general(r), r.calls.length], ['Chưa có thay đổi nào', n]);
  r.get('faq-cancel').click();
  eq('Hủy: đóng, trả focus nút Sửa', [isOpen(r), r.focused], [false, 'trigger']);

  r = await openEdit();
  typeIn(r, 'display_order', '20');
  route(r, { 'PUT /api/admin/faqs/1': () => resp(200, { status: 'ok', faq: F1 }) });
  submit(r); await wait();
  eq('PUT gửi đủ 6 trường dù chỉ đổi 1', writes(r).map(c => [c.method, c.url, c.body]), [['PUT', '/api/admin/faqs/1',
    { group_code: 'returns', display_order: 20, question_vi: F1.question_vi, answer_vi: F1.answer_vi, question_en: F1.question_en, answer_en: F1.answer_en }]]);
  eq('PUT xong: đóng, toast, tải lại, focus nút Sửa của dòng đó', [isOpen(r), r.toasts, lastCall(r).url, r.focused], [false, [['Đã cập nhật câu hỏi', true]], LIST1, 'edit-1']);

  r = await openEdit();
  typeIn(r, 'question_en', '  '); typeIn(r, 'answer_en', '');
  route(r, { PUT: () => resp(200, { status: 'ok', faq: F1 }) });
  submit(r); await wait();
  eq('xoá trắng tiếng Anh thì gửi null', [writes(r)[0].body.question_en, writes(r)[0].body.answer_en], [null, null]);

  for (const [name, status, b, exp] of [
    ['403', 403, { code: 'FORBIDDEN' }, 'Tài khoản không có quyền thực hiện thao tác này.'],
    ['500', 500, { code: 'FAQ_ADMIN_ERROR', message: 'Câu server' }, 'Không tải được câu hỏi. Vui lòng thử lại.'],
    ['mất mạng', 0, null, 'Không tải được câu hỏi. Vui lòng thử lại.'],
    ['404', 404, { code: 'FAQ_NOT_FOUND' }, 'Câu hỏi này không còn tồn tại']]) {
    r = await opened();
    route(r, { 'GET /api/admin/faqs/1': () => { if (!status) throw new Error('offline'); return resp(status, b); } });
    btn(rowOf(r, 1), 'Sửa').click(); await wait();
    eq('tải chi tiết lỗi ' + name + ': không mở form, báo lỗi' + (status === 404 ? ', tải lại danh sách' : ''), [isOpen(r), r.toasts, r.calls.filter(c => c.url === LIST1).length],
      [false, [[exp, false]], status === 404 ? 2 : 1]);
    route(r, { 'GET /api/admin/faqs/1': () => resp(200, { status: 'ok', faq: F1 }) });
    btn(rowOf(r, 1), 'Sửa').click(); await wait();
    check('sau lỗi ' + name + ' vẫn mở lại được', isOpen(r));
  }

  for (const f of FIELD_IDS) {
    r = await openCreate(); fill(r, VALID); r.focused = null;
    route(r, { POST: () => resp(400, { status: 'error', code: 'FAQ_INVALID_INPUT', message: 'Câu server ' + XSS, field: f }) });
    submit(r); await wait();
    eq('lỗi server field ' + f + ' hiện đúng ô', [allErrs(r), r.focused, general(r), isOpen(r), formValues(r)], [{ [f]: 'Dữ liệu không hợp lệ' }, 'faq-f-' + f, null, true, VALID]);
  }
  for (const [name, status, b, exp] of [
    ['field lạ', 400, { code: 'FAQ_INVALID_INPUT', field: 'id' }, 'Dữ liệu không hợp lệ'],
    ['403', 403, { code: 'FORBIDDEN' }, 'Tài khoản không có quyền thực hiện thao tác này.'],
    ['404', 404, { code: 'FAQ_NOT_FOUND' }, 'Câu hỏi này không còn tồn tại'],
    ['500', 500, { code: 'FAQ_ADMIN_ERROR', message: 'Câu server' }, 'Không lưu được câu hỏi. Vui lòng thử lại.'],
    ['mất mạng', 0, null, 'Không lưu được câu hỏi. Vui lòng thử lại.']]) {
    r = await openEdit(); typeIn(r, 'answer_vi', 'Nội dung đang nhập');
    route(r, { PUT: () => { if (!status) throw new Error('offline'); return resp(status, b); } });
    submit(r); await wait();
    eq('lưu lỗi ' + name + ': vùng lỗi chung, giữ dữ liệu, mở khoá nút Lưu', [general(r), allErrs(r), isOpen(r), r.get('faq-f-answer_vi').value, r.get('faq-save').disabled],
      [exp, {}, true, 'Nội dung đang nhập', false]);
  }

  r = await openCreate();
  fill(r, Object.assign({}, VALID, { display_order: '', question_vi: 'Đang gõ dở' })); submit(r); await wait();
  r.i18n.current = 'en'; r.doc.fire('langchange');
  eq('đổi ngôn ngữ khi mở form: dịch tiêu đề, lỗi, nút; giữ chữ đang nhập', [r.get('faq-modal-title').textContent, allErrs(r), r.get('faq-save').textContent, formValues(r)],
    ['Add question', { display_order: 'This field is required' }, 'Save', Object.assign({}, VALID, { display_order: '', question_vi: 'Đang gõ dở' })]);
  eq('đổi ngôn ngữ: bảng vẽ lại từ dữ liệu đã tải, câu hỏi vẫn là bản VI, không gọi API', [rows(r).map(x => x.children[0].textContent), btnTexts(rows(r)[0]), rows(r)[0].children[2].textContent, r.calls.length],
    [['Returns', 'Orders and payment'], ['Edit', 'Delete'], F1.question_vi, 1]);

  const enter = { key: 'Enter', prevented: false, preventDefault() { this.prevented = true; } };
  r.get('faq-modal').fire('keydown', enter);
  eq('Enter trong modal không bị chặn và không gửi form', [enter.prevented, writes(r).length], [false, 0]);
  r.doc.activeElement = r.get('faq-save'); r.get('faq-modal').fire('keydown', { key: 'Tab' });
  eq('Tab ở nút cuối quay về ô đầu', r.focused, 'faq-f-group_code');
  r.doc.activeElement = r.get('faq-f-group_code'); r.get('faq-modal').fire('keydown', { key: 'Tab', shiftKey: true });
  eq('Shift+Tab ở ô đầu về nút Lưu', r.focused, 'faq-save');
  r.get('faq-modal').fire('keydown', { key: 'Escape' });
  eq('Esc đóng form, trả focus nút Thêm', [isOpen(r), r.focused], [false, 'faq-add']);

  r = await openDelete(2);
  eq('Xoá: mở hộp hỏi, hiện nguyên chữ câu hỏi, focus nút Hủy, chưa gọi DELETE', [isOpen(r, 'faq-confirm'), r.get('faq-confirm-msg').textContent, r.focused, writes(r).length],
    [true, 'Xoá câu hỏi "Câu ' + XSS + '"? Thao tác này không hoàn tác được.', 'faq-confirm-cancel', 0]);
  r.i18n.current = 'en'; r.doc.fire('langchange');
  eq('đổi ngôn ngữ khi mở hộp xoá', [r.get('faq-confirm-msg').textContent, r.get('faq-confirm-ok').textContent], ['Delete the question "Câu ' + XSS + '"? This cannot be undone.', 'Delete']);
  r.get('faq-confirm').fire('keydown', { key: 'Escape' });
  eq('Esc đóng hộp, không xoá', [isOpen(r, 'faq-confirm'), writes(r).length], [false, 0]);

  r = await openDelete(1);
  route(r, { DELETE: () => new Promise(res => { release = () => res(resp(200, { status: 'ok', id: 1 })); }) });
  r.get('faq-confirm-ok').click(); r.get('faq-confirm-ok').click();
  eq('bấm Xoá hai lần chỉ gửi 1 DELETE, khoá nút', [writes(r).map(c => [c.method, c.url]), r.get('faq-confirm-ok').disabled, r.get('faq-confirm-cancel').disabled], [[['DELETE', '/api/admin/faqs/1']], true, true]);
  r.get('faq-confirm').fire('keydown', { key: 'Escape' });
  check('đang xoá: Esc không đóng', isOpen(r, 'faq-confirm'));
  r.respond(() => resp(200, listBody([F2]))); release(); await wait();
  eq('xoá xong: đóng, toast, tải lại, focus nút Thêm', [isOpen(r, 'faq-confirm'), r.toasts, lastCall(r).url, r.focused], [false, [['Đã xoá câu hỏi', true]], LIST1, 'faq-add']);

  r = await opened(ADMIN, { responder: () => resp(200, listBody([F1], { page: 2, total: 21, totalPages: 2 })) });
  btn(rowOf(r, 1), 'Xoá').click();
  route(r, { DELETE: () => resp(200, { status: 'ok', id: 1 }) });
  r.get('faq-confirm-ok').click(); await wait();
  eq('xoá dòng cuối của trang 2 thì lùi về trang 1', lastCall(r).url, LIST1);

  r = await openDelete(1);
  route(r, { DELETE: () => resp(404, { status: 'error', code: 'FAQ_NOT_FOUND' }) });
  r.get('faq-confirm-ok').click(); await wait();
  eq('xoá gặp 404: báo không còn tồn tại, đóng hộp, tải lại', [r.toasts, isOpen(r, 'faq-confirm'), lastCall(r).url], [[['Câu hỏi này không còn tồn tại', false]], false, LIST1]);
  for (const [name, status, exp] of [['403', 403, 'Tài khoản không có quyền thực hiện thao tác này.'], ['500', 500, 'Không xoá được câu hỏi. Vui lòng thử lại.'], ['mất mạng', 0, 'Không xoá được câu hỏi. Vui lòng thử lại.']]) {
    r = await openDelete(1);
    route(r, { DELETE: () => { if (!status) throw new Error('offline'); return resp(status, { status: 'error' }); } });
    r.get('faq-confirm-ok').click(); await wait();
    eq('xoá lỗi ' + name + ': hộp vẫn mở, báo lỗi, bấm lại được', [isOpen(r, 'faq-confirm'), confirmErr(r), r.get('faq-confirm-ok').disabled, r.toasts], [true, exp, false, []]);
  }

  r = await openCreate(); fill(r, VALID);
  route(r, { POST: () => new Promise(res => { release = () => res(resp(201, { status: 'ok', faq: F1 })); }) });
  submit(r);
  r.doc.body.classList.remove('adm-authed'); r.api.reset();
  release(); await wait();
  eq('mất quyền giữa chừng: reset đóng form, xoá dữ liệu, bỏ qua trả lời muộn', [isOpen(r), rows(r).length, r.get('faq-add').hidden, Object.values(formValues(r)).join(''), r.toasts, r.doc.body.style.overflow],
    [false, 0, true, '', [], '']);
})();
