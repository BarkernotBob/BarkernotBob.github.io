// Bank Bonus Tracker: steps.js, one part of the app (app.js starts it).
import { esc } from '/static/shared/text.js';
import { accounts, config } from './store.js';
import { barHTML, fmtDate, foldHTML, modal, shiftISO, toast, todayISO } from './ui.js';
import { background, rerenderCurrent, undoable } from './sync.js';
import { saveAccounts } from './load.js';
import { addMonthsISO, avoidLabel, bonusPurchases, deadlinesFor, dollars, fillReopenAfter, isoDiff, rankOffer, rankSettings, timeOverrides } from './rules.js';
import { openPlanned } from './opening.js';
import { cap, settleRow } from './today.js';
import { fmtMinutes } from './offers.js';
import { ddWindow } from './paycheck.js';
import { closeAccount, drawSummary, render_detail } from './detail.js';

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
// An open account with no bonus coming: it's on file so the app doesn't suggest
// a bank that person already has, and there's nothing to do for it.
export const justHere = a => a.status === 'open' && !a.bonus && !a.referralValue && !a.offerId;
// The last day the bonus should be in, when the terms name a number of days
// ("75-135 days", "Within 30 days after requirements are met"). Counted from
// opening, or from the requirement deadline when that's what the terms count from.
export function bonusBy(a){
  const t = String(a.bonusTiming || ''), opened = a.dates.opened;
  if(!opened || !t) return null;
  const plain = /^\s*(?:\d+(?:\.0)?)(?:\s*-\s*\d+)?\s*$/.test(t);
  if(!plain && !/\b(?:days|weeks)\b/i.test(t)) return null;
  const nums = [...t.replace(/\d+-day\b/g, '').matchAll(/(\d+)(?!\d*(?:st|nd|rd|th)\b)/g)].map(m => +m[1]);
  const after = /(\d+) days? after day (\d+)/i.exec(t);
  const most = after ? +after[1] + +after[2] : Math.max(0, ...nums.filter(n => n <= 400)) * (/weeks/i.test(t) ? 7 : /business days/i.test(t) ? 1.4 : 1);
  if(!most) return null;
  const opening = after || plain || /open|membership/i.test(t) || !/after|requirement|\bmet\b|meeting|complet|finish|qualif|deposit|later/i.test(t);
  return shiftISO(opening || !(a.daysToCompleteReq > 0) ? opened : shiftISO(opened, a.daysToCompleteReq), Math.ceil(most));
}
// An account's steps: the opening checklist, then the future reminders
// (Isaiah, Dec 5). Requirement reminders go by the account's exact terms and
// stop once marked done. A date typed on the Future Reminders page stays put
// (stepDates); the rest follow the terms. Snooze moves a step to a later day.
// opts.raw leaves out typed dates and snoozes (the dates the terms give).
export function accountSteps(a, opts = {}){
  if(!a || !a.dates || a.status === 'declined' || justHere(a)) return [];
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
    const landed = (a.ddPlan || []).filter(x => x.received).map(x => x.received).sort()[0];
    add('ddSetup', label, opened, old('ddSetup') || landed, {pickMethod: true, opening: true});
  }
  add('documented', "Check these terms match the bank's", soon, old('documented'), {opening: true});
  add('reminders', 'Set the reminders you need', soon, old('reminders'), {opening: true});
  add('hub', 'Link your everyday bank, so you can move money out', soon, done.hub, {opening: true, min: M.transfer});

  if(dd){
    const plan = (a.ddPlan || []).filter(x => x.payrollDate).sort((x, y) => x.payrollDate.localeCompare(y.payrollDate));
    // Once the whole amount is in, the paydays left over have nothing to check.
    const all = plan.reduce((s, x) => s + (x.received ? x.amount || 0 : 0), 0) + 0.005 >= a.directDepositTotal;
    if(plan.length) plan.filter(x => x.received || !all).forEach(x => add('dd:' + x.payrollDate, `Check that ${dollars(x.amount)} of your ${fmtDate(x.payrollDate)} paycheck landed`, x.payrollDate, x.received, {dd: x.payrollDate}));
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
    add('purchases', `Make ${purch.count} debit card purchases${dl.reqDue ? ` by ${fmtDate(dl.reqDue)}` : ''}${purch.min ? ' (check the minimum each)' : ''}`, due, done.purchases,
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
  const guess = shiftISO(opened, (a.daysToCompleteReq > 0 ? a.daysToCompleteReq : 90) + (S.bonusPostDays || 0)), says = bonusBy(a);
  add('bonus', `Get your ${a.bonus ? dollars(a.bonus) + ' ' : ''}bonus. If it's late, ask the bank`, says && says > guess ? says : guess, d.bonusPaidOut);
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
  // The close date is the earliest day closing costs nothing back. Until the
  // bonus is in there is no date: closing first can lose it.
  const waits = !!(a.bonus || a.referralValue) && !d.bonusPaidOut && a.status === 'open';
  const last = [dd ? 'turn off the direct deposit' : '', fold ? (dd ? 'move your money out' : 'transfer money to your main bank account') : ''].filter(Boolean);
  add('close', cap(last.length ? `${last.join(', ')}, then close the account` : 'close the account'), waits ? null : closeOn,
    a.status === 'closed' ? (d.closed || opened) : null, {min: M.close + (fold ? M.transfer : 0), waits});
  // The bonus is in, so what was only there to earn it is off the list.
  return d.bonusPaidOut ? steps.filter(s => s.done || !/^(?:purchases|req|fund|ddSetup|dd(?::.*)?)$/.test(s.id)) : steps;
}
// How far along an open account is, as the parts of a bar: its deposits landed
// toward what the bonus needs, or its steps when it needs none. Null when there's
// nothing to measure, or nothing left to: a paid bonus doesn't need a loud line.
export function accountFill(a){
  if(!a || !a.dates || a.status !== 'open') return null;
  if(a.dates.bonusPaidOut && a.dates.bonusPaidOut <= todayISO()) return null;
  const total = a.directDepositTotal || 0;
  if(total > 0){
    const plan = (a.ddPlan || []).filter(x => x.amount > 0).sort((x, y) => (y.received ? 1 : 0) - (x.received ? 1 : 0) || String(x.payrollDate).localeCompare(String(y.payrollDate)));
    const parts = [];
    let left = total;
    plan.forEach(x => { const n = Math.min(left, x.amount); left -= n; if(n > 0) parts.push({n, on: !!x.received}); });
    return left > 0.004 ? [...parts, {n: left}] : parts;
  }
  if(!a.dates.opened) return null;
  const steps = accountSteps(a);
  if(!steps.length) return null;
  return steps.map(st => ({n: 1, on: !!st.done})).sort((x, y) => (y.on ? 1 : 0) - (x.on ? 1 : 0));
}
// The same thing in words, so the line is never a guess.
export function fillSays(a){
  const parts = accountFill(a);
  if(!parts) return '';
  const on = parts.filter(x => x.on).reduce((s, x) => s + x.n, 0);
  return a.directDepositTotal > 0 ? `${dollars(on)} of ${dollars(a.directDepositTotal)} in` : `${on} of ${parts.length} steps done`;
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
// Done, or not done after all. The row keeps its place either way: on the
// account page the circle fills, on Today the row settles.
function flip(el, done){
  const row = el && el.closest('.step-row');
  if(!row) return settleRow(el, 'Done');
  row.classList.toggle('step-done', done);
  el.classList.toggle('on', done);
  el.textContent = done ? '✓' : '';
  el.dataset.action = done ? 'undoStep' : 'markStep';
  const when = row.querySelector('.step-when');
  if(when && done) when.textContent = 'Done today';
  if(when) when.classList.remove('late');
}
export function markStep(el, accountId, stepId){
  const a = accounts.find(x => x.id === accountId);
  if(!a) return;
  if(stepId === 'open') return openPlanned(accountId);
  if(stepId === 'close') return closeAccount(el, accountId);
  const today = todayISO(), x = stepId.startsWith('dd:') ? (a.ddPlan || []).find(y => y.payrollDate === stepId.slice(3)) : null;
  if(stepId.startsWith('dd:') && !x) return;
  if(x && x.payrollDate > shiftISO(today, 3)){ toast(`That paycheck isn't until ${fmtDate(x.payrollDate)}`); return; }
  const label = accountSteps(a).find(s => s.id === stepId);
  undoable(['db/accounts.json'], 'Step done: ' + a.institution, stepId === 'bonus' ? `${a.institution} paid you ${dollars(a.bonus)}` : 'Done: ' + (label ? label.label : a.institution), () => {
    if(stepId === 'bonus'){ a.dates.bonusPaidOut = today; fillReopenAfter(a); }
    else if(x){
      x.received = today;
      if(!a.dates.firstDD || x.payrollDate < a.dates.firstDD) a.dates.firstDD = x.payrollDate;
    } else {
      a.stepsDone = {...(a.stepsDone || {}), [stepId]: today};
      if(stepId === 'dd' && !a.dates.firstDD) a.dates.firstDD = today;
    }
  });
  flip(el, true);
  drawSummary(a);
}
export function undoStep(el, accountId, stepId){
  const a = accounts.find(x => x.id === accountId);
  if(!a) return;
  const was = accountSteps(a).find(x => x.id === stepId);
  if(stepId === 'bonus'){ a.dates.bonusPaidOut = null; fillReopenAfter(a); }
  else if(stepId.startsWith('dd:')){
    const x = (a.ddPlan || []).find(y => y.payrollDate === stepId.slice(3));
    if(x) delete x.received;
  } else {
    if(a.stepsDone) delete a.stepsDone[stepId];
    if(a.tasks && a.tasks[stepId]) a.tasks[stepId] = false;
  }
  flip(el, false);
  const st = accountSteps(a).find(x => x.id === stepId), when = el.closest('.step-row').querySelector('.step-when');
  if(st && when) when.textContent = cap(stepWhen(st, todayISO()));
  drawSummary(a);
  background(saveAccounts('Step undone: ' + a.institution));
  if(was) toast('Not done: ' + was.label);
}
export function addPurchase(el, accountId, delta){
  const a = accounts.find(x => x.id === accountId);
  if(!a) return;
  const need = bonusPurchases(a).count, made = Math.max(0, (a.purchasesMade || 0) + (Number(delta) || 1)), full = need && made >= need;
  undoable(['db/accounts.json'], 'Purchases: ' + a.institution, need ? `${made} of ${need} purchases made` : `${made} made`, () => {
    a.purchasesMade = made;
    const stepsDone = {...(a.stepsDone || {})};
    if(full){ if(!stepsDone.purchases) stepsDone.purchases = todayISO(); }
    else delete stepsDone.purchases;
    a.stepsDone = stepsDone;
  });
  if(full && el && el.closest('.item')) settleRow(el, 'Done'); else rerenderCurrent();
}
export function setDDMethod(el, accountId){
  const a = accounts.find(x => x.id === accountId);
  if(!a) return;
  const v = el.value;
  if(v === 'switch' || v === 'manual') a.ddMethod = v; else delete a.ddMethod;
  render_detail();
  background(saveAccounts('DD method: ' + a.institution));
}
export function stepWhen(st, today){
  if(st.done) return `done ${fmtDate(st.done)}`;
  if(st.waits && !st.due) return 'once the bonus is in';
  if(st.id === 'purchases') return `${st.made} of ${st.count} made`;   // its date only decides when it comes up
  if(!st.due) return 'any time';
  if(st.due < STEPS_FROM) return `was due ${fmtDate(st.due)}`;
  const n = isoDiff(today, st.due);
  return n < 0 ? `${-n === 1 ? '1 day' : -n + ' days'} overdue` : n === 0 ? 'today' : n === 1 ? 'tomorrow' : `by ${fmtDate(st.due)}`;
}
// The account page's checklist (Isaiah's account page, Dec 6): what's next on
// top, each with a round check; finished steps fold under "Done". Every step
// stays in the page (the done ones inside the fold), each a .step-row.
export function todoListHTML(a){
  const today = todayISO(), steps = accountSteps(a);
  if(justHere(a)) return a.closeSoon ? '<p class="empty">You\'re planning to close this one.</p>' : '<p class="empty">Nothing to do. It\'s here so the app doesn\'t suggest a bank you already have.</p>';
  if(!steps.length) return '';
  const next = steps.filter(st => !st.done), done = steps.filter(st => st.done);
  const row = st => {
    const late = !st.done && st.due && st.due < today && st.due >= STEPS_FROM, lab = esc(st.label), id = esc(a.id);
    let check;
    if(st.id === 'open' || st.id === 'close') check = st.done || (st.id === 'open' && a.status !== 'planned') ? `<span class="step-check${st.done ? ' on' : ''}" aria-hidden="true">${st.done ? '✓' : ''}</span>`
      : `<button class="step-check" data-action="markStep" data-a1="${id}" data-a2="${esc(st.id)}" aria-label="${lab}"></button>`;
    else if(st.done && st.id === 'purchases') check = `<button class="step-check on" data-action="addPurchase" data-a1="${id}" data-a2="-1" aria-label="Take back a purchase">✓</button>`;
    else check = st.done ? `<button class="step-check on" data-action="undoStep" data-a1="${id}" data-a2="${esc(st.id)}" aria-label="Not done: ${lab}">✓</button>`
      : `<button class="step-check" data-action="markStep" data-a1="${id}" data-a2="${esc(st.id)}" aria-label="Done: ${lab}"></button>`;
    const bits = [cap(stepWhen(st, today))];
    if(st.done && st.id === 'purchases') bits.push(`${st.made} of ${st.count} made`);
    if(!st.done && st.min) bits.push(`about ${fmtMinutes(st.min)}`);
    const plus = !st.done && st.id === 'purchases' ? `<button class="sec" data-action="addPurchase" data-a1="${id}" data-a2="1" aria-label="Add a purchase">+1</button>` : '';
    let html = `<div class="step-row${st.done ? ' step-done' : ''}" data-step="${esc(st.id)}">${check}
      <div class="step-text"><span class="step-label">${lab}</span><span class="step-when${late ? ' late' : ''}">${esc(bits.join(', '))}</span></div>${plus}</div>`;
    if(st.pickMethod && !st.done){
      html += `<div class="step-sub"><select data-change="setDDMethod" data-a1="${id}" aria-label="How direct deposit is set up">
        <option value="">How is it set up?</option>
        ${Object.entries(DD_METHODS).map(([k, v]) => `<option value="${k}" ${a.ddMethod === k ? 'selected' : ''}>${esc(v)}</option>`).join('')}
      </select> <span class="soft sm">${a.ddMethod === 'switch' ? 'Deposits can start the next payday.' : `Payroll needs about ${clearDaysFor(a)} days to switch over.`}</span></div>`;
    }
    return html;
  };
  // Closed: whatever wasn't ticked no longer matters.
  if(a.status === 'closed') return `<div class="todo-list"><p class="empty">${a.dates.bonusPaidOut && a.bonus ? `All done. You made ${esc(dollars(a.bonus))}.` : a.bonus ? 'Closed. No bonus recorded.' : 'Closed.'}</p>${done.length ? foldHTML('steps', 'Done', done.length, done.map(row).join('')) : ''}</div>`;
  return `<div class="todo-list"><div class="step-sum">${stepSumHTML(a)}</div>${next.map(row).join('') || '<p class="empty">Everything is done.</p>'}${done.length ? foldHTML('steps', 'Done', done.length, done.map(row).join('')) : ''}</div>`;
}

// How many steps are done, and the bar for it. Redrawn on its own when one is
// ticked (drawSummary), so the row under the finger stays put.
export function stepSumHTML(a){
  const steps = accountSteps(a), on = steps.filter(st => st.done), mins = steps.reduce((s, st) => s + (st.done ? 0 : st.min || 0), 0);
  return `<div class="d-line"><span>${on.length} of ${steps.length} steps done</span><span class="soft">${mins ? `About ${fmtMinutes(mins)} left` : ''}</span></div>${barHTML(steps.map(st => ({n: 1, on: !!st.done})).sort((x, y) => (y.on ? 1 : 0) - (x.on ? 1 : 0)))}`;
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
  const why = await modal(`<h2>Why was ${esc(inst)} declined?</h2>
    <p class="soft">This sets when to try again. You can change the date after.</p>
    <div class="pick">${Object.entries(DECLINE_REASONS).map(([k, [label, m]]) =>
      `<button class="sec" data-mval="${k}">${esc(label)}<small>${m ? `${m} months` : 'no date'}</small></button>`).join('')}</div>`);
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
  return a.institution + ' declined.' + (a.dates.reopenAfter ? ' Try again from ' + fmtDate(a.dates.reopenAfter) : '');
}
export function declineCardHTML(a){
  if(a.status !== 'declined') return '';
  const r = DECLINE_REASONS[a.declineReason] || DECLINE_REASONS.other;
  return `<p class="d-note">${esc(r[0])}. ${a.dates.reopenAfter ? `Try again from ${esc(fmtDate(a.dates.reopenAfter))}.` : 'No date set to try again.'}</p>`;
}
