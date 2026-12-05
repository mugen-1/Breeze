const { check, eq } = require('./helpers/assert');
const { load, wait } = require('./helpers/sandbox');
const { El, makeDoc } = require('./helpers/dom');
const { makeTreeDoc } = require('./helpers/tree-dom');

const T0 = '2026-12-05T03:00:00.000Z';
const T1 = '2026-12-05T03:30:00.000Z';
const T2 = '2026-12-05T03:31:00.000Z';
const T3 = '2026-12-05T04:01:00.000Z';
const TITLE = 'Giờ Vàng <img src=x onerror=alert(1)>';
const EVIL = 'Áo <img src=x onerror=alert(2)>';
const FLASH = { sale_id: 7, flash_price: 90000, ends_at: T1 };
const PROGRAM = { kind: 'program', flash_sale_id: 7, title: TITLE, starts_at: T0, ends_at: T1, items: [{ id: 1, flash_price: 90000 }] };
const NEXT_PROGRAM = { kind: 'program', flash_sale_id: 7, title: TITLE, starts_at: T2, ends_at: T3, items: [{ id: 2, flash_price: 150000 }] };
const DEFAULT = { kind: 'default', flash_sale_id: null, title: null, starts_at: T1, ends_at: T2, items: [{ id: 2 }] };

function product(id, flashOn) {
  const base = {
    1: { id: 1, name_vi: EVIL, name_en: 'Jacket', price: 150000, sale_price: 120000, stock: 5, category_slug: 'sanpham-ao' },
    2: { id: 2, name_vi: 'Quần', name_en: 'Pants', price: 200000, sale_price: null, stock: 5, category_slug: 'sanpham-ao' },
    3: { id: 3, name_vi: 'Váy', name_en: 'Dress', price: 300000, sale_price: 250000, stock: 5, category_slug: 'sanpham-ao' },
  }[id];
  return Object.assign({ images: [id + '.png'], variants: [{ id: id * 10 + 1, size: null, available: true }],
    size_configured: false, color_configured: false, available: true, flash: null }, base,
    flashOn ? { flash: Object.assign({}, FLASH) } : {});
}
const LIST_FLASH = () => [product(1, true), product(2), product(3)];
const LIST_PLAIN = () => [product(1), product(2), product(3)];

function flashApi(round) {
  const api = { st: round ? { round, next_program: null } : null };
  api.ready = Promise.resolve(api.st);
  api.get = () => api.st;
  return api;
}
function reply(body, status) {
  status = status || 200;
  return Promise.resolve({ ok: status >= 200 && status < 300, status, json: () => Promise.resolve(JSON.parse(JSON.stringify(body))) });
}
function memStore(init) {
  const data = Object.assign({}, init || {});
  return { data, getItem: (k) => (data[k] === undefined ? null : data[k]), setItem: (k, v) => { data[k] = String(v); } };
}
const txt = (root, sel) => { const n = root && root.querySelector(sel); return n ? n.textContent : null; };
function priceInfo(box) {
  return {
    flash: box.classList.contains('is-flash'),
    def: txt(box, '.price-default'), sale: txt(box, '.price-sale'), label: txt(box, '.price-flash-label'),
    labelKids: box.querySelector('.price-flash-label') ? box.querySelector('.price-flash-label').children.filter((c) => c.nodeType === 1).length : null,
  };
}
const listCalls = (r) => r.net.calls.filter((u) => u.indexOf('/api/products?') !== -1);
const card = (doc, id) => doc.querySelector('.product-item[data-id="' + id + '"]');
const cardPrice = (doc, id) => priceInfo(card(doc, id).querySelector('.product-price'));

function setupList(opts) {
  const net = { list: opts.list, fail: false, calls: [], reloads: 0 };
  const doc = makeTreeDoc('<main><ul class="products"></ul></main>', { bodyAttrs: opts.bodyAttrs });
  const store = memStore();
  const r = load('products-render.js', {
    deps: ['routes.js', 'utils-format.js', 'cart.js'],
    doc,
    globals: {
      fetch(u) { net.calls.push(u); return net.fail ? Promise.reject(new Error('offline')) : reply(net.list); },
      localStorage: store,
    },
    window: {
      API_BASE: 'http://x', BreezeFlashSale: opts.api,
      __i18n: { current: 'vi', t: (k) => k, T: { vi: { cart: { add: 'Them', added: 'Da them' }, fd: { noProduct: 'Rong' } } } },
      location: { pathname: '/sanpham-ao.html', search: '', reload() { net.reloads++; } },
    },
  });
  r.win._injectAddToCartButtons = () => r.sandbox._injectAddToCartButtons();
  doc.fire('DOMContentLoaded');
  return Object.assign(r, { net, store });
}

function setupSearch(opts) {
  const net = { list: opts.list, fail: false, calls: [] };
  const doc = makeTreeDoc('<input id="search-input"><h2 id="search-title"></h2><ul id="results" class="products"></ul><div id="no-result"></div>');
  const r = load('page-search.js', {
    deps: ['routes.js', 'utils-format.js', 'utils-i18n.js'],
    doc,
    globals: { fetch(u) { net.calls.push(u); return net.fail ? Promise.reject(new Error('offline')) : reply(net.list); } },
    window: {
      API_BASE: 'http://x', BreezeFlashSale: opts.api, location: { search: '?q=' + encodeURIComponent(opts.q === undefined ? 'a' : opts.q) },
      __i18n: { current: 'vi', t: (k, p) => (p ? k + JSON.stringify(p) : k) },
      _injectAddToCartButtons() {},
    },
  });
  return Object.assign(r, { net });
}

const PD_HTML = '<div id="pd-root" class="product-item"><div id="pd-price" class="pd-price product-price">0đ</div>' +
  '<button class="pd-add"></button><div class="pd-size-head"><span class="pd-size-label"></span></div>' +
  '<div id="pd-color-group"><div id="pd-colors"></div></div><div id="pd-sizes"></div></div>' +
  '<ul id="pd-related-list"></ul>';
function setupProduct(opts) {
  const net = { detail: opts.detail, related: opts.related, fail: false, calls: [], reloads: 0 };
  const doc = makeTreeDoc(PD_HTML, { autoCreate: true });
  const r = load('page-product.js', {
    deps: ['routes.js', 'utils-format.js', 'utils-i18n.js'],
    doc,
    globals: {
      fetch(u) {
        net.calls.push(u);
        if (net.fail) return Promise.reject(new Error('offline'));
        return /\/api\/products\/\d+$/.test(u) ? reply(net.detail) : reply(net.related);
      },
    },
    window: {
      API_BASE: 'http://x', BreezeFlashSale: opts.api,
      location: { search: '?id=' + opts.detail.id, pathname: '/product.html', reload() { net.reloads++; } },
      __i18n: { current: 'vi', t: (k) => k, T: { vi: { page: { 'sanpham-ao': 'Áo' }, cart: { add: 'Them' } } } },
      _injectAddToCartButtons() {},
    },
  });
  return Object.assign(r, { net });
}

function setupCartJs(opts) {
  const calls = [], fetches = [];
  let onAuth = null;
  const net = { cart: opts.serverCart || { items: [] }, products: opts.products || {}, fail: false };
  const store = memStore({ bookstore_cart: JSON.stringify(opts.localCart || []) });
  const r = load('cart.js', {
    deps: ['routes.js'],
    globals: {
      localStorage: store,
      fetch(u) {
        fetches.push(u);
        if (net.fail) return Promise.reject(new Error('offline'));
        const id = Number(u.split('/').pop());
        const res = net.products[id] ? reply(net.products[id]) : reply({ message: 'not found' }, 404);
        return net.hold ? net.hold.then(() => res) : res;
      },
    },
    window: {
      API_BASE: 'http://x', location: { pathname: opts.pathname || '/cart.html', search: '' },
      AuthHelper: {
        onChange(fn) { onAuth = fn; },
        apiFetch(url, o) { calls.push({ url, method: (o && o.method) || 'GET' }); return reply(net.cart); },
      },
    },
  });
  r.doc.fire('DOMContentLoaded');
  onAuth(opts.guest ? null : { uid: 'u1' });
  return Object.assign(r, { calls, fetches, net, store, ready: wait(), login: (u) => onAuth(u) });
}
function fireRound(doc, type, detail) { doc.fire(type, { detail }); }

const SERVER_CART = () => ({
  items: [
    { product_id: 1, variant_id: 11, name_vi: EVIL, name_en: 'Jacket', image: '1.png', price: 150000, sale_price: 120000,
      unit_price: 90000, flash: Object.assign({}, FLASH), stock: 5, quantity: 2, available: true },
    { product_id: 2, variant_id: 21, name_vi: 'Quần', name_en: 'Pants', image: '2.png', price: 200000, sale_price: null,
      unit_price: 200000, flash: null, stock: 5, quantity: 1, available: true },
  ],
});

console.log('flash-prices (products-render / page-search / page-product / gio)');

(async function () {
  {
    const api = flashApi(PROGRAM);
    const r = setupList({ list: LIST_FLASH(), api, bodyAttrs: { 'data-category': 'sanpham-ao' } });
    await wait();
    eq('danh muc: goi API danh sach dung tham so', r.net.calls, ['http://x/api/products?category=sanpham-ao&onsale=0']);
    eq('danh muc: san pham co flash -> gia goc gach + gia flash + nhan ten chuong trinh', cardPrice(r.doc, 1),
      { flash: true, def: '150.000₫', sale: '90.000₫', label: TITLE, labelKids: 0 });
    eq('danh muc: san pham khong flash, khong sale -> chi gia thuong', [cardPrice(r.doc, 2).flash, cardPrice(r.doc, 2).sale,
      cardPrice(r.doc, 2).label, txt(card(r.doc, 2), '.product-price')], [false, null, null, '200.000₫']);
    eq('danh muc: san pham chi co sale_price -> hien nhu cu, khong nhan', cardPrice(r.doc, 3),
      { flash: false, def: '300.000₫', sale: '250.000₫', label: null, labelKids: null });
    check('XSS ten san pham: khong sinh the img co onerror', r.doc.querySelectorAll('img[onerror]').length === 0);
    eq('XSS ten san pham: hien nguyen van bang chu', txt(card(r.doc, 1), '.product-name'), EVIL);
    check('nut Them gio KHONG bi khoa trong vong chuong trinh', card(r.doc, 1).querySelector('.btn-add-cart') !== null &&
      card(r.doc, 1).querySelector('.btn-add-cart').disabled === false);

    r.sandbox.addToCart(card(r.doc, 1).querySelector('.btn-add-cart'));
    const saved = JSON.parse(r.store.data.bookstore_cart);
    eq('gio khach: gia luu lay tu .price-sale = flash_price', saved.map((x) => [x.id, x.price]), [[1, 90000]]);

    r.net.list = LIST_PLAIN();
    api.st = { round: DEFAULT, next_program: null };
    fireRound(r.doc, 'flashsale:end', { round: DEFAULT, next_program: null, previous: PROGRAM });
    fireRound(r.doc, 'flashsale:change', { round: DEFAULT, next_program: null, previous: PROGRAM });
    await wait();
    eq('end -> goi lai DUNG API danh sach hien tai, 1 lan', listCalls(r).slice(1), ['http://x/api/products?category=sanpham-ao&onsale=0']);
    eq('end -> gio khach (co san pham 1 cua vong) lam moi dong do qua /api/products/1', r.net.calls.filter((u) => /\/api\/products\/\d+$/.test(u)),
      ['http://x/api/products/1']);
    eq('end -> gia ve sale_price, bo nhan, khong reload trang', [cardPrice(r.doc, 1), r.net.reloads],
      [{ flash: false, def: '150.000₫', sale: '120.000₫', label: null, labelKids: null }, 0]);

    r.net.list = LIST_FLASH();
    api.st = { round: PROGRAM, next_program: null };
    fireRound(r.doc, 'flashsale:start', { round: PROGRAM, next_program: null, previous: DEFAULT });
    await wait();
    eq('start -> gia flash hien lai', cardPrice(r.doc, 1).sale, '90.000₫');

    fireRound(r.doc, 'flashsale:end', { round: NEXT_PROGRAM, next_program: null, previous: PROGRAM });
    fireRound(r.doc, 'flashsale:start', { round: NEXT_PROGRAM, next_program: null, previous: PROGRAM });
    await wait();
    eq('end + start cung luc -> chi goi API danh sach 1 lan', listCalls(r).length, 4);

    r.net.fail = true;
    fireRound(r.doc, 'flashsale:end', { round: DEFAULT, next_program: null, previous: PROGRAM });
    await wait();
    eq('loi mang khi lam moi -> giu nguyen danh sach va gia', [card(r.doc, 1) !== null, cardPrice(r.doc, 1).sale], [true, '90.000₫']);
  }

  {
    const api = flashApi(Object.assign({}, PROGRAM, { flash_sale_id: 99 }));
    const r = setupList({ list: LIST_FLASH(), api, bodyAttrs: { 'data-category': 'sanpham-ao' } });
    await wait();
    eq('flash_sale_id khac vong dang chay -> nhan "Flash Sale"', cardPrice(r.doc, 1).label, 'Flash Sale');
    const pending = { round: null };
    const late = { st: null, get: () => late.st };
    late.ready = new Promise((res) => { pending.resolve = res; });
    const r2 = setupList({ list: LIST_FLASH(), api: late, bodyAttrs: { 'data-category': 'sanpham-ao' } });
    await wait();
    eq('BreezeFlashSale chua san sang -> tam hien "Flash Sale"', cardPrice(r2.doc, 1).label, 'Flash Sale');
    late.st = { round: PROGRAM, next_program: null };
    pending.resolve(late.st);
    await wait();
    eq('BreezeFlashSale san sang sau -> nhan doi thanh ten chuong trinh', cardPrice(r2.doc, 1).label, TITLE);
    late.st = { round: Object.assign({}, PROGRAM, { title: 'Sale Trưa' }), next_program: null };
    r2.doc.fire('flashsale:change', { detail: { round: late.st.round, next_program: null, previous: PROGRAM } });
    eq('flashsale:change (doi ten) -> nhan cap nhat bang textContent', cardPrice(r2.doc, 1).label, 'Sale Trưa');
  }

  {
    const r = setupList({ list: LIST_PLAIN(), api: flashApi(DEFAULT), bodyAttrs: { 'data-category': 'sanpham-ao' } });
    await wait();
    eq('vong mac dinh: hien nhu cu (sale_price), khong nhan', [cardPrice(r.doc, 1), r.doc.querySelectorAll('.price-flash-label').length],
      [{ flash: false, def: '150.000₫', sale: '120.000₫', label: null, labelKids: null }, 0]);
  }

  {
    const r = setupList({ list: [product(1, true), product(3)], api: flashApi(PROGRAM), bodyAttrs: { 'data-onsale': '1' } });
    await wait();
    eq('trang Khuyen Mai: goi onsale=1', r.net.calls, ['http://x/api/products?onsale=1']);
    eq('trang Khuyen Mai: co gia flash + nhan', cardPrice(r.doc, 1), { flash: true, def: '150.000₫', sale: '90.000₫', label: TITLE, labelKids: 0 });
  }

  {
    const api = flashApi(PROGRAM);
    const r = setupSearch({ list: LIST_FLASH(), api, q: 'a' });
    await wait();
    eq('tim kiem: goi /api/products', r.net.calls, ['http://x/api/products']);
    eq('tim kiem: gia flash + nhan ten chuong trinh', cardPrice(r.doc, 1), { flash: true, def: '150.000₫', sale: '90.000₫', label: TITLE, labelKids: 0 });
    eq('tim kiem: sale thuong hien nhu cu', cardPrice(r.doc, 3), { flash: false, def: '300.000₫', sale: '250.000₫', label: null, labelKids: null });
    check('tim kiem: XSS ten san pham khong thanh the', r.doc.querySelectorAll('img[onerror]').length === 0 && txt(card(r.doc, 1), '.product-name') === EVIL);
    const title = r.doc.getElementById('search-title').textContent;
    r.net.list = LIST_PLAIN();
    api.st = { round: DEFAULT, next_program: null };
    fireRound(r.doc, 'flashsale:end', { round: DEFAULT, next_program: null, previous: PROGRAM });
    await wait();
    eq('tim kiem: end -> goi lai API va gia ve thuong', [r.net.calls.length, cardPrice(r.doc, 1).sale, cardPrice(r.doc, 1).label], [2, '120.000₫', null]);
    r.net.list = LIST_FLASH();
    api.st = { round: PROGRAM, next_program: null };
    fireRound(r.doc, 'flashsale:start', { round: PROGRAM, next_program: null, previous: DEFAULT });
    await wait();
    eq('tim kiem: start -> gia flash hien', [r.net.calls.length, cardPrice(r.doc, 1).sale, cardPrice(r.doc, 1).label], [3, '90.000₫', TITLE]);
    r.net.fail = true;
    fireRound(r.doc, 'flashsale:end', { round: DEFAULT, next_program: null, previous: PROGRAM });
    await wait();
    eq('tim kiem: loi mang khi lam moi -> giu ket qua va tieu de', [cardPrice(r.doc, 1).sale, r.doc.getElementById('search-title').textContent], ['90.000₫', title]);
  }

  {
    const r = setupSearch({ list: LIST_PLAIN(), api: flashApi(DEFAULT), q: 'a' });
    await wait();
    eq('tim kiem vong mac dinh: hien nhu cu', cardPrice(r.doc, 1), { flash: false, def: '150.000₫', sale: '120.000₫', label: null, labelKids: null });
    const r2 = setupSearch({ list: LIST_PLAIN(), api: flashApi(DEFAULT), q: '' });
    await wait();
    r2.doc.fire('flashsale:start', { detail: { round: PROGRAM, next_program: null, previous: DEFAULT } });
    await wait();
    eq('tim kiem khong tu khoa -> doi vong KHONG goi API', r2.net.calls.length, 0);
  }

  {
    const api = flashApi(PROGRAM);
    const related = [product(1, true), product(2, true), product(3)].map((p) => Object.assign(p, { id: p.id === 1 ? 9 : p.id }));
    const r = setupProduct({ detail: product(1, true), related, api });
    await wait();
    const price = r.doc.getElementById('pd-price');
    eq('trang san pham: gia goc gach + gia flash + nhan', priceInfo(price), { flash: true, def: '150.000₫', sale: '90.000₫', label: TITLE, labelKids: 0 });
    const relBox = r.doc.getElementById('pd-related-list');
    eq('khoi san pham lien quan: san pham co flash hien gia flash + nhan', priceInfo(card(relBox, 2).querySelector('.product-price')),
      { flash: true, def: '200.000₫', sale: '90.000₫', label: TITLE, labelKids: 0 });
    eq('khoi san pham lien quan: san pham sale thuong hien nhu cu', priceInfo(card(relBox, 3).querySelector('.product-price')),
      { flash: false, def: '300.000₫', sale: '250.000₫', label: null, labelKids: null });
    check('trang san pham: nut Them gio / Mua ngay khong bi khoa vi flash', r.doc.querySelector('.pd-add').disabled === false);
    check('trang san pham: XSS ten chuong trinh khong thanh the', r.doc.querySelectorAll('img[onerror]').length === 0);

    r.doc.getElementById('pd-root').setAttribute('data-variant-id', '11');
    const before = r.net.calls.length;
    r.net.detail = product(1);
    r.net.related = [product(2), product(3)];
    api.st = { round: DEFAULT, next_program: null };
    fireRound(r.doc, 'flashsale:end', { round: DEFAULT, next_program: null, previous: PROGRAM });
    fireRound(r.doc, 'flashsale:change', { round: DEFAULT, next_program: null, previous: PROGRAM });
    await wait();
    eq('trang san pham end -> goi lai /api/products/:id + danh sach lien quan, 1 lan moi loai', r.net.calls.slice(before),
      ['http://x/api/products/1', 'http://x/api/products?category=sanpham-ao']);
    eq('trang san pham end -> gia ve sale_price, khong reload', [priceInfo(price), r.net.reloads],
      [{ flash: false, def: '150.000₫', sale: '120.000₫', label: null, labelKids: null }, 0]);
    eq('trang san pham end -> giu lua chon bien the dang chon', r.doc.getElementById('pd-root').getAttribute('data-variant-id'), '11');
    eq('khoi lien quan end -> ve gia thuong', priceInfo(card(relBox, 2).querySelector('.product-price')).flash, false);

    r.net.detail = Object.assign(product(1, true), { price: 160000 });
    api.st = { round: PROGRAM, next_program: null };
    fireRound(r.doc, 'flashsale:start', { round: PROGRAM, next_program: null, previous: DEFAULT });
    await wait();
    eq('trang san pham start -> gia flash hien lai, gia goc lay theo du lieu moi', [priceInfo(price).sale, priceInfo(price).def], ['90.000₫', '160.000₫']);
    r.net.fail = true;
    fireRound(r.doc, 'flashsale:end', { round: DEFAULT, next_program: null, previous: PROGRAM });
    await wait();
    eq('trang san pham: loi mang khi lam moi -> giu gia cu', priceInfo(price).sale, '90.000₫');
  }

  {
    const r = setupProduct({ detail: product(3), related: [], api: flashApi(DEFAULT) });
    await wait();
    eq('trang san pham vong mac dinh: hien nhu cu', priceInfo(r.doc.getElementById('pd-price')),
      { flash: false, def: '300.000₫', sale: '250.000₫', label: null, labelKids: null });
  }

  {
    const r = setupCartJs({ serverCart: SERVER_CART() });
    await r.ready;
    const items = r.sandbox.getCart();
    eq('gio dang nhap: giu unit_price lam gia, them gia goc + flash', items.map((i) => [i.id, i.price, i.list_price, i.flash && i.flash.sale_id]),
      [[1, 90000, 150000, 7], [2, 200000, 200000, null]]);
    r.calls.length = 0;
    r.net.cart = { items: SERVER_CART().items.map((i) => Object.assign(i, { unit_price: i.sale_price || i.price, flash: null })) };
    fireRound(r.doc, 'flashsale:end', { round: NEXT_PROGRAM, next_program: null, previous: PROGRAM });
    fireRound(r.doc, 'flashsale:start', { round: NEXT_PROGRAM, next_program: null, previous: PROGRAM });
    await wait();
    eq('gio dang nhap: end + start -> tai lai /api/cart dung 1 lan, khong goi API san pham', [r.calls.map((c) => c.method + ' ' + c.url), r.fetches],
      [['GET /api/cart'], []]);
    eq('gio dang nhap: gia ve sale_price sau khi tai lai', r.sandbox.getCart().map((i) => [i.price, i.flash]), [[120000, null], [200000, null]]);
  }

  {
    const r = setupCartJs({ serverCart: SERVER_CART(), pathname: '/checkout.html' });
    await r.ready;
    r.calls.length = 0;
    fireRound(r.doc, 'flashsale:end', { round: DEFAULT, next_program: null, previous: PROGRAM });
    await wait();
    eq('trang thanh toan: doi vong KHONG tu tai lai gio', r.calls.length, 0);
  }

  {
    const local = [
      { id: 1, variant_id: 11, name: EVIL, price: 90000, img: '1.png', qty: 2 },
      { id: 2, variant_id: 21, name: 'Quần', price: 200000, img: '2.png', qty: 1 },
      { id: 3, variant_id: 31, name: 'Váy', price: 250000, img: '3.png', qty: 1 },
      { id: -5, variant_id: null, name: 'Tu do', price: 10000, img: 'x.png', qty: 1 },
    ];
    const r = setupCartJs({ guest: true, localCart: local, products: { 1: product(1), 2: product(2, true), 3: product(3) } });
    await r.ready;
    r.net.products[2].flash.flash_price = 150000;
    fireRound(r.doc, 'flashsale:end', { round: DEFAULT, next_program: null, previous: PROGRAM });
    await wait();
    eq('gio khach end: chi goi API cho dong thuoc vong vua het', r.fetches, ['http://x/api/products/1']);
    eq('gio khach end: dong thuoc vong ve gia thuong, dong khac giu nguyen', r.sandbox.getCart().map((i) => [i.id, i.price]),
      [[1, 120000], [2, 200000], [3, 250000], [-5, 10000]]);
    eq('gio khach end: luu lai localStorage', JSON.parse(r.store.data.bookstore_cart).map((i) => i.price), [120000, 200000, 250000, 10000]);
    eq('gio khach: khong goi /api/cart', r.calls.length, 0);

    fireRound(r.doc, 'flashsale:start', { round: NEXT_PROGRAM, next_program: null, previous: DEFAULT });
    await wait();
    eq('gio khach start: chi goi API cho dong thuoc vong moi', r.fetches.slice(1), ['http://x/api/products/2']);
    eq('gio khach start: dong thuoc vong len gia flash', r.sandbox.getCart().map((i) => i.price), [120000, 150000, 250000, 10000]);

    r.net.fail = true;
    fireRound(r.doc, 'flashsale:end', { round: DEFAULT, next_program: null, previous: NEXT_PROGRAM });
    await wait();
    eq('gio khach loi mang: giu gia cu, khong xoa dong', r.sandbox.getCart().map((i) => [i.id, i.price]),
      [[1, 120000], [2, 150000], [3, 250000], [-5, 10000]]);
    r.net.fail = false;
    delete r.net.products[2];
    fireRound(r.doc, 'flashsale:end', { round: DEFAULT, next_program: null, previous: NEXT_PROGRAM });
    await wait();
    eq('gio khach 404: giu gia cu, khong xoa dong', r.sandbox.getCart().length, 4);
    const n = r.fetches.length;
    fireRound(r.doc, 'flashsale:end', { round: DEFAULT, next_program: null, previous: Object.assign({}, PROGRAM, { items: [{ id: 77 }] }) });
    await wait();
    eq('gio khach: vong khong lien quan gio -> khong goi API nao', r.fetches.length, n);
  }

  {
    const local = [{ id: 1, variant_id: 11, name: 'Ao', price: 90000, img: '1.png', qty: 1 }];
    const r = setupCartJs({ guest: true, localCart: local, products: { 1: product(1) }, serverCart: SERVER_CART() });
    await r.ready;
    let release;
    r.net.hold = new Promise((res) => { release = res; });
    fireRound(r.doc, 'flashsale:end', { round: DEFAULT, next_program: null, previous: PROGRAM });
    await wait();
    eq('gio khach: dang cho API san pham', r.fetches, ['http://x/api/products/1']);
    r.login({ uid: 'u1' });
    await wait();
    release();
    await wait();
    eq('dang nhap giua luc lam moi gia khach -> ket qua cu KHONG ghi de gio tai khoan',
      r.sandbox.getCart().map((i) => [i.id, i.price]), [[1, 90000], [2, 200000]]);
  }

  {
    const doc = makeTreeDoc('', { readyState: 'loading' });
    let items = [
      { id: 1, variant_id: 11, name: EVIL, img: '1.png', price: 90000, list_price: 150000, flash: Object.assign({}, FLASH), qty: 2, stock: 5 },
      { id: 2, variant_id: 21, name: 'Quần', img: '2.png', price: 200000, list_price: 200000, flash: null, qty: 1, stock: 5 },
    ];
    const api = flashApi(PROGRAM);
    load('cart-drawer.js', {
      deps: ['routes.js', 'utils-format.js'],
      doc,
      globals: { getCart: () => items, updateQty() {}, removeFromCart() {}, CART_MAX_QTY: 99, _updateAllBadges() {} },
      window: { __i18n: { t: (k) => k }, BreezeFlashSale: api, location: { href: '' } },
    });
    doc.fire('DOMContentLoaded');
    await wait();
    const line = (id) => doc.querySelector('.cart-line[data-id="v' + id + '"] .cart-line-price');
    eq('drawer: dong flash -> gia goc gach + gia flash + nhan', priceInfo(line(11)), { flash: true, def: '150.000₫', sale: '90.000₫', label: TITLE, labelKids: 0 });
    eq('drawer: dong thuong giu nhu cu', [priceInfo(line(21)).flash, line(21).textContent], [false, '200.000₫']);
    eq('drawer: tong tien theo gia dang ap dung', doc.getElementById('cart-drawer-total').textContent, '380.000₫');
    check('drawer: XSS ten san pham / ten chuong trinh khong thanh the', doc.querySelectorAll('img[onerror]').length === 0 &&
      txt(doc, '.cart-line[data-id="v11"] .cart-line-name') === EVIL);
    api.st = { round: Object.assign({}, PROGRAM, { title: 'Sale Trưa' }), next_program: null };
    doc.fire('flashsale:change', { detail: { round: api.st.round, next_program: null, previous: PROGRAM } });
    eq('drawer: flashsale:change -> nhan cap nhat', priceInfo(line(11)).label, 'Sale Trưa');
    items = items.map((i) => Object.assign({}, i, { qty: 1 }));
    doc.fire('cartchange');
    eq('drawer: ve lai sau cartchange -> nhan dien ngay khi ve', priceInfo(line(11)).label, 'Sale Trưa');
    items = items.map((i) => Object.assign({}, i, { price: i.id === 1 ? 120000 : i.price, flash: null }));
    doc.fire('cartchange');
    eq('drawer: gio tai lai sau end -> ve gia thuong, bo nhan', [priceInfo(line(11)).flash, line(11).textContent], [false, '120.000₫']);
  }

  {
    const doc = makeTreeDoc('<div id="cart-empty"></div><div id="cart-content"><table><tbody id="cart-body"></tbody></table></div>' +
      '<span id="cart-total-price"></span><button class="btn-checkout"></button><div id="checkout-msg"></div>');
    let items = [
      { id: 1, variant_id: 11, name: EVIL, img: '1.png', price: 90000, list_price: 150000, flash: Object.assign({}, FLASH), qty: 2, stock: 5 },
      { id: 2, variant_id: 21, name: 'Quần', img: '2.png', price: 200000, list_price: 200000, flash: null, qty: 1, stock: 5 },
    ];
    const api = flashApi(Object.assign({}, PROGRAM, { flash_sale_id: 8 }));
    load('page-cart.js', {
      doc,
      deps: ['routes.js', 'utils-format.js'],
      globals: { CART_MAX_QTY: 99, getCart: () => items, updateQty() {}, removeFromCart() {} },
      window: { __i18n: { current: 'vi', t: (k) => k, T: { vi: { cartPage: {} } } }, BreezeFlashSale: api, location: { href: '' } },
    });
    doc.fire('DOMContentLoaded');
    const rows = () => doc.getElementById('cart-body').querySelectorAll('tr');
    const cell = (i) => rows()[i].querySelectorAll('td')[2];
    eq('trang gio: dong flash -> gia goc gach + gia flash + nhan "Flash Sale" khi khac vong', priceInfo(cell(0)),
      { flash: true, def: '150.000₫', sale: '90.000₫', label: 'Flash Sale', labelKids: 0 });
    eq('trang gio: dong thuong giu nhu cu', [priceInfo(cell(1)).flash, cell(1).textContent], [false, '200.000₫']);
    eq('trang gio: tam tinh dong + tong theo gia dang ap dung', [txt(rows()[0], '.item-price'), doc.getElementById('cart-total-price').textContent],
      ['180.000₫', '380.000₫']);
    check('trang gio: XSS ten san pham khong thanh the', doc.querySelectorAll('img[onerror]').length === 0 && txt(rows()[0], '.cart-item-name') === EVIL);
    await wait();
    api.st = { round: PROGRAM, next_program: null };
    doc.fire('flashsale:change', { detail: { round: PROGRAM, next_program: null, previous: null } });
    eq('trang gio: dung vong -> nhan ten chuong trinh', priceInfo(cell(0)).label, TITLE);
    items = items.map((i) => Object.assign({}, i, { price: i.id === 1 ? 120000 : i.price, flash: null }));
    doc.fire('cartchange');
    eq('trang gio: gio tai lai sau end -> ve gia thuong', [priceInfo(cell(0)).flash, cell(0).textContent, doc.getElementById('cart-total-price').textContent],
      [false, '120.000₫', '440.000₫']);
  }
})();
