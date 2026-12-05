// Bank Bonus Tracker: accounts.js, one part of the app (app.js starts it).
import { esc } from '/static/shared/text.js';
import { accounts, config } from './store.js';
import { $, currentTab, fmtDate, modal, money, parseMoney, personChip, reformatMoney, statusPill, toast, todayISO, uid } from './ui.js';
import { rerenderCurrent } from './sync.js';
import { RENDERERS, saveAccounts, show } from './load.js';
import { deadlineLine } from './rules.js';
import { DECLINE_REASONS } from './steps.js';
import { render_today } from './today.js';
import { editAccount } from './detail.js';

// Per-tab browse filters (person + free-text search).
export const acctFilter = { active: {person:'all', q:'', status:'open'}, planned: {person:'all', q:''} };

export function filterBarHTML(tab){
  const f = acctFilter[tab];
  const personChips = ['all', ...(config.people || [])].map(p =>
    `<button class="chip ${f.person===p?'active':''}" data-action="setPersonFilter" data-a1="${esc(tab)}" data-a2="${esc(p)}">${p==='all'?'Everyone':esc(p)}</button>`).join('');
  const addLabel = tab==='active' ? '+ Add Account' : '+ Add Planned';
  const addStatus = tab==='active' ? 'open' : 'planned';
  // Accounts holds every status; Planned is one of its chips (its own section).
  const cur = tab === 'planned' ? 'planned' : (acctFilter.active.status || 'open');
  const statusChips = `<div class="chips">${[['planned','Planned'],['open','Open'],['closed','Closed'],['declined','Declined']].map(([v, l]) =>
      `<button class="chip ${cur===v?'active':''}" data-action="setStatusFilter" data-a1="${v}">${l}</button>`).join('')}</div>`;
  return `<div class="filter-bar">
      ${statusChips}
      <div class="chips">${personChips}</div>
      <input class="search-input" type="search" placeholder="Search institution… ( / )" value="${esc(f.q)}"
        data-input="setSearchFilter" data-a1="${esc(tab)}">
      <button data-action="addAccount" data-a1="${esc(addStatus)}">${addLabel}</button>
    </div>`;
}
export function setPersonFilter(tab, person){ acctFilter[tab].person = person; const fn = RENDERERS[tab]; if(fn) fn(); }
export function setStatusFilter(status){
  if(status === 'planned'){ show('planned'); return; }
  acctFilter.active.status = status;
  if(currentTab() === 'active') render_active(); else show('active');
}
export function setSearchFilter(tab, q){
  acctFilter[tab].q = q;
  const ql = q.trim().toLowerCase();
  document.querySelectorAll(`#section-${tab} [data-inst]`).forEach(card => {
    card.style.display = card.getAttribute('data-inst').includes(ql) ? '' : 'none';
  });
}
export function matchPerson(tab, a){ const p = acctFilter[tab].person; return p==='all' || a.person===p; }

export function render_active(){
  const section = $('#section-active');
  const sf = acctFilter.active.status || 'open';
  const visible = accounts.filter(a => a.status === sf && matchPerson('active', a));

  if(accounts.filter(a => a.status === sf).length === 0){
    const emptyMsg = sf === 'closed' ? 'No closed accounts yet.' : sf === 'declined' ? 'No declined applications.' : 'No open accounts yet.';
    section.innerHTML = filterBarHTML('active') + `<div class="empty">${emptyMsg}</div>`;
    return;
  }

  let html = filterBarHTML('active');

  if(sf === 'declined'){
    visible.forEach(a => {
      const why = (DECLINE_REASONS[a.declineReason] || DECLINE_REASONS.other)[0];
      html += `<div class="card clickable st-closed" data-inst="${esc((a.institution||'').toLowerCase())}" data-action="editAccount" data-a1="${esc(a.id)}">
        <div class="card-header"><span class="card-title">${esc(a.institution)} ${personChip(a.person)}</span>${statusPill('declined')}</div>
        <div class="row">
          <div class="row-item"><div class="label">Declined</div><div class="value">${fmtDate(a.dates.declined)||'—'}</div></div>
          <div class="row-item"><div class="label">Try again from</div><div class="value">${fmtDate(a.dates.reopenAfter)||'—'}</div></div>
        </div>
        <div class="offer-notes">${esc(why)}</div>
      </div>`;
    });
  } else if(sf === 'closed'){
    visible.forEach(a => {
      html += `<div class="card clickable st-closed" data-inst="${esc((a.institution||'').toLowerCase())}" data-action="editAccount" data-a1="${esc(a.id)}">
        <div class="card-header"><span class="card-title">${esc(a.institution)} ${personChip(a.person)}</span>${statusPill('closed')}</div>
        <div class="row">
          <div class="row-item"><div class="label">Bonus</div><div class="value money">${money(a.bonus)}</div></div>
          <div class="row-item"><div class="label">Opened</div><div class="value">${fmtDate(a.dates.opened)||'—'}</div></div>
          <div class="row-item"><div class="label">Closed</div><div class="value">${fmtDate(a.dates.closed)||'—'}</div></div>
          <div class="row-item"><div class="label">Bonus Paid</div><div class="value">${fmtDate(a.dates.bonusPaidOut)||'—'}</div></div>
        </div>
      </div>`;
    });
  } else {
    visible.forEach(a => {
      html += `<div class="card clickable st-open" data-inst="${esc((a.institution||'').toLowerCase())}" data-action="editAccount" data-a1="${esc(a.id)}">
        <div class="card-header"><span class="card-title">${esc(a.institution)} ${personChip(a.person)}</span>${statusPill('open')}</div>
        <div class="row">
          <div class="row-item"><div class="label">Bonus</div><div class="value money">${money(a.bonus)}</div></div>
          <div class="row-item"><div class="label">DD Total</div><div class="value money">${money(a.directDepositTotal)}</div></div>
          <div class="row-item"><div class="label">Opened</div><input type="date" class="date-quick" value="${esc(a.dates.opened||'')}" title="Opened date" data-stop="1" data-change="quickUpdateDate" data-a1="${esc(a.id)}" data-a2="opened"></div>
          <div class="row-item"><div class="label">First DD</div><input type="date" class="date-quick" value="${esc(a.dates.firstDD||'')}" title="First DD date" data-stop="1" data-change="quickUpdateDate" data-a1="${esc(a.id)}" data-a2="firstDD"></div>
        </div>
        ${deadlineLine(a)}
      </div>`;
    });
  }

  if(visible.length === 0) html += `<div class="empty">No matches for this filter.</div>`;
  section.innerHTML = html;
  setSearchFilter('active', acctFilter.active.q);
}

export function render_planned(){
  const section = $('#section-planned');
  const planned = accounts.filter(a => a.status === 'planned' && matchPerson('planned', a));

  if(accounts.filter(a => a.status === 'planned').length === 0) {
    section.innerHTML = filterBarHTML('planned') + `<div class="empty">No planned accounts yet.</div>`;
    return;
  }

  let html = filterBarHTML('planned');
  planned.forEach(a => {
    html += `<div class="card st-planned clickable" data-inst="${esc((a.institution||'').toLowerCase())}" data-action="editAccount" data-a1="${esc(a.id)}">
      <div class="card-header"><span class="card-title">${esc(a.institution)} ${personChip(a.person)}</span>${statusPill('planned')}</div>
      <div class="row">
        <div class="row-item"><div class="label">Bonus</div><div class="value money">${money(a.bonus)}</div></div>
        <div class="row-item"><div class="label">DD Req</div><div class="value money">${money(a.directDepositTotal)}</div></div>
        <div class="row-item"><div class="label">Planned Open</div><input type="date" class="date-quick" value="${esc(a.dates.plannedOpen||'')}" title="Planned open date" data-stop="1" data-change="quickUpdateDate" data-a1="${esc(a.id)}" data-a2="plannedOpen"></div>
      </div>
      <div class="action-bar" style="margin-top:0">
        <button data-stop="1" data-action="openPlanned" data-a1="${esc(a.id)}">Mark as opened</button>
        <button class="sec" data-stop="1" data-action="editAccount" data-a1="${esc(a.id)}">Edit</button>
      </div>
    </div>`;
  });
  if(planned.length === 0) html += `<div class="empty">No matches for this filter.</div>`;
  section.innerHTML = html;
  setSearchFilter('planned', acctFilter.planned.q);
}

// Quick inline date edit from the list cards (no detail-view round trip).
export async function quickUpdateDate(accountId, field, iso){
  const a = accounts.find(x => x.id === accountId);
  if(!a) return;
  a.dates[field] = iso || null;
  // Redraw the tab the edit came from too: its card shows deadlines worked out from these dates.
  try { await saveAccounts('Update ' + field); if(currentTab() !== 'today') render_today(); rerenderCurrent(); toast('Date updated'); }
  catch(e){ toast('Save error: ' + e.message); }
}

// Create a fresh account directly (no offer detour).
export async function addAccount(defaultStatus='planned'){
  if(!(config.people || []).length){ toast('Add people in Settings first'); return; }
  const personOpts = (config.people || []).map(p => `<option value="${esc(p)}">${esc(p)}</option>`).join('');
  const statusOpts = ['planned','open'].map(s => `<option value="${s}" ${s===defaultStatus?'selected':''}>${s}</option>`).join('');
  const r = await modal(`<p><strong>Add a new account</strong></p>
    <input type="text" id="na_inst" placeholder="Institution name" autofocus>
    <div class="row">
      <div class="row-item"><div class="label">Person</div><select id="na_person">${personOpts}</select></div>
      <div class="row-item"><div class="label">Status</div><select id="na_status">${statusOpts}</select></div>
    </div>
    <div class="row">
      <div class="row-item"><div class="label">Bonus</div><div class="money-field"><span class="money-prefix">$</span><input type="text" inputmode="decimal" id="na_bonus" placeholder="0" data-blur="reformatMoney"></div></div>
      <div class="row-item"><div class="label">DD required</div><div class="money-field"><span class="money-prefix">$</span><input type="text" inputmode="decimal" id="na_dd" placeholder="0" data-blur="reformatMoney"></div></div>
    </div>
    <div class="row" style="justify-content:flex-end"><button class="sec" data-mcancel>Cancel</button><button data-mval="save">Add</button></div>`);
  if(r !== 'save') return;
  const inst = $('#na_inst').value.trim();
  if(!inst){ toast('Institution name required'); return; }
  const status = $('#na_status').value;
  const acc = {
    id: uid('a'), offerId: null, institution: inst, person: $('#na_person').value, status,
    bonus: parseMoney($('#na_bonus').value) || 0, referralValue: null,
    directDepositTotal: parseMoney($('#na_dd').value) || 0, requiresMultipleDeposits: false,
    nbDeposits: null, minBalance: null, minBalDays: null, additionalRequirements: '',
    daysToCompleteReq: 90, bonusTiming: '', avoidFees: '', churnable: false, monthsTillReopen: null, notes: '',
    dates: { plannedOpen: status==='planned'?todayISO():null, opened: status==='open'?todayISO():null,
      firstDD: null, bonusPaidOut: null, closed: null, reopenAfter: null },
    tasks: { estatements:false, alerts:false, ddSetup:false, documented:false, reminders:false, referrals:false },
    reminders: [], ddPlan: []
  };
  accounts.push(acc);
  try {
    await saveAccounts('Add account: ' + inst);
    show(status==='open' ? 'active' : 'planned');
    render_today();
    toast(inst + ' added');
  } catch(e){ toast('Save error: ' + e.message); }
}

export async function openPlanned(accountId){
  const acc = accounts.find(a => a.id === accountId);
  if(acc && acc.status === 'planned') {
    acc.status = 'open';
    acc.dates.opened = todayISO();
    await saveAccounts('Open planned account: ' + acc.institution);
    render_planned();
    render_today();
    toast(acc.institution + ' marked as open');
  }
}
