// Shared helpers: API calls, syntax highlighting, mongosh-style formatting,
// document tables, toasts and the document drawer.

export async function api(path, body) {
  const res = await fetch(`/api/${path}`, body === undefined ? {} : {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body),
  });
  const data = await res.json().catch(() => ({ error: `HTTP ${res.status}` }));
  if (!res.ok || data.error) throw new Error(data.error || `HTTP ${res.status}`);
  return data;
}

export const esc = (s) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

export function el(html) {
  const t = document.createElement('template');
  t.innerHTML = html.trim();
  return t.content.firstElementChild;
}

// ---------- Syntax highlighting (shell / JS-ish) ----------
const TOKEN_RE = /(\/\/[^\n]*)|('(?:[^'\\\n]|\\.)*'|"(?:[^"\\\n]|\\.)*")|\b(ObjectId|ISODate|Decimal128|NumberDecimal|NumberInt|NumberLong|Long|Timestamp|UUID|Binary|new Date)\b|(\$\$?[A-Za-z][\w]*)|\b(true|false|null|undefined)\b|(-?\b\d+(?:\.\d+)?(?:e[+-]?\d+)?\b)|\b(db)\b|([A-Za-z_][\w]*)(?=\s*:)/g;

export function highlight(code) {
  let out = '';
  let last = 0;
  String(code).replace(TOKEN_RE, (m, com, str, fn, op, kw, num, dbw, key, idx) => {
    out += esc(code.slice(last, idx));
    let cls;
    if (com) cls = 'com';
    else if (str) cls = /^['"]\$/.test(str) ? 'op' : 'str';
    else if (fn) cls = 'fn';
    else if (op) cls = 'op';
    else if (kw) cls = 'kw';
    else if (num) cls = 'num';
    else if (dbw) cls = 'kw';
    else cls = 'key';
    out += `<span class="tok-${cls}">${esc(m)}</span>`;
    last = idx + m.length;
    return m;
  });
  return out + esc(code.slice(last));
}

const SQL_RE = /\b(SELECT|FROM|JOIN|ON|WHERE|INSERT|INTO|VALUES|UPDATE|SET|DELETE|AND|OR|IN|LIKE|ORDER|BY|DESC|ASC|LIMIT|OFFSET|GROUP|HAVING|AVG|COUNT|SUM|AS|IS|NOT|NULL|DISTINCT|ALTER|TABLE|ADD|COLUMN|CREATE|INDEX|UNIQUE|LEFT|CASE|WHEN|THEN|ELSE|END|BETWEEN)\b|('(?:[^'\\]|\\.)*')|(\b\d+(?:\.\d+)?\b)|(--[^\n]*)/g;
export function highlightSql(code) {
  let out = '';
  let last = 0;
  String(code).replace(SQL_RE, (m, kw, str, num, com, idx) => {
    out += esc(code.slice(last, idx));
    const cls = kw ? 'kw' : str ? 'str' : num ? 'num' : 'com';
    out += `<span class="tok-${cls}">${esc(m)}</span>`;
    last = idx + m.length;
    return m;
  });
  return out + esc(code.slice(last));
}

// ---------- mongosh-style formatting of relaxed Extended JSON ----------
const IDENT = /^[A-Za-z_$][\w$]*$/;
const q = (s) => `'${String(s).replace(/\\/g, '\\\\').replace(/'/g, "\\'").replace(/\n/g, '\\n')}'`;

function special(v) {
  if (v === null) return 'null';
  if (typeof v !== 'object') return typeof v === 'string' ? q(v) : String(v);
  if (Array.isArray(v)) return null;
  const k = Object.keys(v);
  if (k.length === 1) {
    if (k[0] === '$oid') return `ObjectId('${v.$oid}')`;
    if (k[0] === '$date') return `ISODate('${typeof v.$date === 'string' ? new Date(v.$date).toISOString() : new Date(Number(v.$date.$numberLong ?? v.$date)).toISOString()}')`;
    if (k[0] === '$numberDecimal') return `Decimal128('${v.$numberDecimal}')`;
    if (k[0] === '$numberLong') return `Long('${v.$numberLong}')`;
    if (k[0] === '$timestamp') return `Timestamp({ t: ${v.$timestamp.t}, i: ${v.$timestamp.i} })`;
  }
  if (k.length === 1 && k[0] === '$regularExpression') return `/${v.$regularExpression.pattern}/${v.$regularExpression.options}`;
  return null;
}

export function fmtInline(v) {
  const s = special(v);
  if (s !== null) return s;
  if (Array.isArray(v)) return v.length ? `[ ${v.map(fmtInline).join(', ')} ]` : '[]';
  const keys = Object.keys(v);
  return keys.length ? `{ ${keys.map((k) => `${IDENT.test(k) ? k : q(k)}: ${fmtInline(v[k])}`).join(', ')} }` : '{}';
}

export function fmt(v, indent = 0, width = 76) {
  const s = special(v);
  if (s !== null) return s;
  const inline = fmtInline(v);
  if (inline.length + indent <= width) return inline;
  const pad = ' '.repeat(indent + 2);
  const end = ' '.repeat(indent);
  if (Array.isArray(v)) return `[\n${v.map((x) => pad + fmt(x, indent + 2, width)).join(',\n')}\n${end}]`;
  return `{\n${Object.keys(v).map((k) => `${pad}${IDENT.test(k) ? k : q(k)}: ${fmt(v[k], indent + 2, width)}`).join(',\n')}\n${end}}`;
}

export const idKey = (d) => (d && d._id && d._id.$oid) ? d._id.$oid : JSON.stringify(d?._id);

// ---------- Document table ----------
function cell(v) {
  if (v === undefined) return null;
  const s = special(v);
  if (v && typeof v === 'object' && !Array.isArray(v) && s !== null) {
    if (v.$oid) return `<span class="v-oid" title="${esc(s)}">…${esc(v.$oid.slice(-6))}</span>`;
    if (v.$date) return `<span class="v-num" title="${esc(s)}">${esc(String(new Date(v.$date).toISOString()).slice(0, 10))}</span>`;
    if (v.$numberDecimal) return `<span class="v-num" title="Decimal128">${esc(v.$numberDecimal)}</span>`;
    return `<span class="v-obj">${esc(s)}</span>`;
  }
  if (Array.isArray(v)) return `<span class="v-arr" title="${esc(fmtInline(v)).slice(0, 600)}">[${v.length}]</span>`;
  if (v && typeof v === 'object') return `<span class="v-obj" title="${esc(fmtInline(v))}">${esc(fmtInline(v))}</span>`;
  if (typeof v === 'number') return `<span class="v-num">${v}</span>`;
  if (typeof v === 'boolean' || v === null) return `<span class="v-bool">${v}</span>`;
  return `<span class="v-str">${esc(v)}</span>`;
}

/**
 * Render documents as an HTML table. Missing fields are shown as "—" which
 * makes MongoDB's flexible schema visible.
 * hl = { inserted:Set, updated:Set, deleted:[docs] }
 */
export function docTable(docs, hl = {}) {
  const deleted = hl.deleted || [];
  const all = [...deleted.map((d) => ({ d, cls: 'hl-del' })), ...docs.map((d) => {
    const k = idKey(d);
    const cls = hl.inserted?.has(k) ? 'hl-ins' : hl.updated?.has(k) ? 'hl-upd' : '';
    return { d, cls };
  })];
  if (!all.length) return '<div class="empty">No documents</div>';
  const cols = [];
  for (const { d } of all) for (const k of Object.keys(d)) if (!cols.includes(k)) cols.push(k);
  const head = `<tr>${cols.map((c) => `<th>${esc(c)}</th>`).join('')}</tr>`;
  const body = all.map(({ d, cls }, i) => `<tr class="${cls}${cls ? ' flash' : ''}" data-i="${i}">${cols.map((c) => {
    const h = cell(d[c]);
    return h === null ? '<td class="missing" title="field does not exist in this document">—</td>' : `<td>${h}</td>`;
  }).join('')}</tr>`).join('');
  const wrap = el(`<div class="table-wrap"><table class="docs"><thead>${head}</thead><tbody>${body}</tbody></table></div>`);
  wrap.querySelector('tbody').addEventListener('click', (e) => {
    const tr = e.target.closest('tr');
    if (tr) openDrawer(all[Number(tr.dataset.i)].d, all[Number(tr.dataset.i)].cls === 'hl-del' ? 'Deleted document' : 'Document');
  });
  return wrap;
}

// ---------- Drawer ----------
export function openDrawer(doc, title = 'Document') {
  document.getElementById('drawerTitle').textContent = title;
  document.getElementById('drawerBody').innerHTML = highlight(fmt(doc));
  document.getElementById('drawer').classList.add('open');
  document.getElementById('drawerBackdrop').classList.add('open');
}
export function closeDrawer() {
  document.getElementById('drawer').classList.remove('open');
  document.getElementById('drawerBackdrop').classList.remove('open');
}

// ---------- Toast ----------
export function toast(msg, type = '') {
  const t = el(`<div class="toast ${type}">${esc(msg)}</div>`);
  document.getElementById('toast').append(t);
  setTimeout(() => t.remove(), type === 'err' ? 5000 : 2600);
}

export async function busy(btn, fn) {
  const label = btn.innerHTML;
  btn.disabled = true;
  btn.innerHTML = `<span class="spin"></span> ${label}`;
  try { return await fn(); } finally { btn.disabled = false; btn.innerHTML = label; }
}

export const ms = (n) => (n == null ? '' : n < 1 ? `${n.toFixed(2)} ms` : n < 100 ? `${n.toFixed(1)} ms` : `${Math.round(n)} ms`);
export const bytes = (n) => (n < 1024 ? `${n} B` : n < 1048576 ? `${(n / 1024).toFixed(1)} KB` : `${(n / 1048576).toFixed(2)} MB`);

// Simple pub/sub so tabs can react when data changes elsewhere (e.g. Reset).
const listeners = new Set();
export const onDataChanged = (fn) => listeners.add(fn);
export const dataChanged = (info) => listeners.forEach((fn) => fn(info));
