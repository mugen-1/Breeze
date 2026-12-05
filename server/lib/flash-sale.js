'use strict';

class FlashSaleError extends Error {
  constructor(status, code, message, field, items) {
    super(message);
    this.status = status; this.code = code;
    if (field) this.field = field;
    if (items) this.items = items;
  }
}
const bad = (code, message, field, items) => new FlashSaleError(400, code, message, field, items);

const NAME_MAX = 120;
const ITEMS_MIN = 1, ITEMS_MAX = 10;
const DURATION_MIN_MINUTES = 15, DURATION_MAX_MINUTES = 60;
const BREAK_MINUTES = 60;
const START_WINDOW_MS = 60 * 60 * 1000;
const NEXT_PROGRAM_WINDOW_MS = 60 * 60 * 1000;
const HOUR_MS = 60 * 60 * 1000;
const MINUTE_MS = 60 * 1000;
const VN_OFFSET_MS = 7 * 60 * 60 * 1000;
const MAX_INT = 2147483647;

const own = (obj, key) => (obj && Object.hasOwn(obj, key) ? obj[key] : undefined);
const has = v => v !== null && v !== undefined;

function msOf(value, label) {
  if (!(value instanceof Date) || Number.isNaN(value.getTime())) throw new TypeError(label + ' phải là Date hợp lệ');
  return value.getTime();
}

const VN_LOCAL_RE = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2}))?$/;
const ISO_RE = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2})(?:\.(\d{1,3}))?)?(Z|([+-])(\d{2}):(\d{2}))$/;

const daysInMonth = (y, m) => new Date(Date.UTC(y, m, 0)).getUTCDate();

function parseTime(raw, field) {
  const fail = () => bad('FLASH_SALE_INVALID_TIME', 'Thời gian không hợp lệ', field);
  if (typeof raw !== 'string') throw fail();
  let m = VN_LOCAL_RE.exec(raw), offsetMs, frac;
  if (m) {
    offsetMs = VN_OFFSET_MS;
    frac = undefined;
  } else {
    m = ISO_RE.exec(raw);
    if (!m) throw fail();
    frac = m[7];
    if (m[8] === 'Z') offsetMs = 0;
    else {
      const oh = Number(m[10]), om = Number(m[11]);
      if (om > 59 || oh > 14 || (oh === 14 && om > 0)) throw fail();
      offsetMs = (m[9] === '-' ? -1 : 1) * (oh * 60 + om) * 60 * 1000;
    }
  }
  const y = Number(m[1]), mo = Number(m[2]), d = Number(m[3]);
  const h = Number(m[4]), mi = Number(m[5]), s = m[6] === undefined ? 0 : Number(m[6]);
  if (y < 2000 || y > 9999 || mo < 1 || mo > 12 || d < 1 || d > daysInMonth(y, mo)) throw fail();
  if (h > 23 || mi > 59 || s > 59) throw fail();
  const ms = frac === undefined ? 0 : Number(frac.padEnd(3, '0'));
  return new Date(Date.UTC(y, mo - 1, d, h, mi, s, ms) - offsetMs);
}

const pad = (n, w = 2) => String(n).padStart(w, '0');
function utcToVnInput(date) {
  const v = new Date(msOf(date, 'date') + VN_OFFSET_MS);
  return `${pad(v.getUTCFullYear(), 4)}-${pad(v.getUTCMonth() + 1)}-${pad(v.getUTCDate())}` +
    `T${pad(v.getUTCHours())}:${pad(v.getUTCMinutes())}`;
}

function parseName(raw) {
  if (typeof raw !== 'string') throw bad('FLASH_SALE_INVALID_NAME', 'Tên chương trình phải là chuỗi', 'name');
  const name = raw.normalize('NFC').trim();
  if (name.length === 0) throw bad('FLASH_SALE_INVALID_NAME', 'Tên chương trình không được để trống', 'name');
  if (name.length > NAME_MAX) throw bad('FLASH_SALE_INVALID_NAME', `Tên chương trình tối đa ${NAME_MAX} ký tự`, 'name');
  return name;
}

const isIdNumber = v => typeof v === 'number' && Number.isInteger(v) && v >= 0 && v <= MAX_INT;
const isPrice = v => typeof v === 'number' && Number.isInteger(v) && v > 0 && v <= MAX_INT;

function parseItems(raw) {
  if (!Array.isArray(raw) || raw.length < ITEMS_MIN || raw.length > ITEMS_MAX) {
    throw bad('FLASH_SALE_INVALID_ITEMS', `Chương trình Flash Sale phải có từ ${ITEMS_MIN} đến ${ITEMS_MAX} sản phẩm`, 'items');
  }
  const seen = new Set(), items = [], errors = [];
  raw.forEach((row, index) => {
    const pid = own(row, 'product_id'), price = own(row, 'flash_price');
    if (!isIdNumber(pid)) {
      errors.push({ index, product_id: null, code: 'FLASH_ITEM_INVALID_PRODUCT_ID' });
      return;
    }
    const productId = pid + 0;
    if (seen.has(productId)) {
      errors.push({ index, product_id: productId, code: 'FLASH_ITEM_DUPLICATE_PRODUCT' });
      return;
    }
    seen.add(productId);
    if (!isPrice(price)) {
      errors.push({ index, product_id: productId, code: 'FLASH_ITEM_INVALID_PRICE' });
      return;
    }
    items.push({ product_id: productId, flash_price: price });
  });
  if (errors.length) throw bad('FLASH_SALE_INVALID_ITEMS', 'Danh sách sản phẩm có dòng không hợp lệ', 'items', errors);
  return items;
}

function parseStart(raw, nowMs) {
  const startsAt = parseTime(raw, 'starts_at');
  const s = startsAt.getTime();
  if (s % MINUTE_MS !== 0) {
    throw bad('FLASH_SALE_START_NOT_WHOLE_MINUTE', 'Giờ bắt đầu phải tròn phút', 'starts_at');
  }
  if (s <= nowMs) throw bad('FLASH_SALE_START_NOT_FUTURE', 'Giờ bắt đầu phải sau thời điểm hiện tại', 'starts_at');
  if (s > nowMs + START_WINDOW_MS) {
    throw bad('FLASH_SALE_START_TOO_FAR', 'Giờ bắt đầu chỉ được trong vòng 60 phút tới', 'starts_at');
  }
  return startsAt;
}

function parseDuration(raw) {
  if (typeof raw !== 'number' || !Number.isInteger(raw) || raw < DURATION_MIN_MINUTES || raw > DURATION_MAX_MINUTES) {
    throw bad('FLASH_SALE_INVALID_DURATION',
      `Thời lượng phải là số phút nguyên từ ${DURATION_MIN_MINUTES} đến ${DURATION_MAX_MINUTES}`, 'duration_min');
  }
  return raw;
}

const bodyOf = body => (body !== null && typeof body === 'object' ? body : {});

function parseCreate(body, now) {
  const nowMs = msOf(now, 'now');
  const b = bodyOf(body);
  const name = parseName(own(b, 'name'));
  const startsAt = parseStart(own(b, 'starts_at'), nowMs);
  const durationMin = parseDuration(own(b, 'duration_min'));
  const items = parseItems(own(b, 'items'));
  return { name, startsAt, durationMin, items };
}

function parseUpdate(body, now, options) {
  const nowMs = msOf(now, 'now');
  const startLocked = own(options, 'startLocked');
  if (typeof startLocked !== 'boolean') throw new TypeError('options.startLocked phải là boolean');
  const b = bodyOf(body);
  const name = parseName(own(b, 'name'));
  const rawStart = own(b, 'starts_at');
  let startsAt = null;
  if (rawStart !== undefined) {
    if (startLocked) {
      throw bad('FLASH_SALE_START_LOCKED', 'Chương trình đã chạy lần đầu, không đổi được giờ bắt đầu', 'starts_at');
    }
    startsAt = parseStart(rawStart, nowMs);
  }
  const durationMin = parseDuration(own(b, 'duration_min'));
  const items = parseItems(own(b, 'items'));
  return { name, startsAt, durationMin, items };
}

function checkProducts(items, productsById) {
  const lookup = id => (productsById instanceof Map ? productsById.get(id) : own(productsById, String(id)));
  const errors = [];
  items.forEach((item, index) => {
    const p = lookup(item.product_id);
    let code = null;
    if (!p) code = 'FLASH_PRODUCT_NOT_FOUND';
    else if (!p.is_active) code = 'FLASH_PRODUCT_INACTIVE';
    else if (p.sale_price === null || p.sale_price === undefined) code = 'FLASH_PRODUCT_NOT_ON_SALE';
    else if (!(item.flash_price < p.price)) code = 'FLASH_PRICE_NOT_BELOW_PRICE';
    if (code) errors.push({ index, product_id: item.product_id, code });
  });
  if (errors.length) throw bad('FLASH_SALE_INVALID_ITEMS', 'Một số sản phẩm không đủ điều kiện lên Flash Sale', 'items', errors);
}

function versionOf(v) {
  if (!v || typeof v !== 'object') throw new TypeError('phiên bản phải là object');
  const d = v.duration_min;
  if (!Number.isInteger(d) || d < DURATION_MIN_MINUTES || d > DURATION_MAX_MINUTES) {
    throw new TypeError('duration_min của phiên bản không hợp lệ');
  }
  const from = msOf(v.valid_from, 'valid_from');
  const until = has(v.valid_until) ? msOf(v.valid_until, 'valid_until') : null;
  return { row: v, from, until, cycleSec: (d + BREAK_MINUTES) * 60, durationMs: d * MINUTE_MS,
    empty: until !== null && until <= from };
}
function versionsOf(versions) {
  if (!Array.isArray(versions)) throw new TypeError('versions phải là mảng');
  return versions.map(versionOf);
}

function cycleStartAt(v, nowMs) {
  const elapsedSec = Math.floor((nowMs - v.from) / 1000);
  const k = Math.floor(elapsedSec / v.cycleSec);
  return v.from + k * v.cycleSec * 1000;
}

function effectiveVersion(vs, nowMs) {
  let best = null;
  for (const v of vs) {
    if (v.empty || v.from > nowMs || (v.until !== null && nowMs >= v.until)) continue;
    if (!best || v.from > best.from || (v.from === best.from && v.row.id > best.row.id)) best = v;
  }
  return best;
}

function nextStartOf(vs, nowMs) {
  let best = null;
  for (const v of vs) {
    if (v.empty) continue;
    const t = v.from > nowMs ? v.from : cycleStartAt(v, nowMs) + v.cycleSec * 1000;
    if (v.until !== null && t >= v.until) continue;
    if (!best || t < best.t) best = { t, v };
  }
  return best;
}

function nextProgramStart(versions, now) {
  const found = nextStartOf(versionsOf(versions), msOf(now, 'now'));
  return found ? new Date(found.t) : null;
}

function nextProgram(versions, now) {
  const nowMs = msOf(now, 'now');
  const found = nextStartOf(versionsOf(versions), nowMs);
  if (!found || found.t - nowMs > NEXT_PROGRAM_WINDOW_MS) return null;
  return { saleId: found.v.row.flash_sale_id, versionId: found.v.row.id, name: found.v.row.name,
    startsAt: new Date(found.t) };
}

function nextRoundStarts(versions, now, n) {
  if (!Number.isInteger(n) || n < 0) throw new TypeError('n phải là số nguyên không âm');
  const vs = versionsOf(versions);
  let t = msOf(now, 'now');
  const out = [];
  while (out.length < n) {
    const found = nextStartOf(vs, t);
    if (!found) break;
    out.push(new Date(found.t));
    t = found.t;
  }
  return out;
}

function roundAt(versions, now) {
  const nowMs = msOf(now, 'now');
  const vs = versionsOf(versions);
  const v = effectiveVersion(vs, nowMs);
  if (v) {
    const start = cycleStartAt(v, nowMs);
    const programEnd = start + v.durationMs;
    if (nowMs < programEnd) {
      return { kind: 'program', saleId: v.row.flash_sale_id, versionId: v.row.id,
        startsAt: new Date(start), endsAt: new Date(programEnd) };
    }
    const breakEnd = start + v.cycleSec * 1000;
    return { kind: 'default', saleId: null, versionId: null, startsAt: new Date(programEnd),
      endsAt: new Date(v.until !== null ? Math.min(breakEnd, v.until) : breakEnd) };
  }
  const hourStart = Math.floor(nowMs / HOUR_MS) * HOUR_MS;
  let startsAt = hourStart;
  for (const w of vs) {
    if (!w.empty && w.until !== null && w.until <= nowMs && w.until > startsAt) startsAt = w.until;
  }
  const next = nextStartOf(vs, nowMs);
  const endsAt = next ? Math.min(hourStart + HOUR_MS, next.t) : hourStart + HOUR_MS;
  return { kind: 'default', saleId: null, versionId: null, startsAt: new Date(startsAt), endsAt: new Date(endsAt) };
}

function stopEffectiveAt(versions, now) {
  const r = roundAt(versions, now);
  return r.kind === 'program' ? r.endsAt : new Date(msOf(now, 'now'));
}

function editPlan(versions, now) {
  const nowMs = msOf(now, 'now');
  const vs = versionsOf(versions);
  if (vs.length === 0) throw new TypeError('versions không được rỗng');
  const byNo = (a, b) => a.row.version_no - b.row.version_no;
  const sorted = vs.slice().sort(byNo);
  const first = sorted[0], latest = sorted[sorted.length - 1];
  if (latest.from > nowMs) {
    return { mode: 'in_place', versionId: latest.row.id, versionNo: latest.row.version_no,
      effectiveFrom: new Date(latest.from), startLocked: latest !== first };
  }
  return { mode: 'new_version', closeVersionId: latest.row.id, versionNo: latest.row.version_no + 1,
    effectiveFrom: new Date(cycleStartAt(latest, nowMs) + latest.cycleSec * 1000), startLocked: true };
}

function statusOf(program, versions, now) {
  const nowMs = msOf(now, 'now');
  if (!program || typeof program !== 'object') throw new TypeError('program phải là object');
  if (has(program.stopped_at)) {
    return msOf(program.stopped_at, 'stopped_at') <= nowMs ? 'stopped' : 'stopping';
  }
  if (has(program.stop_requested_at)) throw new TypeError('stop_requested_at có mà stopped_at không có');
  const vs = versionsOf(versions);
  if (vs.length === 0) throw new TypeError('versions không được rỗng');
  const first = vs.reduce((a, b) => (b.row.version_no < a.row.version_no ? b : a));
  return first.from > nowMs ? 'scheduled' : 'active';
}

const LIST_STATUSES = Object.freeze(['scheduled', 'active', 'stopping', 'stopped', 'all']);
const DEFAULT_LIMIT = 20, MAX_LIMIT = 50;
const positiveInt = s => (typeof s === 'string' && /^[1-9]\d*$/.test(s) && Number(s) <= MAX_INT ? Number(s) : null);
const invalidInput = (message, field) => bad('FLASH_SALE_INVALID_INPUT', message, field);

function parseId(raw) {
  const id = positiveInt(raw);
  if (id === null) throw invalidInput('Mã chương trình Flash Sale không hợp lệ', 'id');
  return id;
}

function parseListQuery(query) {
  const q = query || {};
  const read = name => {
    const v = own(q, name);
    if (v === undefined || v === '') return null;
    if (typeof v !== 'string') throw invalidInput(name + ' không hợp lệ', name);
    return v;
  };
  const pageRaw = read('page'), limitRaw = read('limit'), statusRaw = read('status'), qRaw = read('q');
  const page = pageRaw === null ? 1 : positiveInt(pageRaw);
  if (page === null) throw invalidInput('page không hợp lệ', 'page');
  const limit = limitRaw === null ? DEFAULT_LIMIT : positiveInt(limitRaw);
  if (limit === null || limit > MAX_LIMIT) throw invalidInput(`limit phải từ 1 đến ${MAX_LIMIT}`, 'limit');
  const status = statusRaw === null ? 'all' : statusRaw;
  if (!LIST_STATUSES.includes(status)) {
    throw invalidInput('status phải là scheduled, active, stopping, stopped hoặc all', 'status');
  }
  const text = qRaw === null ? '' : qRaw.trim();
  if (text.length > NAME_MAX) throw invalidInput(`Từ khoá tối đa ${NAME_MAX} ký tự`, 'q');
  return { page, limit, status, q: text || null };
}

module.exports = {
  FlashSaleError, NAME_MAX, ITEMS_MIN, ITEMS_MAX, DURATION_MIN_MINUTES, DURATION_MAX_MINUTES, BREAK_MINUTES,
  START_WINDOW_MS, NEXT_PROGRAM_WINDOW_MS, VN_OFFSET_MS, LIST_STATUSES, DEFAULT_LIMIT, MAX_LIMIT,
  parseTime, utcToVnInput, parseCreate, parseUpdate, checkProducts, parseListQuery, parseId,
  roundAt, nextProgramStart, nextProgram, nextRoundStarts, stopEffectiveAt, editPlan, statusOf,
};
