// Bank Bonus Tracker: rules.js, one part of the app (app.js starts it).
import { esc } from '/static/shared/text.js';
import { accounts, config, offers } from './store.js';
import { $, dayNum, fmtDate, modal, money, shiftISO, toast, todayISO } from './ui.js';
import { saveConfig } from './load.js';
import { openPlan, pct } from './hood.js';
import { clearDaysFor } from './steps.js';
import { render_offers } from './offers.js';
import { paycheckAmountOn, paycheckDates } from './paycheck.js';
import { editAccount } from './detail.js';

// --------- Render functions ---------

// Shared "what's due today" computation — used by the Today screen, the app-icon
// badge, and the on-open notification nudge so they can never disagree.
// Everything due today OR overdue and not yet handled (issue #12): an item
// stays on Today, and in the badge, until it is dealt with. `late` is days past due.
export function daysLate(iso, today){
  return Math.round((Date.parse(today + 'T12:00:00Z') - Date.parse(iso + 'T12:00:00Z')) / 86400000);
}
export const sameBank = (a, b) => bankMatch(a.institution, b.institution);
// ---- Deadlines (issue #14) ----
// Worked out from the terms each account already stores, never stored themselves
// (except the reopen date), so editing a date or a term moves the deadline too.
export function addMonthsISO(iso, months){
  const [y, m, d] = iso.split('-').map(Number);
  const t = new Date(Date.UTC(y, m - 1 + months, 1));
  const last = new Date(Date.UTC(t.getUTCFullYear(), t.getUTCMonth() + 1, 0)).getUTCDate();
  t.setUTCDate(Math.min(d, last));
  return t.toISOString().split('T')[0];
}
export function deadlinesFor(a){
  const d = a.dates || {};
  const n = v => (typeof v === 'number' && v > 0) ? v : null;
  return {
    // Requirements must be met this many days after opening.
    reqDue: d.opened && n(a.daysToCompleteReq) ? shiftISO(d.opened, a.daysToCompleteReq) : null,
    // Minimum balance must be held this many days from the first deposit.
    minBalUntil: (d.firstDD || d.opened) && n(a.minBalDays) ? shiftISO(d.firstDD || d.opened, a.minBalDays) : null,
    // The reopen clock runs from what the terms count from (reopenFrom):
    // the account's closing, its opening, or by default, as in the old sheet,
    // the bonus payout (or the close date when no payout is recorded).
    // A bonus you can get only once has no reopen date.
    reopenFrom: (() => {
      if(reopenRule(a) === 'once' || !n(a.monthsTillReopen)) return null;
      const start = a.reopenFrom === 'closed' ? (d.closed || d.bonusPaidOut)
        : a.reopenFrom === 'opened' ? d.opened : (d.bonusPaidOut || d.closed);
      return start ? addMonthsISO(start, a.monthsTillReopen) : null;
    })(),
  };
}
// Reopen details (Isaiah, Dec 5: the mockups had no place for them).
// reopenRule: 'wait' (again after monthsTillReopen months), 'once' (only once,
// ever), or unset (not on file). Older data with months on file counts as 'wait'.
// reopenFrom: what the wait is counted from: 'paid' (default), 'closed', 'opened'.
export const REOPEN_FROM = {paid: 'Bonus paid (or closed, if no payout date)', closed: 'Account closed', opened: 'Account opened'};
export function reopenRule(x){
  if(!x) return null;
  if(x.reopenRule === 'once' || x.reopenRule === 'wait') return x.reopenRule;
  return typeof x.monthsTillReopen === 'number' && x.monthsTillReopen > 0 ? 'wait' : null;
}
// Fill in a closed account's reopen date from its terms, unless it was typed in
// by hand: a date this function set earlier (reopenAutoFrom) is kept up to date
// (or cleared when the terms no longer give one); any other date is left alone.
// Emptying a filled-in date counts as a hand edit (reopenAutoOff): it stays empty.
export function fillReopenAfter(a){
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
export function reopenDate(a){
  const d = a.dates || {};
  if(d.reopenAfter) return d.reopenAfter;
  return a.status === 'closed' && !a.reopenAutoOff ? deadlinesFor(a).reopenFrom : null;
}
// Deadlines worth showing on Today: requirements from two weeks out until a
// month past (after that the bonus is either paid or lost), and the end of a
// minimum-balance hold from two weeks out until a week past.
export function upcomingDeadlines(today){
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
export const bankKeyMemo = new Map();
export function bankKey(name){
  const k = String(name || '');
  let v = bankKeyMemo.get(k);
  if(!v){ v = bankKeyNow(k); if(bankKeyMemo.size > 5000) bankKeyMemo.clear(); bankKeyMemo.set(k, v); }
  return {base: v.base, kind: v.kind};
}
export function bankKeyNow(name){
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
export function bankMatch(x, y){
  const a = bankKey(x), b = bankKey(y);
  if(!a.base || !b.base)
    return String(x || '').trim().toLowerCase() === String(y || '').trim().toLowerCase();
  return a.base === b.base && (a.kind === b.kind || !a.kind || !b.kind);
}
// {state, label}: 'has' (has one open or planned), 'wait' (eligible from a date),
// 'check' (had one before and the reopen rule isn't known), 'never' (the
// bonus is once only and they've had it), 'ok'.
export function eligibility(offer, person, today = todayISO()){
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
  // A bonus the terms give only once can't be had again (the offer's own terms
  // decide, then the account's), unless a reopen date was typed on the account.
  const ld = last.dates || {};
  const typed = ld.reopenAfter && ld.reopenAfter !== last.reopenAutoFrom;
  if(!typed && (reopenRule(offer) || reopenRule(last)) === 'once') return {state: 'never', label: 'once only, already had it'};
  if(from) return from > today ? {state: 'wait', label: (last.status === 'declined' ? 'declined, try again from ' : 'from ') + fmtDate(from)} : {state: 'ok', label: 'eligible again'};
  return {state: 'check', label: last.status === 'declined' ? 'declined before' : 'had one, check terms'};
}
// One line of an account's deadlines, for its card and its detail page.
export function deadlineLine(a){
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
export function offerPeople(o){ return o && o.person ? [o.person] : personalPeople(); }
export function eligibilityLine(offer, only){
  const people = only === undefined ? offerPeople(offer) : only == null ? [] : [only];
  if(!people.length) return '';
  const icon = {ok: '✓', has: '•', wait: '◷', check: '?', never: '×'};
  return `<div class="elig">${people.map(p => {
    const e = eligibility(offer, p);
    return `<span class="elig-item elig-${e.state}">${icon[e.state]} ${esc(p)}: ${esc(e.label)}</span>`;
  }).join('')}</div>`;
}

// --------- Offer ranking (design agreed with Isaiah, Nov 2026) ---------
// Offers are ordered by what they pay per hour of your time: the after-tax
// bonus, less any fee paid and the after-tax savings interest the parked cash
// gives up. Paycheck and float are limits, not costs. With "move money out
// early" on (Isaiah, Dec 5: "Yes that should be a setting"), deposits and any
// balance moved in leave as soon as no term needs them, keeping only what
// skips a monthly fee. Off, they stay until closing unless sweeping them out
// pays more per hour.
export const RANK_DEFAULTS = {minutes: {open: 30, close: 30, transfer: 15, upkeep: 30, purchase: 1, purchaseMin: 5},
  floatLimit: 25000, savingsRate: 0.04, bonusPostDays: 30, moveOutEarly: false};
export function rankSettings(){
  const r = config.ranking || {};
  return {...RANK_DEFAULTS, ...r, minutes: {...RANK_DEFAULTS.minutes, ...(r.minutes || {})}};
}
export const dollars = n => '$' + Math.round(n || 0).toLocaleString('en-US');
// Purchases the bonus itself asks for ("20 Debits", "10 debit card purchases of $5+").
export function bonusPurchases(o){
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
export const WAIVER_TYPES = {
  deposit: {label: 'Direct deposit', kinds: {total: 'Total for the month', single: 'One deposit of at least', count: 'Number of deposits'}},
  balance: {label: 'Minimum balance', kinds: {daily: 'Lowest balance in the month', average: 'Average daily balance', statement: 'Balance at statement end'}},
  purchases: {label: 'Debit card purchases', kinds: {count: 'Number a month'}},
  activity: {label: 'Other account activity', kinds: {count: 'Number a month'}},
  age: {label: 'Age', kinds: {under: 'Under this age', over: 'This age or over'}},
  estatements: {label: 'E-statements', kinds: {}},
  product: {label: 'Another product with the bank', kinds: {}},
  other: {label: 'Other', kinds: {}},
};
export function avoidLabel(w){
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
export const TIME_KEYS = ['open', 'close', 'transfer', 'upkeep', 'purchase', 'purchaseMin'];
export function timeOverrides(o){
  const t = (o && o.time) || {}, out = {};
  TIME_KEYS.forEach(k => { if(typeof t[k] === 'number' && t[k] >= 0) out[k] = t[k]; });
  return out;
}
// Works out each way of doing an offer (pay or avoid the fee; leave deposits
// in or sweep them out) and keeps whichever pays most per hour.
export const WAIVER_UNKNOWN = new Set(['age', 'product', 'other']);
export function rankOffer(o){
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
    // A balance moved in only has to stay while the bonus balance runs.
    if(S.moveOutEarly && totalDD <= need && transferIn && d1 < closeDay && feeBal < need){
      modes.push({mode: 'sweep', dDays: sweepDays, peak: need - transferIn, extra: 0});
    } else if(totalDD > need){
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
      const better = !best ? true
        : S.moveOutEarly && r.mode !== best.mode ? r.mode === 'sweep'
        : r.perHour > best.perHour;
      if(better) best = r;
    }
  }
  best.ways = ways;
  best.missingTerms = !dd && !bal && !(o.additionalRequirements || '').trim();
  return best;
}
// Cash sitting in open accounts today: deposits in so far (they stay until
// closing), or the required balance if that's more.
export function floatHeld(a, today = todayISO()){
  const plan = a.ddPlan || [], d = a.dates || {};
  const ddIn = plan.length ? plan.filter(x => x.payrollDate && x.payrollDate <= today).reduce((t, x) => t + (x.amount || 0), 0)
    : (d.firstDD && d.firstDD <= today ? (a.directDepositTotal || 0) : 0);
  return Math.max(ddIn, a.minBalance || 0);
}
export function floatInUse(today = todayISO()){
  return accounts.filter(a => a && a.status === 'open').reduce((s, a) => s + floatHeld(a, today), 0);
}
// When an open or planned account is expected to close and free its cash: its
// close date if set, otherwise when the ranking expects it to close.
export function floatEnd(a){
  const d = a.dates || {};
  const start = d.opened || d.plannedOpen;
  return d.closed || (start ? shiftISO(start, rankOffer(a).closeDay) : null);
}
// Where the float stands (Isaiah, Dec 4): what each open account holds now,
// when it frees up, and the peak ahead with planned accounts counted.
export function floatCardHTML(){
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
export function showFloat(){
  modal(`${floatCardHTML()}<div class="row" style="justify-content:flex-end"><button class="sec" data-mcancel>Close</button></div>`);
}
// People who open personal accounts: everyone but a business. An offer with no
// person is a personal one, so a business being "eligible" doesn't count.
// Where an offer can be opened (wish-list #6). offer.states lists two-letter
// codes; none means anywhere, or not known. config.state is where you live.
export const US_STATES = ['AL','AK','AZ','AR','CA','CO','CT','DE','DC','FL','GA','HI','ID','IL','IN','IA','KS','KY','LA','ME','MD','MA','MI','MN','MS','MO','MT','NE','NV','NH','NJ','NM','NY','NC','ND','OH','OK','OR','PA','RI','SC','SD','TN','TX','UT','VT','VA','WA','WV','WI','WY'];
export function parseStates(text){
  const out = [];
  String(text || '').toUpperCase().split(/[^A-Z]+/).forEach(c => { if(US_STATES.includes(c) && !out.includes(c)) out.push(c); });
  return out;
}
export function outOfState(o){
  const st = Array.isArray(o.states) ? o.states : [];
  return !!config.state && st.length > 0 && !st.includes(config.state);
}
export function personalPeople(){ return (config.people || []).filter(p => !/business/i.test(p)); }
// An offer whose end date (offer.expires) has passed can't be opened any more.
// An offer has ended when its end date is past, or when the bank's page no
// longer shows it (ended: true, Isaiah Dec 5: "if any have fully ended mark
// that as well"). Ended offers stay on file, marked.
export function offerEnded(o, today = todayISO()){ return !!o && (o.ended === true || (!!o.expires && o.expires < today)); }
// When the offer ends, on its card (Isaiah, Dec 4). Two weeks or less is a warning.
// When an offer's terms were last checked on the bank's own page (his ask,
// Dec 4): the checked date, else the date the scrape read the page, else the
// date it was added (in a scraped offer's id, or an app-made offer's id). Two months on, it's due for the weekly recheck.
export const RECHECK_DAYS = 60;
export function offerChecked(o){
  if(!o) return null;
  if(o.checked) return o.checked;
  if(o.source && /^\d{4}-\d{2}-\d{2}$/.test(o.source.read || '')) return o.source.read;
  const m = /_(\d{4})(\d{2})(\d{2})$/.exec(o.id || '');
  if(m) return `${m[1]}-${m[2]}-${m[3]}`;
  // An offer added in the app: its id carries the time it was made.
  const t = /^offer_(\d{10})_/.exec(o.id || '');
  return t ? new Date(Number(t[1]) * 1000).toISOString().slice(0, 10) : null;
}
export function recheckDue(o, today = todayISO()){
  const c = offerChecked(o);
  return !c || isoDiff(c, today) > RECHECK_DAYS;
}
export function checkedLine(o){
  const c = offerChecked(o);
  return `<div class="rank-checked${recheckDue(o) ? ' rank-ends-soon' : ''}">${c ? `Terms checked ${esc(fmtDate(c))}` : 'Terms not checked yet'}${recheckDue(o) ? ' · due for a recheck' : ''}</div>`;
}
export function endsLine(o, today = todayISO()){
  if(o && o.ended === true && !(o.expires && o.expires < today))
    return `<div class="rank-ends rank-ends-soon">Ended: no longer on the bank's page${o.expires ? ` (was to end ${esc(fmtDate(o.expires))})` : ''}</div>`;
  if(!o || !o.expires) return `<div class="rank-ends">No end date on file</div>`;
  const left = isoDiff(today, o.expires);
  if(left < 0) return `<div class="rank-ends rank-ends-soon">Ended ${esc(fmtDate(o.expires))}</div>`;
  const when = left === 0 ? 'today' : left === 1 ? 'tomorrow' : `in ${left} days`;
  return `<div class="rank-ends${left <= 14 ? ' rank-ends-soon' : ''}">Ends ${esc(fmtDate(o.expires))} (${when})</div>`;
}
// 0 can open now · 1 terms missing · 2 waiting to reopen · 3 already have one
// · 4 everyone has had one and no reopen date is known · 5 not in your state
// · 6 the offer has ended · 7 once only, and everyone has had it.
export function offerGroup(o, r){
  if(offerEnded(o)) return 6;
  if(outOfState(o)) return 5;
  const st = offerPeople(o).map(p => eligibility(o, p).state);
  if(!st.length || st.includes('ok')) return r.missingTerms ? 1 : 0;
  if(st.includes('wait')) return 2;
  return st.includes('has') ? 3 : st.includes('check') ? 4 : 7;
}
// The same groups for one person's card (each offer has a card per person,
// Isaiah, Dec 5).
export function personGroup(o, r, p){
  if(offerEnded(o)) return 6;
  if(outOfState(o)) return 5;
  const st = p == null ? 'ok' : eligibility(o, p).state;
  if(st === 'ok') return r.missingTerms ? 1 : 0;
  return st === 'wait' ? 2 : st === 'has' ? 3 : st === 'never' ? 7 : 4;
}

// Ignore is per person (Isaiah, Dec 5): ignoring an offer for one person keeps
// the other's card. It's kept in config.ignored with the terms as they were;
// when the money or a requirement changes, the offer comes back with a note.
export function termsKey(o){
  const f = (o && o.fee) || {};
  const n = v => v == null || v === '' ? null : v;
  return JSON.stringify([n(o.bonus), n(o.directDepositTotal), n(o.nbDeposits), n(o.minBalance), n(o.minBalDays),
    n(o.daysToCompleteReq), n(o.keepOpenDays), o.additionalRequirements || '',
    n(f.monthly), n(f.graceMonths), (f.avoid || []).map(w => JSON.stringify(Object.keys(w || {}).sort().map(k => [k, w[k]]))),
    n(f.earlyCloseFee), n(f.earlyCloseDays)]);
}
export function ignoreKey(o, p){ return o.id + '|' + (p == null ? '' : p); }
// null, {active, on} while the terms are the same, or {changed, on} once they moved.
export function ignoreState(o, p){
  const ig = (config.ignored || {})[ignoreKey(o, p)];
  if(!ig) return null;
  return ig.terms === termsKey(o) ? {active: true, on: ig.on} : {changed: true, on: ig.on};
}
export const isIgnored = (o, p) => !!(ignoreState(o, p) || {}).active;
export async function ignoreOffer(offerId, person){
  const o = offers.find(x => x.id === offerId);
  if(!o) return;
  config.ignored = {...(config.ignored || {}), [ignoreKey(o, person)]: {on: todayISO(), terms: termsKey(o)}};
  await saveConfig('Ignore ' + o.institution + (person ? ' for ' + person : ''));
  render_offers();
  toast(o.institution + ' ignored' + (person ? ' for ' + person : ''));
}
export async function unignoreOffer(offerId, person){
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
// under the float limit on every day. Business offers stay out of the plan
// until he adds one by hand (Isaiah, Dec 5: "auto excluded from the plan list
// and have to be manually pulled in"). An added one doesn't use the paycheck:
// its deposit is new money moved in on the opening day.
// No cap on new accounts a pay period unless one is set (Isaiah, Dec 5: "3 at
// most shouldn't be an assumption. As many as can fit is fine."). 0 = no cap.
export const PLAN_DEFAULTS = {horizonDays: 182, perPeriod: 0, optimize: 'now', assumeReturn: false, minReopenMonths: 0};
export function planSettings(){ return {...PLAN_DEFAULTS, ...(config.plan || {})}; }
// Months ahead are calendar months (his ask, Dec 5: "I do want 6 months when I
// click it to genuinely be 6 months"): Dec 5 plus 6 months is Jun 5. Older
// settings saved only days; those still count as days.
export function planHorizon(today = todayISO()){
  if(isLongTerm()) return LONG_DAYS;
  const m = planSettings().months;
  return m > 0 ? isoDiff(today, addMonthsISO(today, m)) : planSettings().horizonDays;
}
// Offers come back (his rule, Dec 5: "assume every offer will be valid in some
// form or fashion. Other than a select few, almost every single one of these
// truly runs year round"). With that on, an end date or an ended mark no longer
// stops the plan, except on an offer marked as not coming back; an opening after
// it counts on the bank bringing the offer back, and the plan says so.
export function hardEnd(o){ return planSettings().assumeReturn && !o.noReturn ? null : (o.expires || null); }
export function comesBack(o, open){ return !!(o.expires && open > o.expires); }
export const isoDiff = (a, b) => dayNum(b) - dayNum(a);
export const isBusinessOffer = o => !!(o && o.person && /business/i.test(o.person));
export function inPlanByHand(o){ return !!o && (config.planInclude || []).includes(o.id); }
export async function togglePlanInclude(offerId){
  const o = offers.find(x => x.id === offerId);
  if(!o) return;
  const on = inPlanByHand(o);
  config.planInclude = on ? (config.planInclude || []).filter(id => id !== o.id) : [...(config.planInclude || []), o.id];
  await saveConfig((on ? 'Take out of the plan: ' : 'Add to the plan: ') + o.institution);
  render_offers();
  toast(o.institution + (on ? ' is out of the plan' : ' is in the plan'));
}
export function planPeople(){
  const P = config.plan && Array.isArray(config.plan.people) ? config.plan.people : null;
  return P || personalPeople();
}
// Cash an existing open or planned account holds on each day from `today`,
// as an array indexed by days from today. Deposits stay until it closes; a
// required balance is held from opening. With no close date, it closes when
// the ranking expects it to, or within a pay period if that's already past.
export function floatSchedule(today, days){
  const F = new Float64Array(days);
  const interval = (config.paycheck || {}).intervalDays || 14;
  const clear = (config.paycheck || {}).ddClearDays;
  accounts.forEach(a => {
    if(!a || (a.status !== 'open' && a.status !== 'planned')) return;
    const d = a.dates || {};
    const start = d.opened || d.plannedOpen;
    if(!start) return;
    const r = rankOffer(a);
    let end = d.closed || shiftISO(start, r.closeDay);
    // Overdue to close: counted as closing within a pay period of the real
    // today (a plan can start later, e.g. on Jan 1 for next year).
    const now = todayISO();
    if(end < now) end = shiftISO(now, interval);
    // Swept: only what a term still needs stays in (see offerFloat).
    const balEnd = r.mode === 'sweep' ? shiftISO(start, r.balDays) : null;
    let deps = (a.ddPlan || []).filter(x => x.payrollDate).map(x => ({day: x.payrollDate, amt: x.amount || 0}));
    if(!deps.length && (a.directDepositTotal || 0) > 0)
      deps = [{day: d.firstDD || paycheckDates(shiftISO(start, clearDaysFor(a)) > today ? shiftISO(start, clearDaysFor(a)) : today, 1)[0], amt: a.directDepositTotal}];
    const from = Math.max(0, isoDiff(today, start)), to = Math.min(days - 1, isoDiff(today, end));
    for(let t = from; t <= to; t++){
      const iso = shiftISO(today, t);
      const inSoFar = deps.reduce((s, x) => s + (x.day <= iso ? x.amt : 0), 0);
      if(balEnd){
        const during = iso <= balEnd;
        F[t] += Math.max(Math.min(inSoFar, during ? r.need : r.feeBal), during ? (a.minBalance || 0) : Math.min(a.minBalance || 0, r.feeBal || 0));
      } else F[t] += Math.max(inSoFar, a.minBalance || 0);
    }
  });
  return F;
}
// Paycheck batches (Isaiah, Dec 5): an account that needs direct deposit opens
// on the day its deposit is set up, and that deposit joins the next paycheck it
// can ("I'm just delaying opening until I can combine the step of opening and
// applying the money towards the next paycheck"). Payroll only takes "starting
// today" changes, so a deposit is one amount every paycheck from then until the
// total is in, then turned off. No new direct-deposit account opens while an
// earlier one's first paycheck hasn't posted ("I won't open any accounts until
// after that paycheck goes through. So Saturday or later."). The one exception
// is fixed, not judged: an offer that ends before any paycheck can take its
// deposit may open early, and the plan says so.
export function ddClear(){
  const c = (config.paycheck || {}).ddClearDays;
  return typeof c === 'number' ? c : 21;
}
// The paycheck a deposit set up on `open` joins: the first payday at least
// ddClearDays later.
export function ddTarget(open){ return paycheckDates(shiftISO(open, ddClear()), 1)[0]; }
const cents = v => Math.round(v * 100) / 100;
// The deposits an offer opened on `open` would take: the same amount every
// paycheck from its first one, as few paychecks as the room on each allows
// (at least the number of deposits the terms ask for), the last by the
// requirement deadline. The first is the paycheck it joins on opening; with
// `late`, the first paycheck after that with room (the early-opening exception).
// Null if it can't reach its total in time.
export function planDepositsFor(o, open, alloc, late = false){
  const need = o.directDepositTotal || 0;
  if(!need) return [];
  const end = shiftISO(open, o.daysToCompleteReq || 90);
  const n = o.nbDeposits > 1 ? Math.floor(o.nbDeposits) : (o.requiresMultipleDeposits ? 2 : 1);
  const target = ddTarget(open);
  if(target > end) return null;
  const interval = (config.paycheck || {}).intervalDays || 14;
  const days = paycheckDates(target, Math.min(60, Math.floor(isoDiff(target, end) / interval) + 1)).filter(d => d <= end);
  const free = days.map(d => cents(paycheckAmountOn(d) - (alloc.get(d) || 0)));
  for(let s = 0; s < (late ? days.length : 1); s++){
    if(free[s] <= 0.005) continue;
    for(let k = n; s + k <= days.length; k++){
      const per = cents(need / k), last = cents(need - per * (k - 1));
      let ok = true;
      for(let i = 0; i < k && ok; i++) if(free[s + i] + 0.005 < (i === k - 1 ? last : per)) ok = false;
      if(ok) return days.slice(s, s + k).map((d, i) => ({payrollDate: d, amount: i === k - 1 ? last : per}));
      if(free[s] + 0.005 < cents(need / (days.length - s))) break;   // even the smallest split won't fit its first paycheck
    }
  }
  return null;
}
// Whether a new direct-deposit account may open on `open`: every other one has
// either opened the same day (one batch, one paycheck) or keeps clear of this
// batch's paycheck: one opened earlier has had its first paycheck post before
// this day, and one opened later opens after this batch's paycheck posts.
export function batchClear(open, items, pending){
  const target = ddTarget(open);
  const ok = x => x.open === open || (x.open < open ? x.first < open : target < x.open);
  return pending.every(ok) && items.every(x => !x.batch || ok({open: x.open, first: x.deps[0].payrollDate}));
}
// Accounts you have, open or planned, whose first paycheck deposit is still to come.
export function pendingBatches(today){
  const out = [];
  accounts.forEach(a => {
    if(!a || (a.status !== 'open' && a.status !== 'planned')) return;
    const d = a.dates || {}, open = d.opened || d.plannedOpen;
    const deps = (a.ddPlan || []).filter(x => x.payrollDate && (x.amount || 0) > 0).map(x => x.payrollDate).sort();
    if(open && deps.length && deps[0] >= today) out.push({open, first: deps[0]});
  });
  return out;
}
// The days the plan tries, as days from today: today, the day after each
// payday (when a batch's paycheck has posted), and the first and last days a
// deposit set up then joins each payday (the last gives the most time to meet
// the terms).
export function planDays(today, H){
  const interval = (config.paycheck || {}).intervalDays || 14, clear = ddClear();
  const set = new Set([0]);
  for(const p of paycheckDates(today, Math.ceil((H + clear + interval) / interval) + 1)){
    for(const d of [shiftISO(p, 1), shiftISO(p, -clear - interval + 1), shiftISO(p, -clear)]){
      const t = isoDiff(today, d);
      if(t > 0 && t <= H) set.add(t);
    }
  }
  return [...set].sort((a, b) => a - b);
}
// Cash a planned offer would hold each day after opening (index 0 = opening day).
export function offerFloat(r, deps, open){
  const len = r.closeDay + 1;
  const f = new Float64Array(len);
  const held = r.transferIn ? r.need : 0;
  const days = deps.map(x => ({t: isoDiff(open, x.payrollDate), amt: x.amount})).sort((a, b) => a.t - b.t);
  let arrived = 0, k = 0;
  for(let t = 0; t < len; t++){
    while(k < days.length && days[k].t <= t) arrived += days[k++].amt;
    const kept = r.mode === 'sweep' ? Math.min(arrived, t <= r.balDays ? r.need : r.feeBal) : arrived;
    // Swept, a balance moved in leaves once the bonus balance has run.
    f[t] = Math.max(kept, r.mode === 'sweep' && t > r.balDays ? Math.min(held, r.feeBal || 0) : held);
  }
  return f;
}
export function planKey(o, p){ return o.id + '|' + p; }
// Places candidates in the order given, each at the earliest payday that fits
// its eligibility, the per-period limit, the paychecks left and the float limit,
// and before its offer ends. Starts from copies of the float and paycheck use
// that existing accounts already claim, so it can be run again in another order.
// Whether a candidate fits on the payday t0 days from today: the per-period
// limit, the paychecks left and the float limit on every day it's open.
export function fitAt(c, t0, F, alloc, items, ctx, late = false){
  const {o, r, p} = c, {today, span, PS, S} = ctx;
  const open = shiftISO(today, t0);
  // One account at a bank per person at a time, and the next one at that bank
  // waits as long as the terms of the one before say (Huntington: "closed a
  // checking account within the last 12 months, are not eligible").
  let mine = null;
  const kb = offerBank(o);
  for(const x of items){
    if(x.person !== p || open >= x.until) continue;
    const xb = offerBank(x.offer);
    if(kb.base ? xb.base !== kb.base || (kb.kind && xb.kind && kb.kind !== xb.kind) : !bankMatch(x.offer.institution, o.institution)) continue;
    if(mine === null) mine = bankUntil(o, r, open);
    if(mine > x.open) return null;
  }
  // No more than perPeriod new accounts in one pay period (payday to payday),
  // when a cap is set.
  if(PS.perPeriod > 0){
    const period = d => paycheckDates(shiftISO(d, 1 - ctx.interval), 1)[0];
    const mine = period(open);
    if(items.filter(x => period(x.open) === mine).length >= PS.perPeriod) return null;
  }
  const biz = isBusinessOffer(o);
  const batch = !biz && (o.directDepositTotal || 0) > 0;
  if(batch && !late && !batchClear(open, items, ctx.pending)) return null;
  const deps = biz ? [] : planDepositsFor(o, open, alloc, late);
  if(!deps) return null;
  const extra = (r.extraDeps || []).map(x => ({payrollDate: shiftISO(open, x.day), amount: x.amt}));
  const moved = biz && o.directDepositTotal ? [{payrollDate: open, amount: o.directDepositTotal}] : [];
  const f = offerFloat(r, deps.concat(extra, moved), open);
  for(let t = 0; t < f.length && t0 + t < span; t++) if(F[t0 + t] + f[t] > S.floatLimit + 0.005) return null;
  return {open, deps, f, t0, batch: batch && !late};
}
// The early-opening exception, worked out the same way every time: an offer
// that needs direct deposit, couldn't open on any day before it ends with its
// deposit joining that day's paycheck, opens on the latest day it still can,
// before it ends, with its deposits starting on the first paycheck with room.
// The days one offer tries: the plan's days, and its last day if it ends.
export function offerDays(o, ctx){
  const end = hardEnd(o);
  const t = end ? isoDiff(ctx.today, end) : -1;
  return t > 0 && t <= ctx.H && !ctx.days.includes(t) ? ctx.days.concat([t]).sort((a, b) => a - b) : ctx.days;
}
export function fitEarly(c, from, F, alloc, items, ctx){
  const {o, p} = c, {today, H} = ctx;
  const end = hardEnd(o);
  if(!end || isBusinessOffer(o) || !(o.directDepositTotal > 0) || isoDiff(today, end) > H) return null;
  const last = isoDiff(today, end);
  for(const t0 of offerDays(o, ctx).filter(t => t >= from && t <= last).reverse()){
    if(eligibility(o, p, shiftISO(today, t0)).state !== 'ok') continue;
    const placed = fitAt(c, t0, F, alloc, items, ctx, true);
    if(placed){
      placed.early = {ends: end, joins: placed.deps[0].payrollDate, target: ddTarget(placed.open)};
      return placed;
    }
  }
  return null;
}
function addPlaced(placed, F, alloc, span){
  placed.deps.forEach(x => alloc.set(x.payrollDate, cents((alloc.get(x.payrollDate) || 0) + x.amount)));
  for(let t = 0; t < placed.f.length && placed.t0 + t < span; t++) F[placed.t0 + t] += placed.f[t];
}
// When the same person may next open any account at this bank after opening
// this offer on `open`: what the terms say, or the day after it closes.
// An offer's bank key, worked out once per offer object (the plan asks often).
const offerBankMemo = new WeakMap();
export function offerBank(o){ let v = offerBankMemo.get(o); if(!v){ v = bankKey(o.institution); offerBankMemo.set(o, v); } return v; }
export function bankUntil(o, r, open){ return planReopenAfter(o, r, open) || shiftISO(open, r.closeDay + 1); }
// Places candidates in the order given, reopens included (each candidate's
// start comes from longStart).
export function placeInOrder(order, ctx){ return placeLong(order, ctx); }
// The plan is the same until the data or the day changes, and it takes a moment
// to work out, so the last one is kept.
export let planMemo = null;
export function buildPlan(today = todayISO(), H = planHorizon(today)){
  const sig = today + '|' + H + '|' + JSON.stringify([config, accounts, offers]);
  if(planMemo && planMemo.sig === sig) return planMemo.plan;
  const plan = isLongTerm() ? buildLongPlan(today, LONG_TRIES, sig, H) : buildPlanNow(today, H);
  planMemo = {sig, plan};
  return plan;
}
// The offers the plan may place, one per offer and person.
export function planCandidates(today){
  const people = planPeople();
  const cands = [];
  offers.filter(o => o.status === 'backlog').forEach(o => {
    const r = rankOffer(o);
    if(r.missingTerms || r.perHour <= 0 || outOfState(o) || offerEnded(o)) return;   // already over today (the real today, not the window start): out of the plan (his ask, Dec 5); only future end dates are assumed to roll on
    const biz = isBusinessOffer(o);
    if(biz && !inPlanByHand(o)) return;
    (o.person ? [o.person] : people).forEach(p => {
      if((!biz && !people.includes(p)) || isIgnored(o, p)) return;
      cands.push({o, r, p});
    });
  });
  return cands;
}
// What both plans start from: the float and paychecks your accounts already take.
export function planContext(today, H){
  const S = rankSettings(), PS = planSettings();
  const span = H + 800;   // room for the longest account to close
  const alloc0 = new Map();
  accounts.forEach(a => (a.ddPlan || []).forEach(x => { if(x.payrollDate) alloc0.set(x.payrollDate, (alloc0.get(x.payrollDate) || 0) + (x.amount || 0)); }));
  return {today, H, span, PS, S, F0: floatSchedule(today, span), alloc0,
    interval: (config.paycheck || {}).intervalDays || 14,
    days: planDays(today, H), pending: pendingBatches(today)};
}
export function buildPlanNow(today, H){
  const ctx = planContext(today, H);
  // Each offer can open again as often as its terms allow (his ask, Dec 5);
  // one that can't open again in these dates sits out.
  const cands = [], cannot = [];
  planCandidates(today).forEach(c => { const st = longStart(c, today); st ? cands.push({...c, start: st}) : cannot.push(c); });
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
  // The same goes for one that would only fit by opening early (before a
  // paycheck can take its deposit): it moves ahead when that lets it join one.
  const early = res => res.items.filter(x => x.early).length;
  const isEarly = (res, c) => res.items.some(x => x.key === keyOf(c) && x.early);
  const ending = order.filter(c => hardEnd(c.o) && hardEnd(c.o) >= today && (best.notFit.includes(c) || isEarly(best, c)));
  for(const c of ending){
    const wasEarly = isEarly(best, c);
    if(!wasEarly && best.items.some(x => x.key === keyOf(c))) continue;
    const alone = placeInOrder([c], ctx);
    if(!alone.items.length || (wasEarly && early(alone))) continue;   // can't fit (on time) even alone
    const pos = new Map(order.map((x, i) => [keyOf(x), i]));
    const mine = pos.get(keyOf(c));
    // Offers that must stay in the plan: those with an end date inside its horizon.
    const mustKeep = best.items.filter(x => hardEnd(x.offer) && hardEnd(x.offer) <= lastDay).map(x => x.key);
    // Spots to try: just ahead of each planned offer ranked above it that opens
    // before it ends (those hold the paydays it needs), latest spot first.
    const rest = order.filter(x => x !== c);
    const spots = [];
    best.items.forEach(x => { const i = pos.get(x.key); if(i < mine && x.open <= hardEnd(c.o)) spots.push(i); });
    spots.sort((a, b) => b - a);
    let keep = null, richer = null;
    for(const i of spots.slice(0, 8)){
      const tryOrder = rest.slice(0, i).concat([c], rest.slice(i));
      const res = placeInOrder(tryOrder, ctx);
      if(!res.items.some(x => x.key === keyOf(c)) || (wasEarly ? early(res) >= early(best) : early(res) > early(best))) continue;
      if(mustKeep.every(k => res.items.some(x => x.key === k))){ keep = {order: tryOrder, res}; break; }
      if(res.net > best.net + 0.005 && (!richer || res.net > richer.res.net)) richer = {order: tryOrder, res};
    }
    const pick = keep || richer;
    if(pick){ order = pick.order; best = pick.res; moved.add(keyOf(c)); }
  }
  const {items, notFit, F} = best;
  const notEligible = best.notEligible.concat(cannot);
  // Only a first opening can be accepted now; a reopen is pencilled in.
  items.forEach(x => { if(moved.has(x.key)) x.movedUp = true; x.firm = x.cycle > 1 ? false : undefined; });
  items.sort((x, y) => x.open.localeCompare(y.open) || y.r.perHour - x.r.perHour);
  let peak = 0, peakDay = 0;
  for(let t = 0; t <= H; t++) if(F[t] > peak){ peak = F[t]; peakDay = t; }
  return {items, notFit, notEligible, peak, peakOn: shiftISO(today, peakDay), horizon: H,
    net: items.reduce((s, x) => s + x.r.net, 0), minutes: items.reduce((s, x) => s + x.r.minutes, 0),
    reopens: items.filter(x => x.cycle > 1).length, comesBack: items.filter(x => x.comesBack)};
}

// --------- Long-term plan (Isaiah, Dec 5) ---------
// A second way to plan, beside "most cash now": the most total bonus over the
// next 36 months for the whole group, sharing one float and one set of
// paychecks. Each offer is a loop: open, meet the requirements, keep it until
// it can close, wait what the terms say, open again. The wait is counted from
// what the terms count it from (closing, opening or the bonus payout), so a
// 12-months-after-closing offer fits about twice in 36 months, not three times.
// An offer with no reopen rule on file is counted once. A reopen after the
// offer's current end date assumes the bank brings it back; the plan says so.
// The order is searched across the whole 36 months, not sorted once, so a
// smaller offer can go first when that lets both it and a bigger one fit.
// It's worked out again every time the app opens; only the next 3 months are
// firm (his rule: "Replan every month is right").
export const LONG_DAYS = 1096;   // 36 months
export const planSpan = P => P.horizon === LONG_DAYS ? '36 months' : 'these dates';
export const FIRM_DAYS = 91;     // the next 3 months
export const LONG_TRIES = 400;   // orders tried, so the same data always gives the same plan
export const isLongTerm = () => planSettings().optimize === 'long';
// When the same person may open this offer again after an opening on `open`,
// or null when they can't (once only, or no rule on file). Never before it closes.
export function planReopenAfter(o, r, open){
  if(reopenRule(o) !== 'wait') return null;
  // Terms with no wait between openings still get one (his ask, Dec 5:
  // "churning through those as is reasonable"): Settings sets how long.
  const m = typeof o.monthsTillReopen === 'number' && o.monthsTillReopen > 0 ? o.monthsTillReopen : (planSettings().minReopenMonths || 0);
  const close = shiftISO(open, r.closeDay);
  const paid = shiftISO(open, (o.daysToCompleteReq || 90) + (rankSettings().bonusPostDays || 0));
  const from = o.reopenFrom === 'closed' ? close : o.reopenFrom === 'opened' ? open : paid;
  const at = addMonthsISO(from, m);
  return at > close ? at : shiftISO(close, 1);
}
// Months from one opening to the next, for the first order the search tries.
export function loopMonths(o, r){
  const today = '2027-01-01', next = planReopenAfter(o, r, today);
  return next ? Math.max(1, isoDiff(today, next) / 30.44) : 36;
}
// Where a candidate starts: the first day it could open, whether it has to
// pass the eligibility check from today's accounts, and how many times more
// the terms allow it. Null when it can't be opened again in the 36 months.
export function longStart(c, today){
  const {o, r, p} = c;
  const mine = accounts.filter(a => a && a.person === p && (a.offerId === o.id || bankMatch(a.institution, o.institution)));
  const limit = typeof o.reopenLimit === 'number' ? o.reopenLimit - mine.length : Infinity;
  if(limit <= 0) return null;
  const e = eligibility(o, p, today);
  if(e.state === 'never' || e.state === 'check') return null;
  if(e.state === 'has'){
    // Open or planned now: again once it closes and the wait has passed.
    const live = mine.find(a => a.status === 'open' || a.status === 'planned');
    const d = live.dates || {}, opened = d.opened || d.plannedOpen;
    if(!opened) return null;
    const next = planReopenAfter(o, {closeDay: d.closed ? isoDiff(opened, d.closed) : rankOffer(live).closeDay}, opened);
    return next ? {start: next < today ? today : next, check: false, limit} : null;
  }
  return {start: today, check: e.state === 'wait', limit};
}
// Places the order from position `from` on, starting from the state another
// run saved there (`base`), so a swap late in the order doesn't redo the start.
// With `keep`, saves the state before each position for the next runs.
export function placeLong(order, ctx, from = 0, base = null, keep = false){
  const {today, H, span} = ctx;
  const cp = base && from > 0 ? base.saved[from] : null;
  const F = cp ? cp.F.slice() : ctx.F0.slice(), alloc = new Map(cp ? cp.alloc : ctx.alloc0);
  const items = cp ? base.items.slice(0, cp.items) : [], notFit = cp ? base.notFit.slice(0, cp.notFit) : [];
  const notEligible = cp ? base.notEligible.slice(0, cp.notEligible) : [];
  const saved = keep ? (cp ? base.saved.slice(0, from) : []) : null;
  const end = shiftISO(today, H);
  for(let i = cp ? from : 0; i < order.length; i++){
    const c = order[i];
    if(keep) saved[i] = {F: F.slice(), alloc: new Map(alloc), items: items.length, notFit: notFit.length, notEligible: notEligible.length};
    let start = c.start.start, k = 0, first = true, everOk = false;
    const hard = hardEnd(c.o);
    while(start && start <= end && k < c.start.limit){
      let placed = null, ok = false;
      const from = Math.max(0, isoDiff(today, start));
      for(const t0 of offerDays(c.o, ctx)){
        if(t0 < from) continue;
        const open = shiftISO(today, t0);
        if(first && hard && open > hard) break;   // the first one must open before an offer that won't come back ends
        if(first && c.start.check && eligibility(c.o, c.p, open).state !== 'ok') continue;
        ok = everOk = true;
        if((placed = fitAt(c, t0, F, alloc, items, ctx))) break;
      }
      if(!placed && first && ok) placed = fitEarly(c, from, F, alloc, items, ctx);
      if(!placed) break;
      addPlaced(placed, F, alloc, span);
      k++;
      items.push({key: planKey(c.o, c.p) + (k > 1 ? '|' + k : ''), offer: c.o, person: c.p, r: c.r, open: placed.open, deps: placed.deps,
        batch: placed.batch, early: placed.early || null,
        peak: placed.f.reduce((m, v) => Math.max(m, v), 0), cycle: k,
        comesBack: comesBack(c.o, placed.open), firm: isoDiff(today, placed.open) < FIRM_DAYS,
        until: bankUntil(c.o, c.r, placed.open)});
      first = false;
      start = planReopenAfter(c.o, c.r, placed.open);
    }
    if(!k) (c.start.check && !everOk ? notEligible : notFit).push(c);
  }
  return {items, notFit, notEligible, F, saved, net: items.reduce((s, x) => s + x.r.net, 0)};
}
// Tries orders and keeps the one with the most total after-tax bonus (fewer
// hours breaks a tie): by bonus per month of the loop, by $/hr, by bonus, then
// swapping neighbours and moving each to the front while that adds dollars.
// The order found last time is kept in this browser with a fingerprint of the
// data, so opening the app again doesn't search again until something changes.
export const LONG_CACHE_KEY = 'bb_long_order';
export function fingerprint(str){
  let h = 0x811c9dc5;
  for(let i = 0; i < str.length; i++){ h ^= str.charCodeAt(i); h = Math.imul(h, 0x01000193); }
  return (h >>> 0).toString(36) + ':' + str.length;
}
export function buildLongPlan(today, tries = LONG_TRIES, sig = null, H = LONG_DAYS){
  const ctx = planContext(today, H);
  const cands = [], noRule = [], cannot = [];
  planCandidates(today).forEach(c => {
    const st = longStart(c, today);
    if(!reopenRule(c.o)) noRule.push(c);
    if(!st){ cannot.push(c); return; }
    cands.push({...c, start: st, perMonth: c.r.net / loopMonths(c.o, c.r)});
  });
  // Opening early (before a paycheck can take the deposit) is the exception,
  // so of two orders with the same dollars, the one with fewer wins.
  const score = res => res.net - res.items.filter(x => x.early).length - res.items.reduce((s, x) => s + x.r.minutes, 0) / 1e6;
  let n = 0;
  // A try re-places only from the first position it changed; the best order's
  // saved states are kept for that.
  const run = (order, from = 0, base = null) => { n++; const res = placeLong(order, ctx, from, base); res.order = order; res.score = score(res); return res; };
  const keepBest = res => res.saved ? res : Object.assign(placeLong(res.order, ctx, 0, null, true), {order: res.order, score: res.score});
  const sorts = [(x, y) => y.perMonth - x.perMonth, (x, y) => y.r.perHour - x.r.perHour, (x, y) => y.r.net - x.r.net];
  const firsts = sorts.map(f => run(cands.slice().sort(f)));
  const byHour = firsts[1];
  let best = keepBest(firsts.reduce((a, b) => b.score > a.score + 0.005 ? b : a));
  const fp = sig ? fingerprint(sig) : null;
  let cached = null;
  try { cached = fp && JSON.parse(localStorage.getItem(LONG_CACHE_KEY) || 'null'); } catch(_){ cached = null; }
  let better = true, fromCache = false;
  if(cached && cached.fp === fp && Array.isArray(cached.order)){
    const byKey = new Map(cands.map(c => [planKey(c.o, c.p), c]));
    const order = cached.order.map(k => byKey.get(k)).filter(Boolean);
    if(order.length === cands.length){
      const res = run(order);
      if(res.score >= best.score - 0.005){ best = res; better = false; fromCache = true; }
    }
  }
  while(better && n < tries){
    better = false;
    for(let i = 1; i < best.order.length && n < tries; i++){
      const o2 = best.order.slice(); [o2[i - 1], o2[i]] = [o2[i], o2[i - 1]];
      const res = run(o2, i - 1, best);
      if(res.score > best.score + 0.005){ best = keepBest(res); better = true; }
    }
    for(let i = 1; i < best.order.length && n < tries; i++){
      const o2 = best.order.slice(); o2.unshift(o2.splice(i, 1)[0]);
      const res = run(o2);
      if(res.score > best.score + 0.005){ best = keepBest(res); better = true; }
    }
  }
  if(fp && !fromCache) try { localStorage.setItem(LONG_CACHE_KEY, JSON.stringify({fp, order: best.order.map(c => planKey(c.o, c.p))})); } catch(_){}
  const {items, notFit, notEligible, F} = best;
  items.sort((x, y) => x.open.localeCompare(y.open) || y.r.perHour - x.r.perHour);
  let peak = 0, peakDay = 0;
  for(let t = 0; t <= H; t++) if(F[t] > peak){ peak = F[t]; peakDay = t; }
  const inPlan = new Set(items.map(x => planKey(x.offer, x.person)));
  return {items, notFit, notEligible: notEligible.concat(cannot), peak, peakOn: shiftISO(today, peakDay), horizon: H, long: true,
    net: items.reduce((s, x) => s + x.r.net, 0), minutes: items.reduce((s, x) => s + x.r.minutes, 0),
    byHourNet: byHour.net, tries: n,
    noRule: noRule.filter(c => inPlan.has(planKey(c.o, c.p))).map(c => ({offer: c.o, person: c.p})),
    reopens: items.filter(x => x.cycle > 1).length, comesBack: items.filter(x => x.comesBack)};
}

// The dates the plan covers (his ask, Dec 4): a few presets or any from/to,
// kept in this browser. A preset moves with the calendar; the default is today
// through the plan's months ahead (Settings).
export const PLAN_RANGE_KEY = 'bb_plan_range';
export function planRangePick(){
  try { return JSON.parse(localStorage.getItem(PLAN_RANGE_KEY) || 'null'); } catch(_){ return null; }
}
export function planRange(today = todayISO()){
  const p = planRangePick() || {}, y = +today.slice(0, 4);
  const isDate = d => /^\d{4}-\d{2}-\d{2}$/.test(d || '');
  if(p.kind === 'months' && p.n > 0) return {from: today, to: addMonthsISO(today, p.n), kind: 'm' + p.n};
  if(p.kind === 'year' && (p.y === 0 || p.y === 1)) return {from: (y + p.y) + '-01-01', to: (y + p.y) + '-12-31', kind: 'y' + p.y};
  if(p.kind === 'custom' && isDate(p.from) && isDate(p.to) && p.from <= p.to) return {from: p.from, to: p.to, kind: 'custom'};
  return {from: today, to: shiftISO(today, planHorizon(today)), kind: ''};
}
// What the accounts opened in those dates pay before tax, whether or not the
// bonus has posted yet: ones already opened, planned ones and the plan's
// suggestions. A fee the cheapest way of doing an offer pays comes off.
export function bonusBeforeTax(x){
  const r = rankOffer(x) || {};
  return Math.max(0, (x.bonus || 0) - (r.feeCost || 0));
}
export function planWindow(today = todayISO()){
  const R = planRange(today);
  const inR = d => !!d && d >= R.from && d <= R.to;
  // A window that starts later (next year) is planned from its first day: every
  // account that can open from then to its last day (his ask, Dec 5: "The plan
  // should be every account I can open from Jan 1 to December 31st").
  const start = R.from > today ? R.from : today;
  const P = R.to > today ? buildPlan(start, Math.max(14, isoDiff(start, R.to))) : null;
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
export function planRangeLabel(R){
  return `${fmtDate(R.from)} to ${fmtDate(R.to)}`;
}
export function planTotalsHTML(W){
  const n = k => `${k} account${k === 1 ? '' : 's'}`;
  const rows = [];
  if(W.opened.length) rows.push(['Opened', `${dollars(W.sums.opened)} · ${n(W.opened.length)}, ${W.paid.length} paid`]);
  if(W.planned.length) rows.push(['Planned', `${dollars(W.sums.planned)} · ${n(W.planned.length)}`]);
  if(W.suggested.length) rows.push(['Suggested', `${dollars(W.sums.suggested)} · ${n(W.suggested.length)}`]);
  return `<p class="plan-total"><span class="plan-total-amt">${dollars(W.total)}</span> before tax from accounts opened ${esc(planRangeLabel(W.R))}, paid or not</p>` +
    (rows.length ? `<div class="plan-rows">${rows.map(([k, v]) => `<div class="plan-row"><span>${k}</span><span>${esc(v)}</span></div>`).join('')}</div>` : '');
}
// What the long-term plan comes to over its 36 months, next to the same
// offers opened in $/hr order, and what it leans on.
export function longSummaryHTML(P){
  const back = P.comesBack.reduce((s, x) => s + x.r.net, 0);
  const lines = [`Over ${planSpan(P)}: ${dollars(P.net)} after tax from ${P.items.length} openings, ${P.reopens} of them reopens, in about ${Math.round(P.minutes / 60)} hours. Opening the same offers in $/hr order would make ${dollars(P.byHourNet)}.`];
  if(P.comesBack.length) lines.push(`${P.comesBack.length} reopens (${dollars(back)}) open after the offer's current end date, so they count on the bank bringing it back.`);
  if(P.noRule.length) lines.push(`${P.noRule.length} have no reopen rule on file and count once.`);
  lines.push('Only the next 3 months are firm; the rest is worked out again each time you open the app.');
  return lines.map(t => `<p class="plan-text">${esc(t)}</p>`).join('');
}
// The plan's summary on the Offers tab; the list itself opens in a dialog so
// accepting or skipping never moves anything on the page.
export function planSummaryHTML(){
  const W = planWindow(), P = W.P;
  const S = rankSettings();
  let html = `<div class="plan-card"><div class="card-header">Opening plan${P && P.long ? ': most over ' + planSpan(P) : ''}</div>${planTotalsHTML(W)}`;
  if(P && P.long) html += longSummaryHTML(P);
  else if(P && (P.reopens || P.comesBack.length)){
    const back = P.comesBack.length;
    html += `<p class="plan-text">${esc([P.reopens === 1 ? '1 opening is a reopen.' : P.reopens ? `${P.reopens} openings are reopens.` : '',
      back === 1 ? "1 opens after the offer's current end date, so it counts on the bank bringing it back."
        : back ? `${back} open after the offer's current end date, so they count on the bank bringing it back.` : ''].filter(Boolean).join(' '))}</p>`;
  }
  if(!P) html += `<p class="plan-text">These dates are past, so there's nothing new to plan.</p>`;
  else if(!W.suggested.length) html += `<p class="plan-text">No new account fits your paychecks and float in these dates.</p>`;
  else {
    const x = W.suggested[0];
    html += `<p class="plan-text">The plan suggests ${W.suggested.length} new account${W.suggested.length === 1 ? '' : 's'} in these dates, in about ${Math.round(W.minutes / 60)} hours. Float peaks at ${dollars(P.peak)} on ${esc(fmtDate(P.peakOn))}${P.peak > S.floatLimit + 0.005 ? `, over your ${dollars(S.floatLimit)} limit from accounts you already have` : ''}.</p>
    <p class="plan-text">Next: ${esc(x.x.offer.institution)} (${esc(x.x.person)}), open by ${esc(fmtDate(x.open))}.</p>`;
  }
  return html + `<button data-action="openPlan">See the plan</button></div>`;
}
