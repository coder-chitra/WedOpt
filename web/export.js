'use strict';
/* Export: CSV for Excel, and a print layout the browser saves as PDF. */

function tableTags(t) { return [t.warm && 'warm', t.draughty && 'draughty', t.accessible && 'accessible'].filter(Boolean).join(', '); }

function exportCsv(d) {
  const rows = [['Family', 'People', 'Wheelchairs', 'Grandparents', 'Table']];
  [...d.groups].sort((a, b) => ((d.plan?.[a.name] ?? 9999) - (d.plan?.[b.name] ?? 9999)) || a.name.localeCompare(b.name))
    .forEach(g => rows.push([g.name, g.size, g.wheelchairs, g.elders ? 'Yes' : 'No', d.plan?.[g.name] != null ? d.plan[g.name] + 1 : '']));
  download(`${safeFile(d.name)}-seating.csv`, toCSV(rows));
  toast('CSV downloaded.');
}

function printPlan(d) {
  if (!d.plan) { toast('Generate the seating plan first.', true); return; }
  const by = i => d.groups.filter(g => d.plan[g.name] === i);
  const people = d.groups.reduce((n, g) => n + g.size, 0);
  const sorted = [...d.groups].filter(g => d.plan[g.name] != null).sort((a, b) => a.name.localeCompare(b.name, 'en', { numeric: true }));
  $('#print').innerHTML = `<h1>${esc(d.name)}</h1><div class="sub">${d.eventDate ? esc(fmtDate(d.eventDate)) + ', ' : ''}${people} guests, ${d.tables.length} tables</div>
    <h2>Seating by table</h2><div class="pgrid">${d.tables.map((t, i) => `<div class="pt"><b><span>Table ${i + 1}</span><span class="tg">${esc(tableTags(t))}</span></b>
      ${by(i).map(g => `<div class="f"><span>${esc(g.name)}</span><span>${g.size}</span></div>`).join('') || '<div class="tg">Empty</div>'}</div>`).join('')}</div>
    <h2 class="brk">Find your table</h2><div class="finder-list">${sorted.map(g => `<div><span>${esc(g.name)}</span><b>Table ${d.plan[g.name] + 1}</b></div>`).join('')}</div>`;
  const prev = document.title; document.title = safeFile(d.name) + '-seating';
  setTimeout(() => { window.print(); document.title = prev; }, 50);
}
