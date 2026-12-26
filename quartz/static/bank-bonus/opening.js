// Bank Bonus Tracker: opening.js, one part of the app (app.js starts it).
import { esc } from '/static/shared/text.js';
import { accounts, config, offers } from './store.js';
import { $, fmtDate, modal, money, shiftISO, toast, todayISO, who } from './ui.js';
import { lastTab, openView, saveAccounts, show } from './load.js';
import { background, rerenderCurrent, undoable } from './sync.js';
import { eligibility, endsText, firstFit, offerPeople, planNow } from './rules.js';
import { movePlanned } from './accounts.js';
import { ddWindow, planDeposits } from './paycheck.js';
import { accountSteps, applyDecline, askDeclineReason, clearDaysFor, declineToast } from './steps.js';
import { bankPage, editOffer, findOffer, fmtMinutes, promoteOffer } from './offers.js';

// ---- Opening an account (Isaiah, Dec 5) ----
// Every way of opening one goes through the Opening Checklist: from an offer,
// from a planned account, and from Today. Nothing counts as opened until the
// bank approves it: Applied keeps it planned and asks again in 3 days, Approved
// opens it, Declined records why.
export const APPLIED_ASK_DAYS = 3;
// When to open (Isaiah, Dec 5): a dated window, not advice. The plan moves an
// opening later when your paychecks or cash can't start the deposits or the
// balance hold in time. A plan that counts on the offer coming back has nothing
// to say about this one, so then it's the first day it fits by itself.
// pending: the plan is still being worked out. none: no day fits before it ends.
export function openAdvice(o, person, today = todayISO()){
  const {P} = planNow(today);
  if(!P) return {pending: true, wait: false};
  const x = P.items.find(y => y.offer.id === o.id && y.person === person);
  let from = x && (!o.expires || x.open <= o.expires) ? x.open : null;
  if(!from){
    const f = person ? firstFit(o, person, today) : null;
    if(!f) return person ? {none: true, wait: false} : {wait: false};
    from = f.open;
  }
  if(from <= today) return {wait: false};
  const to = shiftISO(from, 14);
  return {wait: true, from, to: o.expires && to > o.expires ? o.expires : to};
}
// Payroll takes days to switch (Settings), and that time comes out of the
// window to meet the bonus. Says so when the deposits might not all land.
export function payrollWarn(o){
  const dd = o.directDepositTotal || 0;
  if(!dd) return '';
  const days = o.daysToCompleteReq || 90, interval = (config.paycheck || {}).intervalDays || 14;
  const nd = o.nbDeposits || (o.requiresMultipleDeposits ? 2 : 1);
  const clear = clearDaysFor({ddMethod: 'manual'});
  if(clear + (nd - 1) * interval <= days) return '';
  return `Payroll takes about ${clear} days to switch, so ${nd === 1 ? 'the deposit' : `all ${nd} deposits`} may not land within the ${days} days. Switching through the bank's app avoids that.`;
}
// The checklist itself. `t` has the terms (an offer, or a planned account with
// its own copy), `o` the offer they came from if it's still on file.
async function checklist(t, o, person, picked){
  const checked = [o && o.checked, o && o.source && o.source.read].filter(v => /^\d{4}-\d{2}-\d{2}$/.test(v || '')).sort().pop();
  const adv = o && t === o ? openAdvice(o, person) : {wait: false};
  const page = bankPage(t) || bankPage(o), warn = payrollWarn(t), ends = o ? endsText(o) : null;
  const dd = (t.directDepositTotal || 0) > 0;
  const radio = (v, label) => `<label><input type="radio" name="oc_dd" value="${v}" id="oc_dd_${v}"${picked === v ? ' checked' : ''}> ${label}</label>`;
  const res = await modal(`<h2>Open ${esc(t.institution)}</h2><div class="oc">
      ${who(person) ? `<p class="oc-sub">${who(person)}</p>` : ''}
      ${ends && ends.late ? `<p class="late">${esc(ends.late)}</p>` : ''}
      ${adv.wait ? `<p class="oc-wait">Open between ${esc(fmtDate(adv.from))} and ${esc(fmtDate(adv.to))}. Your paychecks or cash can't start this one sooner.</p>` : ''}
      ${o ? `<div class="oc-line"><span>${checked ? `Terms checked ${esc(fmtDate(checked))}` : 'Terms not checked yet'}</span><button class="sec" data-mval="terms">Edit terms</button></div>` : ''}
      ${dd ? `<fieldset class="oc-dd"><legend>How will you send part of your paycheck here?</legend>
        ${radio('switch', "Through the new bank's app")}${radio('manual', "Through my employer's payroll")}
        ${warn ? `<p class="oc-warn">${esc(warn)}</p>` : ''}</fieldset>` : ''}
      ${page ? `<a class="btn oc-go" href="${esc(page)}" target="_blank" rel="noopener noreferrer">Go to offer</a>` : `<a class="btn oc-go" href="${esc(findOffer(t))}" target="_blank" rel="noopener noreferrer">Find the offer</a>`}
      <p class="oc-outcome">When you've applied, come back and pick one</p>
      <div class="oc-btns"><button class="sec" data-mval="applied">Applied</button><button class="sec" data-mval="approved">Approved</button><button class="sec" data-mval="declined">Declined</button></div>
      ${t === o ? '<button class="link oc-plan" data-mval="plan">Not yet, plan it for later</button>' : ''}
    </div>`);
  const sel = document.querySelector('.modal-ov input[name="oc_dd"]:checked');
  return {res, ddMethod: sel ? sel.value : picked};
}
export async function openChecklist(offerId, person){
  let method;
  for(;;){
    const o = offers.find(x => x.id === offerId);
    if(!o) return;
    person = person || await pickPerson(o);
    if(!person) return;
    const {res, ddMethod} = await checklist(o, o, person, method);
    method = ddMethod;
    if(!res) return;
    if(res === 'terms'){ await editOffer(offerId); continue; }
    if(res === 'plan'){
      const adv = openAdvice(o, person), day = adv.wait ? adv.from : todayISO();
      const a = promoteOffer(offerId, 'planned', person, {ddMethod, dates: {plannedOpen: day}}, `${o.institution} planned for ${fmtDate(day)}`, x => fitDeposits(x));
      if(!a) return;
      openView({kind: 'account', id: a.id});
      return movePlanned(a.id);
    }
    if(res === 'applied'){
      const today = todayISO();
      const a = promoteOffer(offerId, 'planned', person, {ddMethod, dates: {applied: today, plannedOpen: shiftISO(today, APPLIED_ASK_DAYS)}}, appliedText(o.institution));
      return a && openView({kind: 'account', id: a.id});
    }
    if(res === 'declined'){
      const why = await askDeclineReason(o.institution);
      if(!why) continue;
      const said = {institution: o.institution, dates: {}};
      applyDecline(said, why);
      promoteOffer(offerId, 'declined', person, {ddMethod}, declineToast(said), x => applyDecline(x, why));
      return show(lastTab);
    }
    const a = promoteOffer(offerId, 'open', person, {ddMethod});
    if(a) await approvedFlow(a.id);
    return;
  }
}
const appliedText = bank => `Applied to ${bank}. You'll be asked in ${APPLIED_ASK_DAYS} days if they approved you.`;
// The same checklist for an account that's already planned.
export async function openPlanned(accountId){
  let method;
  for(;;){
    const a = accounts.find(x => x.id === accountId);
    if(!a || a.status !== 'planned') return;
    const o = offers.find(x => x.id === a.offerId);
    const {res, ddMethod} = await checklist(a, o, a.person, method || a.ddMethod);
    method = ddMethod;
    if(!res) return;
    if(res === 'terms'){ await editOffer(o.id); continue; }
    if(res === 'declined') return declineApplied(null, accountId);
    if(res === 'approved') return approveApplied(null, accountId, ddMethod);
    const today = todayISO();
    undoable(['db/accounts.json'], 'Applied: ' + a.institution, appliedText(a.institution), () => {
      if(ddMethod) a.ddMethod = ddMethod;
      Object.assign(a.dates, {applied: today, plannedOpen: shiftISO(today, APPLIED_ASK_DAYS)});
    });
    return rerenderCurrent();
  }
}
export async function pickPerson(offer){
  const people = offerPeople(offer);
  if(people.length === 1) return people[0];
  return modal(`<h2>Who is opening ${esc(offer.institution)}?</h2><div class="pick">${people.map(p => { const e = eligibility(offer, p);
    return `<button class="sec" data-mval="${esc(p)}">${esc(p)}<small${e.state === 'ok' ? '' : ' class="bad"'}>${esc(e.label)}</small></button>`; }).join('')}</div>`);
}
// The account needs part of your paychecks, so set them aside, unless the ones
// it has already fit the day it opened. Returns what won't fit, in words.
export function fitDeposits(a){
  const w = ddWindow(a), need = a.directDepositTotal || 0, plan = a.ddPlan || [];
  if(!need || !w) return '';
  const sum = plan.reduce((s, x) => s + (x.amount || 0), 0);
  const fits = sum + 0.005 >= need && plan.every(x => x.received || !x.auto || (x.payrollDate >= w.first && (!w.end || x.payrollDate <= w.end)));
  if(fits) return '';
  const short = planDeposits(a).short.find(x => x.account === a);
  return short ? `Only ${money(need - short.amount)} of ${money(need)} fits before the deadline` : '';
}
// Approved: the opened date (today unless changed) and the opening steps. Saving
// with some left says they'll be on Today.
export async function approvedFlow(accountId){
  let ticks = null, openedOn = null;
  for(;;){
    const a = accounts.find(x => x.id === accountId);
    if(!a) return;
    const steps = accountSteps(a).filter(s => s.opening);
    if(!ticks) ticks = Object.fromEntries(steps.map(s => [s.id, !!s.done]));
    const opened = openedOn || a.dates.opened || todayISO();
    const res = await modal(`<h2>${esc(a.institution)} is open</h2><div class="oc">
      <p class="oc-sub">${who(a.person)} Tick what's already done.</p>
      <label class="label" for="oc_opened">Opened</label>
      <input type="date" id="oc_opened" value="${esc(opened)}">
      <div class="oc-list">${steps.map(s => `<label class="oc-item"><input type="checkbox" id="oc_${esc(s.id)}"${ticks[s.id] ? ' checked' : ''}> <span>${esc(s.label)}</span></label>`).join('')}</div>
      <div class="m-foot"><button class="oc-save" data-mval="save">Save</button></div>
      </div>`);
    const date = ($('#oc_opened') || {}).value;
    steps.forEach(s => { const e = document.getElementById('oc_' + s.id); if(e) ticks[s.id] = e.checked; });
    if(/^\d{4}-\d{2}-\d{2}$/.test(date || '')) openedOn = date;
    // Closed without saving: it's still approved and open, with the steps left for Today.
    if(res !== 'save'){
      if(accounts.includes(a)){ fitDeposits(a); background(saveAccounts('Opened: ' + a.institution)); }
      return openView({kind: 'account', id: accountId});
    }
    const left = steps.filter(s => !ticks[s.id]);
    if(left.length){
      const go = await modal(`<h2>${left.length === 1 ? '1 opening step isn\'t' : `${left.length} opening steps aren't`} done</h2>
        <p class="soft">Saving now puts ${left.length === 1 ? 'it' : 'them'} on Today.</p>
        <div class="btns"><button class="sec" data-mval="finish">Finish them</button><button data-mval="save">Save anyway</button></div>`);
      if(go !== 'save') continue;
    }
    const cur = accounts.find(x => x.id === accountId);
    if(!cur) return;
    cur.dates.opened = openedOn || cur.dates.opened || todayISO();
    const doneMap = {...(cur.stepsDone || {})}, tasks = {...(cur.tasks || {})};
    steps.forEach(s => {
      if(ticks[s.id]){ if(!doneMap[s.id]) doneMap[s.id] = cur.dates.opened; }
      else { doneMap[s.id] = undefined; if(tasks[s.id]) tasks[s.id] = false; }
    });
    cur.stepsDone = JSON.parse(JSON.stringify(doneMap));
    cur.tasks = tasks;
    const short = fitDeposits(cur);
    background(saveAccounts('Opened: ' + cur.institution));
    openView({kind: 'account', id: accountId});
    return futureReminders(accountId, short);
  }
}
// Future Reminders (Isaiah, Dec 5): what's ahead for the account, soonest first,
// with a date and the time each takes. A date you change stays; the rest follow
// the terms.
export async function futureReminders(accountId, note = ''){
  const a = accounts.find(x => x.id === accountId);
  if(!a) return;
  const raw = Object.fromEntries(accountSteps(a, {raw: true}).map(s => [s.id, s.due]));
  const steps = accountSteps(a).filter(s => !s.done && !s.opening && s.id !== 'open' && s.due).sort((x, y) => x.due.localeCompare(y.due));
  if(!steps.length){ toast(a.institution + ' saved'); return; }
  const res = await modal(`<h2>What's ahead</h2>
    <p class="oc-sub">${esc(a.institution)} ${who(a.person)}</p>
    ${note ? `<p class="oc-wait late">${esc(note)}. Change the amounts on the Money tab, or ask the bank for more time.</p>` : ''}
    <p class="edit-hint">These come up on Today and in your alerts. Change a date and it stays put; the rest follow the terms.</p>
    <div class="fr-list">${steps.map((s, i) => `<div class="fr-row"><div class="fr-text"><span>${esc(s.label)}</span>${s.min ? `<span class="fr-min">about ${esc(fmtMinutes(s.min))}</span>` : ''}</div>
      <input type="date" id="fr_${i}" value="${esc(s.due)}" aria-label="${esc(s.label)}"></div>`).join('')}</div>
    <div class="btns"><button class="sec" data-action="addToCalendar" data-a1="${esc(accountId)}">Add to my phone's calendar</button><button data-mval="save">Done</button></div>`);
  if(res !== 'save') return;
  const cur = accounts.find(x => x.id === accountId);
  if(!cur) return;
  if(!(cur.stepsDone || {}).reminders){
    cur.stepsDone = {...(cur.stepsDone || {}), reminders: todayISO()};
    background(saveAccounts('Reminders: ' + cur.institution));
    rerenderCurrent();
  }
  const pins = {...(cur.stepDates || {})}, snoozed = {...(cur.snoozed || {})};
  let changed = false;
  steps.forEach((s, i) => {
    const v = ($('#fr_' + i) || {}).value;
    if(!/^\d{4}-\d{2}-\d{2}$/.test(v || '') || v === s.due) return;
    changed = true;
    pins[s.id] = v === raw[s.id] ? undefined : v;
    snoozed[s.id] = undefined;
  });
  if(changed){
    cur.stepDates = JSON.parse(JSON.stringify(pins));
    cur.snoozed = JSON.parse(JSON.stringify(snoozed));
    background(saveAccounts('Reminders: ' + cur.institution));
    rerenderCurrent();
  }
  toast(`Reminders set for ${cur.institution}`);
}
// The same dates as one calendar file, each at 9 AM with an alert, for anyone
// who doesn't get the morning email. The calendar keeps them; the app can't
// change them there later.
export function calendarFile(a, steps, stamp){
  const t = s => String(s).replace(/([\\,;])/g, '\\$1').replace(/\n/g, ' '), day = iso => iso.replace(/-/g, '');
  // Long lines are folded the way the format asks (75 bytes).
  const fold = l => { const out = []; let cur = '', size = 0; for(const ch of l){ const b = new TextEncoder().encode(ch).length; if(size + b > 73){ out.push(cur); cur = ' '; size = 1; } cur += ch; size += b; } return out.concat(cur).join('\r\n'); };
  const lines = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Bank Bonus Tracker//EN', ...steps.flatMap(s => ['BEGIN:VEVENT', `UID:${t(a.id)}-${t(s.id).replace(/[^\w-]/g, '-')}@bank-bonus`, `DTSTAMP:${stamp}`,
    `DTSTART:${day(s.due)}T090000`, `DTEND:${day(s.due)}T091500`, `SUMMARY:${t(a.institution)}: ${t(s.label)}`,
    'BEGIN:VALARM', 'ACTION:DISPLAY', `DESCRIPTION:${t(a.institution)}: ${t(s.label)}`, 'TRIGGER:PT0M', 'END:VALARM', 'END:VEVENT']), 'END:VCALENDAR'];
  return lines.map(fold).join('\r\n') + '\r\n';
}
export function addToCalendar(accountId){
  const a = accounts.find(x => x.id === accountId);
  if(!a) return;
  // The dates as they stand in the open dialog, changed ones included.
  const steps = accountSteps(a).filter(s => !s.done && !s.opening && s.id !== 'open' && s.due).sort((x, y) => x.due.localeCompare(y.due))
    .map((s, i) => { const v = ($('#fr_' + i) || {}).value; return /^\d{4}-\d{2}-\d{2}$/.test(v || '') ? {...s, due: v} : s; });
  const file = calendarFile(a, steps, new Date().toISOString().replace(/[-:]|\.\d+/g, ''));
  const link = document.createElement('a');
  link.href = URL.createObjectURL(new Blob([file], {type: 'text/calendar'}));
  link.download = 'bank-bonus-dates.ics';
  document.body.appendChild(link); link.click(); link.remove();
  setTimeout(() => URL.revokeObjectURL(link.href), 4000);
  toast('Open the file to add the dates');
}
// Put a step on Today off: it comes back on the day picked.
export async function snoozeStep(el, accountId, stepId){
  const a = accounts.find(x => x.id === accountId);
  if(!a) return;
  const today = todayISO(), day = n => shiftISO(today, n);
  const n = await modal(`<h2>Remind me again</h2><div class="pick">
    ${[[1, 'Tomorrow'], [3, 'In 3 days'], [7, 'In a week']].map(([k, l]) => `<button class="sec" data-mval="${k}">${l}<small>${esc(fmtDate(day(k)))}</small></button>`).join('')}</div>`);
  if(!n) return;
  undoable(['db/accounts.json'], 'Snoozed: ' + a.institution, `Back on ${fmtDate(day(Number(n)))}`, () => { a.snoozed = {...(a.snoozed || {}), [stepId]: day(Number(n))}; });
  rerenderCurrent();
}
// An application you're waiting on: Today asks whether the bank approved it.
export async function approveApplied(el, accountId, ddMethod){
  const a = accounts.find(x => x.id === accountId);
  if(!a || a.status !== 'planned') return;
  a.status = 'open';
  a.dates.opened = todayISO();
  if(ddMethod) a.ddMethod = ddMethod;
  background(saveAccounts('Approved: ' + a.institution));
  await approvedFlow(accountId);
}
export async function declineApplied(el, accountId){
  const a = accounts.find(x => x.id === accountId);
  if(!a || a.status !== 'planned') return;
  const why = await askDeclineReason(a.institution);
  if(!why || a.status !== 'planned') return;
  const said = {institution: a.institution, dates: {}};
  applyDecline(said, why);
  undoable(['db/accounts.json'], 'Declined: ' + a.institution, declineToast(said), () => applyDecline(a, why));
  rerenderCurrent();
}
