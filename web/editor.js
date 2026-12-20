'use strict';
/* The plan editor: guests, hall, rules, seating, autosave, share, export. */

const stepper = (name, value, min, max, extra = '') => `<div class="stepper" data-stepper>
  <button type="button" data-d="-1" aria-label="Fewer">${icon('minus', 14)}</button>
  <input name="${name}" ${extra} type="number" inputmode="numeric" min="${min}" max="${max}" value="${value}" aria-label="${esc(name)}">
  <button type="button" data-d="1" aria-label="More">${icon('plus', 14)}</button></div>`;
document.addEventListener('click', e => {
  const b = e.target.closest('[data-stepper] button'); if (!b) return;
  const inp = $('input', b.parentElement), n = clamp((+inp.value || 0) + +b.dataset.d, +inp.min, +inp.max);
  inp.value = n; inp.dispatchEvent(new Event('input', { bubbles: true })); inp.dispatchEvent(new Event('change', { bubbles: true }));
});

async function renderEditor(root, id, action) {
  root.innerHTML = `${plainTopbar()}<div class="loading">Opening your plan…</div>`;
  bindAccount(root);
  let doc;
  try { doc = await Plans.get(id); }
  catch (e) {
    root.innerHTML = `${plainTopbar()}<main class="page"><div class="empty" style="margin-top:50px"><h3>${e.status === 401 ? 'Log in to open this plan' : 'Plan not found'}</h3>
      <p>${esc(e.message)}</p><div class="row" style="justify-content:center">${e.status === 401 ? '<button class="btn" data-act="login">Log in</button>' : ''}<a class="btn quiet" href="#/plans">Back to my plans</a></div></div></main>`;
    bindAccount(root); return;
  }
  doc.plan = doc.plan && Object.keys(doc.plan).length ? doc.plan : null;
  const ui = { tab: 'guests', busy: false, msg: null, changed: new Set(), save: 'saved', saveErr: '', find: '', gq: '', lastAdded: null, moved: false };
  const local = () => Plans.isLocal(doc.id);
  const guestBanner = () => !Auth.user && doc.groups.length >= 3 && !sessionStorage.getItem('shaadi.hideBanner');

  /* ---------- shell ---------- */
  root.innerHTML = `<header class="topbar">${brandHtml()}
      <input class="plan-title" id="title" value="${esc(doc.name)}" maxlength="80" aria-label="Plan name">
      <span class="save-state" id="savestate" role="status"></span><div class="grow"></div>
      <button class="btn quiet" id="share">${icon('link', 16)}<span class="lbl">Share</span></button>
      <div class="menu-wrap"><button class="btn quiet" data-menu="export" aria-haspopup="true">${icon('download', 16)}<span class="lbl">Export</span>${icon('chevron', 14)}</button>
        <div class="menu hide" id="menu-export" role="menu">
          <button data-exp="print" role="menuitem">${icon('print')} Print or save as PDF</button>
          <button data-exp="csv" role="menuitem">${icon('file')} Download CSV for Excel</button></div></div>
      <div class="row" id="acct">${accountHtml()}</div></header>
    <div class="editor">
      <aside class="side" aria-label="Plan settings">
        <div class="tabs" role="tablist">
          <button class="tab" role="tab" data-tab="guests">${icon('users', 16)} Guests <span class="n" id="n-guests"></span></button>
          <button class="tab" role="tab" data-tab="hall">${icon('table', 16)} Hall</button>
          <button class="tab" role="tab" data-tab="rules">${icon('shield', 16)} Rules <span class="n" id="n-rules"></span></button></div>
        <div class="pane" id="pane"></div></aside>
      <main class="main" id="main">
        <div id="gbanner"></div>
        <div class="stats" id="stats"></div>
        <div class="actionbar"><button class="btn lg" id="seat"></button><button class="btn quiet lg hide" id="fresh" title="Ignore the current seating and start over">Start over</button>
          <div class="find">${icon('search')}<input class="input" id="find" placeholder="Find a guest on the plan" aria-label="Find a guest on the plan" autocomplete="off"></div></div>
        <div class="msg" id="msg" role="status" aria-live="polite"></div>
        <div id="issues"></div><div id="tray"></div>
        <div class="hall" id="hall"></div></main></div>`;
  bindAccount(root);

  /* ---------- helpers ---------- */
  const say = (kind, text, fix) => { ui.msg = text ? { kind, text, fix } : null; paintMsg(); };
  const problems = () => verifyPlan(doc);
  const flagged = () => new Set(problems().map(p => p.table).filter(t => t != null));

  /* ---------- saving ---------- */
  let timer, saving = false, again = false;
  function touch() { ui.save = 'dirty'; paintSave(); clearTimeout(timer); timer = setTimeout(flush, local() ? 250 : 900); }
  async function flush() {
    clearTimeout(timer);
    if (saving) { again = true; return; }
    if (ui.save !== 'dirty' || ui.moved) return;
    saving = true; ui.save = 'saving'; paintSave();
    try { await Plans.save(doc); ui.save = ui.save === 'saving' ? 'saved' : ui.save; }
    catch (e) { ui.save = e.status === 409 ? 'conflict' : 'error'; ui.saveErr = e.message; }
    saving = false; again = false; paintSave();
    if (ui.save === 'dirty') flush();                      // edited while saving: save again
  }
  function paintSave() {
    const el = $('#savestate'); if (!el) return;
    const where = local() ? 'on this device' : 'to your account';
    const map = { saved: [`${icon('check', 14)} Saved ${where}`, ''], dirty: ['Unsaved changes…', ''], saving: ['Saving…', ''],
      error: [`${icon('alert', 14)} Not saved. ${esc(ui.saveErr)}`, 'bad'], conflict: [`${icon('alert', 14)} Changed elsewhere. <button class="btn sm quiet" id="reload">Reload</button>`, 'bad'] };
    el.innerHTML = map[ui.save][0]; el.className = 'save-state ' + map[ui.save][1];
    $('#reload') && ($('#reload').onclick = () => { ui.save = 'saved'; location.reload(); });
  }

  /* ---------- painting ---------- */
  function paintMsg() {
    const m = ui.msg, el = $('#msg'); if (!el) return;
    el.innerHTML = m ? `<div class="notice ${m.kind}">${icon(m.kind === 'ok' ? 'check' : m.kind === 'bad' ? 'alert' : 'sparkle', 18)}<span>${esc(m.text)}</span></div>${m.fix ? `<button class="btn" id="fix">${esc(m.fix.label)}</button>` : ''}` : '';
    $('#fix') && ($('#fix').onclick = () => { const f = m.fix.run; say('info', ''); f(); });
  }
  function paintStats() {
    const t = totals(doc), freeSpaces = t.seats - t.spaces, un = unseated(doc).length, pr = problems().length;
    const seatedFam = doc.plan ? doc.groups.length - un : 0;
    let status, cls = '';
    if (!doc.groups.length) status = ['Add families', ''];
    else if (!doc.plan) status = ['Not seated yet', ''];
    else if (pr || un) { status = [`${pr + un} to fix`, 'bad']; cls = 'bad'; }
    else { status = ['All rules met', 'good']; cls = 'good'; }
    $('#stats').innerHTML = `
      <div class="stat"><div class="k">Guests</div><div class="v">${t.guests} <small>in ${doc.groups.length} ${doc.groups.length === 1 ? 'family' : 'families'}</small></div></div>
      <div class="stat ${freeSpaces < 0 ? 'bad' : ''}"><div class="k">Free seat spaces</div><div class="v">${freeSpaces} <small>of ${t.seats}</small></div></div>
      <div class="stat"><div class="k">Families seated</div><div class="v">${seatedFam} <small>of ${doc.groups.length}</small></div></div>
      <div class="stat ${cls}"><div class="k">Rules</div><div class="v">${status[0]}</div></div>`;
    $('#n-guests').textContent = t.guests || '';
    $('#n-rules').textContent = doc.apart.length || '';
    $('#seat').innerHTML = doc.plan ? `${icon('sparkle', 18)} Update seating` : `${icon('sparkle', 18)} Generate seating`;
    $('#seat').title = doc.plan ? 'Fix any issues and seat new families, moving as few people as possible' : 'Seat every family at a table';
    $('#fresh').classList.toggle('hide', !doc.plan);
    $('#seat').classList.toggle('busy', ui.busy); $('#fresh').disabled = ui.busy;
  }
  function paintHall() {
    const fl = flagged();
    $('#hall').innerHTML = doc.tables.map((_, i) => tableCard(doc, i, { editable: true, changed: ui.changed, flagged: fl, query: ui.find })).join('');
    const pr = problems(), un = unseated(doc);
    $('#issues').innerHTML = pr.length ? `<div class="issues"><b>${pr.length} thing${pr.length > 1 ? 's' : ''} to fix.</b> Press Update seating and the planner will resolve ${pr.length > 1 ? 'them' : 'it'}.
      <ul>${pr.slice(0, 5).map(p => `<li>${esc(p.text)}</li>`).join('')}</ul>${pr.length > 5 ? `<div>and ${pr.length - 5} more</div>` : ''}</div>` : '';
    $('#tray').innerHTML = un.length ? `<div class="tray"><b>${un.length} ${un.length > 1 ? 'families are' : 'family is'} not seated yet</b><div class="row wrap">${un.slice(0, 14).map(g => `<span class="chip bad">${esc(g.name)} (${g.size})</span>`).join('')}${un.length > 14 ? `<span class="muted small">and ${un.length - 14} more</span>` : ''}</div></div>` : '';
    $('#gbanner').innerHTML = guestBanner() ? `<div class="banner"><div class="t">${icon('device')}<div><b>This plan is saved in this browser only</b><div class="muted small">Log in or create an account to open it on other devices and share a live link.</div></div></div>
      <div class="row"><button class="btn quiet sm" data-act="login">Log in</button><button class="btn sm" data-act="signup">Create account</button><button class="icon-btn" id="hide-banner" aria-label="Dismiss">${icon('x')}</button></div></div>` : '';
    bindAccount($('#gbanner'));
    $('#hide-banner') && ($('#hide-banner').onclick = () => { sessionStorage.setItem('shaadi.hideBanner', '1'); paintHall(); });
  }
  const paintAll = () => { paintStats(); paintHall(); paintSide(); paintSave(); };

  /* ---------- side panes ---------- */
  function paintSide() {
    $$('.tab', root).forEach(t => t.setAttribute('aria-selected', t.dataset.tab === ui.tab));
    if (paintSide.shown !== ui.tab) { $('#pane').innerHTML = panes[ui.tab](); paintSide.shown = ui.tab; bindPane[ui.tab](); }
    ({ guests: paintGuestList, hall: paintHallPane, rules: paintRules })[ui.tab]();
  }
  const panes = {
    guests: () => `<form class="panel" id="famform" novalidate><h3 id="fam-h">Add a family</h3>
        <label class="field">Family name<input class="input" name="name" maxlength="80" autocomplete="off" placeholder="For example: Sharma family"></label>
        <div class="frow"><div class="field">People${stepper('size', 4, 1, 30)}</div><div class="field">Wheelchairs${stepper('wheel', 0, 0, 30)}</div></div>
        <label class="check"><input type="checkbox" name="elders"><span>Grandparents in this family<small>Seated at a warm table, never a draughty one.</small></span></label>
        <div class="form-error" id="fam-err" role="alert"></div>
        <button class="btn" type="submit" id="fam-add"></button></form>
      <div class="row"><div class="find grow" style="margin:0;width:auto">${icon('search')}<input class="input" id="gq" placeholder="Search families" aria-label="Search families" autocomplete="off"></div>
        <button class="btn quiet" id="imp">${icon('upload', 16)} Import</button></div>
      <div class="fam-list" id="famlist"></div>`,
    hall: () => `<div class="panel"><h3>Hall size</h3><div class="frow"><div class="field">Tables${stepper('tables', doc.tables.length, 1, 200, 'id="h-tables"')}</div>
        <div class="field">Seats per table${stepper('seats', doc.tables[0]?.seats || 10, 1, 30, 'id="h-seats"')}</div></div><div class="muted small" id="hall-sum"></div></div>
      <div class="panel"><h3>Mark your tables</h3><p class="muted small">Use the icons at the top of each table on the right. The planner uses them as rules.</p>
        <div class="legend" id="legend"></div><button class="btn quiet sm" id="reset-tags">Reset to a suggested layout</button></div>
      <div class="panel"><h3>Event details</h3><label class="field">Wedding date<input class="input" type="date" id="date" value="${esc(doc.eventDate)}"></label></div>`,
    rules: () => `<div class="panel"><h3>Always applied</h3><div class="legend">
        <div>${icon('check', 18)}<span>Every family at exactly one table</span></div><div>${icon('check', 18)}<span>No table over its seats</span></div>
        <div>${icon('check', 18)}<span>Grandparents never at a draughty table</span></div><div>${icon('check', 18)}<span>Wheelchairs only at accessible tables</span></div></div></div>
      <form class="panel" id="apartform" novalidate><h3>Keep apart</h3><p class="muted small">Choose two families who must never share a table.</p>
        <label class="field">First family<input class="input" name="a" list="fnames" autocomplete="off"></label>
        <label class="field">Second family<input class="input" name="b" list="fnames" autocomplete="off"></label><datalist id="fnames"></datalist>
        <div class="form-error" id="apart-err" role="alert"></div><button class="btn" type="submit">${icon('plus', 16)} Add rule</button></form>
      <div class="fam-list" id="pairs"></div>
      <div class="panel"><h3>Preferences</h3><p class="muted small">Warm tables go to grandparents first. When you update a plan, families already seated stay where they are unless a rule forces a move.</p></div>`,
  };
  const bindPane = {
    guests() {
      const f = $('#famform');
      f.onsubmit = e => { e.preventDefault(); addFamily(f); };
      f.elements.size.oninput = () => { f.elements.wheel.max = f.elements.size.value; if (+f.elements.wheel.value > +f.elements.size.value) f.elements.wheel.value = f.elements.size.value; };
      $('#gq').oninput = e => { ui.gq = e.target.value; paintGuestList(); };
      $('#imp').onclick = openImport;
      $('#famlist').onclick = e => {
        const row = e.target.closest('.fam'); if (!row) return;
        const i = +row.dataset.i;
        if (e.target.closest('[data-rm]')) removeFamily(i);
        else if (e.target.closest('[data-edit]')) editFamily(i);
      };
    },
    hall() {
      $('#h-tables').onchange = e => resizeHall(clamp(+e.target.value || 1, 1, 200), null);
      $('#h-seats').onchange = e => resizeHall(null, clamp(+e.target.value || 1, 1, 30));
      $('#date').onchange = e => { doc.eventDate = e.target.value; touch(); };
      $('#reset-tags').onclick = () => { doc.tables = makeTables(doc.tables.length, doc.tables[0]?.seats || 10); touch(); say('info', 'Table marks reset to the suggested layout. Update the seating to apply them.'); paintAll(); };
    },
    rules() {
      const f = $('#apartform');
      f.onsubmit = e => { e.preventDefault(); addApart(f); };
      $('#pairs').onclick = e => { const b = e.target.closest('[data-rmp]'); if (b) { doc.apart.splice(+b.dataset.rmp, 1); touch(); paintAll(); } };
    },
  };
  function paintGuestList() {
    const f = $('#famform'); if (!f) return;
    $('#fam-h').textContent = doc.plan ? 'Add a late RSVP' : 'Add a family';
    $('#fam-add').innerHTML = doc.plan ? `${icon('plus', 16)} Add and seat` : `${icon('plus', 16)} Add family`;
    const q = ui.gq.trim().toLowerCase();
    const rows = doc.groups.map((g, i) => ({ g, i })).filter(r => !q || r.g.name.toLowerCase().includes(q)).sort((a, b) => a.g.name.localeCompare(b.g.name, 'en', { numeric: true }));
    $('#famlist').innerHTML = rows.length ? rows.map(({ g, i }) => {
      const ti = doc.plan ? doc.plan[g.name] : null;
      return `<div class="fam" data-i="${i}"><span class="dot" style="background:${famColor(g.name)}"></span>
        <div class="grow"><div class="nm">${esc(g.name)}</div><div class="sub"><span>${g.size} ${g.size === 1 ? 'person' : 'people'}</span>${g.wheelchairs ? `<span>${icon('chair', 13)} ${g.wheelchairs}</span>` : ''}${g.elders ? `<span>${icon('heart', 13)} Grandparents</span>` : ''}
          ${doc.plan ? (ti != null ? `<span class="pill">Table ${ti + 1}</span>` : '<span class="pill bad">Not seated</span>') : ''}</div></div>
        <div class="acts"><button class="icon-btn" data-edit aria-label="Edit ${esc(g.name)}">${icon('pencil', 16)}</button><button class="icon-btn" data-rm aria-label="Remove ${esc(g.name)}">${icon('x', 16)}</button></div></div>`;
    }).join('') : doc.groups.length ? '<p class="muted">No family matches that search.</p>'
      : `<div class="panel"><b>No families yet</b><p class="muted small">Add the first one above, import a list, or load a sample wedding to see how it works.</p><button class="btn quiet sm" id="load-sample">${icon('sparkle', 15)} Fill 400 sample guests</button></div>`;
    $('#load-sample') && ($('#load-sample').onclick = loadSample);
  }
  function paintHallPane() {
    if (!$('#h-tables')) return;
    const t = doc.tables, n = k => t.filter(x => x[k]).length;
    $('#h-tables').value = t.length; $('#h-seats').value = t[0]?.seats || 10;
    $('#hall-sum').textContent = `${t.reduce((s, x) => s + x.seats, 0)} seats in total.`;
    $('#legend').innerHTML = `<div><span class="swatch" style="background:var(--warm-tint);border-color:#efc27b"></span>Warm, near the heater: ${n('warm')} tables</div>
      <div><span class="swatch" style="background:var(--cold-tint);border-color:#a5c8e6"></span>Draughty, near the door: ${n('draughty')} tables</div>
      <div><span class="swatch" style="background:var(--ink);border-color:var(--ink)"></span>Wheelchair accessible: ${n('accessible')} tables</div>`;
  }
  function paintRules() {
    if (!$('#pairs')) return;
    $('#fnames').innerHTML = doc.groups.map(g => `<option value="${esc(g.name)}">`).join('');
    $('#pairs').innerHTML = doc.apart.length ? doc.apart.map(([a, b], i) => `<div class="pair"><span class="grow">${esc(a)} <span class="sep">and</span> ${esc(b)}</span><button class="icon-btn" data-rmp="${i}" aria-label="Remove rule for ${esc(a)} and ${esc(b)}">${icon('x', 16)}</button></div>`).join('')
      : '<p class="muted small">No keep-apart rules yet.</p>';
  }

  /* ---------- actions ---------- */
  async function seat({ fresh = false, quiet = false } = {}) {
    if (ui.busy) return null;
    if (!doc.groups.length) { say('bad', 'Add at least one family first.'); return null; }
    ui.busy = true; paintStats();
    try {
      const out = await Api.solve(fresh ? { ...doc, plan: null } : doc);
      if (out.error) { say('bad', out.error, fixFor(out.error)); return null; }
      const old = fresh ? null : doc.plan;
      let moved = 0, added = 0; const changed = new Set();
      for (const [n, t] of Object.entries(out.plan)) if (!old || old[n] !== t) { changed.add(n); if (old && n in old) moved++; else added++; }
      doc.plan = out.plan; ui.changed = old ? changed : new Set();
      touch();
      if (!quiet) say('ok', !old ? `Seating plan ready. ${doc.groups.length} families seated at ${new Set(Object.values(out.plan)).size} tables.`
        : moved === 0 ? `Updated. ${added ? `${added} new ${added > 1 ? 'families' : 'family'} seated and ` : ''}nobody who was already seated moved.`
          : `Updated. ${moved} ${moved > 1 ? 'families' : 'family'} moved because of a rule or table change. Changes are highlighted.`);
      return { moved, added, plan: out.plan };
    } catch (e) { say('bad', e.message); return null; }
    finally { ui.busy = false; paintAll(); }
  }
  function fixFor(error) {
    const m = /Not enough seats: (\d+)/.exec(error);
    if (!m) return null;
    const seats = doc.tables[0]?.seats || 10, k = Math.max(1, Math.ceil(+m[1] / seats));
    return { label: `Add ${k} table${k > 1 ? 's' : ''} and seat`, run: () => { resizeHall(doc.tables.length + k, null, true); seat(); } };
  }
  async function addFamily(f) {
    const err = $('#fam-err'); err.textContent = '';
    const g = { name: f.elements.name.value.trim(), size: parseInt(f.elements.size.value, 10), wheelchairs: parseInt(f.elements.wheel.value || '0', 10), elders: f.elements.elders.checked };
    if (!g.name) { err.textContent = 'Enter a family name.'; f.elements.name.focus(); return; }
    if (!(g.size >= 1 && g.size <= 30)) { err.textContent = 'People must be between 1 and 30. Split larger groups into two families.'; return; }
    if (!(g.wheelchairs >= 0 && g.wheelchairs <= g.size)) { err.textContent = 'Wheelchairs cannot be more than the number of people.'; return; }
    if (doc.groups.some(x => x.name.toLowerCase() === g.name.toLowerCase())) { err.textContent = 'A family with this name already exists. Make the name different.'; return; }
    doc.groups.push(g); ui.lastAdded = g.name; touch();
    f.elements.name.value = ''; f.elements.elders.checked = false; f.elements.wheel.value = 0; f.elements.name.focus();
    if (doc.plan && !ui.busy) {
      const r = await seat({ quiet: true });
      if (r) { const t = r.plan[g.name]; say('ok', `${g.name} is at Table ${t + 1}. ${r.moved ? `${r.moved} other ${r.moved > 1 ? 'families' : 'family'} moved to make room.` : 'Nobody else moved.'}`); }
      else paintAll();
    } else { say('ok', `${g.name} added.`); paintAll(); }
  }
  function removeFamily(i) {
    const g = doc.groups[i], seatAt = doc.plan?.[g.name], pairs = doc.apart.filter(p => p.includes(g.name));
    doc.groups.splice(i, 1); doc.apart = doc.apart.filter(p => !p.includes(g.name));
    if (doc.plan) { delete doc.plan[g.name]; if (!doc.groups.length) doc.plan = null; }
    touch(); paintAll();
    toast(`${g.name} removed.`, false, { label: 'Undo', fn: () => {
      doc.groups.splice(i, 0, g); doc.apart.push(...pairs);
      if (seatAt != null) { doc.plan = doc.plan || {}; doc.plan[g.name] = seatAt; }
      touch(); paintAll(); } });
  }
  function editFamily(i) {
    const g = doc.groups[i];
    const dlg = openDialog(`<header><h2>Edit family</h2>${closeBtn()}</header>
      <form class="dlg" style="padding:0" novalidate><label class="field">Family name<input class="input" name="name" maxlength="80" value="${esc(g.name)}"></label>
      <div class="frow"><div class="field">People${stepper('size', g.size, 1, 30)}</div><div class="field">Wheelchairs${stepper('wheel', g.wheelchairs, 0, 30)}</div></div>
      <label class="check"><input type="checkbox" name="elders" ${g.elders ? 'checked' : ''}><span>Grandparents in this family</span></label>
      <div class="form-error" role="alert"></div><div class="acts"><button type="button" class="btn quiet" data-close>Cancel</button><button class="btn" type="submit">Save changes</button></div></form>`);
    const f = $('form', dlg);
    f.onsubmit = e => {
      e.preventDefault();
      const n = { name: f.elements.name.value.trim(), size: parseInt(f.elements.size.value, 10), wheelchairs: parseInt(f.elements.wheel.value || '0', 10), elders: f.elements.elders.checked };
      const bad = !n.name ? 'Enter a family name.' : !(n.size >= 1 && n.size <= 30) ? 'People must be between 1 and 30.' : !(n.wheelchairs >= 0 && n.wheelchairs <= n.size) ? 'Wheelchairs cannot be more than the number of people.'
        : doc.groups.some((x, k) => k !== i && x.name.toLowerCase() === n.name.toLowerCase()) ? 'A family with this name already exists.' : '';
      if (bad) { $('.form-error', f).textContent = bad; return; }
      if (n.name !== g.name) {
        if (doc.plan && g.name in doc.plan) { doc.plan[n.name] = doc.plan[g.name]; delete doc.plan[g.name]; }
        doc.apart = doc.apart.map(p => p.map(x => x === g.name ? n.name : x));
      }
      doc.groups[i] = n; touch(); dlg.close();
      const pr = problems().length;
      say(pr ? 'bad' : 'ok', pr ? `${n.name} updated. ${pr} thing${pr > 1 ? 's' : ''} to fix: press Update seating.` : `${n.name} updated.`); paintAll();
    };
  }
  function addApart(f) {
    const err = $('#apart-err'); err.textContent = '';
    const a = f.elements.a.value.trim(), b = f.elements.b.value.trim(), names = doc.groups.map(g => g.name);
    if (!names.includes(a) || !names.includes(b)) { err.textContent = 'Choose two families from the list. Add them under Guests first if they are missing.'; return; }
    if (a === b) { err.textContent = 'Choose two different families.'; return; }
    if (doc.apart.some(p => (p[0] === a && p[1] === b) || (p[0] === b && p[1] === a))) { err.textContent = 'That rule already exists.'; return; }
    doc.apart.push([a, b]); f.reset(); touch();
    const pr = problems().length;
    say(pr ? 'bad' : 'ok', pr ? `Rule added. ${pr} thing${pr > 1 ? 's' : ''} to fix: press Update seating.` : `Rule added: ${a} and ${b} will never share a table.`); paintAll();
  }
  function resizeHall(count, seats, silent) {
    const old = doc.tables, c = count ?? old.length, s = seats ?? old[0]?.seats ?? 10;
    doc.tables = Array.from({ length: c }, (_, i) => old[i] ? { ...old[i], seats: s } : { seats: s, warm: false, draughty: false, accessible: i % 4 === 0 });
    if (doc.plan) { for (const [n, t] of Object.entries(doc.plan)) if (t >= c) delete doc.plan[n]; if (!Object.keys(doc.plan).length) doc.plan = null; }
    touch();
    if (!silent) { const pr = problems().length + unseated(doc).length; say(pr ? 'bad' : 'info', pr ? `Hall changed. ${pr} thing${pr > 1 ? 's' : ''} to fix: press Update seating.` : 'Hall updated.'); }
    paintAll();
  }
  function toggleTag(i, key) {
    const t = doc.tables[i]; t[key] = !t[key];
    if (t[key] && key === 'warm') t.draughty = false;
    if (t[key] && key === 'draughty') t.warm = false;
    touch();
    const pr = problems().length;
    say(pr ? 'bad' : 'info', pr ? `Table ${i + 1} changed. ${pr} thing${pr > 1 ? 's' : ''} to fix: press Update seating.` : doc.plan ? `Table ${i + 1} updated. Press Update seating so warm tables go to grandparents first.` : '');
    paintAll();
  }
  async function loadSample() {
    const s = sampleDoc(); Object.assign(doc, { tables: s.tables, groups: s.groups, apart: s.apart, plan: null });
    if (/^Untitled/.test(doc.name)) { doc.name = s.name; $('#title').value = doc.name; }
    touch(); ui.changed = new Set(); say('ok', '400 sample guests added. Press Generate seating.'); paintSide.shown = null; paintAll();
  }

  /* ---------- import ---------- */
  function openImport() {
    const dlg = openDialog(`<header><h2>Import a guest list</h2>${closeBtn()}</header>
      <p class="muted">Paste rows or choose a CSV file. Columns: family name, people, wheelchairs, grandparents (yes or no). The header row is optional.</p>
      <textarea class="input" id="imp-text" placeholder="Sharma family, 4, 0, yes&#10;Patel family, 3, 1, no&#10;Uncle Raj, 2"></textarea>
      <div class="row wrap"><input type="file" id="imp-file" accept=".csv,.txt,text/csv,text/plain" aria-label="Choose a CSV file"><button class="btn text sm" id="imp-tpl">Download a template</button></div>
      <div id="imp-sum" class="muted"></div>
      <div class="acts"><button class="btn quiet" data-close>Cancel</button><button class="btn" id="imp-go" disabled>Import</button></div>`, { wide: true });
    let parsed = { families: [], warnings: [] };
    const upd = () => {
      parsed = parseGuestList($('#imp-text', dlg).value, doc.groups.map(g => g.name));
      const n = parsed.families.length, people = parsed.families.reduce((s, g) => s + g.size, 0);
      $('#imp-sum', dlg).innerHTML = (n ? `<div class="notice ok">${n} ${n > 1 ? 'families' : 'family'} ready to import, ${people} guests.</div>` : $('#imp-text', dlg).value.trim() ? '<div class="notice bad">No valid rows found.</div>' : '')
        + (parsed.warnings.length ? `<div class="small" style="margin-top:8px;color:var(--bad)">${parsed.warnings.slice(0, 4).map(esc).join('<br>')}${parsed.warnings.length > 4 ? `<br>and ${parsed.warnings.length - 4} more` : ''}</div>` : '');
      $('#imp-go', dlg).disabled = !n;
    };
    $('#imp-text', dlg).oninput = upd;
    $('#imp-file', dlg).onchange = async e => { const file = e.target.files[0]; if (file) { $('#imp-text', dlg).value = await file.text(); upd(); } };
    $('#imp-tpl', dlg).onclick = () => download('guest-list-template.csv', toCSV([['Family', 'People', 'Wheelchairs', 'Grandparents'], ['Sharma family', 4, 0, 'yes'], ['Patel family', 3, 1, 'no'], ['Uncle Raj', 2, 0, 'no']]));
    $('#imp-go', dlg).onclick = async () => {
      doc.groups.push(...parsed.families); touch(); dlg.close();
      if (doc.plan) { const r = await seat({ quiet: true }); if (r) say('ok', `Imported ${parsed.families.length} families and seated them. ${r.moved ? r.moved + ' already-seated families moved.' : 'Nobody else moved.'}`); }
      else { say('ok', `Imported ${parsed.families.length} families. Press Generate seating.`); paintAll(); }
    };
  }

  /* ---------- share ---------- */
  function shareLink() { return `${location.origin}${location.pathname}#/s/${doc.shareToken}`; }
  async function openShare() {
    if (!doc.groups.length) { toast('Add families before sharing.', true); return; }
    if (!Auth.user) {
      const dlg = openDialog(`<header><h2>Share a live link</h2>${closeBtn()}</header>
        <p class="muted">A live link shows your seating plan to family and the planner, and updates as you change it. It needs an account so the plan can be stored online. Your plan moves across automatically.</p>
        <div class="acts"><button class="btn quiet" id="s-login">Log in</button><button class="btn" id="s-signup">Create free account</button></div>`);
      const after = () => { sessionStorage.setItem('shaadi.openShare', '1'); onAuthed(); };
      $('#s-login', dlg).onclick = () => { dlg.close(); openAuth('login', { reason: 'Log in to share a live link.', onSuccess: after }); };
      $('#s-signup', dlg).onclick = () => { dlg.close(); openAuth('signup', { reason: 'Create an account to share a live link. This plan will move to your account.', onSuccess: after }); };
      return;
    }
    if (local()) {
      const dlg = openDialog(`<header><h2>Save to your account first</h2>${closeBtn()}</header><p class="muted">This plan is only on this device. Save it to your account to share a live link and open it anywhere.</p>
        <div class="acts"><button class="btn quiet" data-close>Not now</button><button class="btn" id="s-move">Save to account</button></div>`);
      $('#s-move', dlg).onclick = async e => { e.currentTarget.classList.add('busy'); await moveAndReopen(); dlg.close(); };
      return;
    }
    ui.save === 'dirty' && await flush();
    const dlg = openDialog(''), body = $('.dlg', dlg);
    const paint = () => {
      body.innerHTML = `<header><h2>Share a live link</h2>${closeBtn()}</header>` + (doc.shareToken
        ? `<p class="muted">Anyone with this link can view the plan and find their table. They cannot change it. It refreshes by itself every few seconds.</p>
           <div class="linkbox"><input class="input" id="lnk" readonly value="${esc(shareLink())}" aria-label="Share link"><button class="btn" id="cp">${icon('copy', 16)} Copy</button></div>
           <div class="acts"><button class="btn danger" id="stop">Stop sharing</button><button class="btn quiet" data-close>Done</button></div>`
        : `<p class="muted">Create a link for family and your planner. They can view the plan and find their table, but they cannot edit it. You can turn the link off at any time.</p>
           <div class="acts"><button class="btn quiet" data-close>Cancel</button><button class="btn" id="mk">${icon('link', 16)} Create live link</button></div>`);
      const toggle = async on => { const b = $(on ? '#mk' : '#stop', body); b.classList.add('busy'); try { const j = await Plans.share(doc.id, on); doc.shareToken = j.shareToken || null; doc.version = j.version; paint(); } catch (e) { toast(e.message, true); b.classList.remove('busy'); } };
      $('#mk', body) && ($('#mk', body).onclick = () => toggle(true));
      $('#stop', body) && ($('#stop', body).onclick = () => toggle(false));
      $('#lnk', body) && ($('#lnk', body).onfocus = e => e.target.select());
      $('#cp', body) && ($('#cp', body).onclick = async () => { try { await navigator.clipboard.writeText(shareLink()); toast('Link copied.'); } catch { $('#lnk', body).select(); toast('Press Ctrl+C to copy the link.'); } });
    };
    paint();
  }
  async function moveAndReopen() {
    try { await flush(); const p = await Plans.moveToAccount(doc.id); ui.moved = true; sessionStorage.setItem('shaadi.openShare', '1'); toast('Plan saved to your account.'); location.hash = '#/plan/' + p.id; }
    catch (e) { toast(e.message, true); }
  }
  function onAuthed() { if (local() && sessionStorage.getItem('shaadi.openShare')) moveAndReopen(); }

  /* ---------- wiring ---------- */
  $('#title').oninput = e => { doc.name = e.target.value.slice(0, 80); touch(); };
  $('#title').onblur = e => { if (!e.target.value.trim()) { doc.name = 'Untitled wedding'; e.target.value = doc.name; touch(); } };
  $('#seat').onclick = () => seat();
  $('#fresh').onclick = async () => { if (await confirmDialog({ title: 'Start the seating over?', text: 'Every family is seated again from scratch. Many guests may move to different tables.', ok: 'Start over', danger: false })) seat({ fresh: true }); };
  $('#share').onclick = openShare;
  $$('[data-tab]', root).forEach(b => b.onclick = () => { ui.tab = b.dataset.tab; paintSide(); });
  $$('[data-exp]', root).forEach(b => b.onclick = () => {
    if (!doc.groups.length) return toast('Add families before exporting.', true);
    ({ print: () => printPlan(doc), csv: () => exportCsv(doc) })[b.dataset.exp]();
  });
  $('#hall').onclick = e => { const b = e.target.closest('[data-tag]'); if (b) toggleTag(+b.dataset.i, b.dataset.tag); };
  let findTimer;
  $('#find').oninput = e => {
    ui.find = e.target.value; paintHall(); clearTimeout(findTimer);
    findTimer = setTimeout(() => { const hit = $('.tcard.hit'); if (hit) hit.scrollIntoView({ block: 'center', behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' }); }, 150);
  };
  const onUnload = e => { if (ui.moved) return; if (ui.save === 'dirty' && local()) Plans.save(doc); else if (ui.save === 'dirty' || ui.save === 'saving') { e.preventDefault(); e.returnValue = ''; } };
  window.addEventListener('beforeunload', onUnload);
  Auth.onChange(() => { paintSave(); paintHall(); onAuthed(); });

  paintAll();
  if (action === 'import') { history.replaceState(null, '', '#/plan/' + id); openImport(); }
  if (!local() && sessionStorage.getItem('shaadi.openShare')) { sessionStorage.removeItem('shaadi.openShare'); openShare(); }
  return () => { window.removeEventListener('beforeunload', onUnload); clearTimeout(findTimer); if (ui.save === 'dirty' && !ui.moved) { if (local()) Plans.save(doc); else flush(); } };
}
