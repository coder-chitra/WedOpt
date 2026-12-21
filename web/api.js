'use strict';
/* Accounts (proxied through Flask middleware), the API client, and plan storage.
   Plans live in this browser until the person logs in; after that they live in their account. */

const CFG = window.APP_CONFIG || { apiUrl: '' };
const BASE = (CFG.apiUrl || '').replace(/\/$/, '');

const Auth = (() => {
  const KEY = 'shaadi.session';
  let s = null;
  try { s = JSON.parse(localStorage.getItem(KEY) || 'null'); } catch { s = null; }
  const listeners = [];
  const set = v => {
    s = v;
    try { v ? localStorage.setItem(KEY, JSON.stringify(v)) : localStorage.removeItem(KEY); } catch { /* private mode */ }
    listeners.forEach(f => f(s));
  };

  async function post(path, body) {
    let r;
    try { r = await fetch(BASE + path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }); }
    catch { throw new Error('Cannot reach the server. Is Flask (backend/app.py) running?'); }
    const j = await r.json().catch(() => ({}));
    if (!r.ok) throw Object.assign(new Error(j.error || 'Something went wrong.'), { code: j.code || r.status });
    return j;
  }
  function saveSession(j, prev) {
    set({
      email: j.email || prev?.email,
      idToken: j.token,
      refreshToken: j.refreshToken || prev?.refreshToken,
      exp: j.exp || (Date.now() + 3.15e10),
    });
  }

  return {
    get user() { return s; },
    onChange(f) { listeners.push(f); },
    async signUp(email, password) {
      const j = await post('/auth/signup', { email, password });
      if (j.needsConfirm) return { needsConfirm: true };
      saveSession(j);
      return { needsConfirm: false };
    },
    async confirm(email, code) { await post('/auth/confirm', { email, code: code.trim() }); },
    async resend(email) { await post('/auth/resend', { email }); },
    async login(email, password) { saveSession(await post('/auth/login', { email, password })); },
    async forgot(email) { await post('/auth/forgot', { email }); },
    async resetPassword(email, code, password) { await post('/auth/reset', { email, code: code.trim(), password }); },
    logout() { set(null); },
    reset() { listeners.length = 0; },
    async token() {
      if (!s) return null;
      if (s.refreshToken && s.exp - Date.now() < 60000) {         // refresh a minute early
        try { saveSession(await post('/auth/refresh', { refreshToken: s.refreshToken }), s); }
        catch { set(null); return null; }
      }
      return s.idToken;
    },
  };
})();

async function request(method, path, body, { auth = true } = {}) {
  const headers = { 'Content-Type': 'application/json' };
  if (auth) { const t = await Auth.token(); if (t) headers.Authorization = 'Bearer ' + t; }
  let r;
  try { r = await fetch(BASE + path, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) }); }
  catch { throw Object.assign(new Error('Cannot reach the server. Check your connection and try again.'), { status: 0 }); }
  const j = await r.json().catch(() => ({}));
  if (r.status === 401 && auth) Auth.logout();
  if (!r.ok) throw Object.assign(new Error(j.error || j.message || 'Something went wrong.'), { status: r.status });
  return j;
}

const Api = {
  solve: d => request('POST', '/solve', { tables: d.tables, groups: d.groups, apart: d.apart, previous: d.plan || {} }, { auth: false }),
  shared: token => request('GET', '/shared/' + encodeURIComponent(token), undefined, { auth: false }),
  request,
};

/* ---------- plan storage ---------- */
const Plans = (() => {
  const KEY = 'shaadi.plans';
  const readAll = () => { try { return JSON.parse(localStorage.getItem(KEY) || '{}'); } catch { return {}; } };
  const writeAll = o => { try { localStorage.setItem(KEY, JSON.stringify(o)); } catch { throw new Error('This browser cannot store the plan. Free some space or log in.'); } };
  const isLocal = id => id.startsWith('l_');
  const payload = d => ({ name: d.name, eventDate: d.eventDate, tables: d.tables, groups: d.groups, apart: d.apart, plan: d.plan || {} });
  const summary = (d, source) => ({
    id: d.id, name: d.name, eventDate: d.eventDate, updatedAt: d.updatedAt, tableCount: d.tables.length,
    guestCount: d.groups.reduce((n, g) => n + g.size, 0), seated: seatedAll(d), shared: !!d.shareToken, source });
  const fromApi = p => ({ id: p.planId, name: p.name, eventDate: p.eventDate || '', tables: p.tables, groups: p.groups,
    apart: p.apart || [], plan: p.plan && Object.keys(p.plan).length ? p.plan : null, version: p.version,
    shareToken: p.shareToken || null, updatedAt: p.updatedAt });

  return {
    isLocal,
    localCount: () => Object.keys(readAll()).length,
    async list() {
      const local = Object.values(readAll()).map(d => summary(d, 'device'));
      let cloud = [];
      if (Auth.user) {
        const j = await request('GET', '/plans');
        cloud = j.plans.map(p => ({ id: p.planId, name: p.name, eventDate: p.eventDate, updatedAt: p.updatedAt, tableCount: p.tableCount,
          guestCount: p.guestCount, seated: p.seated, shared: !!p.shareToken, source: 'account' }));
      }
      return [...cloud, ...local].sort((a, b) => b.updatedAt - a.updatedAt);
    },
    async get(id) {
      if (isLocal(id)) { const d = readAll()[id]; if (!d) throw Object.assign(new Error('Plan not found on this device.'), { status: 404 }); return d; }
      if (!Auth.user) throw Object.assign(new Error('Log in to open this plan.'), { status: 401 });
      return fromApi(await request('GET', '/plans/' + id));
    },
    async create(d) {                                          // where it goes depends on whether someone is logged in
      if (Auth.user) return fromApi(await request('POST', '/plans', payload(d)));
      const doc = { ...d, id: 'l_' + uid() + uid(), updatedAt: Date.now() };
      const all = readAll(); all[doc.id] = doc; writeAll(all); return doc;
    },
    async save(d) {
      if (isLocal(d.id)) { d.updatedAt = Date.now(); const all = readAll(); all[d.id] = d; writeAll(all); return d; }
      const j = await request('PUT', '/plans/' + d.id, { ...payload(d), version: d.version });
      d.version = j.version; d.updatedAt = j.updatedAt; return d;
    },
    async remove(id) {
      if (isLocal(id)) { const all = readAll(); delete all[id]; writeAll(all); return; }
      await request('DELETE', '/plans/' + id);
    },
    async duplicate(id) {
      const d = await this.get(id);
      return this.create({ ...d, name: d.name + ' (copy)', shareToken: null, id: undefined, version: undefined });
    },
    async moveToAccount(id) {                                  // device -> account
      const d = await this.get(id);
      const made = await request('POST', '/plans', payload(d));
      await this.remove(id);
      return fromApi(made);
    },
    async share(id, on) {
      return request(on ? 'POST' : 'DELETE', `/plans/${id}/share`);   // { shareToken, version }
    },
  };
})();
