// Bank Bonus Tracker: detail.js, one part of the app (app.js starts it).
import { esc } from '/static/shared/text.js';
import { STORE, accounts, config, offers, setAccounts } from './store.js';
import { $, barHTML, confirmModal, edited, fmtDate, fmtMoneyInput, foldHTML, modal, money, parseMoney, personHue, shiftISO, still, toast, todayISO, uid, who } from './ui.js';
import { background, reportSaveError, rerenderCurrent, saveBatch, undoable } from './sync.js';
import { beside, cameFrom, dateProblem, lastTab, openView, saveAccounts, show } from './load.js';
import { REOPEN_FROM, closeCost, deadlinesFor, dollars, fillReopenAfter, reopenDate, reopenRule } from './rules.js';
import { accountFill, accountSteps, declineCardHTML, stepSumHTML, todoListHTML } from './steps.js';
import { futureReminders } from './opening.js';
import { settleRow } from './today.js';
import { backLabel, bankPage, earnText, factsHTML, feeText, timingText, toEarn } from './offers.js';
import { reopenWhy } from './hood.js';
import { ddWindow, planDeposits } from './paycheck.js';

// --------- Account detail / edit screen ---------
export let editingId = null;

export function editAccount(accountId){
  openView({kind: 'account', id: accountId});
}

// Read the fields that were changed back into the account, so edits are never
// lost when the page redraws. A field nobody touched is left alone: another
// device may have changed it since. False when a date can't be right.
const CAPTURE = {
  text: ['institution', 'bonusTiming', 'avoidFees', 'additionalRequirements', 'notes'],
  number: ['bonus', 'referralValue', 'directDepositTotal', 'nbDeposits', 'minBalance', 'minBalDays', 'daysToCompleteReq', 'monthsTillReopen'],
  date: ['plannedOpen', 'opened', 'firstDD', 'bonusPaidOut', 'closed', 'reopenAfter'],
};
export function captureFields(){
  const a = accounts.find(x => x.id === editingId);
  if(!a) return true;
  const got = (id, fn) => { const e = $('#d_' + id); if(e && edited(e)) fn(e.value.trim(), e); };
  let ok = true;
  CAPTURE.text.forEach(k => got(k, v => { if(v || k !== 'institution') a[k] = v; }));
  CAPTURE.number.forEach(k => got(k, v => { a[k] = parseMoney(v); }));
  got('person', v => { a.person = v; });
  got('status', v => { if(v !== 'move_offers') a.status = v; });
  got('reopenRule', rule => {
    if(rule) a.reopenRule = rule; else delete a.reopenRule;
    if(rule === 'once') a.monthsTillReopen = null;
    a.churnable = reopenRule(a) === 'wait';
  });
  got('reopenFrom', f => { if(f && f !== 'paid') a.reopenFrom = f; else delete a.reopenFrom; });
  CAPTURE.date.forEach(k => got('date_' + k, (v, e) => {
    const was = a.dates[k] || null;
    a.dates[k] = v || null;
    const wrong = dateProblem(a.dates);
    if(!wrong) return;
    a.dates[k] = was;
    e.value = e.dataset.was = was || '';
    ok = false;
    toast(wrong, 5000);
  }));
  fillReopenAfter(a);   // issue #14: every path that saves the detail page goes through here
  return ok;
}

// The account page (Isaiah, Dec 6: built from the whiteboard mockup). The
// summary and the main buttons stay on top; the checklist opens first; terms
// are read-only behind their own tab; rare and risky actions sit under More.
let detailTab = 'todo';
export function resetDetailView(){ detailTab = 'todo'; }

function headSub(a){
  const d = a.dates || {}, at = (k, w) => d[k] ? `${w} ${fmtDate(d[k])}` : '';
  if(a.status === 'closed') return at('closed', 'Closed') || 'Closed';
  if(a.status === 'declined') return at('declined', 'Declined') || 'Declined';
  return at('opened', 'Opened') || (d.applied ? at('applied', 'Applied') + ', waiting to hear' : at('plannedOpen', 'Planned for') || 'Planned, no date yet');
}
function earlyFeeText(a){
  const f = a.fee || {};
  if(f.earlyCloseFee == null) return 'Not on file';
  if(!f.earlyCloseFee) return 'None';
  const until = a.dates.opened && f.earlyCloseDays ? shiftISO(a.dates.opened, f.earlyCloseDays) : null;
  return `${money(f.earlyCloseFee)}${until ? ` if closed before ${fmtDate(until)}` : f.earlyCloseDays ? ` if closed within ${f.earlyCloseDays} days` : ''}`;
}
function reopenText(a){
  const rule = reopenRule(a), on = reopenDate(a);
  if(rule === 'once') return 'Only once';
  return `${rule === 'wait' ? 'Yes, ' + reopenWhy(a) : on ? '' : 'Not on file'}${on ? `${rule === 'wait' ? ', from ' : 'From '}${fmtDate(on)}` : ''}`;
}

function summaryHTML(a){
  const d = a.dates || {}, total = a.directDepositTotal || 0, live = a.status === 'open' || a.status === 'planned';
  const steps = accountSteps(a), at = id => (steps.find(x => x.id === id) || {}).due, dl = deadlinesFor(a);
  let html = '';
  if(total > 0 && live && !d.bonusPaidOut){
    const landed = (a.ddPlan || []).filter(x => x.received).reduce((t, x) => t + (x.amount || 0), 0);
    html += `<div class="d-line"><span>${esc(landed + 0.005 >= total ? `All ${dollars(total)} of direct deposit is in` : `${dollars(landed)} of ${dollars(total)} in direct deposit`)}</span><span class="soft">${dl.reqDue && landed + 0.005 < total ? 'by ' + esc(fmtDate(dl.reqDue)) : ''}</span></div>
      ${barHTML(accountFill({...a, status: 'open'}), {cls: 'prog', attrs: `role="progressbar" aria-label="Direct deposit landed" aria-valuemin="0" aria-valuemax="${total}" aria-valuenow="${landed}"`})}`;
  }
  const left = d.bonusPaidOut ? `Bonus paid ${fmtDate(d.bonusPaidOut)}` : a.status === 'open' && at('bonus') ? `Bonus due by ${fmtDate(at('bonus'))}` : '';
  const cost = closeCost(a);
  const right = a.status === 'open' && steps.some(x => x.id === 'close' && x.waits) ? 'Keep it open until then' : a.status === 'open' && at('close') ? (at('close') <= todayISO() && !cost ? 'Free to close now' : `Free to close ${fmtDate(at('close'))}`) : '';
  if(left || right) html += `<div class="d-line"><span${d.bonusPaidOut ? ' class="good"' : ''}>${esc(left)}</span><span class="soft">${esc(right)}</span></div>`;
  if(a.status === 'open' && dl.minBalUntil && dl.minBalUntil >= todayISO()) html += `<div class="d-line"><span>Keep ${esc(dollars(a.minBalance))} in it until ${esc(fmtDate(dl.minBalUntil))}</span></div>`;
  return html;
}
export function drawSummary(a){ const e = $('#d_summary'); if(!e || editingId !== a.id) return; e.innerHTML = summaryHTML(a); const s = $('#section-detail .step-sum'); if(s) s.innerHTML = stepSumHTML(a); }

function todoTab(a){
  const mine = (a.reminders || []).slice().sort((x, y) => (x.done ? 1 : 0) - (y.done ? 1 : 0) || String(x.date).localeCompare(String(y.date)));
  return `${declineCardHTML(a)}<div class="d-block">${todoListHTML(a)}</div>
    <div class="d-block"><div class="head"><h2>Your reminders</h2><button class="link" data-action="newReminder">Add</button></div>
    ${mine.map(r => `<div class="step-row reminder-item${r.done ? ' step-done' : ''}"><button class="step-check${r.done ? ' on' : ''}" data-action="toggleReminderDetail" data-a1="${esc(r.id)}" aria-label="${r.done ? 'Not done' : 'Done'}: ${esc(r.note)}">${r.done ? '✓' : ''}</button>
      <div class="step-text"><span class="step-label">${esc(r.note)}</span><span class="step-when">${esc(fmtDate(r.date))}</span></div>
      <button class="x-btn" data-action="deleteReminder" data-a1="${esc(r.id)}" aria-label="Delete reminder: ${esc(r.note)}">×</button></div>`).join('') || '<p class="empty">None yet.</p>'}</div>`;
}

function moneyTab(a){
  const total = a.directDepositTotal || 0, today = todayISO();
  const dat = (k, label) => `<div class="field"><label for="d_date_${k}">${label}</label><input type="date" id="d_date_${k}" value="${esc(a.dates[k] || '')}" data-change="autosaveDetail"></div>`;
  return `<div class="d-block"><div class="head"><h2>Direct deposits</h2><span>${total > 0 && a.status !== 'closed' ? '<button class="link" data-action="suggestDD">Plan them for me</button>' : ''}</span></div>
    ${a.ddPlan.map((x, i) => `<div class="step-row reminder-item">${a.status === 'open' ? `<button class="step-check${x.received ? ' on' : ''}" data-action="tickDeposit" data-a1="${i}" aria-label="${x.received ? 'Not landed' : 'Landed'}: ${esc(money(x.amount))} on ${esc(fmtDate(x.payrollDate))}"></button>` : ''}<div class="step-text">${esc(fmtDate(x.payrollDate))}<span class="step-when">${x.received ? 'Landed' : x.payrollDate < today ? 'Not checked off yet' : x.auto ? 'Planned for you' : 'Added by you'}</span></div>
      <span class="amt">${esc(money(x.amount))}</span><button class="x-btn" data-action="deleteDD" data-a1="${i}" aria-label="Remove the ${esc(fmtDate(x.payrollDate))} deposit">×</button></div>`).join('')
      || `<p class="empty">${total > 0 ? `None planned yet. The bonus needs ${esc(dollars(total))}.` : 'This bonus needs no direct deposit.'}</p>`}
    <button class="link" data-action="newDD">Add a deposit</button></div>
    <div class="d-block"><h2>Dates</h2>${a.status === 'planned' ? dat('plannedOpen', 'Open on') : ''}${dat('opened', 'Opened')}${dat('firstDD', 'First deposit')}${dat('bonusPaidOut', 'Bonus paid')}${dat('closed', 'Closed')}${dat('reopenAfter', 'Get it again from')}</div>`;
}

function termsTab(a, page){
  const o = offers.find(x => x.id === a.offerId), days = a.daysToCompleteReq;
  // Accounts made before research notes stayed with the offer carry a copy of
  // them. That copy isn't shown as his own note.
  const copied = o && a.notes && a.notes === o.notes, research = o && o.notes;
  return `<div class="d-block"><div class="head"><h2>Terms</h2><button class="link" data-action="editDetailTerms">Edit terms</button></div>
    ${factsHTML([['To earn it', toEarn(a) || 'Not on file'],
      days ? ['Time to do it', `${days} days from opening`] : null,
      a.referralValue ? ['Referral', dollars(a.referralValue)] : null,
      ['Bonus arrives', timingText(a)], ['Monthly fee', feeText(a)], ['Early closing fee', earlyFeeText(a)], ['Get it again', reopenText(a)],
      page ? ["Bank's page", `<a href="${esc(page)}" target="_blank" rel="noopener noreferrer">${esc(a.institution)} offer</a>`, true] : null])}
    ${research ? foldHTML('research', 'Research notes', '', `<div class="prose">${esc(o.notes)}</div>`) : ''}</div>
    <div class="d-block"><h2><label for="d_notes">Your notes</label></h2><textarea id="d_notes" rows="4" placeholder="Anything worth keeping about this account" data-change="autosaveDetail">${esc(copied ? '' : a.notes || '')}</textarea></div>`;
}
// The terms, as a form. Each field saves as it changes.
export async function editDetailTerms(){
  const a = accounts.find(x => x.id === editingId);
  if(!a) return;
  const wrap = (id, label, input) => `<div class="row-item"><label class="label" for="${id}">${label}</label>${input}</div>`;
  const num = (id, label, val, unit) => wrap(id, label, `<div class="unit-field"><input type="number" inputmode="numeric" min="0" id="${id}" value="${val == null ? '' : esc(String(val))}" data-change="autosaveDetail"><span class="unit">${unit}</span></div>`);
  const txt = (id, label, val) => wrap(id, label, `<input type="text" id="${id}" value="${esc(val == null ? '' : val)}" data-change="autosaveDetail">`);
  const mon = (id, label, val) => wrap(id, label, `<div class="money-field"><span class="money-prefix">$</span><input type="text" inputmode="decimal" id="${id}" value="${fmtMoneyInput(val)}" data-blur="reformatMoney" data-change="autosaveDetail"></div>`);
  const sel = (id, label, opts, now) => wrap(id, label, `<select id="${id}" data-change="autosaveDetail">${opts.map(([v, l]) => `<option value="${esc(v)}"${v === now ? ' selected' : ''}>${esc(l)}</option>`).join('')}</select>`);
  const people = [...new Set([...(config.people || []), a.person].filter(Boolean))];
  await modal(`<h2>${esc(a.institution)}'s terms</h2><p class="soft">Changes save as you go. They only change this account.</p>
    <div class="terms-edit">
    <div class="row">${txt('d_institution', 'Bank', a.institution)}${sel('d_person', 'Whose', people.map(p => [p, p]), a.person)}</div>
    <div class="row">${sel('d_status', 'It\'s', [['planned', 'Planned'], ['open', 'Open'], ['closed', 'Closed'], ['declined', 'Declined']], a.status)}${mon('d_bonus', 'Bonus', a.bonus)}</div>
    <div class="row">${mon('d_directDepositTotal', 'Direct deposit it needs', a.directDepositTotal)}${num('d_nbDeposits', 'Number of deposits', a.nbDeposits, 'deposits')}</div>
    <div class="row">${num('d_daysToCompleteReq', 'Time to do it', a.daysToCompleteReq, 'days')}${txt('d_bonusTiming', 'Bonus arrives', a.bonusTiming)}</div>
    <div class="row">${mon('d_minBalance', 'Minimum balance', a.minBalance)}${num('d_minBalDays', 'Kept for', a.minBalDays, 'days')}</div>
    <div class="row">${sel('d_reopenRule', 'Get it again?', [['', 'Not on file'], ['wait', 'Yes, after a wait'], ['once', 'No, only once']], reopenRule(a) || '')}${num('d_monthsTillReopen', 'Wait', a.monthsTillReopen, 'months')}</div>
    <div class="row">${sel('d_reopenFrom', 'Wait counted from', Object.entries(REOPEN_FROM), a.reopenFrom || 'paid')}${mon('d_referralValue', 'Referral bonus', a.referralValue)}</div>
    <div class="row">${txt('d_avoidFees', 'Fee notes', a.avoidFees)}</div>
    <div class="row">${wrap('d_additionalRequirements', 'Other requirements', `<textarea id="d_additionalRequirements" rows="2" data-change="autosaveDetail">${esc(a.additionalRequirements || '')}</textarea>`)}</div></div>
    <div class="m-foot"><button data-mval="done">Done</button></div>`);
  // A field still being typed in when it closed (Esc) is read here.
  if(captureFields()) background(saveAccounts('Update account: ' + a.institution));
  rerenderCurrent();
}

export function render_detail(){
  const section = $('#section-detail');
  const a = accounts.find(x => x.id === editingId);
  if(!a){ section.innerHTML = '<p class="empty">This account was deleted.</p>'; return; }

  // Fields older records don't have.
  if(a.dates.plannedOpen === undefined) a.dates.plannedOpen = null;
  if(!a.tasks) a.tasks = {};
  if(!a.reminders) a.reminders = [];
  if(!a.ddPlan) a.ddPlan = [];

  const o = offers.find(x => x.id === a.offerId), page = bankPage(a) || bankPage(o), id = esc(a.id), moved = (a.stepsDone || {}).moveOut;
  // Nothing to take out while its deposits are all still to come.
  const plan = a.ddPlan, empty = (a.directDepositTotal || 0) > 0 && plan.length > 0 && !a.minBalance && !plan.some(x => x.received || x.payrollDate <= todayISO());
  let buttons = '';
  if(a.status === 'planned') buttons = a.dates.applied
    ? `<button data-action="approveApplied" data-a1="${id}">They approved me</button><button class="sec" data-action="declineApplied" data-a1="${id}">Declined</button>`
    : `<button data-action="openPlanned" data-a1="${id}">Open account</button><button class="sec" data-action="movePlanned" data-a1="${id}">Move date</button>`;
  else if(a.status === 'open') buttons = `<button class="sec" data-action="transferMoney"${moved || empty ? ' disabled' : ''}>Money is out</button><button class="sec" data-action="closeAccount" data-a1="${id}">I closed it</button>`;
  const tab = (t, label) => `<button class="${detailTab === t ? 'active' : ''}" role="tab" aria-selected="${detailTab === t}" data-action="detailTab" data-a1="${t}">${still(label)}</button>`;
  const need = earnText(a), paid = a.dates.bonusPaidOut, ends = a.status === 'planned' && !a.dates.applied && o && o.expires;
  section.style.setProperty('--c', personHue(a.person));   // the bar and the checklist fill in their color
  section.innerHTML = `<div class="back-bar"><button class="back" data-action="backFromDetail"><span aria-hidden="true">‹</span>${esc(cameFrom ? 'Your plan' : backLabel())}</button></div>
    <div class="d-head"><h1>${esc(a.institution)}</h1><span>${who(a.person)}</span></div>
    <div class="amt d-amt${a.bonus ? '' : ' none'}">${a.bonus ? esc(money(a.bonus)) : a.referralValue ? `${esc(money(a.referralValue))} for a referral` : 'No bonus'}</div>
    <div class="d-sub">${need && !paid ? `after ${esc(need)}` : ''}</div>
    <div class="d-line soft"><span>${esc(headSub(a))}</span>${ends ? `<span class="${ends < (a.dates.plannedOpen || todayISO()) || ends < shiftISO(todayISO(), 14) ? 'late' : ''}">Offer end${ends < todayISO() ? 'ed' : 's'} ${esc(fmtDate(ends))}</span>` : `<span id="d_saved" aria-live="polite"></span>`}</div>
    <div id="d_summary">${summaryHTML(a)}</div>
    <div class="d-btns">${buttons}<button class="sec more-btn" data-action="detailMore">More</button></div>
    <div class="seg" role="tablist">${tab('todo', 'To do')}${tab('money', 'Money')}${tab('terms', 'Terms')}</div>
    ${detailTab === 'money' ? moneyTab(a) : detailTab === 'terms' ? termsTab(a, page) : todoTab(a)}`;
}

// ---- Account page controls ----
export function setDetailTab(t){
  captureFields();
  detailTab = t === 'money' || t === 'terms' ? t : 'todo';
  render_detail();
}

// Fields save as they change: no Save button. The header says when it's done.
function savedNote(t){ const e = $('#d_saved'); if(e) e.textContent = t; }
export function autosaveDetail(){
  if(!captureFields()) return;
  const a = accounts.find(x => x.id === editingId);
  if(!a) return;
  savedNote('Saving');
  return saveAccounts('Update account: ' + a.institution).then(r => {
    savedNote(r === 'waiting' ? 'Kept on this device' : 'Saved');
    drawSummary(a);
  }, e => { savedNote('Not saved'); reportSaveError(e); });
}

// More: rarer and riskier actions.
export async function detailMore(){
  const a = accounts.find(x => x.id === editingId);
  if(!a) return;
  const v = await modal(`<h2>${esc(a.institution)}</h2><div class="pick">
    <button class="sec" data-mval="terms">Edit terms</button>
    ${a.status === 'open' && a.dates.opened ? '<button class="sec" data-mval="dates">Change what\'s ahead</button>' : ''}
    ${a.status === 'closed' ? '<button class="sec" data-mval="reopen">It\'s still open</button>' : ''}
    <button class="sec" data-mval="offers">Move back to Offers</button>
    <button class="sec bad" data-mval="delete">Delete this account</button></div>`);
  captureFields();
  if(v === 'terms') await editDetailTerms();
  else if(v === 'dates') await futureReminders(a.id);
  else if(v === 'reopen'){ undoable(['db/accounts.json'], 'Still open: ' + a.institution, a.institution + ' is open again', () => { a.status = 'open'; a.dates.closed = null; fillReopenAfter(a); }); rerenderCurrent(); }
  else if(v === 'offers') moveToOffers();
  else if(v === 'delete') await deleteAccountDetail();
}

// The money is back in the main bank account, so the checklist and Today move
// on. The bank does the moving; this only records it.
export function transferMoney(){
  captureFields();
  const a = accounts.find(x => x.id === editingId);
  if(!a) return;
  undoable(['db/accounts.json'], 'Money moved: ' + a.institution, 'You moved your money out of ' + a.institution, () => { a.stepsDone = {...(a.stepsDone || {}), moveOut: todayISO()}; });
  render_detail();
}

export function backFromDetail(){
  if(editingId){ captureFields(); background(saveAccounts('Update account')); }
  if(cameFrom) return openView(cameFrom);
  show(lastTab);
}

// Something on this account changed, with Undo.
function changeHere(message, label, change){
  captureFields();
  const a = accounts.find(x => x.id === editingId);
  if(!a) return;
  undoable(['db/accounts.json'], message + ': ' + a.institution, label, () => change(a));
  render_detail();
}
export function toggleReminderDetail(remId){
  const a = accounts.find(x => x.id === editingId), r = a && (a.reminders || []).find(x => x.id === remId);
  if(r) changeHere('Toggle reminder', r.done ? 'Back on your list' : 'Reminder done', () => { r.done = !r.done; });
}
export function deleteReminder(remId){ changeHere('Delete reminder', 'Reminder deleted', a => { a.reminders = a.reminders.filter(x => x.id !== remId); }); }
// A deposit's tick on the Money tab: the same as its step on To do.
export function tickDeposit(index){
  const a = accounts.find(x => x.id === editingId), x = a && a.ddPlan[index], today = todayISO();
  if(!x) return;
  if(!x.received && x.payrollDate > shiftISO(today, 3)){ toast(`That paycheck isn't until ${fmtDate(x.payrollDate)}`); return; }
  changeHere(x.received ? 'Step undone' : 'Step done', `${money(x.amount)} ${x.received ? 'not landed after all' : 'landed'}`, () => {
    if(x.received) delete x.received;
    else { x.received = today; if(!a.dates.firstDD || x.payrollDate < a.dates.firstDD) a.dates.firstDD = x.payrollDate; }
  });
}
export function deleteDD(index){ changeHere('Delete DD entry', 'Deposit removed', a => { a.ddPlan.splice(index, 1); }); }
export async function newReminder(){
  const v = await modal(`<h2>Add a reminder</h2>
    <div class="row"><div class="row-item"><label class="label" for="d_new_rem_note">What to do</label><input type="text" id="d_new_rem_note" required autofocus></div></div>
    <div class="row"><div class="row-item"><label class="label" for="d_new_rem_date">On</label><input type="date" id="d_new_rem_date" required value="${esc(shiftISO(todayISO(), 1))}"></div></div>
    <div class="btns"><button class="sec" data-mcancel>Cancel</button><button data-mval="save">Add</button></div>`);
  if(v !== 'save') return;
  const date = $('#d_new_rem_date').value, note = $('#d_new_rem_note').value.trim();
  if(!date || !note){ toast('A reminder needs a date and a note'); return; }
  changeHere('Add reminder', `You'll be reminded ${fmtDate(date)}`, a => { a.reminders.push({id: uid('r'), date, note, done: false}); });
}
export async function newDD(){
  const v = await modal(`<h2>Add a deposit</h2>
    <div class="row"><div class="row-item"><label class="label" for="d_new_dd_date">Payday</label><input type="date" id="d_new_dd_date" required></div>
      <div class="row-item"><label class="label" for="d_new_dd_amount">Amount</label><div class="money-field"><span class="money-prefix">$</span><input type="text" inputmode="decimal" id="d_new_dd_amount" required data-blur="reformatMoney"></div></div></div>
    <div class="btns"><button class="sec" data-mcancel>Cancel</button><button data-mval="save">Add</button></div>`);
  if(v !== 'save') return;
  const payrollDate = $('#d_new_dd_date').value, amount = parseMoney($('#d_new_dd_amount').value);
  if(!payrollDate || amount == null){ toast('A deposit needs a payday and an amount'); return; }
  changeHere('Add DD entry', `${money(amount)} on ${fmtDate(payrollDate)}`, a => {
    a.ddPlan.push({payrollDate, amount});
    a.ddPlan.sort((x, y) => x.payrollDate.localeCompare(y.payrollDate));
  });
}

export function suggestDD(){
  captureFields();
  const a = accounts.find(x => x.id === editingId);
  if(!a) return;
  if(!ddWindow(a)){ toast('Add the day you opened it, or plan to, first'); return; }
  if(a.status !== 'planned' && a.status !== 'open') return;
  if(a.dates.bonusPaidOut){ toast('The bonus is already paid, so it needs no more deposits'); return; }
  const before = new Map(accounts.map(x => [x.id, JSON.stringify(x.ddPlan || [])]));
  // Worked out once on a copy to say what happens, then for real with Undo.
  const keep = JSON.parse(JSON.stringify(accounts.map(x => x.ddPlan || [])));
  const mine = planDeposits(a).short.find(x => x.account === a);
  const moved = accounts.filter(x => x !== a && before.get(x.id) !== JSON.stringify(x.ddPlan || []));
  const n = (a.ddPlan || []).length;
  accounts.forEach((x, i) => { x.ddPlan = keep[i]; });
  let msg = mine ? `Only ${money(a.directDepositTotal - mine.amount)} of ${money(a.directDepositTotal)} fits before the deadline` : `Planned ${money(a.directDepositTotal)} over ${n} payday${n === 1 ? '' : 's'}`;
  if(moved.length) msg += `, and moved ${moved.map(x => x.institution).join(', ')}`;
  undoable(['db/accounts.json'], 'Auto-suggest DD plan', msg, () => planDeposits(a));
  render_detail();
}

// Close account (Isaiah, Dec 6: it should be instant). One press when nothing is
// at stake. It asks first only when closing can cost money: the bonus isn't in,
// or the bank charges for closing this early.
export async function closeAccount(el, accountId){
  if(editingId === accountId) captureFields();
  const a = accounts.find(x => x.id === accountId);
  if(!a || a.status !== 'open') return;
  const cost = closeCost(a), onPage = !el || !el.closest('.item');
  const owed = !!a.bonus && !(a.dates.bonusPaidOut && a.dates.bonusPaidOut <= todayISO());
  if(owed || cost){
    const why = [owed ? `${a.institution} hasn't paid your ${dollars(a.bonus)} yet. Closing now can lose it.` : '', cost ? `The bank may charge ${dollars(cost)} for closing this early.` : ''].filter(Boolean).join(' ');
    const v = await modal(`<h2>Closed already?</h2><p>${esc(why)}</p>
      <div class="btns"><button class="sec" data-mcancel>Keep it open</button><button class="danger" data-mval="yes">I closed it</button></div>`);
    if(v !== 'yes' || a.status !== 'open' || !accounts.includes(a)) return;
  }
  undoable(['db/accounts.json'], 'Close account: ' + a.institution, `${a.institution} marked closed`, () => {
    a.status = 'closed';
    a.closeSoon = undefined;
    if(!a.dates.closed || a.dates.closed > todayISO()) a.dates.closed = todayISO();
    fillReopenAfter(a);
  });
  if(!onPage) return settleRow(el, 'Closed');
  if(beside()) return rerenderCurrent();
  show(lastTab);
}

// Move an account back to Offers (the reverse of opening one).
export function moveToOffers(){
  captureFields();
  const a = accounts.find(x => x.id === editingId);
  if(!a) return;
  const orig = a.offerId && offers.find(o => o.id === a.offerId);
  undoable(['db/offers.json', 'db/accounts.json'], 'Move account to offers: ' + a.institution, a.institution + ' moved to Offers', () => {
    if(orig){ orig.status = 'backlog'; }
    else offers.push({
      id: uid('o'), institution: a.institution, person: a.person, bonus: a.bonus,
      referralValue: a.referralValue, directDepositTotal: a.directDepositTotal,
      requiresMultipleDeposits: a.requiresMultipleDeposits, nbDeposits: a.nbDeposits,
      minBalance: a.minBalance, minBalDays: a.minBalDays, additionalRequirements: a.additionalRequirements,
      daysToCompleteReq: a.daysToCompleteReq, bonusTiming: a.bonusTiming, avoidFees: a.avoidFees,
      ...(a.fee ? {fee: JSON.parse(JSON.stringify(a.fee))} : {}), keepOpenDays: a.keepOpenDays ?? null,
      churnable: a.churnable, monthsTillReopen: a.monthsTillReopen,
      ...(a.reopenRule ? {reopenRule: a.reopenRule} : {}), ...(a.reopenFrom ? {reopenFrom: a.reopenFrom} : {}),
      notes: a.notes, status: 'backlog'
    });
    setAccounts(accounts.filter(x => x.id !== a.id));
  });
  show('offers');
}

export async function deleteAccountDetail(){
  const id = editingId, a = accounts.find(x => x.id === id);
  if(!a) return;
  if(!await confirmModal(`Delete ${a.institution} and everything tracked on it?${STORE.mode === 'github' ? ' Settings can bring back an earlier version.' : ' There is no copy of it unless you exported one.'}`, 'Delete', true)) return;
  setAccounts(accounts.filter(x => x.id !== id));
  background(saveBatch(['db/accounts.json'], 'Delete account'));
  toast(a.institution + ' deleted');
  show(lastTab);
}

export function setEditingId(v){ editingId = v; }
