(function () {
    'use strict';
    var API_BASE = window.API_BASE || '';
    var RETRY_MS = [5000, 15000, 60000];
    var JITTER_MIN_MS = 1000, JITTER_SPAN_MS = 2000;

    var state = null, offset = 0, listeners = [], timer = null, inflight = null, retryIndex = 0, settled = false;

    function now() { return Date.now() + offset; }
    function msOf(iso) {
        var t = iso == null ? NaN : new Date(iso).getTime();
        return isNaN(t) ? null : t;
    }
    function roundOf(st) { return st ? st.round : null; }
    function nextOf(st) { return st ? st.next_program : null; }
    function remainingMs() {
        var r = roundOf(state), b = r ? msOf(r.ends_at) : null;
        return b === null ? null : Math.max(0, b - now());
    }
    function nextRemainingMs() {
        var n = nextOf(state), b = n ? msOf(n.starts_at) : null;
        return b === null ? null : Math.max(0, b - now());
    }
    function isProgram(round) { return !!round && round.kind === 'program'; }
    function roundKey(r) {
        return r ? [r.kind, r.flash_sale_id, r.starts_at, r.ends_at].join('|') : '';
    }
    function itemsKey(r) {
        return r && Array.isArray(r.items)
            ? r.items.map(function (p) { return [p.id, p.price, p.sale_price, p.flash_price, p.stock].join(':'); }).join(',') : '';
    }
    function stateKey(st) {
        var r = roundOf(st), n = nextOf(st);
        return [roundKey(r), r ? r.title : '', itemsKey(r), n ? [n.flash_sale_id, n.name, n.starts_at].join('|') : ''].join('#');
    }
    function snapshot(st) { return { round: roundOf(st), next_program: nextOf(st) }; }
    function emit(name, detail) {
        if (typeof document.dispatchEvent !== 'function' || typeof CustomEvent !== 'function') return;
        document.dispatchEvent(new CustomEvent(name, { detail: detail }));
    }
    function clearTimer() {
        if (timer !== null) { clearTimeout(timer); timer = null; }
    }
    function parse(body) {
        var server = msOf(body && body.server_now);
        if (server === null) throw new Error('server_now');
        var round = body.round;
        if (!round || typeof round !== 'object' || msOf(round.ends_at) === null) throw new Error('round');
        var next = body.next_program && typeof body.next_program === 'object' && msOf(body.next_program.starts_at) !== null
            ? body.next_program : null;
        return { server: server, round: round, next_program: next };
    }
    function fetchState() {
        var sent = Date.now();
        return fetch(API_BASE + '/api/flash-sales/current', { cache: 'no-store', credentials: 'same-origin' })
            .then(function (r) {
                if (!r.ok) throw new Error('HTTP ' + r.status);
                return r.json();
            })
            .then(function (body) {
                var p = parse(body);
                var received = Date.now();
                offset = p.server - (sent + (received - sent) / 2);
                return { round: p.round, next_program: p.next_program };
            });
    }
    function apply(next) {
        var previous = state;
        state = next;
        if (!settled || stateKey(previous) === stateKey(next)) return;
        var before = roundOf(previous), after = roundOf(next);
        var moved = roundKey(before) !== roundKey(after);
        var detail = { round: after, next_program: nextOf(next), previous: before };
        if (moved && isProgram(before)) emit('flashsale:end', detail);
        if (moved && isProgram(after)) emit('flashsale:start', detail);
        emit('flashsale:change', detail);
        var current = snapshot(next), prior = previous ? snapshot(previous) : null;
        listeners.slice().forEach(function (fn) {
            try { fn(current, prior); } catch (e) { console.error('[flash-sale]', e); }
        });
    }
    function refresh() {
        clearTimer();
        if (inflight) return inflight;
        inflight = fetchState().then(function (next) {
            apply(next);
            scheduleBoundary();
        }, function (err) {
            console.warn('[flash-sale] không tải được trạng thái Flash Sale:', err && err.message);
            apply({ round: null, next_program: null });
            scheduleRetry();
        }).then(function () {
            inflight = null;
            settled = true;
            return snapshot(state);
        });
        return inflight;
    }
    function scheduleRetry() {
        clearTimer();
        if (retryIndex >= RETRY_MS.length) return;
        timer = setTimeout(refresh, RETRY_MS[retryIndex++]);
    }
    function scheduleBoundary() {
        clearTimer();
        var wait = remainingMs();
        if (wait === null) { retryIndex = 0; return; }
        if (wait <= 0) { scheduleRetry(); return; }
        retryIndex = 0;
        timer = setTimeout(refresh, wait + JITTER_MIN_MS + Math.random() * JITTER_SPAN_MS);
    }
    function onVisible() {
        if (document.visibilityState !== 'visible' || !settled || inflight) return;
        if (roundOf(state) && remainingMs() === 0) refresh();
    }

    var ready = refresh();
    document.addEventListener('visibilitychange', onVisible);

    window.BreezeFlashSale = Object.freeze({
        ready: ready,
        get: function () { return settled && state ? snapshot(state) : null; },
        now: now,
        remainingMs: remainingMs,
        nextRemainingMs: nextRemainingMs,
        onChange: function (fn) {
            if (typeof fn !== 'function') return function () {};
            listeners.push(fn);
            return function () { listeners = listeners.filter(function (x) { return x !== fn; }); };
        }
    });
})();
