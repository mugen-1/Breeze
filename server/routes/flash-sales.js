'use strict';
const router = require('express').Router();
const { getPool, sql } = require('../db');
const { flashApply } = require('../lib/pricing');
const { SELECT_COLS, customerProducts } = require('../lib/customer-products');
const F = require('../lib/flash-sale');

const DEFAULT_ROUND_LIMIT = 10;
const iso = v => new Date(v).toISOString();

async function roundProducts(pool, now, round) {
  const request = pool.request().input('now', sql.DateTime2(3), now);
  let rows;
  if (round.kind === 'program') {
    rows = (await request.input('vid', sql.Int, round.versionId).query(`
      SELECT ${SELECT_COLS}, fi.flash_price AS round_flash_price
      FROM dbo.flash_sale_items fi
      JOIN dbo.products p ON p.id = fi.product_id ${flashApply('@now')}
      JOIN dbo.categories c ON c.id = p.category_id
      WHERE fi.version_id = @vid AND p.is_active = 1
      ORDER BY p.id;`)).recordset;
  } else {
    rows = (await request.input('limit', sql.Int, DEFAULT_ROUND_LIMIT).query(`
      SELECT TOP (@limit) ${SELECT_COLS}, CAST(NULL AS INT) AS round_flash_price
      FROM dbo.products p ${flashApply('@now')}
      JOIN dbo.categories c ON c.id = p.category_id
      WHERE p.is_active = 1 AND p.sale_price IS NOT NULL
      ORDER BY p.created_at DESC, p.id DESC;`)).recordset;
  }
  const products = await customerProducts(pool, rows);
  return products.map((p, i) => ({ ...p, flash_price: rows[i].round_flash_price }));
}

router.get('/current', async (req, res) => {
  res.set('Cache-Control', 'no-store');
  try {
    const pool = await getPool();
    const { recordsets } = await pool.request().query(`
      DECLARE @now DATETIME2(3) = SYSUTCDATETIME();
      SELECT @now AS now;
      SELECT v.id, v.flash_sale_id, v.version_no, v.name, v.duration_min, v.valid_from, v.valid_until
      FROM dbo.flash_sale_versions v
      WHERE v.valid_until IS NULL OR v.valid_until > DATEADD(HOUR, -1, @now)
      ORDER BY v.flash_sale_id, v.version_no;`);
    const now = recordsets[0][0].now, versions = recordsets[1];
    const round = F.roundAt(versions, now);
    const next = F.nextProgram(versions, now);
    const version = round.kind === 'program' ? versions.find(v => v.id === round.versionId) : null;
    res.json({
      server_now: iso(now),
      round: { kind: round.kind, flash_sale_id: round.saleId, title: version ? version.name : null,
        starts_at: iso(round.startsAt), ends_at: iso(round.endsAt), items: await roundProducts(pool, now, round) },
      next_program: next ? { flash_sale_id: next.saleId, name: next.name, starts_at: iso(next.startsAt) } : null,
    });
  } catch (err) {
    console.error('[flash-sales] current error:', err.message);
    res.status(500).json({ status: 'error', message: 'Không tải được Flash Sale' });
  }
});

module.exports = router;
