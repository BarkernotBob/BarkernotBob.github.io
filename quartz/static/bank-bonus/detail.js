// Bank Bonus Tracker: detail.js, one part of the app (app.js starts it).
import { esc } from '/static/shared/text.js';
import { accounts, config, offers, setAccounts } from './store.js';
import { $, confirmModal, fmtDate, fmtMoneyInput, modal, money, parseMoney, reformatMoney, toast, todayISO, uid } from './ui.js';
import { reportSaveError, saveBatch } from './sync.js';
import { afterAccountsSaved, lastTab, saveAccounts, show } from './load.js';
import { REOPEN_FROM, deadlineLine, fillReopenAfter, reopenRule } from './rules.js';
import { declineCardHTML, markDeclined, stepsCardHTML } from './steps.js';
import { bankPage } from './offers.js';
import { ddWindow, planDeposits } from './paycheck.js';
import { backToCalendar, calReturnMonth } from './calendar.js';

// --------- Account detail / edit screen ---------
export let editingId = null;

export function editAccount(accountId){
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

export function render_detail(){
  const section = $('#section-detail');
  const a = accounts.find(x => x.id === editingId);
  if(!a) { section.innerHTML = '<div class="empty">Account not found.</div>'; return; }

  // Backfill new fields on older records
  if(a.dates.plannedOpen === undefined) a.dates.plannedOpen = null;
  if(!a.tasks) a.tasks = {};
  if(!a.reminders) a.reminders = [];
  if(!a.ddPlan) a.ddPlan = [];

  const peopleOpts = (config.people || []).map(p =>
    `<option value="${esc(p)}" ${p === a.person ? 'selected' : ''}>${esc(p)}</option>`).join('');
  const statusOpts = ['planned','open','closed','declined'].map(s =>
    `<option value="${s}" ${s === a.status ? 'selected' : ''}>${s}</option>`).join('')
    + `<option value="move_offers">→ Move to Offers backlog</option>`;

  const num = (id, label, val) =>
    `<div class="row-item"><div class="label">${label}</div><input type="number" id="${id}" value="${val == null ? '' : val}" step="0.01"></div>`;
  const txt = (id, label, val) =>
    `<div class="row-item"><div class="label">${label}</div><input type="text" id="${id}" value="${esc(val == null ? '' : val)}"></div>`;
  const dat = (id, label, val) =>
    `<div class="row-item"><div class="label">${label}</div><input type="date" id="${id}" value="${esc(val || '')}"></div>`;
  const mon = (id, label, val) =>
    `<div class="row-item"><div class="label">${label}</div><div class="money-field"><span class="money-prefix">$</span><input type="text" inputmode="decimal" id="${id}" value="${fmtMoneyInput(val)}" data-blur="reformatMoney"></div></div>`;

  let backLabel = '← Back';
  if(calReturnMonth) backLabel = '← Calendar';
  else if(lastTab === 'calendar') backLabel = '← Calendar';
  else if(lastTab === 'today') backLabel = '← Today';
  else if(lastTab === 'active') backLabel = '← Accounts';
  else if(lastTab === 'planned') backLabel = '← Planned';
  const backFn = calReturnMonth ? 'backToCalendar' : 'backFromDetail';

  // The account keeps its own copy of the offer's terms; the bank page falls
  // back to the offer's for accounts made before the link was copied over.
  const page = bankPage(a) || bankPage(offers.find(o => o.id === a.offerId));
  let html = `
    <div class="detail-back-bar">
      <button class="sec" data-action="${backFn}">${backLabel}</button>
      ${page ? `<a class="detail-bank-link" href="${esc(page)}" target="_blank" rel="noopener noreferrer">Open the bank's page ↗</a>` : ''}
    </div>
    <div class="card">
      <div class="row">${txt('d_institution','Institution', a.institution)}
        <div class="row-item"><div class="label">Person</div><select id="d_person">${peopleOpts}</select></div>
        <div class="row-item"><div class="label">Status</div><select id="d_status" data-change="onStatusSelectChange">${statusOpts}</select></div>
      </div>
      <div class="row">${mon('d_bonus','Bonus', a.bonus)}${mon('d_referralValue','Referral', a.referralValue)}${mon('d_directDepositTotal','DD Total', a.directDepositTotal)}</div>
      <div class="row">${num('d_nbDeposits','# Deposits', a.nbDeposits)}${mon('d_minBalance','Min Balance', a.minBalance)}${num('d_minBalDays','Min Bal Days', a.minBalDays)}</div>
      <div class="row">${num('d_daysToCompleteReq','Days to Complete Req', a.daysToCompleteReq)}${txt('d_bonusTiming','Bonus Timing', a.bonusTiming)}</div>
      <div class="row">
        <div class="row-item"><div class="label">Get it again?</div><select id="d_reopenRule">${[['', 'Not on file'], ['wait', 'Yes, after a wait'], ['once', 'No, only once']].map(([v, l]) => `<option value="${v}"${(reopenRule(a) || '') === v ? ' selected' : ''}>${l}</option>`).join('')}</select></div>
        ${num('d_monthsTillReopen','Months till Reopen', a.monthsTillReopen)}
        <div class="row-item"><div class="label">Counted from</div><select id="d_reopenFrom">${Object.entries(REOPEN_FROM).map(([v, l]) => `<option value="${v}"${(a.reopenFrom || 'paid') === v ? ' selected' : ''}>${esc(l)}</option>`).join('')}</select></div>
      </div>
      <div class="row">${txt('d_avoidFees','Avoid Fees', a.avoidFees)}</div>
      <div class="row"><div class="row-item"><div class="label">Additional Requirements</div><textarea id="d_additionalRequirements" rows="2" style="width:100%">${esc(a.additionalRequirements || '')}</textarea></div></div>
      <div class="row"><div class="row-item"><div class="label">Notes</div><textarea id="d_notes" rows="2" style="width:100%">${esc(a.notes || '')}</textarea></div></div>
    </div>

    <div class="card">
      <div class="card-header">Dates</div>
      <div class="row">${dat('d_date_plannedOpen','Planned Open', a.dates.plannedOpen)}${dat('d_date_opened','Opened', a.dates.opened)}${dat('d_date_firstDD','First DD', a.dates.firstDD)}</div>
      <div class="row">${dat('d_date_bonusPaidOut','Bonus Paid Out', a.dates.bonusPaidOut)}${dat('d_date_closed','Closed', a.dates.closed)}${dat('d_date_reopenAfter','Reopen After', a.dates.reopenAfter)}</div>
      ${deadlineLine(a)}
    </div>

  `;
  html += declineCardHTML(a) + stepsCardHTML(a);

  // Reminders
  html += `<div class="card"><div class="card-header">Reminders</div><div class="reminder-list">`;
  if(a.reminders.length === 0) {
    html += '<div style="color:var(--muted);font-size:13px;margin-bottom:8px">No reminders yet.</div>';
  } else {
    a.reminders.forEach(r => {
      html += `<div class="reminder-item">
        <div><input type="checkbox" class="checkbox" ${r.done ? 'checked' : ''} data-change="toggleReminderDetail" data-a1="${esc(r.id)}">
        <span style="${r.done ? 'text-decoration:line-through;color:var(--muted)' : ''}">${esc(r.note)}</span>
        <span class="reminder-date"> — ${esc(fmtDate(r.date))}</span></div>
        <button class="danger" style="font-size:12px;padding:2px 8px" data-action="deleteReminder" data-a1="${esc(r.id)}">×</button>
      </div>`;
    });
  }
  html += `<div class="row" style="margin-top:8px">
      <input type="date" id="d_new_rem_date">
      <input type="text" id="d_new_rem_note" placeholder="Reminder note" style="flex:1">
      <button data-action="addReminder">Add</button>
    </div></div>`;

  // DD Plan
  html += `<div class="card"><div class="card-header">Direct Deposit Plan</div>`;
  if(a.ddPlan.length === 0) {
    html += '<div style="color:var(--muted);font-size:13px;margin-bottom:8px">No DD scheduled yet.</div>';
  } else {
    a.ddPlan.forEach((dd, i) => {
      html += `<div class="reminder-item">
        <div><strong>${money(dd.amount)}</strong> <span class="reminder-date">on ${esc(fmtDate(dd.payrollDate))}${dd.auto ? ' · suggested' : ''}</span></div>
        <button class="danger" style="font-size:12px;padding:2px 8px" data-action="deleteDD" data-a1="${i}">×</button>
      </div>`;
    });
  }
  html += `<div class="action-bar" style="margin-top:4px">
      <button class="sec" data-action="suggestDD">Auto-suggest</button>
    </div>
    <div style="font-size:12px;color:var(--muted);margin:4px 0 8px">Auto-suggest starts on the first payday ${esc(String((config.paycheck || {}).ddClearDays ?? 21))} days after opening and ends by the requirement deadline, using only what's left of each paycheck. The earliest deadline gets first claim. If <b># Deposits</b> is set, it splits the DD total evenly (e.g. 12 × $10). Deposits you add by hand stay put.</div>
    <div class="row" style="margin-top:8px">
      <input type="date" id="d_new_dd_date">
      <div class="money-field" style="flex:1;min-width:120px"><span class="money-prefix">$</span><input type="text" inputmode="decimal" id="d_new_dd_amount" placeholder="Amount" data-blur="reformatMoney"></div>
      <button data-action="addDD">Add</button>
    </div></div>`;

  // Actions
  html += `<div class="card">
    <div class="action-bar">
      <button data-action="saveAccountDetail">Save Changes</button>
      <button class="sec" data-action="closeAccountDetail">Close Account</button>
      ${a.status === 'planned' ? '<button class="sec" data-action="markDeclined">Declined</button>' : ''}
      <button class="sec" data-action="moveToOffers">Move to Offers</button>
      <button class="danger" data-action="deleteAccountDetail">Delete</button>
    </div>
  </div>`;

  section.innerHTML = html;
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

export async function closeAccountDetail(){
  const ok = await modal(`<p>Close this account? Status will be set to <strong>closed</strong>.</p>
    <div class="row"><button class="sec" data-mcancel>Cancel</button><button class="danger" data-mval="yes">Close Account</button></div>`);
  if(ok !== 'yes') return;
  captureFields();
  const a = accounts.find(x => x.id === editingId);
  if(!a) return;
  a.status = 'closed';
  if(!a.dates.closed) a.dates.closed = todayISO();
  fillReopenAfter(a);
  try {
    await saveAccounts('Close account: ' + a.institution);
    toast('Account closed');
    editingId = null;
    show(lastTab);
  } catch(e) {
    toast('Save error: ' + e.message);
  }
}

// Status dropdown handler: intercept "move to offers" and reset on cancel.
export function onStatusSelectChange(sel){
  if(sel.value !== 'move_offers') return;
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
export function setEditingId(v){ editingId = v; }
