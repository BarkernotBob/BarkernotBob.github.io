// Bank Bonus Tracker: sync.js, one part of the app (app.js starts it).
import { API, CACHE, DB, LKEY, LS, OUTBOX, STORE, accounts, config, offers, setAccounts, setConfig, setOffers } from './store.js';
import { $, b64decode, b64encode, confirmModal, currentTab, modalOpen, notice, steady, toast, typingIn, uid } from './ui.js';
import { RENDERERS, afterAccountsSaved, beside, init, lastTab, markRow, migrateData, refreshBeside, renderView, show, tooNew, viewThere } from './load.js';

// --------- GitHub API ---------
// Headers for any token (the saved one unless a new one is being checked).
export function ghHeaders(token = LS.token){
  return {'Authorization': 'Bearer ' + token, 'Accept': 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28'};
}
function httpError(r, what = 'GitHub'){ const e = new Error(`${what} ${r.status}`); e.status = r.status; return e; }

export async function ghJson(path, opts = {}){
  const r = await fetch(`${API}/repos/${LS.repo}${path}`, {cache: 'no-store', ...opts,
    headers: {...ghHeaders(), ...(opts.body ? {'Content-Type': 'application/json'} : {})}});
  if(!r.ok) throw httpError(r);
  return r.json();
}
export const ghPost = (path, body, method = 'POST') => ghJson(path, {method, body: JSON.stringify(body)});

// One file as {sha, text}, or null when it isn't there. no-cache asks GitHub
// whether it changed (cheap when it hasn't) rather than reuse the browser's
// copy. Over 1 MB GitHub leaves the content out, so it is read as a blob.
export async function ghFile(path, ref = ''){
  const r = await fetch(`${API}/repos/${LS.repo}/contents/${path}${ref ? '?ref=' + ref : ''}`, {headers: ghHeaders(), cache: 'no-cache'});
  if(r.status === 404) return null;
  if(!r.ok) throw httpError(r);
  const c = await r.json();
  const content = c.content || (await ghJson(`/git/blobs/${c.sha}`)).content;
  return {sha: c.sha, text: b64decode(content.replace(/\n/g, ''))};
}
async function ghPut(path, text, sha, message){
  const r = await fetch(`${API}/repos/${LS.repo}/contents/${path}`, {method: 'PUT', headers: ghHeaders(),
    body: JSON.stringify({message, content: b64encode(text), ...(sha ? {sha} : {})})});
  if(!r.ok) throw httpError(r, 'Save failed');
  return (await r.json()).content.sha;
}
export let branchCache = {repo: null, name: null};   // the data repo's default branch, per repo
export async function dataBranch(){
  if(branchCache.repo !== LS.repo)
    branchCache = {repo: LS.repo, name: (await ghJson('')).default_branch || 'main'};
  return branchCache.name;
}

// --------- The data in memory ---------
export const DATA_VARS = {
  'db/config.json':   { get: () => config,   set: setConfig },
  'db/accounts.json': { get: () => accounts, set: setAccounts },
  'db/offers.json':   { get: () => offers,   set: setOffers },
};
export const PATHS = Object.keys(DATA_VARS);
const textOf = v => JSON.stringify(v, null, 2);
const parse = t => t == null ? null : JSON.parse(t);
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const isObj = x => !!x && typeof x === 'object' && !Array.isArray(x);

// Put new data in memory while keeping the records themselves: a screen or a
// dialog that is holding an account goes on holding the live one, so an edit it
// makes a moment later still counts.
export function adopt(path, next){
  const v = DATA_VARS[path], cur = v.get();
  const into = (old, now) => {
    if(!isObj(old) || !isObj(now) || same(old, now)) return isObj(old) && isObj(now) ? old : now;
    Object.keys(old).forEach(k => { if(!(k in now)) delete old[k]; });
    Object.assign(old, now);
    return old;
  };
  if(Array.isArray(next)){
    const old = new Map((Array.isArray(cur) ? cur : []).filter(x => x && x.id != null).map(x => [x.id, x]));
    v.set(next.map(x => x && old.has(x.id) ? into(old.get(x.id), x) : x));
  } else v.set(into(cur, next));
}

// Three-way merge. base = the last copy both sides had, local = this device,
// remote = the other side. Goes down to single fields: records match by id,
// objects by key. A field both sides changed keeps this device's value (the
// other is still in the repo's history) and is listed in `clashes`. A record
// deleted on one side and edited on the other is kept.
export function mergeThreeWay(base, local, remote){
  const clashes = [], noBase = base == null;
  const hasIds = a => a.every(x => isObj(x) && x.id != null);
  const go = (b, l, r, path) => {
    if(same(l, r)) return l;
    if(b !== undefined || !noBase){
      if(same(l, b)) return r;
      if(same(r, b)) return l;
    }
    if(l === undefined) return r;
    if(r === undefined) return l;
    if(Array.isArray(l) && Array.isArray(r) && hasIds(l) && hasIds(r)){
      const by = a => new Map((Array.isArray(a) ? a : []).filter(isObj).map(x => [x.id, x]));
      const B = by(b), L = by(l), R = by(r);
      return [...new Set([...R.keys(), ...L.keys()])].map(id => go(B.get(id), L.get(id), R.get(id), [...path, id])).filter(x => x !== undefined);
    }
    // Which terms were typed by hand: a list of names, so both sides' count.
    if(path[path.length - 1] === 'typedFields' && Array.isArray(l) && Array.isArray(r)){
      const was = Array.isArray(b) ? b : [];
      return [...new Set([...l, ...r])].filter(x => !was.includes(x) || (l.includes(x) && r.includes(x))).sort();
    }
    if(isObj(l) && isObj(r)){
      const out = {}, B = isObj(b) ? b : {};
      for(const k of new Set([...Object.keys(r), ...Object.keys(l)])){
        const v = go(B[k], l[k], r[k], [...path, k]);
        if(v !== undefined) out[k] = v;
      }
      return out;
    }
    clashes.push(path);
    return noBase ? r : l;
  };
  if(remote == null) return {value: local, clashes};
  return {value: go(noBase ? undefined : base, local, remote, []), clashes};
}

// --------- Loading ---------
export async function loadJson(path, fallback){
  if(STORE.mode !== 'github'){
    const raw = localStorage.getItem(LKEY(path));
    const value = raw == null ? JSON.parse(JSON.stringify(fallback)) : JSON.parse(raw);
    DB[path] = {value, sha: null, base: raw};
    return value;
  }
  const f = await ghFile(path);
  const value = f ? JSON.parse(f.text) : JSON.parse(JSON.stringify(fallback));
  DB[path] = f ? {value, sha: f.sha, base: f.text} : {value, sha: null, base: null};
  return value;
}

// Changes from last time that never reached GitHub, put back on top of what
// was just loaded. Called whenever the data is loaded.
export function replayOutbox(){
  if(STORE.mode !== 'github') return 0;
  let n = 0;
  PATHS.forEach(p => {
    const e = OUTBOX.get(p);
    if(!e) return;
    adopt(p, mergeThreeWay(parse(e.base), JSON.parse(e.text), DB[p].base == null ? null : JSON.parse(DB[p].base)).value);
    OUTBOX.set(p, {...e, text: textOf(DATA_VARS[p].get()), base: DB[p].base, by: TAB});
    n++;
  });
  if(n) flush();
  return n;
}

// --------- Saving ---------
// Every change is written to the outbox on this device first, then sent. One
// send runs at a time and takes everything waiting: one file as a plain write,
// several as a single commit, so an action that touches two files never lands
// halfway. A file that changed elsewhere is merged field by field. Whatever goes
// wrong, the change stays on screen and in the outbox and is tried again.
const TAB = uid('w');
export class SaveError extends Error {
  constructor(msg){ super(msg); this.name = 'SaveError'; this.userMessage = msg; }
}
// After a data upgrade the next save writes all three files together, so the
// version number never lands without the data it describes.
let saveAll = false;
export function saveAllNext(){ saveAll = true; }

function backToSaved(paths){
  paths.forEach(p => {
    const e = STORE.mode === 'github' && OUTBOX.get(p);
    const text = e ? e.text : DB[p] && DB[p].base;
    if(text != null) adopt(p, JSON.parse(text));
  });
  redraw();
}
// A bug must never be able to empty the list: a save that would drop most of
// the records on file is refused. Import and restore say so when they mean it.
function guard(paths){
  paths.forEach(p => {
    const was = parse(DB[p] && DB[p].base), now = DATA_VARS[p].get();
    if(Array.isArray(was) !== Array.isArray(now) && was != null) throw new SaveError('That would have broken your data, so it was not saved.');
    if(!Array.isArray(was) || was.length < 3) return;
    const ids = new Set(now.map(x => x && x.id));
    const gone = was.filter(x => !ids.has(x.id)).length;
    if(gone > was.length / 2) throw new SaveError(`That would have removed ${gone} of ${was.length} records, so it was not saved.`);
  });
}

export function saveJson(path, value, message){ return saveBatch([path], message); }
export async function saveBatch(paths, message, {replacing = false} = {}){
  refreshBeside();
  if(paths.includes('db/accounts.json')) afterAccountsSaved();
  if(saveAll){ paths = PATHS; saveAll = false; }
  if(tooNew()){ backToSaved(paths); throw new SaveError('A newer version of the app saved this data. Reload, then make the change again.'); }
  if(!replacing) try { guard(paths); } catch(e){ backToSaved(paths); throw e; }
  if(STORE.mode !== 'github') return saveLocal(paths);
  try {
    paths.forEach(p => {
      const prev = OUTBOX.get(p), e = DB[p] || {base: null};
      // Another window of the app is also waiting to send: keep both.
      if(prev && prev.by !== TAB) adopt(p, mergeThreeWay(parse(prev.base), DATA_VARS[p].get(), JSON.parse(prev.text)).value);
      const msgs = [...((prev && prev.msgs) || []), message];
      OUTBOX.set(p, {text: textOf(DATA_VARS[p].get()), base: e.base, msgs, by: TAB, at: (prev && prev.at) || Date.now()});
    });
  } catch(e){
    console.warn('Could not keep a copy on this device', e);
    toast("This device is out of storage, so keep the app open until it says Saved.", 8000);
    paths.forEach(p => { unkept[p] = message; });
  }
  return flush();
}
const unkept = {};   // files whose change couldn't be written to the outbox (storage full)
const waiting = () => PATHS.filter(p => OUTBOX.get(p) || unkept[p]);
export const pendingCount = () => STORE.mode === 'github' ? PATHS.reduce((n, p) => Math.max(n, ((OUTBOX.get(p) || {}).msgs || (unkept[p] ? [1] : [])).length), 0) : 0;

function saveLocal(paths){
  const old = paths.map(p => localStorage.getItem(LKEY(p)));
  try {
    paths.forEach((p, i) => {
      // Changed in another tab since this one read it: keep both.
      if(old[i] != null && DB[p] && DB[p].base != null && old[i] !== DB[p].base)
        adopt(p, mergeThreeWay(parse(DB[p].base), DATA_VARS[p].get(), JSON.parse(old[i])).value);
      const text = textOf(DATA_VARS[p].get());
      localStorage.setItem(LKEY(p), text);
      DB[p] = {value: DATA_VARS[p].get(), sha: null, base: text};
    });
  } catch(e){
    paths.forEach((p, i) => { try { old[i] == null ? localStorage.removeItem(LKEY(p)) : localStorage.setItem(LKEY(p), old[i]); DB[p] = {...DB[p], base: old[i]}; } catch(_){} });
    backToSaved(paths);
    throw new SaveError("This browser's storage is full, so that wasn't saved. Export a backup in Settings, then free up space.");
  }
  return 'saved';
}

let running = null, retry = null, tries = 0;
// Send what is waiting. Resolves 'saved' once nothing is, or 'waiting' when it
// has to be tried again later; it never throws.
export function flush(){
  if(STORE.mode !== 'github') return Promise.resolve('saved');
  if(running) return running.then(() => waiting().length && !retry ? flush() : (waiting().length ? 'waiting' : 'saved'));
  clearTimeout(retry); retry = null;
  running = send().finally(() => { running = null; });
  return running;
}
export const saving = () => !!running;

async function send(){
  for(let paths; (paths = waiting()).length;){
    mark('saving');
    try {
      paths.length === 1 ? await sendOne(paths[0]) : await sendMany(paths);
      tries = 0;
    } catch(e){ hold(e); return 'waiting'; }
  }
  if(trouble === 'token') notice(null);
  trouble = '';
  mark('saved');
  return 'saved';
}
const outText = p => (OUTBOX.get(p) || {}).text || textOf(DATA_VARS[p].get());
const outMsg = paths => {
  const msgs = [...new Set(paths.flatMap(p => (OUTBOX.get(p) || {}).msgs || [unkept[p]]).filter(Boolean))];
  return msgs.length > 3 ? `${msgs[0]} and ${msgs.length - 1} more changes\n\n${msgs.join('\n')}` : msgs.join('; ') || 'Update';
};

// `sent` went out and the file now reads `saved` (the same, or merged with a
// change from elsewhere). Anything edited here meanwhile stays waiting.
function landed(path, sent, saved, sha){
  if(saved !== sent) adopt(path, mergeThreeWay(JSON.parse(sent), DATA_VARS[path].get(), JSON.parse(saved)).value);
  DB[path] = {value: DATA_VARS[path].get(), sha, base: saved};
  delete unkept[path];
  const e = OUTBOX.get(path);
  if(e && e.text !== sent) OUTBOX.set(path, {...e, text: textOf(DATA_VARS[path].get()), base: saved, msgs: e.msgs.slice(-1)});
  else OUTBOX.del(path);
  if(saved !== sent) redraw();
}
function merged(path, sent, remote){
  if(remote == null || remote === sent) return sent;
  const m = mergeThreeWay(parse(DB[path] && DB[path].base), JSON.parse(sent), JSON.parse(remote));
  if(m.clashes.length) toast('Another device changed the same thing. Kept what you entered here.', 5000);
  const text = textOf(m.value);
  return same(m.value, JSON.parse(remote)) ? remote : text;
}

async function sendOne(path){
  const sent = outText(path), message = outMsg([path]);
  let text = sent, sha = (DB[path] || {}).sha || null;
  for(let i = 0; i < 5; i++){
    try { return landed(path, sent, text, await ghPut(path, text, sha, message)); }
    catch(e){ if(e.status !== 409 && !(e.status === 422 && !sha)) throw e; }
    // It changed since this device last read it, or an earlier try did land.
    const now = await ghFile(path);
    text = merged(path, sent, now && now.text);
    if(now && now.text === text) return landed(path, sent, text, now.sha);
    sha = now ? now.sha : null;
  }
  throw new Error('GitHub kept changing');
}

// Several files as one commit: blobs, tree, commit, then move the branch.
async function sendMany(paths){
  const branch = await dataBranch(), message = outMsg(paths);
  const sent = Object.fromEntries(paths.map(p => [p, outText(p)]));
  for(let i = 0; i < 5; i++){
    if(i) await new Promise(r => setTimeout(r, 250 * i));
    const head = (await ghJson(`/git/ref/heads/${branch}`)).object.sha;
    const treeSha = (await ghJson(`/git/commits/${head}`)).tree.sha;
    const tree = await ghJson(`/git/trees/${treeSha}?recursive=1`);
    const shaAt = {};
    (tree.tree || []).forEach(e => { if(e.type === 'blob') shaAt[e.path] = e.sha; });
    const out = [];
    for(const p of paths){
      let at = shaAt[p] || null;
      if(!at && tree.truncated) at = ((await ghFile(p)) || {}).sha || null;
      let text = sent[p];
      if(at && at !== (DB[p] || {}).sha) text = merged(p, text, b64decode((await ghJson(`/git/blobs/${at}`)).content.replace(/\n/g, '')));
      out.push({p, text, sha: (await ghPost('/git/blobs', {content: b64encode(text), encoding: 'base64'})).sha, at});
    }
    // An earlier try landed after all: nothing left to write.
    if(out.every(f => f.sha === f.at)){ out.forEach(f => landed(f.p, sent[f.p], f.text, f.sha)); return; }
    const newTree = await ghPost('/git/trees', {base_tree: treeSha, tree: out.map(f => ({path: f.p, mode: '100644', type: 'blob', sha: f.sha}))});
    const commit = await ghPost('/git/commits', {message, tree: newTree.sha, parents: [head]});
    try { await ghPost(`/git/refs/heads/${branch}`, {sha: commit.sha, force: false}, 'PATCH'); }
    catch(e){ if(e.status === 422 || e.status === 409) continue; throw e; }   // the branch moved: read it again
    out.forEach(f => landed(f.p, sent[f.p], f.text, f.sha));
    return;
  }
  throw new Error('GitHub kept changing');
}

// A send failed. Say why once, keep the change, and try again by itself.
let trouble = '';
const WAITS = [1500, 5000, 15000, 30000, 60000];
function hold(e){
  console.warn('Waiting to sync:', e && e.message);
  const kind = e.status === 401 ? 'token' : e.status === 404 || e.status === 403 ? 'refused' : 'offline';
  if(kind === 'token') tokenExpired();
  else if(kind !== trouble && (kind === 'refused' || tries >= 1 || navigator.onLine === false))
    toast(kind === 'refused' ? `GitHub refused the save (${e.status}). Your change is kept on this device. Check the token in Settings.`
      : "Can't reach GitHub. Your change is kept on this device and will sync by itself.", 6000);
  if(kind !== 'offline' || tries >= 1) trouble = kind;
  mark('waiting');
  clearTimeout(retry);
  retry = setTimeout(() => { retry = null; flush(); }, kind === 'token' ? 60000 : WAITS[Math.min(tries++, WAITS.length - 1)]);
}
export function tokenExpired(){
  trouble = 'token';
  notice('Your GitHub token expired. Changes are kept on this device.', 'Replace token', 'showToken');
}
export function syncNow(){
  if(STORE.mode !== 'github') return Promise.resolve('saved');
  clearTimeout(retry); retry = null; tries = 0;
  return flush();
}

// The mark in the top bar (phone) or side menu (computer): always the same size.
const MARKS = {saved: 'Saved', saving: 'Saving', waiting: 'Waiting to sync'};
export function mark(state = waiting().length ? (running ? 'saving' : 'waiting') : 'saved'){
  document.querySelectorAll('.sync-mark').forEach(m => {
    m.hidden = STORE.mode !== 'github';
    m.dataset.state = state;
    m.textContent = MARKS[state];
    m.setAttribute('aria-label', state === 'waiting' ? 'Waiting to sync. Try now' : MARKS[state]);
  });
}

// --------- Picking up changes made elsewhere ---------
// Reads the three files and folds in whatever changed, leaving anything edited
// here alone. Runs on opening and on coming back to the app.
let lastFresh = 0;
// The file now reads `text` in the repo. Anything edited here goes on top of it.
function takeSaved(p, text, sha){
  adopt(p, mergeThreeWay(parse(DB[p].base), DATA_VARS[p].get(), JSON.parse(text)).value);
  DB[p] = {value: DATA_VARS[p].get(), sha, base: text};
  const o = OUTBOX.get(p);
  if(o) OUTBOX.set(p, {...o, text: textOf(DATA_VARS[p].get()), base: text});
}
export async function freshen({quiet = false} = {}){
  if(STORE.mode !== 'github') return false;
  lastFresh = Date.now();
  try {
    if(running) await running;
    const before = PATHS.map(p => (DB[p] || {}).sha);
    const files = await Promise.all(PATHS.map(p => ghFile(p)));
    if(running) await running;
    let changed = false;
    PATHS.forEach((p, i) => {
      const f = files[i], e = DB[p];
      if(!f || !e || e.sha !== before[i] || f.sha === e.sha) return;
      takeSaved(p, f.text, f.sha);
      changed = true;
    });
    if(changed){ migrateData(); redraw(); }
    return changed;
  } catch(e){
    console.warn('Could not check GitHub for newer data', e);
    if(e.status === 401) tokenExpired();
    else if(!quiet) toast("Can't reach GitHub, so this is the copy kept on this device.", 4000);
    return false;
  }
}
function comeBack(){
  if(document.visibilityState !== 'visible' || STORE.mode !== 'github' || !DB['db/config.json']) return;
  if(waiting().length) syncNow();
  if(Date.now() - lastFresh > 30000) freshen({quiet: true});
}
document.addEventListener('visibilitychange', comeBack);
window.addEventListener('focus', comeBack);
window.addEventListener('online', () => { if(waiting().length) syncNow(); });

// A change nobody made by hand (the deal list). It's worked out from the saved
// copy and never goes through the outbox, where it would win over an edit made
// on another device: if the file has moved on, the newer copy is read and
// change() runs again on that. change(saved) gives the new value, or null when
// there's nothing to do. False when it has to wait for another time.
export async function updateSaved(path, change, message){
  if(STORE.mode !== 'github'){
    const next = change(DATA_VARS[path].get());
    if(next){ adopt(path, next); await saveBatch([path], message); }
    return true;
  }
  for(let i = 0; i < 3; i++){
    if(running) await running;
    const e = DB[path];
    if(waiting().length || !e || e.base == null) return false;
    const next = change(parse(e.base));
    if(!next) return true;
    // Data in an older shape is brought up to date and saved first.
    if((parse(DB['db/config.json'].base) || {}).dataVersion !== config.dataVersion){
      if(await saveBatch(PATHS, 'Bring the data up to date') !== 'saved') return false;
      continue;
    }
    let stale = false;
    const text = textOf(next);
    running = ghPut(path, text, e.sha, message).then(sha => { takeSaved(path, text, sha); return 'saved'; }, err => {
      if(err.status !== 409) console.warn('Could not save the deal list', err);
      stale = err.status === 409;
      return 'waiting';
    }).finally(() => { running = null; });
    mark('saving');
    const done = await running;
    mark();
    if(done === 'saved') return true;
    if(!stale) return false;
    await freshen({quiet: true});
  }
  return false;
}

// Draw the open screen again, once nobody is typing in it or in a dialog.
let drawLater = null;
export function redraw(){
  clearTimeout(drawLater);
  const f = document.activeElement;
  if(modalOpen() || (f && /^(INPUT|SELECT|TEXTAREA)$/.test(f.tagName) && f.closest('.section'))){ drawLater = setTimeout(redraw, 400); return; }
  rerenderCurrent();
}
export function rerenderCurrent(){
  // What was open is gone (its opening was undone): back to the list, not an empty page.
  if(currentTab() === 'detail' && !beside() && !viewThere()) return show(lastTab);
  const fn = RENDERERS[currentTab()];
  if(fn) steady(fn);
  if(beside() && !typingIn($('#pane'))) renderView();
  markRow();
}

// Start a save without waiting for it, so the screen moves on at once.
export function background(p){ p.catch(reportSaveError); return p; }
export function reportSaveError(e){
  console.warn('Save problem:', e && e.message);
  toast((e && e.userMessage) || ('That didn\'t work: ' + ((e && e.message) || e)), 6000);
}
window.addEventListener('unhandledrejection', (ev) => {
  if(ev.reason instanceof SaveError){ ev.preventDefault(); reportSaveError(ev.reason); }
});

// Do something that can be taken back: change() edits the data, the toast
// carries Undo, and Undo takes back only what change() did, so an edit made in
// between stays.
export function undoable(paths, message, label, change, after, ms = 8000){
  const copy = () => Object.fromEntries(paths.map(p => [p, JSON.parse(JSON.stringify(DATA_VARS[p].get()))]));
  const before = copy();
  const out = change();
  const done = copy();
  background(saveBatch(paths, message));
  toast(label, ms, 'Undo', () => {
    paths.forEach(p => adopt(p, mergeThreeWay(done[p], DATA_VARS[p].get(), before[p]).value));
    background(saveBatch(paths, 'Undo: ' + message));
    if(after) after();
    rerenderCurrent();
    toast('Undone');
  });
  return out;
}

/* --------- Connecting (optional, bring your own token) ---------
   He pastes a fine-grained token for his own private data repo. It lives only
   in this browser and talks straight to api.github.com. */
async function checkToken(repo, token){
  const r = await fetch(`${API}/repos/${repo}`, {headers: ghHeaders(token)});
  if(r.status === 401) throw new Error('GitHub says that token is wrong or expired.');
  if(r.status === 404) throw new Error(`That token can't see ${repo}. Check the repo name and that the token includes it.`);
  if(!r.ok) throw new Error(`GitHub answered ${r.status}. Try again in a minute.`);
  const u = await fetch(`${API}/user`, {headers: ghHeaders(token)});
  return u.ok ? (await u.json()).login || '' : '';
}
// A new token for the repo that's already connected. Nothing on screen changes.
export async function replaceToken(token, ends){
  token = (token || '').trim();
  if(!token) throw new Error('Paste the new token first.');
  LS.login = await checkToken(LS.repo, token) || LS.login;
  LS.token = token; LS.tokenEnds = ends || '';
  trouble = ''; notice(null);
  const r = await syncNow();
  freshen({quiet: true});
  return r;
}

const LEFT = 'bb_left';   // what the data was when this device was disconnected
export async function connectGitHub(repo, token, ends){
  repo = (repo || '').trim().replace(/^https?:\/\/github\.com\//, '').replace(/\.git$/, '').replace(/\/$/, '');
  token = (token || '').trim();
  if(!/^[\w.-]+\/[\w.-]+$/.test(repo)) throw new Error('The repo should look like your-username/bank-bonus-data.');
  if(!token) throw new Error('Paste your GitHub token.');
  const login = await checkToken(repo, token);
  const mine = Object.fromEntries(PATHS.map(p => [p, JSON.parse(JSON.stringify(DATA_VARS[p].get()))]));
  const prev = {mode: STORE.mode, repo: LS.repo};
  LS.repo = repo; LS.token = token; LS.login = login; LS.method = 'token'; LS.tokenEnds = ends || '';
  STORE.mode = 'github';
  try {
    if(await ghFile('db/config.json') === null){
      // A new repo: send what this browser has. config.json goes last, since its
      // presence marks the repo as filled; a send cut short is redone next time.
      for(const p of ['db/accounts.json', 'db/offers.json', 'db/config.json'])
        await ghPut(p, textOf(mine[p]), ((await ghFile(p)) || {}).sha, 'First copy from this device');
      await init();
      toast('Connected. Your data is now in your repo.');
      return true;
    }
  } catch(e){
    STORE.mode = prev.mode; LS.repo = prev.repo;
    if(prev.mode !== 'github') ['bb_repo', 'bb_token', 'bb_login', 'bb_method', 'bb_token_ends'].forEach(k => localStorage.removeItem(k));
    throw e;
  }
  await init();
  toast('Connected. This is the data in your repo.');
  await addWorkFromDevice(repo, mine);
  return true;
}
// Entries made on this device while it was disconnected: offer to add them.
async function addWorkFromDevice(repo, mine){
  let left = null;
  try { left = JSON.parse(localStorage.getItem(LEFT) || 'null'); } catch(_){}
  const next = {};
  let n = 0;
  if(left && left.repo === repo){
    PATHS.forEach(p => {
      const now = DATA_VARS[p].get(), v = mergeThreeWay(left.base[p], mine[p], now).value;
      if(same(v, now)) return;
      next[p] = v;
      const was = new Map((Array.isArray(now) ? now : []).map(x => [x.id, x]));
      n += Array.isArray(v) ? v.filter(x => !same(x, was.get(x.id))).length + now.filter(x => !v.some(y => y.id === x.id)).length : 1;
    });
  } else {
    const have = new Set(accounts.map(a => a.id)), extra = mine['db/accounts.json'].filter(a => !have.has(a.id));
    if(extra.length){ n = extra.length; next['db/accounts.json'] = [...accounts, ...extra]; }
  }
  if(n && await confirmModal(`This device has ${n} ${n === 1 ? 'change' : 'changes'} your repo doesn't: made while it wasn't connected. Add ${n === 1 ? 'it' : 'them'}?`, 'Add', 'Leave out')){
    const paths = Object.keys(next);
    paths.forEach(p => adopt(p, next[p]));
    await saveBatch(paths, 'Add changes made while disconnected');
    rerenderCurrent();
    toast(n === 1 ? 'Change added' : n + ' changes added');
  }
  localStorage.removeItem(LEFT);
}

// Stop syncing on this device. It keeps working on its own copy of the data,
// and connecting again offers to add whatever changed in between. The repo is
// left as it is; changes still waiting stay on this device and are sent then.
export async function disconnectGitHub(){
  const n = pendingCount();
  if(!await confirmModal(`Stop syncing on this device? Your repo keeps everything, and this device keeps its own copy.${n ? ' Changes still waiting are sent when you connect again.' : ''}`, 'Disconnect')) return;
  const base = Object.fromEntries(PATHS.map(p => [p, JSON.parse(JSON.stringify(DATA_VARS[p].get()))]));
  try {
    PATHS.forEach(p => localStorage.setItem(LKEY(p), textOf(base[p])));
    localStorage.setItem(LEFT, JSON.stringify({repo: LS.repo, base}));
  } catch(e){ toast("This device is out of storage, so it can't keep its own copy. Still connected.", 6000); return; }
  localStorage.setItem('bb_seeded', '1');
  ['bb_token', 'bb_login', 'bb_method', 'bb_token_ends'].forEach(k => localStorage.removeItem(k));
  CACHE.clear();
  STORE.mode = 'local';
  notice(null);
  await init();
  toast('Disconnected. This device now keeps its own copy.');
}
