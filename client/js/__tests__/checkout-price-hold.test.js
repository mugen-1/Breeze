const fs = require('fs');
const path = require('path');
const { check, eq } = require('./helpers/assert');
const { load, wait } = require('./helpers/sandbox');
const { makeTreeDoc } = require('./helpers/tree-dom');

const ROOT = path.join(__dirname, '..', '..', '..');
const I18N = load('i18n.js').win.__i18n;
I18N.current = 'vi';

const T1 = '2026-12-05T03:30:00.000Z';
const HOLD_UNTIL = '2026-12-05T03:40:00.000Z';
const TITLE = 'Giờ Vàng <img src=x onerror=alert(1)>';
const EVIL = 'Áo <img src=x onerror=alert(2)>';
const FLASH = { sale_id: 7, flash_price: 90000, ends_at: T1 };
const PROGRAM = { kind: 'program', flash_sale_id: 7, title: TITLE, starts_at: '2026-12-05T03:00:00.000Z', ends_at: T1, items: [{ id: 1 }] };

const CART = () => [
  { id: 1, variant_id: 11, name: EVIL, img: '1.png', price: 150000, list_price: 150000, flash: null, qty: 2 },
  { id: 2, variant_id: 21, name: 'Quần', img: '2.png', price: 200000, list_price: 200000, flash: null, qty: 1 },
];
const line = (pid, vid, qty, unit, flash) => ({ product_id: pid, variant_id: vid, quantity: qty, unit_price: unit, line_total: unit * qty, flash });
const HOLD = () => ({ token: 'tok-1', hold_until: HOLD_UNTIL, subtotal: 380000,
  items: [line(1, 11, 2, 90000, Object.assign({}, FLASH)), line(2, 21, 1, 200000, null)] });
const NO_ROUND = () => ({ token: null, hold_until: null, subtotal: 500000,
  items: [line(1, 11, 2, 150000, null), line(2, 21, 1, 200000, null)] });

const FIELDS = ['firstname', 'lastname', 'phone', 'street', 'building', 'city', 'district', 'ward', 'note'];
const HTML = '<form id="co-form">' + FIELDS.map((f) => '<input id="f-' + f + '">').join('') +
  '<input type="radio" name="payment" value="cod" checked><button class="co-submit" type="submit"></button>' +
  '<p id="co-form-msg" hidden></p></form>' +
  '<div id="co-shipping-methods"></div><div id="co-oi-list"></div><span id="co-oi-count"></span><span id="co-oi-subtotal"></span>' +
  '<p class="co-price-hold" id="co-price-hold" hidden></p><span id="co-oi-ship"></span><span id="co-oi-total"></span>' +
  '<div class="co-oi-voucher" id="voucher-block" data-state="collapsed"><button id="voucher-line"></button>' +
  '<div class="voucher-input-wrap"><input id="voucher-code"></div><button id="voucher-apply"></button><p id="voucher-msg"></p>' +
  '<span id="voucher-chip-code"></span><button id="voucher-remove"></button><span id="voucher-discount-amount"></span></div>';

function reply(status, body) {
  return Promise.resolve({ ok: status >= 200 && status < 300, status, json: () => Promise.resolve(JSON.parse(JSON.stringify(body))) });
}

function setup(opts) {
  opts = opts || {};
  const doc = makeTreeDoc(HTML, { autoCreate: true });
  const calls = [], storageWrites = [], net = { hold: opts.hold || (() => reply(200, HOLD())), orders: [], cart: opts.cart || CART() };
  const onAuth = [];
  const api = { st: { round: PROGRAM, next_program: null } };
  api.ready = Promise.resolve(api.st);
  api.get = () => api.st;
  const store = (name) => ({
    getItem: () => (name === 'session' && opts.sessionVoucher ? opts.sessionVoucher : null),
    setItem: (k, v) => storageWrites.push([name, k, String(v)]),
    removeItem() {},
  });
  const loc = { href: '', replaced: [], reloads: 0, pathname: '/checkout.html', search: '',
    replace(u) { this.replaced.push(u); }, reload() { this.reloads++; } };
  const r = load('voucher.js', {
    deps: ['routes.js', 'utils-format.js', 'utils-i18n.js', 'checkout.js'],
    doc,
    globals: { getCart: () => net.cart, localStorage: store('local'), sessionStorage: store('session') },
    window: {
      location: loc, __i18n: I18N, BreezeFlashSale: api, alert() {},
      localStorage: store('local'), sessionStorage: store('session'),
      AuthHelper: {
        onChange(cb) { onAuth.push(cb); },
        apiFetch(url, o) {
          const body = o && o.body ? JSON.parse(o.body) : undefined;
          calls.push({ url, method: (o && o.method) || 'GET', body });
          if (url === '/api/me') return reply(200, { role: 'customer', display_name: 'B A', phone: '0901234567' });
          if (url === '/api/orders/shipping-methods') return reply(200, [{ key: 'GHN_STANDARD', label_key: 'a', eta_key: 'b', fee: 20000 }]);
          if (url === '/api/checkout/price-hold') return net.hold();
          if (url === '/api/vouchers/validate') {
            if (net.voucherReply) return reply(200, net.voucherReply(body));
            const sub = net.voucherSubtotal || 380000;
            return reply(200, { valid: true, code: 'GIAM10', label: 'x', discountAmount: 10000, subtotal: sub, total: sub - 10000 });
          }
          if (url === '/api/orders') return (net.orders.shift() || (() => reply(201, { order: { id: 5, order_code: 1001 } })))();
          return reply(404, {});
        },
      },
    },
  });
  doc.fire('DOMContentLoaded');
  const fill = () => {
    const v = { firstname: 'A', lastname: 'B', phone: '0901234567', street: '1 Road', city: 'C', district: 'D', ward: 'W' };
    Object.keys(v).forEach((k) => { doc.getElementById('f-' + k).value = v[k]; });
  };
  return Object.assign(r, { doc, calls, storageWrites, net, api, loc,
    login: async () => { onAuth.forEach((cb) => cb({ uid: 'u1' })); await wait(); await wait(); },
    submit: async () => { doc.getElementById('co-form').fire('submit'); await wait(); await wait(); },
    fill,
    orders: () => calls.filter((c) => c.url === '/api/orders'),
    holds: () => calls.filter((c) => c.url === '/api/checkout/price-hold'),
    vouchers: () => calls.filter((c) => c.url === '/api/vouchers/validate'),
    text: (id) => doc.getElementById(id).textContent,
  });
}
function rowInfo(doc, i) {
  const row = doc.getElementById('co-oi-list').querySelectorAll('.co-oi-item')[i];
  const unit = row.querySelector('.co-oi-unit');
  const q = (sel) => (unit.querySelector(sel) ? unit.querySelector(sel).textContent : null);
  return { flash: unit.classList.contains('is-flash'), def: q('.price-default'), sale: q('.price-sale'), label: q('.price-flash-label'),
    unit: unit.textContent, total: row.querySelector('.co-oi-linetotal').textContent };
}

console.log('checkout.js — giu gia (price-hold) + PRICE_CHANGED');

(async function () {
  {
    const r = setup();
    await r.login();
    eq('tai checkout (da dang nhap) -> goi POST /api/checkout/price-hold 1 lan', r.holds().map((c) => c.method), ['POST']);
    eq('dong flash: gia goc gach + gia flash + nhan ten chuong trinh', rowInfo(r.doc, 0),
      { flash: true, def: '150.000₫', sale: '90.000₫', label: TITLE, unit: '150.000₫ 90.000₫ ' + TITLE, total: '180.000₫' });
    eq('dong thuong: nhu cu', [rowInfo(r.doc, 1).flash, rowInfo(r.doc, 1).unit, rowInfo(r.doc, 1).total], [false, '200.000₫', '200.000₫']);
    eq('tam tinh theo subtotal cua price-hold', [r.text('co-oi-subtotal'), r.text('co-oi-total')], ['380.000₫', '400.000₫']);
    const hold = r.doc.getElementById('co-price-hold');
    eq('dong "duoc giu den HH:mm" (gio VN) + ten chuong trinh', [hold.hidden, hold.textContent],
      [false, 'Giá ' + TITLE + ' được giữ đến 10:40']);
    check('XSS ten chuong trinh / ten san pham khong thanh the', r.doc.querySelectorAll('img[onerror]').length === 0 &&
      hold.children.every((c) => c.nodeType === 3) && r.doc.querySelector('.co-oi-name').textContent === EVIL);
    eq('token KHONG ghi vao localStorage / sessionStorage', r.storageWrites.filter((w) => w[2].indexOf('tok-1') !== -1), []);
    eq('window.BreezeCheckout chi tra token qua ham', [typeof r.win.BreezeCheckout.priceHoldToken, r.win.BreezeCheckout.priceHoldToken()], ['function', 'tok-1']);

    r.doc.getElementById('voucher-code').value = 'GIAM10';
    r.doc.getElementById('voucher-apply').fire('click');
    await wait();
    eq('voucher gui kem priceHoldToken', r.vouchers().map((c) => c.body), [{ code: 'GIAM10', priceHoldToken: 'tok-1' }]);
    eq('voucher tru tren tam tinh giu gia', r.text('co-oi-total'), '390.000₫');

    r.fill();
    await r.submit();
    const body = r.orders()[0].body;
    eq('dat hang gui priceHoldToken + expectedSubtotal = tam tinh dang hien', [body.priceHoldToken, body.expectedSubtotal, body.voucherCode],
      ['tok-1', 380000, 'GIAM10']);
    check('expectedSubtotal la so nguyen', Number.isSafeInteger(body.expectedSubtotal));
  }

  {
    const r = setup({ hold: () => reply(500, { status: 'error' }) });
    await r.login();
    eq('price-hold loi -> hien thi nhu cu (gia gio)', [rowInfo(r.doc, 0).flash, rowInfo(r.doc, 0).unit, r.text('co-oi-subtotal')], [false, '150.000₫', '500.000₫']);
    eq('price-hold loi -> an dong giu gia', r.doc.getElementById('co-price-hold').hidden, true);
    r.fill();
    await r.submit();
    const body = r.orders()[0].body;
    eq('price-hold loi -> van dat duoc, khong token, expectedSubtotal theo du lieu gio server', ['priceHoldToken' in body, body.expectedSubtotal, r.orders().length], [false, 500000, 1]);
    const r2 = setup({ hold: () => Promise.reject(new Error('offline')) });
    await r2.login();
    r2.fill();
    await r2.submit();
    eq('price-hold loi mang -> van dat duoc', r2.orders().length, 1);
  }

  {
    const r = setup({ hold: () => reply(200, NO_ROUND()) });
    await r.login();
    eq('ngoai vong chuong trinh: token null -> khong co dong giu gia, gia thuong', [r.doc.getElementById('co-price-hold').hidden, rowInfo(r.doc, 0).flash, r.text('co-oi-subtotal')],
      [true, false, '500.000₫']);
    r.fill();
    await r.submit();
    eq('ngoai vong: khong gui token, van gui expectedSubtotal', ['priceHoldToken' in r.orders()[0].body, r.orders()[0].body.expectedSubtotal], [false, 500000]);
  }

  {
    const r = setup({ sessionVoucher: 'GIAM10' });
    await r.login();
    await new Promise((res) => setTimeout(res, 350));
    r.fill();
    ['street', 'note'].forEach((f) => { r.doc.getElementById('f-' + f).value = 'Giu ' + f; });
    r.net.orders.push(() => reply(409, { status: 'error', error: 'PRICE_CHANGED', message: 'Giá sản phẩm đã thay đổi, vui lòng kiểm tra lại đơn hàng',
      subtotal: 500000, items: NO_ROUND().items }));
    r.net.hold = () => reply(200, Object.assign(NO_ROUND(), { token: null }));
    r.net.voucherSubtotal = 500000;
    const before = r.vouchers().length;
    await r.submit();
    await new Promise((res) => setTimeout(res, 350));
    eq('409 PRICE_CHANGED -> thong bao VI', r.text('co-form-msg'), 'Giá sản phẩm đã thay đổi, vui lòng kiểm tra lại đơn hàng');
    eq('409 -> goi lai price-hold', r.holds().length, 2);
    eq('409 -> ve lai tung dong + tam tinh theo gia moi', [rowInfo(r.doc, 0).flash, rowInfo(r.doc, 0).unit, rowInfo(r.doc, 0).total, r.text('co-oi-subtotal')],
      [false, '150.000₫', '300.000₫', '500.000₫']);
    eq('409 -> dong giu gia an (het ve)', r.doc.getElementById('co-price-hold').hidden, true);
    check('409 -> validate lai voucher dang ap', r.vouchers().length > before);
    eq('409 -> giam gia + tong theo tam tinh moi', r.text('co-oi-total'), '510.000₫');
    eq('409 -> giu thong tin giao hang + phuong thuc thanh toan, khong reload',
      [r.doc.getElementById('f-street').value, r.doc.getElementById('f-note').value, r.doc.querySelector('input[name="payment"]').checked, r.loc.reloads, r.loc.href],
      ['Giu street', 'Giu note', true, 0, '']);
    eq('409 -> nut Dat hang mo lai de bam lai', r.doc.querySelector('.co-submit').disabled, false);
    await r.submit();
    eq('bam dat lai -> gui expectedSubtotal moi, khong token cu', [r.orders()[1].body.expectedSubtotal, 'priceHoldToken' in r.orders()[1].body], [500000, false]);
  }

  {
    const r = setup();
    await r.login();
    r.fill();
    r.net.orders.push(() => reply(409, { status: 'error', error: 'PRICE_CHANGED', subtotal: 500000, items: NO_ROUND().items }));
    r.net.orders.push(() => reply(409, { status: 'error', error: 'PRICE_CHANGED', subtotal: 500000, items: NO_ROUND().items }));
    r.net.hold = () => reply(429, { status: 'error' });
    await r.submit();
    eq('409 + price-hold loi -> ve theo items / subtotal cua phan hoi 409', [rowInfo(r.doc, 0).unit, r.text('co-oi-subtotal')], ['150.000₫', '500.000₫']);
    await r.submit();
    eq('409 + price-hold loi -> lan dat sau: expectedSubtotal theo 409, giu token da gui', [r.orders()[1].body.expectedSubtotal, r.orders()[1].body.priceHoldToken], [500000, 'tok-1']);
    I18N.current = 'en';
    r.net.orders.push(() => reply(409, { status: 'error', error: 'PRICE_CHANGED', subtotal: 500000, items: NO_ROUND().items }));
    await r.submit();
    eq('409 lap lai -> van khong tao don, nut mo lai', [r.orders().length, r.doc.querySelector('.co-submit').disabled], [3, false]);
    eq('409 tieng Anh -> cau EN', r.text('co-form-msg'), I18N.t('co.priceChanged'));
    check('cau EN khac cau VI', I18N.t('co.priceChanged') !== 'Giá sản phẩm đã thay đổi, vui lòng kiểm tra lại đơn hàng');
    I18N.current = 'vi';
  }

  {
    const r = setup();
    await r.login();
    r.fill();
    let release;
    r.net.orders.push(() => new Promise((res) => { release = () => res(reply(201, { order: { id: 5, order_code: 1001 } })); }));
    r.doc.getElementById('co-form').fire('submit');
    r.doc.getElementById('co-form').fire('submit');
    await wait();
    eq('chong bam 2 lan: chi 1 POST /api/orders', r.orders().length, 1);
    release();
    await wait();
    const n = r.holds().length;
    r.doc.fire('flashsale:start', { detail: { round: PROGRAM, next_program: null, previous: null } });
    await wait();
    eq('da tao don -> flashsale:start khong goi lai price-hold', r.holds().length, n);
  }

  {
    const r = setup({ hold: () => reply(200, NO_ROUND()) });
    await r.login();
    r.net.hold = () => reply(200, HOLD());
    r.doc.fire('flashsale:start', { detail: { round: PROGRAM, next_program: null, previous: null } });
    await wait(); await wait();
    eq('flashsale:start -> goi lai price-hold, gia flash hien ngay', [r.holds().length, rowInfo(r.doc, 0).sale, r.text('co-oi-subtotal'), r.doc.getElementById('co-price-hold').hidden],
      [2, '90.000₫', '380.000₫', false]);
    r.net.hold = () => reply(200, NO_ROUND());
    r.doc.fire('flashsale:end', { detail: { round: null, next_program: null, previous: PROGRAM } });
    await wait(); await wait();
    eq('flashsale:end -> KHONG goi lai, giu gia dang giu theo ve', [r.holds().length, rowInfo(r.doc, 0).sale, r.text('co-oi-subtotal')], [2, '90.000₫', '380.000₫']);
    check('flashsale:end -> khong co thong bao het sale tren checkout', r.doc.body.querySelectorAll('[role="status"]').every((n) => n.textContent.indexOf('hẹn lần sau') === -1));
    r.fill();
    await r.submit();
    eq('sau end: dat hang van gui token + subtotal dang giu', [r.orders()[0].body.priceHoldToken, r.orders()[0].body.expectedSubtotal], ['tok-1', 380000]);
  }

  {
    const r = setup({ sessionVoucher: 'GIAM10' });
    await r.login();
    await new Promise((res) => setTimeout(res, 350));
    const before = r.vouchers().length;
    r.net.voucherSubtotal = 380000;
    r.api.st = { round: Object.assign({}, PROGRAM, { title: 'Sale Trưa' }), next_program: null };
    r.doc.fire('flashsale:start', { detail: { round: r.api.st.round, next_program: null, previous: null } });
    await new Promise((res) => setTimeout(res, 350));
    check('flashsale:start -> validate lai voucher dang ap (kem token)', r.vouchers().length > before &&
      r.vouchers()[r.vouchers().length - 1].body.priceHoldToken === 'tok-1');
    eq('flashsale:start (doi ten) -> nhan + dong giu gia theo ten moi', [rowInfo(r.doc, 0).label, r.text('co-price-hold')],
      ['Sale Trưa', 'Giá Sale Trưa được giữ đến 10:40']);
  }

  {
    const r = setup();
    await r.login();
    r.net.cart = CART().concat([{ id: 3, variant_id: 31, name: 'Váy', img: '3.png', price: 50000, list_price: 50000, qty: 1 }]);
    r.net.hold = () => reply(200, Object.assign(HOLD(), { subtotal: 430000, items: HOLD().items.concat([line(3, 31, 1, 50000, null)]) }));
    r.doc.fire('cartchange');
    await wait(); await wait();
    eq('gio doi so voi ve -> lay lai price-hold 1 lan, ve theo gio moi', [r.holds().length, r.text('co-oi-subtotal')], [2, '430.000₫']);
    r.doc.fire('cartchange');
    await wait();
    eq('gio khop ve -> khong goi them', r.holds().length, 2);
  }

  {
    const r = setup({ sessionVoucher: 'GIAM10' });
    await r.login();
    await new Promise((res) => setTimeout(res, 350));
    const last = r.vouchers()[r.vouchers().length - 1];
    eq('ma da luu: validate lai sau khi co ve (kem token)', last.body, { code: 'GIAM10', priceHoldToken: 'tok-1' });
    r.fill();
    r.net.orders.push(() => reply(409, { status: 'error', error: 'PRICE_CHANGED', subtotal: 380000, items: HOLD().items }));
    r.net.hold = () => reply(200, Object.assign(HOLD(), { token: 'tok-2' }));
    await r.submit();
    await new Promise((res) => setTimeout(res, 350));
    eq('409 -> ve moi cung tam tinh -> voucher validate lai voi token moi', r.vouchers()[r.vouchers().length - 1].body.priceHoldToken, 'tok-2');
  }

  {
    const r = setup();
    await r.login();
    await r.login();
    eq('dang nhap bao 2 lan -> price-hold chi goi 1 lan', r.holds().length, 1);
  }

  {
    const r = setup({ hold: () => reply(503, HOLD()) });
    await r.login();
    eq('price-hold khong ok (du body dung dang) -> khong dung ve', [r.win.BreezeCheckout.priceHoldToken(), r.text('co-oi-subtotal')], [null, '500.000₫']);
    const r2 = setup({ hold: () => reply(200, Object.assign(HOLD(), { subtotal: '380000' })) });
    await r2.login();
    eq('price-hold sai dang (subtotal khong phai so nguyen) -> khong dung ve', [r2.win.BreezeCheckout.priceHoldToken(), r2.text('co-oi-subtotal')], [null, '500.000₫']);
    const r3 = setup({ hold: () => reply(200, Object.assign(HOLD(), { items: [line(1, 11, 2, 'x', null), line(2, 21, 1, 200000, null)] })) });
    await r3.login();
    eq('price-hold sai dang (gia khong phai so) -> khong dung ve', r3.win.BreezeCheckout.priceHoldToken(), null);
  }

  {
    const r = setup({ hold: () => reply(200, NO_ROUND()) });
    await r.login();
    let releaseOld;
    r.net.hold = () => new Promise((res) => { releaseOld = () => res(reply(200, Object.assign(HOLD(), { token: 'tok-old' }))); });
    r.doc.fire('flashsale:start', { detail: { round: PROGRAM, next_program: null, previous: null } });
    await wait();
    r.net.hold = () => reply(200, Object.assign(HOLD(), { token: 'tok-new' }));
    r.doc.fire('flashsale:start', { detail: { round: PROGRAM, next_program: null, previous: null } });
    await wait(); await wait();
    releaseOld();
    await wait(); await wait();
    eq('phan hoi price-hold cu ve sau -> bo qua, giu ve moi nhat', r.win.BreezeCheckout.priceHoldToken(), 'tok-new');
  }

  {
    const r = setup({ hold: () => reply(200, Object.assign(HOLD(), { subtotal: 379000 })) });
    await r.login();
    r.fill();
    await r.submit();
    eq('tam tinh + expectedSubtotal lay subtotal server (khong tu cong lai)', [r.text('co-oi-subtotal'), r.orders()[0].body.expectedSubtotal], ['379.000₫', 379000]);
  }

  {
    const r = setup();
    r.api.st = { round: Object.assign({}, PROGRAM, { flash_sale_id: 99 }), next_program: null };
    await r.login();
    eq('vong hien tai khac chuong trinh cua dong -> nhan mac dinh Flash Sale', [rowInfo(r.doc, 0).label, r.text('co-price-hold')],
      ['Flash Sale', 'Giá Flash Sale được giữ đến 10:40']);
    r.api.st = { round: Object.assign({}, PROGRAM, { title: 'Sale Chiều' }), next_program: null };
    r.doc.fire('flashsale:change', { detail: { round: r.api.st.round, next_program: null, previous: null } });
    await wait();
    eq('flashsale:change -> cap nhat nhan + dong giu gia, khong goi lai price-hold', [rowInfo(r.doc, 0).label, r.text('co-price-hold'), r.holds().length],
      ['Sale Chiều', 'Giá Sale Chiều được giữ đến 10:40', 1]);
    I18N.current = 'en';
    r.doc.fire('flashsale:change', { detail: { round: r.api.st.round, next_program: null, previous: null } });
    eq('dong giu gia tieng Anh', r.text('co-price-hold'), 'Sale Chiều price held until 10:40');
    I18N.current = 'vi';
  }

  {
    const cart = CART();
    cart[0].list_price = 90000;
    const r = setup({ cart });
    await r.login();
    eq('gia goc khong lon hon gia flash -> khong gach gia', [rowInfo(r.doc, 0).def, rowInfo(r.doc, 0).sale], [null, '90.000₫']);
  }

  {
    const r = setup();
    await r.login();
    r.fill();
    r.net.orders.push(() => reply(409, { status: 'error', error: 'PRICE_CHANGED', subtotal: 380000, items: HOLD().items }));
    r.net.hold = () => reply(500, { status: 'error' });
    await r.submit();
    eq('409 + price-hold loi, items co flash -> ve dong flash nhung an dong giu gia (khong co gio giu)',
      [rowInfo(r.doc, 0).flash, r.doc.getElementById('co-price-hold').hidden], [true, true]);
  }

  {
    const r = setup();
    await r.login();
    r.fill();
    I18N.current = 'en';
    r.net.orders.push(() => reply(409, { status: 'error', error: 'PRICE_CHANGED', subtotal: 380000, items: HOLD().items }));
    await r.submit();
    eq('409 tieng Anh -> dung cau EN', r.text('co-form-msg'), 'Product prices have changed, please review your order');
    I18N.current = 'vi';
  }

  {
    const r = setup();
    await r.login();
    const expires = new Date(Date.now() + 10 * 60000).toISOString();
    r.net.voucherReply = (body) => ({ valid: true, code: body.code, label: 'x', percentOff: 10, discountAmount: 38000,
      subtotal: 380000, total: 342000, voucherHoldToken: 'vh-' + body.code, holdExpiresAt: expires });
    r.doc.getElementById('voucher-code').value = 'GIAM10';
    r.doc.getElementById('voucher-apply').fire('click');
    await wait();
    eq('BreezeVoucher.getHoldToken tra ve dang giu', r.win.BreezeVoucher.getHoldToken(), 'vh-GIAM10');
    r.fill();
    await r.submit();
    const body = r.orders()[0].body;
    eq('dat don co ma va ve -> payload kem voucherCode + voucherHoldToken', [body.voucherCode, body.voucherHoldToken], ['GIAM10', 'vh-GIAM10']);
    eq('ve voucher khong ghi vao storage', r.storageWrites.filter((w) => w[2].indexOf('vh-') !== -1), []);
    r.win.BreezeVoucher.clear();
  }

  {
    const r = setup();
    await r.login();
    r.fill();
    await r.submit();
    const body = r.orders()[0].body;
    eq('dat don khong co ma -> khong co voucherCode, khong co voucherHoldToken', ['voucherCode' in body, 'voucherHoldToken' in body], [false, false]);
  }

  {
    const r = setup();
    await r.login();
    r.net.voucherReply = (body) => ({ valid: true, code: body.code, label: 'x', discountAmount: 10000, subtotal: 380000, total: 370000,
      voucherHoldToken: null, holdExpiresAt: null });
    r.doc.getElementById('voucher-code').value = 'GIAM10';
    r.doc.getElementById('voucher-apply').fire('click');
    await wait();
    r.fill();
    await r.submit();
    const body = r.orders()[0].body;
    eq('co ma nhung server khong cap ve -> chi gui voucherCode', [body.voucherCode, 'voucherHoldToken' in body], ['GIAM10', false]);
  }

  {
    const css = fs.readFileSync(path.join(ROOT, 'client/css/checkout.css'), 'utf8');
    check('checkout.css co style dong giu gia + don gia flash xuong dong', /\.co-price-hold\s*\{[^}]*color:\s*var\(--c-danger\)/.test(css) &&
      /\.co-oi-unit\.is-flash\s*\{\s*white-space:\s*normal;\s*\}/.test(css));
  }

  {
    const html = fs.readFileSync(path.join(ROOT, 'client/checkout.html'), 'utf8');
    eq('checkout.html co dung 1 dong #co-price-hold, an san', (html.match(/<p class="co-price-hold" id="co-price-hold" hidden><\/p>/g) || []).length, 1);
    check('checkout.html khong nap flash-notice.js', !/flash-notice\.js/.test(html));
    const src = fs.readFileSync(path.join(ROOT, 'client/js/checkout.js'), 'utf8');
    check('checkout.js khong ghi token vao storage / cookie', !/(localStorage|sessionStorage)\.setItem|document\.cookie/.test(src));
    check('checkout.js khong reload trang', !/location\.reload/.test(src));
  }
})();
