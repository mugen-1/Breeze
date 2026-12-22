(function () {
    var MAX_ID = 2147483647;
    var liked = new Map();
    var busy = new Set();
    var uid;
    var epoch = 0;
    var wanted = false;
    var fetched = false;
    var blocked = false;
    var waiters = [];
    var controllers = new Set();
    var touched = null;
    var settled = new Map();

    function helper() { return window.AuthHelper || null; }
    function tr(key, params) {
        var i18n = window.__i18n;
        return i18n && typeof i18n.t === 'function' ? i18n.t(key, params) : key;
    }
    function toast(key) {
        if (typeof _cartToast === 'function') _cartToast(tr(key));
    }
    function isId(n, min) {
        return typeof n === 'number' && Number.isInteger(n) && n >= min && n <= MAX_ID;
    }
    function toNum(v) {
        if (typeof v === 'number') return v;
        if (typeof v !== 'string' || !/^\d{1,10}$/.test(v)) return NaN;
        return Number(v);
    }

    function has(variantId) {
        var v = toNum(variantId);
        return isId(v, 1) && liked.has(v);
    }
    function hasProduct(productId) {
        var p = toNum(productId);
        if (!isId(p, 0)) return false;
        var found = false;
        liked.forEach(function (pid) { if (pid === p) found = true; });
        return found;
    }
    function isBusy(variantId) { return busy.has(toNum(variantId)); }
    function isAvailable() { return !blocked; }

    function emit(reason, variantId) {
        refresh();
        document.dispatchEvent(new CustomEvent('wishlistchange', {
            detail: { reason: reason, variantId: variantId == null ? null : variantId }
        }));
    }

    function currentUid() {
        var h = helper();
        if (!h) return null;
        if (h.ready !== true) return undefined;
        if (!h.isLoggedIn()) return null;
        var user = h.getUser();
        return user && user.uid || null;
    }
    function onAuth() {
        var next = currentUid();
        if (next === undefined) return;
        var list = waiters;
        waiters = [];
        list.forEach(function (fn) { fn(); });
        if (next === uid) return;
        uid = next;
        epoch++;
        controllers.forEach(function (c) { c.abort(); });
        controllers = new Set();
        liked = new Map();
        busy = new Set();
        touched = null;
        settled = new Map();
        blocked = false;
        fetched = false;
        emit('account');
        if (wanted) fetchIds();
    }
    function whenReady() {
        if (uid !== undefined) return Promise.resolve();
        return new Promise(function (resolve) { waiters.push(resolve); });
    }

    function call(path, opts) {
        var controller = typeof AbortController === 'function' ? new AbortController() : null;
        var init = opts || {};
        if (controller) {
            controllers.add(controller);
            init.signal = controller.signal;
        }
        var done = function () { if (controller) controllers.delete(controller); };
        var request;
        try { request = Promise.resolve(helper().apiFetch(path, init)); }
        catch (e) { request = Promise.reject(e); }
        return request.then(function (res) { done(); return res; }, function (e) { done(); throw e; });
    }
    function readJson(res) {
        return Promise.resolve()
            .then(function () { return res.json(); })
            .catch(function () { return null; })
            .then(function (data) { return { res: res, data: data }; });
    }
    function customerOnly(r) {
        return r.res.status === 403 && !!r.data && r.data.code === 'WISHLIST_CUSTOMER_ONLY';
    }
    function block() {
        blocked = true;
        liked = new Map();
        busy = new Set();
        touched = null;
        settled = new Map();
        emit('blocked');
    }

    function fetchIds() {
        if (fetched || !uid || blocked) return;
        fetched = true;
        var mine = epoch;
        touched = new Set(busy);
        call('/api/wishlist/ids')
            .then(readJson)
            .then(function (r) {
                if (mine !== epoch) return;
                var skip = touched;
                touched = null;
                if (customerOnly(r)) { block(); return; }
                if (!r.res.ok || !r.data || !Array.isArray(r.data.items)) return;
                var fromIds = new Map();
                r.data.items.forEach(function (it) {
                    if (it && isId(it.variant_id, 1) && isId(it.product_id, 0)) fromIds.set(it.variant_id, it.product_id);
                });
                fromIds.forEach(function (productId, variantId) {
                    if (!skip.has(variantId)) liked.set(variantId, productId);
                });
                skip.forEach(function (variantId) {
                    if (busy.has(variantId)) settled.set(variantId, fromIds.has(variantId) ? fromIds.get(variantId) : null);
                });
                emit('load');
            })
            .catch(function () {
                if (mine === epoch) touched = null;
            });
    }
    function load() {
        wanted = true;
        if (uid) fetchIds();
    }

    function goLogin(productId, variantId) {
        window.location.href = window.BreezeRoutes.to('login', { redirect: 'product', id: productId, variant: variantId });
    }
    function failKey(status) {
        if (status === 429) return 'wish.errBusy';
        if (status === 404) return 'wish.errGone';
        if (status === 401) return 'au.notLoggedIn';
        return 'wish.errSave';
    }
    function send(productId, variantId, removeOnly) {
        if (blocked) return Promise.resolve(null);
        if (!uid) {
            if (!removeOnly) goLogin(productId, variantId);
            return Promise.resolve(null);
        }
        if (busy.has(variantId)) return Promise.resolve(null);
        var wasLiked = liked.has(variantId);
        var oldProduct = liked.get(variantId);
        var next = removeOnly ? false : !wasLiked;
        var mine = epoch;
        if (next) liked.set(variantId, productId);
        else liked.delete(variantId);
        busy.add(variantId);
        if (touched) touched.add(variantId);
        emit('pending', variantId);
        function restore() {
            if (touched) touched.delete(variantId);
            if (settled.has(variantId)) {
                var known = settled.get(variantId);
                settled.delete(variantId);
                if (known === null) liked.delete(variantId);
                else liked.set(variantId, known);
                return;
            }
            if (wasLiked) liked.set(variantId, oldProduct);
            else liked.delete(variantId);
        }
        function fail(key) {
            busy.delete(variantId);
            restore();
            toast(key);
            emit('failed', variantId);
            return null;
        }
        return call('/api/wishlist/' + variantId, { method: next ? 'PUT' : 'DELETE' })
            .then(readJson)
            .then(function (r) {
                if (mine !== epoch) return null;
                if (r.res.ok) {
                    busy.delete(variantId);
                    settled.delete(variantId);
                    if (next && r.data && isId(r.data.product_id, 0)) liked.set(variantId, r.data.product_id);
                    emit('saved', variantId);
                    return removeOnly ? true : next;
                }
                if (customerOnly(r)) { block(); return null; }
                return fail(failKey(r.res.status));
            }, function () {
                if (mine !== epoch) return null;
                return fail('wish.errSave');
            });
    }
    function request(opts, removeOnly) {
        var productId = toNum(opts && opts.productId);
        var variantId = toNum(opts && opts.variantId);
        if (!isId(productId, 0) || !isId(variantId, 1) || blocked) return Promise.resolve(null);
        if (uid !== undefined) return send(productId, variantId, removeOnly);
        return whenReady().then(function () { return send(productId, variantId, removeOnly); });
    }
    function toggle(opts) { return request(opts, false); }
    function remove(opts) { return request(opts, true); }

    function cardInfo(item) {
        var productId = toNum(item.getAttribute('data-id'));
        var variantId = toNum(item.getAttribute('data-variant-id'));
        var inline = item.getAttribute('data-size-configured') === 'false' &&
            item.getAttribute('data-color-configured') === 'false' && isId(variantId, 1);
        return { productId: productId, variantId: inline ? variantId : null, inline: inline };
    }
    function cardName(item) {
        var el = item.querySelector('.product-name');
        return el ? String(el.textContent || '').trim() : '';
    }
    function paint(btn) {
        var item = btn.closest('.product-item');
        if (!item) return;
        var info = cardInfo(item);
        var on = info.inline ? liked.has(info.variantId) : hasProduct(info.productId);
        var name = cardName(item);
        btn.hidden = blocked;
        btn.classList.toggle('is-liked', on);
        var icon = btn.querySelector('.fa');
        if (icon) {
            icon.classList.toggle('fa-heart', on);
            icon.classList.toggle('fa-heart-o', !on);
        }
        if (info.inline) {
            btn.setAttribute('aria-pressed', on ? 'true' : 'false');
            btn.setAttribute('aria-busy', busy.has(info.variantId) ? 'true' : 'false');
            btn.setAttribute('aria-label', tr(on ? 'wish.cardUnlike' : 'wish.cardLike', { name: name }));
        } else {
            btn.removeAttribute('aria-pressed');
            btn.removeAttribute('aria-busy');
            btn.setAttribute('aria-label', tr(on ? 'wish.cardPickLiked' : 'wish.cardPick', { name: name }));
        }
    }
    function refresh() {
        Array.prototype.forEach.call(document.querySelectorAll('.wish-heart'), paint);
    }
    function decorate(root) {
        var scope = root || document;
        if (!scope || typeof scope.querySelectorAll !== 'function') return false;
        var found = false;
        Array.prototype.forEach.call(scope.querySelectorAll('.product-item'), function (item) {
            if (item.id === 'pd-root') return;
            var top = item.querySelector('.product-top');
            if (!top || !isId(cardInfo(item).productId, 0)) return;
            found = true;
            var btn = top.querySelector('.wish-heart');
            if (!btn) {
                btn = document.createElement('button');
                btn.setAttribute('type', 'button');
                btn.className = 'wish-heart';
                btn.setAttribute('data-action', 'wish-toggle');
                btn.innerHTML = '<i class="fa fa-heart-o" aria-hidden="true"></i>';
                top.appendChild(btn);
            }
            paint(btn);
        });
        if (found) load();
        return found;
    }

    document.addEventListener('click', function (e) {
        var target = e.target;
        var btn = target && typeof target.closest === 'function' ? target.closest('[data-action="wish-toggle"]') : null;
        if (!btn) return;
        e.preventDefault();
        var item = btn.closest('.product-item');
        if (!item) return;
        var info = cardInfo(item);
        if (!isId(info.productId, 0)) return;
        if (!info.inline) {
            window.location.href = window.BreezeRoutes.product(info.productId);
            return;
        }
        toggle({ productId: info.productId, variantId: info.variantId });
    });
    document.addEventListener('langchange', function () {
        Promise.resolve().then(refresh);
    });

    window.BreezeWishlist = {
        has: has,
        hasProduct: hasProduct,
        toggle: toggle,
        remove: remove,
        decorate: decorate,
        load: load,
        isBusy: isBusy,
        isAvailable: isAvailable
    };

    var h = helper();
    if (h && typeof h.onChange === 'function') h.onChange(onAuth);
    else onAuth();

    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', function () { decorate(document); });
    } else {
        decorate(document);
    }
})();
