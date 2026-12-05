// Product API (read-only).
//   GET /api/products            — danh sách, hỗ trợ ?category= &min= &max= &sort=
//   GET /api/products/:id        — chi tiết 1 sản phẩm
//
// Giá thực (effective price) = giá flash khi đang có vòng Flash Sale, ngược lại sale_price nếu có, ngược lại price. Dùng cho cả
// lọc khoảng giá lẫn sắp xếp theo giá. Mọi input đều parameterized (chống SQL injection);
// ORDER BY dùng whitelist cố định (không thể parameterize tên cột/hướng sắp xếp).
const express = require('express');
const router = express.Router();
const { getPool, sql } = require('../db');
const { verifyFirebaseToken } = require('../middleware/auth');
const { getReviewEligibility } = require('../lib/review-eligibility');
router.use('/:id/reviews', require('./product-reviews'));
const { SELECT_COLS, customerProducts } = require('../lib/customer-products');

const { EFFECTIVE_PRICE, flashApply } = require('../lib/pricing');

const SORT_MAP = {
  newest: 'p.created_at DESC, p.id DESC',
  price_asc: 'effective_price ASC, p.id ASC',
  price_desc: 'effective_price DESC, p.id ASC',
};

// Validate 1 tham số giá (số nguyên >= 0). Trả { ok, value } hoặc { ok:false }.
function parsePriceParam(raw) {
  if (raw === undefined || raw === '') return { ok: true, value: null };
  const n = Number(raw);
  if (!Number.isInteger(n) || n < 0) return { ok: false };
  return { ok: true, value: n };
}

// ---- GET /api/products ----
router.get('/', async (req, res) => {
  const { category, min, max, sort, onsale } = req.query;

  // onsale: '1' => chỉ hàng ĐANG giảm (sale_price != NULL), gom từ mọi danh mục
  //         '0' => chỉ hàng KHÔNG giảm (dùng cho trang danh mục thường, ẩn hàng sale)
  //         bỏ trống => không lọc theo trạng thái giảm giá (giữ hành vi cũ).
  let saleFilter = null;
  if (onsale === '1') saleFilter = 'p.sale_price IS NOT NULL';
  else if (onsale === '0') saleFilter = 'p.sale_price IS NULL';
  else if (onsale !== undefined && onsale !== '') {
    return res.status(400).json({ status: 'error', message: 'onsale chỉ nhận 0 hoặc 1' });
  }

  const minParsed = parsePriceParam(min);
  if (!minParsed.ok) {
    return res.status(400).json({ status: 'error', message: 'min phải là số nguyên >= 0' });
  }
  const maxParsed = parsePriceParam(max);
  if (!maxParsed.ok) {
    return res.status(400).json({ status: 'error', message: 'max phải là số nguyên >= 0' });
  }
  if (minParsed.value !== null && maxParsed.value !== null && minParsed.value > maxParsed.value) {
    return res.status(400).json({ status: 'error', message: 'min không được lớn hơn max' });
  }

  let orderBy = SORT_MAP.newest;
  if (sort !== undefined && sort !== '') {
    if (!SORT_MAP[sort]) {
      return res.status(400).json({
        status: 'error',
        message: 'sort không hợp lệ (dùng newest | price_asc | price_desc)',
      });
    }
    orderBy = SORT_MAP[sort];
  }

  try {
    const pool = await getPool();
    const request = pool.request();

    let where = 'WHERE p.is_active = 1';
    if (category !== undefined && category !== '') {
      request.input('category', sql.VarChar(120), category);
      where += ' AND c.slug = @category';
    }
    if (minParsed.value !== null) {
      request.input('minv', sql.Int, minParsed.value);
      where += ` AND ${EFFECTIVE_PRICE} >= @minv`;
    }
    if (maxParsed.value !== null) {
      request.input('maxv', sql.Int, maxParsed.value);
      where += ` AND ${EFFECTIVE_PRICE} <= @maxv`;
    }
    if (saleFilter) {
      where += ` AND ${saleFilter}`;
    }

    const query = `
      SELECT ${SELECT_COLS}, ${EFFECTIVE_PRICE} AS effective_price
      FROM dbo.products p
      ${flashApply()}
      JOIN dbo.categories c ON c.id = p.category_id
      ${where}
      ORDER BY ${orderBy};`;

    const result = await request.query(query);
    res.json(await customerProducts(pool, result.recordset));
  } catch (err) {
    console.error('[products] list error:', err.message);
    res.status(500).json({ status: 'error', message: 'Không tải được danh sách sản phẩm' });
  }
});

// ---- GET /api/products/:id/review-eligibility ----
router.get('/:id/review-eligibility', verifyFirebaseToken, async (req, res) => {
  const raw = req.params.id, id = Number(raw);
  // Product 0 is valid in the current catalog. Bound IDs to SQL Server INT.
  if (!/^\d+$/.test(raw) || !Number.isInteger(id) || id < 0 || id > 2147483647) {
    return res.status(400).json({ status: 'error', message: 'id phải là số nguyên không âm trong giới hạn INT' });
  }
  res.set('Cache-Control', 'no-store');
  try {
    const pool = await getPool();
    const product = await pool.request().input('id', sql.Int, id)
      .query('SELECT id FROM dbo.products WHERE id = @id AND is_active = 1;');
    if (!product.recordset.length) {
      return res.status(404).json({ status: 'error', message: 'Không tìm thấy sản phẩm' });
    }
    res.json(await getReviewEligibility(pool, req.user.id, id));
  } catch (err) {
    console.error('[reviews] eligibility error:', err.code || 'database-error');
    res.status(500).json({ status: 'error', message: 'Không kiểm tra được điều kiện đánh giá' });
  }
});

// ---- GET /api/products/:id ----
router.get('/:id', async (req, res) => {
  const id = Number(req.params.id);
  // LƯU Ý: seed Phase 1 đánh id sản phẩm từ 0 => id=0 hợp lệ (khớp validate ở cart.js).
  if (!Number.isInteger(id) || id < 0) {
    return res.status(400).json({ status: 'error', message: 'id phải là số nguyên không âm' });
  }

  try {
    const pool = await getPool();
    const result = await pool
      .request()
      .input('id', sql.Int, id)
      .query(`
        SELECT ${SELECT_COLS}
        FROM dbo.products p ${flashApply()}
        JOIN dbo.categories c ON c.id = p.category_id
        WHERE p.id = @id AND p.is_active = 1;`);

    if (result.recordset.length === 0) {
      return res.status(404).json({ status: 'error', message: 'Không tìm thấy sản phẩm' });
    }
    res.json((await customerProducts(pool, result.recordset))[0]);
  } catch (err) {
    console.error('[products] detail error:', err.message);
    res.status(500).json({ status: 'error', message: 'Không tải được sản phẩm' });
  }
});

module.exports = router;
