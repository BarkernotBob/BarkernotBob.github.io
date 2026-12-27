// Bank Bonus Tracker: today.js, one part of the app (app.js starts it).
import { esc } from '/static/shared/text.js';
import { accounts, config, offers } from './store.js';
import { $, barHTML, count, el, fmtDate, itemHTML, money, personClass, shiftISO, todayISO } from './ui.js';
import { undoable } from './sync.js';
import { closeCost, daysLate, dollars, floatInUse, rankSettings, upcomingDeadlines } from './rules.js';
import { getStartedHTML } from './hood.js';
import { keepSafeHTML, onPhoneTab } from './backup.js';
import { STEPS_FROM, accountSteps, openSteps, stepWhen } from './steps.js';
import { liveDeposits, paycheckAmountOn, paycheckDates } from './paycheck.js';
import { askedDeposit, openSpots, setSpotted, spotRows } from './feed.js';

// The opening checklist's leftovers are one line for each account, not six.
function bundle(steps){
  const out = [], by = new Map();
  steps.forEach(x => {
    if(!x.opening) return out.push(x);
    const had = by.get(x.account);
    if(!had){ by.set(x.account, {n: 1, at: out.length}); out.push(x); return; }
    had.n++;
    out[had.at] = {account: x.account, id: 'opening', opening: true, due: out[had.at].due < x.due ? out[had.at].due : x.due, label: `${had.n} opening steps left`};
  });
  return out;
}
export function computeDueToday(){
  const today = todayISO();
  const due = (iso) => !!iso && iso <= today;
  const withLate = (a, iso) => ({...a, late: daysLate(iso, today)});
  const live = accounts.filter(a => a && a.dates);
  const toOpen = live.filter(a => a.status === 'planned' && due(a.dates.plannedOpen))
    .map(a => withLate(a, a.dates.plannedOpen));
  // A bank you can get again isn't a Today item (Isaiah, 12/5): it comes back
  // as an ordinary offer in Offers once its wait is over.
  const toClose = live.filter(a => a.status === 'open' && due(a.dates.closed))
    .map(a => withLate(a, a.dates.closed));
  const reminders = [];
  live.forEach(a => {
    if(a.reminders) a.reminders.forEach(r => {
      if(due(r.date) && !r.done) reminders.push({...r, institution: a.institution, person: a.person, accountId: a.id, late: daysLate(r.date, today)});
    });
  });
  const byLate = (x, y) => y.late - x.late;
  [toOpen, toClose, reminders].forEach(list => list.sort(byLate));
  const allSteps = openSteps().filter(x => !x.dd || !askedDeposit(x.account, x.dd));
  // The step that confirms the requirements already names the deadline, so the
  // deadline itself shows only where that step isn't on the list or done.
  const covered = a => (a.stepsDone || {}).req || allSteps.some(x => x.id === 'req' && x.account === a);
  const deadlines = upcomingDeadlines(today).filter(x => x.kind !== 'req' || !covered(x.account))
    .map(x => ({...x, late: daysLate(x.date, today)}));
  // Only a deadline falling today counts toward the badge: one still ahead is a
  // heads-up, and one already past may well be met and just awaiting the payout.
  const dueDeadlines = deadlines.filter(x => x.late === 0).length;
  // Steps due today or overdue count; the next week's show as a heads-up.
  const steps = bundle(allSteps.filter(x => x.due <= today)).map(x => ({...x, late: daysLate(x.due, today)}));
  const stepsSoon = bundle(allSteps.filter(x => x.due > today && x.due <= shiftISO(today, 7)));
  const openSoon = live.filter(a => a.status === 'planned' && a.dates.plannedOpen > today && a.dates.plannedOpen <= shiftISO(today, 7))
    .sort((x, y) => x.dates.plannedOpen.localeCompare(y.dates.plannedOpen));
  return { toOpen, toClose, reminders, deadlines, steps, stepsSoon, openSoon,
    count: toOpen.length + toClose.length + reminders.length + dueDeadlines + steps.length };
}

// The same list as plain data, for the 7 AM email and phone alert, which run
// this code on the home Mac (tools/daily_alert.js in the data repo) so they can
// never disagree with Today. `daily` marks an offer in its last week, which is
// repeated every morning; `once` is a heads-up that isn't repeated.
export function alertItems(spots){
  if(spots) setSpotted(spots);
  const today = todayISO(), D = computeDueToday(), out = [];
  const put = (a, key, text, due, more) => out.push({key, account: a.accountId || a.id, bank: a.institution, person: a.person, text, due, ...more});
  const ends = a => { const o = offers.find(x => x.id === a.offerId); return o && o.expires && !(a.dates || {}).applied ? o.expires : null; };
  const lastWeek = a => { const e = ends(a); return !!e && e >= today && e <= shiftISO(today, 7); };
  D.toOpen.forEach(a => put(a, 'open:' + a.id, a.dates.applied && !a.dates.opened ? `Applied ${fmtDate(a.dates.applied)}. Did they approve you?`
    : `Open it for ${money(a.bonus)}${ends(a) ? `. The offer ${ends(a) < today ? 'ended' : 'ends'} ${fmtDate(ends(a))}` : ''}`, a.dates.plannedOpen, {daily: lastWeek(a)}));
  // Planned for later, but the offer ends first or nearly.
  accounts.filter(a => a && a.dates && a.status === 'planned' && a.dates.plannedOpen > today && lastWeek(a))
    .forEach(a => put(a, 'ends:' + a.id, `The offer ends ${fmtDate(ends(a))}. You planned to open it ${fmtDate(a.dates.plannedOpen)}`, today, {daily: true}));
  D.steps.forEach(x => put(x.account, 'step:' + x.account.id + ':' + x.id, x.label, x.due));
  D.toClose.forEach(a => put(a, 'close:' + a.id, 'Close it', a.dates.closed));
  D.reminders.forEach(r => put(r, 'rem:' + r.id, r.note || 'Reminder', r.date));
  D.deadlines.forEach(x => put(x.account, 'dl:' + x.kind + ':' + x.account.id + (x.late < 0 ? ':soon' : ''),
    x.kind === 'req' ? `Requirements ${x.late > 0 ? 'were ' : ''}due ${fmtDate(x.date)}` : `Keep the minimum balance until ${fmtDate(x.date)}`, x.date, x.late < 0 || x.kind !== 'req' ? {once: true} : {}));
  readyToClose(today).forEach(({a, why}) => put(a, 'ready:' + a.id, `Ready to close. ${why}`, today, {once: true}));
  openSpots().forEach(s => put(s.a || {id: '', institution: 'Your paycheck', person: ''}, s.id, s.text + ' Answer in the app', today, {once: true}));
  return out;
}

export function render_today_badge(){ setNavBadge(computeDueToday().count); }
export const lateText = late => !late ? '' : late === 1 ? '1 day overdue' : late + ' days overdue';

// The count on the Today tab. Kept in place at zero (hidden, not removed) so the
// tab row never shifts when the last item is dealt with.
export function setNavBadge(n){
  const tab = $('.nav-btn[data-tab="today"]'); if(!tab) return;
  let b = tab.querySelector('.badge');
  if(!b){
    if(!n) return;
    b = el('span', {class: 'badge'});
    tab.appendChild(b);
  }
  b.textContent = n;
  b.style.visibility = n ? '' : 'hidden';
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

// On opening: the count goes on the app icon and, if notifications are allowed
// and none was shown yet today, one local notification sums up what's due. No
// server is involved. On iPhone both need the app on the Home Screen.
export function nudgeOnOpen(){
  let due;
  try { due = computeDueToday(); } catch(e){ return; }
  refreshAppBadge(due);
  if(due.count === 0) return;
  if(!('Notification' in window) || Notification.permission !== 'granted') return;
  const today = todayISO();
  if(localStorage.getItem('bb_last_nudge') === today) return;
  localStorage.setItem('bb_last_nudge', today);
  const title = `Bank bonuses: ${count(due.count, 'thing')} to do`;
  const parts = [];
  if(due.toOpen.length) parts.push(`${due.toOpen.length} to open`);
  if(due.toClose.length) parts.push(`${due.toClose.length} to close`);
  if(due.steps.length) parts.push(count(due.steps.length, 'step'));
  if(due.reminders.length) parts.push(count(due.reminders.length, 'reminder'));
  const dueDl = due.deadlines.filter(x => x.late === 0).length;
  if(dueDl) parts.push(count(dueDl, 'deadline'));
  const opts = { body: parts.join(', '), tag: 'bb-due-'+today,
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

// The day an account's bonus counts from: when it was paid, or when the account
// closed if the payout was never dated. '' for a closed one with neither, null
// when nothing is earned yet. Today and Reports both go by this.
export function earnedOn(a, today = todayISO()){
  const d = a.dates || {};
  if(d.bonusPaidOut && d.bonusPaidOut <= today && (a.status === 'open' || a.status === 'closed')) return d.bonusPaidOut;
  return a.status === 'closed' ? d.closed || '' : null;
}
// Bonuses earned this year, before tax.
export function earnedIn(year){
  return accounts.reduce((s, a) => (earnedOn(a) || '').startsWith(year) ? s + (a.bonus || 0) + (a.referralValue || 0) : s, 0);
}

// The next paycheck, to scale: what each account takes from it, filled in that
// person's color, and what's left for you, pale. Each line under it opens its
// account. An amount shows inside its part when it fits (app.css).
export function stubHTML(){
  const today = todayISO();
  const day = paycheckDates(today, 1)[0], pay = day ? paycheckAmountOn(day) : 0;
  if(!day || !pay) return '';
  const takes = [], seen = {};
  accounts.forEach(a => liveDeposits(a).forEach(x => {
    if(x.payrollDate === day && x.amount > 0) takes.push({a, amount: x.amount});
  }));
  takes.sort((x, y) => y.amount - x.amount);
  takes.forEach(t => {
    const p = personClass(t.a.person) || 'p0', n = seen[p] = (seen[p] || 0) + 1;
    t.color = `var(--${p}${n % 2 ? '' : 'b'})`; t.alt = n % 2 === 0;   // the same person twice: two shades of their color
  });
  const out = takes.reduce((s, t) => s + t.amount, 0), rest = pay - out;
  const seg = t => `<div${t.alt ? ' class="alt"' : ''} style="flex:${t.amount} 1 0;background:${t.color}"><span>${esc(money(t.amount))}</span></div>`;
  const when = new Date(day + 'T12:00:00Z').toLocaleDateString('en-US', {weekday: 'long', timeZone: 'UTC'}) + ', ' + fmtDate(day);
  const S = rankSettings();
  return `<section class="stub" aria-label="Next paycheck">
    <div class="stub-head"><div><h2>${(config.paycheck || {}).example ? 'Example paycheck' : 'Next paycheck'}</h2><span class="soft sm">${esc(when)}</span></div><button class="amt" data-action="show" data-a1="settings" aria-label="${esc(money(pay))}. Change your paycheck">${esc(money(pay))}</button></div>
    <div class="stub-bar" aria-hidden="true">${takes.map(seg).join('')}${rest > 0.005 ? `<div class="rest" style="flex:${rest} 1 0"><span>${esc(money(rest))}</span></div>` : ''}</div>
    <ul class="stub-key">${takes.map(t => `<li><button data-action="editAccount" data-a1="${esc(t.a.id)}"><i class="dot" style="background:${t.color}"></i><span>${esc(t.a.institution)}${(config.people || []).length === 1 ? '' : `, ${esc(t.a.person)}`}</span><span>${esc(money(t.amount))}</span></button></li>`).join('')}
      <li><button data-action="calDay" data-a1="${esc(day)}"><i class="dot" style="background:var(--track)"></i><span>${rest < -0.005 ? '<span class="late">More than this paycheck</span>' : takes.length ? 'The rest, to you' : 'All of it to you'}</span><span>${esc(money(Math.abs(rest)))}</span></button></li></ul>
    <div class="stub-foot"><span>In bonus accounts now</span><button class="link sm" data-action="showFloat">${esc(dollars(floatInUse(today)))}, your limit is ${esc(dollars(S.floatLimit))}</button></div>
    ${barHTML([{n: floatInUse(today), on: true}, {n: S.floatLimit - floatInUse(today)}], {cls: 'stub-float'})}
  </section>`;
}

const btn = (action, label, a1, a2, sec) => `<button${sec ? ' class="sec"' : ''} data-row="1" data-a1="${esc(a1)}"${a2 == null ? '' : ` data-a2="${esc(a2)}"`}>${esc(label)}</button>`.replace('data-row="1"', `data-action="${esc(action)}"`);

// When an offer behind a planned account ends, if that's soon or before the
// day it's planned for.
function offerEndLine(a, today){
  const o = offers.find(x => x.id === a.offerId), ends = o && o.expires;
  if(!ends || ends > shiftISO(today, 21) && ends >= (a.dates.plannedOpen || '')) return null;
  return ends < today ? {late: `The offer ended ${fmtDate(ends)}`} : {late: `Offer ends ${fmtDate(ends)}`};
}

export function render_today(){
  const section = $('#section-today');
  const today = todayISO();
  const D = computeDueToday();
  setNavBadge(D.count);
  const head = (meta) => `<div class="top"><h1>Today</h1><span class="meta">${meta}</span></div>`;
  const start = accounts.some(a => a && (a.offerId || a.bonus)) ? '' : getStartedHTML();
  if(!accounts.length){ section.innerHTML = head('') + start; return; }

  const row = (a, key, o) => itemHTML({key, sel: 'a:' + (a.accountId || a.id), action: 'editAccount', a1: a.accountId || a.id, title: a.institution, person: a.person, ...o});
  const late = n => n ? {late: lateText(n)} : 'Due today';
  const list = [];
  const applied = a => row(a, 'open:' + a.id, {cls: 'applied', subs: [`Applied ${fmtDate(a.dates.applied)}. Did they approve you?`],
    end: btn('approveApplied', 'Yes', a.id) + btn('declineApplied', 'No', a.id, null, true)});
  D.toOpen.forEach(a => {
    if(a.dates.applied && !a.dates.opened) list.push({late: a.late, html: applied(a)});
    else list.push({late: a.late, html: row(a, 'open:' + a.id, {subs: [`Open it for ${money(a.bonus)}`, offerEndLine(a, today) || late(a.late)],
      end: btn('openPlanned', 'Open', a.id) + btn('movePlanned', 'Later', a.id, null, true)})});
  });
  D.steps.forEach(x => list.push({late: x.late, html: row(x.account, 'step:' + x.account.id + ':' + x.id, {
    subs: [x.label, x.id === 'purchases' ? cap(stepWhen(x, today)) : late(x.late)],
    end: (x.id === 'purchases' ? btn('addPurchase', '+1', x.account.id, '1') : x.id === 'close' ? btn('closeAccount', 'Closed it', x.account.id) : x.id === 'opening' ? btn('editAccount', 'See', x.account.id) : btn('markStep', x.id === 'bonus' ? "It's in" : 'Done', x.account.id, x.id))
      + (x.id === 'opening' ? '' : btn('snoozeStep', 'Later', x.account.id, x.id, true))})}));
  D.toClose.forEach(a => list.push({late: a.late, html: row(a, 'close:' + a.id, {subs: ['Close it', late(a.late)], end: btn('closeAccount', 'Closed it', a.id)})}));
  D.reminders.forEach(r => list.push({late: r.late, html: row(r, 'rem:' + r.id, {subs: [r.note, late(r.late)], end: btn('markReminderDone', 'Done', r.accountId, r.id)})}));
  const dl = x => row(x.account, 'dl:' + x.kind + ':' + x.account.id, {subs: [x.kind === 'req' ? `Requirements ${x.late > 0 ? 'were ' : ''}due ${fmtDate(x.date)}` : `Keep the minimum balance until ${fmtDate(x.date)}`,
    x.late > 0 && x.kind === 'req' ? {late: lateText(x.late)} : null]});
  D.deadlines.filter(x => x.late >= 0).forEach(x => list.push({late: x.late, html: dl(x)}));
  list.sort((x, y) => y.late - x.late);

  const soon = [];
  D.openSoon.forEach(a => soon.push({on: a.dates.plannedOpen, html: a.dates.applied && !a.dates.opened ? applied(a) : row(a, 'open:' + a.id, {subs: [`Open it ${fmtDate(a.dates.plannedOpen)}`, offerEndLine(a, today)], end: btn('openPlanned', 'Open', a.id, null, true)})}));
  D.stepsSoon.forEach(x => soon.push({on: x.due, html: row(x.account, 'step:' + x.account.id + ':' + x.id, {subs: [x.label, cap(stepWhen(x, today))],
    end: x.id === 'purchases' ? btn('addPurchase', '+1', x.account.id, '1', true) : x.id === 'close' ? btn('closeAccount', 'Closed it', x.account.id, null, true) : x.id === 'opening' ? btn('editAccount', 'See', x.account.id, null, true) : btn('markStep', x.id === 'bonus' ? "It's in" : 'Done', x.account.id, x.id, true)})}));
  D.deadlines.filter(x => x.late < 0).forEach(x => soon.push({on: x.date, html: dl(x)}));
  soon.sort((x, y) => x.on.localeCompare(y.on));

  // The bonus is in and nothing holds the account open, or he said he'd close
  // it. Asked once: Keep open settles it for good.
  const ready = readyToClose(today).map(({a, why}) => row(a, 'ready:' + a.id, {subs: [why],
    end: btn('closeAccount', 'Closed it', a.id, null, true) + btn('keepOpen', 'Keep', a.id, null, true)}));

  const spots = spotRows(), keep = keepSafeHTML();
  const sec = (title, rows, n) => rows.length ? `<div class="list" data-list="${n}"><div class="sec-head"><h2>${title}</h2></div>${rows.join('')}</div>` : '';
  section.innerHTML = head(`${esc(dollars(earnedIn(today.slice(0, 4))))} earned in ${today.slice(0, 4)}`) + (onPhoneTab() ? keep : '') + start + stubHTML()
    + `<div class="list" data-list="todo"><div class="sec-head"><h2>To do</h2></div>${list.length ? list.map(x => x.html).join('') : `<p class="empty">Nothing due today.${spots.length ? " There's a question below." : ''}</p>`}</div>`
    + (onPhoneTab() ? '' : keep) + sec('Seen in your bank transactions', spots, 'spots') + sec('Coming up', soon.map(x => x.html), 'soon') + sec('Ready to close', ready, 'ready');
}
export const cap = t => t.charAt(0).toUpperCase() + t.slice(1);

export function readyToClose(today = todayISO()){
  return accounts.filter(a => a && a.status === 'open' && !a.keepOpen && !(a.dates || {}).closed).map(a => {
    if(a.closeSoon) return {a, why: "You're planning to close it"};
    if(!a.dates.bonusPaidOut || a.dates.bonusPaidOut > today) return null;
    const st = accountSteps(a).find(x => x.id === 'close');
    // From STEPS_FROM on, closing is an ordinary step in the list above.
    return st && !st.done && st.due && st.due < STEPS_FROM ? {a, why: `Bonus paid ${fmtDate(a.dates.bonusPaidOut, true)}${closeCost(a, today) ? `, but closing now costs ${dollars(closeCost(a, today))}` : ''}`} : null;
  }).filter(Boolean);
}
export function keepOpen(el, id){
  const a = accounts.find(x => x.id === id);
  if(!a) return;
  settleRow(el, 'Kept');
  undoable(['db/accounts.json'], 'Keep open: ' + a.institution, `${a.institution} stays open`, () => { a.keepOpen = true; a.closeSoon = undefined; });
}

// Settle a Today row in place rather than redrawing, so nothing below it jumps
// under the user's finger. It drops off on the next visit to Today.
export function settleRow(el, label){
  const row = el && el.closest('.item');
  if(!row) return;
  const btns = [...row.querySelectorAll('.item-end button')];
  btns.forEach(b => { b.style.width = b.offsetWidth + 'px'; });
  btns.forEach(b => { b.disabled = true; });
  el.textContent = label;
  row.classList.add('quiet');
}

export function markReminderDone(el, accountId, reminderId){
  const a = accounts.find(x => x.id === accountId);
  const rem = a && (a.reminders || []).find(r => r.id === reminderId);
  if(!rem) return;
  settleRow(el, 'Done');
  undoable(['db/accounts.json'], 'Mark reminder done', 'Reminder done', () => { rem.done = true; });
}
