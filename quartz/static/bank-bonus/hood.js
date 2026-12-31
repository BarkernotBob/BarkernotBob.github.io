// Bank Bonus Tracker: hood.js, one part of the app (app.js starts it).
import { esc } from '/static/shared/text.js';
import { accounts, config, offers } from './store.js';
import { $, count, fmtDate, foldHTML, itemHTML, modal, money, still, toast, todayISO } from './ui.js';
import { openView } from './load.js';
import { rerenderCurrent, undoable } from './sync.js';
import { PLAN_RANGE_KEY, bonusBeforeTax, dollars, isBusinessOffer, isLongTerm, planWindow, offerChecked, rankSettings, timeOverrides } from './rules.js';
import { onPhoneTab } from './backup.js';
import { accountFrom, backLabel, earnText, factsHTML, fmtMinutes } from './offers.js';

// Time, best case and now: the ranking's minutes are the best case. A plan
// that has to split the direct deposit (a small one now, raised later because
// other accounts use the paycheck) costs a login each time the amount changes.
export function planTime(x){
  const M = {...rankSettings().minutes, ...timeOverrides(x.offer)};
  const deps = (x.deps || []).slice().sort((a, b) => a.payrollDate.localeCompare(b.payrollDate));
  let changes = 0;
  // A last deposit a few cents off the rest (an uneven split) is no change.
  for(let i = 1; i < deps.length; i++) if(Math.abs(deps[i].amount - deps[i - 1].amount) >= 1) changes++;
  return {best: x.r.minutes, now: x.r.minutes + changes * M.transfer, changes};
}
// Why a reopen can go where it is, from the offer's terms.
export function reopenWhy(o){
  const m = o.monthsTillReopen || 0;
  const from = {closed: 'closing', opened: 'opening'}[o.reopenFrom] || 'the bonus paying';
  return m ? `${count(m, 'month')} after ${from}` : 'once the last one is closed';
}
// A planned account's paycheck deposits: one amount every paycheck from the
// first to the last, as payroll is set up, or each one when they differ.
export function depositsText(deps){
  if(!deps.length) return '';
  const same = deps.length > 1 && deps.every(d => Math.abs(d.amount - deps[0].amount) < 1);
  // Cents show when there are any, since that's the amount payroll is set to.
  return same ? `${money(deps[0].amount)} from ${deps.length} paychecks, ${fmtDate(deps[0].payrollDate, true)} to ${fmtDate(deps[deps.length - 1].payrollDate, true)}`
    : deps.map(d => `${money(d.amount)} on ${fmtDate(d.payrollDate, true)}`).join(', ');
}
// Why a planned account opens before a paycheck can take its deposit.
export function earlyWhy(x){
  const e = x.early;
  return e.joins === e.target
    ? `Open by ${fmtDate(e.ends)}, when the offer ends`
    : `Opens early: the offer ends ${fmtDate(e.ends)}, before a paycheck can take its deposit`;
}

// ---- The line on Offers ----
export function planStripHTML(){
  const W = planWindow(), next = W.suggested[0];
  const sub = W.pending && !W.P ? 'Working it out' : !W.P ? 'Those dates are past' : !next ? 'Nothing new fits in these dates'
    : `${count(W.suggested.length, 'account')}. Next: ${next.x.offer.institution}${(config.people || []).length === 1 ? '' : ` for ${next.x.person}`}${next.open <= todayISO() ? '' : `, ${fmtDate(next.open)}`}`;
  return `<button class="plan-strip" data-sel="plan" data-action="openPlan"><span><b>Your plan</b><span class="soft sm">${esc(sub)}</span></span>
    <span class="amt${W.pending ? ' soft' : ''}">${W.pending && !W.P ? '' : esc(dollars(W.total))}</span></button>`;
}
export function openPlan(){ openView({kind: 'plan'}); }

// ---- The plan page ----
export function planItemHTML(x){
  const t = planTime(x), later = x.firm === false, o = x.offer, fee = Math.round((o.bonus || 0) - bonusBeforeTax(o));
  const dep = isBusinessOffer(o) ? (o.directDepositTotal ? `${dollars(o.directDepositTotal)} moved in when you open it` : '') : depositsText(x.deps);
  // Whatever else it asks for, beside Accept.
  const asks = earnText({...o, directDepositTotal: 0}) || (dep ? '' : (o.additionalRequirements || '').slice(0, 90));
  const why = x.early ? {late: earlyWhy(x)} : x.movedUp ? {late: `Moved up: it ends ${fmtDate(o.expires)}`}
    : x.comesBack ? `Counts on the offer coming back${o.expires ? ` after ${fmtDate(o.expires)}` : ''}` : x.cycle > 1 ? `Again, ${reopenWhy(o)}` : null;
  return itemHTML({key: 'plan:' + x.key + ':' + x.cycle, cls: 'plan-item', action: 'viewOffer', a1: o.id, a2: x.person, title: o.institution, person: x.person,
    subs: [`Open ${x.open <= todayISO() ? 'any day now' : fmtDate(x.open)}`, [dep, asks].filter(Boolean).join(', ') || null, fee > 0 ? `${dollars(o.bonus)}, less ${dollars(fee)} in fees` : null, why, t.changes && !later ? `About ${fmtMinutes(t.now)}: the deposit changes ${t.changes === 1 ? 'once' : `${t.changes} times`}` : null,
      later ? null : o.needsVerification ? {late: 'Check the terms first'} : offerChecked(o) ? null : 'Terms not checked yet'],
    amount: dollars(bonusBeforeTax(o)), per: `about ${fmtMinutes(x.r.minutes)}`, perTitle: `${dollars(x.r.perHour)} an hour after tax`,
    end: later ? '' : `<button data-action="acceptPlan" data-a1="${esc(x.key)}">Accept</button><button class="sec" data-action="ignoreOffer" data-a1="${esc(o.id)}" data-a2="${esc(x.person)}">Ignore</button>`});
}
// An account already opened or planned in the dates.
function planAcctHTML(x){
  const a = x.a, paid = a.dates.bonusPaidOut;
  return itemHTML({key: 'pa:' + a.id, action: 'editAccount', a1: a.id, title: a.institution, person: a.person,
    subs: [a.status === 'planned' ? `Open ${fmtDate(x.open)}` : `Opened ${fmtDate(x.open)}${paid ? ', bonus paid' : ''}`], amount: dollars(x.earn)});
}
export function render_plan(){
  const W = planWindow(), P = W.P, R = W.R, y = +todayISO().slice(0, 4), S = rankSettings();
  const chip = (k, label) => `<button class="chip${R.kind === k || (!R.kind && isLongTerm() && k === 'm36') ? ' active' : ''}" data-action="setPlanRange" data-a1="${k}">${still(label)}</button>`;
  const firm = W.suggested.filter(g => g.x.firm !== false), later = W.suggested.filter(g => g.x.firm === false);
  const list = (title, n, html) => `<div class="list" data-list="${n}"><div class="sec-head"><h2>${title}</h2></div>${html}</div>`;
  const facts = [
    W.opened.length ? ['Opened', `${dollars(W.sums.opened)} from ${count(W.opened.length, 'account')}, ${W.paid.length} paid`] : null,
    W.planned.length ? ['Planned', `${dollars(W.sums.planned)} from ${count(W.planned.length, 'account')}`] : null,
    P ? ['Suggested', `${dollars(W.sums.suggested)} from ${count(W.suggested.length, 'opening')}, about ${Math.round(W.minutes / 60)} hours`] : null,
    P && P.peak > 0.5 ? ['Most cash held', `${dollars(P.peak)} on ${fmtDate(P.peakOn)}${P.peak > S.floatLimit + 0.005 ? `, over your ${dollars(S.floatLimit)}` : ''}`] : null,
    P && P.comesBack.length ? ['Counts on', `${count(P.comesBack.length, 'opening')} where the bank has to bring its offer back`] : null,
    W.before ? ['Before then', `${count(W.before, 'more opening')} before ${fmtDate(R.from)}`] : null,
    P && P.notFit.length ? ['Left out', `${count(P.notFit.length, 'offer')} that don't fit your paychecks or cash in this time`] : null,
  ];
  $('#section-detail').style.removeProperty('--c');
  $('#section-detail').innerHTML = `<div class="back-bar"><button class="back" data-action="backFromDetail"><span aria-hidden="true">‹</span>${esc(backLabel())}</button></div>
    <div class="d-head"><h1>Your plan</h1><button class="info-btn" data-action="showHowItWorks" aria-label="How it works">?</button></div>
    <div class="amt d-amt${W.pending ? ' soft' : ''}">${W.pending && !P ? '&nbsp;' : esc(dollars(W.total))}</div>
    <div class="d-sub">${W.pending ? (P ? 'Updating' : 'Working out your plan') : `before tax, if you open all ${count(W.suggested.length + W.planned.length + W.opened.length, 'account').replace(' accounts', '')}`}</div>
    <div class="chips plan-chips">${chip('m3', '3 months')}${chip('m6', '6 months')}${chip('m12', '1 year')}${chip('m36', '3 years')}${chip('y0', String(y))}${chip('y1', String(y + 1))}</div>
    <div class="plan-dates"><label>From<input type="date" id="pl_from" value="${esc(R.from)}" data-change="setPlanDates"></label><label>To<input type="date" id="pl_to" value="${esc(R.to)}" data-change="setPlanDates"></label></div>
    <div class="d-block">${P ? list('Suggested', 'firm', firm.map(g => planItemHTML(g.x)).join('') || '<p class="empty">Nothing new to open in the next 3 months of these dates.</p>')
      : W.pending ? '' : '<p class="empty">These dates are past, so there\'s nothing new to plan.</p>'}
    ${later.length ? foldHTML('later', 'Later', later.length, `<p class="prose">Worked out again as the dates get closer.</p>${later.map(g => planItemHTML(g.x)).join('')}`) : ''}
    ${W.planned.length ? foldHTML('pplanned', 'Already planned', W.planned.length, W.planned.map(planAcctHTML).join('')) : ''}
    ${W.opened.length ? foldHTML('popened', 'Opened', W.opened.length, W.opened.map(planAcctHTML).join('')) : ''}</div>
    ${W.pending && !P ? '' : `<div class="d-block"><h2>How it adds up</h2>${factsHTML(facts)}
      ${P && P.long && P.noRule.length ? foldHTML('norule', 'Counted once', P.noRule.length, `<p class="prose">${esc('The terms on file don\'t say if these pay again: ' + P.noRule.map(c => `${c.offer.institution} (${c.person})`).join(', '))}.</p>`) : ''}</div>`}`;
}
export function setPlanRange(k){
  const pick = /^m\d+$/.test(k) ? {kind: 'months', n: +k.slice(1)} : {kind: 'year', y: +k.slice(1)};
  localStorage.setItem(PLAN_RANGE_KEY, JSON.stringify(pick));
  rerenderCurrent();
}
export function setPlanDates(){
  const from = $('#pl_from').value, to = $('#pl_to').value;
  if(!from || !to) return;
  if(from > to){ toast('Pick a From date on or before the To date'); return; }
  localStorage.setItem(PLAN_RANGE_KEY, JSON.stringify({kind: 'custom', from, to}));
  rerenderCurrent();
}
// Accept one: it becomes a planned account with the deposits the plan gave it.
export function acceptPlan(key){
  const P = planWindow().P, x = P && P.items.find(i => i.key === key), o = x && offers.find(q => q.id === x.offer.id);
  if(!o) return;
  const acc = accountFrom(o, x.person, 'planned', {dates: {plannedOpen: x.open}, ddPlan: x.deps.map(d => ({payrollDate: d.payrollDate, amount: d.amount, auto: true}))});
  undoable(['db/accounts.json'], 'Plan: open ' + o.institution + ' (' + x.person + ')', `${o.institution} planned for ${fmtDate(x.open)}`, () => { accounts.push(acc); });
  rerenderCurrent();
}

// --------- Getting started and explainers ---------
// On Today until there's an account with a bonus coming: the three things to
// set up, each with the button that does it, ticked as they're done.
export function getStartedHTML(){
  const paid = !(config.paycheck || {}).example, had = accounts.length > 0;
  const step = (done, title, text, btn) => `<div class="gs-step${done ? ' step-done' : ''}"><span class="step-check${done ? ' on' : ''}" role="img" aria-label="${done ? 'Done' : 'Not done yet'}"></span><div><b>${title}</b><p class="soft">${text}</p>${btn}</div></div>`;
  return `<div class="list gs-card"><h2>Bank bonuses</h2>
    <p class="soft gs-lead">Banks pay you to open an account. This picks the good ones, fits them around your paychecks and tells you what to do next.</p>
    ${onPhoneTab() && !had ? step(false, 'Put the app on your Home Screen', 'Do this first. The browser can erase what you enter here, and the Home Screen app starts with nothing in it.', `<button class="sec" data-action="showInstall">Show me how</button>`) : ''}
    ${step(paid, 'Your paycheck', 'How much it is and when it lands. Bonuses usually need part of it sent to the new bank.', `<button class="sec" data-action="show" data-a1="settings">Enter your pay</button>`)}
    ${step(had, 'Accounts you already have', "Open or recently closed ones, so it doesn't suggest a bank you can't get a bonus from again.", `<button class="sec" data-action="addAccount">Add an account</button>`)}
    ${step(false, 'Pick an offer', 'The ones that pay best for your time come first.', `<button class="sec" data-action="show" data-a1="offers">See offers</button>`)}
    <p class="soft gs-keep">Everything stays on this device.${matchMedia('(display-mode: standalone)').matches || onPhoneTab() ? '' : ` <button class="link" data-action="showInstall">Put the app on your Home Screen</button> so it isn't cleared.`}</p>
    <div class="gs-links"><button class="link gs-how" data-action="showHowItWorks">How it works</button>${had ? '' : '<button class="link" data-action="openImportPicker">I have a backup</button>'}</div></div>`;
}
// Plain-language meanings, in one dialog.
export function showHowItWorks(){
  const S = rankSettings();
  const item = (t, d) => `<div class="how-item"><b>${t}</b><p class="soft">${d}</p></div>`;
  modal(`<h2>How it works</h2>
    ${item('A bank bonus', 'A bank pays you, often a few hundred dollars, for opening an account and using it the way the offer says. Usually that means sending part of your paycheck there. You wait for the bonus, then move your money back.')}
    ${item('Direct deposit', 'Pay your employer sends straight to a bank. Payroll can usually split it between accounts.')}
    ${item('What can go wrong', 'Miss a date, drop below the balance it asks for or close too soon, and you can lose the bonus or pay a fee. Bonuses are taxed. Opening many accounts at once can get you turned down.')}
    ${item('The offers', 'One list for everyone, checked against the banks\' own pages about once a week. It covers offers someone in Indiana can open, plus nationwide ones. What you change or type here stays yours.')}
    ${item('Your plan', `Puts the best offers on dates that fit your paydays and never hold more than ${dollars(S.floatLimit)} at once. Accept adds one to your planned accounts. Ignore takes it out until its terms change.`)}
    ${item('Best pay for your time', 'The bonus after tax, less any fee and the savings interest your money misses, for the time it takes to open, use and close the account.')}`);
}
