// Bank Bonus Tracker: today.js, one part of the app (app.js starts it).
import { esc } from '/static/shared/text.js';
import { API, accounts } from './store.js';
import { $, el, fmtDate, money, shiftISO, toast, todayISO } from './ui.js';
import { saveAccounts, show } from './load.js';
import { daysLate, floatCardHTML, reopenDate, reopenHandled, upcomingDeadlines } from './rules.js';
import { getStartedHTML } from './hood.js';
import { addPurchase, markStep, openSteps, stepWhen } from './steps.js';
import { approveApplied, declineApplied, snoozeStep } from './opening.js';
import { editAccount } from './detail.js';

export function computeDueToday(){
  const today = todayISO();
  const due = (iso) => !!iso && iso <= today;
  const withLate = (a, iso) => ({...a, late: daysLate(iso, today)});
  const live = accounts.filter(a => a && a.dates);
  const toOpen = live.filter(a => a.status === 'planned' && due(a.dates.plannedOpen))
    .map(a => withLate(a, a.dates.plannedOpen));
  const reopen = live.filter(a => due(reopenDate(a)) && !reopenHandled(a))
    .map(a => ({...withLate(a, reopenDate(a)), reopenOn: reopenDate(a)}));
  const toClose = live.filter(a => a.status === 'open' && due(a.dates.closed))
    .map(a => withLate(a, a.dates.closed));
  const reminders = [];
  live.forEach(a => {
    if(a.reminders) a.reminders.forEach(r => {
      if(due(r.date) && !r.done) reminders.push({...r, institution: a.institution, person: a.person, accountId: a.id, late: daysLate(r.date, today)});
    });
  });
  const byLate = (x, y) => y.late - x.late;
  [toOpen, reopen, toClose, reminders].forEach(list => list.sort(byLate));
  const ddCleared = live.filter(a => a.dates.firstDD === shiftISO(today, -1) && a.status === 'open');
  const deadlines = upcomingDeadlines(today).map(x => ({...x, late: daysLate(x.date, today)}));
  // Only a deadline falling today counts toward the badge: one still ahead is a
  // heads-up, and one already past may well be met and just awaiting the payout.
  const dueDeadlines = deadlines.filter(x => x.late === 0).length;
  // Steps due today or overdue count; the next week's show as a heads-up.
  const allSteps = openSteps();
  const steps = allSteps.filter(x => x.due <= today).map(x => ({...x, late: daysLate(x.due, today)}));
  const stepsSoon = allSteps.filter(x => x.due > today && x.due <= shiftISO(today, 7));
  return { toOpen, reopen, toClose, reminders, ddCleared, deadlines, steps, stepsSoon,
    count: toOpen.length + reopen.length + toClose.length + reminders.length + ddCleared.length + dueDeadlines + steps.length };
}

export function render_today_badge(){ setNavBadge(computeDueToday().count); }
export function lateNote(late){
  if(!late) return '';
  return ` <span class="late">${late === 1 ? '1 day overdue' : late + ' days overdue'}</span>`;
}

// On-open nudge + Home Screen icon badge. Zero infrastructure: the app already
// knows what's due, so when you open it we (a) paint the count onto the app icon
// (Badging API) and (b) — if you've allowed notifications and haven't been nudged
// yet today — fire a single local notification summarizing what's due. No server,
// no push subscription; works offline. On iPhone, both require the app to be
// installed to the Home Screen and opened from that icon.
// The count on the Today tab. Kept in place at zero (hidden, not removed) so the
// tab row never shifts when the last item is dealt with.
export function setNavBadge(count){
  const tab = $('[data-tab="today"]'); if(!tab) return;
  let b = tab.querySelector('.badge');
  if(!b){
    if(!count) return;
    tab.innerHTML = 'Today<span class="badge"></span>';
    b = tab.querySelector('.badge');
  }
  b.textContent = count;
  b.style.visibility = count ? '' : 'hidden';
}

// The Today-tab count and the app-icon badge (installed PWAs only; silently
// ignored elsewhere). Called on open and after every accounts save, so neither
// lags Today.
export function refreshAppBadge(due){
  try {
    if(!due) due = computeDueToday();
    setNavBadge(due.count);
    if(!('setAppBadge' in navigator)) return;
    if(due.count > 0) navigator.setAppBadge(due.count); else navigator.clearAppBadge();
  } catch(e){}
}

export function nudgeOnOpen(){
  let due;
  try { due = computeDueToday(); } catch(e){ return; }
  refreshAppBadge(due);
  // Local notification — only if granted, only once per day, only if something's due.
  if(due.count === 0) return;
  if(!('Notification' in window) || Notification.permission !== 'granted') return;
  const today = todayISO();
  if(localStorage.getItem('bb_last_nudge') === today) return;
  localStorage.setItem('bb_last_nudge', today);
  const parts = [];
  if(due.toOpen.length) parts.push(`${due.toOpen.length} to open`);
  if(due.reopen.length) parts.push(`${due.reopen.length} eligible to reopen`);
  if(due.toClose.length) parts.push(`${due.toClose.length} to close`);
  if(due.reminders.length) parts.push(`${due.reminders.length} reminder${due.reminders.length>1?'s':''}`);
  if(due.ddCleared.length) parts.push(`${due.ddCleared.length} DD cleared`);
  const dueDl = due.deadlines.filter(x => x.late === 0).length;
  if(dueDl) parts.push(`${dueDl} deadline${dueDl > 1 ? 's' : ''}`);
  const title = `Bank bonuses: ${due.count} need${due.count === 1 ? 's' : ''} attention`;
  const opts = { body: parts.join(' · '), tag: 'bb-due-'+today,
    icon: '/static/bank-bonus/icon-192.png', badge: '/static/bank-bonus/icon-192.png' };
  try {
    if(navigator.serviceWorker && navigator.serviceWorker.ready && navigator.serviceWorker.ready.then){
      navigator.serviceWorker.ready
        .then(r => r.showNotification(title, opts))
        .catch(() => { try { new Notification(title, opts); } catch(e){} });
    } else {
      new Notification(title, opts);
    }
  } catch(e){}
}

export function render_today(){
  const section = $('#section-today');
  let html = '';

  const { toOpen, reopen, toClose, reminders, ddCleared, deadlines, steps, stepsSoon, count } = computeDueToday();

  if(count === 0 && !deadlines.length && !stepsSoon.length) {
    if(accounts.length === 0){
      // No accounts yet: walk a new user through setting it up.
      html = getStartedHTML();
    } else {
      // Caught up for today, but accounts still exist — show the totals so an empty
      // Today screen is never mistaken for "my data is gone."
      const o = accounts.filter(a => a.status === 'open').length;
      const p = accounts.filter(a => a.status === 'planned').length;
      const c = accounts.filter(a => a.status === 'closed').length;
      html = `<div class="card">
        <div class="card-header">Nothing due today</div>
        <p style="margin:0 0 12px;color:var(--muted)">You're all caught up. Your ${accounts.length} accounts are still here:</p>
        <div class="summary-strip" style="margin:0 0 12px">
          <div class="stat"><div class="stat-label">Open</div><div class="stat-value">${o}</div></div>
          <div class="stat"><div class="stat-label">Planned</div><div class="stat-value">${p}</div></div>
          <div class="stat"><div class="stat-label">Closed</div><div class="stat-value">${c}</div></div>
        </div>
        <div class="action-bar" style="margin:0">
          <button data-action="show" data-a1="active">View accounts</button>
          <button class="sec" data-action="show" data-a1="reports">Reports</button>
          <button class="sec" data-action="show" data-a1="calendar">Calendar</button>
        </div>
      </div>`;
    }
  } else {
    if(toOpen.length) {
      html += '<div class="card"><div class="card-header">Accounts to open</div>';
      toOpen.forEach(a => {
        if(a.dates.applied && !a.dates.opened){
          html += `<div class="list-item clickable applied-item" data-action="editAccount" data-a1="${esc(a.id)}"><div><strong>${esc(a.institution)}</strong> (${esc(a.person)})<br><span style="font-size:12px;color:var(--muted)">Applied ${esc(fmtDate(a.dates.applied))}. Did they approve you?</span></div><div class="applied-btns"><button data-stop="1" data-action="approveApplied" data-a1="${esc(a.id)}">Approved</button><button class="sec" data-stop="1" data-action="declineApplied" data-a1="${esc(a.id)}">Declined</button></div></div>`;
          return;
        }
        html += `<div class="list-item clickable" data-action="editAccount" data-a1="${esc(a.id)}"><div><strong>${esc(a.institution)}</strong> (${esc(a.person)})${lateNote(a.late)}<br><span style="font-size:12px;color:var(--muted)">${money(a.bonus)} bonus, ${money(a.directDepositTotal)} DD</span></div><span style="color:var(--faint);font-size:18px">›</span></div>`;
      });
      html += '</div>';
    }

    if(steps.length || stepsSoon.length) {
      html += '<div class="card"><div class="card-header">Steps</div>';
      const row = (x, soon) => {
        const a = x.account;
        const when = soon ? ` <span style="color:var(--muted)">${esc(stepWhen(x, todayISO()))}</span>` : (x.late ? lateNote(x.late) : ' <span style="color:var(--muted)">today</span>');
        const btn = x.id === 'purchases'
          ? `<button class="sec" data-stop="1" data-action="addPurchase" data-a1="${esc(a.id)}" data-a2="1">+1 (${x.made} of ${x.count})</button>`
          : `<button class="sec" data-stop="1" data-action="markStep" data-a1="${esc(a.id)}" data-a2="${esc(x.id)}">Done</button>`;
        return `<div class="list-item clickable${soon ? ' step-soon' : ''}" data-action="editAccount" data-a1="${esc(a.id)}"><div><strong>${esc(a.institution)}</strong> (${esc(a.person)})${when}<br><span style="font-size:13px">${esc(x.label)}</span></div><div style="display:flex;align-items:center;gap:8px">${btn}${soon ? '' : `<button class="sec step-later" data-stop="1" data-action="snoozeStep" data-a1="${esc(a.id)}" data-a2="${esc(x.id)}">Later</button>`}<span style="color:var(--faint);font-size:18px">›</span></div></div>`;
      };
      steps.forEach(x => { html += row(x, false); });
      if(stepsSoon.length){
        html += '<div class="step-soon-head">Next 7 days</div>';
        stepsSoon.forEach(x => { html += row(x, true); });
      }
      html += '</div>';
    }

    if(reopen.length) {
      html += '<div class="card"><div class="card-header">Eligible to reopen</div>';
      reopen.forEach(a => {
        const since = a.late ? `since ${fmtDate(a.reopenOn)}` : 'from today';
        const note = a.status === 'open' ? `Eligible ${since}; this account is still open`
          : a.status === 'declined' ? `Declined before; you can apply again ${since}` : `Eligible ${since}`;
        html += `<div class="list-item clickable" data-action="editAccount" data-a1="${esc(a.id)}"><div><strong>${esc(a.institution)}</strong> (${esc(a.person)})<br><span style="font-size:12px;color:var(--muted)">${note}</span></div><div style="display:flex;align-items:center;gap:8px"><button class="sec" data-stop="1" data-action="dismissReopen" data-a1="${esc(a.id)}">Dismiss</button><span style="color:var(--faint);font-size:18px">›</span></div></div>`;
      });
      html += '</div>';
    }

    if(toClose.length) {
      html += '<div class="card"><div class="card-header">Accounts to close</div>';
      toClose.forEach(a => {
        html += `<div class="list-item clickable" data-action="editAccount" data-a1="${esc(a.id)}"><div><strong>${esc(a.institution)}</strong> (${esc(a.person)})${lateNote(a.late)}</div><span style="color:var(--faint);font-size:18px">›</span></div>`;
      });
      html += '</div>';
    }

    if(deadlines.length) {
      html += '<div class="card"><div class="card-header">Deadlines</div>';
      deadlines.forEach(x => {
        const a = x.account;
        const what = x.kind === 'req' ? 'Requirements due' : 'Minimum balance hold ends';
        const when = x.late > 0 ? lateNote(x.late) : ` <span style="color:var(--muted)">${x.late === 0 ? 'today' : x.late === -1 ? 'tomorrow' : 'in ' + (-x.late) + ' days'}</span>`;
        html += `<div class="list-item clickable" data-action="editAccount" data-a1="${esc(a.id)}"><div><strong>${esc(a.institution)}</strong> (${esc(a.person)})${when}<br><span style="font-size:12px;color:var(--muted)">${what} ${fmtDate(x.date)}</span></div><span style="color:var(--faint);font-size:18px">›</span></div>`;
      });
      html += '</div>';
    }

    if(reminders.length) {
      html += '<div class="card"><div class="card-header">Reminders</div>';
      reminders.forEach(r => {
        html += `<div class="list-item clickable" data-action="editAccount" data-a1="${esc(r.accountId)}"><div><strong>${esc(r.institution)}</strong> (${esc(r.person)})${lateNote(r.late)}<br><span style="font-size:13px">${esc(r.note)}</span></div><div style="display:flex;align-items:center;gap:8px"><button class="sec" data-stop="1" data-action="markReminderDone" data-a1="${esc(r.accountId)}" data-a2="${esc(r.id)}">Done</button><span style="color:var(--faint);font-size:18px">›</span></div></div>`;
      });
      html += '</div>';
    }

    if(ddCleared.length) {
      html += '<div class="card"><div class="card-header">First direct deposit cleared yesterday</div>';
      ddCleared.forEach(a => {
        html += `<div class="list-item clickable" data-action="editAccount" data-a1="${esc(a.id)}"><div><strong>${esc(a.institution)}</strong> (${esc(a.person)})</div><span style="color:var(--faint);font-size:18px">›</span></div>`;
      });
      html += '</div>';
    }
  }

  setNavBadge(count);
  if(accounts.some(a => a && a.status === 'open')) html = floatCardHTML() + html;
  section.innerHTML = html;
}

// Stop showing a passed reopen date on Today without opening a new account.
// Settle a Today row in place rather than redrawing, so nothing below it jumps
// under the user's finger. It drops off on the next visit to Today.
export function settleRow(el, label){
  if(!el) { render_today(); return; }
  el.style.width = el.offsetWidth + 'px';
  el.disabled = true;
  el.textContent = label;
  const row = el.closest('.list-item');
  if(row){ row.style.opacity = '0.5'; row.removeAttribute('data-action'); row.classList.remove('clickable'); }
}

export async function dismissReopen(el, accountId){
  const acc = accounts.find(a => a.id === accountId);
  if(!acc) return;
  acc.reopenDismissedOn = todayISO();
  await saveAccounts('Dismiss reopen: ' + acc.institution);
  settleRow(el, 'Dismissed');
  toast(acc.institution + ' dismissed');
}

export async function markReminderDone(el, accountId, reminderId){
  const acc = accounts.find(a => a.id === accountId);
  if(acc && acc.reminders) {
    const rem = acc.reminders.find(r => r.id === reminderId);
    if(rem) {
      rem.done = true;
      await saveAccounts('Mark reminder done');
      settleRow(el, 'Done ✓');
      toast('Reminder marked done');
    }
  }
}
