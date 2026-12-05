// Bank Bonus Tracker: hood.js, one part of the app (app.js starts it).
import { esc } from '/static/shared/text.js';
import { accounts, offers } from './store.js';
import { $, fmtDate, modal, money, toast, todayISO, uid } from './ui.js';
import { saveAccounts, show } from './load.js';
import { PLAN_RANGE_KEY, bonusBeforeTax, dollars, ignoreOffer, isBusinessOffer, planSpan, planTotalsHTML, planWindow, rankSettings, reopenRule, timeOverrides } from './rules.js';
import { render_today } from './today.js';
import { addAccount, render_planned } from './accounts.js';
import { fmtMinutes, render_offers } from './offers.js';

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
  return m ? `${m} month${m === 1 ? '' : 's'} after ${from}` : 'once the last one is closed';
}
export function pct(v){ return `${Math.round((v || 0) * 1000) / 10}%`; }
// A planned account's paycheck deposits: one amount every paycheck from the
// first to the last, as payroll is set up, or each one when they differ.
export function depositsText(deps){
  if(!deps.length) return 'none';
  const same = deps.length > 1 && deps.every(d => Math.abs(d.amount - deps[0].amount) < 1);
  // Cents show when there are any, since that's the amount payroll is set to.
  const amt = v => Math.abs(v - Math.round(v)) < 0.005 ? dollars(v) : money(v);
  return same ? `${amt(deps[0].amount)} a paycheck, ${fmtDate(deps[0].payrollDate)} to ${fmtDate(deps[deps.length - 1].payrollDate)} (${deps.length} paychecks)`
    : deps.map(d => `${fmtDate(d.payrollDate)} ${amt(d.amount)}`).join(', ');
}
// Why a planned account opens before a paycheck can take its deposit.
export function earlyWhy(x){
  const e = x.early;
  return e.joins === e.target
    ? `Opens while an earlier account's first paycheck is still to come, because the offer ends ${fmtDate(e.ends)}`
    : `Opens early because the offer ends ${fmtDate(e.ends)}, before a paycheck can take its deposit`;
}
export function planItemHTML(x){
  const deps = depositsText(x.deps);
  const fee = x.r.feeCost || 0;
  return `<div class="plan-item">
    <div class="plan-when">${esc(fmtDate(x.open))} · ${esc(x.offer.institution)} (${esc(x.person)})</div>
    <div class="plan-sub">${dollars(bonusBeforeTax(x.offer))} before tax${fee > 0.005 ? ` (after ${dollars(fee)} in fees)` : ''} · ${dollars(x.r.perHour)}/hr${x.offer.needsVerification ? ' · verify terms first' : ''}</div>
    <div class="plan-sub">${isBusinessOffer(x.offer) ? `Business deposit: ${x.offer.directDepositTotal ? dollars(x.offer.directDepositTotal) + ' moved in when you open it' : 'none'}` : `Paycheck deposits: ${esc(deps)}`}</div>
    <div class="plan-sub">${(t => `Time: ${esc(fmtMinutes(t.best))} best case${t.changes ? `, ${esc(fmtMinutes(t.now))} now: the deposit split changes ${t.changes === 1 ? 'once' : t.changes + ' times'}` : ''}`)(planTime(x))}</div>
    ${x.movedUp ? `<div class="plan-sub rank-ends">Moved up because it ends ${esc(fmtDate(x.offer.expires))}</div>` : ''}
    ${x.early ? `<div class="plan-sub rank-ends">${esc(earlyWhy(x))}</div>` : ''}
    ${x.cycle > 1 ? `<div class="plan-sub">Reopen ${x.cycle - 1}: ${esc(reopenWhy(x.offer))}</div>` : ''}
    ${x.comesBack ? `<div class="plan-sub rank-ends">Counts on ${esc(x.offer.institution)} bringing this offer back${x.offer.expires ? ` after ${esc(fmtDate(x.offer.expires))}` : ''}</div>` : ''}
    ${x.cycle === 1 && !reopenRule(x.offer) && x.firm !== undefined ? `<div class="plan-sub">No reopen rule on file, so it counts once</div>` : ''}
    ${x.firm === false ? `<div class="plan-sub">Pencilled in: worked out again as the date gets closer</div>`
      : `<div class="row plan-btns"><button data-mval="accept:${esc(x.key)}">Accept</button><button class="sec" data-mval="ignore:${esc(x.key)}">Ignore</button></div>`}
  </div>`;
}
// Accounts already opened or planned in the dates, one line each.
export function planAcctHTML(o, paidLabel){
  const a = o.a;
  return `<div class="plan-acct"><span>${esc(fmtDate(o.open))} · ${esc(a.institution)} (${esc(a.person)})</span><span>${dollars(o.earn)}${paidLabel ? ` · ${paidLabel(a)}` : ''}</span></div>`;
}
export function planRangeHTML(R){
  const chip = (k, label) => `<button class="chip${R.kind === k ? ' active' : ''}" data-mval="range:${k}">${label}</button>`;
  const y = +todayISO().slice(0, 4);
  return `<div class="plan-range">
    <div class="plan-chips">${chip('m3', '3 months')}${chip('m6', '6 months')}${chip('m12', '12 months')}${chip('m36', '36 months')}${chip('y0', String(y))}${chip('y1', String(y + 1))}</div>
    <div class="plan-dates"><label>From <input type="date" id="pl_from" value="${esc(R.from)}"></label><label>To <input type="date" id="pl_to" value="${esc(R.to)}"></label><button class="sec" data-mval="range:custom">Show</button></div>
  </div>`;
}
export async function openPlan(){
  for(;;){
    const W = planWindow(), P = W.P;
    const more = [];
    if(W.before) more.push(`${W.before} more open before ${fmtDate(W.R.from)}.`);
    if(P && P.notFit.length) more.push(`${P.notFit.length} more don't fit your paychecks or float in this time.`);
    if(P && P.notEligible.length) more.push(`${P.notEligible.length} aren't open to you in this time.`);
    const paidLabel = a => a.dates.bonusPaidOut ? 'paid' : 'not paid yet';
    const sec = (title, body) => body ? `<div class="plan-sec">${title}</div>${body}` : '';
    const v = await modal(`<p><strong>Opening plan</strong></p>
      ${planRangeHTML(W.R)}
      ${planTotalsHTML(W)}
      ${sec('Opened', W.opened.map(o => planAcctHTML(o, paidLabel)).join(''))}
      ${sec('Planned', W.planned.map(o => planAcctHTML(o)).join(''))}
      ${P ? `<div class="plan-sec">Suggested</div>
      <p class="plan-text">${P.long ? `The order that makes the most over ${planSpan(P)}, reopens included, on dates that fit your paydays and keep parked cash under ${dollars(rankSettings().floatLimit)} every day. Accept adds one in the next 3 months to Planned with its deposits.`
        : `Best $/hr first, reopens included, on the earliest dates that fit your paydays and keep parked cash under ${dollars(rankSettings().floatLimit)} every day. Accept adds it to Planned with its deposits.`}</p>
      ${P.long && P.noRule.length ? `<p class="plan-text">No reopen rule on file, counted once: ${esc(P.noRule.map(c => c.offer.institution + ' (' + c.person + ')').join(', '))}.</p>` : ''}
      ${W.suggested.map(o => planItemHTML(o.x)).join('') || '<p class="plan-text">Nothing new fits in these dates.</p>'}` : ''}
      ${more.length ? `<p class="plan-text">${esc(more.join(' '))}</p>` : ''}
      <div class="row" style="justify-content:flex-end">
        <button class="sec" data-mcancel>Close</button>
      </div>`);
    if(!v) return;
    if(v.startsWith('range:')){
      const k = v.slice(6);
      let pick = null;
      if(/^m\d+$/.test(k)) pick = {kind: 'months', n: +k.slice(1)};
      else if(k === 'y0' || k === 'y1') pick = {kind: 'year', y: +k.slice(1)};
      else if(k === 'custom'){
        const f = ($('#pl_from') || {}).value || '', t = ($('#pl_to') || {}).value || '';
        if(!f || !t || f > t){ toast('Pick a From date on or before the To date'); continue; }
        pick = {kind: 'custom', from: f, to: t};
      }
      if(pick){ localStorage.setItem(PLAN_RANGE_KEY, JSON.stringify(pick)); render_offers(); }
      continue;
    }
    const [act, ...rest] = v.split(':');
    const key = rest.join(':');
    const x = P && P.items.find(i => i.key === key);
    if(!x) continue;
    if(act === 'ignore'){ await ignoreOffer(x.offer.id, x.person); continue; }
    if(act === 'accept'){ await acceptPlanItem(x); continue; }
  }
}
export async function acceptPlanItem(x){
  const o = offers.find(q => q.id === x.offer.id);
  if(!o) return;
  const acc = {
    id: uid('a'), offerId: o.id, institution: o.institution, person: x.person, status: 'planned',
    bonus: o.bonus, referralValue: o.referralValue, directDepositTotal: o.directDepositTotal,
    requiresMultipleDeposits: o.requiresMultipleDeposits, nbDeposits: o.nbDeposits,
    minBalance: o.minBalance, minBalDays: o.minBalDays, additionalRequirements: o.additionalRequirements,
    daysToCompleteReq: o.daysToCompleteReq, bonusTiming: o.bonusTiming, avoidFees: o.avoidFees,
    fee: o.fee ? JSON.parse(JSON.stringify(o.fee)) : undefined, keepOpenDays: o.keepOpenDays ?? null,
    churnable: o.churnable, monthsTillReopen: o.monthsTillReopen,
    ...(o.reopenRule ? {reopenRule: o.reopenRule} : {}), ...(o.reopenFrom ? {reopenFrom: o.reopenFrom} : {}),
    notes: o.notes,
    source: o.source ? JSON.parse(JSON.stringify(o.source)) : undefined,
    dates: {plannedOpen: x.open, opened: null, firstDD: null, bonusPaidOut: null, closed: null, reopenAfter: null},
    tasks: {estatements: false, alerts: false, ddSetup: false, documented: false, reminders: false, referrals: false},
    reminders: [],
    ddPlan: x.deps.map(d => ({payrollDate: d.payrollDate, amount: d.amount, auto: true})),
  };
  accounts.push(acc);
  await saveAccounts('Plan: open ' + o.institution + ' (' + x.person + ')');
  render_offers();
  render_planned();
  render_today();
  toast(o.institution + ' added to Planned for ' + fmtDate(x.open));
}

// --------- Getting started and explainers ---------
// Shown on Today until the first account exists: the three things to set up,
// each with the button that does it.
export function getStartedHTML(){
  const step = (n, title, text, btn) => `<div class="gs-step"><div class="gs-n">${n}</div><div class="gs-body">
    <div class="gs-title">${title}</div><div class="gs-text">${text}</div>${btn}</div></div>`;
  return `<div class="card gs-card">
    <div class="card-header">Get started</div>
    <p class="gs-text" style="margin:0 0 12px">This app finds bank bonuses worth your time, plans when to open each one around your paychecks, and reminds you what each account still needs.</p>
    ${step(1, 'Tell it about your paycheck', 'Who you open accounts for, how much each paycheck is and when it lands, your tax rate, and how much cash you can leave parked in bank accounts.',
      `<button class="sec" data-action="show" data-a1="settings">Open Settings</button>`)}
    ${step(2, 'Add accounts you already have', "Open or recently closed ones, so it doesn't suggest a bank you can't get a bonus from again.",
      `<button class="sec" data-action="addAccount" data-a1="open">+ Add Account</button>`)}
    ${step(3, 'Pick from the offers', 'Offers are ranked by what they pay per hour of your time, and the opening plan says when to open each one. Accept a plan item to add it to Planned.',
      `<button class="sec" data-action="show" data-a1="offers">See offers</button>`)}
    <button class="sec gs-how" data-action="showHowItWorks">How it works</button>
  </div>`;
}
// Plain-language meanings of the app's terms, in one dialog.
export function showHowItWorks(){
  const item = (t, d) => `<div class="how-item"><div class="how-term">${t}</div><div class="how-def">${d}</div></div>`;
  modal(`<p><strong>How it works</strong></p>
    ${item('Bonus', 'Cash a bank pays you for opening an account and meeting its requirements, usually direct deposits, a balance or debit card purchases, by a deadline.')}
    ${item('Direct deposit (DD)', 'Part of your paycheck sent to the new account. Each paycheck can only be split so far, so the app keeps track of what every account takes from each payday.')}
    ${item('Float', "Cash sitting in bonus accounts instead of your savings. It's capped by the float you can park (Settings), and the interest it would have earned counts as a cost.")}
    ${item('$/hr', 'What an offer pays per hour of your time: the bonus after tax, minus fees and lost interest, divided by the minutes it takes to open, move money, keep it up and close.')}
    ${item('Opening plan', "The best offers placed on the earliest dates that fit your paydays and keep float under your limit every day. Accept adds one to Planned; Ignore takes it out of the plan for that person.")}
    ${item('Fees', 'A monthly fee is either paid or avoided, whichever leaves more per hour. "Fee not on file" means the ranking assumes no fee; tap the offer to add it.')}
    ${item('Reopen', 'Banks only pay a bonus again after some months. Offers you or everyone already had sit lower in the list until you can open them again.')}
    <div class="row" style="justify-content:flex-end"><button class="sec" data-mcancel>Close</button></div>`);
}
