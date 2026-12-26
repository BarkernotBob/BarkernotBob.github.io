// Bank Bonus Tracker: calendar.js, one part of the app (app.js starts it).
import { esc } from '/static/shared/text.js';
import { accounts, config } from './store.js';
import { $, count, fmtDate, fmtMoneyInput, itemHTML, modal, money, parseMoney, shiftISO, toast, todayISO } from './ui.js';
import { rerenderCurrent, undoable } from './sync.js';
import { deadlinesFor, dollars, planNow, rankOffer, rankSettings } from './rules.js';
import { cap } from './today.js';
import { STEPS_FROM, accountSteps } from './steps.js';
import { calMonthGrid, isPayday, liveDeposits, payBar, payState, paycheckAmountOn, usualPaycheckOn } from './paycheck.js';

// What the calendar shows (Isaiah, Dec 5: "the calendar doesn't show the planned
// accounts"): paycheck deposits, and for each planned account and each one the
// plan suggests, the day to open it, the days its requirements are due, its
// bonus should post and it can close. Dates come from the same numbers the
// ranking uses: the offer's days to meet the requirements (90 when not given),
// the bonus posting the set number of days after that, and the earliest close
// the ranking counted.
export const CAL_KINDS = {open: 'Open it', req: 'Requirements due', bonus: 'Bonus should post', close: 'Can close'};
export function calItems(today = todayISO()){
  const S = rankSettings(), deps = [], events = [];
  accounts.forEach(a => liveDeposits(a).forEach(dd => {
    if(dd.payrollDate) deps.push({date: dd.payrollDate, inst: a.institution, person: a.person, amount: dd.amount || 0, id: a.id});
  }));
  const marks = (open, o, r, base) => {
    const req = shiftISO(open, o.daysToCompleteReq || 90);
    if(!(o.dates || {}).applied) events.push({...base, date: open, kind: 'open'});
    events.push({...base, date: req, kind: 'req'},
      {...base, date: shiftISO(req, S.bonusPostDays || 0), kind: 'bonus'}, {...base, date: shiftISO(open, r.closeDay), kind: 'close'});
  };
  // An open account's own dates, from its steps: the bank's deadline, the bonus,
  // and closing once the bonus is in.
  accounts.filter(a => a && a.dates && a.status === 'open').forEach(a => {
    const base = {inst: a.institution, person: a.person, id: a.id}, steps = accountSteps(a), dl = deadlinesFor(a);
    const put = (id, kind, date) => { const st = steps.find(x => x.id === id); if(st && !st.done && (date || st.due) >= STEPS_FROM) events.push({...base, date: date || st.due, kind}); };
    if(!a.dates.bonusPaidOut) put('req', 'req', dl.reqDue);
    put('bonus', 'bonus');
    put('close', 'close');
  });
  accounts.filter(a => a && a.status === 'planned' && (a.dates || {}).plannedOpen)
    .forEach(a => marks(a.dates.plannedOpen, a, rankOffer(a), {inst: a.institution, person: a.person, id: a.id}));
  const {P, pending} = planNow(today);   // nothing yet the first time; the month redraws after
  (P ? P.items : []).forEach(x => {
    const base = {inst: x.offer.institution, person: x.person, id: null, suggested: true};
    marks(x.open, x.offer, x.r, base);
    x.deps.forEach(d => deps.push({...base, date: d.payrollDate, amount: d.amount}));
  });
  // What's yours comes before what's only suggested.
  [deps, events].forEach(l => l.sort((x, y) => (x.suggested ? 1 : 0) - (y.suggested ? 1 : 0)));
  return {deps, events, pending};
}
export function allocOf(deps){
  const alloc = {};
  deps.forEach(d => { alloc[d.date] = (alloc[d.date] || 0) + d.amount; });
  return alloc;
}
function eventsByDate(events){
  const by = {};
  events.forEach(e => (by[e.date] || (by[e.date] = [])).push(e));
  return by;
}
// One day's rows: what happens, then what each account takes from the paycheck.
const calRow = (x, sub, amount) => itemHTML({key: 'cal:' + x.date + x.inst + x.person + (x.kind || 'dd'), cls: x.suggested ? 'sug' : '', action: x.id ? 'editAccount' : 'openPlan', a1: x.id || '', title: x.inst, person: x.person,
  subs: [sub + (x.suggested ? ', suggested' : '')], amount});

// Tap a day: everything on it, and the paycheck if it's a payday.
export async function calDay(iso){
  const C = calItems(), items = C.deps.filter(d => d.date === iso).sort((a, b) => b.amount - a.amount), evs = C.events.filter(e => e.date === iso);
  const pay = paycheckAmountOn(iso), total = items.reduce((s, x) => s + x.amount, 0);
  const label = new Date(iso + 'T12:00:00Z').toLocaleDateString('en-US', {weekday: 'long', month: 'long', day: 'numeric', year: 'numeric', timeZone: 'UTC'});
  const payday = isPayday(iso), usual = usualPaycheckOn(iso), close = html => html.replaceAll('class="item-main"', 'class="item-main" data-mcancel');
  const v = await modal(`<h2>${esc(label)}</h2>
    ${payday ? `<div class="oc-line"><span>Paycheck <b>${esc(money(pay))}</b>${pay !== usual ? `, usually ${esc(money(usual))}` : ''}</span><button class="sec" data-mval="setpay">Change</button></div>` : ''}
    ${evs.length ? `<div class="list cal-day-evs">${evs.map(e => close(calRow(e, CAL_KINDS[e.kind]))).join('')}</div>` : ''}
    ${items.length ? `<div class="list">${items.map(x => close(calRow(x, 'Direct deposit', money(x.amount)))).join('')}</div>
      <div class="d-line"><span>${esc(money(total))} of ${esc(money(pay))} to bonus accounts</span><span class="${total > pay + .005 ? 'late' : 'soft'}">${total > pay + .005 ? `${esc(money(total - pay))} too much` : `${esc(money(pay - total))} to you`}</span></div>
      ${payBar(items, pay, 'prog')}` : ''}
    ${!evs.length && !items.length ? `<p class="empty">${payday ? 'No account takes any of this paycheck.' : 'Nothing on this day.'}</p>` : ''}`);
  if(v === 'setpay') return setPaydayAmount(iso);
}

// Set one payday's paycheck when it isn't the usual amount (issue #16). Setting it
// back to the usual amount, or leaving it empty, clears the one-off.
export async function setPaydayAmount(iso){
  const usual = usualPaycheckOn(iso);
  const r = await modal(`<h2>Paycheck on ${esc(fmtDate(iso))}</h2>
    <p class="soft">For this payday only, like a bonus check. It's usually ${esc(money(usual))}, which you set in Settings.</p>
    <div class="money-field"><span class="money-prefix">$</span><input type="text" inputmode="decimal" id="pay_amt" aria-label="Paycheck" value="${esc(fmtMoneyInput(paycheckAmountOn(iso)))}" data-blur="reformatMoney"></div>
    <div class="btns"><button class="sec" data-mcancel>Cancel</button><button data-mval="save">Save</button></div>`);
  if(r !== 'save') return;
  const amt = parseMoney($('#pay_amt').value);
  if(amt != null && amt <= 0){ toast('Enter a paycheck above $0'); return; }
  const back = amt == null || amt === usual;
  undoable(['db/config.json'], 'Set paycheck for ' + iso, back ? 'Back to the usual paycheck' : `Paycheck on ${fmtDate(iso)} is ${money(amt)}`, () => {
    const pc = config.paycheck || (config.paycheck = {}), {[iso]: _, ...bumps} = pc.bumps || {};
    pc.bumps = back ? bumps : {...bumps, [iso]: amt};
  });
  rerenderCurrent();
}

// Which month the Calendar is showing (YYYY-MM). It stays put while you look at
// an account and come back.
export let calMonth = null;
export function shiftMonth(ym, delta){
  let [y, m] = ym.split('-').map(Number);
  m += delta;
  while(m < 1){ m += 12; y--; }
  while(m > 12){ m -= 12; y++; }
  return y + '-' + String(m).padStart(2, '0');
}
export function calNav(delta){ calMonth = shiftMonth(calMonth || todayISO().slice(0,7), delta); render_calendar(); }
export function calToday(){ calMonth = todayISO().slice(0,7); render_calendar(); }

export function render_calendar(){
  const today = todayISO();
  if(!calMonth) calMonth = today.slice(0,7);   // open on the current month
  const C = calItems(today), alloc = allocOf(C.deps), inMonth = x => x.date.slice(0, 7) === calMonth;
  const [yy, mm] = calMonth.split('-').map(Number);
  const name = new Date(Date.UTC(yy, mm-1, 1)).toLocaleString('en-US', {month: 'long', year: 'numeric', timeZone: 'UTC'});
  const deps = C.deps.filter(inMonth), evs = C.events.filter(inMonth);
  const over = Object.keys(alloc).filter(d => d >= today && payState(alloc[d], paycheckAmountOn(d)) === 'over').sort();
  const opens = evs.filter(e => e.kind === 'open').length, total = deps.reduce((s, d) => s + d.amount, 0);
  const sub = over.length ? `<button class="link late" data-action="calDay" data-a1="${esc(over[0])}">${esc(fmtDate(over[0]))} has more going out than the paycheck</button>`
    : esc([opens ? `${count(opens, 'account')} to open` : '', total ? `${dollars(total)} of your paychecks to bonus accounts` : ''].filter(Boolean).join(', ') || (evs.length ? `${count(evs.length, 'date')} this month` : C.pending ? 'Adding your plan' : 'Nothing this month'));
  // On a phone the month is dots, and what they stand for is listed under it.
  const by = {};
  evs.forEach(e => (by[e.date] || (by[e.date] = [])).push([e, `<span class="tag"><i class="cal-ev-${e.kind}"></i>${esc(CAL_KINDS[e.kind])}</span>`]));
  deps.forEach(d => (by[d.date] || (by[d.date] = [])).push([d, 'Direct deposit', money(d.amount)]));
  // A day the plan fills up is one line that opens the plan, not twenty.
  const dayRows = rows => {
    const sug = rows.filter(([x]) => x.suggested), mine = rows.filter(([x]) => !x.suggested);
    const line = ([x, what, amt]) => calRow(x, 'WHAT', amt).replace('WHAT', () => what);
    if(sug.length < 3) return rows.map(line).join('');
    const n = k => sug.filter(([x]) => (x.kind || 'dd') === k).length;
    const say = [n('open') ? `${n('open')} to open` : '', n('dd') ? count(n('dd'), 'direct deposit') : '', n('req') ? `${n('req')} due` : '', n('bonus') ? count(n('bonus'), 'bonus', 'bonuses') : '', n('close') ? `${n('close')} can close` : ''].filter(Boolean).join(', ');
    return mine.map(line).join('') + itemHTML({key: 'cal:plan' + sug[0][0].date, cls: 'sug', action: 'calDay', a1: sug[0][0].date, title: 'Your plan', subs: [cap(say)]});
  };
  const agenda = Object.keys(by).sort().map(d => `<div class="date${d < today ? ' soft' : ''}">${esc(fmtDate(d))}</div>
    <div class="list">${dayRows(by[d])}</div>`).join('');
  $('#section-calendar').innerHTML = `<div class="cal-nav"><h1>${esc(name)}</h1>
      <button class="sec cal-arrow" data-action="calNav" data-a1="-1" aria-label="Previous month">‹</button><button class="sec cal-today-btn" data-action="calToday">Today</button><button class="sec cal-arrow" data-action="calNav" data-a1="1" aria-label="Next month">›</button></div>
    <div class="cal-sub">${sub}</div>
    ${calMonthGrid(calMonth, alloc, today, eventsByDate(C.events), C.deps)}
    <p class="cal-key" aria-hidden="true">${[['open', 'Open'], ['req', 'Due'], ['bonus', 'Bonus'], ['close', 'Can close']].map(([k, l]) => `<span><i class="cal-ev cal-ev-${k}"></i>${l}</span>`).join('')}</p>
    <div class="agenda">${agenda || '<p class="empty">Nothing this month.</p>'}</div>`;
}
