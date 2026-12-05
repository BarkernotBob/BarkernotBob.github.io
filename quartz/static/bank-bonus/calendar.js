// Bank Bonus Tracker: calendar.js, one part of the app (app.js starts it).
import { esc } from '/static/shared/text.js';
import { accounts, config } from './store.js';
import { $, fmtMoneyInput, modal, money, parseMoney, personChip, reformatMoney, toast, todayISO } from './ui.js';
import { saveAccounts, saveConfig, show } from './load.js';
import { pct } from './hood.js';
import { calMonthGrid, isPayday, payState, paycheckAmountOn, usualPaycheckOn } from './paycheck.js';
import { captureFields, editAccount, setEditingId } from './detail.js';

// Tracks which calendar month the user came from when drilling into a bank detail.
export let calReturnMonth = null;

// Tap a calendar day → modal listing every direct deposit planned that day.
// Each bank row has a "View →" button that drills into the account detail.
export async function calDay(iso){
  const items = [];
  accounts.forEach(a => (a.ddPlan || []).forEach(dd => {
    if(dd.payrollDate === iso) items.push({inst: a.institution, person: a.person, amount: dd.amount, id: a.id});
  }));
  const cap = paycheckAmountOn(iso);
  const total = items.reduce((s,x) => s + x.amount, 0);
  const label = new Date(iso + 'T12:00:00Z').toLocaleDateString('en-US', {weekday:'long', month:'long', day:'numeric', year:'numeric', timeZone:'UTC'});
  let body = `<p style="margin:0 0 14px"><strong>${esc(label)}</strong></p>`;
  const payday = isPayday(iso);
  if(payday){
    const usual = usualPaycheckOn(iso);
    const note = cap !== usual ? ` <span style="color:var(--muted)">(usually ${money(usual)})</span>` : '';
    body += `<div style="display:flex;justify-content:space-between;align-items:center;gap:8px;margin:0 0 14px">
        <span>Paycheck: <strong>${money(cap)}</strong>${note}</span>
        <button class="sec small" data-mval="setpay">Change this paycheck</button>
      </div>`;
  }
  if(items.length === 0){
    body += `<p style="color:var(--muted);margin:0 0 18px">No direct deposits planned on this day.</p>`;
  } else {
    body += '<div class="reminder-list" style="margin:0 0 14px">';
    items.sort((a,b) => b.amount - a.amount).forEach(x => {
      body += `<div class="reminder-item" data-mval="goto_${x.id}">
        <div style="display:flex;align-items:center;gap:8px">${personChip(x.person)} <strong>${esc(x.inst)}</strong></div>
        <div style="display:flex;align-items:center;gap:8px">
          <span class="value money">${money(x.amount)}</span>
          <span style="color:var(--faint);font-size:18px">›</span>
        </div>
      </div>`;
    });
    body += '</div>';
    const st = payState(total, cap);
    const pct = cap > 0 ? Math.min(100, Math.round(total / cap * 100)) : 100;
    const free = Math.max(0, cap - total);
    const fill = st === 'over' ? 'var(--danger)' : st === 'full' ? 'var(--open)' : 'var(--warn)';
    body += `<div style="display:flex;justify-content:space-between;align-items:baseline;margin:0 0 6px">
        <span style="font-weight:600">${money(total)} of ${money(cap)}</span>
        <span class="pill pill-${st}">${st}</span>
      </div>
      <div class="prog"><i style="width:${pct}%;background:${fill}"></i></div>
      <p style="margin:6px 0 18px;font-size:13px;color:var(--muted)">${pct}% of paycheck used · ${money(free)} still free${st === 'over' ? ' · over by ' + money(total - cap) : ''}</p>`;
  }
  body += `<div class="row" style="justify-content:flex-end;margin:0"><button data-mval="ok">Close</button></div>`;
  const result = await modal(body);
  if(result === 'setpay') return setPaydayAmount(iso);
  if(result && result.startsWith('goto_')){
    calReturnMonth = iso.slice(0, 7);
    editAccount(result.slice(5));
  }
}

// Set one payday's paycheck when it isn't the usual amount (issue #16). Setting it
// back to the usual amount, or leaving it empty, clears the one-off.
export async function setPaydayAmount(iso){
  const usual = usualPaycheckOn(iso);
  const cur = paycheckAmountOn(iso);
  const label = new Date(iso + 'T12:00:00Z').toLocaleDateString('en-US', {month:'short', day:'numeric', year:'numeric', timeZone:'UTC'});
  const r = await modal(`<p style="margin:0 0 6px"><strong>Paycheck on ${esc(label)}</strong></p>
    <p style="margin:0 0 12px;font-size:13px;color:var(--muted)">For one payday only, like a bonus check. Usually ${money(usual)}; change that in Settings.</p>
    <div class="money-field" style="margin-bottom:14px"><span class="money-prefix">$</span><input type="text" inputmode="decimal" id="pay_amt" value="${esc(fmtMoneyInput(cur))}" data-blur="reformatMoney"></div>
    <div class="row"><button class="sec" data-mcancel>Cancel</button><button data-mval="save">Save</button></div>`);
  if(r !== 'save') return;
  const amt = parseMoney($('#pay_amt').value);
  if(amt != null && amt <= 0){ toast('Enter a paycheck above $0'); return; }
  const pc = config.paycheck || (config.paycheck = {});
  const bumps = {...(pc.bumps || {})};
  if(amt == null || amt === usual) delete bumps[iso]; else bumps[iso] = amt;
  pc.bumps = bumps;
  try { await saveConfig('Set paycheck for ' + iso); render_calendar(); toast(amt == null || amt === usual ? 'Back to the usual paycheck' : 'Paycheck set to ' + money(amt)); }
  catch(e){ toast('Save error: ' + e.message); }
}

// Navigate from calendar-sourced detail back to the exact calendar month.
export function backToCalendar(){
  const month = calReturnMonth;
  calReturnMonth = null;
  captureFields();
  saveAccounts('Update account').catch(e => toast('Save error: ' + e.message));
  setEditingId(null);
  calMonth = month;
  show('calendar');
}

// Which month the Calendar is showing (YYYY-MM). Defaults to the current month;
// the ‹ › buttons step back/forward and "Today" jumps home.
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

// Click "Over-allocated" stat → list every over-budget payday with drill-in to each account.
export async function showOverAllocated(){
  const allocByDate = {};
  accounts.forEach(a => (a.ddPlan||[]).forEach(dd => {
    allocByDate[dd.payrollDate] = (allocByDate[dd.payrollDate]||0) + dd.amount;
  }));
  const overDates = Object.keys(allocByDate).filter(d => payState(allocByDate[d], paycheckAmountOn(d)) === 'over').sort();
  if(overDates.length === 0){ toast('No over-allocated dates — you\'re good!'); return; }
  let body = `<p style="margin:0 0 14px"><strong>${overDates.length} over-allocated payday(s)</strong></p>`;
  overDates.forEach(d => {
    const total = allocByDate[d];
    const cap = paycheckAmountOn(d);
    const excess = total - cap;
    const label = new Date(d+'T12:00:00Z').toLocaleDateString('en-US',{month:'short',day:'numeric',year:'numeric',timeZone:'UTC'});
    const dayAccts = [];
    accounts.forEach(a => (a.ddPlan||[]).forEach(dd => {
      if(dd.payrollDate === d) dayAccts.push({inst: a.institution, amount: dd.amount, id: a.id});
    }));
    body += `<div class="reminder-item" style="flex-direction:column;align-items:flex-start;gap:6px;margin-bottom:10px">
      <div style="display:flex;justify-content:space-between;width:100%;align-items:center">
        <strong>${esc(label)}</strong>
        <span class="pill pill-over">over by ${money(excess)}</span>
      </div>
      <div style="display:flex;flex-wrap:wrap;gap:6px">
        ${dayAccts.map(x => `<button class="sec small" data-mval="goto_${x.id}">${esc(x.inst)} ${money(x.amount)}</button>`).join('')}
      </div>
    </div>`;
  });
  body += `<div class="row" style="justify-content:flex-end;margin:8px 0 0"><button data-mval="ok">Close</button></div>`;
  const result = await modal(body);
  if(result && result.startsWith('goto_')){
    calReturnMonth = calMonth;
    editAccount(result.slice(5));
  }
}

// Click "Total planned DD" stat → show a per-account breakdown table.
export function showCalTotalDD(){
  const allocByDate = {};
  const byAccount = {};
  accounts.forEach(a => (a.ddPlan||[]).forEach(dd => {
    allocByDate[dd.payrollDate] = (allocByDate[dd.payrollDate]||0) + dd.amount;
    byAccount[a.id] = (byAccount[a.id]||0) + dd.amount;
  }));
  const rows = accounts.filter(a => byAccount[a.id] > 0)
    .sort((a,b) => (byAccount[b.id]||0) - (byAccount[a.id]||0));
  let body = `<p style="margin:0 0 14px"><strong>Planned DD by account</strong></p>
    <div class="table-wrap"><table><thead><tr><th>Institution</th><th>Person</th><th class="num">Total DD</th></tr></thead><tbody>`;
  rows.forEach(a => {
    body += `<tr><td>${esc(a.institution)}</td><td>${personChip(a.person)}</td><td class="num">${money(byAccount[a.id])}</td></tr>`;
  });
  body += `</tbody></table></div>
    <div class="row" style="justify-content:flex-end;margin:12px 0 0"><button data-mval="ok">Close</button></div>`;
  modal(body);
}

// Click "Upcoming" stat → jump the calendar to the first month with a future payday.
export function calJumpUpcoming(){
  const today = todayISO();
  const allocByDate = {};
  accounts.forEach(a => (a.ddPlan||[]).forEach(dd => {
    allocByDate[dd.payrollDate] = (allocByDate[dd.payrollDate]||0) + dd.amount;
  }));
  const next = Object.keys(allocByDate).filter(d => d >= today).sort()[0];
  if(!next){ toast('No upcoming paychecks scheduled'); return; }
  calMonth = next.slice(0, 7);
  render_calendar();
}

export function render_calendar(){
  const section = $('#section-calendar');
  const today = todayISO();
  if(!calMonth) calMonth = today.slice(0,7);   // open on the current month

  // Sum each payroll date's allocation across all accounts.
  const allocByDate = {};
  accounts.forEach(a => (a.ddPlan || []).forEach(dd => {
    allocByDate[dd.payrollDate] = (allocByDate[dd.payrollDate] || 0) + dd.amount;
  }));
  const dates = Object.keys(allocByDate).sort();
  const totalPlanned = dates.reduce((s,d) => s + allocByDate[d], 0);
  const upcoming = dates.filter(d => d >= today).length;
  const overCount = dates.filter(d => payState(allocByDate[d], paycheckAmountOn(d)) === 'over').length;

  const [yy, mm] = calMonth.split('-').map(Number);
  const monthName = new Date(Date.UTC(yy, mm-1, 1)).toLocaleString('en-US', {month:'long', year:'numeric', timeZone:'UTC'});
  const monthTotal = dates.filter(d => d.slice(0,7) === calMonth).reduce((s,d) => s + allocByDate[d], 0);

  // The nav uses a FIXED grid and an always-present Today button + subtitle line,
  // so stepping between months never moves the arrows or resizes the controls.
  let html = `<div class="summary-strip">
      <div class="stat clickable" data-action="showCalTotalDD" style="cursor:pointer"><div class="stat-label">Total planned DD</div><div class="stat-value">${money(totalPlanned)}</div><div class="stat-sub">${dates.length} payday(s) · tap for breakdown</div></div>
      <div class="stat clickable" data-action="calJumpUpcoming" style="cursor:pointer"><div class="stat-label">Upcoming</div><div class="stat-value">${upcoming}</div><div class="stat-sub">payday(s) ahead · tap to jump</div></div>
      <div class="stat clickable" data-action="showOverAllocated" style="cursor:pointer;${overCount>0?'border-left:3px solid var(--danger)':''}"><div class="stat-label">Over-allocated</div><div class="stat-value" style="${overCount>0?'color:var(--danger)':''}">${overCount}</div><div class="stat-sub">${overCount>0?'tap to fix':'all good'}</div></div>
    </div>
    <div class="cal-legend">
      <span><i style="background:var(--open-bg)"></i> Full</span>
      <span><i style="background:var(--warn-soft)"></i> Partial</span>
      <span><i style="background:rgba(210,59,59,.18)"></i> Over</span>
      <span><i style="outline:2px solid var(--accent);outline-offset:-2px"></i> Today</span>
      <span><i class="cal-bump-key"></i> Different paycheck</span>
    </div>
    <div class="card">
      <div class="cal-nav">
        <button class="sec cal-arrow" data-action="calNav" data-a1="-1" aria-label="Previous month">‹</button>
        <div class="cal-month">
          <div class="cal-month-name">${esc(monthName)}</div>
          <div class="cal-month-sub">${monthTotal > 0 ? money(monthTotal) + ' planned' : 'No deposits this month'}</div>
        </div>
        <button class="sec cal-arrow" data-action="calNav" data-a1="1" aria-label="Next month">›</button>
        <button class="sec cal-today-btn" data-action="calToday">Today</button>
      </div>
      ${calMonthGrid(calMonth, allocByDate, today)}
      <p class="cal-hint">Tap any day to see what's planned.</p>
    </div>`;
  section.innerHTML = html;
}
