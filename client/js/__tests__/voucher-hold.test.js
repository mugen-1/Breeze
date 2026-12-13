const { check, eq } = require('./helpers/assert');
const { load, wait } = require('./helpers/sandbox');
const { El, makeDoc } = require('./helpers/dom');

const T0 = Date.parse('2026-12-12T10:00:00.000Z');
const MIN = 60000;
const iso = ms => new Date(ms).toISOString();

function setup(opts) {
  opts = opts || {};
  const doc = makeDoc();
  doc.getElementById('voucher-block').querySelector = () => El('div');
  const clock = { now: T0 };
  const timers = new Map();
  let seq = 0;
  const fakeSetTimeout = (fn, delay) => { const id = ++seq; timers.set(id, { fn, at: clock.now + (delay || 0), delay }); return id; };
  const fakeClearTimeout = (id) => { timers.delete(id); };
  class FakeDate extends Date { static now() { return clock.now; } }
  const calls = [], storage = [], session = { value: opts.session || null };
  const authCbs = [];
  const net = {
    reply: body => ({ valid: true, code: body.code, label: 'Giảm', percentOff: 10, discountAmount: 10000, subtotal: 100000, total: 90000,
      voucherHoldToken: 'vh-' + body.code + '-1', holdExpiresAt: iso(clock.now + 10 * MIN) }),
  };
  const r = load('voucher.js', {
    deps: ['utils-i18n.js'], doc,
    globals: {
      Date: FakeDate, setTimeout: fakeSetTimeout, clearTimeout: fakeClearTimeout,
      sessionStorage: {
        getItem: k => (k === 'breeze_voucher' ? session.value : null),
        setItem: (k, v) => { storage.push(['session.set', k, String(v)]); session.value = String(v); },
        removeItem: k => { storage.push(['session.remove', k]); session.value = null; },
      },
      localStorage: { getItem: () => null, setItem: (k, v) => storage.push(['local.set', k, String(v)]), removeItem() {} },
    },
    window: {
      __i18n: { t: key => key },
      AuthHelper: {
        onChange(cb) { authCbs.push(cb); },
        apiFetch: async (url, o) => {
          const body = JSON.parse(o.body);
          calls.push({ url, body });
          return { status: 200, json: async () => net.reply(body) };
        },
      },
    },
  });
  const advance = async (ms) => {
    clock.now += ms;
    for (;;) {
      const due = [...timers.entries()].filter(([, t]) => t.at <= clock.now).sort((a, b) => a[1].at - b[1].at)[0];
      if (!due) break;
      timers.delete(due[0]);
      due[1].fn();
      await wait(5);
    }
    await wait(5);
  };
  const apply = async (code) => {
    doc.getElementById('voucher-code').value = code;
    doc.getElementById('voucher-apply').click();
    await wait(5);
  };
  const summary = async (subtotal) => {
    doc.fire('checkout:summary', { detail: { subtotal, ship: 0 } });
    await advance(300);
  };
  return { ...r, doc, clock, timers, calls, storage, net, session, advance, apply, summary,
    login: async () => { authCbs.forEach(cb => cb({ uid: 'u1' })); await wait(5); },
    msg: () => doc.getElementById('voucher-msg'),
    holdTimers: () => [...timers.values()].filter(t => t.delay > 1000) };
}

console.log('voucher.js — vé giữ mã ở checkout');

(async () => {
  {
    const r = setup();
    r.doc.fire('checkout:summary', { detail: { subtotal: 100000, ship: 0 } });
    await r.apply('test10');
    eq('áp mã lần đầu không gửi vé', r.calls.map(c => c.body), [{ code: 'TEST10' }]);
    eq('áp mã thành công lưu vé trong bộ nhớ', r.win.BreezeVoucher.getHoldToken(), 'vh-TEST10-1');
    eq('sessionStorage chỉ có mã, không có vé', r.storage, [['session.set', 'breeze_voucher', 'TEST10']]);
    check('không chỗ nào trong storage chứa vé', r.storage.every(w => !String(w[2]).includes('vh-')));
    eq('hẹn đúng 1 giờ hết vé, sau 10 phút', r.holdTimers().map(t => t.at - T0), [10 * MIN]);
  }

  {
    const r = setup();
    r.doc.fire('checkout:summary', { detail: { subtotal: 100000, ship: 0 } });
    await r.apply('TEST10');
    r.net.reply = body => ({ valid: true, code: body.code, label: 'Giảm', discountAmount: 15000, subtotal: 150000, total: 135000,
      voucherHoldToken: body.voucherHoldToken, holdExpiresAt: iso(T0 + 10 * MIN) });
    r.clock.now = T0 + 2 * MIN;
    await r.summary(150000);
    eq('giỏ đổi -> refresh gửi kèm vé', r.calls.at(-1).body, { code: 'TEST10', voucherHoldToken: 'vh-TEST10-1' });
    eq('nhận lại đúng vé cũ, số tiền giảm mới', [r.win.BreezeVoucher.getHoldToken(), r.doc.getElementById('voucher-discount-amount').textContent],
      ['vh-TEST10-1', '−15.000₫']);
    eq('hạn vé giữ nguyên mốc lần áp đầu', r.holdTimers().map(t => t.at - T0), [10 * MIN]);
    r.win.BreezeVoucher.revalidate();
    await r.advance(300);
    eq('revalidate cũng gửi kèm vé', r.calls.at(-1).body.voucherHoldToken, 'vh-TEST10-1');
    r.net.reply = body => ({ valid: true, code: body.code, label: 'Giảm', discountAmount: 15000, subtotal: 150000, total: 135000,
      voucherHoldToken: 'vh-TEST10-2', holdExpiresAt: iso(r.clock.now + 10 * MIN) });
    r.win.BreezeVoucher.revalidate();
    await r.advance(300);
    eq('server trả vé khác -> cập nhật đúng vé đó và hẹn lại giờ', [r.win.BreezeVoucher.getHoldToken(), r.holdTimers().length],
      ['vh-TEST10-2', 1]);
  }

  {
    const r = setup();
    r.doc.fire('checkout:summary', { detail: { subtotal: 100000, ship: 0 } });
    await r.apply('TEST10');
    r.win.BreezeVoucher.clear();
    await r.apply('KHAC20');
    eq('áp mã khác không gửi vé cũ', r.calls.at(-1).body, { code: 'KHAC20' });
    eq('vé mới thuộc mã mới', r.win.BreezeVoucher.getHoldToken(), 'vh-KHAC20-1');
    r.doc.getElementById('voucher-code').value = 'KHAC20';
    r.doc.getElementById('voucher-code').fire('input');
    await r.advance(400);
    eq('kiểm tra trực tiếp cùng mã đang áp thì gửi kèm vé', r.calls.at(-1).body, { code: 'KHAC20', voucherHoldToken: 'vh-KHAC20-1' });
    r.doc.getElementById('voucher-code').value = 'MOI30';
    r.doc.getElementById('voucher-code').fire('input');
    await r.advance(400);
    eq('kiểm tra trực tiếp mã khác không gửi vé', r.calls.at(-1).body, { code: 'MOI30' });
  }

  {
    const r = setup();
    r.doc.fire('checkout:summary', { detail: { subtotal: 100000, ship: 0 } });
    await r.apply('TEST10');
    r.net.reply = () => ({ valid: false, reason: 'INACTIVE', message: 'Mã giảm giá đã ngưng áp dụng' });
    await r.advance(10 * MIN - 1);
    eq('chưa tới hạn thì chưa gọi lại', r.calls.length, 1);
    await r.advance(1);
    eq('tới holdExpiresAt -> validate lại không kèm vé', r.calls.at(-1).body, { code: 'TEST10' });
    eq('hết vé + không hợp lệ -> bỏ mã, panel mở (expanded), hiện message server kiểu lỗi',
      [r.win.BreezeVoucher.getAppliedCode(), r.doc.getElementById('voucher-block').dataset.state, r.msg().textContent, r.msg().classList.contains('is-err')],
      [null, 'expanded', 'Mã giảm giá đã ngưng áp dụng', true]);
    eq('ô nhập điền sẵn mã vừa bị bỏ, nút Áp dụng bấm được', [r.doc.getElementById('voucher-code').value, r.doc.getElementById('voucher-apply').disabled],
      ['TEST10', false]);
    eq('dòng Giảm giá mở lại được (aria-expanded = true, không khoá)',
      [r.doc.getElementById('voucher-line').getAttribute('aria-expanded'), r.doc.getElementById('voucher-line').disabled], ['true', false]);
    eq('bỏ mã -> xoá mã khỏi sessionStorage', r.session.value, null);
    eq('tổng tiền về không giảm', r.doc.getElementById('voucher-discount-amount').textContent, '−0₫');
    eq('không còn hẹn giờ vé', r.holdTimers().length, 0);
  }

  {
    const r = setup();
    r.doc.fire('checkout:summary', { detail: { subtotal: 100000, ship: 0 } });
    await r.apply('TEST10');
    r.net.reply = () => ({ valid: false, reason: 'TOO_MANY_ITEMS', message: 'Mã này chỉ áp dụng cho đơn tối đa 5 sản phẩm' });
    await r.summary(150000);
    eq('đối chứng: giỏ đổi + không hợp lệ -> vẫn bỏ mã im lặng, về collapsed',
      [r.win.BreezeVoucher.getAppliedCode(), r.doc.getElementById('voucher-block').dataset.state, r.msg().textContent,
        r.doc.getElementById('voucher-code').value], [null, 'collapsed', '', '']);
    eq('đối chứng: bỏ mã khi giỏ đổi cũng huỷ hẹn giờ vé', r.holdTimers().length, 0);
  }

  {
    const r = setup();
    r.doc.fire('checkout:summary', { detail: { subtotal: 100000, ship: 0 } });
    await r.apply('TEST10');
    r.net.reply = body => ({ valid: true, code: body.code, label: 'Giảm', percentOff: 5, discountAmount: 5000, subtotal: 100000, total: 95000,
      voucherHoldToken: 'vh-TEST10-new', holdExpiresAt: iso(r.clock.now + 10 * MIN) });
    await r.advance(10 * MIN);
    eq('tới hạn và còn hợp lệ -> gửi không kèm vé', r.calls.at(-1).body, { code: 'TEST10' });
    eq('cập nhật số tiền giảm và vé mới', [r.win.BreezeVoucher.getHoldToken(), r.doc.getElementById('voucher-discount-amount').textContent,
      r.win.BreezeVoucher.getAppliedCode()], ['vh-TEST10-new', '−5.000₫', 'TEST10']);
    eq('hẹn giờ cho vé mới', r.holdTimers().map(t => t.at - T0), [20 * MIN]);
    eq('không hiện lỗi', r.msg().textContent, '');
  }

  {
    const r = setup();
    r.doc.fire('checkout:summary', { detail: { subtotal: 100000, ship: 0 } });
    await r.apply('TEST10');
    r.clock.now = T0 + 10 * MIN;
    eq('getHoldToken trả null khi vé hết hạn theo giờ client', r.win.BreezeVoucher.getHoldToken(), null);
    r.clock.now = T0 + 10 * MIN - 1;
    eq('getHoldToken còn trả vé trước hạn 1ms', r.win.BreezeVoucher.getHoldToken(), 'vh-TEST10-1');
    r.win.BreezeVoucher.clear();
    eq('clear xoá vé, mã và hẹn giờ', [r.win.BreezeVoucher.getHoldToken(), r.win.BreezeVoucher.getAppliedCode(), r.holdTimers().length],
      [null, null, 0]);
    await r.advance(20 * MIN);
    eq('sau clear không còn gọi validate', r.calls.length, 1);
  }

  {
    const r = setup();
    r.doc.fire('checkout:summary', { detail: { subtotal: 100000, ship: 0 } });
    r.net.reply = body => ({ valid: true, code: body.code, label: 'Giảm', discountAmount: 10000, subtotal: 100000, total: 90000,
      voucherHoldToken: null, holdExpiresAt: null });
    await r.apply('TEST10');
    eq('server không cấp vé -> không giữ vé, không hẹn giờ', [r.win.BreezeVoucher.getHoldToken(), r.holdTimers().length], [null, 0]);
  }

  {
    const r = setup();
    r.doc.fire('checkout:summary', { detail: { subtotal: 100000, ship: 0 } });
    r.clock.now = T0 + 11 * MIN;
    r.net.reply = body => ({ valid: true, code: body.code, label: 'Giảm', discountAmount: 10000, subtotal: 100000, total: 90000,
      voucherHoldToken: 'vh-old', holdExpiresAt: iso(T0 + 10 * MIN) });
    await r.apply('TEST10');
    eq('giờ client đã qua holdExpiresAt -> getHoldToken null', r.win.BreezeVoucher.getHoldToken(), null);
    r.net.reply = () => ({ valid: false, reason: 'USAGE_LIMIT', message: 'Mã giảm giá đã hết lượt sử dụng' });
    await r.advance(0);
    eq('hẹn giờ chạy ngay, validate không kèm vé, bỏ mã, mở panel + hiện lỗi',
      [r.calls.at(-1).body, r.win.BreezeVoucher.getAppliedCode(), r.doc.getElementById('voucher-block').dataset.state, r.msg().textContent],
      [{ code: 'TEST10' }, null, 'expanded', 'Mã giảm giá đã hết lượt sử dụng']);
  }

  {
    const r = setup({ session: 'TEST10' });
    r.doc.fire('checkout:summary', { detail: { subtotal: 100000, ship: 0 } });
    await r.login();
    eq('khôi phục từ sessionStorage không gửi vé', r.calls.map(c => c.body), [{ code: 'TEST10' }]);
    eq('khôi phục thành công nhận vé mới vào bộ nhớ', r.win.BreezeVoucher.getHoldToken(), 'vh-TEST10-1');
    eq('khôi phục không ghi thêm gì ngoài mã', r.storage, [['session.set', 'breeze_voucher', 'TEST10']]);
    r.win.BreezeVoucher.clear();
  }

  {
    const r = setup({ session: 'TEST10' });
    r.net.reply = () => ({ valid: false, reason: 'INACTIVE', message: 'Mã giảm giá đã ngưng áp dụng' });
    await r.login();
    eq('khôi phục không hợp lệ -> xoá im lặng, panel vẫn collapsed, ô nhập trống',
      [r.session.value, r.msg().textContent, r.win.BreezeVoucher.getAppliedCode(), r.doc.getElementById('voucher-block').dataset.state,
        r.doc.getElementById('voucher-code').value], [null, '', null, 'collapsed', '']);
  }

  {
    const msgs = [
      ['MIN_SUBTOTAL', 'Đơn hàng cần thêm 50.000₫ để áp dụng mã'],
      ['CUSTOMER_LIMIT', 'Bạn đã dùng mã này đủ 1 lần'],
      ['USAGE_LIMIT', 'Mã giảm giá đã hết lượt sử dụng'],
      ['INACTIVE', 'Mã giảm giá đã ngưng áp dụng'],
    ];
    for (const [reason, message] of msgs) {
      const r = setup();
      r.doc.fire('checkout:summary', { detail: { subtotal: 100000, ship: 0 } });
      r.net.reply = () => ({ valid: false, reason, message, ...(reason === 'MIN_SUBTOTAL' ? { missing: 50000 } : {}) });
      await r.apply('TEST10');
      eq('lỗi ' + reason + ' hiện nguyên văn message server', [r.msg().textContent, r.msg().classList.contains('is-err')], [message, true]);
    }
  }
})().catch(e => { console.error(e); process.exitCode = 1; });
