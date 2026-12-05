'use strict';
const router = require('express').Router();
const { requirePermission } = require('../middleware/requirePermission');
const { getPool, sql } = require('../db');
const { audit } = require('../lib/audit');
const F = require('../lib/flash-sale');
const { createSnapshot, updateSnapshot, stopSnapshot } = require('../lib/flash-sale-audit');
const { lockSchedule, sqlNow } = require('../lib/flash-sale-db');
const { sellableVariant, SIZE_CONFIGURED_SQL, COLOR_CONFIGURED_SQL } = require('../lib/size-variants');

const { FlashSaleError } = F;
const LIVE = '(v.valid_until IS NULL OR v.valid_until > v.valid_from)';
const PROGRAM_FROM = `dbo.flash_sales fs
    JOIN dbo.flash_sale_versions v1 ON v1.flash_sale_id = fs.id AND v1.version_no = 1
    OUTER APPLY (SELECT TOP (1) v.id, v.name, v.duration_min FROM dbo.flash_sale_versions v
      WHERE v.flash_sale_id = fs.id AND (v.version_no = 1 OR (v.valid_from <= @now AND ${LIVE}))
      ORDER BY CASE WHEN v.valid_from <= @now AND ${LIVE} THEN 0 ELSE 1 END, v.valid_from DESC, v.id DESC) cv`;
const PROGRAM_COLS = `fs.id, fs.created_by, fs.created_at, fs.stop_requested_at, fs.stopped_at,
    v1.id AS v1_id, v1.duration_min AS v1_duration_min, v1.valid_from AS starts_at, v1.valid_until AS v1_valid_until,
    cv.id AS version_id, cv.name, cv.duration_min`;
const STATUS_SQL = Object.freeze({
  scheduled: 'fs.stopped_at IS NULL AND @now < v1.valid_from',
  active: 'fs.stopped_at IS NULL AND v1.valid_from <= @now',
  stopping: 'fs.stopped_at IS NOT NULL AND @now < fs.stopped_at',
  stopped: 'fs.stopped_at IS NOT NULL AND fs.stopped_at <= @now',
});
const VERSION_COLS = 'id, flash_sale_id, version_no, name, duration_min, valid_from, valid_until';

const notFound = () => new FlashSaleError(404, 'FLASH_SALE_NOT_FOUND', 'Không tìm thấy chương trình Flash Sale');
const stoppedError = () => new FlashSaleError(409, 'FLASH_SALE_STOPPED', 'Chương trình Flash Sale đã ngưng hoặc đang chờ ngưng');
function activeExists(conflict) {
  const err = new FlashSaleError(409, 'FLASH_SALE_ACTIVE_EXISTS',
    'Đang có chương trình Flash Sale chưa ngưng. Chỉ tạo được chương trình mới khi mọi chương trình đã ngưng');
  if (conflict) err.conflict = conflict;
  return err;
}
const iso = v => (v === null || v === undefined ? null : new Date(v).toISOString());
const escapeLike = s => s.replace(/[%_[]/g, ch => '[' + ch + ']');
const isLive = v => v.valid_until === null || v.valid_until === undefined || v.valid_until > v.valid_from;

function errorBody(err) {
  const body = { status: 'error', code: err.code, message: err.message };
  if (err.field) body.field = err.field;
  if (err.items) body.items = err.items;
  if (err.conflict) body.conflict = err.conflict;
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
      if (err instanceof FlashSaleError) return res.status(err.status).json(errorBody(err));
      console.error(`[admin-flash-sales] ${label} error:`, err.message);
      res.status(500).json({ status: 'error', code: 'FLASH_SALE_ADMIN_ERROR',
        message: 'Không xử lý được chương trình Flash Sale. Vui lòng thử lại' });
    }
  };
}
async function begin(ctx) {
  ctx.tx = new sql.Transaction(await getPool());
  await ctx.tx.begin();
  if (!(await lockSchedule(ctx.tx))) {
    throw new FlashSaleError(503, 'FLASH_SALE_BUSY', 'Hệ thống đang xử lý lịch Flash Sale khác. Vui lòng thử lại');
  }
  return { tx: ctx.tx, now: await sqlNow(ctx.tx) };
}
async function commit(ctx) {
  await ctx.tx.commit();
  ctx.tx = null;
}

function firstImage(json) {
  if (!json) return null;
  try {
    const arr = JSON.parse(json);
    return Array.isArray(arr) && arr.length ? arr[0] : null;
  } catch (_) {
    return null;
  }
}
function actorFields(row, keys, prefix = '') {
  const out = {};
  for (const k of keys) {
    const has = row[k + '_by'] !== null && row[k + '_by'] !== undefined;
    const found = has && row[k + '_user'] !== null && row[k + '_user'] !== undefined;
    out[prefix + k + '_by_name'] = found && row[k + '_display'] != null ? row[k + '_display'] : null;
    out[prefix + k + '_by_deleted'] = has && !found;
  }
  return out;
}
function firstVersionOf(row) {
  return { id: row.v1_id, flash_sale_id: row.id, version_no: 1, name: row.name, duration_min: row.v1_duration_min,
    valid_from: row.starts_at, valid_until: row.v1_valid_until };
}
function summaryOf(row, now) {
  return { id: row.id, name: row.name, starts_at: iso(row.starts_at), duration_min: row.duration_min,
    status: F.statusOf(row, [firstVersionOf(row)], now), stopped_at: iso(row.stopped_at) };
}

const itemDto = it => ({ product_id: it.product_id, flash_price: it.flash_price, name_vi: it.name_vi, name_en: it.name_en,
  image: firstImage(it.images), price: it.price, sale_price: it.sale_price, is_active: !!it.is_active });
function versionDto(v, items) {
  return { id: v.id, version_no: v.version_no, name: v.name, duration_min: v.duration_min, valid_from: iso(v.valid_from),
    valid_until: iso(v.valid_until), created_at: iso(v.created_at), ...actorFields(v, ['created', 'updated']),
    updated_at: iso(v.updated_at), voided_by_stop: !isLive(v), items: (items.get(v.id) || []).map(itemDto) };
}
function warningsOf(versions, items) {
  const out = [];
  for (const v of versions) {
    for (const it of items.get(v.id) || []) {
      const code = !it.is_active ? 'FLASH_PRODUCT_INACTIVE' : it.sale_price === null ? 'FLASH_PRODUCT_NOT_ON_SALE' : null;
      if (code) out.push({ version_id: v.id, product_id: it.product_id, code });
    }
  }
  return out;
}
function lastEditOf(latest) {
  if (latest.updated_by !== null && latest.updated_by !== undefined) {
    return { updated_at: iso(latest.updated_at), ...actorFields(latest, ['updated']) };
  }
  if (latest.version_no > 1) {
    const f = actorFields(latest, ['created']);
    return { updated_at: iso(latest.created_at), updated_by_name: f.created_by_name, updated_by_deleted: f.created_by_deleted };
  }
  return { updated_at: null, updated_by_name: null, updated_by_deleted: false };
}

async function detailBody(id) {
  const r = await (await getPool()).request().input('id', sql.Int, id).query(`
    SELECT SYSUTCDATETIME() AS now;
    SELECT fs.id, fs.created_by, fs.created_at, fs.stop_requested_by, fs.stop_requested_at, fs.stopped_at,
      u_created.id AS created_user, u_created.display_name AS created_display,
      u_stop.id AS stop_requested_user, u_stop.display_name AS stop_requested_display
    FROM dbo.flash_sales fs
    LEFT JOIN dbo.users u_created ON u_created.id = fs.created_by
    LEFT JOIN dbo.users u_stop ON u_stop.id = fs.stop_requested_by
    WHERE fs.id = @id;
    SELECT v.id, v.flash_sale_id, v.version_no, v.name, v.duration_min, v.valid_from, v.valid_until, v.created_by,
      v.created_at, v.updated_by, v.updated_at, u_created.id AS created_user, u_created.display_name AS created_display,
      u_updated.id AS updated_user, u_updated.display_name AS updated_display
    FROM dbo.flash_sale_versions v
    LEFT JOIN dbo.users u_created ON u_created.id = v.created_by
    LEFT JOIN dbo.users u_updated ON u_updated.id = v.updated_by
    WHERE v.flash_sale_id = @id ORDER BY v.version_no;
    SELECT fi.version_id, fi.product_id, fi.flash_price, p.name_vi, p.name_en, p.images, p.price, p.sale_price, p.is_active
    FROM dbo.flash_sale_items fi
    JOIN dbo.flash_sale_versions v ON v.id = fi.version_id
    JOIN dbo.products p ON p.id = fi.product_id
    WHERE v.flash_sale_id = @id ORDER BY fi.version_id, fi.product_id;`);
  const now = r.recordsets[0][0].now, program = r.recordsets[1][0], versions = r.recordsets[2];
  if (!program || !versions.length) throw notFound();
  const items = new Map();
  for (const it of r.recordsets[3]) {
    if (!items.has(it.version_id)) items.set(it.version_id, []);
    items.get(it.version_id).push(it);
  }
  const nowMs = now.getTime();
  const ran = versions.filter(v => isLive(v) && v.valid_from.getTime() <= nowMs);
  const shown = ran.length ? ran[ran.length - 1] : versions[0];
  const current = ran.find(v => v.valid_until === null || nowMs < v.valid_until.getTime()) || null;
  const latest = versions[versions.length - 1];
  const pending = isLive(latest) && latest.valid_from.getTime() > nowMs ? latest : null;
  const round = F.roundAt(versions, now);
  const flash = {
    id: program.id, name: shown.name, starts_at: iso(versions[0].valid_from), duration_min: shown.duration_min,
    status: F.statusOf(program, versions, now), created_at: iso(program.created_at),
    ...actorFields(program, ['created']), ...lastEditOf(latest),
    stop_requested_at: iso(program.stop_requested_at), stopped_at: iso(program.stopped_at),
    ...actorFields(program, ['stop_requested']),
    items: (items.get(shown.id) || []).map(itemDto),
    current_version: current ? versionDto(current, items) : null,
    pending_version: pending ? { ...versionDto(pending, items), effective_from: iso(pending.valid_from) } : null,
    versions: versions.map(v => versionDto(v, items)),
    current_round: { kind: round.kind, version_id: round.versionId, starts_at: iso(round.startsAt), ends_at: iso(round.endsAt) },
    next_round_starts: F.nextRoundStarts(versions, now, 3).map(iso),
    warnings: warningsOf([current, pending].filter(Boolean), items),
  };
  return { status: 'ok', flash_sale: flash, server_now: iso(now) };
}

async function productsById(tx, items) {
  const request = new sql.Request(tx);
  const ids = items.map((it, i) => { request.input('p' + i, sql.Int, it.product_id); return '@p' + i; });
  const rows = (await request.query(`SELECT id, is_active, price, sale_price FROM dbo.products
    WHERE id IN (${ids.join(', ')});`)).recordset;
  return new Map(rows.map(p => [p.id, p]));
}
async function assertNoOpenProgram(tx, now) {
  const row = (await new sql.Request(tx).input('now', sql.DateTime2(3), now)
    .query(`SELECT TOP (1) ${PROGRAM_COLS} FROM ${PROGRAM_FROM}
      WHERE fs.stopped_at IS NULL OR fs.stopped_at > @now ORDER BY fs.id DESC;`)).recordset[0];
  if (row) throw activeExists(summaryOf(row, now));
}
async function insertVersion(tx, { saleId, versionNo, name, durationMin, validFrom, uid }) {
  return (await new sql.Request(tx).input('sid', sql.Int, saleId).input('no', sql.Int, versionNo)
    .input('name', sql.NVarChar(120), name).input('dur', sql.Int, durationMin).input('from', sql.DateTime2(3), validFrom)
    .input('uid', sql.Int, uid)
    .query(`INSERT INTO dbo.flash_sale_versions (flash_sale_id, version_no, name, duration_min, valid_from, created_by)
      OUTPUT INSERTED.id VALUES (@sid, @no, @name, @dur, @from, @uid);`)).recordset[0].id;
}
async function insertItems(tx, versionId, items) {
  for (const it of items) {
    await new sql.Request(tx).input('vid', sql.Int, versionId).input('pid', sql.Int, it.product_id)
      .input('price', sql.Int, it.flash_price)
      .query('INSERT INTO dbo.flash_sale_items (version_id, product_id, flash_price) VALUES (@vid, @pid, @price);');
  }
}
async function lockProgram(tx, id) {
  const r = await new sql.Request(tx).input('id', sql.Int, id)
    .query(`SELECT id, created_by, stop_requested_at, stopped_at FROM dbo.flash_sales WITH (UPDLOCK, HOLDLOCK)
      WHERE id = @id;`);
  if (!r.recordset.length) throw notFound();
  return r.recordset[0];
}
async function programVersions(tx, id) {
  return (await new sql.Request(tx).input('id', sql.Int, id)
    .query(`SELECT ${VERSION_COLS} FROM dbo.flash_sale_versions WHERE flash_sale_id = @id ORDER BY version_no;`)).recordset;
}
async function versionItems(tx, versionId) {
  return (await new sql.Request(tx).input('vid', sql.Int, versionId)
    .query('SELECT product_id, flash_price FROM dbo.flash_sale_items WHERE version_id = @vid ORDER BY product_id;')).recordset;
}

router.use((req, res, next) => { res.set('Cache-Control', 'no-store'); next(); });

router.get('/', requirePermission('flash:read'), handle('list', async req => {
  const { page, limit, status, q } = F.parseListQuery(req.query);
  const request = (await getPool()).request().input('page', sql.Int, page).input('limit', sql.Int, limit);
  const where = [];
  if (status !== 'all') where.push(STATUS_SQL[status]);
  if (q) {
    where.push('cv.name LIKE @q');
    request.input('q', sql.NVarChar(400), '%' + escapeLike(q) + '%');
  }
  const whereSql = where.length ? ' WHERE ' + where.join(' AND ') : '';
  const { recordsets } = await request.query(`
    DECLARE @now DATETIME2(3) = SYSUTCDATETIME();
    DECLARE @total INT = (SELECT COUNT(*) FROM ${PROGRAM_FROM}${whereSql});
    DECLARE @pages INT = CEILING(@total / CAST(@limit AS FLOAT));
    DECLARE @actualPage INT = CASE WHEN @total = 0 THEN 1 WHEN @page > @pages THEN @pages ELSE @page END;
    SELECT @total AS total, @actualPage AS page, @now AS now;
    SELECT ${PROGRAM_COLS}, u_created.id AS created_user, u_created.display_name AS created_display,
      (SELECT COUNT(*) FROM dbo.flash_sale_items fi WHERE fi.version_id = cv.id) AS item_count
    FROM ${PROGRAM_FROM}
    LEFT JOIN dbo.users u_created ON u_created.id = fs.created_by${whereSql}
    ORDER BY v1.valid_from DESC, fs.id DESC OFFSET ((@actualPage - 1) * @limit) ROWS FETCH NEXT @limit ROWS ONLY;`);
  const meta = recordsets[0][0];
  return { body: { status: 'ok', page: meta.page, limit, total: meta.total, totalPages: Math.ceil(meta.total / limit),
    flash_sales: recordsets[1].map(row => ({ ...summaryOf(row, meta.now), item_count: row.item_count,
      ...actorFields(row, ['created']) })),
    server_now: iso(meta.now) } };
}));

router.get('/eligible-products', requirePermission('flash:write'), handle('eligible', async () => {
  const pool = await getPool();
  const products = (await pool.request().query(`SELECT p.id, p.slug, p.is_active, p.name_vi, p.name_en, p.price,
      p.sale_price, p.images, c.slug AS category_slug, ${SIZE_CONFIGURED_SQL} AS size_configured,
      ${COLOR_CONFIGURED_SQL} AS color_configured
    FROM dbo.products p JOIN dbo.categories c ON c.id = p.category_id
    WHERE p.is_active = 1 AND p.sale_price IS NOT NULL
    ORDER BY p.name_vi, p.id;`)).recordset;
  let variants = [];
  if (products.length) {
    const request = pool.request();
    const ids = products.map((p, i) => { request.input('p' + i, sql.Int, p.id); return '@p' + i; });
    variants = (await request.query(`SELECT v.id, v.product_id, v.size, v.color, v.stock, v.is_base, v.is_active,
        c.is_active AS color_active
      FROM dbo.product_variants v LEFT JOIN dbo.product_colors c ON c.product_id = v.product_id AND c.color_key = v.color
      WHERE v.product_id IN (${ids.join(',')});`)).recordset;
  }
  return { body: { status: 'ok', products: products.map(p => ({ id: p.id, name_vi: p.name_vi, name_en: p.name_en,
    price: p.price, sale_price: p.sale_price, image: firstImage(p.images),
    stock: variants.filter(v => v.product_id === p.id && sellableVariant(p, v)).reduce((s, v) => s + v.stock, 0) })) } };
}));

router.get('/:id', requirePermission('flash:read'), handle('detail', async req => {
  return { body: await detailBody(F.parseId(req.params.id)) };
}));

router.post('/', requirePermission('flash:manage'), handle('create', async (req, ctx) => {
  const { tx, now } = await begin(ctx);
  const input = F.parseCreate(req.body, now);
  F.checkProducts(input.items, await productsById(tx, input.items));
  await assertNoOpenProgram(tx, now);
  let id;
  try {
    id = (await new sql.Request(tx).input('uid', sql.Int, req.user.id)
      .query('INSERT INTO dbo.flash_sales (created_by) OUTPUT INSERTED.id VALUES (@uid);')).recordset[0].id;
  } catch (err) {
    if (err && (err.number === 2601 || err.number === 2627)) throw activeExists(null);
    throw err;
  }
  const versionId = await insertVersion(tx, { saleId: id, versionNo: 1, name: input.name, durationMin: input.durationMin,
    validFrom: input.startsAt, uid: req.user.id });
  await insertItems(tx, versionId, input.items);
  await audit(tx, req, { action: 'FLASH_SALE_CREATE', entityType: 'flash_sale', entityId: id,
    ...createSnapshot({ name: input.name, starts_at: input.startsAt, duration_min: input.durationMin }, input.items) });
  await commit(ctx);
  return { status: 201, body: await detailBody(id) };
}));

router.put('/:id', requirePermission('flash:write'), handle('update', async (req, ctx) => {
  const id = F.parseId(req.params.id);
  const { tx, now } = await begin(ctx);
  const program = await lockProgram(tx, id);
  if (program.stopped_at !== null && program.stopped_at !== undefined) throw stoppedError();
  const versions = await programVersions(tx, id);
  const change = F.editPlan(versions, now);
  const input = F.parseUpdate(req.body, now, { startLocked: change.startLocked });
  F.checkProducts(input.items, await productsById(tx, input.items));
  const first = versions[0], latest = versions[versions.length - 1];
  const beforeItems = await versionItems(tx, latest.id);
  let effectiveFrom, startsAt = first.valid_from;
  if (change.mode === 'in_place') {
    effectiveFrom = input.startsAt || latest.valid_from;
    if (latest.version_no === 1) startsAt = effectiveFrom;
    const upd = await new sql.Request(tx).input('vid', sql.Int, latest.id).input('name', sql.NVarChar(120), input.name)
      .input('dur', sql.Int, input.durationMin).input('from', sql.DateTime2(3), effectiveFrom)
      .input('uid', sql.Int, req.user.id).input('now', sql.DateTime2(3), now)
      .query(`UPDATE dbo.flash_sale_versions SET name = @name, duration_min = @dur, valid_from = @from, updated_by = @uid,
        updated_at = @now WHERE id = @vid;`);
    if (upd.rowsAffected[0] !== 1) throw new Error('Flash sale version disappeared during update');
    await new sql.Request(tx).input('vid', sql.Int, latest.id).query('DELETE FROM dbo.flash_sale_items WHERE version_id = @vid;');
    await insertItems(tx, latest.id, input.items);
  } else {
    effectiveFrom = change.effectiveFrom;
    const upd = await new sql.Request(tx).input('vid', sql.Int, change.closeVersionId).input('until', sql.DateTime2(3), effectiveFrom)
      .query('UPDATE dbo.flash_sale_versions SET valid_until = @until WHERE id = @vid;');
    if (upd.rowsAffected[0] !== 1) throw new Error('Flash sale version disappeared during update');
    const versionId = await insertVersion(tx, { saleId: id, versionNo: change.versionNo, name: input.name,
      durationMin: input.durationMin, validFrom: effectiveFrom, uid: req.user.id });
    await insertItems(tx, versionId, input.items);
  }
  await audit(tx, req, { action: 'FLASH_SALE_UPDATE', entityType: 'flash_sale', entityId: id,
    ...updateSnapshot({ name: latest.name, starts_at: first.valid_from, duration_min: latest.duration_min }, beforeItems,
      { name: input.name, starts_at: startsAt, duration_min: input.durationMin }, input.items, effectiveFrom) });
  await commit(ctx);
  return { body: { ...(await detailBody(id)), effective_from: iso(effectiveFrom) } };
}));

router.post('/:id/stop', requirePermission('flash:manage'), handle('stop', async (req, ctx) => {
  const id = F.parseId(req.params.id);
  const { tx, now } = await begin(ctx);
  const program = await lockProgram(tx, id);
  if (program.stopped_at !== null && program.stopped_at !== undefined) throw stoppedError();
  const versions = await programVersions(tx, id);
  const before = F.statusOf(program, versions, now);
  const stoppedAt = F.stopEffectiveAt(versions, now);
  const upd = await new sql.Request(tx).input('id', sql.Int, id).input('uid', sql.Int, req.user.id)
    .input('now', sql.DateTime2(3), now).input('stopped', sql.DateTime2(3), stoppedAt)
    .query(`UPDATE dbo.flash_sales SET stop_requested_by = @uid, stop_requested_at = @now, stopped_at = @stopped
      WHERE id = @id;`);
  if (upd.rowsAffected[0] !== 1) throw new Error('Flash sale disappeared during stop');
  await new sql.Request(tx).input('id', sql.Int, id).input('now', sql.DateTime2(3), now)
    .query('UPDATE dbo.flash_sale_versions SET valid_until = valid_from WHERE flash_sale_id = @id AND valid_from > @now;');
  await new sql.Request(tx).input('id', sql.Int, id).input('now', sql.DateTime2(3), now).input('stopped', sql.DateTime2(3), stoppedAt)
    .query(`UPDATE dbo.flash_sale_versions SET valid_until = @stopped
      WHERE flash_sale_id = @id AND valid_from <= @now AND (valid_until IS NULL OR valid_until > @now);`);
  const after = stoppedAt.getTime() > now.getTime() ? 'stopping' : 'stopped';
  await audit(tx, req, { action: 'FLASH_SALE_STOP', entityType: 'flash_sale', entityId: id,
    ...stopSnapshot(before, after, stoppedAt) });
  await commit(ctx);
  return { body: { ...(await detailBody(id)), stopped_at: iso(stoppedAt) } };
}));

module.exports = router;
