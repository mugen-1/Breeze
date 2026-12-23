const fs = require('fs');
const path = require('path');
const { check, eq } = require('./helpers/assert');
const { load, wait, JS_DIR } = require('./helpers/sandbox');
const { El, makeDoc } = require('./helpers/dom');

const T0 = Date.parse('2026-12-13T10:00:00.000Z');
const MIN = 60000;
const LIST = '/api/vouchers/available';
const VALIDATE = '/api/vouchers/validate';
const REASONS = ['NOT_FIRST_ORDER', 'RETURNING_ONLY', 'TOO_FEW_ITEMS', 'TOO_MANY_ITEMS', 'MIN_SUBTOTAL', 'USAGE_LIMIT', 'CUSTOMER_LIMIT', 'EMPTY_CART'];
const read = f => fs.readFileSync(path.join(JS_DIR, f), 'utf8');

const item = (code, over) => Object.assign({ code, label: 'Mô tả ' + code, percentOff: 10, maxDiscount: null, minItems: null, maxItems: null,
  audience: 'all', eligible: true, reason: null, missing: null, estimatedDiscount: 10000 }, over);
const off = (code, reason, over) => item(code, Object.assign({ eligible: false, reason, estimatedDiscount: null }, over));

function realI18n(lang) {
  const doc = makeDoc();
  const r = load('i18n.js', { doc });
  r.win.__i18n.current = lang;
  return r.win.__i18n;
}

function setup(opts) {
  opts = opts || {};
  const doc = makeDoc();
  doc.getElementById('voucher-block').querySelector = () => El('div');
  doc.getElementById('voucher-list-box').hidden = true;
  const listEl = doc.getElementById('voucher-list');
  listEl.contains = x => listEl.children.some(li => li.children[0] === x);
  const clock = { now: T0 }, timers = new Map(), calls = [], storage = [], session = { value: opts.session || null }, authCbs = [];
  let seq = 0;
  class FakeDate extends Date { static now() { return clock.now; } }
  const net = {
    list: () => ({ status: 200, body: { vouchers: opts.vouchers || [] } }),
    validate: body => ({ valid: true, code: body.code, label: 'x', percentOff: 10, discountAmount: 10000, subtotal: 100000, total: 90000,
      voucherHoldToken: 'vh-' + body.code, holdExpiresAt: new Date(clock.now + 10 * MIN).toISOString() }),
  };
  const i18n = opts.i18n || { t: (key, p) => key + (p ? JSON.stringify(p) : '') };
  const r = load('voucher.js', {
    deps: ['utils-i18n.js'], doc,
    globals: {
      Date: FakeDate,
      setTimeout: (fn, delay) => { const id = ++seq; timers.set(id, { fn, at: clock.now + (delay || 0) }); return id; },
      clearTimeout: id => { timers.delete(id); },
      sessionStorage: { getItem: () => session.value, setItem: (k, v) => { storage.push([k, String(v)]); session.value = String(v); },
        removeItem: () => { session.value = null; } },
      localStorage: { getItem: () => null, setItem: (k, v) => storage.push([k, String(v)]), removeItem() {} },
    },
    window: {
      __i18n: i18n,
      BreezeCheckout: { priceHoldToken: () => opts.priceHold || null },
      AuthHelper: {
        onChange(cb) { authCbs.push(cb); },
        apiFetch: async (url, o) => {
          calls.push({ url, method: o.method || 'GET', headers: o.headers || null, body: o.body ? JSON.parse(o.body) : null });
          if (url === LIST) {
            const a = await net.list();
            return { status: a.status, ok: a.status === 200, json: async () => a.body };
          }
          const v = await net.validate(JSON.parse(o.body));
          return { status: 200, json: async () => v };
        },
      },
    },
  });
  const advance = async ms => {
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
  const summary = (subtotal, count) => doc.fire('checkout:summary', { detail: { subtotal, ship: 0, count } });
  const text = el => [el.textContent].concat(el.children.map(text)).filter(Boolean).join('|');
  const items = () => listEl.children.map(li => li.children[0]);
  return {
    ...r, doc, net, calls, storage, session, advance, summary, items, clock,
    login: async () => { authCbs.forEach(cb => cb({ uid: 'u1' })); await advance(300); },
    logout: () => authCbs.forEach(cb => cb(null)),
    texts: () => items().map(text),
    btn: code => items().find(b => b.getAttribute('data-code') === code),
    has: (code, cls) => items().find(b => b.getAttribute('data-code') === code).className.split(' ').includes(cls),
    lists: () => calls.filter(c => c.url === LIST).length,
    validates: () => calls.filter(c => c.url === VALIDATE).map(c => c.body),
    box: () => doc.getElementById('voucher-list-box'),
    note: () => doc.getElementById('voucher-list-msg').textContent,
    msg: () => doc.getElementById('voucher-msg').textContent,
    state: () => doc.getElementById('voucher-block').dataset.state,
    pick: async (code) => { r.doc.getElementById('voucher-list').children.map(li => li.children[0])
      .find(b => b.getAttribute('data-code') === code).click(); await wait(10); },
  };
}
const MIX = [item('VIP20', { percentOff: 20, maxDiscount: 50000 }), item('TEN10'), off('MUA5', 'TOO_FEW_ITEMS', { missing: 2, minItems: 5 })];

console.log('voucher.js — danh sách mã đang có ở checkout');

(async () => {
  {
    const r = setup({ vouchers: MIX });
    r.summary(100000, 3);
    await r.advance(1000);
    eq('chưa đăng nhập -> chưa tải danh sách, khu vực còn ẩn', [r.lists(), r.box().hidden], [0, true]);
    await r.login();
    eq('vào trang -> tải đúng 1 lần bằng GET, không gửi body', r.calls, [{ url: LIST, method: 'GET', headers: null, body: null }]);
    eq('hiện đủ mã, giữ thứ tự server trả', r.items().map(b => b.getAttribute('data-code')), ['VIP20', 'TEN10', 'MUA5']);
    eq('khu vực danh sách hiện ra, không có thông báo lỗi', [r.box().hidden, r.note()], [false, '']);
    eq('mã đủ điều kiện: bấm được', [r.has('VIP20', 'is-disabled'), r.btn('VIP20').getAttribute('aria-disabled'), r.btn('VIP20').getAttribute('tabindex'),
      r.btn('VIP20').type], [false, null, null, 'button']);
    eq('mã chưa đủ điều kiện: mờ, aria-disabled, tabindex -1', [r.has('MUA5', 'is-disabled'), r.btn('MUA5').getAttribute('aria-disabled'),
      r.btn('MUA5').getAttribute('tabindex')], [true, 'true', '-1']);
    const before = [r.calls.length, r.state(), r.doc.getElementById('voucher-code').value];
    await r.pick('MUA5');
    eq('bấm mã mờ không làm gì', [r.calls.length, r.state(), r.doc.getElementById('voucher-code').value], before);
  }

  {
    const r = setup({ i18n: realI18n('vi'), vouchers: [
      item('VIP20', { percentOff: 20, maxDiscount: 50000, minItems: 2, maxItems: 5, audience: 'returning' }), item('NEW1', { audience: 'new', minItems: 2 }),
      item('MAX3', { maxItems: 3 }), item('TEN10'),
      off('R1', 'NOT_FIRST_ORDER'), off('R2', 'RETURNING_ONLY'), off('R3', 'TOO_FEW_ITEMS', { missing: 2, minItems: 5 }), off('R4', 'TOO_MANY_ITEMS', { maxItems: 4 }),
      off('R5', 'MIN_SUBTOTAL', { missing: 50000 }), off('R6', 'USAGE_LIMIT'), off('R7', 'CUSTOMER_LIMIT'), off('R8', 'EMPTY_CART')] });
    await r.login();
    eq('VI: mã, mô tả, mức giảm, điều kiện hoặc lý do', r.texts(), [
      'VIP20|Mô tả VIP20|Giảm 20%, tối đa 50.000₫|Khách đã mua · Từ 2 đến 5 sản phẩm',
      'NEW1|Mô tả NEW1|Giảm 10%|Khách mua lần đầu · Từ 2 sản phẩm',
      'MAX3|Mô tả MAX3|Giảm 10%|Tối đa 3 sản phẩm',
      'TEN10|Mô tả TEN10|Giảm 10%',
      'R1|Mô tả R1|Giảm 10%|Chỉ dành cho khách mua lần đầu',
      'R2|Mô tả R2|Giảm 10%|Chỉ dành cho khách đã mua',
      'R3|Mô tả R3|Giảm 10%|Cần thêm 2 sản phẩm',
      'R4|Mô tả R4|Giảm 10%|Giỏ tối đa 4 sản phẩm',
      'R5|Mô tả R5|Giảm 10%|Cần thêm 50.000₫',
      'R6|Mô tả R6|Giảm 10%|Mã đã hết lượt dùng',
      'R7|Mô tả R7|Giảm 10%|Bạn đã dùng hết lượt cho mã này',
      'R8|Mô tả R8|Giảm 10%|Giỏ hàng trống']);
    check('đủ cả 8 lý do', REASONS.every(x => read('voucher.js').includes(x + ": 'co.vl")));
  }

  {
    const tr = { lang: 'vi' }, vi = realI18n('vi'), en = realI18n('en');
    const r = setup({ i18n: { t: (k, p) => (tr.lang === 'vi' ? vi : en).t(k, p) }, vouchers: [off('R3', 'TOO_FEW_ITEMS', { missing: 2 }), item('VIP20', { maxDiscount: 50000 })] });
    await r.login();
    const n = r.lists();
    tr.lang = 'en';
    r.doc.fire('langchange');
    await r.advance(1000);
    eq('đổi ngôn ngữ: vẽ lại bằng dữ liệu đang có, không gọi lại API', [r.texts(), r.lists()],
      [['R3|Mô tả R3|10% off|Add 2 more item(s)', 'VIP20|Mô tả VIP20|10% off, up to 50.000₫'], n]);
  }

  {
    const src = read('i18n.js');
    const keys = [...new Set(read('voucher.js').match(/co\.v[lc]\w+/g))];
    const vi = realI18n('vi'), en = realI18n('en');
    eq('mọi khoá co.vl* / co.vc* dùng trong voucher.js đều có ở cả VI và EN', keys.filter(k => vi.t(k) === k || en.t(k) === k || vi.t(k) === en.t(k)), []);
    const ph = s => (s.match(/\{\w+\}/g) || []).sort().join();
    eq('biến trong câu dịch giống nhau ở VI và EN', keys.filter(k => ph(vi.t(k)) !== ph(en.t(k))), []);
    const defined = src.match(/'co\.vl\w+'/g).sort();
    eq('mỗi khoá co.vl* khai đúng 2 lần', defined.filter(k => defined.filter(x => x === k).length !== 2), []);
    const html = fs.readFileSync(path.join(JS_DIR, '..', 'checkout.html'), 'utf8');
    const css = fs.readFileSync(path.join(JS_DIR, '..', 'css', 'checkout.css'), 'utf8');
    check('markup: danh sách nằm trong khối voucher, sau ô nhập mã', html.indexOf('id="voucher-block"') < html.indexOf('id="voucher-code"')
      && html.indexOf('id="voucher-code"') < html.indexOf('id="voucher-list"') && html.indexOf('id="voucher-list"') < html.indexOf('id="co-oi-total"'));
    check('CSS: mã mờ có opacity thấp và con trỏ not-allowed', /\.voucher-item\.is-disabled \{ opacity: \.5; cursor: not-allowed; \}/.test(css));
  }

  {
    const XSS = '<img src=x onerror=alert(1)>';
    const r = setup({ vouchers: [item('VIP20', { label: XSS })] });
    await r.login();
    const label = r.btn('VIP20').children.find(c => c.className === 'voucher-item-label');
    eq('mô tả do admin nhập đi qua textContent', [label.textContent, label.innerHTML], [XSS, '']);
  }

  {
    const r = setup({ vouchers: MIX, priceHold: 'ph-1' });
    r.summary(100000, 3);
    await r.login();
    eq('có vé giữ giá -> gửi qua header', r.calls.find(c => c.url === LIST).headers, { 'X-Price-Hold-Token': 'ph-1' });
    const n = r.lists();
    await r.pick('VIP20');
    eq('bấm mã đủ điều kiện -> validate đúng mã, như nhập tay', r.validates(), [{ code: 'VIP20', priceHoldToken: 'ph-1' }]);
    eq('áp dụng thành công: trạng thái, mã, vé, tiền giảm', [r.state(), r.win.BreezeVoucher.getAppliedCode(), r.win.BreezeVoucher.getHoldToken(),
      r.doc.getElementById('voucher-discount-amount').textContent], ['applied', 'VIP20', 'vh-VIP20', '−10.000₫']);
    eq('mã đang áp dụng được đánh dấu ngay', [r.has('VIP20', 'is-applied'), r.btn('VIP20').getAttribute('aria-pressed'), r.has('TEN10', 'is-applied'),
      r.texts()[0].includes('co.vlApplied'), r.texts()[1].includes('co.vlApplied')], [true, 'true', false, true, false]);
    await r.advance(300);
    eq('áp mã xong -> tải lại danh sách 1 lần', r.lists(), n + 1);
    await r.pick('VIP20');
    eq('bấm lại mã đang áp dụng -> không gọi lại', r.validates().length, 1);
    check('không lưu vé hay danh sách vào storage', r.storage.every(([k, v]) => k === 'breeze_voucher' && v === 'VIP20'));
    r.doc.getElementById('voucher-remove').click();
    eq('bỏ mã -> bỏ đánh dấu', [r.has('VIP20', 'is-applied'), r.state()], [false, 'collapsed']);
    await r.advance(300);
    eq('bỏ mã -> tải lại danh sách', r.lists(), n + 2);
  }

  {
    const r = setup({ vouchers: MIX });
    await r.login();
    r.net.validate = () => ({ valid: false, reason: 'USAGE_LIMIT', message: 'Mã giảm giá đã hết lượt sử dụng' });
    await r.pick('VIP20');
    eq('bấm mã nhưng server từ chối -> mở ô nhập, điền sẵn mã, hiện lỗi như nhập tay',
      [r.state(), r.doc.getElementById('voucher-code').value, r.msg(), r.win.BreezeVoucher.getAppliedCode()],
      ['expanded', 'VIP20', 'Mã giảm giá đã hết lượt sử dụng', null]);
  }

  {
    const r = setup({ vouchers: MIX });
    await r.login();
    await r.pick('VIP20');
    await r.advance(300);
    const ok = r.net.validate;
    r.net.validate = () => ({ valid: false, reason: 'INACTIVE', message: 'Mã giảm giá đã ngưng áp dụng' });
    await r.pick('TEN10');
    eq('đang áp mã, chọn mã khác bị từ chối -> giữ mã và vé cũ, báo lỗi trong danh sách',
      [r.win.BreezeVoucher.getAppliedCode(), r.win.BreezeVoucher.getHoldToken(), r.state(), r.note()], ['VIP20', 'vh-VIP20', 'applied', 'Mã giảm giá đã ngưng áp dụng']);
    r.net.validate = ok;
    await r.pick('TEN10');
    eq('chọn mã khác hợp lệ -> thay mã, vé mới, xoá thông báo', [r.win.BreezeVoucher.getAppliedCode(), r.win.BreezeVoucher.getHoldToken(), r.note(), r.session.value],
      ['TEN10', 'vh-TEN10', '', 'TEN10']);
    eq('không gửi vé của mã cũ', r.validates().at(-1), { code: 'TEN10' });
  }

  {
    const r = setup({ vouchers: MIX });
    r.summary(100000, 3);
    await r.login();
    let n = r.lists();
    r.summary(100000, 3);
    await r.advance(1000);
    eq('giỏ không đổi -> không tải lại', r.lists(), n);
    r.summary(150000, 4);
    r.summary(200000, 5);
    await r.advance(300);
    eq('giỏ đổi liên tiếp -> gom thành 1 lần tải', r.lists(), n + 1);
    n = r.lists();
    r.summary(200000, 2);
    await r.advance(300);
    eq('cùng tạm tính nhưng khác số sản phẩm -> vẫn tải lại', r.lists(), n + 1);
    r.logout();
    r.summary(1, 1);
    await r.advance(300);
    eq('đăng xuất -> không tải nữa', r.lists(), n + 1);
  }

  {
    const r = setup({ vouchers: MIX });
    await r.login();
    await r.pick('VIP20');
    await r.advance(300);
    const n = r.lists();
    await r.advance(10 * MIN);
    await r.advance(300);
    eq('vé hết hạn -> tải lại danh sách', r.lists(), n + 1);
  }

  {
    const r = setup({ vouchers: [item('TEN10')] });
    r.session.value = 'NGUNG';
    await r.login();
    eq('mã đang áp đã bị ngưng: không có trong danh sách, thanh mã và vé giữ nguyên',
      [r.items().map(b => b.getAttribute('data-code')), r.state(), r.win.BreezeVoucher.getAppliedCode(), r.win.BreezeVoucher.getHoldToken()],
      [['TEN10'], 'applied', 'NGUNG', 'vh-NGUNG']);
    r.net.list = () => ({ status: 200, body: { vouchers: [off('NGUNG', 'TOO_FEW_ITEMS', { missing: 1 })] } });
    r.summary(1000, 9);
    await r.advance(300);
    eq('mã đang áp theo vé mà danh sách báo chưa đủ -> vẫn đánh dấu đang áp dụng, không mờ, không bị bỏ',
      [r.has('NGUNG', 'is-applied'), r.has('NGUNG', 'is-disabled'), r.win.BreezeVoucher.getAppliedCode()], [true, false, 'NGUNG']);
  }

  for (const [name, reply] of [['429', () => ({ status: 429, body: {} })], ['500', () => ({ status: 500, body: {} })],
    ['mất mạng', () => { throw new Error('net'); }], ['body sai', () => ({ status: 200, body: {} })]]) {
    const r = setup({ vouchers: MIX });
    r.net.list = reply;
    await r.login();
    eq('tải danh sách lỗi (' + name + ') -> hiện 1 dòng nhỏ, không có mã nào', [r.box().hidden, r.note(), r.items().length], [false, 'co.vlLoadErr', 0]);
    r.doc.getElementById('voucher-code').value = 'tay99';
    r.doc.getElementById('voucher-apply').click();
    await wait(10);
    eq('... nhập tay vẫn áp được mã', [r.win.BreezeVoucher.getAppliedCode(), r.msg()], ['TAY99', '']);
    r.net.list = () => ({ status: 200, body: { vouchers: MIX } });
    await r.advance(300);
    eq('... lần tải sau thành công thì hết báo lỗi', [r.note(), r.items().length], ['', 3]);
  }

  {
    const r = setup({ vouchers: [] });
    await r.login();
    eq('không có mã nào -> ẩn cả khu vực', [r.lists(), r.box().hidden], [1, true]);
  }

  {
    const r = setup({ vouchers: MIX });
    const waits = [];
    r.net.list = () => new Promise(res => waits.push(res));
    await r.login();
    r.summary(5, 5);
    await r.advance(300);
    waits[1]({ status: 200, body: { vouchers: [item('MOI')] } });
    await wait(10);
    waits[0]({ status: 200, body: { vouchers: [item('CU')] } });
    await wait(10);
    eq('phản hồi cũ về sau không ghi đè danh sách mới', r.items().map(b => b.getAttribute('data-code')), ['MOI']);
  }

  {
    const r = setup({ vouchers: MIX });
    await r.login();
    r.doc.activeElement = r.btn('TEN10');
    r.doc.fire('langchange');
    check('vẽ lại danh sách không làm mất focus bàn phím', r.btn('TEN10')._focused === true);
  }

  {
    const GROUP_WORDS = /walkin|walk-in|occasional|loyal|vãng lai|thường xuyên|thân thiết|nhóm|segment|group/i;
    const SEG_LIST = [item('NHOM1', { audience: null, minItems: 2 }), item('NHOM2', { audience: null }), off('NHOM3', 'NOT_ELIGIBLE', { audience: null }),
      item('NEW1', { audience: 'new' }), item('RET1', { audience: 'returning' }), item('ALL1')];
    const EXPECT = {
      vi: ['NHOM1|Mô tả NHOM1|Giảm 10%|Từ 2 sản phẩm', 'NHOM2|Mô tả NHOM2|Giảm 10%', 'NHOM3|Mô tả NHOM3|Giảm 10%|Bạn chưa đủ điều kiện dùng mã này',
        'NEW1|Mô tả NEW1|Giảm 10%|Khách mua lần đầu', 'RET1|Mô tả RET1|Giảm 10%|Khách đã mua', 'ALL1|Mô tả ALL1|Giảm 10%'],
      en: ['NHOM1|Mô tả NHOM1|10% off|From 2 items', 'NHOM2|Mô tả NHOM2|10% off', 'NHOM3|Mô tả NHOM3|10% off|You are not eligible for this code',
        'NEW1|Mô tả NEW1|10% off|First-time customers', 'RET1|Mô tả RET1|10% off|Returning customers', 'ALL1|Mô tả ALL1|10% off'],
    };
    for (const lang of ['vi', 'en']) {
      const r = setup({ i18n: realI18n(lang), vouchers: SEG_LIST });
      await r.login();
      eq('mã theo nhóm (' + lang + '): chỉ hiện điều kiện số sản phẩm hoặc lý do chưa đủ điều kiện; new / returning như cũ', r.texts(), EXPECT[lang]);
      eq('nội dung hiển thị (' + lang + ') không chứa tên nhóm hay việc phân nhóm', r.texts().filter(x => GROUP_WORDS.test(x)), []);
      eq('mã NOT_ELIGIBLE (' + lang + '): mờ, aria-disabled, tabindex -1', [r.has('NHOM3', 'is-disabled'), r.btn('NHOM3').getAttribute('aria-disabled'),
        r.btn('NHOM3').getAttribute('tabindex')], [true, 'true', '-1']);
      eq('mã theo nhóm dùng được (' + lang + '): sáng, bấm được', ['NHOM1', 'NHOM2'].map(c => [r.has(c, 'is-disabled'), r.btn(c).getAttribute('aria-disabled')]),
        [[false, null], [false, null]]);
      const before = [r.calls.length, r.state(), r.doc.getElementById('voucher-code').value];
      await r.pick('NHOM3');
      eq('bấm mã NOT_ELIGIBLE (' + lang + ') không gọi API', [r.calls.length, r.state(), r.doc.getElementById('voucher-code').value], before);
      await r.pick('NHOM1');
      eq('bấm mã theo nhóm dùng được (' + lang + ') -> gọi kiểm mã và áp dụng', [r.validates().map(b => b.code), r.win.BreezeVoucher.getAppliedCode()],
        [['NHOM1'], 'NHOM1']);
    }
    check('REASON_KEYS có NOT_ELIGIBLE trỏ tới co.vlNotEligible', read('voucher.js').includes("NOT_ELIGIBLE: 'co.vlNotEligible'"));
    const vi = realI18n('vi'), en = realI18n('en');
    eq('co.vlNotEligible: VI / EN', [vi.t('co.vlNotEligible'), en.t('co.vlNotEligible')],
      ['Bạn chưa đủ điều kiện dùng mã này', 'You are not eligible for this code']);
  }

  {
    const r = setup({ i18n: realI18n('vi'), vouchers: [] });
    await r.login();
    r.net.validate = () => ({ valid: false, reason: 'NOT_ELIGIBLE', message: 'Bạn chưa đủ điều kiện dùng mã này' });
    r.doc.getElementById('voucher-code').value = 'nhom9';
    r.doc.getElementById('voucher-apply').click();
    await wait(10);
    eq('tự gõ mã ngoài nhóm -> hiện message server trả về, không áp mã', [r.validates().map(b => b.code), r.msg(), r.win.BreezeVoucher.getAppliedCode()],
      [['NHOM9'], 'Bạn chưa đủ điều kiện dùng mã này', null]);
    r.net.validate = () => ({ valid: false, reason: 'NOT_ELIGIBLE', message: 'You are not eligible for this code' });
    r.doc.getElementById('voucher-apply').click();
    await wait(10);
    eq('message server tiếng Anh cũng hiện nguyên văn', r.msg(), 'You are not eligible for this code');
  }
})().catch(e => { console.error(e); process.exitCode = 1; });
