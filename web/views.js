'use strict';
/* Home, My plans, and the read-only shared view. Each returns an optional cleanup function. */

async function startPlan(kind) {
  const d = kind === 'sample' ? sampleDoc() : newDoc();
  try {
    const p = await Plans.create(d);
    location.hash = `#/plan/${p.id}` + (kind === 'import' ? '/import' : '');
  } catch (e) { toast(e.message, true); }
}

const plainTopbar = extra => `<header class="topbar">${brandHtml()}<nav class="topnav" aria-label="Main"><a href="#/plans">My plans</a></nav>
  <div class="grow"></div>${extra || ''}<div class="row" id="acct">${accountHtml()}</div></header>`;

function planCard(p) {
  const bits = [p.eventDate && fmtDate(p.eventDate), `${p.guestCount} guest${p.guestCount === 1 ? '' : 's'}`, `${p.tableCount} tables`].filter(Boolean);
  return `<article class="pcard" data-id="${esc(p.id)}">
    <h3><a href="#/plan/${esc(p.id)}">${esc(p.name)}</a></h3>
    <div class="meta">${bits.map(esc).join(', ')}</div>
    <div class="row wrap">
      <span class="chip ${p.seated ? 'ok' : ''}">${icon(p.seated ? 'check' : 'table', 13)} ${p.seated ? 'Everyone seated' : 'Not seated yet'}</span>
      <span class="chip ${p.source === 'account' ? 'brand' : ''}">${icon(p.source === 'account' ? 'cloud' : 'device', 13)} ${p.source === 'account' ? 'In your account' : 'On this device'}</span>
      ${p.shared ? `<span class="chip ok">${icon('link', 13)} Live link on</span>` : ''}
    </div>
    <div class="muted small">Edited ${timeAgo(p.updatedAt)}</div>
    <div class="acts">
      <a class="btn quiet sm" href="#/plan/${esc(p.id)}">Open</a>
      ${p.source === 'device' && Auth.user ? `<button class="btn quiet sm" data-move="${esc(p.id)}">${icon('cloud', 14)} Save to account</button>` : ''}
      <button class="btn quiet sm" data-dup="${esc(p.id)}">Duplicate</button>
      <button class="icon-btn" data-del="${esc(p.id)}" aria-label="Delete ${esc(p.name)}" style="margin-left:auto">${icon('trash')}</button>
    </div></article>`;
}
function bindPlanCards(root, reload) {
  $$('[data-dup]', root).forEach(b => b.onclick = async () => { try { await Plans.duplicate(b.dataset.dup); toast('Plan duplicated.'); reload(); } catch (e) { toast(e.message, true); } });
  $$('[data-move]', root).forEach(b => b.onclick = async () => { b.classList.add('busy'); try { await Plans.moveToAccount(b.dataset.move); toast('Saved to your account.'); reload(); } catch (e) { toast(e.message, true); b.classList.remove('busy'); } });
  $$('[data-del]', root).forEach(b => b.onclick = async () => {
    if (!await confirmDialog({ title: 'Delete this plan?', text: 'The guest list, tables and seating will be removed. This cannot be undone.' })) return;
    try { await Plans.remove(b.dataset.del); toast('Plan deleted.'); reload(); } catch (e) { toast(e.message, true); }
  });
}

/* ---------------- Home ---------------- */
function demoDoc() {
  const fam = (name, size, wheelchairs = 0, elders = false) => ({ name, size, wheelchairs, elders });
  const groups = [fam('Sharma family', 4, 0, true), fam('Patel family', 3), fam('Iyer family', 2, 0, true), fam('Reddy family', 5), fam('Nair family', 4), fam('Mehta family', 3, 1),
    fam('Uncle Raj', 2), fam('Joshi family', 4), fam('Uncle Vijay', 2), fam('Gupta family', 5), fam('Kulkarni family', 3), fam('Desai family', 2)];
  const tables = [{ warm: 1 }, { warm: 1 }, { accessible: 1 }, { draughty: 1 }, {}, { draughty: 1, accessible: 1 }].map(t => ({ seats: 8, warm: !!t.warm, draughty: !!t.draughty, accessible: !!t.accessible }));
  const at = [0, 0, 1, 1, 2, 2, 3, 3, 4, 4, 5, 5];
  return { tables, groups, apart: [['Uncle Raj', 'Uncle Vijay']], plan: Object.fromEntries(groups.map((g, i) => [g.name, at[i]])) };
}

async function renderHome(root) {
  const demo = demoDoc();
  root.innerHTML = `${plainTopbar()}
  <main class="page">
    <section class="hero">
      <div>
        <h1>Seating plans for weddings with hundreds of guests</h1>
        <p class="lede">Grandparents away from the draught, wheelchairs at accessible tables, the two uncles at different tables. Add your families and get a full plan in seconds, then fix it when a late RSVP arrives.</p>
        <div class="cta row wrap"><button class="btn lg" id="go-new">Start planning</button><button class="btn lg quiet" id="go-sample">Try 400 sample guests</button></div>
        <p class="fine">${icon('shield', 18)} Free to use with no account. Your plan is saved in this browser.</p>
      </div>
      <div class="preview" aria-label="Example seating plan">
        <div class="preview-grid">${demo.tables.map((_, i) => tableCard(demo, i, { animate: true })).join('')}</div>
        <div class="preview-note"><span class="chip warm">${icon('flame', 13)} Grandparents at warm tables</span><span class="chip">${icon('chair', 13)} Wheelchair space kept</span><span class="chip ok">${icon('check', 13)} Uncle Raj and Uncle Vijay apart</span></div>
      </div>
    </section>
    <section class="section" aria-labelledby="t-h"><h2 id="t-h">What do you want to do?</h2>
      <div class="tools">
        <button class="tool" id="t-new"><span class="ico">${icon('table', 22)}</span><h3>Start a new plan</h3><p>Set up the hall, add families, press one button.</p></button>
        <button class="tool" id="t-import"><span class="ico">${icon('upload', 22)}</span><h3>Import a guest list</h3><p>Paste or upload a CSV with family, people, wheelchairs and grandparents.</p></button>
        <button class="tool" id="t-sample"><span class="ico">${icon('sparkle', 22)}</span><h3>Try a sample wedding</h3><p>400 guests, 45 tables and two uncles to keep apart.</p></button>
        <a class="tool" href="#/plans"><span class="ico">${icon('file', 22)}</span><h3>Open my plans</h3><p>Continue a plan saved on this device or in your account.</p></a>
      </div></section>
    <section class="section" id="recent" hidden></section>
    <section class="section" aria-labelledby="r-h"><h2 id="r-h">What the planner takes care of</h2>
      <div class="rules">
        <div class="rule"><span class="ico">${icon('flame', 22)}</span><div><b>Grandparents sit somewhere warm</b><span>Never at a draughty table, and warm tables go to them first.</span></div></div>
        <div class="rule"><span class="ico">${icon('chair', 22)}</span><div><b>Wheelchairs get room</b><span>A wheelchair takes an extra seat space, at a table you marked accessible.</span></div></div>
        <div class="rule"><span class="ico">${icon('users', 22)}</span><div><b>Some people never share a table</b><span>Add as many keep-apart pairs as you need.</span></div></div>
        <div class="rule"><span class="ico">${icon('plus', 22)}</span><div><b>Late RSVPs do not reshuffle the room</b><span>New families fill gaps. Guests already seated stay where they are.</span></div></div>
      </div></section>
    <section class="account-band" id="band">
      <div><h2>Planning more than one wedding, or with family?</h2><p>An account is optional. Create one only if you want it.</p>
        <div class="row wrap" style="margin-top:18px"><button class="btn" data-act="signup" style="background:#f4b23d;color:#151a3c">Create a free account</button><button class="btn quiet" data-act="login">Log in</button></div></div>
      <ul><li>${icon('cloud')} <span>Plans saved to your account, so you can open them on any device</span></li>
        <li>${icon('link')} <span>A live link for family to view the plan, updated as you edit</span></li>
        <li>${icon('file')} <span>A list of every plan you have made, ready to duplicate for the next event</span></li></ul>
    </section>
    <footer class="foot"><span>Shaadi Seating</span><span>Plans on this device stay in this browser until you log in and save them.</span></footer>
  </main>`;
  bindAccount(root);
  $('#go-new').onclick = $('#t-new').onclick = () => startPlan('new');
  $('#go-sample').onclick = $('#t-sample').onclick = () => startPlan('sample');
  $('#t-import').onclick = () => startPlan('import');

  const load = async () => {
    const sec = $('#recent', root); if (!sec) return;
    try {
      const plans = (await Plans.list()).slice(0, 3);
      sec.hidden = !plans.length;
      sec.innerHTML = plans.length ? `<div class="row"><h2 class="grow" style="margin:0">Continue where you left off</h2><a href="#/plans">All plans</a></div><div class="cards" style="padding:16px 0 0">${plans.map(planCard).join('')}</div>` : '';
      bindPlanCards(sec, load);
    } catch { sec.hidden = true; }
  };
  load();
  const off = () => { };
  Auth.onChange(() => { if ($('#recent')) { load(); $('#band')?.classList.toggle('hide', !!Auth.user); } });
  $('#band').classList.toggle('hide', !!Auth.user);
  return off;
}

/* ---------------- My plans ---------------- */
async function renderPlans(root) {
  root.innerHTML = `${plainTopbar()}<main class="page"><div class="head-row"><h1>My plans</h1>
    <div class="row wrap"><button class="btn quiet" id="p-import">${icon('upload', 16)} Import guest list</button><button class="btn" id="p-new">${icon('plus', 16)} New plan</button></div></div>
    <div id="notice"></div><div id="list"><div class="loading">Loading your plans…</div></div></main>`;
  bindAccount(root);
  $('#p-new').onclick = () => startPlan('new');
  $('#p-import').onclick = () => startPlan('import');
  const load = async () => {
    if (!$('#list')) return;
    let plans;
    try { plans = await Plans.list(); } catch (e) { $('#list').innerHTML = `<div class="notice bad">${esc(e.message)}</div>`; return; }
    const onDevice = plans.filter(p => p.source === 'device');
    $('#notice').innerHTML = !onDevice.length ? '' : Auth.user
      ? `<div class="banner"><div class="t">${icon('device')}<div><b>${onDevice.length} plan${onDevice.length > 1 ? 's are' : ' is'} only on this device</b><div class="muted small">Save ${onDevice.length > 1 ? 'them' : 'it'} to your account to open ${onDevice.length > 1 ? 'them' : 'it'} anywhere and share a live link.</div></div></div><button class="btn" id="move-all">Save all to account</button></div>`
      : `<div class="banner"><div class="t">${icon('device')}<div><b>These plans are stored in this browser only</b><div class="muted small">Log in or create an account to keep them safe, open them on other devices and share a live link.</div></div></div><div class="row"><button class="btn quiet" data-act="login">Log in</button><button class="btn" data-act="signup">Create account</button></div></div>`;
    bindAccount($('#notice'));
    $('#move-all') && ($('#move-all').onclick = async e => {
      e.currentTarget.classList.add('busy');
      try { for (const p of onDevice) await Plans.moveToAccount(p.id); toast('All plans saved to your account.'); } catch (er) { toast(er.message, true); }
      load();
    });
    $('#list').innerHTML = plans.length ? `<div class="cards">${plans.map(planCard).join('')}</div>`
      : `<div class="empty"><h3>No plans yet</h3><p>Start with an empty hall, or load a sample wedding to see how it works.</p><div class="row wrap" style="justify-content:center"><button class="btn" id="e-new">Start a new plan</button><button class="btn quiet" id="e-sample">Try 400 sample guests</button></div></div>`;
    bindPlanCards($('#list'), load);
    $('#e-new') && ($('#e-new').onclick = () => startPlan('new'));
    $('#e-sample') && ($('#e-sample').onclick = () => startPlan('sample'));
  };
  load();
  Auth.onChange(() => load());
}

/* ---------------- Shared (read-only, live) ---------------- */
async function renderShared(root, token) {
  root.innerHTML = `<header class="topbar">${brandHtml()}<div class="grow"></div><a class="btn quiet" href="#/">Plan your own seating</a></header><main class="page" id="sv"><div class="loading">Loading the seating plan…</div></main>`;
  let doc = null, checkedAt = 0, query = '', timer, tick;
  const draw = () => {
    const sv = $('#sv'); if (!sv || !doc) return;
    const q = query.trim().toLowerCase();
    const matches = q ? doc.groups.filter(g => g.name.toLowerCase().includes(q)).slice(0, 5) : [];
    sv.innerHTML = `<div class="shared-head"><div><h1>${esc(doc.name)}</h1><div class="muted">${doc.eventDate ? esc(fmtDate(doc.eventDate)) + ', ' : ''}${totals(doc).guests} guests at ${doc.tables.length} tables</div></div>
      <div class="row wrap"><span class="live" id="liveness"></span><button class="btn quiet" id="sv-print">${icon('print', 16)} Print</button></div></div>
      <div class="finder"><div class="find" style="margin:0;width:min(320px,100%)">${icon('search')}<input class="input" id="sv-q" placeholder="Find your family name" value="${esc(query)}" aria-label="Find your family name" autocomplete="off"></div>
        <div class="grow">${q ? (matches.length ? matches.map(g => `<div class="row"><span class="big">${doc.plan[g.name] != null ? 'Table ' + (doc.plan[g.name] + 1) : 'Not seated yet'}</span><span class="muted">${esc(g.name)}</span></div>`).join('') : '<span class="muted">No family with that name.</span>') : '<span class="muted">Type a name to see which table it is.</span>'}</div></div>
      <div class="hall readonly">${doc.tables.map((_, i) => tableCard(doc, i, { query })).join('')}</div><div style="height:50px"></div>`;
    $('#sv-q').oninput = e => { query = e.target.value; const pos = e.target.selectionStart; draw(); const el = $('#sv-q'); el.focus(); el.setSelectionRange(pos, pos); };
    $('#sv-print').onclick = () => printPlan(doc);
    live();
  };
  const live = () => { const el = $('#liveness'); if (el) { el.textContent = `Live. Last changed ${timeAgo(doc.updatedAt)}`; el.classList.toggle('off', Date.now() - checkedAt > 60000); } };
  const fetchPlan = async () => {
    try {
      const p = await Api.shared(token); checkedAt = Date.now();
      if (!doc || p.updatedAt !== doc.updatedAt) { doc = { ...p, plan: p.plan && Object.keys(p.plan).length ? p.plan : null, apart: [] }; draw(); } else live();
    } catch (e) {
      if (e.status === 404) { clearInterval(timer); $('#sv').innerHTML = `<div class="empty" style="margin-top:50px"><h3>This link is no longer shared</h3><p>The owner has turned sharing off. Ask them for a new link.</p><a class="btn" href="#/">Plan your own seating</a></div>`; }
      else if (doc) live();
      else $('#sv').innerHTML = `<div class="empty" style="margin-top:50px"><h3>Cannot load the plan</h3><p>${esc(e.message)}</p><button class="btn" onclick="location.reload()">Try again</button></div>`;
    }
  };
  await fetchPlan();
  timer = setInterval(fetchPlan, 15000); tick = setInterval(live, 5000);
  const vis = () => { if (!document.hidden) fetchPlan(); };
  document.addEventListener('visibilitychange', vis);
  return () => { clearInterval(timer); clearInterval(tick); document.removeEventListener('visibilitychange', vis); };
}
