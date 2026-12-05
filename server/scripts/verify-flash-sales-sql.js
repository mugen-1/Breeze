'use strict';
const path = require('node:path');
require('dotenv').config({ path: path.join(__dirname, '..', '.env'), quiet: true });
const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');

const realDb = process.env.DB_NAME;
const dbName = 'BreezeFlashSaleTest_' + process.pid + '_' + Date.now();
if (!/^BreezeFlashSaleTest_[0-9]+_[0-9]+$/.test(dbName) || dbName === realDb) throw Error('Unsafe test database');
process.env.DB_NAME = dbName;
const { sql, config } = require('../db');
const { EFFECTIVE_PRICE, flashApply } = require('../lib/pricing');
const { roundAt } = require('../lib/flash-sale');
if (config.database !== dbName) throw Error('db.js không nhận DB tạm');
const quoted = '[' + dbName + ']', serverDir = path.join(__dirname, '..');
const MIGRATION = 'db/migrations/030_flash_sales.sql';

let pool, created = false, checks = 0;
function check(name, value) { assert.ok(value, name); checks++; console.log('PASS: ' + name); }
function same(name, actual, expected) { assert.deepEqual(actual, expected, name); checks++; console.log('PASS: ' + name); }
function adminSql(query) {
  execFileSync('sqlcmd', ['-E', '-S', config.server, '-d', 'master', '-No', '-b', '-Q', query], { stdio: 'pipe' });
}
function node(args) {
  return execFileSync(process.execPath, args, { cwd: serverDir, env: { ...process.env, DB_NAME: dbName },
    stdio: 'pipe', maxBuffer: 4 * 1024 * 1024 });
}
async function rows(text) { return (await pool.request().query(text)).recordset; }
async function rejects(name, text, numbers = [547]) {
  let error = null;
  try { await pool.request().query(text); } catch (e) { error = e; }
  check(name + ' (lỗi ' + (error ? error.number : 'không có') + ')', error && numbers.includes(error.number));
}
async function accepts(name, text) { await pool.request().query(text); check(name, true); }
async function insertId(text) { return (await rows(text.replace(') VALUES (', ') OUTPUT INSERTED.id VALUES (')))[0].id; }
const insertSql = (table, all) => `INSERT INTO dbo.${table} (${Object.keys(all).join(',')}) VALUES (${Object.values(all).join(',')});`;

const T0 = "CAST('2030-01-01T10:00:00.000' AS DATETIME2(3))";
const at = minutes => `DATEADD(MINUTE, ${minutes}, ${T0})`;
const atMs = ms => `DATEADD(MILLISECOND, ${ms}, ${T0})`;
const STOPPED = { stop_requested_by: '1', stop_requested_at: at(0), stopped_at: at(30) };
const saleSql = (cols = {}) => insertSql('flash_sales', { created_by: '1', ...STOPPED, ...cols });
const OPEN = { stop_requested_by: 'NULL', stop_requested_at: 'NULL', stopped_at: 'NULL' };

const CONSTRAINTS = ['CK_flash_sale_items_price', 'CK_flash_sale_versions_duration', 'CK_flash_sale_versions_minute',
  'CK_flash_sale_versions_name', 'CK_flash_sale_versions_updated', 'CK_flash_sale_versions_window', 'CK_flash_sales_stop',
  'FK_flash_sale_items_product', 'FK_flash_sale_items_version', 'FK_flash_sale_versions_sale',
  'FK_order_items_flash_sale'].sort();
async function constraintState() {
  return (await rows(`SELECT name, is_disabled, is_not_trusted FROM sys.check_constraints
      WHERE name LIKE 'CK[_]flash[_]sale%'
    UNION ALL
    SELECT name, is_disabled, is_not_trusted FROM sys.foreign_keys
      WHERE name LIKE 'FK[_]flash[_]sale%' OR name = 'FK_order_items_flash_sale';`))
    .map(c => [c.name, c.is_disabled, c.is_not_trusted]).sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));
}
const ALL_TRUSTED = CONSTRAINTS.map(n => [n, false, false]);
async function indexState() {
  return (await rows(`SELECT i.name, i.is_unique, i.is_primary_key, i.is_unique_constraint, i.has_filter,
      i.filter_definition, c.name AS col, ic.key_ordinal
    FROM sys.indexes i JOIN sys.index_columns ic ON ic.object_id = i.object_id AND ic.index_id = i.index_id
    JOIN sys.columns c ON c.object_id = ic.object_id AND c.column_id = ic.column_id
    WHERE i.object_id IN (OBJECT_ID('dbo.flash_sales'), OBJECT_ID('dbo.flash_sale_versions'), OBJECT_ID('dbo.flash_sale_items'))
      AND ic.key_ordinal > 0;`))
    .map(r => [r.name, r.key_ordinal, r.col, r.is_unique, r.is_primary_key, r.is_unique_constraint, r.has_filter,
      r.filter_definition])
    .sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : a[1] - b[1]));
}
const INDEXES = [
  ['IX_flash_sale_items_product', 1, 'product_id', false, false, false, false, null],
  ['PK_flash_sale_items', 1, 'version_id', true, true, false, false, null],
  ['PK_flash_sale_items', 2, 'product_id', true, true, false, false, null],
  ['PK_flash_sale_versions', 1, 'id', true, true, false, false, null],
  ['PK_flash_sales', 1, 'id', true, true, false, false, null],
  ['UQ_flash_sale_versions_no', 1, 'flash_sale_id', true, false, true, false, null],
  ['UQ_flash_sale_versions_no', 2, 'version_no', true, false, true, false, null],
  ['UX_flash_sales_one_open', 1, 'stop_requested_at', true, false, false, true, '([stop_requested_at] IS NULL)'],
];
async function tableCounts() {
  return (await rows(`SELECT (SELECT COUNT(*) FROM dbo.flash_sales) AS sales,
    (SELECT COUNT(*) FROM dbo.flash_sale_versions) AS versions,
    (SELECT COUNT(*) FROM dbo.flash_sale_items) AS items,
    (SELECT COUNT(*) FROM dbo.order_items WHERE flash_sale_id IS NOT NULL) AS lines;`))[0];
}
async function columnsOf(table) {
  return (await rows(`SELECT c.name, TYPE_NAME(c.system_type_id) AS type, c.max_length, c.precision, c.scale, c.is_nullable
    FROM sys.columns c WHERE c.object_id = OBJECT_ID('dbo.${table}') ORDER BY c.column_id;`))
    .map(c => [c.name, c.type, c.type === 'nvarchar' ? c.max_length / 2 : c.type === 'datetime2' ? c.scale : null, c.is_nullable]);
}

async function main() {
  try {
    adminSql('CREATE DATABASE ' + quoted + ';'); created = true;
    adminSql('ALTER AUTHORIZATION ON DATABASE::' + quoted + ' TO [' + String(config.user).replace(/]/g, ']]') + '];');
    console.log('Created disposable database:', dbName);
    node(['scripts/setup-db.js', '--fresh']);
    pool = await new sql.ConnectionPool({ ...config, database: dbName }).connect();
    same('pool trỏ vào DB tạm', (await rows('SELECT DB_NAME() AS n;'))[0].n, dbName);

    for (const t of ['flash_sales', 'flash_sale_versions', 'flash_sale_items']) {
      check('setup-db --fresh tạo dbo.' + t, (await rows(`SELECT OBJECT_ID('dbo.${t}','U') AS id;`))[0].id);
    }
    same('flash_sales: đúng 6 cột, kiểu + NULL', await columnsOf('flash_sales'), [
      ['id', 'int', null, false], ['created_by', 'int', null, false], ['created_at', 'datetime2', 3, false],
      ['stop_requested_by', 'int', null, true], ['stop_requested_at', 'datetime2', 3, true],
      ['stopped_at', 'datetime2', 3, true]]);
    same('flash_sale_versions: đúng 11 cột, kiểu + NULL', await columnsOf('flash_sale_versions'), [
      ['id', 'int', null, false], ['flash_sale_id', 'int', null, false], ['version_no', 'int', null, false],
      ['name', 'nvarchar', 120, false], ['duration_min', 'int', null, false], ['valid_from', 'datetime2', 3, false],
      ['valid_until', 'datetime2', 3, true], ['created_by', 'int', null, false], ['created_at', 'datetime2', 3, false],
      ['updated_by', 'int', null, true], ['updated_at', 'datetime2', 3, true]]);
    same('flash_sale_items: đúng 3 cột, kiểu + NULL', await columnsOf('flash_sale_items'), [
      ['version_id', 'int', null, false], ['product_id', 'int', null, false], ['flash_price', 'int', null, false]]);
    const col = (await rows(`SELECT TYPE_NAME(system_type_id) AS type, is_nullable FROM sys.columns
      WHERE object_id = OBJECT_ID('dbo.order_items') AND name = 'flash_sale_id';`))[0];
    same('order_items.flash_sale_id là INT NULL', col && [col.type, col.is_nullable], ['int', true]);
    same('7 CHECK + 4 FK tồn tại, bật và trusted', await constraintState(), ALL_TRUSTED);
    same('index: PK, UNIQUE (chương trình, số phiên bản), filtered UNIQUE, index product_id', await indexState(), INDEXES);
    same('FK đều ON DELETE NO ACTION',
      (await rows(`SELECT DISTINCT delete_referential_action_desc AS a FROM sys.foreign_keys
        WHERE name LIKE 'FK[_]flash[_]sale%' OR name = 'FK_order_items_flash_sale';`)).map(r => r.a), ['NO_ACTION']);

    same('chưa có chương trình mở: các ca CHECK dưới đây không đụng UX_flash_sales_one_open',
      (await rows('SELECT COUNT(*) AS c FROM dbo.flash_sales WHERE stop_requested_at IS NULL;'))[0].c, 0);
    await accepts('chương trình đã ngưng đủ 3 mốc', saleSql());
    await accepts('ngưng có hiệu lực ngay lúc bấm (stopped_at = stop_requested_at)', saleSql({ stopped_at: at(0) }));
    await accepts('chờ ngưng (stopped_at sau lúc bấm)', saleSql({ stopped_at: at(90) }));
    await rejects('stopped_at trước stop_requested_at bị chặn', saleSql({ stopped_at: atMs(-1) }));
    await rejects('thiếu người bấm ngưng bị chặn', saleSql({ stop_requested_by: 'NULL' }));
    await rejects('thiếu thời điểm bấm ngưng bị chặn', saleSql({ stop_requested_at: 'NULL' }));
    await rejects('thiếu thời điểm ngưng có hiệu lực bị chặn', saleSql({ stopped_at: 'NULL' }));
    await rejects('chỉ có người bấm ngưng bị chặn', saleSql({ ...OPEN, stop_requested_by: '1' }));
    await rejects('chỉ có stopped_at bị chặn', saleSql({ ...OPEN, stopped_at: at(0) }));
    await rejects('người tạo NULL bị chặn', saleSql({ created_by: 'NULL' }), [515]);
    await accepts('created_by / stop_requested_by không có FK: id user không tồn tại vẫn lưu được',
      saleSql({ created_by: '987654', stop_requested_by: '987654' }));
    const openId = await insertId(saleSql(OPEN));
    const first = (await rows(`SELECT * FROM dbo.flash_sales WHERE id = ${openId};`))[0];
    same('chương trình mới: created_at mặc định có giá trị, 3 mốc ngưng NULL',
      [!!first.created_at, first.stop_requested_by, first.stop_requested_at, first.stopped_at], [true, null, null, null]);
    await rejects('chương trình chưa bấm ngưng thứ hai bị chặn (UX_flash_sales_one_open)', saleSql(OPEN), [2601]);
    await rejects('bỏ mốc ngưng của chương trình đã ngưng khi đang có chương trình mở bị chặn',
      `UPDATE TOP (1) dbo.flash_sales SET stop_requested_by = NULL, stop_requested_at = NULL, stopped_at = NULL
        WHERE id <> ${openId};`, [2601]);
    await accepts('bấm ngưng chương trình đang mở', `UPDATE dbo.flash_sales SET stop_requested_by = 1,
      stop_requested_at = ${at(0)}, stopped_at = ${at(45)} WHERE id = ${openId};`);
    const openId2 = await insertId(saleSql(OPEN));
    check('sau khi chương trình cũ đã bấm ngưng: tạo được chương trình mở mới (luật chờ ngưng có hiệu lực do API giữ)',
      openId2 > openId);
    await rejects('vẫn chỉ 1 chương trình mở', saleSql(OPEN), [2601]);

    const versionSql = (cols = {}) => insertSql('flash_sale_versions', { flash_sale_id: openId, version_no: '1',
      name: "N'Black Friday'", duration_min: '30', valid_from: T0, created_by: '1', ...cols });
    const v1 = await insertId(versionSql());
    const v1row = (await rows(`SELECT * FROM dbo.flash_sale_versions WHERE id = ${v1};`))[0];
    same('phiên bản mới: valid_until NULL, created_at mặc định có giá trị, updated_by / updated_at NULL',
      [v1row.valid_until, !!v1row.created_at, v1row.updated_by, v1row.updated_at], [null, true, null, null]);
    await rejects('trùng (chương trình, số phiên bản) bị chặn', versionSql(), [2627]);
    await accepts('phiên bản 2 cùng chương trình', versionSql({ version_no: '2', valid_from: at(90) }));
    await accepts('số phiên bản 1 ở chương trình khác', versionSql({ flash_sale_id: openId2 }));
    let n = 10;
    const nextVersion = (cols = {}) => versionSql({ version_no: String(n++), ...cols });
    await rejects('chương trình không tồn tại bị chặn (FK)', nextVersion({ flash_sale_id: '999999' }));
    await rejects('tên rỗng bị chặn', nextVersion({ name: "N''" }));
    await rejects('tên toàn dấu cách bị chặn', nextVersion({ name: "N'   '" }));
    await rejects('tên NULL bị chặn', nextVersion({ name: 'NULL' }), [515]);
    await accepts('tên đúng 120 ký tự', nextVersion({ name: `N'${'Đ'.repeat(120)}'` }));
    await rejects('tên 121 ký tự bị chặn', nextVersion({ name: `N'${'Đ'.repeat(121)}'` }), [2628, 8152]);
    await rejects('thời lượng 14 phút bị chặn', nextVersion({ duration_min: '14' }));
    await accepts('thời lượng 15 phút', nextVersion({ duration_min: '15' }));
    await accepts('thời lượng 60 phút', nextVersion({ duration_min: '60' }));
    await rejects('thời lượng 61 phút bị chặn', nextVersion({ duration_min: '61' }));
    await rejects('thời lượng 0 bị chặn', nextVersion({ duration_min: '0' }));
    await rejects('thời lượng NULL bị chặn', nextVersion({ duration_min: 'NULL' }), [515]);
    same('mốc thử giữ đủ mili-giây (DATETIME2(3), không làm tròn)',
      (await rows(`SELECT DATEPART(MILLISECOND, ${atMs(1)}) AS ms, DATEPART(MILLISECOND, ${atMs(59999)}) AS ms2;`))[0],
      { ms: 1, ms2: 999 });
    await accepts('valid_from tròn phút', nextVersion({ valid_from: at(7) }));
    await rejects('valid_from lệch 1 ms bị chặn', nextVersion({ valid_from: atMs(1) }));
    await rejects('valid_from lệch 1 giây bị chặn', nextVersion({ valid_from: atMs(1000) }));
    await rejects('valid_from 59,999 giây bị chặn', nextVersion({ valid_from: atMs(59999) }));
    await rejects('valid_from NULL bị chặn', nextVersion({ valid_from: 'NULL' }), [515]);
    await accepts('valid_until NULL (phiên bản còn mở)', nextVersion({ valid_until: 'NULL' }));
    await accepts('valid_until = valid_from (bản chờ bị bỏ khi ngưng)', nextVersion({ valid_until: T0 }));
    await accepts('valid_until sau valid_from', nextVersion({ valid_until: at(90) }));
    await accepts('valid_until không bắt buộc tròn phút', nextVersion({ valid_until: atMs(1) }));
    await rejects('valid_until trước valid_from 1 ms bị chặn', nextVersion({ valid_until: atMs(-1) }));
    await rejects('người tạo phiên bản NULL bị chặn', nextVersion({ created_by: 'NULL' }), [515]);
    await accepts('created_by của phiên bản không có FK', nextVersion({ created_by: '987654' }));
    await accepts('phiên bản đã sửa tại chỗ: đủ updated_by + updated_at', nextVersion({ updated_by: '2', updated_at: at(5) }));
    await accepts('updated_by không có FK', nextVersion({ updated_by: '987654', updated_at: at(5) }));
    await rejects('updated_by thiếu updated_at bị chặn', nextVersion({ updated_by: '2' }));
    await rejects('updated_at thiếu updated_by bị chặn', nextVersion({ updated_at: at(5) }));
    await accepts('sửa tại chỗ: UPDATE ghi đủ người sửa + thời điểm',
      `UPDATE dbo.flash_sale_versions SET name = N'Black Friday 2', updated_by = 2, updated_at = ${at(5)} WHERE id = ${v1};`);
    await rejects('sửa tại chỗ: UPDATE xoá updated_at mà giữ updated_by bị chặn',
      `UPDATE dbo.flash_sale_versions SET updated_at = NULL WHERE id = ${v1};`);
    await rejects('số phiên bản NULL bị chặn', versionSql({ version_no: 'NULL' }), [515]);
    await rejects('không xoá được chương trình còn phiên bản (FK, không xoá cứng)',
      `DELETE FROM dbo.flash_sales WHERE id = ${openId};`);

    const [p1, p2] = await rows('SELECT TOP (2) id FROM dbo.products ORDER BY id;');
    const v2 = await insertId(versionSql({ version_no: '99', valid_from: at(180) }));
    check('có phiên bản thứ hai để thử (id khác phiên bản đầu)', v2 > v1);
    const itemSql = (extra = {}) => insertSql('flash_sale_items',
      { version_id: v1, product_id: p1.id, flash_price: 99000, ...extra });
    await accepts('thêm sản phẩm vào phiên bản', itemSql());
    await rejects('cùng sản phẩm 2 lần trong 1 phiên bản bị chặn', itemSql(), [2627]);
    await accepts('sản phẩm thứ hai cùng phiên bản', itemSql({ product_id: p2.id }));
    await rejects('giá flash 0 bị chặn', itemSql({ version_id: v2, flash_price: 0 }));
    await rejects('giá flash âm bị chặn', itemSql({ version_id: v2, flash_price: -1 }));
    await rejects('giá flash NULL bị chặn', itemSql({ version_id: v2, flash_price: 'NULL' }), [515]);
    await rejects('version_id NULL bị chặn', itemSql({ version_id: 'NULL' }), [515]);
    await rejects('product_id NULL bị chặn', itemSql({ version_id: v2, product_id: 'NULL' }), [515]);
    await accepts('giá flash 1 (dương nhỏ nhất) được nhận', itemSql({ version_id: v2, flash_price: 1 }));
    await accepts('cùng sản phẩm ở 2 phiên bản khác nhau được nhận', itemSql({ version_id: v2, product_id: p2.id }));
    await rejects('sản phẩm không tồn tại bị chặn (FK)', itemSql({ product_id: 999999 }));
    await rejects('phiên bản không tồn tại bị chặn (FK)', itemSql({ version_id: 999999 }));
    await rejects('không xoá được phiên bản còn sản phẩm (FK)', `DELETE FROM dbo.flash_sale_versions WHERE id = ${v1};`);

    const v = (await rows(`SELECT TOP (1) id, product_id FROM dbo.product_variants WHERE is_base = 1 ORDER BY id;`))[0];
    const uid = (await rows(`INSERT INTO dbo.users (firebase_uid) OUTPUT INSERTED.id VALUES ('flash-sale-sql-test');`))[0].id;
    const oid = (await rows(`INSERT INTO dbo.orders (user_id, status, total_amount) OUTPUT INSERTED.id
      VALUES (${uid}, 'pending', 198000);`))[0].id;
    const lineSql = flash => `INSERT INTO dbo.order_items (order_id, product_id, variant_id, product_name, unit_price,
      quantity, line_total, flash_sale_id) VALUES (${oid}, ${v.product_id}, ${v.id}, N'Áo thun', 99000, 2, 198000, ${flash});`;
    await accepts('dòng đơn giá thường: flash_sale_id NULL', lineSql('NULL'));
    await accepts('dòng đơn giá flash trỏ tới chương trình có thật', lineSql(openId));
    await rejects('dòng đơn trỏ tới chương trình không tồn tại bị chặn (FK)', lineSql(999999));
    const lone = (await rows(`SELECT TOP (1) s.id FROM dbo.flash_sales s
      WHERE NOT EXISTS (SELECT 1 FROM dbo.flash_sale_versions x WHERE x.flash_sale_id = s.id) ORDER BY s.id;`))[0].id;
    await accepts('dòng đơn trỏ tới chương trình không có phiên bản', lineSql(lone));
    await rejects('không xoá được chương trình đã có dòng đơn (FK)', `DELETE FROM dbo.flash_sales WHERE id = ${lone};`);

    const before = await tableCounts();
    const indexesBefore = await indexState();
    node(['db/run-sql.js', MIGRATION]);
    node(['db/run-sql.js', MIGRATION]);
    same('chạy lại 030 hai lần không lỗi, không đổi dữ liệu', await tableCounts(), before);
    same('sau khi chạy lại: 7 CHECK + 4 FK vẫn bật và trusted', await constraintState(), ALL_TRUSTED);
    same('sau khi chạy lại: index giữ nguyên', await indexState(), indexesBefore);
    await rejects('sau khi chạy lại: vẫn chỉ 1 chương trình mở', saleSql(OPEN), [2601]);

    await pool.close(); pool = null;
    node(['scripts/setup-db.js', '--fresh']);
    pool = await new sql.ConnectionPool({ ...config, database: dbName }).connect();
    same('setup-db --fresh dựng lại được khi bảng flash có dữ liệu, bảng mới rỗng',
      await tableCounts(), { sales: 0, versions: 0, items: 0, lines: 0 });
    same('sau --fresh: 7 CHECK + 4 FK vẫn đủ', await constraintState(), ALL_TRUSTED);
    same('sau --fresh: index đủ', await indexState(), INDEXES);
    await accepts('sau --fresh: tạo lại chương trình mở', saleSql(OPEN));
    await rejects('sau --fresh: chương trình mở thứ hai bị chặn', saleSql(OPEN), [2601]);
    await accepts('dọn: ngưng chương trình mở không có phiên bản',
      `UPDATE dbo.flash_sales SET stop_requested_by = 1, stop_requested_at = ${T0}, stopped_at = ${T0}
        WHERE stop_requested_at IS NULL;`);

    const cat = (await rows('SELECT TOP (1) id FROM dbo.categories ORDER BY id;'))[0].id;
    const newProduct = async (slug, price, sale) => (await rows(`INSERT INTO dbo.products (slug, name_vi, price, sale_price,
      category_id, stock) OUTPUT INSERTED.id VALUES ('${slug}', N'${slug}', ${price}, ${sale}, ${cat}, 10);`))[0].id;
    const pA = await newProduct('flash-price-a', 200000, 150000);
    const pB = await newProduct('flash-price-b', 300000, 'NULL');
    const pC = await newProduct('flash-price-c', 250000, 180000);
    const REGULAR = { [pA]: 150000, [pB]: 300000, [pC]: 180000 };
    const FL_COLS = `${EFFECTIVE_PRICE} AS price, fl.flash_price, fl.flash_sale_id, fl.flash_version_id, fl.flash_round_at,
      fl.flash_ends_at`;
    const flAt = async (pid, now) => (await pool.request().input('pid', sql.Int, pid).input('now', sql.DateTime2(3), now)
      .query(`SELECT ${FL_COLS} FROM dbo.products p ${flashApply('@now')} WHERE p.id = @pid;`)).recordset[0];
    const flNow = async pid => (await pool.request().input('pid', sql.Int, pid)
      .query(`SELECT ${FL_COLS} FROM dbo.products p ${flashApply()} WHERE p.id = @pid;`)).recordset[0];
    const msOrNull = d => (d === null || d === undefined ? null : d.getTime());
    const shape = r => ({ price: r.price, flash_price: r.flash_price, flash_sale_id: r.flash_sale_id,
      flash_version_id: r.flash_version_id, flash_round_at: msOrNull(r.flash_round_at), flash_ends_at: msOrNull(r.flash_ends_at) });
    const NO_FLASH = pid => ({ price: REGULAR[pid], flash_price: null, flash_sale_id: null, flash_version_id: null,
      flash_round_at: null, flash_ends_at: null });
    const loadVersions = async () => rows(`SELECT id, flash_sale_id, version_no, name, duration_min, valid_from, valid_until
      FROM dbo.flash_sale_versions ORDER BY id;`);
    const loadItems = async () => {
      const m = new Map();
      for (const r of await rows('SELECT version_id, product_id, flash_price FROM dbo.flash_sale_items;')) {
        m.set(r.version_id + ':' + r.product_id, r.flash_price);
      }
      return m;
    };
    const fromJs = (versions, items, pid, now) => {
      const r = roundAt(versions, now);
      const price = r.kind === 'program' ? items.get(r.versionId + ':' + pid) : undefined;
      if (price === undefined) return NO_FLASH(pid);
      return { price, flash_price: price, flash_sale_id: r.saleId, flash_version_id: r.versionId,
        flash_round_at: r.startsAt.getTime(), flash_ends_at: r.endsAt.getTime() };
    };
    const base = (await rows(`SELECT ${T0} AS t;`))[0].t.getTime();
    const tAt = (minutes, ms = 0) => new Date(base + minutes * 60000 + ms);
    let versions = [], items = new Map();
    const agree = async (label, now, pid, expected) => {
      const sqlRow = shape(await flAt(pid, now));
      const jsRow = fromJs(versions, items, pid, now);
      same(`giá ${label}: fl.* trên SQL thật khớp roundAt() tới ms`, sqlRow, jsRow);
      if (expected) same(`giá ${label}: đúng kỳ vọng`, sqlRow, expected);
    };

    for (const pid of [pA, pB, pC]) {
      same('giá: chưa có phiên bản nào, flashApply(@now) -> giá thường', shape(await flAt(pid, tAt(0))), NO_FLASH(pid));
      same('giá: chưa có phiên bản nào, flashApply() mặc định -> giá thường', shape(await flNow(pid)), NO_FLASH(pid));
    }

    const programA = await insertId(saleSql({ stop_requested_at: at(185), stopped_at: at(195) }));
    const vA1 = await insertId(versionSql({ flash_sale_id: programA, version_no: '1', duration_min: '30', valid_from: T0,
      valid_until: at(180) }));
    const vA2 = await insertId(versionSql({ flash_sale_id: programA, version_no: '2', duration_min: '15', valid_from: at(180),
      valid_until: at(195), name: "N'Black Friday 2'" }));
    await rows(`INSERT INTO dbo.flash_sale_items (version_id, product_id, flash_price) VALUES
      (${vA1}, ${pA}, 99000), (${vA1}, ${pB}, 199000), (${vA2}, ${pA}, 88000);`);
    versions = await loadVersions(); items = await loadItems();
    const P1 = (ra, re, price, vid = vA1) => ({ price, flash_price: price, flash_sale_id: programA, flash_version_id: vid,
      flash_round_at: tAt(ra).getTime(), flash_ends_at: tAt(re).getTime() });
    await agree('trước S (S − 1 ms)', tAt(0, -1), pA, NO_FLASH(pA));
    await agree('đúng S', tAt(0), pA, P1(0, 30, 99000));
    await agree('đúng S, sản phẩm không sale_price', tAt(0), pB, P1(0, 30, 199000));
    await agree('đúng S, sản phẩm không thuộc phiên bản', tAt(0), pC, NO_FLASH(pC));
    await agree('S + D − 1 ms', tAt(30, -1), pA, P1(0, 30, 99000));
    await agree('đúng S + D (khoảng nghỉ)', tAt(30), pA, NO_FLASH(pA));
    await agree('giữa khoảng nghỉ', tAt(60, 500), pB, NO_FLASH(pB));
    await agree('S + D + 60 phút − 1 ms (cuối khoảng nghỉ)', tAt(90, -1), pA, NO_FLASH(pA));
    await agree('đúng S + D + 60 phút (vòng 2)', tAt(90), pA, P1(90, 120, 99000));
    await agree('vòng 2, mốc lẻ mili-giây', tAt(119, 59999), pB, P1(90, 120, 199000));
    await agree('hết vòng 2', tAt(120), pA, NO_FLASH(pA));
    await agree('1 ms trước phiên bản 2 (khoảng nghỉ của bản 1)', tAt(180, -1), pA, NO_FLASH(pA));
    await agree('sau đổi D: đúng valid_from của phiên bản 2', tAt(180), pA, P1(180, 195, 88000, vA2));
    await agree('sau đổi D: sản phẩm chỉ có ở phiên bản 1 không còn giá flash', tAt(185), pB, NO_FLASH(pB));
    await agree('sau đổi D: D mới − 1 ms', tAt(195, -1), pA, P1(180, 195, 88000, vA2));
    await agree('sau ngưng có hiệu lực (đúng stopped_at)', tAt(195), pA, NO_FLASH(pA));
    await agree('sau ngưng: giờ lẽ ra là vòng kế tiếp của phiên bản 2', tAt(180 + 75), pA, NO_FLASH(pA));
    await agree('sau ngưng: rất lâu sau', tAt(180 + 75 * 1000), pA, NO_FLASH(pA));

    const T1 = 31 * 24 * 60;
    const programB = await insertId(saleSql(OPEN));
    const vB1 = await insertId(versionSql({ flash_sale_id: programB, version_no: '1', duration_min: '60', valid_from: at(T1),
      valid_until: at(T1 + 240) }));
    const vB2 = await insertId(versionSql({ flash_sale_id: programB, version_no: '2', duration_min: '20',
      valid_from: at(T1 + 240), name: "N'Tết'" }));
    await rows(`INSERT INTO dbo.flash_sale_items (version_id, product_id, flash_price) VALUES
      (${vB1}, ${pA}, 77000), (${vB2}, ${pB}, 155000);`);
    versions = await loadVersions(); items = await loadItems();
    const P2 = (ra, re, price, vid) => ({ price, flash_price: price, flash_sale_id: programB, flash_version_id: vid,
      flash_round_at: tAt(T1 + ra).getTime(), flash_ends_at: tAt(T1 + re).getTime() });
    await agree('chương trình B (D = 60) đúng S', tAt(T1), pA, P2(0, 60, 77000, vB1));
    await agree('phiên bản chờ chưa tới valid_from: sản phẩm của bản chờ chưa có giá flash', tAt(T1 + 150), pB, NO_FLASH(pB));
    await agree('phiên bản chờ chưa tới valid_from: bản hiện hành vẫn áp', tAt(T1 + 150), pA, P2(120, 180, 77000, vB1));
    await agree('phiên bản chờ: 1 ms trước valid_from', tAt(T1 + 240, -1), pB, NO_FLASH(pB));
    await agree('phiên bản 2 có hiệu lực', tAt(T1 + 240), pB, P2(240, 260, 155000, vB2));
    await agree('phiên bản 2: sản phẩm chỉ có ở bản 1', tAt(T1 + 240), pA, NO_FLASH(pA));
    const YEAR = 365 * 24 * 60;
    check('365 ngày chia hết chu kỳ 80 phút', YEAR % 80 === 0);
    await agree('giữa vòng sau 1 năm', tAt(T1 + 240 + YEAR + 10), pB, P2(240 + YEAR, 260 + YEAR, 155000, vB2));
    await agree('khoảng nghỉ sau 1 năm', tAt(T1 + 260 + YEAR), pB, NO_FLASH(pB));
    await agree('cuối vòng sau 1 năm − 1 ms', tAt(T1 + 260 + YEAR, -1), pB, P2(240 + YEAR, 260 + YEAR, 155000, vB2));
    await agree('giữa vòng sau 5 năm', tAt(T1 + 240 + 5 * YEAR + 19), pB, P2(240 + 5 * YEAR, 260 + 5 * YEAR, 155000, vB2));
    await agree('sản phẩm không thuộc chương trình nào', tAt(T1 + 240 + YEAR + 10), pC, NO_FLASH(pC));
    const seen = { flash: 0, regular: 0, versions: new Set() };
    for (let k = 0; k < 200; k++) {
      const now = new Date(tAt(T1 - 30).getTime() + k * 7 * 60000 + (k * 7919) % 60000);
      for (const pid of [pA, pB, pC]) {
        const sqlRow = shape(await flAt(pid, now));
        assert.deepEqual(sqlRow, fromJs(versions, items, pid, now), `quét mốc ${now.toISOString()} sp ${pid}`);
        if (sqlRow.flash_version_id === null) seen.regular++;
        else { seen.flash++; seen.versions.add(sqlRow.flash_version_id); }
      }
    }
    check('quét 200 mốc x 3 sản phẩm qua 2 phiên bản: SQL khớp roundAt() tới ms', true);
    check(`quét có cả mốc giá flash (${seen.flash}) lẫn giá thường (${seen.regular}), đủ 2 phiên bản`,
      seen.flash > 20 && seen.regular > 20 && seen.versions.size === 2);

    await accepts('ngưng chương trình B để dựng chương trình đang chạy thật',
      `UPDATE dbo.flash_sales SET stop_requested_by = 1, stop_requested_at = ${at(T1)}, stopped_at = ${at(T1)}
        WHERE id = ${programB};`);
    const programC = await insertId(saleSql(OPEN));
    const vC1 = await insertId(versionSql({ flash_sale_id: programC, version_no: '1', duration_min: '60',
      valid_from: "DATEADD(MINUTE, DATEDIFF(MINUTE, '19000101', SYSUTCDATETIME()) - 5, CAST('19000101' AS DATETIME2(3)))" }));
    await rows(`INSERT INTO dbo.flash_sale_items (version_id, product_id, flash_price) VALUES (${vC1}, ${pC}, 66000);`);
    versions = await loadVersions(); items = await loadItems();
    const live = shape(await flNow(pC));
    const sqlNowJs = (await rows('SELECT SYSUTCDATETIME() AS t;'))[0].t;
    same('flashApply() mặc định (SYSUTCDATETIME bọc CROSS APPLY): chương trình đang chạy thật', live,
      fromJs(versions, items, pC, sqlNowJs));
    check('flashApply() mặc định: đúng giá flash của vòng đang chạy', live.price === 66000 && live.flash_version_id === vC1);
    same('flashApply() mặc định: sản phẩm khác giữ giá thường', shape(await flNow(pA)), NO_FLASH(pA));

    console.log(`\nOK: ${checks} kiểm tra đều đạt trên SQL Server thật (${dbName}).`);
  } finally {
    if (pool) await pool.close();
    if (created) {
      try {
        adminSql(`ALTER DATABASE ${quoted} SET SINGLE_USER WITH ROLLBACK IMMEDIATE; DROP DATABASE ${quoted};`);
        console.log('Dropped disposable database:', dbName);
      } catch (e) { console.error('Không xoá được DB tạm, xoá tay:', dbName, e.message); }
    }
  }
}

main().catch(error => { console.error('FAIL:', error.message); process.exitCode = 1; });
