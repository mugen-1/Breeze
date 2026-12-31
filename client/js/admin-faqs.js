(function () {
    'use strict';
    var $ = function (id) { return document.getElementById(id); };
    var PAGE_SIZE = 20;
    var DASH = '—';
    var GROUPS = ['returns', 'shipping', 'orders', 'shopping', 'account'];
    var FIELDS = ['group_code', 'display_order', 'question_vi', 'answer_vi', 'question_en', 'answer_en'];
    var TEXT_MAX = { question_vi: 300, answer_vi: 2000, question_en: 300, answer_en: 2000 };
    var OPTIONAL = ['question_en', 'answer_en'];
    var ORDER_MAX = 9999;

    function tr(key, params) { return typeof t === 'function' ? t(key, params) : key; }
    function setText(node, value) { node.textContent = value == null ? '' : String(value); return node; }
    function el(tag, className, text) {
        var node = document.createElement(tag);
        if (className) node.className = className;
        if (text !== undefined) setText(node, text);
        return node;
    }
    function textOr(value) { return value == null || value === '' ? DASH : String(value); }
    function groupLabel(code) { return GROUPS.indexOf(code) !== -1 ? tr('faq.group.' + code) : textOr(code); }

    var ERROR_KEYS = { FAQ_NOT_FOUND: 'admFaq.err.notFound', FAQ_INVALID_INPUT: 'admFaq.err.invalid' };
    function serverError(status, body, action) {
        var code = body && typeof body.code === 'string' ? body.code : '';
        if (Object.prototype.hasOwnProperty.call(ERROR_KEYS, code)) return ERROR_KEYS[code];
        if (status === 403) return 'admFaq.err.forbidden';
        if (action === 'load') return 'admFaq.err.load';
        if (action === 'delete') return 'admFaq.err.delete';
        return 'admFaq.err.save';
    }
    function listUrl(page, q, group) {
        var parts = ['page=' + page, 'limit=' + PAGE_SIZE];
        if (group) parts.push('group=' + encodeURIComponent(group));
        if (q) parts.push('q=' + encodeURIComponent(q));
        return '/api/admin/faqs?' + parts.join('&');
    }

    var state = freshState();
    var accessEpoch = 0, listEpoch = 0, detailEpoch = 0;
    var confirmTrigger = null, confirmOverflow = '', modalTrigger = null, modalOverflow = '';
    function freshState() {
        return { perms: [], canWrite: false, canDelete: false, list: null, page: 1, total: 0, totalPages: 0, group: '', q: '',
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
    function toast(key, ok) { if (typeof window.ProfileToast === 'function') window.ProfileToast(tr(key), ok); }

    function loadList(nextPage) {
        if (!allowed()) return Promise.resolve();
        var epoch = ++listEpoch, access = accessEpoch;
        detailEpoch++; state.opening = false;
        state.page = Number.isInteger(nextPage) && nextPage > 0 ? nextPage : state.page;
        state.loading = true; state.error = false; state.list = null;
        renderTable();
        return request(listUrl(state.page, state.q, state.group)).then(function (x) {
            if (epoch !== listEpoch || access !== accessEpoch || !allowed()) return;
            if (!x.ok || !x.body || !Array.isArray(x.body.faqs)) throw new Error('faq-list-failed');
            state.list = x.body.faqs; state.page = x.body.page; state.total = x.body.total; state.totalPages = x.body.totalPages;
            state.loading = false; renderTable();
        }).catch(function () {
            if (epoch !== listEpoch || access !== accessEpoch || !allowed()) return;
            state.loading = false; state.error = true; renderTable();
        });
    }
    function actionButton(textKey, ariaKey, faq, dialogId, onClick) {
        var b = el('button', 'adm-btn ghost small', tr(textKey));
        b.type = 'button';
        b.setAttribute('aria-label', tr(ariaKey, { question: textOr(faq.question_vi) }));
        b.setAttribute('aria-haspopup', 'dialog');
        b.setAttribute('aria-controls', dialogId);
        b.addEventListener('click', function () { onClick(faq, b); });
        return b;
    }
    function faqRow(faq) {
        var row = el('tr');
        row.setAttribute('data-faq-id', String(faq.id));
        row.appendChild(el('td', 'faq-group', groupLabel(faq.group_code)));
        row.appendChild(el('td', 'num', textOr(faq.display_order)));
        row.appendChild(el('td', 'faq-question', textOr(faq.question_vi)));
        var answer = el('td', 'faq-answer');
        answer.appendChild(el('div', 'faq-answer-text', textOr(faq.answer_vi)));
        row.appendChild(answer);
        var td = el('td'), actions = el('div', 'adm-actions');
        if (state.canWrite) actions.appendChild(actionButton('admFaq.edit', 'admFaq.editAria', faq, 'faq-modal', openEdit));
        if (state.canDelete) actions.appendChild(actionButton('admFaq.delete', 'admFaq.deleteAria', faq, 'faq-confirm', openConfirm));
        td.appendChild(actions); row.appendChild(td);
        return row;
    }
    function messageRow(key, retry) {
        var row = el('tr'), td = el('td', state.loading ? 'adm-loading' : 'adm-empty', tr(key));
        td.setAttribute('colspan', '5');
        if (retry) {
            var b = el('button', 'adm-btn ghost small sup-retry', tr('admFaq.retry'));
            b.type = 'button';
            b.addEventListener('click', function () { loadList(state.page); });
            td.appendChild(b);
        }
        row.appendChild(td);
        return row;
    }
    function renderTable() {
        var body = $('faq-body');
        body.replaceChildren();
        body.setAttribute('aria-busy', String(state.loading));
        $('faq-add').hidden = !state.canWrite;
        $('faq-pager').hidden = !state.total;
        setText($('faq-page'), tr('adm.pgPage') + ' ' + state.page + ' / ' + Math.max(state.totalPages, 1));
        $('faq-prev').disabled = state.loading || state.error || state.page <= 1;
        $('faq-next').disabled = state.loading || state.error || state.page >= state.totalPages;
        if (state.loading) { body.appendChild(messageRow('com.loading')); return; }
        if (state.error) { body.appendChild(messageRow('admFaq.loadError', true)); return; }
        if (!state.list || !state.list.length) {
            body.appendChild(messageRow(state.q || state.group ? 'admFaq.noMatch' : 'admFaq.empty'));
            return;
        }
        state.list.forEach(function (faq) { body.appendChild(faqRow(faq)); });
    }

    function focusNode(node) { if (node && node.focus) { try { node.focus(); } catch (e) { void e; } } }
    function restoreFocus(trigger) {
        focusNode(trigger && trigger.isConnected !== false ? trigger : document.querySelector('.adm-nav-item[data-nav="faqs"]'));
    }
    function refocusAfterReload(id) {
        var active = document.activeElement;
        if (!allowed() || state.modal || state.confirm || state.loading || (active && active !== document.body)) return;
        var row = $('faq-body').querySelector('tr[data-faq-id="' + Number(id) + '"]');
        focusNode((row && row.querySelector('button')) || $('faq-add'));
    }
    function pageAfterRemoval() {
        return state.page > 1 && state.list && state.list.length <= 1 ? state.page - 1 : state.page;
    }

    function renderConfirm() {
        var c = state.confirm;
        if (!c) return;
        setText($('faq-confirm-title'), tr('admFaq.confirmTitle'));
        setText($('faq-confirm-msg'), tr('admFaq.confirmDelete', { question: textOr(c.faq.question_vi) }));
        var ok = $('faq-confirm-ok'), err = $('faq-confirm-err');
        setText(ok, tr(c.busy ? 'admFaq.deleting' : 'admFaq.delete'));
        ok.disabled = c.busy; $('faq-confirm-cancel').disabled = c.busy;
        $('faq-confirm').setAttribute('aria-busy', String(c.busy));
        setText(err, c.error ? tr(c.error) : '');
        err.style.display = c.error ? 'block' : 'none';
    }
    function openConfirm(faq, trigger) {
        if (!allowed() || !state.canDelete || state.confirm || state.modal || state.opening) return;
        if (!state.list || state.list.indexOf(faq) === -1) return;
        state.confirm = { faq: faq, busy: false, error: null };
        confirmTrigger = trigger || null;
        renderConfirm();
        confirmOverflow = document.body.style.overflow || '';
        document.body.style.overflow = 'hidden';
        $('faq-confirm').classList.add('open');
        $('faq-confirm-cancel').focus();
    }
    function closeConfirm(force) {
        var c = state.confirm;
        if (!c || (c.busy && !force)) return;
        state.confirm = null;
        $('faq-confirm').classList.remove('open');
        $('faq-confirm').setAttribute('aria-busy', 'false');
        document.body.style.overflow = confirmOverflow;
        var trigger = confirmTrigger; confirmTrigger = null;
        restoreFocus(trigger);
    }
    function submitConfirm() {
        var c = state.confirm;
        if (!c || c.busy || !state.canDelete) return Promise.resolve();
        var access = accessEpoch;
        c.busy = true; c.error = null; renderConfirm();
        return request('/api/admin/faqs/' + encodeURIComponent(c.faq.id), { method: 'DELETE' }).then(function (x) {
            if (access !== accessEpoch || state.confirm !== c) return;
            c.busy = false;
            var done = x.ok && x.body && x.body.status === 'ok';
            if (done || x.status === 404) {
                closeConfirm(true);
                if (done) toast('admFaq.toastDeleted'); else toast('admFaq.err.notFound', false);
                return loadList(pageAfterRemoval()).then(function () { refocusAfterReload(c.faq.id); });
            }
            c.error = serverError(x.status, x.body, 'delete');
            renderConfirm();
        }, function () {
            if (access !== accessEpoch || state.confirm !== c) return;
            c.busy = false; c.error = serverError(0, null, 'delete'); renderConfirm();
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

    function input(f) { return $('faq-f-' + f); }
    function readForm() {
        var out = {};
        FIELDS.forEach(function (f) { out[f] = input(f).value == null ? '' : String(input(f).value); });
        return out;
    }
    function cleanText(raw) { return String(raw == null ? '' : raw).replace(/\r\n?/g, '\n').trim(); }
    function validateFaq(raw) {
        var errors = {};
        FIELDS.forEach(function (f) {
            var value = cleanText(raw[f]);
            if (!value) {
                if (OPTIONAL.indexOf(f) === -1) errors[f] = { key: 'admFaq.v.required' };
            } else if (f === 'group_code') {
                if (GROUPS.indexOf(value) === -1) errors[f] = { key: 'admFaq.v.group' };
            } else if (f === 'display_order') {
                if (!/^\d+$/.test(value) || Number(value) > ORDER_MAX) errors[f] = { key: 'admFaq.v.order', params: { max: ORDER_MAX } };
            } else if (value.length > TEXT_MAX[f]) {
                errors[f] = { key: 'admFaq.v.max', params: { max: TEXT_MAX[f] } };
            }
        });
        return errors;
    }
    function toPayload(raw) {
        var out = {};
        FIELDS.forEach(function (f) {
            var value = cleanText(raw[f]);
            if (f === 'display_order') out[f] = Number(value);
            else out[f] = value === '' && OPTIONAL.indexOf(f) !== -1 ? null : value;
        });
        return out;
    }
    function samePayload(a, b) { return FIELDS.every(function (f) { return a[f] === b[f]; }); }
    function fillForm(faq) {
        FIELDS.forEach(function (f) { input(f).value = !faq || faq[f] == null ? '' : String(faq[f]); });
    }
    function renderModalErrors() {
        var m = state.modal, errors = (m && m.errors) || {};
        FIELDS.forEach(function (f) {
            var box = $('faq-e-' + f), err = errors[f];
            input(f).setAttribute('aria-invalid', err ? 'true' : 'false');
            box.hidden = !err;
            setText(box, err ? tr(err.key, err.params) : '');
        });
        var general = $('faq-modal-err');
        setText(general, m && m.general ? tr(m.general) : '');
        general.style.display = m && m.general ? 'block' : 'none';
    }
    function renderModal() {
        var m = state.modal;
        if (!m) return;
        setText($('faq-modal-title'), tr(m.mode === 'edit' ? 'admFaq.modalEdit' : 'admFaq.modalAdd'));
        FIELDS.forEach(function (f) { input(f).disabled = m.saving; });
        var save = $('faq-save');
        save.disabled = m.saving;
        setText(save, tr(m.saving ? 'admFaq.saving' : 'admFaq.save'));
        $('faq-cancel').disabled = m.saving;
        $('faq-modal').setAttribute('aria-busy', String(m.saving));
        renderModalErrors();
    }
    function openModal(mode, faq, trigger) {
        if (!allowed() || !state.canWrite || state.modal || state.confirm) return;
        state.modal = { mode: mode, id: faq ? faq.id : null, original: null, saving: false, errors: {}, general: null };
        modalTrigger = trigger || null;
        fillForm(faq);
        if (faq) state.modal.original = toPayload(readForm());
        renderModal();
        modalOverflow = document.body.style.overflow || '';
        document.body.style.overflow = 'hidden';
        $('faq-modal').classList.add('open');
        $('faq-form').scrollTop = 0;
        input('group_code').focus();
    }
    function openEdit(faq, trigger) {
        if (!allowed() || !state.canWrite || state.modal || state.confirm || state.opening) return Promise.resolve();
        var access = accessEpoch, epoch = ++detailEpoch;
        state.opening = true;
        return request('/api/admin/faqs/' + encodeURIComponent(faq.id)).then(function (x) {
            if (access !== accessEpoch || epoch !== detailEpoch) return;
            state.opening = false;
            if (x.ok && x.body && x.body.faq) { openModal('edit', x.body.faq, trigger); return; }
            toast(serverError(x.status, x.body, 'load'), false);
            if (x.status === 404) return loadList(pageAfterRemoval()).then(function () { refocusAfterReload(faq.id); });
        }, function () {
            if (access !== accessEpoch || epoch !== detailEpoch) return;
            state.opening = false;
            toast(serverError(0, null, 'load'), false);
        });
    }
    function closeModal(force) {
        var m = state.modal;
        if (!m || (m.saving && !force)) return;
        state.modal = null;
        $('faq-modal').classList.remove('open');
        $('faq-modal').setAttribute('aria-busy', 'false');
        renderModalErrors();
        document.body.style.overflow = modalOverflow;
        var trigger = modalTrigger; modalTrigger = null;
        restoreFocus(trigger);
    }
    function submitModal(e) {
        if (e && e.preventDefault) e.preventDefault();
        var m = state.modal;
        if (!m || m.saving || !state.canWrite) return Promise.resolve();
        var raw = readForm(), edit = m.mode === 'edit';
        m.errors = validateFaq(raw); m.general = null;
        var bad = FIELDS.filter(function (f) { return m.errors[f]; })[0];
        if (bad) { renderModal(); input(bad).focus(); return Promise.resolve(); }
        var payload = toPayload(raw);
        if (edit && samePayload(payload, m.original)) { m.general = 'admFaq.noChanges'; renderModal(); return Promise.resolve(); }
        var access = accessEpoch;
        m.saving = true; renderModal();
        return request(edit ? '/api/admin/faqs/' + encodeURIComponent(m.id) : '/api/admin/faqs', {
            method: edit ? 'PUT' : 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload)
        }).then(function (x) {
            if (access !== accessEpoch || state.modal !== m) return;
            m.saving = false;
            if (x.ok && x.body && x.body.faq) {
                closeModal(true);
                toast(edit ? 'admFaq.toastUpdated' : 'admFaq.toastCreated');
                return loadList(edit ? state.page : 1).then(function () { if (edit) refocusAfterReload(m.id); });
            }
            var key = serverError(x.status, x.body, 'save');
            var field = x.body && FIELDS.indexOf(x.body.field) !== -1 ? x.body.field : null;
            if (field) m.errors[field] = { key: key }; else m.general = key;
            renderModal();
            if (field) input(field).focus();
        }, function () {
            if (access !== accessEpoch || state.modal !== m) return;
            m.saving = false; m.general = serverError(0, null, 'save'); renderModal();
        });
    }
    function onFieldEdit(e) {
        var m = state.modal;
        if (!m || !e) return;
        FIELDS.forEach(function (f) {
            if (input(f) === e.target && m.errors[f]) { delete m.errors[f]; renderModalErrors(); }
        });
    }

    window.BreezeAdminFaqs = Object.freeze({
        load: function (page, perms) {
            state.perms = Array.isArray(perms) ? perms.slice() : [];
            state.canWrite = state.perms.indexOf('faq:write') !== -1;
            state.canDelete = state.perms.indexOf('faq:delete') !== -1;
            if (state.perms.indexOf('faq:read') === -1) { renderTable(); return Promise.resolve(); }
            return loadList(Number.isInteger(page) && page > 0 ? page : 1);
        },
        reset: function () {
            accessEpoch++; listEpoch++; detailEpoch++;
            closeModal(true); closeConfirm(true);
            state = freshState();
            $('faq-q').value = ''; $('faq-group').value = '';
            fillForm(null);
            renderTable();
        },
        util: Object.freeze({ GROUPS: Object.freeze(GROUPS.slice()), listUrl: listUrl, serverError: serverError,
            validateFaq: validateFaq, toPayload: toPayload })
    });

    document.addEventListener('DOMContentLoaded', function () {
        renderTable();
        $('faq-search-form').addEventListener('submit', function (e) {
            if (e && e.preventDefault) e.preventDefault();
            state.q = ($('faq-q').value || '').trim();
            loadList(1);
        });
        $('faq-group').addEventListener('change', function () { state.group = $('faq-group').value || ''; loadList(1); });
        $('faq-prev').addEventListener('click', function () { if (!$('faq-prev').disabled) loadList(state.page - 1); });
        $('faq-next').addEventListener('click', function () { if (!$('faq-next').disabled) loadList(state.page + 1); });
        $('faq-add').addEventListener('click', function () { openModal('create', null, $('faq-add')); });
        $('faq-form').addEventListener('submit', submitModal);
        $('faq-form').addEventListener('input', onFieldEdit);
        $('faq-form').addEventListener('change', onFieldEdit);
        $('faq-cancel').addEventListener('click', function () { closeModal(); });
        $('faq-modal').addEventListener('click', function (e) { if (e.target === $('faq-modal')) closeModal(); });
        $('faq-modal').addEventListener('keydown', function (e) {
            trap(e, function () { return FIELDS.map(input).concat([$('faq-cancel'), $('faq-save')]); }, function () { closeModal(); });
        });
        $('faq-confirm-cancel').addEventListener('click', function () { closeConfirm(); });
        $('faq-confirm-ok').addEventListener('click', submitConfirm);
        $('faq-confirm').addEventListener('click', function (e) { if (e.target === $('faq-confirm')) closeConfirm(); });
        $('faq-confirm').addEventListener('keydown', function (e) {
            trap(e, function () { return [$('faq-confirm-cancel'), $('faq-confirm-ok')]; }, function () { closeConfirm(); });
        });
        document.addEventListener('langchange', function () { renderTable(); renderConfirm(); renderModal(); });
    });
})();
