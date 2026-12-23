'use strict';

const { getPool, sql } = require('../db');

const SEGMENTS = Object.freeze(['walkin', 'occasional', 'loyal']);
const MIN_ORDERS = Object.freeze({ walkin: 0, occasional: 3, loyal: 8 });
const DESCENDING = Object.freeze([...SEGMENTS].reverse());

function isSegment(value) {
  return typeof value === 'string' && SEGMENTS.includes(value);
}

function segmentOf(count) {
  if (!Number.isInteger(count) || count < 0) {
    throw new TypeError('Số đơn hoàn tất phải là số nguyên không âm');
  }
  return DESCENDING.find(segment => count >= MIN_ORDERS[segment]);
}

function segmentCase(expr) {
  if (typeof expr !== 'string' || !expr.trim()) {
    throw new TypeError('Biểu thức số đơn phải là chuỗi SQL không rỗng');
  }
  const branches = DESCENDING.slice(0, -1)
    .map(segment => `WHEN (${expr}) >= ${MIN_ORDERS[segment]} THEN '${segment}'`)
    .join(' ');
  return `CASE ${branches} ELSE '${SEGMENTS[0]}' END`;
}

async function requestOf(source) {
  const p = source || (await getPool());
  return typeof p.request === 'function' ? p.request() : new sql.Request(p);
}

async function completedOrders(source, userId) {
  const request = await requestOf(source);
  const r = await request
    .input('uid', sql.Int, userId)
    .query("SELECT COUNT(*) AS c FROM dbo.orders WHERE user_id = @uid AND status = 'completed';");
  return Number(r.recordset[0] && r.recordset[0].c) || 0;
}

async function segmentOfCustomer(source, userId) {
  return segmentOf(await completedOrders(source, userId));
}

module.exports = {
  SEGMENTS,
  isSegment,
  segmentOf,
  segmentCase,
  completedOrders,
  segmentOfCustomer,
};
