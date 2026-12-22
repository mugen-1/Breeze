(function () {
    var MAX_ITEMS = 10;
    var PER_FRAME = 5;
    var EDGE_PX = 2;
    var FALLBACK_IMG = 'img/breeze.png';
    var TICK_SLACK_MS = 20;
    var WRAP_MAX_MS = 1500;
    var VN_OFFSET_MS = 7 * 3600000;
    var DEFAULT_TITLE = 'Flash Sale';

    var section, template, viewport, list, prevBtn, nextBtn;
    var titleEl, upNextEl, countdown, endsInLabel, endedLabel;
    var cells = {};
    var cards = [];
    var current = null;
    var ticking = false, tickTimer = null, shownLabel = null;
    var wrap = null;

    function currentLang() {
        return (window.__i18n && window.__i18n.current) || localStorage.getItem('ql_lang') || 'en';
    }
    function productName(p) {
        if (currentLang() === 'en') return p.name_en || p.name_vi;
        return p.name_vi || p.name_en;
    }
    function translate(key, params) {
        if (!(window.__i18n && typeof window.__i18n.t === 'function')) return null;
        var v = window.__i18n.t(key, params);
        return v === key ? null : v;
    }
    function discountPct(price, sale) {
        price = Number(price);
        sale = Number(sale);
        if (!(price > 0) || !(sale > 0) || !(sale < price)) return 0;
        return Math.floor((price - sale) * 100 / price);
    }
    function isSoldOut(p) {
        var stock = Number(p.stock);
        return p.available === false || (Number.isFinite(stock) && stock <= 0);
    }
    function isProgram(round) { return !!round && round.kind === 'program'; }
    function setText(el, v) { if (el && el.textContent !== v) el.textContent = v; }
    function pad(n) { return (n < 10 ? '0' : '') + n; }
    function secondsLeft(ms) { return ms > 0 ? Math.ceil(ms / 1000) : 0; }
    function splitTime(ms) {
        var s = secondsLeft(ms);
        return { h: pad(Math.floor(s / 3600)), m: pad(Math.floor((s % 3600) / 60)), s: pad(s % 60) };
    }
    function minutesSeconds(ms) {
        var s = secondsLeft(ms);
        return pad(Math.floor(s / 60)) + ':' + pad(s % 60);
    }
    function vnClock(iso) {
        var t = new Date(iso).getTime();
        if (isNaN(t)) return '';
        var v = new Date(t + VN_OFFSET_MS);
        return pad(v.getUTCHours()) + ':' + pad(v.getUTCMinutes());
    }

    function buildCard(p, program) {
        var li = template.content.firstElementChild.cloneNode(true);
        var item = li.querySelector('.product-item');
        var thumb = li.querySelector('.product-thumb');
        var img = li.querySelector('img');
        var nameEl = li.querySelector('.product-name');
        var pctEl = li.querySelector('.flash-badge-pct');
        var href = window.BreezeRoutes.product(p.id);
        var name = productName(p);
        var price = program ? p.flash_price : p.sale_price;

        item.setAttribute('data-id', String(p.id));
        item.setAttribute('data-size-configured', String(!!p.size_configured));
        item.setAttribute('data-color-configured', String(!!p.color_configured));
        if (!p.size_configured && !p.color_configured && p.variants && p.variants[0]) {
            item.setAttribute('data-variant-id', String(p.variants[0].id));
        }
        thumb.setAttribute('href', href);
        nameEl.setAttribute('href', href);
        img.setAttribute('src', (p.images && p.images.length) ? p.images[0] : FALLBACK_IMG);
        img.setAttribute('alt', name);
        nameEl.textContent = name;
        li.querySelector('.price-default').textContent = money(p.price);
        li.querySelector('.price-sale').textContent = money(price);

        var pct = discountPct(p.price, price);
        if (pct >= 1) pctEl.textContent = '-' + pct + '%';
        else pctEl.hidden = true;

        if (isSoldOut(p)) {
            item.classList.add('is-soldout');
            li.querySelector('.flash-badge-soldout').hidden = false;
        }
        li.querySelectorAll('[data-i18n]').forEach(function (el) {
            var v = translate(el.getAttribute('data-i18n'));
            if (v != null) el.textContent = v;
        });
        cards.push({ p: p, img: img, name: nameEl });
        return li;
    }
    function clearCards() {
        endWrap();
        while (list.children.length) list.removeChild(list.children[0]);
        cards = [];
    }

    function drawTitle() {
        var round = current && current.round;
        if (isProgram(round) && round.title != null && String(round.title) !== '') {
            titleEl.removeAttribute('data-i18n');
            setText(titleEl, String(round.title));
            return;
        }
        titleEl.setAttribute('data-i18n', 'ix.flashTitle');
        setText(titleEl, translate('ix.flashTitle') || DEFAULT_TITLE);
    }
    function upNextProgram() {
        var round = current && current.round, next = current && current.next_program;
        return round && round.kind === 'default' && next ? next : null;
    }
    function drawUpNext() {
        var next = upNextProgram();
        if (!next) {
            if (!upNextEl.hidden) upNextEl.hidden = true;
            setText(upNextEl, '');
            return;
        }
        var api = window.BreezeFlashSale;
        var left = api && typeof api.nextRemainingMs === 'function' ? api.nextRemainingMs() : null;
        var params = { name: next.name == null ? '' : String(next.name), time: vnClock(next.starts_at),
            left: minutesSeconds(typeof left === 'number' ? left : 0) };
        setText(upNextEl, translate('ix.flashUpNext', params) || params.name + ' · ' + params.time + ' · ' + params.left);
        if (upNextEl.hidden) upNextEl.hidden = false;
    }
    function drawClock() {
        var api = window.BreezeFlashSale;
        var remaining = api && typeof api.remainingMs === 'function' ? api.remainingMs() : null;
        if (typeof remaining !== 'number') remaining = 0;
        var t = splitTime(remaining);
        setText(cells.h, t.h);
        setText(cells.m, t.m);
        setText(cells.s, t.s);
        var label = remaining > 0 ? 'ends' : 'ended';
        if (label !== shownLabel) {
            shownLabel = label;
            endsInLabel.hidden = label !== 'ends';
            endedLabel.hidden = label !== 'ended';
        }
        drawUpNext();
        return remaining;
    }
    function tick() {
        if (!ticking) return;
        if (tickTimer !== null) clearTimeout(tickTimer);
        var remaining = drawClock();
        tickTimer = setTimeout(tick, (remaining % 1000 || 1000) + TICK_SLACK_MS);
    }
    function stopTicking() {
        ticking = false;
        if (tickTimer !== null) { clearTimeout(tickTimer); tickTimer = null; }
    }
    function render(st) {
        var round = st && st.round;
        var items = round && Array.isArray(round.items) ? round.items.slice(0, MAX_ITEMS) : [];
        if (!items.length) {
            current = null;
            stopTicking();
            section.hidden = true;
            clearCards();
            upNextEl.hidden = true;
            return;
        }
        current = { round: round, next_program: st.next_program || null };
        clearCards();
        var program = isProgram(round);
        items.forEach(function (p) { list.appendChild(buildCard(p, program)); });
        if (window.BreezeWishlist) window.BreezeWishlist.decorate(list);
        var many = items.length > PER_FRAME;
        prevBtn.hidden = !many;
        nextBtn.hidden = !many;
        shownLabel = null;
        drawTitle();
        countdown.hidden = false;
        ticking = true;
        drawClock();
        section.hidden = false;
        tick();
    }

    function frame() {
        var lis = list.children;
        var step = lis.length > 1
            ? lis[1].getBoundingClientRect().left - lis[0].getBoundingClientRect().left : 0;
        if (!(step > 0)) return { count: 1, width: viewport.clientWidth };
        var count = Math.max(1, Math.floor(viewport.clientWidth / step));
        return { count: count, width: count * step };
    }
    function reducedMotion() {
        return !!(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches);
    }
    function maxScroll() { return viewport.scrollWidth - viewport.clientWidth; }
    function jump(left) { viewport.scrollTo({ left: left, behavior: 'instant' }); }
    function wrapClone(li) {
        var c = li.cloneNode(true);
        c.setAttribute('aria-hidden', 'true');
        c.setAttribute('inert', '');
        c.querySelectorAll('.wish-heart').forEach(function (b) { b.setAttribute('tabindex', '-1'); });
        return c;
    }
    function startWrap(dir) {
        var f = frame();
        var left = viewport.scrollLeft;
        var lis = Array.prototype.slice.call(list.children);
        var clones = (dir > 0 ? lis.slice(0, f.count) : lis.slice(-f.count)).map(wrapClone);
        if (dir > 0) {
            clones.forEach(function (c) { list.appendChild(c); });
        } else {
            clones.forEach(function (c) { list.insertBefore(c, lis[0]); });
            jump(left + f.width);
        }
        wrap = { dir: dir, clones: clones, target: dir > 0 ? left + f.width : 0,
            timer: setTimeout(endWrap, WRAP_MAX_MS) };
        viewport.scrollTo({ left: wrap.target, behavior: 'smooth' });
    }
    function endWrap() {
        if (!wrap) return;
        var w = wrap;
        wrap = null;
        clearTimeout(w.timer);
        w.clones.forEach(function (c) { list.removeChild(c); });
        jump(w.dir > 0 ? 0 : maxScroll());
    }
    function onScroll() {
        if (wrap && Math.abs(viewport.scrollLeft - wrap.target) <= EDGE_PX) endWrap();
    }
    function scrollFrame(dir) {
        if (wrap) return;
        var atEdge = dir > 0 ? viewport.scrollLeft >= maxScroll() - EDGE_PX
            : viewport.scrollLeft <= EDGE_PX;
        if (!atEdge) {
            viewport.scrollBy({ left: dir * frame().width, behavior: reducedMotion() ? 'auto' : 'smooth' });
        } else if (reducedMotion()) {
            jump(dir > 0 ? 0 : maxScroll());
        } else {
            startWrap(dir);
        }
    }

    function init() {
        section = document.getElementById('flash-sale');
        template = document.getElementById('flash-card-template');
        if (!section || !template || !template.content) return;
        viewport = section.querySelector('.flash-viewport');
        list = viewport && viewport.querySelector('ul.products');
        prevBtn = section.querySelector('.flash-prev');
        nextBtn = section.querySelector('.flash-next');
        titleEl = section.querySelector('h4');
        upNextEl = section.querySelector('.flash-upnext');
        countdown = section.querySelector('.flash-countdown');
        endsInLabel = section.querySelector('.flash-ends-in');
        endedLabel = section.querySelector('.flash-ended');
        if (!viewport || !list || !prevBtn || !nextBtn || !titleEl || !upNextEl || !countdown || !endsInLabel || !endedLabel) return;
        section.querySelectorAll('.flash-cell').forEach(function (el) {
            cells[el.getAttribute('data-unit')] = el;
        });

        prevBtn.addEventListener('click', function () { scrollFrame(-1); });
        nextBtn.addEventListener('click', function () { scrollFrame(1); });
        viewport.addEventListener('scroll', onScroll, { passive: true });

        var api = window.BreezeFlashSale;
        if (!api || !api.ready || typeof api.onChange !== 'function') return;
        Promise.resolve(api.ready).then(function (st) {
            render(st);
            api.onChange(function (next) { render(next); });
        }, function () { render(null); });
        document.addEventListener('visibilitychange', function () {
            if (document.visibilityState === 'visible') tick();
        });
        window.addEventListener('pageshow', tick);
    }

    document.addEventListener('DOMContentLoaded', init);

    document.addEventListener('langchange', function () {
        cards.forEach(function (c) {
            var name = productName(c.p);
            c.name.textContent = name;
            c.img.setAttribute('alt', name);
        });
        if (current && titleEl) {
            drawTitle();
            drawUpNext();
        }
    });
})();
