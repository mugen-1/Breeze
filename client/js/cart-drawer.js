/* Mini-cart drawer trượt từ phải.
   Tái dùng getCart / saveCart / updateQty / removeFromCart / _updateAllBadges /
   CART_MAX_QTY trong cart.js — KHÔNG viết lại logic lưu trữ. */
(function () {
    'use strict';

    function cart() { return (typeof getCart === 'function') ? getCart() : []; }

    function flashLabel(saleId) {
        var api = window.BreezeFlashSale;
        var st = api && typeof api.get === 'function' ? api.get() : null;
        var round = st && st.round;
        if (round && round.kind === 'program' && String(round.flash_sale_id) === String(saleId) &&
            round.title != null && String(round.title) !== '') return String(round.title);
        return 'Flash Sale';
    }
    function fillFlashLabels() {
        if (!bodyEl) return;
        bodyEl.querySelectorAll('.price-flash-label').forEach(function (el) {
            el.textContent = flashLabel(el.getAttribute('data-sale-id'));
        });
    }
    function linePrice(it) {
        if (!it.flash) return '<span class="cart-line-price">' + money(it.price) + '</span>';
        return '<span class="cart-line-price is-flash">' +
            '<span class="price-default">' + money(it.list_price) + '</span> ' +
            '<span class="price-sale">' + money(it.price) + '</span> ' +
            '<span class="price-flash-label" data-sale-id="' + esc(it.flash.sale_id) + '"></span>' +
        '</span>';
    }

    var backdrop, drawer, bodyEl, totalEl, countEl;

    function build() {
        if (document.getElementById('cart-drawer')) return;

        backdrop = document.createElement('div');
        backdrop.className = 'cart-backdrop';
        backdrop.id = 'cart-backdrop';

        drawer = document.createElement('aside');
        drawer.className = 'cart-drawer';
        drawer.id = 'cart-drawer';
        drawer.setAttribute('role', 'dialog');
        drawer.setAttribute('aria-modal', 'true');
        drawer.setAttribute('aria-label', 'Giỏ hàng');
        drawer.setAttribute('aria-hidden', 'true');
        drawer.innerHTML =
            '<div class="cart-drawer-head">' +
                '<span class="cart-drawer-title">Giỏ hàng (<span id="cart-drawer-count">0</span>)</span>' +
                '<button type="button" class="cart-drawer-close" id="cart-drawer-close" aria-label="Đóng">&times;</button>' +
            '</div>' +
            '<div class="cart-drawer-body" id="cart-drawer-body"></div>' +
            '<div class="cart-drawer-foot">' +
                '<div class="cd-total"><span>Tổng cộng</span><span class="cd-total-val" id="cart-drawer-total">0đ</span></div>' +
                '<a class="cart-btn cart-btn-primary" href="' + window.BreezeRoutes.to('checkout') + '" id="cart-drawer-checkout">Thanh toán</a>' +
                '<a class="cart-btn cart-btn-ghost" href="' + window.BreezeRoutes.to('cart') + '">Xem giỏ hàng</a>' +
            '</div>';

        document.body.appendChild(backdrop);
        document.body.appendChild(drawer);

        bodyEl = document.getElementById('cart-drawer-body');
        totalEl = document.getElementById('cart-drawer-total');
        countEl = document.getElementById('cart-drawer-count');

        document.getElementById('cart-drawer-close').addEventListener('click', close);
        backdrop.addEventListener('click', close);

        // Nút "Thanh toán": qua gate dùng chung (guest->login, admin->báo lỗi, user->checkout)
        var checkoutLink = document.getElementById('cart-drawer-checkout');
        if (checkoutLink) {
            checkoutLink.addEventListener('click', function (e) {
                e.preventDefault();
                close();
                if (typeof window.startCheckout === 'function') window.startCheckout();
                else window.location.href = window.BreezeRoutes.to('checkout');
            });
        }

        // Tăng/giảm qty + xoá item (delegation)
        bodyEl.addEventListener('click', function (e) {
            var btn = e.target.closest('[data-act]');
            if (!btn) return;
            var line = e.target.closest('.cart-line');
            if (!line) return;
            var rawId = line.getAttribute('data-id');
            var id = rawId.charAt(0) === 'v' ? rawId : Number(rawId);
            var act = btn.getAttribute('data-act');
            if (act === 'inc' && typeof updateQty === 'function') updateQty(id, 1);
            else if (act === 'dec' && typeof updateQty === 'function') updateQty(id, -1);
            else if (act === 'remove' && typeof removeFromCart === 'function') removeFromCart(id);
            render(); // saveCart bên trong đã tự gọi _updateAllBadges
        });
    }

    function render() {
        var items = cart();
        var count = items.reduce(function (s, i) { return s + i.qty; }, 0);
        if (countEl) countEl.textContent = count;

        if (!items.length) {
            bodyEl.innerHTML = '<div class="cart-empty">Giỏ hàng của bạn đang trống.</div>';
        } else {
            bodyEl.innerHTML = items.map(function (it) {
                return '<div class="cart-line" data-id="' + (it.variant_id ? 'v' + it.variant_id : it.id) + '">' +
                    '<img class="cart-line-img" src="' + esc(it.img) + '" alt="">' +
                    '<div class="cart-line-main">' +
                        '<span class="cart-line-name">' + esc(it.name) + '</span>' +
                        (it.size ? '<small>' + esc(window.__i18n.t('pd.thSize')) + ': ' + esc(it.size) + '</small>' : '') +
                        (it.color ? '<small>' + esc(window.__i18n.t('co.metaColor')) + ': ' + esc(it.color) + '</small>' : '') +
                        linePrice(it) +
                        '<span class="cart-qty">' +
                            '<button type="button" data-act="dec" aria-label="Giảm">&minus;</button>' +
                            '<span>' + it.qty + '</span>' +
                            '<button type="button" data-act="inc" aria-label="Tăng"' +
                                (it.qty >= CART_MAX_QTY || it.available === false || (it.stock != null && it.qty >= it.stock) ? ' disabled' : '') + '>+</button>' +
                        '</span>' +
                    '</div>' +
                    '<button type="button" class="cart-line-remove" data-act="remove">Xóa</button>' +
                '</div>';
            }).join('');
            fillFlashLabels();
        }

        var total = items.reduce(function (s, i) { return s + i.price * i.qty; }, 0);
        if (totalEl) totalEl.textContent = money(total);
    }

    function open() {
        render();
        backdrop.classList.add('open');
        drawer.classList.add('open');
        drawer.setAttribute('aria-hidden', 'false');
        document.body.classList.add('cart-drawer-open');
    }
    function close() {
        backdrop.classList.remove('open');
        drawer.classList.remove('open');
        drawer.setAttribute('aria-hidden', 'true');
        document.body.classList.remove('cart-drawer-open');
    }

    function init() {
        build();
        render();
        if (typeof _updateAllBadges === 'function') _updateAllBadges();

        // 3. Mở drawer khi addToCart (bọc hàm gốc trong cart.js, giữ nguyên logic)
        if (typeof window.addToCart === 'function') {
            var orig = window.addToCart;
            window.addToCart = function (btn) {
                if (orig.call(this, btn) !== false) open();
            };
        }

        // Header không còn icon giỏ riêng — lối vào giỏ nằm trong menu icon tài khoản.
        // Mini-cart vẫn mở qua addToCart ở trên, hoặc bất kỳ nút [data-cart-open] nào.
        document.addEventListener('click', function (e) {
            var trigger = e.target.closest('[data-cart-open]');
            if (trigger) { e.preventDefault(); open(); }
        });

        // 5. Esc để đóng
        document.addEventListener('keydown', function (e) {
            if (e.key === 'Escape') close();
        });

        // Giỏ đổi (đồng bộ server / merge khi đăng nhập) -> render lại drawer
        document.addEventListener('cartchange', function () { render(); });
        document.addEventListener('flashsale:change', fillFlashLabels);
        var api = window.BreezeFlashSale;
        if (api && api.ready) Promise.resolve(api.ready).then(fillFlashLabels);
    }

    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', init);
    } else {
        init();
    }

    // Cho phép mở/refresh từ nơi khác nếu cần
    window.CartDrawer = { open: function () { open(); }, close: close, render: render };
})();
