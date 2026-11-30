/* page-index-flash.js — mục Flash Sale trên trang chủ (pages/index.ejs, div#flash-sale).

   - Lấy hàng đang giảm giá: GET /api/products?onsale=1 (thứ tự mặc định newest), cắt
     MAX_ITEMS thẻ đầu. Hàng hết kho VẪN hiện, kèm badge "Hết hàng".
   - Dựng thẻ bằng cách clone <template id="flash-card-template"> và điền bằng
     textContent / setAttribute — KHÔNG dùng innerHTML với dữ liệu từ API.
   - Không có sản phẩm, API lỗi hoặc không trả lời: khối giữ nguyên hidden, chỉ
     console.warn, không tick đồng hồ.
   - Chỉ bỏ hidden khi CẢ sản phẩm đã dựng VÀ BreezeFlashClock.ready đã xong (chờ tối
     đa CLOCK_WAIT_MS); đồng hồ được vẽ trước khi hiện. Thiếu BreezeFlashClock, ready lỗi
     hoặc quá hạn: ẩn cụm "Kết thúc sau + đồng hồ", vẫn hiện tiêu đề và sản phẩm.
   - Carousel: nút ‹ › chỉ hiện khi nhiều hơn PER_FRAME thẻ (CSS tự ẩn nút ở ≤900px);
     mỗi lần bấm cuộn đúng 1 khung. Vòng lặp hai chiều: ở cuối bấm › trượt tiếp sang phải
     về thẻ đầu, ở đầu bấm ‹ trượt sang trái về các thẻ cuối.
   - Đổi ngôn ngữ (langchange): cập nhật tên và alt. Text có data-i18n trong thẻ được
     dịch bằng window.__i18n.t lúc dựng; sau đó applyUI tự dịch lại vì thuộc tính vẫn còn.
   - Đồng hồ: chỉ VẼ thời gian còn lại do flash-clock.js tính (xem khối "đồng hồ" bên
     dưới); hết giờ thì đổi nhãn sang "Đã kết thúc", 3 ô đứng ở 00:00:00, sản phẩm vẫn
     hiện và bấm được. */
(function () {
    var API_BASE = window.API_BASE || '';
    var MAX_ITEMS = 10;
    var PER_FRAME = 5;           // số thẻ 1 khung ở desktop (lưới 5 cột của New Arrivals)
    var EDGE_PX = 2;             // sai số khi xét đã ở đầu / cuối
    var FALLBACK_IMG = 'img/breeze.png';   // cùng ảnh dự phòng với products-render.js

    var section, template, viewport, list, prevBtn, nextBtn;
    var cards = [];              // { p, img, name } — để cập nhật khi đổi ngôn ngữ

    // ---- ngôn ngữ (cùng cách với products-render.js) ----
    function currentLang() {
        return (window.__i18n && window.__i18n.current) ||
            localStorage.getItem('ql_lang') || 'en';
    }
    function productName(p) {
        if (currentLang() === 'en') return p.name_en || p.name_vi;
        return p.name_vi || p.name_en;
    }
    function translate(key) {
        return (window.__i18n && typeof window.__i18n.t === 'function') ? window.__i18n.t(key) : null;
    }

    /* % giảm, làm tròn XUỐNG để không bao giờ phóng đại mức giảm. Tính bằng số nguyên
       ((price - sale) * 100 / price) thay vì (1 - sale / price) * 100: dạng sau có sai số
       dấu phẩy động, vd 10000 -> 8000 ra 19.999…% rồi floor thành 19 thay vì 20.
       Trả 0 khi không hợp lệ (sale <= 0, sale >= price, price <= 0). */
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

    // ---- dựng 1 thẻ từ template ----
    function buildCard(p) {
        var li = template.content.firstElementChild.cloneNode(true);
        var item = li.querySelector('.product-item');
        var thumb = li.querySelector('.product-thumb');
        var img = li.querySelector('img');
        var nameEl = li.querySelector('.product-name');
        var pctEl = li.querySelector('.flash-badge-pct');
        var href = window.BreezeRoutes.product(p.id);
        var name = productName(p);

        item.setAttribute('data-id', String(p.id));
        thumb.setAttribute('href', href);
        nameEl.setAttribute('href', href);
        img.setAttribute('src', (p.images && p.images.length) ? p.images[0] : FALLBACK_IMG);
        img.setAttribute('alt', name);
        nameEl.textContent = name;
        li.querySelector('.price-default').textContent = money(p.price);
        li.querySelector('.price-sale').textContent = money(p.sale_price);

        var pct = discountPct(p.price, p.sale_price);
        if (pct >= 1) pctEl.textContent = '-' + pct + '%';
        else pctEl.hidden = true;                 // badge rỗng vẫn có nền/padding -> ẩn

        if (isSoldOut(p)) {
            item.classList.add('is-soldout');
            li.querySelector('.flash-badge-soldout').hidden = false;
        }

        // Nội dung <template> không được applyUI quét -> dịch tại đây trước khi chèn.
        li.querySelectorAll('[data-i18n]').forEach(function (el) {
            var v = translate(el.getAttribute('data-i18n'));
            if (v != null) el.textContent = v;
        });

        cards.push({ p: p, img: img, name: nameEl });
        return li;
    }

    // Dựng thẻ vào danh sách (khối vẫn hidden). Trả số thẻ đã dựng.
    function render(data) {
        var items = Array.isArray(data) ? data.slice(0, MAX_ITEMS) : [];
        if (!items.length) {
            console.warn('[flash-sale] không có sản phẩm khuyến mãi — giữ ẩn mục Flash Sale');
            return 0;
        }
        items.forEach(function (p) { list.appendChild(buildCard(p)); });
        var many = items.length > PER_FRAME;
        prevBtn.hidden = !many;
        nextBtn.hidden = !many;
        return items.length;
    }

    // Promise -> số thẻ đã dựng (0 khi không có sản phẩm hoặc lỗi; không bao giờ reject).
    function load() {
        return fetch(API_BASE + '/api/products?onsale=1')
            .then(function (r) {
                if (!r.ok) throw new Error('HTTP ' + r.status);
                return r.json();
            })
            .then(render)
            .catch(function (err) {
                console.warn('[flash-sale] không tải được sản phẩm khuyến mãi:', err && err.message);
                return 0;
            });
    }

    // ---- đồng hồ (window.BreezeFlashClock — js/flash-clock.js) ----
    /* Mỗi lần vẽ đọc lại getRemainingMs() (tính từ endsAt dùng chung giữa các tab), nên
       không cộng dồn sai số. Lần vẽ sau canh đúng ranh giới giây của remaining:
       formatHMS làm tròn LÊN theo giây, nên số trên màn hình đổi đúng lúc remaining vượt
       qua một bội số của 1000 -> chờ (remaining % 1000 || 1000) + TICK_SLACK_MS. Không
       dùng setInterval 1000 cố định: lệch pha sẽ nhảy cóc hoặc lặp giây. Hết giờ vẫn tick
       cùng nhịp (remaining = 0 -> 1 giây/lần) để nhận khi endsAt được đặt lại. */
    var TICK_SLACK_MS = 20;      // trễ thêm để chắc chắn đã sang giây mới
    var CLOCK_WAIT_MS = 2000;    // chờ BreezeFlashClock.ready tối đa chừng này
    var clock = null;
    var countdown, endsInLabel, endedLabel;
    var cells = {};              // { h, m, s }
    var ticking = false;         // chỉ true sau khi khối đã hiện
    var tickTimer = null;
    var endedShown = null;       // trạng thái nhãn đang hiển thị (null = chưa vẽ)

    function setText(el, v) { if (el && el.textContent !== v) el.textContent = v; }

    function drawClock() {
        var remaining = clock.getRemainingMs();
        if (typeof remaining !== 'number') return 1000;
        var parts = clock.formatHMS(remaining).split(':');
        setText(cells.h, parts[0]);
        setText(cells.m, parts[1]);
        setText(cells.s, parts[2]);
        var isEnded = remaining <= 0;
        if (isEnded !== endedShown) {             // đổi nhãn tại chỗ: "Kết thúc sau" <-> "Đã kết thúc"
            endedShown = isEnded;
            endsInLabel.hidden = isEnded;
            endedLabel.hidden = !isEnded;
        }
        return remaining;
    }

    function tick() {
        if (!ticking) return;
        if (tickTimer !== null) clearTimeout(tickTimer);
        var remaining = drawClock();
        tickTimer = setTimeout(tick, (remaining % 1000 || 1000) + TICK_SLACK_MS);
    }

    /* Promise -> true khi đồng hồ dùng được; thiếu module / ready lỗi / quá CLOCK_WAIT_MS
       -> false (ẩn cụm đồng hồ, sản phẩm vẫn hiện). ready về muộn sau khi đã quá hạn thì
       KHÔNG bật lại đồng hồ: clock chỉ được gán khi ready thắng cuộc đua, giao diện
       không nhảy từ "không có đồng hồ" sang "có đồng hồ". */
    function clockReady() {
        var c = window.BreezeFlashClock;
        if (!c || !c.ready || typeof c.getRemainingMs !== 'function' || typeof c.formatHMS !== 'function') {
            return Promise.resolve(false);
        }
        var timer = null;
        var timedOut = new Promise(function (resolve) {
            timer = setTimeout(function () { resolve(false); }, CLOCK_WAIT_MS);
        });
        var readyOk = Promise.resolve(c.ready).then(function () { return true; }, function () { return false; });
        return Promise.race([readyOk, timedOut]).then(function (ok) {
            clearTimeout(timer);
            if (ok) clock = c;
            return ok;
        });
    }

    /* Hiện khối khi CẢ sản phẩm đã dựng và đồng hồ đã ready: đồng hồ được vẽ đúng giá
       trị TRƯỚC khi bỏ hidden (không thấy 01:00:00 của markup rồi mới nhảy). */
    function show(hasClock) {
        if (hasClock) drawClock();
        else countdown.hidden = true;             // giữ tiêu đề + sản phẩm, bỏ cụm đồng hồ
        section.hidden = false;
        if (!hasClock) return;
        ticking = true;
        tick();
        if (typeof clock.subscribe === 'function') clock.subscribe(tick);
        // Tab nền bị trình duyệt làm chậm timer: quay lại thì vẽ ngay.
        document.addEventListener('visibilitychange', function () {
            if (document.visibilityState === 'visible') tick();
        });
        window.addEventListener('pageshow', tick);
    }

    // ---- carousel ----
    /* 1 khung = số thẻ vừa khung × (1 thẻ + 1 khoảng cách cột). Khoảng dời giữa 2 thẻ liền
       nhau đo từ vị trí 2 thẻ đầu nên tự khớp với CSS (gap 24px, độ rộng thẻ theo cqw);
       dùng getBoundingClientRect vì offsetLeft bị làm tròn về số nguyên. Với 5 thẻ / khung,
       width = clientWidth - 24, đúng điểm snap của thẻ thứ 6. */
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

    // 'instant' chứ không phải 'auto': 'auto' rơi về scroll-behavior: smooth của CSS.
    function jump(left) { viewport.scrollTo({ left: left, behavior: 'instant' }); }

    /* Vòng lặp: bấm ở mép thì nhân bản tạm 1 khung thẻ của đầu bên kia, trượt sang khung đó,
       rồi trong cùng một lượt chạy gỡ bản sao và nhảy về vị trí thật (hình giống hệt nhau
       nên không thấy chuyển). Ngoài lúc trượt, danh sách chỉ có thẻ thật. */
    var WRAP_MAX_MS = 1500;      // chốt chặn khi lượt trượt bị ngắt (người dùng tự cuộn, tab ẩn)
    var wrap = null;             // { dir, clones, target, timer } khi đang trượt vòng

    function wrapClone(li) {
        var c = li.cloneNode(true);
        c.setAttribute('aria-hidden', 'true');
        c.setAttribute('inert', '');
        return c;
    }

    function startWrap(dir) {
        var f = frame();
        var left = viewport.scrollLeft;           // đọc trước khi chèn: chèn bên trái làm đổi layout
        var lis = Array.prototype.slice.call(list.children);
        var clones = (dir > 0 ? lis.slice(0, f.count) : lis.slice(-f.count)).map(wrapClone);
        if (dir > 0) {
            clones.forEach(function (c) { list.appendChild(c); });
        } else {
            clones.forEach(function (c) { list.insertBefore(c, lis[0]); });
            jump(left + f.width);                 // giữ nguyên khung đang xem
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
        if (wrap) return;                         // đang trượt vòng: bỏ qua cú bấm chồng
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

    // ---- khởi động ----
    function init() {
        section = document.getElementById('flash-sale');
        template = document.getElementById('flash-card-template');
        if (!section || !template || !template.content) return;
        viewport = section.querySelector('.flash-viewport');
        list = viewport && viewport.querySelector('ul.products');
        prevBtn = section.querySelector('.flash-prev');
        nextBtn = section.querySelector('.flash-next');
        countdown = section.querySelector('.flash-countdown');
        endsInLabel = section.querySelector('.flash-ends-in');
        endedLabel = section.querySelector('.flash-ended');
        if (!viewport || !list || !prevBtn || !nextBtn || !countdown || !endsInLabel || !endedLabel) return;
        section.querySelectorAll('.flash-cell').forEach(function (el) {
            cells[el.getAttribute('data-unit')] = el;
        });

        prevBtn.addEventListener('click', function () { scrollFrame(-1); });
        nextBtn.addEventListener('click', function () { scrollFrame(1); });
        viewport.addEventListener('scroll', onScroll, { passive: true });

        // Sản phẩm và đồng hồ chạy song song; 0 sản phẩm -> giữ hidden, không tick.
        Promise.all([load(), clockReady()]).then(function (res) {
            if (res[0] > 0) show(res[1]);
        });
    }

    document.addEventListener('DOMContentLoaded', init);

    document.addEventListener('langchange', function () {
        cards.forEach(function (c) {
            var name = productName(c.p);
            c.name.textContent = name;
            c.img.setAttribute('alt', name);
        });
    });
})();
