'use strict';
require('dotenv').config({ path: require('node:path').join(__dirname, '..', '.env'), quiet: true });
const assert = require('node:assert/strict');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { sql, config } = require('../db');
const promoConfig = require('../config/chat-promo');
const { currentProgramName, currentPromo } = require('../lib/chat-promo');
const serverDir = path.join(__dirname, '..');
const dbName = 'BreezeChatPromoTest_' + process.pid + '_' + Date.now();
if (!/^BreezeChatPromoTest_[0-9]+_[0-9]+$/.test(dbName) || dbName === config.database || /^breezeshopdb$/i.test(dbName)) throw Error('Unsafe test database');
const quoted = '[' + dbName + ']';
let pool, created = false, checks = 0;

function adminSql(query) {
  execFileSync('sqlcmd', ['-E', '-S', config.server, '-d', 'master', '-No', '-b', '-Q', query], { stdio: 'pipe' });
}
function same(label, actual, expected) {
  assert.deepEqual(actual, expected, label); checks++; console.log('PASS: ' + label);
}
function fresh() {
  execFileSync(process.execPath, ['scripts/setup-db.js', '--fresh'], {
    cwd: serverDir, env: { ...process.env, DB_NAME: dbName }, stdio: 'pipe', maxBuffer: 2 * 1024 * 1024,
  });
}
async function counts() {
  return (await pool.request().query(`SELECT (SELECT COUNT(*) FROM dbo.flash_sales) AS sales,
    (SELECT COUNT(*) FROM dbo.flash_sale_versions) AS versions;`)).recordset[0];
}
async function program({ createdSec = -60, stop = null, versions }) {
  const sale = (await pool.request().input('created', sql.Int, createdSec)
    .input('requested', sql.Int, stop ? stop.requestedSec : null).input('stopped', sql.Int, stop ? stop.stoppedSec : null)
    .query(`DECLARE @now DATETIME2(3) = SYSUTCDATETIME();
      INSERT INTO dbo.flash_sales(created_by,created_at,stop_requested_by,stop_requested_at,stopped_at)
      OUTPUT INSERTED.id VALUES(1,DATEADD(second,@created,@now),
        CASE WHEN @requested IS NULL THEN NULL ELSE 1 END,
        CASE WHEN @requested IS NULL THEN NULL ELSE DATEADD(second,@requested,@now) END,
        CASE WHEN @stopped IS NULL THEN NULL ELSE DATEADD(second,@stopped,@now) END);`)).recordset[0].id;
  for (const [index, v] of versions.entries()) {
    await pool.request().input('sid', sql.Int, sale).input('no', sql.Int, index + 1).input('name', sql.NVarChar(120), v.name)
      .input('from', sql.Int, v.fromMin).input('until', sql.Int, v.untilMin === undefined ? null : v.untilMin)
      .query(`DECLARE @minute DATETIME2(3) = CAST(DATEADD(minute,DATEDIFF(minute,0,SYSUTCDATETIME()),0) AS DATETIME2(3));
        INSERT INTO dbo.flash_sale_versions(flash_sale_id,version_no,name,duration_min,valid_from,valid_until,created_by)
        VALUES(@sid,@no,@name,20,DATEADD(minute,@from,@minute),
          CASE WHEN @until IS NULL THEN NULL ELSE DATEADD(minute,@until,@minute) END,1);`);
  }
  return sale;
}
async function cleanup() {
  await pool.request().query('DELETE FROM dbo.flash_sale_versions; DELETE FROM dbo.flash_sales;');
}
async function scenario(label, setup, expected) {
  try {
    await setup();
    same(label, await currentProgramName(pool), expected);
  } finally {
    await cleanup();
  }
  same(label + ' -> fixture removed', await counts(), { sales: 0, versions: 0 });
}

async function main() {
  try {
    adminSql('CREATE DATABASE ' + quoted + ';'); created = true;
    adminSql('ALTER AUTHORIZATION ON DATABASE::' + quoted + ' TO [' + String(config.user).replace(/]/g, ']]') + '];');
    console.log('Created disposable database:', dbName);
    fresh();
    pool = await new sql.ConnectionPool({ ...config, database: dbName }).connect();
    same('connected to the disposable database', (await pool.request().query('SELECT DB_NAME() AS db;')).recordset[0].db, dbName);
    same('migration chain seeds no flash sale', await counts(), { sales: 0, versions: 0 });

    same('no program -> null', await currentProgramName(pool), null);
    same('route default override is empty', promoConfig.PROMO_NAME_OVERRIDE, '');
    same('no program -> route shows Flash Sale', await currentPromo(pool),
      { name: 'Flash Sale', text: 'hiện tại chúng tôi đang có chương trình Flash Sale.' });

    await scenario('scheduled program before its first start is not counted',
      () => program({ versions: [{ name: 'Hẹn giờ', fromMin: 10 }] }), null);
    await scenario('started program that is not stopped is counted',
      () => program({ versions: [{ name: 'Đang chạy', fromMin: -10 }] }), 'Đang chạy');
    await scenario('started program stopping at a future round end is still counted',
      () => program({ stop: { requestedSec: -60, stoppedSec: 1200 }, versions: [{ name: 'Ngưng từ vòng sau', fromMin: -30, untilMin: 20 }] }),
      'Ngưng từ vòng sau');
    await scenario('program whose stopped_at has passed is not counted',
      () => program({ stop: { requestedSec: -1800, stoppedSec: -300 }, versions: [{ name: 'Đã ngưng', fromMin: -60, untilMin: -5 }] }), null);
    await scenario('two started programs -> newest created_at wins, not the higher id', async () => {
      await program({ createdSec: -60, versions: [{ name: 'Tạo mới nhất', fromMin: -5 }] });
      await program({ createdSec: -7200, stop: { requestedSec: -120, stoppedSec: 900 }, versions: [{ name: 'Tạo trước', fromMin: -90, untilMin: 15 }] });
    }, 'Tạo mới nhất');
    await scenario('two started programs -> newest created_at wins when it also has the higher id', async () => {
      await program({ createdSec: -7200, stop: { requestedSec: -120, stoppedSec: 900 }, versions: [{ name: 'Tạo trước', fromMin: -90, untilMin: 15 }] });
      await program({ createdSec: -60, versions: [{ name: 'Tạo mới nhất', fromMin: -5 }] });
    }, 'Tạo mới nhất');
    await scenario('renamed program with version 2 starting later -> version 2 name immediately',
      () => program({ versions: [{ name: 'Tên cũ', fromMin: -30, untilMin: 30 }, { name: 'Tên mới', fromMin: 30 }] }), 'Tên mới');
    await scenario('program stopped while still scheduled is not counted',
      () => program({ stop: { requestedSec: -1, stoppedSec: -1 }, versions: [{ name: 'Ngưng khi hẹn giờ', fromMin: 10, untilMin: 10 }] }), null);
    await scenario('program stopped while scheduled stays excluded after its planned start has passed',
      () => program({ stop: { requestedSec: -1200, stoppedSec: -1200 }, versions: [{ name: 'Ngưng trước giờ chạy', fromMin: -10, untilMin: -10 }] }), null);
    await scenario('scheduled program does not hide an older started program', async () => {
      await program({ createdSec: -7200, stop: { requestedSec: -120, stoppedSec: 900 }, versions: [{ name: 'Đang chạy cũ', fromMin: -90, untilMin: 15 }] });
      await program({ createdSec: -60, versions: [{ name: 'Hẹn giờ mới', fromMin: 10 }] });
    }, 'Đang chạy cũ');

    console.log('Chat promo SQL verification:', checks, 'checks passed. Configured store unchanged.');
  } finally {
    if (pool) await pool.close();
    if (created) {
      adminSql('ALTER DATABASE ' + quoted + ' SET SINGLE_USER WITH ROLLBACK IMMEDIATE; DROP DATABASE ' + quoted + ';');
      console.log('Removed disposable database:', dbName);
    }
  }
}
main().catch(err => {
  console.error(err.stack || err.message);
  if (err.stdout) console.error(err.stdout.toString().split('\n').slice(-12).join('\n'));
  if (err.stderr) console.error(err.stderr.toString().split('\n').slice(-12).join('\n'));
  process.exitCode = 1;
});
