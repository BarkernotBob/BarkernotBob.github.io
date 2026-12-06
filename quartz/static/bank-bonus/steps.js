// Bank Bonus Tracker: steps.js, one part of the app (app.js starts it).
import { esc } from '/static/shared/text.js';
import { accounts, config } from './store.js';
import { $, confirmModal, el, fmtDate, modal, money, shiftISO, toast, todayISO } from './ui.js';
import { reportSaveError } from './sync.js';
import { saveAccounts, show } from './load.js';
import { addMonthsISO, avoidLabel, bonusPurchases, deadlinesFor, dollars, eligibility, fillReopenAfter, isoDiff, rankOffer, rankSettings, timeOverrides } from './rules.js';
import { futureReminders } from './opening.js';
import { render_today, render_today_badge, settleRow } from './today.js';
import { fmtMinutes } from './offers.js';
import { ddWindow } from './paycheck.js';
import { captureFields, editingId, render_detail } from './detail.js';

// ---- Steps for each account (his ask, Dec 4) ----
// Every account gets a list of steps worked out from its own terms and dates:
// setup right after opening, each direct deposit to check, purchases, moving
// money in and out, the bonus and closing. Only when each was done is stored
// (stepsDone, a deposit's received date, or the account's own dates), so a step
// moves when a term or a date changes.
// Steps that came due before the list existed are left off Today: those
// accounts were run from the old sheet, and a wall of overdue steps would bury
// what's actually due. They still show on the account, marked as older.
export const STEPS_FROM = '2026-12-04';
export const DD_METHODS = {switch: 'Instant switch (the bank connects to payroll)', manual: 'Account and routing number at payroll'};
// Days from opening until a deposit can land: the next payday for an instant
// switch, ddClearDays (21 by default) when payroll needs the numbers typed in.
export function clearDaysFor(a){
  const pc = config.paycheck || {};
  if(a && a.ddMethod === 'switch') return typeof pc.switchClearDays === 'number' ? pc.switchClearDays : 1;
  return typeof pc.ddClearDays === 'number' ? pc.ddClearDays : 21;
}
// Rough minutes for the steps that aren't in the ranking's own minutes (Settings
// or the offer's "Time it takes"), so each reminder carries a time for the calendar.
export const STEP_MINUTES = {estatements: 5, alerts: 5, ddSetup: 10, documented: 10, reminders: 5, dd: 2, req: 5, bonus: 5};
// The opening checklist (Isaiah, Dec 5), in his order. Debit card activation,
// referrals and time spent are left out on purpose.
export const OPENING_ITEMS = ['estatements', 'alerts', 'ddSetup', 'documented', 'reminders', 'hub'];
// An account's steps: the opening checklist, then the future reminders
// (Isaiah, Dec 5). Requirement reminders go by the account's exact terms and
// stop once marked done. A date typed on the Future Reminders page stays put
// (stepDates); the rest follow the terms. Snooze moves a step to a later day.
// opts.raw leaves out typed dates and snoozes (the dates the terms give).
export function accountSteps(a, opts = {}){
  if(!a || !a.dates || a.status === 'declined') return [];
  const d = a.dates, done = a.stepsDone || {}, t = a.tasks || {};
  const pins = opts.raw ? {} : (a.stepDates || {}), snooze = opts.raw ? {} : (a.snoozed || {});
  const M = {...rankSettings().minutes, ...timeOverrides(a)};
  const today = todayISO();
  const steps = [];
  const add = (id, label, due, doneOn, extra) => {
    let when = pins[id] || due || null;
    if(!doneOn && snooze[id] && (!when || snooze[id] > when)) when = snooze[id];
    const base = id === 'dd' || id.startsWith('dd:') ? STEP_MINUTES.dd : STEP_MINUTES[id];
    steps.push({id, label, due: when, done: doneOn || null, min: base ?? null, ...(extra || {})});
  };
  const waiting = d.applied && !d.opened;
  add('open', waiting ? `Hear back on your application from ${fmtDate(d.applied)}` : 'Open the account', d.plannedOpen, d.opened, {min: M.open});
  const opened = d.opened;
  if(!opened) return steps;
  const soon = shiftISO(opened, 3);
  const old = k => done[k] || (t[k] ? opened : null);
  add('estatements', 'Turn on e-statements', soon, old('estatements'), {opening: true});
  add('alerts', 'Turn on alerts for deposits, transfers and sign-ins', soon, old('alerts'), {opening: true});
  const dd = (a.directDepositTotal || 0) > 0;
  if(dd){
    const label = a.ddMethod === 'switch' ? 'Switch your direct deposit to this account'
      : a.ddMethod === 'manual' ? 'Give payroll this account and routing number'
      : 'Set up direct deposit with payroll';
    add('ddSetup', label, opened, old('ddSetup'), {pickMethod: true, opening: true});
  }
  add('documented', 'Enter all notes and terms', soon, old('documented'), {opening: true});
  add('reminders', 'Set the reminders you need', soon, old('reminders'), {opening: true});
  add('hub', 'Link your main bank account for transfers', soon, done.hub, {opening: true, min: M.transfer});

  if(dd){
    const plan = (a.ddPlan || []).filter(x => x.payrollDate).sort((x, y) => x.payrollDate.localeCompare(y.payrollDate));
    if(plan.length) plan.forEach(x => add('dd:' + x.payrollDate, `Check the ${dollars(x.amount)} deposit landed`, x.payrollDate, x.received, {dd: x.payrollDate}));
    else { const w = ddWindow(a); add('dd', 'Check the direct deposit landed', d.firstDD || (w && w.first), done.dd); }
  }
  const dl = deadlinesFor(a);
  // Fund the balance by the day the hold starts: the first deposit, or opening.
  if((a.minBalance || 0) > 0) add('fund', `Move in ${dollars(a.minBalance)} for the minimum balance`, d.firstDD || opened, done.fund, {min: M.transfer});
  // Debit purchases: from opening, then again each week until they're done.
  const purch = bonusPurchases(a);
  if(purch.count){
    let due = opened;
    if(!done.purchases){
      due = shiftISO(opened, 7 * Math.max(0, Math.ceil(isoDiff(opened, today) / 7)));
      if(dl.reqDue && due > dl.reqDue) due = dl.reqDue;
    }
    add('purchases', `Make ${purch.count} debit card purchases${purch.min ? ' (check the minimum each)' : ''}`, due, done.purchases,
      {count: purch.count, made: a.purchasesMade || 0, min: purch.count * (purch.min ? M.purchaseMin : M.purchase)});
  }
  if(dl.reqDue) add('req', `Confirm every requirement is met by ${fmtDate(dl.reqDue)}`, shiftISO(dl.reqDue, -7), done.req);
  const S = rankSettings(), r = rankOffer(a);
  // The monthly fee: when the plan is to meet the waiver, a reminder for each
  // month it takes a deposit, purchases or other activity, until closing.
  const fee = a.fee || {}, w = r.feeAvoid;
  if(w && (fee.monthly || 0) > 0){
    if(w.type === 'deposit'){
      (r.extraDeps || []).forEach(x => {
        const m = Math.max(0, Math.ceil(x.day / 30) - 1);
        add('fee:' + m, `Deposit ${dollars(x.amt)} to skip the monthly fee`, shiftISO(opened, Math.max(0, x.day - 7)), done['fee:' + m], {min: M.transfer});
      });
    } else if(w.type === 'purchases' || w.type === 'activity'){
      const months = Math.ceil(r.closeDay / 30), each = w.type === 'purchases' ? (w.minAmount ? M.purchaseMin : M.purchase) : M.purchaseMin;
      for(let m = fee.graceMonths || 0; m < months; m++){
        add('fee:' + m, `Skip the monthly fee: ${avoidLabel(w)} (month ${m + 1})`, shiftISO(opened, 30 * m + 21), done['fee:' + m], {min: (w.count || 0) * each});
      }
    }
  }
  // The bonus check falls at the end of the payout range.
  const bonusDue = shiftISO(opened, (a.daysToCompleteReq > 0 ? a.daysToCompleteReq : 90) + (S.bonusPostDays || 0));
  add('bonus', "Check the bonus posted, and ask the bank if it hasn't", bonusDue, d.bonusPaidOut);
  const closeOn = d.closed || shiftISO(opened, r.closeDay);
  // Moving money out follows the ranking's pick: sweeping early gets its own
  // reminder on the earliest safe day; leaving it in folds it into closing.
  let fold = r.mode !== 'sweep';
  // "Transfer money" on the account page records the money as moved even when
  // the plan folds it into closing; then it's its own step, and closing is just closing.
  if(fold && done.moveOut){
    add('moveOut', 'Transfer money to your main bank account', closeOn, done.moveOut, {min: M.transfer});
    fold = false;
  } else if(!fold){
    const lastDD = (a.ddPlan || []).map(x => x.payrollDate).filter(Boolean).sort().pop() || d.firstDD || opened;
    let outOn = dl.minBalUntil && dl.minBalUntil > lastDD ? dl.minBalUntil : lastDD;
    if(outOn > closeOn) outOn = closeOn;
    const keep = r.feeBal > 0 ? `, leaving ${dollars(r.feeBal)} so there's no fee` : '';
    add('moveOut', `Transfer money to your main bank account${keep}`, outOn, done.moveOut, {min: M.transfer});
  }
  // The close date is the earliest day closing costs nothing back.
  add('close', fold ? 'Transfer money to your main bank account, then close the account' : 'Close the account', closeOn,
    a.status === 'closed' ? (d.closed || opened) : null, {min: M.close + (fold ? M.transfer : 0)});
  return steps;
}
// Steps still to do across open and planned accounts. Opening and a typed close
// date have their own cards on Today, so they're left out here.
export function openSteps(){
  const out = [];
  accounts.forEach(a => {
    if(!a || (a.status !== 'open' && a.status !== 'planned')) return;
    accountSteps(a).forEach(st => {
      if(st.done || !st.due || st.id === 'open' || st.due < STEPS_FROM) return;
      if(st.id === 'close' && a.dates.closed) return;
      out.push({...st, account: a});
    });
  });
  return out.sort((x, y) => x.due.localeCompare(y.due));
}
export async function markStep(el, accountId, stepId){
  const a = accounts.find(x => x.id === accountId);
  if(!a) return;
  const today = todayISO();
  if(stepId === 'open'){ if(a.status !== 'planned') return; a.status = 'open'; a.dates.opened = today; }
  else if(stepId === 'bonus'){ a.dates.bonusPaidOut = today; fillReopenAfter(a); }
  else if(stepId === 'close'){
    if(!await confirmModal(`Close ${esc(a.institution)}? Status will be set to closed.`, 'Close Account', true)) return;
    a.status = 'closed'; if(!a.dates.closed) a.dates.closed = today; fillReopenAfter(a);
  }
  else if(stepId.startsWith('dd:')){
    const x = (a.ddPlan || []).find(y => y.payrollDate === stepId.slice(3));
    if(!x) return;
    x.received = today;
    if(!a.dates.firstDD || x.payrollDate < a.dates.firstDD) a.dates.firstDD = x.payrollDate;
  }
  else {
    a.stepsDone = {...(a.stepsDone || {}), [stepId]: today};
    if(stepId === 'dd' && !a.dates.firstDD) a.dates.firstDD = today;
  }
  await saveAccounts('Step done: ' + a.institution);
  if(editingId === accountId) render_detail();
  else settleRow(el, 'Done');
  render_today_badge();
}
export async function undoStep(el, accountId, stepId){
  const a = accounts.find(x => x.id === accountId);
  if(!a) return;
  if(stepId.startsWith('dd:')){
    const x = (a.ddPlan || []).find(y => y.payrollDate === stepId.slice(3));
    if(x) delete x.received;
  } else {
    if(a.stepsDone) delete a.stepsDone[stepId];
    if(a.tasks && a.tasks[stepId]) a.tasks[stepId] = false;
  }
  await saveAccounts('Step undone: ' + a.institution);
  render_detail();
}
export async function addPurchase(el, accountId, delta){
  const a = accounts.find(x => x.id === accountId);
  if(!a) return;
  const need = bonusPurchases(a).count;
  a.purchasesMade = Math.max(0, (a.purchasesMade || 0) + (Number(delta) || 1));
  const stepsDone = {...(a.stepsDone || {})};
  if(need && a.purchasesMade >= need){ if(!stepsDone.purchases) stepsDone.purchases = todayISO(); }
  else delete stepsDone.purchases;
  a.stepsDone = stepsDone;
  await saveAccounts('Purchases: ' + a.institution);
  if(editingId === accountId) render_detail(); else render_today();
}
export function setDDMethod(el, accountId){
  const a = accounts.find(x => x.id === accountId);
  if(!a) return;
  const v = el.value;
  if(v === 'switch' || v === 'manual') a.ddMethod = v; else delete a.ddMethod;
  saveAccounts('DD method: ' + a.institution).then(() => render_detail()).catch(reportSaveError);
}
export function stepWhen(st, today){
  if(st.done) return `done ${fmtDate(st.done)}`;
  if(!st.due) return 'any time';
  if(st.due < STEPS_FROM) return `was due ${fmtDate(st.due)}`;
  const n = isoDiff(today, st.due);
  return n < 0 ? `${-n === 1 ? '1 day' : -n + ' days'} overdue` : n === 0 ? 'today' : n === 1 ? 'tomorrow' : `by ${fmtDate(st.due)}`;
}
// The account page's checklist (Isaiah's account page, Dec 6): what's next on
// top, each with a round check; finished steps fold under "N done". Every
// step stays in the page (the done ones inside the fold), each a .step-row.
export function todoListHTML(a){
  const today = todayISO();
  const steps = accountSteps(a);
  if(!steps.length) return '';
  const next = steps.filter(st => !st.done), done = steps.filter(st => st.done);
  const row = st => {
    const late = !st.done && st.due && st.due < today && st.due >= STEPS_FROM;
    const lab = esc(st.label);
    let check;
    if(st.done){
      if(st.id === 'open' || st.id === 'bonus' || st.id === 'close') check = `<span class="step-check on" aria-hidden="true">✓</span>`;
      else if(st.id === 'purchases') check = `<button class="step-check on" data-action="addPurchase" data-a1="${esc(a.id)}" data-a2="-1" aria-label="Take back a purchase">✓</button>`;
      else check = `<button class="step-check on" data-action="undoStep" data-a1="${esc(a.id)}" data-a2="${esc(st.id)}" aria-label="Undo: ${lab}">✓</button>`;
    }
    else if(st.id === 'close') check = `<button class="step-check" data-action="closeAccountDetail" aria-label="Done: ${lab}"></button>`;
    else if(st.id === 'open' && a.status !== 'planned') check = `<span class="step-check" aria-hidden="true"></span>`;
    else check = `<button class="step-check" data-action="markStep" data-a1="${esc(a.id)}" data-a2="${esc(st.id)}" aria-label="Done: ${lab}"></button>`;
    const bits = [];
    if(st.id === 'purchases') bits.push(`${st.made} of ${st.count} made`);
    if(!st.done && st.min) bits.push(`about ${fmtMinutes(st.min)}`);
    const plus = !st.done && st.id === 'purchases'
      ? `<button class="sec step-btn" data-action="addPurchase" data-a1="${esc(a.id)}" data-a2="1" aria-label="Add a purchase">+1</button>` : '';
    let html = `<div class="step-row${st.done ? ' step-done' : ''}" data-step="${esc(st.id)}">${check}
      <div class="step-text"><span class="step-label">${lab}</span> <span class="step-when${late ? ' late' : ''}">${esc(stepWhen(st, today))}${bits.length ? `<span class="step-min"> · ${esc(bits.join(' · '))}</span>` : ''}</span></div>${plus}</div>`;
    if(st.pickMethod && !st.done){
      html += `<div class="step-sub"><select data-change="setDDMethod" data-a1="${esc(a.id)}" aria-label="How direct deposit is set up">
        <option value="">How is it set up?</option>
        ${Object.entries(DD_METHODS).map(([k, v]) => `<option value="${k}" ${a.ddMethod === k ? 'selected' : ''}>${esc(v)}</option>`).join('')}
      </select> <span class="step-hint">${a.ddMethod === 'switch' ? 'Deposits can start the next payday.' : `Payroll needs about ${clearDaysFor(a)} days to switch over.`}</span></div>`;
    }
    return html;
  };
  let html = `<div class="card steps-card todo-list"><div class="acct-sec">${next.length ? 'Next up' : 'All done'}</div>`;
  html += next.map(row).join('');
  if(done.length) html += `<details class="steps-done"><summary>${done.length} done</summary>${done.map(row).join('')}</details>`;
  return html + '</div>';
}

// ---- Declines (his ask, Dec 4) ----
// A declined application is kept as an account with status "declined", the
// date and the reason. Its retry date goes in dates.reopenAfter, so Today, the
// eligibility check and the daily email treat it like a reopen date.
// The months are suggestions to start from; the date can be changed.
export const DECLINE_REASONS = {
  chex: ['ChexSystems report, or too many recent accounts', 6],
  ews: ['Identity check or Early Warning', 3],
  credit: ['Credit check (too many inquiries)', 6],
  eligible: ['Not eligible (where you live, or membership)', null],
  other: ['Other or not told', 3],
};
export async function askDeclineReason(inst){
  const opts = Object.entries(DECLINE_REASONS).map(([k, [label, m]]) =>
    `<button class="sec" data-mval="${k}">${esc(label)}${m ? ` <span style="font-size:11px">(try again in ${m} months)</span>` : ''}</button>`).join('');
  const why = await modal(`<p><strong>Why was ${esc(inst)} declined?</strong></p>
    <p class="plan-text">The retry date is only a suggestion; you can change it after.</p>
    <div class="decline-reasons">${opts}</div>
    <div class="row" style="justify-content:flex-end"><button class="sec" data-mcancel>Cancel</button></div>`);
  return why && DECLINE_REASONS[why] ? why : null;
}
export function applyDecline(a, why){
  const today = todayISO();
  const months = DECLINE_REASONS[why][1];
  a.status = 'declined';
  a.declineReason = why;
  a.dates.declined = today;
  a.dates.reopenAfter = months ? addMonthsISO(today, months) : null;
  delete a.reopenAutoFrom;
  a.reopenAutoOff = true;   // the retry date is set by hand, never from the terms
}
export function declineToast(a){
  return a.institution + (a.dates.reopenAfter ? ' declined; try again from ' + fmtDate(a.dates.reopenAfter) : ' declined');
}
export async function markDeclined(){
  captureFields();
  const a = accounts.find(x => x.id === editingId);
  if(!a) return;
  const why = await askDeclineReason(a.institution);
  if(!why) return;
  applyDecline(a, why);
  await saveAccounts('Declined: ' + a.institution);
  toast(declineToast(a));
  render_detail();
}
export function declineCardHTML(a){
  if(a.status !== 'declined') return '';
  const r = DECLINE_REASONS[a.declineReason] || DECLINE_REASONS.other;
  return `<div class="card decline-card"><div class="card-header">Declined ${esc(fmtDate(a.dates.declined) || '')}</div>
    <p class="plan-text">${esc(r[0])}. ${a.dates.reopenAfter ? `Try again from ${esc(fmtDate(a.dates.reopenAfter))} (the date is on the Money tab).` : 'No retry date set.'}</p></div>`;
}
