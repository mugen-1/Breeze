const { check, eq } = require('./helpers/assert');
const { load, wait } = require('./helpers/sandbox');
const { makeDoc, El } = require('./helpers/dom');
const fs = require('fs');
const path = require('path');

console.log('customer-support.js — UI Task 1');
const i18n = load('i18n.js').win.__i18n;
const reply = (uid, role, extra = {}) => ({ ok: true, json: async () => ({ firebase_uid: uid, role, ...extra }) });
const all = node => [node, ...node.children.flatMap(all)];
const byClass = (r, name) => all(r.doc.body).find(el => el.className.split(' ').includes(name));

function setup(options = {}) {
    const doc = makeDoc(), calls = [], storage = [];
    doc.readyState = 'complete';
    doc.getElementById = id => all(doc.body).find(el => el.id === id) || null;
    const create = doc.createElement;
    doc.createElement = tag => {
        const el = create(tag);
        el.contains = child => all(el).includes(child);
        el.focus = () => { doc.activeElement = el; };
        return el;
    };
    let callback, observer, current = null;
    const state = { result: reply('customer-a', 'customer'), overlays: [], filterOpen: false };
    doc.querySelector = selector => selector === '#fd-drawer.open' && state.filterOpen ? El('aside') : null;
    doc.querySelectorAll = () => state.overlays;
    i18n.current = 'vi';
    const r = load('customer-support.js', { doc, globals: {
        fetch() { throw Error('No chat request is allowed in Task 1'); },
        localStorage: { setItem: (...args) => storage.push(args), getItem() { throw Error('No saved chat'); } },
        sessionStorage: { setItem: (...args) => storage.push(args) },
        ...options.globals
    }, window: {
        __i18n: i18n,
        getComputedStyle: el => ({ display: el._display || 'block', visibility: el._visibility || 'visible' }),
        BreezeRoutes: { is: key => key === (options.page || 'index') },
        MutationObserver: class { constructor(fn) { observer = fn; } observe() {} },
        AuthHelper: options.noAuth ? undefined : {
            onChange(fn) { callback = fn; },
            getUser: () => current,
            apiFetch(url, opts) { calls.push({ url, opts }); return Promise.resolve(state.result); }
        }
    }});
    return { ...r, state, calls, storage, get: doc.getElementById,
        login(user) { current = user; callback(user); },
        changed() { observer([{ target: doc.body }]); },
        fireWindow(event) { r.win._l[event](); }
    };
}

(async () => {
    const r = setup();
    check('hidden until authentication has settled', r.get('breeze-support').hidden);
    eq('no role request before a known user', r.calls.length, 0);
    r.login(null);
    check('guest can open widget without Firebase login or role request', !r.get('breeze-support').hidden && !r.calls.length);
    const launcher = byClass(r, 'breeze-support-launcher'), close = byClass(r, 'breeze-support-close');
    const panel = r.get('breeze-support-panel'), guest = byClass(r, 'breeze-support-guest');
    const form = byClass(r, 'breeze-support-form'), send = byClass(r, 'breeze-support-send');
    const greeting = byClass(r, 'breeze-support-greeting');
    check('initially closed with contact button visible', panel.hidden && !launcher.hidden);
    launcher.click();
    check('open hides contact button and focuses expanded nonmodal dialog', !panel.hidden && launcher.hidden && r.doc.activeElement === close &&
        launcher.getAttribute('aria-expanded') === 'true' && panel.getAttribute('aria-modal') === 'false');
    eq('greeting is exact, including double space', greeting.textContent, 'xin chào quý kháchh, chúng tôi có thể giúp gì cho  bạn.');
    check('guest name and email are labelled and required', !guest.hidden && r.get('breeze-support-name').required &&
        r.get('breeze-support-email').type === 'email' && r.get('breeze-support-email').required);
    r.get('breeze-support-name').value = 'Guest test';
    r.get('breeze-support-email').value = 'guest@example.invalid';
    r.get('breeze-support-message').value = 'Unsent draft';
    close.click();
    check('close restores contact button visibility and focus', panel.hidden && !launcher.hidden && r.doc.activeElement === launcher);
    launcher.click();
    eq('reopening keeps only the in-memory draft', r.get('breeze-support-message').value, 'Unsent draft');
    let stopped = false;
    r.get('breeze-support').fire('keydown', { key: 'Escape', stopPropagation() { stopped = true; } });
    check('Escape closes, restores contact button and stops competing Escape handlers', panel.hidden && !launcher.hidden && stopped && r.doc.activeElement === launcher);
    let prevented = false;
    form.fire('submit', { preventDefault() { prevented = true; } });
    check('sending remains disabled and keyboard submit has no side effects', send.disabled && prevented && !r.calls.length);
    eq('no persisted names, email or messages', r.storage, []);
    eq('only the requested greeting appears as a chat message',
        all(byClass(r, 'breeze-support-messages')).filter(el => el.className === 'breeze-support-chat-message').length, 1);
    check('composer is outside the scrollable conversation', form.parentNode === panel &&
        byClass(r, 'breeze-support-composer').parentNode === byClass(r, 'breeze-support-foot'));
    eq('message input is a compact single-row chat composer', r.get('breeze-support-message').rows, 1);
    check('guest details scroll with conversation and still belong to composer form',
        guest.parentNode === byClass(r, 'breeze-support-messages') &&
        r.get('breeze-support-name').getAttribute('form') === form.id && r.get('breeze-support-email').getAttribute('form') === form.id);
    check('icon-only send has an accessible name and unavailability explanation',
        !!send.getAttribute('aria-label') && send.getAttribute('aria-describedby') === 'breeze-support-unavailable');

    i18n.current = 'en'; r.doc.fire('langchange');
    eq('dynamic labels follow language switch', launcher.children[1].textContent, 'Contact');
    eq('close aria label follows language switch', close.getAttribute('aria-label'), 'Close chat');
    eq('language switch preserves exact Vietnamese greeting', greeting.textContent, 'xin chào quý kháchh, chúng tôi có thể giúp gì cho  bạn.');
    eq('language switch preserves unsent content', r.get('breeze-support-message').value, 'Unsent draft');

    r.login({ uid: 'customer-a', displayName: 'Customer' });
    check('hidden during customer role check', r.get('breeze-support').hidden);
    eq('identity change clears guest personal fields and draft',
        [r.get('breeze-support-name').value, r.get('breeze-support-email').value, r.get('breeze-support-message').value], ['', '', '']);
    await wait();
    check('verified customer sees chat without guest form or account caption', !r.get('breeze-support').hidden && guest.hidden && guest.disabled &&
        !byClass(r, 'breeze-support-account'));
    eq('only existing role API is read', r.calls.map(c => c.url), ['/api/me']);
    check('role API is not a chat mutation', !r.calls[0].opts);

    r.state.result = reply('admin-a', 'admin');
    r.login({ uid: 'admin-a' }); await wait();
    check('Admin never sees customer widget', r.get('breeze-support').hidden && panel.hidden);
    const count = r.calls.length; r.fireWindow('focus'); await wait();
    eq('known Admin does not repeatedly check role on focus', r.calls.length, count);
    // Staff = phía quản trị: widget ẩn như Admin VÀ không gọi lại /api/me mỗi lần focus/online
    // (trước đây staff rơi vào nhánh "role chưa rõ" -> retry mãi, tốn quota session).
    r.state.result = reply('staff-a', 'staff');
    r.login({ uid: 'staff-a' }); await wait();
    check('staff never sees customer widget', r.get('breeze-support').hidden && panel.hidden);
    const staffCount = r.calls.length; r.fireWindow('focus'); r.fireWindow('online'); await wait();
    eq('known staff does not repeatedly check role on focus/online', r.calls.length, staffCount);
    r.login(null);
    check('signout restores guest layout with no previous account label', !r.get('breeze-support').hidden && !guest.hidden &&
        !byClass(r, 'breeze-support-account'));

    const error = setup(); error.state.result = { ok: false };
    error.login({ uid: 'customer-a' }); await wait();
    check('failed role request stays hidden', error.get('breeze-support').hidden);
    error.state.result = reply('customer-a', 'customer'); error.fireWindow('online'); await wait();
    check('online retries failed role check', !error.get('breeze-support').hidden);
    const mismatch = setup(); mismatch.state.result = reply('other-user', 'customer');
    mismatch.login({ uid: 'customer-a' }); await wait();
    check('role response for another uid stays hidden', mismatch.get('breeze-support').hidden);
    mismatch.state.result = Promise.reject(Error('offline'));
    mismatch.fireWindow('focus'); await wait();
    check('network failure is handled without enabling widget', mismatch.get('breeze-support').hidden);

    const stale = setup(); let release;
    stale.state.result = new Promise(resolve => { release = resolve; });
    stale.login({ uid: 'customer-a' }); await wait();
    stale.state.result = reply('admin-a', 'admin'); stale.login({ uid: 'admin-a' }); await wait();
    release(reply('customer-a', 'customer')); await wait();
    check('late customer response cannot expose widget to Admin', stale.get('breeze-support').hidden);
    const departed = setup(); let releaseDeparted;
    departed.state.result = new Promise(resolve => { releaseDeparted = resolve; });
    departed.login({ uid: 'customer-a' }); await wait(); departed.login(null);
    releaseDeparted(reply('customer-a', 'customer')); await wait();
    check('response after logout cannot restore customer identity', !departed.get('breeze-support').hidden &&
        !byClass(departed, 'breeze-support-guest').hidden && !byClass(departed, 'breeze-support-account'));

    const overlay = setup(); overlay.login(null);
    const ol = byClass(overlay, 'breeze-support-launcher'); ol.click();
    overlay.doc.body.classList.add('cart-drawer-open'); overlay.changed();
    check('mini-cart hides and closes chat without taking focus', overlay.get('breeze-support').hidden && overlay.get('breeze-support-panel').hidden);
    overlay.doc.body.classList.remove('cart-drawer-open'); overlay.changed();
    check('after mini-cart closes, only launcher returns', !overlay.get('breeze-support').hidden && overlay.get('breeze-support-panel').hidden);
    const modal = El('div'); modal.getClientRects = () => [{}];
    overlay.state.overlays = [modal]; overlay.changed();
    check('visible modal hides launcher', overlay.get('breeze-support').hidden);
    modal.getClientRects = () => []; overlay.changed();
    check('closed modal markup does not hide launcher', !overlay.get('breeze-support').hidden);
    // Drawer đóng bằng transform vẫn có client rect trong browser thật.
    const closedDrawer = El('aside');
    closedDrawer.setAttribute('aria-modal', 'true');
    closedDrawer.setAttribute('aria-hidden', 'true');
    closedDrawer.getClientRects = () => [{}];
    overlay.state.overlays = [closedDrawer]; overlay.changed();
    check('offscreen closed drawer with a layout box does not hide launcher', !overlay.get('breeze-support').hidden);
    ol.click();
    check('chat opens while closed navigation and mini-cart remain in DOM', !overlay.get('breeze-support-panel').hidden);
    closedDrawer.setAttribute('aria-hidden', 'false'); overlay.changed();
    check('opening the same drawer hides and closes chat', overlay.get('breeze-support').hidden && overlay.get('breeze-support-panel').hidden);
    closedDrawer.setAttribute('aria-hidden', 'true'); overlay.changed();
    check('closing the drawer restores launcher', !overlay.get('breeze-support').hidden);
    modal.getClientRects = () => [{}]; modal._visibility = 'hidden';
    overlay.state.overlays = [modal]; overlay.changed();
    check('CSS visibility-hidden modal with a layout box does not hide launcher', !overlay.get('breeze-support').hidden);
    modal._visibility = 'visible'; modal.hidden = true; overlay.changed();
    check('hidden modal does not hide launcher even with a layout box', !overlay.get('breeze-support').hidden);
    overlay.state.overlays = [];
    overlay.state.filterOpen = true; overlay.changed();
    check('filter drawer takes priority', overlay.get('breeze-support').hidden);
    overlay.state.filterOpen = false; overlay.changed();
    overlay.doc.body.classList.add('drawer-open'); overlay.changed();
    check('navigation drawer takes priority', overlay.get('breeze-support').hidden);

    check('missing auth infrastructure keeps widget hidden', setup({ noAuth: true }).get('breeze-support').hidden);
    check('Admin page is never initialized', !setup({ page: 'admin' }).get('breeze-support'));
    const invoice = setup({ page: 'invoice' }); invoice.login(null);
    check('invoice integration supports guest UI without changing invoice data access', !invoice.get('breeze-support').hidden);
    invoice.state.result = reply('admin-a', 'admin'); invoice.login({ uid: 'admin-a' }); await wait();
    check('Admin widget remains hidden on invoice too', invoice.get('breeze-support').hidden);

    const read = file => fs.readFileSync(path.join(__dirname, '../../..', file), 'utf8');
    const head = read('server/views/partials/head.ejs'), scripts = read('server/views/partials/scripts.ejs');
    eq('both standard and fragment EJS heads include CSS', (head.match(/href="css\/customer-support.css"/g) || []).length, 2);
    check('shared UI JS follows auth and precedes page JS', scripts.indexOf('js/customer-support.js') > scripts.indexOf('js/auth-helper.js') &&
        scripts.indexOf('js/customer-support.js') < scripts.indexOf('pageJs.forEach'));
    ['checkout', 'invoice'].forEach(page => {
        const html = read('client/' + page + '.html');
        eq(page + ' loads CSS exactly once', (html.match(/href="css\/customer-support.css"/g) || []).length, 1);
        eq(page + ' loads JS exactly once', (html.match(/src="js\/customer-support.js"/g) || []).length, 1);
        check(page + ' loads UI after auth helper', html.indexOf('js/customer-support.js') > html.indexOf('js/auth-helper.js'));
    });
    check('invoice stays independent of global.css', !/href="css\/global.css"/.test(read('client/invoice.html')));
    const css = read('client/css/customer-support.css');
    check('widget is excluded from print', /@media print\s*\{\s*\.breeze-support\s*\{\s*display:\s*none\s*!important/.test(css));
    check('CSS supports small screens and preserves exact greeting spaces', css.includes('100dvh') && css.includes('safe-area-inset-bottom') && css.includes('white-space: pre-wrap'));
    check('both language dictionaries cover every widget label', Object.keys(i18n.UI.vi).filter(k => k.startsWith('support.')).every(k => !!i18n.UI.en[k]));
    const source = read('client/js/customer-support.js');
    check('UI has no inline handlers, HTML injection, chat transport or persistence',
        !/innerHTML|EventSource|localStorage|sessionStorage|WebSocket|\.send\(/.test(source));

    console.log('customer-support.js — dòng giới thiệu chương trình sale');
    const GREETING = 'xin chào quý kháchh, chúng tôi có thể giúp gì cho  bạn.';
    const PROMO = 'hiện tại chúng tôi đang có chương trình Flash Sale.';
    const promoResponse = (data, status = 200, headers = {}) => ({ status, ok: status >= 200 && status < 300,
        headers: { get: name => headers[name.toLowerCase()] === undefined ? null : headers[name.toLowerCase()] },
        json: async () => { if (data instanceof Error) throw data; return data; } });
    function promoFixture(options = {}) {
        const timers = new Map(), requests = []; let n = 0;
        const p = setup({ ...options, globals: {
            setTimeout(fn, ms) { timers.set(++n, { fn, ms }); return n; },
            clearTimeout(id) { timers.delete(id); },
            fetch(url, opts) {
                const req = { url, opts, aborted: false };
                req.promise = new Promise((resolve, reject) => { req.resolve = resolve; req.reject = reject; });
                if (opts && opts.signal) opts.signal.addEventListener('abort', () => {
                    req.aborted = true; req.reject(Object.assign(Error('aborted'), { name: 'AbortError' }));
                });
                requests.push(req);
                return req.promise;
            }
        } });
        p.requests = requests;
        p.delays = () => [...timers.values()].map(t => t.ms);
        p.tick = async () => { const due = [...timers.values()]; timers.clear(); due.forEach(t => t.fn()); await wait(); };
        p.reply = async (data, status, headers) => { requests[requests.length - 1].resolve(promoResponse(data, status, headers)); await wait(); };
        p.promo = () => byClass(p, 'breeze-support-promo');
        p.open = async () => { byClass(p, 'breeze-support-launcher').click(); await wait(); };
        return p;
    }
    function watchWrites(el) {
        const count = { text: 0, hidden: 0 }; let text = el.textContent, hidden = el.hidden;
        Object.defineProperty(el, 'textContent', { configurable: true, get: () => text, set: v => { count.text++; text = v; } });
        Object.defineProperty(el, 'hidden', { configurable: true, get: () => hidden, set: v => { count.hidden++; hidden = v; } });
        return count;
    }

    const shown = promoFixture(); shown.login(null);
    eq('promo is not requested before the panel opens', shown.requests.length, 0);
    check('promo line starts hidden and empty', shown.promo().hidden && shown.promo().textContent === '' && shown.promo().lang === 'vi');
    await shown.open();
    eq('opening requests promo exactly once', shown.requests.map(q => q.url), ['/api/support/promo']);
    const firstOpts = shown.requests[0].opts;
    check('promo request is a credentialed GET without Authorization or query string',
        firstOpts.method === 'GET' && firstOpts.credentials === 'include' && !(firstOpts.headers && firstOpts.headers.Authorization) &&
        !shown.requests[0].url.includes('?'));
    check('promo stays hidden while the first request is pending', shown.promo().hidden);
    eq('no follow-up is scheduled while a request is pending', shown.delays(), []);
    await shown.reply({ text: PROMO, name: 'Flash Sale' });
    check('promo text is shown', !shown.promo().hidden && shown.promo().textContent === PROMO);
    const promoContent = shown.promo().parentNode, welcomeRow = promoContent.parentNode;
    eq('promo bubble sits between greeting and BREEZE sender', promoContent.children.map(el => el.className),
        ['breeze-support-greeting', 'breeze-support-greeting breeze-support-promo', 'breeze-support-sender']);
    eq('avatar B appears once for the two welcome bubbles',
        all(welcomeRow).filter(el => el.className.split(' ').includes('breeze-support-avatar')).map(el => el.textContent), ['B']);
    eq('BREEZE sender label appears once at the end of the group',
        all(welcomeRow).filter(el => el.className === 'breeze-support-sender').map(el => el.textContent), ['BREEZE']);
    eq('greeting stays exact next to the promo', byClass(shown, 'breeze-support-greeting').textContent, GREETING);
    eq('promo is not added to transcript', byClass(shown, 'breeze-support-transcript').children.length, 0);
    eq('promo is not stored', shown.storage, []);
    eq('next promo request 10 seconds after the previous one finished', shown.delays(), [10000]);

    const writes = watchWrites(shown.promo());
    await shown.tick();
    eq('polls again after 10 seconds', shown.requests.length, 2);
    eq('nothing is scheduled while the poll is in flight', shown.delays(), []);
    shown.doc.hidden = false; shown.doc.fire('visibilitychange'); await wait();
    eq('visible event during an in-flight poll does not overlap', shown.requests.length, 2);
    await shown.reply({ text: PROMO, name: 'Flash Sale' });
    eq('same text does not touch the DOM', [writes.text, writes.hidden], [0, 0]);
    await shown.tick();
    await shown.reply({ text: 'hiện tại chúng tôi đang có chương trình Tết rộn ràng.', name: 'Tết rộn ràng' });
    eq('changed text updates the DOM once', [shown.promo().textContent, writes.text],
        ['hiện tại chúng tôi đang có chương trình Tết rộn ràng.', 1]);

    const kept = 'hiện tại chúng tôi đang có chương trình Tết rộn ràng.';
    const failures = [
        ['HTTP 500', () => shown.reply({ status: 'error', code: 'SUPPORT_PROMO_UNAVAILABLE' }, 500)],
        ['network error', async () => { shown.requests[shown.requests.length - 1].reject(new TypeError('Failed to fetch')); await wait(); }],
        ['invalid JSON', () => shown.reply(new SyntaxError('Unexpected token'))],
        ['JSON without text', () => shown.reply({ name: 'Flash Sale' })],
        ['empty text', () => shown.reply({ text: '' })],
        ['non-string text', () => shown.reply({ text: 42 })],
        ['text over 300 characters', () => shown.reply({ text: 'x'.repeat(301) })],
        ['HTTP 201 instead of 200', () => shown.reply({ text: 'khác' }, 201)]
    ];
    for (const [name, act] of failures) {
        await shown.tick(); await act();
        check(name + ' keeps the current line', shown.promo().textContent === kept && !shown.promo().hidden);
        eq(name + ' retries after 30 seconds', shown.delays(), [30000]);
    }
    eq('errors never rewrite the line', writes.text, 1);
    await shown.tick(); await shown.reply({ text: 'y'.repeat(300) });
    eq('text of exactly 300 characters is accepted', [shown.promo().textContent.length, shown.delays()], [300, [10000]]);

    const never = promoFixture(); never.login(null); await never.open();
    await never.reply({}, 500);
    check('500 before any success keeps promo hidden', never.promo().hidden && never.promo().textContent === '');
    eq('500 retries after 30 seconds', never.delays(), [30000]);
    await never.tick(); never.requests[1].reject(new TypeError('offline')); await wait();
    check('network error before any success keeps promo hidden', never.promo().hidden);
    eq('network error retries after 30 seconds', never.delays(), [30000]);
    await never.tick(); await never.reply({ status: 'error' }, 429);
    check('429 before any success keeps promo hidden', never.promo().hidden);
    check('no error message is shown to the customer', !byClass(never, 'breeze-support-unavailable').textContent);

    const limited = promoFixture(); limited.login(null); await limited.open();
    await limited.reply({ text: PROMO });
    const backoff = [[{ 'retry-after': '120' }, 120000], [{}, 60000], [{ 'retry-after': '9999' }, 300000],
        [{ 'retry-after': '30' }, 60000], [{ 'retry-after': 'Wed, 21 Oct 2026 07:28:00 GMT' }, 60000]];
    for (const [headers, ms] of backoff) {
        await limited.tick(); await limited.reply({ status: 'error', code: 'API_RATE_LIMITED' }, 429, headers);
        eq('429 ' + JSON.stringify(headers) + ' waits ' + ms / 1000 + ' seconds', limited.delays(), [ms]);
        check('429 keeps the current line', limited.promo().textContent === PROMO && !limited.promo().hidden);
    }

    const life = promoFixture(); life.login(null); await life.open();
    const closeButton = byClass(life, 'breeze-support-close');
    closeButton.click(); await wait();
    check('closing aborts the in-flight promo request', life.requests[0].aborted);
    eq('closing cancels the schedule', life.delays(), []);
    await life.tick();
    eq('no promo request while closed', life.requests.length, 1);
    await life.open();
    eq('reopening requests promo immediately', life.requests.length, 2);
    await life.reply({ text: PROMO });
    closeButton.click(); await wait();
    eq('closing while waiting cancels the 10 second timer', life.delays(), []);
    await life.tick();
    eq('no poll after closing', life.requests.length, 2);
    await life.open();
    eq('reopen after a successful load polls immediately', life.requests.length, 3);
    life.doc.hidden = true; life.doc.fire('visibilitychange'); await wait();
    check('hidden tab aborts the in-flight promo request', life.requests[2].aborted);
    eq('hidden tab cancels the schedule', life.delays(), []);
    await life.tick();
    eq('no promo request while tab is hidden', life.requests.length, 3);
    life.doc.hidden = false; life.doc.fire('visibilitychange'); await wait();
    eq('visible tab with open panel polls immediately', life.requests.length, 4);
    await life.reply({ text: PROMO });
    eq('visible tab resumes the 10 second schedule', life.delays(), [10000]);
    life.doc.hidden = true; life.doc.fire('visibilitychange'); await wait();
    eq('hidden tab cancels a waiting timer', life.delays(), []);
    life.doc.hidden = false; life.doc.fire('visibilitychange'); await wait();
    eq('visible again polls immediately', life.requests.length, 5);
    life.fireWindow('pagehide'); await wait();
    check('pagehide aborts the in-flight promo request', life.requests[4].aborted);
    eq('pagehide cancels the schedule', life.delays(), []);
    await life.tick();
    eq('no promo request after pagehide', life.requests.length, 5);
    closeButton.click(); await wait();
    life.doc.hidden = false; life.doc.fire('visibilitychange'); await wait();
    eq('visible tab with closed panel does not poll', life.requests.length, 5);

    const restored = promoFixture(); restored.login(null); await restored.open();
    await restored.reply({ text: PROMO });
    restored.fireWindow('pagehide'); await wait();
    eq('pagehide before bfcache stops the schedule', [restored.delays(), restored.requests.length], [[], 1]);
    restored.fireWindow('pageshow'); await wait();
    eq('pageshow with the panel still open polls promo immediately', restored.requests.map(q => q.url), ['/api/support/promo', '/api/support/promo']);
    restored.fireWindow('pageshow'); await wait();
    eq('pageshow during an in-flight promo request does not overlap', restored.requests.length, 2);
    await restored.reply({ text: PROMO });
    eq('pageshow restarts the 10 second schedule', restored.delays(), [10000]);
    await restored.tick();
    eq('restored schedule keeps polling', restored.requests.length, 3);
    byClass(restored, 'breeze-support-close').click(); await wait();
    restored.fireWindow('pagehide'); restored.fireWindow('pageshow'); await wait();
    eq('pageshow with the panel closed does not poll', [restored.requests.length, restored.delays()], [3, []]);

    const switched = promoFixture(); switched.login(null); await switched.open();
    switched.login({ uid: 'customer-a' });
    check('auth change aborts the in-flight promo request', switched.requests[0].aborted);
    eq('auth change cancels the schedule', switched.delays(), []);
    await wait();
    await switched.open();
    eq('customer reopening requests promo again', switched.requests.length, 2);
    check('customer promo request carries no Authorization header', !(switched.requests[1].opts.headers && switched.requests[1].opts.headers.Authorization));

    const xss = promoFixture(); xss.login(null); await xss.open();
    await xss.reply({ text: '<img src=x onerror=alert(1)>', name: '<img src=x onerror=alert(1)>' });
    eq('markup-like promo is shown as literal text', xss.promo().textContent, '<img src=x onerror=alert(1)>');
    check('markup-like promo creates no element', xss.promo().children.length === 0 && xss.promo().innerHTML === '' &&
        !all(xss.doc.body).some(el => el.tagName === 'IMG'));

    for (const role of ['admin', 'staff']) {
        const back = promoFixture(); back.state.result = reply(role + '-a', role);
        back.login({ uid: role + '-a' }); await wait();
        byClass(back, 'breeze-support-launcher').click(); await wait();
        check(role + ' cannot open the customer widget', back.win.BreezeCustomerSupport.open() === false);
        back.doc.hidden = false; back.doc.fire('visibilitychange'); await back.tick();
        eq(role + ' never requests /api/support/promo', back.requests.length, 0);
    }
})();
