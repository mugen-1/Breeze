(function () {
    'use strict';
    var KEY_PREFIX = 'breeze_flash_notice:';
    var FALLBACK_TEXT = 'Đã hết giá sale, hẹn lần sau';
    var FALLBACK_MS = 4000;
    var shown = {};

    function roundKey(r) { return KEY_PREFIX + r.flash_sale_id + '|' + r.starts_at; }
    function seen(key) {
        if (shown[key]) return true;
        try { return window.sessionStorage.getItem(key) === '1'; } catch (e) { return false; }
    }
    function remember(key) {
        shown[key] = true;
        try { window.sessionStorage.setItem(key, '1'); } catch (e) {}
    }
    function productIds(r) {
        var ids = {};
        (Array.isArray(r.items) ? r.items : []).forEach(function (p) {
            if (p && p.id != null) ids[String(p.id)] = true;
        });
        return ids;
    }
    function viewingId() {
        var routes = window.BreezeRoutes;
        if (!routes || typeof routes.currentPageKey !== 'function' || routes.currentPageKey() !== 'product') return null;
        try {
            var raw = new URLSearchParams(window.location.search).get('id');
            if (raw === null || raw === '' || isNaN(Number(raw))) return null;
            return String(Number(raw));
        } catch (e) { return null; }
    }
    function cartItems() {
        try {
            var list = typeof getCart === 'function' ? getCart() : null;
            return Array.isArray(list) ? list : [];
        } catch (e) { return []; }
    }
    function relevant(r) {
        var ids = productIds(r);
        var id = viewingId();
        if (id !== null && ids[id]) return true;
        return cartItems().some(function (it) { return it && it.id != null && ids[String(it.id)]; });
    }
    function message() {
        var i18n = window.__i18n;
        var v = i18n && typeof i18n.t === 'function' ? i18n.t('ix.flashEndedNotice') : null;
        return v && v !== 'ix.flashEndedNotice' ? String(v) : FALLBACK_TEXT;
    }
    function show(text) {
        if (typeof _cartToast === 'function') { _cartToast(text); return; }
        if (!document.body) return;
        var el = document.createElement('div');
        el.className = 'cart-toast is-on';
        el.setAttribute('role', 'status');
        el.setAttribute('aria-live', 'polite');
        el.textContent = text;
        document.body.appendChild(el);
        setTimeout(function () { if (el.parentNode) el.parentNode.removeChild(el); }, FALLBACK_MS);
    }

    document.addEventListener('flashsale:end', function (e) {
        var r = e && e.detail && e.detail.previous;
        if (!r || r.kind !== 'program' || r.flash_sale_id == null) return;
        var key = roundKey(r);
        if (seen(key) || !relevant(r)) return;
        remember(key);
        show(message());
    });
})();
