const fs = require('fs');
const path = require('path');
const { check, eq } = require('./helpers/assert');
const { load, wait } = require('./helpers/sandbox');
const { makeTreeDoc } = require('./helpers/tree-dom');

console.log('admin-notifications.js');

const ROOT = path.join(__dirname, '..', '..');
const read = file => fs.readFileSync(path.join(ROOT, file), 'utf8');
const html = read('admin.html');
const css = read('css/admin-notifications.css');
const source = read('js/admin-notifications.js');
const i18nSource = read('js/i18n.js');
const BELL = html.match(/<button type="button" class="adm-bell"[\s\S]*?<\/button>/)[0];
const I18N = load('i18n.js').win.__i18n;
const ago = ms => new Date(Date.now() - ms).toISOString();
const copy = value => JSON.parse(JSON.stringify(value));
const failure = (status, code) => Promise.reject(Object.assign(new Error(code || 'failed'), { status, code }));
const defer = () => { let resolve, reject; const promise = new Promise((a, b) => { resolve = a; reject = b; }); return { promise, resolve, reject }; };
const review = (id, rating, product, extra) => Object.assign({
    id: String(id), type: 'review_new', refId: String(500 + id), data: { productId: 10 + id, rating }, read: false,
    createdAt: ago(5 * 60 * 1000), product: product === undefined ? { name: 'Áo thun ' + id, nameEn: 'T-shirt ' + id } : product
}, extra || {});
const page = (items, nextBefore, unread) => ({
    items, nextBefore: nextBefore || null, unread: unread === undefined ? items.filter(i => !i.read).length : unread
});

const BASE = '/api/admin/notifications';
const BOTH = ['review:moderate', 'support:reply'];

function setup(options) {
    options = options || {};
    const doc = makeTreeDoc('<header class="adm-topbar"><div class="adm-topbar-right" id="bar-right"><div class="adm-search"></div>' + BELL + '</div></header>', { readyState: 'complete' });
    doc.hidden = !!options.hidden;
    const state = {
        user: { uid: 'a1' }, calls: [], watches: [], handler: null, focused: null,
        unread: { notifications: 2, support: 1 },
        list: page([review(3, 5), review(2, 4, null, { read: true })], null, 2)
    };
    const callbacks = [], windowListeners = {};
    const auth = {
        ready: true,
        getUser: () => state.user,
        onChange(fn) { callbacks.push(fn); if (auth.ready) fn(state.user); }
    };
    const api = {
        request(url, opts, uid) {
            const call = { url, options: opts || {}, uid, method: (opts && opts.method) || 'GET' };
            state.calls.push(call);
            if (state.handler) { const result = state.handler(call); if (result !== undefined) return result; }
            if (url === BASE + '/unread') return Promise.resolve(copy(state.unread));
            if (url.indexOf(BASE + '?') === 0) return Promise.resolve(copy(state.list));
            if (call.method === 'POST') return Promise.resolve({ unread: 1 });
            return failure(404);
        },
        watch(url, uid, handlers) {
            const handle = { url, uid, handlers, closed: false, close() { handle.closed = true; handlers.onState('closed'); } };
            state.watches.push(handle);
            return handle;
        }
    };
    const host = {
        perms: options.perms || BOTH, opened: [], menusClosed: 0, openResult: true,
        can(p) { return host.perms.indexOf(p) >= 0; },
        canAny(spec) { return String(spec).split('|').some(p => host.can(p)); },
        open(key) { host.opened.push(key); return host.openResult; },
        closeMenus() { host.menusClosed++; }
    };
    const r = load('admin-notifications.js', {
        doc,
        window: {
            BreezeSupportAPI: api, AuthHelper: auth, __i18n: I18N, innerWidth: 1280, innerHeight: 800,
            addEventListener(name, fn) { windowListeners[name] = fn; },
            removeEventListener(name) { delete windowListeners[name]; }
        }
    });
    const bell = doc.querySelector('.adm-bell');
    bell.getBoundingClientRect = () => ({ left: 1180, right: 1210, top: 18, bottom: 42 });
    doc.querySelector('.adm-topbar').getBoundingClientRect = () => ({ top: 0, bottom: 60 });
    bell.focus = () => { state.focused = bell; };
    const panel = () => doc.getElementById('adm-notif-panel');
    return Object.assign(r, {
        state, host, windowListeners, bell, panel,
        badge: bell.querySelector('.adm-notif-badge'), sr: bell.querySelector('.adm-notif-sr'),
        api: r.win.BreezeAdminNotifications,
        init(extra) {
            const ok = r.win.BreezeAdminNotifications.init(Object.assign({}, host, extra || {}));
            const p = panel();
            if (p) p.focus = () => { state.focused = p; };
            return ok;
        },
        changeUser(user) { state.user = user; callbacks.forEach(fn => fn(user)); },
        rows: () => panel().querySelectorAll('.adm-notif-item'),
        status: () => panel().querySelector('.adm-notif-status'),
        supportRow: () => panel().querySelector('.adm-notif-support'),
        readAll: () => panel().querySelector('.adm-notif-readall'),
        more: () => panel().querySelector('.adm-notif-more'),
        retry: () => panel().querySelector('.adm-notif-retry'),
        open() { bell.fire('click'); },
        active: () => state.watches.filter(w => !w.closed),
        calls: filter => state.calls.filter(c => (filter ? c.url.indexOf(filter) === 0 : true)),
        texts: () => r.rows().map(row => row.querySelector('.adm-notif-text').textContent)
    });
}

async function started(options, extra) {
    const r = setup(options);
    r.init(extra);
    await wait();
    return r;
}

(async function () {
    I18N.current = 'vi';

    check('script loads after admin-support.js and before admin.js',
        html.indexOf('js/admin-support.js') < html.indexOf('js/admin-notifications.js') && html.indexOf('js/admin-notifications.js') < html.indexOf('js/admin.js"'));
    check('script tag and stylesheet use the plain relative form the server versions',
        html.includes('<script src="js/admin-notifications.js"></script>') && html.includes('<link rel="stylesheet" href="css/admin-notifications.css">'));
    check('stylesheet loads after admin.css', html.indexOf('css/admin.css') < html.indexOf('css/admin-notifications.css'));
    check('exactly one bell, inside the right cluster after the search box',
        (html.match(/class="adm-bell"/g) || []).length === 1 &&
        /<div class="adm-topbar-right" id="bar-right"[^>]*>\s*<div class="adm-search">[\s\S]*?<\/div>\s*<button type="button" class="adm-bell"/.test(html));
    check('bell starts hidden and closed, described by the spoken count, never labelled by it',
        /^<button type="button" class="adm-bell" hidden aria-label="Thông báo" data-i18n-aria="adm.notif"\s+aria-haspopup="dialog" aria-expanded="false" aria-controls="adm-notif-panel" aria-describedby="adm-notif-count">/.test(BELL));
    check('badge is a hidden decorative span and the spoken count is its own span',
        BELL.includes('<span class="adm-notif-badge" aria-hidden="true" hidden></span>') && BELL.includes('<span class="adm-notif-sr" id="adm-notif-count"></span>'));
    check('bell has no inline handler', !/\son[a-z]+=/i.test(BELL));
    check('stylesheet takes colours from tokens only', !/#[0-9a-f]{3,8}\b/i.test(css) && !/rgba?\(/.test(css));
    check('panel stacks above the topbar and below modals', /\.adm-notif-panel \{[^}]*z-index: 700/.test(css));
    check('script has no inline handlers and writes no HTML', !/innerHTML|insertAdjacentHTML|outerHTML|\.on[a-z]+\s*=/.test(source));
    const keys = Array.from(new Set(source.match(/admNotif\.[A-Za-z]+/g) || []));
    check('every key the script uses exists in Vietnamese and English', keys.length > 10 && keys.every(k => I18N.UI.vi[k] && I18N.UI.en[k]), keys.join(' '));
    const viKeys = Object.keys(I18N.UI.vi).filter(k => k.indexOf('admNotif.') === 0).sort();
    const enKeys = Object.keys(I18N.UI.en).filter(k => k.indexOf('admNotif.') === 0).sort();
    eq('both languages carry the same admNotif keys', viKeys, enKeys);
    check('keys are added through reg() and no key is declared twice', (i18nSource.match(/"admNotif\.title"/g) || []).length === 2);

    {
        const r = setup();
        check('window exposes init, reset and counts only', Object.keys(r.win.BreezeAdminNotifications).sort().join() === 'counts,init,reset' && Object.isFrozen(r.win.BreezeAdminNotifications));
        check('nothing is built or requested before init', r.panel() === null && r.calls().length === 0 && r.state.watches.length === 0 && r.bell.hidden);
        check('init without the connection points is refused', r.win.BreezeAdminNotifications.init({}) === false && r.win.BreezeAdminNotifications.init() === false);
    }

    {
        const r = setup({ perms: [] });
        check('account without either permission is refused', r.init() === false);
        check('bell stays hidden and no request or stream is made', r.bell.hidden && r.calls().length === 0 && r.state.watches.length === 0);
        check('no panel is built for it', r.panel() === null);
    }

    {
        const r = setup({ perms: ['order:read', 'product:read'] });
        r.init();
        await wait();
        check('permissions unrelated to notifications give no bell and no stream', r.bell.hidden && r.calls().length === 0 && r.state.watches.length === 0);
    }

    {
        const r = setup();
        r.state.user = null;
        check('signed-out browser opens nothing', r.init() === false && r.bell.hidden && r.calls().length === 0);
    }

    {
        const r = setup({ perms: ['review:moderate'] });
        r.state.unread = { notifications: 3, support: null };
        r.init();
        check('bell shows as soon as the permission check passes', !r.bell.hidden);
        await wait();
        eq('counts are read with the signed-in identity', [r.calls()[0].url, r.calls()[0].uid, r.calls().length], [BASE + '/unread', 'a1', 1]);
        eq('support null adds nothing to the badge', r.badge.textContent, '3');
        check('badge visible, hidden from assistive tech, with its own spoken text',
            !r.badge.hidden && r.badge.getAttribute('aria-hidden') === 'true' && r.sr.textContent === '3 thông báo chưa đọc');
        check('bell is described by the spoken text', r.bell.getAttribute('aria-describedby') === r.sr.id && r.sr.id === 'adm-notif-count');
        eq('one stream for this account', [r.active().length, r.active()[0].url, r.active()[0].uid], [1, BASE + '/events', 'a1']);
        eq('counts are exposed without the panel', r.api.counts(), { notifications: 3, support: null });
    }

    {
        const r = await started({ perms: BOTH });
        eq('badge is notifications plus support', r.badge.textContent, '3');
        r.state.unread = { notifications: 0, support: 0 };
        r.init();
        await wait();
        check('zero hides the badge but keeps the bell', r.badge.hidden && !r.bell.hidden && r.sr.textContent === '');
        r.active()[0].handlers.onChange({ notifications: 100, support: 0 }, 'change');
        eq('over 99 shows 99+', r.badge.textContent, '99+');
        eq('spoken text keeps the exact number', r.sr.textContent, '100 thông báo chưa đọc');
        r.active()[0].handlers.onChange({ notifications: 60, support: 39 }, 'change');
        eq('exactly 99 shows 99', r.badge.textContent, '99');
        r.active()[0].handlers.onChange({ notifications: 'x', support: 1 }, 'change');
        r.active()[0].handlers.onChange({ notifications: 1 }, 'change');
        eq('malformed event leaves counts alone', r.badge.textContent, '99');
        r.active()[0].handlers.onChange({ notifications: 0, support: null }, 'change');
        check('support turning null is accepted', r.badge.hidden);
    }

    {
        const r = setup({ hidden: true });
        r.init();
        await wait();
        check('hidden tab shows the bell but opens no stream', !r.bell.hidden && r.state.watches.length === 0);
        r.doc.hidden = false;
        r.doc.fire('visibilitychange');
        r.doc.fire('visibilitychange');
        await wait();
        eq('becoming visible refetches counts first', r.calls(BASE + '/unread').length, 3);
        eq('visible tab has exactly one stream even after repeated events', r.active().length, 1);
        r.doc.hidden = true;
        r.doc.fire('visibilitychange');
        check('hiding the tab closes the stream', r.active().length === 0 && r.state.watches[0].closed);
        const fetched = r.calls(BASE + '/unread').length;
        r.state.unread = { notifications: 7, support: 0 };
        r.doc.hidden = false;
        r.doc.fire('visibilitychange');
        await wait();
        eq('visible again refetches then reopens', [r.calls(BASE + '/unread').length, r.active().length, r.badge.textContent], [fetched + 1, 1, '7']);
        r.doc.hidden = true;
        r.doc.fire('visibilitychange');
        r.doc.hidden = false;
        r.doc.fire('visibilitychange');
        r.doc.hidden = true;
        r.doc.fire('visibilitychange');
        await wait();
        eq('tab hidden again before the refetch finished opens nothing', r.active().length, 0);
        eq('never more than one stream was open at a time', r.state.watches.filter(w => !w.closed).length, 0);
    }

    {
        const r = await started();
        const stream = r.active()[0];
        stream.handlers.onState('reconnecting');
        r.windowListeners.online();
        await wait();
        eq('coming back online does not open a second stream while one exists', [r.active().length, r.state.watches.length], [1, 1]);
        stream.closed = true;
        stream.handlers.onState('closed');
        r.windowListeners.online();
        await wait();
        eq('online after the transport gave up opens one fresh stream', [r.active().length, r.state.watches.length], [1, 2]);
    }

    {
        const r = await started();
        check('panel is a labelled region, never modal, closed at first',
            r.panel().getAttribute('role') === 'region' && !!r.panel().getAttribute('aria-label') && r.panel().getAttribute('aria-modal') === null && r.panel().hidden);
        r.open();
        check('bell opens the panel and reports it', !r.panel().hidden && r.bell.getAttribute('aria-expanded') === 'true');
        eq('opening the panel closes the user menu first', r.host.menusClosed, 1);
        check('focus moves into the panel', r.state.focused === r.panel());
        r.open();
        check('bell toggles it closed and focus returns to the bell', r.panel().hidden && r.bell.getAttribute('aria-expanded') === 'false' && r.state.focused === r.bell);
        r.open();
        r.state.focused = null;
        r.doc.fire('keydown', { key: 'Escape' });
        check('Escape closes and focus returns to the bell', r.panel().hidden && r.state.focused === r.bell);
        r.open();
        r.doc.fire('keydown', { key: 'Escape', defaultPrevented: true });
        check('Escape already handled elsewhere leaves it open', !r.panel().hidden);
        r.doc.fire('keydown', { key: 'a' });
        check('other keys do nothing', !r.panel().hidden);
        r.doc.fire('click', { target: r.panel() });
        r.doc.fire('click', { target: r.bell });
        check('clicks inside the panel or on the bell are not outside clicks', !r.panel().hidden);
        r.doc.fire('click', { target: r.doc.createElement('div') });
        check('outside click closes without stealing focus', r.panel().hidden && r.bell.getAttribute('aria-expanded') === 'false');
        r.open();
        r.doc.fire('focusin', { target: r.doc.createElement('button') });
        check('focus moving to another control closes it', r.panel().hidden);
        r.open();
        r.doc.fire('focusin', { target: r.panel() });
        check('focus staying inside keeps it open', !r.panel().hidden);
        r.open();
        check('listeners are removed on close', r.panel().hidden && !r.windowListeners.scroll && !r.windowListeners.resize);
        r.open();
        check('listeners are added on open', !!r.windowListeners.scroll && !!r.windowListeners.resize);
        r.host.menusClosed = 0;
        r.open();
        r.open();
        eq('every open closes the other popup', r.host.menusClosed, 1);
    }

    {
        const r = await started();
        r.bell.getBoundingClientRect = () => ({ left: 1180, right: 1210, top: 18, bottom: 42 });
        r.open();
        eq('panel hangs just below the topbar, right edge aligned with the bell', [r.panel().style.top, r.panel().style.left], ['66px', '830px']);
        eq('panel height is capped to what is left under the topbar', r.panel().style.maxHeight, '722px');
        r.bell.getBoundingClientRect = () => ({ left: 10, right: 40, top: 18, bottom: 42 });
        r.windowListeners.resize();
        eq('panel stays inside the left edge', r.panel().style.left, '8px');
        r.win.innerWidth = 320;
        r.bell.getBoundingClientRect = () => ({ left: 280, right: 310, top: 18, bottom: 42 });
        r.windowListeners.resize();
        eq('on a narrow screen the panel is pinned to the left margin', r.panel().style.left, '8px');
        r.doc.querySelector('.adm-topbar').getBoundingClientRect = () => ({ top: 0, bottom: 0 });
        r.windowListeners.resize();
        eq('without a measurable topbar it falls back to the bell', r.panel().style.top, '48px');
    }

    {
        const r = await started();
        const pending = defer();
        r.state.handler = c => c.url.indexOf(BASE + '?') === 0 ? pending.promise : undefined;
        r.open();
        eq('first load asks for 20 items newest first', r.calls(BASE + '?')[0].url, BASE + '?limit=20');
        eq('loading state is announced', [r.status().hidden, r.status().textContent, r.panel().getAttribute('aria-busy')], [false, 'Đang tải…', 'true']);
        pending.resolve(r.state.list);
        await wait();
        check('list replaces the loading line', r.status().hidden && r.rows().length === 2 && r.panel().getAttribute('aria-busy') === 'false');
        eq('rows keep the order the server sent', r.rows().map(row => row.getAttribute('data-id')), ['3', '2']);
    }

    {
        const r = await started();
        r.state.list = page([], null, 0);
        r.open();
        await wait();
        eq('empty state', [r.status().hidden, r.status().textContent, r.rows().length], [false, 'Chưa có thông báo nào.', 0]);
        check('read-all is disabled when nothing is unread', r.readAll().disabled === true);
    }

    {
        const r = await started();
        let fail = true;
        r.state.handler = c => c.url.indexOf(BASE + '?') === 0 && fail ? failure(500) : undefined;
        r.open();
        await wait();
        eq('error state offers a retry button', [r.status().textContent, r.retry().hidden, r.rows().length], ['Không tải được thông báo.', false, 0]);
        check('error state hides load more', r.more().hidden);
        fail = false;
        r.retry().fire('click');
        await wait();
        check('retry recovers and removes the error and the button', r.status().hidden && r.retry().hidden && r.rows().length === 2);
    }

    {
        const r = await started();
        r.state.list = page([review(30, 5), review(29, 5)], '29', 2);
        r.open();
        await wait();
        check('load more shows only when the server returned a cursor', !r.more().hidden);
        r.state.handler = c => c.url.indexOf('before=') > 0 ? Promise.resolve(page([review(29, 5), review(28, 3), review(27, 2)], null, 2)) : undefined;
        r.more().fire('click');
        await wait();
        eq('load more sends the cursor', r.calls(BASE + '?').slice(-1)[0].url, BASE + '?limit=20&before=29');
        eq('older rows are appended after the newer ones without duplicates', r.rows().map(row => row.getAttribute('data-id')), ['30', '29', '28', '27']);
        check('load more hides when the server has no more', r.more().hidden);
        const failing = await started();
        failing.state.list = page([review(30, 5)], '30', 1);
        failing.open();
        await wait();
        failing.state.handler = c => c.url.indexOf('before=') > 0 ? failure(500) : undefined;
        failing.more().fire('click');
        await wait();
        check('a failed load more keeps the rows, says so, and lets the user try again',
            failing.rows().length === 1 && failing.status().textContent === 'Không tải được thông báo.' && !failing.more().hidden && !failing.more().disabled);
    }

    {
        const r = await started();
        r.state.list = page([review(5, 5, { name: 'Áo sơ mi', nameEn: 'Shirt' }), review(4, 2, { name: 'Quần', nameEn: null }, { read: true }),
            review(3, 4, null), review(2, 9, { name: 'Váy', nameEn: 'Dress' }), review(1, 3, { name: '  ', nameEn: ' ' })], null, 2);
        r.open();
        await wait();
        eq('review rows name the rating and the product in Vietnamese', r.texts(), [
            'Đánh giá mới 5 sao cho Áo sơ mi', 'Đánh giá mới 2 sao cho Quần', 'Đánh giá mới 4 sao cho một sản phẩm',
            'Có một đánh giá mới', 'Đánh giá mới 3 sao cho một sản phẩm'
        ]);
        const unread = r.rows()[0], read = r.rows()[1];
        check('unread row is marked, read row is not',
            unread.classList.contains('is-unread') && !read.classList.contains('is-unread'));
        eq('unread row speaks its state, read row stays quiet', [unread.querySelector('.adm-notif-sr').textContent, read.querySelector('.adm-notif-sr').textContent], ['Chưa đọc. ', '']);
        check('every row has a dot hidden from assistive tech', r.rows().every(row => row.querySelector('.adm-notif-dot').getAttribute('aria-hidden') === 'true'));
        eq('time is relative with the exact moment as a tooltip', [unread.querySelector('time').textContent, !!unread.querySelector('time').getAttribute('title'), !!unread.querySelector('time').getAttribute('datetime')], ['5 phút trước', true, true]);
        I18N.current = 'en';
        r.doc.fire('langchange');
        eq('language change re-renders the open list with the English name', r.texts(), [
            'New 5-star review for Shirt', 'New 2-star review for Quần', 'New 4-star review for a product',
            'There is a new review', 'New 3-star review for a product'
        ]);
        eq('language change re-renders the chrome and the spoken count', [r.panel().querySelector('.adm-notif-title').textContent, r.readAll().textContent, r.sr.textContent],
            ['Notifications', 'Mark all as read', '3 unread notifications']);
        eq('relative time follows the language', r.rows()[0].querySelector('time').textContent, '5 min ago');
        I18N.current = 'vi';
        r.doc.fire('langchange');
        eq('and back to Vietnamese', r.texts()[0], 'Đánh giá mới 5 sao cho Áo sơ mi');
    }

    {
        const r = await started();
        r.state.list = page([{ id: '9', type: 'order_status', refId: '1', data: {}, read: false, createdAt: ago(1000) }, review(8, 5)], null, 2);
        r.open();
        await wait();
        eq('rows of a type this panel does not know are skipped', r.rows().map(row => row.getAttribute('data-id')), ['8']);
    }

    {
        const r = await started();
        r.state.list = page([review(2, 5, { name: '<img src=x onerror=alert(1)>', nameEn: '<b>x</b>' })], null, 1);
        r.open();
        await wait();
        const text = r.rows()[0].querySelector('.adm-notif-text');
        eq('markup in a product name is shown as text', text.textContent, 'Đánh giá mới 5 sao cho <img src=x onerror=alert(1)>');
        check('no element is created from it', r.panel().querySelector('img') === null && r.panel().querySelector('b') === null && text.children.length === 1);
    }

    {
        const r = await started({ perms: ['support:reply'] });
        r.state.unread = { notifications: 0, support: 4 };
        r.init();
        await wait();
        eq('support-only staff sees the support count in the badge', r.badge.textContent, '4');
        r.state.list = page([], null, 0);
        r.open();
        await wait();
        check('support row is first, labelled with the count', !r.supportRow().hidden && r.supportRow().textContent === 'Tin nhắn CSKH chưa đọc (4)' &&
            r.panel().querySelector('.adm-notif-body').children[0] === r.supportRow());
        eq('with no review notifications the list is simply empty', [r.rows().length, r.status().textContent], [0, 'Chưa có thông báo nào.']);
        r.supportRow().fire('click');
        eq('support row opens the feedback tab through the permission-checked open', r.host.opened, ['feedback']);
        check('panel closes after opening the tab', r.panel().hidden);
    }

    {
        const r = await started({ perms: ['support:reply'] });
        r.state.list = page([review(4, 5), review(3, 4, null, { read: true })], null, 1);
        r.open();
        await wait();
        eq('review rows follow whatever the server sent, even to support-only staff', r.rows().length, 2);
        r.host.openResult = false;
        r.rows()[0].fire('click');
        eq('the tab is still requested through open', r.host.opened, ['reviews']);
        check('refused tab keeps the panel open', !r.panel().hidden);
        check('the notification is still marked read', !r.rows()[0].classList.contains('is-unread'));
    }

    {
        const r = await started();
        r.state.unread = { notifications: 2, support: 0 };
        r.init();
        await wait();
        r.open();
        await wait();
        check('no support row when there are no unread support messages', r.supportRow().hidden);
        r.active()[0].handlers.onChange({ notifications: 2, support: 5 }, 'change');
        check('support row appears when messages arrive', !r.supportRow().hidden && r.supportRow().textContent === 'Tin nhắn CSKH chưa đọc (5)');
        r.active()[0].handlers.onChange({ notifications: 2, support: null }, 'change');
        check('support row goes away when the server stops reporting support', r.supportRow().hidden);
        r.host.perms = ['review:moderate'];
        r.active()[0].handlers.onChange({ notifications: 2, support: 3 }, 'change');
        check('support row stays hidden without the permission even if a count arrives', r.supportRow().hidden);
        eq('but the badge still follows the server count', r.badge.textContent, '5');
    }

    {
        const r = await started();
        r.open();
        await wait();
        const post = defer();
        r.state.handler = c => c.method === 'POST' ? post.promise : undefined;
        r.rows()[0].fire('click');
        eq('row click updates the badge at once', r.badge.textContent, '2');
        check('row click marks the row read at once', !r.rows()[0].classList.contains('is-unread'));
        eq('row click opens the reviews tab at once, before the server answers', r.host.opened, ['reviews']);
        eq('row click posts to the read endpoint with an empty body', [r.calls(BASE + '/3').length, r.calls(BASE + '/3/read')[0].method, r.calls(BASE + '/3/read')[0].options.body, r.calls(BASE + '/3/read')[0].uid], [1, 'POST', {}, 'a1']);
        check('panel closes and focus returns to the bell', r.panel().hidden && r.state.focused === r.bell);
        post.resolve({ id: '3', unread: 1 });
        await wait();
        eq('server count wins once it answers', r.badge.textContent, '2');
    }

    {
        const r = await started();
        r.open();
        await wait();
        r.state.handler = c => c.method === 'POST' ? failure(500) : undefined;
        r.rows()[0].fire('click');
        eq('a failing POST still switches tab', r.host.opened, ['reviews']);
        await wait();
        check('failing POST puts the row back to unread', r.rows()[0].classList.contains('is-unread'));
        eq('failing POST puts the badge back', r.badge.textContent, '3');
    }

    {
        const r = await started();
        r.open();
        await wait();
        r.state.handler = c => c.method === 'POST' ? failure(404) : undefined;
        r.state.unread = { notifications: 1, support: 1 };
        r.rows()[0].fire('click');
        await wait();
        eq('a notification that no longer exists is dropped from the list', r.rows().map(row => row.getAttribute('data-id')), ['2']);
        eq('counts are refetched after the drop', r.badge.textContent, '2');
    }

    {
        const r = await started();
        r.open();
        await wait();
        check('read-all is enabled while something is unread', r.readAll().disabled === false);
        const post = defer();
        r.state.handler = c => c.url === BASE + '/read-all' ? post.promise : undefined;
        r.readAll().fire('click');
        eq('read-all clears notifications at once but keeps support', r.badge.textContent, '1');
        check('every row turns read and the button disables', r.rows().every(row => !row.classList.contains('is-unread')) && r.readAll().disabled === true);
        eq('read-all posts an empty JSON body', [r.calls(BASE + '/read-all')[0].method, r.calls(BASE + '/read-all')[0].options.body], ['POST', {}]);
        post.resolve({ updated: 2, unread: 0 });
        await wait();
        eq('server count is applied', r.badge.textContent, '1');
        const count = r.calls().length;
        r.readAll().fire('click');
        eq('nothing to do when nothing is unread', r.calls().length, count);
    }

    {
        const r = await started();
        r.open();
        await wait();
        r.state.handler = c => c.url === BASE + '/read-all' ? failure(500) : undefined;
        r.readAll().fire('click');
        await wait();
        eq('failed read-all restores the badge', r.badge.textContent, '3');
        check('failed read-all restores the unread rows', r.rows()[0].classList.contains('is-unread') && r.readAll().disabled === false);
    }

    {
        const r = await started();
        r.open();
        await wait();
        const before = r.rows()[0];
        const requests = r.calls(BASE + '?').length;
        r.active()[0].handlers.onChange({ notifications: 2, support: 1 }, 'change');
        r.active()[0].handlers.onChange({ notifications: 2, support: 1 }, 'change');
        r.active()[0].handlers.onChange({ notifications: 2, support: 1 }, 'change');
        await wait(180);
        eq('several changes in a burst reload page one once', r.calls(BASE + '?').length, requests + 1);
        check('an identical list is not redrawn, so scroll and focus stay put', r.rows()[0] === before);
        r.state.list = page([review(4, 5), review(3, 5), review(2, 4, null, { read: true })], null, 3);
        r.active()[0].handlers.onChange({ notifications: 3, support: 1 }, 'change');
        await wait(180);
        eq('a new notification appears at the top while the panel is open', r.rows().map(row => row.getAttribute('data-id')), ['4', '3', '2']);
        const closedRequests = r.calls(BASE + '?').length;
        r.open();
        r.active()[0].handlers.onChange({ notifications: 4, support: 1 }, 'change');
        await wait(180);
        eq('a change while the panel is closed reloads nothing', r.calls(BASE + '?').length, closedRequests);
        r.active()[0].handlers.onChange({ notifications: 4, support: 1 }, 'ready');
        await wait(180);
        eq('ready events refresh counts without reloading the list', r.calls(BASE + '?').length, closedRequests);
    }

    {
        const r = await started();
        const stream = r.active()[0];
        r.open();
        await wait();
        stream.handlers.onError({ status: 401 });
        check('auth lost on the stream cleans everything up',
            r.bell.hidden && r.badge.hidden && r.panel().hidden && r.active().length === 0 && r.api.counts().notifications === 0);
        const calls = r.calls().length;
        r.doc.fire('visibilitychange');
        r.windowListeners.online();
        await wait();
        eq('and nothing is retried afterwards', [r.calls().length, r.state.watches.length], [calls, 1]);
    }

    {
        const r = await started();
        r.active()[0].handlers.onError({ status: 403 });
        check('403 on the stream hides the bell too', r.bell.hidden && r.active().length === 0);
    }

    {
        const r = await started();
        r.state.handler = c => c.url.indexOf(BASE + '?') === 0 ? failure(403) : undefined;
        r.open();
        await wait();
        check('403 on the list hides the bell, closes the stream and the panel', r.bell.hidden && r.panel().hidden && r.active().length === 0);
    }

    {
        const r = setup();
        r.state.handler = c => c.url === BASE + '/unread' ? failure(500) : undefined;
        r.init();
        await wait();
        check('a server error on the first count keeps the bell but opens no stream', !r.bell.hidden && r.state.watches.length === 0);
        r.state.handler = null;
        r.doc.fire('visibilitychange');
        await wait();
        check('returning to the tab retries and opens the stream', r.active().length === 1 && r.badge.textContent === '3');
    }

    {
        const r = await started();
        const first = r.active()[0];
        r.open();
        await wait();
        r.init();
        await wait();
        check('init again closes the old stream, the open panel and the old rows',
            first.closed && r.panel().hidden && r.active().length === 1 && r.active()[0] !== first);
        eq('exactly one stream after init again', r.active().length, 1);
        r.api.reset();
        check('reset closes the stream, hides the bell and clears the counts',
            r.active().length === 0 && r.bell.hidden && r.badge.hidden && r.sr.textContent === '');
        eq('reset leaves counts at zero', r.api.counts(), { notifications: 0, support: null });
        const calls = r.calls().length;
        r.doc.fire('visibilitychange');
        r.windowListeners.online();
        await wait();
        eq('after reset nothing is requested', r.calls().length, calls);
    }

    {
        const r = await started();
        const stream = r.active()[0];
        r.changeUser({ uid: 'a2' });
        check('a different account on the page cleans up', stream.closed && r.bell.hidden && r.active().length === 0);
        const again = await started();
        again.changeUser({ uid: 'a1' });
        check('the same account signing in again changes nothing', !again.bell.hidden && again.active().length === 1);
        const out = await started();
        out.changeUser(null);
        check('sign-out cleans up', out.bell.hidden && out.active().length === 0);
    }

    {
        const r = await started();
        const stale = defer();
        r.state.handler = c => c.url.indexOf(BASE + '?') === 0 ? stale.promise : undefined;
        r.open();
        r.api.reset();
        stale.resolve(page([review(9, 5)], null, 1));
        await wait();
        check('an answer that arrives after cleanup is ignored', r.api.counts().notifications === 0 && r.bell.hidden);
    }
})();
