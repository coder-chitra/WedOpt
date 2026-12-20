'use strict';
/* UI building blocks: toast, dialogs, top bar, account menu, auth dialog, table card. */

function toast(msg, bad = false, action = null) {
  let box = $('.toasts');
  if (!box) { box = document.createElement('div'); box.className = 'toasts'; box.setAttribute('role', 'status'); document.body.append(box); }
  const t = document.createElement('div'); t.className = 'toast' + (bad ? ' bad' : '');
  t.append(document.createTextNode(msg));
  if (action) {
    const b = document.createElement('button'); b.textContent = action.label; b.className = 'toast-act';
    b.onclick = () => { t.remove(); action.fn(); }; t.append(b); t.style.pointerEvents = 'auto';
  }
  box.append(t); setTimeout(() => t.remove(), action ? 7000 : bad ? 5000 : 3000);
}

function openDialog(html, { wide = false, onClose } = {}) {
  const dlg = document.createElement('dialog');
  if (wide) dlg.className = 'wide';
  dlg.innerHTML = `<div class="dlg">${html}</div>`;
  document.body.append(dlg);
  dlg.addEventListener('click', e => { if (e.target === dlg || e.target.closest('[data-close]')) dlg.close(); });
  dlg.addEventListener('close', () => { dlg.remove(); onClose && onClose(); });
  dlg.showModal();
  return dlg;
}
const closeBtn = () => `<button class="icon-btn" data-close aria-label="Close">${icon('x')}</button>`;

function confirmDialog({ title, text, ok = 'Delete', danger = true }) {
  return new Promise(res => {
    let result = false;
    const dlg = openDialog(`<header><h2>${esc(title)}</h2>${closeBtn()}</header><p class="muted">${esc(text)}</p>
      <div class="acts"><button class="btn quiet" data-close>Cancel</button><button class="btn ${danger ? 'danger' : ''}" id="yes">${esc(ok)}</button></div>`,
      { onClose: () => res(result) });
    $('#yes', dlg).onclick = () => { result = true; dlg.close(); };
  });
}

/* ---------- brand + account ---------- */
function logoMark(size = 28) {
  const dots = Array.from({ length: 8 }, (_, k) => { const a = k * Math.PI / 4;
    return `<circle cx="${14 + 10.5 * Math.cos(a)}" cy="${14 + 10.5 * Math.sin(a)}" r="2.4" fill="${k % 3 === 0 ? '#e8920c' : '#c2185b'}"/>`; }).join('');
  return `<svg width="${size}" height="${size}" viewBox="0 0 28 28" aria-hidden="true"><circle cx="14" cy="14" r="6.5" fill="#151a3c"/>${dots}</svg>`;
}
const brandHtml = () => `<a class="brand" href="#/">${logoMark()}<span>Shaadi Seating</span></a>`;

function accountHtml() {
  const u = Auth.user;
  if (!u) return `<button class="btn text" data-act="login">Log in</button><button class="btn quiet" data-act="signup">Sign up</button>`;
  return `<div class="menu-wrap"><button class="avatar" data-menu="acct" aria-haspopup="true" aria-label="Account menu">${esc(u.email[0].toUpperCase())}</button>
    <div class="menu hide" id="menu-acct" role="menu"><div class="who">Logged in as<br><b>${esc(u.email)}</b></div><hr>
    <a href="#/plans" role="menuitem">${icon('file')} My plans</a>
    <button data-act="logout" role="menuitem">${icon('logout')} Log out</button></div></div>`;
}
function bindAccount(root = document) {
  $$('[data-act=login]', root).forEach(b => b.onclick = () => openAuth('login'));
  $$('[data-act=signup]', root).forEach(b => b.onclick = () => openAuth('signup'));
  $$('[data-act=logout]', root).forEach(b => b.onclick = () => { Auth.logout(); toast('Logged out. Plans on this device are still here.'); if (!location.hash.startsWith('#/plan/l_')) location.hash = '#/'; });
}
function refreshAccount() { const el = $('#acct'); if (el) { el.innerHTML = accountHtml(); bindAccount(el); } }

/* dropdown menus: any [data-menu="x"] button toggles #menu-x */
document.addEventListener('click', e => {
  const btn = e.target.closest('[data-menu]');
  $$('.menu').forEach(m => { if (!btn || m.id !== 'menu-' + btn.dataset.menu || !m.classList.contains('hide')) m.classList.add('hide'); });
  if (btn) { const m = $('#menu-' + btn.dataset.menu); if (m) m.classList.toggle('hide'); }
});
document.addEventListener('keydown', e => { if (e.key === 'Escape') $$('.menu').forEach(m => m.classList.add('hide')); });

/* ---------- auth dialog ---------- */
function openAuth(mode = 'login', opts = {}) {
  let email = '', password = '';
  const dlg = openDialog('');
  const body = $('.dlg', dlg);
  const head = t => `<header><h2>${t}</h2>${closeBtn()}</header>`;
  const emailField = `<label class="field">Email<input class="input" name="email" type="email" autocomplete="email" required value="${esc(email)}"></label>`;
  const pwField = (label = 'Password', ac = 'current-password') => `<label class="field">${label}<input class="input" name="password" type="password" autocomplete="${ac}" required minlength="8"></label>`;
  const views = {
    login: () => `${head('Log in')}<p class="muted">${esc(opts.reason || 'Open your saved plans on any device.')}</p>
      <form class="dlg" style="padding:0">${emailField}${pwField()}<div class="form-error" role="alert"></div>
      <button class="btn lg" type="submit">Log in</button>
      <div class="alt"><button type="button" data-go="forgot">Forgot password?</button></div>
      <div class="alt">New here? <button type="button" data-go="signup">Create an account</button></div></form>`,
    signup: () => `${head('Create your account')}<p class="muted">${esc(opts.reason || 'Save plans to your account, reopen them anywhere, and share a live link. Your plans on this device can move across.')}</p>
      <form class="dlg" style="padding:0">${emailField}${pwField('Password (8+ characters, with a number)', 'new-password')}<div class="form-error" role="alert"></div>
      <button class="btn lg" type="submit">Create account</button>
      <div class="alt">Already have an account? <button type="button" data-go="login">Log in</button></div></form>`,
    confirm: () => `${head('Check your email')}<p class="muted">We sent a 6-digit code to <b>${esc(email)}</b>. Enter it to finish creating your account.</p>
      <form class="dlg" style="padding:0"><label class="field">Verification code<input class="input" name="code" inputmode="numeric" autocomplete="one-time-code" required></label>
      <div class="form-error" role="alert"></div><button class="btn lg" type="submit">Verify and log in</button>
      <div class="alt">No email? <button type="button" data-go="resend">Send a new code</button></div></form>`,
    forgot: () => `${head('Reset your password')}<p class="muted">Enter your email and we will send a code.</p>
      <form class="dlg" style="padding:0">${emailField}<div class="form-error" role="alert"></div><button class="btn lg" type="submit">Send code</button>
      <div class="alt"><button type="button" data-go="login">Back to log in</button></div></form>`,
    reset: () => `${head('Choose a new password')}<p class="muted">Enter the code we emailed to <b>${esc(email)}</b>.</p>
      <form class="dlg" style="padding:0"><label class="field">Code<input class="input" name="code" inputmode="numeric" autocomplete="one-time-code" required></label>
      ${pwField('New password', 'new-password')}<div class="form-error" role="alert"></div><button class="btn lg" type="submit">Save new password</button></form>`,
  };

  async function submit(m, f, btn, err) {
    const v = n => f.elements[n] ? f.elements[n].value.trim() : '';
    if (f.elements.email) email = v('email').toLowerCase();
    if (f.elements.password) password = f.elements.password.value;
    btn.classList.add('busy'); err.textContent = '';
    try {
      if (m === 'login') { try { await Auth.login(email, password); } catch (e) { if (e.code === 'UserNotConfirmedException') { await Auth.resend(email); return show('confirm'); } throw e; } done(); }
      else if (m === 'signup') { const r = await Auth.signUp(email, password); r.needsConfirm ? show('confirm') : done(); }
      else if (m === 'confirm') { await Auth.confirm(email, v('code')); await Auth.login(email, password); done(); }
      else if (m === 'forgot') { await Auth.forgot(email); show('reset'); }
      else if (m === 'reset') { await Auth.resetPassword(email, v('code'), password); await Auth.login(email, password); done(); }
    } catch (e) { err.textContent = e.message; }
    finally { btn.classList.remove('busy'); }
  }
  function done() { const who = Auth.user.email; password = ''; dlg.close(); toast(`Logged in as ${who}`); opts.onSuccess && opts.onSuccess(); }
  function show(m) {
    body.innerHTML = views[m]();
    const f = $('form', body);
    if (f) { f.onsubmit = e => { e.preventDefault(); submit(m, f, $('button[type=submit]', f), $('.form-error', f)); }; (f.elements.email || f.elements.code).focus(); }
    $$('[data-go]', body).forEach(b => b.onclick = async () => {
      if (f && f.elements.email) email = f.elements.email.value.trim().toLowerCase();
      if (b.dataset.go === 'resend') { try { await Auth.resend(email); toast('New code sent.'); } catch (e) { $('.form-error', body).textContent = e.message; } }
      else show(b.dataset.go);
    });
  }
  show(mode);
  return dlg;
}

/* ---------- a round table, used in the editor, shared view and home preview ---------- */
function tableSvg(t, fams, { animate = false } = {}) {
  const n = t.seats, r = Math.min(9, Math.PI * 50 / n * .8);
  const seats = [];
  fams.forEach(g => { for (let k = 0; k < g.size; k++) seats.push({ c: famColor(g.name) }); for (let k = 0; k < g.wheelchairs; k++) seats.push({ c: '#4a5070', wc: true }); });
  const dots = Array.from({ length: n }, (_, k) => {
    const a = 2 * Math.PI * k / n - Math.PI / 2, s = seats[k];
    const x = 66 + 50 * Math.cos(a), y = 66 + 50 * Math.sin(a);
    const delay = animate ? ` style="animation-delay:${(k * 40) % 600}ms;transform-origin:${x}px ${y}px"` : '';
    return s ? (s.wc ? `<rect class="seat" x="${x - r}" y="${y - r}" width="${2 * r}" height="${2 * r}" rx="3" fill="${s.c}"${delay}/>`
                     : `<circle class="seat" cx="${x}" cy="${y}" r="${r}" fill="${s.c}"${delay}/>`)
             : `<circle cx="${x}" cy="${y}" r="${r}" fill="#fff" stroke="#b4b9ce" stroke-width="1.4"/>`;
  }).join('');
  const used = seats.length, over = used > n;
  return `<svg class="round" viewBox="0 0 132 132" role="img" aria-label="${used} of ${n} seat spaces filled"><circle cx="66" cy="66" r="31" fill="#fff" fill-opacity=".75" stroke="#d6d9e7"/>${dots}
    <text x="66" y="72" text-anchor="middle" font-size="17" font-weight="700" font-family="Bricolage Grotesque,system-ui,sans-serif" fill="${over ? '#b3261e' : '#151a3c'}">${used}/${n}</text></svg>`;
}

function tableCard(d, i, o = {}) {
  const t = d.tables[i];
  const fams = d.plan ? d.groups.filter(g => d.plan[g.name] === i) : [];
  const q = (o.query || '').toLowerCase();
  const hitFam = g => q && g.name.toLowerCase().includes(q);
  const anyHit = fams.some(hitFam);
  const cls = ['tcard', t.warm && 'warm', t.draughty && 'draughty', o.flagged?.has(i) && 'flag', anyHit && 'hit', q && !anyHit && 'dim'].filter(Boolean).join(' ');
  const tg = (key, ic, label) => o.editable
    ? `<button class="tag t-${key}" data-tag="${key}" data-i="${i}" aria-pressed="${!!t[key]}" aria-label="Table ${i + 1}: ${label}" title="${label}">${icon(ic, 16)}</button>`
    : t[key] ? `<span class="tag t-${key}" aria-pressed="true" title="${label}">${icon(ic, 16)}</span>` : '';
  return `<div class="${cls}" data-table="${i}">
    <div class="thead"><b>Table ${i + 1}</b><div class="tags">${tg('warm', 'flame', 'Warm, near the heater')}${tg('draughty', 'wind', 'Draughty, near the door')}${tg('accessible', 'chair', 'Wheelchair accessible')}</div></div>
    ${tableSvg(t, fams, { animate: o.animate })}
    <div class="fams">${fams.map(g => `<div class="tf ${o.changed?.has(g.name) ? 'changed' : ''} ${hitFam(g) ? 'hit' : ''}"><span class="dot" style="background:${famColor(g.name)}"></span><span>${esc(g.name)}${g.elders ? ' ' + icon('heart', 12) : ''}${g.wheelchairs ? ' ' + icon('chair', 12) : ''}</span><span class="c">${g.size}</span></div>`).join('')}</div>
  </div>`;
}
