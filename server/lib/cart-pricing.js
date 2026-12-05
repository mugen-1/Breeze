'use strict';
const { sql } = require('../db');
const { EFFECTIVE_PRICE, flashApply } = require('./pricing');
const ph = require('./price-hold');

const HOLD_APPLY = `OUTER APPLY (SELECT hi.flash_price AS hold_flash_price
          FROM dbo.flash_sale_items hi
          WHERE hi.version_id = @holdVid AND hi.product_id = p.id) hl`;
const PRICE_FROM = `${flashApply('@now')}
          ${HOLD_APPLY}`;
const PRICE_COLS = `${EFFECTIVE_PRICE} AS unit_price,
          fl.flash_sale_id, fl.flash_version_id, fl.flash_round_at, fl.flash_price, fl.flash_ends_at, hl.hold_flash_price`;
const VERSION_SQL = `SELECT id, flash_sale_id, valid_from, valid_until, duration_min
          FROM dbo.flash_sale_versions WHERE id = @vid;`;

const has = v => v !== null && v !== undefined;
const iso = v => (has(v) ? new Date(v).toISOString() : null);
const NO_HOLD = { saleId: null, versionId: null, roundEndsAt: null };

function priceLines(rows, hold) {
  const h = hold && has(hold.saleId) ? hold : null;
  const lines = rows.map(r => {
    const held = h !== null && has(r.hold_flash_price);
    const unit = held ? r.hold_flash_price : r.unit_price;
    const flash = held ? { sale_id: h.saleId, flash_price: r.hold_flash_price, ends_at: iso(h.roundEndsAt) }
      : has(r.flash_sale_id) ? { sale_id: r.flash_sale_id, flash_price: r.flash_price, ends_at: iso(r.flash_ends_at) } : null;
    return { product_id: r.product_id, variant_id: r.variant_id, quantity: r.quantity, unit_price: unit,
      line_total: unit * r.quantity, flash };
  });
  return { lines, subtotal: lines.reduce((s, l) => s + l.line_total, 0) };
}

async function resolveHold(executor, { token, uid, now, cartLines }) {
  if (!has(token) || token === '') return NO_HOLD;
  const vid = ph.peekVersionId(token);
  if (vid === null) return NO_HOLD;
  const secret = ph.holdSecret();
  if (!secret) return NO_HOLD;
  const version = (await new sql.Request(executor).input('vid', sql.Int, vid).query(VERSION_SQL)).recordset[0] || null;
  const v = ph.verify(token, { uid, now, cartLines, version }, secret);
  return v.ok ? { saleId: v.saleId, versionId: v.versionId, roundEndsAt: v.roundEndsAt } : NO_HOLD;
}

function liveRound(rows) {
  const r = rows.find(x => has(x.flash_version_id));
  return r ? { saleId: r.flash_sale_id, versionId: r.flash_version_id, roundAt: r.flash_round_at, endsAt: r.flash_ends_at } : null;
}

async function priceCart(executor, { uid, now, token }) {
  const rows = (await new sql.Request(executor).input('uid', sql.Int, uid).input('now', sql.DateTime2(3), now)
    .input('holdVid', sql.Int, ph.peekVersionId(token))
    .query(`SELECT ci.product_id, ci.variant_id, ci.quantity, ${PRICE_COLS}
      FROM dbo.cart_items ci
      JOIN dbo.products p ON p.id = ci.product_id
      ${PRICE_FROM}
      WHERE ci.user_id = @uid
      ORDER BY ci.product_id, ci.variant_id;`)).recordset;
  const hold = await resolveHold(executor, { token, uid, now, cartLines: rows });
  return { ...priceLines(rows, hold), itemCount: rows.reduce((s, r) => s + r.quantity, 0), holdSaleId: hold.saleId,
    liveRound: liveRound(rows) };
}

module.exports = { HOLD_APPLY, PRICE_FROM, PRICE_COLS, priceLines, resolveHold, priceCart };
