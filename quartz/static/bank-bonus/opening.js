// Bank Bonus Tracker: opening.js, one part of the app (app.js starts it).
import { esc } from '/static/shared/text.js';
import { accounts, config, offers } from './store.js';
import { $, el, fmtDate, modal, shiftISO, toast, todayISO } from './ui.js';
import { afterAccountsSaved, saveAccounts } from './load.js';
import { buildPlan, eligibility, offerPeople } from './rules.js';
import { accountSteps, applyDecline, askDeclineReason, clearDaysFor, declineToast } from './steps.js';
import { render_today, render_today_badge } from './today.js';
import { bankPage, editOffer, fmtMinutes, promoteOffer } from './offers.js';
import { editingId, render_detail } from './detail.js';

// ---- Opening an offer (Isaiah, Dec 5) ----
// Open on an offer card brings up the Opening Checklist. Nothing counts as
// opened until the bank approves it: Applied keeps it planned and asks again in
// 3 days, Approved opens it, Declined records why.
export const APPLIED_ASK_DAYS = 3;
// When to open (Isaiah, Dec 5): a dated window, not advice. The plan moves an
// opening later when your paychecks or float can't start the deposits or the
// balance hold in time.
export function openAdvice(o, person, today = todayISO()){
  const x = (buildPlan().items || []).find(y => y.offer.id === o.id && y.person === person);
  if(x && x.open > today) return {wait: true, from: x.open, to: shiftISO(x.open, 14)};
  return {wait: false};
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
export async function openChecklist(offerId, person){
  for(;;){
    const o = offers.find(x => x.id === offerId);
    if(!o) return;
    const who = person || await pickPerson(o);
    if(!who) return;
    person = who;
    const reviewed = [o.checked, o.source && o.source.read].filter(v => /^\d{4}-\d{2}-\d{2}$/.test(v || '')).sort().pop();
    const adv = openAdvice(o, who);
    const page = bankPage(o);
    const warn = payrollWarn(o);
    const dd = (o.directDepositTotal || 0) > 0;
    const res = await modal(`
      <div class="oc">
      <h2 class="oc-title">Opening Checklist</h2>
      <p class="oc-sub">${esc(o.institution)} for ${esc(who)} · not opened yet</p>
      ${adv.wait ? `<p class="oc-wait">Open between ${esc(fmtDate(adv.from))} &amp; ${esc(fmtDate(adv.to))}. Your paychecks or float can't start this one sooner.</p>` : ''}
      <div class="oc-line"><span>${reviewed ? `Terms reviewed ${esc(fmtDate(reviewed))}` : 'Terms not reviewed yet'}</span><button class="sec" data-mval="terms">Review terms</button></div>
      ${dd ? `<fieldset class="oc-dd"><legend>How will you switch your direct deposit?</legend>
        <label><input type="radio" name="oc_dd" value="switch" id="oc_dd_switch"> Through the new bank's app</label>
        <label><input type="radio" name="oc_dd" value="manual" id="oc_dd_manual"> Through my employer's payroll</label>
        ${warn ? `<p class="oc-warn">${esc(warn)}</p>` : ''}</fieldset>` : ''}
      ${page ? `<a class="btn" href="${esc(page)}" target="_blank" rel="noopener noreferrer" data-stop>Go to offer</a>` : `<p class="edit-hint">No link to the bank's offer page yet.</p>`}
      <div class="label oc-outcome">How did it go?</div>
      <div class="oc-btns"><button class="sec" data-mval="applied">Applied</button><button data-mval="approved">Approved</button><button class="sec" data-mval="declined">Declined</button></div>
      </div>`);
    if(!res) return;
    const picked = document.querySelector('.modal-ov input[name="oc_dd"]:checked');
    const ddMethod = picked ? picked.value : undefined;
    if(res === 'terms'){ await editOffer(offerId); continue; }
    const today = todayISO();
    if(res === 'applied'){
      await promoteOffer(offerId, 'planned', who, {ddMethod, dates: {applied: today, plannedOpen: shiftISO(today, APPLIED_ASK_DAYS)}},
        `${o.institution} applied for ${who}. You'll be asked in ${APPLIED_ASK_DAYS} days if they approved you.`);
      return;
    }
    if(res === 'declined'){
      const why = await askDeclineReason(o.institution);
      if(!why) continue;
      const a = await promoteOffer(offerId, 'declined', who, {ddMethod}, null, x => applyDecline(x, why));
      if(a) toast(declineToast(a));
      return;
    }
    if(res === 'approved'){
      const a = await promoteOffer(offerId, 'open', who, {ddMethod});
      if(a) await approvedFlow(a.id);
      return;
    }
  }
}
export async function pickPerson(offer){
  const personList = offerPeople(offer)
    .map(p => { const e = eligibility(offer, p);
      return `<button ${e.state === 'ok' ? '' : 'class="sec" '}data-mval="${esc(p)}">${esc(p)}${e.state === 'ok' ? '' : ` <span style="font-size:11px">(${esc(e.label)})</span>`}</button>`; })
    .join('');
  return modal(`<p><strong>Who is opening ${esc(offer.institution)}?</strong></p><div class="row">${personList}</div>`);
}
// Approved: the opened date (today unless changed) and the opening steps. Save
// turns orange while any are open, and asks before leaving them for Today.
export async function approvedFlow(accountId){
  let ticks = null, openedOn = null;
  for(;;){
    const a = accounts.find(x => x.id === accountId);
    if(!a) return;
    const steps = accountSteps(a).filter(s => s.opening);
    if(!ticks) ticks = Object.fromEntries(steps.map(s => [s.id, !!s.done]));
    const opened = openedOn || a.dates.opened || todayISO();
    const res = await modal(`
      <div class="oc">
      <h2 class="oc-title">Opening Checklist</h2>
      <p class="oc-sub">${esc(a.institution)} for ${esc(a.person)}</p>
      <div class="label">Opened</div>
      <input type="date" id="oc_opened" value="${esc(opened)}" style="width:100%;margin-bottom:12px">
      <div class="oc-list">${steps.map(s => `<label class="oc-item"><input type="checkbox" class="checkbox" id="oc_${esc(s.id)}"${ticks[s.id] ? ' checked' : ''}> <span>${esc(s.label)}</span></label>`).join('')}</div>
      <div class="row edit-btns"><span class="edit-gap"></span><button class="oc-save" data-mval="save">Save</button></div>
      </div>`);
    const date = ($('#oc_opened') || {}).value;
    steps.forEach(s => { const el = document.getElementById('oc_' + s.id); if(el) ticks[s.id] = el.checked; });
    if(/^\d{4}-\d{2}-\d{2}$/.test(date || '')) openedOn = date;
    if(res !== 'save'){
      // Closed without saving: it's still approved and open, with the steps left for Today.
      return;
    }
    const left = steps.filter(s => !ticks[s.id]);
    if(left.length){
      const go = await modal(`<p><strong>${left.length === 1 ? '1 opening step isn\'t' : `${left.length} opening steps aren't`} done</strong></p>
        <p class="plan-text">Saving now puts ${left.length === 1 ? 'it' : 'them'} on Today.</p>
        <div class="row"><button class="sec" data-mval="finish">Finish them</button><button data-mval="save">Save anyway</button></div>`);
      if(go === 'finish' || !go) continue;
    }
    const cur = accounts.find(x => x.id === accountId);
    if(!cur) return;
    cur.dates.opened = openedOn || cur.dates.opened || todayISO();
    const doneMap = {...(cur.stepsDone || {})};
    steps.forEach(s => {
      if(ticks[s.id]){ if(!doneMap[s.id]) doneMap[s.id] = cur.dates.opened; }
      else { delete doneMap[s.id]; if(cur.tasks && cur.tasks[s.id]) cur.tasks[s.id] = false; }
    });
    cur.stepsDone = doneMap;
    await saveAccounts('Opened: ' + cur.institution);
    afterAccountsSaved();
    render_today();
    await futureReminders(accountId);
    return;
  }
}
// Future Reminders (Isaiah, Dec 5): what's ahead for the account, with a date
// and the time each takes. A date you change stays; the rest follow the terms.
export async function futureReminders(accountId){
  const a = accounts.find(x => x.id === accountId);
  if(!a) return;
  const raw = Object.fromEntries(accountSteps(a, {raw: true}).map(s => [s.id, s.due]));
  const steps = accountSteps(a).filter(s => !s.done && !s.opening && s.id !== 'open' && s.due);
  if(!steps.length){ toast(a.institution + ' saved'); return; }
  const res = await modal(`
    <h2 class="oc-title">Future Reminders</h2>
    <p class="oc-sub">${esc(a.institution)} for ${esc(a.person)}</p>
    <div class="fr-list">${steps.map((s, i) => `<div class="fr-row"><div class="fr-text"><span>${esc(s.label)}</span>${s.min ? `<span class="fr-min">about ${esc(fmtMinutes(s.min))}</span>` : ''}</div>
      <input type="date" id="fr_${i}" value="${esc(s.due)}" aria-label="${esc(s.label)}"></div>`).join('')}</div>
    <p class="edit-hint">Change a date and it stays put; the rest follow the terms.</p>
    <div class="row edit-btns"><span class="edit-gap"></span><button data-mval="save">Done</button></div>`);
  if(res !== 'save') return;
  const cur = accounts.find(x => x.id === accountId);
  if(!cur) return;
  const pins = {...(cur.stepDates || {})};
  let changed = false;
  steps.forEach((s, i) => {
    const v = ($('#fr_' + i) || {}).value;
    if(!/^\d{4}-\d{2}-\d{2}$/.test(v || '') || v === s.due) return;
    changed = true;
    if(v === raw[s.id]) delete pins[s.id]; else pins[s.id] = v;
    if(cur.snoozed) delete cur.snoozed[s.id];
  });
  if(changed){
    if(Object.keys(pins).length) cur.stepDates = pins; else delete cur.stepDates;
    await saveAccounts('Reminders: ' + cur.institution);
    render_today();
    if(editingId === accountId) render_detail();
  }
  toast(`Reminders set for ${cur.institution}`);
}
// Snooze a step on Today: it comes back on the day picked.
export async function snoozeStep(el, accountId, stepId){
  const a = accounts.find(x => x.id === accountId);
  if(!a) return;
  const n = await modal(`<p><strong>Remind me again</strong></p>
    <div class="row"><button class="sec" data-mval="1">Tomorrow</button><button class="sec" data-mval="3">In 3 days</button><button class="sec" data-mval="7">Next week</button></div>`);
  if(!n) return;
  a.snoozed = {...(a.snoozed || {}), [stepId]: shiftISO(todayISO(), Number(n))};
  await saveAccounts('Snoozed: ' + a.institution);
  render_today();
  render_today_badge();
}
// An application you're waiting on: Today asks whether the bank approved it.
export async function approveApplied(el, accountId){
  const a = accounts.find(x => x.id === accountId);
  if(!a || a.status !== 'planned') return;
  a.status = 'open';
  a.dates.opened = todayISO();
  await saveAccounts('Approved: ' + a.institution);
  afterAccountsSaved();
  render_today();
  await approvedFlow(accountId);
}
export async function declineApplied(el, accountId){
  const a = accounts.find(x => x.id === accountId);
  if(!a || a.status !== 'planned') return;
  const why = await askDeclineReason(a.institution);
  if(!why) return;
  applyDecline(a, why);
  await saveAccounts('Declined: ' + a.institution);
  afterAccountsSaved();
  render_today();
  toast(declineToast(a));
}
