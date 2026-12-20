'use strict';
/* Shared helpers: DOM, icons, plan rules, sample data, CSV. No framework, no build step. */

const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const need = g => g.size + g.wheelchairs;
const clamp = (n, lo, hi) => Math.min(hi, Math.max(lo, n));
const uid = () => Math.random().toString(36).slice(2, 10);

function famColor(name) {            // stable colour per family (FNV-1a hash -> hue)
  let h = 2166136261;
  for (const c of name) { h ^= c.charCodeAt(0); h = Math.imul(h, 16777619); }
  return `hsl(${(h >>> 0) % 360},52%,50%)`;
}

const ICONS = {
  flame: 'local_fire_department',
  wind: 'air',
  chair: 'accessible',
  plus: 'add',
  minus: 'remove',
  x: 'close',
  pencil: 'edit',
  trash: 'delete',
  link: 'link',
  download: 'download',
  print: 'print',
  check: 'check',
  alert: 'warning_amber',
  search: 'search',
  user: 'person',
  users: 'groups',
  heart: 'favorite_border',
  copy: 'content_copy',
  logout: 'logout',
  cloud: 'cloud',
  device: 'laptop',
  upload: 'upload',
  table: 'table_restaurant',
  sparkle: 'auto_awesome',
  chevron: 'expand_more',
  file: 'description',
  eye: 'visibility',
  shield: 'verified_user',
};
function icon(name, size = 18) {
  return `<span class="i material-icons-outlined" style="font-size:${size}px" aria-hidden="true">${ICONS[name] || ''}</span>`;
}

function fmtDate(iso) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso || '');
  if (!m) return '';
  return new Date(+m[1], +m[2] - 1, +m[3]).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' });
}
function timeAgo(ms) {
  const s = Math.max(0, Math.round((Date.now() - ms) / 1000));
  if (s < 10) return 'just now';
  if (s < 60) return `${s}s ago`;
  if (s < 3600) return `${Math.floor(s / 60)} min ago`;
  if (s < 86400) return `${Math.floor(s / 3600)} h ago`;
  return new Date(ms).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' });
}

/* ---------- plan model ---------- */
function makeTables(count, seats, old = []) {
  return Array.from({ length: count }, (_, i) => old[i] ? { ...old[i], seats } : {
    seats,
    warm: i < Math.ceil(count / 3),                 // near the heater
    draughty: i >= count - Math.ceil(count / 6),    // near the door
    accessible: i % 4 === 0,
  });
}
function newDoc(name = 'Untitled wedding') {
  return { name, eventDate: '', tables: makeTables(30, 10), groups: [], apart: [], plan: null };
}
const totals = d => ({
  guests: d.groups.reduce((n, g) => n + g.size, 0),
  spaces: d.groups.reduce((n, g) => n + need(g), 0),
  seats: d.tables.reduce((n, t) => n + t.seats, 0),
});
const seatedAll = d => !!d.plan && d.groups.length > 0 && d.groups.every(g => d.plan[g.name] != null);
const unseated = d => d.plan ? d.groups.filter(g => d.plan[g.name] == null) : [];

/* Same rules as backend/solver.py verify(): lets the screen react the moment something changes. */
function verifyPlan(d) {
  const out = [];
  if (!d.plan) return out;
  const load = {};
  for (const g of d.groups) {
    const ti = d.plan[g.name];
    if (ti == null) continue;
    const t = d.tables[ti];
    if (!t) { out.push({ text: `${g.name} is at a table that no longer exists.` }); continue; }
    load[ti] = (load[ti] || 0) + need(g);
    if (g.wheelchairs && !t.accessible) out.push({ text: `${g.name} needs a wheelchair-accessible table, but Table ${ti + 1} is not.`, table: ti });
    if (g.elders && t.draughty) out.push({ text: `${g.name} has grandparents at a draughty table (Table ${ti + 1}).`, table: ti });
  }
  for (const [ti, n] of Object.entries(load))
    if (n > d.tables[ti].seats) out.push({ text: `Table ${+ti + 1} is over-filled (${n}/${d.tables[ti].seats}).`, table: +ti });
  for (const [a, b] of d.apart)
    if (d.plan[a] != null && d.plan[a] === d.plan[b]) out.push({ text: `${a} and ${b} are both at Table ${d.plan[a] + 1}.`, table: d.plan[a] });
  return out;
}

/* ---------- sample wedding ---------- */
const SURNAMES = ['Sharma', 'Patel', 'Iyer', 'Reddy', 'Nair', 'Gupta', 'Mehta', 'Joshi', 'Kulkarni', 'Deshmukh', 'Singh', 'Kapoor',
  'Bose', 'Das', 'Menon', 'Pillai', 'Shah', 'Desai', 'Chopra', 'Malhotra', 'Verma', 'Rao', 'Naidu', 'Banerjee', 'Chatterjee',
  'Mukherjee', 'Agarwal', 'Jain', 'Bhatt', 'Trivedi', 'Pandey', 'Mishra', 'Yadav', 'Thakur', 'Saxena', 'Kaur', 'Gill', 'Sandhu',
  'Khan', 'Fernandes', 'D\'Souza', 'Pawar', 'Jadhav', 'Bhosale', 'Gokhale', 'Apte', 'Phadke', 'Kale', 'More', 'Shinde'];
function sampleDoc() {
  const d = newDoc('Sample wedding, 400 guests');
  d.tables = makeTables(45, 10);
  const sizes = [2, 4, 5, 3, 6, 4, 2, 4];
  let total = 0, i = 0;
  while (total < 400) {
    const size = Math.min(sizes[i % sizes.length], 400 - total);
    const round = Math.floor(i / SURNAMES.length);
    d.groups.push({ name: `${SURNAMES[i % SURNAMES.length]} family${round ? ' ' + (round + 1) : ''}`, size,
      wheelchairs: i % 20 === 3 ? 1 : 0, elders: i % 9 === 0 });
    total += size; i++;
  }
  d.groups[1].name = 'Uncle Raj'; d.groups[2].name = 'Uncle Vijay';
  d.apart = [['Uncle Raj', 'Uncle Vijay']];
  return d;
}

/* ---------- CSV ---------- */
function csvCell(v) { v = String(v ?? ''); return /[",\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v; }
function toCSV(rows) { return rows.map(r => r.map(csvCell).join(',')).join('\r\n'); }
function parseCSVLine(line, delim) {
  const out = []; let cur = '', q = false;
  for (let i = 0; i < line.length; i++) {
    const c = line[i];
    if (q) { if (c === '"') { if (line[i + 1] === '"') { cur += '"'; i++; } else q = false; } else cur += c; }
    else if (c === '"') q = true;
    else if (c === delim) { out.push(cur.trim()); cur = ''; }
    else cur += c;
  }
  out.push(cur.trim()); return out;
}
function parseGuestList(text, existing = []) {
  const taken = new Set(existing), families = [], warnings = [];
  const lines = text.replace(/^\uFEFF/, '').split(/\r?\n/).filter(l => l.trim());
  lines.forEach((line, n) => {
    const cells = parseCSVLine(line, line.includes('\t') ? '\t' : ',');
    if (n === 0 && cells[1] !== undefined && cells[1] !== '' && isNaN(+cells[1])) return;   // header row
    const name = (cells[0] || '').slice(0, 80);
    const size = cells[1] === undefined || cells[1] === '' ? 1 : Number(cells[1]);
    const chairs = cells[2] === undefined || cells[2] === '' ? 0 : Number(cells[2]);
    const elders = /^(y|yes|true|1|grand)/i.test(cells[3] || '');
    if (!name) return;
    if (!Number.isInteger(size) || size < 1 || size > 30) return warnings.push(`Line ${n + 1} (${name}): people must be a whole number from 1 to 30.`);
    if (!Number.isInteger(chairs) || chairs < 0 || chairs > size) return warnings.push(`Line ${n + 1} (${name}): wheelchairs must be between 0 and the number of people.`);
    if (taken.has(name)) return warnings.push(`Line ${n + 1}: "${name}" is already in the list, so it was skipped.`);
    taken.add(name); families.push({ name, size, wheelchairs: chairs, elders });
  });
  return { families, warnings };
}
function download(filename, text, type = 'text/csv;charset=utf-8') {
  const url = URL.createObjectURL(new Blob([type.startsWith('text/csv') ? '\uFEFF' + text : text], { type }));
  const a = Object.assign(document.createElement('a'), { href: url, download: filename });
  document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(url), 1000);
}
function safeFile(name) { return (name || 'seating-plan').replace(/[^\p{L}\p{N} ._-]/gu, '').trim().replace(/\s+/g, '-') || 'seating-plan'; }
