// Bank Bonus Tracker: store.js, one part of the app (app.js starts it).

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

export const LS = {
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
  // The day he said the token runs out. GitHub won't tell a web page.
  get tokenEnds(){ return localStorage.getItem('bb_token_ends') || '' },
  set tokenEnds(v){ v ? localStorage.setItem('bb_token_ends', v) : localStorage.removeItem('bb_token_ends') },
};

/* Where data is read/written:
     'local'  — this browser only (default; no account, no network)
     'github' — synced to the user's own private repo via their own token
   The token (when present) persists in localStorage indefinitely — a user
   connects once per device and stays connected until they explicitly disconnect. */
export const STORE = {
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
export const LKEY = path => 'bb_local_' + path;   // localStorage key for a data file

export const API = 'https://api.github.com';
// The last copy of each file read from or written to GitHub, kept in this
// browser so the app opens at once from it while the fresh copy loads.
// Writing to DB keeps it current: every read and save records its sha there.
export const CKEY = path => 'bb_cache_' + LS.repo + '|' + path;
export const CACHE = {
  get(path){
    try { const c = JSON.parse(localStorage.getItem(CKEY(path)) || 'null'); return c && c.sha && typeof c.text === 'string' ? c : null; }
    catch(_){ return null; }
  },
  clear(){ Object.keys(localStorage).filter(k => k.startsWith('bb_cache_')).forEach(k => localStorage.removeItem(k)); },
};
// Changes made here that GitHub doesn't have yet, one entry per file, written
// before anything is sent and removed once it has landed. Closing the app, a
// dead signal or an expired token can't lose what's in here.
const OKEY = path => 'bb_outbox_' + LS.repo + '|' + path;
export const OUTBOX = {
  get(path){ try { return JSON.parse(localStorage.getItem(OKEY(path)) || 'null'); } catch(_){ return null; } },
  set(path, entry){ localStorage.setItem(OKEY(path), JSON.stringify(entry)); },
  del(path){ localStorage.removeItem(OKEY(path)); },
};
export const DB = new Proxy({}, {
  set(t, path, v){
    t[path] = v;
    if(STORE.mode === 'github' && v && v.sha && typeof v.base === 'string')
      try { localStorage.setItem(CKEY(path), JSON.stringify({sha: v.sha, text: v.base})); } catch(_){}
    return true;
  },
});


// The data every screen reads. Other modules replace it through these setters,
// because a module can read a name it imports but not assign to it.
export let config = {};
export let accounts = [];
export let offers = [];
export function setConfig(v){ config = v; }
export function setAccounts(v){ accounts = v; }
export function setOffers(v){ offers = v; }
