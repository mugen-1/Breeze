(function () {
    'use strict';

    var PREVIEW = 3;
    var SEARCH_DELAY = 200;

    var heading = document.getElementById('faq-heading');
    var search = document.getElementById('faq-search');
    var count = document.getElementById('faq-count');
    var groupsBox = document.getElementById('faq-groups');
    var chatError = document.getElementById('faq-chat-error');
    if (!heading || !search || !groupsBox) return;

    var panels = {
        loading: document.getElementById('faq-loading'),
        error: document.getElementById('faq-error'),
        empty: document.getElementById('faq-empty'),
        noMatch: document.getElementById('faq-no-match'),
        list: groupsBox
    };
    var items = [];
    var views = [];
    var loading = false;
    var loaded = false;
    var query = '';
    var timer = null;
    var opened = new Set();
    var openedBefore = null;
    var expanded = new Set();

    function tr(key, params) {
        var i18n = window.__i18n;
        return i18n && typeof i18n.t === 'function' ? i18n.t(key, params) : key;
    }
    function isEn() { return !!window.__i18n && window.__i18n.current === 'en'; }
    function filled(v) { return typeof v === 'string' && v.trim() !== ''; }
    function pick(faq, field) {
        var en = faq[field + '_en'];
        return isEn() && filled(en) ? en : faq[field + '_vi'];
    }
    function fold(v) {
        return String(v == null ? '' : v).toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '')
            .replace(/đ/g, 'd').replace(/\s+/g, ' ').trim();
    }
    function node(tag, className, parent) {
        var el = document.createElement(tag);
        if (className) el.className = className;
        if (parent) parent.appendChild(el);
        return el;
    }
    function show(name) {
        Object.keys(panels).forEach(function (key) {
            if (panels[key]) panels[key].hidden = key !== name;
        });
    }
    function valid(faq) {
        return !!faq && typeof faq === 'object' && Number.isInteger(faq.id) && filled(faq.group_code) &&
            filled(faq.question_vi) && filled(faq.answer_vi);
    }

    function buildItem(faq, parent) {
        var question = pick(faq, 'question'), answer = pick(faq, 'answer');
        var li = node('li', 'faq-item', parent);
        var title = node('h3', 'faq-question', li);
        var button = node('button', 'faq-toggle', title);
        button.setAttribute('type', 'button');
        button.id = 'faq-q-' + faq.id;
        button.setAttribute('data-action', 'faq-toggle');
        button.setAttribute('data-faq-id', String(faq.id));
        button.setAttribute('aria-controls', 'faq-a-' + faq.id);
        node('span', 'faq-toggle-text', button).textContent = question;
        node('span', 'faq-sign', button).setAttribute('aria-hidden', 'true');
        var body = node('div', 'faq-answer', li);
        body.id = 'faq-a-' + faq.id;
        body.textContent = answer;
        return { id: faq.id, li: li, button: button, body: body, question: fold(question), answer: fold(answer) };
    }
    function buildGroup(code, faqs) {
        var section = node('section', 'faq-group', groupsBox);
        var title = node('h2', 'faq-group-title', section);
        title.id = 'faq-g-' + code;
        title.textContent = tr('faq.group.' + code);
        section.setAttribute('aria-labelledby', title.id);
        section.setAttribute('data-group', code);
        var list = node('ul', 'faq-list', section);
        list.id = 'faq-l-' + code;
        var view = { code: code, section: section, items: faqs.map(function (faq) { return buildItem(faq, list); }), more: null };
        if (faqs.length > PREVIEW) {
            view.more = node('button', 'faq-more', section);
            view.more.setAttribute('type', 'button');
            view.more.id = 'faq-m-' + code;
            view.more.setAttribute('data-action', 'faq-more');
            view.more.setAttribute('data-group', code);
            view.more.setAttribute('aria-controls', list.id);
            view.more.setAttribute('aria-describedby', title.id);
        }
        return view;
    }
    function build() {
        var order = [], byGroup = new Map();
        items.forEach(function (faq) {
            if (!byGroup.has(faq.group_code)) { byGroup.set(faq.group_code, []); order.push(faq.group_code); }
            byGroup.get(faq.group_code).push(faq);
        });
        groupsBox.replaceChildren();
        views = order.map(function (code) { return buildGroup(code, byGroup.get(code)); });
    }
    function update() {
        var total = 0;
        views.forEach(function (view) {
            var all = expanded.has(view.code), shown = 0;
            view.items.forEach(function (item, i) {
                var match = !query || item.question.indexOf(query) !== -1 || item.answer.indexOf(query) !== -1;
                var visible = query ? match : all || i < PREVIEW;
                var open = opened.has(item.id);
                item.li.hidden = !visible;
                item.button.setAttribute('aria-expanded', String(open));
                item.body.hidden = !open;
                if (visible) shown++;
            });
            view.section.hidden = shown === 0;
            total += shown;
            if (view.more) {
                view.more.hidden = !!query;
                view.more.setAttribute('aria-expanded', String(all));
                view.more.textContent = tr(all ? 'faq.showLess' : 'faq.viewAll');
            }
        });
        if (!items.length) show('empty');
        else show(total ? 'list' : 'noMatch');
        if (count) count.textContent = !query || !items.length ? '' : total ? tr('faq.count', { n: total }) : tr('faq.noMatch');
    }

    function applySearch() {
        timer = null;
        var next = fold(search.value);
        if (next && !query) openedBefore = new Set(opened);
        if (!next && query && openedBefore) { opened = openedBefore; openedBefore = null; }
        query = next;
        if (loaded) update();
    }
    function flip(set, value) {
        if (set.has(value)) set.delete(value);
        else set.add(value);
        update();
    }

    function load() {
        if (loading) return;
        loading = true;
        show('loading');
        Promise.resolve().then(function () {
            return fetch((window.API_BASE || '') + '/api/faqs');
        }).then(function (res) {
            if (!res.ok) throw new Error('faq-load-failed');
            return res.json();
        }).then(function (data) {
            if (!data || !Array.isArray(data.faqs)) throw new Error('faq-load-failed');
            items = data.faqs.filter(valid);
            loading = false;
            loaded = true;
            build();
            applySearch();
        }).catch(function () {
            loading = false;
            loaded = false;
            show('error');
        });
    }

    function chatIsOpen() {
        var panel = document.getElementById('breeze-support-panel');
        return !!panel && !panel.hidden;
    }
    function openChat() {
        var ok = false;
        if (chatError) chatError.hidden = true;
        try { ok = window.BreezeCustomerSupport.open() === true || chatIsOpen(); }
        catch (e) { ok = false; }
        if (chatError) chatError.hidden = ok;
    }

    document.addEventListener('click', function (e) {
        var target = e.target && e.target.closest ? e.target.closest('[data-action]') : null;
        if (!target) return;
        var action = target.getAttribute('data-action');
        if (action === 'faq-toggle') flip(opened, Number(target.getAttribute('data-faq-id')));
        else if (action === 'faq-more') flip(expanded, target.getAttribute('data-group'));
        else if (action === 'faq-retry') { load(); heading.focus(); }
        else if (action === 'faq-chat') openChat();
    });
    search.addEventListener('input', function () {
        if (timer) clearTimeout(timer);
        timer = setTimeout(applySearch, SEARCH_DELAY);
    });
    document.addEventListener('langchange', function () {
        if (!loaded) return;
        var active = document.activeElement;
        var focusId = active && groupsBox.contains(active) ? active.id : '';
        build();
        update();
        var again = focusId ? document.getElementById(focusId) : null;
        if (again) again.focus();
    });

    load();
})();
