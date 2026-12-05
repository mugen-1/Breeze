'use strict';

const REGULAR_PRICE = '(CASE WHEN p.sale_price IS NOT NULL THEN p.sale_price ELSE p.price END)';
const EFFECTIVE_PRICE = `COALESCE(fl.flash_price, ${REGULAR_PRICE})`;

const NOW_PARAM_RE = /^@[A-Za-z_][A-Za-z0-9_]*$/;
const ALIAS_RE = /^[A-Za-z_][A-Za-z0-9_]*$/;
const SQL_NOW = 'SYSUTCDATETIME()';

function flashApply(nowExpr = SQL_NOW, alias = 'p') {
  if (typeof nowExpr !== 'string' || (nowExpr !== SQL_NOW && !NOW_PARAM_RE.test(nowExpr))) {
    throw new Error('flashApply: nowExpr không hợp lệ');
  }
  if (typeof alias !== 'string' || !ALIAS_RE.test(alias)) throw new Error('flashApply: alias không hợp lệ');
  const t = nowExpr === SQL_NOW ? 'n.t' : nowExpr;
  const nowApply = nowExpr === SQL_NOW ? `
        CROSS APPLY (SELECT SYSUTCDATETIME() AS t) n` : '';
  return `OUTER APPLY (SELECT TOP (1) fi.flash_price, v.flash_sale_id, v.id AS flash_version_id,
          r.round_at AS flash_round_at, DATEADD(MINUTE, v.duration_min, r.round_at) AS flash_ends_at
        FROM dbo.flash_sale_versions v${nowApply}
        CROSS APPLY (SELECT DATEADD(SECOND, CAST(DATEDIFF_BIG(SECOND, v.valid_from, ${t})
          / ((v.duration_min + 60) * 60) * ((v.duration_min + 60) * 60) AS INT), v.valid_from) AS round_at) r
        JOIN dbo.flash_sale_items fi ON fi.version_id = v.id AND fi.product_id = ${alias}.id
        WHERE v.valid_from <= ${t} AND (v.valid_until IS NULL OR ${t} < v.valid_until)
          AND ${t} < DATEADD(MINUTE, v.duration_min, r.round_at)
        ORDER BY v.valid_from DESC) fl`;
}

module.exports = { REGULAR_PRICE, EFFECTIVE_PRICE, flashApply };
