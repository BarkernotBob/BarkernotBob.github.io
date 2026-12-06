// Bank Bonus Tracker: detail.js, one part of the app (app.js starts it).
import { esc } from '/static/shared/text.js';
import { accounts, config, offers, setAccounts } from './store.js';
import { $, confirmModal, fmtDate, fmtMoneyInput, modal, money, parseMoney, shiftISO, toast, toastAction, todayISO, uid } from './ui.js';
import { reportSaveError, saveBatch } from './sync.js';
import { afterAccountsSaved, lastTab, saveAccounts, show } from './load.js';
import { REOPEN_FROM, avoidLabel, bonusPurchases, deadlineLine, deadlinesFor, dollars, fillReopenAfter, reopenDate, reopenRule } from './rules.js';
import { accountSteps, declineCardHTML, todoListHTML } from './steps.js';
import { futureReminders } from './opening.js';
import { bankPage } from './offers.js';
import { ddWindow, planDeposits } from './paycheck.js';
import { backToCalendar, calReturnMonth } from './calendar.js';

// --------- Account detail / edit screen ---------
export let editingId = null;

export function editAccount(accountId){
  resetDetailView();   // an account always opens on To do
  editingId = accountId;
  show('detail');
}

// Read every field input back into the in-memory account object, so edits are
// never lost when the detail view re-renders (e.g. after adding a reminder).
export function captureFields(){
  const a = accounts.find(x => x.id === editingId);
  if(!a) return;
  const gv = id => { const e = $('#' + id); return e ? e.value : undefined; };
  const gs = id => { const v = gv(id); return v === undefined ? undefined : v.trim(); };
  const gn = id => { const v = gv(id); if(v === undefined) return undefined; const c = String(v).replace(/[^0-9.\-]/g, ''); if(c === '' || c === '-' || c === '.') return null; const n = parseFloat(c); return isNaN(n) ? null : n; };
  const gd = id => { const v = gv(id); return v === undefined ? undefined : (v.trim() === '' ? null : v.trim()); };

  if(gs('d_institution') !== undefined) a.institution = gs('d_institution');
  if(gv('d_person') !== undefined) a.person = gv('d_person');
  if(gv('d_status') !== undefined && gv('d_status') !== 'move_offers') a.status = gv('d_status');
  if(gn('d_bonus') !== undefined) a.bonus = gn('d_bonus');
  if(gn('d_referralValue') !== undefined) a.referralValue = gn('d_referralValue');
  if(gn('d_directDepositTotal') !== undefined) a.directDepositTotal = gn('d_directDepositTotal');
  if(gn('d_nbDeposits') !== undefined) a.nbDeposits = gn('d_nbDeposits');
  if(gn('d_minBalance') !== undefined) a.minBalance = gn('d_minBalance');
  if(gn('d_minBalDays') !== undefined) a.minBalDays = gn('d_minBalDays');
  if(gn('d_daysToCompleteReq') !== undefined) a.daysToCompleteReq = gn('d_daysToCompleteReq');
  if(gn('d_monthsTillReopen') !== undefined) a.monthsTillReopen = gn('d_monthsTillReopen');
  if(gv('d_reopenRule') !== undefined){
    const rule = gv('d_reopenRule');
    if(rule) a.reopenRule = rule; else delete a.reopenRule;
    if(rule === 'once') a.monthsTillReopen = null;
    a.churnable = reopenRule(a) === 'wait';
  }
  if(gv('d_reopenFrom') !== undefined){ const f = gv('d_reopenFrom'); if(f && f !== 'paid') a.reopenFrom = f; else delete a.reopenFrom; }
  if(gs('d_bonusTiming') !== undefined) a.bonusTiming = gs('d_bonusTiming');
  if(gs('d_avoidFees') !== undefined) a.avoidFees = gs('d_avoidFees');
  if(gs('d_additionalRequirements') !== undefined) a.additionalRequirements = gs('d_additionalRequirements');
  if(gs('d_notes') !== undefined) a.notes = gs('d_notes');

  if(gd('d_date_plannedOpen') !== undefined) a.dates.plannedOpen = gd('d_date_plannedOpen');
  if(gd('d_date_opened') !== undefined) a.dates.opened = gd('d_date_opened');
  if(gd('d_date_firstDD') !== undefined) a.dates.firstDD = gd('d_date_firstDD');
  if(gd('d_date_bonusPaidOut') !== undefined) a.dates.bonusPaidOut = gd('d_date_bonusPaidOut');
  if(gd('d_date_closed') !== undefined) a.dates.closed = gd('d_date_closed');
  if(gd('d_date_reopenAfter') !== undefined) a.dates.reopenAfter = gd('d_date_reopenAfter');
  fillReopenAfter(a);   // issue #14: every path that saves the detail page goes through here
}

// The account page (Isaiah, Dec 6: built from the whiteboard mockup). The
// summary, Transfer money and Close account stay on top; the checklist opens
// first; terms are read-only behind their own tab until Edit; rare and risky
// actions sit in the More menu. Every field saves as it changes (autosaveDetail).
let detailTab = 'todo', editTerms = false, addingRem = false, addingDD = false;
function resetDetailView(){ detailTab = 'todo'; editTerms = false; addingRem = false; addingDD = false; }

const ICON = {
  back: '<path d="M15 6l-6 6 6 6"/>',
  ext: '<path d="M14 4h6v6M20 4l-9 9M18 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h5"/>',
  more: '<circle cx="5" cy="12" r="1.6"/><circle cx="12" cy="12" r="1.6"/><circle cx="19" cy="12" r="1.6"/>',
  lock: '<rect x="5" y="11" width="14" height="10" rx="2"/><path d="M8 11V7a4 4 0 0 1 8 0v4"/>',
  transfer: '<path d="M4 8h14l-3-3M20 16H6l3 3"/>',
  close: '<path d="M4 7h16M6 7l1 13h10l1-13M9 11v5M15 11v5"/>',
  bell: '<path d="M6 16V11a6 6 0 0 1 12 0v5l2 2H4z"/><path d="M10 20a2 2 0 0 0 4 0"/>',
};
const ic = (k, n = 20) => `<svg viewBox="0 0 24 24" width="${n}" height="${n}" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICON[k]}</svg>`;

// Whole dollars drop the cents ($5, not $5.00); $4.95 stays as it is.
const cash = n => money(n).replace(/\.00$/, '');

function headSub(a){
  const d = a.dates || {};
  const who = a.person ? esc(a.person) + ' · ' : '';
  if(a.status === 'closed') return who + (d.closed ? 'closed ' + esc(fmtDate(d.closed)) : 'closed');
  if(a.status === 'declined') return who + (d.declined ? 'declined ' + esc(fmtDate(d.declined)) : 'declined');
  if(d.opened) return who + 'opened ' + esc(fmtDate(d.opened));
  if(d.applied) return who + 'applied ' + esc(fmtDate(d.applied));
  return who + (d.plannedOpen ? 'planned for ' + esc(fmtDate(d.plannedOpen)) : 'not opened yet');
}

// Money the account's terms say, in words (the Fees card and the Terms tab).
function monthlyFeeText(a){
  const f = a.fee || {};
  if(f.monthly == null) return a.avoidFees ? a.avoidFees : 'Not on file';
  if(f.monthly === 0) return 'None';
  const w = (f.avoid || []).find(x => x && x.type);
  return `${cash(f.monthly)} a month${w ? ', waived by ' + avoidLabel(w) : ''}${f.graceMonths ? ` (none the first ${f.graceMonths} months)` : ''}`;
}
function earlyFeeText(a){
  const f = a.fee || {};
  if(f.earlyCloseFee == null) return 'Not on file';
  if(!f.earlyCloseFee) return 'None';
  const until = a.dates.opened && f.earlyCloseDays ? shiftISO(a.dates.opened, f.earlyCloseDays) : null;
  if(until) return `${cash(f.earlyCloseFee)} until ${fmtDate(until)}`;
  return `${cash(f.earlyCloseFee)}${f.earlyCloseDays ? ` within ${f.earlyCloseDays} days` : ''}`;
}
function reopenText(a){
  const rule = reopenRule(a);
  if(rule === 'once') return 'Only once';
  if(rule !== 'wait') return 'Not on file';
  const from = {closed: 'closing', opened: 'opening'}[a.reopenFrom] || 'the bonus pays';
  return a.monthsTillReopen ? `${a.monthsTillReopen} months after ${from}` : 'Yes, after a wait';
}

function summaryHTML(a){
  const d = a.dates || {};
  const pill = `<span class="pill pill-${esc(a.status === 'declined' ? 'closed' : a.status)}">${esc(a.status)}</span>`;
  let html = `<div class="acct-bonus"><div><b>${a.bonus ? esc(dollars(a.bonus)) : '$—'}</b> <span>bonus</span></div>${pill}</div>`;
  const total = a.directDepositTotal || 0;
  if(total > 0 && !d.bonusPaidOut && (a.status === 'open' || a.status === 'planned')){
    const landed = (a.ddPlan || []).filter(x => x.received).reduce((t, x) => t + (x.amount || 0), 0);
    const due = deadlinesFor(a).reqDue;
    const pct = Math.min(100, Math.round(100 * landed / total));
    html += `<div class="acct-dd"><div class="acct-line"><span>Direct deposit</span><span><b>${esc(dollars(landed))}</b> of ${esc(dollars(total))}${due ? ' · by ' + esc(fmtDate(due)) : ''}</span></div>
      <div class="prog" role="progressbar" aria-label="Direct deposit landed" aria-valuemin="0" aria-valuemax="${total}" aria-valuenow="${landed}"><i style="width:${pct}%;background:var(--accent)"></i></div></div>`;
  }
  const steps = accountSteps(a), at = id => steps.find(x => x.id === id);
  const left = d.bonusPaidOut ? 'Bonus paid ' + fmtDate(d.bonusPaidOut)
    : at('bonus') && at('bonus').due ? 'Bonus expected by ' + fmtDate(at('bonus').due) : '';
  const right = a.status === 'closed' ? (d.closed ? 'Closed ' + fmtDate(d.closed) : '')
    : at('close') && at('close').due ? 'Close from ' + fmtDate(at('close').due) : '';
  if(left || right) html += `<div class="acct-line acct-dim"><span>${esc(left)}</span><span>${esc(right)}</span></div>`;
  if(a.status === 'closed'){ const r = reopenDate(a); if(r) html += `<div class="acct-line acct-dim"><span>Get it again from ${esc(fmtDate(r))}</span></div>`; }
  return html;
}

function line(label, val, muted){
  return `<div class="acct-row"><span>${esc(label)}</span><span class="acct-val${muted ? ' acct-dim' : ''}">${esc(val)}</span></div>`;
}
const nf = v => v === 'Not on file' || v === 'None' || v === 'Not yet';

function todoTab(a){
  let html = declineCardHTML(a) + todoListHTML(a);
  html += `<div class="card acct-card"><div class="acct-sec acct-sec-row"><span>Your reminders</span><button class="sec small" data-action="toggleAddReminder">${addingRem ? 'Cancel' : 'Add'}</button></div>`;
  if(addingRem) html += `<div class="row acct-add">
      <input type="date" id="d_new_rem_date" aria-label="Reminder date">
      <input type="text" id="d_new_rem_note" placeholder="What to do" aria-label="Reminder note" style="flex:1">
      <button data-action="addReminder">Add</button></div>`;
  if(!a.reminders.length && !addingRem) html += '<div class="acct-empty">None yet.</div>';
  a.reminders.forEach(r => {
    html += `<div class="acct-row reminder-item">
      <label class="acct-rem"><input type="checkbox" class="checkbox" ${r.done ? 'checked' : ''} data-change="toggleReminderDetail" data-a1="${esc(r.id)}">
      <span style="${r.done ? 'text-decoration:line-through;color:var(--muted)' : ''}">${esc(r.note)}</span></label>
      <span class="acct-rem-end"><span class="reminder-date">${esc(fmtDate(r.date))}</span><button class="sec small" data-action="deleteReminder" data-a1="${esc(r.id)}" aria-label="Delete reminder: ${esc(r.note)}">×</button></span>
    </div>`;
  });
  return html + '</div>';
}

function moneyTab(a){
  const dat = (id, label, val) =>
    `<div class="acct-row"><label for="${id}">${label}</label><input type="date" id="${id}" value="${esc(val || '')}" data-change="autosaveDetail"></div>`;
  const total = a.directDepositTotal || 0;
  let html = `<div class="card acct-card dd-card"><div class="acct-sec acct-sec-row"><span>Direct deposits</span>${total > 0 ? '<button class="sec small" data-action="suggestDD">Plan for me</button>' : ''}</div>`;
  if(!a.ddPlan.length) html += `<div class="acct-empty">${total > 0 ? `None planned yet. The bonus needs ${esc(dollars(total))}.` : 'This bonus needs no direct deposit.'}</div>`;
  a.ddPlan.forEach((dd, i) => {
    const state = dd.received ? 'landed' : dd.auto ? 'suggested' : 'planned';
    html += `<div class="acct-row reminder-item"><span>${esc(fmtDate(dd.payrollDate))}</span>
      <span class="acct-rem-end"><span class="acct-val">${esc(cash(dd.amount))} · ${state}</span><button class="sec small" data-action="deleteDD" data-a1="${i}" aria-label="Remove the ${esc(fmtDate(dd.payrollDate))} deposit">×</button></span></div>`;
  });
  if(addingDD) html += `<div class="row acct-add">
      <input type="date" id="d_new_dd_date" aria-label="Payday">
      <div class="money-field" style="flex:1;min-width:120px"><span class="money-prefix">$</span><input type="text" inputmode="decimal" id="d_new_dd_amount" placeholder="Amount" aria-label="Amount" data-blur="reformatMoney"></div>
      <button data-action="addDD">Add</button></div>`;
  html += `<button class="acct-link-btn" data-action="toggleAddDD">${addingDD ? 'Cancel' : 'Add a deposit'}</button>`;
  if(total > 0) html += `<div class="acct-hint">Plan for me starts on the first payday ${esc(String((config.paycheck || {}).ddClearDays ?? 21))} days after opening, ends by the deadline and uses only what's left of each paycheck. Deposits you add by hand stay put.</div>`;
  html += '</div>';
  const mf = monthlyFeeText(a), ef = earlyFeeText(a);
  html += `<div class="card acct-card"><div class="acct-sec">Fees</div>${line('Monthly fee', mf, nf(mf))}${line('Early closing fee', ef, nf(ef))}</div>`;
  html += `<div class="card acct-card"><div class="acct-sec">Dates</div>
    ${a.status === 'planned' ? dat('d_date_plannedOpen', 'Planned open', a.dates.plannedOpen) : ''}
    ${dat('d_date_opened', 'Opened', a.dates.opened)}${dat('d_date_firstDD', 'First deposit', a.dates.firstDD)}
    ${dat('d_date_bonusPaidOut', 'Bonus paid', a.dates.bonusPaidOut)}${dat('d_date_closed', 'Closed', a.dates.closed)}
    ${dat('d_date_reopenAfter', 'Get it again from', a.dates.reopenAfter)}
    ${deadlineLine(a)}</div>`;
  return html;
}

function termsEditHTML(a){
  const peopleOpts = (config.people || []).map(p =>
    `<option value="${esc(p)}" ${p === a.person ? 'selected' : ''}>${esc(p)}</option>`).join('');
  const statusOpts = ['planned','open','closed','declined'].map(s =>
    `<option value="${s}" ${s === a.status ? 'selected' : ''}>${s}</option>`).join('')
    + `<option value="move_offers">→ Move to Offers backlog</option>`;
  const num = (id, label, val) =>
    `<div class="row-item"><div class="label">${label}</div><input type="number" id="${id}" value="${val == null ? '' : val}" step="0.01" data-change="autosaveDetail"></div>`;
  const txt = (id, label, val) =>
    `<div class="row-item"><div class="label">${label}</div><input type="text" id="${id}" value="${esc(val == null ? '' : val)}" data-change="autosaveDetail"></div>`;
  const mon = (id, label, val) =>
    `<div class="row-item"><div class="label">${label}</div><div class="money-field"><span class="money-prefix">$</span><input type="text" inputmode="decimal" id="${id}" value="${fmtMoneyInput(val)}" data-blur="reformatMoney" data-change="autosaveDetail"></div></div>`;
  return `<div class="card terms-edit">
      <div class="row">${txt('d_institution','Institution', a.institution)}
        <div class="row-item"><div class="label">Person</div><select id="d_person" data-change="autosaveDetail">${peopleOpts}</select></div>
        <div class="row-item"><div class="label">Status</div><select id="d_status" data-change="onStatusSelectChange">${statusOpts}</select></div>
      </div>
      <div class="row">${mon('d_bonus','Bonus', a.bonus)}${mon('d_referralValue','Referral', a.referralValue)}${mon('d_directDepositTotal','DD Total', a.directDepositTotal)}</div>
      <div class="row">${num('d_nbDeposits','# Deposits', a.nbDeposits)}${mon('d_minBalance','Min Balance', a.minBalance)}${num('d_minBalDays','Min Bal Days', a.minBalDays)}</div>
      <div class="row">${num('d_daysToCompleteReq','Days to Complete Req', a.daysToCompleteReq)}${txt('d_bonusTiming','Bonus Timing', a.bonusTiming)}</div>
      <div class="row">
        <div class="row-item"><div class="label">Get it again?</div><select id="d_reopenRule" data-change="autosaveDetail">${[['', 'Not on file'], ['wait', 'Yes, after a wait'], ['once', 'No, only once']].map(([v, l]) => `<option value="${v}"${(reopenRule(a) || '') === v ? ' selected' : ''}>${l}</option>`).join('')}</select></div>
        ${num('d_monthsTillReopen','Months till Reopen', a.monthsTillReopen)}
        <div class="row-item"><div class="label">Counted from</div><select id="d_reopenFrom" data-change="autosaveDetail">${Object.entries(REOPEN_FROM).map(([v, l]) => `<option value="${v}"${(a.reopenFrom || 'paid') === v ? ' selected' : ''}>${esc(l)}</option>`).join('')}</select></div>
      </div>
      <div class="row">${txt('d_avoidFees','Avoid Fees', a.avoidFees)}</div>
      <div class="row"><div class="row-item"><div class="label">Additional Requirements</div><textarea id="d_additionalRequirements" rows="2" style="width:100%" data-change="autosaveDetail">${esc(a.additionalRequirements || '')}</textarea></div></div>
    </div>`;
}

function termsTab(a, page){
  const set = a.dates.opened ? `Set when you opened it on ${fmtDate(a.dates.opened)}` : 'Copied from the offer';
  let html = `<div class="acct-lock">${ic('lock')}<div>${editTerms ? 'Editing the terms. Changes save as you go.' : esc(set)}</div>
    <button class="sec small" data-action="editDetailTerms">${editTerms ? 'Done' : 'Edit'}</button></div>`;
  if(editTerms) html += termsEditHTML(a);
  else {
    const dd = a.directDepositTotal || 0, nb = a.nbDeposits || 0, days = a.daysToCompleteReq;
    const purch = bonusPurchases(a).count;
    const rows = [
      ['Bonus', (a.bonus ? dollars(a.bonus) : 'Not on file') + (a.referralValue ? ` (plus ${dollars(a.referralValue)} referral)` : '')],
      ['Direct deposit', dd ? `${dollars(dd)}${nb > 1 ? ` over ${nb} deposits` : ''}${days ? ` in ${days} days` : ''}` : 'None'],
      ['Debit purchases', purch ? String(purch) : 'None'],
      ['Minimum balance', a.minBalance ? `${dollars(a.minBalance)}${a.minBalDays ? ` for ${a.minBalDays} days` : ''}` : 'None'],
      ['Monthly fee', monthlyFeeText(a)],
      ['Early closing fee', earlyFeeText(a)],
      ['Bonus posts', a.bonusTiming || 'Not on file'],
      ['Get it again', reopenText(a)],
    ];
    if(a.additionalRequirements) rows.push(['Other requirements', a.additionalRequirements]);
    html += `<div class="card acct-card terms-list">${rows.map(([l, v]) => line(l, v, nf(v))).join('')}</div>`;
  }
  if(page) html += `<a class="card acct-card acct-page-link" href="${esc(page)}" target="_blank" rel="noopener noreferrer"><span>${esc(a.institution)}'s offer page</span>${ic('ext', 18)}</a>`;
  html += `<div class="card acct-card"><div class="acct-sec"><label for="d_notes">Notes</label></div>
    <textarea id="d_notes" rows="3" style="width:100%" placeholder="None yet" data-change="autosaveDetail">${esc(a.notes || '')}</textarea></div>`;
  return html;
}

export function render_detail(){
  const section = $('#section-detail');
  const a = accounts.find(x => x.id === editingId);
  if(!a) { section.innerHTML = '<div class="empty">Account not found.</div>'; return; }

  // Backfill new fields on older records
  if(a.dates.plannedOpen === undefined) a.dates.plannedOpen = null;
  if(!a.tasks) a.tasks = {};
  if(!a.reminders) a.reminders = [];
  if(!a.ddPlan) a.ddPlan = [];

  let backLabel = 'Back';
  if(calReturnMonth || lastTab === 'calendar') backLabel = 'Back to Calendar';
  else if(lastTab === 'today') backLabel = 'Back to Today';
  else if(lastTab === 'active') backLabel = 'Back to Accounts';
  else if(lastTab === 'planned') backLabel = 'Back to Planned';
  const backFn = calReturnMonth ? 'backToCalendar' : 'backFromDetail';

  // The account keeps its own copy of the offer's terms; the bank page falls
  // back to the offer's for accounts made before the link was copied over.
  const page = bankPage(a) || bankPage(offers.find(o => o.id === a.offerId));
  let buttons = '';
  if(a.status === 'planned') buttons = `<button data-action="markStep" data-a1="${esc(a.id)}" data-a2="open">Mark opened</button>
    <button class="sec" data-action="markDeclined">Declined</button>`;
  else if(a.status === 'open'){
    const moved = (a.stepsDone || {}).moveOut;
    buttons = `${moved ? `<span class="acct-moved">Money moved ${esc(fmtDate(moved))}</span>` : `<button class="sec" data-action="transferMoney">${ic('transfer')}Transfer money</button>`}
      <button class="sec" data-action="closeAccountDetail">${ic('close')}Close account</button>`;
  }
  const tab = (id, label) => `<button class="chip${detailTab === id ? ' active' : ''}" role="tab" aria-selected="${detailTab === id}" data-action="detailTab" data-a1="${id}">${label}</button>`;
  let html = `
    <div class="detail-back-bar acct-head">
      <button class="icon-btn" data-action="${backFn}" aria-label="${backLabel}" title="${backLabel}">${ic('back')}</button>
      <div class="acct-title"><div class="acct-name">${esc(a.institution)}</div><div class="acct-sub">${headSub(a)} <span id="d_saved" class="acct-saved" aria-live="polite"></span></div></div>
      ${page ? `<a class="icon-btn detail-bank-link" href="${esc(page)}" target="_blank" rel="noopener noreferrer" aria-label="Open ${esc(a.institution)}'s offer page" title="Offer page">${ic('ext')}</a>` : ''}
      <button class="icon-btn" data-action="detailMore" aria-label="More" title="More">${ic('more')}</button>
    </div>
    <div class="card acct-summary" id="d_summary">${summaryHTML(a)}</div>
    ${buttons ? `<div class="acct-actions">${buttons}</div>` : ''}
    <div class="chips acct-tabs" role="tablist">${tab('todo', 'To do')}${tab('money', 'Money')}${tab('terms', 'Terms')}</div>
  `;
  html += detailTab === 'money' ? moneyTab(a) : detailTab === 'terms' ? termsTab(a, page) : todoTab(a);
  section.innerHTML = html;
}

// ---- Account page controls ----
export function setDetailTab(t){
  captureFields();
  detailTab = t === 'money' || t === 'terms' ? t : 'todo';
  render_detail();
}
export function toggleEditTerms(){
  captureFields();
  editTerms = !editTerms;
  render_detail();
}
export function toggleAddReminder(){ captureFields(); addingRem = !addingRem; render_detail(); if(addingRem){ const f = $('#d_new_rem_note'); if(f) f.focus(); } }
export function toggleAddDD(){ captureFields(); addingDD = !addingDD; render_detail(); if(addingDD){ const f = $('#d_new_dd_date'); if(f) f.focus(); } }

// Fields save as they change: no Save button. The header says when it's done.
function savedNote(t){ const e = $('#d_saved'); if(e) e.textContent = t ? '· ' + t : ''; }
export function autosaveDetail(){
  captureFields();
  const a = accounts.find(x => x.id === editingId);
  if(!a) return;
  savedNote('Saving…');
  return saveAccounts('Update account: ' + a.institution).then(() => {
    savedNote('Saved');
    const s = $('#d_summary');
    if(s && editingId === a.id) s.innerHTML = summaryHTML(a);
  }, e => { savedNote('Not saved'); reportSaveError(e); });
}

// The More menu: rarer and riskier actions.
export async function detailMore(){
  const a = accounts.find(x => x.id === editingId);
  if(!a) return;
  const canDate = a.status === 'open' && a.dates.opened;
  const v = await modal(`<div class="more-sheet" aria-label="More for ${esc(a.institution)}">
    <button class="sec" data-mval="terms">Edit terms</button>
    ${canDate ? '<button class="sec" data-mval="dates">Change step dates</button>' : ''}
    <button class="sec" data-mval="offers">Move back to Offers</button>
    <button class="sec more-danger" data-mval="delete">Delete this account</button></div>`);
  if(v === 'terms'){ captureFields(); detailTab = 'terms'; editTerms = true; render_detail(); }
  else if(v === 'dates') { captureFields(); await futureReminders(a.id); }
  else if(v === 'offers') await moveToOffers();
  else if(v === 'delete') await deleteAccountDetail();
}

// Transfer money: records the money as moved to the main bank account (the
// transfer step), so the checklist and Today move on. The bank does the moving.
export async function transferMoney(){
  captureFields();
  const a = accounts.find(x => x.id === editingId);
  if(!a) return;
  a.stepsDone = {...(a.stepsDone || {}), moveOut: todayISO()};
  render_detail();
  toast('Marked the money as moved out of ' + a.institution);
  await saveAccounts('Money moved: ' + a.institution);
}

export function backFromDetail(){
  captureFields();
  saveAccounts('Update account').catch(e => toast('Save error: ' + e.message));
  editingId = null;
  show(lastTab);
}

export async function persistDetail(msg){
  try {
    await saveAccounts(msg);
    render_detail();
  } catch(e) {
    toast('Save error: ' + e.message);
  }
}

export async function toggleTask(key){
  captureFields();
  const a = accounts.find(x => x.id === editingId);
  if(!a) return;
  a.tasks[key] = !a.tasks[key];
  await persistDetail('Update task');
}

export async function toggleReminderDetail(remId){
  captureFields();
  const a = accounts.find(x => x.id === editingId);
  const r = a && a.reminders.find(x => x.id === remId);
  if(!r) return;
  r.done = !r.done;
  await persistDetail('Toggle reminder');
}

export async function deleteReminder(remId){
  if(!await confirmModal('Delete this reminder?', 'Delete', true)) return;
  captureFields();
  const a = accounts.find(x => x.id === editingId);
  if(!a) return;
  a.reminders = a.reminders.filter(x => x.id !== remId);
  await persistDetail('Delete reminder');
}

export async function addReminder(){
  captureFields();
  const a = accounts.find(x => x.id === editingId);
  if(!a) return;
  const date = $('#d_new_rem_date').value;
  const note = $('#d_new_rem_note').value.trim();
  if(!date || !note) { toast('Reminder needs a date and a note'); return; }
  a.reminders.push({ id: uid('r'), date, note, done: false });
  addingRem = false;
  await persistDetail('Add reminder');
}

export async function deleteDD(index){
  if(!await confirmModal('Remove this direct-deposit entry?', 'Remove', true)) return;
  captureFields();
  const a = accounts.find(x => x.id === editingId);
  if(!a) return;
  a.ddPlan.splice(index, 1);
  await persistDetail('Delete DD entry');
}

export async function addDD(){
  captureFields();
  const a = accounts.find(x => x.id === editingId);
  if(!a) return;
  const payrollDate = $('#d_new_dd_date').value;
  const amount = parseMoney($('#d_new_dd_amount').value);
  if(!payrollDate || amount == null) { toast('DD entry needs a date and amount'); return; }
  a.ddPlan.push({ payrollDate, amount });
  a.ddPlan.sort((x, y) => x.payrollDate.localeCompare(y.payrollDate));
  addingDD = false;
  await persistDetail('Add DD entry');
}

export async function suggestDD(){
  captureFields();
  const a = accounts.find(x => x.id === editingId);
  if(!a) return;
  if(!(a.directDepositTotal > 0)){ toast('No DD requirement to schedule'); return; }
  if(!ddWindow(a)){ toast('Add the opened or planned-open date first'); return; }
  if(a.status !== 'planned' && a.status !== 'open'){ toast('Only planned or open accounts get a DD plan'); return; }
  if(a.dates.bonusPaidOut){ toast('Bonus already paid out, so no DD plan is needed'); return; }
  const before = new Map(accounts.map(x => [x, JSON.stringify(x.ddPlan || [])]));
  const {short} = planDeposits(a);
  const moved = accounts.filter(x => x !== a && before.get(x) !== JSON.stringify(x.ddPlan || []));
  const mine = short.find(x => x.account === a);
  let msg = mine ? `Short ${money(mine.amount)} of ${money(a.directDepositTotal)} by the deadline`
    : `Planned ${money(a.directDepositTotal)} over ${(a.ddPlan || []).length} payday(s)`;
  if(moved.length) msg += ` · also moved ${moved.map(x => x.institution).join(', ')}`;
  toast(msg);
  await persistDetail('Auto-suggest DD plan');
}

export async function saveAccountDetail(){
  captureFields();
  try {
    await saveAccounts('Update account');
    toast('Saved');
  } catch(e) {
    toast('Save error: ' + e.message);
  }
}

// Close account (Isaiah, Dec 6: it should be instant). After the one
// question, the page leaves at once and the save runs behind it; if the save
// fails, a message with Retry stays up so the close isn't lost.
function applyClose(a){
  a.status = 'closed';
  if(!a.dates.closed) a.dates.closed = todayISO();
  fillReopenAfter(a);
}
function saveClose(id, inst){
  return saveAccounts('Close account: ' + inst).catch(e => {
    console.warn('Close not saved:', e && e.message);
    toastAction(`${inst} wasn't saved as closed.`, 'Retry', () => {
      const a = accounts.find(x => x.id === id);
      if(a && a.status !== 'closed') applyClose(a);
      saveClose(id, inst);
    });
  });
}
export async function closeAccountDetail(){
  const a0 = accounts.find(x => x.id === editingId);
  if(!a0) return;
  const ok = await modal(`<p>Close ${esc(a0.institution)}? Its status will be set to <strong>closed</strong>.</p>
    <div class="row"><button class="sec" data-mcancel>Cancel</button><button class="danger" data-mval="yes">Close account</button></div>`);
  if(ok !== 'yes') return;
  captureFields();
  const a = accounts.find(x => x.id === editingId);
  if(!a) return;
  applyClose(a);
  editingId = null;
  toast(a.institution + ' closed');
  if(calReturnMonth) backToCalendar(); else show(lastTab);
  saveClose(a.id, a.institution);
}

// Status dropdown handler: intercept "move to offers" and reset on cancel.
export function onStatusSelectChange(sel){
  if(sel.value !== 'move_offers') return autosaveDetail();
  const a = accounts.find(x => x.id === editingId);
  const prev = a ? a.status : 'planned';
  moveToOffers().then(ok => {
    if(!ok && sel && sel.isConnected) sel.value = prev;
  });
}

// Move an account back to the Offers backlog (the reverse of "Promote").
export async function moveToOffers(){
  if(!await confirmModal('Move this account back to the Offers backlog? Its open/close dates, reminders, and DD plan will be cleared.', 'Move to Offers')) return false;
  captureFields();
  const a = accounts.find(x => x.id === editingId);
  if(!a) return;
  const orig = a.offerId && offers.find(o => o.id === a.offerId);
  if(orig) orig.status = 'backlog';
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
  setAccounts(accounts.filter(x => x.id !== editingId));
  try {
    await saveBatch(['db/offers.json', 'db/accounts.json'], 'Move account to offers: ' + a.institution);
    afterAccountsSaved();
    toast(a.institution + ' moved to Offers');
    editingId = null;
    show('offers');
    return true;
  } catch(e) {
    reportSaveError(e);
    return false;
  }
}

export async function deleteAccountDetail(){
  const ok = await modal(`<p>Permanently delete this account? This cannot be undone.</p>
    <div class="row"><button class="sec" data-mcancel>Cancel</button><button class="danger" data-mval="yes">Delete</button></div>`);
  if(ok !== 'yes') return;
  setAccounts(accounts.filter(x => x.id !== editingId));
  try {
    await saveAccounts('Delete account');
    toast('Account deleted');
    editingId = null;
    show(lastTab);
  } catch(e) {
    toast('Save error: ' + e.message);
  }
}


// The calendar clears this when it opens a day; it lives here with the screen it drives.
export function setEditingId(v){ editingId = v; resetDetailView(); }
