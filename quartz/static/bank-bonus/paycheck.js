// Bank Bonus Tracker: paycheck.js, one part of the app (app.js starts it).
import { esc } from '/static/shared/text.js';
import { accounts, config } from './store.js';
import { barHTML, money, personHue, shiftISO, todayISO } from './ui.js';
import { depositDaysOk, depositRule, isoDiff, monthlyDays } from './rules.js';
import { clearDaysFor } from './steps.js';
import { CAL_KINDS } from './calendar.js';

// Generate `count` paycheck dates on/after fromISO, from the config schedule.
export function paycheckDates(fromISO, count){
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

// The deposits an account still takes: all of them, but once it's closed or
// declined, none after that day. A closed account keeps its list, so opening it
// again brings them back.
export function liveDeposits(a){
  const plan = (a && a.ddPlan) || [], d = (a && a.dates) || {};
  if(!a || (a.status !== 'closed' && a.status !== 'declined')) return plan;
  const until = a.status === 'closed' ? d.closed || d.bonusPaidOut || '' : d.declined || '';
  return plan.filter(x => x.received || (x.payrollDate || '') <= until);
}

// Total DD already allocated on a payroll date by all accounts except one
// (every entry counts, also two from one account on the same payday).
export function allocatedOn(date, exceptId){
  return accounts.reduce((s, a) => {
    if(a.id === exceptId) return s;
    return liveDeposits(a).reduce((t, x) => t + (x.payrollDate === date ? (x.amount || 0) : 0), s);
  }, 0);
}
export const isPayday = (iso) => paycheckDates(iso, 1)[0] === iso;

// --------- Paycheck amount over time ---------
// Stored as config.paycheck.amounts = [{from:'YYYY-MM-DD', amount}], sorted. This
// lets the take-home change on a date (e.g. $2000 now, $3000 in 6 months) and have
// the calendar / auto-suggest use the right amount for each payday. Migrates the
// old single `amount` + `firstDate` automatically.
export function pcAmounts(){
  const pc = config.paycheck || (config.paycheck = {});
  if(!Array.isArray(pc.amounts) || pc.amounts.length === 0){
    pc.amounts = [{ from: pc.firstDate || '2000-01-01', amount: (pc.amount != null ? pc.amount : 1930) }];
  }
  pc.amounts.sort((a, b) => a.from.localeCompare(b.from));
  return pc.amounts;
}
// The usual take-home paycheck in effect on a given date.
export function usualPaycheckOn(dateISO){
  const arr = pcAmounts();
  let amt = arr[0].amount;
  for(const e of arr){ if(e.from <= dateISO) amt = e.amount; else break; }
  return amt;
}
// One payday whose paycheck differs from the usual (a bonus check, overtime),
// set from that day on the Calendar: config.paycheck.bumps = {'YYYY-MM-DD': amount}.
// A one-off only counts while its date is still a payday on the schedule.
export function paycheckBump(dateISO){
  const b = (config.paycheck || {}).bumps;
  return b && typeof b[dateISO] === 'number' && isPayday(dateISO) ? b[dateISO] : null;
}
// How full a payday is, compared in cents so sums of cent amounts aren't "over".
export function payState(alloc, cap){
  const a = Math.round(alloc * 100), c = Math.round(cap * 100);
  return a > c ? 'over' : a === c ? 'full' : 'partial';
}
// What a payday actually pays: its one-off amount if set, else the usual.
export function paycheckAmountOn(dateISO){
  const bump = paycheckBump(dateISO);
  return bump != null ? bump : usualPaycheckOn(dateISO);
}

// The most of that paycheck the plan may send to bonus accounts: a share of it
// (Settings), or all of it when none is set.
export function sendableOn(dateISO){
  const pay = paycheckAmountOn(dateISO), pct = (config.paycheck || {}).mostPct;
  return pct > 0 && pct < 100 ? Math.round(pay * pct) / 100 : pay;
}

// ---- Direct deposit planning (issue #16) ----
// Same rules as the old sheet's Calendar tab, with Isaiah's changes (2026-11-25):
// one paycheck pays every account; the first deposit lands on the first payday
// at least ddClearDays after opening, the last on or before the requirement
// deadline; the earliest deadline gets first claim on each paycheck; "N deposits"
// splits the total evenly (total / N); amounts set by hand stay put. Only
// suggested entries (auto: true) on today or later are ever replaced.
export function ddWindow(a){
  const d = a.dates || {};
  const open = d.opened || d.plannedOpen;
  if(!open) return null;
  const first = paycheckDates(shiftISO(open, clearDaysFor(a)), 1)[0];
  const end = a.daysToCompleteReq > 0 ? shiftISO(open, a.daysToCompleteReq) : null;
  return {first, end};
}
export const ddPlanned = (a) => (a.ddPlan || []).reduce((s, x) => s + (x.amount || 0), 0);

// Re-plan the suggested deposits of `focus` and of every other account that
// already has suggested deposits ahead, earliest deadline first. Returns
// {short: [{account, amount}]} for accounts that can't reach their total in time.
export function planDeposits(focus, today = todayISO()){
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
    // Only paydays, sizes and gaps the bank's terms count (depositRule).
    const rule = depositRule(a), days = paycheckDates(start, 60).filter(d => !w.end || d <= w.end);
    const free = d => cents(sendableOn(d) - allocatedOn(d, null)), had = (a.ddPlan || []).map(x => x.payrollDate).sort();
    const months = rule.monthly && n > made && w.first ? monthlyDays(a.dates.opened || a.dates.plannedOpen, had.concat(days.filter(d => !had.includes(d) && free(d) + 0.005 >= per)), n, /30-day/i.test(a.additionalRequirements || '')) : null;
    const fill = from => {
      const out = [];
      let left = remaining, k = made;
      for(const d of from){
        if(left <= 0) break;
        if(a.ddPlan.some(x => x.payrollDate === d)) continue;   // one deposit per payday per account
        if(out.length && !depositDaysOk(rule, [out[0].payrollDate, d])) break;
        // The n-th deposit takes what's left, so rounding never adds an extra one.
        const amt = cents(Math.min(left, free(d), k < n - 1 ? per : left));
        if(amt <= 0 || amt + 0.01 < Math.min(rule.min, left)) continue;
        out.push({payrollDate: d, amount: amt, auto: true});
        k++;
        left = cents(left - amt);
      }
      return {out, left};
    };
    let best = remaining > 0 ? fill(months || days) : {out: [], left: remaining};
    if(rule.within) for(let i = 1; i < days.length && best.left > 0; i++){ const f = fill(days.slice(i)); if(f.left <= 0) best = f; }
    a.ddPlan.push(...best.out);
    made += best.out.length;
    remaining = best.left;
    a.ddPlan.sort((x, y) => x.payrollDate.localeCompare(y.payrollDate));
    if(remaining > 0) short.push({account: a, amount: remaining});
  });
  return {short};
}

// A payday's paycheck, to scale: what each account takes, in that person's
// color, and what's left. All red when more goes out than comes in.
export function payBar(takes, pay, cls){
  const out = takes.reduce((s, x) => s + (x.amount || 0), 0), over = payState(out, pay) === 'over';
  return barHTML([...takes.slice().sort((a, b) => b.amount - a.amount).map(x => ({n: x.amount, on: true, sug: x.suggested, hue: over ? 'var(--late)' : personHue(x.person)})),
    {n: over ? 0 : pay - out}], {cls});
}

// One month's grid, always 6 weeks so every month is the same height and
// nothing under it moves. A phone shows dots and a bar on paydays; a computer
// has room for names. `deps` are the deposits, to name them.
export function calMonthGrid(ym, allocByDate, today, evByDate = {}, deps = []){
  const [y, m] = ym.split('-').map(Number);
  const startDow = new Date(Date.UTC(y, m-1, 1)).getUTCDay();
  const daysInMonth = new Date(Date.UTC(y, m, 0)).getUTCDate();
  const dows = ['Sun','Mon','Tue','Wed','Thu','Fri','Sat'].map(d => `<div class="cal-dow">${d}</div>`).join('');
  const KINDS = ['open', 'req', 'bonus', 'close'], SHORT = {open: 'Open', req: 'Due:', bonus: 'Bonus:', close: 'Can close'};
  let cells = '';
  // The days either side, pale, so the six weeks are never a blank band.
  const beyond = n => `<div class="cal-cell cal-empty" aria-hidden="true"><span class="cal-day">${n}</span></div>`, before = new Date(Date.UTC(y, m-1, 0)).getUTCDate();
  for(let i=0;i<startDow;i++) cells += beyond(before - startDow + 1 + i);
  for(let d=1; d<=daysInMonth; d++){
    const iso = `${ym}-${String(d).padStart(2,'0')}`, alloc = allocByDate[iso], pay = isPayday(iso);
    let cls = 'cal-cell', inner = `<span class="cal-day">${d}</span>`, names = '', said = '';
    if(iso < today) cls += ' cal-past';
    if(iso === today) cls += ' cal-today';
    if(paycheckBump(iso) != null) cls += ' cal-bump';
    if(pay || alloc != null){
      const cap = paycheckAmountOn(iso), st = payState(alloc || 0, cap);
      cls += ' cal-pay cal-' + st;
      inner += `<span class="cal-amt">${esc(money(pay ? cap : alloc))}</span>${payBar(deps.filter(x => x.date === iso), cap, 'cal-bar')}`;
      said = `, payday, ${money(alloc || 0)} of ${money(cap)} to bonus accounts`;
    }
    const evs = (evByDate[iso] || []).slice().sort((a, b) => KINDS.indexOf(a.kind) - KINDS.indexOf(b.kind));
    if(evs.length) inner += `<div class="cal-evs">${KINDS.filter(k => evs.some(e => e.kind === k)).map(k => `<span class="cal-ev cal-ev-${k}${evs.every(e => e.kind !== k || e.suggested) ? ' sug' : ''}"></span>`).join('')}</div>`;
    names = evs.map(e => [e, `${esc(SHORT[e.kind])} ${esc(e.inst)}`]).concat(deps.filter(x => x.date === iso).map(x => [x, `${esc(money(x.amount))} ${esc(x.inst)}`]));
    const more = names.length > 4 ? names.length - 3 : 0;
    if(names.length) inner += `<div class="cal-names">${names.slice(0, more ? 3 : 4).map(([x, t]) => `<div${x.suggested ? ' class="sug"' : ''}>${t}</div>`).join('')}${more ? `<div class="soft">${more} more</div>` : ''}</div>`;
    said += evs.map(e => `, ${CAL_KINDS[e.kind]}: ${e.inst}`).join('');
    cells += `<button class="${cls}" data-action="calDay" data-a1="${esc(iso)}" aria-label="${esc(fmtDay(iso) + said)}">${inner}</button>`;
  }
  for(let i=startDow + daysInMonth;i<42;i++) cells += beyond(i - startDow - daysInMonth + 1);
  return `<div class="cal-grid">${dows}${cells}</div>`;
}
const fmtDay = iso => new Date(iso + 'T12:00:00Z').toLocaleDateString('en-US', {month: 'long', day: 'numeric', timeZone: 'UTC'});
