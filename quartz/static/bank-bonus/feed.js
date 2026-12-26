// Bank Bonus Tracker: feed.js, one part of the app (app.js starts it).
import { esc } from '/static/shared/text.js';
import { STORE, accounts, config } from './store.js';
import { fmtDate, itemHTML, money } from './ui.js';
import { ghFile, redraw, undoable } from './sync.js';
import { fillReopenAfter } from './rules.js';
import { settleRow } from './today.js';
import { freshening } from './load.js';

/* ---- What the bank feed saw ----
   Every morning a job on the home Mac (tools/bank_feed.py in the data repo)
   reads the bank transactions and writes what it noticed to
   feed/suggestions.json. It never changes an account: each one waits on Today for
   a yes or a no, and the app works the same without the file. Only read when
   config.bankFeed is on, so nobody else's app asks for a file that isn't there.
   config.fed remembers the answers. */
export let spotted = [];
export function setSpotted(v){ spotted = Array.isArray(v) ? v.filter(x => x && typeof x.id === 'string' && SPOTS[x.kind]) : []; }

const isISO = v => /^\d{4}-\d{2}-\d{2}$/.test(v || '');
const deposits = x => (Array.isArray(x.deposits) ? x.deposits : []).filter(d => d && isISO(d.date) && d.amount > 0);
// Paydays it saw that the account doesn't show as landed yet.
const newDeposits = (x, a) => deposits(x).filter(d => !(a.ddPlan || []).some(p => p.payrollDate === d.date && p.received));
const amounts = ds => [...new Set(ds.map(d => d.amount))];

// Each kind: whether it still says something new, how it reads, and what Yes does.
const SPOTS = {
  deposits: {
    fresh: (x, a) => newDeposits(x, a).length > 0,
    text: (x, a) => { const ds = newDeposits(x, a), one = amounts(ds).length === 1 ? money(ds[0].amount) : '';
      return ds.length === 1 ? `Did ${one} of your ${fmtDate(ds[0].date)} paycheck land here?`
        : `Did ${ds.length} paychecks since ${fmtDate(ds[0].date)} put ${one ? one + ' each' : 'money'} in here?`; },
    done: 'Deposits added',
    apply: (x, a) => {
      if(!a.ddPlan) a.ddPlan = [];
      newDeposits(x, a).forEach(d => {
        const had = a.ddPlan.find(p => p.payrollDate === d.date);
        if(had) had.received = d.date; else a.ddPlan.push({payrollDate: d.date, amount: d.amount, received: d.date});
        if(!a.dates.firstDD || d.date < a.dates.firstDD) a.dates.firstDD = d.date;
      });
      a.ddPlan.sort((p, q) => p.payrollDate.localeCompare(q.payrollDate));
    },
  },
  bonus: {
    fresh: (x, a) => isISO(x.date) && !a.dates.bonusPaidOut,
    text: x => `Paid you ${money(x.amount)} on ${fmtDate(x.date)}. Is that the bonus?`,
    done: 'Bonus recorded',
    apply: (x, a) => { a.dates.bonusPaidOut = x.date; if(!a.bonus) a.bonus = x.amount; fillReopenAfter(a); },
  },
  closed: {
    fresh: (x, a) => isISO(x.date) && a.status === 'open',
    text: x => `Sent you ${money(x.amount)} on ${fmtDate(x.date)}. Did you close it?`,
    done: 'Closed',
    apply: (x, a) => { a.status = 'closed'; a.closeSoon = undefined; a.dates.closed = x.date; fillReopenAfter(a); },
  },
  // Part of a paycheck went somewhere the app doesn't know.
  unknown: {
    fresh: x => isISO(x.date) && x.amount > 0,
    text: x => `${money(x.amount)} on ${fmtDate(x.date)} went to an account that isn't here.`,
  },
};

const accountOf = x => accounts.find(a => a.id === x.account && a.dates);
export function openSpots(){
  const done = config.fed || {};
  return spotted.filter(x => !done[x.id]).map(x => ({x, a: accountOf(x), kind: SPOTS[x.kind]}))
    .filter(({x, a, kind}) => (x.kind === 'unknown' || a) && kind.fresh(x, a))
    .map(({x, a, kind}) => ({id: x.id, a, text: kind.text(x, a)}));
}

// The feed is already asking about this deposit, so Today doesn't ask twice.
export const askedDeposit = (a, day) => openSpots().some(s => s.a === a && spotted.some(x => x.id === s.id && x.kind === 'deposits' && newDeposits(x, a).some(d => d.date === day)));

export function spotRows(){
  const yes = id => `<button data-action="spotYes" data-a1="${esc(id)}">Yes</button>`, no = (id, t) => `<button class="sec" data-action="spotNo" data-a1="${esc(id)}">${t}</button>`;
  return openSpots().map(({id, a, text}) => itemHTML({key: 'spot:' + id, sel: a ? 'a:' + a.id : '', action: a ? 'editAccount' : 'addAccount', a1: a ? a.id : '',
    title: a ? a.institution : 'Your paycheck', person: a ? a.person : '', subs: [text],
    end: a ? yes(id) + no(id, 'No') : '<button data-action="addAccount">Add</button>' + no(id, 'Skip')}));
}

const answer = (id, v) => { config.fed = {...(config.fed || {}), [id]: v}; };
export function spotYes(el, id){
  const x = spotted.find(y => y.id === id), a = x && accountOf(x), kind = x && SPOTS[x.kind];
  if(!a || !kind.apply) return;
  settleRow(el, 'Yes');
  undoable(['db/accounts.json', 'db/config.json'], 'From the bank feed: ' + a.institution, `${a.institution}: ${kind.done.toLowerCase()}`, () => { kind.apply(x, a); answer(id, 'yes'); });
}
export function spotNo(el, id){
  settleRow(el, el.textContent);
  undoable(['db/config.json'], 'Bank feed: not that', "Won't ask again", () => answer(id, 'no'));
}

// Read behind the screen; a missing or unreadable file only means no suggestions.
let lastLook = 0;
export async function loadSpotted(){
  if(STORE.mode !== 'github') return;
  lastLook = Date.now();
  if(freshening) await freshening;   // what he already answered on another device
  if(!config.bankFeed) return;
  try {
    const f = await ghFile('feed/suggestions.json');
    setSpotted(f ? JSON.parse(f.text).items : []);
    if(openSpots().length) redraw();
  } catch(e){ console.warn('No bank feed this time', e); }
}
// The app can stay open for days on a phone; look again on coming back.
document.addEventListener('visibilitychange', () => {
  if(document.visibilityState === 'visible' && lastLook && Date.now() - lastLook > 3600000) loadSpotted();
});
