'use strict';

const { normalizeCode, isValidCodeFormat } = require('./vouchers');
const { SEGMENTS } = require('./customer-segments');

class VoucherAdminError extends Error {
  constructor(status, code, message, field, reason) {
    super(message);
    this.status = status; this.code = code;
    if (field) this.field = field;
    if (reason) this.reason = reason;
  }
}
const invalid = (message, field) => new VoucherAdminError(400, 'VOUCHER_INVALID_INPUT', message, field);

const FIELDS = Object.freeze(['code', 'label', 'percent_off', 'max_discount', 'min_subtotal', 'audience',
  'min_items', 'max_items', 'usage_limit', 'per_customer_limit']);
const EDITABLE_FIELDS = Object.freeze(FIELDS.filter(f => f !== 'code'));
const AUDIENCES = Object.freeze(['all', 'new', 'returning', ...SEGMENTS]);
const LABEL_MAX = 120;

const LABELS = Object.freeze({ code: 'Mã giảm giá', label: 'Mô tả', percent_off: '% giảm', max_discount: 'Mức giảm tối đa',
  min_subtotal: 'Giá trị đơn tối thiểu', audience: 'Đối tượng áp dụng', min_items: 'Số sản phẩm tối thiểu',
  max_items: 'Số sản phẩm tối đa', usage_limit: 'Tổng lượt dùng', per_customer_limit: 'Lượt dùng mỗi khách' });

const INT_RULES = Object.freeze({
  percent_off: { min: 1, max: 50, nullable: false },
  max_discount: { min: 1, max: 100000000, nullable: true },
  min_subtotal: { min: 0, max: 1000000000, nullable: false, fallback: 0 },
  min_items: { min: 1, max: 999, nullable: true },
  max_items: { min: 1, max: 999, nullable: true },
  usage_limit: { min: 1, max: 1000000, nullable: true },
  per_customer_limit: { min: 1, max: 1000000, nullable: true },
});

const isMissing = raw => raw === undefined || raw === null;

function parseCode(raw) {
  if (isMissing(raw)) throw invalid('Mã giảm giá không được để trống', 'code');
  if (typeof raw !== 'string') throw invalid('Mã giảm giá phải là chuỗi', 'code');
  const code = /^[A-Za-z0-9\s]*$/.test(raw) ? normalizeCode(raw) : '';
  if (!isValidCodeFormat(code)) throw invalid('Mã giảm giá gồm 3–30 ký tự chữ in hoa hoặc số', 'code');
  return code;
}

function parseLabel(raw) {
  if (isMissing(raw)) throw invalid('Mô tả không được để trống', 'label');
  if (typeof raw !== 'string') throw invalid('Mô tả phải là chuỗi', 'label');
  const s = raw.trim();
  if (!s) throw invalid('Mô tả không được để trống', 'label');
  if (s.length > LABEL_MAX) throw invalid(`Mô tả tối đa ${LABEL_MAX} ký tự`, 'label');
  return s;
}

function parseAudience(raw, create) {
  if (isMissing(raw)) {
    if (create) return 'all';
    throw invalid('Đối tượng áp dụng không được để trống', 'audience');
  }
  if (typeof raw !== 'string' || !AUDIENCES.includes(raw)) {
    throw invalid(`Đối tượng áp dụng phải là ${AUDIENCES.slice(0, -1).join(', ')} hoặc ${AUDIENCES[AUDIENCES.length - 1]}`, 'audience');
  }
  return raw;
}

function parseIntField(name, raw, create) {
  const rule = INT_RULES[name];
  if (isMissing(raw)) {
    if (rule.nullable) return null;
    if (create && rule.fallback !== undefined) return rule.fallback;
    throw invalid(`${LABELS[name]} không được để trống`, name);
  }
  if (typeof raw !== 'number' || !Number.isInteger(raw) || raw < rule.min || raw > rule.max) {
    throw invalid(`${LABELS[name]} phải là số nguyên từ ${rule.min} đến ${rule.max}`, name);
  }
  return raw;
}

function parseField(name, raw, create) {
  if (name === 'code') return parseCode(raw);
  if (name === 'label') return parseLabel(raw);
  if (name === 'audience') return parseAudience(raw, create);
  return parseIntField(name, raw, create);
}

function checkItemsRange(minItems, maxItems) {
  if (minItems != null && maxItems != null && minItems > maxItems) {
    throw invalid('Số sản phẩm tối thiểu không được lớn hơn số sản phẩm tối đa', 'max_items');
  }
}

function bodyOf(body) {
  if (body === undefined || body === null) return {};
  if (typeof body !== 'object' || Array.isArray(body)) throw invalid('Dữ liệu gửi lên không hợp lệ');
  return body;
}

function parseVoucherCreate(body) {
  const b = bodyOf(body);
  const values = {};
  for (const f of FIELDS) values[f] = parseField(f, b[f], true);
  checkItemsRange(values.min_items, values.max_items);
  return { values };
}

function hasUpdateFields(body) {
  const b = bodyOf(body);
  return FIELDS.some(f => Object.hasOwn(b, f));
}

function parseVoucherUpdate(body, current) {
  const b = bodyOf(body);
  if (Object.hasOwn(b, 'code')) {
    const code = parseCode(b.code);
    if (code !== current.code) {
      throw new VoucherAdminError(400, 'VOUCHER_CODE_IMMUTABLE', 'Mã giảm giá không sửa được sau khi tạo', 'code');
    }
  }
  const sent = EDITABLE_FIELDS.filter(f => Object.hasOwn(b, f));
  if (!sent.length) throw invalid('Không có trường hợp lệ nào để cập nhật');
  const updates = {};
  for (const f of sent) updates[f] = parseField(f, b[f], false);
  const merged = f => (Object.hasOwn(updates, f) ? updates[f] : (current[f] == null ? null : Number(current[f])));
  checkItemsRange(merged('min_items'), merged('max_items'));
  return { updates };
}

function parseStatusInput(body) {
  const b = bodyOf(body);
  if (typeof b.is_active !== 'boolean') throw invalid('is_active phải là true hoặc false', 'is_active');
  return b.is_active;
}

const MAX_INT = 2147483647;
const positiveInt = s => (typeof s === 'string' && /^[1-9]\d*$/.test(s) && Number(s) <= MAX_INT ? Number(s) : null);
function parseId(raw) {
  const id = positiveInt(raw);
  if (id === null) throw invalid('Mã giảm giá không hợp lệ', 'id');
  return id;
}

const LIST_STATUSES = Object.freeze(['active', 'inactive', 'all']);
const DEFAULT_LIMIT = 20, MAX_LIMIT = 50, MAX_Q = 100;
function parseListQuery(query) {
  const q = query || {};
  const read = name => {
    const v = q[name];
    if (v === undefined || v === '') return null;
    if (typeof v !== 'string') throw invalid(name + ' không hợp lệ', name);
    return v;
  };
  const pageRaw = read('page'), limitRaw = read('limit'), statusRaw = read('status'), qRaw = read('q');
  const page = pageRaw === null ? 1 : positiveInt(pageRaw);
  if (page === null) throw invalid('page không hợp lệ', 'page');
  const limit = limitRaw === null ? DEFAULT_LIMIT : positiveInt(limitRaw);
  if (limit === null || limit > MAX_LIMIT) throw invalid(`limit phải từ 1 đến ${MAX_LIMIT}`, 'limit');
  const status = statusRaw === null ? 'all' : statusRaw;
  if (!LIST_STATUSES.includes(status)) throw invalid('status phải là active, inactive hoặc all', 'status');
  const text = qRaw === null ? '' : qRaw.trim();
  if (text.length > MAX_Q) throw invalid(`Từ khoá tối đa ${MAX_Q} ký tự`, 'q');
  return { page, limit, status, q: text || null };
}

const escapeLike = s => s.replace(/[%_[]/g, ch => '[' + ch + ']');
function searchPatterns(q) {
  if (!q) return null;
  return { text: '%' + escapeLike(q) + '%', code: '%' + escapeLike(normalizeCode(q)) + '%' };
}

const COLUMNS = Object.freeze(['id', ...FIELDS, 'is_default', 'is_active', 'created_by', 'created_at', 'updated_at']);
const iso = v => (v == null ? null : new Date(v).toISOString());
const numOrNull = v => (v == null ? null : Number(v));
function toVoucherDto(row, { detail = false } = {}) {
  const out = {
    id: row.id,
    code: row.code,
    label: row.label,
    percent_off: Number(row.percent_off),
    max_discount: numOrNull(row.max_discount),
    min_subtotal: Number(row.min_subtotal),
    audience: row.audience,
    min_items: numOrNull(row.min_items),
    max_items: numOrNull(row.max_items),
    usage_limit: numOrNull(row.usage_limit),
    per_customer_limit: numOrNull(row.per_customer_limit),
    is_default: !!row.is_default,
    is_active: !!row.is_active,
    created_by: numOrNull(row.created_by),
    created_at: iso(row.created_at),
    updated_at: iso(row.updated_at),
    used_count: Number(row.used_count) || 0,
    created_by_name: row.created_by_name == null ? null : row.created_by_name,
  };
  if (detail) out.used_in_orders = Number(row.used_in_orders) || 0;
  return out;
}

module.exports = {
  VoucherAdminError, FIELDS, EDITABLE_FIELDS, AUDIENCES, COLUMNS, LIST_STATUSES,
  DEFAULT_LIMIT, MAX_LIMIT, MAX_Q,
  parseVoucherCreate, parseVoucherUpdate, hasUpdateFields, parseStatusInput, parseId, parseListQuery,
  escapeLike, searchPatterns, toVoucherDto,
};
