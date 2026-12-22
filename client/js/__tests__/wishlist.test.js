const fs = require('fs');
const path = require('path');
const { check, eq } = require('./helpers/assert');
const { load, wait } = require('./helpers/sandbox');
const { makeTreeDoc } = require('./helpers/tree-dom');

const ROOT = path.join(__dirname, '..', '..', '..');
const read = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8');

function card(o) {
  const attrs = ['class="product-item"'];
  if (o.id !== undefined) attrs.push('data-id="' + o.id + '"');
  if (o.size !== undefined) attrs.push('data-size-configured="' + o.size + '"');
  if (o.color !== undefined) attrs.push('data-color-configured="' + o.color + '"');
  if (o.variant !== undefined) attrs.push('data-variant-id="' + o.variant + '"');
  return '<li><div ' + attrs.join(' ') + '><div class="product-top"><a href="product.html?id=' + o.id +
    '" class="product-thumb"><img src="x.png" alt=""></a></div><div class="product-info"><a class="product-name">' +
    (o.name || 'SP ' + o.id) + '</a></div></div></li>';
}
const CARDS = '<ul class="products" id="list">' +
  card({ id: 7, size: false, color: false, variant: 70, name: 'Vi' }) +
  card({ id: 8, size: true, color: false, name: 'Ao' }) +
  card({ id: 9, size: false, color: true, name: 'Tui' }) +
  card({ id: 10, name: 'Tinh' }) +
  card({ id: 0, size: false, color: false, variant: 5, name: 'Khong' }) +
  '</ul>';

function deferred() {
  let resolve, reject;
  const promise = new Promise((res, rej) => { resolve = res; reject = rej; });
  return { promise, resolve, reject };
}
function reply(status, body) {
  return { ok: status >= 200 && status < 300, status, json: () => Promise.resolve(body) };
}

function setup(opts) {
  opts = opts || {};
  const doc = makeTreeDoc(opts.html === undefined ? CARDS : opts.html, { readyState: opts.readyState || 'complete' });
  const calls = [];
  const toasts = [];
  const queue = (opts.queue || []).slice();
  const signals = [];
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
      const h = queue.shift();
      if (h) return h(method, p);
      if (method === 'GET') return Promise.resolve(reply(200, { items: opts.items || [] }));
      return Promise.resolve(reply(200, { product_id: 7, variant_id: Number(p.split('/').pop()), liked: method === 'PUT' }));
    },
    set(user) { this.user = user; this.ready = true; this._cbs.forEach((cb) => cb(user)); },
  };
  const win = {
    location: { href: '', search: '' },
    AuthHelper: auth,
    __i18n: { current: 'vi', t: (k, p) => (p ? k + '|' + p.name : k) },
  };
  const r = load('wishlist.js', {
    deps: ['routes.js'],
    doc,
    window: win,
    globals: { _cartToast: (m) => toasts.push(m) },
  });
  const changes = [];
  doc.addEventListener('wishlistchange', (e) => changes.push(e.detail && e.detail.reason));
  return Object.assign(r, {
    auth, calls, toasts, queue, changes, signals, api: r.win.BreezeWishlist,
    item: (id) => doc.querySelector('.product-item[data-id="' + id + '"]'),
    heart: (id) => doc.querySelector('.product-item[data-id="' + id + '"] .wish-heart'),
    click: (id) => doc.fire('click', { target: doc.querySelector('.product-item[data-id="' + id + '"] .wish-heart .fa') }),
  });
}

console.log('wishlist.js');

(async function () {
  {
    const r = setup({ items: [{ product_id: 7, variant_id: 70 }, { product_id: 9, variant_id: 91 }] });
    await wait();
    eq('trang co the san pham -> goi /ids dung 1 lan', r.calls, ['GET /api/wishlist/ids']);
    const hearts = r.doc.querySelectorAll('.wish-heart');
    eq('moi the co dung 1 nut tim', hearts.length, 5);
    r.api.decorate(r.doc);
    r.api.decorate(r.doc.getElementById('list'));
    eq('decorate nhieu lan -> khong nhan doi nut', r.doc.querySelectorAll('.wish-heart').length, 5);
    eq('decorate lai -> khong goi lai /ids', r.calls.length, 1);
    const h7 = r.heart(7);
    check('nut tim nam ngoai the <a>', h7.closest('a') === null && h7.parentNode.classList.contains('product-top'));
    check('nut tim la button type=button', h7.tagName === 'BUTTON' && h7.getAttribute('type') === 'button');
    eq('nut tim dung data-action rieng', h7.getAttribute('data-action'), 'wish-toggle');
    eq('the da thich -> aria-pressed true', h7.getAttribute('aria-pressed'), 'true');
    check('the da thich -> icon fa-heart', h7.querySelector('.fa').classList.contains('fa-heart') &&
      !h7.querySelector('.fa').classList.contains('fa-heart-o'));
    eq('the da thich -> nhan bo yeu thich co ten', h7.getAttribute('aria-label'), 'wish.cardUnlike|Vi');
    const h9 = r.heart(9);
    check('san pham co mau, da thich 1 bien the -> tim day', h9.querySelector('.fa').classList.contains('fa-heart'));
    eq('the phai chon bien the -> khong aria-pressed', h9.getAttribute('aria-pressed'), null);
    eq('the phai chon bien the -> nhan noi ro can chon', h9.getAttribute('aria-label'), 'wish.cardPickLiked|Tui');
    eq('the chua thich, can chon size -> nhan chon bien the', r.heart(8).getAttribute('aria-label'), 'wish.cardPick|Ao');
    check('the chua thich -> icon fa-heart-o', r.heart(8).querySelector('.fa').classList.contains('fa-heart-o'));
    eq('the tinh khong co du lieu bien the -> mo trang chi tiet', r.heart(10).getAttribute('aria-label'), 'wish.cardPick|Tinh');
    eq('has() theo variant', [r.api.has(70), r.api.has('70'), r.api.has(71)], [true, true, false]);
    eq('hasProduct() theo san pham', [r.api.hasProduct(9), r.api.hasProduct(8), r.api.hasProduct(0)], [true, false, false]);

    r.click(8);
    eq('the co size -> mo trang chi tiet', r.win.location.href, 'product.html?id=8');
    r.win.location.href = '';
    r.click(10);
    eq('the tinh -> mo trang chi tiet', r.win.location.href, 'product.html?id=10');
    eq('mo trang chi tiet -> khong goi API', r.calls.length, 1);

    r.win.__i18n.t = (k, p) => (p ? 'EN:' + k + '|' + p.name : 'EN:' + k);
    r.doc.fire('langchange');
    await wait();
    eq('doi ngon ngu -> nhan doi theo', r.heart(7).getAttribute('aria-label'), 'EN:wish.cardUnlike|Vi');
  }

  {
    const r = setup();
    await wait();
    const put = deferred();
    r.queue.push(() => put.promise);
    r.click(7);
    eq('bam tim -> to day ngay truoc khi server tra loi', r.heart(7).getAttribute('aria-pressed'), 'true');
    eq('dang xu ly -> aria-busy', r.heart(7).getAttribute('aria-busy'), 'true');
    r.click(7); r.click(7);
    await wait();
    eq('bam lien tuc -> chi 1 request', r.calls, ['GET /api/wishlist/ids', 'PUT /api/wishlist/70']);
    eq('isBusy khi dang gui', r.api.isBusy(70), true);
    put.resolve(reply(200, { product_id: 7, variant_id: 70, liked: true }));
    await wait();
    eq('server dong y -> giu trang thai thich', [r.api.has(70), r.heart(7).getAttribute('aria-pressed')], [true, 'true']);
    eq('xong -> het busy', r.heart(7).getAttribute('aria-busy'), 'false');
    check('phat wishlistchange', r.changes.includes('pending') && r.changes.includes('saved'));
    r.click(7);
    await wait();
    eq('bam lai -> DELETE', r.calls[2], 'DELETE /api/wishlist/70');
    eq('bo thich -> tim rong', [r.api.has(70), r.heart(7).getAttribute('aria-pressed')], [false, 'false']);
    eq('khong co loi -> khong toast', r.toasts, []);
  }

  for (const [label, status, body, key] of [
    ['500', 500, { code: 'WISHLIST_ERROR' }, 'wish.errSave'],
    ['429', 429, {}, 'wish.errBusy'],
    ['404', 404, { code: 'WISHLIST_VARIANT_NOT_FOUND' }, 'wish.errGone'],
    ['401', 401, {}, 'au.notLoggedIn'],
    ['mat mang', 0, null, 'wish.errSave'],
  ]) {
    const r = setup();
    await wait();
    r.queue.push(() => (status ? Promise.resolve(reply(status, body)) : Promise.reject(new Error('offline'))));
    r.click(7);
    eq(label + ' -> to day ngay', r.heart(7).getAttribute('aria-pressed'), 'true');
    await wait();
    eq(label + ' -> tra lai trang thai cu', [r.api.has(70), r.heart(7).getAttribute('aria-pressed')], [false, 'false']);
    eq(label + ' -> toast dung loi', r.toasts, [key]);
    r.click(7);
    await wait();
    eq(label + ' -> bam lai van gui duoc', r.calls.length, 3);
  }

  {
    const r = setup({ items: [{ product_id: 7, variant_id: 70 }] });
    await wait();
    r.queue.push(() => Promise.resolve(reply(500, {})));
    r.click(7);
    await wait();
    eq('bo thich loi -> van con thich', [r.api.has(70), r.heart(7).getAttribute('aria-pressed')], [true, 'true']);
  }

  {
    const r = setup({ queue: [() => Promise.resolve(reply(403, { code: 'WISHLIST_CUSTOMER_ONLY' }))] });
    await wait();
    check('admin/staff (403) -> an moi nut tim', r.doc.querySelectorAll('.wish-heart').every((b) => b.hidden));
    eq('admin/staff -> isAvailable false', r.api.isAvailable(), false);
    r.click(7);
    await r.api.toggle({ productId: 7, variantId: 70 });
    eq('admin/staff -> bam khong goi API', r.calls.length, 1);
    r.api.decorate(r.doc);
    check('decorate lai van an', r.heart(7).hidden);
  }

  {
    const r = setup();
    await wait();
    r.queue.push(() => Promise.resolve(reply(403, { code: 'WISHLIST_CUSTOMER_ONLY' })));
    r.click(7);
    await wait();
    check('PUT bi 403 khach hang -> an nut tim', r.heart(7).hidden && !r.api.has(70));
  }

  {
    const r = setup({ queue: [() => Promise.resolve(reply(403, { code: 'OTHER' }))] });
    await wait();
    check('403 ma khac -> khong an nut tim', !r.heart(7).hidden && r.api.isAvailable());
  }

  {
    const r = setup({ user: null });
    await wait();
    eq('khach chua dang nhap -> khong goi API', r.calls, []);
    r.click(7);
    await wait();
    eq('khach bam the khong size/mau -> dang nhap kem san pham va bien the', r.win.location.href,
      'login.html?redirect=product&id=7&variant=70');
    r.click(0);
    await wait();
    eq('product_id 0 hop le', r.win.location.href, 'login.html?redirect=product&id=0&variant=5');
    r.click(9);
    eq('khach bam the co mau -> mo trang chi tiet', r.win.location.href, 'product.html?id=9');
    eq('khach -> khong goi API', r.calls, []);
  }

  {
    const r = setup({ ready: false, user: null });
    await wait();
    eq('chua biet trang thai dang nhap -> chua goi API', r.calls, []);
    r.click(7);
    await wait();
    eq('chua biet -> chua chuyen trang', r.win.location.href, '');
    r.auth.set({ uid: 'u1' });
    await wait();
    eq('dang nhap xong -> goi /ids roi gui lan bam dang cho', r.calls, ['GET /api/wishlist/ids', 'PUT /api/wishlist/70']);
  }

  {
    const r = setup({ html: '<div id="none"></div>' });
    await wait();
    eq('trang khong co the san pham -> khong goi /ids', r.calls, []);
    r.api.load();
    await wait();
    eq('trang chi tiet goi load -> goi /ids', r.calls, ['GET /api/wishlist/ids']);
    r.api.load();
    await wait();
    eq('load lai cung tai khoan -> khong goi them', r.calls.length, 1);
  }

  {
    const r = setup({ readyState: 'loading' });
    eq('DOM chua xong -> chua gan nut', r.doc.querySelectorAll('.wish-heart').length, 0);
    r.doc.fire('DOMContentLoaded');
    await wait();
    eq('DOMContentLoaded -> gan nut cho the tinh', r.doc.querySelectorAll('.wish-heart').length, 5);
  }

  {
    const r = setup();
    await wait();
    const put = deferred();
    r.queue.push(() => put.promise);
    r.click(7);
    eq('dang gui -> tim day', r.api.has(70), true);
    const oldIds = deferred();
    r.queue.push(() => oldIds.promise);
    r.auth.set({ uid: 'u2' });
    eq('doi tai khoan -> xoa trang thai cu ngay', [r.api.has(70), r.heart(7).getAttribute('aria-pressed')], [false, 'false']);
    eq('doi tai khoan -> goi /ids cho tai khoan moi', r.calls[2], 'GET /api/wishlist/ids');
    check('doi tai khoan -> huy request dang cho cua tai khoan cu', r.signals[1] && r.signals[1].aborted === true);
    check('request cua tai khoan moi khong bi huy', r.signals[2] && r.signals[2].aborted === false);
    put.resolve(reply(200, { product_id: 7, variant_id: 70, liked: true }));
    await wait();
    eq('phan hoi PUT cua tai khoan cu ve tre -> bo qua', r.api.has(70), false);
    r.auth.set({ uid: 'u3' });
    oldIds.resolve(reply(200, { items: [{ product_id: 7, variant_id: 70 }] }));
    await wait();
    eq('phan hoi /ids cua tai khoan cu ve tre -> bo qua', r.api.has(70), false);
    eq('khong toast cho phan hoi cu', r.toasts, []);
  }

  {
    const r = setup({ items: [{ product_id: 7, variant_id: 70 }] });
    await wait();
    r.auth.set(null);
    eq('dang xuat -> xoa trang thai ngay', [r.api.has(70), r.heart(7).getAttribute('aria-pressed')], [false, 'false']);
    r.auth.set({ uid: 'u1' });
    await wait();
    eq('dang nhap lai cung tai khoan -> goi /ids them 1 lan', r.calls, ['GET /api/wishlist/ids', 'GET /api/wishlist/ids']);
    eq('dang nhap lai -> co lai trang thai', r.api.has(70), true);
    r.auth.set({ uid: 'u1' });
    await wait();
    eq('authchange cung tai khoan -> khong goi lai', r.calls.length, 2);
  }

  {
    const r = setup({ queue: [() => Promise.resolve(reply(500, {}))] });
    await wait();
    r.api.decorate(r.doc);
    await wait();
    eq('/ids loi -> khong tu thu lai', r.calls, ['GET /api/wishlist/ids']);
    r.click(7);
    await wait();
    eq('/ids loi -> van tha tim duoc', [r.calls[1], r.api.has(70)], ['PUT /api/wishlist/70', true]);
  }

  {
    const r = setup();
    await wait();
    eq('toggle variant sai -> bo qua', await r.api.toggle({ productId: 7, variantId: 0 }), null);
    eq('toggle product sai -> bo qua', await r.api.toggle({ productId: -1, variantId: 70 }), null);
    r.queue.push(() => Promise.resolve(reply(200, { product_id: 0, variant_id: 5, liked: true })));
    eq('toggle product 0 hop le', await r.api.toggle({ productId: 0, variantId: 5 }), true);
    eq('chi gui request hop le', r.calls, ['GET /api/wishlist/ids', 'PUT /api/wishlist/5']);
    eq('product 0 -> hasProduct(0)', r.api.hasProduct(0), true);
  }

  {
    const r = setup();
    await wait();
    const li = r.doc.querySelector('.product-item[data-id="7"]').parentNode;
    const clone = li.cloneNode(true);
    li.parentNode.appendChild(clone);
    r.api.decorate(r.doc);
    eq('the nhan ban da co tim -> khong them nut', clone.querySelectorAll('.wish-heart').length, 1);
  }

  {
    const src = read('client/js/wishlist.js');
    check('khong dung localStorage', !/localStorage|sessionStorage/.test(src));
    check('khong go ten file .html', !/\.html/.test(src));
    check('khong co handler inline', !/\son[a-z]+=/.test(src));
    check('dung icon Font Awesome co san', /fa-heart-o/.test(src) && /fa-heart'/.test(src));
    check('khong co chu thich', !/\/\*|\/\//.test(src.replace(/https?:\/\//g, '')));
    const css = read('client/css/wishlist.css');
    check('css khong co ma mau hex', !/#[0-9a-f]{3,8}\b/i.test(css));
    check('css vung bam toi thieu 40px', /width: 40px/.test(css) && /height: 40px/.test(css));
    check('css co focus-visible', /\.wish-heart:focus-visible/.test(css));
    check('css ton trong reduced motion', /prefers-reduced-motion: reduce/.test(css));
    check('css co mau rieng cho nen toi trang chu', /body\.home \.wish-heart/.test(css));
    check('css khong co chu thich', !/\/\*/.test(css));
  }

  {
    const head = read('server/views/partials/head.ejs');
    const scripts = read('server/views/partials/scripts.ejs');
    eq('wishlist.css nap ngay sau notifications.css o ca 2 bien the head',
      (head.match(/css\/notifications\.css">\s*\n\s*<link rel="stylesheet" href="css\/wishlist\.css">/g) || []).length, 2);
    const iNotif = scripts.indexOf('<script src="js/notifications.js"></script>');
    const iWish = scripts.indexOf('<script src="js/wishlist.js"></script>');
    const iPage = scripts.indexOf('pageJs.forEach');
    check('wishlist.js nap ngay sau notifications.js, truoc script rieng trang',
      iNotif > 0 && iWish > iNotif && iWish < iPage &&
      /notifications\.js"><\/script>\s*\n\s*<script src="js\/wishlist\.js"><\/script>/.test(scripts));
    check('cart.js (toast) va auth-helper.js nap truoc wishlist.js',
      scripts.indexOf('js/cart.js') < iWish && scripts.indexOf('js/auth-helper.js') < iWish);
  }

  {
    const i18n = load('i18n.js').win.__i18n;
    const keys = ['wish.like', 'wish.liked', 'wish.pickBoth', 'wish.pickSize', 'wish.pickColor', 'wish.notifyBack',
      'wish.cardLike', 'wish.cardUnlike', 'wish.cardPick', 'wish.cardPickLiked', 'wish.errBusy', 'wish.errGone', 'wish.errSave'];
    keys.forEach((k) => {
      check('khoa ' + k + ' co ca VI va EN',
        typeof i18n.UI.vi[k] === 'string' && i18n.UI.vi[k] !== '' && typeof i18n.UI.en[k] === 'string' && i18n.UI.en[k] !== '' &&
        i18n.UI.vi[k] !== i18n.UI.en[k]);
    });
    ['wish.cardLike', 'wish.cardUnlike', 'wish.cardPick', 'wish.cardPickLiked'].forEach((k) => {
      check('nhan the ' + k + ' co ten san pham', /\{name\}/.test(i18n.UI.vi[k]) && /\{name\}/.test(i18n.UI.en[k]));
    });
    eq('chu tren trang chi tiet', [i18n.UI.vi['wish.like'], i18n.UI.vi['wish.liked']], ['Yêu thích', 'Đã yêu thích']);
    eq('goi y chon size va mau', i18n.UI.vi['wish.pickBoth'], 'Chọn size và màu để thả tim');
    eq('dong bao co hang lai', i18n.UI.vi['wish.notifyBack'], 'Bạn sẽ nhận thông báo khi có hàng lại');
  }

  {
    const r = setup({ html: '' });
    await wait();
    eq('trang khong co the -> chua tai /ids', r.calls, []);
    check('remove la ham cong khai', typeof r.api.remove === 'function');
    const result = await r.api.remove({ productId: 7, variantId: 70 });
    eq('remove khi chua tai ids -> van gui DELETE', r.calls, ['DELETE /api/wishlist/70']);
    eq('remove thanh cong -> tra ve true', result, true);
    check('remove thanh cong -> bien the khong con trong danh sach', !r.api.has(70));
    eq('remove khong bao loi khi thanh cong', r.toasts, []);
  }

  {
    const r = setup({ html: '', items: [{ product_id: 7, variant_id: 70 }] });
    r.api.load();
    await wait();
    check('da tai ids -> bien the dang duoc thich', r.api.has(70));
    const result = await r.api.remove({ productId: 7, variantId: 70 });
    eq('remove bien the dang thich -> DELETE, khong PUT', r.calls, ['GET /api/wishlist/ids', 'DELETE /api/wishlist/70']);
    eq('remove bien the dang thich -> true', result, true);
    check('sau remove -> has false', !r.api.has(70));
    const again = await r.api.remove({ productId: 7, variantId: 70 });
    eq('remove lan nua -> van DELETE', r.calls.slice(-1), ['DELETE /api/wishlist/70']);
    eq('remove lan nua -> true', again, true);
  }

  {
    const gate = deferred();
    const r = setup({ html: '', queue: [() => gate.promise] });
    await wait();
    const first = r.api.remove({ productId: 7, variantId: 70 });
    const second = r.api.remove({ productId: 7, variantId: 70 });
    check('dang gui -> isBusy true', r.api.isBusy(70));
    const toggled = r.api.toggle({ productId: 7, variantId: 70 });
    eq('bam lien tiep -> chi 1 request', r.calls, ['DELETE /api/wishlist/70']);
    eq('lan bam thu hai -> null ngay', await second, null);
    eq('toggle cung bien the khi dang remove -> null', await toggled, null);
    gate.resolve(reply(200, { product_id: 7, variant_id: 70, liked: false }));
    eq('lan bam dau -> true', await first, true);
    check('xong -> het ban', !r.api.isBusy(70));
  }

  {
    const r = setup({ html: '', items: [{ product_id: 7, variant_id: 70 }], queue: [null, () => Promise.resolve(reply(500, {}))] });
    r.api.load();
    await wait();
    const result = await r.api.remove({ productId: 7, variantId: 70 });
    eq('remove loi -> null', result, null);
    check('remove loi -> tra lai trang thai da thich', r.api.has(70));
    eq('remove loi -> bao loi luu', r.toasts, ['wish.errSave']);
    check('remove loi -> het ban', !r.api.isBusy(70));
  }

  {
    const r = setup({ html: '', queue: [() => Promise.resolve(reply(429, {}))] });
    await wait();
    eq('remove bi gioi han -> null', await r.api.remove({ productId: 7, variantId: 70 }), null);
    eq('remove bi gioi han -> bao thao tac qua nhanh', r.toasts, ['wish.errBusy']);
  }

  {
    const r = setup({ html: '', queue: [() => Promise.reject(new Error('net'))] });
    await wait();
    eq('remove loi mang -> null', await r.api.remove({ productId: 7, variantId: 70 }), null);
    eq('remove loi mang -> bao loi luu', r.toasts, ['wish.errSave']);
  }

  {
    const r = setup({ html: '', user: null });
    await wait();
    eq('khach chua dang nhap -> remove null', await r.api.remove({ productId: 7, variantId: 70 }), null);
    eq('khach chua dang nhap -> khong gui request', r.calls, []);
    eq('khach chua dang nhap -> khong chuyen sang trang dang nhap', r.win.location.href, '');
  }

  {
    const r = setup({ html: '' });
    await wait();
    eq('product_id 0 hop le', await r.api.remove({ productId: 0, variantId: 5 }), true);
    eq('product_id 0 -> DELETE dung bien the', r.calls, ['DELETE /api/wishlist/5']);
    const bad = await Promise.all([
      r.api.remove({ productId: -1, variantId: 5 }),
      r.api.remove({ productId: 1, variantId: 0 }),
      r.api.remove({ productId: 1.5, variantId: 5 }),
      r.api.remove({ productId: 1, variantId: 2147483648 }),
      r.api.remove(null),
    ]);
    eq('id khong hop le -> null', bad, [null, null, null, null, null]);
    eq('id khong hop le -> khong gui request', r.calls.length, 1);
  }

  {
    const gate = deferred();
    const r = setup({ html: '', queue: [() => gate.promise] });
    await wait();
    const pending = r.api.remove({ productId: 7, variantId: 70 });
    r.auth.set({ uid: 'u2' });
    check('doi tai khoan -> huy request dang cho', r.signals[0] && r.signals[0].aborted === true);
    gate.resolve(reply(200, { product_id: 7, variant_id: 70, liked: false }));
    eq('doi tai khoan -> ket qua cu bi bo qua', await pending, null);
    eq('doi tai khoan -> khong bao loi', r.toasts, []);
    check('doi tai khoan -> khong con ban', !r.api.isBusy(70));
  }

  {
    const r = setup({ html: '', ready: false });
    const pending = r.api.remove({ productId: 7, variantId: 70 });
    await wait();
    eq('auth chua san sang -> cho, chua gui', r.calls, []);
    r.auth.set({ uid: 'u1' });
    eq('auth san sang -> gui DELETE', await pending, true);
    eq('auth san sang -> dung 1 DELETE', r.calls, ['DELETE /api/wishlist/70']);
  }

  {
    const r = setup({ html: '', queue: [() => Promise.resolve(reply(403, { code: 'WISHLIST_CUSTOMER_ONLY' }))] });
    await wait();
    eq('tai khoan quan tri -> remove null', await r.api.remove({ productId: 7, variantId: 70 }), null);
    check('tai khoan quan tri -> khoa chuc nang', !r.api.isAvailable());
    eq('tai khoan quan tri -> khong bao loi luu', r.toasts, []);
  }

  {
    const ids = deferred();
    const r = setup({ queue: [() => ids.promise] });
    eq('bo tim xong truoc khi /ids ve: DELETE thanh cong', await r.api.remove({ productId: 7, variantId: 70 }), true);
    ids.resolve(reply(200, { items: [{ product_id: 7, variant_id: 70 }, { product_id: 9, variant_id: 91 }] }));
    await wait();
    eq('bo tim xong truoc khi /ids ve: /ids cu khong to lai tim', [r.api.has(70), r.heart(7).getAttribute('aria-pressed')], [false, 'false']);
    eq('bo tim xong truoc khi /ids ve: bien the khac van lay theo /ids', r.api.has(91), true);
    eq('bo tim xong truoc khi /ids ve: khong goi them request', r.calls, ['GET /api/wishlist/ids', 'DELETE /api/wishlist/70']);
  }

  {
    const ids = deferred();
    const r = setup({ queue: [() => ids.promise] });
    eq('tha tim xong truoc khi /ids ve: PUT thanh cong', await r.api.toggle({ productId: 7, variantId: 70 }), true);
    ids.resolve(reply(200, { items: [] }));
    await wait();
    eq('tha tim xong truoc khi /ids ve: /ids cu khong xoa tim', r.api.has(70), true);
    eq('tha tim xong truoc khi /ids ve: khong goi them request', r.calls, ['GET /api/wishlist/ids', 'PUT /api/wishlist/70']);
  }

  {
    const ids = deferred();
    const r = setup({ queue: [() => ids.promise, () => Promise.resolve(reply(500, {}))] });
    eq('tha tim loi truoc khi /ids ve: tra null', await r.api.toggle({ productId: 7, variantId: 70 }), null);
    ids.resolve(reply(200, { items: [{ product_id: 7, variant_id: 70 }] }));
    await wait();
    eq('tha tim loi truoc khi /ids ve: tim hien theo /ids', [r.api.has(70), r.heart(7).getAttribute('aria-pressed')], [true, 'true']);
  }

  {
    const ids = deferred();
    const put = deferred();
    const r = setup({ queue: [() => ids.promise, () => put.promise] });
    const pending = r.api.toggle({ productId: 7, variantId: 70 });
    await wait();
    ids.resolve(reply(200, { items: [{ product_id: 7, variant_id: 70 }] }));
    await wait();
    eq('/ids ve khi thao tac dang cho: giu trang thai dang bam', [r.api.has(70), r.api.isBusy(70)], [true, true]);
    put.resolve(reply(500, {}));
    eq('tha tim loi sau khi /ids ve: tra null', await pending, null);
    eq('tha tim loi sau khi /ids ve: tim hien theo /ids, khong trong', [r.api.has(70), r.heart(7).getAttribute('aria-pressed')], [true, 'true']);
    eq('tha tim loi sau khi /ids ve: khong goi them request', r.calls, ['GET /api/wishlist/ids', 'PUT /api/wishlist/70']);
  }

  {
    const ids = deferred();
    const del = deferred();
    const r = setup({ queue: [() => ids.promise, () => del.promise] });
    const pending = r.api.remove({ productId: 7, variantId: 70 });
    await wait();
    ids.resolve(reply(200, { items: [{ product_id: 7, variant_id: 70 }] }));
    await wait();
    del.resolve(reply(200, { variant_id: 70, liked: false }));
    eq('bo tim xong sau khi /ids ve: thanh cong', await pending, true);
    eq('bo tim xong sau khi /ids ve: giu trang thai da bo', r.api.has(70), false);
  }

  {
    const ids = deferred();
    const del = deferred();
    const r = setup({ queue: [() => ids.promise, () => del.promise] });
    const pending = r.api.remove({ productId: 7, variantId: 70 });
    await wait();
    ids.resolve(reply(200, { items: [] }));
    await wait();
    del.resolve(reply(500, {}));
    eq('bo tim loi sau khi /ids ve: tra null', await pending, null);
    eq('bo tim loi sau khi /ids ve, /ids bao chua thich: tim trong', r.api.has(70), false);
  }

  {
    const ids1 = deferred();
    const ids2 = deferred();
    const r = setup({ queue: [() => ids1.promise, () => Promise.resolve(reply(200, { variant_id: 70, liked: false })), () => ids2.promise] });
    eq('doi tai khoan khi /ids dang cho: bo tim cua tai khoan cu', await r.api.remove({ productId: 7, variantId: 70 }), true);
    r.auth.set({ uid: 'u2' });
    await wait();
    ids1.resolve(reply(200, { items: [] }));
    ids2.resolve(reply(200, { items: [{ product_id: 7, variant_id: 70 }] }));
    await wait();
    eq('doi tai khoan: danh sach ghi nho bi xoa, tim theo /ids cua tai khoan moi', r.api.has(70), true);
    eq('doi tai khoan: dung 1 /ids moi tai khoan', r.calls, ['GET /api/wishlist/ids', 'DELETE /api/wishlist/70', 'GET /api/wishlist/ids']);
  }
})();
