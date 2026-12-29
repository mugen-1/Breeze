(function () {
    'use strict';

    var PAGE_SIZE = 20;
    var NAVIGATE_WAIT = 800;
    var RELOAD_DELAY = 100;

    function init() {
        if (window.BreezeNotifications) return;
        var bell = document.querySelector('.notif-bell');
        var api = window.BreezeSupportAPI, auth = window.AuthHelper;
        if (!bell || !api || !auth || typeof auth.onChange !== 'function') return;
        var badge = bell.querySelector('.notif-badge'), badgeText = bell.querySelector('.notif-sr');

        var uid = null, epoch = 0, shown = false, forbidden = false, stream = null;
        var counts = { notifications: 0, support: 0 };
        var isOpen = false, listSeq = 0, reloadTimer = null, reloading = false, reloadAgain = false;
        var model = { items: [], nextBefore: null, status: 'idle', moreLoading: false, moreFailed: false };

        function tr(key, params) {
            return window.__i18n && window.__i18n.t ? window.__i18n.t(key, params) : key;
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
        function newer(a, b) {
            return a.length !== b.length ? a.length > b.length : a > b;
        }

        var panel = node('div', 'notif-panel', document.body);
        panel.id = 'notif-panel';
        panel.hidden = true;
        panel.setAttribute('role', 'region');
        panel.setAttribute('tabindex', '-1');
        var head = node('div', 'notif-head', panel);
        var title = node('h2', 'notif-title', head);
        var readAll = node('button', 'notif-readall', head);
        readAll.type = 'button';
        var body = node('div', 'notif-body', panel);
        var supportRow = node('button', 'notif-support', body);
        supportRow.type = 'button';
        supportRow.hidden = true;
        icon(supportRow, 'comments-o');
        var supportLabel = node('span', 'notif-support-label', supportRow);
        var list = node('ul', 'notif-list', body);
        var statusLine = node('p', 'notif-status', body);
        statusLine.setAttribute('role', 'status');
        statusLine.hidden = true;
        var retry = node('button', 'notif-retry', body);
        retry.type = 'button';
        retry.hidden = true;
        var more = node('button', 'notif-more', body);
        more.type = 'button';
        more.hidden = true;

        function renderBadge() {
            var n = counts.notifications + counts.support;
            badge.hidden = n === 0;
            badge.textContent = n > 99 ? '99+' : n ? String(n) : '';
            badgeText.textContent = n ? tr('notif.unreadCount', { n: n }) : '';
        }
        function announce() {
            document.dispatchEvent(new CustomEvent('notifychange', {
                detail: { notifications: counts.notifications, support: counts.support }
            }));
        }
        function setCounts(notifications, support) {
            var next = { notifications: count(notifications), support: count(support) };
            if (next.notifications === counts.notifications && next.support === counts.support) return;
            counts = next;
            renderBadge();
            renderChrome();
            announce();
        }
        function validCounts(data) {
            return !!data && typeof data === 'object' && typeof data.notifications === 'number' && typeof data.support === 'number';
        }
        function setShown(value) {
            shown = value;
            bell.hidden = !value;
            if (bell.parentNode) bell.parentNode.classList.toggle('has-notif-bell', value);
        }

        function relative(value) {
            var time = new Date(value).getTime();
            if (!Number.isFinite(time)) return '';
            var seconds = Math.floor((Date.now() - time) / 1000);
            if (seconds < 60) return tr('notif.justNow');
            var minutes = Math.floor(seconds / 60);
            if (minutes < 60) return tr('notif.minAgo', { n: minutes });
            var hours = Math.floor(minutes / 60);
            if (hours < 24) return tr('notif.hourAgo', { n: hours });
            return tr('notif.dayAgo', { n: Math.floor(hours / 24) });
        }
        function absolute(value) {
            var date = new Date(value);
            if (!Number.isFinite(date.getTime())) return '';
            return date.toLocaleString(window.__i18n && window.__i18n.current === 'en' ? 'en-GB' : 'vi-VN');
        }
        function isVoucher(item) { return item.type === 'voucher_new'; }
        function describeVoucher(data) {
            var percent = count(data.percentOff), max = count(data.maxDiscount);
            if (typeof data.code !== 'string' || !data.code || !percent) return tr('notif.voucher.generic');
            if (!max) return tr('notif.voucher.percent', { code: data.code, percent: percent });
            return tr('notif.voucher.percentMax', { code: data.code, percent: percent, amount: money(max) });
        }
        function isStock(item) { return item.type === 'back_in_stock'; }
        function stockName(product) {
            if (!product || typeof product !== 'object') return '';
            var vi = typeof product.name === 'string' ? product.name.trim() : '';
            var en = typeof product.nameEn === 'string' ? product.nameEn.trim() : '';
            return window.__i18n && window.__i18n.current === 'en' ? en || vi : vi || en;
        }
        function describeStock(item, data) {
            var name = stockName(item.product);
            if (!name) return tr('notif.stock.generic');
            var parts = [name];
            if (typeof data.size === 'string' && data.size.trim()) parts.push(tr('notif.stock.size', { size: data.size.trim() }));
            if (typeof data.color === 'string' && data.color.trim()) parts.push(tr('notif.stock.color', { color: data.color.trim() }));
            return tr('notif.stock.back', { item: parts.join(', ') });
        }
        function itemProductId(item) {
            var data = item.data && typeof item.data === 'object' ? item.data : {};
            var id = data.productId;
            return typeof id !== 'number' || !Number.isInteger(id) || id < 0 || id > 2147483647 ? null : id;
        }
        function stockHref(item) {
            var id = itemProductId(item);
            if (id === null) return window.BreezeRoutes.to('favourites');
            var variant = /^[1-9]\d{0,9}$/.test(item.refId) && Number(item.refId) <= 2147483647 ? item.refId : undefined;
            return window.BreezeRoutes.to('product', { id: id, variant: variant });
        }
        function isReply(item) { return item.type === 'review_reply'; }
        function describeReply(item) {
            var name = stockName(item.product);
            return name ? tr('notif.reply.new', { item: name }) : tr('notif.reply.generic');
        }
        function replyHref(item) {
            var id = itemProductId(item);
            return id === null ? window.BreezeRoutes.to('index') : window.BreezeRoutes.to('product', { id: id });
        }
        function rowHref(item) {
            if (isVoucher(item)) return window.BreezeRoutes.to('cart');
            if (isStock(item)) return stockHref(item);
            if (isReply(item)) return replyHref(item);
            return window.BreezeRoutes.to('orders', { order: item.refId });
        }
        function rowIcon(item) {
            if (isVoucher(item)) return 'ticket';
            if (isStock(item)) return 'heart';
            if (isReply(item)) return 'comment';
            return item.type === 'order_shipping' ? 'truck' : 'shopping-bag';
        }
        function describe(item) {
            var data = item.data && typeof item.data === 'object' ? item.data : {};
            if (isVoucher(item)) return describeVoucher(data);
            if (isStock(item)) return describeStock(item, data);
            if (isReply(item)) return describeReply(item);
            var code = data.orderCode === undefined || data.orderCode === null ? item.refId : String(data.orderCode);
            var key = item.type === 'order_shipping' ? 'notif.ship.' + data.shippingStatus : 'notif.order.' + data.status;
            var text = tr(key, { code: code });
            return text === key ? tr('notif.order.generic', { code: code }) : text;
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
            if (item.type !== 'order_status' && item.type !== 'order_shipping' && !isVoucher(item) && !isStock(item) && !isReply(item)) return null;
            var href = rowHref(item);
            var row = node('li', 'notif-row');
            var link = node('a', 'notif-item' + (item.read ? '' : ' is-unread'), row);
            link.setAttribute('href', href);
            link.setAttribute('data-id', item.id);
            icon(node('span', 'notif-icon', link), rowIcon(item));
            var main = node('span', 'notif-main', link);
            node('span', 'notif-sr', main).textContent = item.read ? '' : tr('notif.unreadItem') + '. ';
            node('span', 'notif-text', main).textContent = describe(item);
            var time = node('time', 'notif-time', main);
            time.textContent = relative(item.createdAt);
            time.setAttribute('title', absolute(item.createdAt));
            if (typeof item.createdAt === 'string') time.setAttribute('datetime', item.createdAt);
            node('span', 'notif-dot', link).setAttribute('aria-hidden', 'true');
            link.addEventListener('click', function (e) { onRowClick(e, item.id, href); });
            link.addEventListener('auxclick', function (e) {
                if (e.button === 1) { var current = findItem(item.id); if (current) markRead(current); }
            });
            return row;
        }
        function paintRead(id, read) {
            var link = list.querySelector('[data-id="' + id + '"]');
            if (!link) return;
            link.classList.toggle('is-unread', !read);
            var hint = link.querySelector('.notif-sr');
            if (hint) hint.textContent = read ? '' : tr('notif.unreadItem') + '. ';
        }
        function renderList() {
            var scroll = body.scrollTop, active = document.activeElement;
            var focused = active && list.contains(active) && active.getAttribute ? active.getAttribute('data-id') : null;
            list.replaceChildren.apply(list, model.items.map(buildRow).filter(Boolean));
            body.scrollTop = scroll;
            var again = focused ? list.querySelector('[data-id="' + focused + '"]') : null;
            if (again) again.focus();
        }
        function renderChrome() {
            title.textContent = tr('notif.title');
            panel.setAttribute('aria-label', tr('notif.panelAria'));
            readAll.textContent = tr('notif.readAll');
            readAll.disabled = counts.notifications === 0;
            retry.textContent = tr('notif.retry');
            more.textContent = tr('notif.more');
            supportRow.hidden = counts.support === 0;
            supportLabel.textContent = tr('notif.supportUnread', { n: counts.support });
            var key = model.status === 'loading' ? 'notif.loading' :
                model.status === 'error' || model.moreFailed ? 'notif.error' :
                model.status === 'ready' && !model.items.length ? 'notif.empty' : '';
            statusLine.hidden = !key;
            statusLine.textContent = key ? tr(key) : '';
            retry.hidden = model.status !== 'error';
            more.hidden = model.status !== 'ready' || !model.nextBefore;
            more.disabled = model.moreLoading;
            panel.setAttribute('aria-busy', String(model.status === 'loading' || model.moreLoading));
        }
        function renderPanel() {
            renderChrome();
            renderList();
        }

        function place() {
            var rect = bell.getBoundingClientRect();
            var width = panel.offsetWidth || 380;
            var viewport = document.documentElement.clientWidth || window.innerWidth || 0;
            var left = Math.max(8, Math.min(rect.right - width, viewport - width - 8));
            panel.style.top = Math.round(rect.bottom + 8) + 'px';
            panel.style.left = Math.round(left) + 'px';
            panel.style.maxHeight = Math.max(160, (window.innerHeight || 640) - rect.bottom - 20) + 'px';
        }
        function onViewport(e) {
            if (e && e.target && panel.contains(e.target)) return;
            place();
        }
        function onDocClick(e) {
            if (panel.contains(e.target) || bell.contains(e.target)) return;
            closePanel(false);
        }
        function onKey(e) {
            if (e.key === 'Escape' || e.key === 'Esc') closePanel(true);
        }
        function openPanel() {
            if (isOpen || !shown) return;
            isOpen = true;
            panel.hidden = false;
            bell.setAttribute('aria-expanded', 'true');
            renderPanel();
            place();
            document.addEventListener('click', onDocClick);
            document.addEventListener('keydown', onKey);
            window.addEventListener('scroll', onViewport, true);
            window.addEventListener('resize', onViewport);
            panel.focus();
            loadFirst(model.status === 'ready');
        }
        function closePanel(restoreFocus) {
            if (!isOpen) return;
            isOpen = false;
            panel.hidden = true;
            bell.setAttribute('aria-expanded', 'false');
            document.removeEventListener('click', onDocClick);
            document.removeEventListener('keydown', onKey);
            window.removeEventListener('scroll', onViewport, true);
            window.removeEventListener('resize', onViewport);
            clearTimeout(reloadTimer);
            reloadTimer = null;
            reloadAgain = false;
            if (restoreFocus) bell.focus();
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
            return api.request('/api/notifications?limit=' + PAGE_SIZE, {}, who).then(function (data) {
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
                if (e && e.status === 403) { forbid(); return; }
                if (!silent || model.status !== 'ready') { model.status = 'error'; renderChrome(); }
            });
        }
        function loadMore() {
            if (!model.nextBefore || model.moreLoading) return;
            var my = epoch, who = uid, cursor = model.nextBefore;
            model.moreLoading = true;
            model.moreFailed = false;
            renderChrome();
            api.request('/api/notifications?limit=' + PAGE_SIZE + '&before=' + encodeURIComponent(cursor), {}, who).then(function (data) {
                if (my !== epoch) return;
                if (!validPage(data)) throw new Error('notifications-invalid-page');
                var seen = {};
                model.items.forEach(function (item) { seen[item.id] = true; });
                model.items = model.items.concat(data.items.filter(function (item) { return !seen[item.id]; }));
                model.nextBefore = data.nextBefore;
            }).catch(function () {
                if (my === epoch) model.moreFailed = true;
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
            return api.request('/api/notifications/' + encodeURIComponent(id) + '/read', { method: 'POST', body: {} }, who).then(function (data) {
                if (my !== epoch) return;
                if (data && typeof data.unread === 'number') setCounts(data.unread, counts.support);
            }).catch(function (e) {
                if (my !== epoch) return;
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
        function onRowClick(e, id, href) {
            var item = findItem(id);
            var pending = item ? markRead(item) : null;
            if (e.ctrlKey || e.metaKey || e.shiftKey || e.altKey || (e.button !== undefined && e.button !== 0)) return;
            e.preventDefault();
            closePanel(false);
            var done = false;
            function navigate() {
                if (done) return;
                done = true;
                window.location.href = href;
            }
            if (!pending) { navigate(); return; }
            pending.then(navigate, navigate);
            setTimeout(navigate, NAVIGATE_WAIT);
        }
        function markAllRead() {
            if (counts.notifications === 0) return;
            var my = epoch, who = uid, previous = counts.notifications;
            var unreadIds = {};
            model.items.forEach(function (item) { if (!item.read) { unreadIds[item.id] = true; item.read = true; } });
            setCounts(0, counts.support);
            renderChrome();
            renderList();
            api.request('/api/notifications/read-all', { method: 'POST', body: {} }, who).then(function (data) {
                if (my !== epoch) return;
                if (data && typeof data.unread === 'number') setCounts(data.unread, counts.support);
            }).catch(function () {
                if (my !== epoch) return;
                model.items.forEach(function (item) { if (unreadIds[item.id]) item.read = false; });
                setCounts(previous, counts.support);
                renderChrome();
                renderList();
                refreshCounts(my);
            });
        }

        function refreshCounts(my) {
            return api.request('/api/notifications/unread', {}, uid).then(function (data) {
                if (my !== epoch) return 'stale';
                if (!validCounts(data)) throw new Error('notifications-invalid-counts');
                setCounts(data.notifications, data.support);
                return 'ok';
            }).catch(function (e) {
                if (my !== epoch) return 'stale';
                if (e && e.status === 403) { forbid(); return 'forbidden'; }
                return 'error';
            });
        }
        function forbid() {
            forbidden = true;
            ++epoch;
            closeStream();
            closePanel(false);
            clearTimeout(reloadTimer);
            reloadTimer = null;
            reloading = false;
            setShown(false);
            setCounts(0, 0);
        }
        function closeStream() {
            var previous = stream;
            stream = null;
            if (previous) previous.close();
        }
        function openStream() {
            if (stream || document.hidden || !uid || forbidden || !shown) return;
            var my = epoch;
            var handle = api.watch('/api/notifications/events', uid, {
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
                    stream = null;
                    if (e && e.status === 403) forbid();
                }
            });
            stream = handle;
        }
        function sync() {
            if (!uid || forbidden) return;
            var my = epoch;
            refreshCounts(my).then(function (result) {
                if (my !== epoch || result !== 'ok') return;
                if (!shown) setShown(true);
                openStream();
                if (isOpen) scheduleReload();
            });
        }
        function reset() {
            ++epoch;
            closeStream();
            closePanel(false);
            clearTimeout(reloadTimer);
            reloadTimer = null;
            reloading = false;
            reloadAgain = false;
            listSeq++;
            model = { items: [], nextBefore: null, status: 'idle', moreLoading: false, moreFailed: false };
            setShown(false);
            setCounts(0, 0);
            renderChrome();
        }
        function onAuth(user) {
            var next = user ? user.uid : null;
            if (next === uid) return;
            reset();
            uid = next;
            forbidden = false;
            if (uid) sync();
        }

        bell.addEventListener('click', function () {
            if (isOpen) closePanel(true); else openPanel();
        });
        readAll.addEventListener('click', markAllRead);
        retry.addEventListener('click', function () { loadFirst(false); });
        more.addEventListener('click', loadMore);
        supportRow.addEventListener('click', function () {
            closePanel(false);
            if (window.BreezeCustomerSupport && typeof window.BreezeCustomerSupport.open === 'function') window.BreezeCustomerSupport.open();
        });
        document.addEventListener('visibilitychange', function () {
            if (document.hidden) closeStream(); else sync();
        });
        document.addEventListener('langchange', function () {
            renderBadge();
            renderPanel();
        });
        window.addEventListener('online', function () {
            if (uid && !forbidden && !shown) sync();
        });
        window.addEventListener('pageshow', function (e) {
            if (e && e.persisted) { closeStream(); sync(); }
        });

        window.BreezeNotifications = Object.freeze({
            counts: function () { return { notifications: counts.notifications, support: counts.support }; }
        });
        renderBadge();
        renderChrome();
        auth.onChange(onAuth);
    }
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
    else init();
})();
