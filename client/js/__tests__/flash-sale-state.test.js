const fs = require('fs');
const path = require('path');
const { check, eq } = require('./helpers/assert');
const { load, wait } = require('./helpers/sandbox');

const SERVER_T = Date.UTC(2026, 11, 3, 5, 10, 0);
const iso = (ms) => new Date(ms).toISOString();
const XSS = '<img src=x onerror=alert(1)>';

function okRes(body) { return { ok: true, status: 200, json: () => Promise.resolve(body) }; }
function httpErr(status) { return { ok: false, status, json: () => Promise.resolve({ status: 'error' }) }; }

const item = (id, o) => Object.assign({ id, name_vi: 'SP ' + id, price: 200000, sale_price: 150000, flash_price: null, stock: 3 }, o);
function defRound(endsIn, base, o) {
  base = base == null ? SERVER_T : base;
  return Object.assign({ kind: 'default', flash_sale_id: null, title: null, starts_at: iso(base - 600000), ends_at: iso(base + endsIn),
    items: [item(1), item(2)] }, o);
}
function progRound(id, endsIn, base, o) {
  base = base == null ? SERVER_T : base;
  return Object.assign({ kind: 'program', flash_sale_id: id, title: 'Chương trình ' + id, starts_at: iso(base - 60000), ends_at: iso(base + endsIn),
    items: [item(1, { flash_price: 99000 }), item(5, { flash_price: 120000 })] }, o);
}
const nextProg = (id, startsIn, base) => ({ flash_sale_id: id, name: 'Chương trình ' + id, starts_at: iso((base == null ? SERVER_T : base) + startsIn) });
const body = (round, next, at) => ({ server_now: iso(at == null ? SERVER_T : at), round, next_program: next || null });

function setup(opts) {
  opts = opts || {};
  const clock = { t: opts.clientNow == null ? 1000000 : opts.clientNow };
  const rnd = { v: opts.random == null ? 0.5 : opts.random };
  class FakeDate extends Date {
    constructor(...a) { if (a.length) super(...a); else super(clock.t); }
    static now() { return clock.t; }
  }
  const fakeMath = Object.assign(Object.create(Math), { random: () => rnd.v });
  let n = 0;
  const pending = new Map();
  const timers = {
    pending,
    setTimeout(fn, ms) { pending.set(++n, { fn, ms }); return n; },
    clearTimeout(id) { pending.delete(id); },
    delays() { return [...pending.values()].map((t) => t.ms); },
    runAll() { const due = [...pending.values()]; pending.clear(); due.forEach((t) => t.fn()); },
  };
  const responses = (opts.responses || []).slice();
  const calls = [];
  const fetch = function (url, init) {
    calls.push({ url, init });
    const next = responses.shift();
    if (!next) return Promise.reject(new Error('khong con response gia'));
    return next(clock);
  };
  const docL = {};
  const events = [];
  const doc = {
    visibilityState: 'visible',
    addEventListener(ev, fn) { (docL[ev] = docL[ev] || []).push(fn); },
    dispatchEvent(e) { events.push({ type: e.type, detail: e.detail }); (docL[e.type] || []).forEach((f) => f(e)); return true; },
    fire(ev) { (docL[ev] || []).forEach((f) => f({ type: ev })); },
  };
  const r = load('flash-sale-state.js', {
    doc,
    globals: { fetch, Date: FakeDate, Math: fakeMath, setTimeout: timers.setTimeout, clearTimeout: timers.clearTimeout },
    window: {},
  });
  return Object.assign(r, {
    api: r.win.BreezeFlashSale, clock, rnd, timers, calls, events, responses, doc,
    push(fn) { responses.push(fn); },
    types: () => events.map((e) => e.type),
    warns: () => r.log.filter((l) => l[0] === 'console.warn'),
    async step(ms, b) { clock.t += ms; responses.push(ok(b)); timers.runAll(); await wait(); },
  });
}
const ok = (b, rtt) => (clock) => { if (rtt) clock.t += rtt; return Promise.resolve(okRes(b)); };
const fail = (status) => () => Promise.resolve(httpErr(status));
const netErr = () => () => Promise.reject(new TypeError('Failed to fetch'));

console.log('flash-sale-state.js');

(async () => {
  {
    const round = defRound(3000000);
    const r = setup({ responses: [ok(body(round, nextProg(4, 3000000)))] });
    eq('get() truoc khi co ket qua lan dau -> null', r.api.get(), null);
    check('ready la Promise', r.api.ready && typeof r.api.ready.then === 'function');
    const st = await r.api.ready;
    eq('goi dung 1 lan GET /api/flash-sales/current', r.calls.map((c) => c.url), ['/api/flash-sales/current']);
    eq('cache: no-store', r.calls[0].init.cache, 'no-store');
    eq('ready resolve { round, next_program }', [Object.keys(st).sort(), st.round.kind, st.next_program.flash_sale_id], [['next_program', 'round'], 'default', 4]);
    eq('get() -> { round, next_program }', [r.api.get().round.ends_at, r.api.get().next_program.name], [round.ends_at, 'Chương trình 4']);
    eq('lan tai dau KHONG phat su kien', r.events.length, 0);
    check('BreezeFlashSale bi dong bang', Object.isFrozen(r.api));
    eq('API du ham', ['ready', 'get', 'now', 'remainingMs', 'nextRemainingMs', 'onChange'].map((k) => k in r.api), [true, true, true, true, true, true]);
    await wait();
    eq('khong goi them khi chua toi moc', r.calls.length, 1);
  }

  {
    const r = setup({ clientNow: SERVER_T - 86400000, responses: [ok(body(progRound(1, 1800000), null), 400)] });
    await r.api.ready;
    eq('now() = server_now + nua thoi gian khu hoi', r.api.now(), SERVER_T + 200);
    eq('remainingMs() tinh theo gio server toi round.ends_at, khong theo gio may', r.api.remainingMs(), 1800000 - 200);
    eq('khong co next_program -> nextRemainingMs null', r.api.nextRemainingMs(), null);
    r.clock.t += 1000;
    eq('may chay them 1 giay -> remainingMs giam 1 giay', r.api.remainingMs(), 1800000 - 1200);
    r.clock.t += 10 * 3600000;
    eq('qua moc -> remainingMs = 0 (khong am)', r.api.remainingMs(), 0);
  }
  for (const [label, skew] of [['may chay nhanh 2 gio', 7200000], ['may chay cham 3 gio', -3 * 3600000]]) {
    const r = setup({ clientNow: SERVER_T + skew, responses: [ok(body(defRound(600000), nextProg(2, 1500000)))] });
    await r.api.ready;
    eq(label + ' -> remainingMs / nextRemainingMs theo gio server', [r.api.remainingMs(), r.api.nextRemainingMs()], [600000, 1500000]);
    r.clock.t += 1600000;
    eq(label + ' -> qua starts_at -> nextRemainingMs = 0', r.api.nextRemainingMs(), 0);
  }

  for (const [name, resp] of [['HTTP 500', fail(500)], ['HTTP 429', fail(429)], ['mang loi', netErr()],
    ['thieu server_now', ok({ round: defRound(1000) })], ['thieu round', ok({ server_now: iso(SERVER_T), next_program: null })],
    ['round khong co ends_at', ok(body({ kind: 'default', items: [] }))],
    ['dang cu { sale }', ok({ server_now: iso(SERVER_T), sale: { id: 1, status: 'running', ends_at: iso(SERVER_T + 1000) } })],
    ['json khong hop le', () => Promise.resolve({ ok: true, status: 200, json: () => Promise.reject(new SyntaxError('bad')) })]]) {
    const r = setup({ responses: [resp] });
    let rejected = false;
    const st = await r.api.ready.catch(() => { rejected = true; });
    check(name + ' -> ready khong reject', !rejected);
    eq(name + ' -> round / next_program null', [st, r.api.get()], [{ round: null, next_program: null }, { round: null, next_program: null }]);
    eq(name + ' -> remainingMs / nextRemainingMs null', [r.api.remainingMs(), r.api.nextRemainingMs()], [null, null]);
    eq(name + ' -> console.warn, khong nem loi', r.warns().length, 1);
  }
  {
    const r = setup({ responses: [ok(body(defRound(600000), { flash_sale_id: 1, name: 'x', starts_at: 'rac' }))] });
    const st = await r.api.ready;
    eq('next_program khong co starts_at hop le -> null', [st.next_program, r.api.nextRemainingMs()], [null, null]);
  }

  {
    const r = setup({ responses: [netErr(), fail(500), netErr(), fail(503)] });
    await r.api.ready;
    eq('loi lan 1 -> hen thu lai 5000', r.timers.delays(), [5000]);
    r.timers.runAll(); await wait();
    eq('loi lan 2 -> hen thu lai 15000', r.timers.delays(), [15000]);
    r.timers.runAll(); await wait();
    eq('loi lan 3 -> hen thu lai 60000', r.timers.delays(), [60000]);
    r.timers.runAll(); await wait();
    eq('loi lan 4 -> dung, khong hen gi them', r.timers.pending.size, 0);
    eq('tong cong 4 lan goi', r.calls.length, 4);
    eq('van null -> khong phat su kien', r.events.length, 0);
  }
  {
    const r = setup({ responses: [fail(500), ok(body(progRound(3, 1800000)))] });
    const seen = [];
    r.api.onChange((st, prev) => seen.push([st.round && st.round.flash_sale_id, prev && prev.round]));
    await r.api.ready;
    r.timers.runAll(); await wait();
    eq('thu lai thanh cong -> co vong chuong trinh', r.api.get().round.flash_sale_id, 3);
    eq('thu lai thanh cong vao vong chuong trinh -> start + change', r.types(), ['flashsale:start', 'flashsale:change']);
    eq('onChange nhan { round, next_program } va trang thai truoc', seen, [[3, null]]);
    check('sau khi thanh cong -> hen gio toi moc (khong phai nhip thu lai)', r.timers.delays()[0] > 1800000);
  }

  for (const [rv, jitter] of [[0, 1000], [0.5, 2000], [0.999, 2998]]) {
    const r = setup({ random: rv, responses: [ok(body(defRound(10000)))] });
    await r.api.ready;
    eq('random=' + rv + ' -> moc = round.ends_at, hen goi lai = 10000 + ' + jitter, r.timers.delays(), [10000 + jitter]);
  }
  {
    const r = setup({ responses: [ok(body(defRound(3 * 3600000)))] });
    await r.api.ready;
    eq('moc xa 3 gio -> 1 lan hen toi moc (bo chia nho 6 gio)', r.timers.delays(), [3 * 3600000 + 2000]);
    const src = fs.readFileSync(path.join(__dirname, '..', 'flash-sale-state.js'), 'utf8');
    check('khong con MAX_WAIT_MS', !/MAX_WAIT/.test(src));
  }

  {
    const d1 = defRound(10000, SERVER_T, { items: [item(1), item(2)] });
    const r = setup({ responses: [ok(body(d1, nextProg(7, 10000)))] });
    const seen = [];
    r.api.onChange((st, prev) => seen.push([st.round.kind, prev.round.kind]));
    await r.api.ready;
    eq('truoc moc -> chi 1 lan goi', r.calls.length, 1);
    const p1 = progRound(7, 1800000, SERVER_T + 12000, { starts_at: iso(SERVER_T + 10000) });
    await r.step(12000, body(p1, null, SERVER_T + 12000));
    eq('toi moc -> goi lai dung 1 lan', r.calls.length, 2);
    eq('mac dinh -> chuong trinh: start + change (khong end)', r.types(), ['flashsale:start', 'flashsale:change']);
    eq('detail start: vong moi + previous = vong mac dinh', [r.events[0].detail.round.flash_sale_id, r.events[0].detail.previous.kind,
      r.events[0].detail.next_program], [7, 'default', null]);
    eq('onChange 1 lan', seen, [['program', 'default']]);
    eq('hen goi lai toi ends_at vong chuong trinh', r.timers.delays(), [1800000 + 2000]);

    const d2 = defRound(3600000, SERVER_T + 1814000, { starts_at: iso(SERVER_T + 1810000) });
    await r.step(1802000, body(d2, null, SERVER_T + 1814000));
    eq('chuong trinh -> mac dinh: end + change (khong start)', r.types().slice(2), ['flashsale:end', 'flashsale:change']);
    const end = r.events[2].detail;
    eq('detail end: previous = vong chuong trinh vua het, co flash_sale_id + items', [end.previous.kind, end.previous.flash_sale_id,
      end.previous.items.map((p) => [p.id, p.flash_price]), end.round.kind], ['program', 7, [[1, 99000], [5, 120000]], 'default']);

    const d3 = defRound(3600000, SERVER_T + 5416000, { starts_at: iso(SERVER_T + 5414000), items: [item(9)] });
    await r.step(3602000, body(d3, null, SERVER_T + 5416000));
    eq('het vong MAC DINH -> chi change, KHONG end / start', r.types().slice(4), ['flashsale:change']);
    eq('tong su kien end chi 1 lan', r.types().filter((x) => x === 'flashsale:end').length, 1);
  }
  {
    const r = setup({ responses: [ok(body(progRound(1, 5000)))] });
    await r.api.ready;
    await r.step(7000, body(progRound(9, 1800000, SERVER_T + 7000), null, SERVER_T + 7000));
    eq('chuong trinh nay het, chuong trinh khac ngay -> end + start + change', r.types(), ['flashsale:end', 'flashsale:start', 'flashsale:change']);
    eq('end.previous = chuong trinh 1, round = chuong trinh 9', [r.events[0].detail.previous.flash_sale_id, r.events[0].detail.round.flash_sale_id], [1, 9]);
  }
  {
    const p = progRound(1, 5000);
    const r = setup({ responses: [ok(body(p))] });
    await r.api.ready;
    r.clock.t += 7000;
    r.push(fail(500));
    r.timers.runAll(); await wait();
    eq('het vong chuong trinh ma API loi -> end + change, round null', [r.types(), r.events[0].detail.round, r.events[0].detail.previous.flash_sale_id],
      [['flashsale:end', 'flashsale:change'], null, 1]);
    eq('loi -> thu lai 5000', r.timers.delays(), [5000]);
  }
  {
    const r = setup({ responses: [ok(body(defRound(5000)))] });
    await r.api.ready;
    await r.step(7000, body(defRound(5000), null, SERVER_T + 7000));
    eq('trang thai khong doi -> khong phat su kien', r.events.length, 0);
    eq('moc da qua ma server van tra vong cu -> thu lai sau 5000', r.timers.delays(), [5000]);
    r.push(ok(body(defRound(5000), null, SERVER_T + 7000)));
    r.timers.runAll(); await wait();
    eq('lan 2 -> 15000', r.timers.delays(), [15000]);
  }
  {
    const r = setup({ responses: [ok(body(defRound(5000)))] });
    await r.api.ready;
    await r.step(7000, body(defRound(5000), nextProg(3, 600000)));
    eq('cung vong mac dinh, them next_program -> chi change', r.types(), ['flashsale:change']);
    await r.step(0, body(progRound(3, 5000, SERVER_T, { title: 'Tên mới' })));
    await r.step(0, body(progRound(3, 5000, SERVER_T, { title: 'Tên khác' })));
    eq('cung vong chuong trinh, doi ten -> chi change (khong start / end lan nua)', r.types().slice(3), ['flashsale:change']);
  }

  {
    const r = setup({ responses: [ok(body(defRound(10000)))] });
    await r.api.ready;
    r.doc.fire('visibilitychange');
    eq('hien lai khi chua qua moc -> khong goi', r.calls.length, 1);
    r.clock.t += 60000;
    r.doc.visibilityState = 'hidden';
    r.doc.fire('visibilitychange');
    eq('chuyen sang an -> khong goi', r.calls.length, 1);
    r.doc.visibilityState = 'visible';
    r.push(ok(body(progRound(2, 1800000, SERVER_T + 60000), null, SERVER_T + 60000)));
    r.doc.fire('visibilitychange');
    eq('hien lai khi da qua moc -> goi lai ngay', r.calls.length, 2);
    r.doc.fire('visibilitychange');
    eq('dang goi -> khong goi chong', r.calls.length, 2);
    await wait();
    eq('qua moc vao vong chuong trinh -> start + change', r.types(), ['flashsale:start', 'flashsale:change']);
    eq('goi lai ngay -> chi con 1 hen gio moi toi ends_at', r.timers.delays(), [1800000 + 2000]);
  }

  {
    const r = setup({ responses: [ok(body(progRound(1, 5000, SERVER_T, { title: XSS })))] });
    const a = [], b = [];
    r.api.onChange(() => { throw new Error('listener loi'); });
    const off = r.api.onChange(() => a.push(1));
    r.api.onChange(() => b.push(1));
    eq('onChange(khong phai ham) -> tra ham huy', typeof r.api.onChange(null), 'function');
    const st = await r.api.ready;
    eq('ten chuong trinh giu nguyen van (module khong dung HTML)', st.round.title, XSS);
    off();
    await r.step(7000, body(defRound(3600000, SERVER_T + 7000), null, SERVER_T + 7000));
    eq('da huy -> khong nhan', a.length, 0);
    eq('listener khac van nhan du listener truoc nem loi', b.length, 1);
    eq('loi listener -> console.error', r.log.filter((l) => l[0] === 'console.error').length, 1);
  }

  {
    const src = fs.readFileSync(path.join(__dirname, '..', 'flash-sale-state.js'), 'utf8');
    check('khong dung localStorage / sessionStorage', !/localStorage|sessionStorage/.test(src));
    check('khong dung Web Locks / BroadcastChannel', !/navigator\.locks|BroadcastChannel/.test(src));
    check('khong dung setInterval', !/setInterval/.test(src));
    check('khong doc dang cu { sale } / status / starts_in', !/\.sale\b|\bsale\.status|starts_in|'upcoming'|'running'/.test(src));
    check('khong co chu thich', !/\/\*|\/\//.test(src.replace(/https?:\/\//g, '')));
  }
})();
