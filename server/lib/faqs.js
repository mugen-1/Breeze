'use strict';

const { escapeLike } = require('./suppliers');

const FAQ_GROUPS = Object.freeze(['returns', 'shipping', 'orders', 'shopping', 'account']);
const FIELDS = Object.freeze(['group_code', 'question_vi', 'question_en', 'answer_vi', 'answer_en', 'display_order']);
const COLUMNS = Object.freeze(['id', ...FIELDS, 'created_at', 'updated_at']);
const PUBLIC_COLUMNS = Object.freeze(['id', 'group_code', 'question_vi', 'question_en', 'answer_vi', 'answer_en']);
const QUESTION_MAX = 300, ANSWER_MAX = 2000, ORDER_MAX = 9999;
const FAQ_ORDER_SQL = `CASE f.group_code ${FAQ_GROUPS.map((g, i) => `WHEN '${g}' THEN ${i + 1}`).join(' ')} END, f.display_order, f.id`;

class FaqError extends Error {
  constructor(status, code, message, field) {
    super(message);
    this.status = status; this.code = code;
    if (field) this.field = field;
  }
}
const invalid = (message, field) => new FaqError(400, 'FAQ_INVALID_INPUT', message, field);
const isMissing = raw => raw === undefined || raw === null;

function parseGroup(raw, field) {
  if (typeof raw !== 'string' || !FAQ_GROUPS.includes(raw)) {
    throw invalid(`Nhóm câu hỏi phải là ${FAQ_GROUPS.slice(0, -1).join(', ')} hoặc ${FAQ_GROUPS[FAQ_GROUPS.length - 1]}`, field);
  }
  return raw;
}

function parseText(raw, field, { label, max, required, singleLine }) {
  if (!isMissing(raw) && typeof raw !== 'string') throw invalid(`${label} phải là chuỗi`, field);
  const s = isMissing(raw) ? '' : raw.replace(/\r\n?/g, '\n').trim();
  if (!s) {
    if (required) throw invalid(`${label} không được để trống`, field);
    return null;
  }
  if (singleLine && s.includes('\n')) throw invalid(`${label} không được có xuống dòng`, field);
  if (s.length > max) throw invalid(`${label} tối đa ${max} ký tự`, field);
  return s;
}

function parseOrder(raw) {
  if (isMissing(raw)) throw invalid('Thứ tự hiển thị không được để trống', 'display_order');
  if (typeof raw !== 'number' || !Number.isInteger(raw) || raw < 0 || raw > ORDER_MAX) {
    throw invalid(`Thứ tự hiển thị phải là số nguyên từ 0 đến ${ORDER_MAX}`, 'display_order');
  }
  return raw;
}

function parseFaqInput(body) {
  const b = isMissing(body) ? {} : body;
  if (typeof b !== 'object' || Array.isArray(b)) throw invalid('Dữ liệu gửi lên không hợp lệ');
  return {
    group_code: parseGroup(b.group_code, 'group_code'),
    question_vi: parseText(b.question_vi, 'question_vi', { label: 'Câu hỏi tiếng Việt', max: QUESTION_MAX, required: true, singleLine: true }),
    question_en: parseText(b.question_en, 'question_en', { label: 'Câu hỏi tiếng Anh', max: QUESTION_MAX, singleLine: true }),
    answer_vi: parseText(b.answer_vi, 'answer_vi', { label: 'Câu trả lời tiếng Việt', max: ANSWER_MAX, required: true }),
    answer_en: parseText(b.answer_en, 'answer_en', { label: 'Câu trả lời tiếng Anh', max: ANSWER_MAX }),
    display_order: parseOrder(b.display_order),
  };
}

const isSameFaq = (row, values) => FIELDS.every(f => row[f] === values[f]);

const MAX_INT = 2147483647;
const positiveInt = s => (typeof s === 'string' && /^[1-9]\d*$/.test(s) && Number(s) <= MAX_INT ? Number(s) : null);
function parseId(raw) {
  const id = positiveInt(raw);
  if (id === null) throw invalid('Mã câu hỏi không hợp lệ', 'id');
  return id;
}

const DEFAULT_LIMIT = 20, MAX_LIMIT = 50, MAX_Q = 100;
function parseListQuery(query) {
  const q = query || {};
  const read = name => {
    const v = q[name];
    if (v === undefined || v === '') return null;
    if (typeof v !== 'string') throw invalid(name + ' không hợp lệ', name);
    return v;
  };
  const pageRaw = read('page'), limitRaw = read('limit'), groupRaw = read('group'), qRaw = read('q');
  const page = pageRaw === null ? 1 : positiveInt(pageRaw);
  if (page === null) throw invalid('page không hợp lệ', 'page');
  const limit = limitRaw === null ? DEFAULT_LIMIT : positiveInt(limitRaw);
  if (limit === null || limit > MAX_LIMIT) throw invalid(`limit phải từ 1 đến ${MAX_LIMIT}`, 'limit');
  const group = groupRaw === null ? null : parseGroup(groupRaw, 'group');
  const text = qRaw === null ? '' : qRaw.trim();
  if (text.length > MAX_Q) throw invalid(`Từ khoá tối đa ${MAX_Q} ký tự`, 'q');
  return { page, limit, group, q: text || null };
}

const searchPattern = q => (q ? '%' + escapeLike(q) + '%' : null);

const iso = v => (v == null ? null : new Date(v).toISOString());
function toPublicFaq(row) {
  return {
    id: row.id,
    group_code: row.group_code,
    question_vi: row.question_vi,
    question_en: row.question_en,
    answer_vi: row.answer_vi,
    answer_en: row.answer_en,
  };
}
function toFaqDto(row) {
  return { ...toPublicFaq(row), display_order: row.display_order, created_at: iso(row.created_at), updated_at: iso(row.updated_at) };
}

module.exports = {
  FaqError, FAQ_GROUPS, FIELDS, COLUMNS, PUBLIC_COLUMNS, FAQ_ORDER_SQL, QUESTION_MAX, ANSWER_MAX, ORDER_MAX,
  DEFAULT_LIMIT, MAX_LIMIT, MAX_Q,
  parseFaqInput, isSameFaq, parseId, parseListQuery, searchPattern, toPublicFaq, toFaqDto,
};
