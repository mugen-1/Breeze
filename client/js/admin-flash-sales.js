(function () {
    'use strict';
    var $ = function (id) { return document.getElementById(id); };
    var PAGE_SIZE = 20;
    var DASH = '—';
    var STATUSES = ['scheduled', 'active', 'stopping', 'stopped'];
    var STOPPABLE = ['scheduled', 'active'];
    var WARNINGS = ['FLASH_PRODUCT_INACTIVE', 'FLASH_PRODUCT_NOT_ON_SALE'];
    var NAME_MAX = 120, ITEMS_MAX = 10, DUR_MIN = 15, DUR_MAX = 60, PRODUCT_RESULTS = 20, MAX_INT = 2147483647;
    var MINUTE_MS = 60000, START_WINDOW_MS = 3600000, VN_OFFSET_MS = 7 * 3600000;
    var DEFAULT_NAME = 'Black Friday';
    var FIELD_ORDER = ['name', 'starts_at', 'duration_min', 'items'];
    var FIELD_INPUTS = { name: 'fls-f-name', starts_at: 'fls-f-start', duration_min: 'fls-f-duration', items: 'fls-product-q' };
    var FIELD_CODES = { FLASH_SALE_INVALID_NAME: 'admFlash.err.name', FLASH_SALE_INVALID_TIME: 'admFlash.err.time',
        FLASH_SALE_START_NOT_WHOLE_MINUTE: 'admFlash.err.startWholeMinute', FLASH_SALE_START_NOT_FUTURE: 'admFlash.err.startNotFuture',
        FLASH_SALE_START_TOO_FAR: 'admFlash.err.startTooFar', FLASH_SALE_START_LOCKED: 'admFlash.err.startLocked',
        FLASH_SALE_INVALID_DURATION: 'admFlash.err.duration', FLASH_SALE_INVALID_ITEMS: 'admFlash.err.items' };
    var FIELD_FALLBACK = { name: 'admFlash.err.name', starts_at: 'admFlash.err.time', duration_min: 'admFlash.err.duration',
        items: 'admFlash.err.items' };
    var ROW_CODES = ['FLASH_ITEM_INVALID_PRODUCT_ID', 'FLASH_ITEM_DUPLICATE_PRODUCT', 'FLASH_ITEM_INVALID_PRICE', 'FLASH_PRODUCT_NOT_FOUND',
        'FLASH_PRODUCT_INACTIVE', 'FLASH_PRODUCT_NOT_ON_SALE', 'FLASH_PRICE_NOT_BELOW_PRICE'];
    var INELIGIBLE_CODES = ['FLASH_PRODUCT_NOT_FOUND', 'FLASH_PRODUCT_INACTIVE', 'FLASH_PRODUCT_NOT_ON_SALE'];

    function tr(key, params) { return typeof t === 'function' ? t(key, params) : key; }
    function setText(node, value) { node.textContent = value == null ? '' : String(value); return node; }
    function el(tag, className, text) {
        var node = document.createElement(tag);
        if (className) node.className = className;
        if (text !== undefined) setText(node, text);
        return node;
    }
    function button(className, text, onClick) {
        var b = el('button', className, text);
        b.type = 'button';
        if (onClick) b.addEventListener('click', onClick);
        return b;
    }
    function lang() { return window.__i18n && window.__i18n.current === 'en' ? 'en' : 'vi'; }
    function fmtMoney(n) { return n == null ? DASH : (typeof money === 'function' ? money(n) : String(n)); }
    function nameOf(x) { return x && x.name != null ? String(x.name) : ''; }

    function listUrl(page, q, status) {
        var parts = ['page=' + page, 'limit=' + PAGE_SIZE, 'status=' + encodeURIComponent(status)];
        if (q) parts.push('q=' + encodeURIComponent(q));
        return '/api/admin/flash-sales?' + parts.join('&');
    }
    function detailUrl(id) { return '/api/admin/flash-sales/' + encodeURIComponent(id); }
    var vnFormat = null;
    function vnParts(iso) {
        if (iso == null || iso === '') return null;
        var date = new Date(iso);
        if (isNaN(date.getTime())) return null;
        try {
            if (!vnFormat) {
                vnFormat = new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Ho_Chi_Minh', year: 'numeric', month: '2-digit',
                    day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
            }
            var p = {};
            vnFormat.formatToParts(date).forEach(function (part) { p[part.type] = part.value; });
            return p;
        } catch (e) { return null; }
    }
    function formatVnTime(iso) {
        var p = vnParts(iso);
        return p ? p.day + '/' + p.month + '/' + p.year + ' ' + p.hour + ':' + p.minute : DASH;
    }
    function formatVnClock(iso) {
        var p = vnParts(iso);
        return p ? p.hour + ':' + p.minute : DASH;
    }
    function durationText(min) { return min == null ? DASH : tr('admFlash.durationMin', { n: min }); }
    function discountPct(price, flash) {
        price = Number(price);
        flash = Number(flash);
        if (!(price > 0) || !(flash > 0) || !(flash < price)) return 0;
        return Math.floor((price - flash) * 100 / price);
    }
    function statusKey(sale) {
        return sale && STATUSES.indexOf(sale.status) !== -1 ? sale.status : 'scheduled';
    }
    function actorText(name, deleted) {
        if (deleted) return tr('admFlash.deletedAccount');
        return name == null || name === '' ? DASH : String(name);
    }
    function errorKey(status) {
        if (status === 403) return 'admFlash.err.forbidden';
        if (status === 404) return 'admFlash.err.notFound';
        return 'admFlash.err.generic';
    }
    function actionError(status, body) {
        var code = body && body.code;
        if (code === 'FLASH_SALE_STOPPED') return { key: 'admFlash.err.stopped', reload: true };
        if (status === 503 || code === 'FLASH_SALE_BUSY') return { key: 'admFlash.err.busy' };
        if (status === 403) return { key: 'admFlash.err.forbidden' };
        if (status === 404) return { key: 'admFlash.err.gone' };
        return { key: 'admFlash.err.action' };
    }
    function productName(item) {
        var vi = item.name_vi, en = item.name_en;
        return lang() === 'en' ? (en || vi || DASH) : (vi || en || DASH);
    }
    function pendingDiff(base, next) {
        var out = [];
        if (!base || !next) return out;
        if (nameOf(base) !== nameOf(next)) out.push({ key: 'admFlash.diff.name', params: { from: nameOf(base), to: nameOf(next) } });
        if (base.duration_min !== next.duration_min) {
            out.push({ key: 'admFlash.diff.duration', params: { from: base.duration_min, to: next.duration_min } });
        }
        var a = base.items || [], b = next.items || [];
        var find = function (list, id) { return list.filter(function (x) { return x.product_id === id; })[0]; };
        b.forEach(function (it) {
            if (!find(a, it.product_id)) out.push({ key: 'admFlash.diff.add', params: { name: productName(it), price: fmtMoney(it.flash_price) } });
        });
        a.forEach(function (it) {
            if (!find(b, it.product_id)) out.push({ key: 'admFlash.diff.remove', params: { name: productName(it) } });
        });
        b.forEach(function (it) {
            var old = find(a, it.product_id);
            if (old && old.flash_price !== it.flash_price) {
                out.push({ key: 'admFlash.diff.price', params: { name: productName(it), from: fmtMoney(old.flash_price), to: fmtMoney(it.flash_price) } });
            }
        });
        return out;
    }

    var VN_INPUT_RE = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2})(?:\.(\d{1,3}))?)?$/;
    function pad2(n) { return (n < 10 ? '0' : '') + n; }
    function vnInputToMs(raw) {
        var m = VN_INPUT_RE.exec(String(raw == null ? '' : raw));
        if (!m) return null;
        var y = Number(m[1]), mo = Number(m[2]), d = Number(m[3]), h = Number(m[4]), mi = Number(m[5]);
        var s = m[6] === undefined ? 0 : Number(m[6]), ms = m[7] === undefined ? 0 : Number((m[7] + '00').slice(0, 3));
        if (y < 2000 || mo < 1 || mo > 12 || d < 1 || h > 23 || mi > 59 || s > 59) return null;
        if (d > new Date(Date.UTC(y, mo, 0)).getUTCDate()) return null;
        return Date.UTC(y, mo - 1, d, h, mi, s, ms) - VN_OFFSET_MS;
    }
    function msToVnInput(ms) {
        var v = new Date(ms + VN_OFFSET_MS);
        return v.getUTCFullYear() + '-' + pad2(v.getUTCMonth() + 1) + '-' + pad2(v.getUTCDate()) + 'T' + pad2(v.getUTCHours()) + ':' +
            pad2(v.getUTCMinutes());
    }
    function startWindow(nowMs) {
        return { min: Math.floor(nowMs / MINUTE_MS) * MINUTE_MS + MINUTE_MS,
            max: Math.floor((nowMs + START_WINDOW_MS) / MINUTE_MS) * MINUTE_MS };
    }
    function startError(raw, nowMs) {
        if (raw == null || String(raw).trim() === '') return 'admFlash.err.timeRequired';
        var ms = vnInputToMs(String(raw).trim());
        if (ms === null) return 'admFlash.err.time';
        if (ms % MINUTE_MS !== 0) return 'admFlash.err.startWholeMinute';
        if (ms <= nowMs) return 'admFlash.err.startNotFuture';
        if (ms > nowMs + START_WINDOW_MS) return 'admFlash.err.startTooFar';
        return null;
    }
    function joinStart(date, hour, minute) {
        var d = String(date == null ? '' : date).trim(), h = String(hour == null ? '' : hour).trim(),
            m = String(minute == null ? '' : minute).trim();
        if (!d || !h || !m) return { raw: '', error: 'admFlash.err.timeRequired' };
        if (!/^\d{2}$/.test(h) || !/^\d{2}$/.test(m)) return { raw: '', error: 'admFlash.err.timeTwoDigits' };
        if (Number(h) > 23 || Number(m) > 59) return { raw: '', error: 'admFlash.err.time' };
        return { raw: d + 'T' + h + ':' + m, error: null };
    }
    function parseDuration(raw) {
        var s = String(raw == null ? '' : raw).trim();
        if (!/^\d+$/.test(s)) return null;
        var n = Number(s);
        return n >= DUR_MIN && n <= DUR_MAX ? n : null;
    }
    function parsePrice(raw) {
        var s = String(raw == null ? '' : raw).replace(/\s/g, '');
        if (/^\d{1,3}(\.\d{3})+$/.test(s)) s = s.replace(/\./g, '');
        if (!/^\d+$/.test(s)) return null;
        var n = Number(s);
        return n > 0 && n <= MAX_INT ? n : null;
    }
    function filterEligible(products, q) {
        var s = String(q || '').trim().toLowerCase();
        if (!s) return [];
        return (products || []).filter(function (p) {
            return String(p.id) === s || String(p.name_vi || '').toLowerCase().indexOf(s) !== -1
                || String(p.name_en || '').toLowerCase().indexOf(s) !== -1;
        }).slice(0, PRODUCT_RESULTS);
    }
    function pctText(line) {
        var price = parsePrice(line.flash);
        if (price === null || !(price < line.price)) return DASH;
        return '-' + discountPct(line.price, price) + '%';
    }

    var state = freshState();
    var accessEpoch = 0, listEpoch = 0, detailEpoch = 0, confirmEpoch = 0, clockOffset = 0;
    var modalTrigger = null, confirmTrigger = null, previousOverflow = '';
    function freshState() {
        return { perms: [], canWrite: false, canManage: false, list: null, page: 1, total: 0, totalPages: 0, status: 'all', q: '',
            loading: false, error: null, detail: null, confirm: null, editor: null };
    }
    function allowed() { return document.body.classList.contains('adm-authed'); }
    function busy() { return !!(state.detail || state.confirm || state.editor); }
    function inList(sale) { return !!sale && !!state.list && state.list.indexOf(sale) !== -1; }
    function request(url, options) {
        if (!window.AuthHelper || !window.AuthHelper.apiFetch) return Promise.reject(new Error('auth-not-ready'));
        return window.AuthHelper.apiFetch(url, options).then(function (res) {
            return Promise.resolve().then(function () { return res.json(); }).catch(function () { return null; })
                .then(function (body) { return { ok: res.ok, status: res.status, body: body }; });
        });
    }
    function serverNow() { return Date.now() + clockOffset; }
    function syncClock(body, sent) {
        var server = body && typeof body.server_now === 'string' ? Date.parse(body.server_now) : NaN;
        if (isNaN(server)) return;
        var received = Date.now();
        clockOffset = server - (sent + (received - sent) / 2);
    }
    function toast(key, params) { if (typeof window.ProfileToast === 'function') window.ProfileToast(tr(key, params)); }
    function focusSafe(node) { if (node && node.focus) { try { node.focus(); } catch (e) { return; } } }

    function loadList(nextPage) {
        if (!allowed()) return Promise.resolve();
        var epoch = ++listEpoch, access = accessEpoch, sent = Date.now();
        state.page = Number.isInteger(nextPage) && nextPage > 0 ? nextPage : state.page;
        state.loading = true; state.error = null; state.list = null;
        renderTable();
        return request(listUrl(state.page, state.q, state.status)).then(function (x) {
            if (epoch !== listEpoch || access !== accessEpoch || !allowed()) return;
            if (!x.ok || !x.body || !Array.isArray(x.body.flash_sales)) {
                state.loading = false; state.error = x.status === 403 ? 'admFlash.err.forbidden' : 'admFlash.loadError';
                renderTable();
                return;
            }
            syncClock(x.body, sent);
            state.list = x.body.flash_sales; state.page = x.body.page; state.total = x.body.total; state.totalPages = x.body.totalPages;
            state.loading = false; renderTable();
        }).catch(function () {
            if (epoch !== listEpoch || access !== accessEpoch || !allowed()) return;
            state.loading = false; state.error = 'admFlash.loadError'; renderTable();
        });
    }
    function badge(sale) {
        var key = statusKey(sale);
        return el('span', 'pill fls-st-' + key, tr('admFlash.st.' + key));
    }
    function rowButton(textKey, ariaKey, sale, onClick) {
        var b = button('adm-btn ghost small', tr(textKey));
        b.setAttribute('aria-label', tr(ariaKey, { name: nameOf(sale) }));
        b.setAttribute('aria-haspopup', 'dialog');
        b.disabled = state.loading;
        b.addEventListener('click', function () { onClick(sale, b); });
        return b;
    }
    function saleRow(s) {
        var row = el('tr');
        row.setAttribute('data-flash-sale-id', String(s.id));
        row.appendChild(el('td', 'fls-name', s.name == null ? DASH : s.name));
        row.appendChild(el('td', 'fls-time', formatVnTime(s.starts_at)));
        row.appendChild(el('td', 'fls-time', durationText(s.duration_min)));
        row.appendChild(el('td', 'num', s.item_count == null ? DASH : s.item_count));
        var st = el('td'); st.appendChild(badge(s)); row.appendChild(st);
        row.appendChild(el('td', s.created_by_deleted ? 'fls-deleted' : '', actorText(s.created_by_name, s.created_by_deleted)));
        var td = el('td'), actions = el('div', 'adm-actions'), open = STOPPABLE.indexOf(s.status) !== -1;
        actions.appendChild(rowButton('admFlash.view', 'admFlash.viewAria', s, openDetail));
        if (state.canWrite && open) {
            var editBtn = rowButton('admFlash.edit', 'admFlash.editAria', s, openEdit);
            editBtn.setAttribute('data-action', 'fls-edit');
            actions.appendChild(editBtn);
        }
        if (state.canManage && open) {
            var stopBtn = rowButton('admFlash.stop', 'admFlash.stopAria', s, openConfirm);
            stopBtn.className += ' fls-danger';
            stopBtn.setAttribute('data-action', 'fls-stop');
            actions.appendChild(stopBtn);
        }
        td.appendChild(actions); row.appendChild(td);
        return row;
    }
    function messageRow(key, retry) {
        var row = el('tr'), td = el('td', state.loading ? 'adm-loading' : 'adm-empty', tr(key));
        td.setAttribute('colspan', '7');
        if (retry) {
            var b = button('adm-btn ghost small fls-retry', tr('admFlash.retry'), function () { loadList(state.page); });
            td.appendChild(b);
        }
        row.appendChild(td);
        return row;
    }
    function renderTable() {
        var body = $('fls-body');
        body.replaceChildren();
        body.setAttribute('aria-busy', String(state.loading));
        $('fls-pager').hidden = !state.total;
        setText($('fls-page'), tr('adm.pgPage') + ' ' + state.page + ' / ' + Math.max(state.totalPages, 1));
        $('fls-prev').disabled = state.loading || !!state.error || state.page <= 1;
        $('fls-next').disabled = state.loading || !!state.error || state.page >= state.totalPages;
        if (state.loading) { body.appendChild(messageRow('com.loading')); return; }
        if (state.error) { body.appendChild(messageRow(state.error, state.error === 'admFlash.loadError')); return; }
        if (!state.list || !state.list.length) {
            body.appendChild(messageRow(state.q || state.status !== 'all' ? 'admFlash.noMatch' : 'admFlash.empty'));
            return;
        }
        state.list.forEach(function (s) { body.appendChild(saleRow(s)); });
    }

    function viewRow(dl, key, value) {
        var group = el('div', 'sup-view-row'), dd = el('dd');
        group.appendChild(el('dt', '', tr(key)));
        if (typeof value === 'string') setText(dd, value); else dd.appendChild(value);
        group.appendChild(dd); dl.appendChild(group);
    }
    function actorAt(name, deleted, at) {
        var who = actorText(name, deleted);
        return at ? who + ' · ' + formatVnTime(at) : who;
    }
    function imageCell(item) {
        var cell = el('td', 'fls-img');
        if (item.image) {
            var img = el('img');
            img.setAttribute('src', String(item.image));
            img.setAttribute('alt', productName(item));
            img.setAttribute('loading', 'lazy');
            cell.appendChild(img);
        }
        return cell;
    }
    function itemRow(it) {
        var row = el('tr');
        row.setAttribute('data-product-id', String(it.product_id));
        row.appendChild(imageCell(it));
        var nameCell = el('td', 'fls-product');
        nameCell.appendChild(el('span', 'fls-product-name', productName(it)));
        if (!it.is_active) nameCell.appendChild(el('span', 'pill fls-inactive', tr('admFlash.inactive')));
        else if (it.sale_price == null) nameCell.appendChild(el('span', 'pill fls-inactive', tr('admFlash.notOnSale')));
        row.appendChild(nameCell);
        row.appendChild(el('td', 'num', fmtMoney(it.price)));
        row.appendChild(el('td', 'num', fmtMoney(it.sale_price)));
        row.appendChild(el('td', 'num fls-flash-price', fmtMoney(it.flash_price)));
        row.appendChild(el('td', 'num', '-' + discountPct(it.price, it.flash_price) + '%'));
        return row;
    }
    function versionById(s, id) { return (s.versions || []).filter(function (v) { return v.id === id; })[0] || null; }
    function roundText(s) {
        var r = s.current_round;
        if (!r) return DASH;
        if (r.kind === 'program') {
            var v = versionById(s, r.version_id);
            return tr('admFlash.roundProgram', { name: nameOf(v || s), time: formatVnClock(r.ends_at) });
        }
        return tr('admFlash.roundDefault', { time: formatVnClock(r.ends_at) });
    }
    function nextRoundsText(s) {
        var list = Array.isArray(s.next_round_starts) ? s.next_round_starts : [];
        return list.length ? list.map(formatVnTime).join(', ') : DASH;
    }
    function edited(s) { return (s.updated_by_name != null && s.updated_by_name !== '') || s.updated_by_deleted; }
    function renderView(s) {
        var dl = $('fls-view');
        viewRow(dl, 'admFlash.f.name', s.name == null ? DASH : String(s.name));
        viewRow(dl, 'admFlash.f.status', badge(s));
        viewRow(dl, 'admFlash.f.startsAt', formatVnTime(s.starts_at));
        viewRow(dl, 'admFlash.f.duration', durationText(s.duration_min));
        viewRow(dl, 'admFlash.f.round', roundText(s));
        viewRow(dl, 'admFlash.f.nextRounds', nextRoundsText(s));
        viewRow(dl, 'admFlash.f.createdBy', actorAt(s.created_by_name, s.created_by_deleted, s.created_at));
        viewRow(dl, 'admFlash.f.updatedBy', edited(s) ? actorAt(s.updated_by_name, s.updated_by_deleted, s.updated_at) : DASH);
        if (s.stop_requested_at) {
            viewRow(dl, 'admFlash.f.stoppedBy', actorAt(s.stop_requested_by_name, s.stop_requested_by_deleted, s.stop_requested_at));
            viewRow(dl, 'admFlash.f.stoppedAt', formatVnTime(s.stopped_at));
        }
    }
    function renderPending(s) {
        var p = s.pending_version, box = $('fls-pending'), list = $('fls-pending-diff');
        list.replaceChildren();
        box.hidden = !(p && p.version_no > 1);
        if (box.hidden) return;
        setText($('fls-pending-title'), tr('admFlash.pendingTitle', { time: formatVnClock(p.effective_from) }));
        var base = s.current_version || (s.versions || [])[0] || null;
        var diff = pendingDiff(base, p);
        if (!diff.length) { list.appendChild(el('li', 'fls-diff-none', tr('admFlash.diff.none'))); return; }
        diff.forEach(function (d) { list.appendChild(el('li', '', tr(d.key, d.params))); });
    }
    function renderWarnings(s) {
        var box = $('fls-warnings');
        box.replaceChildren();
        var list = (Array.isArray(s.warnings) ? s.warnings : []).filter(function (w) { return w && WARNINGS.indexOf(w.code) !== -1; });
        box.hidden = !list.length;
        list.forEach(function (w) {
            var v = versionById(s, w.version_id);
            var it = v ? (v.items || []).filter(function (x) { return x.product_id === w.product_id; })[0] : null;
            box.appendChild(el('li', '', tr('admFlash.warn.' + w.code, { name: it ? productName(it) : '#' + w.product_id })));
        });
    }
    function historyItem(v) {
        var li = el('li', v.voided_by_stop ? 'fls-voided-row' : '');
        li.setAttribute('data-version-id', String(v.id));
        li.appendChild(el('strong', 'fls-version-no', tr('admFlash.version', { n: v.version_no })));
        var range = v.valid_until == null ? tr('admFlash.versionFrom', { from: formatVnTime(v.valid_from) })
            : formatVnTime(v.valid_from) + ' – ' + formatVnTime(v.valid_until);
        li.appendChild(el('span', 'fls-version-range', range));
        li.appendChild(el('span', 'fls-version-by', tr('admFlash.versionCreatedBy', { name: actorText(v.created_by_name, v.created_by_deleted) })));
        if (edited(v)) {
            li.appendChild(el('span', 'fls-version-by', tr('admFlash.versionUpdatedBy', { name: actorText(v.updated_by_name, v.updated_by_deleted) })));
        }
        if (v.voided_by_stop) li.appendChild(el('span', 'pill fls-voided', tr('admFlash.voided')));
        return li;
    }
    function renderHistory(s) {
        var list = $('fls-history'), versions = Array.isArray(s.versions) ? s.versions : [];
        list.replaceChildren();
        $('fls-history-wrap').hidden = !versions.length;
        versions.forEach(function (v) { list.appendChild(historyItem(v)); });
    }
    function clearDetail() {
        ['fls-view', 'fls-items', 'fls-pending-diff', 'fls-warnings', 'fls-history'].forEach(function (id) { $(id).replaceChildren(); });
    }
    function renderDetail() {
        var d = state.detail;
        if (!d) return;
        var s = d.sale;
        setText($('fls-modal-title'), s ? tr('admFlash.modalViewName', { name: nameOf(s) }) : tr('admFlash.modalView'));
        var err = $('fls-modal-err');
        setText(err, d.error ? tr(d.error) : '');
        err.style.display = d.error ? 'block' : 'none';
        $('fls-modal-loading').hidden = !d.loading;
        clearDetail();
        ['fls-view', 'fls-items-wrap'].forEach(function (id) { $(id).hidden = !s; });
        if (!s) { $('fls-pending').hidden = true; $('fls-warnings').hidden = true; $('fls-history-wrap').hidden = true; return; }
        renderView(s);
        renderPending(s);
        renderWarnings(s);
        (s.items || []).forEach(function (it) { $('fls-items').appendChild(itemRow(it)); });
        renderHistory(s);
    }
    function lockScroll() {
        previousOverflow = document.body.style.overflow || '';
        document.body.style.overflow = 'hidden';
    }
    function restoreFocus(trigger) {
        var target = trigger && trigger.isConnected !== false ? trigger : document.querySelector('.adm-nav-item[data-nav="flashsales"]');
        focusSafe(target);
    }
    function openDetail(sale, trigger) {
        if (!allowed() || busy() || !inList(sale)) return Promise.resolve();
        var epoch = ++detailEpoch, access = accessEpoch;
        state.detail = { id: sale.id, sale: null, loading: true, error: null };
        modalTrigger = trigger || null;
        renderDetail();
        lockScroll();
        $('fls-modal').classList.add('open');
        $('fls-close').focus();
        return request(detailUrl(sale.id)).then(function (x) {
            if (epoch !== detailEpoch || access !== accessEpoch || !state.detail) return;
            state.detail.loading = false;
            if (x.ok && x.body && x.body.flash_sale) state.detail.sale = x.body.flash_sale;
            else state.detail.error = errorKey(x.status);
            renderDetail();
        }, function () {
            if (epoch !== detailEpoch || access !== accessEpoch || !state.detail) return;
            state.detail.loading = false; state.detail.error = 'admFlash.err.generic'; renderDetail();
        });
    }
    function closeDetail() {
        if (!state.detail) return;
        detailEpoch++;
        state.detail = null;
        $('fls-modal').classList.remove('open');
        clearDetail();
        document.body.style.overflow = previousOverflow;
        var trigger = modalTrigger; modalTrigger = null;
        restoreFocus(trigger);
    }
    function onDetailKey(e) {
        if (e.key === 'Escape') { e.preventDefault(); closeDetail(); return; }
        if (e.key === 'Tab') { e.preventDefault(); $('fls-close').focus(); }
    }

    function confirmMessage(c) {
        if (c.loading) return tr('com.loading');
        if (c.failed) return '';
        if (c.round && c.round.kind === 'program') return tr('admFlash.stopMsgRound', { time: formatVnClock(c.round.ends_at) });
        return tr('admFlash.stopMsgNow');
    }
    function renderConfirm() {
        var c = state.confirm;
        if (!c) return;
        setText($('fls-confirm-title'), tr('admFlash.stopTitle'));
        setText($('fls-confirm-msg'), confirmMessage(c));
        setText($('fls-confirm-note'), tr('admFlash.stopNote', { name: nameOf(c.sale) }));
        var ok = $('fls-confirm-ok');
        setText(ok, tr(c.busy ? 'admFlash.processing' : 'admFlash.stopBtn'));
        ok.disabled = c.busy || c.loading || c.failed;
        $('fls-confirm-back').disabled = c.busy;
        setText($('fls-confirm-back'), tr('admFlash.back'));
        var err = $('fls-confirm-err');
        setText(err, c.error ? tr(c.error) : '');
        err.style.display = c.error ? 'block' : 'none';
    }
    function openConfirm(sale, trigger) {
        if (!allowed() || !state.canManage || busy() || !inList(sale) || STOPPABLE.indexOf(sale.status) === -1) return Promise.resolve();
        var epoch = ++confirmEpoch, access = accessEpoch;
        var c = state.confirm = { sale: sale, loading: true, failed: false, round: null, busy: false, error: null };
        confirmTrigger = trigger || null;
        renderConfirm();
        lockScroll();
        $('fls-confirm').classList.add('open');
        $('fls-confirm-back').focus();
        var stale = function () { return epoch !== confirmEpoch || access !== accessEpoch || state.confirm !== c; };
        return request(detailUrl(sale.id)).then(function (x) {
            if (stale()) return;
            c.loading = false;
            var s = x.ok && x.body ? x.body.flash_sale : null;
            if (!s) { c.failed = true; c.error = x.status === 404 ? 'admFlash.err.gone' : errorKey(x.status); }
            else if (STOPPABLE.indexOf(s.status) === -1) { c.failed = true; c.error = 'admFlash.err.stopped'; }
            else c.round = s.current_round || null;
            renderConfirm();
        }, function () {
            if (stale()) return;
            c.loading = false; c.failed = true; c.error = 'admFlash.err.generic'; renderConfirm();
        });
    }
    function closeConfirm(force) {
        var c = state.confirm;
        if (!c || (c.busy && !force)) return;
        confirmEpoch++;
        state.confirm = null;
        $('fls-confirm').classList.remove('open');
        document.body.style.overflow = previousOverflow;
        var trigger = confirmTrigger; confirmTrigger = null;
        restoreFocus(trigger);
    }
    function submitConfirm() {
        var c = state.confirm;
        if (!c || c.busy || c.loading || c.failed || !state.canManage) return Promise.resolve();
        var access = accessEpoch;
        c.busy = true; c.error = null; renderConfirm();
        return request(detailUrl(c.sale.id) + '/stop', {
            method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}'
        }).then(function (x) {
            if (access !== accessEpoch || state.confirm !== c) return;
            c.busy = false;
            if (x.ok && x.body && x.body.flash_sale) {
                var s = x.body.flash_sale;
                closeConfirm(true);
                if (s.status === 'stopping') toast('admFlash.toastStopping', { name: nameOf(s), time: formatVnClock(x.body.stopped_at) });
                else toast('admFlash.toastStopped', { name: nameOf(s) });
                return loadList(state.page);
            }
            var err = actionError(x.status, x.body);
            if (err.reload) { closeConfirm(true); toast(err.key); return loadList(state.page); }
            c.error = err.key; renderConfirm();
        }, function () {
            if (access !== accessEpoch || state.confirm !== c) return;
            c.busy = false; c.error = 'admFlash.err.action'; renderConfirm();
        });
    }
    function trapTab(e, nodes) {
        var list = nodes.filter(function (n) { return n && !n.disabled && !n.hidden; });
        if (!list.length) { e.preventDefault(); return; }
        var active = document.activeElement, first = list[0], last = list[list.length - 1];
        if (list.indexOf(active) === -1 || (!e.shiftKey && active === last)) { e.preventDefault(); first.focus(); }
        else if (e.shiftKey && active === first) { e.preventDefault(); last.focus(); }
    }
    function onConfirmKey(e) {
        if (e.key === 'Escape') { e.preventDefault(); closeConfirm(); return; }
        if (e.key === 'Tab') trapTab(e, [$('fls-confirm-back'), $('fls-confirm-ok')]);
    }

    function emptyErrors() { return { fields: {}, rows: {}, general: null }; }
    function hasErrors(errors) { return Object.keys(errors.fields).length > 0 || Object.keys(errors.rows).length > 0 || !!errors.general; }
    function freshEditor(mode, sale, trigger) {
        return { mode: mode, sale: sale || null, trigger: trigger || null, loading: mode === 'edit', loadError: null, products: null,
            productsError: false, lines: [], inputs: [], removers: [], status: null, startLocked: false, effectiveFrom: null,
            saving: false, errors: emptyErrors() };
    }
    function lineOf(p, flash) {
        var active = p.is_active !== false;
        return { product_id: p.product_id != null ? p.product_id : p.id, name_vi: p.name_vi, name_en: p.name_en, image: p.image,
            price: p.price, sale_price: p.sale_price, is_active: active, flash: flash == null ? '' : String(flash),
            ineligible: !active || p.sale_price == null };
    }
    function hasLine(ed, productId) { return ed.lines.some(function (l) { return l.product_id === productId; }); }
    var START_INPUTS = ['fls-f-start', 'fls-f-start-h', 'fls-f-start-m'];
    function readStart() { return joinStart($('fls-f-start').value, $('fls-f-start-h').value, $('fls-f-start-m').value); }
    function startFocusNode() {
        var h = ($('fls-f-start-h').value || '').trim(), m = ($('fls-f-start-m').value || '').trim();
        if (!($('fls-f-start').value || '').trim()) return $('fls-f-start');
        if (!/^\d{2}$/.test(h) || Number(h) > 23) return $('fls-f-start-h');
        if (!/^\d{2}$/.test(m) || Number(m) > 59) return $('fls-f-start-m');
        return $('fls-f-start-h');
    }
    function onStartNumInput(e) {
        var input = e && e.target ? e.target : null;
        if (!input) return;
        var digits = String(input.value || '').replace(/\D/g, '').slice(0, 2);
        if (digits !== input.value) input.value = digits;
        if (input === $('fls-f-start-h') && digits.length === 2 && document.activeElement === input) focusSafe($('fls-f-start-m'));
        renderPreview();
    }
    function fillForm(name, start, duration) {
        var s = String(start || '');
        $('fls-f-name').value = name;
        $('fls-f-start').value = s.slice(0, 10);
        $('fls-f-start-h').value = s.slice(11, 13);
        $('fls-f-start-m').value = s.slice(14, 16);
        $('fls-f-duration').value = duration;
        $('fls-product-q').value = '';
    }
    function showEditor() {
        lockScroll();
        renderEditor();
        $('fls-editor').classList.add('open');
        focusSafe(state.editor.loading ? $('fls-editor-cancel') : $('fls-f-name'));
    }
    function loadEligible(ed) {
        var access = accessEpoch;
        return request('/api/admin/flash-sales/eligible-products').then(function (x) {
            if (state.editor !== ed || access !== accessEpoch) return;
            if (x.ok && x.body && Array.isArray(x.body.products)) ed.products = x.body.products;
            else ed.productsError = true;
            renderResults();
        }, function () {
            if (state.editor !== ed || access !== accessEpoch) return;
            ed.productsError = true; renderResults();
        });
    }
    function openCreate(trigger) {
        if (!allowed() || !state.canManage || busy()) return Promise.resolve();
        var ed = state.editor = freshEditor('create', null, trigger);
        fillForm(DEFAULT_NAME, msToVnInput(serverNow()).slice(0, 10), '');
        showEditor();
        return loadEligible(ed);
    }
    function applyDetail(ed, d) {
        var v = d.pending_version || d.current_version || (d.versions || [])[0] || d;
        var startMs = Date.parse(d.starts_at);
        ed.status = d.status;
        ed.startLocked = d.status !== 'scheduled';
        ed.effectiveFrom = d.status === 'active'
            ? (d.pending_version ? d.pending_version.effective_from : (d.next_round_starts || [])[0]) || null : null;
        fillForm(nameOf(v), isNaN(startMs) ? '' : msToVnInput(startMs), v.duration_min == null ? '' : String(v.duration_min));
        ed.lines = (v.items || []).map(function (it) { return lineOf(it, it.flash_price); });
    }
    function openEdit(sale, trigger) {
        if (!allowed() || !state.canWrite || busy() || !inList(sale) || STOPPABLE.indexOf(sale.status) === -1) return Promise.resolve();
        var ed = state.editor = freshEditor('edit', sale, trigger), access = accessEpoch, sent = Date.now();
        fillForm('', '', '');
        showEditor();
        var stale = function () { return state.editor !== ed || access !== accessEpoch; };
        var detail = request(detailUrl(sale.id)).then(function (x) {
            if (stale()) return;
            ed.loading = false;
            var d = x.ok && x.body ? x.body.flash_sale : null;
            if (!d) ed.loadError = x.status === 404 ? 'admFlash.err.gone' : errorKey(x.status);
            else if (STOPPABLE.indexOf(d.status) === -1) ed.loadError = 'admFlash.err.stopped';
            else { syncClock(x.body, sent); applyDetail(ed, d); }
            renderEditor();
            focusSafe(ed.loadError ? $('fls-editor-cancel') : $('fls-f-name'));
        }, function () {
            if (stale()) return;
            ed.loading = false; ed.loadError = 'admFlash.err.generic'; renderEditor();
            focusSafe($('fls-editor-cancel'));
        });
        return Promise.all([detail, loadEligible(ed)]);
    }
    function generalParams(g) {
        var params = {};
        Object.keys(g.params || {}).forEach(function (k) { params[k] = g.params[k]; });
        if (g.statusKey) params.status = tr('admFlash.st.' + g.statusKey);
        return params;
    }
    function renderEditor() {
        var ed = state.editor;
        if (!ed) return;
        setText($('fls-editor-title'), ed.mode === 'create' ? tr('admFlash.editorAdd') : tr('admFlash.editorEdit', { name: nameOf(ed.sale) }));
        $('fls-editor-loading').hidden = !ed.loading;
        $('fls-form').hidden = ed.loading || !!ed.loadError;
        var err = $('fls-editor-err'), g = ed.loadError ? { key: ed.loadError } : ed.errors.general;
        setText(err, g ? tr(g.key, generalParams(g)) : '');
        err.style.display = g ? 'block' : 'none';
        ['fls-f-name', 'fls-f-duration', 'fls-product-q'].forEach(function (id) { $(id).disabled = ed.saving; });
        renderFields();
        renderStart();
        renderPreview();
        renderResults();
        renderLines();
        var save = $('fls-editor-save');
        save.disabled = ed.loading || !!ed.loadError || ed.saving;
        setText(save, tr(ed.saving ? 'admFlash.saving' : 'admFlash.save'));
        $('fls-editor-cancel').disabled = ed.saving;
    }
    function renderFields() {
        var ed = state.editor;
        FIELD_ORDER.forEach(function (f) {
            var key = ed.errors.fields[f], box = $('fls-e-' + f);
            setText(box, key ? tr(key) : '');
            box.hidden = !key;
            if (f === 'starts_at') START_INPUTS.forEach(function (id) { $(id).setAttribute('aria-invalid', key ? 'true' : 'false'); });
            else if (f !== 'items') $(FIELD_INPUTS[f]).setAttribute('aria-invalid', key ? 'true' : 'false');
        });
    }
    function renderStart() {
        var ed = state.editor, input = $('fls-f-start');
        START_INPUTS.forEach(function (id) { $(id).disabled = ed.startLocked || ed.saving; });
        setText($('fls-h-start'), tr(ed.startLocked ? 'admFlash.startLocked' : 'admFlash.startHint'));
        if (ed.startLocked) {
            input.removeAttribute('min');
            input.removeAttribute('max');
        } else {
            var w = startWindow(serverNow());
            input.setAttribute('min', msToVnInput(w.min).slice(0, 10));
            input.setAttribute('max', msToVnInput(w.max).slice(0, 10));
        }
        var eff = $('fls-h-effective');
        eff.hidden = !ed.effectiveFrom;
        setText(eff, ed.effectiveFrom ? tr('admFlash.effectiveNext', { time: formatVnClock(ed.effectiveFrom) }) : '');
    }
    function renderPreview() {
        var ed = state.editor, box = $('fls-h-preview');
        if (!ed) return;
        var name = ($('fls-f-name').value || '').trim(), dur = parseDuration($('fls-f-duration').value);
        var startMs = ed.startLocked ? (ed.effectiveFrom ? Date.parse(ed.effectiveFrom) : NaN) : vnInputToMs(readStart().raw);
        var ok = !!name && dur !== null && startMs !== null && !isNaN(startMs);
        box.hidden = !ok;
        setText(box, ok ? tr('admFlash.preview', { name: name, from: formatVnClock(startMs), to: formatVnClock(startMs + dur * MINUTE_MS) }) : '');
    }
    function renderResults() {
        var ed = state.editor, box = $('fls-product-results'), hint = $('fls-h-limit');
        box.replaceChildren();
        if (!ed) return;
        var full = ed.lines.length >= ITEMS_MAX, q = $('fls-product-q').value || '';
        hint.hidden = !full;
        setText(hint, full ? tr('admFlash.limitReached', { max: ITEMS_MAX }) : '');
        if (ed.productsError) { box.appendChild(el('p', 'rcp-muted', tr('admFlash.productLoadError'))); return; }
        if (!q.trim()) { box.appendChild(el('p', 'rcp-muted', tr('admFlash.productHint'))); return; }
        if (!ed.products) { box.appendChild(el('p', 'rcp-muted', tr('com.loading'))); return; }
        var list = filterEligible(ed.products, q);
        if (!list.length) { box.appendChild(el('p', 'rcp-muted', tr('admFlash.productNone'))); return; }
        list.forEach(function (p) {
            var added = hasLine(ed, p.id);
            var b = button('rcp-product-btn' + (added ? ' is-selected' : ''),
                productName(p) + ' · ' + fmtMoney(p.sale_price) + (added ? ' ' + tr('admFlash.added') : ''), function () { addLine(p); });
            b.setAttribute('data-product-id', String(p.id));
            b.disabled = added || full || ed.saving;
            box.appendChild(b);
        });
    }
    function renderLines() {
        var ed = state.editor, body = $('fls-lines');
        body.replaceChildren();
        ed.inputs = []; ed.removers = [];
        if (!ed.lines.length) {
            var emptyRow = el('tr'), emptyTd = el('td', 'adm-empty', tr('admFlash.linesEmpty'));
            emptyTd.setAttribute('colspan', '7');
            emptyRow.appendChild(emptyTd); body.appendChild(emptyRow);
            return;
        }
        ed.lines.forEach(function (line, i) {
            var rowErr = ed.errors.rows[i], row = el('tr', line.ineligible || rowErr ? 'rcp-row-bad' : '');
            row.setAttribute('data-product-id', String(line.product_id));
            row.appendChild(imageCell(line));
            var nameCell = el('td', 'fls-product');
            nameCell.appendChild(el('span', 'fls-product-name', productName(line)));
            if (line.ineligible) {
                nameCell.appendChild(el('span', 'pill fls-inactive', tr(line.is_active ? 'admFlash.notOnSale' : 'admFlash.inactive')));
                nameCell.appendChild(el('p', 'rcp-row-err', tr('admFlash.ineligible')));
            }
            row.appendChild(nameCell);
            row.appendChild(el('td', 'num', fmtMoney(line.price)));
            row.appendChild(el('td', 'num', fmtMoney(line.sale_price)));
            var priceTd = el('td'), input = el('input', 'fls-price-input'), pct = el('td', 'num fls-pct', pctText(line));
            input.type = 'text';
            input.setAttribute('inputmode', 'numeric');
            input.setAttribute('autocomplete', 'off');
            input.setAttribute('aria-label', tr('admFlash.flashPriceAria', { name: productName(line) }));
            input.setAttribute('aria-invalid', rowErr ? 'true' : 'false');
            input.value = line.flash;
            input.disabled = ed.saving || line.ineligible;
            input.addEventListener('input', function () { line.flash = input.value; setText(pct, pctText(line)); });
            priceTd.appendChild(input);
            if (rowErr) priceTd.appendChild(el('p', 'rcp-row-err', tr(rowErr)));
            row.appendChild(priceTd);
            row.appendChild(pct);
            var td = el('td'), rm = button('rcp-remove', undefined, function () { removeLine(i); });
            rm.setAttribute('aria-label', tr('admFlash.removeAria', { name: productName(line) }));
            var icon = el('i', 'fa fa-trash-o');
            icon.setAttribute('aria-hidden', 'true');
            rm.appendChild(icon);
            rm.disabled = ed.saving;
            td.appendChild(rm); row.appendChild(td);
            ed.inputs.push(input); ed.removers.push(rm);
            body.appendChild(row);
        });
    }
    function addLine(p) {
        var ed = state.editor;
        if (!ed || ed.saving || hasLine(ed, p.id) || ed.lines.length >= ITEMS_MAX) return;
        ed.lines.push(lineOf(p, ''));
        delete ed.errors.fields.items;
        renderFields(); renderResults(); renderLines();
        focusSafe(ed.inputs[ed.inputs.length - 1]);
    }
    function removeLine(index) {
        var ed = state.editor;
        if (!ed || ed.saving || !ed.lines[index]) return;
        ed.lines.splice(index, 1);
        ed.errors.rows = {};
        delete ed.errors.fields.items;
        renderFields(); renderResults(); renderLines();
        focusSafe($('fls-product-q'));
    }
    function collect(ed) {
        var errors = emptyErrors(), body = {};
        var name = ($('fls-f-name').value || '').trim();
        if (!name || name.length > NAME_MAX) errors.fields.name = 'admFlash.err.name';
        body.name = name;
        if (!ed.startLocked) {
            var st = readStart(), se = st.error || startError(st.raw, serverNow());
            if (se) errors.fields.starts_at = se; else body.starts_at = msToVnInput(vnInputToMs(st.raw));
        }
        var dur = parseDuration($('fls-f-duration').value);
        if (dur === null) errors.fields.duration_min = 'admFlash.err.duration';
        body.duration_min = dur;
        var ineligible = false;
        body.items = ed.lines.map(function (line, i) {
            var price = parsePrice(line.flash);
            if (line.ineligible) ineligible = true;
            else if (price === null) errors.rows[i] = 'admFlash.err.row.price';
            else if (!(price < line.price)) errors.rows[i] = 'admFlash.err.row.priceNotBelow';
            return { product_id: line.product_id, flash_price: price };
        });
        if (!ed.lines.length) errors.fields.items = 'admFlash.err.itemsRequired';
        else if (ineligible) errors.fields.items = 'admFlash.err.removeIneligible';
        return { body: body, errors: errors };
    }
    function focusFirstError(ed) {
        for (var i = 0; i < FIELD_ORDER.length - 1; i++) {
            if (ed.errors.fields[FIELD_ORDER[i]]) {
                focusSafe(FIELD_ORDER[i] === 'starts_at' ? startFocusNode() : $(FIELD_INPUTS[FIELD_ORDER[i]]));
                return;
            }
        }
        var rows = Object.keys(ed.errors.rows).map(Number).sort(function (a, b) { return a - b; });
        for (var r = 0; r < rows.length; r++) {
            if (ed.inputs[rows[r]] && !ed.inputs[rows[r]].disabled) { focusSafe(ed.inputs[rows[r]]); return; }
        }
        for (var j = 0; j < ed.lines.length; j++) {
            if (ed.lines[j].ineligible) { focusSafe(ed.removers[j]); return; }
        }
        if (ed.errors.fields.items) { focusSafe($('fls-product-q')); return; }
        if (ed.errors.general) focusSafe($('fls-editor-err'));
    }
    function serverErrors(ed, x) {
        var b = x.body || {}, code = b.code, errors = emptyErrors();
        if (x.status === 400 && FIELD_INPUTS[b.field]) {
            if (b.field === 'items' && Array.isArray(b.items) && b.items.length) {
                b.items.forEach(function (e) {
                    if (!e || !Number.isInteger(e.index) || e.index < 0 || e.index >= ed.lines.length) return;
                    errors.rows[e.index] = ROW_CODES.indexOf(e.code) !== -1 ? 'admFlash.err.row.' + e.code : 'admFlash.err.row.invalid';
                    if (INELIGIBLE_CODES.indexOf(e.code) !== -1) {
                        ed.lines[e.index].ineligible = true;
                        if (e.code !== 'FLASH_PRODUCT_NOT_ON_SALE') ed.lines[e.index].is_active = false;
                    }
                });
                if (!Object.keys(errors.rows).length) errors.fields.items = FIELD_FALLBACK.items;
            } else {
                errors.fields[b.field] = FIELD_CODES[code] || FIELD_FALLBACK[b.field];
            }
            if (code === 'FLASH_SALE_START_LOCKED') ed.startLocked = true;
        } else if (code === 'FLASH_SALE_ACTIVE_EXISTS') {
            var c = b.conflict;
            errors.general = c && c.name != null
                ? { key: 'admFlash.err.activeExists', params: { name: String(c.name) }, statusKey: statusKey(c) }
                : { key: 'admFlash.err.activeExistsAny' };
        } else if (x.status === 503 || code === 'FLASH_SALE_BUSY') errors.general = { key: 'admFlash.err.busy' };
        else if (x.status === 403) errors.general = { key: 'admFlash.err.forbidden' };
        else if (x.status === 404) errors.general = { key: 'admFlash.err.gone' };
        else if (x.status === 400) errors.general = { key: 'admFlash.err.invalid' };
        else errors.general = { key: 'admFlash.err.save' };
        return errors;
    }
    function submitEditor() {
        var ed = state.editor;
        if (!ed || ed.saving || ed.loading || ed.loadError) return Promise.resolve();
        if (ed.mode === 'create' ? !state.canManage : !state.canWrite) return Promise.resolve();
        var c = collect(ed);
        ed.errors = c.errors;
        if (hasErrors(c.errors)) { renderEditor(); focusFirstError(ed); return Promise.resolve(); }
        var access = accessEpoch, create = ed.mode === 'create';
        ed.saving = true; renderEditor();
        return request(create ? '/api/admin/flash-sales' : detailUrl(ed.sale.id), {
            method: create ? 'POST' : 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(c.body)
        }).then(function (x) {
            if (access !== accessEpoch || state.editor !== ed) return;
            ed.saving = false;
            if (x.ok && x.body && x.body.flash_sale) {
                var s = x.body.flash_sale;
                closeEditor(true);
                if (create) toast('admFlash.toastCreated', { name: nameOf(s) });
                else if (s.status === 'scheduled') toast('admFlash.toastSaved');
                else toast('admFlash.toastSavedFrom', { time: formatVnClock(x.body.effective_from) });
                return loadList(state.page);
            }
            if (x.body && x.body.code === 'FLASH_SALE_STOPPED') {
                closeEditor(true);
                toast('admFlash.err.stopped');
                return loadList(state.page);
            }
            ed.errors = serverErrors(ed, x);
            renderEditor();
            focusFirstError(ed);
        }, function () {
            if (access !== accessEpoch || state.editor !== ed) return;
            ed.saving = false;
            ed.errors = emptyErrors();
            ed.errors.general = { key: 'admFlash.err.save' };
            renderEditor();
            focusSafe($('fls-editor-err'));
        });
    }
    function closeEditor(force) {
        var ed = state.editor;
        if (!ed || (ed.saving && !force)) return;
        state.editor = null;
        $('fls-editor').classList.remove('open');
        $('fls-lines').replaceChildren();
        $('fls-product-results').replaceChildren();
        document.body.style.overflow = previousOverflow;
        restoreFocus(ed.trigger);
    }
    function onEditorKey(e) {
        if (e.key === 'Escape') { e.preventDefault(); closeEditor(); return; }
        if (e.key === 'Tab') {
            var nodes = Array.prototype.slice.call($('fls-editor').querySelectorAll('input, button, select, textarea'));
            if (nodes.length) trapTab(e, nodes);
        }
    }

    window.BreezeAdminFlashSales = Object.freeze({
        load: function (page, perms) {
            state.perms = Array.isArray(perms) ? perms.slice() : [];
            state.canWrite = state.perms.indexOf('flash:write') !== -1;
            state.canManage = state.perms.indexOf('flash:manage') !== -1;
            if (state.perms.indexOf('flash:read') === -1) { renderTable(); return Promise.resolve(); }
            return loadList(Number.isInteger(page) && page > 0 ? page : 1);
        },
        reset: function () {
            accessEpoch++; listEpoch++;
            closeDetail(); closeConfirm(true); closeEditor(true);
            state = freshState();
            $('fls-q').value = ''; $('fls-status').value = 'all';
            renderTable();
        },
        util: Object.freeze({ listUrl: listUrl, formatVnTime: formatVnTime, formatVnClock: formatVnClock, durationText: durationText,
            discountPct: discountPct, statusKey: statusKey, actorText: actorText, errorKey: errorKey, actionError: actionError,
            pendingDiff: pendingDiff, vnInputToMs: vnInputToMs, msToVnInput: msToVnInput, startWindow: startWindow,
            startError: startError, joinStart: joinStart, parseDuration: parseDuration, parsePrice: parsePrice, filterEligible: filterEligible,
            serverNow: serverNow, PAGE_SIZE: PAGE_SIZE, DEFAULT_NAME: DEFAULT_NAME })
    });

    document.addEventListener('DOMContentLoaded', function () {
        renderTable();
        $('fls-search-form').addEventListener('submit', function (e) {
            if (e && e.preventDefault) e.preventDefault();
            state.q = ($('fls-q').value || '').trim();
            state.status = $('fls-status').value || 'all';
            loadList(1);
        });
        $('fls-status').addEventListener('change', function () { state.status = $('fls-status').value || 'all'; loadList(1); });
        $('fls-prev').addEventListener('click', function () { if (!$('fls-prev').disabled) loadList(state.page - 1); });
        $('fls-next').addEventListener('click', function () { if (!$('fls-next').disabled) loadList(state.page + 1); });
        $('fls-close').addEventListener('click', function () { closeDetail(); });
        $('fls-modal').addEventListener('click', function (e) { if (e.target === $('fls-modal')) closeDetail(); });
        $('fls-modal').addEventListener('keydown', onDetailKey);
        $('fls-confirm-back').addEventListener('click', function () { closeConfirm(); });
        $('fls-confirm-ok').addEventListener('click', submitConfirm);
        $('fls-confirm').addEventListener('click', function (e) { if (e.target === $('fls-confirm')) closeConfirm(); });
        $('fls-confirm').addEventListener('keydown', onConfirmKey);
        $('fls-add').addEventListener('click', function () { openCreate($('fls-add')); });
        $('fls-form').addEventListener('submit', function (e) {
            if (e && e.preventDefault) e.preventDefault();
            submitEditor();
        });
        $('fls-editor-cancel').addEventListener('click', function () { closeEditor(); });
        $('fls-editor').addEventListener('click', function (e) { if (e.target === $('fls-editor')) closeEditor(); });
        $('fls-editor').addEventListener('keydown', onEditorKey);
        $('fls-f-name').addEventListener('input', renderPreview);
        $('fls-f-duration').addEventListener('input', renderPreview);
        $('fls-f-start').addEventListener('input', renderPreview);
        $('fls-f-start').addEventListener('change', renderPreview);
        $('fls-f-start-h').addEventListener('input', onStartNumInput);
        $('fls-f-start-m').addEventListener('input', onStartNumInput);
        $('fls-product-q').addEventListener('input', renderResults);
        document.addEventListener('langchange', function () { renderTable(); renderDetail(); renderConfirm(); renderEditor(); });
    });
})();
