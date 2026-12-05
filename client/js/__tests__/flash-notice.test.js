const fs = require('fs');
const path = require('path');
const { check, eq } = require('./helpers/assert');
const { load, wait } = require('./helpers/sandbox');
const { makeTreeDoc } = require('./helpers/tree-dom');

const ROOT = path.join(__dirname, '..', '..', '..');
const read = (f) => fs.readFileSync(path.join(ROOT, f), 'utf8');
const I18N = load('i18n.js').win.__i18n;
const VI = 'Đã hết giá sale, hẹn lần sau';

const T0 = '2026-12-05T03:00:00.000Z';
const T1 = '2026-12-05T03:30:00.000Z';
const T2 = '2026-12-05T03:31:00.000Z';
const T3 = '2026-12-05T04:01:00.000Z';
const T4 = '2026-12-05T04:02:00.000Z';
const ROUND_A1 = { kind: 'program', flash_sale_id: 7, title: 'Giờ Vàng', starts_at: T0, ends_at: T1, items: [{ id: 1 }, { id: 2 }] };
const ROUND_A2 = Object.assign({}, ROUND_A1, { starts_at: T2, ends_at: T3 });
const DEFAULT = { kind: 'default', flash_sale_id: null, title: null, starts_at: T1, ends_at: T2, items: [{ id: 1 }] };

function memSession() {
  const data = {};
  return { data, getItem: (k) => (data[k] === undefined ? null : data[k]), setItem: (k, v) => { data[k] = String(v); } };
}
function setup(opts) {
  opts = opts || {};
  const doc = makeTreeDoc('<main></main>');
  const session = opts.session || memSession();
  const globals = {
    localStorage: { getItem: (k) => (k === 'bookstore_cart' ? JSON.stringify(opts.cart || []) : null), setItem() {} },
    fetch: () => Promise.reject(new Error('offline')),
  };
  if (opts.toast) globals._cartToast = opts.toast;
  if (opts.getCart) globals.getCart = opts.getCart;
  if (opts.timers) Object.assign(globals, opts.timers.globals);
  if (opts.fetch) globals.fetch = opts.fetch;
  const deps = ['routes.js'].concat(opts.withCart === false ? [] : ['cart.js'], opts.withState ? ['flash-sale-state.js'] : []);
  const r = load('flash-notice.js', {
    deps, doc, globals,
    window: { location: { pathname: opts.pathname || '/index.html', search: opts.search || '' }, sessionStorage: session, __i18n: I18N },
  });
  if (opts.withCart !== false) doc.fire('DOMContentLoaded');
  r.session = session;
  r.toasts = () => doc.body.querySelectorAll('[role="status"]').map((n) => n.textContent);
  r.end = (previous, round) => doc.fire('flashsale:end', { detail: { round: round === undefined ? DEFAULT : round, next_program: null, previous } });
  return r;
}

console.log('flash-notice.js');

(async function () {
  I18N.current = 'vi';
  eq('khoa i18n VI dung cau yeu cau', I18N.t('ix.flashEndedNotice'), VI);
  I18N.current = 'en';
  check('khoa i18n EN co cau rieng', I18N.t('ix.flashEndedNotice') !== 'ix.flashEndedNotice' && I18N.t('ix.flashEndedNotice') !== VI);
  I18N.current = 'vi';

  {
    const r = setup({ pathname: '/product.html', search: '?id=1' });
    r.end(ROUND_A1);
    eq('dang xem san pham thuoc vong -> hien 1 thong bao', r.toasts(), [VI]);
    const t = r.doc.body.querySelector('[role="status"]');
    check('dung toast co san cua cart.js (class cart-toast, role=status, style #cart-toast-style)',
      t.classList.contains('cart-toast') && r.doc.head.querySelector('#cart-toast-style') !== null);
    r.end(ROUND_A1);
    r.end(ROUND_A1);
    eq('cung vong ket thuc lap lai -> KHONG hien them', r.toasts().length, 1);
    eq('khoa sessionStorage theo vong (flash_sale_id + gio bat dau)', Object.keys(r.session.data), ['breeze_flash_notice:7|' + T0]);
    r.end(ROUND_A2);
    eq('vong sau cua CUNG chuong trinh -> hien lai', r.toasts().length, 2);
    r.end(DEFAULT, ROUND_A1);
    eq('ket thuc vong mac dinh (khong phai chuong trinh) -> khong hien', r.toasts().length, 2);
  }

  {
    const session = memSession();
    const r1 = setup({ pathname: '/product.html', search: '?id=1', session });
    r1.end(ROUND_A1);
    const r2 = setup({ pathname: '/product.html', search: '?id=1', session });
    r2.end(ROUND_A1);
    eq('tai lai trang cung tab -> sessionStorage chan hien lai cung vong', [r1.toasts().length, r2.toasts().length], [1, 0]);
  }

  {
    const r = setup({ pathname: '/product.html', search: '?id=9' });
    r.end(ROUND_A1);
    eq('dang xem san pham KHONG thuoc vong, gio rong -> khong hien', r.toasts().length, 0);
    eq('khong lien quan -> khong ghi khoa', Object.keys(r.session.data).length, 0);
    const r2 = setup({ pathname: '/index.html', search: '?id=1' });
    r2.end(ROUND_A1);
    eq('khong o trang san pham (du co ?id) -> khong hien', r2.toasts().length, 0);
  }

  {
    const r = setup({ pathname: '/cart.html', cart: [{ id: 5, price: 100, qty: 1 }, { id: 2, price: 100, qty: 1 }] });
    r.end(ROUND_A1);
    eq('gio khach co san pham thuoc vong -> hien', r.toasts(), [VI]);
    const r2 = setup({ pathname: '/cart.html', cart: [{ id: 5, price: 100, qty: 1 }] });
    r2.end(ROUND_A1);
    eq('gio khach khong co san pham thuoc vong -> khong hien', r2.toasts().length, 0);
  }

  {
    const items = [{ id: 2, variant_id: 21, price: 90000, list_price: 150000, flash: { sale_id: 7 }, qty: 1 }];
    const r = setup({ pathname: '/search.html', withCart: false, getCart: () => items });
    r.end(ROUND_A1);
    eq('gio dang nhap (item dang server) co san pham thuoc vong -> hien', r.toasts(), [VI]);
    const t = r.doc.body.querySelector('[role="status"]');
    eq('khong co toast cart.js -> toast du phong role=status + aria-live=polite', [t.getAttribute('aria-live'), t.textContent], ['polite', VI]);
  }

  {
    I18N.current = 'en';
    const r = setup({ pathname: '/product.html', search: '?id=1' });
    r.end(ROUND_A1);
    eq('tieng Anh -> cau EN', r.toasts(), [I18N.t('ix.flashEndedNotice')]);
    I18N.current = 'vi';
  }

  {
    const r = setup({ pathname: '/product.html', search: '?id=1' });
    Object.defineProperty(r.win, 'sessionStorage', { get() { throw new Error('denied'); } });
    let err = null;
    try { r.end(ROUND_A1); r.end(ROUND_A1); } catch (e) { err = e; }
    eq('sessionStorage nem loi -> van chay, van chi 1 lan moi vong', [err, r.toasts().length], [null, 1]);
    r.end(ROUND_A2);
    eq('sessionStorage nem loi -> vong sau van hien', r.toasts().length, 2);
    const broken = { getItem() { throw new Error('x'); }, setItem() { throw new Error('quota'); } };
    const r2 = setup({ pathname: '/product.html', search: '?id=1', session: broken });
    r2.end(ROUND_A1);
    r2.end(ROUND_A1);
    eq('getItem / setItem nem loi -> 1 lan', r2.toasts().length, 1);
  }

  {
    const r = setup({ pathname: '/product.html', search: '?id=1' });
    r.doc.fire('flashsale:start', { detail: { round: ROUND_A1, next_program: null, previous: DEFAULT } });
    r.doc.fire('flashsale:change', { detail: { round: DEFAULT, next_program: null, previous: ROUND_A1 } });
    eq('chi nghe flashsale:end (start / change khong hien)', r.toasts().length, 0);
  }

  {
    let timers = [], seq = 0, bodies = [];
    const timerApi = { globals: {
      setTimeout(fn) { const id = ++seq; timers.push({ id, fn }); return id; },
      clearTimeout(id) { timers = timers.filter((t) => t.id !== id); },
    } };
    const body = (now, round) => ({ server_now: now, round, next_program: null });
    const fetch = () => Promise.resolve({ ok: true, status: 200, json: () => Promise.resolve(bodies.shift()) });
    bodies = [body(T0, DEFAULT), body(T0, ROUND_A1), body(T1, DEFAULT), body(T2, Object.assign({}, DEFAULT, { starts_at: T2, ends_at: T3 })),
      body(T3, ROUND_A2), body(T3, Object.assign({}, DEFAULT, { starts_at: T3, ends_at: T4 }))];
    const shown = [];
    const r = setup({ pathname: '/product.html', search: '?id=1', withState: true, withCart: false, getCart: () => [],
      toast: (m) => shown.push(m), timers: timerApi, fetch });
    r.toasts = () => shown;
    const step = async () => { await wait(); const t = timers.shift(); t.fn(); await wait(); };
    await wait();
    const seen = [];
    await step(); seen.push(r.toasts().length);
    await step(); seen.push(r.toasts().length);
    await step(); seen.push(r.toasts().length);
    await step(); seen.push(r.toasts().length);
    await step(); seen.push(r.toasts().length);
    eq('tich hop flash-sale-state: mac dinh->CT (0), CT het (1), mac dinh->mac dinh (1), CT vong 2 (1), CT vong 2 het (2)',
      seen, [0, 1, 1, 1, 2]);
  }

  {
    const scripts = read('server/views/partials/scripts.ejs');
    const srcs = (scripts.match(/src="js\/[^"]+"/g) || []).map((s) => s.slice(8, -1));
    eq('scripts.ejs nap flash-notice.js dung 1 lan', srcs.filter((s) => s === 'flash-notice.js').length, 1);
    eq('scripts.ejs: flash-notice.js NGAY SAU flash-sale-state.js', srcs[srcs.indexOf('flash-sale-state.js') + 1], 'flash-notice.js');
    ['checkout', 'invoice'].forEach((page) => {
      check(page + '.html KHONG nap flash-notice.js', !/flash-notice\.js/.test(read('client/' + page + '.html')));
    });
    const pages = require(path.join(ROOT, 'server/lib/pages-config.js'));
    check('khong trang nao nap them flash-notice.js qua pageJs', Object.keys(pages).every((k) => !((pages[k] && pages[k].pageJs) || []).includes('flash-notice.js')));
    const src = read('client/js/flash-notice.js');
    check('flash-notice.js khong innerHTML / khong handler inline / khong chu thich', !/innerHTML|\bon[a-z]+\s*=|\/\*|(^|[^:'"])\/\//m.test(src));
  }
})();
