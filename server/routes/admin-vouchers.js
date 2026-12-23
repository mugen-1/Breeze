'use strict';

const router = require('express').Router();
const { requirePermission } = require('../middleware/requirePermission');
const { getPool, sql } = require('../db');
const { audit } = require('../lib/audit');
const {
  VoucherAdminError, FIELDS, COLUMNS, parseVoucherCreate, parseVoucherUpdate, hasUpdateFields, parseStatusInput, parseId,
  parseListQuery, searchPatterns, toVoucherDto,
} = require('../lib/voucher-admin');
const { voucherColumns, rowSnapshot, createdSnapshot, statusChange } = require('../lib/voucher-audit');
const { notifyVoucherCreated } = require('../lib/notification-sources');

const SQL_TYPE = {
  code: sql.VarChar(30), label: sql.NVarChar(120), percent_off: sql.TinyInt, max_discount: sql.Int, min_subtotal: sql.Int,
  audience: sql.VarChar(10), min_items: sql.Int, max_items: sql.Int, usage_limit: sql.Int, per_customer_limit: sql.Int,
};
const SELECT_COLS = COLUMNS.map(c => 'v.' + c).join(', ');
const OUTPUT_COLS = COLUMNS.map(c => 'INSERTED.' + c).join(', ');
const VIEW_COLS = `${SELECT_COLS},
  (SELECT COUNT(*) FROM dbo.orders o WHERE o.voucher_id = v.id AND o.status <> 'cancelled') AS used_count,
  CASE WHEN v.is_default = 1 THEN NULL ELSE u.display_name END AS created_by_name`;
const VIEW_FROM = 'FROM dbo.vouchers v LEFT JOIN dbo.users u ON u.id = v.created_by';
const DETAIL_SQL = `SELECT ${VIEW_COLS},
  (SELECT COUNT(*) FROM dbo.orders o WHERE o.voucher_id = v.id) AS used_in_orders
  ${VIEW_FROM} WHERE v.id = @id;`;
const LOCK_SQL = `SELECT ${SELECT_COLS} FROM dbo.vouchers v WITH (UPDLOCK, HOLDLOCK) WHERE v.id = @id;`;
const CODE_IN_ORDERS_SQL = `SELECT TOP 1 id FROM dbo.orders
  WHERE VoucherCode IS NOT NULL AND UPPER(REPLACE(VoucherCode, N' ', N'')) COLLATE Latin1_General_100_BIN2 = @code
    AND NOT EXISTS (SELECT 1 FROM dbo.vouchers WHERE code = @code);`;

const notFound = () => new VoucherAdminError(404, 'VOUCHER_NOT_FOUND', 'Không tìm thấy mã giảm giá');
const noFields = () => new VoucherAdminError(400, 'VOUCHER_INVALID_INPUT', 'Không có trường hợp lệ nào để cập nhật');
const codeExists = () => new VoucherAdminError(409, 'VOUCHER_CODE_EXISTS', 'Mã giảm giá đã tồn tại', 'code');
const codeUsedInOrders = () => new VoucherAdminError(409, 'VOUCHER_CODE_EXISTS',
  'Mã này đã từng dùng trong đơn hàng, hãy đặt tên khác', 'code', 'USED_IN_ORDERS');
const isUniqueViolation = err => err && (err.number === 2627 || err.number === 2601);

function errorBody(err) {
  const body = { status: 'error', code: err.code, message: err.message };
  if (err.field) body.field = err.field;
  if (err.reason) body.reason = err.reason;
  return body;
}

function handle(label, action) {
  return async (req, res) => {
    const ctx = { tx: null };
    try {
      const out = await action(req, ctx);
      res.status(out.status || 200).json(out.body);
    } catch (err) {
      if (ctx.tx) { try { await ctx.tx.rollback(); } catch (_) { } }
      const known = isUniqueViolation(err) ? codeExists() : err;
      if (known instanceof VoucherAdminError) return res.status(known.status).json(errorBody(known));
      console.error(`[admin-vouchers] ${label} error:`, err.message);
      res.status(500).json({ status: 'error', code: 'VOUCHER_ADMIN_ERROR', message: 'Không xử lý được mã giảm giá. Vui lòng thử lại' });
    }
  };
}
async function begin(ctx) {
  ctx.tx = new sql.Transaction(await getPool());
  await ctx.tx.begin();
  return ctx.tx;
}
async function commit(ctx) {
  await ctx.tx.commit();
  ctx.tx = null;
}
async function lockVoucher(tx, id) {
  const r = await new sql.Request(tx).input('id', sql.Int, id).query(LOCK_SQL);
  if (!r.recordset.length) throw notFound();
  return r.recordset[0];
}
async function readDetail(request, id) {
  const r = await request.input('id', sql.Int, id).query(DETAIL_SQL);
  if (!r.recordset.length) throw notFound();
  return toVoucherDto(r.recordset[0], { detail: true });
}

router.use((req, res, next) => { res.set('Cache-Control', 'no-store'); next(); });

router.get('/', requirePermission('voucher:read'), handle('list', async req => {
  const { page, limit, status, q } = parseListQuery(req.query);
  const request = (await getPool()).request().input('page', sql.Int, page).input('limit', sql.Int, limit);
  const where = [];
  if (status === 'active') where.push('v.is_active = 1');
  if (status === 'inactive') where.push('v.is_active = 0');
  const pattern = searchPatterns(q);
  if (pattern) {
    where.push('(v.code LIKE @q_code OR v.label LIKE @q)');
    request.input('q', sql.NVarChar(400), pattern.text).input('q_code', sql.VarChar(400), pattern.code);
  }
  const whereSql = where.length ? ' WHERE ' + where.join(' AND ') : '';
  const { recordsets } = await request.query(`
    DECLARE @total INT = (SELECT COUNT(*) FROM dbo.vouchers v${whereSql});
    DECLARE @pages INT = CEILING(@total / CAST(@limit AS FLOAT));
    DECLARE @actualPage INT = CASE WHEN @total = 0 THEN 1 WHEN @page > @pages THEN @pages ELSE @page END;
    SELECT @total AS total, @actualPage AS page;
    SELECT ${VIEW_COLS} ${VIEW_FROM}${whereSql}
    ORDER BY v.is_default DESC, v.created_at DESC, v.id DESC OFFSET ((@actualPage - 1) * @limit) ROWS FETCH NEXT @limit ROWS ONLY;`);
  const meta = recordsets[0][0];
  return { body: { status: 'ok', page: meta.page, limit, total: meta.total, totalPages: Math.ceil(meta.total / limit),
    vouchers: recordsets[1].map(row => toVoucherDto(row)) } };
}));

router.get('/:id', requirePermission('voucher:read'), handle('detail', async req => {
  const id = parseId(req.params.id);
  const voucher = await readDetail((await getPool()).request(), id);
  return { body: { status: 'ok', voucher } };
}));

router.post('/', requirePermission('voucher:write'), handle('create', async (req, ctx) => {
  const { values } = parseVoucherCreate(req.body);
  const tx = await begin(ctx);
  const past = await new sql.Request(tx).input('code', sql.VarChar(30), values.code).query(CODE_IN_ORDERS_SQL);
  if (past.recordset.length) throw codeUsedInOrders();
  const request = new sql.Request(tx).input('created_by', sql.Int, req.user.id);
  for (const f of FIELDS) request.input(f, SQL_TYPE[f], values[f]);
  const ins = await request.query(`INSERT INTO dbo.vouchers (${FIELDS.join(', ')}, is_default, is_active, created_by)
    OUTPUT ${OUTPUT_COLS}
    VALUES (${FIELDS.map(f => '@' + f).join(', ')}, 0, 1, @created_by);`);
  const row = ins.recordset[0];
  const notified = await notifyVoucherCreated(tx, { voucherId: row.id, code: row.code, percentOff: row.percent_off,
    maxDiscount: row.max_discount, isActive: !!row.is_active, audience: row.audience });
  await audit(tx, req, { action: 'VOUCHER_CREATE', entityType: 'voucher', entityId: row.id,
    before: null, after: createdSnapshot(row, notified) });
  const voucher = await readDetail(new sql.Request(tx), row.id);
  await commit(ctx);
  return { status: 201, body: { status: 'ok', voucher } };
}));

router.put('/:id', requirePermission('voucher:write'), handle('update', async (req, ctx) => {
  const id = parseId(req.params.id);
  if (!hasUpdateFields(req.body)) throw noFields();
  const tx = await begin(ctx);
  const current = await lockVoucher(tx, id);
  const { updates } = parseVoucherUpdate(req.body, current);
  const fields = Object.keys(updates);
  const request = new sql.Request(tx).input('id', sql.Int, id);
  for (const f of fields) request.input(f, SQL_TYPE[f], updates[f]);
  const upd = await request.query(`UPDATE dbo.vouchers
    SET ${fields.map(f => `${f} = @${f}`).join(', ')}, updated_at = SYSUTCDATETIME()
    OUTPUT ${OUTPUT_COLS}
    WHERE id = @id;`);
  if (upd.rowsAffected[0] !== 1) throw new Error('Voucher disappeared during update');
  const row = upd.recordset[0];
  await audit(tx, req, { action: 'VOUCHER_UPDATE', entityType: 'voucher', entityId: id,
    before: voucherColumns(current), after: voucherColumns(row) });
  const voucher = await readDetail(new sql.Request(tx), id);
  await commit(ctx);
  return { body: { status: 'ok', voucher } };
}));

router.patch('/:id/status', requirePermission('voucher:manage'), handle('status', async (req, ctx) => {
  const id = parseId(req.params.id);
  const isActive = parseStatusInput(req.body);
  const tx = await begin(ctx);
  const current = await lockVoucher(tx, id);
  if (!!current.is_active === isActive) {
    const voucher = await readDetail(new sql.Request(tx), id);
    await commit(ctx);
    return { body: { status: 'ok', voucher } };
  }
  const upd = await new sql.Request(tx).input('id', sql.Int, id).input('active', sql.Bit, isActive)
    .query(`UPDATE dbo.vouchers SET is_active = @active, updated_at = SYSUTCDATETIME()
      OUTPUT ${OUTPUT_COLS}
      WHERE id = @id;`);
  if (upd.rowsAffected[0] !== 1) throw new Error('Voucher disappeared during status change');
  const row = upd.recordset[0];
  await audit(tx, req, { action: 'VOUCHER_STATUS', entityType: 'voucher', entityId: id,
    ...statusChange(current.is_active, row.is_active) });
  const voucher = await readDetail(new sql.Request(tx), id);
  await commit(ctx);
  return { body: { status: 'ok', voucher } };
}));

router.delete('/:id', requirePermission('voucher:manage'), handle('delete', async (req, ctx) => {
  const id = parseId(req.params.id);
  const tx = await begin(ctx);
  const current = await lockVoucher(tx, id);
  const detached = await new sql.Request(tx).input('id', sql.Int, id)
    .query('UPDATE dbo.orders SET voucher_id = NULL WHERE voucher_id = @id;');
  const del = await new sql.Request(tx).input('id', sql.Int, id).query('DELETE FROM dbo.vouchers WHERE id = @id;');
  if (del.rowsAffected[0] !== 1) throw new Error('Voucher disappeared during delete');
  await audit(tx, req, { action: 'VOUCHER_DELETE', entityType: 'voucher', entityId: id,
    before: { ...rowSnapshot(current), orders_detached: detached.rowsAffected[0] }, after: null });
  await commit(ctx);
  return { body: { status: 'ok', id } };
}));

module.exports = router;
