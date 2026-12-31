'use strict';

const router = require('express').Router();
const { getPool } = require('../db');
const { PUBLIC_COLUMNS, FAQ_ORDER_SQL, toPublicFaq } = require('../lib/faqs');

const LIST_SQL = `SELECT ${PUBLIC_COLUMNS.map(c => 'f.' + c).join(', ')} FROM dbo.faqs f ORDER BY ${FAQ_ORDER_SQL};`;

router.get('/', async (req, res) => {
  res.set('Cache-Control', 'no-store');
  try {
    const { recordset } = await (await getPool()).request().query(LIST_SQL);
    res.json({ status: 'ok', faqs: recordset.map(toPublicFaq) });
  } catch (err) {
    console.error('[faqs] list error:', err.message);
    res.status(500).json({ status: 'error', message: 'Không tải được câu hỏi thường gặp' });
  }
});

module.exports = router;
