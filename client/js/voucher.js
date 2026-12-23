(function () {
    'use strict';

    var block = document.getElementById('voucher-block');
    if (!block) return;

    function id(x) { return document.getElementById(x); }
    var lineBtn = id('voucher-line');
    var input = id('voucher-code');
    var applyBtn = id('voucher-apply');
    var wrap = block.querySelector('.voucher-input-wrap');
    var msgEl = id('voucher-msg');
    var chipCode = id('voucher-chip-code');
    var removeBtn = id('voucher-remove');
    var discAmount = id('voucher-discount-amount');

    var SS_KEY = 'breeze_voucher';
    var VND = new Intl.NumberFormat('vi-VN');
    function num(n) { return VND.format(Math.round(Number(n) || 0)); }
    function money(n) { return num(n) + '₫'; }
    function normalize(v) { return String(v || '').replace(/\s+/g, '').toUpperCase(); }

    var applied = null;
    var curSubtotal = 0;
    var curShip = 0;
    var debTimer = null;
    var liveCtrl = null;
    var refreshTimer = null;
    var busy = false;
    var holdTimer = null;

    var listBox = id('voucher-list-box');
    var listEl = id('voucher-list');
    var listMsg = id('voucher-list-msg');
    var LIST_DELAY_MS = 300;
    var REASON_KEYS = {
        NOT_FIRST_ORDER: 'co.vlNotFirstOrder',
        RETURNING_ONLY: 'co.vlReturningOnly',
        TOO_FEW_ITEMS: 'co.vlTooFewItems',
        TOO_MANY_ITEMS: 'co.vlTooManyItems',
        MIN_SUBTOTAL: 'co.vlMinSubtotal',
        USAGE_LIMIT: 'co.vlUsageLimit',
        CUSTOMER_LIMIT: 'co.vlCustomerLimit',
        EMPTY_CART: 'co.vlEmptyCart',
        NOT_ELIGIBLE: 'co.vlNotEligible'
    };
    var signedIn = false;
    var available = [];
    var listFailed = false;
    var listNote = '';
    var listSeq = 0;
    var listTimer = null;
    var cartKey = null;

    function setState(s) {
        block.dataset.state = s;
        lineBtn.setAttribute('aria-expanded', s === 'expanded' ? 'true' : 'false');
        lineBtn.disabled = (s === 'applied');
    }
    function setWrapClass(cls) {
        wrap.classList.remove('is-loading', 'is-valid', 'is-invalid');
        if (cls) wrap.classList.add(cls);
    }
    function setMsg(text, kind) {
        msgEl.textContent = text || '';
        msgEl.classList.remove('is-err', 'is-ok');
        if (text && kind) msgEl.classList.add(kind === 'ok' ? 'is-ok' : 'is-err');
    }
    function updateApplyDisabled() {
        applyBtn.disabled = busy || normalize(input.value).length === 0;
    }

    function heldTokenFor(code) {
        if (!applied || applied.code !== code || !applied.holdToken) return null;
        return applied.holdExpiresAt != null && applied.holdExpiresAt > Date.now() ? applied.holdToken : null;
    }
    function priceHoldToken() {
        return window.BreezeCheckout && typeof window.BreezeCheckout.priceHoldToken === 'function'
            ? window.BreezeCheckout.priceHoldToken() : null;
    }
    function callValidate(code, signal) {
        if (!(window.AuthHelper && typeof window.AuthHelper.apiFetch === 'function')) {
            return Promise.reject(new Error('NO_AUTH'));
        }
        var body = { code: code };
        var hold = priceHoldToken();
        if (hold) body.priceHoldToken = hold;
        var voucherHold = heldTokenFor(code);
        if (voucherHold) body.voucherHoldToken = voucherHold;
        return window.AuthHelper.apiFetch('/api/vouchers/validate', {
            method: 'POST',
            body: JSON.stringify(body),
            signal: signal
        }).then(function (res) {
            if (res.status === 429) {
                return { valid: false, reason: 'RATE', message: t('co.vcRate') };
            }
            return res.json().catch(function () {
                return { valid: false, reason: 'ERR', message: t('co.vcCheckErr') };
            });
        });
    }

    function renderTotals() {
        var discount = applied ? Math.min(Math.round(applied.discountAmount || 0), curSubtotal) : 0;
        var total = Math.max(0, curSubtotal - discount + curShip);
        discAmount.textContent = '−' + money(discount);
        var t1 = id('co-oi-total'); if (t1) t1.textContent = money(total);
        var t2 = id('co-total'); if (t2) t2.textContent = num(total);
        var t3 = id('co-total-btn'); if (t3) t3.textContent = num(total);
    }

    function make(tag, cls, text) {
        var node = document.createElement(tag);
        if (cls) node.className = cls;
        if (text != null) node.textContent = text;
        return node;
    }
    function discountText(v) {
        return v.maxDiscount == null
            ? t('co.vlPercent', { percent: v.percentOff })
            : t('co.vlPercentMax', { percent: v.percentOff, amount: money(v.maxDiscount) });
    }
    function conditionText(v) {
        var parts = [];
        if (v.audience === 'new') parts.push(t('co.vlAudNew'));
        if (v.audience === 'returning') parts.push(t('co.vlAudReturning'));
        if (v.minItems != null && v.maxItems != null) parts.push(t('co.vlItemsRange', { min: v.minItems, max: v.maxItems }));
        else if (v.minItems != null) parts.push(t('co.vlItemsMin', { n: v.minItems }));
        else if (v.maxItems != null) parts.push(t('co.vlItemsMax', { n: v.maxItems }));
        return parts.join(' · ');
    }
    function reasonText(v) {
        return t(REASON_KEYS[v.reason] || 'co.vcInvalid', {
            n: v.reason === 'TOO_MANY_ITEMS' ? v.maxItems : v.missing,
            amount: money(v.missing)
        });
    }
    function listItem(v) {
        var isApplied = !!applied && applied.code === v.code;
        var usable = isApplied || v.eligible === true;
        var btn = make('button', 'voucher-item' + (isApplied ? ' is-applied' : '') + (usable ? '' : ' is-disabled'));
        btn.type = 'button';
        btn.setAttribute('data-code', v.code);
        var head = make('span', 'voucher-item-head');
        head.appendChild(make('strong', 'voucher-item-code', v.code));
        if (isApplied) head.appendChild(make('span', 'voucher-item-mark', t('co.vlApplied')));
        btn.appendChild(head);
        btn.appendChild(make('span', 'voucher-item-label', v.label));
        btn.appendChild(make('span', 'voucher-item-discount', discountText(v)));
        var note = usable ? conditionText(v) : reasonText(v);
        if (note) btn.appendChild(make('span', 'voucher-item-note', note));
        if (isApplied) btn.setAttribute('aria-pressed', 'true');
        if (usable) {
            btn.addEventListener('click', function () { pickVoucher(v.code); });
        } else {
            btn.setAttribute('aria-disabled', 'true');
            btn.setAttribute('tabindex', '-1');
        }
        var li = make('li');
        li.appendChild(btn);
        return { li: li, btn: btn, code: v.code, usable: usable };
    }
    function renderList() {
        if (!listBox) return;
        var focused = document.activeElement;
        var focusedCode = focused && listEl.contains(focused) ? focused.getAttribute('data-code') : null;
        var items = available.map(listItem);
        listEl.replaceChildren.apply(listEl, items.map(function (x) { return x.li; }));
        listMsg.textContent = listNote || (listFailed ? t('co.vlLoadErr') : '');
        listBox.hidden = !items.length && !listMsg.textContent;
        if (!focusedCode) return;
        var same = items.filter(function (x) { return x.usable && x.code === focusedCode; })[0];
        if (same) same.btn.focus();
    }
    function loadList() {
        listTimer = null;
        var seq = ++listSeq;
        var hold = priceHoldToken();
        window.AuthHelper.apiFetch('/api/vouchers/available', hold ? { headers: { 'X-Price-Hold-Token': hold } } : {})
            .then(function (res) {
                if (res.status !== 200) throw new Error('voucher list ' + res.status);
                return res.json();
            }).then(function (data) {
                if (seq !== listSeq) return;
                available = data.vouchers.slice();
                listFailed = false;
                renderList();
            }).catch(function () {
                if (seq !== listSeq) return;
                available = [];
                listFailed = true;
                renderList();
            });
    }
    function scheduleList() {
        if (!listBox || !signedIn) return;
        if (listTimer) clearTimeout(listTimer);
        listTimer = setTimeout(loadList, LIST_DELAY_MS);
    }
    function pickVoucher(code) {
        if (busy || (applied && applied.code === code)) return;
        if (!applied) setState('expanded');
        input.value = code;
        doApply();
    }

    function clearLive() {
        if (debTimer) { clearTimeout(debTimer); debTimer = null; }
        if (liveCtrl) { liveCtrl.abort(); liveCtrl = null; }
    }
    function scheduleLive() {
        if (debTimer) clearTimeout(debTimer);
        var code = normalize(input.value);
        if (code.length < 4) { setWrapClass(''); setMsg(''); return; }
        debTimer = setTimeout(function () { runLive(code); }, 400);
    }
    function runLive(code) {
        if (liveCtrl) liveCtrl.abort();
        var ctrl = ('AbortController' in window) ? new AbortController() : null;
        liveCtrl = ctrl;
        setWrapClass('is-loading');
        setMsg('');
        callValidate(code, ctrl ? ctrl.signal : undefined).then(function (data) {
            if (liveCtrl !== ctrl) return;
            liveCtrl = null;
            if (normalize(input.value) !== code) return;
            if (data && data.valid) {
                setWrapClass('is-valid');
                setMsg(t('co.vcOk', { amount: money(data.discountAmount) }), 'ok');
            } else {
                setWrapClass('is-invalid');
                setMsg((data && data.message) || t('co.vcInvalid'), 'err');
            }
        }).catch(function (err) {
            if (err && err.name === 'AbortError') return;
            if (liveCtrl !== ctrl) return;
            liveCtrl = null;
            setWrapClass('');
            setMsg(t('co.vcCheckRetry'), 'err');
        });
    }

    function doApply() {
        var code = normalize(input.value);
        if (!code || busy) return;
        clearLive();
        busy = true;
        updateApplyDisabled();
        setWrapClass('is-loading');
        setMsg('');
        callValidate(code, undefined).then(function (data) {
            busy = false;
            if (data && data.valid) {
                setApplied(data);
                setWrapClass('');
                setMsg('');
                setState('applied');
                renderTotals();
                try { removeBtn.focus(); } catch (e) {}
            } else {
                failApply((data && data.message) || t('co.vcInvalid'), 'is-invalid');
            }
        }).catch(function () {
            busy = false;
            failApply(t('co.vcApplyErr'), '');
        });
    }
    function failApply(message, wrapClass) {
        if (applied) {
            input.value = '';
            setWrapClass('');
            listNote = message;
            renderList();
        } else {
            setWrapClass(wrapClass);
            setMsg(message, 'err');
        }
        updateApplyDisabled();
    }
    function setApplied(data) {
        applied = { code: data.code, label: data.label };
        updateApplied(data);
        chipCode.textContent = applied.code;
        removeBtn.setAttribute('aria-label', t('co.voucherRemove') + ' ' + applied.code);
        try { sessionStorage.setItem(SS_KEY, applied.code); } catch (e) {}
        listNote = '';
        renderList();
        scheduleList();
    }
    function updateApplied(data) {
        applied.discountAmount = data.discountAmount;
        applied.subtotal = data.subtotal;
        applied.total = data.total;
        applied.holdToken = data.voucherHoldToken || null;
        var expires = data.holdExpiresAt ? Date.parse(data.holdExpiresAt) : NaN;
        applied.holdExpiresAt = applied.holdToken && !isNaN(expires) ? expires : null;
        if (data.subtotal != null) curSubtotal = Math.round(data.subtotal);
        armHoldTimer();
    }

    function clearHoldTimer() {
        if (holdTimer) { clearTimeout(holdTimer); holdTimer = null; }
    }
    function armHoldTimer() {
        clearHoldTimer();
        if (!applied || !applied.holdToken || applied.holdExpiresAt == null) return;
        holdTimer = setTimeout(onHoldExpired, Math.max(0, applied.holdExpiresAt - Date.now()));
    }
    function onHoldExpired() {
        holdTimer = null;
        if (!applied) return;
        scheduleList();
        var code = applied.code;
        applied.holdToken = null;
        applied.holdExpiresAt = null;
        callValidate(code, undefined).then(function (data) {
            if (!applied || applied.code !== code) return;
            if (data && data.valid) {
                updateApplied(data);
                renderTotals();
            } else {
                removeVoucher(true);
                input.value = code;
                updateApplyDisabled();
                setState('expanded');
                setMsg((data && data.message) || t('co.vcInvalid'), 'err');
            }
        }).catch(function () {});
    }

    function removeVoucher(silent) {
        applied = null;
        clearHoldTimer();
        try { sessionStorage.removeItem(SS_KEY); } catch (e) {}
        clearLive();
        input.value = '';
        setWrapClass('');
        setMsg('');
        setState('collapsed');
        updateApplyDisabled();
        renderTotals();
        listNote = '';
        renderList();
        scheduleList();
        if (!silent) { try { lineBtn.focus(); } catch (e) {} }
    }

    function expand() {
        if (block.dataset.state === 'applied') return;
        setState('expanded');
        try { input.focus(); } catch (e) {}
    }
    function collapse() {
        if (block.dataset.state === 'applied') return;
        clearLive();
        setState('collapsed');
    }

    var restored = false;
    function restore() {
        if (restored) return;
        restored = true;
        var code;
        try { code = sessionStorage.getItem(SS_KEY); } catch (e) { code = null; }
        if (!code) return;
        callValidate(normalize(code), undefined).then(function (data) {
            if (data && data.valid) {
                setApplied(data);
                setState('applied');
                renderTotals();
            } else {
                try { sessionStorage.removeItem(SS_KEY); } catch (e) {}
            }
        }).catch(function () { restored = false; });
    }

    function scheduleRefresh() {
        if (!applied) return;
        if (refreshTimer) clearTimeout(refreshTimer);
        refreshTimer = setTimeout(function () {
            if (!applied) return;
            var code = applied.code;
            callValidate(code, undefined).then(function (data) {
                if (!applied || applied.code !== code) return;
                if (data && data.valid) {
                    updateApplied(data);
                    renderTotals();
                } else {
                    removeVoucher(true);
                }
            }).catch(function () {});
        }, 300);
    }

    lineBtn.addEventListener('click', function () {
        if (block.dataset.state === 'applied') return;
        if (block.dataset.state === 'expanded') collapse(); else expand();
    });
    input.addEventListener('input', function () {
        setWrapClass('');
        setMsg('');
        updateApplyDisabled();
        scheduleLive();
    });
    input.addEventListener('keydown', function (e) {
        if (e.key === 'Enter') { e.preventDefault(); doApply(); }
        else if (e.key === 'Escape') { e.preventDefault(); collapse(); try { lineBtn.focus(); } catch (_) {} }
    });
    applyBtn.addEventListener('click', doApply);
    removeBtn.addEventListener('click', function () { removeVoucher(false); });

    document.addEventListener('checkout:summary', function (e) {
        var d = (e && e.detail) || {};
        curSubtotal = Math.round(Number(d.subtotal) || 0);
        curShip = Math.round(Number(d.ship) || 0);
        if (applied && applied.subtotal != null && curSubtotal !== Math.round(applied.subtotal)) {
            scheduleRefresh();
        }
        renderTotals();
        var key = curSubtotal + ':' + d.count;
        if (key !== cartKey) {
            cartKey = key;
            scheduleList();
        }
    });
    document.addEventListener('langchange', renderList);

    setState('collapsed');
    updateApplyDisabled();
    if (window.AuthHelper && typeof window.AuthHelper.onChange === 'function') {
        window.AuthHelper.onChange(function (user) {
            signedIn = !!user;
            if (!user) return;
            restore();
            scheduleList();
        });
    } else {
        restore();
    }

    window.BreezeVoucher = {
        getAppliedCode: function () { return applied ? applied.code : null; },
        getHoldToken: function () { return applied ? heldTokenFor(applied.code) : null; },
        clear: function () { removeVoucher(true); },
        revalidate: function () { scheduleRefresh(); }
    };
})();
