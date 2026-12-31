'use strict';

const router = require('express').Router();
const { requirePermission } = require('../middleware/requirePermission');
const { getPool, sql } = require('../db');
const { audit } = require('../lib/audit');
const {
  FaqError, FIELDS, COLUMNS, FAQ_ORDER_SQL, parseFaqInput, isSameFaq, parseId, parseListQuery, searchPattern, toFaqDto,
} = require('../lib/faqs');

const SQL_TYPE = {
  group_code: sql.VarChar(20), question_vi: sql.NVarChar(300), question_en: sql.NVarChar(300),
  answer_vi: sql.NVarChar(2000), answer_en: sql.NVarChar(2000), display_order: sql.Int,
};
const SELECT_COLS = COLUMNS.map(c => 'f.' + c).join(', ');
const OUTPUT_COLS = COLUMNS.map(c => 'INSERTED.' + c).join(', ');
const DETAIL_SQL = `SELECT ${SELECT_COLS} FROM dbo.faqs f WHERE f.id = @id;`;
const LOCK_SQL = `SELECT ${SELECT_COLS} FROM dbo.faqs f WITH (UPDLOCK, HOLDLOCK) WHERE f.id = @id;`;

const notFound = () => new FaqError(404, 'FAQ_NOT_FOUND', 'Không tìm thấy câu hỏi');

function errorBody(err) {
  const body = { status: 'error', code: err.code, message: err.message };
  if (err.field) body.field = err.field;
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
      if (err instanceof FaqError) return res.status(err.status).json(errorBody(err));
      console.error(`[admin-faqs] ${label} error:`, err.message);
      res.status(500).json({ status: 'error', code: 'FAQ_ADMIN_ERROR', message: 'Không xử lý được câu hỏi thường gặp. Vui lòng thử lại' });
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
async function lockFaq(tx, id) {
  const r = await new sql.Request(tx).input('id', sql.Int, id).query(LOCK_SQL);
  if (!r.recordset.length) throw notFound();
  return r.recordset[0];
}
function withValues(request, values) {
  for (const f of FIELDS) request.input(f, SQL_TYPE[f], values[f]);
  return request;
}
const log = (tx, req, action, id) => audit(tx, req, { action, entityType: 'faq', entityId: id, before: null, after: null });

router.use((req, res, next) => { res.set('Cache-Control', 'no-store'); next(); });

router.get('/', requirePermission('faq:read'), handle('list', async req => {
  const { page, limit, group, q } = parseListQuery(req.query);
  const request = (await getPool()).request().input('page', sql.Int, page).input('limit', sql.Int, limit);
  const where = [];
  if (group) {
    where.push('f.group_code = @group');
    request.input('group', sql.VarChar(20), group);
  }
  const pattern = searchPattern(q);
  if (pattern) {
    where.push('(f.question_vi LIKE @q OR f.question_en LIKE @q)');
    request.input('q', sql.NVarChar(400), pattern);
  }
  const whereSql = where.length ? ' WHERE ' + where.join(' AND ') : '';
  const { recordsets } = await request.query(`
    DECLARE @total INT = (SELECT COUNT(*) FROM dbo.faqs f${whereSql});
    DECLARE @pages INT = CEILING(@total / CAST(@limit AS FLOAT));
    DECLARE @actualPage INT = CASE WHEN @total = 0 THEN 1 WHEN @page > @pages THEN @pages ELSE @page END;
    SELECT @total AS total, @actualPage AS page;
    SELECT ${SELECT_COLS} FROM dbo.faqs f${whereSql}
    ORDER BY ${FAQ_ORDER_SQL} OFFSET ((@actualPage - 1) * @limit) ROWS FETCH NEXT @limit ROWS ONLY;`);
  const meta = recordsets[0][0];
  return { body: { status: 'ok', page: meta.page, limit, total: meta.total, totalPages: Math.ceil(meta.total / limit),
    faqs: recordsets[1].map(toFaqDto) } };
}));

router.get('/:id', requirePermission('faq:read'), handle('detail', async req => {
  const id = parseId(req.params.id);
  const r = await (await getPool()).request().input('id', sql.Int, id).query(DETAIL_SQL);
  if (!r.recordset.length) throw notFound();
  return { body: { status: 'ok', faq: toFaqDto(r.recordset[0]) } };
}));

router.post('/', requirePermission('faq:write'), handle('create', async (req, ctx) => {
  const values = parseFaqInput(req.body);
  const tx = await begin(ctx);
  const ins = await withValues(new sql.Request(tx), values).query(`INSERT INTO dbo.faqs (${FIELDS.join(', ')})
    OUTPUT ${OUTPUT_COLS}
    VALUES (${FIELDS.map(f => '@' + f).join(', ')});`);
  const row = ins.recordset[0];
  await log(tx, req, 'FAQ_CREATE', row.id);
  await commit(ctx);
  return { status: 201, body: { status: 'ok', faq: toFaqDto(row) } };
}));

router.put('/:id', requirePermission('faq:write'), handle('update', async (req, ctx) => {
  const id = parseId(req.params.id);
  const values = parseFaqInput(req.body);
  const tx = await begin(ctx);
  const current = await lockFaq(tx, id);
  if (isSameFaq(current, values)) {
    await commit(ctx);
    return { body: { status: 'ok', faq: toFaqDto(current) } };
  }
  const upd = await withValues(new sql.Request(tx).input('id', sql.Int, id), values).query(`UPDATE dbo.faqs
    SET ${FIELDS.map(f => `${f} = @${f}`).join(', ')}, updated_at = SYSUTCDATETIME()
    OUTPUT ${OUTPUT_COLS}
    WHERE id = @id;`);
  if (upd.rowsAffected[0] !== 1) throw new Error('FAQ disappeared during update');
  await log(tx, req, 'FAQ_UPDATE', id);
  await commit(ctx);
  return { body: { status: 'ok', faq: toFaqDto(upd.recordset[0]) } };
}));

router.delete('/:id', requirePermission('faq:delete'), handle('delete', async (req, ctx) => {
  const id = parseId(req.params.id);
  const tx = await begin(ctx);
  await lockFaq(tx, id);
  const del = await new sql.Request(tx).input('id', sql.Int, id).query('DELETE FROM dbo.faqs WHERE id = @id;');
  if (del.rowsAffected[0] !== 1) throw new Error('FAQ disappeared during delete');
  await log(tx, req, 'FAQ_DELETE', id);
  await commit(ctx);
  return { body: { status: 'ok', id } };
}));

module.exports = router;
