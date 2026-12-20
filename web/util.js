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
  flame: '<path d="M12 3c.8 3.2 5 5 5 10a5 5 0 0 1-10 0c0-2 .9-3.3 2-4.3.2 1.8 1 2.8 2 3 .4-3-1-5.2 1-8.7z"/>',
  wind: '<path d="M3 8h10a3 3 0 1 0-3-3M3 12h15a3 3 0 1 1-3 3M3 16h7"/>',
  chair: '<circle cx="10" cy="4.5" r="1.6"/><path d="M10 8v6h5l3 5M7.4 11A5.5 5.5 0 1 0 15 17.2"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  minus: '<path d="M5 12h14"/>',
  x: '<path d="M6 6l12 12M18 6L6 18"/>',
  pencil: '<path d="M4 20l4-1 11-11-3-3L5 16l-1 4zM14 6l3 3"/>',
  trash: '<path d="M5 7h14M10 7V4h4v3M7 7l1 13h8l1-13"/>',
  link: '<path d="M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1"/>',
  download: '<path d="M12 4v11M7 11l5 5 5-5M5 20h14"/>',
  print: '<path d="M7 9V4h10v5M7 17H5v-6h14v6h-2M7 14h10v6H7z"/>',
  check: '<path d="M5 12.5l5 5 9-10"/>',
  alert: '<path d="M12 4l9 16H3zM12 10v4.5M12 17.5v.5"/>',
  search: '<circle cx="11" cy="11" r="6"/><path d="M16 16l5 5"/>',
  user: '<circle cx="12" cy="8" r="4"/><path d="M4 20c1-4 4-6 8-6s7 2 8 6"/>',
  users: '<circle cx="9" cy="8" r="3.5"/><path d="M2.5 19c.8-3.5 3.3-5 6.5-5s5.700 1.500 6.500 5M16 5a3.500 3.500 0 0 1 0 6.500M18 14.300c1.800.600 3 2.200 3.500 4.700"/>',
  heart: '<path d="M12 20s-7-4.500-7-10a4 4 0 0 1 7-2.400A4 4 0 0 1 19 10c0 5.500-7 10-7 10z"/>',
  copy: '<path d="M9 9h11v11H9zM5 15V4h11"/>',
  logout: '<path d="M10 4H5v16h5M15 8l4 4-4 4M9 12h10"/>',
  cloud: '<path d="M7 18a4.500 4.500 0 0 1-.5-9A6 6 0 0 1 18 10a4 4 0 0 1-.5 8z"/>',
  device: '<rect x="4" y="5" width="16" height="11" rx="1.500"/><path d="M2 20h20"/>',
  upload: '<path d="M12 16V5M7 9l5-5 5 5M5 20h14"/>',
  table: '<circle cx="12" cy="12" r="4"/><circle cx="12" cy="3.500" r="1.500"/><circle cx="12" cy="20.500" r="1.500"/><circle cx="3.500" cy="12" r="1.500"/><circle cx="20.500" cy="12" r="1.500"/>',
  sparkle: '<path d="M12 3l1.800 5.200L19 10l-5.200 1.800L12 17l-1.800-5.200L5 10l5.200-1.800zM19 16l.800 2.200L22 19l-2.200.800L19 22l-.8-2.200L16 19l2.200-.8z"/>',
  chevron: '<path d="M7 10l5 5 5-5"/>',
  file: '<path d="M6 3h8l4 4v14H6zM14 3v4h4M9 13h6M9 17h6"/>',
  eye: '<path d="M2 12s3.500-6.500 10-6.500S22 12 22 12s-3.500 6.500-10 6.500S2 12 2 12z"/><circle cx="12" cy="12" r="2.800"/>',
  shield: '<path d="M12 3l8 3v6c0 4.500-3.300 8-8 9-4.700-1-8-4.500-8-9V6z"/><path d="M9 12l2.200 2.200L15.500 10"/>',
};
function icon(name, size = 18) {
  return `<svg class="i" viewBox="0 0 24 24" width="${size}" height="${size}" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICONS[name] || ''}</svg>`;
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
