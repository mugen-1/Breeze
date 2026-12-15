'use strict';
const config = require('../config/chat-promo');
const MAX_OVERRIDE_LENGTH = 120;
const PROGRAM_SQL = `DECLARE @now DATETIME2(3) = SYSUTCDATETIME();
SELECT TOP (1) lv.name
FROM dbo.flash_sales fs
CROSS APPLY (SELECT valid_from FROM dbo.flash_sale_versions WHERE flash_sale_id = fs.id AND version_no = 1) v1
CROSS APPLY (SELECT TOP (1) name FROM dbo.flash_sale_versions WHERE flash_sale_id = fs.id ORDER BY version_no DESC) lv
WHERE v1.valid_from <= @now AND (fs.stopped_at IS NULL OR fs.stopped_at > @now)
ORDER BY fs.created_at DESC, fs.id DESC;`;
let warned = false;
function validOverride(override) {
  if (typeof override !== 'string') return null;
  const value = override.normalize('NFC').trim();
  if (!value) return null;
  if (value.length > MAX_OVERRIDE_LENGTH || /[\x00-\x1f\x7f]/.test(value)) {
    if (!warned) {
      warned = true;
      console.warn('[chat-promo] PROMO_NAME_OVERRIDE dài hơn ' + MAX_OVERRIDE_LENGTH + ' ký tự hoặc có ký tự điều khiển: bỏ qua');
    }
    return null;
  }
  return value;
}
function pickPromoName(override, programName, fallback) {
  const name = validOverride(override);
  if (name) return { name, source: 'override' };
  if (typeof programName === 'string' && programName.trim()) return { name: programName.trim(), source: 'program' };
  return { name: fallback, source: 'fallback' };
}
function promoText(name) {
  return `hiện tại chúng tôi đang có chương trình ${name}.`;
}
async function currentProgramName(pool) {
  const row = (await pool.request().query(PROGRAM_SQL)).recordset[0];
  return row ? row.name : null;
}
async function currentPromo(pool) {
  const override = config.PROMO_NAME_OVERRIDE;
  const programName = validOverride(override) ? null
    : await currentProgramName(typeof pool === 'function' ? await pool() : pool);
  const { name } = pickPromoName(override, programName, config.PROMO_FALLBACK_NAME);
  return { name, text: promoText(name) };
}
module.exports = { pickPromoName, promoText, currentProgramName, currentPromo };
