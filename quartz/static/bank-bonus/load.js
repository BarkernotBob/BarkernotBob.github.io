// Bank Bonus Tracker: load.js, one part of the app (app.js starts it).
import { DB, LKEY, LS, STORE, accounts, config, offers, setAccounts, setConfig, setOffers } from './store.js';
import { $, $$, toast, todayISO } from './ui.js';
import { loadJson, saveJson } from './sync.js';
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
export function migrateData(){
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

export let loadFailMsg = '';
export async function loadAll(){
  loadFailMsg = '';
  try {
    setConfig(await loadJson('db/config.json', defaultConfig()));
    // Connecting always writes config.json, so a synced repo without it is the
    // wrong repo or lost its data: stop here rather than open an empty app whose
    // next save would write a blank config into it.
    if(STORE.mode === 'github' && !DB['db/config.json'].sha){
      loadFailMsg = `No data found in ${LS.repo}: db/config.json is missing. Check the repo name below.`;
      return false;
    }
    setAccounts(await loadJson('db/accounts.json', []));
    setOffers(await loadJson('db/offers.json', []));
    migrateData();
    return true;
  } catch(e) {
    toast('Error loading data: ' + e.message);
    console.error(e);
    return false;
  }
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
