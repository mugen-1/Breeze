(function () {
    'use strict';
    var $ = function (id) { return document.getElementById(id); };
    var PAGE_SIZE = 20;
    var DASH = '—';
    var AUDIENCES = ['all', 'new', 'returning', 'walkin', 'occasional', 'loyal'];

    function tr(key, params) { return typeof t === 'function' ? t(key, params) : key; }
    function setText(node, value) { node.textContent = value == null ? '' : String(value); return node; }
    function el(tag, className, text) {
        var node = document.createElement(tag);
        if (className) node.className = className;
        if (text !== undefined) setText(node, text);
        return node;
    }
    function vnd(n) { return typeof money === 'function' ? money(n) : String(n); }
    function isNum(v) { return typeof v === 'number' && isFinite(v); }

    function discountLines(v) {
        var lines = [{ key: null, text: String(v.percent_off) + '%' }];
        if (isNum(v.max_discount)) lines.push({ key: 'admVch.maxDiscount', params: { amount: vnd(v.max_discount) } });
        return lines;
    }
    function conditionLines(v) {
        var lines = [];
        if (AUDIENCES.indexOf(v.audience) !== -1) lines.push({ key: 'admVch.aud.' + v.audience });
        var min = isNum(v.min_items) ? v.min_items : null, max = isNum(v.max_items) ? v.max_items : null;
        if (min !== null && max !== null) lines.push({ key: 'admVch.itemsRange', params: { min: min, max: max } });
        else if (min !== null) lines.push({ key: 'admVch.itemsMin', params: { min: min } });
        else if (max !== null) lines.push({ key: 'admVch.itemsMax', params: { max: max } });
        if (isNum(v.min_subtotal) && v.min_subtotal > 0) lines.push({ key: 'admVch.minSubtotal', params: { amount: vnd(v.min_subtotal) } });
        return lines;
    }
    function usageLines(v) {
        var used = isNum(v.used_count) ? v.used_count : 0;
        var lines = [isNum(v.usage_limit)
            ? { key: null, text: used + ' / ' + v.usage_limit }
            : { key: 'admVch.usageUnlimited', params: { used: used } }];
        if (isNum(v.per_customer_limit)) lines.push({ key: 'admVch.perCustomer', params: { n: v.per_customer_limit } });
        return lines;
    }
    function lineText(line) { return line.key ? tr(line.key, line.params) : line.text; }
    var ERROR_KEYS = { VOUCHER_CODE_EXISTS: 'admVch.err.codeExists', VOUCHER_CODE_IMMUTABLE: 'admVch.err.codeImmutable',
        VOUCHER_NOT_FOUND: 'admVch.err.notFound', VOUCHER_INVALID_INPUT: 'admVch.err.invalid' };
    function serverError(status, body, action) {
        var code = body && typeof body.code === 'string' ? body.code : '';
        if (code === 'VOUCHER_CODE_EXISTS' && body.reason === 'USED_IN_ORDERS') return 'admVch.err.codeUsed';
        if (Object.prototype.hasOwnProperty.call(ERROR_KEYS, code)) return ERROR_KEYS[code];
        if (status === 403) return 'admVch.err.forbidden';
        if (action === 'delete') return 'admVch.err.delete';
        if (action === 'stop' || action === 'resume') return 'admVch.err.status';
        return 'admVch.err.generic';
    }
    function listUrl(page, q, status) {
        var parts = ['page=' + page, 'limit=' + PAGE_SIZE, 'status=' + encodeURIComponent(status)];
        if (q) parts.push('q=' + encodeURIComponent(q));
        return '/api/admin/vouchers?' + parts.join('&');
    }

    var state = freshState();
    var accessEpoch = 0, listEpoch = 0;
    var confirmTrigger = null, previousOverflow = '';
    function freshState() {
        return { perms: [], canWrite: false, canManage: false, list: null, page: 1, total: 0, totalPages: 0, status: 'all', q: '',
            loading: false, error: false, confirm: null, modal: null, opening: false };
    }
    function allowed() { return document.body.classList.contains('adm-authed'); }
    function request(url, options) {
        if (!window.AuthHelper || !window.AuthHelper.apiFetch) return Promise.reject(new Error('auth-not-ready'));
        return window.AuthHelper.apiFetch(url, options).then(function (res) {
            return Promise.resolve().then(function () { return res.json(); }).catch(function () { return null; })
                .then(function (body) { return { ok: res.ok, status: res.status, body: body }; });
        });
    }
    function toast(key, params) { if (typeof window.ProfileToast === 'function') window.ProfileToast(tr(key, params)); }

    function loadList(nextPage) {
        if (!allowed()) return Promise.resolve();
        var epoch = ++listEpoch, access = accessEpoch;
        state.page = Number.isInteger(nextPage) && nextPage > 0 ? nextPage : state.page;
        state.loading = true; state.error = false; state.list = null;
        renderTable();
        return request(listUrl(state.page, state.q, state.status)).then(function (x) {
            if (epoch !== listEpoch || access !== accessEpoch || !allowed()) return;
            if (!x.ok || !x.body || !Array.isArray(x.body.vouchers)) throw new Error('voucher-list-failed');
            state.list = x.body.vouchers; state.page = x.body.page; state.total = x.body.total; state.totalPages = x.body.totalPages;
            state.loading = false; renderTable();
        }).catch(function () {
            if (epoch !== listEpoch || access !== accessEpoch || !allowed()) return;
            state.loading = false; state.error = true; renderTable();
        });
    }
    function statusPill(active) {
        return el('span', 'pill ' + (active ? 'on' : 'off'), tr(active ? 'admVch.statusActive' : 'admVch.statusInactive'));
    }
    function linesCell(lines, className) {
        var td = el('td', className);
        lines.forEach(function (line, i) { td.appendChild(el('div', i === 0 ? 'vch-line' : 'vch-line vch-sub', lineText(line))); });
        if (!lines.length) setText(td, DASH);
        return td;
    }
    function actionButton(textKey, ariaKey, voucher, onClick, extraClass) {
        var b = el('button', 'adm-btn ghost small' + (extraClass ? ' ' + extraClass : ''), tr(textKey));
        b.type = 'button';
        b.setAttribute('aria-label', tr(ariaKey, { code: voucher.code }));
        b.disabled = state.loading;
        if (onClick) {
            b.setAttribute('aria-haspopup', 'dialog');
            b.setAttribute('aria-controls', extraClass === 'vch-edit' ? 'vch-modal' : 'vch-confirm');
            b.addEventListener('click', function () { onClick(voucher, b); });
        }
        return b;
    }
    function voucherRow(v) {
        var row = el('tr');
        row.setAttribute('data-voucher-id', String(v.id));
        var code = el('td', 'vch-code');
        code.appendChild(el('span', 'vch-code-text', v.code == null ? DASH : String(v.code)));
        row.appendChild(code);
        row.appendChild(el('td', 'vch-label', v.label == null || v.label === '' ? DASH : String(v.label)));
        row.appendChild(linesCell(discountLines(v), 'vch-discount'));
        row.appendChild(linesCell(conditionLines(v), 'vch-conditions'));
        row.appendChild(linesCell(usageLines(v), 'vch-usage'));
        var status = el('td'); status.appendChild(statusPill(!!v.is_active)); row.appendChild(status);
        var td = el('td'), actions = el('div', 'adm-actions');
        if (state.canWrite) actions.appendChild(actionButton('admVch.edit', 'admVch.editAria', v, function (x, b) { openEdit(x, b); }, 'vch-edit'));
        if (state.canManage) {
            actions.appendChild(v.is_active
                ? actionButton('admVch.stop', 'admVch.stopAria', v, function (x, b) { openConfirm('stop', x, b); }, 'vch-stop')
                : actionButton('admVch.resume', 'admVch.resumeAria', v, function (x, b) { openConfirm('resume', x, b); }, 'vch-resume'));
            actions.appendChild(actionButton('admVch.delete', 'admVch.deleteAria', v, function (x, b) { openDelete(x, b); }, 'vch-delete'));
        }
        td.appendChild(actions); row.appendChild(td);
        return row;
    }
    function messageRow(key, retry) {
        var row = el('tr'), td = el('td', state.loading ? 'adm-loading' : 'adm-empty', tr(key));
        td.setAttribute('colspan', '7');
        if (retry) {
            var b = el('button', 'adm-btn ghost small sup-retry', tr('admVch.retry'));
            b.type = 'button';
            b.addEventListener('click', function () { loadList(state.page); });
            td.appendChild(b);
        }
        row.appendChild(td);
        return row;
    }
    function renderTable() {
        var body = $('vch-body');
        body.replaceChildren();
        body.setAttribute('aria-busy', String(state.loading));
        $('vch-add').hidden = !state.canWrite;
        $('vch-pager').hidden = !state.total;
        setText($('vch-page'), tr('adm.pgPage') + ' ' + state.page + ' / ' + Math.max(state.totalPages, 1));
        $('vch-prev').disabled = state.loading || state.error || state.page <= 1;
        $('vch-next').disabled = state.loading || state.error || state.page >= state.totalPages;
        if (state.loading) { body.appendChild(messageRow('com.loading')); return; }
        if (state.error) { body.appendChild(messageRow('admVch.loadError', true)); return; }
        if (!state.list || !state.list.length) {
            body.appendChild(messageRow(state.q || state.status !== 'all' ? 'admVch.noMatch' : 'admVch.empty'));
            return;
        }
        state.list.forEach(function (v) { body.appendChild(voucherRow(v)); });
    }

    var CONFIRM = {
        stop: { title: 'admVch.confirmStopTitle', msg: 'admVch.confirmStop', ok: 'admVch.stop', danger: true },
        resume: { title: 'admVch.confirmResumeTitle', msg: 'admVch.confirmResume', ok: 'admVch.resume', danger: false },
        'delete': { title: 'admVch.confirmDeleteTitle', msg: 'admVch.confirmDelete', ok: 'admVch.delete', danger: true }
    };
    function renderConfirm() {
        var c = state.confirm;
        if (!c) return;
        var spec = CONFIRM[c.action];
        setText($('vch-confirm-title'), tr(spec.title));
        setText($('vch-confirm-msg'), tr(c.orders > 0 ? 'admVch.confirmDeleteUsed' : spec.msg, { code: c.voucher.code, n: c.orders }));
        var ok = $('vch-confirm-ok');
        setText(ok, tr(c.busy ? 'admVch.working' : spec.ok));
        ok.classList.toggle('danger', spec.danger);
        ok.disabled = c.busy; $('vch-confirm-cancel').disabled = c.busy;
        var err = $('vch-confirm-err');
        var text = c.error ? tr(c.error) : '';
        setText(err, text);
        err.style.display = text ? 'block' : 'none';
    }
    function openConfirm(action, voucher, trigger, orders) {
        if (!allowed() || !state.canManage || state.confirm || state.modal || !state.list || state.list.indexOf(voucher) === -1) return;
        state.confirm = { action: action, voucher: voucher, orders: orders || 0, busy: false, error: null };
        confirmTrigger = trigger || null;
        renderConfirm();
        previousOverflow = document.body.style.overflow || '';
        document.body.style.overflow = 'hidden';
        $('vch-confirm').classList.add('open');
        $('vch-confirm-cancel').focus();
    }
    function openDelete(voucher, trigger) {
        if (!state.canManage) return Promise.resolve();
        return fetchDetail(voucher, function (fresh) {
            if (!isNum(fresh.used_in_orders)) { toast('admVch.err.generic'); return; }
            openConfirm('delete', voucher, trigger, fresh.used_in_orders);
        });
    }
    function restoreFocus(trigger) {
        var target = trigger && trigger.isConnected !== false ? trigger : document.querySelector('.adm-nav-item[data-nav="vouchers"]');
        if (target && target.focus) { try { target.focus(); } catch (e) { void e; } }
    }
    function closeConfirm(force) {
        var c = state.confirm;
        if (!c || (c.busy && !force)) return;
        state.confirm = null;
        $('vch-confirm').classList.remove('open');
        document.body.style.overflow = previousOverflow;
        var trigger = confirmTrigger; confirmTrigger = null;
        restoreFocus(trigger);
    }
    function submitConfirm() {
        var c = state.confirm;
        if (!c || c.busy || !state.canManage) return Promise.resolve();
        var access = accessEpoch, del = c.action === 'delete', url = '/api/admin/vouchers/' + encodeURIComponent(c.voucher.id);
        var options = del ? { method: 'DELETE' }
            : { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ is_active: c.action === 'resume' }) };
        c.busy = true; c.error = null; renderConfirm();
        return request(del ? url : url + '/status', options).then(function (x) {
            if (access !== accessEpoch || state.confirm !== c) return;
            c.busy = false;
            if (x.ok && x.body && x.body.status === 'ok') {
                closeConfirm(true);
                toast(del ? 'admVch.toastDeleted' : (c.action === 'resume' ? 'admVch.toastResumed' : 'admVch.toastStopped'), { code: c.voucher.code });
                var page = state.page;
                if (del && page > 1 && state.list && state.list.length <= 1) page -= 1;
                return loadList(page);
            }
            c.error = serverError(x.status, x.body, c.action);
            renderConfirm();
        }, function () {
            if (access !== accessEpoch || state.confirm !== c) return;
            c.busy = false; c.error = serverError(0, null, c.action); renderConfirm();
        });
    }

    function trap(e, controls, close) {
        if (e.key === 'Escape') { e.preventDefault(); close(); return; }
        if (e.key !== 'Tab') return;
        var list = controls().filter(function (n) { return n && !n.disabled && !n.hidden; });
        if (!list.length) { e.preventDefault(); return; }
        var first = list[0], last = list[list.length - 1], active = document.activeElement;
        if (list.indexOf(active) === -1 || (!e.shiftKey && active === last)) { e.preventDefault(); first.focus(); }
        else if (e.shiftKey && active === first) { e.preventDefault(); last.focus(); }
    }

    var FIELDS = ['code', 'percent_off', 'label', 'max_discount', 'audience', 'min_items', 'max_items', 'usage_limit', 'per_customer_limit'];
    var INT_RULES = {
        percent_off: { min: 1, max: 50, zero: false },
        max_discount: { min: 1, max: 100000000, zero: true },
        min_items: { min: 1, max: 999, zero: true },
        max_items: { min: 1, max: 999, zero: true },
        usage_limit: { min: 1, max: 1000000, zero: true },
        per_customer_limit: { min: 1, max: 1000000, zero: true }
    };
    var CODE_RE = /^[A-Z0-9]{3,30}$/;
    var PARTIAL_NUMBER_RE = /^[-+.eE]+$/;
    var LABEL_MAX = 120;
    var modalTrigger = null, modalOverflow = '', detailEpoch = 0;

    function normalizeCode(raw) { return String(raw == null ? '' : raw).replace(/\s+/g, '').toUpperCase(); }
    function input(f) { return $('vch-f-' + f); }
    function intOf(raw) {
        var s = String(raw == null ? '' : raw).trim();
        return /^-?\d+$/.test(s) ? Number(s) : null;
    }
    function isBlank(f, value) {
        var s = String(value == null ? '' : value).trim();
        return s === '' || (!!INT_RULES[f] && PARTIAL_NUMBER_RE.test(s));
    }
    function readForm() {
        var out = {};
        FIELDS.forEach(function (f) { out[f] = input(f).value == null ? '' : String(input(f).value); });
        return out;
    }
    function validateVoucher(raw, fields) {
        var errors = {};
        fields.forEach(function (f) {
            var value = raw[f] == null ? '' : String(raw[f]);
            if (f === 'audience') {
                if (AUDIENCES.indexOf(value) === -1) errors.audience = { key: 'admVch.v.audience' };
                return;
            }
            if (isBlank(f, value)) { errors[f] = { key: 'admVch.v.required' }; return; }
            if (f === 'code') {
                if (!CODE_RE.test(normalizeCode(value))) errors.code = { key: 'admVch.v.code' };
            } else if (f === 'label') {
                if (value.trim().length > LABEL_MAX) errors.label = { key: 'admVch.v.label', params: { max: LABEL_MAX } };
            } else {
                var rule = INT_RULES[f], n = intOf(value);
                var ok = n !== null && Number.isSafeInteger(n) && ((rule.zero && n === 0) || (n >= rule.min && n <= rule.max));
                if (!ok) errors[f] = { key: 'admVch.v.int', params: { min: rule.zero ? 0 : rule.min, max: rule.max } };
            }
        });
        if (fields.indexOf('min_items') !== -1 && fields.indexOf('max_items') !== -1 && !errors.min_items && !errors.max_items) {
            var lo = intOf(raw.min_items), hi = intOf(raw.max_items);
            if (lo !== null && hi !== null && lo !== 0 && hi !== 0 && lo > hi) errors.max_items = { key: 'admVch.v.itemsOrder' };
        }
        return errors;
    }
    function toPayload(raw, fields) {
        var out = {};
        FIELDS.forEach(function (f) {
            if (fields.indexOf(f) === -1) return;
            if (f === 'code') out.code = normalizeCode(raw.code);
            else if (f === 'label') out.label = String(raw.label).trim();
            else if (f === 'audience') out.audience = raw.audience;
            else {
                var n = Number(String(raw[f]).trim());
                out[f] = INT_RULES[f].zero && n === 0 ? null : n;
            }
        });
        return out;
    }
    function changedFields(payload, original) {
        var out = {};
        Object.keys(payload).forEach(function (f) {
            var before = original[f] === undefined ? null : original[f];
            if (payload[f] !== before) out[f] = payload[f];
        });
        return out;
    }
    function editableFields(m) {
        return m.mode === 'create' ? FIELDS.slice() : FIELDS.filter(function (f) { return f !== 'code'; });
    }
    function fillForm(v) {
        FIELDS.forEach(function (f) {
            var value = v ? v[f] : null;
            if (f === 'audience') input(f).value = v && value ? value : 'all';
            else if (v && INT_RULES[f] && INT_RULES[f].zero) input(f).value = value == null ? '0' : String(value);
            else input(f).value = value == null ? '' : String(value);
        });
    }
    function renderModalErrors() {
        var m = state.modal, errors = (m && m.errors) || {};
        FIELDS.forEach(function (f) {
            var box = $('vch-e-' + f), err = errors[f];
            input(f).setAttribute('aria-invalid', err ? 'true' : 'false');
            box.hidden = !err;
            setText(box, err ? tr(err.key, err.params) : '');
        });
        var general = $('vch-modal-err');
        setText(general, m && m.general ? tr(m.general) : '');
        general.style.display = m && m.general ? 'block' : 'none';
    }
    function renderModal() {
        var m = state.modal;
        if (!m) return;
        var edit = m.mode === 'edit', open = editableFields(m);
        setText($('vch-modal-title'), edit ? tr('admVch.modalEdit', { code: m.voucher.code }) : tr('admVch.modalAdd'));
        var code = input('code');
        code.readOnly = edit;
        code.setAttribute('aria-readonly', edit ? 'true' : 'false');
        FIELDS.forEach(function (f) { if (f !== 'code') input(f).disabled = m.saving || open.indexOf(f) === -1; });
        code.disabled = m.saving;
        var save = $('vch-save');
        save.disabled = m.saving;
        setText(save, tr(m.saving ? 'admVch.saving' : 'admVch.save'));
        $('vch-cancel').disabled = m.saving;
        $('vch-modal').setAttribute('aria-busy', String(m.saving));
        renderModalErrors();
    }
    function openModal(mode, voucher, trigger) {
        if (!allowed() || !state.canWrite || state.modal || state.confirm) return;
        if (mode === 'edit' && !voucher) return;
        state.modal = { mode: mode, voucher: voucher || null, saving: false, errors: {}, general: null };
        modalTrigger = trigger || null;
        fillForm(mode === 'edit' ? voucher : null);
        state.modal.original = mode === 'edit' ? toPayload(readForm(), editableFields(state.modal)) : null;
        renderModal();
        modalOverflow = document.body.style.overflow || '';
        document.body.style.overflow = 'hidden';
        $('vch-modal').classList.add('open');
        input(mode === 'edit' ? 'label' : 'code').focus();
    }
    function fetchDetail(voucher, done) {
        if (!allowed() || state.modal || state.confirm || state.opening) return Promise.resolve();
        var access = accessEpoch, epoch = ++detailEpoch;
        state.opening = true;
        return request('/api/admin/vouchers/' + encodeURIComponent(voucher.id)).then(function (x) {
            if (access !== accessEpoch || epoch !== detailEpoch) return;
            state.opening = false;
            if (x.ok && x.body && x.body.voucher) { done(x.body.voucher); return; }
            toast(serverError(x.status, x.body, 'load'));
            if (x.status === 404) return loadList(state.page);
        }, function () {
            if (access !== accessEpoch || epoch !== detailEpoch) return;
            state.opening = false;
            toast(serverError(0, null, 'load'));
        });
    }
    function openEdit(voucher, trigger) {
        if (!state.canWrite) return Promise.resolve();
        return fetchDetail(voucher, function (fresh) { openModal('edit', fresh, trigger); });
    }
    function closeModal(force) {
        var m = state.modal;
        if (!m || (m.saving && !force)) return;
        state.modal = null;
        $('vch-modal').classList.remove('open');
        $('vch-modal').setAttribute('aria-busy', 'false');
        renderModalErrors();
        document.body.style.overflow = modalOverflow;
        var trigger = modalTrigger; modalTrigger = null;
        restoreFocus(trigger);
    }
    function firstInvalid(errors) {
        for (var i = 0; i < FIELDS.length; i++) if (errors[FIELDS[i]]) return FIELDS[i];
        return null;
    }
    function submitModal(e) {
        if (e && e.preventDefault) e.preventDefault();
        var m = state.modal;
        if (!m || m.saving || !state.canWrite) return Promise.resolve();
        var fields = editableFields(m), raw = readForm();
        m.errors = validateVoucher(raw, fields); m.general = null;
        var bad = firstInvalid(m.errors);
        if (bad) { renderModal(); input(bad).focus(); return Promise.resolve(); }
        var edit = m.mode === 'edit', payload = toPayload(raw, fields);
        var body = edit ? changedFields(payload, m.original) : payload;
        if (edit && !Object.keys(body).length) { m.general = 'admVch.noChanges'; renderModal(); return Promise.resolve(); }
        var access = accessEpoch;
        m.saving = true; renderModal();
        return request(edit ? '/api/admin/vouchers/' + encodeURIComponent(m.voucher.id) : '/api/admin/vouchers', {
            method: edit ? 'PUT' : 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body)
        }).then(function (x) {
            if (access !== accessEpoch || state.modal !== m) return;
            m.saving = false;
            if (x.ok && x.body && x.body.voucher) {
                closeModal(true);
                toast(edit ? 'admVch.toastUpdated' : 'admVch.toastCreated', { code: x.body.voucher.code });
                return loadList(edit ? state.page : 1);
            }
            var key = serverError(x.status, x.body, edit ? 'update' : 'create');
            var field = x.body && typeof x.body.field === 'string' && FIELDS.indexOf(x.body.field) !== -1 ? x.body.field : null;
            if (field && field !== 'code' && fields.indexOf(field) === -1) field = null;
            if (field) m.errors[field] = { key: key }; else m.general = key;
            renderModal();
            if (field) input(field).focus();
        }, function () {
            if (access !== accessEpoch || state.modal !== m) return;
            m.saving = false; m.general = serverError(0, null, edit ? 'update' : 'create'); renderModal();
        });
    }
    function modalControls() {
        return FIELDS.map(input).concat([$('vch-cancel'), $('vch-save')]);
    }
    function fieldOf(node) {
        for (var i = 0; i < FIELDS.length; i++) if (input(FIELDS[i]) === node) return FIELDS[i];
        return null;
    }
    function onFieldEdit(e) {
        var m = state.modal, f = e ? fieldOf(e.target) : null;
        if (f === 'code') normalizeCodeInput();
        if (m && f && m.errors && m.errors[f]) { delete m.errors[f]; renderModalErrors(); }
    }
    function normalizeCodeInput() {
        var node = input('code'), value = node.value == null ? '' : String(node.value), next = normalizeCode(value);
        if (next !== value) {
            var caret = typeof node.selectionStart === 'number' ? normalizeCode(value.slice(0, node.selectionStart)).length : next.length;
            node.value = next;
            if (typeof node.setSelectionRange === 'function') { try { node.setSelectionRange(caret, caret); } catch (err) { void err; } }
        }
    }

    window.BreezeAdminVouchers = Object.freeze({
        load: function (page, perms) {
            state.perms = Array.isArray(perms) ? perms.slice() : [];
            state.canWrite = state.perms.indexOf('voucher:write') !== -1;
            state.canManage = state.perms.indexOf('voucher:manage') !== -1;
            if (state.perms.indexOf('voucher:read') === -1) { renderTable(); return Promise.resolve(); }
            return loadList(Number.isInteger(page) && page > 0 ? page : 1);
        },
        reset: function () {
            accessEpoch++; listEpoch++; detailEpoch++;
            closeModal(true); closeConfirm(true);
            state = freshState();
            $('vch-q').value = ''; $('vch-status').value = 'all';
            renderTable();
        },
        util: Object.freeze({ listUrl: listUrl, serverError: serverError, discountLines: discountLines, conditionLines: conditionLines,
            usageLines: usageLines, lineText: lineText, normalizeCode: normalizeCode, validateVoucher: validateVoucher,
            toPayload: toPayload, changedFields: changedFields })
    });

    document.addEventListener('DOMContentLoaded', function () {
        renderTable();
        $('vch-search-form').addEventListener('submit', function (e) {
            if (e && e.preventDefault) e.preventDefault();
            state.q = ($('vch-q').value || '').trim();
            loadList(1);
        });
        $('vch-status').addEventListener('change', function () { state.status = $('vch-status').value || 'all'; loadList(1); });
        $('vch-prev').addEventListener('click', function () { if (!$('vch-prev').disabled) loadList(state.page - 1); });
        $('vch-next').addEventListener('click', function () { if (!$('vch-next').disabled) loadList(state.page + 1); });
        $('vch-confirm-cancel').addEventListener('click', function () { closeConfirm(); });
        $('vch-confirm-ok').addEventListener('click', submitConfirm);
        $('vch-confirm').addEventListener('click', function (e) { if (e.target === $('vch-confirm')) closeConfirm(); });
        $('vch-confirm').addEventListener('keydown', function (e) {
            trap(e, function () { return [$('vch-confirm-cancel'), $('vch-confirm-ok')]; }, function () { closeConfirm(); });
        });
        $('vch-add').addEventListener('click', function () { openModal('create', null, $('vch-add')); });
        $('vch-form').addEventListener('submit', submitModal);
        $('vch-form').addEventListener('input', onFieldEdit);
        $('vch-form').addEventListener('change', onFieldEdit);
        $('vch-cancel').addEventListener('click', function () { closeModal(); });
        $('vch-modal').addEventListener('click', function (e) { if (e.target === $('vch-modal')) closeModal(); });
        $('vch-modal').addEventListener('keydown', function (e) { trap(e, modalControls, function () { closeModal(); }); });
        document.addEventListener('langchange', function () { renderTable(); renderConfirm(); renderModal(); });
    });
})();
