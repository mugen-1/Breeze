const fs = require('fs');
const path = require('path');
const { check, eq } = require('./helpers/assert');
const { load, wait } = require('./helpers/sandbox');
const { El } = require('./helpers/dom');

console.log('page-orders.js (mở thẳng tới đơn từ thông báo)');

const ROOT = path.join(__dirname, '..', '..', '..');
const read = file => fs.readFileSync(path.join(ROOT, file), 'utf8');
const ejs = read('server/views/pages/orders.ejs');
const style = read('server/views/partials/orders-style.ejs');
const tokens = read('client/css/tokens.css');
const I18N = load('i18n.js').win.__i18n;

const order = (id, status) => ({
  id, status, created_at: '2026-07-30T10:00:00Z', total_amount: 250000,
  items: [{ product_name: 'Áo', unit_price: 100000, quantity: 2, line_total: 200000 }]
});
const ORDERS = [order(12, 'pending'), order(7, 'paid'), order(5, 'cancelled')];

function setup(options) {
  options = options || {};
  const log = { scrolls: [], focuses: [], renders: 0, timers: [], storage: [], apiCalls: [], cards: {} };
  const clock = { t: 1700000000000 };
  let seq = 0;
  class FakeDate extends Date { static now() { return clock.t; } }
  const auth = { loggedIn: options.loggedIn !== false };
  const location = { search: options.search === undefined ? '' : options.search };
  const media = options.reduced === undefined ? undefined : { queries: [], matches: options.reduced };
  const win = {
    location,
    __i18n: I18N,
    AuthHelper: {
      isLoggedIn: () => auth.loggedIn,
      apiFetch(url) {
        log.apiCalls.push(url);
        return Promise.resolve({ ok: true, status: 200, json: () => Promise.resolve(options.orders || ORDERS) });
      }
    }
  };
  if (media) win.matchMedia = q => { media.queries.push(q); return { matches: media.matches }; };
  const r = load('page-orders.js', {
    deps: ['routes.js', 'order-shipping.js', 'utils-i18n.js', 'order-payment.js', 'utils-format.js'],
    window: win,
    globals: {
      Date: FakeDate,
      localStorage: { getItem(k) { log.storage.push(['get', k]); return null; }, setItem(k) { log.storage.push(['set', k]); }, removeItem(k) { log.storage.push(['remove', k]); } },
      setTimeout(fn, ms) { const id = ++seq; log.timers.push({ id, fn, at: clock.t + ms, ms }); return id; },
      clearTimeout(id) { log.timers = log.timers.filter(timer => timer.id !== id); }
    }
  });
  const g = id => r.doc.getElementById(id);
  const list = g('orders-list');
  let html = '';
  Object.defineProperty(list, 'innerHTML', {
    get: () => html,
    set(value) {
      html = value;
      log.renders++;
      log.cards = {};
      (value.match(/class="order-card" data-order-id="[0-9]+"/g) || []).forEach(m => {
        const id = m.match(/"([0-9]+)"/)[1];
        const card = El('div');
        card.scrollIntoView = opts => log.scrolls.push({ id, opts });
        card.focus = opts => log.focuses.push({ id, opts });
        log.cards[id] = card;
      });
    }
  });
  list.querySelector = sel => {
    const m = sel.match(/^\.order-card\[data-order-id="([^"]*)"\]$/);
    return m && log.cards[m[1]] || null;
  };
  const dismiss = g('orders-target-dismiss');
  dismiss.setAttribute('data-action', 'orders-target-dismiss');
  dismiss._closest = { '[data-action]': dismiss };
  return Object.assign(r, {
    log, clock, auth, location, media, g, dismiss,
    notice: () => g('orders-target-missing'),
    card: id => log.cards[String(id)],
    run() { r.doc.fire('authchange'); return wait(); },
    advance(ms, fire) {
      clock.t += ms;
      if (fire === false) return;
      log.timers.filter(timer => timer.at <= clock.t).forEach(timer => {
        log.timers = log.timers.filter(x => x !== timer);
        timer.fn();
      });
    },
    pressDismiss() { r.doc.fire('click', { target: dismiss }); }
  });
}

(async function () {
  I18N.current = 'vi';

  {
    const r = setup({ search: '?order=7' });
    await r.run();
    const card = r.card(7);
    check('every card carries its order id', /class="order-card" data-order-id="12"/.test(r.g('orders-list').innerHTML) &&
      /class="order-card" data-order-id="7"/.test(r.g('orders-list').innerHTML) && /class="order-card" data-order-id="5"/.test(r.g('orders-list').innerHTML));
    eq('the list is still requested once from the same endpoint', r.log.apiCalls, ['/api/orders']);
    eq('valid id scrolls to that card once, smooth and centred', r.log.scrolls, [{ id: '7', opts: { behavior: 'smooth', block: 'center' } }]);
    check('the card gets the highlight class and nothing else does', card.classList.contains('is-target') &&
      !r.card(12).classList.contains('is-target') && !r.card(5).classList.contains('is-target'));
    eq('focus moves into that card without a second scroll', r.log.focuses, [{ id: '7', opts: { preventScroll: true } }]);
    eq('the card is focusable by script only', card.getAttribute('tabindex'), '-1');
    check('no not-found message', r.notice().hidden === true);
    eq('one timer ends the highlight after 3 seconds', r.log.timers.map(t => t.ms), [3000]);
    check('nothing is written to or read from storage', r.log.storage.length === 0);
    r.advance(2999);
    check('still highlighted just before the end', r.card(7).classList.contains('is-target'));
    r.advance(1);
    check('highlight switches itself off after 3 seconds', !r.card(7).classList.contains('is-target') && r.log.timers.length === 0);
    eq('and never scrolls again', r.log.scrolls.length, 1);
  }

  {
    const link = setup({ search: '' }).win.BreezeRoutes.to('orders', { order: '7' });
    const r = setup({ search: '?' + link.split('?')[1] });
    await r.run();
    eq('the link the bell builds lands on the right card', [link, r.log.scrolls.map(s => s.id)], ['orders.html?order=7', ['7']]);
  }

  const bad = ['abc', '-5', '0', '2147483648', '99999999999999999999', '<script>alert(1)</script>', '', '7.5', '07', '1e3', '%207', '7abc', '+7', '0x7', '７'];
  for (const value of bad) {
    const r = setup({ search: '?order=' + encodeURIComponent(value) });
    await r.run();
    check('invalid value ' + JSON.stringify(value) + ' is ignored without noise', r.log.scrolls.length === 0 && r.log.focuses.length === 0 &&
      r.notice().hidden !== false && Object.keys(r.log.cards).length === 3 &&
      Object.keys(r.log.cards).every(id => !r.card(id).classList.contains('is-target')) && r.log.timers.length === 0);
  }
  {
    const r = setup({ search: '?order=%3Cscript%3Ealert(1)%3C/script%3E' });
    await r.run();
    check('markup in the parameter never reaches the page', !r.g('orders-list').innerHTML.includes('<script>') && r.g('orders-target-text').textContent === '');
  }
  {
    const r = setup({ search: '?other=7' });
    await r.run();
    check('a page without the parameter behaves as before', r.log.scrolls.length === 0 && r.log.timers.length === 0 && r.notice().hidden !== false);
  }
  {
    const r = setup({ search: '?order=7&order=12' });
    await r.run();
    eq('the first value wins when repeated', r.log.scrolls.map(s => s.id), ['7']);
  }
  {
    const r = setup({ search: '?order=1', orders: [order(1, 'paid')] });
    await r.run();
    eq('the smallest valid id works', r.log.scrolls.map(s => s.id), ['1']);
  }
  {
    const r = setup({ search: '?order=2147483647', orders: [order(2147483647, 'paid')] });
    await r.run();
    eq('the largest valid id works', r.log.scrolls.map(s => s.id), ['2147483647']);
  }

  {
    const r = setup({ search: '?order=999' });
    await r.run();
    check('unknown order shows a short message and still lists the orders', r.notice().hidden === false && Object.keys(r.log.cards).length === 3);
    eq('message is translated', r.g('orders-target-text').textContent, 'Không tìm thấy đơn hàng này');
    eq('role=status announces it without taking focus', [ejs.includes('id="orders-target-missing" role="status" hidden'), r.log.focuses.length], [true, 0]);
    check('nothing is scrolled, focused or highlighted', r.log.scrolls.length === 0 && r.log.timers.length === 0);
    check('the list buttons and counts are untouched', r.g('orders-continue').style.display === 'inline-block' && r.g('orders-empty').style.display === 'none');
    I18N.current = 'en';
    r.doc.fire('langchange');
    eq('message follows the language', [r.g('orders-target-text').textContent, r.g('orders-target-dismiss').getAttribute('aria-label'), r.notice().hidden], ['This order could not be found', 'Dismiss message', false]);
    I18N.current = 'vi';
    r.doc.fire('langchange');
    eq('and back', [r.g('orders-target-text').textContent, r.g('orders-target-dismiss').getAttribute('aria-label')], ['Không tìm thấy đơn hàng này', 'Đóng thông báo']);
    r.pressDismiss();
    check('close button hides it', r.notice().hidden === true);
    r.doc.fire('langchange');
    r.doc.fire('authchange');
    await wait();
    check('it stays closed after later redraws and reloads', r.notice().hidden === true && r.log.scrolls.length === 0);
  }

  {
    const r = setup({ search: '?order=7', orders: [] });
    await r.run();
    check('a customer with no orders still hears that the order was not found', r.notice().hidden === false && r.g('orders-empty').style.display === 'block');
  }

  {
    const r = setup({ search: '?order=5' });
    await r.run();
    check('a cancelled order is shown too: the page has no status filter to clear', r.log.scrolls.map(s => s.id).join() === '5' && r.card(5).classList.contains('is-target'));
    check('the page keeps no filter or tab state to reset', !/data-filter|role="tab"|orders-filter|orders-tabs/.test(ejs) && !/_ordersFilter|_ordersTab/.test(read('client/js/page-orders.js')));
  }

  {
    const r = setup({ search: '?order=7' });
    await r.run();
    r.advance(1200);
    I18N.current = 'en';
    r.doc.fire('langchange');
    check('language redraw replaces the cards', r.log.renders >= 2 && r.card(7) !== undefined);
    check('the new card keeps the highlight for the rest of the time', r.card(7).classList.contains('is-target'));
    eq('the redraw does not scroll or refocus again', [r.log.scrolls.length, r.log.focuses.length], [1, 1]);
    eq('and does not start another timer', r.log.timers.length, 1);
    r.advance(1000);
    r.doc.fire('langchange');
    check('still highlighted before the original deadline', r.card(7).classList.contains('is-target') && r.log.scrolls.length === 1);
    r.advance(800);
    check('highlight ends at the original deadline, not later', !r.card(7).classList.contains('is-target'));
    r.doc.fire('langchange');
    check('a redraw after the end does not bring it back', !r.card(7).classList.contains('is-target') && r.log.scrolls.length === 1);
    I18N.current = 'vi';
  }

  {
    const r = setup({ search: '?order=7' });
    await r.run();
    r.advance(3500, false);
    r.doc.fire('langchange');
    check('a redraw after the deadline but before the timer ends it for good', !r.card(7).classList.contains('is-target') && r.log.scrolls.length === 1);
    r.advance(0);
    check('the late timer is harmless', r.log.timers.length === 0 && !r.card(7).classList.contains('is-target'));
  }

  {
    const r = setup({ search: '?order=7' });
    await r.run();
    r.location.search = '?order=5';
    r.doc.fire('authchange');
    await wait();
    r.doc.fire('langchange');
    eq('the parameter is read once per page load', [r.log.scrolls.map(s => s.id), r.log.timers.length], [['7'], 1]);
  }

  {
    const r = setup({ search: '?order=7', loggedIn: false });
    r.doc.fire('DOMContentLoaded');
    check('before sign-in there is nothing to find yet', r.log.scrolls.length === 0 && r.g('orders-target-text').textContent === '' && r.log.timers.length === 0 && r.g('orders-login').style.display === 'block');
    r.auth.loggedIn = true;
    await r.run();
    eq('after sign-in the card is found and shown', r.log.scrolls.map(s => s.id), ['7']);
  }

  {
    const r = setup({ search: '?order=7', reduced: true });
    await r.run();
    eq('reduced motion scrolls without animation', [r.log.scrolls[0].opts.behavior, r.media.queries[0]], ['auto', '(prefers-reduced-motion: reduce)']);
    check('reduced motion still highlights and focuses', r.card(7).classList.contains('is-target') && r.log.focuses.length === 1);
  }
  {
    const r = setup({ search: '?order=7', reduced: false });
    await r.run();
    eq('motion allowed scrolls smoothly', r.log.scrolls[0].opts.behavior, 'smooth');
  }
  {
    const r = setup({ search: '?order=7' });
    await r.run();
    eq('without matchMedia it scrolls smoothly', r.log.scrolls[0].opts.behavior, 'smooth');
  }

  {
    const r = setup({ search: '?order=7' });
    await r.run();
    r.doc.fire('keydown', { key: 'Escape' });
    check('page keeps its other listeners: no new event types were added',
      Object.keys(r.doc._l).sort().join() === 'DOMContentLoaded,authchange,change,click,keydown,langchange');
  }

  check('markup has the not-found line as a hidden status region with a real close button',
    /<div class="orders-flash is-error orders-target-missing" id="orders-target-missing" role="status" hidden>[\s\S]*?<button type="button" class="orders-target-dismiss" id="orders-target-dismiss" data-action="orders-target-dismiss"[^>]*>/.test(ejs) &&
    !/\son[a-z]+=/i.test(ejs));
  check('markup labels are translated through i18n attributes', ejs.includes('data-i18n="ordTarget.missing"') && ejs.includes('data-i18n-aria="ordTarget.dismiss"'));
  check('both languages carry both keys', ['ordTarget.missing', 'ordTarget.dismiss'].every(k => I18N.UI.vi[k] && I18N.UI.en[k]));
  const rule = (style.match(/\.order-card:focus-visible,\s*\.order-card\.is-target \{[^}]*\}/) || [''])[0];
  check('highlight is an outline taken from a colour token', /outline: 3px solid var\(--c-ink\)/.test(rule) && !/#[0-9a-f]{3,8}\b|rgba?\(/i.test(rule));
  check('mouse focus on the card shows no ring of its own', /\.order-card:focus \{ outline: none; \}/.test(style) && style.indexOf('.order-card:focus {') < style.indexOf('.order-card:focus-visible'));

  const lum = hex => {
    const c = [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16) / 255).map(v => (v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4)));
    return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
  };
  const ratio = (a, b) => { const x = lum(a), y = lum(b); return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05); };
  const pick = (block, name) => (block.match(new RegExp('--' + name + ':\\s*(#[0-9a-fA-F]{6})')) || [])[1];
  const light = tokens.match(/:root,\s*html\[data-theme="light"\] \{[\s\S]*?\n\}/)[0];
  const dark = tokens.match(/html\[data-theme="dark"\] \{[\s\S]*?\n\}/)[0];
  check('highlight ring has at least 3:1 against the page in light mode', ratio(pick(light, 'c-ink'), pick(light, 'c-bg')) >= 3, ratio(pick(light, 'c-ink'), pick(light, 'c-bg')).toFixed(2));
  check('highlight ring has at least 3:1 against the page in dark mode', ratio(pick(dark, 'c-ink'), pick(dark, 'c-bg')) >= 3, ratio(pick(dark, 'c-ink'), pick(dark, 'c-bg')).toFixed(2));
})();
