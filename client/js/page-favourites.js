(function () {
    'use strict';

    var MAX_ID = 2147483647;
    var heading = document.getElementById('fav-heading');
    var list = document.getElementById('fav-list');
    if (!heading || !list) return;
    var panels = {
        loading: document.getElementById('fav-loading'),
        error: document.getElementById('fav-error'),
        empty: document.getElementById('fav-empty'),
        guest: document.getElementById('fav-guest'),
        forbidden: document.getElementById('fav-forbidden')
    };

    var uid;
    var epoch = 0;
    var account = 0;
    var controller = null;
    var pending = new Set();
    var dropped = new Set();
    var loading = false;
    var items = [];
    var state = 'loading';
    var refreshing = false;

    function tr(key, params) {
        var i18n = window.__i18n;
        return i18n && typeof i18n.t === 'function' ? i18n.t(key, params) : key;
    }
    function isEn() { return !!window.__i18n && window.__i18n.current === 'en'; }
    function isId(n, min) { return typeof n === 'number' && Number.isInteger(n) && n >= min && n <= MAX_ID; }
    function str(v) { return typeof v === 'string' ? v.trim() : ''; }
    function price(v) { return v === null || v === undefined || v === '' ? NaN : Number(v); }
    function node(tag, className, parent) {
        var el = document.createElement(tag);
        if (className) el.className = className;
        if (parent) parent.appendChild(el);
        return el;
    }

    function show(name) {
        state = name;
        Object.keys(panels).forEach(function (key) {
            if (panels[key]) panels[key].hidden = key !== name;
        });
        list.hidden = name !== 'list';
    }
    function clear() {
        items = [];
        list.replaceChildren();
    }
    function abort() {
        if (controller) controller.abort();
        controller = null;
    }

    function itemName(it) {
        var vi = str(it.name_vi), en = str(it.name_en);
        return isEn() ? en || vi : vi || en;
    }
    function variantText(it) {
        var parts = [];
        if (str(it.size)) parts.push(tr('fav.size', { size: str(it.size) }));
        if (str(it.color)) parts.push(tr('fav.color', { color: str(it.color) }));
        return parts.join(' · ');
    }
    function flashLabel(saleId) {
        var api = window.BreezeFlashSale;
        var st = api && typeof api.get === 'function' ? api.get() : null;
        var round = st && st.round;
        if (round && round.kind === 'program' && String(round.flash_sale_id) === String(saleId) &&
            round.title != null && String(round.title) !== '') return String(round.title);
        return 'Flash Sale';
    }
    function fillFlashLabels() {
        list.querySelectorAll('.price-flash-label').forEach(function (el) {
            el.textContent = flashLabel(el.getAttribute('data-sale-id'));
        });
    }
    function priceBlock(it, parent) {
        var box = node('div', 'fav-price', parent);
        var base = price(it.price);
        var flash = it.flash && typeof it.flash === 'object' ? price(it.flash.flash_price) : NaN;
        var sale = price(it.sale_price);
        if (Number.isFinite(flash)) {
            box.classList.add('is-flash');
            node('span', 'price-default', box).textContent = money(base);
            box.appendChild(document.createTextNode(' '));
            node('span', 'price-sale', box).textContent = money(flash);
            box.appendChild(document.createTextNode(' '));
            var label = node('span', 'price-flash-label', box);
            label.setAttribute('data-sale-id', String(it.flash.sale_id));
            label.textContent = flashLabel(it.flash.sale_id);
        } else if (Number.isFinite(sale)) {
            box.classList.add('is-sale');
            node('span', 'price-default', box).textContent = money(base);
            box.appendChild(document.createTextNode(' '));
            node('span', 'price-sale', box).textContent = money(sale);
        } else {
            box.textContent = money(base);
        }
    }
    function statusOf(it) {
        if (it.status === 'available') return 'available';
        if (it.status === 'sold_out') return 'sold_out';
        return 'discontinued';
    }
    var STATUS_KEYS = { available: 'fav.inStock', sold_out: 'fav.soldOut', discontinued: 'fav.discontinued' };

    function card(it) {
        var name = itemName(it);
        var status = statusOf(it);
        var open = status !== 'discontinued';
        var href = open ? window.BreezeRoutes.to('product', { id: it.product_id, variant: it.variant_id }) : null;
        var li = node('li', 'fav-item');
        li.setAttribute('data-variant-id', String(it.variant_id));
        li.setAttribute('data-product-id', String(it.product_id));
        var box = node('div', 'fav-card is-' + status.replace('_', '-'), li);
        var top = node('div', 'fav-top', box);
        var thumb = node(open ? 'a' : 'div', 'fav-thumb', top);
        if (open) {
            thumb.setAttribute('href', href);
            thumb.setAttribute('tabindex', '-1');
            thumb.setAttribute('aria-hidden', 'true');
        }
        if (str(it.image)) {
            var img = node('img', '', thumb);
            img.setAttribute('src', str(it.image));
            img.setAttribute('alt', '');
            img.setAttribute('loading', 'lazy');
        }
        var heart = node('button', 'wish-heart is-liked fav-remove', top);
        heart.setAttribute('type', 'button');
        heart.setAttribute('data-action', 'fav-remove');
        heart.setAttribute('aria-label', tr('wish.cardUnlike', { name: name }));
        heart.setAttribute('title', tr('wish.cardUnlike', { name: name }));
        var icon = node('i', 'fa fa-heart', heart);
        icon.setAttribute('aria-hidden', 'true');
        var info = node('div', 'fav-info', box);
        var title = node(open ? 'a' : 'span', 'fav-name', info);
        if (open) title.setAttribute('href', href);
        title.textContent = name;
        var variant = variantText(it);
        if (variant) node('p', 'fav-variant', info).textContent = variant;
        priceBlock(it, info);
        node('p', 'fav-status is-' + status.replace('_', '-'), info).textContent = tr(STATUS_KEYS[status]);
        if (status === 'sold_out') node('p', 'fav-note', info).textContent = tr('wish.notifyBack');
        return li;
    }

    function focusKey() {
        var active = document.activeElement;
        if (!active || !list.contains(active)) return null;
        var li = active.closest('.fav-item');
        if (!li) return null;
        return { variant: li.getAttribute('data-variant-id'), remove: active.classList.contains('fav-remove') };
    }
    function cardOf(variantId) {
        return list.querySelector('.fav-item[data-variant-id="' + variantId + '"]');
    }
    function markBusy(li, busy) {
        if (!li) return;
        li.classList.toggle('is-busy', busy);
        var btn = li.querySelector('.fav-remove');
        if (!btn) return;
        if (busy) btn.setAttribute('aria-disabled', 'true');
        else btn.removeAttribute('aria-disabled');
    }
    function restoreFocus(key) {
        if (!key) return;
        var li = list.querySelector('.fav-item[data-variant-id="' + key.variant + '"]');
        var target = li && li.querySelector(key.remove ? '.fav-remove' : '.fav-name');
        if (target && typeof target.focus === 'function') target.focus();
    }
    function render() {
        if (!items.length) {
            list.replaceChildren();
            show('empty');
            return;
        }
        var key = focusKey();
        list.replaceChildren.apply(list, items.map(card));
        pending.forEach(function (variantId) { markBusy(cardOf(variantId), true); });
        show('list');
        restoreFocus(key);
    }

    function valid(it) {
        return !!it && typeof it === 'object' && isId(it.product_id, 0) && isId(it.variant_id, 1);
    }
    function readJson(res) {
        return Promise.resolve()
            .then(function () { return res.json(); })
            .catch(function () { return null; })
            .then(function (data) { return { res: res, data: data }; });
    }
    function load(silent) {
        var h = window.AuthHelper;
        if (!uid || !h || typeof h.apiFetch !== 'function') return;
        abort();
        var mine = ++epoch;
        dropped = new Set();
        loading = true;
        var own = typeof AbortController === 'function' ? new AbortController() : null;
        controller = own;
        if (!silent) {
            clear();
            show('loading');
        }
        var request;
        try { request = Promise.resolve(h.apiFetch('/api/wishlist', own ? { signal: own.signal } : {})); }
        catch (e) { request = Promise.reject(e); }
        return request.then(readJson).then(function (r) {
            if (mine !== epoch) return;
            controller = null;
            loading = false;
            var gone = dropped;
            dropped = new Set();
            if (r.res.status === 403 && r.data && r.data.code === 'WISHLIST_CUSTOMER_ONLY') {
                clear();
                show('forbidden');
                return;
            }
            if (r.res.status === 401) {
                clear();
                show('guest');
                return;
            }
            if (!r.res.ok || !r.data || !Array.isArray(r.data.items)) {
                if (!silent) show('error');
                return;
            }
            items = r.data.items.filter(function (it) { return valid(it) && !gone.has(it.variant_id); });
            render();
        }, function () {
            if (mine !== epoch) return;
            controller = null;
            loading = false;
            dropped = new Set();
            if (!silent) show('error');
        });
    }

    function onAuth() {
        var h = window.AuthHelper;
        if (!h || h.ready !== true) return;
        var user = h.isLoggedIn() ? h.getUser() : null;
        var next = user && user.uid || null;
        if (next === uid) return;
        uid = next;
        epoch++;
        account++;
        pending = new Set();
        dropped = new Set();
        loading = false;
        abort();
        clear();
        if (!uid) {
            show('guest');
            return;
        }
        load(false);
    }

    function findItem(variantId) {
        for (var i = 0; i < items.length; i++) if (items[i].variant_id === variantId) return i;
        return -1;
    }
    function removeItem(btn) {
        var li = btn.closest('.fav-item');
        if (!li || !list.contains(li)) return;
        var variantId = Number(li.getAttribute('data-variant-id'));
        var index = findItem(variantId);
        var api = window.BreezeWishlist;
        if (index === -1 || !api || typeof api.remove !== 'function') return;
        var it = items[index];
        var mine = account;
        pending.add(variantId);
        markBusy(li, true);
        Promise.resolve(api.remove({ productId: it.product_id, variantId: variantId })).then(function (done) {
            if (mine !== account) return;
            pending.delete(variantId);
            if (done !== true) {
                var busy = typeof api.isBusy === 'function' && api.isBusy(variantId);
                if (busy) pending.add(variantId);
                markBusy(cardOf(variantId), busy);
                return;
            }
            if (loading) dropped.add(variantId);
            var at = findItem(variantId);
            if (at === -1) return;
            items.splice(at, 1);
            var current = cardOf(variantId);
            var next = items[at] ? list.querySelector('.fav-item[data-variant-id="' + items[at].variant_id + '"] .fav-remove') : null;
            if (current) current.remove();
            if (!items.length) show('empty');
            if (next) next.focus();
            else heading.focus();
        });
    }

    document.addEventListener('click', function (e) {
        var target = e.target && e.target.closest ? e.target : null;
        if (!target) return;
        var remove = target.closest('[data-action="fav-remove"]');
        if (remove && list.contains(remove)) {
            e.preventDefault();
            removeItem(remove);
            return;
        }
        if (target.closest('[data-action="fav-retry"]')) {
            e.preventDefault();
            load(false);
        }
    });
    document.addEventListener('langchange', function () {
        if (state === 'list') render();
    });
    function refreshForFlash() {
        if (refreshing || !uid || state !== 'list') return;
        refreshing = true;
        Promise.resolve().then(function () {
            refreshing = false;
            return load(true);
        });
    }
    document.addEventListener('flashsale:start', refreshForFlash);
    document.addEventListener('flashsale:end', refreshForFlash);
    document.addEventListener('flashsale:change', fillFlashLabels);

    var helper = window.AuthHelper;
    if (helper && typeof helper.onChange === 'function') helper.onChange(onAuth);
    else show('guest');
})();
