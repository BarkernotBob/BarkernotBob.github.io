// Bank Bonus Tracker: hood.js, one part of the app (app.js starts it).
import { esc } from '/static/shared/text.js';
import { accounts, config, offers } from './store.js';
import { $, fmtDate, modal, money, toast, todayISO, uid } from './ui.js';
import { saveAccounts, show } from './load.js';
import { PLAN_RANGE_KEY, bonusBeforeTax, buildPlan, dollars, ignoreOffer, isoDiff, offerGroup, planTotalsHTML, planWindow, rankOffer, rankSettings, timeOverrides } from './rules.js';
import { render_today } from './today.js';
import { addAccount, render_planned } from './accounts.js';
import { fmtMinutes, render_offers } from './offers.js';

// ---- Under the hood (Isaiah, Dec 5) ----
// A window into the ranking so it can be checked by hand: the settings it
// uses, every way of doing each offer it compared, and a best-case 2027 laid
// out by the plan from the offers as they stand.
//
// Time, best case and now: the ranking's minutes are the best case. A plan
// that has to split the direct deposit (a small one now, raised later because
// other accounts use the paycheck) costs a login each time the amount changes.
export function planTime(x){
  const M = {...rankSettings().minutes, ...timeOverrides(x.offer)};
  const deps = (x.deps || []).slice().sort((a, b) => a.payrollDate.localeCompare(b.payrollDate));
  let changes = 0;
  for(let i = 1; i < deps.length; i++) if(Math.abs(deps[i].amount - deps[i - 1].amount) > 0.005) changes++;
  return {best: x.r.minutes, now: x.r.minutes + changes * M.transfer, changes};
}
export function pct(v){ return `${Math.round((v || 0) * 1000) / 10}%`; }
export const WAY_PART = {open: 'open', transferIn: 'move money in', upkeep: 'keep the balance up', purchases: 'debit purchases',
  waiver: 'meet the fee waiver', moveOut: 'sweep deposits out', close: 'close'};
export function hoodOfferHTML(o, r, n){
  const tax = config.taxRate || 0;
  const ways = (r.ways || [r]).slice().sort((a, b) => b.perHour - a.perHour);
  const way = w => [w.feeHow, w.mode === 'sweep' ? 'sweep deposits out' : 'leave deposits in'].join(' · ');
  const rows = ways.map(w => `<tr class="${w === r ? 'hood-pick' : ''}"><td>${esc(way(w))}${w === r ? ' <span class="pill">picked</span>' : ''}</td>
    <td>${dollars(w.feeCost)}</td><td>${dollars(w.lost)}</td><td>${esc(fmtMinutes(w.minutes))}</td><td>${dollars(w.net)}</td><td><strong>${dollars(w.perHour)}</strong></td></tr>`).join('');
  const parts = (r.parts || []).map(p => `${WAY_PART[p.key] || p.key} ${Math.round(p.min)}`).join(' + ');
  return `<details class="hood-offer"><summary><span>#${n} ${esc(o.institution)}</span><span>${dollars(r.perHour)}/hr</span></summary>
    <p>Bonus ${dollars(o.bonus)} less ${pct(tax)} tax is ${dollars((o.bonus || 0) * (1 - tax))} after tax. Kept open ${r.closeDay} days: the longest of the days to keep it open, the early closing window, and the days to meet the requirements plus the days for the bonus to post.</p>
    <p>Paycheck ${dollars(r.paycheck)} · float ${dollars(r.float)}${r.transferIn ? ` (move in ${dollars(r.transferIn)})` : ''} · balance needed ${dollars(r.need)}${r.need ? ` for ${r.balDays} days` : ''}.</p>
    <div class="hood-table"><table><thead><tr><th>Way</th><th>Fee</th><th>Lost interest</th><th>Time</th><th>Net</th><th>Per hour</th></tr></thead><tbody>${rows}</tbody></table></div>
    <p class="hood-small">Time: ${esc(parts)} = ${Math.round(r.minutes)} min. Lost interest is the cash parked, times the days it's parked, times your savings rate after tax. Net is the bonus after tax, less the fee and lost interest. Per hour is net divided by the time.</p>
  </details>`;
}
export function bestYearHTML(year){
  const from = `${year}-01-01`, days = isoDiff(from, `${year + 1}-01-01`);
  const P = buildPlan(from, days - 1);
  const items = (P.items || []).filter(x => x.open.slice(0, 4) === String(year));
  if(!items.length) return `<p>The plan finds nothing to open in ${year} with the offers on file.</p>`;
  let best = 0, now = 0, gross = 0, net = 0;
  const rows = items.map(x => {
    const t = planTime(x);
    best += t.best; now += t.now; gross += bonusBeforeTax(x.offer); net += x.r.net;
    const deps = x.deps.length ? x.deps.map(d => `${fmtDate(d.payrollDate)} ${dollars(d.amount)}`).join(', ') : 'none';
    return `<tr><td>${esc(fmtDate(x.open))}</td><td>${esc(x.offer.institution)} (${esc(x.person)})</td><td>${dollars(bonusBeforeTax(x.offer))}</td>
      <td>${esc(deps)}</td><td>${esc(fmtMinutes(t.best))}${t.changes ? ` <span class="hood-now">now ${esc(fmtMinutes(t.now))}</span>` : ''}</td></tr>`;
  }).join('');
  const more = [P.notFit.length ? `${P.notFit.length} don't fit your paychecks or float` : '', P.notEligible.length ? `${P.notEligible.length} aren't open to you this year` : ''].filter(Boolean).join('; ');
  return `<div class="hood-totals">
      <div class="stat"><div class="stat-label">Accounts</div><div class="stat-value">${items.length}</div></div>
      <div class="stat"><div class="stat-label">Bonuses</div><div class="stat-value">${dollars(gross)}</div></div>
      <div class="stat"><div class="stat-label">Net after tax</div><div class="stat-value">${dollars(net)}</div></div>
      <div class="stat"><div class="stat-label">Time</div><div class="stat-value">${esc(fmtMinutes(best))}</div></div>
    </div>
    <p class="hood-small">${dollars(best ? net / (best / 60) : 0)} an hour best case${now > best ? `, ${dollars(net / (now / 60))} with today's paycheck splits (${esc(fmtMinutes(now))})` : ''}. Float peaks at ${dollars(P.peak)} on ${esc(fmtDate(P.peakOn))}.${more ? ` ${esc(more)}.` : ''}</p>
    <p class="hood-small">Best case: every application is approved, every deposit lands on its payday, and the offers stay as they are written now.</p>
    <div class="hood-table"><table class="hood-year"><thead><tr><th>Open</th><th>Account</th><th>Bonus</th><th>Paycheck deposits</th><th>Time</th></tr></thead><tbody>${rows}</tbody></table></div>`;
}
export async function showUnderTheHood(){
  const S = rankSettings(), pc = config.paycheck || {}, M = S.minutes;
  const ranked = offers.filter(o => o.status === 'backlog').map(o => ({o, r: rankOffer(o)}))
    .filter(x => offerGroup(x.o, x.r) <= 1).sort((a, b) => b.r.perHour - a.r.perHour);
  const year = +todayISO().slice(0, 4) + 1;
  await modal(`<div class="hood">
    <h2 class="oc-title">Under the hood</h2>
    <p class="oc-sub">How the ranking and the plan work it out, so you can check them.</p>
    <div class="edit-card"><div class="edit-sub">What it uses</div>
      <p class="hood-small">Tax ${pct(config.taxRate)} · savings rate ${pct(S.savingsRate)} · float limit ${dollars(S.floatLimit)} · paycheck ${dollars(pc.amount)} every ${pc.intervalDays || 14} days · bonus posts ${S.bonusPostDays} days after the requirements.</p>
      <p class="hood-small">Minutes: open ${M.open}, close ${M.close}, each transfer ${M.transfer}, keeping a balance ${M.upkeep}, each purchase ${M.purchase}, each purchase with a minimum ${M.purchaseMin}. An offer's own "Time it takes" replaces these.</p>
    </div>
    <div class="edit-card"><div class="edit-sub">Each offer, worked out</div>
      <p class="hood-small">Every way of doing the offer is compared: paying the fee or meeting each waiver, and leaving deposits in or sweeping them out. The one that pays most per hour is picked.</p>
      ${ranked.length ? ranked.map((x, i) => hoodOfferHTML(x.o, x.r, i + 1)).join('') : '<p>No offers to rank yet.</p>'}
    </div>
    <div class="edit-card hood-best"><div class="edit-sub">Best-case ${year}</div>${bestYearHTML(year)}</div>
    <div class="row edit-btns"><span class="edit-gap"></span><button class="sec" data-mcancel>Close</button></div>
  </div>`);
}

export function planItemHTML(x){
  const deps = x.deps.length ? x.deps.map(d => `${fmtDate(d.payrollDate)} ${dollars(d.amount)}`).join(', ') : 'none';
  const fee = x.r.feeCost || 0;
  return `<div class="plan-item">
    <div class="plan-when">${esc(fmtDate(x.open))} · ${esc(x.offer.institution)} (${esc(x.person)})</div>
    <div class="plan-sub">${dollars(bonusBeforeTax(x.offer))} before tax${fee > 0.005 ? ` (after ${dollars(fee)} in fees)` : ''} · ${dollars(x.r.perHour)}/hr${x.offer.needsVerification ? ' · verify terms first' : ''}</div>
    <div class="plan-sub">Paycheck deposits: ${esc(deps)}</div>
    <div class="plan-sub">${(t => `Time: ${esc(fmtMinutes(t.best))} best case${t.changes ? `, ${esc(fmtMinutes(t.now))} now: the deposit split changes ${t.changes === 1 ? 'once' : t.changes + ' times'}` : ''}`)(planTime(x))}</div>
    ${x.movedUp ? `<div class="plan-sub rank-ends">Moved up because it ends ${esc(fmtDate(x.offer.expires))}</div>` : ''}
    <div class="row plan-btns"><button data-mval="accept:${esc(x.key)}">Accept</button><button class="sec" data-mval="ignore:${esc(x.key)}">Ignore</button></div>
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
    <div class="plan-chips">${chip('m3', '3 months')}${chip('m6', '6 months')}${chip('m12', '12 months')}${chip('y0', String(y))}${chip('y1', String(y + 1))}</div>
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
      <p class="plan-text">Earliest dates that fit your paydays and keep parked cash under ${dollars(rankSettings().floatLimit)} every day. Accept adds it to Planned with its deposits.</p>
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
    churnable: o.churnable, monthsTillReopen: o.monthsTillReopen, notes: o.notes,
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
