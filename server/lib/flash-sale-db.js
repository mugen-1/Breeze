'use strict';
const { sql } = require('../db');

const SCHEDULE_LOCK = 'breeze_flash_sale_schedule';
const LOCK_TIMEOUT_MS = 5000;

async function lockSchedule(tx) {
  const r = await new sql.Request(tx).input('resource', sql.NVarChar(255), SCHEDULE_LOCK)
    .input('timeout', sql.Int, LOCK_TIMEOUT_MS)
    .query(`DECLARE @result INT;
      EXEC @result = sp_getapplock @Resource = @resource, @LockMode = 'Exclusive', @LockOwner = 'Transaction',
        @LockTimeout = @timeout;
      SELECT @result AS result;`);
  return r.recordset[0].result >= 0;
}

async function sqlNow(tx) {
  return (await new sql.Request(tx).query('SELECT SYSUTCDATETIME() AS now;')).recordset[0].now;
}

async function flashPriceConflict(tx, productId, newPrice, now) {
  const r = await new sql.Request(tx).input('pid', sql.Int, productId).input('price', sql.Int, newPrice)
    .input('now', sql.DateTime2(3), now)
    .query(`SELECT TOP (1) v.flash_sale_id, v.name, fi.flash_price
      FROM dbo.flash_sale_items fi
      JOIN dbo.flash_sale_versions v ON v.id = fi.version_id
      JOIN dbo.flash_sales fs ON fs.id = v.flash_sale_id
      WHERE fi.product_id = @pid AND fi.flash_price >= @price
        AND (v.valid_until IS NULL OR v.valid_until > @now)
        AND (v.valid_until IS NULL OR v.valid_until > v.valid_from)
        AND (fs.stopped_at IS NULL OR fs.stopped_at > @now)
      ORDER BY v.valid_from, v.id;`);
  return r.recordset[0] || null;
}

module.exports = { SCHEDULE_LOCK, LOCK_TIMEOUT_MS, lockSchedule, sqlNow, flashPriceConflict };
