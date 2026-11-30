/* page-index-flash.js — render Flash Sale trang chủ + carousel (DOM giả dạng cây).

   helpers/dom.js không có cây phần tử (querySelector luôn null, không có <template>,
   cloneNode, scrollBy), nên file này tự dựng một DOM cây tối thiểu ngay tại đây và
   KHÔNG sửa helpers. Markup lấy THẬT từ server/views/pages/index.ejs (khối #flash-sale,
   gồm cả <template>), để test bắt được khi markup và JS lệch nhau. */
const fs = require('fs');
const path = require('path');
const { check, eq } = require('./helpers/assert');
const { load, wait } = require('./helpers/sandbox');

const ROOT = path.join(__dirname, '..', '..', '..');

/* ---------- DOM cây tối thiểu ---------- */
class TNode {
  constructor(tag, attrs) {
    this.tagName = tag.toUpperCase();
    this._attrs = Object.assign({}, attrs || {});
    this.hidden = Object.prototype.hasOwnProperty.call(this._attrs, 'hidden');
    delete this._attrs.hidden;
    this.disabled = false;
    this.children = [];
    this.parentNode = null;
    this._text = '';
    this._l = {};
    this.content = null;            // chỉ <template>
    const self = this;
    this.classList = {
      _get() { return (self._attrs.class || '').split(/\s+/).filter(Boolean); },
      contains(c) { return this._get().includes(c); },
      add(c) { const s = this._get(); if (!s.includes(c)) s.push(c); self._attrs.class = s.join(' '); },
      remove(c) { self._attrs.class = this._get().filter((x) => x !== c).join(' '); },
    };
  }
  get textContent() { return this.children.length ? this.children.map((c) => c.textContent).join('') : this._text; }
  set textContent(v) { this.children = []; this._text = String(v); }
  get firstElementChild() { return this.children[0] || null; }
  setAttribute(k, v) { this._attrs[k] = String(v); }
  getAttribute(k) { return Object.prototype.hasOwnProperty.call(this._attrs, k) ? this._attrs[k] : null; }
  appendChild(c) { c.parentNode = this; this.children.push(c); return c; }
  insertBefore(c, ref) { c.parentNode = this; this.children.splice(this.children.indexOf(ref), 0, c); return c; }
  removeChild(c) { this.children = this.children.filter((x) => x !== c); return c; }
  // Layout giả lập khung 1440px: thẻ 259.2px + gap 24px, padding trái 24px.
  getBoundingClientRect() { return { left: 24 + this.parentNode.children.indexOf(this) * 283.2 }; }
  cloneNode(deep) {
    const n = new TNode(this.tagName.toLowerCase(), this._attrs);
    n.hidden = this.hidden; n._text = this._text;
    if (deep) this.children.forEach((c) => n.appendChild(c.cloneNode(true)));
    return n;
  }
  matches(sel) {
    const m = sel.match(/^([a-z0-9]*)((?:\.[\w-]+)*)(?:\[([\w-]+)\])?$/i);
    if (!m) throw new Error('selector chưa hỗ trợ: ' + sel);
    if (m[1] && this.tagName !== m[1].toUpperCase()) return false;
    const cls = m[2] ? m[2].slice(1).split('.') : [];
    if (!cls.every((c) => this.classList.contains(c))) return false;
    if (m[3] && this.getAttribute(m[3]) === null) return false;
    return true;
  }
  querySelectorAll(sel) {
    const out = [];
    (function walk(n) { n.children.forEach((c) => { if (c.matches(sel)) out.push(c); walk(c); }); })(this);
    return out;
  }
  querySelector(sel) { return this.querySelectorAll(sel)[0] || null; }
  addEventListener(ev, fn) { (this._l[ev] = this._l[ev] || []).push(fn); }
  fire(ev) { (this._l[ev] || []).forEach((f) => f({ type: ev, target: this })); }
  click() { if (!this.disabled) this.fire('click'); }
}

/* Parse HTML tối giản: thẻ, thuộc tính nháy kép, thuộc tính boolean, text. */
const VOID = ['img', 'br', 'input', 'meta', 'link'];
function parse(html) {
  const root = new TNode('root');
  const stack = [root];
  const re = /<\/([a-z0-9]+)\s*>|<([a-z0-9]+)((?:\s+[\w-]+(?:="[^"]*")?)*)\s*\/?>|([^<]+)/gi;
  let m;
  while ((m = re.exec(html)) !== null) {
    const top = stack[stack.length - 1];
    if (m[1]) { stack.pop(); continue; }
    if (m[2]) {
      const attrs = {};
      (m[3] || '').replace(/([\w-]+)(?:="([^"]*)")?/g, (a, k, v) => { attrs[k] = v === undefined ? '' : v; });
      const n = new TNode(m[2], attrs);
      if (m[2].toLowerCase() === 'template') { n.content = new TNode('fragment'); n._isTpl = true; }
      (top._isTpl ? top.content : top).appendChild(n);
      if (!VOID.includes(m[2].toLowerCase())) stack.push(n);
      continue;
    }
    if (m[4].trim()) { const t = new TNode('#text'); t._text = m[4].trim(); (top._isTpl ? top.content : top).appendChild(t); }
  }
  return root;
}
// Node text không phải phần tử: không được khớp selector.
const origMatches = TNode.prototype.matches;
TNode.prototype.matches = function (sel) { return this.tagName === '#TEXT' ? false : origMatches.call(this, sel); };
Object.defineProperty(TNode.prototype, 'firstElementChild', {
  get() { return this.children.find((c) => c.tagName !== '#TEXT') || null; },
});

/* Khối #flash-sale THẬT trong index.ejs: bỏ comment HTML, thay thẻ EJS bằng đường dẫn. */
function flashMarkup() {
  const src = fs.readFileSync(path.join(ROOT, 'server/views/pages/index.ejs'), 'utf8');
  const start = src.indexOf('<div class="main-content flash-sale"');
  const end = src.indexOf('<!-- Main content -->');
  if (start < 0 || end < start) throw new Error('không tìm thấy khối #flash-sale trong index.ejs');
  return src.slice(start, end).replace(/<!--[\s\S]*?-->/g, '').replace(/<%=[^%]*%>/g, 'sale.html');
}

/* ---------- fixture ---------- */
const DICT = { vi: { 'sr.soldOut': 'Hết hàng' }, en: { 'sr.soldOut': 'Sold out' } };

function product(id, o) {
  return Object.assign({ id, name_vi: 'SP ' + id, name_en: 'Item ' + id, price: 100000, sale_price: 80000,
    stock: 5, available: true, images: ['img/p' + id + '.png'] }, o || {});
}

async function setup(opts) {
  opts = opts || {};
  const tree = parse(flashMarkup());
  const byId = (id) => tree.querySelectorAll('div').concat(tree.querySelectorAll('template'), tree.querySelectorAll('h4'))
    .find((n) => n.getAttribute('id') === id) || null;
  const docL = {};
  const doc = {
    visibilityState: 'visible',
    getElementById: byId,
    addEventListener(ev, fn) { (docL[ev] = docL[ev] || []).push(fn); },
    dispatchEvent(e) { (docL[e.type] || []).forEach((f) => f(e)); return true; },
    fire(ev) { (docL[ev] || []).forEach((f) => f({ type: ev })); },
  };
  const i18n = { current: opts.lang || 'vi', t(k) { const d = DICT[i18n.current] || {}; return d[k] == null ? k : d[k]; } };
  const calls = [];
  const fetchImpl = opts.fetch || function () {
    return Promise.resolve({ ok: true, status: 200, json: () => Promise.resolve(opts.data || []) });
  };
  const globals = { fetch: function (u) { calls.push(u); return fetchImpl(u); } };
  if (opts.timers) Object.assign(globals, opts.timers.api);
  const win = {
    location: { pathname: '/index.html', search: '' },
    __i18n: i18n,
    matchMedia: (q) => ({ matches: !!opts.reducedMotion && /reduce/.test(q) }),
  };
  if (opts.clock) win.BreezeFlashClock = opts.clock;
  const r = load('page-index-flash.js', { deps: ['routes.js', 'utils-format.js'], doc, globals, window: win });
  const section = byId('flash-sale');
  const viewport = section.querySelector('.flash-viewport');
  const list = viewport.querySelector('ul.products');
  // Kích thước giả lập khung 1440px: thẻ 259.2px + gap 24px, padding 24px.
  viewport.clientWidth = 1440;
  viewport.scrollLeft = 0;
  viewport.scrolls = [];
  viewport.scrollBy = function (o) { viewport.scrolls.push(o); viewport.scrollLeft += o.left; };
  // Cuộn tức thì đổi vị trí ngay (kẹp như trình duyệt); cuộn smooth chỉ ghi lại, test tự đưa tới đích.
  viewport.scrollTo = function (o) {
    viewport.scrolls.push(o);
    if (o.behavior === 'instant') viewport.scrollLeft = Math.max(0, Math.min(o.left, viewport.scrollWidth - viewport.clientWidth));
  };
  Object.defineProperty(viewport, 'scrollWidth', {
    get() { const n = list.children.length; return 48 + n * 259.2 + Math.max(0, n - 1) * 24; },
  });
  doc.fire('DOMContentLoaded');
  await wait();
  return Object.assign(r, {
    section, viewport, list, i18n, calls, doc,
    prev: section.querySelector('.flash-prev'), next: section.querySelector('.flash-next'),
    lis: () => list.children,
    card: (i) => list.children[i],
    warns: () => r.log.filter((l) => l[0] === 'console.warn'),
  });
}

/* BreezeFlashClock giả: remaining điều khiển được, ready resolve khi test gọi.
   formatHMS cùng quy tắc với flash-clock.js (làm tròn LÊN theo giây). */
function fakeClock(remaining, opts) {
  opts = opts || {};
  let resolve;
  const subs = [];
  const c = {
    remaining, isReady: false, subs,
    ready: opts.rejectReady ? Promise.reject(new Error('ready lỗi')) : new Promise((r) => { resolve = r; }),
    getRemainingMs() { return c.isReady ? c.remaining : null; },
    formatHMS(ms) {
      if (!(ms > 0)) return '00:00:00';
      const s = Math.ceil(ms / 1000);
      const p = (n) => String(n).padStart(2, '0');
      return p(Math.floor(s / 3600)) + ':' + p(Math.floor((s % 3600) / 60)) + ':' + p(s % 60);
    },
    subscribe(fn) { subs.push(fn); return () => {}; },
    resolveReady() { c.isReady = true; resolve(1700000000000 + c.remaining); },
    emit() { subs.forEach((f) => f(1700000000000 + c.remaining)); },
  };
  return c;
}
function fakeTimers() {
  let n = 0;
  const pending = new Map();
  return {
    pending,
    api: { setTimeout(fn, ms) { pending.set(++n, { fn, ms }); return n; }, clearTimeout(id) { pending.delete(id); } },
    delays() { return [...pending.values()].map((t) => t.ms); },
    runAll() { const due = [...pending.values()]; pending.clear(); due.forEach((t) => t.fn()); },
  };
}
function deferred() { let resolve; const p = new Promise((r) => { resolve = r; }); return { p, resolve }; }
const cellOf = (r, u) => r.section.querySelectorAll('.flash-cell').find((c) => c.getAttribute('data-unit') === u);
const clockText = (r) => ['h', 'm', 's'].map((u) => cellOf(r, u).textContent).join(':');
const labels = (r) => [r.section.querySelector('.flash-ends-in').hidden, r.section.querySelector('.flash-ended').hidden];
// Đếm số lần ghi textContent vào 1 ô.
function trackWrites(el) {
  const desc = Object.getOwnPropertyDescriptor(TNode.prototype, 'textContent');
  el._writes = 0;
  Object.defineProperty(el, 'textContent', {
    configurable: true,
    get() { return desc.get.call(el); },
    set(v) { el._writes++; desc.set.call(el, v); },
  });
}

console.log('page-index-flash.js');

(async () => {
  // --- markup thật có đủ móc cho JS ---
  {
    const tree = parse(flashMarkup());
    const tpl = tree.querySelector('template');
    check('khoi #flash-sale co san hidden', tree.firstElementChild.hidden);
    check('template co content voi 1 the <li>', tpl && tpl.content && tpl.content.firstElementChild.tagName === 'LI');
    check('ul.products co data-no-cart', tree.querySelector('ul.products').getAttribute('data-no-cart') !== null);
    check('2 nut mui ten hidden san', tree.querySelector('.flash-prev').hidden && tree.querySelector('.flash-next').hidden);
    check('nut mui ten la button type=button',
      tree.querySelector('.flash-prev').getAttribute('type') === 'button' && tree.querySelector('.flash-next').getAttribute('type') === 'button');
  }

  // --- 0 sản phẩm / API lỗi ---
  {
    const r = await setup({ data: [] });
    eq('goi dung /api/products?onsale=1, khong gui sort', r.calls, ['/api/products?onsale=1']);
    check('0 san pham -> van hidden', r.section.hidden);
    eq('0 san pham -> khong co the', r.lis().length, 0);
    eq('0 san pham -> chi console.warn', r.warns().length, 1);
  }
  {
    const r = await setup({ fetch: () => Promise.resolve({ ok: false, status: 500, json: () => Promise.resolve({}) }) });
    check('API 500 -> van hidden', r.section.hidden);
    eq('API 500 -> console.warn, khong nem loi', r.warns().length, 1);
  }
  {
    const r = await setup({ fetch: () => Promise.reject(new Error('network')) });
    check('fetch reject -> van hidden', r.section.hidden);
    eq('fetch reject -> console.warn', r.warns().length, 1);
  }
  {
    const r = await setup({ fetch: () => Promise.resolve({ ok: true, status: 200, json: () => Promise.resolve({ status: 'error' }) }) });
    check('response khong phai mang -> van hidden', r.section.hidden);
  }

  // --- số lượng + nút ---
  {
    const r = await setup({ data: [product(1), product(2), product(3)] });
    eq('3 san pham -> 3 the', r.lis().length, 3);
    check('3 san pham -> bo hidden khoi khoi Flash Sale', !r.section.hidden);
    check('3 san pham -> nut van hidden', r.prev.hidden && r.next.hidden);
  }
  {
    const data = [];
    for (let i = 1; i <= 12; i++) data.push(product(100 + i));
    const r = await setup({ data });
    eq('12 san pham -> dung 10 the', r.lis().length, 10);
    eq('10 the dung thu tu API', r.lis().map((li) => li.querySelector('.product-item').getAttribute('data-id')),
      ['101', '102', '103', '104', '105', '106', '107', '108', '109', '110']);
    check('12 san pham -> nut hien', !r.prev.hidden && !r.next.hidden);
  }

  // --- badge % ---
  {
    const cases = [
      [100000, 88000, '-12%'], [10000, 8000, '-20%'], [20000, 11000, '-45%'], [100000, 66666, '-33%'],
      [100000, 100000, null], [100000, 0, null], [100000, 99900, null], [100000, 120000, null],
    ];
    const r = await setup({ data: cases.map((c, i) => product(i + 1, { price: c[0], sale_price: c[1] })) });
    cases.forEach((c, i) => {
      const badge = r.card(i).querySelector('.flash-badge-pct');
      if (c[2]) eq('badge ' + c[0] + '/' + c[1] + ' -> ' + c[2], [badge.hidden, badge.textContent], [false, c[2]]);
      else check('badge ' + c[0] + '/' + c[1] + ' -> khong hien', badge.hidden);
    });
    eq('100000/99900 (pct 0) van hien 2 dong gia',
      [r.card(6).querySelector('.price-default').textContent, r.card(6).querySelector('.price-sale').textContent],
      ['100.000₫', '99.900₫']);
    eq('sale_price = 0 van hien 2 dong gia', r.card(5).querySelector('.price-sale').textContent, '0₫');
  }

  // --- hết hàng ---
  {
    const r = await setup({ data: [product(1, { stock: 0 }), product(2, { available: false, stock: 4 }), product(3)] });
    [0, 1].forEach((i) => {
      const item = r.card(i).querySelector('.product-item');
      const b = r.card(i).querySelector('.flash-badge-soldout');
      check('the ' + (i + 1) + ' het hang -> class is-soldout', item.classList.contains('is-soldout'));
      eq('the ' + (i + 1) + ' het hang -> badge hien, chu dich bang __i18n.t', [b.hidden, b.textContent], [false, 'Hết hàng']);
    });
    check('con hang -> khong is-soldout, badge an',
      !r.card(2).querySelector('.product-item').classList.contains('is-soldout') && r.card(2).querySelector('.flash-badge-soldout').hidden);
  }

  // --- tên theo ngôn ngữ, link, ảnh ---
  {
    const r = await setup({ data: [product(25, { name_vi: 'Giày Nam', name_en: 'Men Shoes' }), product(26, { name_en: '', images: [] })] });
    const c = r.card(0);
    eq('ten theo VI', c.querySelector('.product-name').textContent, 'Giày Nam');
    eq('alt = ten', c.querySelector('img').getAttribute('alt'), 'Giày Nam');
    eq('link anh -> product.html?id=25', c.querySelector('.product-thumb').getAttribute('href'), 'product.html?id=25');
    eq('link ten -> product.html?id=25', c.querySelector('.product-name').getAttribute('href'), 'product.html?id=25');
    eq('anh = images[0]', c.querySelector('img').getAttribute('src'), 'img/p25.png');
    eq('thieu anh -> anh du phong cua products-render', r.card(1).querySelector('img').getAttribute('src'), 'img/breeze.png');
    eq('gia goc + gia sale dinh dang money()',
      [c.querySelector('.price-default').textContent, c.querySelector('.price-sale').textContent], ['100.000₫', '80.000₫']);
    r.i18n.current = 'en';
    r.doc.dispatchEvent({ type: 'langchange' });
    eq('langchange -> ten EN', c.querySelector('.product-name').textContent, 'Men Shoes');
    eq('langchange -> alt EN', c.querySelector('img').getAttribute('alt'), 'Men Shoes');
    eq('thieu name_en -> dung name_vi', r.card(1).querySelector('.product-name').textContent, 'SP 26');
  }
  {
    const r = await setup({ lang: 'en', data: [product(1, { stock: 0 })] });
    eq('mo trang o EN -> badge het hang tieng Anh', r.card(0).querySelector('.flash-badge-soldout').textContent, 'Sold out');
  }

  // --- tên chứa HTML -> chỉ là chữ ---
  {
    const evil = '<img src=x onerror=alert(1)>';
    const r = await setup({ data: [product(1, { name_vi: evil })] });
    const nm = r.card(0).querySelector('.product-name');
    eq('ten chua HTML hien nguyen van dang chu', nm.textContent, evil);
    eq('ten chua HTML khong tao phan tu con', nm.children.length, 0);
    eq('alt giu nguyen van', r.card(0).querySelector('img').getAttribute('alt'), evil);
    const src = fs.readFileSync(path.join(__dirname, '..', 'page-index-flash.js'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
    check('page-index-flash.js khong dung innerHTML', !/innerHTML/.test(src));
  }

  // --- carousel: cuộn 1 khung + vòng lặp hai chiều ---
  {
    const make = (n) => { const d = []; for (let i = 1; i <= n; i++) d.push(product(i)); return d; };
    const ids = (r) => r.lis().map((li) => Number(li.querySelector('.product-item').getAttribute('data-id')));
    const seq = (a, b) => { const o = []; for (let i = a; i <= b; i++) o.push(i); return o; };
    const last = (r) => r.viewport.scrolls[r.viewport.scrolls.length - 1];
    const near = (a, b) => Math.abs(a - b) < 0.01;
    // smooth scroll tới đích rồi phát sự kiện scroll, như trình duyệt.
    const arrive = (r) => { r.viewport.scrollLeft = last(r).left; r.viewport.fire('scroll'); };

    {
      const timers = fakeTimers();
      const r = await setup({ data: make(10), timers });
      const vp = r.viewport;
      eq('o dau: ca 2 nut bam duoc', [r.prev.disabled, r.next.disabled], [false, false]);
      r.next.click();
      check('bam > cuon 1 khung (1416 = diem snap the thu 6), smooth', near(vp.scrolls[0].left, 1416) && vp.scrolls[0].behavior === 'smooth');
      eq('chua o mep -> khong nhan ban the', r.lis().length, 10);
      r.prev.click();
      check('bam < cuon lui 1 khung', near(last(r).left, -1416));

      vp.scrollLeft = 1416;
      eq('o cuoi: ca 2 nut van bam duoc', [r.prev.disabled, r.next.disabled], [false, false]);
      r.next.click();
      eq('o cuoi bam > -> 5 the dau nhan ban vao ben phai', ids(r), seq(1, 10).concat(seq(1, 5)));
      check('truot tiep sang phai toi khung nhan ban, smooth', near(last(r).left, 2832) && last(r).behavior === 'smooth');
      check('the nhan ban an voi trinh doc man hinh va focus',
        r.lis().slice(10).every((li) => li.getAttribute('aria-hidden') === 'true' && li.getAttribute('inert') !== null));
      check('the that khong bi danh dau', r.lis().slice(0, 10).every((li) => li.getAttribute('inert') === null));
      const n = vp.scrolls.length;
      r.next.click(); r.prev.click();
      eq('dang truot vong -> bo qua cu bam chong', [vp.scrolls.length, r.lis().length], [n, 15]);
      vp.scrollLeft = 2000; vp.fire('scroll');
      eq('chua toi dich -> chua go the nhan ban', r.lis().length, 15);
      arrive(r);
      eq('toi dich -> go the nhan ban, con dung 10 the', ids(r), seq(1, 10));
      eq('toi dich -> nhay ngam ve 5 the dau', [vp.scrollLeft, last(r).behavior], [0, 'instant']);
      eq('toi dich -> huy chot chan', timers.pending.size, 0);

      r.prev.click();
      eq('o dau bam < -> 5 the cuoi nhan ban vao ben trai', ids(r), seq(6, 10).concat(seq(1, 10)));
      check('chen ben trai -> nhay ngam de giu khung dang xem', near(vp.scrollLeft, 1416));
      eq('roi truot smooth ve 0', last(r), { left: 0, behavior: 'smooth' });
      arrive(r);
      eq('toi dich -> con dung 10 the (chieu <)', ids(r), seq(1, 10));
      check('toi dich -> dung o 5 the cuoi', near(vp.scrollLeft, 1416) && last(r).behavior === 'instant');
    }
    {
      const timers = fakeTimers();
      const r = await setup({ data: make(10), timers });
      r.viewport.scrollLeft = 1416;
      r.next.click();
      eq('chot chan 1500ms', timers.delays(), [1500]);
      timers.runAll();
      eq('luot truot bi ngat -> chot chan van go the nhan ban va ve dau', [ids(r), r.viewport.scrollLeft], [seq(1, 10), 0]);
      r.viewport.fire('scroll');
      eq('sau do scroll khong lam gi them', r.lis().length, 10);
    }
    {
      const r = await setup({ data: make(7), timers: fakeTimers() });
      r.viewport.scrollLeft = 566.4;              // khung cuối: thẻ 3-7
      r.next.click();
      eq('7 san pham, o cuoi bam > -> nhan ban the 1-5', ids(r), seq(1, 7).concat(seq(1, 5)));
      check('7 san pham -> truot dung 1 khung', near(last(r).left, 1982.4));
      arrive(r);
      eq('7 san pham -> ve dau', [ids(r), r.viewport.scrollLeft], [seq(1, 7), 0]);
      r.prev.click();
      eq('7 san pham, o dau bam < -> nhan ban the 3-7', ids(r), seq(3, 7).concat(seq(1, 7)));
      arrive(r);
      check('7 san pham -> dung o the 3-7', near(r.viewport.scrollLeft, 566.4));
    }
    {
      const r = await setup({ data: make(10), reducedMotion: true });
      r.next.click();
      eq('prefers-reduced-motion -> behavior auto', r.viewport.scrolls[0].behavior, 'auto');
      r.viewport.scrollLeft = 1416;
      r.next.click();
      eq('reduced-motion o cuoi bam > -> ve dau ngay, khong nhan ban', [r.viewport.scrollLeft, r.lis().length], [0, 10]);
      r.prev.click();
      check('reduced-motion o dau bam < -> toi cuoi ngay', near(r.viewport.scrollLeft, 1416) && r.lis().length === 10);
    }
  }

  /* ===== Đồng hồ ===== */

  // --- chỉ hiện khi có sản phẩm VÀ ready; đồng hồ đúng giá trị ngay lúc hiện ---
  {
    const clock = fakeClock(2537000);             // 00:42:17
    const timers = fakeTimers();
    const r = await setup({ data: [product(1), product(2)], clock, timers });
    check('co san pham, clock chua ready -> van hidden', r.section.hidden);
    eq('chua hien -> chi co hen gio cho dong ho 2000ms, chua tick', timers.delays(), [2000]);
    let hiddenVal = r.section.hidden;
    let atShow = null;
    Object.defineProperty(r.section, 'hidden', {
      configurable: true,
      get() { return hiddenVal; },
      set(v) { if (!v && hiddenVal) atShow = clockText(r); hiddenVal = v; },
    });
    clock.resolveReady();
    await wait();
    check('ready + co san pham -> bo hidden', !r.section.hidden);
    eq('dung luc bo hidden dong ho da la 00:42:17 (khong phai 01:00:00)', atShow, '00:42:17');
    eq('dang dem: "Ket thuc sau" hien, "Da ket thuc" an', labels(r), [false, true]);
    check('cum dong ho khong bi an', !r.section.querySelector('.flash-countdown').hidden);
    eq('ready kip -> huy hen gio cho; lich tick canh ranh gioi giay: 2537000 % 1000 = 0 -> 1000 + 20', timers.delays(), [1020]);
    eq('dang ky subscribe', clock.subs.length, 1);
  }
  {
    const clock = fakeClock(600000);
    clock.resolveReady();
    const timers = fakeTimers();
    const d = deferred();
    const r = await setup({ fetch: () => d.p, clock, timers });
    check('clock ready, san pham chua ve -> van hidden', r.section.hidden);
    eq('chua hien -> khong tick', timers.pending.size, 0);
    d.resolve({ ok: true, status: 200, json: () => Promise.resolve([product(1)]) });
    await wait();
    check('san pham ve sau -> moi bo hidden', !r.section.hidden);
    eq('dong ho dung gia tri', clockText(r), '00:10:00');
  }

  // --- tick, chỉ ghi DOM khi đổi, hết giờ, sống lại, visibilitychange, pageshow ---
  {
    const clock = fakeClock(2537400);             // ceil -> 2538 s = 00:42:18
    clock.resolveReady();
    const timers = fakeTimers();
    const r = await setup({ data: [product(1), product(2), product(3)], clock, timers });
    eq('ve lan dau', clockText(r), '00:42:18');
    eq('lich tick = 400 + 20', timers.delays(), [420]);
    ['h', 'm', 's'].forEach((u) => trackWrites(cellOf(r, u)));
    clock.remaining = 2536990;
    timers.runAll();
    eq('tick -> 00:42:17', clockText(r), '00:42:17');
    eq('chi o giay duoc ghi (h, m khong doi)', ['h', 'm', 's'].map((u) => cellOf(r, u)._writes), [0, 0, 1]);
    eq('lich tick ke = 990 + 20', timers.delays(), [1010]);
    timers.runAll();
    eq('remaining khong doi -> khong ghi DOM them', ['h', 'm', 's'].map((u) => cellOf(r, u)._writes), [0, 0, 1]);

    clock.remaining = 0;
    timers.runAll();
    eq('het gio -> 00:00:00', clockText(r), '00:00:00');
    eq('het gio -> "Ket thuc sau" an, "Da ket thuc" hien', labels(r), [true, false]);
    eq('het gio -> san pham van con', r.lis().length, 3);
    eq('het gio -> link van con', r.card(0).querySelector('.product-thumb').getAttribute('href'), 'product.html?id=1');
    eq('het gio van tiep tuc kiem (1 giay/lan)', timers.delays(), [1020]);

    clock.remaining = 3600000;
    clock.emit();
    eq('subscribe bao endsAt moi -> ve lai ngay 01:00:00', clockText(r), '01:00:00');
    eq('remaining > 0 tro lai -> ve trang thai dang dem', labels(r), [false, true]);
    eq('ve lai ngay khong de lich tick chong nhau', timers.pending.size, 1);

    clock.remaining = 1800000;
    r.doc.visibilityState = 'hidden';
    r.doc.fire('visibilitychange');
    eq('visibilitychange sang hidden -> khong ve', clockText(r), '01:00:00');
    r.doc.visibilityState = 'visible';
    r.doc.fire('visibilitychange');
    eq('visibilitychange sang visible -> ve lai ngay', clockText(r), '00:30:00');

    clock.remaining = 900000;
    r.win._l.pageshow({ persisted: true });
    eq('pageshow -> ve lai ngay', clockText(r), '00:15:00');
    eq('van chi 1 lich tick', timers.pending.size, 1);
  }

  // --- thiếu BreezeFlashClock / ready lỗi / 0 sản phẩm ---
  {
    const timers = fakeTimers();
    const r = await setup({ data: [product(1), product(2)], timers });
    check('thieu BreezeFlashClock -> van hien khoi', !r.section.hidden);
    check('thieu BreezeFlashClock -> an cum "Ket thuc sau + dong ho"', r.section.querySelector('.flash-countdown').hidden);
    eq('thieu BreezeFlashClock -> san pham van hien', r.lis().length, 2);
    check('thieu BreezeFlashClock -> tieu de van con', !r.section.querySelector('h4').hidden);
    eq('thieu BreezeFlashClock -> khong tick', timers.pending.size, 0);
  }
  {
    // ready treo: chỉ chờ tối đa 2000ms rồi hiện sản phẩm, không đồng hồ
    const clock = fakeClock(600000);
    const timers = fakeTimers();
    const r = await setup({ data: [product(1), product(2)], clock, timers });
    check('ready treo, chua toi 2000ms -> van hidden', r.section.hidden);
    eq('hen gio cho dong ho = 2000ms', timers.delays(), [2000]);
    timers.runAll();
    await wait();
    check('qua 2000ms -> khoi hien ra', !r.section.hidden);
    check('qua 2000ms -> an cum dong ho', r.section.querySelector('.flash-countdown').hidden);
    eq('qua 2000ms -> san pham van hien', r.lis().length, 2);
    eq('qua 2000ms -> khong tick, khong subscribe', [timers.pending.size, clock.subs.length], [0, 0]);
    clock.resolveReady();
    await wait();
    check('ready ve muon -> KHONG bat lai dong ho', r.section.querySelector('.flash-countdown').hidden);
    eq('ready ve muon -> van khong tick, khong subscribe', [timers.pending.size, clock.subs.length], [0, 0]);
    eq('ready ve muon -> o so giu nguyen gia tri markup', clockText(r), '01:00:00');
  }
  {
    const timers = fakeTimers();
    const r = await setup({ data: [product(1)], clock: fakeClock(1000, { rejectReady: true }), timers });
    check('ready loi -> xu ly nhu thieu dong ho', !r.section.hidden && r.section.querySelector('.flash-countdown').hidden);
    eq('ready loi -> khong tick', timers.pending.size, 0);
  }
  {
    const clock = fakeClock(600000);
    clock.resolveReady();
    const timers = fakeTimers();
    const r = await setup({ data: [], clock, timers });
    check('0 san pham -> van hidden', r.section.hidden);
    eq('0 san pham -> khong len lich tick nao', timers.pending.size, 0);
    eq('0 san pham -> khong subscribe', clock.subs.length, 0);
  }
  {
    const clock = fakeClock(600000);
    clock.resolveReady();
    const timers = fakeTimers();
    const r = await setup({ fetch: () => Promise.reject(new Error('network')), clock, timers });
    check('API loi -> van hidden, khong tick', r.section.hidden && timers.pending.size === 0);
  }

  // --- không có hook debug / tua giờ trong code chạy thật ---
  {
    const src = fs.readFileSync(path.join(__dirname, '..', 'page-index-flash.js'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
    check('khong doc tham so URL (location.search)', !/location\.search|URLSearchParams/.test(src));
    check('khong dung setInterval', !/setInterval/.test(src));
  }
})();
