const { check, eq } = require('./helpers/assert');
const { load, wait } = require('./helpers/sandbox');
const { makeTreeDoc } = require('./helpers/tree-dom');

console.log('products-render.js');

const I18N = load('i18n.js').win.__i18n;

const PRODUCTS = [
  { id: 1, name_vi: 'Áo có size', name_en: 'Sized shirt', price: 200000, sale_price: null, images: ['a.png'], stock: 5,
    size_configured: true, color_configured: false, variants: [{ id: 11 }, { id: 12 }] },
  { id: 2, name_vi: 'Túi có màu', name_en: 'Colored bag', price: 300000, sale_price: 250000, images: ['b.png', 'b2.png'], stock: 3,
    size_configured: false, color_configured: true, variants: [{ id: 21 }] },
  { id: 0, name_vi: 'Ví một loại', name_en: 'Plain wallet', price: 150000, sale_price: null, images: ['c.png'], stock: 2,
    size_configured: false, color_configured: false, variants: [{ id: 31 }] },
  { id: 4, name_vi: 'Giày hết hàng', name_en: 'Sold out shoes', price: 500000, sale_price: null, images: ['d.png'], stock: 0,
    size_configured: true, color_configured: true, variants: [{ id: 41 }] },
  { id: 5, name_vi: 'Mũ flash', name_en: 'Flash hat', price: 400000, sale_price: 350000, images: ['e.png'], stock: 9,
    flash: { sale_id: 3, flash_price: 99000, ends_at: '2026-12-22T10:00:00Z' },
    size_configured: false, color_configured: false, variants: [{ id: 51 }] },
];

function setup(products) {
  const doc = makeTreeDoc('<div class="main-content"><ul class="products"></ul></div>',
    { readyState: 'loading', bodyAttrs: { 'data-category': 'ao' } });
  const fetches = [];
  const decorated = [];
  const state = { products: products || PRODUCTS };
  const r = load('products-render.js', {
    deps: ['utils-format.js', 'routes.js'],
    doc,
    window: {
      __i18n: I18N,
      BreezeWishlist: { decorate(root) { decorated.push({ root, cards: root.querySelectorAll('.product-item').length }); } },
    },
    globals: {
      fetch(url) {
        fetches.push(url);
        return Promise.resolve({ ok: true, status: 200, json: () => Promise.resolve(state.products) });
      },
    },
  });
  const list = doc.querySelector('ul.products');
  return Object.assign(r, {
    fetches, decorated, state, list,
    card: (id) => list.querySelector('.product-item[data-id="' + id + '"]'),
  });
}

(async function () {
  I18N.current = 'vi';

  {
    const r = setup();
    r.doc.fire('DOMContentLoaded');
    await wait();
    eq('goi API danh muc', r.fetches, ['/api/products?category=ao&onsale=0']);
    eq('dung so the', r.list.querySelectorAll('.product-item').length, 5);
    const sized = r.card(1);
    eq('the co size: danh dau co size, khong co mau',
      [sized.getAttribute('data-size-configured'), sized.getAttribute('data-color-configured')], ['true', 'false']);
    eq('the co size: khong gan san bien the', sized.getAttribute('data-variant-id'), null);
    const colored = r.card(2);
    eq('the co mau: danh dau co mau, khong co size',
      [colored.getAttribute('data-size-configured'), colored.getAttribute('data-color-configured')], ['false', 'true']);
    eq('the co mau: khong gan san bien the', colored.getAttribute('data-variant-id'), null);
    const plain = r.card(0);
    eq('the khong size khong mau: gan bien the duy nhat', plain.getAttribute('data-variant-id'), '31');
    eq('the khong size khong mau: hai co deu false',
      [plain.getAttribute('data-size-configured'), plain.getAttribute('data-color-configured')], ['false', 'false']);
    eq('product_id 0 van co link dung', plain.querySelector('a.product-name').getAttribute('href'), 'product.html?id=0');
    const sold = r.card(4);
    check('the het hang co class is-soldout va nhan het hang',
      sold.classList.contains('is-soldout') && sold.querySelector('.soldout-badge') !== null && sold.getAttribute('data-stock') === '0');
    check('the con hang khong co nhan het hang', !sized.classList.contains('is-soldout') && sized.querySelector('.soldout-badge') === null);
    eq('the flash hien gia goc va gia flash', [r.card(5).querySelector('.price-default').textContent, r.card(5).querySelector('.price-sale').textContent],
      ['400.000₫', '99.000₫']);
    eq('decorate goi 1 lan sau khi render', r.decorated.length, 1);
    check('decorate nhan dung danh sach da co the', r.decorated[0].root === r.list && r.decorated[0].cards === 5);
    check('the co product-top de gan nut tim', r.list.querySelectorAll('.product-item .product-top').length === 5);

    r.state.products = PRODUCTS.slice(0, 2);
    r.doc.fire('flashsale:start');
    await wait();
    eq('flash bat dau -> tai lai danh sach', r.fetches.length, 2);
    eq('decorate goi lai sau khi dung lai the', r.decorated.length, 2);
    check('lan goi lai thay danh sach moi', r.decorated[1].root === r.list && r.decorated[1].cards === 2);

    r.doc.fire('flashsale:end');
    await wait();
    eq('flash ket thuc -> decorate goi lan nua', r.decorated.length, 3);
  }

  {
    const hostile = '<img src=x onerror=alert(1)>';
    const r = setup([{ id: 9, name_vi: hostile, name_en: hostile, price: 1000, images: ['x.png'], stock: 1,
      size_configured: false, color_configured: false, variants: [{ id: 91 }] }]);
    r.doc.fire('DOMContentLoaded');
    await wait();
    eq('ten co the HTML chi la chu', r.card(9).querySelector('.product-name').textContent, hostile);
    eq('ten co the HTML khong tao them anh', r.card(9).querySelectorAll('img').length, 2);
  }

  {
    const r = setup([]);
    r.doc.fire('DOMContentLoaded');
    await wait();
    eq('danh sach rong -> khong goi decorate', r.decorated.length, 0);
  }
})();
