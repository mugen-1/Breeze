const fs = require('fs');
const path = require('path');
const { check, eq } = require('./helpers/assert');
const { load, wait } = require('./helpers/sandbox');
const { makeTreeDoc, TNode } = require('./helpers/tree-dom');

console.log('page-favourites.js');

const ROOT = path.join(__dirname, '..', '..', '..');
const read = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8');
const VIEW = read('server/views/pages/favourites.ejs');
const MARKUP = VIEW
  .replace("<%= R.href('index') %>", 'index.html')
  .replace("<%= R.href('login', { redirect: 'favourites' }) %>", 'login.html?redirect=favourites');
const I18N = load('i18n.js').win.__i18n;

function deferred() {
  let resolve, reject;
  const promise = new Promise((a, b) => { resolve = a; reject = b; });
  return { promise, resolve, reject };
}
function reply(status, body) {
  return { ok: status >= 200 && status < 300, status, json: () => Promise.resolve(body) };
}
function item(o) {
  return Object.assign({
    product_id: 1, variant_id: 11, name_vi: 'Áo sơ mi', name_en: 'Shirt', image: 'img/a.png', size: 'M', color: 'Đen',
    color_key: 'black', price: 200000, sale_price: null, unit_price: 200000, flash: null, status: 'available',
    created_at: '2026-12-20T10:00:00.000Z',
  }, o || {});
}

function setup(opts) {
  opts = opts || {};
  const doc = makeTreeDoc(MARKUP, { readyState: 'complete' });
  doc.createTextNode = (t) => { const n = new TNode('#text'); n._text = String(t); return n; };
  const calls = [];
  const signals = [];
  const toasts = [];
  const state = {
    list: opts.list || (() => Promise.resolve(reply(200, { items: opts.items || [] }))),
    del: opts.del || (() => Promise.resolve(reply(200, { liked: false }))),
  };
  const auth = {
    ready: opts.ready !== false,
    user: opts.user === undefined ? { uid: 'u1' } : opts.user,
    _cbs: [],
    onChange(cb) { this._cbs.push(cb); if (this.ready) cb(this.user); },
    isLoggedIn() { return !!this.user; },
    getUser() { return this.user; },
    apiFetch(p, o) {
      const method = (o && o.method) || 'GET';
      calls.push(method + ' ' + p);
      signals.push(o && o.signal);
      if (method === 'GET' && p === '/api/wishlist') return state.list(p, o);
      if (method === 'DELETE') return state.del(p, o);
      return Promise.resolve(reply(404, {}));
    },
    set(user) { this.user = user; this.ready = true; this._cbs.forEach((cb) => cb(user)); },
  };
  const r = load('page-favourites.js', {
    deps: ['utils-format.js', 'routes.js', 'wishlist.js'],
    doc,
    window: {
      location: { href: '', search: '' },
      AuthHelper: auth,
      __i18n: I18N,
      BreezeFlashSale: opts.flash ? { get: () => opts.flash } : undefined,
    },
    globals: { _cartToast: (m) => toasts.push(m) },
  });
  const byId = (id) => doc.getElementById(id);
  const list = byId('fav-list');
  return Object.assign(r, {
    auth, calls, signals, toasts, state, byId, list,
    cards: () => list.querySelectorAll('.fav-item'),
    card: (vid) => list.querySelector('.fav-item[data-variant-id="' + vid + '"]'),
    shown: () => ['fav-loading', 'fav-error', 'fav-empty', 'fav-guest', 'fav-forbidden', 'fav-list'].filter((id) => !byId(id).hidden),
    remove: (vid) => doc.fire('click', { target: list.querySelector('.fav-item[data-variant-id="' + vid + '"] .fav-remove .fa') }),
  });
}

(async function () {
  I18N.current = 'vi';

  {
    check('view khong con the EJS sau khi thay link', !/<%/.test(MARKUP));
    const gate = deferred();
    const r = setup({ list: () => gate.promise });
    eq('dang tai: chi hien khoi dang tai', r.shown(), ['fav-loading']);
    eq('dang tai: goi GET /api/wishlist qua AuthHelper', r.calls, ['GET /api/wishlist']);
    check('dang tai: request co signal de huy', !!r.signals[0] && typeof r.signals[0].aborted === 'boolean');
    gate.resolve(reply(200, { items: [item()] }));
    await wait();
    eq('tai xong: chi hien danh sach', r.shown(), ['fav-list']);
    eq('trang yeu thich khong tai /ids', r.calls.filter((c) => c.indexOf('/ids') !== -1), []);
  }

  {
    const r = setup({ items: [
      item({ variant_id: 11, size: 'M', color: 'Đen' }),
      item({ product_id: 2, variant_id: 21, name_vi: 'Quần', name_en: 'Pants', size: 'L', color: null }),
      item({ product_id: 3, variant_id: 31, name_vi: 'Túi', name_en: 'Bag', size: null, color: 'Trắng' }),
      item({ product_id: 0, variant_id: 5, name_vi: 'Ví', name_en: 'Wallet', size: null, color: null }),
      { product_id: 7, variant_id: 0, name_vi: 'Sai' },
      { product_id: -1, variant_id: 9, name_vi: 'Sai' },
      null,
    ] });
    await wait();
    eq('bo muc khong hop le', r.cards().map((c) => c.getAttribute('data-variant-id')), ['11', '21', '31', '5']);
    eq('ten theo ngon ngu hien tai', r.cards().map((c) => c.querySelector('.fav-name').textContent), ['Áo sơ mi', 'Quần', 'Túi', 'Ví']);
    eq('size va mau', r.card(11).querySelector('.fav-variant').textContent, 'Size M · Màu Đen');
    eq('chi co size', r.card(21).querySelector('.fav-variant').textContent, 'Size L');
    eq('chi co mau', r.card(31).querySelector('.fav-variant').textContent, 'Màu Trắng');
    eq('khong size khong mau -> khong co dong bien the', r.card(5).querySelector('.fav-variant'), null);
    eq('link mo dung san pham va bien the', r.card(11).querySelector('a.fav-name').getAttribute('href'), 'product.html?id=1&variant=11');
    eq('link dung BreezeRoutes', r.card(21).querySelector('a.fav-name').getAttribute('href'), r.win.BreezeRoutes.to('product', { id: 2, variant: 21 }));
    eq('product_id 0 van co link dung', [r.card(5).querySelector('a.fav-name').getAttribute('href'), r.card(5).querySelector('a.fav-thumb').getAttribute('href')],
      ['product.html?id=0&variant=5', 'product.html?id=0&variant=5']);
    eq('anh san pham', r.card(11).querySelector('.fav-thumb img').getAttribute('src'), 'img/a.png');
    check('link anh khong tao diem dung ban phim trung', r.card(11).querySelector('a.fav-thumb').getAttribute('tabindex') === '-1' &&
      r.card(11).querySelector('a.fav-thumb').getAttribute('aria-hidden') === 'true');
    const heart = r.card(11).querySelector('.fav-remove');
    check('nut tim la button rieng, nam ngoai link', heart.tagName === 'BUTTON' && heart.getAttribute('type') === 'button' && heart.closest('a') === null);
    eq('nut tim co data-action rieng cua trang', heart.getAttribute('data-action'), 'fav-remove');
    eq('nut tim co nhan bo yeu thich kem ten', heart.getAttribute('aria-label'), 'Bỏ yêu thích Áo sơ mi');
    check('nut tim hien tim day', heart.classList.contains('is-liked') && heart.querySelector('.fa').classList.contains('fa-heart'));
    eq('khong co nut them vao gio', r.list.querySelectorAll('.btn-add-cart').length, 0);
    check('the khong dung class product-item de tranh gan nut tu dong', r.list.querySelectorAll('.product-item').length === 0 &&
      r.list.querySelectorAll('.product-info').length === 0);
    eq('danh sach co nhan', r.list.getAttribute('aria-label'), 'Danh sách sản phẩm yêu thích');
  }

  {
    const r = setup({ items: [
      item({ variant_id: 11, price: 200000 }),
      item({ variant_id: 12, price: 300000, sale_price: 250000 }),
      item({ variant_id: 13, price: 400000, sale_price: 350000, flash: { sale_id: 3, flash_price: 99000, ends_at: '2026-12-22T10:00:00Z' } }),
      item({ variant_id: 14, price: 400000, flash: { sale_id: 4, flash_price: 120000, ends_at: '2026-12-22T10:00:00Z' } }),
    ], flash: { round: { kind: 'program', flash_sale_id: 3, title: 'Giờ vàng' } } });
    await wait();
    const p = (vid) => r.card(vid).querySelector('.fav-price');
    eq('gia thuong', p(11).textContent, '200.000₫');
    check('gia thuong khong gach', !p(11).classList.contains('is-sale') && !p(11).classList.contains('is-flash'));
    eq('gia giam: goc va giam', [p(12).querySelector('.price-default').textContent, p(12).querySelector('.price-sale').textContent], ['300.000₫', '250.000₫']);
    check('gia giam co class is-sale', p(12).classList.contains('is-sale'));
    eq('gia flash: goc va flash', [p(13).querySelector('.price-default').textContent, p(13).querySelector('.price-sale').textContent], ['400.000₫', '99.000₫']);
    check('gia flash co class is-flash', p(13).classList.contains('is-flash'));
    eq('nhan flash theo ten chuong trinh', p(13).querySelector('.price-flash-label').textContent, 'Giờ vàng');
    eq('nhan flash khac chuong trinh -> Flash Sale', p(14).querySelector('.price-flash-label').textContent, 'Flash Sale');
    eq('nhan flash giu ma chuong trinh', p(13).querySelector('.price-flash-label').getAttribute('data-sale-id'), '3');
  }

  {
    const r = setup({ items: [
      item({ variant_id: 11, status: 'available' }),
      item({ variant_id: 12, status: 'sold_out' }),
      item({ variant_id: 13, status: 'discontinued', name_vi: 'Áo cũ' }),
    ] });
    await wait();
    const st = (vid) => r.card(vid).querySelector('.fav-status').textContent;
    eq('con hang', st(11), 'Còn hàng');
    eq('con hang -> khong co dong bao', r.card(11).querySelector('.fav-note'), null);
    eq('het hang', st(12), 'Hết hàng');
    eq('het hang -> bao se thong bao khi co hang', r.card(12).querySelector('.fav-note').textContent, 'Bạn sẽ nhận thông báo khi có hàng lại');
    check('het hang van co link', r.card(12).querySelector('a.fav-name') !== null);
    eq('ngung ban', st(13), 'Ngừng bán');
    check('ngung ban -> khong co link nao', r.card(13).querySelectorAll('a').length === 0);
    check('ngung ban -> the mo (class is-discontinued)', r.card(13).querySelector('.fav-card').classList.contains('is-discontinued'));
    eq('ngung ban van hien ten', r.card(13).querySelector('.fav-name').textContent, 'Áo cũ');
    check('ngung ban van bo yeu thich duoc', r.card(13).querySelector('.fav-remove') !== null);
    eq('class trang thai', ['11', '12', '13'].map((v) => r.card(v).querySelector('.fav-status').className),
      ['fav-status is-available', 'fav-status is-sold-out', 'fav-status is-discontinued']);
  }

  {
    const hostile = '<img src=x onerror=alert(1)><script>alert(2)</script>';
    const r = setup({ items: [item({ name_vi: hostile, name_en: hostile, size: hostile, color: hostile, image: '" onerror="alert(3)' })] });
    await wait();
    eq('ten co the HTML chi la chu', r.card(11).querySelector('.fav-name').textContent, hostile);
    eq('bien the co the HTML chi la chu', r.card(11).querySelector('.fav-variant').textContent, 'Size ' + hostile + ' · Màu ' + hostile);
    eq('khong sinh them anh hay script', [r.list.querySelectorAll('img').length, r.list.querySelectorAll('script').length], [1, 0]);
    eq('duong dan anh la gia tri thuoc tinh, khong mo them thuoc tinh', r.card(11).querySelector('img').getAttribute('onerror'), null);
  }

  {
    const r = setup({ items: [] });
    await wait();
    eq('danh sach rong -> khoi rong', r.shown(), ['fav-empty']);
    eq('khoi rong co link tiep tuc mua sam', r.byId('fav-continue').getAttribute('href'), 'index.html');
  }

  {
    const r = setup({ user: null });
    await wait();
    eq('khach -> khoi dang nhap', r.shown(), ['fav-guest']);
    eq('khach -> khong goi API', r.calls, []);
    eq('link dang nhap quay lai trang yeu thich', r.byId('fav-login').getAttribute('href'), 'login.html?redirect=favourites');
  }

  {
    const r = setup({ ready: false });
    await wait();
    eq('auth chua san sang -> giu dang tai, chua goi API', [r.shown(), r.calls], [['fav-loading'], []]);
    r.auth.set({ uid: 'u1' });
    await wait();
    eq('auth san sang -> tai danh sach', r.calls, ['GET /api/wishlist']);
  }

  {
    const r = setup({ list: () => Promise.resolve(reply(403, { code: 'WISHLIST_CUSTOMER_ONLY' })) });
    await wait();
    eq('tai khoan quan tri -> chi hien thong bao danh cho khach', r.shown(), ['fav-forbidden']);
    eq('tai khoan quan tri -> khong co danh sach', r.cards().length, 0);
    eq('thong bao danh cho khach', r.byId('fav-forbidden').querySelector('p').textContent, 'Trang này chỉ dành cho tài khoản khách hàng.');
  }

  {
    let n = 0;
    const r = setup({ list: () => (++n === 1 ? Promise.resolve(reply(500, {})) : Promise.resolve(reply(200, { items: [item()] }))) });
    await wait();
    eq('loi server -> khoi loi', r.shown(), ['fav-error']);
    eq('khoi loi co nut thu lai', r.byId('fav-retry').getAttribute('data-action'), 'fav-retry');
    r.doc.fire('click', { target: r.byId('fav-retry') });
    eq('bam thu lai -> hien dang tai', r.shown(), ['fav-loading']);
    await wait();
    eq('thu lai thanh cong -> danh sach', [r.shown(), r.cards().length], [['fav-list'], 1]);
    eq('thu lai goi lai API', r.calls, ['GET /api/wishlist', 'GET /api/wishlist']);
  }

  {
    const r = setup({ list: () => Promise.reject(new Error('net')) });
    await wait();
    eq('loi mang -> khoi loi', r.shown(), ['fav-error']);
  }

  {
    const r = setup({ list: () => Promise.resolve(reply(200, { nope: 1 })) });
    await wait();
    eq('du lieu sai dang -> khoi loi', r.shown(), ['fav-error']);
  }

  {
    const first = deferred();
    const second = deferred();
    const gates = [first, second];
    const r = setup({ list: () => gates.shift().promise });
    await wait();
    r.auth.set({ uid: 'u2' });
    check('doi tai khoan khi dang tai -> huy request cu', r.signals[0].aborted === true);
    eq('doi tai khoan -> tai lai cho tai khoan moi', r.calls, ['GET /api/wishlist', 'GET /api/wishlist']);
    first.resolve(reply(200, { items: [item({ name_vi: 'Của người cũ', variant_id: 99 })] }));
    await wait();
    eq('ket qua tai khoan cu den muon -> khong hien', [r.shown(), r.cards().length], [['fav-loading'], 0]);
    second.resolve(reply(200, { items: [item({ name_vi: 'Của người mới', variant_id: 77 })] }));
    await wait();
    eq('chi hien du lieu tai khoan moi', r.cards().map((c) => c.querySelector('.fav-name').textContent), ['Của người mới']);
  }

  {
    const first = deferred();
    const r = setup({ list: () => first.promise });
    await wait();
    r.auth.set(null);
    eq('dang xuat khi dang tai -> khoi dang nhap', r.shown(), ['fav-guest']);
    first.resolve(reply(200, { items: [item()] }));
    await wait();
    eq('dang xuat -> ket qua cu khong hien', [r.shown(), r.cards().length], [['fav-guest'], 0]);
  }

  {
    const r = setup({ items: [item()] });
    await wait();
    eq('co danh sach', r.cards().length, 1);
    r.auth.set(null);
    eq('dang xuat -> xoa danh sach ngay', [r.cards().length, r.shown()], [0, ['fav-guest']]);
  }

  {
    const r = setup({ items: [item({ variant_id: 11 }), item({ variant_id: 12, product_id: 0 }), item({ variant_id: 13 })] });
    await wait();
    r.remove(11);
    await wait();
    eq('bo yeu thich -> gui DELETE dung bien the, khong can tai ids', r.calls, ['GET /api/wishlist', 'DELETE /api/wishlist/11']);
    eq('bo yeu thich thanh cong -> the bien mat', r.cards().map((c) => c.getAttribute('data-variant-id')), ['12', '13']);
    check('focus sang nut tim cua the tiep theo', r.card(12).querySelector('.fav-remove')._focused === true);
    r.remove(13);
    await wait();
    eq('bo the cuoi -> DELETE', r.calls.slice(-1), ['DELETE /api/wishlist/13']);
    check('khong con the phia sau -> focus ve tieu de trang', r.byId('fav-heading')._focused === true);
    r.remove(12);
    await wait();
    eq('product_id 0 -> van DELETE', r.calls.slice(-1), ['DELETE /api/wishlist/12']);
    eq('bo het -> khoi rong', r.shown(), ['fav-empty']);
    eq('bo yeu thich thanh cong -> khong bao loi', r.toasts, []);
    eq('tieu de co the nhan focus', r.byId('fav-heading').getAttribute('tabindex'), '-1');
  }

  {
    const gate = deferred();
    const r = setup({ items: [item({ variant_id: 11 }), item({ variant_id: 12 })], del: () => gate.promise });
    await wait();
    r.remove(11);
    r.remove(11);
    r.remove(11);
    eq('bam nhieu lan -> 1 request', r.calls.filter((c) => c.indexOf('DELETE') === 0), ['DELETE /api/wishlist/11']);
    check('dang gui -> the danh dau ban', r.card(11).classList.contains('is-busy') &&
      r.card(11).querySelector('.fav-remove').getAttribute('aria-disabled') === 'true');
    await wait();
    check('lan bam thua khong bo danh dau ban', r.card(11).classList.contains('is-busy'));
    gate.resolve(reply(200, { liked: false }));
    await wait();
    eq('xong -> the bien mat', r.cards().map((c) => c.getAttribute('data-variant-id')), ['12']);
  }

  {
    const r = setup({ items: [item({ variant_id: 11 }), item({ variant_id: 12 })], del: () => Promise.resolve(reply(500, {})) });
    await wait();
    r.remove(11);
    await wait();
    eq('loi -> the van con', r.cards().map((c) => c.getAttribute('data-variant-id')), ['11', '12']);
    eq('loi -> bao loi', r.toasts, ['Không lưu được yêu thích, vui lòng thử lại']);
    check('loi -> bo danh dau ban', !r.card(11).classList.contains('is-busy') &&
      r.card(11).querySelector('.fav-remove').getAttribute('aria-disabled') === null);
    r.state.del = () => Promise.reject(new Error('net'));
    r.remove(11);
    await wait();
    eq('loi mang -> the van con', r.cards().length, 2);
    r.state.del = () => Promise.resolve(reply(429, {}));
    r.remove(11);
    await wait();
    eq('bi gioi han -> bao thao tac qua nhanh', r.toasts.slice(-1), ['Bạn thao tác quá nhanh, vui lòng thử lại sau ít phút']);
    eq('bi gioi han -> the van con', r.cards().length, 2);
  }

  {
    const gate = deferred();
    let n = 0;
    const r = setup({
      list: () => Promise.resolve(reply(200, { items: ++n === 1 ? [item({ variant_id: 11 })] : [item({ variant_id: 77, name_vi: 'Mới' })] })),
      del: () => gate.promise,
    });
    await wait();
    r.remove(11);
    r.auth.set({ uid: 'u2' });
    gate.resolve(reply(200, { liked: false }));
    await wait();
    eq('doi tai khoan khi dang bo yeu thich -> chi hien danh sach moi', r.cards().map((c) => c.getAttribute('data-variant-id')), ['77']);
    eq('doi tai khoan -> khong bao loi', r.toasts, []);
  }

  {
    const r = setup({ items: [item({ variant_id: 11, status: 'sold_out' }), item({ variant_id: 12, size: null, color: 'Đỏ', status: 'discontinued' })] });
    await wait();
    I18N.current = 'en';
    r.doc.fire('langchange');
    eq('doi sang tieng Anh -> ten tieng Anh', r.cards().map((c) => c.querySelector('.fav-name').textContent), ['Shirt', 'Shirt']);
    eq('doi sang tieng Anh -> bien the', [r.card(11).querySelector('.fav-variant').textContent, r.card(12).querySelector('.fav-variant').textContent],
      ['Size M · Color Đen', 'Color Đỏ']);
    eq('doi sang tieng Anh -> trang thai', [r.card(11).querySelector('.fav-status').textContent, r.card(12).querySelector('.fav-status').textContent],
      ['Out of stock', 'Discontinued']);
    eq('doi sang tieng Anh -> dong bao', r.card(11).querySelector('.fav-note').textContent, 'You will be notified when it is back in stock');
    eq('doi sang tieng Anh -> nhan nut tim', r.card(11).querySelector('.fav-remove').getAttribute('aria-label'), 'Remove Shirt from favorites');
    I18N.current = 'vi';
    r.doc.fire('langchange');
    eq('ve tieng Viet', r.card(11).querySelector('.fav-name').textContent, 'Áo sơ mi');
    const r2 = setup({ items: [item({ name_vi: '', name_en: 'Only EN' })] });
    await wait();
    eq('thieu ten tieng Viet -> dung ten tieng Anh', r2.card(11).querySelector('.fav-name').textContent, 'Only EN');
  }

  {
    let n = 0;
    const r = setup({ list: () => Promise.resolve(reply(200, { items: [item({ flash: ++n === 1 ? null : { sale_id: 3, flash_price: 9000 } })] })) });
    await wait();
    check('chua co flash', !r.card(11).querySelector('.fav-price').classList.contains('is-flash'));
    r.doc.fire('flashsale:start');
    await wait();
    eq('flash bat dau -> tai lai danh sach', r.calls, ['GET /api/wishlist', 'GET /api/wishlist']);
    check('flash bat dau -> hien gia flash', r.card(11).querySelector('.fav-price').classList.contains('is-flash'));
  }

  {
    const del = deferred();
    const r = setup({ items: [item(), item({ variant_id: 12, name_vi: 'Quần' })], del: () => del.promise });
    await wait();
    const before = r.card(11);
    r.remove(11);
    await wait();
    r.doc.fire('flashsale:start');
    await wait();
    const after = r.card(11);
    check('tai lai trong luc bo tim chua xong: the moi duoc dung lai', after !== null && after !== before);
    eq('tai lai trong luc bo tim chua xong: the van dang xu ly',
      [after.classList.contains('is-busy'), after.querySelector('.fav-remove').getAttribute('aria-disabled')], [true, 'true']);
    del.resolve(reply(200, { liked: false }));
    await wait();
    eq('bo tim xong sau khi tai lai: go dung the dang hien', [r.card(11) === null, r.cards().length], [true, 1]);
    check('bo tim xong sau khi tai lai: focus sang nut tim cua the tiep theo', r.card(12).querySelector('.fav-remove')._focused === true);
    eq('bo tim xong sau khi tai lai: khong goi them request', r.calls, ['GET /api/wishlist', 'DELETE /api/wishlist/11', 'GET /api/wishlist']);
  }

  {
    const reload = deferred();
    let n = 0;
    const both = () => [item(), item({ variant_id: 12, name_vi: 'Quần' })];
    const r = setup({ list: () => (++n === 2 ? reload.promise : Promise.resolve(reply(200, { items: both() }))) });
    await wait();
    r.doc.fire('flashsale:start');
    await wait();
    r.remove(11);
    await wait();
    check('bo tim xong trong luc dang cho tai lai: the bi go ngay', r.card(11) === null);
    reload.resolve(reply(200, { items: both() }));
    await wait();
    eq('danh sach tai lai ve sau khi bo tim xong: khong hien lai bien the da bo', [r.card(11) === null, r.cards().length], [true, 1]);
    r.doc.fire('flashsale:start');
    await wait();
    check('lan tai sau: khach da tha tim lai thi hien dung', r.card(11) !== null && r.cards().length === 2);
  }

  {
    const del = deferred();
    let fail = true;
    const r = setup({ items: [item(), item({ variant_id: 12, name_vi: 'Quần' })],
      del: () => (fail ? del.promise : Promise.resolve(reply(200, { liked: false }))) });
    await wait();
    r.remove(11);
    await wait();
    r.doc.fire('flashsale:start');
    await wait();
    del.resolve(reply(500, {}));
    await wait();
    const cur = r.card(11);
    eq('bo tim loi sau khi tai lai: the tro lai binh thuong',
      [cur.classList.contains('is-busy'), cur.querySelector('.fav-remove').getAttribute('aria-disabled')], [false, null]);
    fail = false;
    r.remove(11);
    await wait();
    check('bo tim loi sau khi tai lai: bam lai duoc', r.card(11) === null);
  }

  {
    const del = deferred();
    const r = setup({ items: [item()], del: () => del.promise });
    await wait();
    r.remove(11);
    await wait();
    r.state.list = () => Promise.resolve(reply(200, { items: [item({ name_vi: 'Tài khoản mới' })] }));
    r.auth.set({ uid: 'u2' });
    await wait();
    del.resolve(reply(200, { liked: false }));
    await wait();
    const cur = r.card(11);
    check('doi tai khoan trong luc bo tim: ket qua cu bi bo qua', cur !== null && cur.querySelector('.fav-name').textContent === 'Tài khoản mới');
    eq('doi tai khoan trong luc bo tim: the cua tai khoan moi khong bi khoa', cur.classList.contains('is-busy'), false);
  }

  {
    const css = read('client/css/favourites.css');
    const js = read('client/js/page-favourites.js');
    check('view khong co handler inline hay script', !/\son[a-z]+\s*=/i.test(VIEW) && !/<script/i.test(VIEW));
    check('view khong co chu thich', !/<!--|<%#|\/\*/.test(VIEW));
    check('script khong dung innerHTML, eval, ten file .html', !/innerHTML|insertAdjacentHTML|eval\(|new Function|\.html/.test(js));
    check('script khong tu goi fetch', !/\bfetch\(/.test(js));
    check('css khong co ma mau hex', !/#[0-9a-f]{3,8}\b/i.test(css));
    check('css luoi 5 / 3 / 2 cot', /repeat\(5, minmax\(0, 1fr\)\)/.test(css) && /max-width: 900px\)\s*\{\s*\.fav-grid \{ grid-template-columns: repeat\(3/.test(css) &&
      /max-width: 600px\)[\s\S]*repeat\(2, minmax\(0, 1fr\)\)/.test(css));
    check('css co focus-visible va reduced motion', /focus-visible/.test(css) && /prefers-reduced-motion: reduce/.test(css));
    check('css khong co chu thich', !/\/\*/.test(css));
    const PAGES = require(path.join(ROOT, 'server/lib/pages-config.js'));
    eq('muc PAGES', PAGES.favourites, {
      view: 'favourites', title: 'Sản Phẩm Yêu Thích - BREEZE', i18nTitle: 'title.favourites',
      bodyClass: 'sitehdr', pageCss: ['favourites.css'], pageJs: ['page-favourites.js'],
    });
    eq('tieu de tab', [I18N.UI.vi['title.favourites'], I18N.UI.en['title.favourites']], ['Sản Phẩm Yêu Thích - BREEZE', 'My Favorites - BREEZE']);
    const keys = Object.keys(I18N.UI.vi).filter((k) => k.indexOf('fav.') === 0);
    check('co du khoa fav.*', keys.length === 15);
    keys.forEach((k) => check('khoa ' + k + ' co ca VI va EN', typeof I18N.UI.en[k] === 'string' && I18N.UI.en[k] !== '' && I18N.UI.vi[k] !== ''));
    eq('EN khong thua khoa fav.*', Object.keys(I18N.UI.en).filter((k) => k.indexOf('fav.') === 0).length, keys.length);
    const viewKeys = (VIEW.match(/data-i18n(?:-aria)?="([^"]+)"/g) || []).map((m) => m.replace(/^[^"]+"|"$/g, ''));
    eq('moi khoa trong view deu co ban dich', viewKeys.filter((k) => !I18N.UI.vi[k] || !I18N.UI.en[k]), []);
  }
})();
