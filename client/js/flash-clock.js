/* flash-clock.js — đồng hồ đếm ngược 1 tiếng của Flash Sale, DÙNG CHUNG cho mọi tab BREEZE.

   Module KHÔNG đụng DOM và KHÔNG tự tick: giao diện tự gọi getRemainingMs() mỗi giây.
   Đồng hồ chỉ là hiệu ứng giao diện — giá khi đặt hàng vẫn theo sale_price ở server.

   Hành vi:
     - Bắt đầu khi khách mở BREEZE ở bất kỳ trang khách hàng nào.
     - F5, chuyển trang, mở thêm tab: KHÔNG reset.
     - Chỉ reset khi đã đóng HẾT tab BREEZE và lần mở sau cách lần đóng cuối hơn GRACE_MS.
     - Về 0 thì đứng ở 0, không tự chạy lại.

   Trạng thái chung nằm ở localStorage[KEY] = JSON { v: 1, endsAt, lastHiddenAt } (ms epoch).
   localStorage tự nó không biết "đã đóng hết tab" nên cần thêm hai tín hiệu:
     1. Tab nào còn sống: mỗi tab giữ Web Lock LOCK_NAME (mode 'shared'); tab mới gọi
        navigator.locks.query() TRƯỚC khi tự xin lock. Tab nền bị trình duyệt hãm timer vẫn
        giữ lock; đóng tab thì lock tự nhả. Không có Web Locks (vd truy cập http qua IP LAN,
        không phải secure context) thì hỏi qua BroadcastChannel CHANNEL_NAME, chờ
        PING_TIMEOUT_MS xem có tab nào trả lời.
     2. F5 / chuyển trang: tài liệu cũ đã nhả lock trước khi tài liệu mới chạy, nên "không còn
        tab nào" chưa đủ để reset. pagehide ghi lastHiddenAt; lần tải sau nếu
        0 <= now - lastHiddenAt <= GRACE_MS thì coi là F5 và giữ endsAt.

   bfcache: pagehide ghi lastHiddenAt trước, rồi nhả lock và ngừng trả lời ping — trang nằm
   trong bfcache không tính là tab đang sống. pageshow (persisted) không reset (trừ khi dữ
   liệu hỏng hoặc endsAt vượt 1 giờ so với hiện tại), chỉ xin lại lock và trả lời ping lại.

   localStorage bị chặn / ném lỗi: rơi về đồng hồ riêng trong tab (lúc tải + 1 giờ).

   API: window.BreezeFlashClock — xem cuối file. */
(function () {
    var DURATION_MS = 3600000;
    var GRACE_MS = 10000;
    var PING_TIMEOUT_MS = 300;
    var KEY = 'breeze_flash_clock';
    var LOCK_NAME = 'breeze-flash-tab';
    var CHANNEL_NAME = 'breeze-flash-clock';

    /* ===== Hàm thuần (test gọi trực tiếp qua _internal) ===================== */

    // Chuỗi JSON -> bản ghi đúng dạng { v: 1, endsAt: số } hoặc null.
    function parseRecord(raw) {
        if (typeof raw !== 'string') return null;
        var rec;
        try { rec = JSON.parse(raw); } catch (e) { return null; }
        if (!rec || typeof rec !== 'object' || rec.v !== 1) return null;
        if (typeof rec.endsAt !== 'number' || !isFinite(rec.endsAt)) return null;
        return rec;
    }

    // Bản ghi dùng được tại thời điểm now: đúng dạng VÀ endsAt không vượt quá 1 giờ
    // (vượt = giờ hệ thống đã bị chỉnh lùi).
    function usableRecord(raw, now, durationMs) {
        var rec = parseRecord(raw);
        if (!rec || rec.endsAt - now > durationMs) return null;
        return rec;
    }

    /* Quyết định endsAt khi trang tải.
       stored: chuỗi đọc từ localStorage (null nếu chưa có). Trả { endsAt, reset }. */
    function decideClock(o) {
        var fresh = { endsAt: o.now + o.durationMs, reset: true };
        var rec = usableRecord(o.stored, o.now, o.durationMs);
        if (!rec) return fresh;
        // Còn tab khác sống -> giữ, kể cả khi đã hết giờ.
        if (o.othersAlive) return { endsAt: rec.endsAt, reset: false };
        var hid = rec.lastHiddenAt;
        if (typeof hid === 'number' && isFinite(hid)) {
            var gap = o.now - hid;
            // lastHiddenAt ở tương lai (gap < 0) không tính là F5.
            if (gap >= 0 && gap <= o.graceMs) return { endsAt: rec.endsAt, reset: false };
        }
        return fresh;
    }

    // Thời gian còn lại, luôn tính lại từ endsAt (không cộng dồn), kẹp trong [0, DURATION_MS].
    function remainingMs(now, endsAt) {
        var r = endsAt - now;
        if (!(r > 0)) return 0;          // cả NaN
        return r > DURATION_MS ? DURATION_MS : r;
    }

    function pad2(n) { return n < 10 ? '0' + n : String(n); }

    /* "HH:MM:SS", làm tròn LÊN theo giây: vừa mở hiện 01:00:00, chỉ hiện 00:00:00 khi
       đã thật sự hết. Âm / NaN / null -> "00:00:00". */
    function formatHMS(ms) {
        if (!(ms > 0)) return '00:00:00';
        var s = Math.ceil(ms / 1000);
        var h = Math.floor(s / 3600);
        var m = Math.floor((s % 3600) / 60);
        return pad2(h) + ':' + pad2(m) + ':' + pad2(s % 60);
    }

    /* ===== Trạng thái của tab này ============================================ */
    var loadedAt = Date.now();
    var endsAt = null;
    var isReady = false;
    var hidden = false;          // đang sau pagehide (có thể đang trong bfcache)
    var answering = false;       // chỉ trả lời ping sau khi đã ready và không bị ẩn
    var subscribers = [];

    var nav = (typeof navigator !== 'undefined') ? navigator : null;
    function hasLocks() {
        return !!(nav && nav.locks && typeof nav.locks.query === 'function' &&
            typeof nav.locks.request === 'function');
    }

    function writeRecord(rec) {
        try { localStorage.setItem(KEY, JSON.stringify(rec)); } catch (e) { /* hết quota / bị chặn */ }
    }

    function keptHiddenAt(raw) {
        var old = parseRecord(raw);
        return old && typeof old.lastHiddenAt === 'number' && isFinite(old.lastHiddenAt) ? old.lastHiddenAt : null;
    }

    function notify() {
        subscribers.slice().forEach(function (fn) {
            try { fn(endsAt); } catch (e) { /* subscriber lỗi không làm hỏng tab */ }
        });
    }

    /* ----- Web Lock: giữ suốt lúc trang hiển thị -----
       lockGen chặn trường hợp nhả rồi xin lại trước khi lần xin cũ kịp được cấp. */
    var lockGen = 0;
    var lockWanted = false;
    var releaseLock = null;

    function acquireLock() {
        if (!hasLocks() || lockWanted) return;
        lockWanted = true;
        var gen = ++lockGen;
        try {
            var p = nav.locks.request(LOCK_NAME, { mode: 'shared' }, function () {
                if (!lockWanted || gen !== lockGen) return undefined;   // đã nhả trước khi được cấp
                return new Promise(function (resolve) { releaseLock = resolve; });
            });
            if (p && typeof p.catch === 'function') p.catch(function () { if (gen === lockGen) lockWanted = false; });
        } catch (e) { lockWanted = false; }
    }

    function dropLock() {
        lockWanted = false;
        lockGen++;
        if (releaseLock) { var r = releaseLock; releaseLock = null; r(); }
    }

    /* ----- BroadcastChannel: dự phòng khi không có Web Locks ----- */
    var channel = null;
    var pendingPing = null;      // { id, done(bool) }

    if (typeof BroadcastChannel === 'function') {
        try {
            channel = new BroadcastChannel(CHANNEL_NAME);
            channel.onmessage = function (e) {
                var d = e && e.data;
                if (!d || typeof d.id !== 'string') return;
                if (d.type === 'ping' && answering) {
                    try { channel.postMessage({ type: 'pong', id: d.id }); } catch (err) { /* bỏ qua */ }
                } else if (d.type === 'pong' && pendingPing && pendingPing.id === d.id) {
                    pendingPing.done(true);
                }
            };
        } catch (e) { channel = null; }
    }

    function pingOthers() {
        return new Promise(function (resolve) {
            if (!channel) { resolve(false); return; }
            var id = Math.random().toString(36).slice(2) + Date.now().toString(36);
            var finished = false;
            function done(v) {
                if (finished) return;
                finished = true;
                if (pendingPing && pendingPing.id === id) pendingPing = null;
                resolve(v);
            }
            pendingPing = { id: id, done: done };
            try { channel.postMessage({ type: 'ping', id: id }); } catch (e) { done(false); return; }
            setTimeout(function () { done(false); }, PING_TIMEOUT_MS);
        });
    }

    // Còn tab BREEZE nào khác đang sống không — gọi TRƯỚC khi tab này xin lock.
    function detectOthersAlive() {
        if (!hasLocks()) return pingOthers();
        return Promise.resolve()
            .then(function () { return nav.locks.query(); })
            .then(function (state) {
                var held = (state && state.held) || [];
                return held.some(function (l) { return l && l.name === LOCK_NAME; });
            })
            .catch(function () { return pingOthers(); });
    }

    /* ----- Khởi động ----- */
    var ready = detectOthersAlive().then(function (othersAlive) {
        var now = Date.now();
        var raw;
        var readOk = true;
        try { raw = localStorage.getItem(KEY); } catch (e) { readOk = false; }
        if (!readOk) {
            endsAt = loadedAt + DURATION_MS;           // đồng hồ riêng trong tab
        } else {
            endsAt = decideClock({ now: now, stored: raw, othersAlive: othersAlive,
                graceMs: GRACE_MS, durationMs: DURATION_MS }).endsAt;
            writeRecord({ v: 1, endsAt: endsAt, lastHiddenAt: keptHiddenAt(raw) });
        }
        return endsAt;
    }).catch(function () {
        if (endsAt === null) endsAt = loadedAt + DURATION_MS;
        return endsAt;
    }).then(function (value) {
        isReady = true;
        if (!hidden) { acquireLock(); answering = true; }
        return value;
    });

    /* ----- Vòng đời trang ----- */
    window.addEventListener('pagehide', function () {
        hidden = true;
        var now = Date.now();
        // Ghi lastHiddenAt TRƯỚC, rồi mới nhả lock.
        try {
            var rec = parseRecord(localStorage.getItem(KEY));
            if (rec) writeRecord({ v: 1, endsAt: rec.endsAt, lastHiddenAt: now });
            else if (endsAt !== null) writeRecord({ v: 1, endsAt: endsAt, lastHiddenAt: now });
        } catch (e) { /* storage bị chặn */ }
        answering = false;
        dropLock();
    });

    window.addEventListener('pageshow', function (e) {
        if (!e || !e.persisted) return;
        hidden = false;
        if (!isReady) return;                         // khởi động chưa xong sẽ tự xin lock
        var now = Date.now();
        try {
            var raw = localStorage.getItem(KEY);
            var rec = usableRecord(raw, now, DURATION_MS);
            if (rec) {
                if (rec.endsAt !== endsAt) { endsAt = rec.endsAt; notify(); }
            } else {
                endsAt = now + DURATION_MS;
                writeRecord({ v: 1, endsAt: endsAt, lastHiddenAt: keptHiddenAt(raw) });
            }
        } catch (err) { /* storage bị chặn: giữ đồng hồ trong tab */ }
        acquireLock();
        answering = true;
    });

    // Tab khác ghi key này. Giá trị hỏng / bị xoá / vượt 1 giờ -> bỏ qua.
    window.addEventListener('storage', function (e) {
        if (!isReady || !e || e.key !== KEY) return;
        var rec = usableRecord(e.newValue, Date.now(), DURATION_MS);
        if (!rec || rec.endsAt === endsAt) return;
        endsAt = rec.endsAt;
        notify();
    });

    /* ===== API công khai ===================================================== */
    window.BreezeFlashClock = {
        ready: ready,                                  // resolve ra endsAt, không bao giờ reject
        getEndsAt: function () { return isReady ? endsAt : null; },
        getRemainingMs: function () { return isReady ? remainingMs(Date.now(), endsAt) : null; },
        formatHMS: formatHMS,
        // fn(endsAt) được gọi khi endsAt đổi do dữ liệu tab khác ghi; trả về hàm hủy.
        subscribe: function (fn) {
            if (typeof fn !== 'function') return function () {};
            subscribers.push(fn);
            return function () {
                var i = subscribers.indexOf(fn);
                if (i !== -1) subscribers.splice(i, 1);
            };
        },
        _internal: { decideClock: decideClock, remainingMs: remainingMs,
            DURATION_MS: DURATION_MS, GRACE_MS: GRACE_MS, KEY: KEY }
    };
})();
