(function () {
    'use strict';

    var PAGE_SIZE = 20;
    var RELOAD_DELAY = 100;
    var BASE = '/api/admin/notifications';
    var GATE = 'review:moderate|support:reply';
    var SUPPORT_PERMISSION = 'support:reply';
    var SUPPORT_VIEW = 'feedback';
    var ITEM_VIEW = { review_new: 'reviews' };

    var ui = null, host = null, uid = null;
    var epoch = 0, forbidden = false, shown = false, stream = null;
    var counts = { notifications: 0, support: null };
    var isOpen = false, listSeq = 0, reloadTimer = null, reloading = false, reloadAgain = false;
    var model = emptyModel();

    function emptyModel() {
        return { items: [], nextBefore: null, status: 'idle', moreLoading: false, moreFailed: false };
    }
    function tr(key, params) {
        return window.__i18n && window.__i18n.t ? window.__i18n.t(key, params) : key;
    }
    function language() {
        return window.__i18n && window.__i18n.current === 'en' ? 'en' : 'vi';
    }
    function node(tag, className, parent) {
        var el = document.createElement(tag);
        if (className) el.className = className;
        if (parent) parent.appendChild(el);
        return el;
    }
    function icon(parent, name) {
        var el = node('i', 'fa fa-' + name, parent);
        el.setAttribute('aria-hidden', 'true');
        return el;
    }
    function count(value) {
        var n = Number(value);
        return Number.isFinite(n) && n > 0 ? Math.floor(n) : 0;
    }
    function supportCount(value) {
        return value === null || value === undefined ? null : count(value);
    }
    function newer(a, b) {
        return a.length !== b.length ? a.length > b.length : a > b;
    }
    function authLost(e) {
        return !!e && (e.status === 401 || e.status === 403);
    }
    function currentUid() {
        var user = window.AuthHelper && window.AuthHelper.getUser ? window.AuthHelper.getUser() : null;
        return user && user.uid ? user.uid : null;
    }
    function supportAllowed() {
        return !!host && host.can(SUPPORT_PERMISSION);
    }

    function ensureUi() {
        if (ui) return ui;
        var bell = document.querySelector('.adm-bell');
        var api = window.BreezeSupportAPI;
        if (!bell || !api || typeof api.request !== 'function' || typeof api.watch !== 'function') return null;
        var badge = bell.querySelector('.adm-notif-badge');
        var badgeText = bell.querySelector('.adm-notif-sr');
        if (!badge || !badgeText) return null;

        var panel = node('div', 'adm-notif-panel', document.body);
        panel.id = 'adm-notif-panel';
        panel.hidden = true;
        panel.setAttribute('role', 'region');
        panel.setAttribute('tabindex', '-1');
        var head = node('div', 'adm-notif-head', panel);
        var title = node('h2', 'adm-notif-title', head);
        var readAll = node('button', 'adm-notif-readall', head);
        readAll.type = 'button';
        var body = node('div', 'adm-notif-body', panel);
        var supportRow = node('button', 'adm-notif-support', body);
        supportRow.type = 'button';
        supportRow.hidden = true;
        icon(supportRow, 'comments-o');
        var supportLabel = node('span', 'adm-notif-support-label', supportRow);
        var list = node('ul', 'adm-notif-list', body);
        var statusLine = node('p', 'adm-notif-status', body);
        statusLine.setAttribute('role', 'status');
        statusLine.hidden = true;
        var retry = node('button', 'adm-notif-retry', body);
        retry.type = 'button';
        retry.hidden = true;
        var more = node('button', 'adm-notif-more', body);
        more.type = 'button';
        more.hidden = true;

        ui = {
            api: api, bell: bell, badge: badge, badgeText: badgeText, panel: panel, title: title, readAll: readAll,
            body: body, supportRow: supportRow, supportLabel: supportLabel, list: list, statusLine: statusLine,
            retry: retry, more: more
        };

        bell.addEventListener('click', function () {
            if (isOpen) closePanel(true); else openPanel();
        });
        readAll.addEventListener('click', markAllRead);
        retry.addEventListener('click', function () { loadFirst(false); });
        more.addEventListener('click', loadMore);
        supportRow.addEventListener('click', function () { openView(SUPPORT_VIEW); });
        document.addEventListener('visibilitychange', function () {
            if (document.hidden) closeStream(); else sync();
        });
        document.addEventListener('langchange', function () {
            renderBadge();
            renderPanel();
        });
        window.addEventListener('online', function () {
            if (host && !forbidden && !stream) sync();
        });
        window.addEventListener('pageshow', function (e) {
            if (e && e.persisted) { closeStream(); sync(); }
        });
        if (window.AuthHelper && typeof window.AuthHelper.onChange === 'function') {
            window.AuthHelper.onChange(function (user) {
                if (host && (!user || user.uid !== uid)) reset();
            });
        }
        return ui;
    }

    function renderBadge() {
        if (!ui) return;
        var n = counts.notifications + (counts.support === null ? 0 : counts.support);
        ui.badge.hidden = n === 0;
        ui.badge.textContent = n > 99 ? '99+' : n ? String(n) : '';
        ui.badgeText.textContent = n ? tr('admNotif.unreadCount', { n: n }) : '';
    }
    function setCounts(notifications, support) {
        var next = { notifications: count(notifications), support: supportCount(support) };
        if (next.notifications === counts.notifications && next.support === counts.support) return;
        counts = next;
        renderBadge();
        renderChrome();
    }
    function validCounts(data) {
        return !!data && typeof data === 'object' && typeof data.notifications === 'number' &&
            (data.support === null || typeof data.support === 'number');
    }
    function setShown(value) {
        shown = value;
        if (!ui) return;
        ui.bell.hidden = !value;
        ui.bell.setAttribute('aria-expanded', 'false');
    }

    function relative(value) {
        var time = new Date(value).getTime();
        if (!Number.isFinite(time)) return '';
        var seconds = Math.floor((Date.now() - time) / 1000);
        if (seconds < 60) return tr('admNotif.justNow');
        var minutes = Math.floor(seconds / 60);
        if (minutes < 60) return tr('admNotif.minAgo', { n: minutes });
        var hours = Math.floor(minutes / 60);
        if (hours < 24) return tr('admNotif.hourAgo', { n: hours });
        return tr('admNotif.dayAgo', { n: Math.floor(hours / 24) });
    }
    function absolute(value) {
        var date = new Date(value);
        if (!Number.isFinite(date.getTime())) return '';
        return date.toLocaleString(language() === 'en' ? 'en-GB' : 'vi-VN');
    }
    function productName(product) {
        var vi = typeof product.name === 'string' ? product.name.trim() : '';
        var en = typeof product.nameEn === 'string' ? product.nameEn.trim() : '';
        return language() === 'en' ? en || vi : vi || en;
    }
    function describe(item) {
        var data = item.data && typeof item.data === 'object' ? item.data : {};
        var rating = Number(data.rating);
        var rated = Number.isInteger(rating) && rating >= 1 && rating <= 5;
        var name = item.product && typeof item.product === 'object' ? productName(item.product) : '';
        if (rated && name) return tr('admNotif.review', { rating: rating, name: name });
        if (rated) return tr('admNotif.reviewNoProduct', { rating: rating });
        return tr('admNotif.reviewGeneric');
    }
    function validItem(item) {
        return !!item && typeof item.id === 'string' && /^[1-9]\d*$/.test(item.id) && typeof item.type === 'string' &&
            typeof item.refId === 'string' && typeof item.read === 'boolean';
    }
    function validPage(data) {
        return !!data && Array.isArray(data.items) && data.items.every(validItem) &&
            (data.nextBefore === null || typeof data.nextBefore === 'string');
    }
    function findItem(id) {
        for (var i = 0; i < model.items.length; i++) if (model.items[i].id === id) return model.items[i];
        return null;
    }

    function buildRow(item) {
        if (!ITEM_VIEW[item.type]) return null;
        var row = node('li', 'adm-notif-row');
        var button = node('button', 'adm-notif-item' + (item.read ? '' : ' is-unread'), row);
        button.type = 'button';
        button.setAttribute('data-id', item.id);
        icon(node('span', 'adm-notif-icon', button), 'star');
        var main = node('span', 'adm-notif-main', button);
        node('span', 'adm-notif-sr', main).textContent = item.read ? '' : tr('admNotif.unreadItem') + '. ';
        node('span', 'adm-notif-text', main).textContent = describe(item);
        var time = node('time', 'adm-notif-time', main);
        time.textContent = relative(item.createdAt);
        time.setAttribute('title', absolute(item.createdAt));
        if (typeof item.createdAt === 'string') time.setAttribute('datetime', item.createdAt);
        node('span', 'adm-notif-dot', button).setAttribute('aria-hidden', 'true');
        button.addEventListener('click', function () { onRowClick(item.id); });
        return row;
    }
    function paintRead(id, read) {
        var button = ui.list.querySelector('[data-id="' + id + '"]');
        if (!button) return;
        button.classList.toggle('is-unread', !read);
        var hint = button.querySelector('.adm-notif-sr');
        if (hint) hint.textContent = read ? '' : tr('admNotif.unreadItem') + '. ';
    }
    function renderList() {
        if (!ui) return;
        var scroll = ui.body.scrollTop, active = document.activeElement;
        var focused = active && ui.list.contains(active) && active.getAttribute ? active.getAttribute('data-id') : null;
        ui.list.replaceChildren.apply(ui.list, model.items.map(buildRow).filter(Boolean));
        ui.body.scrollTop = scroll;
        var again = focused ? ui.list.querySelector('[data-id="' + focused + '"]') : null;
        if (again) again.focus();
    }
    function renderChrome() {
        if (!ui) return;
        ui.title.textContent = tr('admNotif.title');
        ui.panel.setAttribute('aria-label', tr('admNotif.panelAria'));
        ui.readAll.textContent = tr('admNotif.readAll');
        ui.readAll.disabled = counts.notifications === 0;
        ui.retry.textContent = tr('admNotif.retry');
        ui.more.textContent = tr('admNotif.more');
        var support = counts.support === null ? 0 : counts.support;
        ui.supportRow.hidden = !(support > 0 && supportAllowed());
        ui.supportLabel.textContent = tr('admNotif.supportUnread', { n: support });
        var key = model.status === 'loading' ? 'admNotif.loading' :
            model.status === 'error' || model.moreFailed ? 'admNotif.error' :
            model.status === 'ready' && !model.items.length ? 'admNotif.empty' : '';
        ui.statusLine.hidden = !key;
        ui.statusLine.textContent = key ? tr(key) : '';
        ui.retry.hidden = model.status !== 'error';
        ui.more.hidden = model.status !== 'ready' || !model.nextBefore;
        ui.more.disabled = model.moreLoading;
        ui.panel.setAttribute('aria-busy', String(model.status === 'loading' || model.moreLoading));
    }
    function renderPanel() {
        renderChrome();
        renderList();
    }

    function place() {
        var rect = ui.bell.getBoundingClientRect();
        var width = ui.panel.offsetWidth || 380;
        var viewport = document.documentElement.clientWidth || window.innerWidth || 0;
        var left = Math.max(8, Math.min(rect.right - width, viewport - width - 8));
        var bar = ui.bell.closest ? ui.bell.closest('.adm-topbar') : null;
        var below = Math.max(rect.bottom, bar ? bar.getBoundingClientRect().bottom : 0);
        ui.panel.style.top = Math.round(below + 6) + 'px';
        ui.panel.style.left = Math.round(left) + 'px';
        ui.panel.style.maxHeight = Math.max(160, (window.innerHeight || 640) - below - 18) + 'px';
    }
    function onViewport(e) {
        if (e && e.target && ui.panel.contains(e.target)) return;
        place();
    }
    function onDocClick(e) {
        if (ui.panel.contains(e.target) || ui.bell.contains(e.target)) return;
        closePanel(false);
    }
    function onFocusIn(e) {
        if (!e || !e.target || ui.panel.contains(e.target) || ui.bell.contains(e.target)) return;
        closePanel(false);
    }
    function onKey(e) {
        if ((e.key !== 'Escape' && e.key !== 'Esc') || e.defaultPrevented) return;
        if (e.preventDefault) e.preventDefault();
        closePanel(true);
    }
    function openPanel() {
        if (isOpen || !shown || !host) return;
        if (typeof host.closeMenus === 'function') host.closeMenus();
        isOpen = true;
        ui.panel.hidden = false;
        ui.bell.setAttribute('aria-expanded', 'true');
        renderPanel();
        place();
        document.addEventListener('click', onDocClick);
        document.addEventListener('focusin', onFocusIn);
        document.addEventListener('keydown', onKey);
        window.addEventListener('scroll', onViewport, true);
        window.addEventListener('resize', onViewport);
        ui.panel.focus();
        loadFirst(model.status === 'ready');
    }
    function closePanel(restoreFocus) {
        if (!isOpen) return;
        isOpen = false;
        ui.panel.hidden = true;
        ui.bell.setAttribute('aria-expanded', 'false');
        document.removeEventListener('click', onDocClick);
        document.removeEventListener('focusin', onFocusIn);
        document.removeEventListener('keydown', onKey);
        window.removeEventListener('scroll', onViewport, true);
        window.removeEventListener('resize', onViewport);
        clearTimeout(reloadTimer);
        reloadTimer = null;
        reloadAgain = false;
        if (restoreFocus) ui.bell.focus();
    }
    function openView(view) {
        var opened = !!host && host.open(view) === true;
        if (opened) closePanel(true);
        return opened;
    }

    function mergePage(page) {
        if (!page.nextBefore) {
            model.items = page.items;
            model.nextBefore = null;
            return;
        }
        var last = page.items.length ? page.items[page.items.length - 1].id : null;
        var older = last ? model.items.filter(function (item) { return newer(last, item.id); }) : [];
        model.items = page.items.concat(older);
        model.nextBefore = older.length ? model.nextBefore : page.nextBefore;
    }
    function signature(items) {
        return items.map(function (item) { return item.id + (item.read ? 'r' : 'u'); }).join(',');
    }
    function loadFirst(silent) {
        var my = epoch, seq = ++listSeq, who = uid;
        if (!silent) {
            model.status = 'loading';
            model.moreFailed = false;
            renderChrome();
        }
        return ui.api.request(BASE + '?limit=' + PAGE_SIZE, {}, who).then(function (data) {
            if (my !== epoch || seq !== listSeq) return;
            if (!validPage(data)) throw new Error('notifications-invalid-page');
            var before = signature(model.items);
            if (model.status === 'ready') mergePage(data); else {
                model.items = data.items;
                model.nextBefore = data.nextBefore;
            }
            model.status = 'ready';
            model.moreFailed = false;
            if (typeof data.unread === 'number') setCounts(data.unread, counts.support);
            renderChrome();
            if (signature(model.items) !== before || !silent) renderList();
        }).catch(function (e) {
            if (my !== epoch || seq !== listSeq) return;
            if (authLost(e)) { forbid(); return; }
            if (!silent || model.status !== 'ready') { model.status = 'error'; renderChrome(); }
        });
    }
    function loadMore() {
        if (!model.nextBefore || model.moreLoading) return;
        var my = epoch, who = uid, cursor = model.nextBefore;
        model.moreLoading = true;
        model.moreFailed = false;
        renderChrome();
        ui.api.request(BASE + '?limit=' + PAGE_SIZE + '&before=' + encodeURIComponent(cursor), {}, who).then(function (data) {
            if (my !== epoch) return;
            if (!validPage(data)) throw new Error('notifications-invalid-page');
            var seen = {};
            model.items.forEach(function (item) { seen[item.id] = true; });
            model.items = model.items.concat(data.items.filter(function (item) { return !seen[item.id]; }));
            model.nextBefore = data.nextBefore;
        }).catch(function (e) {
            if (my !== epoch) return;
            if (authLost(e)) { forbid(); return; }
            model.moreFailed = true;
        }).then(function () {
            if (my !== epoch) return;
            model.moreLoading = false;
            renderChrome();
            renderList();
        });
    }
    function scheduleReload() {
        if (!isOpen) return;
        if (reloading) { reloadAgain = true; return; }
        if (reloadTimer) return;
        reloadTimer = setTimeout(function () {
            reloadTimer = null;
            if (!isOpen) return;
            reloading = true;
            loadFirst(true).then(function () {
                reloading = false;
                if (reloadAgain) { reloadAgain = false; scheduleReload(); }
            });
        }, RELOAD_DELAY);
    }

    function markRead(item) {
        if (item.read) return null;
        var my = epoch, who = uid, id = item.id;
        item.read = true;
        setCounts(counts.notifications - 1, counts.support);
        renderChrome();
        paintRead(id, true);
        return ui.api.request(BASE + '/' + encodeURIComponent(id) + '/read', { method: 'POST', body: {} }, who).then(function (data) {
            if (my !== epoch) return;
            if (data && typeof data.unread === 'number') setCounts(data.unread, counts.support);
        }).catch(function (e) {
            if (my !== epoch) return;
            if (authLost(e)) { forbid(); return; }
            var current = findItem(id);
            if (e && e.status === 404) {
                model.items = model.items.filter(function (entry) { return entry.id !== id; });
            } else {
                if (current) current.read = false;
                setCounts(counts.notifications + 1, counts.support);
            }
            renderChrome();
            renderList();
            refreshCounts(my);
        });
    }
    function onRowClick(id) {
        var item = findItem(id);
        if (!item) return;
        markRead(item);
        openView(ITEM_VIEW[item.type]);
    }
    function markAllRead() {
        if (counts.notifications === 0) return;
        var my = epoch, who = uid, previous = counts.notifications;
        var unreadIds = {};
        model.items.forEach(function (item) {
            if (!item.read) { unreadIds[item.id] = true; item.read = true; }
        });
        setCounts(0, counts.support);
        renderChrome();
        renderList();
        ui.api.request(BASE + '/read-all', { method: 'POST', body: {} }, who).then(function (data) {
            if (my !== epoch) return;
            if (data && typeof data.unread === 'number') setCounts(data.unread, counts.support);
        }).catch(function (e) {
            if (my !== epoch) return;
            if (authLost(e)) { forbid(); return; }
            model.items.forEach(function (item) { if (unreadIds[item.id]) item.read = false; });
            setCounts(previous, counts.support);
            renderChrome();
            renderList();
            refreshCounts(my);
        });
    }

    function refreshCounts(my) {
        return ui.api.request(BASE + '/unread', {}, uid).then(function (data) {
            if (my !== epoch) return 'stale';
            if (!validCounts(data)) throw new Error('notifications-invalid-counts');
            setCounts(data.notifications, data.support);
            return 'ok';
        }).catch(function (e) {
            if (my !== epoch) return 'stale';
            if (authLost(e)) { forbid(); return 'forbidden'; }
            return 'error';
        });
    }
    function closeStream() {
        var previous = stream;
        stream = null;
        if (previous) previous.close();
    }
    function openStream() {
        if (stream || document.hidden || !host || !uid || forbidden) return;
        var my = epoch;
        var handle = ui.api.watch(BASE + '/events', uid, {
            onChange: function (data, kind) {
                if (my !== epoch) return;
                if (validCounts(data)) setCounts(data.notifications, data.support);
                if (kind === 'change' && isOpen) scheduleReload();
            },
            onState: function (state) {
                if (state === 'closed' && stream === handle) stream = null;
            },
            onError: function (e) {
                if (my !== epoch) return;
                closeStream();
                if (authLost(e)) forbid();
            }
        });
        stream = handle;
    }
    function sync() {
        if (!host || !uid || forbidden) return;
        var my = epoch;
        refreshCounts(my).then(function (result) {
            if (my !== epoch || result !== 'ok') return;
            openStream();
            if (isOpen) scheduleReload();
        });
    }
    function stop() {
        ++epoch;
        closeStream();
        closePanel(false);
        clearTimeout(reloadTimer);
        reloadTimer = null;
        reloading = false;
        reloadAgain = false;
        listSeq++;
        model = emptyModel();
        counts = { notifications: 0, support: null };
        setShown(false);
        renderBadge();
        renderChrome();
    }
    function forbid() {
        forbidden = true;
        stop();
    }
    function reset() {
        stop();
        host = null;
        uid = null;
        forbidden = false;
    }
    function init(options) {
        reset();
        if (!options || typeof options.can !== 'function' || typeof options.canAny !== 'function' || typeof options.open !== 'function') return false;
        var id = currentUid();
        if (!id || !options.canAny(GATE)) return false;
        if (!ensureUi()) return false;
        host = options;
        uid = id;
        setShown(true);
        renderBadge();
        renderChrome();
        sync();
        return true;
    }

    window.BreezeAdminNotifications = Object.freeze({
        init: init,
        reset: reset,
        counts: function () { return { notifications: counts.notifications, support: counts.support }; }
    });
})();
