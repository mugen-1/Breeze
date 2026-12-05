const VOID = ['img', 'br', 'input', 'meta', 'link', 'hr', 'source'];
const ENT = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', times: '×', minus: '−' };

function decode(s) {
  return String(s).replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, k) => {
    if (k[0] === '#') return String.fromCodePoint(k[1].toLowerCase() === 'x' ? parseInt(k.slice(2), 16) : parseInt(k.slice(1), 10));
    return Object.prototype.hasOwnProperty.call(ENT, k) ? ENT[k] : m;
  });
}
function escText(s) { return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;'); }
function escAttr(s) { return escText(s).replace(/"/g, '&quot;'); }

function splitTop(sel, sep) {
  const out = [];
  let depth = 0, quote = null, cur = '';
  for (const ch of sel) {
    if (quote) { cur += ch; if (ch === quote) quote = null; continue; }
    if (ch === '"' || ch === "'") { quote = ch; cur += ch; continue; }
    if (ch === '[' || ch === '(') depth++;
    if (ch === ']' || ch === ')') depth--;
    if (depth === 0 && sep.test(ch)) { if (cur.trim()) out.push(cur.trim()); cur = ''; continue; }
    cur += ch;
  }
  if (cur.trim()) out.push(cur.trim());
  return out;
}
function parseCompound(src) {
  const c = { tag: null, id: null, classes: [], attrs: [], nots: [], checked: false };
  let s = src, m;
  while (s.length) {
    if ((m = s.match(/^\*/))) { s = s.slice(1); continue; }
    if ((m = s.match(/^[a-z][a-z0-9-]*/i))) { c.tag = m[0].toUpperCase(); s = s.slice(m[0].length); continue; }
    if ((m = s.match(/^#([\w-]+)/))) { c.id = m[1]; s = s.slice(m[0].length); continue; }
    if ((m = s.match(/^\.([\w-]+)/))) { c.classes.push(m[1]); s = s.slice(m[0].length); continue; }
    if ((m = s.match(/^\[([\w-]+)(?:=(?:"([^"]*)"|'([^']*)'|([^\]]*)))?\]/))) {
      const v = m[2] !== undefined ? m[2] : m[3] !== undefined ? m[3] : m[4];
      c.attrs.push({ name: m[1], value: v });
      s = s.slice(m[0].length);
      continue;
    }
    if ((m = s.match(/^:not\(([^)]*)\)/))) { c.nots.push(parseCompound(m[1].trim())); s = s.slice(m[0].length); continue; }
    if ((m = s.match(/^:checked/))) { c.checked = true; s = s.slice(m[0].length); continue; }
    throw new Error('selector chua ho tro: ' + src);
  }
  return c;
}
function parseComplex(sel) {
  const parts = [];
  const tokens = splitTop(sel.replace(/\s*>\s*/g, ' > '), /\s/);
  let comb = ' ';
  tokens.forEach((t) => {
    if (t === '>') { comb = '>'; return; }
    parts.push({ comb, c: parseCompound(t) });
    comb = ' ';
  });
  return parts;
}
function matchCompound(n, c) {
  if (!n || n.nodeType !== 1) return false;
  if (c.tag && n.tagName !== c.tag) return false;
  if (c.id && n.getAttribute('id') !== c.id) return false;
  if (!c.classes.every((k) => n.classList.contains(k))) return false;
  if (!c.attrs.every((a) => (a.value === undefined ? n.hasAttribute(a.name) : n.getAttribute(a.name) === a.value))) return false;
  if (c.nots.some((x) => matchCompound(n, x))) return false;
  if (c.checked && !n.checked) return false;
  return true;
}
function matchParts(n, parts, i) {
  if (!matchCompound(n, parts[i].c)) return false;
  if (i === 0) return true;
  if (parts[i].comb === '>') return matchParts(n.parentNode, parts, i - 1);
  for (let a = n.parentNode; a; a = a.parentNode) if (matchParts(a, parts, i - 1)) return true;
  return false;
}
function matches(n, sel) {
  return splitTop(sel, /,/).some((g) => { const p = parseComplex(g); return matchParts(n, p, p.length - 1); });
}

class TNode {
  constructor(tag, attrs) {
    this.nodeType = tag === '#text' ? 3 : 1;
    this.tagName = tag === '#text' ? '#text' : tag.toUpperCase();
    this._attrs = Object.assign({}, attrs || {});
    this.hidden = Object.prototype.hasOwnProperty.call(this._attrs, 'hidden');
    this.disabled = Object.prototype.hasOwnProperty.call(this._attrs, 'disabled');
    this.checked = Object.prototype.hasOwnProperty.call(this._attrs, 'checked');
    this.value = this._attrs.value || '';
    this.style = {};
    this.children = [];
    this.parentNode = null;
    this._text = '';
    this._l = {};
    const self = this;
    this.classList = {
      _get() { return (self._attrs.class || '').split(/\s+/).filter(Boolean); },
      contains(c) { return this._get().includes(c); },
      add(c) { const s = this._get(); if (!s.includes(c)) s.push(c); self._attrs.class = s.join(' '); },
      remove(c) { self._attrs.class = this._get().filter((x) => x !== c).join(' '); },
      toggle(c, on) { const want = on === undefined ? !this.contains(c) : !!on; if (want) this.add(c); else this.remove(c); return want; },
    };
  }
  get id() { return this._attrs.id || ''; }
  set id(v) { this._attrs.id = String(v); }
  get className() { return this._attrs.class || ''; }
  set className(v) { this._attrs.class = String(v); }
  get src() { return this._attrs.src || ''; }
  set src(v) { this._attrs.src = String(v); }
  get parentElement() { return this.parentNode; }
  get firstElementChild() { return this.children.find((c) => c.nodeType === 1) || null; }
  get dataset() {
    const out = {};
    Object.keys(this._attrs).forEach((k) => {
      if (k.indexOf('data-') === 0) out[k.slice(5).replace(/-([a-z])/g, (m, x) => x.toUpperCase())] = this._attrs[k];
    });
    return out;
  }
  get textContent() { return this.nodeType === 3 ? this._text : this.children.map((c) => c.textContent).join(''); }
  set textContent(v) {
    this.children = [];
    if (this.nodeType === 3) { this._text = String(v); return; }
    const s = v == null ? '' : String(v);
    if (s !== '') { const t = new TNode('#text'); t._text = s; this.appendChild(t); }
  }
  get innerHTML() { return this.children.map(serialize).join(''); }
  set innerHTML(html) {
    this.children = [];
    parseInto(this, String(html == null ? '' : html));
  }
  get outerHTML() { return serialize(this); }
  setAttribute(k, v) { this._attrs[k] = String(v); }
  getAttribute(k) { return Object.prototype.hasOwnProperty.call(this._attrs, k) ? this._attrs[k] : null; }
  hasAttribute(k) { return Object.prototype.hasOwnProperty.call(this._attrs, k); }
  removeAttribute(k) { delete this._attrs[k]; }
  appendChild(c) {
    if (c.parentNode) c.parentNode.removeChild(c);
    c.parentNode = this;
    this.children.push(c);
    return c;
  }
  insertBefore(c, ref) {
    if (c.parentNode) c.parentNode.removeChild(c);
    c.parentNode = this;
    const i = this.children.indexOf(ref);
    if (i < 0) this.children.push(c); else this.children.splice(i, 0, c);
    return c;
  }
  removeChild(c) { this.children = this.children.filter((x) => x !== c); c.parentNode = null; return c; }
  remove() { if (this.parentNode) this.parentNode.removeChild(this); }
  replaceChildren(...list) { this.children = []; list.forEach((c) => this.appendChild(c)); }
  contains(n) { for (let a = n; a; a = a.parentNode) if (a === this) return true; return false; }
  matches(sel) { return matches(this, sel); }
  closest(sel) { for (let a = this; a && a.nodeType === 1; a = a.parentNode) if (matches(a, sel)) return a; return null; }
  querySelectorAll(sel) {
    const out = [];
    (function walk(n) { n.children.forEach((c) => { if (c.nodeType === 1) { if (matches(c, sel)) out.push(c); walk(c); } }); })(this);
    return out;
  }
  querySelector(sel) { return this.querySelectorAll(sel)[0] || null; }
  cloneNode(deep) {
    const n = new TNode(this.nodeType === 3 ? '#text' : this.tagName.toLowerCase(), this._attrs);
    n.hidden = this.hidden; n._text = this._text;
    if (deep) this.children.forEach((c) => n.appendChild(c.cloneNode(true)));
    return n;
  }
  addEventListener(ev, fn) { (this._l[ev] = this._l[ev] || []).push(fn); }
  removeEventListener(ev, fn) { this._l[ev] = (this._l[ev] || []).filter((f) => f !== fn); }
  dispatchEvent(e) { (this._l[e.type] || []).slice().forEach((f) => f.call(this, e)); return true; }
  fire(ev, extra) {
    const e = Object.assign({ type: ev, target: this, preventDefault() {}, stopPropagation() {} }, extra || {});
    (this._l[ev] || []).slice().forEach((f) => f.call(this, e));
  }
  focus() { this._focused = true; }
  blur() { this._focused = false; }
  click() { if (!this.disabled) { this.fire('click'); if (typeof this.onclick === 'function') this.onclick.call(this, { target: this }); } }
}

function serialize(n) {
  if (n.nodeType === 3) return escText(n._text);
  const tag = n.tagName.toLowerCase();
  const attrs = Object.keys(n._attrs).map((k) => ' ' + k + '="' + escAttr(n._attrs[k]) + '"').join('');
  if (VOID.includes(tag)) return '<' + tag + attrs + '>';
  return '<' + tag + attrs + '>' + n.children.map(serialize).join('') + '</' + tag + '>';
}

function parseInto(root, html) {
  const stack = [root];
  const re = /<!--[\s\S]*?-->|<\/([a-z][a-z0-9-]*)\s*>|<([a-z][a-z0-9-]*)((?:\s+[^\s"'>\/=]+(?:\s*=\s*(?:"[^"]*"|'[^']*'|[^\s"'>]+))?)*)\s*\/?>|([^<]+)/gi;
  let m;
  while ((m = re.exec(html)) !== null) {
    const top = stack[stack.length - 1];
    if (m[1]) {
      const name = m[1].toUpperCase();
      for (let i = stack.length - 1; i > 0; i--) if (stack[i].tagName === name) { stack.length = i; break; }
      continue;
    }
    if (m[2]) {
      const attrs = {};
      (m[3] || '').replace(/([^\s"'>\/=]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+)))?/g, (a, k, v1, v2, v3) => {
        const v = v1 !== undefined ? v1 : v2 !== undefined ? v2 : v3;
        attrs[k.toLowerCase()] = v === undefined ? '' : decode(v);
      });
      const n = new TNode(m[2].toLowerCase(), attrs);
      top.appendChild(n);
      if (!VOID.includes(m[2].toLowerCase()) && !/\/>$/.test(m[0])) stack.push(n);
      continue;
    }
    if (m[4] !== undefined) {
      const t = new TNode('#text');
      t._text = decode(m[4]);
      top.appendChild(t);
    }
  }
  return root;
}

function makeTreeDoc(html, opts) {
  opts = opts || {};
  const root = new TNode('html');
  const head = new TNode('head');
  const body = new TNode('body', opts.bodyAttrs || {});
  root.appendChild(head);
  root.appendChild(body);
  if (html) body.innerHTML = html;
  const detached = {};
  const listeners = {};
  const doc = {
    documentElement: root, head, body, title: '', readyState: opts.readyState || 'loading',
    createElement: (t) => new TNode(String(t).toLowerCase()),
    getElementById(id) {
      const found = root.querySelector('#' + id);
      if (found) return found;
      if (!opts.autoCreate) return null;
      return detached[id] || (detached[id] = new TNode('div', { id }));
    },
    querySelector: (s) => root.querySelector(s),
    querySelectorAll: (s) => root.querySelectorAll(s),
    addEventListener(ev, fn) { (listeners[ev] = listeners[ev] || []).push(fn); },
    removeEventListener(ev, fn) { listeners[ev] = (listeners[ev] || []).filter((f) => f !== fn); },
    dispatchEvent(e) { (listeners[e.type] || []).slice().forEach((f) => f(e)); return true; },
    fire(ev, extra) {
      const e = Object.assign({ type: ev, preventDefault() {}, stopPropagation() {} }, extra || {});
      (listeners[ev] || []).slice().forEach((f) => f(e));
    },
    _l: listeners,
  };
  return doc;
}

module.exports = { TNode, makeTreeDoc, parseInto, matches };
