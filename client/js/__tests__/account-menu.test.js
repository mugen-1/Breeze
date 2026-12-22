const { check, eq } = require('./helpers/assert');
const { load, wait } = require('./helpers/sandbox');
const { makeTreeDoc } = require('./helpers/tree-dom');

console.log('account-menu.js');

const I18N = load('i18n.js').win.__i18n;

function setup(user) {
  const doc = makeTreeDoc('<header><a href="login.html" aria-label="Tài khoản"><i class="fa fa-user"></i></a></header>', { readyState: 'complete' });
  const callbacks = [];
  const auth = {
    user: user || null,
    getUser() { return this.user; },
    isLoggedIn() { return !!this.user; },
    onChange(fn) { callbacks.push(fn); },
    apiFetch() { return Promise.resolve({ ok: false, json: () => Promise.resolve(null) }); },
  };
  const location = { href: '', pathname: '/cart.html', search: '' };
  const r = load('account-menu.js', {
    deps: ['utils-format.js', 'routes.js'],
    doc,
    window: { AuthHelper: auth, __i18n: I18N, location, scrollX: 0, scrollY: 0 },
  });
  const pop = doc.querySelector('.acct-pop');
  return Object.assign(r, {
    auth, location, pop,
    acts: () => pop.querySelectorAll('.acct-pop-btn').map((b) => b.getAttribute('data-act')),
    labels: () => pop.querySelectorAll('.acct-pop-btn').map((b) => b.textContent),
    login(next) { auth.user = next; callbacks.forEach((fn) => fn(next)); },
    press(act) { pop.fire('click', { target: pop.querySelector('[data-act="' + act + '"]') }); },
  });
}

(async function () {
  I18N.current = 'vi';

  {
    const r = setup({ uid: 'u1', displayName: 'An' });
    await wait();
    eq('da dang nhap: muc Yeu thich nam giua Gio hang va Don hang', r.acts(), ['profile', 'cart', 'favourites', 'orders', 'logout']);
    eq('nhan Yeu thich tieng Viet', r.labels()[2], 'Yêu thích');
    check('muc Yeu thich la nut menu', r.pop.querySelector('[data-act="favourites"]').getAttribute('role') === 'menuitem' &&
      r.pop.querySelector('[data-act="favourites"]').getAttribute('type') === 'button');
    r.press('favourites');
    eq('bam Yeu thich -> mo trang yeu thich', r.location.href, r.win.BreezeRoutes.to('favourites'));
    eq('duong dan trang yeu thich', r.location.href, 'favourites.html');
    I18N.current = 'en';
    r.doc.fire('langchange');
    eq('nhan Yeu thich tieng Anh', r.labels()[2], 'Favorites');
    I18N.current = 'vi';
    r.doc.fire('langchange');
  }

  {
    const r = setup(null);
    await wait();
    eq('chua dang nhap: khong co muc Yeu thich', r.acts(), ['cart', 'login']);
    r.login({ uid: 'u2', displayName: 'Binh' });
    check('dang nhap xong -> hien muc Yeu thich', r.acts().includes('favourites'));
    r.login(null);
    check('dang xuat -> an muc Yeu thich', !r.acts().includes('favourites'));
  }

  {
    const r = setup({ uid: 'u1', displayName: 'An' });
    await wait();
    r.press('orders');
    eq('muc Don hang van dung', r.location.href, 'orders.html');
    r.press('cart');
    eq('muc Gio hang van dung', r.location.href, 'cart.html');
    r.press('profile');
    eq('muc Thong tin tai khoan van dung', r.location.href, 'profile.html');
  }

  check('khoa acc.favourites co ca VI va EN', I18N.UI.vi['acc.favourites'] === 'Yêu thích' && I18N.UI.en['acc.favourites'] === 'Favorites');
})();
