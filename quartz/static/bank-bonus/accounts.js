// Bank Bonus Tracker: accounts.js, one part of the app (app.js starts it).
import { esc } from '/static/shared/text.js';
import { accounts, config, offers } from './store.js';
import { $, $$, fmtDate, foldHTML, itemHTML, modal, money, parseMoney, personHue, still, toast, todayISO, uid } from './ui.js';
import { background, rerenderCurrent, undoable } from './sync.js';
import { beside, openView, saveAccounts, show } from './load.js';
import { reopenDate, reopenRule } from './rules.js';
import { DECLINE_REASONS, accountFill, accountSteps, fillSays, stepWhen } from './steps.js';
import { cap } from './today.js';
import { fitDeposits } from './opening.js';
import { render_offerList } from './offers.js';
import { resetDetailView } from './detail.js';

// Who and what each list is showing. The list redraws on its own, so typing a
// search never loses the field.
export const listFilter = { active: {person: 'all', q: '', searching: false}, offers: {person: 'all', q: '', searching: false} };
const LISTS = {active: () => render_accountList(), offers: () => render_offerList()};

export function filterHTML(tab){
  const f = listFilter[tab];
  const people = (config.people || []).length > 1 ? ['all', ...config.people] : [];   // one person has nothing to pick
  return `<div class="filter" id="filter-${esc(tab)}"><div class="chips">${people.map(p =>
      `<button class="chip${f.person === p ? ' active' : ''}" aria-pressed="${f.person === p}" data-action="setPersonFilter" data-a1="${esc(tab)}" data-a2="${esc(p)}"${p === 'all' ? '' : ` style="--c:${personHue(p)}"`}>${still(p === 'all' ? 'Everyone' : p)}</button>`).join('')}</div>
    <button class="sec search-btn" data-action="openSearch" data-a1="${esc(tab)}"><svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><circle cx="11" cy="11" r="7"/><path d="M20 20l-4-4"/></svg><span class="vh">Search</span></button>
    <div class="search"${f.searching ? '' : ' hidden'}><input type="search" placeholder="Bank name" aria-label="Search by bank" autocomplete="off" value="${esc(f.q)}" data-input="setSearch" data-a1="${esc(tab)}">
      <button class="sec" data-action="closeSearch" data-a1="${esc(tab)}">Cancel</button></div></div>`;
}
export function setPersonFilter(tab, person){
  listFilter[tab].person = person;
  $$(`#filter-${tab} .chip`).forEach(c => { const on = c.dataset.a2 === person; c.classList.toggle('active', on); c.setAttribute('aria-pressed', on); });
  LISTS[tab]();
}
export function openSearch(tab){
  const box = $(`#filter-${tab} .search`);
  if(!box) return;
  listFilter[tab].searching = true;
  box.hidden = false;
  box.querySelector('input').focus();
}
export function closeSearch(tab){
  Object.assign(listFilter[tab], {q: '', searching: false});
  const box = $(`#filter-${tab} .search`);
  if(box){ box.hidden = true; box.querySelector('input').value = ''; }
  LISTS[tab]();
}
export function setSearch(tab, q){ listFilter[tab].q = q; LISTS[tab](); }
export const matches = (tab, bank, person) => {
  const f = listFilter[tab], q = f.q.trim().toLowerCase();
  return (f.person === 'all' || person === f.person) && (!q || String(bank || '').toLowerCase().includes(q));
};

export function render_active(){
  $('#section-active').innerHTML = `<div class="top"><h1>Accounts</h1><button class="link" data-action="addAccount">Add</button></div>
    ${filterHTML('active')}<div id="account-list"></div>`;
  render_accountList();
}
// Everything in one list: what's planned, what's open, then the closed and
// declined ones folded away.
export function render_accountList(){
  const box = $('#account-list');
  if(!box) return;
  const today = todayISO(), searching = !!listFilter.active.q.trim();
  const of = s => accounts.filter(a => a && a.status === s && matches('active', a.institution, a.person));
  const row = (a, subs, cls = '') => itemHTML({key: 'a:' + a.id, sel: 'a:' + a.id, action: 'editAccount', a1: a.id, title: a.institution, person: a.person,
    subs, amount: a.bonus ? money(a.bonus) : '', per: fillSays(a), fill: accountFill(a), cls});
  const by = (k, dir = 1) => (x, y) => dir * String((x.dates || {})[k] || '9999').localeCompare(String((y.dates || {})[k] || '9999'));
  const planned = of('planned').sort(by('plannedOpen')).map(a => {
    const d = a.dates, at = d.plannedOpen;
    if(d.applied && !d.opened) return row(a, [`Applied ${fmtDate(d.applied)}, waiting to hear`]);
    return row(a, [!at ? 'No date yet' : at < today ? {late: `Was to open ${fmtDate(at)}`} : `Open it ${at === today ? 'today' : fmtDate(at)}`]);
  });
  const open = of('open').map(a => {
    const next = accountSteps(a).filter(s => !s.done && s.due && s.id !== 'open').sort((x, y) => x.due.localeCompare(y.due))[0];
    const paid = a.dates.bonusPaidOut;
    return {paid, html: row(a, [paid ? `Bonus paid ${fmtDate(paid)}` : next ? next.label : a.dates.opened ? `Opened ${fmtDate(a.dates.opened)}` : 'No opening date on file',
      !paid && next && next.due >= today ? cap(stepWhen(next, today)) : null], paid ? 'paid' : '')};
  }).sort((x, y) => (x.paid ? 1 : 0) - (y.paid ? 1 : 0)).map(x => x.html);
  const closed = of('closed').sort(by('closed', -1)).map(a => {
    const again = reopenDate(a), when = a.dates.closed ? `Closed ${fmtDate(a.dates.closed)}` : 'Closed, no date on file';
    return row(a, [when, reopenRule(a) === 'once' ? 'Only once' : again ? (again > today ? `Again from ${fmtDate(again)}` : 'You can get it again') : null]);
  });
  const declined = of('declined').sort(by('declined', -1)).map(a =>
    row(a, [`Declined${a.dates.declined ? ' ' + fmtDate(a.dates.declined) : ''}: ${(DECLINE_REASONS[a.declineReason] || DECLINE_REASONS.other)[0]}`, a.dates.reopenAfter ? `Try again from ${fmtDate(a.dates.reopenAfter)}` : null]));
  const sec = (title, rows, none, id) => rows.length || !searching ? `<div class="list" data-list="${id}"><div class="sec-head"><h2>${title}</h2><span class="soft sm">${rows.length || ''}</span></div>${rows.join('') || `<p class="empty">${none}</p>`}</div>` : '';
  const html = sec('Planned', planned, 'Nothing planned. Accept one from your plan on Offers.', 'planned') + sec('Open', open, 'No open accounts.', 'open')
    + (closed.length ? foldHTML('closed', 'Closed', closed.length, closed.join(''), searching) : '') + (declined.length ? foldHTML('declined', 'Declined', declined.length, declined.join(''), searching) : '');
  box.innerHTML = html || '<p class="empty">No bank by that name.</p>';
}

// An account made by hand, with no offer behind it.
export async function addAccount(){
  if(!(config.people || []).length){ toast('Add people in Settings first'); return; }
  const personOpts = (config.people || []).map(p => `<option value="${esc(p)}">${esc(p)}</option>`).join('');
  const mon = (id, label) => `<div class="row-item"><label class="label" for="${id}">${label}</label><div class="money-field"><span class="money-prefix">$</span><input type="text" inputmode="decimal" id="${id}" placeholder="0" data-blur="reformatMoney"></div></div>`;
  const r = await modal(`<h2>Add an account</h2><p class="soft">For a bank that isn't in your offers.</p>
    <div class="row"><div class="row-item"><label class="label" for="na_inst">Bank</label><input type="text" id="na_inst" required autofocus></div>
      <div class="row-item"><label class="label" for="na_person">Whose</label><select id="na_person">${personOpts}</select></div></div>
    <div class="row"><div class="row-item"><label class="label" for="na_status">It's</label><select id="na_status"><option value="open">Open already</option><option value="planned">Planned</option></select></div>
      <div class="row-item"><label class="label" for="na_date">Opened, or to open</label><input type="date" id="na_date" value="${esc(todayISO())}"></div></div>
    <div class="row">${mon('na_bonus', 'Bonus, if there is one')}${mon('na_dd', 'Direct deposit it needs')}</div>
    <div class="btns"><button class="sec" data-mcancel>Cancel</button><button data-mval="save">Add</button></div>`);
  if(r !== 'save') return;
  const inst = $('#na_inst').value.trim();
  if(!inst){ toast('Add the bank\'s name'); return; }
  const status = $('#na_status').value, on = $('#na_date').value || null;
  const acc = {
    id: uid('a'), offerId: null, institution: inst, person: $('#na_person').value, status,
    bonus: parseMoney($('#na_bonus').value) || 0, referralValue: null,
    directDepositTotal: parseMoney($('#na_dd').value) || 0, requiresMultipleDeposits: false,
    nbDeposits: null, minBalance: null, minBalDays: null, additionalRequirements: '',
    daysToCompleteReq: parseMoney($('#na_bonus').value) ? 90 : null, bonusTiming: '', avoidFees: '', churnable: false, monthsTillReopen: null, notes: '',
    dates: { plannedOpen: status === 'planned' ? on : null, opened: status === 'open' ? on : null,
      firstDD: null, bonusPaidOut: null, closed: null, reopenAfter: null },
    tasks: {}, reminders: [], ddPlan: []
  };
  accounts.push(acc);
  background(saveAccounts('Add account: ' + inst));
  show('active');
  resetDetailView();
  if(beside()) openView({kind: 'account', id: acc.id});
  toast(inst + ' added');
}

// A planned account that isn't happening yet: pick another day.
export async function movePlanned(accountId){
  const a = accounts.find(x => x.id === accountId);
  if(!a) return;
  const o = offers.find(x => x.id === a.offerId), today = todayISO();
  const v = await modal(`<h2>Open ${esc(a.institution)} on</h2>
    ${o && o.expires ? `<p class="${o.expires < today ? 'late' : 'soft'}">The offer end${o.expires < today ? 'ed' : 's'} ${esc(fmtDate(o.expires))}.</p>` : '<p class="soft">No end date on file for this offer.</p>'}
    <input type="date" id="mv_date" aria-label="Open on" value="${esc(a.dates.plannedOpen && a.dates.plannedOpen > today ? a.dates.plannedOpen : today)}">
    <div class="btns"><button class="sec" data-mcancel>Cancel</button><button data-mval="save">Move it</button></div>`);
  if(v !== 'save') return;
  const on = $('#mv_date').value;
  if(!on || !accounts.includes(a)) return;
  undoable(['db/accounts.json'], 'Move: ' + a.institution, `${a.institution} moved to ${fmtDate(on)}`, () => { a.dates.plannedOpen = on; fitDeposits(a); });
  rerenderCurrent();
}
