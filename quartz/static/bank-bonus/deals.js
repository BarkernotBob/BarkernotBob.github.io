// Bank Bonus Tracker: deals.js, one part of the app (app.js starts it).
// The open deal list (repo bank-bonus-deals): fetch it, and bring this copy's
// offers up to date with it. The list holds facts about offers. What a person
// did or typed is theirs, and nothing here writes over it.
import { STORE, config, offers } from './store.js';
import { $, fmtDate, shiftISO, todayISO } from './ui.js';
import { redraw, updateSaved } from './sync.js';
import { freshening, tooNew } from './load.js';

const DEALS_URL = '/bank-bonus-deals/deals.json';   // same site as the app
const DEALS_FORMAT = 1;
const DEAL_FACTS = ['institution', 'bonus', 'directDepositTotal', 'requiresMultipleDeposits', 'nbDeposits', 'daysToCompleteReq', 'minBalance',
  'minBalDays', 'keepOpenDays', 'additionalRequirements', 'avoidFees', 'bonusTiming', 'reopenRule', 'reopenFrom', 'reopenLimit', 'reopenChecked',
  'monthsTillReopen', 'churnable', 'states', 'expires', 'ended', 'newOfferChecked', 'notes'];
const DEAL_FEE = ['monthly', 'graceMonths', 'avoid', 'earlyCloseFee', 'earlyCloseDays'];
const DEAL_SOURCE = ['doc', 'bank', 'read', 'quotes'];
// Set along with a field a person can type, so it's theirs when that field is.
const GOES_WITH = {requiresMultipleDeposits: 'nbDeposits', churnable: 'reopenRule'};

const noTerm = v => v == null || v === '' || v === false || (Array.isArray(v) && !v.length);
const sameTerm = (a, b) => JSON.stringify(a) === JSON.stringify(b);

// One offer on file, with the list's facts. The same object back when nothing changed.
function mergeDeal(o, d){
  const typed = new Set(o.typedFields || []), out = {...o};
  const put = (into, from, keys, at = '') => {
    keys.forEach(k => {
      if(typed.has(at + k) || typed.has(GOES_WITH[k])) return;
      const was = into[k], now = from[k];
      if((noTerm(was) && noTerm(now)) || sameTerm(was, now)) return;
      if(now == null) delete into[k]; else into[k] = JSON.parse(JSON.stringify(now));
    });
    return into;
  };
  put(out, d, DEAL_FACTS);
  out.fee = put({...(o.fee || {})}, d.fee || {}, DEAL_FEE, 'fee.');
  if(!o.fee && !Object.keys(out.fee).length) delete out.fee;
  out.source = put({...(o.source || {})}, d.source || {}, DEAL_SOURCE, 'source.');
  if(!o.source && !Object.keys(out.source).length) delete out.source;
  // A person's own check counts for as long as nobody has read the terms since.
  const read = [d.checked, d.source && d.source.read].filter(Boolean).sort().pop() || '';
  const theirs = o.checked && o.checked >= read;
  if(!theirs && (d.checked || o.checked) && read) out.checked = read;
  if(!d.needsVerification) delete out.needsVerification;
  else if(!theirs) out.needsVerification = true;
  return sameTerm(out, o) ? o : out;
}

// This copy's offers brought up to date with the list, or null when they are
// already. Pure, so the morning run in bank-bonuses uses it too.
export function mergeDeals(mine, deals, today = todayISO()){
  const by = new Map(deals.map(d => [d.id, d])), have = new Set(mine.map(o => o.id));
  let changed = false;
  const out = mine.map(o => {
    const d = by.get(o.id);
    if(!d || o.status === 'deleted') return o;
    const next = mergeDeal(o, d);
    if(next !== o) changed = true;
    return next;
  });
  deals.forEach(d => {
    if(have.has(d.id) || d.ended || (d.expires && d.expires < today)) return;
    out.push(mergeDeal({id: d.id, institution: d.institution, person: d.business ? 'Business' : null, status: 'backlog'}, d));
    changed = true;
  });
  return changed ? out : null;
}

// Why a list can't be used, or '' when it can. `last` is how many deals the
// last good one had: a deal is never taken off the list, so a much shorter one
// is broken.
export function dealsProblem(list, last = 0){
  if(!list || typeof list !== 'object' || list.format !== DEALS_FORMAT) return 'not a list this version knows';
  if(!Array.isArray(list.deals) || !list.deals.length) return 'empty';
  if(!/^\d{4}-\d{2}-\d{2}$/.test(list.updated || '')) return 'no date';
  if(!list.deals.every(d => d && /^[\w-]{3,80}$/.test(d.id || '') && typeof d.institution === 'string' && d.institution)) return 'a deal has no id or bank';
  if(new Set(list.deals.map(d => d.id)).size !== list.deals.length) return 'a deal is in it twice';
  if(list.deals.length < last * 0.8) return 'much shorter than before';
  return '';
}

// ---- What this device last took from the list ----
const DKEY = 'bb_deals', NEW_DAYS = 7;
export function dealsSeen(){ try { return JSON.parse(localStorage.getItem(DKEY) || 'null'); } catch(_){ return null; } }
function noteDeals(list){
  const was = dealsSeen(), ids = list.deals.map(d => d.id), today = todayISO();
  const old = new Set((was && was.ids) || ids);
  const add = list.deals.filter(d => !old.has(d.id) && !d.ended).map(d => d.id);
  const still = was && was.freshOn && was.freshOn > shiftISO(today, -NEW_DAYS) ? was.fresh : [];
  const next = {updated: list.updated, count: ids.length, ids, fresh: [...new Set([...still, ...add])], freshOn: add.length ? today : still.length ? was.freshOn : ''};
  try { localStorage.setItem(DKEY, JSON.stringify(next)); } catch(_){}
}
export function isNewDeal(id){
  const s = dealsSeen();
  return !!(s && s.fresh && s.fresh.includes(id) && s.freshOn > shiftISO(todayISO(), -NEW_DAYS));
}

// ---- Pulling ----
let pulling = null, pulledAt = 0;
export let dealsFailed = false;
// Runs on opening the app and on coming back to it. False when it couldn't.
export function pullDeals(){
  if(!pulling) pulling = takeDeals().then(() => true, e => { console.warn('Deal list not taken:', e && e.message); return false; })
    .then(ok => { pulling = null; dealsFailed = !ok; if(ok) pulledAt = Date.now(); showDealLine(); return ok; });
  return pulling;
}
async function takeDeals(){
  const r = await fetch(DEALS_URL, {cache: 'no-cache', signal: AbortSignal.timeout(20000)});
  if(!r.ok) throw new Error('answered ' + r.status);
  const list = await r.json(), seen = dealsSeen();
  const bad = dealsProblem(list, (seen && seen.count) || 0);
  if(bad) throw new Error(bad);
  await freshening;
  noteDeals(list);
  // Not now (a change is waiting to sync, or GitHub can't be reached): next time.
  if(tooNew() || !await updateSaved('db/offers.json', mine => mergeDeals(mine, list.deals), 'Deals updated')) return;
  redraw();
}
document.addEventListener('visibilitychange', () => {
  if(document.visibilityState === 'visible' && config && config.dataVersion && Date.now() - pulledAt > 600000) pullDeals();
});
// From a button, so say what came of it.
export async function retryDeals(){ if(await pullDeals()) redraw(); }

// ---- The line at the top of Offers ----
// It has its own space from the start, so nothing moves when the list arrives.
export function dealLineHTML(){
  const s = dealsSeen();
  if(!s) return pulling || !dealsFailed ? 'Getting the deal list' : 'Couldn\'t get the deal list. <button class="link" data-action="retryDeals">Try again</button>';
  const n = (s.fresh || []).filter(id => isNewDeal(id) && offers.some(o => o.id === id && o.status === 'backlog')).length;
  return `Indiana and nationwide. Updated ${fmtDate(s.updated)}${n ? `. <b>${n} new</b>` : ''}`;
}
function showDealLine(){ const el = $('#deal-line'); if(el) el.innerHTML = dealLineHTML(); }
