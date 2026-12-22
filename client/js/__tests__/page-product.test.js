/* page-product.js — chi tiết sản phẩm động theo ?id. */
const { check, eq } = require('./helpers/assert');
const { load, wait } = require('./helpers/sandbox');
const { El, makeDoc } = require('./helpers/dom');
const fs = require('fs');
const path = require('path');
const productView = fs.readFileSync(path.join(__dirname, '../../../server/views/pages/product.ejs'), 'utf8');
const productPage = require('../../../server/lib/pages-config').product;
const guideHead = productView.match(/<thead>\s*<tr>([\s\S]*?)<\/tr>\s*<\/thead>/)[1];
const guideBody = productView.match(/<tbody>([\s\S]*?)<\/tbody>/)[1];

const P = {
  id: 5, name_vi: 'Áo Sơ Mi', name_en: 'Shirt', description_vi: 'Mo ta', description_en: 'Desc',
  price: 300000, sale_price: 250000, stock: 7, category_slug: 'sanpham-ao',
  images: ['a.png', 'b.png'],
  available: true, size_configured: true,
  variants: ['S', 'M', 'L', 'XL'].map((size, i) => ({ id: 50 + i, size, available: true })),
};
const RELATED = [{ id: 9, name_vi: 'Quan', name_en: 'Pants', price: 100000, sale_price: null, images: ['q.png'] }];

function setup(url, product, related, extraWindow) {
  const doc = makeDoc();
  // Code đọc các phần tử này ngay lúc parse, không kiểm tra null.
  ['pd-root', 'pd-category', 'pd-name', 'pd-price', 'pd-desc', 'pd-detail',
   'pd-main-img', 'pd-gallery-empty', 'pd-prev', 'pd-next', 'pd-selection-status', 'pd-thumbs',
   'pd-sizes', 'sg-overlay', 'sg-open', 'sg-close', 'pd-related-list'].forEach(function (id) {
    doc.getElementById(id);
  });
  const addBtn = El('button');
  doc._qs['.pd-add'] = addBtn;
  doc._qs['.pd-related'] = El('div');
  doc._qs['.pd-size-head'] = El('div');
  doc._qs['.sg-table thead tr'] = El('tr');
  doc._qs['.sg-table tbody'] = El('tbody');
  doc._qs['.sg-table thead tr'].innerHTML = guideHead;
  doc._qs['.sg-table tbody'].innerHTML = guideBody;

  const log = [];
  const r = load('page-product.js', {
    deps: ['routes.js', 'utils-format.js', 'utils-i18n.js'],
    doc: doc,
    globals: {
      fetch: function (u) {
        log.push(['fetch', u]);
        const isDetail = /\/api\/products\/\d+$/.test(u);
        if (isDetail && product === 404) return Promise.resolve({ ok: false, status: 404 });
        if (!isDetail && related === 'offline') return Promise.reject(new Error('offline'));
        if (!isDetail && related === 500) return Promise.resolve({ ok: false, status: 500 });
        return Promise.resolve({ ok: true, status: 200,
          json: function () { return Promise.resolve(isDetail ? product : (related || [])); } });
      },
    },
    window: {
      API_BASE: 'http://x', location: { search: url },
      __i18n: { current: 'vi', t: function (k) { return 'T:' + k; },
                T: { vi: { page: { 'sanpham-ao': 'Áo', 'sanpham-giay': 'Giày & Dép', handbags: 'Túi Xách' },
                           cart: { add: 'Them vao gio' } },
                     en: { page: { 'sanpham-ao': 'Shirt', 'sanpham-giay': 'Shoes & Sandals', handbags: 'Handbags' },
                           cart: { add: 'Add to cart' } } } },
      _injectAddToCartButtons: function () { log.push(['inject']); },
      ...(extraWindow || {}),
    },
  });
  r.addBtn = addBtn; r.acts = log;
  return r;
}
const g = (r, id) => r.doc.getElementById(id);

(async function () {
  console.log('page-product.js');
  eq('bang size quan ao van du 4 hang tr', (guideBody.match(/<tr>/g) || []).length, 4);
  check('bang size quan ao khong the t loi', !/<\/?t>/.test(guideBody));
  const sizeCss = fs.readFileSync(path.join(__dirname, '../../../server/views/partials/product-style.ejs'), 'utf8');
  const sizeRules = (sizeCss.match(/\.pd-size(?=[\s.:{])[^{]*\{[^}]*\}/g) || []).join('\n');
  check('size button khong duong cheo/gach do', !/linear-gradient|line-through|::before|::after|rotate\(/.test(sizeRules));
  check('size button giu kich thuoc cu', /min-width: 54px/.test(sizeRules) && /height: 50px/.test(sizeRules));
  check('responsive co tablet va mobile rieng', /max-width: 1020px/.test(sizeCss) &&
    /max-width: 600px/.test(sizeCss) && /overflow-x: auto/.test(sizeCss));
  check('product co viewport va standards mode de breakpoint mobile dung thuc te',
    productPage.headVariant === 'standard' && productPage.closeHtml === true &&
    /overflow-x: clip/.test(sizeCss));
  check('layout co gallery nav va status accessible', /id="pd-prev"/.test(productView) &&
    /id="pd-next"/.test(productView) && /id="pd-selection-status"[^>]*role="status"/.test(productView));

  // Không có ?id
  let r = setup('', P);
  eq('khong co ?id -> bao khong tim thay', g(r, 'pd-name').textContent, 'T:pd.notFound');
  eq('khong co ?id -> khoa nut them gio', r.addBtn.disabled, true);
  eq('khong co ?id -> KHONG goi fetch', r.acts.length, 0);
  g(r, 'sg-open').fire('click');
  check('chua tai san pham -> khong mo bang size', !g(r, 'sg-overlay').classList.contains('open'));

  // id hợp lệ
  r = setup('?id=5', P, RELATED);
  await wait();
  eq('goi dung endpoint chi tiet', r.acts[0][1], 'http://x/api/products/5');
  eq('dien ten san pham', g(r, 'pd-name').textContent, 'Áo Sơ Mi');
  eq('danh muc lay tu i18n co san', g(r, 'pd-category').textContent, 'Áo');
  eq('mo ta that nam sau CTA', g(r, 'pd-desc').textContent, 'Mo ta');
  eq('co mo ta -> hien details', g(r, 'pd-detail').hidden, false);
  eq('dat document.title', r.sandbox.document.title, 'Áo Sơ Mi - BREEZE');
  eq('gan data-id cho addToCart (cart.js)', g(r, 'pd-root').getAttribute('data-id'), '5');
  eq('gan co sellable cho cart.js', g(r, 'pd-root').getAttribute('data-stock'), '1');
  eq('anh chinh lay anh dau tien', g(r, 'pd-main-img').src, 'a.png');
  eq('dung so thumbnail', g(r, 'pd-thumbs').children.length, 2);
  eq('main image khong stretch', /object-fit: contain/.test(sizeCss), true);
  eq('gallery nhieu anh -> navigation enabled', g(r, 'pd-next').disabled, false);
  check('co sale_price -> hien ca gia gach ngang lan gia sale',
        /line-through/.test(g(r, 'pd-price').innerHTML) && /price-sale/.test(g(r, 'pd-price').innerHTML));
  eq('danh muc ao -> size mac dinh S/M/L/XL', g(r, 'pd-sizes').innerHTML.match(/data-size="(\w+)"/g),
     ['data-size="S"', 'data-size="M"', 'data-size="L"', 'data-size="XL"']);
  eq('ao -> hien nut bang size', g(r, 'sg-open').style.display, '');
  eq('ao -> giu nguyen cac hang so do trong EJS', r.doc._qs['.sg-table tbody'].innerHTML, guideBody);
  eq('ao -> giu tieu de va khoa dich cua bang', r.doc._qs['.sg-table thead tr'].innerHTML, guideHead);
  eq('chua chon -> khong gan variant vao nut mua', g(r, 'pd-root').getAttribute('data-variant-id'), null);
  eq('chua chon size -> CTA disabled', r.addBtn.disabled, true);
  eq('chua chon size -> status huong dan', g(r, 'pd-selection-status').textContent, 'T:pd.selectSize');
  const chosen = El('button');
  chosen.setAttribute('data-variant-id', '51'); chosen._closest = { '.pd-size': chosen };
  g(r, 'pd-sizes').fire('click', { target: chosen });
  eq('chon M -> gan dung variant', g(r, 'pd-root').getAttribute('data-variant-id'), '51');
  eq('chon M -> metadata size M', g(r, 'pd-root').getAttribute('data-size'), 'M');
  eq('chon M -> status con hang', g(r, 'pd-selection-status').textContent, 'T:pd.inStock');
  const unavailable = El('button'); unavailable.disabled = true;
  unavailable.setAttribute('data-variant-id', '52'); unavailable._closest = { '.pd-size': unavailable };
  g(r, 'pd-sizes').fire('click', { target: unavailable });
  eq('disabled khong doi size da chon', g(r, 'pd-root').getAttribute('data-variant-id'), '51');
  eq('con hang -> nut la "them vao gio"', r.addBtn.textContent, 'T:pd.addToCart');
  eq('con hang -> nut khong bi khoa', r.addBtn.disabled, false);
  await wait();
  check('render san pham lien quan', /data-id="9"/.test(g(r, 'pd-related-list').innerHTML));
  check('goi lai _injectAddToCartButtons cho card lien quan',
        r.acts.some(function (x) { return x[0] === 'inject'; }));
  const relatedNoImage = setup('?id=5', P, [{ ...RELATED[0], images: [] }]); await wait();
  check('related khong co anh -> placeholder chu, khong anh gay',
    /pd-related-placeholder/.test(g(relatedNoImage, 'pd-related-list').innerHTML) &&
    !/img\/breeze\.png/.test(g(relatedNoImage, 'pd-related-list').innerHTML));

  const section = (x) => x.doc._qs['.pd-related'];
  eq('co san pham lien quan -> hien muc Co the ban thich', section(r).hidden, false);
  const listTag = productView.match(/<ul class="products" id="pd-related-list">([\s\S]*?)<\/ul>/);
  eq('danh sach lien quan trong trang ban dau rong', listTag && listTag[1], '');
  check('tieu de nam trong muc bi an',
    /<div class="pd-wrap pd-related">[\s\S]*data-i18n="pd\.youMayLike"[\s\S]*id="pd-related-list"/.test(productView));
  for (const [label, list] of [['rong', []], ['chi co chinh san pham dang xem', [P]], ['API loi 500', 500], ['mat mang', 'offline']]) {
    const none = setup('?id=5', P, list);
    eq('lien quan ' + label + ' -> an muc khi chua tai xong', section(none).hidden, true);
    await wait();
    eq('lien quan ' + label + ' -> van an sau khi tai', [section(none).hidden, g(none, 'pd-related-list').innerHTML], [true, '']);
  }
  const noCategory = setup('?id=5', { ...P, category_slug: null }, RELATED); await wait();
  eq('san pham khong co danh muc -> an muc lien quan', section(noCategory).hidden, true);
  for (const [label, url, product] of [['khong co ?id', '', P], ['API 404', '?id=99', 404]]) {
    const missing = setup(url, product, RELATED); await wait();
    eq(label + ' -> an muc lien quan', section(missing).hidden, true);
  }
  const refreshed = setup('?id=5', P, RELATED.slice()); await wait();
  refreshed.doc.fire('flashsale:start'); await wait();
  eq('doi vong flash -> muc lien quan van hien', section(refreshed).hidden, false);

  let gallery = setup('?id=5', P); await wait();
  g(gallery, 'pd-thumbs').children[1].click();
  eq('click thumbnail doi anh chinh', g(gallery, 'pd-main-img').src, 'b.png');
  eq('thumbnail selected co aria-pressed', g(gallery, 'pd-thumbs').children[1].getAttribute('aria-pressed'), 'true');
  g(gallery, 'pd-next').click();
  eq('gallery next quay ve anh dau', g(gallery, 'pd-main-img').src, 'a.png');
  g(gallery, 'pd-prev').click();
  eq('gallery prev quay ve anh cuoi', g(gallery, 'pd-main-img').src, 'b.png');
  g(gallery, 'pd-main-img').fire('error');
  eq('anh loi -> chuyen sang anh hop le con lai', g(gallery, 'pd-main-img').src, 'a.png');
  g(gallery, 'pd-main-img').fire('error');
  eq('het anh -> placeholder khong broken', g(gallery, 'pd-gallery-empty').hidden, false);
  eq('het anh -> img an', g(gallery, 'pd-main-img').hidden, true);
  check('khong dung placeholder file thieu', !g(gallery, 'pd-main-img').src.includes('breeze.png'));

  // Tồn kho tổng không quyết định availability; exact variant mới là nguồn sự thật.
  let aggregateStale = setup('?id=5', { ...P, stock: 0, available: false });
  await wait();
  const staleSize = El('button');
  staleSize.setAttribute('data-variant-id', '51'); staleSize._closest = { '.pd-size': staleSize };
  g(aggregateStale, 'pd-sizes').fire('click', { target: staleSize });
  eq('variant con hang van mua duoc khi stock tong lech', aggregateStale.addBtn.disabled, false);
  eq('cart gate theo variant thay vi stock tong', g(aggregateStale, 'pd-root').getAttribute('data-stock'), '1');
  let c = setup('?id=5', { ...P, stock: 0, available: false,
    variants: P.variants.map(v => ({ ...v, available: false })) });
  await wait();
  eq('khong variant sellable -> khoa nut', c.addBtn.disabled, true);
  eq('khong variant sellable -> doi chu thanh het hang', c.addBtn.textContent, 'T:sr.soldOut');
  check('khong variant sellable -> gan class sold-out', c.addBtn.classList.contains('sold-out'));

  // Size theo danh mục
  const shoes = ['39', '40', '40.5', '41', '42', '42.5', '43', '44', '44.5', '45', '45.5', '46'];
  let cg = setup('?id=5', Object.assign({}, P, { category_slug: 'sanpham-giay',
    variants: shoes.map((size, i) => ({ id: 100 + i, size, available: i !== 0 })) }));
  await wait();
  eq('danh muc giay -> dung 12 size nam tu API',
     Array.from(g(cg, 'pd-sizes').innerHTML.matchAll(/data-size="([^"]+)"/g), m => m[1]), shoes);
  check('size giay khong co EU prefix', !/EU/.test(g(cg, 'pd-sizes').innerHTML));
  check('size het hang chon duoc, mo nhat va khong duong cheo', /class="pd-size unavailable" data-size="39"/.test(g(cg, 'pd-sizes').innerHTML) &&
    !/data-size="39"[^>]* disabled/.test(g(cg, 'pd-sizes').innerHTML));
  check('size het hang co nhan Het hang cho trinh doc man hinh', /data-size="39"[^>]*aria-label="39 — T:sr\.soldOut"/.test(g(cg, 'pd-sizes').innerHTML));
  check('khong tu chon size', !/class="pd-size selected/.test(g(cg, 'pd-sizes').innerHTML));
  eq('giay -> van hien phan chon size', cg.doc._qs['.pd-size-head'].style.display, '');
  eq('giay -> an nut bang size', g(cg, 'sg-open').style.display, 'none');
  g(cg, 'sg-open').fire('click');
  check('giay -> khong mo modal ke ca kich hoat nut bang code', !g(cg, 'sg-overlay').classList.contains('open'));
  check('giay -> khong khoa cuon trang', cg.doc.body.style.overflow !== 'hidden');
  cg.sandbox.window.__i18n.current = 'en';
  cg.doc.fire('langchange');
  eq('giay -> doi ngon ngu van an bang size', g(cg, 'sg-open').style.display, 'none');

  let pants = setup('?id=5', Object.assign({}, P, { category_slug: 'sanpham-quan' }));
  await wait();
  eq('quan -> giu nguyen bang so do', pants.doc._qs['.sg-table tbody'].innerHTML, guideBody);
  eq('quan -> hien nut bang size', g(pants, 'sg-open').style.display, '');
  const inactive = setup('?id=5', { ...P, variants: [{ id: 99, size: 'XL', is_active: false, available: true }] });
  await wait();
  check('inactive size khong render', !g(inactive, 'pd-sizes').innerHTML.includes('XL'));
  g(pants, 'sg-open').fire('click');
  check('quan -> van mo duoc bang size', g(pants, 'sg-overlay').classList.contains('open'));

  let cj = setup('?id=5', Object.assign({}, P, { category_slug: 'handbags', size_configured: false,
    variants: [{ id: 5, size: null, available: true }] }));
  await wait();
  eq('danh muc tui xach -> an han o chon size', g(cj, 'pd-sizes').style.display, 'none');
  eq('danh muc tui xach -> an ca tieu de size', cj.doc._qs['.pd-size-head'].style.display, 'none');
  eq('BASE-only -> exact BASE gan tu API', g(cj, 'pd-root').getAttribute('data-variant-id'), '5');
  eq('BASE-only -> CTA enabled', cj.addBtn.disabled, false);

  const noImage = setup('?id=5', { ...P, images: [], description_vi: '', description_en: '' });
  await wait();
  eq('khong co anh -> placeholder BREEZE', g(noImage, 'pd-gallery-empty').hidden, false);
  eq('khong co mo ta -> an details', g(noImage, 'pd-detail').hidden, true);

  const colored = { ...P, color_configured: true, stock: 3,
    colors: [{ key:'den', label:'Đen', swatch_hex:'#000000', images:['black.png'], available:true },
      { key:'trang', label:'Trắng <script>', swatch_hex:null, images:[], available:false }],
    variants: [{ id:71, size:'M', color:'den', available:true },
      { id:72, size:'M', color:'trang', available:false }] };
  let cc = setup('?id=5', colored); await wait();
  check('color selector render va escape label', /data-color-key="den"/.test(g(cc,'pd-colors').innerHTML) &&
    /Trắng &lt;script&gt;/.test(g(cc,'pd-colors').innerHTML));
  eq('chua chon mau -> khong co size variant', g(cc,'pd-root').getAttribute('data-variant-id'), null);
  eq('size×color chua chon -> CTA disabled', cc.addBtn.disabled, true);
  eq('size×color chua chon -> status mau', g(cc,'pd-selection-status').textContent, 'T:pd.selectColor');
  const black = El('button'); black.setAttribute('data-color-key','den'); black._closest={'.pd-color':black};
  g(cc,'pd-colors').fire('click',{target:black});
  eq('chon Den -> gallery theo mau', g(cc,'pd-main-img').src, 'black.png');
  eq('chon Den -> status size', g(cc,'pd-selection-status').textContent, 'T:pd.selectSize');
  eq('chon Den -> thumbnail co anh rieng', g(cc,'pd-thumbs').children.length, 1);
  check('chon Den -> chi co size Den', /data-variant-id="71"/.test(g(cc,'pd-sizes').innerHTML) &&
    !/data-variant-id="72"/.test(g(cc,'pd-sizes').innerHTML));
  const blackM = El('button'); blackM.setAttribute('data-variant-id','71'); blackM._closest={'.pd-size':blackM};
  g(cc,'pd-sizes').fire('click',{target:blackM});
  eq('chon Den M -> exact variant', g(cc,'pd-root').getAttribute('data-variant-id'), '71');
  eq('chon Den M -> CTA enabled', cc.addBtn.disabled, false);
  g(cc,'pd-main-img').fire('error');
  eq('anh mau loi -> fallback gallery product', g(cc,'pd-main-img').src, 'a.png');
  const white = El('button'); white.setAttribute('data-color-key','trang'); white._closest={'.pd-color':white};
  g(cc,'pd-colors').fire('click',{target:white});
  eq('doi mau -> bo size da chon', g(cc,'pd-root').getAttribute('data-variant-id'), null);
  eq('mau chua co anh -> gallery fallback product', g(cc,'pd-main-img').src, 'a.png');
  check('mau het hang -> size van chon duoc, danh dau het hang', /class="pd-size unavailable"[^>]*data-variant-id="72"/.test(g(cc,'pd-sizes').innerHTML) &&
    !/data-variant-id="72"[^>]* disabled/.test(g(cc,'pd-sizes').innerHTML));
  eq('mau het hang -> nut mua disabled', cc.addBtn.disabled, true);

  const brokenSwatch = setup('?id=5', colored); await wait();
  const failedThumb = El('img'); failedThumb.setAttribute('src', 'black.png');
  g(brokenSwatch, 'pd-colors').fire('error', { target: failedThumb });
  eq('thumbnail mau loi -> an anh hong', failedThumb.hidden, true);
  g(brokenSwatch, 'pd-colors').fire('click', { target: black });
  eq('anh mau loi truoc khi chon -> fallback product', g(brokenSwatch, 'pd-main-img').src, 'a.png');

  const colorOnly = { ...P, category_slug:'handbags', size_configured:false, color_configured:true,
    colors:[{ key:'den', label:'Đen', images:[], available:true }],
    variants:[{ id:73, size:null, color:'den', available:true }] };
  let co = setup('?id=5', colorOnly); await wait();
  eq('color-only -> an size', g(co,'pd-sizes').style.display, 'none');
  eq('color-only chua chon -> CTA disabled', co.addBtn.disabled, true);
  g(co,'pd-colors').fire('click',{target:black});
  eq('color-only -> chon mau gan variant', g(co,'pd-root').getAttribute('data-variant-id'), '73');
  eq('color-only chon mau -> CTA enabled', co.addBtn.disabled, false);

  // 404
  let c4 = setup('?id=99', 404);
  await wait();
  eq('API 404 -> bao khong tim thay', g(c4, 'pd-name').textContent, 'Không tìm thấy sản phẩm');
  eq('API 404 -> khoa nut', c4.addBtn.disabled, true);

  // Đổi ngôn ngữ
  r.sandbox.window.__i18n.current = 'en';
  r.doc.fire('langchange');
  eq('doi sang EN -> ten doi theo', g(r, 'pd-name').textContent, 'Shirt');
  eq('doi sang EN -> category doi theo', g(r, 'pd-category').textContent, 'Shirt');
  eq('doi sang EN -> title doi theo', r.sandbox.document.title, 'Shirt - BREEZE');

  // Modal bảng size
  g(r, 'sg-open').fire('click');
  check('mo bang size -> overlay open', g(r, 'sg-overlay').classList.contains('open'));
  eq('mo bang size -> khoa cuon trang', r.sandbox.document.body.style.overflow, 'hidden');
  r.doc.fire('keydown', { key: 'Escape' });
  check('nhan Escape -> dong overlay', !g(r, 'sg-overlay').classList.contains('open'));
  eq('dong overlay -> tra lai cuon trang', r.sandbox.document.body.style.overflow, '');

  function fakeWishlist(o) {
    o = o || {};
    const api = {
      liked: new Set(o.liked || []), busy: new Set(), available: o.available !== false, calls: [],
      has(v) { return api.liked.has(v); },
      isBusy(v) { return api.busy.has(v); },
      isAvailable() { return api.available; },
      load() { api.calls.push('load'); },
      decorate(root) { api.calls.push(['decorate', root && root.id]); return true; },
      toggle(x) { api.calls.push(['toggle', x.productId, x.variantId]); return Promise.resolve(true); },
    };
    return api;
  }
  const pick = (r, box, attr, value) => {
    const b = El('button'); b.setAttribute(attr, value); b._closest = { ['.' + (box === 'pd-sizes' ? 'pd-size' : 'pd-color')]: b };
    g(r, box).fire('click', { target: b });
  };
  const wishState = (r) => [g(r, 'pd-wish-row').hidden, g(r, 'pd-wish').disabled, g(r, 'pd-wish-hint').hidden ? '' : g(r, 'pd-wish-hint').textContent];

  {
    const wl = fakeWishlist();
    const w = setup('?id=5', P, RELATED, { BreezeWishlist: wl });
    await wait();
    eq('tai xong san pham -> goi load danh sach yeu thich 1 lan', wl.calls.filter((c) => c === 'load').length, 1);
    eq('co size, chua chon -> khoa tim + goi y chon size', wishState(w), [false, true, 'T:wish.pickSize']);
    eq('chua chon -> chu Yeu thich', g(w, 'pd-wish-text').textContent, 'T:wish.like');
    g(w, 'pd-wish').fire('click');
    eq('tim dang khoa -> khong toggle', wl.calls.some((c) => c[0] === 'toggle'), false);
    pick(w, 'pd-sizes', 'data-variant-id', '51');
    eq('chon size -> mo khoa tim, het goi y', wishState(w), [false, false, '']);
    eq('chon size -> aria-pressed false', g(w, 'pd-wish').getAttribute('aria-pressed'), 'false');
    g(w, 'pd-wish').fire('click');
    eq('bam tim -> toggle dung san pham va bien the', wl.calls.filter((c) => c[0] === 'toggle'), [['toggle', 5, 51]]);
    wl.liked.add(51);
    w.doc.fire('wishlistchange');
    eq('wishlistchange -> tim day', [g(w, 'pd-wish').getAttribute('aria-pressed'), g(w, 'pd-wish-text').textContent], ['true', 'T:wish.liked']);
    check('da thich -> class is-liked', g(w, 'pd-wish').classList.contains('is-liked'));
    eq('da thich, con hang -> khong co dong bao hang', wishState(w)[2], '');
    pick(w, 'pd-sizes', 'data-variant-id', '52');
    eq('doi size -> tim theo bien the moi', g(w, 'pd-wish').getAttribute('aria-pressed'), 'false');
    await wait();
    check('san pham lien quan -> gan tim cho danh sach', wl.calls.some((c) => c[0] === 'decorate' && c[1] === 'pd-related-list'));
    wl.available = false;
    w.doc.fire('wishlistchange');
    eq('admin/staff -> an nut tim tren trang chi tiet', g(w, 'pd-wish-row').hidden, true);
  }
  {
    const wl = fakeWishlist();
    const w = setup('?id=5', colored, [], { BreezeWishlist: wl }); await wait();
    eq('size + mau chua chon -> goi y chon ca hai', wishState(w), [false, true, 'T:wish.pickBoth']);
    pick(w, 'pd-colors', 'data-color-key', 'den');
    eq('chon mau -> con goi y chon size', wishState(w), [false, true, 'T:wish.pickSize']);
    pick(w, 'pd-sizes', 'data-variant-id', '71');
    eq('chon ca mau va size -> mo khoa', wishState(w), [false, false, '']);
    pick(w, 'pd-colors', 'data-color-key', 'trang');
    eq('doi mau -> khoa lai', wishState(w), [false, true, 'T:wish.pickSize']);
  }
  {
    const w = setup('?id=5', colorOnly, [], { BreezeWishlist: fakeWishlist() }); await wait();
    eq('chi co mau -> goi y chon mau', wishState(w), [false, true, 'T:wish.pickColor']);
    pick(w, 'pd-colors', 'data-color-key', 'den');
    eq('chi co mau, chon mau -> mo khoa', wishState(w), [false, false, '']);
  }
  {
    const w = setup('?id=5', { ...P, category_slug: 'handbags', size_configured: false,
      variants: [{ id: 5, size: null, available: true }] }, [], { BreezeWishlist: fakeWishlist() }); await wait();
    eq('khong size khong mau -> mo khoa ngay', wishState(w), [false, false, '']);
  }
  {
    const wl = fakeWishlist({ liked: [100] });
    const apiCalls = [];
    const auth = { ready: true, isLoggedIn: () => true, getUser: () => ({ uid: 'u1' }),
      apiFetch: (u) => { apiCalls.push(u); return Promise.reject(new Error('khong duoc goi')); } };
    const shoesP = { ...P, category_slug: 'sanpham-giay',
      variants: shoes.map((size, i) => ({ id: 100 + i, size, available: i !== 0 })) };
    const w = setup('?id=5', shoesP, [], { BreezeWishlist: wl, AuthHelper: auth }); await wait();
    pick(w, 'pd-sizes', 'data-variant-id', '100');
    eq('chon size het hang -> chon duoc', [g(w, 'pd-root').getAttribute('data-variant-id'), g(w, 'pd-root').getAttribute('data-size')], ['100', '39']);
    eq('size het hang -> trang thai Het hang', g(w, 'pd-selection-status').textContent, 'T:sr.soldOut');
    eq('size het hang -> khoa them gio', [w.addBtn.disabled, w.addBtn.textContent], [true, 'T:sr.soldOut']);
    eq('size het hang -> khoa mua ngay', g(w, 'pd-buy-now').disabled, true);
    eq('size het hang -> data-stock 0 de cart.js chan them gio', g(w, 'pd-root').getAttribute('data-stock'), '0');
    g(w, 'pd-buy-now').fire('click');
    await wait();
    eq('size het hang -> mua ngay khong goi gio hang', apiCalls.filter((u) => /\/api\/cart/.test(u)), []);
    eq('size het hang da thich -> bao se co thong bao khi co hang', wishState(w), [false, false, 'T:wish.notifyBack']);
    eq('size het hang da thich -> tim day', g(w, 'pd-wish').getAttribute('aria-pressed'), 'true');
    wl.liked.delete(100);
    w.doc.fire('wishlistchange');
    eq('size het hang chua thich -> khong co dong bao hang', wishState(w)[2], '');
    pick(w, 'pd-sizes', 'data-variant-id', '101');
    eq('doi sang size con hang -> mo lai them gio', w.addBtn.disabled, false);
    g(w, 'pd-buy-now').fire('click');
    await wait();
    check('doi chung: size con hang -> mua ngay co goi gio hang', apiCalls.some((u) => /\/api\/cart/.test(u)));
  }
  {
    const w = setup('?id=5&variant=52', P, [], { BreezeWishlist: fakeWishlist() }); await wait();
    eq('?variant hop le -> chon san size', [g(w, 'pd-root').getAttribute('data-variant-id'), g(w, 'pd-root').getAttribute('data-size')], ['52', 'L']);
    eq('?variant hop le -> nut tim mo khoa', wishState(w)[1], false);
    const wc = setup('?id=5&variant=72', colored, [], { BreezeWishlist: fakeWishlist() }); await wait();
    eq('?variant het hang co mau -> chon san mau va size', [g(wc, 'pd-root').getAttribute('data-color'),
      g(wc, 'pd-root').getAttribute('data-variant-id')], ['Trắng <script>', '72']);
    eq('?variant het hang -> van khoa them gio', wc.addBtn.disabled, true);
    eq('?variant het hang -> chon size van khoa mua', g(wc, 'pd-selection-status').textContent, 'T:sr.soldOut');
    const wo = setup('?id=5&variant=73', colorOnly, [], { BreezeWishlist: fakeWishlist() }); await wait();
    eq('?variant chi co mau -> chon san mau', g(wo, 'pd-root').getAttribute('data-variant-id'), '73');
    for (const bad of ['abc', '0', '-52', '52.0', '5e1', '999', '2147483648', '052', '']) {
      const wb = setup('?id=5&variant=' + bad, P, [], { BreezeWishlist: fakeWishlist() }); await wait();
      eq('?variant=' + bad + ' khong hop le -> nhu cu, khong chon size', g(wb, 'pd-root').getAttribute('data-variant-id'), null);
    }
    const wn = setup('?id=5&variant=71', P, [], { BreezeWishlist: fakeWishlist() }); await wait();
    eq('?variant cua san pham khac -> bo qua', g(wn, 'pd-root').getAttribute('data-variant-id'), null);
    const wi = setup('?id=5&variant=99', { ...P, variants: [{ id: 99, size: 'XL', is_active: false, available: true }] }, [],
      { BreezeWishlist: fakeWishlist() }); await wait();
    eq('?variant ngung ban -> bo qua', g(wi, 'pd-root').getAttribute('data-variant-id'), null);
  }
  {
    const w = setup('?id=99', 404, [], { BreezeWishlist: fakeWishlist() }); await wait();
    eq('san pham 404 -> an nut tim', g(w, 'pd-wish-row').hidden, true);
    const plain = setup('?id=5', P, []); await wait();
    eq('khong co BreezeWishlist -> an nut tim, khong loi', g(plain, 'pd-wish-row').hidden, true);
  }
  {
    check('markup nut tim la button type=button, aria-pressed, icon fa-heart-o',
      /<button type="button" class="pd-wish" id="pd-wish" aria-pressed="false"[^>]*><i class="fa fa-heart-o" aria-hidden="true"><\/i>/.test(productView));
    check('nut tim nam ngay sau nhom nut mua', /<\/div>\s*<div class="pd-wish-row" id="pd-wish-row" hidden>/.test(productView) &&
      productView.indexOf('id="pd-buy-now"') < productView.indexOf('id="pd-wish"') &&
      productView.indexOf('id="pd-wish"') < productView.indexOf('id="pd-review-open"'));
    check('nut tim lien ket goi y bang aria-describedby', /id="pd-wish"[^>]*aria-describedby="pd-wish-hint"/.test(productView));
    check('css nut tim co focus-visible va vung bam du lon', /\.pd-wish:focus-visible/.test(sizeCss) && /\.pd-wish \{[^}]*min-height: 52px/.test(sizeCss));
    check('css size het hang van mo nhat', /\.pd-size\.unavailable \{[^}]*opacity: \.42/.test(sizeCss));
    check('css nut tim ton trong reduced motion', /prefers-reduced-motion: reduce\) \{\s*\.pd-wish \{ transition: none; \}/.test(sizeCss));
  }

  ['pName', 'currentLang', 'renderProduct', 'loadRelated'].forEach(function (k) {
    eq('IIFE khong ro global: ' + k, typeof r.sandbox[k], 'undefined');
  });
  // money nay la global DUNG CHUNG tu utils-format.js (TASK 4) — phai co, khong phai ro ri.
  eq('money la global dung chung tu utils-format.js', typeof r.sandbox.money, 'function');
  eq('esc la global dung chung tu utils-format.js', typeof r.sandbox.esc, 'function');
  eq('t la global dung chung tu utils-i18n.js', typeof r.sandbox.t, 'function');
})();
