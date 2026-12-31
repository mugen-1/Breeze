const fs = require('fs');
const path = require('path');
const { check, eq } = require('./helpers/assert');
const { load, wait } = require('./helpers/sandbox');
const { makeTreeDoc } = require('./helpers/tree-dom');
const { FAQ_GROUPS } = require('../../../server/lib/faqs');
const PAGES = require('../../../server/lib/pages-config');

console.log('page-faq.js');

const ROOT = path.join(__dirname, '..', '..', '..');
const read = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8');
const VIEW = read('server/views/pages/faq.ejs'), SRC = read('client/js/page-faq.js'), CSS = read('client/css/faq.css');
const I18N = load('i18n.js').win.__i18n;
const XSS = '<img src=x onerror=alert(1)>';
const DEBOUNCE = 260;

const reply = (status, body) => ({ ok: status >= 200 && status < 300, status, json: () => Promise.resolve(body) });
const faq = (id, group, over) => Object.assign({ id, group_code: group, question_vi: 'Câu ' + id, answer_vi: 'Đáp ' + id, question_en: 'Question ' + id, answer_en: 'Answer ' + id }, over || {});
const FAQS = [
  faq(11, 'returns', { question_vi: 'Đổi size thế nào?', answer_vi: 'Dòng một\nDòng hai', question_en: 'How to exchange?', answer_en: 'First line' }),
  faq(12, 'returns'), faq(13, 'returns'), faq(14, 'returns', { question_vi: 'Hoàn tiền khi nào?', question_en: null, answer_en: '  ' }), faq(15, 'returns'),
  faq(21, 'shipping'), faq(22, 'shipping'), faq(23, 'shipping'),
  faq(31, 'account', { question_vi: 'Mở ' + XSS, answer_vi: 'Đáp ' + XSS, question_en: '', answer_en: null }),
];

function setup(opts) {
  opts = opts || {};
  const doc = makeTreeDoc(VIEW, { readyState: 'complete' });
  const calls = [];
  let respond = opts.respond || (() => reply(200, { status: 'ok', faqs: opts.faqs || FAQS }));
  I18N.current = opts.lang || 'vi';
  const win = { __i18n: I18N, API_BASE: opts.base || '' };
  if ('support' in opts) win.BreezeCustomerSupport = opts.support;
  const r = load('page-faq.js', { doc, window: win, globals: { fetch: function () { calls.push([].slice.call(arguments)); return Promise.resolve().then(() => respond()); } } });
  const byId = (id) => doc.getElementById(id);
  const out = Object.assign(r, {
    doc, calls, byId, respond: (fn) => { respond = fn; },
    shown: () => ['faq-loading', 'faq-error', 'faq-empty', 'faq-no-match', 'faq-groups'].filter((id) => !byId(id).hidden),
    groups: () => byId('faq-groups').querySelectorAll('.faq-group').filter((g) => !g.hidden),
    group: (code) => byId('faq-groups').querySelector('.faq-group[data-group="' + code + '"]'),
    q: (id) => byId('faq-q-' + id), a: (id) => byId('faq-a-' + id), more: (code) => byId('faq-m-' + code),
    click: (el) => doc.fire('click', { target: el }),
    lang: (l) => { I18N.current = l; doc.fire('langchange'); },
    type: async (v) => { byId('faq-search').value = v; byId('faq-search').fire('input'); await wait(DEBOUNCE); },
  });
  out.titles = () => out.groups().map((g) => g.querySelector('h2').textContent);
  out.visible = () => out.groups().flatMap((g) => g.querySelectorAll('.faq-item').filter((li) => !li.hidden).map((li) => Number(li.querySelector('button').getAttribute('data-faq-id'))));
  out.open = () => FAQS.map((f) => f.id).filter((id) => out.a(id) && !out.a(id).hidden);
  out.moreText = (code) => (out.more(code) && !out.more(code).hidden ? [out.more(code).textContent, out.more(code).getAttribute('aria-expanded')] : null);
  return out;
}
const ready = async (opts) => { const r = setup(opts); await wait(); return r; };

(async function () {
  eq('cau hinh trang', PAGES.faq, { view: 'faq', title: 'Câu hỏi thường gặp - BREEZE', i18nTitle: 'title.faq', bodyClass: 'sitehdr', pageCss: ['faq.css'], pageJs: ['page-faq.js'] });
  check('view: h1, o tim, khoi lien he, khong handler / style / script inline', /<h1[^>]*data-i18n="faq\.heading">Câu hỏi thường gặp<\/h1>/.test(VIEW)
    && /placeholder="Bạn cần hỗ trợ gì\?" data-i18n-ph="faq\.searchPh"/.test(VIEW) && /data-action="faq-chat"/.test(VIEW)
    && !/\son[a-z]+=|style=|<script|<!--/.test(VIEW));
  check('script khong innerHTML, khong gui token, khong chu thich', !/innerHTML|insertAdjacent|Authorization|AuthHelper|\/\*|(^|\s)\/\/\s/m.test(SRC));
  check('moi data-action co tien to faq-', [...(VIEW + SRC).matchAll(/data-action(?:="|', ')([a-z-]+)/g)].every((m) => m[1].startsWith('faq-')));
  check('CSS: khong hardcode mau, khong chu thich, bien co that', !/#[0-9a-f]{3,8}\b|rgba?\(|hsla?\(|\/\*/i.test(CSS)
    && [...CSS.matchAll(/var\((--[a-z-]+)\)/g)].every((m) => (read('client/css/tokens.css') + read('client/css/global.css')).includes(m[1] + ':')));
  check('CSS: giu xuong dong, ton trong giam chuyen dong', /\.faq-answer \{[^}]*white-space: pre-line;/.test(CSS) && /prefers-reduced-motion: reduce/.test(CSS));

  const UI = I18N.UI;
  const used = [...new Set([...SRC.matchAll(/'(faq\.[A-Za-z]+)'/g), ...VIEW.matchAll(/data-i18n(?:-[a-z]+)?="([^"]+)"/g)].map((m) => m[1])
    .concat(FAQ_GROUPS.map((g) => 'faq.group.' + g), 'title.faq'))];
  eq('khoa i18n dang dung co du VI va EN', used.filter((k) => !UI.vi[k] || !UI.en[k]), []);
  const own = (l) => Object.keys(UI[l]).filter((k) => k.startsWith('faq.')).sort();
  eq('khoa faq.* giong nhau o VI va EN, khong thua', [own('vi'), own('vi').filter((k) => !used.includes(k))], [own('en'), []]);
  const say = (k) => [UI.vi[k], UI.en[k]];
  eq('cau chu dung yeu cau', ['title.faq', 'faq.searchPh', 'faq.contactTitle', 'faq.contactText', 'faq.chat', 'faq.chatError', 'faq.viewAll', 'faq.showLess', 'faq.noMatch'].map(say), [
    ['Câu hỏi thường gặp - BREEZE', 'FAQ - BREEZE'], ['Bạn cần hỗ trợ gì?', 'What can we help you with?'], ['Liên hệ', 'Contact us'],
    ['Bạn chưa tìm thấy câu trả lời? Hãy nhắn cho chúng tôi.', "Can't find your answer? Send us a message."], ['Chat với chúng tôi', 'Chat with us'],
    ['Chưa mở được khung chat, vui lòng thử lại sau.', 'The chat could not be opened. Please try again later.'], ['Xem tất cả', 'View all'], ['Thu gọn', 'Show less'],
    ['Không tìm thấy câu hỏi phù hợp', 'No matching questions found']]);

  const footer = [...read('server/views/partials/footer.ejs').matchAll(/<a href="<%= R\.href\('([a-z]+)'\) %>" data-fk="([a-z]+)">([^<]+)<\/a>/g)].map((m) => m.slice(1, 4));
  eq('footer: link faq dung ngay truoc link cart', footer.slice(0, 2), [['faq', 'faq', 'Tôi có thể giúp?'], ['cart', 'cart', 'Giỏ Hàng Của Tôi']]);
  eq('footer: co khoa dich VI va EN', [...read('client/js/i18n.js').matchAll(/footer: \{[^}]*\bfaq: '([^']+)'/g)].map((m) => m[1]), ['Tôi có thể giúp?', 'How can I help?']);

  let r = setup({ base: 'http://api.test' });
  eq('dang tai: chi hien khoi dang tai, khoi lien he van hien', [r.shown(), r.byId('faq-chat').hidden], [['faq-loading'], false]);
  await wait();
  eq('goi API mot lan, co API_BASE, khong tham so khac', r.calls, [['http://api.test/api/faqs']]);
  eq('nhom theo thu tu API, nhom khong co cau thi khong hien', [r.shown(), r.titles()], [['faq-groups'], ['Đổi trả', 'Giao hàng', 'Tài khoản']]);
  const rev = await ready({ faqs: FAQS.slice().reverse() });
  eq('API doi thu tu thi trang doi theo', rev.titles(), ['Tài khoản', 'Giao hàng', 'Đổi trả']);
  eq('moi nhom chi hien 3 cau dau', r.visible(), [11, 12, 13, 21, 22, 23, 31]);
  eq('nut Xem tat ca chi co o nhom tren 3 cau', [r.moreText('returns'), r.more('shipping'), r.more('account')], [['Xem tất cả', 'false'], null, null]);
  eq('mac dinh dong het', [r.open(), r.q(11).getAttribute('aria-expanded')], [[], 'false']);
  const h3 = r.q(11).parentNode;
  eq('h3 chua button, aria-controls tro dung phan tra loi', [h3.tagName, r.q(11).tagName, r.q(11).getAttribute('type'), r.q(11).getAttribute('aria-controls'), r.a(11).textContent],
    ['H3', 'BUTTON', 'button', 'faq-a-11', 'Dòng một\nDòng hai']);

  r.click(r.q(11).querySelector('.faq-sign')); r.click(r.q(21));
  eq('mo nhieu cau cung luc', [r.open(), r.q(11).getAttribute('aria-expanded'), r.q(21).getAttribute('aria-expanded')], [[11, 21], 'true', 'true']);
  r.click(r.q(21));
  eq('bam lai thi dong', [r.open(), r.q(21).getAttribute('aria-expanded')], [[11], 'false']);
  const moreButton = r.more('returns');
  r.click(moreButton);
  eq('Xem tat ca: hien het, doi thanh Thu gon, giu nguyen nut', [r.visible(), r.moreText('returns'), r.more('returns') === moreButton], [[11, 12, 13, 14, 15, 21, 22, 23, 31], ['Thu gọn', 'true'], true]);
  r.click(r.q(15));

  r.byId('faq-search').value = 'hoan tien'; r.byId('faq-search').fire('input');
  await wait(60);
  eq('chua het thoi gian cho thi chua loc', r.visible().length, 9);
  await wait(DEBOUNCE);
  eq('tim khong dau: cau khop, an nhom khong khop, an nut Xem tat ca, bao so ket qua', [r.visible(), r.titles(), r.moreText('returns'), r.byId('faq-count').textContent],
    [[14], ['Đổi trả'], null, 'Có 1 câu hỏi phù hợp']);
  await r.type('  HOÀN   tiền ');
  eq('tim co dau, chu hoa, thua khoang trang', r.visible(), [14]);
  await r.type('doi SIZE');
  eq('d = đ', r.visible(), [11]);
  await r.type('dòng một dòng hai');
  eq('tim trong cau tra loi, qua cho xuong dong', r.visible(), [11]);
  await r.type('Cau 1');
  eq('dang tim thi hien moi cau khop, ke ca sau cau thu 3', r.visible(), [12, 13, 15]);
  r.click(r.q(12));
  await r.type('khong co dau zzz');
  eq('khong co ket qua', [r.shown(), r.byId('faq-count').textContent], [['faq-no-match'], 'Không tìm thấy câu hỏi phù hợp']);
  await r.type('');
  eq('xoa tim: tro lai cau dang mo, nhom mo rong truoc khi tim', [r.shown(), r.visible(), r.open(), r.moreText('returns'), r.byId('faq-count').textContent],
    [['faq-groups'], [11, 12, 13, 14, 15, 21, 22, 23, 31], [11, 15], ['Thu gọn', 'true'], '']);
  await r.type('   ');
  eq('chi go khoang trang coi nhu khong tim', r.visible().length, 9);
  r.click(r.more('returns'));
  eq('Thu gon: con 3 cau', [r.visible().slice(0, 4), r.moreText('returns')], [[11, 12, 13, 21], ['Xem tất cả', 'false']]);

  r.click(r.more('returns'));
  r.doc.activeElement = r.q(11);
  r.lang('en');
  eq('EN: dich nhom, nut, cau hoi; giu cau mo va nhom mo rong; khong goi lai API', [r.titles(), r.moreText('returns'), r.q(11).textContent, r.a(11).textContent, r.open(), r.calls.length],
    [['Returns', 'Delivery', 'Account'], ['Show less', 'true'], 'How to exchange?', 'First line', [11, 15], 1]);
  check('doi ngon ngu tra focus ve dung cau', r.q(11)._focused === true);
  eq('EN thieu truong nao thi dung ban VI cua truong do', [r.q(14).textContent, r.a(14).textContent, r.q(31).textContent, r.a(31).textContent], ['Hoàn tiền khi nào?', 'Đáp 14', 'Mở ' + XSS, 'Đáp ' + XSS]);
  await r.type('exchange');
  eq('EN: tim theo chu dang hien', [r.visible(), r.byId('faq-count').textContent], [[11], 'Matching questions: 1']);
  await r.type('size');
  eq('EN: khong tim theo ban VI dang an', r.shown(), ['faq-no-match']);
  r.lang('vi');
  eq('doi ngon ngu khi dang tim: giu chu tim va loc lai', [r.byId('faq-search').value, r.visible()], ['size', [11]]);
  await r.type('');
  eq('xoa tim sau khi doi ngon ngu van tra lai trang thai', [r.open(), r.moreText('returns')], [[11, 15], ['Thu gọn', 'true']]);
  check('chuoi <img onerror> hien nguyen chu, khong tao the IMG', r.a(31).textContent === 'Đáp ' + XSS && r.byId('faq-groups').querySelectorAll('img').length === 0);

  for (const [name, bad] of [['500', () => reply(500, { status: 'error' })], ['mat mang', () => { throw new Error('offline'); }], ['du lieu la', () => reply(200, { faqs: null })],
    ['khong phai JSON', () => ({ ok: true, status: 200, json: () => Promise.reject(new Error('json')) })]]) {
    r = await ready({ respond: bad });
    eq('loi ' + name + ': bao loi, khoi lien he van hien', [r.shown(), r.byId('faq-chat').hidden], [['faq-error'], false]);
    r.respond(() => reply(200, { faqs: FAQS }));
    r.click(r.byId('faq-retry')); r.click(r.byId('faq-retry'));
    eq('Thu lai: dang tai, bam hai lan chi goi mot', r.shown(), ['faq-loading']);
    await wait();
    eq('Thu lai xong co du lieu', [r.shown(), r.calls.length], [['faq-groups'], 2]);
  }
  r = await ready({ faqs: [] });
  eq('danh sach rong', r.shown(), ['faq-empty']);
  await r.type('abc');
  eq('danh sach rong ma tim thi van bao chua co cau hoi', [r.shown(), r.byId('faq-count').textContent], [['faq-empty'], '']);
  r = await ready({ faqs: [null, { id: 'x' }, faq(1, 'returns', { question_vi: '' }), faq(2, 'returns')] });
  eq('bo muc khong hop le', r.visible(), [2]);

  let opened = 0;
  r = await ready({ support: { open: () => { opened++; return true; } } });
  r.click(r.byId('faq-chat'));
  eq('chat mo duoc: khong bao loi', [opened, r.byId('faq-chat-error').hidden], [1, true]);
  r = await ready({ support: { open: () => false } });
  r.click(r.byId('faq-chat'));
  eq('open() tra false, khung khong mo: bao loi', r.byId('faq-chat-error').hidden, false);
  const panel = r.doc.createElement('div'); panel.id = 'breeze-support-panel'; r.doc.body.appendChild(panel);
  panel.hidden = true; r.click(r.byId('faq-chat'));
  eq('khung chat co nhung dang an: van bao loi', r.byId('faq-chat-error').hidden, false);
  panel.hidden = false; r.click(r.byId('faq-chat'));
  eq('open() tra false vi khung da mo san: khong bao loi', r.byId('faq-chat-error').hidden, true);
  for (const [name, o] of [['chua co module', {}], ['open nem loi', { support: { open() { throw new Error('x'); } } }]]) {
    r = await ready(o); r.click(r.byId('faq-chat'));
    eq(name + ': bao loi, khong nem loi', r.byId('faq-chat-error').hidden, false);
  }
})();
