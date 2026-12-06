// Bank Bonus Tracker: sync.js, one part of the app (app.js starts it).
import { API, CACHE, DB, LKEY, LS, STORE, accounts, config, offers, setAccounts, setConfig, setOffers } from './store.js';
import { $, b64decode, b64encode, closeModals, confirmModal, currentTab, steady, toast } from './ui.js';
import { RENDERERS, init, lastTab, show } from './load.js';

// --------- GitHub API ---------
export function ghHeaders(){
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
export async function connectGitHub(repo, token){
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
export async function disconnectGitHub(){
  if(!await confirmModal('Disconnect GitHub sync on this device? Your synced data stays safe in your repo; this browser switches back to its own local copy.','Disconnect',true)) return;
  localStorage.removeItem('bb_token'); localStorage.removeItem('bb_login'); localStorage.removeItem('bb_method');
  CACHE.clear();
  STORE.mode = 'local';
  toast('Disconnected — back to local-only');
  init();
}

// Headers for an arbitrary token (used while validating, before we store it).
export function ghHead(token){
  return { 'Authorization': 'Bearer ' + token, 'Accept': 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28' };
}

export async function ghContents(path){
  // no-cache: ask GitHub whether the file changed (cheap when it hasn't) rather
  // than reuse the browser's copy, which can be a minute old.
  const r = await fetch(`${API}/repos/${LS.repo}/contents/${path}`, {headers: ghHeaders(), cache: 'no-cache'});
  if(r.status === 404) return null;
  if(!r.ok) throw new Error(`GitHub ${r.status}`);
  return r.json();
}

export async function ghPut(path, contentB64, sha, message){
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

export async function loadJson(path, fallback){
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
export const DATA_VARS = {
  'db/config.json':   { get: () => config,   set: setConfig },
  'db/accounts.json': { get: () => accounts, set: setAccounts },
  'db/offers.json':   { get: () => offers,   set: setOffers },
};
export const saveQueues = {};
export const saveGen = {};   // bumped whenever a file's in-memory copy is replaced after a failure

export class SaveError extends Error {
  constructor(msg){ super(msg); this.name = 'SaveError'; this.userMessage = msg; }
}

// How many saves this device has started; the background check on opening
// compares it to know whether to leave the in-memory data alone.
let saves = 0;
export const saveCount = () => saves;

export function saveJson(path, value, message){
  saves++;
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

export function currentValue(path, fallback){
  const v = DATA_VARS[path];
  return v ? v.get() : fallback;
}

export function setValue(path, value){
  const v = DATA_VARS[path];
  if(v) v.set(value);
}

// Re-draw after data was replaced. The account detail form holds its own copy
// of the fields, so leave it rather than let a later Save write stale values.
export function rerenderCurrent(){
  const tab = currentTab();
  if(tab === 'detail'){ show(lastTab); return; }
  const fn = RENDERERS[tab];
  if(fn) steady(fn);
}

// Replace the in-memory copy of `path` with saved data (text) after a failure.
export function replaceWithSaved(path, text, sha){
  const value = JSON.parse(text);
  setValue(path, value);
  DB[path] = {value, sha, base: text};
  saveGen[path] = (saveGen[path] || 0) + 1;
  closeModals();
  rerenderCurrent();
}

export async function saveJsonNow(path, fallbackValue, message){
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

export async function resolveConflict(path, entry, local, localText, message){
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
export function saveBatch(paths, message){
  saves++;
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

export let branchCache = {repo: null, name: null};   // the data repo's default branch, per repo
export async function dataBranch(){
  if(branchCache.repo !== LS.repo)
    branchCache = {repo: LS.repo, name: (await ghJson('')).default_branch || 'main'};
  return branchCache.name;
}
// Did `sha` land on the branch? True if it is the head or behind it.
export async function commitLanded(sha, branch){
  let now = null;
  try { now = (await ghJson(`/git/ref/heads/${branch}`)).object.sha; } catch(_) { return false; }
  if(now === sha) return true;
  try {
    const cmp = await ghJson(`/compare/${sha}...${now}`);
    return cmp.status === 'ahead' || cmp.status === 'identical';
  } catch(_) { return false; }
}
export async function ghJson(path, opts = {}){
  const r = await fetch(`${API}/repos/${LS.repo}${path}`, {cache: 'no-store', ...opts,
    headers: {...ghHeaders(), ...(opts.body ? {'Content-Type': 'application/json'} : {})}});
  if(!r.ok){ const err = new Error(`GitHub ${r.status}`); err.status = r.status; throw err; }
  return r.json();
}
export const ghPost = (path, body, method = 'POST') => ghJson(path, {method, body: JSON.stringify(body)});

// Put every file in the batch back to its last saved copy after a failure. A
// file with no saved copy on this device can't be put back from memory, so
// reload everything from storage instead.
export function revertBatch(paths, latest = {}){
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

export async function saveBatchNow(paths, message){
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
export function mergeThreeWay(base, local, remote){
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
// Start a save without waiting for it, so the screen moves on at once (his ask,
// Dec 6: the app has to feel snappy). Saves to a file still run one at a time,
// in order; a failure puts the screen back to what is saved and says so.
export function background(p){ p.catch(reportSaveError); return p; }

export function reportSaveError(e){
  console.warn('Save problem:', e && e.message);
  toast((e && e.userMessage) || ('Something went wrong: ' + ((e && e.message) || e)), 5000);
}
window.addEventListener('unhandledrejection', (ev) => {
  if(ev.reason instanceof SaveError){ ev.preventDefault(); reportSaveError(ev.reason); }
});
