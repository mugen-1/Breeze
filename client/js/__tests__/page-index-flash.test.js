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
  removeAttribute(k) { delete this._attrs[k]; }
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
const REAL = (() => { const i = load('i18n.js').win.__i18n; return (lang, k) => { i.current = lang; return i.t(k); }; })();
const KEYS = ['sr.soldOut', 'ix.flashTitle', 'ix.flashUpNext', 'ix.flashTimerAria'];
const DICT = { vi: {}, en: {} };
['vi', 'en'].forEach((lang) => KEYS.forEach((k) => { DICT[lang][k] = REAL(lang, k); }));

function product(id, o) {
  return Object.assign({ id, name_vi: 'SP ' + id, name_en: 'Item ' + id, price: 100000, sale_price: 80000, flash_price: null,
    stock: 5, available: true, images: ['img/p' + id + '.png'] }, o || {});
}
function defR(items, o) {
  return Object.assign({ kind: 'default', flash_sale_id: null, title: null, starts_at: '2026-12-03T05:00:00.000Z',
    ends_at: '2026-12-03T06:00:00.000Z', items }, o || {});
}
function progR(items, o) {
  return Object.assign({ kind: 'program', flash_sale_id: 1, title: 'Black Friday', starts_at: '2026-12-03T05:00:00.000Z',
    ends_at: '2026-12-03T05:30:00.000Z', items }, o || {});
}
const st = (round, next) => ({ round, next_program: next || null });
const NEXT = { flash_sale_id: 2, name: 'Black Friday', starts_at: '2026-12-03T05:30:00.000Z' };
const make = (n, base, o) => { const d = []; for (let i = 1; i <= n; i++) d.push(product((base || 0) + i, o)); return d; };
const flashItems = (n, base) => make(n, base).map((p) => Object.assign(p, { flash_price: 60000 }));

function fakeApi(remaining, nextRemaining) {
  const subs = [];
  let resolve, reject;
  const api = {
    remaining: remaining == null ? 3600000 : remaining,
    nextRemaining: nextRemaining == null ? null : nextRemaining,
    state: null,
    subs,
    ready: new Promise((res, rej) => { resolve = res; reject = rej; }),
    get() { return api.state; },
    now() { return 0; },
    remainingMs() { return api.state && api.state.round ? api.remaining : null; },
    nextRemainingMs() { return api.state && api.state.next_program ? api.nextRemaining : null; },
    onChange(fn) { subs.push(fn); return () => {}; },
    settle(s) { api.state = s; resolve(s); return api; },
    fail() { reject(new Error('ready lỗi')); return api; },
    change(s) { const prev = api.state; api.state = s; subs.forEach((f) => f(s, prev)); },
  };
  return api;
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
  const i18n = {
    current: opts.lang || 'vi',
    t(k, p) {
      const d = DICT[i18n.current] || {};
      const v = d[k] == null ? k : d[k];
      return p ? v.replace(/\{(\w+)\}/g, (m, n) => (p[n] == null ? m : p[n])) : v;
    },
  };
  const calls = [];
  const timers = opts.timers || fakeTimers();
  const globals = Object.assign({ fetch(u) { calls.push(u); return Promise.reject(new Error('khong duoc goi fetch')); } }, timers.api);
  const win = {
    location: { pathname: '/index.html', search: '' },
    __i18n: i18n,
    matchMedia: (q) => ({ matches: !!opts.reducedMotion && /reduce/.test(q) }),
  };
  if (opts.api) win.BreezeFlashSale = opts.api;
  if (opts.wishlist) win.BreezeWishlist = opts.wishlist;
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
    section, viewport, list, i18n, calls, doc, timers,
    prev: section.querySelector('.flash-prev'), next: section.querySelector('.flash-next'),
    lis: () => list.children,
    card: (i) => list.children[i],
  });
}
function show(s, o) {
  const api = (o && o.api) || fakeApi(o && o.remaining, o && o.nextRemaining);
  return setup(Object.assign({}, o, { api: api.settle(s) }));
}

const cellOf = (r, u) => r.section.querySelectorAll('.flash-cell').find((c) => c.getAttribute('data-unit') === u);
const clockText = (r) => ['h', 'm', 's'].map((u) => cellOf(r, u).textContent).join(':');
const q = (r, sel) => r.section.querySelector(sel);
const labels = (r) => [q(r, '.flash-ends-in').hidden, q(r, '.flash-ended').hidden];
const ENDS = [false, true], ENDED = [true, false];
const title = (r) => [q(r, 'h4').textContent, q(r, 'h4').getAttribute('data-i18n')];
const upNext = (r) => [q(r, '.flash-upnext').hidden, q(r, '.flash-upnext').textContent];
const prices = (r, i) => [r.card(i).querySelector('.price-default').textContent, r.card(i).querySelector('.price-sale').textContent,
  r.card(i).querySelector('.flash-badge-pct').hidden ? null : r.card(i).querySelector('.flash-badge-pct').textContent];
const ids = (r) => r.lis().map((li) => Number(li.querySelector('.product-item').getAttribute('data-id')));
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
    const head = tree.querySelector('.flash-head');
    eq('dong "Sap toi" ngay sau tieu de, hidden, rong', [head.children[0].tagName, head.children[1].getAttribute('class'), head.children[1].hidden,
      head.children[1].textContent], ['H4', 'flash-upnext', true, '']);
    eq('tieu de mac dinh dung khoa ix.flashTitle', tree.querySelector('h4').getAttribute('data-i18n'), 'ix.flashTitle');
    check('khong con nhan "Bat dau sau"', !tree.querySelector('.flash-starts-in'));
    eq('dong ho chi con 3 o h:m:s (bo o ngay)', tree.querySelectorAll('.flash-cell').map((c) => c.getAttribute('data-unit')).join(), 'h,m,s');
    eq('nhan "Ket thuc sau" / "Da ket thuc" dung khoa', [tree.querySelector('.flash-ends-in').getAttribute('data-i18n'),
      tree.querySelector('.flash-ended').getAttribute('data-i18n')], ['ix.flashEndsIn', 'ix.flashEnded']);
    eq('link "Xem them khuyen mai" con nguyen', tree.querySelector('.flash-more').getAttribute('href'), 'sale.html');
    eq('chu VI / EN cua dong "Sap toi" lay tu i18n.js that', [DICT.vi['ix.flashUpNext'], DICT.en['ix.flashUpNext']],
      ['Sắp tới: {name} lúc {time} — còn {left}', 'Up next: {name} at {time} — in {left}']);
  }

  {
    const r = await setup();
    check('thieu BreezeFlashSale -> van hidden', r.section.hidden);
    eq('thieu BreezeFlashSale -> khong hen gio', r.timers.pending.size, 0);
  }
  {
    const r = await show(st(null));
    check('round null (API loi) -> van hidden', r.section.hidden);
    eq('round null -> khong co the, khong tick', [r.lis().length, r.timers.pending.size], [0, 0]);
  }
  for (const [label, round] of [['vong mac dinh', defR([])], ['vong chuong trinh', progR([])]]) {
    const r = await show(st(round, NEXT));
    check(label + ', items rong -> an ca muc', r.section.hidden);
    eq(label + ', items rong -> khong tick, khong dong "Sap toi"', [r.timers.pending.size, upNext(r)[0]], [0, true]);
  }
  {
    const r = await show(st(defR(null)));
    check('items khong phai mang -> van hidden', r.section.hidden);
  }
  {
    const api = fakeApi();
    const r = await setup({ api });
    check('ready chua xong -> van hidden', r.section.hidden);
    api.fail();
    await wait();
    check('ready loi -> van hidden, khong nem loi', r.section.hidden);
  }
  {
    const r = await show(st(defR(make(3))));
    eq('khong tu goi fetch (du lieu chi tu BreezeFlashSale)', r.calls.length, 0);
  }

  {
    const api = fakeApi(2537000);
    const r = await setup({ api });
    let hiddenVal = r.section.hidden;
    let atShow = null;
    Object.defineProperty(r.section, 'hidden', {
      configurable: true,
      get() { return hiddenVal; },
      set(v) { if (!v && hiddenVal) atShow = clockText(r); hiddenVal = v; },
    });
    api.settle(st(defR(make(3))));
    await wait();
    check('vong mac dinh -> bo hidden', !r.section.hidden);
    eq('dung luc bo hidden dong ho da la 00:42:17 (khong phai 01:00:00 cua markup)', atShow, '00:42:17');
    eq('vong mac dinh -> 3 the', r.lis().length, 3);
    eq('luon "Ket thuc sau"', labels(r), ENDS);
    eq('vong mac dinh -> tieu de "Flash Sale" (giu data-i18n)', title(r), ['Flash Sale', 'ix.flashTitle']);
    check('cum dong ho hien', !q(r, '.flash-countdown').hidden);
    eq('nhan tro nang dong ho giu nguyen markup', q(r, '.flash-clock').getAttribute('data-i18n-aria'), 'ix.flashTimerAria');
    eq('khong next_program -> an dong "Sap toi"', upNext(r), [true, '']);
    eq('lich tick canh ranh gioi giay: 2537000 % 1000 = 0 -> 1000 + 20', r.timers.delays(), [1020]);
    eq('dang ky onChange 1 lan', api.subs.length, 1);
    eq('3 the -> nut an', [r.prev.hidden, r.next.hidden], [true, true]);
  }
  {
    const r = await show(st(defR(make(12, 100))));
    eq('12 san pham -> dung 10 the', r.lis().length, 10);
    eq('10 the dung thu tu API', ids(r), [101, 102, 103, 104, 105, 106, 107, 108, 109, 110]);
    check('12 san pham -> nut hien', !r.prev.hidden && !r.next.hidden);
  }
  {
    const r = await show(st(defR(make(3)), NEXT), { remaining: 90061000 });
    eq('hon 24 gio -> khong o ngay, gio dem tiep 25:01:01', clockText(r), '25:01:01');
  }

  {
    const r = await show(st(defR([product(1, { price: 200000, sale_price: 150000, flash_price: 99000 }), product(2, { price: 300000, sale_price: 250000 })])));
    eq('vong mac dinh -> price gach + sale_price, -% so voi price (bo qua flash_price)', [prices(r, 0), prices(r, 1)],
      [['200.000₫', '150.000₫', '-25%'], ['300.000₫', '250.000₫', '-16%']]);
  }
  {
    const r = await show(st(progR([product(1, { price: 300000, sale_price: 250000, flash_price: 199000 }), product(2, { price: 200000, sale_price: 150000, flash_price: 133333 })])));
    eq('vong chuong trinh -> price gach + flash_price, -% so voi price lam tron xuong', [prices(r, 0), prices(r, 1)],
      [['300.000₫', '199.000₫', '-33%'], ['200.000₫', '133.333₫', '-33%']]);
    eq('vong chuong trinh -> tieu de = round.title, bo data-i18n', title(r), ['Black Friday', null]);
    r.i18n.current = 'en';
    r.doc.dispatchEvent({ type: 'langchange' });
    eq('doi EN -> ten chuong trinh khong dich', title(r), ['Black Friday', null]);
  }
  {
    const evil = '<img src=x onerror=alert(1)>';
    const r = await show(st(progR(flashItems(2), { title: evil })));
    eq('ten chuong trinh chua HTML -> chi la chu', [q(r, 'h4').textContent, q(r, 'h4').children.length], [evil, 0]);
  }
  for (const t of [null, '']) {
    const r = await show(st(progR(flashItems(2), { title: t })));
    eq('vong chuong trinh, title ' + JSON.stringify(t) + ' -> "Flash Sale"', title(r), ['Flash Sale', 'ix.flashTitle']);
  }
  {
    const r = await show(st(defR(make(2))), { lang: 'en' });
    eq('mo trang o EN -> tieu de vong mac dinh qua khoa dich', title(r), ['Flash Sale', 'ix.flashTitle']);
  }

  {
    const api = fakeApi(1234000, 1234000);
    const r = await show(st(defR(make(3), { ends_at: NEXT.starts_at }), NEXT), { api });
    eq('vong mac dinh + next_program -> dong "Sap toi" (gio VN, MM:SS)', upNext(r), [false, 'Sắp tới: Black Friday lúc 12:30 — còn 20:34']);
    api.remaining = 1233500; api.nextRemaining = 1233500;
    r.timers.runAll();
    eq('chua qua giay -> giu nguyen', upNext(r)[1], 'Sắp tới: Black Friday lúc 12:30 — còn 20:34');
    api.remaining = 1232999; api.nextRemaining = 1232999;
    r.timers.runAll();
    eq('dem lui MM:SS theo tick', upNext(r)[1], 'Sắp tới: Black Friday lúc 12:30 — còn 20:33');
    r.i18n.current = 'en';
    r.doc.dispatchEvent({ type: 'langchange' });
    eq('doi EN -> "Up next"', upNext(r), [false, 'Up next: Black Friday at 12:30 — in 20:33']);
    r.i18n.current = 'vi';
    r.doc.dispatchEvent({ type: 'langchange' });
    api.remaining = 0; api.nextRemaining = 0;
    r.timers.runAll();
    eq('toi gio -> "con 00:00" + "Da ket thuc", cho API', [upNext(r), labels(r), clockText(r)],
      [[false, 'Sắp tới: Black Friday lúc 12:30 — còn 00:00'], ENDED, '00:00:00']);
    api.remaining = 1800000; api.nextRemaining = null;
    api.change(st(progR(flashItems(2, 40))));
    eq('vong chuong trinh bat dau -> an "Sap toi", tieu de = ten, "Ket thuc sau" + dong ho moi', [upNext(r), title(r), labels(r), clockText(r)],
      [[true, ''], ['Black Friday', null], ENDS, '00:30:00']);
    eq('the cua vong chuong trinh', ids(r), [41, 42]);
    eq('ve lai khong de lich tick chong nhau', r.timers.pending.size, 1);
    api.remaining = 3600000;
    api.change(st(defR(make(2, 60))));
    eq('het vong chuong trinh -> vong mac dinh: tieu de "Flash Sale" lai co data-i18n', [title(r), upNext(r)[0]], [['Flash Sale', 'ix.flashTitle'], true]);
  }
  for (const [ms, text] of [[3600000, '60:00'], [59001, '01:00'], [61000, '01:01'], [999, '00:01']]) {
    const r = await show(st(defR(make(1)), NEXT), { remaining: ms, nextRemaining: ms });
    eq('con ' + ms + ' ms -> ' + text, upNext(r)[1], 'Sắp tới: Black Friday lúc 12:30 — còn ' + text);
  }
  {
    const r = await show(st(progR(flashItems(2)), NEXT), { nextRemaining: 600000 });
    eq('dang vong chuong trinh, du co next_program -> khong hien "Sap toi"', upNext(r), [true, '']);
  }
  {
    const evil = '<img src=x onerror=alert(1)>';
    const r = await show(st(defR(make(1)), Object.assign({}, NEXT, { name: evil, starts_at: '2026-12-03T17:05:00.000Z' })), { nextRemaining: 300000 });
    const p = q(r, '.flash-upnext');
    eq('ten chua HTML trong "Sap toi" -> chi la chu; qua nua dem VN -> 00:05', [p.textContent, p.children.length],
      ['Sắp tới: ' + evil + ' lúc 00:05 — còn 05:00', 0]);
  }

  {
    const api = fakeApi(2537400);
    const r = await show(st(defR(make(3))), { api });
    eq('ve lan dau', clockText(r), '00:42:18');
    eq('lich tick = 400 + 20', r.timers.delays(), [420]);
    ['h', 'm', 's'].forEach((u) => trackWrites(cellOf(r, u)));
    api.remaining = 2536990;
    r.timers.runAll();
    eq('tick -> 00:42:17', clockText(r), '00:42:17');
    eq('chi o giay duoc ghi (h, m khong doi)', ['h', 'm', 's'].map((u) => cellOf(r, u)._writes), [0, 0, 1]);
    eq('lich tick ke = 990 + 20', r.timers.delays(), [1010]);
    r.timers.runAll();
    eq('remaining khong doi -> khong ghi DOM them', ['h', 'm', 's'].map((u) => cellOf(r, u)._writes), [0, 0, 1]);

    api.remaining = 1800000;
    r.doc.visibilityState = 'hidden';
    r.doc.fire('visibilitychange');
    eq('visibilitychange sang hidden -> khong ve', clockText(r), '00:42:17');
    r.doc.visibilityState = 'visible';
    r.doc.fire('visibilitychange');
    eq('visibilitychange sang visible -> ve lai ngay', clockText(r), '00:30:00');
    api.remaining = 900000;
    r.win._l.pageshow({ persisted: true });
    eq('pageshow -> ve lai ngay', clockText(r), '00:15:00');
    eq('van chi 1 lich tick', r.timers.pending.size, 1);
  }

  for (const [label, round] of [['vong mac dinh', defR(make(3))], ['vong chuong trinh', progR(flashItems(3))]]) {
    const api = fakeApi(1500);
    const r = await show(st(round), { api });
    api.remaining = 0;
    r.timers.runAll();
    eq(label + ' ve 0 -> 00:00:00 + "Da ket thuc"', [clockText(r), labels(r)], ['00:00:00', ENDED]);
    eq(label + ' ve 0 -> the + link van con', [r.lis().length, r.card(0).querySelector('.product-thumb').getAttribute('href')],
      [3, 'product.html?id=1']);
    r.timers.runAll();
    eq(label + ': van "Da ket thuc" cho toi khi API tra vong moi', [labels(r), clockText(r)], [ENDED, '00:00:00']);
    api.remaining = 3600000;
    api.change(st(defR(make(2, 50))));
    eq(label + ' -> vong moi: ve lai "Ket thuc sau" + dong ho + the moi', [labels(r), clockText(r), ids(r)], [ENDS, '01:00:00', [51, 52]]);
    api.change(st(null));
    check(label + ': API loi sau do -> an muc', r.section.hidden);
    eq(label + ': an muc -> go het the, dung tick', [r.lis().length, r.timers.pending.size], [0, 0]);
    api.remaining = 600000;
    api.change(st(defR(make(1, 70))));
    check(label + ': sau do co vong moi -> hien lai', !r.section.hidden && labels(r).join() === ENDS.join() && r.lis().length === 1);
  }

  {
    const cases = [
      [100000, 88000, '-12%'], [10000, 8000, '-20%'], [20000, 11000, '-45%'], [100000, 66666, '-33%'],
      [100000, 100000, null], [100000, 0, null], [100000, 99900, null], [100000, 120000, null],
    ];
    for (const [label, round] of [['chuong trinh', progR(cases.map((c, i) => product(i + 1, { price: c[0], flash_price: c[1] })))],
      ['mac dinh', defR(cases.map((c, i) => product(i + 1, { price: c[0], sale_price: c[1] })))]]) {
      const r = await show(st(round));
      cases.forEach((c, i) => {
        const badge = r.card(i).querySelector('.flash-badge-pct');
        if (c[2]) eq(label + ': badge ' + c[0] + '/' + c[1] + ' -> ' + c[2], [badge.hidden, badge.textContent], [false, c[2]]);
        else check(label + ': badge ' + c[0] + '/' + c[1] + ' -> khong hien', badge.hidden);
      });
      eq(label + ': 100000/99900 (pct 0) van hien 2 dong gia', prices(r, 6).slice(0, 2), ['100.000₫', '99.900₫']);
    }
  }

  // --- hết hàng ---
  {
    const r = await show(st(progR([product(1, { stock: 0, flash_price: 50000 }), product(2, { available: false, stock: 4, flash_price: 50000 }), product(3, { flash_price: 50000 })])));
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
    const r = await show(st(defR([product(25, { name_vi: 'Giày Nam', name_en: 'Men Shoes' }), product(26, { name_en: '', images: [] })])));
    const c = r.card(0);
    eq('ten theo VI', c.querySelector('.product-name').textContent, 'Giày Nam');
    eq('alt = ten', c.querySelector('img').getAttribute('alt'), 'Giày Nam');
    eq('link anh -> product.html?id=25', c.querySelector('.product-thumb').getAttribute('href'), 'product.html?id=25');
    eq('link ten -> product.html?id=25', c.querySelector('.product-name').getAttribute('href'), 'product.html?id=25');
    eq('anh = images[0]', c.querySelector('img').getAttribute('src'), 'img/p25.png');
    eq('thieu anh -> anh du phong cua products-render', r.card(1).querySelector('img').getAttribute('src'), 'img/breeze.png');
    eq('gia goc + gia sale dinh dang money()', prices(r, 0).slice(0, 2), ['100.000₫', '80.000₫']);
    r.i18n.current = 'en';
    r.doc.dispatchEvent({ type: 'langchange' });
    eq('langchange -> ten EN', c.querySelector('.product-name').textContent, 'Men Shoes');
    eq('langchange -> alt EN', c.querySelector('img').getAttribute('alt'), 'Men Shoes');
    eq('thieu name_en -> dung name_vi', r.card(1).querySelector('.product-name').textContent, 'SP 26');
  }
  {
    const r = await show(st(defR([product(1, { stock: 0 })])), { lang: 'en' });
    eq('mo trang o EN -> badge het hang tieng Anh', r.card(0).querySelector('.flash-badge-soldout').textContent, 'Sold out');
  }

  // --- tên chứa HTML -> chỉ là chữ ---
  {
    const evil = '<img src=x onerror=alert(1)>';
    const r = await show(st(defR([product(1, { name_vi: evil })])));
    const nm = r.card(0).querySelector('.product-name');
    eq('ten chua HTML hien nguyen van dang chu', nm.textContent, evil);
    eq('ten chua HTML khong tao phan tu con', nm.children.length, 0);
    eq('alt giu nguyen van', r.card(0).querySelector('img').getAttribute('alt'), evil);
    const src = fs.readFileSync(path.join(__dirname, '..', 'page-index-flash.js'), 'utf8');
    check('page-index-flash.js khong dung innerHTML', !/innerHTML/.test(src));
  }

  // --- carousel: cuộn 1 khung + vòng lặp hai chiều ---
  {
    const seq = (a, b) => { const o = []; for (let i = a; i <= b; i++) o.push(i); return o; };
    const last = (r) => r.viewport.scrolls[r.viewport.scrolls.length - 1];
    const near = (a, b) => Math.abs(a - b) < 0.01;
    // smooth scroll tới đích rồi phát sự kiện scroll, như trình duyệt.
    const arrive = (r) => { r.viewport.scrollLeft = last(r).left; r.viewport.fire('scroll'); };
    const guards = (r) => r.timers.delays().filter((d) => d === 1500);

    {
      const r = await show(st(defR(make(10))));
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
      eq('toi dich -> huy chot chan', guards(r).length, 0);

      r.prev.click();
      eq('o dau bam < -> 5 the cuoi nhan ban vao ben trai', ids(r), seq(6, 10).concat(seq(1, 10)));
      check('chen ben trai -> nhay ngam de giu khung dang xem', near(vp.scrollLeft, 1416));
      eq('roi truot smooth ve 0', last(r), { left: 0, behavior: 'smooth' });
      arrive(r);
      eq('toi dich -> con dung 10 the (chieu <)', ids(r), seq(1, 10));
      check('toi dich -> dung o 5 the cuoi', near(vp.scrollLeft, 1416) && last(r).behavior === 'instant');
    }
    {
      const r = await show(st(defR(make(10))));
      r.viewport.scrollLeft = 1416;
      r.next.click();
      eq('chot chan 1500ms', guards(r), [1500]);
      r.timers.runAll();
      eq('luot truot bi ngat -> chot chan van go the nhan ban va ve dau', [ids(r), r.viewport.scrollLeft], [seq(1, 10), 0]);
      r.viewport.fire('scroll');
      eq('sau do scroll khong lam gi them', r.lis().length, 10);
    }
    {
      const r = await show(st(progR(flashItems(7))));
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
      const r = await show(st(defR(make(10))), { reducedMotion: true });
      r.next.click();
      eq('prefers-reduced-motion -> behavior auto', r.viewport.scrolls[0].behavior, 'auto');
      r.viewport.scrollLeft = 1416;
      r.next.click();
      eq('reduced-motion o cuoi bam > -> ve dau ngay, khong nhan ban', [r.viewport.scrollLeft, r.lis().length], [0, 10]);
      r.prev.click();
      check('reduced-motion o dau bam < -> toi cuoi ngay', near(r.viewport.scrollLeft, 1416) && r.lis().length === 10);
    }
    {
      const api = fakeApi(3600000);
      const r = await show(st(defR(make(10))), { api });
      r.viewport.scrollLeft = 1416;
      r.next.click();
      eq('dang truot vong -> 15 the', r.lis().length, 15);
      api.change(st(progR(flashItems(6, 200))));
      eq('doi vong giua luc truot -> chi con the vong moi', ids(r), seq(201, 206));
      eq('doi vong -> chot chan bi huy', guards(r).length, 0);
    }
  }

  {
    const roots = [];
    const wishlist = {
      decorate(root) {
        roots.push(root);
        root.querySelectorAll('.product-top').forEach((top) => {
          if (!top.querySelector('.wish-heart')) top.appendChild(new TNode('button', { class: 'wish-heart', type: 'button' }));
        });
        return true;
      },
    };
    const items = [
      product(1, { size_configured: false, color_configured: false, variants: [{ id: 901 }] }),
      product(2, { size_configured: false, color_configured: true, variants: [{ id: 902 }, { id: 903 }] }),
      product(3, { size_configured: true, color_configured: false, variants: [{ id: 904 }] }),
      product(4),
    ].concat(make(6, 10));
    const api = fakeApi(3600000);
    const r = await show(st(defR(items)), { api, wishlist });
    const item = (i) => r.card(i).querySelector('.product-item');
    eq('the khong size/mau -> co du lieu bien the de tha tim tai cho',
      [item(0).getAttribute('data-size-configured'), item(0).getAttribute('data-color-configured'), item(0).getAttribute('data-variant-id')],
      ['false', 'false', '901']);
    eq('the co mau -> khong gan data-variant-id', [item(1).getAttribute('data-color-configured'), item(1).getAttribute('data-variant-id')], ['true', null]);
    eq('the co size -> khong gan data-variant-id', [item(2).getAttribute('data-size-configured'), item(2).getAttribute('data-variant-id')], ['true', null]);
    eq('thieu du lieu bien the -> khong gan data-variant-id', item(3).getAttribute('data-variant-id'), null);
    check('dung xong danh sach -> gan tim cho danh sach', roots.length === 1 && roots[0] === r.list);
    check('moi the that co dung 1 nut tim', r.lis().every((li) => li.querySelectorAll('.wish-heart').length === 1));
    r.viewport.scrollLeft = 1416;
    r.next.click();
    const clones = r.lis().slice(10);
    eq('truot vong -> co 5 the nhan ban', clones.length, 5);
    check('the nhan ban -> khong nhan doi nut tim', clones.every((li) => li.querySelectorAll('.wish-heart').length === 1));
    check('the nhan ban -> nut tim khong focus duoc', clones.every((li) => li.querySelector('.wish-heart').getAttribute('tabindex') === '-1' &&
      li.getAttribute('inert') !== null));
    check('the that -> nut tim van focus duoc', r.lis().slice(0, 10).every((li) => li.querySelector('.wish-heart').getAttribute('tabindex') === null));
    api.change(st(progR(flashItems(6, 300))));
    eq('doi vong -> gan tim lai cho danh sach moi', roots.length, 2);
    check('doi vong -> moi the moi co dung 1 nut tim', r.lis().length === 6 && r.lis().every((li) => li.querySelectorAll('.wish-heart').length === 1));
  }
  {
    const css = fs.readFileSync(path.join(ROOT, 'client/css/index-flash.css'), 'utf8');
    const rule = (css.match(/\.flash-badge-soldout \{[^}]*\}/) || [''])[0];
    check('badge het hang nam ben trai, duoi badge phan tram', /left: 10px/.test(rule) && /top: 38px/.test(rule) && !/right:/.test(rule));
    check('khong co badge phan tram -> badge het hang len sat tren', /\.flash-badge-pct\[hidden\] \+ \.flash-badge-soldout \{ top: 10px; \}/.test(css));
    const src = fs.readFileSync(path.join(ROOT, 'server/views/pages/index.ejs'), 'utf8');
    check('template: badge phan tram dung truoc badge het hang',
      /<span class="flash-badge flash-badge-pct"><\/span>\s*<span class="flash-badge flash-badge-soldout"/.test(src));
  }

  // --- không có hook debug / tua giờ trong code chạy thật ---
  {
    const src = fs.readFileSync(path.join(__dirname, '..', 'page-index-flash.js'), 'utf8');
    check('khong doc tham so URL (location.search)', !/location\.search|URLSearchParams/.test(src));
    check('khong dung setInterval', !/setInterval/.test(src));
    check('khong tu goi API (dung BreezeFlashSale)', !/fetch\(|\/api\//.test(src));
    check('khong doc dang cu { sale } / status / o ngay / "Bat dau sau"', !/\.sale\b|status|starts_in|startsIn|flash-starts-in|flashDays|data-unit="d"|'upcoming'|'running'/.test(src));
    check('khong co chu thich', !/\/\*|\/\//.test(src.replace(/https?:\/\//g, '')));
  }
})();
