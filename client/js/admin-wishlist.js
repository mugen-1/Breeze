(function () {
    'use strict';
    var $ = function (id) { return document.getElementById(id); };
    var DASH = '—';
    var COLS = 4;

    function tr(key, params) { return typeof t === 'function' ? t(key, params) : key; }
    function isEn() { return !!window.__i18n && window.__i18n.current === 'en'; }
    function str(v) { return typeof v === 'string' ? v.trim() : ''; }
    function el(tag, className, text) {
        var node = document.createElement(tag);
        if (className) node.className = className;
        if (text !== undefined) node.textContent = text == null ? '' : String(text);
        return node;
    }

    function productName(item) {
        var vi = str(item.name_vi), en = str(item.name_en);
        return (isEn() ? en || vi : vi || en) || DASH;
    }
    function variantLabel(item) {
        var parts = [str(item.size), str(item.color)].filter(Boolean);
        return parts.length ? parts.join(' / ') : DASH;
    }
    function likesLabel(item) {
        var n = Number(item.likes);
        return Number.isFinite(n) ? n.toLocaleString('vi-VN') : DASH;
    }
    var vnFormat = null;
    function formatVnTime(iso) {
        if (iso == null || iso === '') return DASH;
        var date = new Date(iso);
        if (isNaN(date.getTime())) return DASH;
        try {
            if (!vnFormat) {
                vnFormat = new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Ho_Chi_Minh', year: 'numeric', month: '2-digit',
                    day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
            }
            var p = {};
            vnFormat.formatToParts(date).forEach(function (part) { p[part.type] = part.value; });
            return p.day + '/' + p.month + '/' + p.year + ' ' + p.hour + ':' + p.minute;
        } catch (e) { return DASH; }
    }

    var state = freshState();
    var epoch = 0;
    function freshState() { return { items: null, loading: false, error: false, q: '' }; }
    function allowed() { return document.body.classList.contains('adm-authed'); }

    function request(url) {
        if (!window.AuthHelper || !window.AuthHelper.apiFetch) return Promise.reject(new Error('auth-not-ready'));
        return window.AuthHelper.apiFetch(url).then(function (res) {
            return Promise.resolve().then(function () { return res.json(); }).catch(function () { return null; })
                .then(function (body) { return { ok: res.ok, status: res.status, body: body }; });
        });
    }

    function load() {
        if (!allowed()) return Promise.resolve();
        var mine = ++epoch;
        state.loading = true; state.error = false; state.items = null;
        render();
        return request('/api/admin/wishlist').then(function (x) {
            if (mine !== epoch || !allowed()) return;
            if (!x.ok || !x.body || !Array.isArray(x.body.items)) throw new Error('wishlist-list-failed');
            state.items = x.body.items.filter(function (item) { return !!item && typeof item === 'object'; });
            state.loading = false;
            render();
        }).catch(function () {
            if (mine !== epoch || !allowed()) return;
            state.loading = false; state.error = true;
            render();
        });
    }

    function itemRow(item) {
        var row = el('tr');
        if (item.variant_id != null) row.setAttribute('data-variant-id', String(item.variant_id));
        row.appendChild(el('td', 'wish-name', productName(item)));
        row.appendChild(el('td', 'wish-variant', variantLabel(item)));
        row.appendChild(el('td', 'num', likesLabel(item)));
        row.appendChild(el('td', 'wish-time', formatVnTime(item.first_liked_at)));
        return row;
    }
    function messageRow(key, retry) {
        var row = el('tr'), td = el('td', state.loading ? 'adm-loading' : 'adm-empty', tr(key));
        td.setAttribute('colspan', String(COLS));
        if (retry) {
            var b = el('button', 'adm-btn ghost small wish-retry', tr('admWish.retry'));
            b.type = 'button';
            b.addEventListener('click', function () { load(); });
            td.appendChild(b);
        }
        row.appendChild(td);
        return row;
    }
    function matches(item, q) {
        if (!q) return true;
        var needle = q.toLowerCase();
        return [str(item.name_vi), str(item.name_en)].some(function (name) { return name.toLowerCase().indexOf(needle) !== -1; });
    }
    function render() {
        var body = $('wish-body');
        if (!body) return;
        body.replaceChildren();
        body.setAttribute('aria-busy', String(state.loading));
        if (state.loading) { body.appendChild(messageRow('com.loading')); return; }
        if (state.error) { body.appendChild(messageRow('admWish.loadError', true)); return; }
        var shown = (state.items || []).filter(function (item) { return matches(item, state.q); });
        if (!shown.length) { body.appendChild(messageRow(state.q ? 'admWish.noMatch' : 'admWish.empty')); return; }
        shown.forEach(function (item) { body.appendChild(itemRow(item)); });
    }

    window.BreezeAdminWishlist = Object.freeze({
        load: load,
        reset: function () {
            epoch++;
            state = freshState();
            var input = $('wish-q');
            if (input) input.value = '';
            render();
        },
        util: Object.freeze({ productName: productName, variantLabel: variantLabel, formatVnTime: formatVnTime, matches: matches })
    });

    document.addEventListener('DOMContentLoaded', function () {
        render();
        var form = $('wish-search-form');
        if (form) form.addEventListener('submit', function (e) {
            if (e && e.preventDefault) e.preventDefault();
            state.q = str($('wish-q') && $('wish-q').value);
            render();
        });
        document.addEventListener('langchange', function () { render(); });
    });
})();
