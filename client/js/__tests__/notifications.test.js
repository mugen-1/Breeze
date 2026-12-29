const fs = require('fs');
const path = require('path');
const { check, eq } = require('./helpers/assert');
const { load, wait } = require('./helpers/sandbox');
const { makeTreeDoc } = require('./helpers/tree-dom');

console.log('notifications.js');

const ROOT = path.join(__dirname, '..', '..', '..');
const read = file => fs.readFileSync(path.join(ROOT, file), 'utf8');
const header = read('server/views/partials/header.ejs');
const BELL = header.match(/<button type="button" class="notif-bell"[\s\S]*?<\/button>/)[0];
const I18N = load('i18n.js').win.__i18n;
const ago = ms => new Date(Date.now() - ms).toISOString();
const failure = (status, code) => Promise.reject(Object.assign(new Error(code || 'failed'), { status, code }));
const defer = () => { let resolve, reject; const promise = new Promise((a, b) => { resolve = a; reject = b; }); return { promise, resolve, reject }; };
const order = (id, status, extra) => Object.assign({ id: String(id), type: 'order_status', refId: String(100 + Number(id)),
    data: { orderCode: 'BR' + id, status }, read: false, createdAt: ago(5 * 60 * 1000) }, extra || {});
const page = (items, nextBefore, unread) => ({ items, nextBefore: nextBefore || null, unread: unread === undefined ? items.filter(i => !i.read).length : unread });

function setup(options) {
    options = options || {};
    const doc = makeTreeDoc('<header>' + BELL + '<a class="account-icon-btn" aria-label="Tài khoản"></a></header>', { readyState: 'complete' });
    doc.hidden = !!options.hidden;
    const state = { user: null, calls: [], watches: [], handler: null, unread: { notifications: 2, support: 1 }, list: page([order(3, 'confirmed'), order(2, 'shipping', { read: true })], null, 2) };
    const callbacks = [], windowListeners = {}, location = { href: '' }, support = { opened: 0 };
    const auth = {
        ready: false,
        getUser: () => state.user,
        onChange(fn) { callbacks.push(fn); if (auth.ready) fn(state.user); }
    };
    const api = {
        request(url, opts, uid) {
            const call = { url, options: opts || {}, uid, method: (opts && opts.method) || 'GET' };
            state.calls.push(call);
            if (state.handler) { const result = state.handler(call); if (result !== undefined) return result; }
            if (url === '/api/notifications/unread') return Promise.resolve(state.unread);
            if (url.indexOf('/api/notifications?') === 0) return Promise.resolve(state.list);
            if (call.method === 'POST') return Promise.resolve({ unread: 1 });
            return failure(404);
        },
        watch(url, uid, handlers) {
            const handle = { url, uid, handlers, closed: false, close() { handle.closed = true; handlers.onState('closed'); } };
            state.watches.push(handle);
            return handle;
        }
    };
    const r = load('notifications.js', {
        deps: ['utils-format.js', 'routes.js'],
        doc,
        window: {
            BreezeSupportAPI: api, AuthHelper: auth, __i18n: I18N, location, innerWidth: 1280, innerHeight: 800,
            BreezeCustomerSupport: { open() { support.opened++; } },
            addEventListener(name, fn) { windowListeners[name] = fn; },
            removeEventListener(name) { delete windowListeners[name]; }
        }
    });
    const events = [];
    doc.addEventListener('notifychange', e => events.push(e.detail));
    const bell = doc.querySelector('.notif-bell');
    bell.getBoundingClientRect = () => ({ left: 960, right: 1000, top: 20, bottom: 60 });
    const panel = doc.getElementById('notif-panel');
    return Object.assign(r, {
        state, events, location, support, windowListeners, bell, panel,
        badge: bell.querySelector('.notif-badge'), sr: bell.querySelector('.notif-sr'),
        login(user) { state.user = user; auth.ready = true; callbacks.forEach(fn => fn(user)); },
        rows: () => panel.querySelectorAll('.notif-item'),
        status: () => panel.querySelector('.notif-status'),
        open() { bell.fire('click'); },
        active: () => state.watches.filter(w => !w.closed),
        calls: filter => state.calls.filter(c => (filter ? c.url.indexOf(filter) === 0 : true))
    });
}

function click(row, extra) {
    const event = { prevented: false, button: 0 };
    row.fire('click', Object.assign(event, { preventDefault() { event.prevented = true; } }, extra || {}));
    return event;
}

(async function () {
    I18N.current = 'vi';

    {
        const r = setup();
        r.login(null);
        await wait();
        check('guest sees no bell and sends no request', r.bell.hidden && r.calls().length === 0 && r.state.watches.length === 0);
        eq('bell markup is closed and labelled for assistive tech', [r.bell.getAttribute('aria-expanded'), r.bell.getAttribute('aria-haspopup'), r.bell.getAttribute('aria-label')], ['false', 'dialog', 'Thông báo']);
        check('panel is a labelled region, never modal', r.panel.getAttribute('role') === 'region' && !!r.panel.getAttribute('aria-label') &&
            r.panel.getAttribute('aria-modal') === null && r.panel.hidden);
    }

    {
        const r = setup();
        r.login({ uid: 'u1' });
        await wait();
        eq('signed-in customer reads unread counts with own identity', [r.calls()[0].url, r.calls()[0].uid], ['/api/notifications/unread', 'u1']);
        check('bell appears only after the customer check succeeded', !r.bell.hidden);
        eq('badge shows notifications plus support', r.badge.textContent, '3');
        check('badge is visible and hidden from assistive tech, with its own spoken text', !r.badge.hidden && r.badge.getAttribute('aria-hidden') === 'true');
        eq('spoken text names the unread total', r.sr.textContent, '3 thông báo chưa đọc');
        check('bell is described by the spoken text', r.bell.getAttribute('aria-describedby') === r.sr.id);
        eq('count change reaches other scripts through notifychange', r.events, [{ notifications: 2, support: 1 }]);
        check('bell container is flagged so header layout can make room', r.bell.parentNode.classList.contains('has-notif-bell'));
        eq('one stream is open for this customer', [r.active().length, r.active()[0].url, r.active()[0].uid], [1, '/api/notifications/events', 'u1']);
        eq('window exposes counts only', r.win.BreezeNotifications.counts(), { notifications: 2, support: 1 });
    }

    {
        const r = setup();
        r.state.handler = c => c.url === '/api/notifications/unread' ? failure(403, 'NOTIFICATION_CUSTOMER_ONLY') : undefined;
        r.login({ uid: 'admin-1' });
        await wait();
        check('admin or staff never get a bell', r.bell.hidden && r.badge.hidden);
        check('forbidden account opens no stream', r.state.watches.length === 0);
        const count = r.calls().length;
        r.login({ uid: 'admin-1' });
        r.doc.fire('visibilitychange');
        r.windowListeners.online();
        await wait();
        eq('forbidden account is never retried', r.calls().length, count);
    }

    {
        const r = setup();
        r.state.handler = c => c.url === '/api/notifications/unread' ? failure(500) : undefined;
        r.login({ uid: 'u1' });
        await wait();
        check('server error keeps the bell hidden without a stream', r.bell.hidden && r.state.watches.length === 0);
        r.state.handler = null;
        r.doc.fire('visibilitychange');
        await wait();
        check('returning to the tab retries and then shows the bell', !r.bell.hidden && r.active().length === 1);
    }

    {
        const r = setup();
        r.state.unread = { notifications: 0, support: 0 };
        r.login({ uid: 'u1' });
        await wait();
        check('zero hides the badge but keeps the bell', r.badge.hidden && !r.bell.hidden && r.sr.textContent === '');
        r.active()[0].handlers.onChange({ notifications: 100, support: 0 }, 'change');
        eq('over 99 shows 99+', r.badge.textContent, '99+');
        eq('spoken text keeps the exact number', r.sr.textContent, '100 thông báo chưa đọc');
        r.active()[0].handlers.onChange({ notifications: 60, support: 39 }, 'change');
        eq('exactly 99 shows 99', r.badge.textContent, '99');
        r.active()[0].handlers.onChange({ notifications: 'x' }, 'change');
        eq('malformed event leaves counts alone', r.badge.textContent, '99');
    }

    {
        const r = setup({ hidden: true });
        r.login({ uid: 'u1' });
        await wait();
        check('hidden tab shows the bell but opens no stream', !r.bell.hidden && r.state.watches.length === 0);
        r.doc.hidden = false;
        r.doc.fire('visibilitychange');
        r.doc.fire('visibilitychange');
        await wait();
        eq('becoming visible refetches counts first', r.calls('/api/notifications/unread').length, 3);
        eq('visible tab has exactly one stream even after repeated events', r.active().length, 1);
        r.doc.hidden = true;
        r.doc.fire('visibilitychange');
        check('hiding the tab closes the stream', r.active().length === 0 && r.state.watches[0].closed);
        const fetched = r.calls('/api/notifications/unread').length;
        r.state.unread = { notifications: 7, support: 0 };
        r.doc.hidden = false;
        r.doc.fire('visibilitychange');
        await wait();
        eq('visible again refetches then reopens', [r.calls('/api/notifications/unread').length, r.active().length, r.badge.textContent], [fetched + 1, 1, '7']);
        r.doc.hidden = true;
        r.doc.fire('visibilitychange');
        r.doc.hidden = false;
        r.doc.fire('visibilitychange');
        r.doc.hidden = true;
        r.doc.fire('visibilitychange');
        await wait();
        eq('tab hidden again before the refetch finished opens nothing', r.active().length, 0);
    }

    {
        const r = setup();
        r.login({ uid: 'u1' });
        await wait();
        const stream = r.active()[0];
        r.events.length = 0;
        stream.handlers.onChange({ notifications: 5, support: 1 }, 'change');
        eq('change updates the badge', r.badge.textContent, '6');
        eq('change announces new counts', r.events, [{ notifications: 5, support: 1 }]);
        stream.handlers.onChange({ notifications: 5, support: 1 }, 'change');
        eq('identical counts announce nothing', r.events.length, 1);
        stream.handlers.onChange({ notifications: 6, support: 0 }, 'change');
        eq('moving a message between sources still announces', r.events.length, 2);
        r.login(null);
        check('logout closes the stream', stream.closed && r.active().length === 0);
        check('logout hides the bell and clears the badge', r.bell.hidden && r.badge.hidden && !r.bell.parentNode.classList.contains('has-notif-bell'));
        eq('logout announces zero counts', r.events[r.events.length - 1], { notifications: 0, support: 0 });
        eq('state is cleared', r.win.BreezeNotifications.counts(), { notifications: 0, support: 0 });
    }

    {
        const r = setup();
        r.login({ uid: 'u1' });
        await wait();
        r.active()[0].handlers.onError(Object.assign(new Error('auth'), { status: 401 }));
        r.state.watches[0].closed = true;
        check('lost authorisation keeps the bell', !r.bell.hidden);
        r.doc.fire('visibilitychange');
        await wait();
        eq('the next visit opens a fresh stream', r.state.watches.length, 2);
        r.windowListeners.pageshow({ persisted: true });
        await wait();
        eq('restoring from the back-forward cache replaces the stream', [r.state.watches.length, r.active().length, r.state.watches[1].closed], [3, 1, true]);
        r.windowListeners.pageshow({ persisted: false });
        await wait();
        eq('an ordinary pageshow changes nothing', r.state.watches.length, 3);
        r.active()[0].handlers.onError(Object.assign(new Error('role'), { status: 403 }));
        check('a 403 on the stream removes the bell for good', r.bell.hidden && r.badge.hidden);
    }

    {
        const r = setup();
        r.login({ uid: 'a' });
        await wait();
        const first = r.active()[0];
        r.state.unread = { notifications: 9, support: 0 };
        r.login({ uid: 'b' });
        await wait();
        check('switching account closes the previous stream and opens one for the new user', first.closed && r.active().length === 1 && r.active()[0].uid === 'b');
        eq('new account counts replace old ones', r.badge.textContent, '9');
        eq('unread request used the new identity', r.calls('/api/notifications/unread').pop().uid, 'b');
    }

    {
        const r = setup();
        const late = defer();
        r.state.handler = c => c.url === '/api/notifications/unread' ? late.promise : undefined;
        r.login({ uid: 'a' });
        r.login(null);
        late.resolve({ notifications: 4, support: 0 });
        await wait();
        check('a reply that arrives after logout is ignored', r.bell.hidden && r.state.watches.length === 0);
    }

    {
        const r = setup();
        const pending = defer();
        r.login({ uid: 'u1' });
        await wait();
        r.state.handler = c => c.url.indexOf('/api/notifications?') === 0 ? pending.promise : undefined;
        r.open();
        check('opening shows the panel and flips aria-expanded', !r.panel.hidden && r.bell.getAttribute('aria-expanded') === 'true');
        eq('opening asks for the first 20 items', r.calls('/api/notifications?').map(c => c.url), ['/api/notifications?limit=20']);
        check('loading state is announced while waiting', !r.status().hidden && r.status().textContent === 'Đang tải…' && r.panel.getAttribute('aria-busy') === 'true');
        check('panel takes focus for keyboard users', r.panel._focused === true);
        pending.resolve(r.state.list);
        await wait();
        const rows = r.rows();
        eq('rows keep the server order, newest first', rows.map(x => x.getAttribute('data-id')), ['3', '2']);
        eq('order status sentence uses the order code', rows[0].querySelector('.notif-text').textContent, 'Đơn hàng #BR3 đã được xác nhận');
        eq('shipping-state sentence for legacy status', rows[1].querySelector('.notif-text').textContent, 'Đơn hàng #BR2 đang được giao');
        check('unread row is marked and read row is not', rows[0].classList.contains('is-unread') && !rows[1].classList.contains('is-unread'));
        eq('each row is a real link built through BreezeRoutes', rows.map(x => x.getAttribute('href')), [r.win.BreezeRoutes.to('orders', { order: '103' }), r.win.BreezeRoutes.to('orders', { order: '102' })]);
        eq('relative time is human', rows[0].querySelector('.notif-time').textContent, '5 phút trước');
        check('full time sits in the title', rows[0].querySelector('.notif-time').getAttribute('title').length > 5);
        check('loading line is gone', r.status().hidden);
    }

    {
        const r = setup();
        r.login({ uid: 'u1' });
        await wait();
        const times = [[30 * 1000, 'vừa xong'], [59 * 60 * 1000, '59 phút trước'], [3 * 3600 * 1000, '3 giờ trước'], [49 * 3600 * 1000, '2 ngày trước']];
        r.state.list = page(times.map((t, i) => order(10 - i, 'completed', { createdAt: ago(t[0]) })));
        r.open();
        await wait();
        eq('relative time buckets', r.rows().map(x => x.querySelector('.notif-time').textContent), times.map(t => t[1]));
    }

    {
        const r = setup();
        r.login({ uid: 'u1' });
        await wait();
        const cases = [
            ['order_status', { status: 'confirmed' }, 'Đơn hàng #X đã được xác nhận'],
            ['order_status', { status: 'processing' }, 'Đơn hàng #X đang được xử lý'],
            ['order_status', { status: 'shipping' }, 'Đơn hàng #X đang được giao'],
            ['order_status', { status: 'shipped' }, 'Đơn hàng #X đang được giao'],
            ['order_status', { status: 'completed' }, 'Đơn hàng #X đã hoàn tất'],
            ['order_status', { status: 'cancelled' }, 'Đơn hàng #X đã bị huỷ'],
            ['order_status', { status: 'paid' }, 'Đơn hàng #X đã được thanh toán'],
            ['order_status', { status: 'pending' }, 'Đơn hàng #X vừa được cập nhật'],
            ['order_status', { status: 'brand_new' }, 'Đơn hàng #X vừa được cập nhật'],
            ['order_shipping', { status: 'shipping', shippingStatus: 'picked_up' }, 'Đơn hàng #X đã được lấy hàng'],
            ['order_shipping', { status: 'shipping', shippingStatus: 'in_transit' }, 'Đơn hàng #X đang trên đường vận chuyển'],
            ['order_shipping', { status: 'shipping', shippingStatus: 'out_for_delivery' }, 'Đơn hàng #X đang được giao đến bạn'],
            ['order_shipping', { status: 'shipping', shippingStatus: 'delivered' }, 'Đơn hàng #X đã được giao thành công'],
            ['order_shipping', { status: 'shipping', shippingStatus: 'cancelled' }, 'Việc giao đơn hàng #X đã bị huỷ'],
            ['order_shipping', { status: 'shipping', shippingStatus: 'pending_pickup' }, 'Đơn hàng #X vừa được cập nhật']
        ];
        r.state.list = page(cases.map((c, i) => ({ id: String(50 - i), type: c[0], refId: '9', data: Object.assign({ orderCode: 'X' }, c[1]), read: true, createdAt: ago(1000) })));
        r.open();
        await wait();
        eq('every status has its own sentence and unknown ones fall back', r.rows().map(x => x.querySelector('.notif-text').textContent), cases.map(c => c[2]));
        I18N.current = 'en';
        r.doc.fire('langchange');
        eq('language switch re-renders an open list', r.rows()[0].querySelector('.notif-text').textContent, 'Order #X has been confirmed');
        eq('chrome follows the language too', [r.panel.querySelector('.notif-title').textContent, r.panel.getAttribute('aria-label'), r.panel.querySelector('.notif-readall').textContent], ['Notifications', 'Notification list', 'Mark all as read']);
        eq('relative time follows the language', r.rows()[0].querySelector('.notif-time').textContent, 'just now');
        I18N.current = 'vi';
        r.doc.fire('langchange');
        eq('and back', r.rows()[0].querySelector('.notif-text').textContent, 'Đơn hàng #X đã được xác nhận');
    }

    {
        const r = setup();
        r.login({ uid: 'u1' });
        await wait();
        const hostile = '<img src=x onerror=alert(1)>';
        r.state.list = page([order(8, 'confirmed', { data: { orderCode: hostile, status: 'confirmed' } })]);
        r.open();
        await wait();
        check('server text never becomes markup', r.panel.querySelector('img') === null && r.rows()[0].querySelector('.notif-text').textContent.indexOf(hostile) > 0);
        check('rows carry no inline handlers', r.panel.querySelectorAll('*').every(el => Object.keys(el._attrs).every(k => k.indexOf('on') !== 0)));
    }

    {
        const r = setup();
        r.login({ uid: 'u1' });
        await wait();
        r.state.list = page([]);
        r.open();
        await wait();
        eq('empty state is explained', [r.status().hidden, r.status().textContent, r.rows().length], [false, 'Bạn chưa có thông báo nào.', 0]);
        check('nothing to load and nothing to mark', r.panel.querySelector('.notif-more').hidden);
    }

    {
        const r = setup();
        r.login({ uid: 'u1' });
        await wait();
        r.state.handler = c => c.url.indexOf('/api/notifications?') === 0 ? failure(500) : undefined;
        r.open();
        await wait();
        const retry = r.panel.querySelector('.notif-retry');
        eq('error state offers a retry', [r.status().textContent, retry.hidden, r.rows().length], ['Không tải được thông báo.', false, 0]);
        r.state.handler = null;
        retry.fire('click');
        await wait();
        check('retry recovers', r.rows().length === 2 && retry.hidden && r.status().hidden);
    }

    {
        const r = setup();
        r.login({ uid: 'u1' });
        await wait();
        r.state.handler = c => {
            if (c.url === '/api/notifications?limit=20') return Promise.resolve(page([order(30, 'confirmed'), order(29, 'confirmed')], '29'));
            if (c.url === '/api/notifications?limit=20&before=29') return Promise.resolve(page([order(28, 'completed'), order(29, 'confirmed')], null));
        };
        r.open();
        await wait();
        const more = r.panel.querySelector('.notif-more');
        check('more button appears when a cursor exists', !more.hidden);
        more.fire('click');
        check('more button is disabled while loading', more.disabled);
        await wait();
        eq('older page is appended after the first without duplicates', r.rows().map(x => x.getAttribute('data-id')), ['30', '29', '28']);
        check('button disappears at the end', more.hidden);
    }

    {
        const r = setup();
        r.login({ uid: 'u1' });
        await wait();
        r.state.handler = c => c.url.indexOf('before=') > 0 ? failure(500) : c.url.indexOf('/api/notifications?') === 0 ? Promise.resolve(page([order(30, 'confirmed'), order(29, 'confirmed')], '29')) : undefined;
        r.open();
        await wait();
        r.panel.querySelector('.notif-more').fire('click');
        await wait();
        eq('failed page keeps the list and says so', [r.rows().length, r.status().textContent, r.panel.querySelector('.notif-more').hidden, r.panel.querySelector('.notif-more').disabled], [2, 'Không tải được thông báo.', false, false]);
        r.state.handler = c => c.url.indexOf('before=29') > 0 ? Promise.resolve(page([order(28, 'completed')], null)) : undefined;
        r.panel.querySelector('.notif-more').fire('click');
        await wait();
        check('the same button retries and clears the message', r.rows().length === 3 && r.status().hidden);
    }

    {
        const r = setup();
        r.login({ uid: 'u1' });
        await wait();
        r.open();
        await wait();
        const unreadRow = r.rows()[0];
        const post = defer();
        r.state.handler = c => c.method === 'POST' ? post.promise : undefined;
        const event = click(unreadRow);
        check('plain click is handled by script', event.prevented);
        eq('click marks the notification read on the server', r.calls().filter(c => c.method === 'POST').map(c => [c.url, c.options.body]), [['/api/notifications/3/read', {}]]);
        eq('badge drops immediately, before the reply', r.badge.textContent, '2');
        check('closes the panel and waits for the reply before leaving', r.panel.hidden && r.location.href === '');
        post.resolve({ id: '3', unread: 1 });
        await wait();
        eq('navigates to the order through BreezeRoutes', r.location.href, r.win.BreezeRoutes.to('orders', { order: '103' }));
        eq('server count wins after the reply', r.badge.textContent, '2');
    }

    {
        const r = setup();
        r.login({ uid: 'u1' });
        await wait();
        r.open();
        await wait();
        r.state.handler = c => c.method === 'POST' ? failure(0, 'SUPPORT_REQUEST_FAILED') : c.url === '/api/notifications/unread' ? Promise.resolve({ notifications: 2, support: 1 }) : undefined;
        const row = r.rows()[0];
        click(row);
        await wait();
        eq('a failed mark-read still navigates', r.location.href, r.win.BreezeRoutes.to('orders', { order: '103' }));
        eq('failed mark-read puts the count back', r.badge.textContent, '3');
        check('failed mark-read puts the row back to unread', r.rows()[0].classList.contains('is-unread'));
    }

    {
        const r = setup();
        r.login({ uid: 'u1' });
        await wait();
        r.open();
        await wait();
        r.state.handler = c => c.method === 'POST' ? new Promise(() => {}) : undefined;
        click(r.rows()[0]);
        await wait(900);
        eq('a reply that never comes cannot trap the customer', r.location.href, r.win.BreezeRoutes.to('orders', { order: '103' }));
    }

    {
        const r = setup();
        r.login({ uid: 'u1' });
        await wait();
        r.open();
        await wait();
        const event = click(r.rows()[0], { ctrlKey: true });
        await wait();
        check('ctrl-click lets the browser open a new tab and still marks read', !event.prevented && r.location.href === '' &&
            r.calls().filter(c => c.method === 'POST').length === 1 && r.badge.textContent === '2');
        click(r.rows()[1], { metaKey: true });
        eq('modifier click on an already-read row sends nothing', r.calls().filter(c => c.method === 'POST').length, 1);
    }

    {
        const r = setup();
        r.login({ uid: 'u1' });
        await wait();
        r.open();
        await wait();
        r.rows()[0].fire('auxclick', { button: 1 });
        r.rows()[0].fire('auxclick', { button: 1 });
        r.rows()[1].fire('auxclick', { button: 0 });
        await wait();
        eq('middle click marks read once and never navigates', [r.calls().filter(c => c.method === 'POST').length, r.location.href], [1, '']);
    }

    {
        const r = setup();
        r.state.list = page([order(3, 'confirmed', { read: true }), order(2, 'shipping', { read: true })], null, 0);
        r.state.unread = { notifications: 0, support: 0 };
        r.login({ uid: 'u1' });
        await wait();
        r.open();
        await wait();
        check('read-all is disabled when nothing is unread', r.panel.querySelector('.notif-readall').disabled);
        r.panel.querySelector('.notif-readall').fire('click');
        eq('and sends nothing', r.calls('/api/notifications/read-all').length, 0);
    }

    {
        const r = setup();
        r.login({ uid: 'u1' });
        await wait();
        r.open();
        await wait();
        const button = r.panel.querySelector('.notif-readall');
        check('read-all is enabled with unread items', !button.disabled);
        const post = defer();
        r.state.handler = c => c.url === '/api/notifications/read-all' ? post.promise : undefined;
        button.fire('click');
        eq('read-all posts once', r.calls('/api/notifications/read-all').map(c => c.options.body), [{}]);
        check('rows and count update immediately', r.rows().every(x => !x.classList.contains('is-unread')) && r.badge.textContent === '1' && button.disabled);
        post.resolve({ updated: 1, unread: 0 });
        await wait();
        eq('server count wins', r.win.BreezeNotifications.counts().notifications, 0);

        const f = setup();
        f.login({ uid: 'u1' });
        await wait();
        f.open();
        await wait();
        f.state.handler = c => c.url === '/api/notifications/read-all' ? failure(0) : undefined;
        f.panel.querySelector('.notif-readall').fire('click');
        await wait();
        check('failed read-all restores unread rows and count', f.rows()[0].classList.contains('is-unread') && f.badge.textContent === '3');
    }

    {
        const r = setup();
        r.login({ uid: 'u1' });
        await wait();
        r.open();
        await wait();
        const support = r.panel.querySelector('.notif-support');
        check('support row shows because support messages are unread', !support.hidden);
        eq('support row text', support.textContent, 'Tin nhắn CSKH chưa đọc (1)');
        check('support row is first in the body', r.panel.querySelector('.notif-body').children[0] === support);
        support.fire('click');
        check('support row closes the panel and opens the chat', r.panel.hidden && r.support.opened === 1);
        r.active()[0].handlers.onChange({ notifications: 2, support: 0 }, 'change');
        check('support row disappears at zero', support.hidden);
    }

    {
        const r = setup();
        r.login({ uid: 'u1' });
        await wait();
        r.open();
        await wait();
        const firstRow = r.rows()[0];
        const lists = r.calls('/api/notifications?').length;
        r.active()[0].handlers.onChange({ notifications: 2, support: 1 }, 'change');
        r.active()[0].handlers.onChange({ notifications: 2, support: 2 }, 'change');
        r.active()[0].handlers.onChange({ notifications: 3, support: 2 }, 'change');
        check('reload is not silent about nothing: it waits for the burst to settle', r.calls('/api/notifications?').length === lists);
        await wait(200);
        eq('a burst of changes reloads page one once', r.calls('/api/notifications?').length, lists + 1);
        check('reload shows no loading flicker', r.status().hidden && r.panel.getAttribute('aria-busy') === 'false');
        check('unchanged rows are not rebuilt', r.rows()[0] === firstRow);
        r.state.list = page([order(4, 'processing'), order(3, 'confirmed'), order(2, 'shipping', { read: true })]);
        r.active()[0].handlers.onChange({ notifications: 4, support: 2 }, 'change');
        await wait(200);
        eq('a new notification appears on top', r.rows().map(x => x.getAttribute('data-id')), ['4', '3', '2']);
        r.bell.fire('click');
        const closed = r.calls('/api/notifications?').length;
        r.active()[0].handlers.onChange({ notifications: 5, support: 2 }, 'change');
        await wait(200);
        eq('no reload while the panel is closed', r.calls('/api/notifications?').length, closed);
    }

    {
        const r = setup();
        r.login({ uid: 'u1' });
        await wait();
        r.open();
        await wait();
        const second = r.panel.querySelector('.notif-body');
        second.scrollTop = 120;
        r.state.list = page([order(4, 'processing'), order(3, 'confirmed'), order(2, 'shipping', { read: true })]);
        r.active()[0].handlers.onChange({ notifications: 3, support: 1 }, 'change');
        await wait(200);
        eq('reload keeps the scroll position', second.scrollTop, 120);
        const keyboard = r.rows()[1];
        r.doc.activeElement = keyboard;
        r.state.list = page([order(5, 'confirmed'), order(4, 'processing'), order(3, 'confirmed'), order(2, 'shipping', { read: true })]);
        r.active()[0].handlers.onChange({ notifications: 4, support: 1 }, 'change');
        await wait(200);
        const refocused = r.rows().filter(x => x.getAttribute('data-id') === keyboard.getAttribute('data-id'))[0];
        check('reload gives keyboard focus back to the same notification', refocused !== keyboard && refocused._focused === true);
    }

    {
        const r = setup();
        r.login({ uid: 'u1' });
        await wait();
        r.open();
        r.bell.fire('click');
        check('bell toggles closed', r.panel.hidden && r.bell.getAttribute('aria-expanded') === 'false');
        r.open();
        r.bell._focused = false;
        r.doc.fire('keydown', { key: 'Escape' });
        check('Escape closes and returns focus to the bell', r.panel.hidden && r.bell._focused === true);
        r.open();
        r.doc.fire('click', { target: r.panel.querySelector('.notif-title') });
        check('click inside keeps it open', !r.panel.hidden);
        r.doc.fire('click', { target: r.bell });
        check('document handler ignores the bell itself', !r.panel.hidden);
        r.doc.fire('click', { target: r.doc.querySelector('.account-icon-btn') });
        check('click on the account icon closes it so only one popup stays open', r.panel.hidden);
        r.doc.fire('keydown', { key: 'Escape' });
        check('Escape does nothing when closed', r.panel.hidden);
        check('listeners are released after closing', r.windowListeners.scroll === undefined && r.windowListeners.resize === undefined);
    }

    {
        const r = setup();
        r.login({ uid: 'u1' });
        await wait();
        r.open();
        await wait();
        eq('panel is placed below the bell and inside the viewport', [r.panel.style.top, r.panel.style.left], ['68px', '620px']);
        r.bell.fire('click');
        r.bell.getBoundingClientRect = () => ({ left: 300, right: 340, top: 20, bottom: 60 });
        r.win.innerWidth = 360;
        r.open();
        eq('panel never leaves the left edge on narrow screens', r.panel.style.left, '8px');
    }

    {
        const r = setup();
        r.login({ uid: 'u1' });
        await wait();
        r.open();
        await wait();
        r.state.handler = c => c.url === '/api/notifications/3/read' ? failure(404) : c.url === '/api/notifications/unread' ? Promise.resolve({ notifications: 1, support: 1 }) : undefined;
        click(r.rows()[0]);
        await wait();
        check('a notification deleted meanwhile disappears instead of coming back unread', r.rows().every(x => x.getAttribute('data-id') !== '3') && r.badge.textContent === '2');
    }

    {
        const r = setup();
        r.login({ uid: 'u1' });
        await wait();
        r.state.handler = c => c.url === '/api/notifications?limit=20' ? failure(403) : undefined;
        r.open();
        await wait();
        check('losing the customer role mid-session hides the bell for good', r.bell.hidden && r.panel.hidden && r.active().length === 0);
    }

    {
        const voucher = (id, data, extra) => Object.assign({ id: String(id), type: 'voucher_new', refId: '12', data, read: false, createdAt: ago(5 * 60 * 1000) }, extra || {});
        const texts = r => r.rows().map(x => x.querySelector('.notif-text').textContent);
        const openWith = async (items, unread) => {
            const r = setup();
            r.state.unread = { notifications: unread, support: 0 };
            r.state.list = page(items, null, unread);
            r.login({ uid: 'u1' });
            await wait();
            r.open();
            await wait();
            return r;
        };
        {
            const r = await openWith([
                voucher(9, { code: 'SALE50', percentOff: 20, maxDiscount: 100000 }),
                voucher(8, { code: 'TET2027', percentOff: 5, maxDiscount: null }, { read: true }),
                order(7, 'confirmed')
            ], 2);
            eq('mã giảm giá mới hiện đúng nội dung tiếng Việt, giữ thứ tự mới nhất trước', texts(r), [
                'Mã giảm giá mới SALE50: giảm 20%, tối đa 100.000₫', 'Mã giảm giá mới TET2027: giảm 5%', 'Đơn hàng #BR7 đã được xác nhận']);
            eq('chuông đếm cả thông báo mã giảm giá chưa đọc', r.badge.textContent, '2');
            eq('chưa đọc / đã đọc đánh dấu như các loại khác', r.rows().map(x => x.classList.contains('is-unread')), [true, false, true]);
            eq('biểu tượng riêng cho mã giảm giá', r.rows().map(x => x.querySelector('.notif-icon').querySelector('i').className), ['fa fa-ticket', 'fa fa-ticket', 'fa fa-shopping-bag']);
            eq('thông báo mã giảm giá dẫn tới giỏ hàng', r.rows().map(x => x.getAttribute('href')), [r.win.BreezeRoutes.to('cart'), r.win.BreezeRoutes.to('cart'), r.win.BreezeRoutes.to('orders', { order: '107' })]);
            I18N.current = 'en';
            r.doc.fire('langchange');
            eq('mã giảm giá mới hiện đúng nội dung tiếng Anh', texts(r).slice(0, 2), ['New discount code SALE50: 20% off, up to 100.000₫', 'New discount code TET2027: 5% off']);
            I18N.current = 'vi';
            r.doc.fire('langchange');
            const post = defer();
            r.state.handler = c => c.method === 'POST' ? post.promise : undefined;
            const event = click(r.rows()[0]);
            check('bấm vào thì chặn điều hướng mặc định và chờ đánh dấu đã đọc', event.prevented && r.location.href === '' && r.panel.hidden);
            eq('đánh dấu đã đọc đúng thông báo', r.calls().filter(c => c.method === 'POST').map(c => [c.url, c.options.body]), [['/api/notifications/9/read', {}]]);
            eq('số chưa đọc giảm ngay', r.badge.textContent, '1');
            post.resolve({ id: '9', unread: 1 });
            await wait();
            eq('sau đó sang trang giỏ hàng', r.location.href, r.win.BreezeRoutes.to('cart'));
        }
        {
            const hostile = '<img src=x onerror=alert(1)>';
            const r = await openWith([
                voucher(9, { code: hostile, percentOff: 20, maxDiscount: null }), voucher(8, {}), voucher(7, { code: 'A1B', percentOff: 'x' }), voucher(6, null),
                Object.assign(order(5, 'confirmed'), { type: 'review_new' })
            ], 5);
            const generic = 'Cửa hàng vừa có mã giảm giá mới';
            eq('dữ liệu thiếu hoặc sai hiện câu chung; loại không dành cho khách bị bỏ qua', texts(r), ['Mã giảm giá mới ' + hostile + ': giảm 20%', generic, generic, generic]);
            check('mã từ server không bao giờ thành thẻ HTML', r.panel.querySelector('img') === null);
        }
        {
            const r = await openWith([voucher(9, { code: 'SALE50', percentOff: 20, maxDiscount: null })], 1);
            r.state.handler = c => c.method === 'POST' ? Promise.resolve({ updated: 1, unread: 0 }) : undefined;
            r.panel.querySelector('.notif-readall').fire('click');
            await wait();
            check('đánh dấu tất cả đã đọc áp dụng cho mã giảm giá', r.badge.hidden && !r.rows()[0].classList.contains('is-unread'));
        }
        ['notif.voucher.percent', 'notif.voucher.percentMax', 'notif.voucher.generic'].forEach(k =>
            check('đủ vi và en, hai bản khác nhau: ' + k, !!I18N.UI.vi[k] && !!I18N.UI.en[k] && I18N.UI.vi[k] !== I18N.UI.en[k]));
    }

    {
        const stock = (id, refId, data, product, extra) => Object.assign({ id: String(id), type: 'back_in_stock', refId, data, read: false,
            createdAt: ago(5 * 60 * 1000), product }, extra || {});
        const texts = r => r.rows().map(x => x.querySelector('.notif-text').textContent);
        const openWith = async items => {
            const r = setup();
            r.state.unread = { notifications: items.length, support: 0 };
            r.state.list = page(items, null, items.length);
            r.login({ uid: 'u1' });
            await wait();
            r.open();
            await wait();
            return r;
        };
        {
            const r = await openWith([
                stock(9, '41', { productId: 12, size: 'M', color: 'Đen' }, { name: 'Áo X', nameEn: 'Shirt X' }),
                stock(8, '42', { productId: 12, size: 'L', color: null }, { name: 'Áo X', nameEn: 'Shirt X' }, { read: true }),
                stock(7, '43', { productId: 13, size: null, color: 'Trắng' }, { name: 'Túi Y', nameEn: '' }),
                stock(6, '44', { productId: 14, size: null, color: null }, { name: 'Ví Z', nameEn: 'Wallet Z' }),
                order(5, 'confirmed')
            ]);
            eq('có hàng trở lại: chỉ ghép phần có giá trị, tiếng Việt', texts(r).slice(0, 4), [
                'Áo X, size M, màu Đen đã có hàng trở lại', 'Áo X, size L đã có hàng trở lại',
                'Túi Y, màu Trắng đã có hàng trở lại', 'Ví Z đã có hàng trở lại']);
            eq('biểu tượng trái tim cho thông báo có hàng', r.rows().map(x => x.querySelector('.notif-icon').querySelector('i').className),
                ['fa fa-heart', 'fa fa-heart', 'fa fa-heart', 'fa fa-heart', 'fa fa-shopping-bag']);
            eq('mở đúng sản phẩm và biến thể', r.rows().map(x => x.getAttribute('href')).slice(0, 4), [
                'product.html?id=12&variant=41', 'product.html?id=12&variant=42', 'product.html?id=13&variant=43', 'product.html?id=14&variant=44']);
            eq('đường dẫn dựng qua BreezeRoutes', r.rows()[0].getAttribute('href'), r.win.BreezeRoutes.to('product', { id: 12, variant: '41' }));
            eq('chưa đọc / đã đọc như các loại khác', r.rows().map(x => x.classList.contains('is-unread')).slice(0, 2), [true, false]);
            eq('loại cũ không đổi', [texts(r)[4], r.rows()[4].getAttribute('href')], ['Đơn hàng #BR5 đã được xác nhận', r.win.BreezeRoutes.to('orders', { order: '105' })]);
            I18N.current = 'en';
            r.doc.fire('langchange');
            eq('có hàng trở lại: tiếng Anh, tên tiếng Anh, thiếu tên tiếng Anh thì dùng tên tiếng Việt', texts(r).slice(0, 4), [
                'Shirt X, size M, color Đen is back in stock', 'Shirt X, size L is back in stock',
                'Túi Y, color Trắng is back in stock', 'Wallet Z is back in stock']);
            I18N.current = 'vi';
            r.doc.fire('langchange');
            const post = defer();
            r.state.handler = c => c.method === 'POST' ? post.promise : undefined;
            const event = click(r.rows()[0]);
            check('bấm thông báo có hàng: chặn điều hướng, chờ đánh dấu đã đọc', event.prevented && r.location.href === '');
            eq('đánh dấu đã đọc đúng thông báo có hàng', r.calls().filter(c => c.method === 'POST').map(c => c.url), ['/api/notifications/9/read']);
            post.resolve({ id: '9', unread: 2 });
            await wait();
            eq('sau đó sang trang sản phẩm đúng biến thể', r.location.href, 'product.html?id=12&variant=41');
        }
        {
            const r = await openWith([stock(9, '5', { productId: 0, size: 'S', color: 'Xanh' }, { name: 'Mũ', nameEn: 'Hat' })]);
            eq('productId = 0 vẫn mở đúng sản phẩm', r.rows()[0].getAttribute('href'), 'product.html?id=0&variant=5');
            eq('productId = 0 vẫn hiện tên', texts(r), ['Mũ, size S, màu Xanh đã có hàng trở lại']);
            const event = click(r.rows()[0]);
            await wait();
            check('productId = 0 điều hướng đúng sau khi đánh dấu đã đọc', event.prevented && r.location.href === 'product.html?id=0&variant=5');
        }
        {
            const hostile = '<img src=x onerror=alert(1)>';
            const r = await openWith([
                stock(9, '41', { productId: 12, size: 'M', color: 'Đen' }, null),
                stock(8, '42', { productId: 12, size: 'M', color: 'Đen' }, { name: '  ', nameEn: '' }),
                stock(7, '43', { productId: 12, size: hostile, color: hostile }, { name: hostile, nameEn: hostile }),
                stock(6, 'x', { productId: 12, size: 'M', color: null }, { name: 'Áo X', nameEn: 'Shirt X' }),
                stock(5, '45', { productId: 'abc', size: 'M', color: null }, { name: 'Áo X', nameEn: 'Shirt X' }),
                stock(4, '46', null, { name: 'Áo X', nameEn: 'Shirt X' })
            ]);
            const generic = 'Sản phẩm bạn yêu thích đã có hàng trở lại';
            eq('thiếu tên sản phẩm -> câu chung', texts(r).slice(0, 2), [generic, generic]);
            eq('tên có thẻ HTML chỉ là chữ', texts(r)[2], hostile + ', size ' + hostile + ', màu ' + hostile + ' đã có hàng trở lại');
            check('dữ liệu từ server không bao giờ thành thẻ HTML', r.panel.querySelector('img') === null);
            eq('mã biến thể sai -> mở sản phẩm không kèm biến thể', r.rows()[3].getAttribute('href'), 'product.html?id=12');
            eq('mã sản phẩm sai hoặc thiếu -> mở trang yêu thích', [r.rows()[4].getAttribute('href'), r.rows()[5].getAttribute('href')],
                [r.win.BreezeRoutes.to('favourites'), r.win.BreezeRoutes.to('favourites')]);
            I18N.current = 'en';
            r.doc.fire('langchange');
            eq('thiếu tên sản phẩm -> câu chung tiếng Anh', texts(r)[0], 'A product in your favorites is back in stock');
            I18N.current = 'vi';
            r.doc.fire('langchange');
        }
        ['notif.stock.back', 'notif.stock.size', 'notif.stock.color', 'notif.stock.generic'].forEach(k =>
            check('đủ vi và en: ' + k, typeof I18N.UI.vi[k] === 'string' && !!I18N.UI.vi[k] && typeof I18N.UI.en[k] === 'string' && !!I18N.UI.en[k]));
        check('câu có hàng trở lại có chỗ cho tên', /\{item\}/.test(I18N.UI.vi['notif.stock.back']) && /\{item\}/.test(I18N.UI.en['notif.stock.back']));
    }

    {
        const reply = (id, refId, data, product, extra) => Object.assign({ id: String(id), type: 'review_reply', refId, data, read: false,
            createdAt: ago(5 * 60 * 1000), product }, extra || {});
        const texts = r => r.rows().map(x => x.querySelector('.notif-text').textContent);
        const hrefs = r => r.rows().map(x => x.getAttribute('href'));
        const openWith = async items => {
            const r = setup();
            r.state.unread = { notifications: items.length, support: 0 };
            r.state.list = page(items, null, items.length);
            r.login({ uid: 'u1' });
            await wait();
            r.open();
            await wait();
            return r;
        };
        {
            const r = await openWith([
                reply(9, '91', { productId: 12, replyId: 1 }, { name: 'Áo X', nameEn: 'Shirt X' }),
                reply(8, '92', { productId: 0, replyId: 2 }, { name: 'Túi Y', nameEn: '' }, { read: true }),
                reply(7, '93', { productId: 13, replyId: 3 }, null),
                reply(6, '94', { productId: 13, replyId: 4 }, { name: '  ', nameEn: '' }),
                order(5, 'confirmed')
            ]);
            const generic = 'Đánh giá của bạn có phản hồi từ nhân viên';
            eq('phản hồi đánh giá: câu tiếng Việt, thiếu tên thì dùng câu chung', texts(r).slice(0, 4), [
                'Đánh giá của bạn về Áo X có phản hồi từ nhân viên', 'Đánh giá của bạn về Túi Y có phản hồi từ nhân viên', generic, generic]);
            eq('phản hồi đánh giá: biểu tượng comment', r.rows().map(x => x.querySelector('.notif-icon').querySelector('i').className),
                ['fa fa-comment', 'fa fa-comment', 'fa fa-comment', 'fa fa-comment', 'fa fa-shopping-bag']);
            eq('phản hồi đánh giá: mở trang sản phẩm, không kèm biến thể, productId = 0 hợp lệ', hrefs(r).slice(0, 4),
                ['product.html?id=12', 'product.html?id=0', 'product.html?id=13', 'product.html?id=13']);
            eq('phản hồi đánh giá: chưa đọc / đã đọc như các loại khác', r.rows().map(x => x.classList.contains('is-unread')).slice(0, 2), [true, false]);
            eq('phản hồi đánh giá: loại cũ không đổi', [texts(r)[4], hrefs(r)[4]], ['Đơn hàng #BR5 đã được xác nhận', r.win.BreezeRoutes.to('orders', { order: '105' })]);
            I18N.current = 'en';
            r.doc.fire('langchange');
            eq('phản hồi đánh giá: câu tiếng Anh, thiếu tên tiếng Anh thì dùng tên tiếng Việt', texts(r).slice(0, 3), [
                'Your review of Shirt X has a reply from our staff', 'Your review of Túi Y has a reply from our staff', 'Your review has a reply from our staff']);
            I18N.current = 'vi';
            r.doc.fire('langchange');
            const post = defer();
            r.state.handler = c => c.method === 'POST' ? post.promise : undefined;
            const event = click(r.rows()[0]);
            check('bấm phản hồi đánh giá: chặn điều hướng, chờ đánh dấu đã đọc', event.prevented && r.location.href === '');
            eq('đánh dấu đã đọc đúng thông báo phản hồi', r.calls().filter(c => c.method === 'POST').map(c => c.url), ['/api/notifications/9/read']);
            post.resolve({ id: '9', unread: 2 });
            await wait();
            eq('sau đó sang trang sản phẩm', r.location.href, 'product.html?id=12');
        }
        {
            const hostile = '<img src=x onerror=alert(1)>', product = { name: 'Áo X', nameEn: 'Shirt X' };
            const bad = [{ productId: 'abc', replyId: 6 }, { productId: '12', replyId: 6 }, { productId: -1, replyId: 6 }, { productId: 1.5, replyId: 6 }, { productId: 2147483648, replyId: 6 }, { replyId: 6 }, {}, null];
            const r = await openWith([reply(20, '91', { productId: 12, replyId: 5 }, { name: hostile, nameEn: hostile })]
                .concat(bad.map((data, i) => reply(19 - i, '92', data, product)), [Object.assign(order(3, 'confirmed'), { type: 'review_other' })]));
            eq('tên có thẻ HTML chỉ hiện là chữ', texts(r)[0], 'Đánh giá của bạn về ' + hostile + ' có phản hồi từ nhân viên');
            check('phản hồi đánh giá: dữ liệu từ server không bao giờ thành thẻ HTML', r.panel.querySelector('img') === null);
            eq('productId sai hoặc thiếu -> mở trang chủ; loại lạ bị bỏ qua', hrefs(r).slice(1), bad.map(() => r.win.BreezeRoutes.to('index')));
        }
        ['notif.reply.new', 'notif.reply.generic'].forEach(k =>
            check('đủ vi và en, hai bản khác nhau: ' + k, !!I18N.UI.vi[k] && !!I18N.UI.en[k] && I18N.UI.vi[k] !== I18N.UI.en[k]));
        check('chuông quản trị không có review_reply', !/review_reply/.test(read('client/js/admin-notifications.js')));
    }

    {
        const source = read('client/js/admin-notifications.js');
        check('chuông quản trị không hiện thông báo có hàng', !/back_in_stock/.test(source) && /ITEM_VIEW = \{ review_new: 'reviews' \}/.test(source));
    }

    {
        const source = read('client/js/notifications.js');
        check('script never builds markup from data or opens its own transport', !/innerHTML|insertAdjacentHTML|EventSource|XMLHttpRequest|\bfetch\(|localStorage|sessionStorage|eval\(|new Function/.test(source));
        check('script never spells a page file name', !/\.html/.test(source));
        check('script has no inline handler attributes', !/\bon(click|error|load|submit)\s*=/.test(source));
        check('script exposes a single global', (source.match(/window\.[A-Za-z]+\s*=/g) || []).length === 1);
        const head = read('server/views/partials/head.ejs'), scripts = read('server/views/partials/scripts.ejs');
        eq('both head variants load the stylesheet after customer support', (head.match(/href="css\/customer-support.css">\s*\n\s*<link rel="stylesheet" href="css\/notifications.css">/g) || []).length, 2);
        check('script loads right after customer-support.js and before page scripts', scripts.indexOf('js/notifications.js') === scripts.indexOf('js/customer-support.js') + 'js/customer-support.js"></script>\n    <script src="'.length &&
            scripts.indexOf('js/notifications.js') < scripts.indexOf('pageJs.forEach'));
        const bells = header.match(/<button type="button" class="notif-bell"/g) || [];
        eq('both header variants carry the bell', bells.length, 2);
        const policy = header.slice(header.indexOf("headerVariant === 'policy'"), header.indexOf("headerVariant === 'home'"));
        const home = header.slice(header.indexOf("headerVariant === 'home'"));
        check('bell comes right before the account icon in both variants', [policy, home].every(part =>
            /<\/button>\s*\n\s*<a href="<%= R\.href\('login'\) %>"[^>]*aria-label="Tài khoản"/.test(part) && (part.match(/class="notif-bell"/g) || []).length === 1));
        check('bell is not a link, not the account label and not the cart badge', !/<a[^>]*notif-bell/.test(header) && !/notif-bell[^>]*cart-badge/.test(header) &&
            !/notif-bell[^>]*aria-label="Tài khoản"/.test(header));
        check('bell starts hidden', /class="notif-bell" hidden /.test(header));
        const keys = Object.keys(I18N.UI.vi).filter(k => k.startsWith('notif.'));
        check('every notification key exists in both languages', keys.length > 25 && keys.every(k => I18N.UI.en[k] !== undefined) &&
            Object.keys(I18N.UI.en).filter(k => k.startsWith('notif.')).length === keys.length);
    }
})();
