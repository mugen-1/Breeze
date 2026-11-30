/* flash-clock.js — đồng hồ Flash Sale dùng chung giữa các tab (không đụng DOM).
   Đồng hồ, localStorage, Web Locks, BroadcastChannel và setTimeout đều là bản giả
   truyền qua opts.globals: Date của sandbox là đồng hồ thật nên phải stub. */
const { check, eq } = require('./helpers/assert');
const { load, wait } = require('./helpers/sandbox');

const D = 3600000;
const G = 10000;
const KEY = 'breeze_flash_clock';
const LOCK = 'breeze-flash-tab';
const T0 = 1700000000000;

function fixture(o) {
  o = o || {};
  const clock = { t: o.t0 != null ? o.t0 : T0 };
  const store = o.store || {};
  const timers = [];
  const reqs = [];
  const posts = [];
  const channels = [];
  const has = (k) => Object.prototype.hasOwnProperty.call(store, k);
  const localStorage = o.storageThrows
    ? { getItem() { throw new Error('SecurityError'); }, setItem() { throw new Error('SecurityError'); } }
    : {
      getItem: (k) => (has(k) ? store[k] : null),
      setItem(k, v) { if (o.writeThrows) throw new Error('QuotaExceededError'); store[k] = String(v); },
    };
  const globals = {
    Date: { now: () => clock.t },
    localStorage,
    setTimeout(fn, ms) { timers.push({ fn, ms }); return timers.length; },
    clearTimeout() {},
  };
  if (o.locks) {
    globals.navigator = {
      locks: {
        query() {
          if (o.locks.queryFails) return Promise.reject(new Error('SecurityError'));
          return Promise.resolve({ held: o.locks.held || [], pending: [] });
        },
        request(name, opt, cb) {
          const e = { name, mode: opt && opt.mode, granted: false, released: false, storageAtRelease: undefined };
          reqs.push(e);
          return Promise.resolve()
            .then(() => { e.granted = true; return cb({ name, mode: e.mode }); })
            .then(() => { e.released = true; e.storageAtRelease = store[KEY]; });
        },
      },
    };
  }
  if (o.bc) {
    globals.BroadcastChannel = class {
      constructor(name) { this.name = name; channels.push(this); }
      postMessage(d) { posts.push(d); }
    };
  }
  const r = load('flash-clock.js', { globals });
  const api = r.win.BreezeFlashClock;
  return Object.assign(r, {
    api, clock, store, timers, reqs, posts, channels,
    fireTimers() { timers.splice(0).forEach((t) => t.fn()); },
    rec() { return has(KEY) ? JSON.parse(store[KEY]) : null; },
    hide() { r.win._l.pagehide({ persisted: true }); },
    show(persisted) { r.win._l.pageshow({ persisted }); },
    storageEvent(key, newValue) { r.win._l.storage({ key, newValue }); },
    msg(data) { channels[0].onmessage({ data }); },
  });
}

const rec = (endsAt, lastHiddenAt) => JSON.stringify({ v: 1, endsAt, lastHiddenAt });

console.log('flash-clock.js');

/* ===== Hàm thuần ========================================================= */
const probe = fixture();
const { decideClock, remainingMs } = probe.api._internal;
const fmt = probe.api.formatHMS;
const decide = (stored, othersAlive, now) =>
  decideClock({ now: now == null ? T0 : now, stored, othersAlive: !!othersAlive, graceMs: G, durationMs: D });

eq('hang so DURATION_MS', probe.api._internal.DURATION_MS, D);
eq('hang so GRACE_MS', probe.api._internal.GRACE_MS, G);
eq('hang so KEY', probe.api._internal.KEY, KEY);

eq('formatHMS(3600000)', fmt(3600000), '01:00:00');
eq('formatHMS(1) lam tron len', fmt(1), '00:00:01');
eq('formatHMS(0)', fmt(0), '00:00:00');
eq('formatHMS(59999) lam tron len', fmt(59999), '00:01:00');
eq('formatHMS(3599001) van la 01:00:00', fmt(3599001), '01:00:00');
eq('formatHMS(3599000)', fmt(3599000), '00:59:59');
eq('formatHMS am / NaN / null -> 00:00:00', [fmt(-5), fmt(NaN), fmt(null)], ['00:00:00', '00:00:00', '00:00:00']);

eq('remainingMs het gio -> 0, khong am', remainingMs(T0 + 5000, T0), 0);
eq('remainingMs khong vuot 1 gio', remainingMs(T0, T0 + 5 * D), D);
eq('remainingMs binh thuong', remainingMs(T0, T0 + 1234), 1234);
eq('remainingMs endsAt khong phai so -> 0', remainingMs(T0, NaN), 0);

eq('mo lan dau (khong co storage) -> reset, con dung 1 gio', decide(null), { endsAt: T0 + D, reset: true });
eq('co tab khac song -> giu endsAt da het gio', decide(rec(T0 - 999999, null), true), { endsAt: T0 - 999999, reset: false });
eq('F5 trong GRACE -> giu', decide(rec(T0 + 500000, T0 - 3000)), { endsAt: T0 + 500000, reset: false });
eq('dung moc GRACE -> giu', decide(rec(T0 + 500000, T0 - G)), { endsAt: T0 + 500000, reset: false });
eq('qua GRACE 1ms -> reset', decide(rec(T0 + 500000, T0 - G - 1)), { endsAt: T0 + D, reset: true });
eq('lastHiddenAt = now -> giu', decide(rec(T0 + 500000, T0)), { endsAt: T0 + 500000, reset: false });
eq('lastHiddenAt o tuong lai -> reset', decide(rec(T0 + 500000, T0 + 1)), { endsAt: T0 + D, reset: true });
eq('khong co lastHiddenAt, khong tab nao song -> reset', decide(rec(T0 + 500000, null)), { endsAt: T0 + D, reset: true });
eq('endsAt - now > 1 gio -> reset', decide(rec(T0 + D + 1, T0)), { endsAt: T0 + D, reset: true });
eq('endsAt - now > 1 gio -> reset ke ca khi co tab song', decide(rec(T0 + D + 1, T0), true), { endsAt: T0 + D, reset: true });
eq('endsAt - now = dung 1 gio -> giu', decide(rec(T0 + D, T0)), { endsAt: T0 + D, reset: false });
eq('storage hong JSON -> reset', decide('{khong phai json', true), { endsAt: T0 + D, reset: true });
eq('sai v -> reset', decide(JSON.stringify({ v: 2, endsAt: T0 + 5, lastHiddenAt: T0 }), true), { endsAt: T0 + D, reset: true });
eq('endsAt khong phai so -> reset', decide(JSON.stringify({ v: 1, endsAt: String(T0 + 5), lastHiddenAt: T0 }), true), { endsAt: T0 + D, reset: true });
eq('JSON null -> reset', decide('null', true), { endsAt: T0 + D, reset: true });

/* ===== Nạp vào sandbox ==================================================== */
(async () => {
  // --- Mở lần đầu, có Web Locks, chưa tab nào giữ lock ---
  {
    const f = fixture({ locks: { held: [] } });
    eq('truoc ready: getEndsAt = null', f.api.getEndsAt(), null);
    eq('truoc ready: getRemainingMs = null', f.api.getRemainingMs(), null);
    eq('ready resolve ra endsAt', await f.api.ready, T0 + D);
    await wait(0);
    eq('mo lan dau -> endsAt = now + 1 gio', f.api.getEndsAt(), T0 + D);
    eq('mo lan dau -> con dung 1 gio', f.api.getRemainingMs(), D);
    eq('hien 01:00:00 ngay luc mo', f.api.formatHMS(f.api.getRemainingMs()), '01:00:00');
    eq('ghi storage dung dinh dang', f.rec(), { v: 1, endsAt: T0 + D, lastHiddenAt: null });
    eq('xin dung 1 lock shared ten breeze-flash-tab', f.reqs.map((e) => [e.name, e.mode]), [[LOCK, 'shared']]);
    check('lock duoc giu, chua nha', f.reqs[0].granted && !f.reqs[0].released);
    eq('khong dung setTimeout khi co Web Locks', f.timers.length, 0);
    f.clock.t = T0 + 1500;
    eq('tinh lai tu endsAt moi lan doc (khong cong don)', f.api.getRemainingMs(), D - 1500);
    eq('lam tron len: con 3598500ms -> 00:59:59', f.api.formatHMS(f.api.getRemainingMs()), '00:59:59');
    f.clock.t = T0 + 999;
    eq('lam tron len: con 3599001ms -> 01:00:00', f.api.formatHMS(f.api.getRemainingMs()), '01:00:00');
    f.clock.t = T0 + D + 5000;
    eq('qua gio -> dung o 0', f.api.getRemainingMs(), 0);
    eq('qua gio -> khong tu chay lai', f.api.getEndsAt(), T0 + D);
  }

  // --- Có tab khác giữ lock -> giữ endsAt, kể cả khi đã hết giờ ---
  {
    const store = { [KEY]: rec(T0 - 5000, null) };
    const f = fixture({ store, locks: { held: [{ name: LOCK, mode: 'shared' }] } });
    await f.api.ready;
    eq('locks.query thay lock -> giu endsAt da het gio', f.api.getEndsAt(), T0 - 5000);
    eq('locks.query thay lock -> con 0', f.api.getRemainingMs(), 0);
    eq('ghi lai endsAt, giu lastHiddenAt cu', f.rec(), { v: 1, endsAt: T0 - 5000, lastHiddenAt: null });
  }
  {
    const store = { [KEY]: rec(T0 + 1000, null) };
    const f = fixture({ store, locks: { held: [{ name: 'lock-khac', mode: 'exclusive' }] } });
    await f.api.ready;
    eq('lock ten khac khong tinh la tab BREEZE -> reset', f.api.getEndsAt(), T0 + D);
  }

  // --- F5 / chuyển trang: tab cũ pagehide, tài liệu mới nạp lại ---
  {
    const store = {};
    const t1 = fixture({ store, locks: { held: [] } });
    await t1.api.ready; await wait(0);
    t1.clock.t = T0 + 20000;
    t1.hide();
    eq('pagehide ghi lastHiddenAt, giu endsAt', t1.rec(), { v: 1, endsAt: T0 + D, lastHiddenAt: T0 + 20000 });
    const t2 = fixture({ store, locks: { held: [] }, t0: T0 + 23000 });
    await t2.api.ready;
    eq('F5 sau 3 giay -> giu endsAt', t2.api.getEndsAt(), T0 + D);
    eq('nap lai giu nguyen lastHiddenAt cu', t2.rec().lastHiddenAt, T0 + 20000);
    const t3 = fixture({ store, locks: { held: [] }, t0: T0 + 20000 + G });
    await t3.api.ready;
    eq('mo lai dung moc GRACE -> giu', t3.api.getEndsAt(), T0 + D);
    const t4 = fixture({ store, locks: { held: [] }, t0: T0 + 20000 + G + 1 });
    await t4.api.ready;
    eq('dong het tab, mo lai qua GRACE -> reset', t4.api.getEndsAt(), T0 + 20000 + G + 1 + D);
    eq('reset ghi endsAt moi vao storage', t4.rec().endsAt, T0 + 20000 + G + 1 + D);
  }

  // --- pagehide: ghi trước, nhả lock sau, ngừng trả lời ping ---
  {
    const store = {};
    const f = fixture({ store, locks: { held: [] }, bc: true });
    await f.api.ready; await wait(0);
    // tab khác đã ghi endsAt khác vào storage mà tab này chưa nhận sự kiện
    store[KEY] = rec(T0 + 777, null);
    f.clock.t = T0 + 40000;
    f.hide();
    eq('pagehide giu endsAt dang luu trong storage', f.rec(), { v: 1, endsAt: T0 + 777, lastHiddenAt: T0 + 40000 });
    await wait(0);
    check('pagehide nha lock', f.reqs[0].released);
    eq('lastHiddenAt da ghi TRUOC khi lock duoc nha', JSON.parse(f.reqs[0].storageAtRelease).lastHiddenAt, T0 + 40000);
    const before = f.posts.length;
    f.msg({ type: 'ping', id: 'abc' });
    eq('sau pagehide khong tra loi ping', f.posts.length, before);

    // --- pageshow(persisted): không reset, xin lại lock, trả lời ping lại ---
    f.clock.t = T0 + 40000 + 5 * 60000;          // quá GRACE nhiều
    // tab này vẫn nhớ T0 + D; storage đang là T0 + 777 do tab khác ghi
    let calls = [];
    const off = f.api.subscribe((v) => calls.push(v));
    f.show(true);
    await wait(0);
    eq('pageshow(persisted) qua GRACE van khong reset', f.api.getEndsAt(), T0 + 777);
    eq('pageshow(persisted) thay endsAt khac -> bao subscriber', calls, [T0 + 777]);
    eq('pageshow(persisted) khong reset -> khong ghi storage', f.rec(), { v: 1, endsAt: T0 + 777, lastHiddenAt: T0 + 40000 });
    eq('pageshow(persisted) xin lai lock', f.reqs.length, 2);
    check('lock moi dang giu', f.reqs[1].granted && !f.reqs[1].released);
    f.msg({ type: 'ping', id: 'xyz' });
    eq('pageshow(persisted) tra loi ping lai', f.posts[f.posts.length - 1], { type: 'pong', id: 'xyz' });
    off();

    // pageshow không persisted (lần tải thường) -> bỏ qua
    f.hide(); await wait(0);
    const reqCount = f.reqs.length;
    f.show(false); await wait(0);
    eq('pageshow khong persisted -> khong xin lock', f.reqs.length, reqCount);

    // pageshow(persisted) với dữ liệu hỏng -> reset và ghi lại
    store[KEY] = '{hong';
    f.clock.t = T0 + 2 * D;
    calls = [];
    f.api.subscribe((v) => calls.push(v));
    f.show(true); await wait(0);
    eq('pageshow(persisted) du lieu hong -> reset', f.api.getEndsAt(), T0 + 3 * D);
    eq('pageshow(persisted) reset -> ghi storage', f.rec(), { v: 1, endsAt: T0 + 3 * D, lastHiddenAt: null });
    eq('reset do du lieu hong khong bao subscriber', calls, []);

    // pageshow(persisted) với endsAt vượt 1 giờ -> reset
    f.hide(); await wait(0);
    store[KEY] = rec(f.clock.t + D + 1, f.clock.t);
    f.show(true); await wait(0);
    eq('pageshow(persisted) endsAt vuot 1 gio -> reset', f.api.getEndsAt(), f.clock.t + D);
  }

  // --- pagehide khi storage trống -> ghi endsAt trong bộ nhớ ---
  {
    const store = {};
    const f = fixture({ store, locks: { held: [] } });
    await f.api.ready;
    delete store[KEY];
    f.clock.t = T0 + 100;
    f.hide();
    eq('pagehide storage trong -> ghi endsAt trong bo nho', f.rec(), { v: 1, endsAt: T0 + D, lastHiddenAt: T0 + 100 });
  }

  // --- Không có Web Locks -> BroadcastChannel ---
  {
    const store = { [KEY]: rec(T0 - 1, null) };
    const f = fixture({ store, bc: true });
    eq('mo kenh breeze-flash-clock', f.channels.map((c) => c.name), ['breeze-flash-clock']);
    eq('gui ping ngay luc tai', f.posts.map((p) => p.type), ['ping']);
    eq('cho 300ms', f.timers.map((t) => t.ms), [300]);
    f.msg({ type: 'ping', id: 'tab-khac' });
    eq('chua ready -> khong tra loi ping cua tab khac', f.posts.length, 1);
    f.msg({ type: 'pong', id: 'sai-id' });
    f.msg({ type: 'pong', id: f.posts[0].id });
    eq('co tab tra loi -> giu endsAt da het gio', await f.api.ready, T0 - 1);
    f.msg({ type: 'ping', id: 'tab-moi' });
    eq('sau ready -> tra loi pong dung id', f.posts[f.posts.length - 1], { type: 'pong', id: 'tab-moi' });
  }
  {
    const store = { [KEY]: rec(T0 + 1000, null) };
    const f = fixture({ store, bc: true });
    f.msg({ type: 'pong', id: 'sai-id' });
    f.fireTimers();
    eq('pong sai id bi bo qua, het 300ms khong ai tra loi -> reset', await f.api.ready, T0 + D);
  }
  {
    const store = { [KEY]: rec(T0 - 1, null) };
    const f = fixture({ store, bc: true, locks: { queryFails: true } });
    await wait(0);
    eq('locks.query loi -> chuyen sang ping BroadcastChannel', f.posts.map((p) => p.type), ['ping']);
    f.msg({ type: 'pong', id: f.posts[0].id });
    eq('locks.query loi + co pong -> giu', await f.api.ready, T0 - 1);
  }
  {
    const store = { [KEY]: rec(T0 + 1000, T0 - 60000) };
    const f = fixture({ store });
    eq('khong co ca hai -> othersAlive = false -> reset', await f.api.ready, T0 + D);
    eq('khong co ca hai -> khong cho timer', f.timers.length, 0);
  }

  // --- localStorage lỗi ---
  {
    const f = fixture({ storageThrows: true, locks: { held: [] } });
    f.clock.t = T0 + 200;                       // quyết định muộn hơn lúc tải
    eq('localStorage nem loi -> van co dong ho (luc tai + 1 gio)', await f.api.ready, T0 + D);
    eq('localStorage nem loi -> con 59:59.8', f.api.getRemainingMs(), D - 200);
    f.hide();
    check('localStorage nem loi -> pagehide khong vo', true);
    f.show(true);
    eq('localStorage nem loi -> pageshow giu dong ho trong tab', f.api.getEndsAt(), T0 + D);
  }
  {
    const store = { [KEY]: rec(T0 + 1234, null) };
    const f = fixture({ store, writeThrows: true, locks: { held: [{ name: LOCK }] } });
    eq('ghi loi (quota) -> van quyet dinh tu du lieu doc duoc', await f.api.ready, T0 + 1234);
  }

  // --- Sự kiện storage ---
  {
    const store = {};
    const f = fixture({ store, locks: { held: [] } });
    await f.api.ready;
    const calls = [];
    const off = f.api.subscribe((v) => calls.push(v));
    f.storageEvent(KEY, rec(T0 + 1000, null));
    eq('tab khac ghi endsAt moi -> bao subscriber', calls, [T0 + 1000]);
    eq('tab khac ghi endsAt moi -> getEndsAt doi', f.api.getEndsAt(), T0 + 1000);
    f.storageEvent(KEY, rec(T0 + 1000, T0 + 50));
    eq('chi doi lastHiddenAt -> khong bao', calls.length, 1);
    f.storageEvent(KEY, '{hong');
    f.storageEvent(KEY, null);
    f.storageEvent(null, null);
    f.storageEvent(KEY, rec(T0 + D + 1, null));
    f.storageEvent('ql_lang', rec(T0 + 9, null));
    eq('du lieu hong / bi xoa / clear / vuot 1 gio / key khac -> bo qua', [calls.length, f.api.getEndsAt()], [1, T0 + 1000]);
    off();
    f.storageEvent(KEY, rec(T0 + 2000, null));
    eq('huy subscribe -> khong goi nua', calls.length, 1);
    eq('huy subscribe van cap nhat endsAt', f.api.getEndsAt(), T0 + 2000);
    const bad = f.api.subscribe((v) => { throw new Error('loi ' + v); });
    const good = [];
    f.api.subscribe((v) => good.push(v));
    f.storageEvent(KEY, rec(T0 + 3000, null));
    eq('subscriber loi khong chan subscriber khac', good, [T0 + 3000]);
    bad();
    eq('subscribe voi gia tri khong phai ham -> tra ve ham huy', typeof f.api.subscribe(null), 'function');
  }
  {
    const f = fixture({ bc: true });
    f.storageEvent(KEY, rec(T0 + 5, null));
    f.fireTimers();
    eq('su kien storage truoc ready -> bo qua', await f.api.ready, T0 + D);
  }
})();
