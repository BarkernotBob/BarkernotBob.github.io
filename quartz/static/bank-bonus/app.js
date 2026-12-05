/* =========================================================================
   Bank Bonus Tracker. index.html is the page; this module is the app, plus the
   shared helpers it imports.
   By default all data lives in this browser (localStorage). Optional GitHub
   sync stores it in the user's own private repo via their own token.
   ========================================================================= */

/* ---- Shared helpers (GAP-W5, #111) ----------------------------------------
   This is a module so it can import them. That only became possible once the
   inline on*= handlers were gone (GAP-W4, #112): a module's top-level names
   are not globals, so an `onclick="setPersonFilter(...)"` in the markup could
   not have found `setPersonFilter`.

   The local esc() this replaces did NOT escape the single quote; the shared
   one does. Read shared/text.js before reaching for it in a new place — it is
   safe for text and for quoted attribute values, and is NOT a fix for putting
   data inside an inline handler.

   starter-offers.js stays a classic script in index.html: it is
   parser-blocking, so its global is set before this deferred module runs. ---- */
import { esc } from '/static/shared/text.js';

/* ---- Public-safe storage model ---------------------------------------------
   This app is local-first: by default ALL data lives in this browser
   (localStorage) and is never sent anywhere. There is no shared sign-in and no
   third-party server in the loop — nothing routes through anyone else's
   infrastructure.

   Cross-device sync is OPTIONAL and "bring your own token": a user pastes a
   GitHub fine-grained token scoped to their OWN private data repo. That token
   is stored only in this browser and talks directly to api.github.com. No
   Cloudflare Worker, no shared OAuth App, no operator who can see your token.
   ----------------------------------------------------------------------------- */

// The Settings footer shows which build is live, so you can tell a phone isn't
// serving a cached old copy. The deploy stamps the date and commit in place of
// 'dev' (.github/workflows/deploy.yml, "Stamp the bank bonus build").
const BUILD = 'dev';

const LS = {
  get repo(){ return localStorage.getItem('bb_repo') || '' },
  set repo(v){ localStorage.setItem('bb_repo', v) },
  get token(){ return localStorage.getItem('bb_token') || '' },
  set token(v){ localStorage.setItem('bb_token', v) },
  get me(){ return localStorage.getItem('bb_me') || '' },
  set me(v){ localStorage.setItem('bb_me', v) },
  get login(){ return localStorage.getItem('bb_login') || '' },      // GitHub username (from OAuth)
  set login(v){ localStorage.setItem('bb_login', v) },
  get method(){ return localStorage.getItem('bb_method') || '' },    // 'token' (GitHub sync) or ''
  set method(v){ localStorage.setItem('bb_method', v) },
};

/* Where data is read/written:
     'local'  — this browser only (default; no account, no network)
     'github' — synced to the user's own private repo via their own token
   The token (when present) persists in localStorage indefinitely — a user
   connects once per device and stays connected until they explicitly disconnect. */
const STORE = {
  get mode(){
    const m = localStorage.getItem('bb_store_mode');
    if(m) return m;
    // Migrate installs from before local-first: if this device already has a
    // saved token + repo (an earlier connected version), keep syncing instead
    // of silently flipping to a fresh local store.
    if(localStorage.getItem('bb_token') && localStorage.getItem('bb_repo')) return 'github';
    return 'local';
  },
  set mode(v){ localStorage.setItem('bb_store_mode', v) },
};
const LKEY = path => 'bb_local_' + path;   // localStorage key for a data file

const API = 'https://api.github.com';
const DB = {};

// --------- UI helpers ---------
const $ = sel => document.querySelector(sel);
const $$ = sel => document.querySelectorAll(sel);
const el = (tag, attrs={}, html='') => {
  const e = document.createElement(tag);
  for(const k in attrs) e.setAttribute(k, attrs[k]);
  if(html !== '') e.innerHTML = html;
  return e;
};
const money = n => (n == null || isNaN(n)) ? '—' : '$' + Number(n).toLocaleString('en-US', {minimumFractionDigits: 2, maximumFractionDigits: 2});
// Money INPUT helpers: format with thousands separators (no forced decimals) for
// display in a text field, and parse back to a number tolerating "$" and commas.
function parseMoney(str){
  if(str == null) return null;
  const c = String(str).replace(/[^0-9.\-]/g, '');
  if(c === '' || c === '-' || c === '.') return null;
  const n = parseFloat(c);
  return isNaN(n) ? null : n;
}
function fmtMoneyInput(v){
  if(v == null || v === '') return '';
  const n = Number(v);
  if(isNaN(n)) return '';
  return n.toLocaleString('en-US', {minimumFractionDigits: 0, maximumFractionDigits: 2});
}
function reformatMoney(elm){ const n = parseMoney(elm.value); elm.value = (n == null ? '' : fmtMoneyInput(n)); }
// "Today" in the user's configured timezone (not the browser/UTC day), so
// date-based alerts don't roll over a day early/late.
function todayISO(){
  const tz = (typeof config !== 'undefined' && config && config.timezone) || 'America/New_York';
  try {
    return new Intl.DateTimeFormat('en-CA', {timeZone: tz, year:'numeric', month:'2-digit', day:'2-digit'}).format(new Date());
  } catch(e) {
    return new Date().toISOString().split('T')[0];
  }
}
// Shift an ISO date by N days (anchored at noon UTC to dodge DST edges).
const shiftMemo = new Map();
function shiftISO(iso, days){
  const k = iso + '|' + days;
  let v = shiftMemo.get(k);
  if(v === undefined){
    const d = new Date(iso + 'T12:00:00Z');
    d.setUTCDate(d.getUTCDate() + days);
    v = d.toISOString().split('T')[0];
    if(shiftMemo.size > 50000) shiftMemo.clear();
    shiftMemo.set(k, v);
  }
  return v;
}
// Format a stored ISO date (YYYY-MM-DD) for DISPLAY as MM/DD/YY. Storage and
// all date math stay ISO; this only affects what the user sees. Returns ''
// for empty/invalid input so callers can fall back to a placeholder.
function fmtDate(iso){
  if(!iso) return '';
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso);
  if(!m) return iso;
  return m[2] + '/' + m[3] + '/' + m[1].slice(2);
}

function toast(msg, ms=2600){
  const t = $('#toast');
  t.textContent = msg;
  t.classList.add('show');
  clearTimeout(t._t);
  t._t = setTimeout(() => t.classList.remove('show'), ms);
}

// --------- Theme (light / dark) ---------
const THEME_ICON = {
  sun: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" aria-hidden="true"><circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/></svg>',
  moon: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20 14.5A8 8 0 0 1 9.5 4a8 8 0 1 0 10.5 10.5z"/></svg>',
};
function applyTheme(){
  const stored = localStorage.getItem('bb_theme');
  const dark = stored ? stored === 'dark'
    : (window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches);
  document.documentElement.setAttribute('data-theme', dark ? 'dark' : 'light');
  const btn = $('#themeBtn');
  if(btn){ btn.innerHTML = dark ? THEME_ICON.sun : THEME_ICON.moon; btn.setAttribute('aria-label', dark ? 'Use light theme' : 'Use dark theme'); }
}
function toggleTheme(){
  const dark = document.documentElement.getAttribute('data-theme') === 'dark';
  localStorage.setItem('bb_theme', dark ? 'light' : 'dark');
  applyTheme();
}

// --------- Status pills & person tokens ---------
function statusPill(status){
  const s = (status||'').toLowerCase();
  const cls = s==='open'?'pill-open':s==='closed'||s==='declined'?'pill-closed':'pill-planned';
  return `<span class="pill ${cls}">${esc(s||'—')}</span>`;
}
// Stable color per person name, so each person reads as the same chip everywhere.
const PERSON_PALETTE = ['#0969da','#1a7f37','#9a3fb0','#bc4c00','#0a7ea3','#a8431e','#6e40c9','#2d7d46'];
function personColor(name){
  let h = 0; const s = String(name||'');
  for(let i=0;i<s.length;i++) h = (h*31 + s.charCodeAt(i)) >>> 0;
  return PERSON_PALETTE[h % PERSON_PALETTE.length];
}
function personChip(name){
  if(!name) return '';
  const initial = String(name).trim().charAt(0).toUpperCase() || '?';
  return `<span class="person-chip"><span class="person-dot" style="background:${personColor(name)}">${esc(initial)}</span>${esc(name)}</span>`;
}

// --------- Current visible tab helpers (for keyboard shortcuts) ---------
function currentTab(){
  const s = document.querySelector('.section.active');
  return s ? s.id.replace('section-','') : '';
}
function modalOpen(){ return !!document.querySelector('.modal-ov:not([data-closing])'); }

// --------- Keyboard shortcuts ---------
const TAB_KEYS = {'t':'today','a':'active','p':'planned','o':'offers','c':'calendar','r':'reports','s':'settings'};
function showShortcuts(){
  modal(`<p><strong>Keyboard shortcuts</strong></p>
    <table class="sc-table" style="width:100%;font-size:13px">
      <tr><td><kbd>T</kbd><kbd>A</kbd><kbd>P</kbd><kbd>O</kbd><kbd>C</kbd><kbd>R</kbd><kbd>S</kbd></td><td>Go to Today, Accounts, Planned accounts, Offers, Calendar, Reports, Settings</td></tr>
      <tr><td><kbd>n</kbd></td><td>New account (Accounts) or offer (Offers)</td></tr>
      <tr><td><kbd>s</kbd></td><td>Save changes (while editing an account)</td></tr>
      <tr><td><kbd>e</kbd></td><td>Edit — focus the first field (while editing an account)</td></tr>
      <tr><td><kbd>/</kbd></td><td>Focus the search box (Accounts)</td></tr>
      <tr><td><kbd>Esc</kbd></td><td>Exit a text field, close a dialog, or go back from an account</td></tr>
      <tr><td><kbd>?</kbd></td><td>Show this help</td></tr>
    </table>
    <div class="row" style="margin-top:8px;justify-content:flex-end"><button data-mval="ok">Got it</button></div>`);
}
document.addEventListener('keydown', e => {
  if(e.metaKey || e.ctrlKey || e.altKey) return;
  const activeTag = (document.activeElement && document.activeElement.tagName) || '';
  const inInput = activeTag === 'INPUT' || activeTag === 'TEXTAREA' || activeTag === 'SELECT';
  // Escape: blur focused input first; if nothing focused, close modal or go back.
  if(e.key === 'Escape'){
    if(inInput && !modalOpen()){ document.activeElement.blur(); return; }
    if(modalOpen()){ const o = document.querySelector('.modal-ov:not([data-closing])'); if(o && o._esc) o._esc(); return; }
    if(currentTab() === 'detail'){ backFromDetail(); }
    return;
  }
  // Don't hijack keys while typing or while a dialog is open.
  if(inInput || modalOpen()) return;

  const tab = currentTab();
  // Tab nav keys (TAPOCRS). In detail view, 's' means save — don't switch tabs.
  if(TAB_KEYS[e.key] && !(tab === 'detail' && (e.key === 's' || e.key === 'e'))){ show(TAB_KEYS[e.key]); return; }
  if(e.key === '?'){ showShortcuts(); return; }
  if(e.key === 'n'){
    if(tab === 'offers') addOffer();
    else if(tab === 'active' || tab === 'planned') addAccount(tab === 'active' ? 'open' : 'planned');
    return;
  }
  if(e.key === '/' && (tab === 'active' || tab === 'planned')){
    const s = document.querySelector(`#section-${tab} .search-input`); if(s){ e.preventDefault(); s.focus(); }
    return;
  }
  if(tab === 'detail'){
    if(e.key === 's'){ e.preventDefault(); saveAccountDetail(); }
    else if(e.key === 'e'){ const f = document.querySelector('#section-detail input, #section-detail select, #section-detail textarea'); if(f){ e.preventDefault(); f.focus(); } }
  }
});

function modal(innerHtml){
  return new Promise(resolve => {
    // A dialog chained straight after another: the closed one is still in the
    // page for a macrotask (see close below). Its caller has already read it.
    document.querySelectorAll('.modal-ov[data-closing]').forEach(x => x.remove());
    const o = el('div', {class:'modal-ov'});
    // Every dialog gets a close button that stays in view while its content
    // scrolls: a tall one (the opening plan) leaves little backdrop to tap.
    o.innerHTML = `<div class="modal-card" role="dialog" aria-modal="true"><div class="modal-top"><button type="button" class="modal-x" aria-label="Close dialog" title="Close">×</button></div>${innerHtml}</div>`;
    // Detach AFTER the caller has resumed, not before. Callers that collect
    // input (addAccount, addOffer) read their fields on the line after
    // `await modal(...)`; removing the overlay here left them reading `.value`
    // off null, which threw and silently created nothing. Hide it now so the
    // UI still responds instantly, resolve (the caller resumes as a microtask,
    // fields still attached), then remove on the next macrotask.
    const close = (val) => {
      if(o._done) return;
      o._done = true;
      o.style.visibility = 'hidden';
      o.style.pointerEvents = 'none';
      // It stays in the DOM for one macrotask (above), so mark it: modalOpen()
      // and the Esc handler must not find this closed overlay and treat a
      // chained modal's Escape as already handled.
      o.setAttribute('data-closing', '');
      resolve(val);
      setTimeout(() => o.remove(), 0);
    };
    o._esc = () => close(null);   // let the global Esc handler cancel this modal
    o.addEventListener('click', e => { if(e.target===o) close(null); });
    document.body.appendChild(o);
    const focusEl = o.querySelector('[autofocus]') || o.querySelector('input, select, textarea');
    // Only if focus hasn't already moved into the dialog: a late focus() would
    // pull a fast typist (or a test) back to the first field mid-entry.
    // Not on touch screens: focusing a field there pops the keyboard or a
    // date picker over the dialog before you've read it.
    const touch = window.matchMedia && matchMedia('(pointer: coarse)').matches;
    if(focusEl && !touch) setTimeout(() => { if(!o.contains(document.activeElement)) focusEl.focus(); }, 30);
    o.querySelectorAll('[data-mval]').forEach(b => b.addEventListener('click', () => close(b.getAttribute('data-mval'))));
    o.querySelectorAll('[data-mcancel]').forEach(b => b.addEventListener('click', () => close(null)));
    o.querySelector('.modal-x').addEventListener('click', () => close(null));
  });
}

function confirmModal(message, okLabel='OK', danger=false){
  return modal(`<p style="margin:0 0 14px">${esc(message)}</p>
    <div class="row"><button class="sec" data-mcancel>Cancel</button><button class="${danger?'danger':''}" data-mval="yes">${esc(okLabel)}</button></div>`)
    .then(v=>v==='yes');
}

function uid(p){ return p + '_' + Math.floor(Date.now()/1000) + '_' + Math.random().toString(36).slice(2,6); }
function b64encode(str){ return btoa(unescape(encodeURIComponent(str))); }
function b64decode(b64){ return decodeURIComponent(escape(atob(b64))); }

// --------- GitHub API ---------
function ghHeaders(){
  return {
    'Authorization': 'Bearer ' + LS.token,
    'Accept': 'application/vnd.github+json',
    'X-GitHub-Api-Version': '2022-11-28'
  };
}

/* =========================================================================
   GITHUB SYNC  (optional, bring-your-own-token — no shared server)
   The user pastes a fine-grained token scoped to their own private data repo.
   We validate it, then either pull the repo's existing data or seed the repo
   from what's already in this browser. The token lives only in localStorage.
   ========================================================================= */

// Connect this device to a GitHub data repo. On success, future reads/writes
// go to GitHub and the token persists until the user disconnects.
async function connectGitHub(repo, token){
  repo = (repo||'').trim().replace(/^https?:\/\/github\.com\//,'').replace(/\.git$/,'');
  token = (token||'').trim();
  if(!/^[\w.-]+\/[\w.-]+$/.test(repo)){ toast('Repo must look like  your-username/bank-bonus-data'); return false; }
  if(!token){ toast('Paste your GitHub token'); return false; }

  // Validate the token against this repo without committing to github mode yet.
  let who = '';
  try{
    const u = await fetch(`${API}/user`, {headers: ghHead(token)});
    if(u.ok){ who = (await u.json()).login || ''; }
    const r = await fetch(`${API}/repos/${repo}`, {headers: ghHead(token)});
    if(r.status === 404) throw new Error('Repo not found — create a private repo named bank-bonus-data first, and make sure the token can see it.');
    if(r.status === 401 || r.status === 403) throw new Error('Token rejected — check it has Contents: Read and write on this repo.');
    if(!r.ok) throw new Error('GitHub error '+r.status);
  }catch(e){ toast('Could not connect: '+(e.message||e)); return false; }

  // Commit to github mode, then reconcile data.
  LS.repo = repo; LS.token = token; LS.login = who; LS.method = 'token';
  const prevMode = STORE.mode; STORE.mode = 'github';
  try{
    const existing = await ghContents('db/config.json');   // null if the repo has no data yet
    if(existing === null){
      // Empty repo → push whatever this browser currently has (first device).
      // config.json goes last: its presence is what marks a repo as seeded, so a
      // seed cut short is redone on the next connect rather than loaded half-empty.
      await saveJson('db/accounts.json', accounts, 'Seed accounts from device');
      await saveJson('db/offers.json', offers, 'Seed offers from device');
      await saveJson('db/config.json', config, 'Seed config from device');
      toast('Connected — your data is now synced to GitHub ✓');
    } else {
      toast('Connected — loaded the data already in your repo ✓');
    }
  }catch(e){
    STORE.mode = prevMode;                                  // roll back on failure
    // Forget the half-made connection too, or a reload would start in github
    // mode against a repo whose seed never finished.
    if(prevMode !== 'github') ['bb_repo','bb_token','bb_login','bb_method'].forEach(k => localStorage.removeItem(k));
    toast('Connected but sync failed: '+(e.message||e));
    return false;
  }
  await init();
  return true;
}

// Stop syncing on this device and return to local-only. The GitHub repo keeps
// its data untouched; we just forget the token here.
async function disconnectGitHub(){
  if(!await confirmModal('Disconnect GitHub sync on this device? Your synced data stays safe in your repo; this browser switches back to its own local copy.','Disconnect',true)) return;
  localStorage.removeItem('bb_token'); localStorage.removeItem('bb_login'); localStorage.removeItem('bb_method');
  STORE.mode = 'local';
  toast('Disconnected — back to local-only');
  init();
}

// Headers for an arbitrary token (used while validating, before we store it).
function ghHead(token){
  return { 'Authorization': 'Bearer ' + token, 'Accept': 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28' };
}

async function ghContents(path){
  const r = await fetch(`${API}/repos/${LS.repo}/contents/${path}`, {headers: ghHeaders()});
  if(r.status === 404) return null;
  if(!r.ok) throw new Error(`GitHub ${r.status}`);
  return r.json();
}

async function ghPut(path, contentB64, sha, message){
  const body = { message, content: contentB64 };
  if(sha) body.sha = sha;
  const r = await fetch(`${API}/repos/${LS.repo}/contents/${path}`, {
    method: 'PUT',
    headers: ghHeaders(),
    body: JSON.stringify(body)
  });
  if(!r.ok){ const err = new Error(`Save failed ${r.status}`); err.status = r.status; throw err; }
  return r.json();
}

async function loadJson(path, fallback){
  // Local-first: read from this browser unless GitHub sync is on.
  if(STORE.mode !== 'github'){
    const raw = localStorage.getItem(LKEY(path));
    if(raw == null){
      const v = JSON.parse(JSON.stringify(fallback));
      DB[path] = {value: v, sha: null, base: null};
      return v;
    }
    const value = JSON.parse(raw);
    DB[path] = {value, sha: null, base: raw};
    return value;
  }
  try {
    const c = await ghContents(path);
    if(c === null){
      DB[path] = {value: JSON.parse(JSON.stringify(fallback)), sha: null, base: null};
      return DB[path].value;
    }
    const text = b64decode(c.content);
    const value = JSON.parse(text);
    DB[path] = {value, sha: c.sha, base: text};
    return value;
  } catch(e) {
    console.error('Error loading', path, e);
    throw e;
  }
}

// ---- Saving (issue #11) ----
// Saves to one file run one at a time, in order, so two quick saves never reuse
// the same file version. Each save sends the data as it is when its turn comes.
// On a real conflict (the file changed elsewhere since this device last read or
// wrote it) the whole list is NEVER re-sent over the newer version: this
// device's changes are merged record by record with the other change, and if
// both changed the same record, the newer data is loaded and the user is told.
// Any failure puts the screen back to what is actually saved, says so, and
// fails the saves queued behind it rather than letting them report success.
// Actions that change more than one file go through saveBatch, below, which
// writes them all in one commit or none of them (issue #17).
const DATA_VARS = {
  'db/config.json':   { get: () => config,   set: v => { config = v; } },
  'db/accounts.json': { get: () => accounts, set: v => { accounts = v; } },
  'db/offers.json':   { get: () => offers,   set: v => { offers = v; } },
};
const saveQueues = {};
const saveGen = {};   // bumped whenever a file's in-memory copy is replaced after a failure

class SaveError extends Error {
  constructor(msg){ super(msg); this.name = 'SaveError'; this.userMessage = msg; }
}

function saveJson(path, value, message){
  const gen = saveGen[path] || 0;
  const prev = saveQueues[path] || Promise.resolve();
  const run = prev.catch(() => {}).then(() => {
    if((saveGen[path] || 0) !== gen)
      throw new SaveError("Not saved, because an earlier change couldn't be saved. Please redo it.");
    return saveJsonNow(path, value, message);
  });
  saveQueues[path] = run;
  return run;
}

function currentValue(path, fallback){
  const v = DATA_VARS[path];
  return v ? v.get() : fallback;
}

function setValue(path, value){
  const v = DATA_VARS[path];
  if(v) v.set(value);
}

// Re-draw after data was replaced. The account detail form holds its own copy
// of the fields, so leave it rather than let a later Save write stale values.
function rerenderCurrent(){
  const tab = currentTab();
  if(tab === 'detail'){ show(lastTab); return; }
  const fn = RENDERERS[tab];
  if(fn) fn();
}

// Replace the in-memory copy of `path` with saved data (text) after a failure.
function replaceWithSaved(path, text, sha){
  const value = JSON.parse(text);
  setValue(path, value);
  DB[path] = {value, sha, base: text};
  saveGen[path] = (saveGen[path] || 0) + 1;
  rerenderCurrent();
}

async function saveJsonNow(path, fallbackValue, message){
  const value = currentValue(path, fallbackValue);
  const body = JSON.stringify(value, null, 2);
  if(STORE.mode !== 'github'){
    localStorage.setItem(LKEY(path), body);
    DB[path] = {value, sha: null, base: body};
    return;
  }
  const entry = DB[path] || {sha: null, base: null};
  try {
    const res = await ghPut(path, b64encode(body), entry.sha, message);
    DB[path] = {value, sha: res.content.sha, base: body};
    return;
  } catch(e) {
    const conflict = e.status === 409 || (e.status === 422 && !entry.sha);
    if(conflict) return resolveConflict(path, entry, value, body, message);
    // The write may have landed even though the reply was lost: check first.
    let c = null;
    try { c = await ghContents(path); } catch(_) {}
    const remoteText = c ? b64decode(c.content) : null;
    if(remoteText === body){
      DB[path] = {value, sha: c.sha, base: body};
      return;
    }
    if(remoteText != null){
      replaceWithSaved(path, remoteText, c.sha);
      throw new SaveError(`Couldn't save (${e.message}). Your last change was undone.`);
    }
    if(entry.base != null){
      replaceWithSaved(path, entry.base, entry.sha);
      throw new SaveError(`Couldn't save (${e.message}). Your last change was undone.`);
    }
    throw new SaveError(`Couldn't save (${e.message}). Reload to see what is saved.`);
  }
}

async function resolveConflict(path, entry, local, localText, message){
  let c;
  try { c = await ghContents(path); }
  catch(e){
    if(entry.base != null) replaceWithSaved(path, entry.base, entry.sha);
    throw new SaveError(`Couldn't save (${e.message}). Your last change was undone.`);
  }
  const remoteText = c ? b64decode(c.content) : null;
  const remote = remoteText != null ? JSON.parse(remoteText) : null;
  const base = entry.base != null ? JSON.parse(entry.base) : null;
  const merged = mergeThreeWay(base, local, remote);
  if(!merged.ok){
    // Both sides changed the same record: keep the other change, drop ours.
    if(remoteText != null) replaceWithSaved(path, remoteText, c.sha);
    throw new SaveError('This changed on another device, so I loaded the latest. Please redo your last change.');
  }
  const body = JSON.stringify(merged.value, null, 2);
  let res;
  try {
    res = await ghPut(path, b64encode(body), c ? c.sha : null, message + ' (merged)');
  } catch(e) {
    if(remoteText != null) replaceWithSaved(path, remoteText, c.sha);
    throw new SaveError(`Couldn't save (${e.message}). I loaded the latest; please redo your last change.`);
  }
  // Keep any edit made on this device while the merge was in flight: fold the
  // live data onto what was just saved, with what we sent as the common base.
  const live = currentValue(path, local);
  const folded = mergeThreeWay(JSON.parse(localText), live, merged.value);
  const next = folded.ok ? folded.value : merged.value;
  setValue(path, next);
  DB[path] = {value: next, sha: res.content.sha, base: body};
  // Redraw only when the other device's changes are visible.
  if(body !== localText) rerenderCurrent();
}

// ---- All-or-nothing saves across files (issue #17) ----
// Promoting an offer changes accounts and offers together; saving them one at a
// time could leave the account made but the offer still in the backlog. A batch
// waits behind every queued save to its files, then writes them as ONE commit
// (Git Data API: blobs -> tree -> commit -> move main), so either every file
// changes or none does. A file changed elsewhere is merged record by record as
// in a single save; a race on main is retried; a failure puts every file in the
// batch back to what is saved.
function saveBatch(paths, message){
  const gens = paths.map(p => saveGen[p] || 0);
  const prev = Promise.all(paths.map(p => (saveQueues[p] || Promise.resolve()).catch(() => {})));
  const run = prev.then(() => {
    if(paths.some((p, i) => (saveGen[p] || 0) !== gens[i]))
      throw new SaveError("Not saved, because an earlier change couldn't be saved. Please redo it.");
    return saveBatchNow(paths, message);
  });
  paths.forEach(p => { saveQueues[p] = run; });
  return run;
}

let branchCache = {repo: null, name: null};   // the data repo's default branch, per repo
async function dataBranch(){
  if(branchCache.repo !== LS.repo)
    branchCache = {repo: LS.repo, name: (await ghJson('')).default_branch || 'main'};
  return branchCache.name;
}
// Did `sha` land on the branch? True if it is the head or behind it.
async function commitLanded(sha, branch){
  let now = null;
  try { now = (await ghJson(`/git/ref/heads/${branch}`)).object.sha; } catch(_) { return false; }
  if(now === sha) return true;
  try {
    const cmp = await ghJson(`/compare/${sha}...${now}`);
    return cmp.status === 'ahead' || cmp.status === 'identical';
  } catch(_) { return false; }
}
async function ghJson(path, opts = {}){
  const r = await fetch(`${API}/repos/${LS.repo}${path}`, {cache: 'no-store', ...opts,
    headers: {...ghHeaders(), ...(opts.body ? {'Content-Type': 'application/json'} : {})}});
  if(!r.ok){ const err = new Error(`GitHub ${r.status}`); err.status = r.status; throw err; }
  return r.json();
}
const ghPost = (path, body, method = 'POST') => ghJson(path, {method, body: JSON.stringify(body)});

// Put every file in the batch back to its last saved copy after a failure. A
// file with no saved copy on this device can't be put back from memory, so
// reload everything from storage instead.
function revertBatch(paths, latest = {}){
  let reload = false;
  paths.forEach(p => {
    if(latest[p]) return replaceWithSaved(p, latest[p].text, latest[p].sha);
    const e = DB[p];
    if(e && e.base != null) return replaceWithSaved(p, e.base, e.sha);
    saveGen[p] = (saveGen[p] || 0) + 1;
    reload = true;
  });
  if(reload) setTimeout(() => init(), 0);
}

async function saveBatchNow(paths, message){
  const items = paths.map(p => { const value = currentValue(p); return {path: p, value, body: JSON.stringify(value, null, 2)}; });
  if(STORE.mode !== 'github'){
    const old = paths.map(p => localStorage.getItem(LKEY(p)));
    try { items.forEach(it => localStorage.setItem(LKEY(it.path), it.body)); }
    catch(e){
      paths.forEach((p, i) => { try { old[i] == null ? localStorage.removeItem(LKEY(p)) : localStorage.setItem(LKEY(p), old[i]); } catch(_){} });
      revertBatch(paths);
      throw new SaveError(`Couldn't save (${e.message}). Your last change was undone.`);
    }
    items.forEach(it => { DB[it.path] = {value: it.value, sha: null, base: it.body}; });
    return;
  }
  const latest = {};   // remote copies read along the way, for a revert
  try {
    const branch = await dataBranch();
    const refPath = `/git/refs/heads/${branch}`;
    for(let attempt = 0; attempt < 5; attempt++){
      if(attempt) await new Promise(r => setTimeout(r, 250 * attempt));
      const head = (await ghJson(`/git/ref/heads/${branch}`)).object.sha;
      const treeSha = (await ghJson(`/git/commits/${head}`)).tree.sha;
      const tree = await ghJson(`/git/trees/${treeSha}?recursive=1`);
      const shaAt = {};
      (tree.tree || []).forEach(e => { if(e.type === 'blob') shaAt[e.path] = e.sha; });
      // Work out what to write for each file: ours as is, or merged with a change
      // made elsewhere since this device last synced it.
      const plan = [];
      for(const it of items){
        const entry = DB[it.path] || {sha: null, base: null};
        let remoteSha = shaAt[it.path];
        if(remoteSha === undefined && tree.truncated){
          const c = await ghContents(it.path); remoteSha = c ? c.sha : undefined;
        }
        if((remoteSha || null) === (entry.sha || null)){ plan.push({...it, out: it.value, outBody: it.body}); continue; }
        let remoteValue = null;   // the file is gone on GitHub: ours stands
        if(remoteSha){
          const remoteText = b64decode((await ghJson(`/git/blobs/${remoteSha}`)).content.replace(/\n/g, ''));
          latest[it.path] = {text: remoteText, sha: remoteSha};
          remoteValue = JSON.parse(remoteText);
        }
        const merged = mergeThreeWay(entry.base != null ? JSON.parse(entry.base) : null, it.value, remoteValue);
        if(!merged.ok){
          revertBatch(paths, latest);
          throw new SaveError('This changed on another device, so I loaded the latest. Please redo your last change.');
        }
        plan.push({...it, out: merged.value, outBody: JSON.stringify(merged.value, null, 2)});
      }
      const entries = [];
      for(const f of plan){
        const blob = await ghPost('/git/blobs', {content: b64encode(f.outBody), encoding: 'base64'});
        f.blobSha = blob.sha;
        entries.push({path: f.path, mode: '100644', type: 'blob', sha: blob.sha});
      }
      const newTree = await ghPost('/git/trees', {base_tree: treeSha, tree: entries});
      const commit = await ghPost('/git/commits', {message, tree: newTree.sha, parents: [head]});
      let moved = false;
      try {
        await ghPost(refPath, {sha: commit.sha, force: false}, 'PATCH');
        moved = true;
      } catch(e) {
        if(e.status === 422 || e.status === 409) continue;   // main moved underneath us: read it again and retry
        // The commit may have landed even though the reply was lost (and other
        // commits may already sit on top of it): check before calling it failed.
        if(!(await commitLanded(commit.sha, branch))) throw e;
        moved = true;
      }
      if(moved){
        for(const f of plan){
          if(f.outBody === f.body){ DB[f.path] = {value: f.value, sha: f.blobSha, base: f.body}; continue; }
          // Merged with another device's change: keep any edit made here meanwhile.
          const live = currentValue(f.path, f.value);
          const folded = mergeThreeWay(JSON.parse(f.body), live, f.out);
          const next = folded.ok ? folded.value : f.out;
          setValue(f.path, next);
          DB[f.path] = {value: next, sha: f.blobSha, base: f.outBody};
        }
        if(plan.some(f => f.outBody !== f.body)) rerenderCurrent();
        return;
      }
    }
    throw new Error('main kept changing');
  } catch(e) {
    if(e instanceof SaveError) throw e;
    revertBatch(paths, latest);
    throw new SaveError(`Couldn't save (${e.message}). Your last change was undone.`);
  }
}

// Three-way merge of one data file. base = last copy this device synced,
// local = this device now, remote = what GitHub has now. Lists are merged by
// record id, objects (config) by top-level key. A record changed on both sides
// in different ways is a conflict; so is anything that can't be matched up.
function mergeThreeWay(base, local, remote){
  if(remote == null) return {ok: true, value: local};
  if(base == null) return {ok: false};
  const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
  const pick = (b, l, r) => {
    if(same(l, r)) return {ok: true, v: l};
    if(same(l, b)) return {ok: true, v: r};
    if(same(r, b)) return {ok: true, v: l};
    return {ok: false};
  };
  if(Array.isArray(base) && Array.isArray(local) && Array.isArray(remote)){
    const all = [...base, ...local, ...remote];
    if(all.some(x => !x || typeof x !== 'object' || x.id == null)) return {ok: false};
    const byId = arr => new Map(arr.map(x => [x.id, x]));
    const B = byId(base), L = byId(local), R = byId(remote);
    const order = [...remote.map(x => x.id), ...local.map(x => x.id).filter(id => !R.has(id))];
    const out = [];
    for(const id of new Set(order)){
      const r = pick(B.get(id), L.get(id), R.get(id));
      if(!r.ok) return {ok: false};
      if(r.v !== undefined) out.push(r.v);
    }
    return {ok: true, value: out};
  }
  const isObj = x => x && typeof x === 'object' && !Array.isArray(x);
  if(isObj(base) && isObj(local) && isObj(remote)){
    const out = {};
    for(const k of new Set([...Object.keys(remote), ...Object.keys(local), ...Object.keys(base)])){
      const r = pick(base[k], local[k], remote[k]);
      if(!r.ok) return {ok: false};
      if(r.v !== undefined) out[k] = r.v;
    }
    return {ok: true, value: out};
  }
  return {ok: false};
}

// A save that fails inside a button handler must never fail silently.
function reportSaveError(e){
  console.warn('Save problem:', e && e.message);
  toast((e && e.userMessage) || ('Something went wrong: ' + ((e && e.message) || e)), 5000);
}
window.addEventListener('unhandledrejection', (ev) => {
  if(ev.reason instanceof SaveError){ ev.preventDefault(); reportSaveError(ev.reason); }
});

// --------- Tab navigation ---------
let lastTab = 'today';

function updateAppbarUser(){
  const u = $('#appbar-user'); if(!u) return;
  if(STORE.mode === 'github'){
    const who = LS.login ? '@'+LS.login : 'synced';
    u.textContent = (LS.me ? LS.me + ' · ' : '') + who;
  } else u.textContent = '';
}

// Tab -> renderer. A fixed table, not window['render_'+tab]: this script is a
// module, so its top-level functions are NOT properties of window and a
// name-based lookup silently resolves to undefined — every tab would render
// blank. Same reasoning as the ACTIONS table at the bottom of this file: names
// that come from data resolve through a table we control, never off a global.
const RENDERERS = {
  today: render_today,
  active: render_active,
  planned: render_planned,
  offers: render_offers,
  calendar: render_calendar,
  reports: render_reports,
  settings: render_settings,
  detail: render_detail,
};

function show(tab){
  $$('.section').forEach(s => s.classList.remove('active'));
  $$('[data-tab]').forEach(b => b.classList.remove('active'));
  const section = $(`#section-${tab}`);
  if(section) {
    section.classList.add('active');
    // Planned accounts live under the Accounts tab; Settings is the gear in the
    // top bar. The detail view has no button.
    const navBtn = $(`[data-tab="${tab === 'planned' ? 'active' : tab}"]`);
    if(navBtn) navBtn.classList.add('active');
    if(tab !== 'detail'){ lastTab = tab; localStorage.setItem('bb_tab', tab); }  // remember tab across refreshes
    const fn = RENDERERS[tab];
    if(fn) fn();
  }
  updateAppbarUser();
}

// --------- Data load ---------
let config = {};
let accounts = [];
let offers = [];

// A fresh, personal-data-free starting config.
function defaultConfig(){
  return {owner:'Me', people:['Me'], paycheck:{amount:2000, firstDate:'2025-01-03', intervalDays:14, ddClearDays:21},
    taxRate:0.1675, notify:[], timezone:'America/New_York', dataVersion: DATA_VERSION};
}

// First run on this device (local mode): pre-fill the browser store with a
// generic config and the starter catalog of offers, so the app opens with
// banks to work from instead of an empty screen. Runs once, ever.
function seedLocalIfNeeded(){
  if(STORE.mode === 'github') return;
  if(localStorage.getItem('bb_seeded')) return;
  if(localStorage.getItem(LKEY('db/config.json')) == null)
    localStorage.setItem(LKEY('db/config.json'), JSON.stringify(defaultConfig(), null, 2));
  if(localStorage.getItem(LKEY('db/offers.json')) == null)
    localStorage.setItem(LKEY('db/offers.json'), JSON.stringify(typeof STARTER_OFFERS !== 'undefined' ? STARTER_OFFERS : [], null, 2));
  if(localStorage.getItem(LKEY('db/accounts.json')) == null)
    localStorage.setItem(LKEY('db/accounts.json'), '[]');
  localStorage.setItem('bb_seeded', '1');
}

// The shape of the saved data. config.dataVersion records which shape the
// files are in; migrateData() brings older data up in memory, and the next
// save writes it. Each step must be safe to run twice.
//   1: before Dec 2026.
//   2: fee waivers carry a kind ('total' for deposits, 'daily' for balances
//      when none was set; a missing kind still reads as those everywhere);
//      offers may set their own minutes (o.time) and fee.expectAvoid.
//   3: config.ignored holds per-person ignores ("<offer id>|<person>":
//      {on, terms}); the plan's old skip list (config.plan.skipped) moves there.
//      An offer may have status 'deleted' (kept so the deal scrape knows it).
const DATA_VERSION = 3;
function migrateData(){
  const from = (config && config.dataVersion) || 1;
  if(from >= DATA_VERSION) return false;
  if(from < 2){
    (offers || []).forEach(o => {
      ((o && o.fee && o.fee.avoid) || []).forEach(w => {
        if(!w || w.kind) return;
        if(w.type === 'deposit') w.kind = 'total';
        if(w.type === 'balance') w.kind = 'daily';
      });
    });
  }
  if(from < 3){
    const sk = (config.plan && config.plan.skipped) || [];
    if(sk.length){
      const ig = {...(config.ignored || {})};
      sk.forEach(k => {
        const o = (offers || []).find(x => x && x.id === String(k).split('|')[0]);
        if(o && !ig[k]) ig[k] = {on: todayISO(), terms: termsKey(o)};
      });
      config.ignored = ig;
    }
    if(config.plan) delete config.plan.skipped;
  }
  config.dataVersion = DATA_VERSION;
  return true;
}

let loadFailMsg = '';
async function loadAll(){
  loadFailMsg = '';
  try {
    config = await loadJson('db/config.json', defaultConfig());
    // Connecting always writes config.json, so a synced repo without it is the
    // wrong repo or lost its data: stop here rather than open an empty app whose
    // next save would write a blank config into it.
    if(STORE.mode === 'github' && !DB['db/config.json'].sha){
      loadFailMsg = `No data found in ${LS.repo}: db/config.json is missing. Check the repo name below.`;
      return false;
    }
    accounts = await loadJson('db/accounts.json', []);
    offers = await loadJson('db/offers.json', []);
    migrateData();
    return true;
  } catch(e) {
    toast('Error loading data: ' + e.message);
    console.error(e);
    return false;
  }
}

async function saveAccounts(msg='Update accounts'){
  await saveJson('db/accounts.json', accounts, msg);
  afterAccountsSaved();
}

function afterAccountsSaved(){
  refreshAppBadge();
}

async function saveOffers(msg='Update offers'){
  await saveJson('db/offers.json', offers, msg);
}

async function saveConfig(msg='Update config'){
  await saveJson('db/config.json', config, msg);
}

// --------- Main init ---------
let loadError = '';

async function init(){
  const main = $('#main');

  // Create all sections (only once — never destroy them, or Settings becomes
  // unreachable on a load error)
  if(!$('#section-today')) {
    main.innerHTML = `
      <div id="section-today" class="section"></div>
      <div id="section-active" class="section"></div>
      <div id="section-planned" class="section"></div>
      <div id="section-offers" class="section"></div>
      <div id="section-calendar" class="section"></div>
      <div id="section-reports" class="section"></div>
      <div id="section-settings" class="section"></div>
      <div id="section-detail" class="section"></div>
    `;
  }

  // GitHub sync is on but the token is gone (e.g. cleared) — guide to Settings.
  if(STORE.mode === 'github' && (!LS.repo || !LS.token)) {
    loadError = 'GitHub sync is on but no token is saved. Reconnect below, or it will stay local-only.';
    show('settings');
    return;
  }

  // Local-first: seed the browser store on the very first run so the app opens
  // with the starter catalog instead of an empty screen.
  seedLocalIfNeeded();

  // Load data and render. On failure, fall back to Settings (which stays
  // reachable) rather than wiping the page.
  if(await loadAll()) {
    loadError = '';
    // Reopen the tab you were last on (survives a page refresh).
    const TABS = ['today','active','planned','offers','calendar','reports','settings'];
    const saved = localStorage.getItem('bb_tab');
    show(TABS.includes(saved) ? saved : 'today');
  } else {
    loadError = loadFailMsg || (STORE.mode === 'github'
      ? 'Could not load from GitHub. Check your repo name and token below.'
      : 'Could not load your local data.');
    show('settings');
  }
}

// --------- Render functions ---------

// Shared "what's due today" computation — used by the Today screen, the app-icon
// badge, and the on-open notification nudge so they can never disagree.
// Everything due today OR overdue and not yet handled (issue #12): an item
// stays on Today, and in the badge, until it is dealt with. `late` is days past due.
function daysLate(iso, today){
  return Math.round((Date.parse(today + 'T12:00:00Z') - Date.parse(iso + 'T12:00:00Z')) / 86400000);
}
const sameBank = (a, b) => bankMatch(a.institution, b.institution);
// A passed reopen date is handled once the same person has a newer account at the
// same bank (planned, or opened after this one closed), or it was dismissed on Today.
// A dismissal covers only the reopen date it was made against, so moving that date
// later brings the item back when the new date arrives.
function reopenHandled(a){
  const d = a.dates || {};
  const reopen = reopenDate(a);
  if(a.reopenDismissedOn && a.reopenDismissedOn >= reopen) return true;
  const since = d.closed || d.declined || d.opened || reopen || '';
  return accounts.some(b => b !== a && b.person === a.person && sameBank(a, b) &&
    (b.status === 'planned' || ((b.dates && b.dates.opened) || '') > since));
}
// ---- Deadlines (issue #14) ----
// Worked out from the terms each account already stores, never stored themselves
// (except the reopen date), so editing a date or a term moves the deadline too.
function addMonthsISO(iso, months){
  const [y, m, d] = iso.split('-').map(Number);
  const t = new Date(Date.UTC(y, m - 1 + months, 1));
  const last = new Date(Date.UTC(t.getUTCFullYear(), t.getUTCMonth() + 1, 0)).getUTCDate();
  t.setUTCDate(Math.min(d, last));
  return t.toISOString().split('T')[0];
}
function deadlinesFor(a){
  const d = a.dates || {};
  const n = v => (typeof v === 'number' && v > 0) ? v : null;
  return {
    // Requirements must be met this many days after opening.
    reqDue: d.opened && n(a.daysToCompleteReq) ? shiftISO(d.opened, a.daysToCompleteReq) : null,
    // Minimum balance must be held this many days from the first deposit.
    minBalUntil: (d.firstDD || d.opened) && n(a.minBalDays) ? shiftISO(d.firstDD || d.opened, a.minBalDays) : null,
    // Same convention as the old sheet: the reopen clock runs from the bonus
    // payout (or the close date when no payout is recorded).
    reopenFrom: (d.bonusPaidOut || d.closed) && n(a.monthsTillReopen) ? addMonthsISO(d.bonusPaidOut || d.closed, a.monthsTillReopen) : null,
  };
}
// Fill in a closed account's reopen date from its terms, unless it was typed in
// by hand: a date this function set earlier (reopenAutoFrom) is kept up to date
// (or cleared when the terms no longer give one); any other date is left alone.
// Emptying a filled-in date counts as a hand edit (reopenAutoOff): it stays empty.
function fillReopenAfter(a){
  if(!a || !a.dates || a.status !== 'closed') return;
  if(!a.dates.reopenAfter && a.reopenAutoFrom){ delete a.reopenAutoFrom; a.reopenAutoOff = true; }
  if(a.reopenAutoOff) return;
  const want = deadlinesFor(a).reopenFrom;
  const auto = a.dates.reopenAfter && a.dates.reopenAfter === a.reopenAutoFrom;
  if(!want){
    if(auto){ a.dates.reopenAfter = null; delete a.reopenAutoFrom; }
    return;
  }
  if(!a.dates.reopenAfter || auto){
    a.dates.reopenAfter = want;
    a.reopenAutoFrom = want;
  }
}
// When the same person may open this bank again: the date on the account, or,
// for a closed account that was never saved since #14, the one its terms give.
// One read for Today, Offers, the cards and the daily email, so they agree.
// tools/daily_digest.py in the data repo repeats these rules for the email.
function reopenDate(a){
  const d = a.dates || {};
  if(d.reopenAfter) return d.reopenAfter;
  return a.status === 'closed' && !a.reopenAutoOff ? deadlinesFor(a).reopenFrom : null;
}
// Deadlines worth showing on Today: requirements from two weeks out until a
// month past (after that the bonus is either paid or lost), and the end of a
// minimum-balance hold from two weeks out until a week past.
function upcomingDeadlines(today){
  const out = [];
  const within = (iso, before, after) => iso && iso >= shiftISO(today, -after) && iso <= shiftISO(today, before);
  accounts.filter(a => a && a.dates && a.status === 'open').forEach(a => {
    const dl = deadlinesFor(a);
    if(!a.dates.bonusPaidOut && within(dl.reqDue, 14, 30))
      out.push({account: a, kind: 'req', date: dl.reqDue});
    if(within(dl.minBalUntil, 14, 7))
      out.push({account: a, kind: 'minbal', date: dl.minBalUntil});
  });
  return out.sort((x, y) => x.date.localeCompare(y.date));
}

// ---- Eligibility per person (issue #14) ----
// Bank names are matched loosely ("Ally Bank" = "Ally", "Langley FCU" =
// "Langley Federal Credit Union", "Navy Federal" = "Navy Federal Credit Union"),
// and an account made from an offer always matches it. A bare name matches the
// bank or the credit union of that name, but a name that says which it is keeps
// "Citizens Bank" and "Citizens FCU" apart.
// The plan compares bank names and shifts dates many thousands of times, so
// both keep what they've worked out (the results never change for an input).
const bankKeyMemo = new Map();
function bankKey(name){
  const k = String(name || '');
  let v = bankKeyMemo.get(k);
  if(!v){ v = bankKeyNow(k); if(bankKeyMemo.size > 5000) bankKeyMemo.clear(); bankKeyMemo.set(k, v); }
  return {base: v.base, kind: v.kind};
}
function bankKeyNow(name){
  let s = String(name || '').toLowerCase()
    .replace(/&/g, ' and ').replace(/[^a-z0-9 ]/g, ' ').replace(/\s+/g, ' ').trim();
  let kind = '';
  if(/\b(credit union|fcu|cu)\b/.test(s)) kind = 'cu';
  else if(/\b(bank|na|n a|national association)\b/.test(s)) kind = 'bank';
  s = s.replace(/\b(federal credit union|credit union|fcu|cu)\b/g, ' ')
    .replace(/\b(bank|na|n a|national association|the)\b/g, ' ')
    .replace(/\s+/g, ' ').trim()
    .replace(/ federal$/, '');   // "Navy Federal" is the credit union's short name
  return {base: s, kind};
}
function bankMatch(x, y){
  const a = bankKey(x), b = bankKey(y);
  if(!a.base || !b.base)
    return String(x || '').trim().toLowerCase() === String(y || '').trim().toLowerCase();
  return a.base === b.base && (a.kind === b.kind || !a.kind || !b.kind);
}
// {state, label}: 'has' (has one open or planned), 'wait' (eligible from a date),
// 'check' (had one before and the reopen rule isn't known), 'ok'.
function eligibility(offer, person, today = todayISO()){
  const mine = accounts.filter(a => a && a.person === person &&
    (a.offerId === offer.id || bankMatch(a.institution, offer.institution)));
  const live = mine.find(a => a.status === 'open' || a.status === 'planned');
  if(live) return {state: 'has', label: live.status === 'planned' ? 'planned' : 'has one open'};
  if(!mine.length) return {state: 'ok', label: 'eligible'};
  // The most recent past account decides: an older account's reopen date says
  // nothing about the lockout from a newer one. Without a date, it's unknown.
  const ended = a => { const d = a.dates || {}; return d.closed || d.declined || d.bonusPaidOut || d.opened || ''; };
  const last = [...mine].sort((x, y) => ended(x).localeCompare(ended(y))).at(-1);
  const from = reopenDate(last);
  if(from) return from > today ? {state: 'wait', label: (last.status === 'declined' ? 'declined, try again from ' : 'from ') + fmtDate(from)} : {state: 'ok', label: 'eligible again'};
  return {state: 'check', label: last.status === 'declined' ? 'declined before' : 'had one, check terms'};
}
// One line of an account's deadlines, for its card and its detail page.
function deadlineLine(a){
  const dl = deadlinesFor(a);
  const parts = [];
  if(dl.reqDue && !(a.dates || {}).bonusPaidOut) parts.push('Requirements by ' + fmtDate(dl.reqDue));
  if(dl.minBalUntil) parts.push('Keep the minimum balance until ' + fmtDate(dl.minBalUntil));
  const reopen = reopenDate(a);
  if(reopen) parts.push('Reopen after ' + fmtDate(reopen));
  return parts.length ? `<div class="deadline-line">${esc(parts.join(' · '))}</div>` : '';
}

// Who an offer is for: a business offer only for its business, a personal offer
// for everyone but a business (Isaiah, Dec 4).
function offerPeople(o){ return o && o.person ? [o.person] : personalPeople(); }
function eligibilityLine(offer, only){
  const people = only === undefined ? offerPeople(offer) : only == null ? [] : [only];
  if(!people.length) return '';
  const icon = {ok: '✓', has: '•', wait: '◷', check: '?'};
  return `<div class="elig">${people.map(p => {
    const e = eligibility(offer, p);
    return `<span class="elig-item elig-${e.state}">${icon[e.state]} ${esc(p)}: ${esc(e.label)}</span>`;
  }).join('')}</div>`;
}

// --------- Offer ranking (design agreed with Isaiah, Nov 2026) ---------
// Offers are ordered by what they pay per hour of your time: the after-tax
// bonus, less any fee paid and the after-tax savings interest the parked cash
// gives up. Paycheck and float are limits, not costs. Direct deposits stay in
// the account until it closes unless sweeping them out pays more per hour.
const RANK_DEFAULTS = {minutes: {open: 30, close: 30, transfer: 15, upkeep: 30, purchase: 1, purchaseMin: 5},
  floatLimit: 25000, savingsRate: 0.04, bonusPostDays: 30};
function rankSettings(){
  const r = config.ranking || {};
  return {...RANK_DEFAULTS, ...r, minutes: {...RANK_DEFAULTS.minutes, ...(r.minutes || {})}};
}
const dollars = n => '$' + Math.round(n || 0).toLocaleString('en-US');
// Purchases the bonus itself asks for ("20 Debits", "10 debit card purchases of $5+").
function bonusPurchases(o){
  const t = o.additionalRequirements || '';
  // No lookbehind: Safari before 16.4 can't parse one, and the whole app would
  // fail to load. The first group stands in for "not after $, a digit, , or .".
  const m = t.match(/(^|[^$\d,.])(\d+)\s*(?:[a-z]+\s+){0,2}?(debit|purchase|transaction)/i);
  if(!m || +m[2] > 100) return {count: 0, min: false};
  const at = m.index + m[1].length, len = m[0].length - m[1].length;
  const near = t.slice(Math.max(0, at - 60), at + len + 60);
  const min = /\$\s?\d+\s*(or more|\+|minimum|min\b)|(minimum of|at least|above|over|each of) \$/i.test(near) && !/balance/i.test(near);
  return {count: +m[2], min};
}
// The kinds of fee waiver the app understands (data version 2). Each has a
// "counted as" choice so the data stays structured; anything else is 'other'
// with free text. Ranking does the math for deposit, balance, purchases and
// activity; the rest cost no money or time unless fee.minutes says otherwise.
const WAIVER_TYPES = {
  deposit: {label: 'Direct deposit', kinds: {total: 'Total for the month', single: 'One deposit of at least', count: 'Number of deposits'}},
  balance: {label: 'Minimum balance', kinds: {daily: 'Lowest balance in the month', average: 'Average daily balance', statement: 'Balance at statement end'}},
  purchases: {label: 'Debit card purchases', kinds: {count: 'Number a month'}},
  activity: {label: 'Other account activity', kinds: {count: 'Number a month'}},
  age: {label: 'Age', kinds: {under: 'Under this age', over: 'This age or over'}},
  estatements: {label: 'E-statements', kinds: {}},
  product: {label: 'Another product with the bank', kinds: {}},
  other: {label: 'Other', kinds: {}},
};
function avoidLabel(w){
  if(w.type === 'balance'){
    const k = {average: 'average', statement: 'statement-end'}[w.kind] || 'daily';
    return `keep ${dollars(w.amount)} ${k} balance${w.combined ? ' across accounts' : ''}`;
  }
  if(w.type === 'deposit'){
    if(w.kind === 'single') return `one ${dollars(w.amount)} deposit a month`;
    if(w.kind === 'count') return `${w.count || 1} deposits a month${w.amount ? ' of ' + dollars(w.amount) : ''}`;
    return `${dollars(w.amount)} deposit a month`;
  }
  if(w.type === 'purchases') return `${w.count || 0} purchases a month`;
  if(w.type === 'activity') return `${w.count || 0} ${w.text || 'transactions'} a month`;
  if(w.type === 'age') return w.kind === 'over' ? `age ${w.age || '?'} or over` : `under age ${w.age || '?'}`;
  if(w.type === 'estatements') return 'e-statements';
  if(w.type === 'product') return w.text || 'another product with the bank';
  return w.text || 'other';
}
// An offer's own minutes (o.time), where set, in place of the Settings ones.
const TIME_KEYS = ['open', 'close', 'transfer', 'upkeep', 'purchase', 'purchaseMin'];
function timeOverrides(o){
  const t = (o && o.time) || {}, out = {};
  TIME_KEYS.forEach(k => { if(typeof t[k] === 'number' && t[k] >= 0) out[k] = t[k]; });
  return out;
}
// Works out each way of doing an offer (pay or avoid the fee; leave deposits
// in or sweep them out) and keeps whichever pays most per hour.
const WAIVER_UNKNOWN = new Set(['age', 'product', 'other']);
function rankOffer(o){
  const S = rankSettings(), tax = config.taxRate || 0;
  // Minutes come from Settings unless this offer sets its own (o.time).
  const M = {...S.minutes, ...timeOverrides(o)};
  const interval = (config.paycheck || {}).intervalDays || 14;
  const reqDays = o.daysToCompleteReq || 90;
  const fee = o.fee || {monthly: null, graceMonths: 0, avoid: []};
  const closeDay = Math.max(o.keepOpenDays || 0, fee.earlyCloseDays || 0, reqDays + (S.bonusPostDays || 0));
  const feeMonths = Math.max(0, Math.ceil(closeDay / 30) - (fee.graceMonths || 0));
  const dd = o.directDepositTotal || 0;
  const nd = dd ? (o.nbDeposits || (o.requiresMultipleDeposits ? 2 : 1)) : 0;
  const bonusDeps = Array.from({length: nd}, (_, k) => ({day: Math.min((k + 1) * interval, reqDays), amt: dd / nd}));
  const bal = o.minBalance || 0, balDays = o.minBalDays || reqDays;
  const purch = bonusPurchases(o);
  const atBonus = (o.bonus || 0) * (1 - tax);
  const lostPer = (S.savingsRate || 0) / 365 * (1 - tax);

  const avoid = (fee.avoid || []).filter(w => w && w.type);
  const choices = [];
  if(fee.monthly === 0 || feeMonths === 0) choices.push({how: fee.monthly === 0 ? 'no fee' : 'no fee (grace months)', cost: 0});
  else {
    // "I'll meet the waiver" (fee.expectAvoid): on keeps only the ways to
    // avoid it, off keeps only paying; unset lets the ranking pick.
    const payOk = fee.expectAvoid !== true || !avoid.length;
    const avoidOk = fee.expectAvoid !== false || fee.monthly == null;
    if(fee.monthly != null && payOk) choices.push({how: `pay ${dollars(fee.monthly * feeMonths)} in fees`, cost: fee.monthly * feeMonths});
    // Age, another product or anything else is a waiver the app can't tell
    // you qualify for, so it only counts once you've said you'll meet it.
    const reachable = w => fee.expectAvoid === true || !WAIVER_UNKNOWN.has(w.type);
    if(avoidOk) avoid.filter(reachable).forEach(w => choices.push({how: 'avoid it: ' + avoidLabel(w), avoid: w, cost: 0}));
    if(!choices.length) choices.push({how: 'fee not on file', cost: 0, unknown: true});
  }

  let best = null;
  const ways = [];
  for(const c of choices){
    const w = c.avoid || {};
    const feeBal = w.type === 'balance' ? (w.amount || 0) : 0;
    let deps = bonusDeps.slice(), extraMin = 0;
    if(w.type === 'deposit'){
      // Each fee month (after the grace months) needs a deposit of at least the
      // amount (or that many deposits, for kind 'count'); bonus deposits that
      // land that month count toward it.
      const months = Math.ceil(closeDay / 30), need = w.kind === 'count' ? Math.max(1, w.count || 1) : 1;
      for(let m = fee.graceMonths || 0; m < months; m++){
        const hits = bonusDeps.filter(d => d.amt >= (w.amount || 0) && d.day > m * 30 && d.day <= (m + 1) * 30).length;
        for(let k = hits; k < need; k++) deps.push({day: Math.min((m + 1) * 30, closeDay), amt: w.amount || 0});
      }
    }
    if(w.type === 'purchases') extraMin = Math.max(0, feeMonths * (w.count || 0) - purch.count) * (w.minAmount ? M.purchaseMin : M.purchase);
    if(w.type === 'activity') extraMin = feeMonths * (w.count || 0) * M.purchaseMin;
    if(c.avoid && fee.minutes != null) extraMin = fee.minutes * feeMonths;
    const totalDD = deps.reduce((s, d) => s + d.amt, 0);
    // The balance needed: the larger of the two while the bonus balance runs,
    // then the fee balance alone until closing.
    const d1 = Math.min(balDays, closeDay), d2 = Math.max(0, closeDay - d1);
    const need = Math.max(bal, feeBal);
    const transferIn = Math.max(0, need - totalDD);
    const inDays = transferIn * d1 + Math.max(0, feeBal - totalDD) * d2;
    const purchMin = purch.count * (purch.min ? M.purchaseMin : M.purchase);
    const base = M.open + M.close + (need ? M.upkeep : 0) + (transferIn ? M.transfer : 0) + purchMin + extraMin;
    // Day by day: leaving deposits in parks all that has arrived; sweeping
    // keeps only what has arrived up to the balance still needed that day.
    let leaveDays = 0, sweepDays = 0;
    for(let t = 1; t <= closeDay; t++){
      const arrived = deps.reduce((s, d) => s + (d.day <= t ? d.amt : 0), 0);
      leaveDays += arrived;
      sweepDays += Math.min(arrived, t <= d1 ? need : feeBal);
    }
    const modes = [{mode: 'leave', dDays: leaveDays, peak: totalDD, extra: 0}];
    if(totalDD > need){
      modes.push({mode: 'sweep', dDays: sweepDays, peak: Math.min(totalDD, need), extra: deps.length * M.transfer});
    }
    for(const md of modes){
      const dDays = md.dDays + inDays;
      const lost = dDays * lostPer;
      const minutes = base + md.extra;
      const net = atBonus - c.cost - lost;
      // What the minutes are made of, for the edit screen's breakdown.
      const parts = [['open', M.open], ['transferIn', transferIn ? M.transfer : 0], ['upkeep', need ? M.upkeep : 0],
        ['purchases', purchMin], ['waiver', extraMin], ['moveOut', md.extra], ['close', M.close]]
        .filter(([, m]) => m > 0).map(([key, min]) => ({key, min}));
      const r = {perHour: net / (Math.max(minutes, 1) / 60), net, minutes, parts, lost, paycheck: totalDD, float: md.peak + transferIn,
        transferIn, mode: md.mode, feeHow: c.how, feeAvoid: c.avoid || null, feeCost: c.cost || 0, feeUnknown: !!c.unknown, closeDay, need, feeBal, balDays: d1, extraDeps: deps.slice(bonusDeps.length)};
      ways.push(r);
      if(!best || r.perHour > best.perHour) best = r;
    }
  }
  best.ways = ways;
  best.missingTerms = !dd && !bal && !(o.additionalRequirements || '').trim();
  return best;
}
// Cash sitting in open accounts today: deposits in so far (they stay until
// closing), or the required balance if that's more.
function floatHeld(a, today = todayISO()){
  const plan = a.ddPlan || [], d = a.dates || {};
  const ddIn = plan.length ? plan.filter(x => x.payrollDate && x.payrollDate <= today).reduce((t, x) => t + (x.amount || 0), 0)
    : (d.firstDD && d.firstDD <= today ? (a.directDepositTotal || 0) : 0);
  return Math.max(ddIn, a.minBalance || 0);
}
function floatInUse(today = todayISO()){
  return accounts.filter(a => a && a.status === 'open').reduce((s, a) => s + floatHeld(a, today), 0);
}
// When an open or planned account is expected to close and free its cash: its
// close date if set, otherwise when the ranking expects it to close.
function floatEnd(a){
  const d = a.dates || {};
  const start = d.opened || d.plannedOpen;
  return d.closed || (start ? shiftISO(start, rankOffer(a).closeDay) : null);
}
// Where the float stands (Isaiah, Dec 4): what each open account holds now,
// when it frees up, and the peak ahead with planned accounts counted.
function floatCardHTML(){
  const today = todayISO(), S = rankSettings();
  const used = floatInUse(today), limit = S.floatLimit;
  const rows = accounts.filter(a => a && a.status === 'open')
    .map(a => ({a, held: floatHeld(a, today), end: floatEnd(a)}))
    .filter(x => x.held > 0)
    .sort((x, y) => String(x.end || '9999').localeCompare(String(y.end || '9999')));
  const pct = limit > 0 ? Math.min(100, Math.round(used / limit * 100)) : 0;
  const days = (planSettings().horizonDays || 182);
  const F = floatSchedule(today, days);
  let peak = 0, peakAt = 0;
  for(let t = 0; t < F.length; t++) if(F[t] > peak + 0.005){ peak = F[t]; peakAt = t; }
  const over = used > limit + 0.005;
  let html = `<div class="card float-card">
    <div class="card-header">Float: ${dollars(used)} of ${dollars(limit)}</div>
    <div class="float-bar${over ? ' float-over' : ''}"><div style="width:${pct}%"></div></div>
    <p class="float-sum">${over ? `${dollars(used - limit)} over your limit` : `${dollars(limit - used)} free`} · ${rows.length} account${rows.length === 1 ? '' : 's'} holding cash${peak > 0.5 ? ` · with planned accounts it peaks at ${dollars(peak)} on ${esc(fmtDate(shiftISO(today, peakAt)))}` : ''}</p>`;
  if(!rows.length) html += `<p class="float-sum">No open account is holding cash right now.</p>`;
  rows.forEach(({a, held, end}) => {
    const when = !end ? 'no close date' : end < today ? `was due to close ${fmtDate(end)}` : `frees up ${fmtDate(end)}`;
    html += `<div class="list-item clickable" data-action="editAccount" data-a1="${esc(a.id)}"><div><strong>${esc(a.institution)}</strong> (${esc(a.person)})<br><span style="font-size:12px;color:var(--muted)">${esc(when)}</span></div><div style="display:flex;align-items:center;gap:8px"><span class="money">${dollars(held)}</span><span style="color:var(--faint);font-size:18px">›</span></div></div>`;
  });
  return html + '</div>';
}
function showFloat(){
  modal(`${floatCardHTML()}<div class="row" style="justify-content:flex-end"><button class="sec" data-mcancel>Close</button></div>`);
}
// People who open personal accounts: everyone but a business. An offer with no
// person is a personal one, so a business being "eligible" doesn't count.
// Where an offer can be opened (wish-list #6). offer.states lists two-letter
// codes; none means anywhere, or not known. config.state is where you live.
const US_STATES = ['AL','AK','AZ','AR','CA','CO','CT','DE','DC','FL','GA','HI','ID','IL','IN','IA','KS','KY','LA','ME','MD','MA','MI','MN','MS','MO','MT','NE','NV','NH','NJ','NM','NY','NC','ND','OH','OK','OR','PA','RI','SC','SD','TN','TX','UT','VT','VA','WA','WV','WI','WY'];
function parseStates(text){
  const out = [];
  String(text || '').toUpperCase().split(/[^A-Z]+/).forEach(c => { if(US_STATES.includes(c) && !out.includes(c)) out.push(c); });
  return out;
}
function outOfState(o){
  const st = Array.isArray(o.states) ? o.states : [];
  return !!config.state && st.length > 0 && !st.includes(config.state);
}
function personalPeople(){ return (config.people || []).filter(p => !/business/i.test(p)); }
// An offer whose end date (offer.expires) has passed can't be opened any more.
function offerEnded(o, today = todayISO()){ return !!(o && o.expires) && o.expires < today; }
// When the offer ends, on its card (Isaiah, Dec 4). Two weeks or less is a warning.
// When an offer's terms were last checked on the bank's own page (his ask,
// Dec 4): the checked date, else the date the scrape read the page, else the
// date it was added (in a scraped offer's id, or an app-made offer's id). Two months on, it's due for the weekly recheck.
const RECHECK_DAYS = 60;
function offerChecked(o){
  if(!o) return null;
  if(o.checked) return o.checked;
  if(o.source && /^\d{4}-\d{2}-\d{2}$/.test(o.source.read || '')) return o.source.read;
  const m = /_(\d{4})(\d{2})(\d{2})$/.exec(o.id || '');
  if(m) return `${m[1]}-${m[2]}-${m[3]}`;
  // An offer added in the app: its id carries the time it was made.
  const t = /^offer_(\d{10})_/.exec(o.id || '');
  return t ? new Date(Number(t[1]) * 1000).toISOString().slice(0, 10) : null;
}
function recheckDue(o, today = todayISO()){
  const c = offerChecked(o);
  return !c || isoDiff(c, today) > RECHECK_DAYS;
}
function checkedLine(o){
  const c = offerChecked(o);
  return `<div class="rank-checked${recheckDue(o) ? ' rank-ends-soon' : ''}">${c ? `Terms checked ${esc(fmtDate(c))}` : 'Terms not checked yet'}${recheckDue(o) ? ' · due for a recheck' : ''}</div>`;
}
function endsLine(o, today = todayISO()){
  if(!o || !o.expires) return `<div class="rank-ends">No end date on file</div>`;
  const left = isoDiff(today, o.expires);
  if(left < 0) return `<div class="rank-ends rank-ends-soon">Ended ${esc(fmtDate(o.expires))}</div>`;
  const when = left === 0 ? 'today' : left === 1 ? 'tomorrow' : `in ${left} days`;
  return `<div class="rank-ends${left <= 14 ? ' rank-ends-soon' : ''}">Ends ${esc(fmtDate(o.expires))} (${when})</div>`;
}
// 0 can open now · 1 terms missing · 2 waiting to reopen · 3 already have one
// · 4 everyone has had one and no reopen date is known · 5 not in your state
// · 6 the offer has ended.
function offerGroup(o, r){
  if(offerEnded(o)) return 6;
  if(outOfState(o)) return 5;
  const st = offerPeople(o).map(p => eligibility(o, p).state);
  if(!st.length || st.includes('ok')) return r.missingTerms ? 1 : 0;
  if(st.includes('wait')) return 2;
  return st.includes('has') ? 3 : 4;
}
// The same groups for one person's card (each offer has a card per person,
// Isaiah, Dec 5).
function personGroup(o, r, p){
  if(offerEnded(o)) return 6;
  if(outOfState(o)) return 5;
  const st = p == null ? 'ok' : eligibility(o, p).state;
  if(st === 'ok') return r.missingTerms ? 1 : 0;
  return st === 'wait' ? 2 : st === 'has' ? 3 : 4;
}

// Ignore is per person (Isaiah, Dec 5): ignoring an offer for one person keeps
// the other's card. It's kept in config.ignored with the terms as they were;
// when the money or a requirement changes, the offer comes back with a note.
function termsKey(o){
  const f = (o && o.fee) || {};
  const n = v => v == null || v === '' ? null : v;
  return JSON.stringify([n(o.bonus), n(o.directDepositTotal), n(o.nbDeposits), n(o.minBalance), n(o.minBalDays),
    n(o.daysToCompleteReq), n(o.keepOpenDays), o.additionalRequirements || '',
    n(f.monthly), n(f.graceMonths), (f.avoid || []).map(w => JSON.stringify(Object.keys(w || {}).sort().map(k => [k, w[k]]))),
    n(f.earlyCloseFee), n(f.earlyCloseDays)]);
}
function ignoreKey(o, p){ return o.id + '|' + (p == null ? '' : p); }
// null, {active, on} while the terms are the same, or {changed, on} once they moved.
function ignoreState(o, p){
  const ig = (config.ignored || {})[ignoreKey(o, p)];
  if(!ig) return null;
  return ig.terms === termsKey(o) ? {active: true, on: ig.on} : {changed: true, on: ig.on};
}
const isIgnored = (o, p) => !!(ignoreState(o, p) || {}).active;
async function ignoreOffer(offerId, person){
  const o = offers.find(x => x.id === offerId);
  if(!o) return;
  config.ignored = {...(config.ignored || {}), [ignoreKey(o, person)]: {on: todayISO(), terms: termsKey(o)}};
  await saveConfig('Ignore ' + o.institution + (person ? ' for ' + person : ''));
  render_offers();
  toast(o.institution + ' ignored' + (person ? ' for ' + person : ''));
}
async function unignoreOffer(offerId, person){
  const o = offers.find(x => x.id === offerId);
  if(!o) return;
  const ig = {...(config.ignored || {})};
  delete ig[ignoreKey(o, person)];
  config.ignored = ig;
  await saveConfig('Bring back ' + o.institution + (person ? ' for ' + person : ''));
  render_offers();
  toast(o.institution + ' is back in your offers');
}

// --------- Opening plan (the recommendation engine, agreed Nov 26) ---------
// Goes down the ranked offers and gives each the earliest opening date, within
// the plan's horizon, where its deposits fit the paydays (what other accounts
// already take is set aside) and the cash parked across all accounts stays
// under the float limit on every day. Business offers aren't planned: they
// don't run on your paycheck.
const PLAN_DEFAULTS = {horizonDays: 182, perPeriod: 3};
function planSettings(){ return {...PLAN_DEFAULTS, ...(config.plan || {})}; }
const isoDiff = (a, b) => Math.round((Date.parse(b + 'T12:00:00Z') - Date.parse(a + 'T12:00:00Z')) / 86400000);
function planPeople(){
  const P = config.plan && Array.isArray(config.plan.people) ? config.plan.people : null;
  return P || personalPeople();
}
// Cash an existing open or planned account holds on each day from `today`,
// as an array indexed by days from today. Deposits stay until it closes; a
// required balance is held from opening. With no close date, it closes when
// the ranking expects it to, or within a pay period if that's already past.
function floatSchedule(today, days){
  const F = new Float64Array(days);
  const interval = (config.paycheck || {}).intervalDays || 14;
  const clear = (config.paycheck || {}).ddClearDays;
  accounts.forEach(a => {
    if(!a || (a.status !== 'open' && a.status !== 'planned')) return;
    const d = a.dates || {};
    const start = d.opened || d.plannedOpen;
    if(!start) return;
    let end = d.closed || shiftISO(start, rankOffer(a).closeDay);
    if(end < today) end = shiftISO(today, interval);
    let deps = (a.ddPlan || []).filter(x => x.payrollDate).map(x => ({day: x.payrollDate, amt: x.amount || 0}));
    if(!deps.length && (a.directDepositTotal || 0) > 0)
      deps = [{day: d.firstDD || paycheckDates(shiftISO(start, clearDaysFor(a)) > today ? shiftISO(start, clearDaysFor(a)) : today, 1)[0], amt: a.directDepositTotal}];
    const from = Math.max(0, isoDiff(today, start)), to = Math.min(days - 1, isoDiff(today, end));
    for(let t = from; t <= to; t++){
      const iso = shiftISO(today, t);
      const inSoFar = deps.reduce((s, x) => s + (x.day <= iso ? x.amt : 0), 0);
      F[t] += Math.max(inSoFar, a.minBalance || 0);
    }
  });
  return F;
}
// The deposits an offer opened on `open` would take, under the same rules as
// deposit planning: first payday at least ddClearDays after opening, last by
// the requirement deadline, total split into its deposits, each no more than
// what's left of that paycheck. Null if it can't reach its total in time.
function planDepositsFor(o, open, alloc){
  const need = o.directDepositTotal || 0;
  if(!need) return [];
  const clear = (config.paycheck || {}).ddClearDays;
  const first = paycheckDates(shiftISO(open, typeof clear === 'number' ? clear : 21), 1)[0];
  const end = shiftISO(open, o.daysToCompleteReq || 90);
  const n = o.nbDeposits > 1 ? Math.floor(o.nbDeposits) : (o.requiresMultipleDeposits ? 2 : 1);
  const cents = v => Math.round(v * 100) / 100;
  const per = cents(need / n);
  const out = [];
  let remaining = need;
  for(const d of paycheckDates(first, 40)){
    if(remaining <= 0 || d > end) break;
    const free = cents(paycheckAmountOn(d) - (alloc.get(d) || 0));
    const amt = cents(Math.min(remaining, free, out.length < n - 1 ? per : remaining));
    if(amt <= 0) continue;
    out.push({payrollDate: d, amount: amt});
    remaining = cents(remaining - amt);
  }
  return remaining > 0 ? null : out;
}
// Cash a planned offer would hold each day after opening (index 0 = opening day).
function offerFloat(r, deps, open){
  const len = r.closeDay + 1;
  const f = new Float64Array(len);
  const held = r.transferIn ? r.need : 0;
  const days = deps.map(x => ({t: isoDiff(open, x.payrollDate), amt: x.amount})).sort((a, b) => a.t - b.t);
  let arrived = 0, k = 0;
  for(let t = 0; t < len; t++){
    while(k < days.length && days[k].t <= t) arrived += days[k++].amt;
    const kept = r.mode === 'sweep' ? Math.min(arrived, t <= r.balDays ? r.need : r.feeBal) : arrived;
    f[t] = Math.max(kept, held);
  }
  return f;
}
function planKey(o, p){ return o.id + '|' + p; }
// Places candidates in the order given, each at the earliest payday that fits
// its eligibility, the per-period limit, the paychecks left and the float limit,
// and before its offer ends. Starts from copies of the float and paycheck use
// that existing accounts already claim, so it can be run again in another order.
function placeInOrder(order, ctx){
  const {today, H, span, interval, PS, S} = ctx;
  const F = ctx.F0.slice(), alloc = new Map(ctx.alloc0);
  const taken = [], items = [], notFit = [], notEligible = [];
  for(const c of order){
    const {o, r, p} = c;
    if(taken.some(t => t.person === p && bankMatch(t.institution, o.institution))) continue;
    let placed = null, everEligible = false;
    for(let t0 = 0; t0 <= H && !placed; t0 += interval){
      const open = shiftISO(today, t0);
      if(o.expires && open > o.expires) break;   // must open before the offer ends
      const e = eligibility(o, p, open);
      if(e.state !== 'ok') continue;
      everEligible = true;
      // No more than perPeriod new accounts in one pay period.
      if(items.filter(x => x.open === open).length >= PS.perPeriod) continue;
      const deps = planDepositsFor(o, open, alloc);
      if(!deps) continue;
      const extra = (r.extraDeps || []).map(x => ({payrollDate: shiftISO(open, x.day), amount: x.amt}));
      const f = offerFloat(r, deps.concat(extra), open);
      let fits = true;
      for(let t = 0; t < f.length && t0 + t < span; t++) if(F[t0 + t] + f[t] > S.floatLimit + 0.005){ fits = false; break; }
      if(!fits) continue;
      placed = {open, deps, f, t0};
    }
    if(!placed){ (everEligible ? notFit : notEligible).push(c); continue; }
    placed.deps.forEach(x => alloc.set(x.payrollDate, (alloc.get(x.payrollDate) || 0) + x.amount));
    for(let t = 0; t < placed.f.length && placed.t0 + t < span; t++) F[placed.t0 + t] += placed.f[t];
    taken.push({person: p, institution: o.institution});
    items.push({key: planKey(o, p), offer: o, person: p, r, open: placed.open, deps: placed.deps,
      peak: placed.f.reduce((m, v) => Math.max(m, v), 0)});
  }
  return {items, notFit, notEligible, F, net: items.reduce((s, x) => s + x.r.net, 0)};
}
// The plan is the same until the data or the day changes, and it takes a moment
// to work out, so the last one is kept.
let planMemo = null;
function buildPlan(today = todayISO(), H = planSettings().horizonDays){
  const sig = today + '|' + H + '|' + JSON.stringify([config, accounts, offers]);
  if(planMemo && planMemo.sig === sig) return planMemo.plan;
  const plan = buildPlanNow(today, H);
  planMemo = {sig, plan};
  return plan;
}
function buildPlanNow(today, H){
  const S = rankSettings(), PS = planSettings();
  const span = H + 800;   // room for the longest account to close
  const alloc0 = new Map();
  accounts.forEach(a => (a.ddPlan || []).forEach(x => { if(x.payrollDate) alloc0.set(x.payrollDate, (alloc0.get(x.payrollDate) || 0) + (x.amount || 0)); }));
  const ctx = {today, H, span, PS, S, F0: floatSchedule(today, span), alloc0,
    interval: (config.paycheck || {}).intervalDays || 14};
  const people = planPeople();
  const cands = [];
  offers.filter(o => o.status === 'backlog').forEach(o => {
    const r = rankOffer(o);
    if(r.missingTerms || r.perHour <= 0 || outOfState(o) || offerEnded(o, today)) return;
    (o.person ? [o.person] : people).forEach(p => {
      if(!people.includes(p) || isIgnored(o, p)) return;
      cands.push({o, r, p});
    });
  });
  // Best $/hr first. An offer that would end before its turn then gets a chance
  // to move ahead (his rule, Dec 4): it goes in the latest spot that still lets
  // every offer in the plan that has an end date open before it. Offers with no
  // end date can wait, even past this plan's horizon. When no spot keeps them
  // all, the plan with more total dollars wins.
  cands.sort((x, y) => y.r.perHour - x.r.perHour);
  let order = cands.slice();
  let best = placeInOrder(order, ctx);
  const moved = new Set();
  const keyOf = c => planKey(c.o, c.p);
  const lastDay = shiftISO(today, H);
  for(const c of best.notFit.filter(c => c.o.expires && c.o.expires >= today)){
    if(best.items.some(x => x.key === keyOf(c))) continue;
    if(!placeInOrder([c], ctx).items.length) continue;   // can't fit even alone
    const pos = new Map(order.map((x, i) => [keyOf(x), i]));
    const mine = pos.get(keyOf(c));
    // Offers that must stay in the plan: those with an end date inside its horizon.
    const mustKeep = best.items.filter(x => x.offer.expires && x.offer.expires <= lastDay).map(x => x.key);
    // Spots to try: just ahead of each planned offer ranked above it that opens
    // before it ends (those hold the paydays it needs), latest spot first.
    const rest = order.filter(x => x !== c);
    const spots = [];
    best.items.forEach(x => { const i = pos.get(x.key); if(i < mine && x.open <= c.o.expires) spots.push(i); });
    spots.sort((a, b) => b - a);
    let keep = null, richer = null;
    for(const i of spots.slice(0, 8)){
      const tryOrder = rest.slice(0, i).concat([c], rest.slice(i));
      const res = placeInOrder(tryOrder, ctx);
      if(!res.items.some(x => x.key === keyOf(c))) continue;
      if(mustKeep.every(k => res.items.some(x => x.key === k))){ keep = {order: tryOrder, res}; break; }
      if(res.net > best.net + 0.005 && (!richer || res.net > richer.res.net)) richer = {order: tryOrder, res};
    }
    const pick = keep || richer;
    if(pick){ order = pick.order; best = pick.res; moved.add(keyOf(c)); }
  }
  const {items, notFit, notEligible, F} = best;
  items.forEach(x => { if(moved.has(x.key)) x.movedUp = true; });
  items.sort((x, y) => x.open.localeCompare(y.open) || y.r.perHour - x.r.perHour);
  let peak = 0, peakDay = 0;
  for(let t = 0; t <= H; t++) if(F[t] > peak){ peak = F[t]; peakDay = t; }
  return {items, notFit, notEligible, peak, peakOn: shiftISO(today, peakDay), horizon: H,
    net: items.reduce((s, x) => s + x.r.net, 0), minutes: items.reduce((s, x) => s + x.r.minutes, 0)};
}

// The dates the plan covers (his ask, Dec 4): a few presets or any from/to,
// kept in this browser. A preset moves with the calendar; the default is today
// through the plan's months ahead (Settings).
const PLAN_RANGE_KEY = 'bb_plan_range';
function planRangePick(){
  try { return JSON.parse(localStorage.getItem(PLAN_RANGE_KEY) || 'null'); } catch(_){ return null; }
}
function planRange(today = todayISO()){
  const p = planRangePick() || {}, y = +today.slice(0, 4);
  const isDate = d => /^\d{4}-\d{2}-\d{2}$/.test(d || '');
  if(p.kind === 'months' && p.n > 0) return {from: today, to: shiftISO(today, Math.round(p.n * 30.4)), kind: 'm' + p.n};
  if(p.kind === 'year' && (p.y === 0 || p.y === 1)) return {from: (y + p.y) + '-01-01', to: (y + p.y) + '-12-31', kind: 'y' + p.y};
  if(p.kind === 'custom' && isDate(p.from) && isDate(p.to) && p.from <= p.to) return {from: p.from, to: p.to, kind: 'custom'};
  return {from: today, to: shiftISO(today, planSettings().horizonDays), kind: ''};
}
// What the accounts opened in those dates pay before tax, whether or not the
// bonus has posted yet: ones already opened, planned ones and the plan's
// suggestions. A fee the cheapest way of doing an offer pays comes off.
function bonusBeforeTax(x){
  const r = rankOffer(x) || {};
  return Math.max(0, (x.bonus || 0) - (r.feeCost || 0));
}
function planWindow(today = todayISO()){
  const R = planRange(today);
  const inR = d => !!d && d >= R.from && d <= R.to;
  const P = R.to > today ? buildPlan(today, Math.max(14, isoDiff(today, R.to))) : null;
  const opened = accounts.filter(a => a && (a.status === 'open' || a.status === 'closed') && inR((a.dates || {}).opened))
    .sort((a, b) => a.dates.opened.localeCompare(b.dates.opened));
  const planned = accounts.filter(a => a && a.status === 'planned' && inR((a.dates || {}).plannedOpen))
    .sort((a, b) => a.dates.plannedOpen.localeCompare(b.dates.plannedOpen));
  const suggested = P ? P.items.filter(x => inR(x.open)) : [];
  const sum = list => list.reduce((s, x) => s + x.earn, 0);
  const wrap = (list, open) => list.map(a => ({a, earn: bonusBeforeTax(a), open: open(a)}));
  const O = wrap(opened, a => a.dates.opened), L = wrap(planned, a => a.dates.plannedOpen);
  const G = suggested.map(x => ({x, earn: bonusBeforeTax(x.offer), open: x.open}));
  const paid = O.filter(o => o.a.dates.bonusPaidOut);
  return {R, P, opened: O, planned: L, suggested: G, paid,
    before: P ? P.items.filter(x => x.open < R.from).length : 0,
    total: sum(O) + sum(L) + sum(G), sums: {opened: sum(O), paid: sum(paid), planned: sum(L), suggested: sum(G)},
    minutes: suggested.reduce((s, x) => s + x.r.minutes, 0)};
}
function planRangeLabel(R){
  return `${fmtDate(R.from)} to ${fmtDate(R.to)}`;
}
function planTotalsHTML(W){
  const n = k => `${k} account${k === 1 ? '' : 's'}`;
  const rows = [];
  if(W.opened.length) rows.push(['Opened', `${dollars(W.sums.opened)} · ${n(W.opened.length)}, ${W.paid.length} paid`]);
  if(W.planned.length) rows.push(['Planned', `${dollars(W.sums.planned)} · ${n(W.planned.length)}`]);
  if(W.suggested.length) rows.push(['Suggested', `${dollars(W.sums.suggested)} · ${n(W.suggested.length)}`]);
  return `<p class="plan-total"><span class="plan-total-amt">${dollars(W.total)}</span> before tax from accounts opened ${esc(planRangeLabel(W.R))}, paid or not</p>` +
    (rows.length ? `<div class="plan-rows">${rows.map(([k, v]) => `<div class="plan-row"><span>${k}</span><span>${esc(v)}</span></div>`).join('')}</div>` : '');
}
// The plan's summary on the Offers tab; the list itself opens in a dialog so
// accepting or skipping never moves anything on the page.
function planSummaryHTML(){
  const W = planWindow(), P = W.P;
  const S = rankSettings();
  let html = `<div class="plan-card"><div class="card-header">Opening plan</div>${planTotalsHTML(W)}`;
  if(!P) html += `<p class="plan-text">These dates are past, so there's nothing new to plan.</p>`;
  else if(!W.suggested.length) html += `<p class="plan-text">No new account fits your paychecks and float in these dates.</p>`;
  else {
    const x = W.suggested[0];
    html += `<p class="plan-text">The plan suggests ${W.suggested.length} new account${W.suggested.length === 1 ? '' : 's'} in these dates, in about ${Math.round(W.minutes / 60)} hours. Float peaks at ${dollars(P.peak)} on ${esc(fmtDate(P.peakOn))}${P.peak > S.floatLimit + 0.005 ? `, over your ${dollars(S.floatLimit)} limit from accounts you already have` : ''}.</p>
    <p class="plan-text">Next: ${esc(x.x.offer.institution)} (${esc(x.x.person)}), open by ${esc(fmtDate(x.open))}.</p>`;
  }
  return html + `<button data-action="openPlan">See the plan</button></div>`;
}
// ---- Under the hood (Isaiah, Dec 5) ----
// A window into the ranking so it can be checked by hand: the settings it
// uses, every way of doing each offer it compared, and a best-case 2027 laid
// out by the plan from the offers as they stand.
//
// Time, best case and now: the ranking's minutes are the best case. A plan
// that has to split the direct deposit (a small one now, raised later because
// other accounts use the paycheck) costs a login each time the amount changes.
function planTime(x){
  const M = {...rankSettings().minutes, ...timeOverrides(x.offer)};
  const deps = (x.deps || []).slice().sort((a, b) => a.payrollDate.localeCompare(b.payrollDate));
  let changes = 0;
  for(let i = 1; i < deps.length; i++) if(Math.abs(deps[i].amount - deps[i - 1].amount) > 0.005) changes++;
  return {best: x.r.minutes, now: x.r.minutes + changes * M.transfer, changes};
}
function pct(v){ return `${Math.round((v || 0) * 1000) / 10}%`; }
const WAY_PART = {open: 'open', transferIn: 'move money in', upkeep: 'keep the balance up', purchases: 'debit purchases',
  waiver: 'meet the fee waiver', moveOut: 'sweep deposits out', close: 'close'};
function hoodOfferHTML(o, r, n){
  const tax = config.taxRate || 0;
  const ways = (r.ways || [r]).slice().sort((a, b) => b.perHour - a.perHour);
  const way = w => [w.feeHow, w.mode === 'sweep' ? 'sweep deposits out' : 'leave deposits in'].join(' · ');
  const rows = ways.map(w => `<tr class="${w === r ? 'hood-pick' : ''}"><td>${esc(way(w))}${w === r ? ' <span class="pill">picked</span>' : ''}</td>
    <td>${dollars(w.feeCost)}</td><td>${dollars(w.lost)}</td><td>${esc(fmtMinutes(w.minutes))}</td><td>${dollars(w.net)}</td><td><strong>${dollars(w.perHour)}</strong></td></tr>`).join('');
  const parts = (r.parts || []).map(p => `${WAY_PART[p.key] || p.key} ${Math.round(p.min)}`).join(' + ');
  return `<details class="hood-offer"><summary><span>#${n} ${esc(o.institution)}</span><span>${dollars(r.perHour)}/hr</span></summary>
    <p>Bonus ${dollars(o.bonus)} less ${pct(tax)} tax is ${dollars((o.bonus || 0) * (1 - tax))} after tax. Kept open ${r.closeDay} days: the longest of the days to keep it open, the early closing window, and the days to meet the requirements plus the days for the bonus to post.</p>
    <p>Paycheck ${dollars(r.paycheck)} · float ${dollars(r.float)}${r.transferIn ? ` (move in ${dollars(r.transferIn)})` : ''} · balance needed ${dollars(r.need)}${r.need ? ` for ${r.balDays} days` : ''}.</p>
    <div class="hood-table"><table><thead><tr><th>Way</th><th>Fee</th><th>Lost interest</th><th>Time</th><th>Net</th><th>Per hour</th></tr></thead><tbody>${rows}</tbody></table></div>
    <p class="hood-small">Time: ${esc(parts)} = ${Math.round(r.minutes)} min. Lost interest is the cash parked, times the days it's parked, times your savings rate after tax. Net is the bonus after tax, less the fee and lost interest. Per hour is net divided by the time.</p>
  </details>`;
}
function bestYearHTML(year){
  const from = `${year}-01-01`, days = isoDiff(from, `${year + 1}-01-01`);
  const P = buildPlan(from, days - 1);
  const items = (P.items || []).filter(x => x.open.slice(0, 4) === String(year));
  if(!items.length) return `<p>The plan finds nothing to open in ${year} with the offers on file.</p>`;
  let best = 0, now = 0, gross = 0, net = 0;
  const rows = items.map(x => {
    const t = planTime(x);
    best += t.best; now += t.now; gross += bonusBeforeTax(x.offer); net += x.r.net;
    const deps = x.deps.length ? x.deps.map(d => `${fmtDate(d.payrollDate)} ${dollars(d.amount)}`).join(', ') : 'none';
    return `<tr><td>${esc(fmtDate(x.open))}</td><td>${esc(x.offer.institution)} (${esc(x.person)})</td><td>${dollars(bonusBeforeTax(x.offer))}</td>
      <td>${esc(deps)}</td><td>${esc(fmtMinutes(t.best))}${t.changes ? ` <span class="hood-now">now ${esc(fmtMinutes(t.now))}</span>` : ''}</td></tr>`;
  }).join('');
  const more = [P.notFit.length ? `${P.notFit.length} don't fit your paychecks or float` : '', P.notEligible.length ? `${P.notEligible.length} aren't open to you this year` : ''].filter(Boolean).join('; ');
  return `<div class="hood-totals">
      <div class="stat"><div class="stat-label">Accounts</div><div class="stat-value">${items.length}</div></div>
      <div class="stat"><div class="stat-label">Bonuses</div><div class="stat-value">${dollars(gross)}</div></div>
      <div class="stat"><div class="stat-label">Net after tax</div><div class="stat-value">${dollars(net)}</div></div>
      <div class="stat"><div class="stat-label">Time</div><div class="stat-value">${esc(fmtMinutes(best))}</div></div>
    </div>
    <p class="hood-small">${dollars(best ? net / (best / 60) : 0)} an hour best case${now > best ? `, ${dollars(net / (now / 60))} with today's paycheck splits (${esc(fmtMinutes(now))})` : ''}. Float peaks at ${dollars(P.peak)} on ${esc(fmtDate(P.peakOn))}.${more ? ` ${esc(more)}.` : ''}</p>
    <p class="hood-small">Best case: every application is approved, every deposit lands on its payday, and the offers stay as they are written now.</p>
    <div class="hood-table"><table class="hood-year"><thead><tr><th>Open</th><th>Account</th><th>Bonus</th><th>Paycheck deposits</th><th>Time</th></tr></thead><tbody>${rows}</tbody></table></div>`;
}
async function showUnderTheHood(){
  const S = rankSettings(), pc = config.paycheck || {}, M = S.minutes;
  const ranked = offers.filter(o => o.status === 'backlog').map(o => ({o, r: rankOffer(o)}))
    .filter(x => offerGroup(x.o, x.r) <= 1).sort((a, b) => b.r.perHour - a.r.perHour);
  const year = +todayISO().slice(0, 4) + 1;
  await modal(`<div class="hood">
    <h2 class="oc-title">Under the hood</h2>
    <p class="oc-sub">How the ranking and the plan work it out, so you can check them.</p>
    <div class="edit-card"><div class="edit-sub">What it uses</div>
      <p class="hood-small">Tax ${pct(config.taxRate)} · savings rate ${pct(S.savingsRate)} · float limit ${dollars(S.floatLimit)} · paycheck ${dollars(pc.amount)} every ${pc.intervalDays || 14} days · bonus posts ${S.bonusPostDays} days after the requirements.</p>
      <p class="hood-small">Minutes: open ${M.open}, close ${M.close}, each transfer ${M.transfer}, keeping a balance ${M.upkeep}, each purchase ${M.purchase}, each purchase with a minimum ${M.purchaseMin}. An offer's own "Time it takes" replaces these.</p>
    </div>
    <div class="edit-card"><div class="edit-sub">Each offer, worked out</div>
      <p class="hood-small">Every way of doing the offer is compared: paying the fee or meeting each waiver, and leaving deposits in or sweeping them out. The one that pays most per hour is picked.</p>
      ${ranked.length ? ranked.map((x, i) => hoodOfferHTML(x.o, x.r, i + 1)).join('') : '<p>No offers to rank yet.</p>'}
    </div>
    <div class="edit-card hood-best"><div class="edit-sub">Best-case ${year}</div>${bestYearHTML(year)}</div>
    <div class="row edit-btns"><span class="edit-gap"></span><button class="sec" data-mcancel>Close</button></div>
  </div>`);
}

function planItemHTML(x){
  const deps = x.deps.length ? x.deps.map(d => `${fmtDate(d.payrollDate)} ${dollars(d.amount)}`).join(', ') : 'none';
  const fee = x.r.feeCost || 0;
  return `<div class="plan-item">
    <div class="plan-when">${esc(fmtDate(x.open))} · ${esc(x.offer.institution)} (${esc(x.person)})</div>
    <div class="plan-sub">${dollars(bonusBeforeTax(x.offer))} before tax${fee > 0.005 ? ` (after ${dollars(fee)} in fees)` : ''} · ${dollars(x.r.perHour)}/hr${x.offer.needsVerification ? ' · verify terms first' : ''}</div>
    <div class="plan-sub">Paycheck deposits: ${esc(deps)}</div>
    <div class="plan-sub">${(t => `Time: ${esc(fmtMinutes(t.best))} best case${t.changes ? `, ${esc(fmtMinutes(t.now))} now: the deposit split changes ${t.changes === 1 ? 'once' : t.changes + ' times'}` : ''}`)(planTime(x))}</div>
    ${x.movedUp ? `<div class="plan-sub rank-ends">Moved up because it ends ${esc(fmtDate(x.offer.expires))}</div>` : ''}
    <div class="row plan-btns"><button data-mval="accept:${esc(x.key)}">Accept</button><button class="sec" data-mval="ignore:${esc(x.key)}">Ignore</button></div>
  </div>`;
}
// Accounts already opened or planned in the dates, one line each.
function planAcctHTML(o, paidLabel){
  const a = o.a;
  return `<div class="plan-acct"><span>${esc(fmtDate(o.open))} · ${esc(a.institution)} (${esc(a.person)})</span><span>${dollars(o.earn)}${paidLabel ? ` · ${paidLabel(a)}` : ''}</span></div>`;
}
function planRangeHTML(R){
  const chip = (k, label) => `<button class="chip${R.kind === k ? ' active' : ''}" data-mval="range:${k}">${label}</button>`;
  const y = +todayISO().slice(0, 4);
  return `<div class="plan-range">
    <div class="plan-chips">${chip('m3', '3 months')}${chip('m6', '6 months')}${chip('m12', '12 months')}${chip('y0', String(y))}${chip('y1', String(y + 1))}</div>
    <div class="plan-dates"><label>From <input type="date" id="pl_from" value="${esc(R.from)}"></label><label>To <input type="date" id="pl_to" value="${esc(R.to)}"></label><button class="sec" data-mval="range:custom">Show</button></div>
  </div>`;
}
async function openPlan(){
  for(;;){
    const W = planWindow(), P = W.P;
    const more = [];
    if(W.before) more.push(`${W.before} more open before ${fmtDate(W.R.from)}.`);
    if(P && P.notFit.length) more.push(`${P.notFit.length} more don't fit your paychecks or float in this time.`);
    if(P && P.notEligible.length) more.push(`${P.notEligible.length} aren't open to you in this time.`);
    const paidLabel = a => a.dates.bonusPaidOut ? 'paid' : 'not paid yet';
    const sec = (title, body) => body ? `<div class="plan-sec">${title}</div>${body}` : '';
    const v = await modal(`<p><strong>Opening plan</strong></p>
      ${planRangeHTML(W.R)}
      ${planTotalsHTML(W)}
      ${sec('Opened', W.opened.map(o => planAcctHTML(o, paidLabel)).join(''))}
      ${sec('Planned', W.planned.map(o => planAcctHTML(o)).join(''))}
      ${P ? `<div class="plan-sec">Suggested</div>
      <p class="plan-text">Earliest dates that fit your paydays and keep parked cash under ${dollars(rankSettings().floatLimit)} every day. Accept adds it to Planned with its deposits.</p>
      ${W.suggested.map(o => planItemHTML(o.x)).join('') || '<p class="plan-text">Nothing new fits in these dates.</p>'}` : ''}
      ${more.length ? `<p class="plan-text">${esc(more.join(' '))}</p>` : ''}
      <div class="row" style="justify-content:flex-end">
        <button class="sec" data-mcancel>Close</button>
      </div>`);
    if(!v) return;
    if(v.startsWith('range:')){
      const k = v.slice(6);
      let pick = null;
      if(/^m\d+$/.test(k)) pick = {kind: 'months', n: +k.slice(1)};
      else if(k === 'y0' || k === 'y1') pick = {kind: 'year', y: +k.slice(1)};
      else if(k === 'custom'){
        const f = ($('#pl_from') || {}).value || '', t = ($('#pl_to') || {}).value || '';
        if(!f || !t || f > t){ toast('Pick a From date on or before the To date'); continue; }
        pick = {kind: 'custom', from: f, to: t};
      }
      if(pick){ localStorage.setItem(PLAN_RANGE_KEY, JSON.stringify(pick)); render_offers(); }
      continue;
    }
    const [act, ...rest] = v.split(':');
    const key = rest.join(':');
    const x = P && P.items.find(i => i.key === key);
    if(!x) continue;
    if(act === 'ignore'){ await ignoreOffer(x.offer.id, x.person); continue; }
    if(act === 'accept'){ await acceptPlanItem(x); continue; }
  }
}
async function acceptPlanItem(x){
  const o = offers.find(q => q.id === x.offer.id);
  if(!o) return;
  const acc = {
    id: uid('a'), offerId: o.id, institution: o.institution, person: x.person, status: 'planned',
    bonus: o.bonus, referralValue: o.referralValue, directDepositTotal: o.directDepositTotal,
    requiresMultipleDeposits: o.requiresMultipleDeposits, nbDeposits: o.nbDeposits,
    minBalance: o.minBalance, minBalDays: o.minBalDays, additionalRequirements: o.additionalRequirements,
    daysToCompleteReq: o.daysToCompleteReq, bonusTiming: o.bonusTiming, avoidFees: o.avoidFees,
    fee: o.fee ? JSON.parse(JSON.stringify(o.fee)) : undefined, keepOpenDays: o.keepOpenDays ?? null,
    churnable: o.churnable, monthsTillReopen: o.monthsTillReopen, notes: o.notes,
    source: o.source ? JSON.parse(JSON.stringify(o.source)) : undefined,
    dates: {plannedOpen: x.open, opened: null, firstDD: null, bonusPaidOut: null, closed: null, reopenAfter: null},
    tasks: {estatements: false, alerts: false, ddSetup: false, documented: false, reminders: false, referrals: false},
    reminders: [],
    ddPlan: x.deps.map(d => ({payrollDate: d.payrollDate, amount: d.amount, auto: true})),
  };
  accounts.push(acc);
  await saveAccounts('Plan: open ' + o.institution + ' (' + x.person + ')');
  render_offers();
  render_planned();
  render_today();
  toast(o.institution + ' added to Planned for ' + fmtDate(x.open));
}

// --------- Getting started and explainers ---------
// Shown on Today until the first account exists: the three things to set up,
// each with the button that does it.
function getStartedHTML(){
  const step = (n, title, text, btn) => `<div class="gs-step"><div class="gs-n">${n}</div><div class="gs-body">
    <div class="gs-title">${title}</div><div class="gs-text">${text}</div>${btn}</div></div>`;
  return `<div class="card gs-card">
    <div class="card-header">Get started</div>
    <p class="gs-text" style="margin:0 0 12px">This app finds bank bonuses worth your time, plans when to open each one around your paychecks, and reminds you what each account still needs.</p>
    ${step(1, 'Tell it about your paycheck', 'Who you open accounts for, how much each paycheck is and when it lands, your tax rate, and how much cash you can leave parked in bank accounts.',
      `<button class="sec" data-action="show" data-a1="settings">Open Settings</button>`)}
    ${step(2, 'Add accounts you already have', "Open or recently closed ones, so it doesn't suggest a bank you can't get a bonus from again.",
      `<button class="sec" data-action="addAccount" data-a1="open">+ Add Account</button>`)}
    ${step(3, 'Pick from the offers', 'Offers are ranked by what they pay per hour of your time, and the opening plan says when to open each one. Accept a plan item to add it to Planned.',
      `<button class="sec" data-action="show" data-a1="offers">See offers</button>`)}
    <button class="sec gs-how" data-action="showHowItWorks">How it works</button>
  </div>`;
}
// Plain-language meanings of the app's terms, in one dialog.
function showHowItWorks(){
  const item = (t, d) => `<div class="how-item"><div class="how-term">${t}</div><div class="how-def">${d}</div></div>`;
  modal(`<p><strong>How it works</strong></p>
    ${item('Bonus', 'Cash a bank pays you for opening an account and meeting its requirements, usually direct deposits, a balance or debit card purchases, by a deadline.')}
    ${item('Direct deposit (DD)', 'Part of your paycheck sent to the new account. Each paycheck can only be split so far, so the app keeps track of what every account takes from each payday.')}
    ${item('Float', "Cash sitting in bonus accounts instead of your savings. It's capped by the float you can park (Settings), and the interest it would have earned counts as a cost.")}
    ${item('$/hr', 'What an offer pays per hour of your time: the bonus after tax, minus fees and lost interest, divided by the minutes it takes to open, move money, keep it up and close.')}
    ${item('Opening plan', "The best offers placed on the earliest dates that fit your paydays and keep float under your limit every day. Accept adds one to Planned; Ignore takes it out of the plan for that person.")}
    ${item('Fees', 'A monthly fee is either paid or avoided, whichever leaves more per hour. "Fee not on file" means the ranking assumes no fee; tap the offer to add it.')}
    ${item('Reopen', 'Banks only pay a bonus again after some months. Offers you or everyone already had sit lower in the list until you can open them again.')}
    <div class="row" style="justify-content:flex-end"><button class="sec" data-mcancel>Close</button></div>`);
}

// ---- Steps for each account (his ask, Dec 4) ----
// Every account gets a list of steps worked out from its own terms and dates:
// setup right after opening, each direct deposit to check, purchases, moving
// money in and out, the bonus and closing. Only when each was done is stored
// (stepsDone, a deposit's received date, or the account's own dates), so a step
// moves when a term or a date changes.
// Steps that came due before the list existed are left off Today: those
// accounts were run from the old sheet, and a wall of overdue steps would bury
// what's actually due. They still show on the account, marked as older.
const STEPS_FROM = '2026-12-04';
const DD_METHODS = {switch: 'Instant switch (the bank connects to payroll)', manual: 'Account and routing number at payroll'};
// Days from opening until a deposit can land: the next payday for an instant
// switch, ddClearDays (21 by default) when payroll needs the numbers typed in.
function clearDaysFor(a){
  const pc = config.paycheck || {};
  if(a && a.ddMethod === 'switch') return typeof pc.switchClearDays === 'number' ? pc.switchClearDays : 1;
  return typeof pc.ddClearDays === 'number' ? pc.ddClearDays : 21;
}
// Rough minutes for the steps that aren't in the ranking's own minutes (Settings
// or the offer's "Time it takes"), so each reminder carries a time for the calendar.
const STEP_MINUTES = {estatements: 5, alerts: 5, ddSetup: 10, documented: 10, reminders: 5, dd: 2, req: 5, bonus: 5};
// The opening checklist (Isaiah, Dec 5), in his order. Debit card activation,
// referrals and time spent are left out on purpose.
const OPENING_ITEMS = ['estatements', 'alerts', 'ddSetup', 'documented', 'reminders', 'hub'];
// An account's steps: the opening checklist, then the future reminders
// (Isaiah, Dec 5). Requirement reminders go by the account's exact terms and
// stop once marked done. A date typed on the Future Reminders page stays put
// (stepDates); the rest follow the terms. Snooze moves a step to a later day.
// opts.raw leaves out typed dates and snoozes (the dates the terms give).
function accountSteps(a, opts = {}){
  if(!a || !a.dates || a.status === 'declined') return [];
  const d = a.dates, done = a.stepsDone || {}, t = a.tasks || {};
  const pins = opts.raw ? {} : (a.stepDates || {}), snooze = opts.raw ? {} : (a.snoozed || {});
  const M = {...rankSettings().minutes, ...timeOverrides(a)};
  const today = todayISO();
  const steps = [];
  const add = (id, label, due, doneOn, extra) => {
    let when = pins[id] || due || null;
    if(!doneOn && snooze[id] && (!when || snooze[id] > when)) when = snooze[id];
    const base = id === 'dd' || id.startsWith('dd:') ? STEP_MINUTES.dd : STEP_MINUTES[id];
    steps.push({id, label, due: when, done: doneOn || null, min: base ?? null, ...(extra || {})});
  };
  const waiting = d.applied && !d.opened;
  add('open', waiting ? `Hear back on your application from ${fmtDate(d.applied)}` : 'Open the account', d.plannedOpen, d.opened, {min: M.open});
  const opened = d.opened;
  if(!opened) return steps;
  const soon = shiftISO(opened, 3);
  const old = k => done[k] || (t[k] ? opened : null);
  add('estatements', 'Turn on e-statements', soon, old('estatements'), {opening: true});
  add('alerts', 'Turn on alerts for deposits, transfers and sign-ins', soon, old('alerts'), {opening: true});
  const dd = (a.directDepositTotal || 0) > 0;
  if(dd){
    const label = a.ddMethod === 'switch' ? 'Switch your direct deposit to this account'
      : a.ddMethod === 'manual' ? 'Give payroll this account and routing number'
      : 'Set up direct deposit with payroll';
    add('ddSetup', label, opened, old('ddSetup'), {pickMethod: true, opening: true});
  }
  add('documented', 'Enter all notes and terms', soon, old('documented'), {opening: true});
  add('reminders', 'Set the reminders you need', soon, old('reminders'), {opening: true});
  add('hub', 'Link your main bank account for transfers', soon, done.hub, {opening: true, min: M.transfer});

  if(dd){
    const plan = (a.ddPlan || []).filter(x => x.payrollDate).sort((x, y) => x.payrollDate.localeCompare(y.payrollDate));
    if(plan.length) plan.forEach(x => add('dd:' + x.payrollDate, `Check the ${dollars(x.amount)} deposit landed`, x.payrollDate, x.received, {dd: x.payrollDate}));
    else { const w = ddWindow(a); add('dd', 'Check the direct deposit landed', d.firstDD || (w && w.first), done.dd); }
  }
  const dl = deadlinesFor(a);
  // Fund the balance by the day the hold starts: the first deposit, or opening.
  if((a.minBalance || 0) > 0) add('fund', `Move in ${dollars(a.minBalance)} for the minimum balance`, d.firstDD || opened, done.fund, {min: M.transfer});
  // Debit purchases: from opening, then again each week until they're done.
  const purch = bonusPurchases(a);
  if(purch.count){
    let due = opened;
    if(!done.purchases){
      due = shiftISO(opened, 7 * Math.max(0, Math.ceil(isoDiff(opened, today) / 7)));
      if(dl.reqDue && due > dl.reqDue) due = dl.reqDue;
    }
    add('purchases', `Make ${purch.count} debit card purchases${purch.min ? ' (check the minimum each)' : ''}`, due, done.purchases,
      {count: purch.count, made: a.purchasesMade || 0, min: purch.count * (purch.min ? M.purchaseMin : M.purchase)});
  }
  if(dl.reqDue) add('req', `Confirm every requirement is met by ${fmtDate(dl.reqDue)}`, shiftISO(dl.reqDue, -7), done.req);
  const S = rankSettings(), r = rankOffer(a);
  // The monthly fee: when the plan is to meet the waiver, a reminder for each
  // month it takes a deposit, purchases or other activity, until closing.
  const fee = a.fee || {}, w = r.feeAvoid;
  if(w && (fee.monthly || 0) > 0){
    if(w.type === 'deposit'){
      (r.extraDeps || []).forEach(x => {
        const m = Math.max(0, Math.ceil(x.day / 30) - 1);
        add('fee:' + m, `Deposit ${dollars(x.amt)} to skip the monthly fee`, shiftISO(opened, Math.max(0, x.day - 7)), done['fee:' + m], {min: M.transfer});
      });
    } else if(w.type === 'purchases' || w.type === 'activity'){
      const months = Math.ceil(r.closeDay / 30), each = w.type === 'purchases' ? (w.minAmount ? M.purchaseMin : M.purchase) : M.purchaseMin;
      for(let m = fee.graceMonths || 0; m < months; m++){
        add('fee:' + m, `Skip the monthly fee: ${avoidLabel(w)} (month ${m + 1})`, shiftISO(opened, 30 * m + 21), done['fee:' + m], {min: (w.count || 0) * each});
      }
    }
  }
  // The bonus check falls at the end of the payout range.
  const bonusDue = shiftISO(opened, (a.daysToCompleteReq > 0 ? a.daysToCompleteReq : 90) + (S.bonusPostDays || 0));
  add('bonus', "Check the bonus posted, and ask the bank if it hasn't", bonusDue, d.bonusPaidOut);
  const closeOn = d.closed || shiftISO(opened, r.closeDay);
  // Moving money out follows the ranking's pick: sweeping early gets its own
  // reminder on the earliest safe day; leaving it in folds it into closing.
  let fold = r.mode !== 'sweep';
  if(!fold){
    const lastDD = (a.ddPlan || []).map(x => x.payrollDate).filter(Boolean).sort().pop() || d.firstDD || opened;
    let outOn = dl.minBalUntil && dl.minBalUntil > lastDD ? dl.minBalUntil : lastDD;
    if(outOn > closeOn) outOn = closeOn;
    const keep = r.feeBal > 0 ? `, leaving ${dollars(r.feeBal)} so there's no fee` : '';
    add('moveOut', `Transfer money to your main bank account${keep}`, outOn, done.moveOut, {min: M.transfer});
  }
  // The close date is the earliest day closing costs nothing back.
  add('close', fold ? 'Transfer money to your main bank account, then close the account' : 'Close the account', closeOn,
    a.status === 'closed' ? (d.closed || opened) : null, {min: M.close + (fold ? M.transfer : 0)});
  return steps;
}
// Steps still to do across open and planned accounts. Opening and a typed close
// date have their own cards on Today, so they're left out here.
function openSteps(){
  const out = [];
  accounts.forEach(a => {
    if(!a || (a.status !== 'open' && a.status !== 'planned')) return;
    accountSteps(a).forEach(st => {
      if(st.done || !st.due || st.id === 'open' || st.due < STEPS_FROM) return;
      if(st.id === 'close' && a.dates.closed) return;
      out.push({...st, account: a});
    });
  });
  return out.sort((x, y) => x.due.localeCompare(y.due));
}
async function markStep(el, accountId, stepId){
  const a = accounts.find(x => x.id === accountId);
  if(!a) return;
  const today = todayISO();
  if(stepId === 'open'){ if(a.status !== 'planned') return; a.status = 'open'; a.dates.opened = today; }
  else if(stepId === 'bonus'){ a.dates.bonusPaidOut = today; fillReopenAfter(a); }
  else if(stepId === 'close'){
    if(!await confirmModal(`Close ${esc(a.institution)}? Status will be set to closed.`, 'Close Account', true)) return;
    a.status = 'closed'; if(!a.dates.closed) a.dates.closed = today; fillReopenAfter(a);
  }
  else if(stepId.startsWith('dd:')){
    const x = (a.ddPlan || []).find(y => y.payrollDate === stepId.slice(3));
    if(!x) return;
    x.received = today;
    if(!a.dates.firstDD || x.payrollDate < a.dates.firstDD) a.dates.firstDD = x.payrollDate;
  }
  else {
    a.stepsDone = {...(a.stepsDone || {}), [stepId]: today};
    if(stepId === 'dd' && !a.dates.firstDD) a.dates.firstDD = today;
  }
  await saveAccounts('Step done: ' + a.institution);
  if(editingId === accountId) render_detail();
  else settleRow(el, 'Done');
  render_today_badge();
}
async function undoStep(el, accountId, stepId){
  const a = accounts.find(x => x.id === accountId);
  if(!a) return;
  if(stepId.startsWith('dd:')){
    const x = (a.ddPlan || []).find(y => y.payrollDate === stepId.slice(3));
    if(x) delete x.received;
  } else {
    if(a.stepsDone) delete a.stepsDone[stepId];
    if(a.tasks && a.tasks[stepId]) a.tasks[stepId] = false;
  }
  await saveAccounts('Step undone: ' + a.institution);
  render_detail();
}
async function addPurchase(el, accountId, delta){
  const a = accounts.find(x => x.id === accountId);
  if(!a) return;
  const need = bonusPurchases(a).count;
  a.purchasesMade = Math.max(0, (a.purchasesMade || 0) + (Number(delta) || 1));
  const stepsDone = {...(a.stepsDone || {})};
  if(need && a.purchasesMade >= need){ if(!stepsDone.purchases) stepsDone.purchases = todayISO(); }
  else delete stepsDone.purchases;
  a.stepsDone = stepsDone;
  await saveAccounts('Purchases: ' + a.institution);
  if(editingId === accountId) render_detail(); else render_today();
}
function setDDMethod(el, accountId){
  const a = accounts.find(x => x.id === accountId);
  if(!a) return;
  const v = el.value;
  if(v === 'switch' || v === 'manual') a.ddMethod = v; else delete a.ddMethod;
  saveAccounts('DD method: ' + a.institution).then(() => render_detail()).catch(reportSaveError);
}
function stepWhen(st, today){
  if(st.done) return `done ${fmtDate(st.done)}`;
  if(!st.due) return 'any time';
  if(st.due < STEPS_FROM) return `was due ${fmtDate(st.due)}`;
  const n = isoDiff(today, st.due);
  return n < 0 ? `${-n === 1 ? '1 day' : -n + ' days'} overdue` : n === 0 ? 'today' : n === 1 ? 'tomorrow' : `by ${fmtDate(st.due)}`;
}
function stepsCardHTML(a){
  const today = todayISO();
  const steps = accountSteps(a);
  if(!steps.length) return '';
  const canDate = a.status === 'open' && a.dates.opened;
  let html = `<div class="card steps-card"><div class="card-header steps-head"><span>Steps</span>${canDate ? `<button class="sec step-btn" data-action="futureReminders" data-a1="${esc(a.id)}">Change dates</button>` : ''}</div>`;
  steps.forEach(st => {
    const late = !st.done && st.due && st.due < today && st.due >= STEPS_FROM;
    let act = '';
    if(st.done && st.id === 'purchases') act = `<button class="sec step-btn" data-action="addPurchase" data-a1="${esc(a.id)}" data-a2="-1">−1 (${st.made} of ${st.count})</button>`;
    else if(st.done) act = st.id === 'open' || st.id === 'bonus' || st.id === 'close' ? '' : `<button class="sec step-btn" data-action="undoStep" data-a1="${esc(a.id)}" data-a2="${esc(st.id)}">Undo</button>`;
    else if(st.id === 'purchases') act = `<button class="sec step-btn" data-action="addPurchase" data-a1="${esc(a.id)}" data-a2="1">+1 (${st.made} of ${st.count})</button>`;
    else if(st.id === 'open') act = a.status === 'planned' ? `<button class="sec step-btn" data-action="markStep" data-a1="${esc(a.id)}" data-a2="open">Opened</button>` : '';
    else act = `<button class="sec step-btn" data-action="markStep" data-a1="${esc(a.id)}" data-a2="${esc(st.id)}">Done</button>`;
    html += `<div class="step-row${st.done ? ' step-done' : ''}" data-step="${esc(st.id)}">
      <div class="step-text"><span class="step-label">${esc(st.label)}</span> <span class="step-when${late ? ' late' : ''}">${esc(stepWhen(st, today))}</span>${!st.done && st.min ? `<span class="step-min"> · about ${esc(fmtMinutes(st.min))}</span>` : ''}</div>${act}</div>`;
    if(st.pickMethod && !st.done){
      html += `<div class="step-sub"><select data-change="setDDMethod" data-a1="${esc(a.id)}" aria-label="How direct deposit is set up">
        <option value="">How is it set up?</option>
        ${Object.entries(DD_METHODS).map(([k, v]) => `<option value="${k}" ${a.ddMethod === k ? 'selected' : ''}>${esc(v)}</option>`).join('')}
      </select> <span class="step-hint">${a.ddMethod === 'switch' ? 'Deposits can start the next payday.' : `Payroll needs about ${clearDaysFor(a)} days to switch over.`}</span></div>`;
    }
  });
  return html + '</div>';
}

// ---- Declines (his ask, Dec 4) ----
// A declined application is kept as an account with status "declined", the
// date and the reason. Its retry date goes in dates.reopenAfter, so Today, the
// eligibility check and the daily email treat it like a reopen date.
// The months are suggestions to start from; the date can be changed.
const DECLINE_REASONS = {
  chex: ['ChexSystems report, or too many recent accounts', 6],
  ews: ['Identity check or Early Warning', 3],
  credit: ['Credit check (too many inquiries)', 6],
  eligible: ['Not eligible (where you live, or membership)', null],
  other: ['Other or not told', 3],
};
async function askDeclineReason(inst){
  const opts = Object.entries(DECLINE_REASONS).map(([k, [label, m]]) =>
    `<button class="sec" data-mval="${k}">${esc(label)}${m ? ` <span style="font-size:11px">(try again in ${m} months)</span>` : ''}</button>`).join('');
  const why = await modal(`<p><strong>Why was ${esc(inst)} declined?</strong></p>
    <p class="plan-text">The retry date is only a suggestion; you can change it after.</p>
    <div class="decline-reasons">${opts}</div>
    <div class="row" style="justify-content:flex-end"><button class="sec" data-mcancel>Cancel</button></div>`);
  return why && DECLINE_REASONS[why] ? why : null;
}
function applyDecline(a, why){
  const today = todayISO();
  const months = DECLINE_REASONS[why][1];
  a.status = 'declined';
  a.declineReason = why;
  a.dates.declined = today;
  a.dates.reopenAfter = months ? addMonthsISO(today, months) : null;
  delete a.reopenAutoFrom;
  a.reopenAutoOff = true;   // the retry date is set by hand, never from the terms
}
function declineToast(a){
  return a.institution + (a.dates.reopenAfter ? ' declined; try again from ' + fmtDate(a.dates.reopenAfter) : ' declined');
}
async function markDeclined(){
  captureFields();
  const a = accounts.find(x => x.id === editingId);
  if(!a) return;
  const why = await askDeclineReason(a.institution);
  if(!why) return;
  applyDecline(a, why);
  await saveAccounts('Declined: ' + a.institution);
  toast(declineToast(a));
  render_detail();
}
function declineCardHTML(a){
  if(a.status !== 'declined') return '';
  const r = DECLINE_REASONS[a.declineReason] || DECLINE_REASONS.other;
  return `<div class="card decline-card"><div class="card-header">Declined ${esc(fmtDate(a.dates.declined) || '')}</div>
    <p class="plan-text">${esc(r[0])}. ${a.dates.reopenAfter ? `Try again from ${esc(fmtDate(a.dates.reopenAfter))} (Reopen After below).` : 'No retry date set.'}</p></div>`;
}

// ---- Opening an offer (Isaiah, Dec 5) ----
// Open on an offer card brings up the Opening Checklist. Nothing counts as
// opened until the bank approves it: Applied keeps it planned and asks again in
// 3 days, Approved opens it, Declined records why.
const APPLIED_ASK_DAYS = 3;
// When to open (Isaiah, Dec 5): a dated window, not advice. The plan moves an
// opening later when your paychecks or float can't start the deposits or the
// balance hold in time.
function openAdvice(o, person, today = todayISO()){
  const x = (buildPlan().items || []).find(y => y.offer.id === o.id && y.person === person);
  if(x && x.open > today) return {wait: true, from: x.open, to: shiftISO(x.open, 14)};
  return {wait: false};
}
// Payroll takes days to switch (Settings), and that time comes out of the
// window to meet the bonus. Says so when the deposits might not all land.
function payrollWarn(o){
  const dd = o.directDepositTotal || 0;
  if(!dd) return '';
  const days = o.daysToCompleteReq || 90, interval = (config.paycheck || {}).intervalDays || 14;
  const nd = o.nbDeposits || (o.requiresMultipleDeposits ? 2 : 1);
  const clear = clearDaysFor({ddMethod: 'manual'});
  if(clear + (nd - 1) * interval <= days) return '';
  return `Payroll takes about ${clear} days to switch, so ${nd === 1 ? 'the deposit' : `all ${nd} deposits`} may not land within the ${days} days. Switching through the bank's app avoids that.`;
}
async function openChecklist(offerId, person){
  for(;;){
    const o = offers.find(x => x.id === offerId);
    if(!o) return;
    const who = person || await pickPerson(o);
    if(!who) return;
    person = who;
    const reviewed = [o.checked, o.source && o.source.read].filter(v => /^\d{4}-\d{2}-\d{2}$/.test(v || '')).sort().pop();
    const adv = openAdvice(o, who);
    const page = bankPage(o);
    const warn = payrollWarn(o);
    const dd = (o.directDepositTotal || 0) > 0;
    const res = await modal(`
      <div class="oc">
      <h2 class="oc-title">Opening Checklist</h2>
      <p class="oc-sub">${esc(o.institution)} for ${esc(who)} · not opened yet</p>
      ${adv.wait ? `<p class="oc-wait">Open between ${esc(fmtDate(adv.from))} &amp; ${esc(fmtDate(adv.to))}. Your paychecks or float can't start this one sooner.</p>` : ''}
      <div class="oc-line"><span>${reviewed ? `Terms reviewed ${esc(fmtDate(reviewed))}` : 'Terms not reviewed yet'}</span><button class="sec" data-mval="terms">Review terms</button></div>
      ${dd ? `<fieldset class="oc-dd"><legend>How will you switch your direct deposit?</legend>
        <label><input type="radio" name="oc_dd" value="switch" id="oc_dd_switch"> Through the new bank's app</label>
        <label><input type="radio" name="oc_dd" value="manual" id="oc_dd_manual"> Through my employer's payroll</label>
        ${warn ? `<p class="oc-warn">${esc(warn)}</p>` : ''}</fieldset>` : ''}
      ${page ? `<a class="btn" href="${esc(page)}" target="_blank" rel="noopener noreferrer" data-stop>Go to offer</a>` : `<p class="edit-hint">No link to the bank's offer page yet.</p>`}
      <div class="label oc-outcome">How did it go?</div>
      <div class="oc-btns"><button class="sec" data-mval="applied">Applied</button><button data-mval="approved">Approved</button><button class="sec" data-mval="declined">Declined</button></div>
      </div>`);
    if(!res) return;
    const picked = document.querySelector('.modal-ov input[name="oc_dd"]:checked');
    const ddMethod = picked ? picked.value : undefined;
    if(res === 'terms'){ await editOffer(offerId); continue; }
    const today = todayISO();
    if(res === 'applied'){
      await promoteOffer(offerId, 'planned', who, {ddMethod, dates: {applied: today, plannedOpen: shiftISO(today, APPLIED_ASK_DAYS)}},
        `${o.institution} applied for ${who}. You'll be asked in ${APPLIED_ASK_DAYS} days if they approved you.`);
      return;
    }
    if(res === 'declined'){
      const why = await askDeclineReason(o.institution);
      if(!why) continue;
      const a = await promoteOffer(offerId, 'declined', who, {ddMethod}, null, x => applyDecline(x, why));
      if(a) toast(declineToast(a));
      return;
    }
    if(res === 'approved'){
      const a = await promoteOffer(offerId, 'open', who, {ddMethod});
      if(a) await approvedFlow(a.id);
      return;
    }
  }
}
async function pickPerson(offer){
  const personList = offerPeople(offer)
    .map(p => { const e = eligibility(offer, p);
      return `<button ${e.state === 'ok' ? '' : 'class="sec" '}data-mval="${esc(p)}">${esc(p)}${e.state === 'ok' ? '' : ` <span style="font-size:11px">(${esc(e.label)})</span>`}</button>`; })
    .join('');
  return modal(`<p><strong>Who is opening ${esc(offer.institution)}?</strong></p><div class="row">${personList}</div>`);
}
// Approved: the opened date (today unless changed) and the opening steps. Save
// turns orange while any are open, and asks before leaving them for Today.
async function approvedFlow(accountId){
  let ticks = null, openedOn = null;
  for(;;){
    const a = accounts.find(x => x.id === accountId);
    if(!a) return;
    const steps = accountSteps(a).filter(s => s.opening);
    if(!ticks) ticks = Object.fromEntries(steps.map(s => [s.id, !!s.done]));
    const opened = openedOn || a.dates.opened || todayISO();
    const res = await modal(`
      <div class="oc">
      <h2 class="oc-title">Opening Checklist</h2>
      <p class="oc-sub">${esc(a.institution)} for ${esc(a.person)}</p>
      <div class="label">Opened</div>
      <input type="date" id="oc_opened" value="${esc(opened)}" style="width:100%;margin-bottom:12px">
      <div class="oc-list">${steps.map(s => `<label class="oc-item"><input type="checkbox" class="checkbox" id="oc_${esc(s.id)}"${ticks[s.id] ? ' checked' : ''}> <span>${esc(s.label)}</span></label>`).join('')}</div>
      <div class="row edit-btns"><span class="edit-gap"></span><button class="oc-save" data-mval="save">Save</button></div>
      </div>`);
    const date = ($('#oc_opened') || {}).value;
    steps.forEach(s => { const el = document.getElementById('oc_' + s.id); if(el) ticks[s.id] = el.checked; });
    if(/^\d{4}-\d{2}-\d{2}$/.test(date || '')) openedOn = date;
    if(res !== 'save'){
      // Closed without saving: it's still approved and open, with the steps left for Today.
      return;
    }
    const left = steps.filter(s => !ticks[s.id]);
    if(left.length){
      const go = await modal(`<p><strong>${left.length === 1 ? '1 opening step isn\'t' : `${left.length} opening steps aren't`} done</strong></p>
        <p class="plan-text">Saving now puts ${left.length === 1 ? 'it' : 'them'} on Today.</p>
        <div class="row"><button class="sec" data-mval="finish">Finish them</button><button data-mval="save">Save anyway</button></div>`);
      if(go === 'finish' || !go) continue;
    }
    const cur = accounts.find(x => x.id === accountId);
    if(!cur) return;
    cur.dates.opened = openedOn || cur.dates.opened || todayISO();
    const doneMap = {...(cur.stepsDone || {})};
    steps.forEach(s => {
      if(ticks[s.id]){ if(!doneMap[s.id]) doneMap[s.id] = cur.dates.opened; }
      else { delete doneMap[s.id]; if(cur.tasks && cur.tasks[s.id]) cur.tasks[s.id] = false; }
    });
    cur.stepsDone = doneMap;
    await saveAccounts('Opened: ' + cur.institution);
    afterAccountsSaved();
    render_today();
    await futureReminders(accountId);
    return;
  }
}
// Future Reminders (Isaiah, Dec 5): what's ahead for the account, with a date
// and the time each takes. A date you change stays; the rest follow the terms.
async function futureReminders(accountId){
  const a = accounts.find(x => x.id === accountId);
  if(!a) return;
  const raw = Object.fromEntries(accountSteps(a, {raw: true}).map(s => [s.id, s.due]));
  const steps = accountSteps(a).filter(s => !s.done && !s.opening && s.id !== 'open' && s.due);
  if(!steps.length){ toast(a.institution + ' saved'); return; }
  const res = await modal(`
    <h2 class="oc-title">Future Reminders</h2>
    <p class="oc-sub">${esc(a.institution)} for ${esc(a.person)}</p>
    <div class="fr-list">${steps.map((s, i) => `<div class="fr-row"><div class="fr-text"><span>${esc(s.label)}</span>${s.min ? `<span class="fr-min">about ${esc(fmtMinutes(s.min))}</span>` : ''}</div>
      <input type="date" id="fr_${i}" value="${esc(s.due)}" aria-label="${esc(s.label)}"></div>`).join('')}</div>
    <p class="edit-hint">Change a date and it stays put; the rest follow the terms.</p>
    <div class="row edit-btns"><span class="edit-gap"></span><button data-mval="save">Done</button></div>`);
  if(res !== 'save') return;
  const cur = accounts.find(x => x.id === accountId);
  if(!cur) return;
  const pins = {...(cur.stepDates || {})};
  let changed = false;
  steps.forEach((s, i) => {
    const v = ($('#fr_' + i) || {}).value;
    if(!/^\d{4}-\d{2}-\d{2}$/.test(v || '') || v === s.due) return;
    changed = true;
    if(v === raw[s.id]) delete pins[s.id]; else pins[s.id] = v;
    if(cur.snoozed) delete cur.snoozed[s.id];
  });
  if(changed){
    if(Object.keys(pins).length) cur.stepDates = pins; else delete cur.stepDates;
    await saveAccounts('Reminders: ' + cur.institution);
    render_today();
    if(editingId === accountId) render_detail();
  }
  toast(`Reminders set for ${cur.institution}`);
}
// Snooze a step on Today: it comes back on the day picked.
async function snoozeStep(el, accountId, stepId){
  const a = accounts.find(x => x.id === accountId);
  if(!a) return;
  const n = await modal(`<p><strong>Remind me again</strong></p>
    <div class="row"><button class="sec" data-mval="1">Tomorrow</button><button class="sec" data-mval="3">In 3 days</button><button class="sec" data-mval="7">Next week</button></div>`);
  if(!n) return;
  a.snoozed = {...(a.snoozed || {}), [stepId]: shiftISO(todayISO(), Number(n))};
  await saveAccounts('Snoozed: ' + a.institution);
  render_today();
  render_today_badge();
}
// An application you're waiting on: Today asks whether the bank approved it.
async function approveApplied(el, accountId){
  const a = accounts.find(x => x.id === accountId);
  if(!a || a.status !== 'planned') return;
  a.status = 'open';
  a.dates.opened = todayISO();
  await saveAccounts('Approved: ' + a.institution);
  afterAccountsSaved();
  render_today();
  await approvedFlow(accountId);
}
async function declineApplied(el, accountId){
  const a = accounts.find(x => x.id === accountId);
  if(!a || a.status !== 'planned') return;
  const why = await askDeclineReason(a.institution);
  if(!why) return;
  applyDecline(a, why);
  await saveAccounts('Declined: ' + a.institution);
  afterAccountsSaved();
  render_today();
  toast(declineToast(a));
}

function computeDueToday(){
  const today = todayISO();
  const due = (iso) => !!iso && iso <= today;
  const withLate = (a, iso) => ({...a, late: daysLate(iso, today)});
  const live = accounts.filter(a => a && a.dates);
  const toOpen = live.filter(a => a.status === 'planned' && due(a.dates.plannedOpen))
    .map(a => withLate(a, a.dates.plannedOpen));
  const reopen = live.filter(a => due(reopenDate(a)) && !reopenHandled(a))
    .map(a => ({...withLate(a, reopenDate(a)), reopenOn: reopenDate(a)}));
  const toClose = live.filter(a => a.status === 'open' && due(a.dates.closed))
    .map(a => withLate(a, a.dates.closed));
  const reminders = [];
  live.forEach(a => {
    if(a.reminders) a.reminders.forEach(r => {
      if(due(r.date) && !r.done) reminders.push({...r, institution: a.institution, person: a.person, accountId: a.id, late: daysLate(r.date, today)});
    });
  });
  const byLate = (x, y) => y.late - x.late;
  [toOpen, reopen, toClose, reminders].forEach(list => list.sort(byLate));
  const ddCleared = live.filter(a => a.dates.firstDD === shiftISO(today, -1) && a.status === 'open');
  const deadlines = upcomingDeadlines(today).map(x => ({...x, late: daysLate(x.date, today)}));
  // Only a deadline falling today counts toward the badge: one still ahead is a
  // heads-up, and one already past may well be met and just awaiting the payout.
  const dueDeadlines = deadlines.filter(x => x.late === 0).length;
  // Steps due today or overdue count; the next week's show as a heads-up.
  const allSteps = openSteps();
  const steps = allSteps.filter(x => x.due <= today).map(x => ({...x, late: daysLate(x.due, today)}));
  const stepsSoon = allSteps.filter(x => x.due > today && x.due <= shiftISO(today, 7));
  return { toOpen, reopen, toClose, reminders, ddCleared, deadlines, steps, stepsSoon,
    count: toOpen.length + reopen.length + toClose.length + reminders.length + ddCleared.length + dueDeadlines + steps.length };
}

function render_today_badge(){ setNavBadge(computeDueToday().count); }
function lateNote(late){
  if(!late) return '';
  return ` <span class="late">${late === 1 ? '1 day overdue' : late + ' days overdue'}</span>`;
}

// On-open nudge + Home Screen icon badge. Zero infrastructure: the app already
// knows what's due, so when you open it we (a) paint the count onto the app icon
// (Badging API) and (b) — if you've allowed notifications and haven't been nudged
// yet today — fire a single local notification summarizing what's due. No server,
// no push subscription; works offline. On iPhone, both require the app to be
// installed to the Home Screen and opened from that icon.
// The count on the Today tab. Kept in place at zero (hidden, not removed) so the
// tab row never shifts when the last item is dealt with.
function setNavBadge(count){
  const tab = $('[data-tab="today"]'); if(!tab) return;
  let b = tab.querySelector('.badge');
  if(!b){
    if(!count) return;
    tab.innerHTML = 'Today<span class="badge"></span>';
    b = tab.querySelector('.badge');
  }
  b.textContent = count;
  b.style.visibility = count ? '' : 'hidden';
}

// The Today-tab count and the app-icon badge (installed PWAs only; silently
// ignored elsewhere). Called on open and after every accounts save, so neither
// lags Today.
function refreshAppBadge(due){
  try {
    if(!due) due = computeDueToday();
    setNavBadge(due.count);
    if(!('setAppBadge' in navigator)) return;
    if(due.count > 0) navigator.setAppBadge(due.count); else navigator.clearAppBadge();
  } catch(e){}
}

function nudgeOnOpen(){
  let due;
  try { due = computeDueToday(); } catch(e){ return; }
  refreshAppBadge(due);
  // Local notification — only if granted, only once per day, only if something's due.
  if(due.count === 0) return;
  if(!('Notification' in window) || Notification.permission !== 'granted') return;
  const today = todayISO();
  if(localStorage.getItem('bb_last_nudge') === today) return;
  localStorage.setItem('bb_last_nudge', today);
  const parts = [];
  if(due.toOpen.length) parts.push(`${due.toOpen.length} to open`);
  if(due.reopen.length) parts.push(`${due.reopen.length} eligible to reopen`);
  if(due.toClose.length) parts.push(`${due.toClose.length} to close`);
  if(due.reminders.length) parts.push(`${due.reminders.length} reminder${due.reminders.length>1?'s':''}`);
  if(due.ddCleared.length) parts.push(`${due.ddCleared.length} DD cleared`);
  const dueDl = due.deadlines.filter(x => x.late === 0).length;
  if(dueDl) parts.push(`${dueDl} deadline${dueDl > 1 ? 's' : ''}`);
  const title = `Bank bonuses: ${due.count} need${due.count === 1 ? 's' : ''} attention`;
  const opts = { body: parts.join(' · '), tag: 'bb-due-'+today,
    icon: '/static/bank-bonus/icon-192.png', badge: '/static/bank-bonus/icon-192.png' };
  try {
    if(navigator.serviceWorker && navigator.serviceWorker.ready && navigator.serviceWorker.ready.then){
      navigator.serviceWorker.ready
        .then(r => r.showNotification(title, opts))
        .catch(() => { try { new Notification(title, opts); } catch(e){} });
    } else {
      new Notification(title, opts);
    }
  } catch(e){}
}

function render_today(){
  const section = $('#section-today');
  let html = '';

  const { toOpen, reopen, toClose, reminders, ddCleared, deadlines, steps, stepsSoon, count } = computeDueToday();

  if(count === 0 && !deadlines.length && !stepsSoon.length) {
    if(accounts.length === 0){
      // No accounts yet: walk a new user through setting it up.
      html = getStartedHTML();
    } else {
      // Caught up for today, but accounts still exist — show the totals so an empty
      // Today screen is never mistaken for "my data is gone."
      const o = accounts.filter(a => a.status === 'open').length;
      const p = accounts.filter(a => a.status === 'planned').length;
      const c = accounts.filter(a => a.status === 'closed').length;
      html = `<div class="card">
        <div class="card-header">Nothing due today</div>
        <p style="margin:0 0 12px;color:var(--muted)">You're all caught up. Your ${accounts.length} accounts are still here:</p>
        <div class="summary-strip" style="margin:0 0 12px">
          <div class="stat"><div class="stat-label">Open</div><div class="stat-value">${o}</div></div>
          <div class="stat"><div class="stat-label">Planned</div><div class="stat-value">${p}</div></div>
          <div class="stat"><div class="stat-label">Closed</div><div class="stat-value">${c}</div></div>
        </div>
        <div class="action-bar" style="margin:0">
          <button data-action="show" data-a1="active">View accounts</button>
          <button class="sec" data-action="show" data-a1="reports">Reports</button>
          <button class="sec" data-action="show" data-a1="calendar">Calendar</button>
        </div>
      </div>`;
    }
  } else {
    if(toOpen.length) {
      html += '<div class="card"><div class="card-header">Accounts to open</div>';
      toOpen.forEach(a => {
        if(a.dates.applied && !a.dates.opened){
          html += `<div class="list-item clickable applied-item" data-action="editAccount" data-a1="${esc(a.id)}"><div><strong>${esc(a.institution)}</strong> (${esc(a.person)})<br><span style="font-size:12px;color:var(--muted)">Applied ${esc(fmtDate(a.dates.applied))}. Did they approve you?</span></div><div class="applied-btns"><button data-stop="1" data-action="approveApplied" data-a1="${esc(a.id)}">Approved</button><button class="sec" data-stop="1" data-action="declineApplied" data-a1="${esc(a.id)}">Declined</button></div></div>`;
          return;
        }
        html += `<div class="list-item clickable" data-action="editAccount" data-a1="${esc(a.id)}"><div><strong>${esc(a.institution)}</strong> (${esc(a.person)})${lateNote(a.late)}<br><span style="font-size:12px;color:var(--muted)">${money(a.bonus)} bonus, ${money(a.directDepositTotal)} DD</span></div><span style="color:var(--faint);font-size:18px">›</span></div>`;
      });
      html += '</div>';
    }

    if(steps.length || stepsSoon.length) {
      html += '<div class="card"><div class="card-header">Steps</div>';
      const row = (x, soon) => {
        const a = x.account;
        const when = soon ? ` <span style="color:var(--muted)">${esc(stepWhen(x, todayISO()))}</span>` : (x.late ? lateNote(x.late) : ' <span style="color:var(--muted)">today</span>');
        const btn = x.id === 'purchases'
          ? `<button class="sec" data-stop="1" data-action="addPurchase" data-a1="${esc(a.id)}" data-a2="1">+1 (${x.made} of ${x.count})</button>`
          : `<button class="sec" data-stop="1" data-action="markStep" data-a1="${esc(a.id)}" data-a2="${esc(x.id)}">Done</button>`;
        return `<div class="list-item clickable${soon ? ' step-soon' : ''}" data-action="editAccount" data-a1="${esc(a.id)}"><div><strong>${esc(a.institution)}</strong> (${esc(a.person)})${when}<br><span style="font-size:13px">${esc(x.label)}</span></div><div style="display:flex;align-items:center;gap:8px">${btn}${soon ? '' : `<button class="sec step-later" data-stop="1" data-action="snoozeStep" data-a1="${esc(a.id)}" data-a2="${esc(x.id)}">Later</button>`}<span style="color:var(--faint);font-size:18px">›</span></div></div>`;
      };
      steps.forEach(x => { html += row(x, false); });
      if(stepsSoon.length){
        html += '<div class="step-soon-head">Next 7 days</div>';
        stepsSoon.forEach(x => { html += row(x, true); });
      }
      html += '</div>';
    }

    if(reopen.length) {
      html += '<div class="card"><div class="card-header">Eligible to reopen</div>';
      reopen.forEach(a => {
        const since = a.late ? `since ${fmtDate(a.reopenOn)}` : 'from today';
        const note = a.status === 'open' ? `Eligible ${since}; this account is still open`
          : a.status === 'declined' ? `Declined before; you can apply again ${since}` : `Eligible ${since}`;
        html += `<div class="list-item clickable" data-action="editAccount" data-a1="${esc(a.id)}"><div><strong>${esc(a.institution)}</strong> (${esc(a.person)})<br><span style="font-size:12px;color:var(--muted)">${note}</span></div><div style="display:flex;align-items:center;gap:8px"><button class="sec" data-stop="1" data-action="dismissReopen" data-a1="${esc(a.id)}">Dismiss</button><span style="color:var(--faint);font-size:18px">›</span></div></div>`;
      });
      html += '</div>';
    }

    if(toClose.length) {
      html += '<div class="card"><div class="card-header">Accounts to close</div>';
      toClose.forEach(a => {
        html += `<div class="list-item clickable" data-action="editAccount" data-a1="${esc(a.id)}"><div><strong>${esc(a.institution)}</strong> (${esc(a.person)})${lateNote(a.late)}</div><span style="color:var(--faint);font-size:18px">›</span></div>`;
      });
      html += '</div>';
    }

    if(deadlines.length) {
      html += '<div class="card"><div class="card-header">Deadlines</div>';
      deadlines.forEach(x => {
        const a = x.account;
        const what = x.kind === 'req' ? 'Requirements due' : 'Minimum balance hold ends';
        const when = x.late > 0 ? lateNote(x.late) : ` <span style="color:var(--muted)">${x.late === 0 ? 'today' : x.late === -1 ? 'tomorrow' : 'in ' + (-x.late) + ' days'}</span>`;
        html += `<div class="list-item clickable" data-action="editAccount" data-a1="${esc(a.id)}"><div><strong>${esc(a.institution)}</strong> (${esc(a.person)})${when}<br><span style="font-size:12px;color:var(--muted)">${what} ${fmtDate(x.date)}</span></div><span style="color:var(--faint);font-size:18px">›</span></div>`;
      });
      html += '</div>';
    }

    if(reminders.length) {
      html += '<div class="card"><div class="card-header">Reminders</div>';
      reminders.forEach(r => {
        html += `<div class="list-item clickable" data-action="editAccount" data-a1="${esc(r.accountId)}"><div><strong>${esc(r.institution)}</strong> (${esc(r.person)})${lateNote(r.late)}<br><span style="font-size:13px">${esc(r.note)}</span></div><div style="display:flex;align-items:center;gap:8px"><button class="sec" data-stop="1" data-action="markReminderDone" data-a1="${esc(r.accountId)}" data-a2="${esc(r.id)}">Done</button><span style="color:var(--faint);font-size:18px">›</span></div></div>`;
      });
      html += '</div>';
    }

    if(ddCleared.length) {
      html += '<div class="card"><div class="card-header">First direct deposit cleared yesterday</div>';
      ddCleared.forEach(a => {
        html += `<div class="list-item clickable" data-action="editAccount" data-a1="${esc(a.id)}"><div><strong>${esc(a.institution)}</strong> (${esc(a.person)})</div><span style="color:var(--faint);font-size:18px">›</span></div>`;
      });
      html += '</div>';
    }
  }

  setNavBadge(count);
  if(accounts.some(a => a && a.status === 'open')) html = floatCardHTML() + html;
  section.innerHTML = html;
}

// Stop showing a passed reopen date on Today without opening a new account.
// Settle a Today row in place rather than redrawing, so nothing below it jumps
// under the user's finger. It drops off on the next visit to Today.
function settleRow(el, label){
  if(!el) { render_today(); return; }
  el.style.width = el.offsetWidth + 'px';
  el.disabled = true;
  el.textContent = label;
  const row = el.closest('.list-item');
  if(row){ row.style.opacity = '0.5'; row.removeAttribute('data-action'); row.classList.remove('clickable'); }
}

async function dismissReopen(el, accountId){
  const acc = accounts.find(a => a.id === accountId);
  if(!acc) return;
  acc.reopenDismissedOn = todayISO();
  await saveAccounts('Dismiss reopen: ' + acc.institution);
  settleRow(el, 'Dismissed');
  toast(acc.institution + ' dismissed');
}

async function markReminderDone(el, accountId, reminderId){
  const acc = accounts.find(a => a.id === accountId);
  if(acc && acc.reminders) {
    const rem = acc.reminders.find(r => r.id === reminderId);
    if(rem) {
      rem.done = true;
      await saveAccounts('Mark reminder done');
      settleRow(el, 'Done ✓');
      toast('Reminder marked done');
    }
  }
}

// Per-tab browse filters (person + free-text search).
const acctFilter = { active: {person:'all', q:'', status:'open'}, planned: {person:'all', q:''} };

function filterBarHTML(tab){
  const f = acctFilter[tab];
  const personChips = ['all', ...(config.people || [])].map(p =>
    `<button class="chip ${f.person===p?'active':''}" data-action="setPersonFilter" data-a1="${esc(tab)}" data-a2="${esc(p)}">${p==='all'?'Everyone':esc(p)}</button>`).join('');
  const addLabel = tab==='active' ? '+ Add Account' : '+ Add Planned';
  const addStatus = tab==='active' ? 'open' : 'planned';
  // Accounts holds every status; Planned is one of its chips (its own section).
  const cur = tab === 'planned' ? 'planned' : (acctFilter.active.status || 'open');
  const statusChips = `<div class="chips">${[['planned','Planned'],['open','Open'],['closed','Closed'],['declined','Declined']].map(([v, l]) =>
      `<button class="chip ${cur===v?'active':''}" data-action="setStatusFilter" data-a1="${v}">${l}</button>`).join('')}</div>`;
  return `<div class="filter-bar">
      ${statusChips}
      <div class="chips">${personChips}</div>
      <input class="search-input" type="search" placeholder="Search institution… ( / )" value="${esc(f.q)}"
        data-input="setSearchFilter" data-a1="${esc(tab)}">
      <button data-action="addAccount" data-a1="${esc(addStatus)}">${addLabel}</button>
    </div>`;
}
function setPersonFilter(tab, person){ acctFilter[tab].person = person; const fn = RENDERERS[tab]; if(fn) fn(); }
function setStatusFilter(status){
  if(status === 'planned'){ show('planned'); return; }
  acctFilter.active.status = status;
  if(currentTab() === 'active') render_active(); else show('active');
}
function setSearchFilter(tab, q){
  acctFilter[tab].q = q;
  const ql = q.trim().toLowerCase();
  document.querySelectorAll(`#section-${tab} [data-inst]`).forEach(card => {
    card.style.display = card.getAttribute('data-inst').includes(ql) ? '' : 'none';
  });
}
function matchPerson(tab, a){ const p = acctFilter[tab].person; return p==='all' || a.person===p; }

function render_active(){
  const section = $('#section-active');
  const sf = acctFilter.active.status || 'open';
  const visible = accounts.filter(a => a.status === sf && matchPerson('active', a));

  if(accounts.filter(a => a.status === sf).length === 0){
    const emptyMsg = sf === 'closed' ? 'No closed accounts yet.' : sf === 'declined' ? 'No declined applications.' : 'No open accounts yet.';
    section.innerHTML = filterBarHTML('active') + `<div class="empty">${emptyMsg}</div>`;
    return;
  }

  let html = filterBarHTML('active');

  if(sf === 'declined'){
    visible.forEach(a => {
      const why = (DECLINE_REASONS[a.declineReason] || DECLINE_REASONS.other)[0];
      html += `<div class="card clickable st-closed" data-inst="${esc((a.institution||'').toLowerCase())}" data-action="editAccount" data-a1="${esc(a.id)}">
        <div class="card-header"><span class="card-title">${esc(a.institution)} ${personChip(a.person)}</span>${statusPill('declined')}</div>
        <div class="row">
          <div class="row-item"><div class="label">Declined</div><div class="value">${fmtDate(a.dates.declined)||'—'}</div></div>
          <div class="row-item"><div class="label">Try again from</div><div class="value">${fmtDate(a.dates.reopenAfter)||'—'}</div></div>
        </div>
        <div class="offer-notes">${esc(why)}</div>
      </div>`;
    });
  } else if(sf === 'closed'){
    visible.forEach(a => {
      html += `<div class="card clickable st-closed" data-inst="${esc((a.institution||'').toLowerCase())}" data-action="editAccount" data-a1="${esc(a.id)}">
        <div class="card-header"><span class="card-title">${esc(a.institution)} ${personChip(a.person)}</span>${statusPill('closed')}</div>
        <div class="row">
          <div class="row-item"><div class="label">Bonus</div><div class="value money">${money(a.bonus)}</div></div>
          <div class="row-item"><div class="label">Opened</div><div class="value">${fmtDate(a.dates.opened)||'—'}</div></div>
          <div class="row-item"><div class="label">Closed</div><div class="value">${fmtDate(a.dates.closed)||'—'}</div></div>
          <div class="row-item"><div class="label">Bonus Paid</div><div class="value">${fmtDate(a.dates.bonusPaidOut)||'—'}</div></div>
        </div>
      </div>`;
    });
  } else {
    visible.forEach(a => {
      html += `<div class="card clickable st-open" data-inst="${esc((a.institution||'').toLowerCase())}" data-action="editAccount" data-a1="${esc(a.id)}">
        <div class="card-header"><span class="card-title">${esc(a.institution)} ${personChip(a.person)}</span>${statusPill('open')}</div>
        <div class="row">
          <div class="row-item"><div class="label">Bonus</div><div class="value money">${money(a.bonus)}</div></div>
          <div class="row-item"><div class="label">DD Total</div><div class="value money">${money(a.directDepositTotal)}</div></div>
          <div class="row-item"><div class="label">Opened</div><input type="date" class="date-quick" value="${esc(a.dates.opened||'')}" title="Opened date" data-stop="1" data-change="quickUpdateDate" data-a1="${esc(a.id)}" data-a2="opened"></div>
          <div class="row-item"><div class="label">First DD</div><input type="date" class="date-quick" value="${esc(a.dates.firstDD||'')}" title="First DD date" data-stop="1" data-change="quickUpdateDate" data-a1="${esc(a.id)}" data-a2="firstDD"></div>
        </div>
        ${deadlineLine(a)}
      </div>`;
    });
  }

  if(visible.length === 0) html += `<div class="empty">No matches for this filter.</div>`;
  section.innerHTML = html;
  setSearchFilter('active', acctFilter.active.q);
}

function render_planned(){
  const section = $('#section-planned');
  const planned = accounts.filter(a => a.status === 'planned' && matchPerson('planned', a));

  if(accounts.filter(a => a.status === 'planned').length === 0) {
    section.innerHTML = filterBarHTML('planned') + `<div class="empty">No planned accounts yet.</div>`;
    return;
  }

  let html = filterBarHTML('planned');
  planned.forEach(a => {
    html += `<div class="card st-planned clickable" data-inst="${esc((a.institution||'').toLowerCase())}" data-action="editAccount" data-a1="${esc(a.id)}">
      <div class="card-header"><span class="card-title">${esc(a.institution)} ${personChip(a.person)}</span>${statusPill('planned')}</div>
      <div class="row">
        <div class="row-item"><div class="label">Bonus</div><div class="value money">${money(a.bonus)}</div></div>
        <div class="row-item"><div class="label">DD Req</div><div class="value money">${money(a.directDepositTotal)}</div></div>
        <div class="row-item"><div class="label">Planned Open</div><input type="date" class="date-quick" value="${esc(a.dates.plannedOpen||'')}" title="Planned open date" data-stop="1" data-change="quickUpdateDate" data-a1="${esc(a.id)}" data-a2="plannedOpen"></div>
      </div>
      <div class="action-bar" style="margin-top:0">
        <button data-stop="1" data-action="openPlanned" data-a1="${esc(a.id)}">Mark as opened</button>
        <button class="sec" data-stop="1" data-action="editAccount" data-a1="${esc(a.id)}">Edit</button>
      </div>
    </div>`;
  });
  if(planned.length === 0) html += `<div class="empty">No matches for this filter.</div>`;
  section.innerHTML = html;
  setSearchFilter('planned', acctFilter.planned.q);
}

// Quick inline date edit from the list cards (no detail-view round trip).
async function quickUpdateDate(accountId, field, iso){
  const a = accounts.find(x => x.id === accountId);
  if(!a) return;
  a.dates[field] = iso || null;
  // Redraw the tab the edit came from too: its card shows deadlines worked out from these dates.
  try { await saveAccounts('Update ' + field); if(currentTab() !== 'today') render_today(); rerenderCurrent(); toast('Date updated'); }
  catch(e){ toast('Save error: ' + e.message); }
}

// Create a fresh account directly (no offer detour).
async function addAccount(defaultStatus='planned'){
  if(!(config.people || []).length){ toast('Add people in Settings first'); return; }
  const personOpts = (config.people || []).map(p => `<option value="${esc(p)}">${esc(p)}</option>`).join('');
  const statusOpts = ['planned','open'].map(s => `<option value="${s}" ${s===defaultStatus?'selected':''}>${s}</option>`).join('');
  const r = await modal(`<p><strong>Add a new account</strong></p>
    <input type="text" id="na_inst" placeholder="Institution name" autofocus>
    <div class="row">
      <div class="row-item"><div class="label">Person</div><select id="na_person">${personOpts}</select></div>
      <div class="row-item"><div class="label">Status</div><select id="na_status">${statusOpts}</select></div>
    </div>
    <div class="row">
      <div class="row-item"><div class="label">Bonus</div><div class="money-field"><span class="money-prefix">$</span><input type="text" inputmode="decimal" id="na_bonus" placeholder="0" data-blur="reformatMoney"></div></div>
      <div class="row-item"><div class="label">DD required</div><div class="money-field"><span class="money-prefix">$</span><input type="text" inputmode="decimal" id="na_dd" placeholder="0" data-blur="reformatMoney"></div></div>
    </div>
    <div class="row" style="justify-content:flex-end"><button class="sec" data-mcancel>Cancel</button><button data-mval="save">Add</button></div>`);
  if(r !== 'save') return;
  const inst = $('#na_inst').value.trim();
  if(!inst){ toast('Institution name required'); return; }
  const status = $('#na_status').value;
  const acc = {
    id: uid('a'), offerId: null, institution: inst, person: $('#na_person').value, status,
    bonus: parseMoney($('#na_bonus').value) || 0, referralValue: null,
    directDepositTotal: parseMoney($('#na_dd').value) || 0, requiresMultipleDeposits: false,
    nbDeposits: null, minBalance: null, minBalDays: null, additionalRequirements: '',
    daysToCompleteReq: 90, bonusTiming: '', avoidFees: '', churnable: false, monthsTillReopen: null, notes: '',
    dates: { plannedOpen: status==='planned'?todayISO():null, opened: status==='open'?todayISO():null,
      firstDD: null, bonusPaidOut: null, closed: null, reopenAfter: null },
    tasks: { estatements:false, alerts:false, ddSetup:false, documented:false, reminders:false, referrals:false },
    reminders: [], ddPlan: []
  };
  accounts.push(acc);
  try {
    await saveAccounts('Add account: ' + inst);
    show(status==='open' ? 'active' : 'planned');
    render_today();
    toast(inst + ' added');
  } catch(e){ toast('Save error: ' + e.message); }
}

async function openPlanned(accountId){
  const acc = accounts.find(a => a.id === accountId);
  if(acc && acc.status === 'planned') {
    acc.status = 'open';
    acc.dates.opened = todayISO();
    await saveAccounts('Open planned account: ' + acc.institution);
    render_planned();
    render_today();
    toast(acc.institution + ' marked as open');
  }
}

function render_offers(){
  const section = $('#section-offers');
  const backlog = offers.filter(o => o.status === 'backlog');

  // Cards (not a table) so there's no horizontal scroll on phones and the
  // action buttons get full, non-overlapping tap targets.
  let html = `<div class="filter-bar"><button data-action="addOffer">+ Add Offer</button></div>`;

  if(backlog.length === 0) {
    html += `<div class="empty">No offers in your backlog yet.
      <div class="empty-cta"><button data-action="addOffer">+ Add Offer</button></div></div>`;
    section.innerHTML = html;
    return;
  }
  const S = rankSettings();
  const free = S.floatLimit - floatInUse();
  const GROUP_LABEL = ['', 'Terms missing', 'Waiting to reopen', 'Already have one', 'Had one, no reopen date', 'Not in your state', 'Offer ended'];
  // One card for each person who could open it (Isaiah, Dec 5): Centra shows
  // twice for Me and Grace, and each can be opened or ignored on its own.
  const rows = [], ignored = [];
  backlog.forEach(o => {
    const r = rankOffer(o);
    const people = offerPeople(o);
    (people.length ? people : [null]).forEach(p => {
      const ig = ignoreState(o, p);
      if(ig && ig.active) ignored.push({o, p, ig});
      else rows.push({o, r, p, ig, g: personGroup(o, r, p)});
    });
  });
  rows.sort((x, y) => x.g - y.g || y.r.perHour - x.r.perHour);
  html += planSummaryHTML();
  html += `<div class="rank-summary">Ranked by after-tax dollars per hour of your time. <button class="rank-how-btn" data-action="showFloat">Float in use: ${dollars(S.floatLimit - free)} of ${dollars(S.floatLimit)}</button>. <button class="rank-how-btn" data-action="showHowItWorks">How it works</button> · <button class="rank-how-btn" data-action="showUnderTheHood">Under the hood</button></div>`;
  let n = 0;
  rows.forEach(({o, r, p, ig, g}) => {
    const fits = r.float <= free;
    const rankTag = g === 0 ? `<span class="rank-no">#${++n}</span>` : `<span class="pill rank-group">${GROUP_LABEL[g]}</span>`;
    const uses = [
      `Paycheck ${r.paycheck ? dollars(r.paycheck) : 'none'}`,
      `Float ${r.float ? dollars(r.float) + (r.lost >= 0.5 ? ` (${dollars(r.lost)} lost interest)` : '') : 'none'}`,
      `${Math.round(r.minutes)} min`,
    ].join(' · ');
    const how = [r.feeHow, r.mode === 'sweep' ? 'sweep deposits out' : '', r.transferIn ? `move in ${dollars(r.transferIn)}` : ''].filter(Boolean).join(' · ');
    const canOpen = g === 0 || g === 1;
    const page = bankPage(o);
    html += `<div class="card clickable offer-card${g ? ' rank-dim' : ''}" data-action="editOffer" data-a1="${esc(o.id)}" data-person="${esc(p || '')}">
      <div class="card-header"><span class="card-title">${esc(o.institution)}${p ? ' ' + personChip(p) : ''}</span>${o.needsVerification ? `<span class="pill pill-verify" data-verify-pill="${esc(o.id)}">Verify terms</span>` : ''}</div>
      <div class="row">
        <div class="row-item"><div class="label">Bonus</div><div class="value money">${money(o.bonus)}</div></div>
        <div class="row-item"><div class="label">DD required</div><div class="value money">${money(o.directDepositTotal)}</div></div>
      </div>
      <div class="rank-line">${rankTag} <span class="rank-rate">${r.missingTerms ? '—' : dollars(r.perHour) + '/hr'}</span></div>
      <div class="rank-uses">${esc(uses)}</div>
      <div class="rank-how">${esc(how)}</div>
      ${endsLine(o)}
      ${checkedLine(o)}
      ${(o.states || []).length ? `<div class="rank-how">${esc(o.states.length > 6 ? o.states.length + ' states' : o.states.join(', ') + ' only')}</div>` : ''}
      ${g === 0 && !fits ? `<div class="rank-warn">Float full: needs ${dollars(r.float)}, ${dollars(Math.max(0, free))} free</div>` : ''}
      ${ig && ig.changed ? `<div class="rank-warn">Back from Ignored: the terms changed since ${esc(fmtDate(ig.on))}</div>` : ''}
      ${page ? '' : `<div class="offer-nolink">No link to the bank's terms yet</div>`}
      ${eligibilityLine(o, p)}
      ${o.notes ? `<div class="offer-notes">${esc(o.notes)}</div>` : ''}
      <div class="action-bar offer-actions">
        ${canOpen ? `<button data-stop="1" data-action="openOffer" data-a1="${esc(o.id)}" data-a2="${esc(p || '')}">Open</button>` : ''}
        <button class="sec" data-stop="1" data-action="ignoreOffer" data-a1="${esc(o.id)}" data-a2="${esc(p || '')}">Ignore</button>
        ${page ? `<a class="btn sec" data-stop="1" href="${esc(page)}" target="_blank" rel="noopener noreferrer">Terms</a>`
          : `<button class="sec" data-stop="1" data-action="addOfferLink" data-a1="${esc(o.id)}">Terms</button>`}
      </div>
    </div>`;
  });
  if(ignored.length){
    ignored.sort((x, y) => (x.o.institution || '').localeCompare(y.o.institution || ''));
    html += `<div class="offers-sec">Ignored</div>`;
    ignored.forEach(({o, p, ig}) => {
      html += `<div class="card offer-ignored">
        <div class="card-header"><span class="card-title">${esc(o.institution)}${p ? ' ' + personChip(p) : ''}</span><span class="rank-how">${money(o.bonus)}</span></div>
        <div class="rank-how">Ignored ${esc(fmtDate(ig.on))}. It comes back here if its terms change.</div>
        <div class="action-bar offer-actions">
          <button class="sec" data-action="unignoreOffer" data-a1="${esc(o.id)}" data-a2="${esc(p || '')}">Bring back</button>
        </div>
      </div>`;
    });
  }
  section.innerHTML = html;
}

async function addOffer(){
  const result = await modal(`
    <p><strong>Add a new offer to backlog</strong></p>
    <input type="text" id="off_inst" placeholder="Institution name" autofocus>
    <div class="row">
      <div class="row-item"><div class="label">Bonus</div><div class="money-field"><span class="money-prefix">$</span><input type="text" inputmode="decimal" id="off_bonus" placeholder="0" data-blur="reformatMoney"></div></div>
      <div class="row-item"><div class="label">DD required</div><div class="money-field"><span class="money-prefix">$</span><input type="text" inputmode="decimal" id="off_dd" placeholder="0" data-blur="reformatMoney"></div></div>
    </div>
    <div class="row" style="justify-content:flex-end">
      <button class="sec" data-mcancel>Cancel</button>
      <button data-mval="save">Add</button>
    </div>
  `);

  if(result === 'save') {
    const inst = $('#off_inst').value.trim();
    const bonus = parseMoney($('#off_bonus').value) || 0;
    const dd = parseMoney($('#off_dd').value) || 0;

    if(!inst) { toast('Institution name required'); return; }

    offers.push({
      id: uid('o'),
      institution: inst,
      person: null,
      bonus,
      referralValue: null,
      directDepositTotal: dd,
      requiresMultipleDeposits: false,
      nbDeposits: null,
      minBalance: null,
      minBalDays: null,
      additionalRequirements: '',
      daysToCompleteReq: 90,
      bonusTiming: '',
      avoidFees: '',
      churnable: false,
      monthsTillReopen: null,
      notes: '',
      status: 'backlog'
    });

    await saveOffers('Add offer: ' + inst);
    render_offers();
    toast(inst + ' added to backlog');
  }
}

async function promoteOffer(offerId, toStatus, who, extra, toastText, mutate){
  const offer = offers.find(o => o.id === offerId);
  if(!offer) return;

  // Ask which person
  // esc() on both: the attribute (which a hostile name would otherwise close)
  // and the label (which would otherwise inject markup). The rewrite above took
  // names out of executable positions; this keeps them out of markup too.
  const personList = offerPeople(offer)
    .map(p => { const e = eligibility(offer, p);
      return `<button ${e.state === 'ok' ? '' : 'class="sec" '}data-mval="${esc(p)}">${esc(p)}${e.state === 'ok' ? '' : ` <span style="font-size:11px">(${esc(e.label)})</span>`}</button>`; })
    .join('');
  const result = who || await modal(`
    <p><strong>Who is opening ${esc(offer.institution)}?</strong></p>
    ${offer.needsVerification ? '<p class="offer-notes">These terms haven\'t been verified. Check the bank\'s current offer first.</p>' : ''}
    <div class="row">${personList}</div>
  `);

  if(!result) return;

  const person = result;
  const acc = {
    id: uid('a'),
    offerId: offerId,
    institution: offer.institution,
    person: person,
    status: toStatus,
    bonus: offer.bonus,
    referralValue: offer.referralValue,
    directDepositTotal: offer.directDepositTotal,
    requiresMultipleDeposits: offer.requiresMultipleDeposits,
    nbDeposits: offer.nbDeposits,
    minBalance: offer.minBalance,
    minBalDays: offer.minBalDays,
    additionalRequirements: offer.additionalRequirements,
    daysToCompleteReq: offer.daysToCompleteReq,
    bonusTiming: offer.bonusTiming,
    avoidFees: offer.avoidFees,
    fee: offer.fee ? JSON.parse(JSON.stringify(offer.fee)) : undefined,
    time: offer.time ? {...offer.time} : undefined,
    keepOpenDays: offer.keepOpenDays ?? null,
    churnable: offer.churnable,
    monthsTillReopen: offer.monthsTillReopen,
    notes: offer.notes,
    source: offer.source ? JSON.parse(JSON.stringify(offer.source)) : undefined,
    dates: {
      plannedOpen: null,
      opened: toStatus === 'open' ? todayISO() : null,
      firstDD: null,
      bonusPaidOut: null,
      closed: null,
      reopenAfter: null
    },
    tasks: {
      estatements: false,
      alerts: false,
      ddSetup: false,
      documented: false,
      reminders: false,
      referrals: false
    },
    reminders: [],
    ddPlan: []
  };

  if(extra){
    const {dates, ...rest} = extra;
    Object.keys(rest).forEach(k => { if(rest[k] !== undefined) acc[k] = rest[k]; });
    if(dates) Object.assign(acc.dates, dates);
  }
  if(mutate) mutate(acc);
  accounts.push(acc);
  // The offer stays for anyone else who could still open it (Isaiah, Dec 5:
  // one person's deal doesn't take the offer from the other).
  const others = offerPeople(offer).filter(q => q !== person);
  if(others.every(q => eligibility(offer, q).state === 'has')) offer.status = 'archived';

  await saveBatch(['db/accounts.json', 'db/offers.json'], 'Promote offer: ' + offer.institution);
  afterAccountsSaved();
  render_offers();
  render_planned();
  render_today();
  if(toastText !== null) toast(toastText || (toStatus === 'open' ? `${offer.institution} opened for ${person}` : `${offer.institution} added to Planned for ${person}`));
  return acc;
}

// The bank's offer page that a scraped offer's terms came from (deal scraping,
// wish-list #8). Only plain https links are shown.
function bankPage(o){
  const u = o && o.source && o.source.bank;
  return typeof u === 'string' && /^https:\/\/[^\s"'<>]+$/.test(u) ? u : '';
}

// Offers brought over from the old spreadsheet, and offers the deal-scraping
// run couldn't settle, carry needsVerification until the terms are confirmed
// in Edit or the weekly review checks them on the bank's page.

// Edit an offer (Isaiah's edit screen, Dec 5): the bank's page first, then the
// terms as plain label and field rows, a Fees card (monthly fee with how to get
// it waived, then the early closing fee), what the offer takes in time, and
// notes. A blank fee means "not on file"; 0 means no monthly fee. Every field
// the user changes is listed in typedFields so the weekly review leaves it be.
const TERM_PATHS = ['institution', 'bonus', 'directDepositTotal', 'nbDeposits', 'daysToCompleteReq', 'minBalance',
  'minBalDays', 'keepOpenDays', 'monthsTillReopen', 'expires', 'states', 'additionalRequirements', 'source.bank',
  'fee.monthly', 'fee.avoid', 'fee.expectAvoid', 'fee.graceMonths', 'fee.earlyCloseFee', 'fee.earlyCloseDays',
  'fee.minutes', 'avoidFees', 'time.open', 'time.transfer', 'time.upkeep', 'time.purchase', 'time.purchaseMin',
  'time.close', 'notes'];
function termAt(o, path){
  const v = path.split('.').reduce((x, k) => (x == null ? undefined : x[k]), o);
  if(path === 'fee.graceMonths' && !v) return null;   // 0 and blank both mean none
  return v === undefined || v === '' || (Array.isArray(v) && !v.length) ? null : v;
}
function typedChanges(before, after){
  const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
  return TERM_PATHS.filter(p => !same(termAt(before, p), termAt(after, p)));
}
// The sentence the weekly review read a term from, if it kept one
// (source.quotes, keyed by field). Shown from the info icon beside the field.
function termQuote(o, path){
  const q = o && o.source && o.source.quotes;
  const t = q && typeof q[path] === 'string' ? q[path].trim() : '';
  return t ? t.slice(0, 600) : '';
}
function quoteBtn(o, path){
  const q = termQuote(o, path);
  if(!q) return '';
  const id = 'q_' + path.replace(/\W/g, '_');
  const read = o.source && /^\d{4}-\d{2}-\d{2}$/.test(o.source.read || '') ? ` Read ${esc(fmtDate(o.source.read))}.` : '';
  return `<button type="button" class="info-btn" popovertarget="${id}" aria-label="Where this came from" title="Where this came from">i</button>`
    + `<div popover id="${id}" class="quote-pop"><p>“${esc(q)}”</p><p class="quote-src">From the bank's offer page.${read}</p></div>`;
}
// One fee waiver row. The fields shown follow the type; "Counted as" lists
// the kinds WAIVER_TYPES knows for it.
function waiverRowHTML(i, w){
  const t = WAIVER_TYPES[w.type] ? w.type : 'balance';
  const W = WAIVER_TYPES[t], kinds = Object.entries(W.kinds);
  const v = n => n == null ? '' : esc(String(n));
  const types = Object.entries(WAIVER_TYPES).map(([k, x]) => `<option value="${k}"${k === t ? ' selected' : ''}>${esc(x.label)}</option>`).join('');
  const kindSel = kinds.length > 1 ? `<div class="row-item"><div class="label">Counted as</div><select id="eo_wv_kind_${i}">${
    kinds.map(([k, l]) => `<option value="${k}"${(w.kind || kinds[0][0]) === k ? ' selected' : ''}>${esc(l)}</option>`).join('')}</select></div>` : '';
  const money = (label, val) => `<div class="row-item"><div class="label">${label}</div><div class="money-field"><span class="money-prefix">$</span><input type="text" inputmode="decimal" id="eo_wv_amt_${i}" value="${fmtMoneyInput(val)}" data-blur="reformatMoney"></div></div>`;
  const count = (label, val) => `<div class="row-item"><div class="label">${label}</div><input type="number" inputmode="numeric" min="0" id="eo_wv_count_${i}" value="${v(val)}"></div>`;
  const text = (label, val, ph) => `<div class="row-item"><div class="label">${label}</div><input type="text" id="eo_wv_text_${i}" value="${esc(val || '')}" placeholder="${ph}"></div>`;
  let fields = '';
  if(t === 'deposit') fields = `${money('Amount', w.amount)}${kindSel}${(w.kind === 'count') ? count('Deposits a month', w.count) : ''}`;
  else if(t === 'balance') fields = `${money('Amount', w.amount)}${kindSel}`;
  else if(t === 'purchases') fields = `${count('Purchases a month', w.count)}<div class="row-item"><div class="label">Each at least</div><div class="money-field"><span class="money-prefix">$</span><input type="text" inputmode="decimal" id="eo_wv_min_${i}" value="${fmtMoneyInput(w.minAmount)}" data-blur="reformatMoney"></div></div>`;
  else if(t === 'activity') fields = `${count('Number a month', w.count)}${text('What counts', w.text, 'e.g. bill pays')}`;
  else if(t === 'age') fields = `<div class="row-item"><div class="label">Age</div><input type="number" inputmode="numeric" min="0" id="eo_wv_age_${i}" value="${v(w.age)}"></div>${kindSel}`;
  else if(t === 'product' || t === 'other') fields = text('What it takes', w.text, t === 'product' ? 'e.g. a savings account' : 'e.g. a student');
  return `<div class="wv-row" data-i="${i}">
    <div class="row"><div class="row-item"><div class="label">Waived by</div><select id="eo_wv_type_${i}" data-change="waiverTypeChange" data-a1="${i}">${types}</select></div>
    <div class="row-item wv-remove"><button type="button" class="sec" data-action="removeWaiverRow" data-a1="${i}" aria-label="Remove this way">Remove</button></div></div>
    ${fields ? `<div class="row">${fields}</div>` : ''}
  </div>`;
}
function addWaiverRow(){
  const box = document.querySelector('.modal-ov:not([data-closing]) #eo_waivers');
  if(!box) return;
  const i = Math.max(-1, ...[...box.querySelectorAll('.wv-row')].map(r => +r.dataset.i)) + 1;
  box.insertAdjacentHTML('beforeend', waiverRowHTML(i, {type: 'balance'}));
  const sel = box.querySelector(`#eo_wv_type_${i}`);
  if(sel) sel.focus();
}
function removeWaiverRow(i){
  const row = document.querySelector(`.modal-ov:not([data-closing]) .wv-row[data-i="${CSS.escape(String(i))}"]`);
  if(row) row.remove();
}
function waiverTypeChange(sel, i){
  const row = sel.closest('.wv-row');
  if(!row) return;
  row.removeAttribute('data-orig');
  const tmp = document.createElement('div');
  tmp.innerHTML = waiverRowHTML(i, {type: sel.value});
  row.replaceWith(tmp.firstElementChild);
  const again = document.getElementById('eo_wv_type_' + i);
  if(again) again.focus();
}
// Reads the waiver rows back. A row keeps any extra fields its waiver had
// (e.g. combined) while its type is unchanged; a row with nothing in it is dropped.
function readWaiverRows(orig){
  const out = [];
  document.querySelectorAll('.modal-ov #eo_waivers .wv-row').forEach(row => {
    const i = row.dataset.i, g = id => document.getElementById(`eo_wv_${id}_${i}`);
    const t = (g('type') || {}).value;
    if(!WAIVER_TYPES[t]) return;
    const o = row.dataset.orig != null ? orig[+row.dataset.orig] : null;
    const w = o && o.type === t ? {...o} : {type: t};
    const money = el => { const n = el ? parseMoney(el.value) : null; return n == null ? null : Math.max(0, n); };
    const whole = el => { const n = money(el); return n == null ? null : Math.round(n); };
    const set = (k, val) => { if(val == null || val === '') delete w[k]; else w[k] = val; };
    if(g('kind')) set('kind', g('kind').value);
    if(g('amt')) set('amount', money(g('amt')));
    if(g('count')) set('count', whole(g('count')));
    if(g('min')) set('minAmount', money(g('min')));
    if(g('age')) set('age', whole(g('age')));
    if(g('text')) set('text', g('text').value.trim());
    if(t === 'deposit' && w.kind !== 'count') delete w.count;
    const filled = {deposit: w.amount || w.count, balance: w.amount, purchases: w.count, activity: w.count, age: w.age,
      estatements: true, product: true, other: w.text}[t];
    if(filled) out.push(w);
  });
  return out;
}
// The minutes an offer takes, from its own time (o.time) or Settings.
const TIME_LINES = [['open', 'Open the account'], ['transfer', 'Each transfer in or out'], ['upkeep', 'Keep the balance up'],
  ['purchase', 'Each debit purchase'], ['purchaseMin', 'Each purchase with a minimum'], ['close', 'Close the account']];
function fmtMinutes(m){
  m = Math.round(m || 0);
  const h = Math.floor(m / 60), r = m % 60;
  return h ? `${h} hr${r ? ' ' + r + ' min' : ''}` : `${r} min`;
}
function editTimeTotal(){
  const ov = document.querySelector('.modal-ov:not([data-closing])');
  const out = ov && ov.querySelector('#eo_time_total');
  if(!out) return;
  const o = offers.find(x => x.id === out.dataset.offer);
  if(!o) return;
  const time = {...(o.time || {})};
  TIME_LINES.forEach(([k]) => {
    const el = ov.querySelector('#eo_t_' + k);
    if(!el) return;
    const n = parseMoney(el.value);
    if(n == null) delete time[k]; else time[k] = Math.max(0, n);
  });
  const fm = ov.querySelector('#eo_feemin');
  const fee = fm ? {...(o.fee || {}), minutes: parseMoney(fm.value)} : o.fee;
  out.textContent = fmtMinutes(rankOffer({...o, time, fee}).minutes);
}
async function editOffer(offerId, focus){
  const o = offers.find(x => x.id === offerId);
  if(!o) return;
  const askLink = focus === 'link' && !bankPage(o);
  const fee = o.fee || {};
  const v = n => n == null ? '' : esc(String(n));
  const field = (path, label, input) => `<div class="row-item"><div class="label">${label}${quoteBtn(o, path)}</div>${input}</div>`;
  const mon = (id, path, label, val) => field(path, label, `<div class="money-field"><span class="money-prefix">$</span><input type="text" inputmode="decimal" id="${id}" value="${fmtMoneyInput(val)}" data-blur="reformatMoney"></div>`);
  const num = (id, path, label, val, unit) => field(path, label, `<div class="unit-field"><input type="number" inputmode="numeric" min="0" id="${id}" value="${v(val)}"><span class="unit">${unit}</span></div>`);
  const reviewed = [o.checked, o.source && o.source.read].filter(d => /^\d{4}-\d{2}-\d{2}$/.test(d || '')).sort().pop();
  const avoid = (fee.avoid || []).filter(w => w && w.type);
  const rows = avoid.map((w, i) => waiverRowHTML(i, w).replace('class="wv-row"', `class="wv-row" data-orig="${i}"`)).join('');
  const expect = fee.expectAvoid !== false;
  // What this offer takes in time. Waiver and purchase lines show only when
  // the offer has them.
  const S = rankSettings(), T = timeOverrides(o), r = rankOffer(o);
  const hasPurch = bonusPurchases(o).count > 0 || avoid.some(w => w.type === 'purchases' || w.type === 'activity');
  const hasBal = (o.minBalance || 0) > 0 || avoid.some(w => w.type === 'balance');
  const timeRow = ([k, label]) => {
    if((k === 'purchase' || k === 'purchaseMin') && !hasPurch) return '';
    if(k === 'upkeep' && !hasBal) return '';
    return `<div class="time-line"><label for="eo_t_${k}">${label}</label><div class="unit-field"><input type="number" inputmode="numeric" min="0" id="eo_t_${k}" value="${v(T[k])}" placeholder="${v(S.minutes[k])}" data-input="editTimeTotal"><span class="unit">min</span></div></div>`;
  };
  const result = await modal(`
    <div class="edit-head"><p><strong>Edit ${esc(o.institution)}</strong></p>
    <p class="edit-reviewed">${reviewed ? `Reviewed ${esc(fmtDate(reviewed))}` : 'Not reviewed yet'}</p></div>
    ${askLink ? `<p class="edit-banner">There's no link to this bank's terms yet. Add the bank's offer page below, or type the terms in yourself.</p>` : ''}
    <div class="edit-card">
      <div class="label">Bank's offer page${quoteBtn(o, 'source.bank')}</div>
      <input type="url" id="eo_bank" value="${esc(bankPage(o))}" placeholder="https://" style="width:100%"${askLink ? ' autofocus' : ''}>
    </div>
    <div class="edit-card">
      <div class="edit-sub">Terms</div>
      <div class="label">Bank</div>
      <input type="text" id="eo_inst" value="${esc(o.institution || '')}" style="width:100%;margin-bottom:12px">
      <div class="row">${mon('eo_bonus', 'bonus', 'Bonus', o.bonus)}${mon('eo_dd', 'directDepositTotal', 'Direct deposit required', o.directDepositTotal)}</div>
      <div class="row">${num('eo_nbdep', 'nbDeposits', 'Number of deposits', o.nbDeposits, 'deposits')}${num('eo_days', 'daysToCompleteReq', 'Days to meet the requirements', o.daysToCompleteReq, 'days')}</div>
      <div class="row">${mon('eo_minbal', 'minBalance', 'Minimum balance', o.minBalance)}${num('eo_minbaldays', 'minBalDays', 'Days to hold the balance', o.minBalDays, 'days')}</div>
      <div class="row">${num('eo_keepopen', 'keepOpenDays', 'Days to keep the account open', o.keepOpenDays, 'days')}${num('eo_reopen', 'monthsTillReopen', 'Months before you can get it again', o.monthsTillReopen, 'months')}</div>
      <div class="row">${field('expires', 'Offer ends', `<input type="date" id="eo_expires" value="${esc(/^\d{4}-\d{2}-\d{2}$/.test(o.expires || '') ? o.expires : '')}" style="width:100%">`)}
      ${field('states', 'Open in states', `<input type="text" id="eo_states" value="${esc((o.states || []).join(', '))}" placeholder="e.g. IN, OH (blank = anywhere)" autocapitalize="characters" style="width:100%">`)}</div>
      <div class="label">Other requirements${quoteBtn(o, 'additionalRequirements')}</div>
      <textarea id="eo_req" rows="2" style="width:100%">${esc(o.additionalRequirements || '')}</textarea>
    </div>
    <div class="edit-card fee-card">
      <div class="edit-sub">Fees</div>
      <div class="fee-group">
        <div class="row">${mon('eo_fee', 'fee.monthly', 'Monthly fee', fee.monthly)}</div>
        <p class="edit-hint">Leave it blank if you don't know it. Put 0 for no fee.</p>
        <div class="waive-box">
          <div class="label">How to get it waived${quoteBtn(o, 'fee.avoid')}</div>
          <div id="eo_waivers">${rows}</div>
          <button type="button" class="sec" data-action="addWaiverRow">Add another way</button>
        </div>
        <label class="switch-row"><span>I'll meet the waiver</span><input type="checkbox" role="switch" class="switch" id="eo_expect"${expect ? ' checked' : ''}></label>
        <div class="grace-row">${num('eo_grace', 'fee.graceMonths', 'Months before the fee starts', fee.graceMonths, 'months')}</div>
      </div>
      <div class="fee-group">
        <div class="row">${mon('eo_ecfee', 'fee.earlyCloseFee', 'Early closing fee', fee.earlyCloseFee)}${num('eo_ecdays', 'fee.earlyCloseDays', 'Charged if closed within', fee.earlyCloseDays, 'days')}</div>
      </div>
      <div class="label">Fee notes</div>
      <input type="text" id="eo_feenotes" value="${esc(o.avoidFees || '')}" style="width:100%">
    </div>
    <div class="edit-card">
      <div class="edit-sub time-head"><span>Time it takes</span><span id="eo_time_total" data-offer="${esc(o.id)}">${esc(fmtMinutes(r.minutes))}</span></div>
      <p class="edit-hint">Blank uses your Settings. The total is for the best way to do this offer.</p>
      ${TIME_LINES.map(timeRow).join('')}
      ${avoid.length ? `<div class="time-line"><label for="eo_feemin">Meet the waiver, each month</label><div class="unit-field"><input type="number" inputmode="numeric" min="0" id="eo_feemin" value="${v(fee.minutes)}" placeholder="auto" data-input="editTimeTotal"><span class="unit">min</span></div></div>` : ''}
    </div>
    <div class="edit-card">
      <div class="edit-sub">Notes</div>
      <textarea id="eo_notes" rows="3" style="width:100%" aria-label="Notes">${esc(o.notes || '')}</textarea>
    </div>
    <div class="row edit-btns">
      <button class="danger" data-mval="delete">Delete</button>
      <span class="edit-gap"></span>
      <button class="sec" data-mcancel>Cancel</button>
      <button data-mval="save">Confirm</button>
    </div>
  `);
  if(result === 'delete'){ await deleteOffer(offerId); return; }
  if(result !== 'save') return;
  const gs = id => { const e = $('#' + id); return e ? (e.value || '').trim() : ''; };
  const gn = id => { const e = $('#' + id); if(!e) return null; const n = parseMoney(e.value); return n == null ? null : Math.max(0, n); };
  const int = id => { const n = gn(id); return n == null ? null : Math.round(n); };
  // A save or sync may have replaced the offers list while the form was open.
  const cur = offers.find(x => x.id === offerId);
  if(!cur){ toast('That offer was removed, so the edit wasn\'t saved'); return; }
  const before = JSON.parse(JSON.stringify(cur));
  const inst = gs('eo_inst') || cur.institution;
  const waivers = readWaiverRows(avoid);
  const newFee = {...(cur.fee || {}), monthly: gn('eo_fee'), graceMonths: int('eo_grace') || 0, avoid: waivers,
    earlyCloseFee: gn('eo_ecfee'), earlyCloseDays: int('eo_ecdays'), minutes: $('#eo_feemin') ? gn('eo_feemin') : ((cur.fee || {}).minutes ?? null)};
  // The switch only sets fee.expectAvoid once it's been used or was already
  // set; until then the ranking picks paying or meeting the waiver itself.
  const sw = $('#eo_expect').checked;
  if(sw !== expect || typeof fee.expectAvoid === 'boolean') newFee.expectAvoid = sw;
  Object.assign(cur, {
    institution: inst,
    bonus: gn('eo_bonus') || 0,
    directDepositTotal: gn('eo_dd') || 0,
    nbDeposits: int('eo_nbdep'),
    daysToCompleteReq: int('eo_days'),
    minBalance: gn('eo_minbal'),
    minBalDays: int('eo_minbaldays'),
    keepOpenDays: int('eo_keepopen'),
    monthsTillReopen: int('eo_reopen'),
    additionalRequirements: gs('eo_req'),
    avoidFees: gs('eo_feenotes'),
    notes: gs('eo_notes'),
    states: parseStates(gs('eo_states')),
    fee: newFee,
  });
  const time = {...(cur.time || {})};
  TIME_LINES.forEach(([k]) => { if($('#eo_t_' + k)){ const n = int('eo_t_' + k); if(n == null) delete time[k]; else time[k] = n; } });
  if(Object.keys(time).length) cur.time = time; else delete cur.time;
  cur.requiresMultipleDeposits = (cur.nbDeposits || 0) > 1;
  // Confirm is a review of the terms (Isaiah, Dec 5): it replaces Mark verified.
  const wasFlagged = !!cur.needsVerification;
  delete cur.needsVerification;
  cur.checked = todayISO();
  const ends = gs('eo_expires');
  if(/^\d{4}-\d{2}-\d{2}$/.test(ends)) cur.expires = ends; else if(!ends) delete cur.expires;
  const bank = gs('eo_bank');
  if(bank && !/^https:\/\/[^\s"'<>]+$/.test(bank)){ toast('The bank page must start with https://'); }
  else if(bank !== bankPage(cur)){
    cur.source = {...(cur.source || {})};
    if(bank) cur.source.bank = bank; else delete cur.source.bank;
    if(!Object.keys(cur.source).length) delete cur.source;
  }
  // What you typed wins over the weekly review (Isaiah, Dec 5).
  const typed = new Set([...(cur.typedFields || []), ...typedChanges(before, cur)]);
  if(typed.size) cur.typedFields = [...typed].sort();
  await saveOffers('Edit offer: ' + inst);
  render_offers();
  // Its rank may have changed: bring the edited card back into view.
  const btn = document.querySelector(`#section-offers [data-action="editOffer"][data-a1="${CSS.escape(offerId)}"]`);
  if(btn) btn.closest('.card').scrollIntoView({block: 'nearest'});
  toast(inst + (wasFlagged ? ' marked verified' : ' saved'));
}

async function deleteOffer(offerId){
  const offer = offers.find(o => o.id === offerId);
  if(!offer) return;
  if(!await confirmModal(`Delete "${offer.institution}" for everyone? It won't come back from the weekly deal check unless its terms change.`, 'Delete', true)) return;
  // Kept on file as deleted, so the weekly deal check can tell it from a new
  // post (Isaiah, Dec 5).
  offer.status = 'deleted';
  offer.deleted = todayISO();
  await saveOffers('Delete offer: ' + offer.institution);
  render_offers();
  toast('Offer deleted');
}

// Generate `count` paycheck dates on/after fromISO, from the config schedule.
function paycheckDates(fromISO, count){
  const pc = config.paycheck || {};
  const interval = pc.intervalDays || 14;
  let d = pc.firstDate || '2024-12-27';
  const out = [];
  let guard = 0;
  // Jump straight to the first payday on or after fromISO (the plan asks often).
  const gap = isoDiff(d, fromISO);
  if(gap > 0){ guard = Math.min(2000, Math.ceil(gap / interval)); d = shiftISO(d, guard * interval); }
  while(out.length < count && guard < 4000){ out.push(d); d = shiftISO(d, interval); guard++; }
  return out;
}

// Total DD already allocated on a payroll date by all accounts except one
// (every entry counts, also two from one account on the same payday).
function allocatedOn(date, exceptId){
  return accounts.reduce((s, a) => {
    if(a.id === exceptId) return s;
    return (a.ddPlan || []).reduce((t, x) => t + (x.payrollDate === date ? (x.amount || 0) : 0), s);
  }, 0);
}
const isPayday = (iso) => paycheckDates(iso, 1)[0] === iso;

// --------- Paycheck amount over time ---------
// Stored as config.paycheck.amounts = [{from:'YYYY-MM-DD', amount}], sorted. This
// lets the take-home change on a date (e.g. $2000 now, $3000 in 6 months) and have
// the calendar / auto-suggest use the right amount for each payday. Migrates the
// old single `amount` + `firstDate` automatically.
function pcAmounts(){
  const pc = config.paycheck || (config.paycheck = {});
  if(!Array.isArray(pc.amounts) || pc.amounts.length === 0){
    pc.amounts = [{ from: pc.firstDate || '2000-01-01', amount: (pc.amount != null ? pc.amount : 1930) }];
  }
  pc.amounts.sort((a, b) => a.from.localeCompare(b.from));
  return pc.amounts;
}
// The usual take-home paycheck in effect on a given date.
function usualPaycheckOn(dateISO){
  const arr = pcAmounts();
  let amt = arr[0].amount;
  for(const e of arr){ if(e.from <= dateISO) amt = e.amount; else break; }
  return amt;
}
// One payday whose paycheck differs from the usual (a bonus check, overtime),
// set from that day on the Calendar: config.paycheck.bumps = {'YYYY-MM-DD': amount}.
// A one-off only counts while its date is still a payday on the schedule.
function paycheckBump(dateISO){
  const b = (config.paycheck || {}).bumps;
  return b && typeof b[dateISO] === 'number' && isPayday(dateISO) ? b[dateISO] : null;
}
// How full a payday is, compared in cents so sums of cent amounts aren't "over".
function payState(alloc, cap){
  const a = Math.round(alloc * 100), c = Math.round(cap * 100);
  return a > c ? 'over' : a === c ? 'full' : 'partial';
}
// What a payday actually pays: its one-off amount if set, else the usual.
function paycheckAmountOn(dateISO){
  const bump = paycheckBump(dateISO);
  return bump != null ? bump : usualPaycheckOn(dateISO);
}

// ---- Direct deposit planning (issue #16) ----
// Same rules as the old sheet's Calendar tab, with Isaiah's changes (2026-11-25):
// one paycheck pays every account; the first deposit lands on the first payday
// at least ddClearDays after opening, the last on or before the requirement
// deadline; the earliest deadline gets first claim on each paycheck; "N deposits"
// splits the total evenly (total / N); amounts set by hand stay put. Only
// suggested entries (auto: true) on today or later are ever replaced.
function ddWindow(a){
  const d = a.dates || {};
  const open = d.opened || d.plannedOpen;
  if(!open) return null;
  const first = paycheckDates(shiftISO(open, clearDaysFor(a)), 1)[0];
  const end = a.daysToCompleteReq > 0 ? shiftISO(open, a.daysToCompleteReq) : null;
  return {first, end};
}
const ddPlanned = (a) => (a.ddPlan || []).reduce((s, x) => s + (x.amount || 0), 0);

// Re-plan the suggested deposits of `focus` and of every other account that
// already has suggested deposits ahead, earliest deadline first. Returns
// {short: [{account, amount}]} for accounts that can't reach their total in time.
function planDeposits(focus, today = todayISO()){
  const live = a => (a.status === 'planned' || a.status === 'open') && (a.directDepositTotal || 0) > 0 &&
    !(a.dates || {}).bonusPaidOut;
  const group = accounts.filter(a => a && live(a) && ddWindow(a) &&
    (a === focus || (a.ddPlan || []).some(x => x.auto && x.payrollDate >= today)));
  group.forEach(a => { a.ddPlan = (a.ddPlan || []).filter(x => !(x.auto && x.payrollDate >= today)); });
  const wins = new Map(group.map(a => [a, ddWindow(a)]));
  const key = a => (wins.get(a) || {}).end || '9999-12-31';
  group.sort((x, y) => key(x).localeCompare(key(y)) || ((wins.get(x) || {}).first || '').localeCompare((wins.get(y) || {}).first || ''));
  const short = [];
  const cents = v => Math.round(v * 100) / 100;
  group.forEach(a => {
    const w = wins.get(a);
    const need = a.directDepositTotal;
    const n = a.nbDeposits > 1 ? Math.floor(a.nbDeposits) : 1;
    const per = cents(need / n);
    let remaining = cents(need - ddPlanned(a));
    let made = (a.ddPlan || []).length;
    const start = w.first > today ? w.first : paycheckDates(today, 1)[0];
    for(const d of paycheckDates(start, 60)){
      if(remaining <= 0 || (w.end && d > w.end)) break;
      if(a.ddPlan.some(x => x.payrollDate === d)) continue;   // one deposit per payday per account
      const free = cents(paycheckAmountOn(d) - allocatedOn(d, null));
      // The n-th deposit takes what's left, so rounding never adds an extra one.
      const amt = cents(Math.min(remaining, free, made < n - 1 ? per : remaining));
      if(amt <= 0) continue;
      a.ddPlan.push({payrollDate: d, amount: amt, auto: true});
      made++;
      remaining = cents(remaining - amt);
    }
    a.ddPlan.sort((x, y) => x.payrollDate.localeCompare(y.payrollDate));
    if(remaining > 0) short.push({account: a, amount: remaining});
  });
  return {short};
}

// Build one month's 7-column grid. Always renders 6 week-rows (42 day cells) so
// the calendar is the SAME height every month — switching months never shifts
// anything below it. Payroll days are colored and tappable for a breakdown.
function calMonthGrid(ym, allocByDate, today){
  const [y, m] = ym.split('-').map(Number);
  const startDow = new Date(Date.UTC(y, m-1, 1)).getUTCDay();
  const daysInMonth = new Date(Date.UTC(y, m, 0)).getUTCDate();
  const dows = ['Sun','Mon','Tue','Wed','Thu','Fri','Sat'].map(d => `<div class="cal-dow">${d}</div>`).join('');
  let cells = '';
  for(let i=0;i<startDow;i++) cells += '<div class="cal-cell cal-empty"></div>';
  for(let d=1; d<=daysInMonth; d++){
    const iso = `${ym}-${String(d).padStart(2,'0')}`;
    const alloc = allocByDate[iso];
    let cls = 'cal-cell cal-day-cell';
    if(iso < today) cls += ' cal-past';
    if(iso === today) cls += ' cal-today';
    const bump = paycheckBump(iso);
    if(bump != null) cls += ' cal-bump';
    let inner = `<div class="cal-day">${d}</div>`;
    if(alloc != null){
      const cap = paycheckAmountOn(iso);
      const st = payState(alloc, cap);
      cls += ' cal-pay cal-' + st;
      const pct = cap > 0 ? Math.min(100, Math.round(alloc / cap * 100)) : 100;
      const fill = st === 'over' ? 'var(--danger)' : st === 'full' ? 'var(--open)' : 'var(--warn)';
      inner += `<div class="cal-amt">${money(alloc)}</div><div class="cal-bar"><i style="width:${pct}%;background:${fill}"></i></div><span class="cal-dot"></span>`;
    }
    cells += `<div class="${cls}" data-action="calDay" data-a1="${esc(iso)}">${inner}</div>`;
  }
  // Pad trailing cells out to a full 6 rows (42 cells) for constant height.
  const filled = startDow + daysInMonth;
  for(let i=filled;i<42;i++) cells += '<div class="cal-cell cal-empty"></div>';
  return `<div class="cal-grid">${dows}${cells}</div>`;
}

// Tracks which calendar month the user came from when drilling into a bank detail.
let calReturnMonth = null;

// Tap a calendar day → modal listing every direct deposit planned that day.
// Each bank row has a "View →" button that drills into the account detail.
async function calDay(iso){
  const items = [];
  accounts.forEach(a => (a.ddPlan || []).forEach(dd => {
    if(dd.payrollDate === iso) items.push({inst: a.institution, person: a.person, amount: dd.amount, id: a.id});
  }));
  const cap = paycheckAmountOn(iso);
  const total = items.reduce((s,x) => s + x.amount, 0);
  const label = new Date(iso + 'T12:00:00Z').toLocaleDateString('en-US', {weekday:'long', month:'long', day:'numeric', year:'numeric', timeZone:'UTC'});
  let body = `<p style="margin:0 0 14px"><strong>${esc(label)}</strong></p>`;
  const payday = isPayday(iso);
  if(payday){
    const usual = usualPaycheckOn(iso);
    const note = cap !== usual ? ` <span style="color:var(--muted)">(usually ${money(usual)})</span>` : '';
    body += `<div style="display:flex;justify-content:space-between;align-items:center;gap:8px;margin:0 0 14px">
        <span>Paycheck: <strong>${money(cap)}</strong>${note}</span>
        <button class="sec small" data-mval="setpay">Change this paycheck</button>
      </div>`;
  }
  if(items.length === 0){
    body += `<p style="color:var(--muted);margin:0 0 18px">No direct deposits planned on this day.</p>`;
  } else {
    body += '<div class="reminder-list" style="margin:0 0 14px">';
    items.sort((a,b) => b.amount - a.amount).forEach(x => {
      body += `<div class="reminder-item" data-mval="goto_${x.id}">
        <div style="display:flex;align-items:center;gap:8px">${personChip(x.person)} <strong>${esc(x.inst)}</strong></div>
        <div style="display:flex;align-items:center;gap:8px">
          <span class="value money">${money(x.amount)}</span>
          <span style="color:var(--faint);font-size:18px">›</span>
        </div>
      </div>`;
    });
    body += '</div>';
    const st = payState(total, cap);
    const pct = cap > 0 ? Math.min(100, Math.round(total / cap * 100)) : 100;
    const free = Math.max(0, cap - total);
    const fill = st === 'over' ? 'var(--danger)' : st === 'full' ? 'var(--open)' : 'var(--warn)';
    body += `<div style="display:flex;justify-content:space-between;align-items:baseline;margin:0 0 6px">
        <span style="font-weight:600">${money(total)} of ${money(cap)}</span>
        <span class="pill pill-${st}">${st}</span>
      </div>
      <div class="prog"><i style="width:${pct}%;background:${fill}"></i></div>
      <p style="margin:6px 0 18px;font-size:13px;color:var(--muted)">${pct}% of paycheck used · ${money(free)} still free${st === 'over' ? ' · over by ' + money(total - cap) : ''}</p>`;
  }
  body += `<div class="row" style="justify-content:flex-end;margin:0"><button data-mval="ok">Close</button></div>`;
  const result = await modal(body);
  if(result === 'setpay') return setPaydayAmount(iso);
  if(result && result.startsWith('goto_')){
    calReturnMonth = iso.slice(0, 7);
    editAccount(result.slice(5));
  }
}

// Set one payday's paycheck when it isn't the usual amount (issue #16). Setting it
// back to the usual amount, or leaving it empty, clears the one-off.
async function setPaydayAmount(iso){
  const usual = usualPaycheckOn(iso);
  const cur = paycheckAmountOn(iso);
  const label = new Date(iso + 'T12:00:00Z').toLocaleDateString('en-US', {month:'short', day:'numeric', year:'numeric', timeZone:'UTC'});
  const r = await modal(`<p style="margin:0 0 6px"><strong>Paycheck on ${esc(label)}</strong></p>
    <p style="margin:0 0 12px;font-size:13px;color:var(--muted)">For one payday only, like a bonus check. Usually ${money(usual)}; change that in Settings.</p>
    <div class="money-field" style="margin-bottom:14px"><span class="money-prefix">$</span><input type="text" inputmode="decimal" id="pay_amt" value="${esc(fmtMoneyInput(cur))}" data-blur="reformatMoney"></div>
    <div class="row"><button class="sec" data-mcancel>Cancel</button><button data-mval="save">Save</button></div>`);
  if(r !== 'save') return;
  const amt = parseMoney($('#pay_amt').value);
  if(amt != null && amt <= 0){ toast('Enter a paycheck above $0'); return; }
  const pc = config.paycheck || (config.paycheck = {});
  const bumps = {...(pc.bumps || {})};
  if(amt == null || amt === usual) delete bumps[iso]; else bumps[iso] = amt;
  pc.bumps = bumps;
  try { await saveConfig('Set paycheck for ' + iso); render_calendar(); toast(amt == null || amt === usual ? 'Back to the usual paycheck' : 'Paycheck set to ' + money(amt)); }
  catch(e){ toast('Save error: ' + e.message); }
}

// Navigate from calendar-sourced detail back to the exact calendar month.
function backToCalendar(){
  const month = calReturnMonth;
  calReturnMonth = null;
  captureFields();
  saveAccounts('Update account').catch(e => toast('Save error: ' + e.message));
  editingId = null;
  calMonth = month;
  show('calendar');
}

// Which month the Calendar is showing (YYYY-MM). Defaults to the current month;
// the ‹ › buttons step back/forward and "Today" jumps home.
let calMonth = null;
function shiftMonth(ym, delta){
  let [y, m] = ym.split('-').map(Number);
  m += delta;
  while(m < 1){ m += 12; y--; }
  while(m > 12){ m -= 12; y++; }
  return y + '-' + String(m).padStart(2, '0');
}
function calNav(delta){ calMonth = shiftMonth(calMonth || todayISO().slice(0,7), delta); render_calendar(); }
function calToday(){ calMonth = todayISO().slice(0,7); render_calendar(); }

// Click "Over-allocated" stat → list every over-budget payday with drill-in to each account.
async function showOverAllocated(){
  const allocByDate = {};
  accounts.forEach(a => (a.ddPlan||[]).forEach(dd => {
    allocByDate[dd.payrollDate] = (allocByDate[dd.payrollDate]||0) + dd.amount;
  }));
  const overDates = Object.keys(allocByDate).filter(d => payState(allocByDate[d], paycheckAmountOn(d)) === 'over').sort();
  if(overDates.length === 0){ toast('No over-allocated dates — you\'re good!'); return; }
  let body = `<p style="margin:0 0 14px"><strong>${overDates.length} over-allocated payday(s)</strong></p>`;
  overDates.forEach(d => {
    const total = allocByDate[d];
    const cap = paycheckAmountOn(d);
    const excess = total - cap;
    const label = new Date(d+'T12:00:00Z').toLocaleDateString('en-US',{month:'short',day:'numeric',year:'numeric',timeZone:'UTC'});
    const dayAccts = [];
    accounts.forEach(a => (a.ddPlan||[]).forEach(dd => {
      if(dd.payrollDate === d) dayAccts.push({inst: a.institution, amount: dd.amount, id: a.id});
    }));
    body += `<div class="reminder-item" style="flex-direction:column;align-items:flex-start;gap:6px;margin-bottom:10px">
      <div style="display:flex;justify-content:space-between;width:100%;align-items:center">
        <strong>${esc(label)}</strong>
        <span class="pill pill-over">over by ${money(excess)}</span>
      </div>
      <div style="display:flex;flex-wrap:wrap;gap:6px">
        ${dayAccts.map(x => `<button class="sec small" data-mval="goto_${x.id}">${esc(x.inst)} ${money(x.amount)}</button>`).join('')}
      </div>
    </div>`;
  });
  body += `<div class="row" style="justify-content:flex-end;margin:8px 0 0"><button data-mval="ok">Close</button></div>`;
  const result = await modal(body);
  if(result && result.startsWith('goto_')){
    calReturnMonth = calMonth;
    editAccount(result.slice(5));
  }
}

// Click "Total planned DD" stat → show a per-account breakdown table.
function showCalTotalDD(){
  const allocByDate = {};
  const byAccount = {};
  accounts.forEach(a => (a.ddPlan||[]).forEach(dd => {
    allocByDate[dd.payrollDate] = (allocByDate[dd.payrollDate]||0) + dd.amount;
    byAccount[a.id] = (byAccount[a.id]||0) + dd.amount;
  }));
  const rows = accounts.filter(a => byAccount[a.id] > 0)
    .sort((a,b) => (byAccount[b.id]||0) - (byAccount[a.id]||0));
  let body = `<p style="margin:0 0 14px"><strong>Planned DD by account</strong></p>
    <div class="table-wrap"><table><thead><tr><th>Institution</th><th>Person</th><th class="num">Total DD</th></tr></thead><tbody>`;
  rows.forEach(a => {
    body += `<tr><td>${esc(a.institution)}</td><td>${personChip(a.person)}</td><td class="num">${money(byAccount[a.id])}</td></tr>`;
  });
  body += `</tbody></table></div>
    <div class="row" style="justify-content:flex-end;margin:12px 0 0"><button data-mval="ok">Close</button></div>`;
  modal(body);
}

// Click "Upcoming" stat → jump the calendar to the first month with a future payday.
function calJumpUpcoming(){
  const today = todayISO();
  const allocByDate = {};
  accounts.forEach(a => (a.ddPlan||[]).forEach(dd => {
    allocByDate[dd.payrollDate] = (allocByDate[dd.payrollDate]||0) + dd.amount;
  }));
  const next = Object.keys(allocByDate).filter(d => d >= today).sort()[0];
  if(!next){ toast('No upcoming paychecks scheduled'); return; }
  calMonth = next.slice(0, 7);
  render_calendar();
}

function render_calendar(){
  const section = $('#section-calendar');
  const today = todayISO();
  if(!calMonth) calMonth = today.slice(0,7);   // open on the current month

  // Sum each payroll date's allocation across all accounts.
  const allocByDate = {};
  accounts.forEach(a => (a.ddPlan || []).forEach(dd => {
    allocByDate[dd.payrollDate] = (allocByDate[dd.payrollDate] || 0) + dd.amount;
  }));
  const dates = Object.keys(allocByDate).sort();
  const totalPlanned = dates.reduce((s,d) => s + allocByDate[d], 0);
  const upcoming = dates.filter(d => d >= today).length;
  const overCount = dates.filter(d => payState(allocByDate[d], paycheckAmountOn(d)) === 'over').length;

  const [yy, mm] = calMonth.split('-').map(Number);
  const monthName = new Date(Date.UTC(yy, mm-1, 1)).toLocaleString('en-US', {month:'long', year:'numeric', timeZone:'UTC'});
  const monthTotal = dates.filter(d => d.slice(0,7) === calMonth).reduce((s,d) => s + allocByDate[d], 0);

  // The nav uses a FIXED grid and an always-present Today button + subtitle line,
  // so stepping between months never moves the arrows or resizes the controls.
  let html = `<div class="summary-strip">
      <div class="stat clickable" data-action="showCalTotalDD" style="cursor:pointer"><div class="stat-label">Total planned DD</div><div class="stat-value">${money(totalPlanned)}</div><div class="stat-sub">${dates.length} payday(s) · tap for breakdown</div></div>
      <div class="stat clickable" data-action="calJumpUpcoming" style="cursor:pointer"><div class="stat-label">Upcoming</div><div class="stat-value">${upcoming}</div><div class="stat-sub">payday(s) ahead · tap to jump</div></div>
      <div class="stat clickable" data-action="showOverAllocated" style="cursor:pointer;${overCount>0?'border-left:3px solid var(--danger)':''}"><div class="stat-label">Over-allocated</div><div class="stat-value" style="${overCount>0?'color:var(--danger)':''}">${overCount}</div><div class="stat-sub">${overCount>0?'tap to fix':'all good'}</div></div>
    </div>
    <div class="cal-legend">
      <span><i style="background:var(--open-bg)"></i> Full</span>
      <span><i style="background:var(--warn-soft)"></i> Partial</span>
      <span><i style="background:rgba(210,59,59,.18)"></i> Over</span>
      <span><i style="outline:2px solid var(--accent);outline-offset:-2px"></i> Today</span>
      <span><i class="cal-bump-key"></i> Different paycheck</span>
    </div>
    <div class="card">
      <div class="cal-nav">
        <button class="sec cal-arrow" data-action="calNav" data-a1="-1" aria-label="Previous month">‹</button>
        <div class="cal-month">
          <div class="cal-month-name">${esc(monthName)}</div>
          <div class="cal-month-sub">${monthTotal > 0 ? money(monthTotal) + ' planned' : 'No deposits this month'}</div>
        </div>
        <button class="sec cal-arrow" data-action="calNav" data-a1="1" aria-label="Next month">›</button>
        <button class="sec cal-today-btn" data-action="calToday">Today</button>
      </div>
      ${calMonthGrid(calMonth, allocByDate, today)}
      <p class="cal-hint">Tap any day to see what's planned.</p>
    </div>`;
  section.innerHTML = html;
}

let reportPerson = 'all';
function setReportPerson(p){ reportPerson = p; render_reports(); }

function render_reports(){
  const section = $('#section-reports');

  const open = accounts.filter(a => a.status === 'open');
  const closed = accounts.filter(a => a.status === 'closed');
  const planned = accounts.filter(a => a.status === 'planned');

  // Gross income per account = bonus + referral
  const gross = a => (a.bonus || 0) + (a.referralValue || 0);
  const sum = arr => arr.reduce((s, a) => s + gross(a), 0);

  const taxRate = config.taxRate || 0;
  const afterTax = v => v * (1 - taxRate);

  // A bonus is earned once it's paid out, even if the account is still open
  // (kept for its minimum period). Closed accounts count as earned as before.
  // A payout date in the future is an expectation, not money received.
  const todayStr = todayISO();
  const isPaid = a => !!(a.dates && a.dates.bonusPaidOut && a.dates.bonusPaidOut <= todayStr);
  const earnedAccts = accounts.filter(a => a.status === 'closed' || (a.status === 'open' && isPaid(a)));
  const pendingAccts = open.filter(a => !isPaid(a));
  const paidOpen = earnedAccts.length - closed.length;
  const earned = sum(earnedAccts);
  const pending = sum(pendingAccts);
  const plannedTot = sum(planned);
  const total = earned + pending + plannedTot;

  // Realized + in-progress effort (planned accounts not yet worked), timed the
  // same way as the offer ranking (Settings → Offer ranking). An open account
  // hasn't been closed yet, so its closing time isn't counted.
  const closeMin = rankSettings().minutes.close || 0;
  const acctMinutes = a => { const m = rankOffer(a).minutes || 0; return a.status === 'closed' ? m : Math.max(0, m - closeMin); };
  const totalHours = open.concat(closed).reduce((s, a) => s + acctMinutes(a), 0) / 60;
  const afterTaxRealized = afterTax(earned + pending);

  const pct = (taxRate * 100).toFixed(2);

  // Headline numbers up top.
  let html = `<div class="summary-strip">
      <div class="stat"><div class="stat-label">Total projected (after-tax)</div><div class="stat-value">${money(afterTax(total))}</div><div class="stat-sub">${money(total)} gross · ${accounts.length} accounts</div></div>
      <div class="stat"><div class="stat-label">Earned</div><div class="stat-value">${money(afterTax(earned))}</div><div class="stat-sub">${earnedAccts.length} paid or closed</div></div>
      <div class="stat"><div class="stat-label">Pending</div><div class="stat-value">${money(afterTax(pending))}</div><div class="stat-sub">${pendingAccts.length} open, unpaid</div></div>
      <div class="stat"><div class="stat-label">After-tax $/hr</div><div class="stat-value">${money(afterTaxRealized / Math.max(totalHours, 1))}</div><div class="stat-sub">${totalHours.toFixed(1)}h invested</div></div>
    </div>`;

  html += '<div class="card" style="padding:0"><div class="card-header" style="padding:16px 16px 0">Bonuses (gross → after-tax)</div>';
  html += '<div class="table-wrap"><table><thead><tr><th></th><th class="num">Gross</th><th class="num">After-tax</th><th class="num">#</th></tr></thead><tbody>';
  html += `<tr><td>Earned (paid or closed)</td><td class="num">${money(earned)}</td><td class="num">${money(afterTax(earned))}</td><td class="num">${earnedAccts.length}</td></tr>`;
  html += `<tr><td>Pending (open, unpaid)</td><td class="num">${money(pending)}</td><td class="num">${money(afterTax(pending))}</td><td class="num">${pendingAccts.length}</td></tr>`;
  html += `<tr><td>Planned</td><td class="num">${money(plannedTot)}</td><td class="num">${money(afterTax(plannedTot))}</td><td class="num">${planned.length}</td></tr>`;
  html += `<tr style="font-weight:700"><td>Total projected</td><td class="num">${money(total)}</td><td class="num">${money(afterTax(total))}</td><td class="num">${accounts.length}</td></tr>`;
  html += '</tbody></table></div>';
  html += `<div style="font-size:12px;color:var(--muted);padding:8px 16px 16px">${paidOpen ? `Earned includes ${paidOpen} paid bonus${paidOpen === 1 ? '' : 'es'} on accounts still open. ` : ''}After-tax applies your ${pct}% marginal rate to bonus + referral income.</div>`;
  html += '</div>';

  html += '<div class="card"><div class="card-header">Effort & return</div><div class="row">';
  html += `<div class="row-item"><div class="label">Est. hours (opened)</div><div class="value">${totalHours.toFixed(1)}h</div></div>`;
  html += `<div class="row-item"><div class="label">After-tax realized+pending</div><div class="value money">${money(afterTaxRealized)}</div></div>`;
  html += `<div class="row-item"><div class="label">After-tax $/hr</div><div class="value money">${money(afterTaxRealized / Math.max(totalHours, 1))}/hr</div></div>`;
  html += '</div></div>';

  // All-accounts table, filterable by person.
  const personChips = ['all', ...(config.people || [])].map(p =>
    `<button class="chip ${reportPerson===p?'active':''}" data-action="setReportPerson" data-a1="${esc(p)}">${p==='all'?'Everyone':esc(p)}</button>`).join('');
  const rows = accounts.filter(a => reportPerson==='all' || a.person===reportPerson);

  html += '<div class="card" style="padding:0"><div class="card-header" style="padding:16px 16px 0">All accounts</div>';
  html += `<div style="padding:0 16px 12px"><div class="chips">${personChips}</div></div>`;
  html += '<div class="table-wrap"><table><thead><tr><th>Institution</th><th>Person</th><th>Status</th><th class="num">Bonus</th><th class="num">Referral</th><th class="num">APY</th></tr></thead><tbody>';
  rows.forEach(a => {
    let apy = '—';
    if (a.minBalance && a.minBalance > 0 && a.minBalDays && a.minBalDays > 0) {
      const afterTaxBonus = (a.bonus || 0) * (1 - taxRate);
      apy = `${(afterTaxBonus / a.minBalance * 365 / a.minBalDays * 100).toFixed(1)}%`;
    }
    html += `<tr><td>${esc(a.institution)}</td><td>${personChip(a.person)}</td><td>${statusPill(a.status)}</td><td class="num">${money(a.bonus)}</td><td class="num">${a.referralValue ? money(a.referralValue) : '—'}</td><td class="num">${apy}</td></tr>`;
  });
  html += '</tbody></table></div></div>';

  section.innerHTML = html;
}

function render_settings(){
  const section = $('#section-settings');

  let html = '';
  if(loadError) {
    html += `<div class="card" style="border-left:4px solid #cc8800;background:#fff8e6"><p style="margin:0">${esc(loadError)}</p></div>`;
  }

  const synced = STORE.mode === 'github';

  // Storage / sync card.
  html += `<div class="card">
    <div class="card-header">Your data &amp; sync</div>`;
  if(synced){
    html += `<p class="small" style="margin:0 0 10px"><b>Synced to GitHub</b> — repo <code>${esc(LS.repo)}</code>${LS.login?(' · @'+esc(LS.login)):''}. Saved on every change; open on any device by connecting the same repo. <a href="#" data-prevent="1" data-action="disconnectGitHub">Disconnect</a></p>`;
  } else {
    html += `<p class="small" style="margin:0 0 10px"><b>Saved on this device only.</b> Your data lives in this browser and is never sent anywhere. Clearing the browser erases it — back it up with <b>Export</b>, or turn on optional GitHub sync below.</p>`;
  }
  // Local backup / restore — works in either mode.
  html += `<div class="action-bar" style="margin:4px 0 6px">
      <button class="sec" data-action="exportData">⬇︎ Export backup</button>
      <button class="sec" data-action="openImportPicker">⬆︎ Import backup</button>
      <input type="file" id="importFile" accept="application/json" style="display:none" data-change="importData">
    </div>`;
  html += `<div class="row"><div class="row-item">
      <div class="label">Your name (on this device)</div>
      <select id="set_me" data-change="saveMe">`;
  (config.people || []).forEach(p => {
    html += `<option value="${esc(p)}" ${p === LS.me ? 'selected' : ''}>${esc(p)}</option>`;
  });
  html += `</select>
    </div></div>`;
  // Optional GitHub sync (bring your own token) — only shown when local.
  if(!synced){
    html += `<details style="margin-top:10px"><summary>Sync across devices with GitHub (optional)</summary>
      <p class="small muted" style="margin:8px 0">One-time setup, then this device stays connected. Your token is stored only here and talks straight to GitHub — no middle-man server.</p>
      <ol class="small muted" style="margin:0 0 10px 18px;padding:0;line-height:1.5">
        <li>Make a free account at <a href="https://github.com/signup" target="_blank" rel="noopener">github.com/signup</a> (skip if you have one).</li>
        <li>Create a private repo: <a href="https://github.com/new?name=bank-bonus-data&visibility=private" target="_blank" rel="noopener">github.com/new</a> → name it <code>bank-bonus-data</code> → <b>Private</b> → Create.</li>
        <li>Make a token: <a href="https://github.com/settings/personal-access-tokens/new" target="_blank" rel="noopener">Fine-grained token</a> → <b>Expiration: No expiration</b> → <b>Repository access</b>: Only select repositories → pick <code>bank-bonus-data</code> → <b>Permissions → Contents: Read and write</b> → Generate, then copy it.</li>
      </ol>
      <div class="row"><div class="row-item">
        <div class="label">Data repo (your-username/bank-bonus-data)</div>
        <input type="text" id="set_repo" value="${esc(LS.repo)}" placeholder="your-username/bank-bonus-data">
      </div></div>
      <div class="row"><div class="row-item">
        <div class="label">GitHub token (stored only on this device)</div>
        <input type="password" id="set_token" value="" placeholder="github_pat_...">
      </div></div>
      <button style="margin-top:10px" data-action="saveSettings">Connect &amp; sync</button>
    </details>`;
  }
  html += `</div>`;

  // Install to the device — the single action that (1) lets the token persist
  // forever (separate storage, exempt from Safari's 7-day wipe), and (2) unlocks
  // on-device notifications + the icon badge on iPhone.
  html += `<div class="card">
    <div class="card-header">Install on your device</div>
    <p style="margin:-8px 0 12px;color:var(--muted);font-size:13px">Installing makes the app open like a normal app, keeps your data from being cleared, and is <b>required on iPhone</b> for reminders and the icon badge to work.</p>
    <details><summary style="cursor:pointer;font-weight:600">iPhone / iPad (Safari)</summary>
      <ol class="small muted" style="margin:8px 0 0 18px;padding:0;line-height:1.6">
        <li>Open this page in <b>Safari</b> (not Chrome).</li>
        <li>Tap the <b>Share</b> button (the square with an ↑ arrow).</li>
        <li>Scroll down → tap <b>Add to Home Screen</b> → <b>Add</b>.</li>
        <li>Open the app from the <b>new Home Screen icon</b> from now on.</li>
      </ol>
      <p style="margin:8px 0 0;color:var(--faint);font-size:12px">Why it matters: a Safari <i>tab</i> can have its saved data (including your sync token) wiped after 7 days of no use. The installed Home Screen app is exempt — your data and token stay put.</p>
    </details>
    <details style="margin-top:8px"><summary style="cursor:pointer;font-weight:600">Android (Chrome)</summary>
      <ol class="small muted" style="margin:8px 0 0 18px;padding:0;line-height:1.6">
        <li>Tap the <b>⋮</b> menu (top right).</li>
        <li>Tap <b>Install app</b> (or <b>Add to Home screen</b>) → <b>Install</b>.</li>
      </ol>
    </details>
    <details style="margin-top:8px"><summary style="cursor:pointer;font-weight:600">Desktop (Chrome / Edge)</summary>
      <ol class="small muted" style="margin:8px 0 0 18px;padding:0;line-height:1.6">
        <li>Click the <b>install icon</b> (a monitor with a ↓) at the right of the address bar.</li>
        <li>Click <b>Install</b>.</li>
      </ol>
    </details>
  </div>`;

  // On-device reminders — local notification + icon badge, no account, no server.
  html += `<div class="card">
    <div class="card-header">Reminders on this device</div>
    <p style="margin:-8px 0 12px;color:var(--muted);font-size:13px">Free and private — no account, no GitHub. When you open the app it puts a count on the app icon and shows a notification for anything due today. Works offline.</p>
    ${notifButtonHTML()}
    <p style="margin:12px 0 0;color:var(--faint);font-size:12px"><b>iPhone:</b> install the app first (see <b>Install on your device</b> above) — notifications and the icon badge only work on the installed Home Screen app, never in a Safari tab. These appear <b>when you open the app</b>; for reminders that arrive while the app is closed, use email below.</p>
  </div>`;

  // People — editable list that drives every Person dropdown.
  html += `<div class="card">
    <div class="card-header">People</div>
    <p style="margin:-8px 0 12px;color:var(--muted);font-size:13px">Who you track accounts for. These fill the <b>Person</b> dropdowns everywhere.</p>
    <div class="people-list">`;
  (config.people || []).forEach(p => {
    html += `<span class="person-tag">${personChip(p)}<button class="person-x" data-action="removePerson" data-a1="${esc(p)}" aria-label="Remove ${esc(p)}">×</button></span>`;
  });
  if(!(config.people || []).length) html += `<span style="color:var(--muted);font-size:13px">No people yet.</span>`;
  html += `</div>
    <div class="row" style="margin-top:12px">
      <input type="text" id="new_person" placeholder="Add a person…" style="flex:1" data-enter="addPerson">
      <button data-action="addPerson">Add</button>
    </div>
    <div class="label" style="margin-top:14px">Your state</div>
    <select id="set_state" data-change="saveState" style="width:100%">
      <option value=""${config.state ? '' : ' selected'}>Not set (show every offer)</option>
      ${US_STATES.map(c => `<option value="${c}"${config.state === c ? ' selected' : ''}>${c}</option>`).join('')}
    </select>
    <p style="margin:6px 0 0;color:var(--muted);font-size:12px">Offers limited to other states move to the bottom of Offers and stay out of the plan.</p>
  </div>`;

  // Paycheck schedule with amount-over-time history.
  const amts = pcAmounts();
  let amtsHtml = '';
  amts.forEach((e, i) => {
    amtsHtml += `<div class="reminder-item">
      <div><strong>${money(e.amount)}</strong> <span class="reminder-date">from ${esc(fmtDate(e.from))}</span></div>
      ${amts.length > 1 ? `<button class="danger" style="font-size:12px;padding:2px 10px" data-action="removePaycheckAmount" data-a1="${i}">×</button>` : ''}
    </div>`;
  });
  html += `<div class="card">
    <div class="card-header">Paycheck schedule</div>
    <p style="margin:-8px 0 14px;color:var(--muted);font-size:13px">Used by <b>Auto-suggest</b> and the <b>Calendar</b> to know your paydays and how much take-home each one is.</p>
    <div class="label">Paycheck amount over time</div>
    <div class="reminder-list" style="margin-top:6px">${amtsHtml}</div>
    <div class="row" style="margin-top:8px">
      <input type="date" id="pa_from" aria-label="Effective from date">
      <div class="money-field" style="flex:1;min-width:120px"><span class="money-prefix">$</span><input type="text" inputmode="decimal" id="pa_amount" placeholder="New amount" data-blur="reformatMoney"></div>
      <button data-action="addPaycheckAmount">Add</button>
    </div>
    <p style="margin:6px 0 16px;color:var(--muted);font-size:12px">Add a row when your take-home changes (e.g. a raise). For any payday, the amount with the latest date on/before it is used.</p>
    <div class="row">
      <div class="row-item">
        <div class="label">Paid every (days)</div>
        <input type="number" id="set_interval" inputmode="numeric" value="${config.paycheck?.intervalDays || 14}">
      </div>
      <div class="row-item">
        <div class="label">First payday</div>
        <input type="date" id="set_firstdate" value="${esc(config.paycheck?.firstDate || '2024-12-27')}">
      </div>
    </div>
    <div class="row">
      <div class="row-item">
        <div class="label">Days for DD to clear</div>
        <input type="number" id="set_ddclear" inputmode="numeric" value="${config.paycheck?.ddClearDays || 21}">
      </div>
    </div>
    <button data-action="savePaycheckSettings">Save</button>
  </div>`;

  // Offer ranking: the time each step takes and the float limit (agreed Nov 2026).
  const RS = rankSettings(), RM = RS.minutes;
  const rnum = (id, label, v, step = '1') => `<div class="row-item"><div class="label">${label}</div><input type="number" id="${id}" inputmode="decimal" step="${step}" min="0" value="${esc(String(v))}"></div>`;
  html += `<div class="card">
    <div class="card-header">Offer ranking</div>
    <p style="margin:-8px 0 14px;color:var(--muted);font-size:13px">Offers are ranked by after-tax dollars per hour of your time. These set how long each step takes, how much cash you can keep parked, and what that cash would earn in savings.</p>
    <div class="label">Minutes per step</div>
    <div class="row">${rnum('rk_open', 'Open', RM.open)}${rnum('rk_close', 'Close', RM.close)}${rnum('rk_transfer', 'Transfer', RM.transfer)}</div>
    <div class="row">${rnum('rk_upkeep', 'Balance upkeep', RM.upkeep)}${rnum('rk_purchase', 'Purchase', RM.purchase)}${rnum('rk_purchaseMin', 'Purchase with a minimum', RM.purchaseMin)}</div>
    <div class="row">
      <div class="row-item"><div class="label">Float you can park</div><div class="money-field"><span class="money-prefix">$</span><input type="text" inputmode="decimal" id="rk_float" value="${esc(fmtMoneyInput(RS.floatLimit))}" data-blur="reformatMoney"></div></div>
      ${rnum('rk_rate', 'Savings rate (%)', +(RS.savingsRate * 100).toFixed(2), '0.01')}
      ${rnum('rk_post', 'Days for a bonus to post', RS.bonusPostDays)}
    </div>
    <div class="row">${rnum('rk_tax', 'Tax rate on bonuses (%)', +((config.taxRate || 0) * 100).toFixed(2), '0.01')}</div>
    <div class="label">Opening plan</div>
    <div class="row">${rnum('pl_months', 'Months ahead', Math.round(planSettings().horizonDays / 30.4))}${rnum('pl_per', 'Most new accounts per pay period', planSettings().perPeriod)}</div>
    <button data-action="saveRankingSettings">Save</button>
  </div>`;

  // Daily email: the daily-alert workflow in the data repo emails the repo
  // owner (through a GitHub issue) on mornings when something new is due.
  if(synced){
  html += `<div class="card">
    <div class="card-header">Daily email (when the app is closed)</div>
    <p style="margin:-8px 0 12px;color:var(--muted);font-size:13px">On mornings when something new is due (a deposit to make, an account to open or close, a reminder or a deadline), GitHub emails you a short list. It goes to the email on your GitHub account, so there's nothing to set up.</p>
    <div class="action-bar" style="margin-top:4px">
      <button class="sec" data-action="testNotification">Send a test email</button>
    </div>
    <p style="margin:8px 0 0;color:var(--muted);font-size:12px">The test arrives in a minute or two. If it doesn't, check that GitHub emails you about issues in your repos (GitHub → Settings → Notifications).</p>
  </div>`;
  } else {
    html += `<div class="card">
      <div class="card-header">Daily email (when the app is closed)</div>
      <p style="margin:0;color:var(--muted);font-size:13px">Turn on <b>GitHub sync</b> (in <b>Your data &amp; sync</b> above) and GitHub will email you on mornings when something new is due.</p>
    </div>`;
  }

  html += `<p style="text-align:center;color:var(--faint);font-size:11px;margin:18px 0 0">Bank Bonus Tracker · build ${esc(BUILD)}</p>`;

  section.innerHTML = html;
}

// "Connect & sync": validate the repo+token and switch this device to GitHub
// sync (connectGitHub reconciles the data and re-inits).
async function saveSettings(){
  const repoEl = $('#set_repo'), tokenEl = $('#set_token');
  if(repoEl && tokenEl){
    await connectGitHub(repoEl.value, tokenEl.value);
    return;
  }
  toast('Saved');
  updateAppbarUser();
}

// "Your name on this device" — remembered locally, no save round-trip.
async function saveState(v){
  const prev = config.state;
  config.state = US_STATES.includes(v) ? v : null;
  try { await saveConfig('Set state: ' + (config.state || 'none')); toast(config.state ? 'State set to ' + config.state : 'State cleared'); }
  catch(e){ config.state = prev; toast('Error: ' + e.message); }
}
function saveMe(v){ LS.me = v; updateAppbarUser(); toast('Saved'); }

// On-device notification permission: the button shown in Settings reflects the
// current browser permission state, and the click handler requests it.
function notifButtonHTML(){
  if(!('Notification' in window))
    return `<p style="margin:0;color:var(--muted);font-size:13px">This browser doesn't support notifications. The app-icon badge may still appear on an installed app.</p>`;
  if(Notification.permission === 'granted')
    return `<p style="margin:0;color:var(--muted);font-size:13px">Notifications are on. You'll get a nudge for anything due when you open the app.</p>`;
  if(Notification.permission === 'denied')
    return `<p style="margin:0;color:var(--muted);font-size:13px">Notifications are blocked in your browser/site settings. Re-allow them for this site to get nudges.</p>`;
  return `<button data-action="enableNotifications">Turn on notifications</button>`;
}
async function enableNotifications(){
  if(!('Notification' in window)){ toast('Notifications not supported here'); return; }
  try {
    const p = await Notification.requestPermission();
    render_settings();
    if(p === 'granted'){ toast('Notifications on ✓'); nudgeOnOpen(); }
    else toast('Notifications not enabled');
  } catch(e){ toast('Could not enable notifications'); }
}

// --------- Local backup / restore (works in local or synced mode) ---------
function exportData(){
  const blob = new Blob([JSON.stringify({ config, accounts, offers, exportedFrom: 'bank-bonus-tracker', version: DATA_VERSION }, null, 2)], {type:'application/json'});
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = 'bank-bonus-backup.json';
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  toast('Backup downloaded');
}

async function importData(input){
  const file = input.files && input.files[0];
  input.value = '';   // allow re-importing the same file later
  if(!file) return;
  if(!await confirmModal('Import this backup? It REPLACES the accounts, offers, and settings currently on this device.', 'Import', true)) return;
  try {
    const data = JSON.parse(await file.text());
    if(!data || !Array.isArray(data.accounts) || !Array.isArray(data.offers) || typeof data.config !== 'object'){
      throw new Error('Not a Bank Bonus Tracker backup file');
    }
    config = data.config; accounts = data.accounts; offers = data.offers;
    migrateData();
    await saveBatch(['db/config.json', 'db/accounts.json', 'db/offers.json'], 'Import backup');
    toast('Backup imported ✓');
    init();
  } catch(e){
    if(e instanceof SaveError){ reportSaveError(e); init(); return; }   // show what is actually saved
    toast('Import failed: ' + (e.message || e));
  }
}

async function saveRankingSettings(){
  const n = (id, dflt) => { const v = parseFloat($('#' + id).value); return isNaN(v) || v < 0 ? dflt : v; };
  const D = RANK_DEFAULTS, M = D.minutes;
  const float = parseMoney($('#rk_float').value);
  config.ranking = {
    minutes: {open: n('rk_open', M.open), close: n('rk_close', M.close), transfer: n('rk_transfer', M.transfer),
      upkeep: n('rk_upkeep', M.upkeep), purchase: n('rk_purchase', M.purchase), purchaseMin: n('rk_purchaseMin', M.purchaseMin)},
    floatLimit: float == null || float < 0 ? D.floatLimit : float,
    savingsRate: n('rk_rate', D.savingsRate * 100) / 100,
    bonusPostDays: n('rk_post', D.bonusPostDays),
  };
  const tax = n('rk_tax', (config.taxRate || 0) * 100);
  config.taxRate = Math.min(tax, 100) / 100;
  const ps = planSettings();
  config.plan = {...ps, horizonDays: Math.max(14, Math.round(n('pl_months', ps.horizonDays / 30.4) * 30.4)), perPeriod: Math.max(1, Math.round(n('pl_per', ps.perPeriod)))};
  try {
    await saveConfig('Update offer ranking settings');
    toast('Ranking settings saved');
  } catch(e) {
    toast('Error: ' + e.message);
  }
}

async function savePaycheckSettings(){
  const pc = config.paycheck || (config.paycheck = {});
  pc.intervalDays = parseInt($('#set_interval').value) || 14;
  pc.firstDate = $('#set_firstdate').value.trim();
  pc.ddClearDays = parseInt($('#set_ddclear').value) || 21;
  pcAmounts();   // ensure the amounts list exists; it's the source of truth for amount
  try {
    await saveConfig('Update paycheck settings');
    toast('Paycheck settings saved');
  } catch(e) {
    toast('Error: ' + e.message);
  }
}

// Add / remove a take-home amount that takes effect on a date.
async function addPaycheckAmount(){
  const from = $('#pa_from').value;
  const amount = parseMoney($('#pa_amount').value);
  if(!from || amount == null){ toast('Pick an effective date and amount'); return; }
  const pc = config.paycheck || (config.paycheck = {});
  const arr = pcAmounts();
  const existing = arr.find(e => e.from === from);
  if(existing) existing.amount = amount; else arr.push({ from, amount });
  arr.sort((a, b) => a.from.localeCompare(b.from));
  pc.amount = arr[arr.length - 1].amount;   // keep legacy field = latest
  try { await saveConfig('Update paycheck amount'); render_settings(); toast('Saved'); }
  catch(e){ toast('Error: ' + e.message); }
}
async function removePaycheckAmount(i){
  const arr = pcAmounts();
  if(arr.length <= 1){ toast('Keep at least one amount'); return; }
  if(!await confirmModal('Remove this paycheck amount?', 'Remove', true)) return;
  arr.splice(i, 1);
  config.paycheck.amount = arr[arr.length - 1].amount;
  try { await saveConfig('Remove paycheck amount'); render_settings(); }
  catch(e){ toast('Error: ' + e.message); }
}

// People list (drives every Person dropdown).
async function addPerson(){
  const v = ($('#new_person').value || '').trim();
  if(!v) return;
  if(!config.people) config.people = [];
  if(config.people.includes(v)){ toast('Already in the list'); return; }
  config.people.push(v);
  try { await saveConfig('Add person: ' + v); render_settings(); toast(v + ' added'); }
  catch(e){ toast('Error: ' + e.message); }
}
async function removePerson(p){
  if(!await confirmModal('Remove "' + p + '"? Existing accounts keep their label, but you won\'t be able to pick this person for new ones.', 'Remove', true)) return;
  config.people = (config.people || []).filter(x => x !== p);
  try { await saveConfig('Remove person: ' + p); render_settings(); }
  catch(e){ toast('Error: ' + e.message); }
}

// Runs the data repo's daily-alert workflow now, which sends a test email even
// on a day with nothing new.
async function testNotification(){
  if(STORE.mode !== 'github' || !LS.token || !LS.repo){ toast('Connect GitHub sync first'); return; }
  try {
    const r = await fetch(`${API}/repos/${LS.repo}/actions/workflows/daily-alert.yml/dispatches`, {
      method: 'POST', headers: ghHeaders(),
      body: JSON.stringify({ ref: await dataBranch(), inputs: { test: 'true' } })
    });
    if(r.status === 204){ toast('Test email on its way. Check your inbox in a minute or two'); }
    else { const j = await r.json().catch(() => ({})); toast('Could not send the test: ' + (j.message || ('HTTP ' + r.status))); }
  } catch(e){ toast('Error: ' + e.message); }
}

// --------- Account detail / edit screen ---------
let editingId = null;

function editAccount(accountId){
  editingId = accountId;
  show('detail');
}

// Read every field input back into the in-memory account object, so edits are
// never lost when the detail view re-renders (e.g. after adding a reminder).
function captureFields(){
  const a = accounts.find(x => x.id === editingId);
  if(!a) return;
  const gv = id => { const e = $('#' + id); return e ? e.value : undefined; };
  const gs = id => { const v = gv(id); return v === undefined ? undefined : v.trim(); };
  const gn = id => { const v = gv(id); if(v === undefined) return undefined; const c = String(v).replace(/[^0-9.\-]/g, ''); if(c === '' || c === '-' || c === '.') return null; const n = parseFloat(c); return isNaN(n) ? null : n; };
  const gd = id => { const v = gv(id); return v === undefined ? undefined : (v.trim() === '' ? null : v.trim()); };

  if(gs('d_institution') !== undefined) a.institution = gs('d_institution');
  if(gv('d_person') !== undefined) a.person = gv('d_person');
  if(gv('d_status') !== undefined && gv('d_status') !== 'move_offers') a.status = gv('d_status');
  if(gn('d_bonus') !== undefined) a.bonus = gn('d_bonus');
  if(gn('d_referralValue') !== undefined) a.referralValue = gn('d_referralValue');
  if(gn('d_directDepositTotal') !== undefined) a.directDepositTotal = gn('d_directDepositTotal');
  if(gn('d_nbDeposits') !== undefined) a.nbDeposits = gn('d_nbDeposits');
  if(gn('d_minBalance') !== undefined) a.minBalance = gn('d_minBalance');
  if(gn('d_minBalDays') !== undefined) a.minBalDays = gn('d_minBalDays');
  if(gn('d_daysToCompleteReq') !== undefined) a.daysToCompleteReq = gn('d_daysToCompleteReq');
  if(gn('d_monthsTillReopen') !== undefined) a.monthsTillReopen = gn('d_monthsTillReopen');
  if(gs('d_bonusTiming') !== undefined) a.bonusTiming = gs('d_bonusTiming');
  if(gs('d_avoidFees') !== undefined) a.avoidFees = gs('d_avoidFees');
  if(gs('d_additionalRequirements') !== undefined) a.additionalRequirements = gs('d_additionalRequirements');
  if(gs('d_notes') !== undefined) a.notes = gs('d_notes');

  if(gd('d_date_plannedOpen') !== undefined) a.dates.plannedOpen = gd('d_date_plannedOpen');
  if(gd('d_date_opened') !== undefined) a.dates.opened = gd('d_date_opened');
  if(gd('d_date_firstDD') !== undefined) a.dates.firstDD = gd('d_date_firstDD');
  if(gd('d_date_bonusPaidOut') !== undefined) a.dates.bonusPaidOut = gd('d_date_bonusPaidOut');
  if(gd('d_date_closed') !== undefined) a.dates.closed = gd('d_date_closed');
  if(gd('d_date_reopenAfter') !== undefined) a.dates.reopenAfter = gd('d_date_reopenAfter');
  fillReopenAfter(a);   // issue #14: every path that saves the detail page goes through here
}

function render_detail(){
  const section = $('#section-detail');
  const a = accounts.find(x => x.id === editingId);
  if(!a) { section.innerHTML = '<div class="empty">Account not found.</div>'; return; }

  // Backfill new fields on older records
  if(a.dates.plannedOpen === undefined) a.dates.plannedOpen = null;
  if(!a.tasks) a.tasks = {};
  if(!a.reminders) a.reminders = [];
  if(!a.ddPlan) a.ddPlan = [];

  const peopleOpts = (config.people || []).map(p =>
    `<option value="${esc(p)}" ${p === a.person ? 'selected' : ''}>${esc(p)}</option>`).join('');
  const statusOpts = ['planned','open','closed','declined'].map(s =>
    `<option value="${s}" ${s === a.status ? 'selected' : ''}>${s}</option>`).join('')
    + `<option value="move_offers">→ Move to Offers backlog</option>`;

  const num = (id, label, val) =>
    `<div class="row-item"><div class="label">${label}</div><input type="number" id="${id}" value="${val == null ? '' : val}" step="0.01"></div>`;
  const txt = (id, label, val) =>
    `<div class="row-item"><div class="label">${label}</div><input type="text" id="${id}" value="${esc(val == null ? '' : val)}"></div>`;
  const dat = (id, label, val) =>
    `<div class="row-item"><div class="label">${label}</div><input type="date" id="${id}" value="${esc(val || '')}"></div>`;
  const mon = (id, label, val) =>
    `<div class="row-item"><div class="label">${label}</div><div class="money-field"><span class="money-prefix">$</span><input type="text" inputmode="decimal" id="${id}" value="${fmtMoneyInput(val)}" data-blur="reformatMoney"></div></div>`;

  let backLabel = '← Back';
  if(calReturnMonth) backLabel = '← Calendar';
  else if(lastTab === 'calendar') backLabel = '← Calendar';
  else if(lastTab === 'today') backLabel = '← Today';
  else if(lastTab === 'active') backLabel = '← Accounts';
  else if(lastTab === 'planned') backLabel = '← Planned';
  const backFn = calReturnMonth ? 'backToCalendar' : 'backFromDetail';

  // The account keeps its own copy of the offer's terms; the bank page falls
  // back to the offer's for accounts made before the link was copied over.
  const page = bankPage(a) || bankPage(offers.find(o => o.id === a.offerId));
  let html = `
    <div class="detail-back-bar">
      <button class="sec" data-action="${backFn}">${backLabel}</button>
      ${page ? `<a class="detail-bank-link" href="${esc(page)}" target="_blank" rel="noopener noreferrer">Open the bank's page ↗</a>` : ''}
    </div>
    <div class="card">
      <div class="row">${txt('d_institution','Institution', a.institution)}
        <div class="row-item"><div class="label">Person</div><select id="d_person">${peopleOpts}</select></div>
        <div class="row-item"><div class="label">Status</div><select id="d_status" data-change="onStatusSelectChange">${statusOpts}</select></div>
      </div>
      <div class="row">${mon('d_bonus','Bonus', a.bonus)}${mon('d_referralValue','Referral', a.referralValue)}${mon('d_directDepositTotal','DD Total', a.directDepositTotal)}</div>
      <div class="row">${num('d_nbDeposits','# Deposits', a.nbDeposits)}${mon('d_minBalance','Min Balance', a.minBalance)}${num('d_minBalDays','Min Bal Days', a.minBalDays)}</div>
      <div class="row">${num('d_daysToCompleteReq','Days to Complete Req', a.daysToCompleteReq)}${num('d_monthsTillReopen','Months till Reopen', a.monthsTillReopen)}${txt('d_bonusTiming','Bonus Timing', a.bonusTiming)}</div>
      <div class="row">${txt('d_avoidFees','Avoid Fees', a.avoidFees)}</div>
      <div class="row"><div class="row-item"><div class="label">Additional Requirements</div><textarea id="d_additionalRequirements" rows="2" style="width:100%">${esc(a.additionalRequirements || '')}</textarea></div></div>
      <div class="row"><div class="row-item"><div class="label">Notes</div><textarea id="d_notes" rows="2" style="width:100%">${esc(a.notes || '')}</textarea></div></div>
    </div>

    <div class="card">
      <div class="card-header">Dates</div>
      <div class="row">${dat('d_date_plannedOpen','Planned Open', a.dates.plannedOpen)}${dat('d_date_opened','Opened', a.dates.opened)}${dat('d_date_firstDD','First DD', a.dates.firstDD)}</div>
      <div class="row">${dat('d_date_bonusPaidOut','Bonus Paid Out', a.dates.bonusPaidOut)}${dat('d_date_closed','Closed', a.dates.closed)}${dat('d_date_reopenAfter','Reopen After', a.dates.reopenAfter)}</div>
      ${deadlineLine(a)}
    </div>

  `;
  html += declineCardHTML(a) + stepsCardHTML(a);

  // Reminders
  html += `<div class="card"><div class="card-header">Reminders</div><div class="reminder-list">`;
  if(a.reminders.length === 0) {
    html += '<div style="color:var(--muted);font-size:13px;margin-bottom:8px">No reminders yet.</div>';
  } else {
    a.reminders.forEach(r => {
      html += `<div class="reminder-item">
        <div><input type="checkbox" class="checkbox" ${r.done ? 'checked' : ''} data-change="toggleReminderDetail" data-a1="${esc(r.id)}">
        <span style="${r.done ? 'text-decoration:line-through;color:var(--muted)' : ''}">${esc(r.note)}</span>
        <span class="reminder-date"> — ${esc(fmtDate(r.date))}</span></div>
        <button class="danger" style="font-size:12px;padding:2px 8px" data-action="deleteReminder" data-a1="${esc(r.id)}">×</button>
      </div>`;
    });
  }
  html += `<div class="row" style="margin-top:8px">
      <input type="date" id="d_new_rem_date">
      <input type="text" id="d_new_rem_note" placeholder="Reminder note" style="flex:1">
      <button data-action="addReminder">Add</button>
    </div></div>`;

  // DD Plan
  html += `<div class="card"><div class="card-header">Direct Deposit Plan</div>`;
  if(a.ddPlan.length === 0) {
    html += '<div style="color:var(--muted);font-size:13px;margin-bottom:8px">No DD scheduled yet.</div>';
  } else {
    a.ddPlan.forEach((dd, i) => {
      html += `<div class="reminder-item">
        <div><strong>${money(dd.amount)}</strong> <span class="reminder-date">on ${esc(fmtDate(dd.payrollDate))}${dd.auto ? ' · suggested' : ''}</span></div>
        <button class="danger" style="font-size:12px;padding:2px 8px" data-action="deleteDD" data-a1="${i}">×</button>
      </div>`;
    });
  }
  html += `<div class="action-bar" style="margin-top:4px">
      <button class="sec" data-action="suggestDD">Auto-suggest</button>
    </div>
    <div style="font-size:12px;color:var(--muted);margin:4px 0 8px">Auto-suggest starts on the first payday ${esc(String((config.paycheck || {}).ddClearDays ?? 21))} days after opening and ends by the requirement deadline, using only what's left of each paycheck. The earliest deadline gets first claim. If <b># Deposits</b> is set, it splits the DD total evenly (e.g. 12 × $10). Deposits you add by hand stay put.</div>
    <div class="row" style="margin-top:8px">
      <input type="date" id="d_new_dd_date">
      <div class="money-field" style="flex:1;min-width:120px"><span class="money-prefix">$</span><input type="text" inputmode="decimal" id="d_new_dd_amount" placeholder="Amount" data-blur="reformatMoney"></div>
      <button data-action="addDD">Add</button>
    </div></div>`;

  // Actions
  html += `<div class="card">
    <div class="action-bar">
      <button data-action="saveAccountDetail">Save Changes</button>
      <button class="sec" data-action="closeAccountDetail">Close Account</button>
      ${a.status === 'planned' ? '<button class="sec" data-action="markDeclined">Declined</button>' : ''}
      <button class="sec" data-action="moveToOffers">Move to Offers</button>
      <button class="danger" data-action="deleteAccountDetail">Delete</button>
    </div>
  </div>`;

  section.innerHTML = html;
}

function backFromDetail(){
  captureFields();
  saveAccounts('Update account').catch(e => toast('Save error: ' + e.message));
  editingId = null;
  show(lastTab);
}

async function persistDetail(msg){
  try {
    await saveAccounts(msg);
    render_detail();
  } catch(e) {
    toast('Save error: ' + e.message);
  }
}

async function toggleTask(key){
  captureFields();
  const a = accounts.find(x => x.id === editingId);
  if(!a) return;
  a.tasks[key] = !a.tasks[key];
  await persistDetail('Update task');
}

async function toggleReminderDetail(remId){
  captureFields();
  const a = accounts.find(x => x.id === editingId);
  const r = a && a.reminders.find(x => x.id === remId);
  if(!r) return;
  r.done = !r.done;
  await persistDetail('Toggle reminder');
}

async function deleteReminder(remId){
  if(!await confirmModal('Delete this reminder?', 'Delete', true)) return;
  captureFields();
  const a = accounts.find(x => x.id === editingId);
  if(!a) return;
  a.reminders = a.reminders.filter(x => x.id !== remId);
  await persistDetail('Delete reminder');
}

async function addReminder(){
  captureFields();
  const a = accounts.find(x => x.id === editingId);
  if(!a) return;
  const date = $('#d_new_rem_date').value;
  const note = $('#d_new_rem_note').value.trim();
  if(!date || !note) { toast('Reminder needs a date and a note'); return; }
  a.reminders.push({ id: uid('r'), date, note, done: false });
  await persistDetail('Add reminder');
}

async function deleteDD(index){
  if(!await confirmModal('Remove this direct-deposit entry?', 'Remove', true)) return;
  captureFields();
  const a = accounts.find(x => x.id === editingId);
  if(!a) return;
  a.ddPlan.splice(index, 1);
  await persistDetail('Delete DD entry');
}

async function addDD(){
  captureFields();
  const a = accounts.find(x => x.id === editingId);
  if(!a) return;
  const payrollDate = $('#d_new_dd_date').value;
  const amount = parseMoney($('#d_new_dd_amount').value);
  if(!payrollDate || amount == null) { toast('DD entry needs a date and amount'); return; }
  a.ddPlan.push({ payrollDate, amount });
  a.ddPlan.sort((x, y) => x.payrollDate.localeCompare(y.payrollDate));
  await persistDetail('Add DD entry');
}

async function suggestDD(){
  captureFields();
  const a = accounts.find(x => x.id === editingId);
  if(!a) return;
  if(!(a.directDepositTotal > 0)){ toast('No DD requirement to schedule'); return; }
  if(!ddWindow(a)){ toast('Add the opened or planned-open date first'); return; }
  if(a.status !== 'planned' && a.status !== 'open'){ toast('Only planned or open accounts get a DD plan'); return; }
  if(a.dates.bonusPaidOut){ toast('Bonus already paid out, so no DD plan is needed'); return; }
  const before = new Map(accounts.map(x => [x, JSON.stringify(x.ddPlan || [])]));
  const {short} = planDeposits(a);
  const moved = accounts.filter(x => x !== a && before.get(x) !== JSON.stringify(x.ddPlan || []));
  const mine = short.find(x => x.account === a);
  let msg = mine ? `Short ${money(mine.amount)} of ${money(a.directDepositTotal)} by the deadline`
    : `Planned ${money(a.directDepositTotal)} over ${(a.ddPlan || []).length} payday(s)`;
  if(moved.length) msg += ` · also moved ${moved.map(x => x.institution).join(', ')}`;
  toast(msg);
  await persistDetail('Auto-suggest DD plan');
}

async function saveAccountDetail(){
  captureFields();
  try {
    await saveAccounts('Update account');
    toast('Saved');
  } catch(e) {
    toast('Save error: ' + e.message);
  }
}

async function closeAccountDetail(){
  const ok = await modal(`<p>Close this account? Status will be set to <strong>closed</strong>.</p>
    <div class="row"><button class="sec" data-mcancel>Cancel</button><button class="danger" data-mval="yes">Close Account</button></div>`);
  if(ok !== 'yes') return;
  captureFields();
  const a = accounts.find(x => x.id === editingId);
  if(!a) return;
  a.status = 'closed';
  if(!a.dates.closed) a.dates.closed = todayISO();
  fillReopenAfter(a);
  try {
    await saveAccounts('Close account: ' + a.institution);
    toast('Account closed');
    editingId = null;
    show(lastTab);
  } catch(e) {
    toast('Save error: ' + e.message);
  }
}

// Status dropdown handler: intercept "move to offers" and reset on cancel.
function onStatusSelectChange(sel){
  if(sel.value !== 'move_offers') return;
  const a = accounts.find(x => x.id === editingId);
  const prev = a ? a.status : 'planned';
  moveToOffers().then(ok => {
    if(!ok && sel && sel.isConnected) sel.value = prev;
  });
}

// Move an account back to the Offers backlog (the reverse of "Promote").
async function moveToOffers(){
  if(!await confirmModal('Move this account back to the Offers backlog? Its open/close dates, reminders, and DD plan will be cleared.', 'Move to Offers')) return false;
  captureFields();
  const a = accounts.find(x => x.id === editingId);
  if(!a) return;
  const orig = a.offerId && offers.find(o => o.id === a.offerId);
  if(orig) orig.status = 'backlog';
  else offers.push({
    id: uid('o'), institution: a.institution, person: a.person, bonus: a.bonus,
    referralValue: a.referralValue, directDepositTotal: a.directDepositTotal,
    requiresMultipleDeposits: a.requiresMultipleDeposits, nbDeposits: a.nbDeposits,
    minBalance: a.minBalance, minBalDays: a.minBalDays, additionalRequirements: a.additionalRequirements,
    daysToCompleteReq: a.daysToCompleteReq, bonusTiming: a.bonusTiming, avoidFees: a.avoidFees,
    ...(a.fee ? {fee: JSON.parse(JSON.stringify(a.fee))} : {}), keepOpenDays: a.keepOpenDays ?? null,
    churnable: a.churnable, monthsTillReopen: a.monthsTillReopen, notes: a.notes, status: 'backlog'
  });
  accounts = accounts.filter(x => x.id !== editingId);
  try {
    await saveBatch(['db/offers.json', 'db/accounts.json'], 'Move account to offers: ' + a.institution);
    afterAccountsSaved();
    toast(a.institution + ' moved to Offers');
    editingId = null;
    show('offers');
    return true;
  } catch(e) {
    reportSaveError(e);
    return false;
  }
}

async function deleteAccountDetail(){
  const ok = await modal(`<p>Permanently delete this account? This cannot be undone.</p>
    <div class="row"><button class="sec" data-mcancel>Cancel</button><button class="danger" data-mval="yes">Delete</button></div>`);
  if(ok !== 'yes') return;
  accounts = accounts.filter(x => x.id !== editingId);
  try {
    await saveAccounts('Delete account');
    toast('Account deleted');
    editingId = null;
    show(lastTab);
  } catch(e) {
    toast('Save error: ' + e.message);
  }
}

// Initialize — apply theme, then load (local-first; no sign-in round-trip).
// Once data is in, fire the on-open badge + notification nudge.
(async ()=>{
  applyTheme();
  await init();
  nudgeOnOpen();
})();

/* ---------- Click dispatch: why there are no inline handlers here ----------
   Every control's behaviour is bound here rather than in an on* attribute.

   A browser HTML-decodes an event-handler attribute BEFORE parsing its
   contents as JavaScript, so escaping a value on its way into one cannot make
   it safe: turn ' into &#39; and the decode turns it back into a quote, and a
   person name or account id that closes the quote and adds a comma expression
   runs on click. All five apps are served from one origin and share one
   localStorage, so a value that reaches script here also hands over grocery's
   and pool's GitHub tokens.

   In a data-* attribute esc() genuinely does close the hole, because the value
   stays data and is never parsed as code. Action names resolve through the
   fixed table below rather than off `window`, so even a data-action carrying a
   hostile name can only reach something listed here.

   Every action is called as (el, a1, a2). Taking the element as the first
   argument is what replaces `this`, and it keeps one shape for all of them. */
const ACTIONS = {
  // Values arrive as text, so anything numeric is coerced. calNav matters
  // most: shiftMonth does `m += delta`, and "7" + "1" is "71", not 8.
  calNav: (el, delta) => calNav(Number(delta)),
  deleteDD: (el, i) => deleteDD(Number(i)),
  removePaycheckAmount: (el, i) => removePaycheckAmount(Number(i)),

  // Read off the element, where the attribute used to say `this`.
  reformatMoney: (el) => reformatMoney(el),
  importData: (el) => importData(el),
  saveMe: (el) => saveMe(el.value),
  saveState: (el) => saveState(el.value),
  onStatusSelectChange: (el) => onStatusSelectChange(el),
  setSearchFilter: (el, tab) => setSearchFilter(tab, el.value),
  quickUpdateDate: (el, id, field) => quickUpdateDate(id, field, el.value),

  // Were multi-statement or expression handlers; now each has a name.
  openImportPicker: () => document.getElementById('importFile').click(),

  show: (el, tab) => show(tab),
  editAccount: (el, id) => editAccount(id),
  addAccount: (el, status) => addAccount(status),
  openPlanned: (el, id) => openPlanned(id),
  promoteOffer: (el, id, status) => promoteOffer(id, status),
  openOffer: (el, id, person) => openChecklist(id, person || undefined),
  showUnderTheHood: () => showUnderTheHood(),
  snoozeStep: (el, id, step) => snoozeStep(el, id, step),
  approveApplied: (el, id) => approveApplied(el, id),
  declineApplied: (el, id) => declineApplied(el, id),
  futureReminders: (el, id) => futureReminders(id),
  ignoreOffer: (el, id, person) => ignoreOffer(id, person || null),
  unignoreOffer: (el, id, person) => unignoreOffer(id, person || null),
  addOfferLink: (el, id) => editOffer(id, 'link'),
  addWaiverRow: () => addWaiverRow(),
  removeWaiverRow: (el, i) => removeWaiverRow(i),
  waiverTypeChange: (el, i) => waiverTypeChange(el, i),
  editTimeTotal: () => editTimeTotal(),
  deleteOffer: (el, id) => deleteOffer(id),
  editOffer: (el, id) => editOffer(id),
  openPlan: () => openPlan(),
  showHowItWorks: () => showHowItWorks(),
  showFloat: () => showFloat(),
  markReminderDone: (el, accountId, id) => markReminderDone(el, accountId, id),
  dismissReopen: (el, id) => dismissReopen(el, id),
  setPersonFilter: (el, tab, person) => setPersonFilter(tab, person),
  setStatusFilter: (el, status) => setStatusFilter(status),
  setReportPerson: (el, person) => setReportPerson(person),
  removePerson: (el, person) => removePerson(person),
  calDay: (el, iso) => calDay(iso),
  toggleTask: (el, key) => toggleTask(key),
  markStep: (el, id, step) => markStep(el, id, step),
  undoStep: (el, id, step) => undoStep(el, id, step),
  addPurchase: (el, id, n) => addPurchase(el, id, n),
  setDDMethod: (el, id) => setDDMethod(el, id),
  markDeclined: () => markDeclined(),
  toggleReminderDetail: (el, id) => toggleReminderDetail(id),
  deleteReminder: (el, id) => deleteReminder(id),

  addOffer: () => addOffer(),
  addPerson: () => addPerson(),
  addReminder: () => addReminder(),
  addDD: () => addDD(),
  addPaycheckAmount: () => addPaycheckAmount(),
  suggestDD: () => suggestDD(),
  saveAccountDetail: () => saveAccountDetail(),
  closeAccountDetail: () => closeAccountDetail(),
  deleteAccountDetail: () => deleteAccountDetail(),
  moveToOffers: () => moveToOffers(),
  saveSettings: () => saveSettings(),
  savePaycheckSettings: () => savePaycheckSettings(),
  saveRankingSettings: () => saveRankingSettings(),
  testNotification: () => testNotification(),
  enableNotifications: () => enableNotifications(),
  exportData: () => exportData(),
  disconnectGitHub: () => disconnectGitHub(),
  toggleTheme: () => toggleTheme(),
  showShortcuts: () => showShortcuts(),
  showCalTotalDD: () => showCalTotalDD(),
  showOverAllocated: () => showOverAllocated(),
  calJumpUpcoming: () => calJumpUpcoming(),
  calToday: () => calToday(),
  backToCalendar: () => backToCalendar(),
  backFromDetail: () => backFromDetail(),
};

// One listener per event type the markup uses. `data-stop` and `data-prevent`
// carry what the old compound handlers did before their call.
function dispatch(attr, e) {
  // closest(), not e.target: several controls wrap an icon or a <span>, so the
  // event lands on a child and a target-only check would silently do nothing.
  const el = e.target.closest('[' + attr + '], [data-stop], [data-prevent]');
  if (!el) return;
  if (el.hasAttribute('data-stop')) e.stopPropagation();
  if (el.hasAttribute('data-prevent')) e.preventDefault();
  const name = el.getAttribute(attr);
  if (!name) return;
  const fn = ACTIONS[name];
  if (typeof fn !== 'function') return;
  const r = fn(el, el.getAttribute('data-a1'), el.getAttribute('data-a2'));
  if(r && typeof r.catch === 'function') r.catch(reportSaveError);
}

document.addEventListener('click', (e) => dispatch('data-action', e));
document.addEventListener('change', (e) => dispatch('data-change', e));
document.addEventListener('input', (e) => dispatch('data-input', e));
document.addEventListener('keydown', (e) => {
  if (e.key !== 'Enter') return;
  dispatch('data-enter', e);
});
// blur does not bubble; its capturing phase does.
document.addEventListener('blur', (e) => dispatch('data-blur', e), true);

// Offline support. Was its own inline script; it lives here now so the page
// can run with a content policy that allows no inline script at all.
if ('serviceWorker' in navigator) {
  navigator.serviceWorker.register('/static/bank-bonus/sw.js', { scope: '/static/bank-bonus/' })
    .catch(() => {});
}
