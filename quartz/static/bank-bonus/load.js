// Bank Bonus Tracker: load.js, one part of the app (app.js starts it).
import { CACHE, DB, LKEY, LS, STORE, accounts, config, offers, setAccounts, setConfig, setOffers } from './store.js';
import { $, $$, fmtDate, notice, shiftISO, toast, todayISO } from './ui.js';
import { freshen, loadJson, mark, replayOutbox, saveAllNext, saveJson, tokenExpired } from './sync.js';
import { termsKey } from './rules.js';
import { refreshAppBadge, render_today } from './today.js';
import { render_active, render_planned } from './accounts.js';
import { render_offers } from './offers.js';
import { render_calendar } from './calendar.js';
import { render_reports, render_settings } from './settings.js';
import { render_detail } from './detail.js';

// --------- Tab navigation ---------
export let lastTab = 'today';

export function updateAppbarUser(){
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
export const RENDERERS = {
  today: render_today,
  active: render_active,
  planned: render_planned,
  offers: render_offers,
  calendar: render_calendar,
  reports: render_reports,
  settings: render_settings,
  detail: render_detail,
};

export function show(tab){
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

// A fresh, personal-data-free starting config.
export function defaultConfig(){
  return {owner:'Me', people:['Me'], paycheck:{amount:2000, firstDate:'2025-01-03', intervalDays:14, ddClearDays:21},
    taxRate:0.1675, notify:[], timezone:'America/New_York', dataVersion: DATA_VERSION};
}

// First run on this device (local mode): pre-fill the browser store with a
// generic config and the starter catalog of offers, so the app opens with
// banks to work from instead of an empty screen. Runs once, ever.
export function seedLocalIfNeeded(){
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
export const DATA_VERSION = 3;
// Data written by a newer version of the app than this one: it is shown but
// never saved over, because this version doesn't know what's in it.
export function tooNew(){ return !!(config && config.dataVersion > DATA_VERSION); }
// Brings the data up to date in memory; true if anything changed. It looks at
// the data itself, not only at the version number, and runs every time data is
// loaded or replaced, so a file still in an old shape is always caught.
export function migrateData(){
  if(!config || tooNew()) return false;
  let changed = false;
  (offers || []).forEach(o => {
    ((o && o.fee && o.fee.avoid) || []).forEach(w => {
      if(!w || w.kind) return;
      if(w.type === 'deposit'){ w.kind = 'total'; changed = true; }
      if(w.type === 'balance'){ w.kind = 'daily'; changed = true; }
    });
  });
  if(config.plan && config.plan.skipped){
    const ig = {...(config.ignored || {})};
    config.plan.skipped.forEach(k => {
      const o = (offers || []).find(x => x && x.id === String(k).split('|')[0]);
      if(o && !ig[k]) ig[k] = {on: todayISO(), terms: termsKey(o)};
    });
    if(Object.keys(ig).length) config.ignored = ig;
    delete config.plan.skipped;
    changed = true;
  }
  if(config.dataVersion !== DATA_VERSION){ config.dataVersion = DATA_VERSION; changed = true; }
  if(changed) saveAllNext();
  return changed;
}

// What's wrong with a set of data, in plain words; empty when it can be used.
// The same basics tools/check_data.py checks in the data repo. Used before a
// backup or an earlier version replaces anything.
export function dataProblems(d){
  const out = [], obj = x => !!x && typeof x === 'object' && !Array.isArray(x);
  if(!obj(d) || !obj(d.config) || !Array.isArray(d.accounts) || !Array.isArray(d.offers)) return ["It isn't a Bank Bonus Tracker backup."];
  if((d.config.dataVersion || 1) > DATA_VERSION || (d.version || 1) > DATA_VERSION) return ['It was made by a newer version of the app. Reload the app first.'];
  const ids = new Set(), dup = new Set();
  const each = (list, what) => list.forEach((x, i) => {
    if(!obj(x) || !x.id || !String(x.institution || '').trim()){ out.push(`${what} ${i + 1} has no bank name or id.`); return; }
    if(ids.has(x.id)) dup.add(x.institution);
    ids.add(x.id);
    if(!x.status) out.push(`${x.institution} has no status.`);
  });
  each(d.accounts, 'Account'); each(d.offers, 'Offer');
  dup.forEach(n => out.push(`${n} is in there twice.`));
  d.accounts.forEach(a => {
    if(!obj(a) || !a.institution) return;
    if(!obj(a.dates)) out.push(`${a.institution} has no dates.`);
    else { const p = dateProblem(a.dates); if(p) out.push(`${a.institution}: ${p}`); }
  });
  return out;
}
// Dates that can't be right for one account ('' when they're fine).
export function dateProblem(d){
  const bad = Object.values(d || {}).find(v => v && !/^\d{4}-\d{2}-\d{2}$/.test(v));
  if(bad) return `${bad} isn't a date.`;
  if(d.opened && d.closed && d.closed < d.opened) return "The closing date can't be before the opening date.";
  if(d.opened && d.bonusPaidOut && d.bonusPaidOut < d.opened) return "The bonus can't be paid before the account opened.";
  return '';
}

export let loadFailMsg = '';
const FILES = [['db/config.json', setConfig, () => defaultConfig()], ['db/accounts.json', setAccounts, () => []], ['db/offers.json', setOffers, () => []]];
export async function loadAll(){
  loadFailMsg = '';
  try {
    // Synced: open at once from the copy this browser kept last time, then
    // check GitHub behind it.
    const kept = STORE.mode === 'github' && loadFromCache();
    if(!kept){
      // The three files load side by side rather than one after another.
      const [c, a, o] = await Promise.all(FILES.map(([path, , fb]) => loadJson(path, fb())));
      // Connecting always writes config.json, so a synced repo without it is the
      // wrong repo or lost its data: stop here rather than open an empty app whose
      // next save would write a blank config into it.
      if(STORE.mode === 'github' && !DB['db/config.json'].sha){
        loadFailMsg = `No data found in ${LS.repo}: db/config.json is missing. Check the repo name below.`;
        return false;
      }
      setConfig(c); setAccounts(a); setOffers(o);
    }
    migrateData();
    replayOutbox();
    migrateData();
    if(kept) freshening = freshen();
    return true;
  } catch(e) {
    if(e.status === 401){ tokenExpired(); loadFailMsg = 'Your GitHub token expired. Paste a new one to open your data. Nothing is lost.'; }
    else toast('Error loading data: ' + e.message);
    console.error(e);
    return false;
  }
}
export let freshening = null;   // the check behind the kept copy, for tests

// Fill memory from this browser's kept copy of all three files; false if any is missing.
function loadFromCache(){
  const kept = FILES.map(([path]) => CACHE.get(path));
  if(kept.some(k => !k)) return false;
  try {
    const values = kept.map(k => JSON.parse(k.text));
    FILES.forEach(([path, set], i) => { set(values[i]); DB[path] = {value: values[i], sha: kept[i].sha, base: kept[i].text}; });
  } catch(_){ return false; }
  return true;
}

// Standing messages about the data itself: too new to save, or a token about
// to run out (he types its end date when he adds it).
export function dataNotices(){
  if(tooNew()) notice('A newer version of the app saved this data. Reload to make changes.', 'Reload', 'reloadApp');
  else if(STORE.mode === 'github' && LS.tokenEnds && LS.tokenEnds <= shiftISO(todayISO(), 14))
    notice(LS.tokenEnds < todayISO() ? 'Your GitHub token has probably run out.' : `Your GitHub token runs out ${fmtDate(LS.tokenEnds)}.`, 'Replace token', 'showToken');
}

export async function saveAccounts(msg='Update accounts'){
  await saveJson('db/accounts.json', accounts, msg);
  afterAccountsSaved();
}

export function afterAccountsSaved(){
  refreshAppBadge();
}

export async function saveOffers(msg='Update offers'){
  await saveJson('db/offers.json', offers, msg);
}

export async function saveConfig(msg='Update config'){
  await saveJson('db/config.json', config, msg);
}

// --------- Main init ---------
export let loadError = '';

export async function init(){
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
    mark();
    dataNotices();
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
