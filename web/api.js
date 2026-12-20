'use strict';
/* Accounts (Cognito in AWS mode, dev stand-in in local mode), the API client, and plan storage.
   Plans live in this browser until the person logs in; after that they can live in their account. */

const CFG = window.APP_CONFIG || { mode: 'local', apiUrl: '' };
const BASE = (CFG.apiUrl || '').replace(/\/$/, '');
const AWS_MODE = CFG.mode === 'aws';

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
  const jwt = t => JSON.parse(decodeURIComponent(escape(atob(t.split('.')[1].replace(/-/g, '+').replace(/_/g, '/')))));

  const MESSAGES = {
    UsernameExistsException: 'An account with this email already exists. Log in instead.',
    NotAuthorizedException: 'Email or password is not correct.',
    UserNotFoundException: 'Email or password is not correct.',
    CodeMismatchException: 'That code is not correct. Check the email and try again.',
    ExpiredCodeException: 'That code has expired. Request a new one.',
    InvalidPasswordException: 'Use at least 8 characters, including a number and a lowercase letter.',
    InvalidParameterException: 'Check the email and password and try again.',
    LimitExceededException: 'Too many attempts. Wait a few minutes and try again.',
    TooManyRequestsException: 'Too many attempts. Wait a few minutes and try again.',
  };
  async function idp(target, body) {
    let r;
    try {
      r = await fetch(`https://cognito-idp.${CFG.region}.amazonaws.com/`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-amz-json-1.1', 'X-Amz-Target': 'AWSCognitoIdentityProviderService.' + target },
        body: JSON.stringify({ ClientId: CFG.clientId, ...body }),
      });
    } catch { throw Object.assign(new Error('Cannot reach the sign-in service. Check your connection.'), { code: 'network' }); }
    const j = await r.json().catch(() => ({}));
    if (!r.ok) {
      const code = (j.__type || '').split('#').pop();
      throw Object.assign(new Error(MESSAGES[code] || j.message || 'Something went wrong. Try again.'), { code });
    }
    return j;
  }
  async function local(path, body) {
    let r;
    try { r = await fetch(BASE + path, { method: 'POST', body: JSON.stringify(body) }); }
    catch { throw new Error('Cannot reach the server. Is local_server.py running?'); }
    const j = await r.json().catch(() => ({}));
    if (!r.ok) throw Object.assign(new Error(j.error || 'Something went wrong.'), { code: r.status });
    return j;
  }
  function fromTokens(r, prev) {
    const idToken = r.IdToken, p = jwt(idToken);
    set({ email: p.email, idToken, refreshToken: r.RefreshToken || prev?.refreshToken, exp: p.exp * 1000 });
  }

  return {
    get user() { return s; },
    onChange(f) { listeners.push(f); },
    async signUp(email, password) {
      if (!AWS_MODE) { const j = await local('/auth/signup', { email, password }); set({ email: j.email, idToken: j.token, exp: Date.now() + 3.15e10 }); return { needsConfirm: false }; }
      await idp('SignUp', { Username: email, Password: password, UserAttributes: [{ Name: 'email', Value: email }] });
      return { needsConfirm: true };
    },
    async confirm(email, code) { await idp('ConfirmSignUp', { Username: email, ConfirmationCode: code.trim() }); },
    async resend(email) { await idp('ResendConfirmationCode', { Username: email }); },
    async login(email, password) {
      if (!AWS_MODE) { const j = await local('/auth/login', { email, password }); set({ email: j.email, idToken: j.token, exp: Date.now() + 3.15e10 }); return; }
      const r = await idp('InitiateAuth', { AuthFlow: 'USER_PASSWORD_AUTH', AuthParameters: { USERNAME: email, PASSWORD: password } });
      fromTokens(r.AuthenticationResult);
    },
    async forgot(email) { await idp('ForgotPassword', { Username: email }); },
    async resetPassword(email, code, password) { await idp('ConfirmForgotPassword', { Username: email, ConfirmationCode: code.trim(), Password: password }); },
    logout() { set(null); },
    reset() { listeners.length = 0; },
    async token() {
      if (!s) return null;
      if (AWS_MODE && s.exp - Date.now() < 60000) {              // refresh a minute early
        try {
          const r = await idp('InitiateAuth', { AuthFlow: 'REFRESH_TOKEN_AUTH', AuthParameters: { REFRESH_TOKEN: s.refreshToken } });
          fromTokens(r.AuthenticationResult, s);
        } catch { set(null); return null; }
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
