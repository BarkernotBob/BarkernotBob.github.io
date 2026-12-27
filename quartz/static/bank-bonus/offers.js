// Bank Bonus Tracker: offers.js, one part of the app (app.js starts it).
import { esc } from '/static/shared/text.js';
import { accounts, config, offers } from './store.js';
import { $, $$, count, fmtDate, fmtMoneyInput, foldHTML, itemHTML, modal, money, parseMoney, steady, toast, todayISO, uid, who } from './ui.js';
import { adopt, background, mergeThreeWay, rerenderCurrent, saveBatch, undoable } from './sync.js';
import { beside, cameFrom, lastTab, openView, renderView, saveOffers, show, view, viewOf } from './load.js';
import { REOPEN_FROM, WAIVER_TYPES, avoidLabel, bonusPurchases, dollars, eligibility, endsText, floatInUse, ignoreState, inPlanByHand, isBusinessOffer, offerChecked, offerPeople, parseStates, personGroup, rankOffer, rankSettings, recheckDue, reopenRule, timeOverrides } from './rules.js';
import { planStripHTML, reopenWhy } from './hood.js';
import { cap } from './today.js';
import { dealLineHTML, dealsFailed, isNewDeal } from './deals.js';
import { filterHTML, matches } from './accounts.js';
import { openAdvice } from './opening.js';
import { render_calendar } from './calendar.js';

// What an offer asks for, in a few words.
export function earnText(o){
  const parts = [], dd = o.directDepositTotal || 0, p = bonusPurchases(o).count;
  if(dd) parts.push(o.nbDeposits > 1 ? `${o.nbDeposits} direct deposits totaling ${dollars(dd)}` : `${dollars(dd)} in direct deposit`);
  if(o.minBalance) parts.push(`${dollars(o.minBalance)} kept${o.minBalDays ? ` ${o.minBalDays} days` : ' in it'}`);
  if(p) parts.push(`${p} card purchases`);
  return parts.join(', ');
}
// The same in full, for its own page. Purchases are read out of the other
// requirements, so those words stand for them here.
export function toEarn(x){
  return [earnText({...x, additionalRequirements: ''}), x.additionalRequirements].filter(Boolean).join('. ');
}

export function render_offers(){
  $('#section-offers').innerHTML = `<div class="top"><div><h1>Offers</h1><p class="soft">Best pay for your time first <button class="info-btn" data-action="showHowItWorks" aria-label="How it works">?</button></p></div><button class="link" data-action="addOffer">Add</button></div>
    <p class="deal-line soft" id="deal-line">${dealLineHTML()}</p>
    <div id="plan-strip">${planStripHTML()}</div>${filterHTML('offers')}<div id="offer-list"></div>`;
  render_offerList();
}
// Where offers that can't be opened now are folded away, by personGroup().
const GROUPS = [[8, 'Ends before it fits'], [1, 'Terms missing'], [2, 'Waiting to reopen'], [3, 'Already have one'], [9, 'For a business'], [4, 'Had one before, terms unclear'], [7, 'Only once, already had it'], [5, 'Not in your state'], [6, 'Ended']];
// One row for each person who could open it (Isaiah, Dec 5): Centra shows
// twice for Me and Grace, and each can be opened or ignored on its own.
export function render_offerList(){
  const box = $('#offer-list');
  if(!box) return;
  const by = {}, ignored = [], hasBiz = (config.people || []).some(q => /business/i.test(q));
  offers.filter(o => o.status === 'backlog').forEach(o => {
    const r = rankOffer(o), people = offerPeople(o);
    (people.length ? people : [null]).forEach(p => {
      if(!matches('offers', o.institution, p)) return;
      const ig = ignoreState(o, p);
      if(ig && ig.active){ ignored.push({o, p, ig}); return; }
      let g = personGroup(o, r, p);
      if(!hasBiz && isBusinessOffer(o) && g !== 5 && g !== 6) g = 9;
      (by[g] || (by[g] = [])).push({o, r, p, ig, g});
    });
  });
  const row = ({o, r, p, ig, g}) => {
    const need = earnText(o);
    return itemHTML({key: 'o:' + o.id + '|' + (p || ''), sel: 'o:' + o.id + '|' + (p || ''), action: 'viewOffer', a1: o.id, a2: p, title: o.institution, person: p,
      subs: [(isNewDeal(o.id) ? 'New. ' : '') + (need || o.additionalRequirements || 'Terms not on file'),
        ig && ig.changed ? {late: `Terms changed since you ignored it ${fmtDate(ig.on)}`}
          : g === 2 || g === 3 ? cap(eligibility(o, p).label) : endsText(o)],
      amount: money(o.bonus) || '', per: r.missingTerms ? '' : `about ${fmtMinutes(r.minutes)}`, perTitle: r.missingTerms ? '' : `${dollars(r.perHour)} an hour after tax`});
  };
  const rows = g => (by[g] || []).sort((x, y) => y.r.perHour - x.r.perHour).map(row);
  const main = rows(0), searching = !!($('#filter-offers input') || {}).value;
  let html = main.length ? `<div class="list" data-list="rank">${main.join('')}</div>` : '';
  GROUPS.forEach(([g, label]) => { const list = rows(g); if(list.length) html += foldHTML('g' + g, label, list.length, list.join(''), searching); });
  if(ignored.length){
    ignored.sort((x, y) => (x.o.institution || '').localeCompare(y.o.institution || ''));
    html += foldHTML('ignored', 'Ignored', ignored.length, ignored.map(({o, p, ig}) => itemHTML({key: 'ig:' + o.id + '|' + (p || ''), action: 'viewOffer', a1: o.id, a2: p, title: o.institution, person: p,
      subs: [`Ignored ${fmtDate(ig.on)}`], end: `<button class="sec" data-action="unignoreOffer" data-a1="${esc(o.id)}" data-a2="${esc(p || '')}">Bring back</button>`})).join(''), searching);
  }
  box.innerHTML = html || `<p class="empty">${offers.some(o => o.status === 'backlog') ? 'No offer matches.' : dealsFailed ? "The deals come from the internet. Check your connection, then try again above." : 'No offers yet. Add one you found.'}</p>`;
}
// The plan finished working in the background: draw only what shows it, so
// nothing being typed or read moves.
export function planShown(){
  const strip = $('#plan-strip');
  if(strip) strip.innerHTML = planStripHTML();
  if(lastTab === 'calendar' && $('#section-calendar').classList.contains('active')) steady(render_calendar);
  if(!view) return;
  if(view.kind === 'plan') renderView();
  const when = $('#offer-when');
  if(when && view.kind === 'offer') when.textContent = adviceText(offers.find(o => o.id === view.id), view.person);
}
// After ignoring from its own page: the next offer on a computer, the list on a phone.
export function afterIgnore(offerId, person){
  const mine = view && view.kind === 'offer' && view.id === offerId && (view.person || null) === (person || null);
  const rows = [...$$('#offer-list [data-list="rank"] [data-sel]')], i = rows.findIndex(x => x.dataset.sel === `o:${offerId}|${person || ''}`);
  const next = mine && (rows[i + 1] || rows[i - 1]);
  return () => {
    if(!mine || !offerId) return rerenderCurrent();
    if(!beside()) return show(lastTab);
    rerenderCurrent();
    if(next) openView(viewOf(next.dataset.sel));
  };
}

// ---- One offer ----
export function viewOffer(offerId, person){ openView({kind: 'offer', id: offerId, person: person || null}); }
// A search for the bank's offer, for one with no link saved.
export const findOffer = o => 'https://www.google.com/search?q=' + encodeURIComponent(`${o.institution} new checking account bonus`);
export function adviceText(o, p){
  const adv = openAdvice(o, p);
  if(adv.pending) return 'Working it out';
  if(adv.none) return o.expires ? 'Not before it ends' : "None yet. It doesn't fit your paychecks or cash limit";
  return adv.wait ? `${fmtDate(adv.from)} to ${fmtDate(adv.to)}, when your paychecks and cash have room` : 'Any day';
}
export function feeText(x){
  const f = x.fee || {};
  if(f.monthly == null){
    const t = String(x.avoidFees || '').trim();
    return !t ? 'Not on file' : /^(no\b|none\b)/i.test(t) ? 'None' : `Amount not on file. ${t}`;
  }
  if(f.monthly === 0) return 'None';
  const w = (f.avoid || []).filter(v => v && v.type).map(avoidLabel);
  return `${money(f.monthly)} a month${f.graceMonths ? ` after ${count(f.graceMonths, 'month')}` : ''}${w.length ? `. To skip it: ${w.join(', or ')}` : ''}`;
}
// When the bonus comes. Older entries hold a bare number of days.
export const timingText = x => { const t = String(x.bonusTiming || '').trim(); return !t ? 'Not on file' : /^[\d.\s-]+$/.test(t) ? `${t.replace(/\.0$/, '')} days` : t; };
export const factsHTML = rows => `<dl class="facts">${rows.filter(r => r && r[1]).map(([k, v, html]) => `<dt>${esc(k)}</dt><dd>${html ? v : esc(v)}</dd>`).join('')}</dl>`;

export function render_offer(offerId, person){
  const section = $('#section-detail'), o = offers.find(x => x.id === offerId);
  if(!o || o.status === 'deleted'){ section.innerHTML = '<p class="empty">This offer was deleted.</p>'; return; }
  const p = person || null, r = rankOffer(o), g = personGroup(o, r, p), ig = ignoreState(o, p), S = rankSettings();
  const page = bankPage(o), ends = endsText(o), days = o.daysToCompleteReq, checked = offerChecked(o), free = S.floatLimit - floatInUse();
  const canOpen = g === 0 || g === 1 || g === 8, elig = p ? eligibility(o, p) : {label: ''};
  const why = {8: "It ends before your paychecks and cash have room for it. Open it anyway if you'd move something else.", 1: 'Its terms aren\'t on file. Read them on the bank\'s page, then add them with Edit terms.',
    2: /^declined/.test(elig.label) ? `${p} was ${elig.label}.` : `${p} can get it ${elig.label}.`, 3: elig.label === 'planned' ? `${p} has this one planned already.` : `${p} already has one open.`, 4: `${p} had one before, and the terms on file don't say if it pays again.`,
    5: `Only for people in ${(o.states || []).join(', ')}.`, 7: `${p} already had this bonus, and it pays once.`}[g];
  const note = ig && ig.active ? `You ignored this ${fmtDate(ig.on)}.` : ig && ig.changed ? `The terms changed since you ignored it ${fmtDate(ig.on)}.` : why
    || [!checked ? "Nobody has checked these terms yet. Read them on the bank's site before you open anything."
      : o.needsVerification ? `Part of these terms isn't settled.${o.notes ? ' About this offer, below, says what.' : ''} Read the bank's page before you open anything.` : '',
      r.float > free ? `${dollars(r.float)} would stay in it until you close it. Your limit leaves ${dollars(Math.max(0, free))}.` : ''].filter(Boolean).join(' ');
  const earn = toEarn(o);
  const biz = isBusinessOffer(o);
  section.style.removeProperty('--c');
  section.innerHTML = `<div class="back-bar"><button class="back" data-action="backFromDetail"><span aria-hidden="true">‹</span>${esc(cameFrom ? 'Your plan' : backLabel())}</button></div>
    <div class="d-head"><h1>${esc(o.institution)}</h1><span>${who(p)}</span></div>
    <div class="amt d-amt${o.bonus ? '' : ' none'}">${esc(money(o.bonus) || 'No bonus on file')}</div>
    <div class="d-sub">${r.missingTerms ? 'Terms not on file' : `${esc(dollars(r.perHour))} for each hour it takes, after tax`}</div>
    <div class="d-btns">${ig && ig.active ? `<button data-action="unignoreOffer" data-a1="${esc(o.id)}" data-a2="${esc(p || '')}">Bring back</button>`
      : `<button data-action="openOffer" data-a1="${esc(o.id)}" data-a2="${esc(p || '')}"${canOpen ? '' : ' disabled'}>Open</button><button class="sec" data-action="ignoreOffer" data-a1="${esc(o.id)}" data-a2="${esc(p || '')}">Ignore</button>`}
      ${page ? `<a class="btn sec" href="${esc(page)}" target="_blank" rel="noopener noreferrer">Terms</a>` : `<a class="btn sec" href="${esc(findOffer(o))}" target="_blank" rel="noopener noreferrer">Find terms</a>`}</div>
    ${note ? `<p class="d-note${ig && ig.changed ? ' bad' : ''}">${esc(note)}</p>` : ''}
    <div class="d-block"><div class="head"><h2>The deal</h2><button class="link" data-action="editOffer" data-a1="${esc(o.id)}">Edit terms</button></div>
    ${factsHTML([
      ['To earn it', earn || 'Not on file'],
      days ? ['Time to do it', `${days} days from opening`] : null,
      ['Offer ends', ends ? (ends.late ? `<span class="late">${esc(ends.late.replace(/^Ends /, '').replace(/^Ended /, 'It ended '))}</span>` : esc(ends.replace(/^Ends /, ''))) : 'No end date on file', true],
      canOpen && p ? ['Best days to open', `<span id="offer-when">${esc(adviceText(o, p))}</span>`, true] : null,
      ['Bonus arrives', timingText(o)],
      ['Monthly fee', feeText(o) + (r.feeCost ? `. You'd pay ${dollars(r.feeCost)} in all.${((o.fee || {}).avoid || []).length ? " Skipping it takes more time or cash than that's worth." : ''}` : '')],
      (o.fee || {}).earlyCloseFee ? ['Early closing fee', `${money(o.fee.earlyCloseFee)}${o.fee.earlyCloseDays ? ` if closed within ${o.fee.earlyCloseDays} days` : ''}`] : o.keepOpenDays ? ['Keep it open', `${o.keepOpenDays} days`] : null,
      ['Your time', r.missingTerms ? '' : `About ${fmtMinutes(r.minutes)}`],
      ['Cash it holds', r.float ? `${dollars(r.float)}${r.lost >= 0.5 ? `, costing ${dollars(r.lost)} in interest` : ''}` : ''],
      ['Get it again', reopenRule(o) === 'wait' ? cap(reopenWhy(o)) : reopenRule(o) === 'once' ? 'Only once' : 'Not on file'],
      (o.states || []).length ? ['Where', config.state && o.states.includes(config.state) && o.states.length > 6 ? `${config.state} and ${count(o.states.length - 1, 'other state')}` : o.states.length > 6 ? `Only ${o.states.slice(0, 6).join(', ')} and ${count(o.states.length - 6, 'other state')}` : o.states.join(', ')] : null,
      ['Terms checked', checked ? `${fmtDate(checked)}${recheckDue(o) ? ', due for another look' : ''}` : 'Not yet'],
      biz ? ['In your plan', `${inPlanByHand(o) ? 'Yes' : 'No, business offers stay out unless you add them'} <button class="link" data-action="togglePlanInclude" data-a1="${esc(o.id)}">${inPlanByHand(o) ? 'Take it out' : 'Add it'}</button>`, true] : null,
    ])}
    ${offerNotesHTML(o)}</div>`;
}
// The list's notes on the offer, and the person's own.
export const offerNotesHTML = o => (o.notes ? foldHTML('research', 'About this offer', '', `<div class="prose">${esc(o.notes)}</div>`) : '')
  + (o.myNotes ? foldHTML('mynotes', 'Your notes on it', '', `<div class="prose">${esc(o.myNotes)}</div>`) : '');
export const backLabel = () => ({today: 'Today', active: 'Accounts', offers: 'Offers', calendar: 'Calendar', reports: 'Reports'}[lastTab] || 'Back');

export async function addOffer(){
  const mon = (id, label) => `<div class="row-item"><label class="label" for="${id}">${label}</label><div class="money-field"><span class="money-prefix">$</span><input type="text" inputmode="decimal" id="${id}" placeholder="0" data-blur="reformatMoney"></div></div>`;
  const result = await modal(`<h2>Add an offer</h2><p class="soft">Just the basics. You can fill in the rest of its terms next.</p>
    <div class="row"><div class="row-item"><label class="label" for="off_inst">Bank</label><input type="text" id="off_inst" required autofocus></div></div>
    <div class="row">${mon('off_bonus', 'Bonus')}${mon('off_dd', 'Direct deposit it needs')}</div>
    <div class="btns"><button class="sec" data-mcancel>Cancel</button><button data-mval="save">Add</button></div>`);
  if(result !== 'save') return;
  const inst = $('#off_inst').value.trim();
  if(!inst){ toast("Add the bank's name"); return; }
  const o = {id: uid('o'), institution: inst, person: null, bonus: parseMoney($('#off_bonus').value) || 0, referralValue: null,
    directDepositTotal: parseMoney($('#off_dd').value) || 0, requiresMultipleDeposits: false, nbDeposits: null, minBalance: null, minBalDays: null,
    additionalRequirements: '', daysToCompleteReq: 90, bonusTiming: '', avoidFees: '', churnable: false, monthsTillReopen: null, myNotes: '', status: 'backlog'};
  offers.push(o);
  background(saveOffers('Add offer: ' + inst));
  show('offers');
  viewOffer(o.id, offerPeople(o)[0]);
  toast(inst + ' added');
}

// An account made from an offer. It keeps its own copy of the terms, as they
// were that day; research notes stay with the offer.
const copyOf = v => v ? JSON.parse(JSON.stringify(v)) : undefined;
export function accountFrom(offer, person, status, extra = {}){
  const {dates, ...rest} = extra;
  const acc = {
    // What a referral pays isn't yours until you refer someone, so it's only counted once typed in.
    id: uid('a'), offerId: offer.id, institution: offer.institution, person, status, bonus: offer.bonus, referralValue: null,
    directDepositTotal: offer.directDepositTotal, requiresMultipleDeposits: offer.requiresMultipleDeposits, nbDeposits: offer.nbDeposits,
    minBalance: offer.minBalance, minBalDays: offer.minBalDays, additionalRequirements: offer.additionalRequirements,
    daysToCompleteReq: offer.daysToCompleteReq, bonusTiming: offer.bonusTiming, avoidFees: offer.avoidFees, fee: copyOf(offer.fee), time: copyOf(offer.time),
    keepOpenDays: offer.keepOpenDays ?? null, churnable: offer.churnable, monthsTillReopen: offer.monthsTillReopen,
    ...(offer.reopenRule ? {reopenRule: offer.reopenRule} : {}), ...(offer.reopenFrom ? {reopenFrom: offer.reopenFrom} : {}),
    notes: '', source: copyOf(offer.source),
    dates: {plannedOpen: null, opened: status === 'open' ? todayISO() : null, firstDD: null, bonusPaidOut: null, closed: null, reopenAfter: null, ...(dates || {})},
    tasks: {}, reminders: [], ddPlan: [],
  };
  Object.keys(rest).forEach(k => { if(rest[k] !== undefined) acc[k] = rest[k]; });
  return acc;
}
// Turn an offer into this person's account. The offer stays for anyone else who
// could still open it (Isaiah, Dec 5: one person's deal doesn't take the offer
// from the other). With a label it can be undone.
export function promoteOffer(offerId, toStatus, person, extra, label, mutate){
  const offer = offers.find(o => o.id === offerId);
  if(!offer) return null;
  const acc = accountFrom(offer, person, toStatus, extra);
  const paths = ['db/accounts.json', 'db/offers.json'], message = 'Promote offer: ' + offer.institution;
  const run = () => {
    accounts.push(acc);
    if(mutate) mutate(acc);
    if(offerPeople(offer).filter(q => q !== person).every(q => eligibility(offer, q).state === 'has')) offer.status = 'archived';
  };
  if(label) undoable(paths, message, label, run); else { run(); background(saveBatch(paths, message)); }
  return acc;
}

// The bank's offer page that a scraped offer's terms came from (deal scraping,
// wish-list #8). Only plain https links are shown.
export function bankPage(o){
  const u = o && o.source && o.source.bank;
  return typeof u === 'string' && /^https:\/\/[^\s"'<>]+$/.test(u) ? u : '';
}

// Offers brought over from the old spreadsheet, and offers the deal-scraping
// run couldn't settle, carry needsVerification until the terms are confirmed
// in Edit or the weekly review checks them on the bank's page.

// Edit an offer (Isaiah's edit screen, Dec 5): the bank's page first, then the
// terms as plain label and field rows, a Fees card (monthly fee with how to get
// it waived, then the early closing fee), what the offer takes in time, and
// notes. A blank fee means "not on file"; 0 means no monthly fee. Every field
// the user changes is listed in typedFields so the weekly review leaves it be.
export const TERM_PATHS = ['institution', 'bonus', 'directDepositTotal', 'nbDeposits', 'daysToCompleteReq', 'minBalance',
  'minBalDays', 'keepOpenDays', 'monthsTillReopen', 'reopenRule', 'reopenFrom', 'expires', 'ended', 'states', 'additionalRequirements', 'source.bank',
  'fee.monthly', 'fee.avoid', 'fee.expectAvoid', 'fee.graceMonths', 'fee.earlyCloseFee', 'fee.earlyCloseDays',
  'fee.minutes', 'avoidFees', 'time.open', 'time.transfer', 'time.upkeep', 'time.purchase', 'time.purchaseMin',
  'time.close', 'myNotes'];
export function termAt(o, path){
  const v = path.split('.').reduce((x, k) => (x == null ? undefined : x[k]), o);
  if(path === 'fee.graceMonths' && !v) return null;   // 0 and blank both mean none
  return v === undefined || v === '' || (Array.isArray(v) && !v.length) ? null : v;
}
export function typedChanges(before, after){
  const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
  return TERM_PATHS.filter(p => !same(termAt(before, p), termAt(after, p)));
}
// The sentence the weekly review read a term from, if it kept one
// (source.quotes, keyed by field). Shown from the info icon beside the field.
export function termQuote(o, path){
  const q = o && o.source && o.source.quotes;
  const t = q && typeof q[path] === 'string' ? q[path].trim() : '';
  return t ? t.slice(0, 600) : '';
}
export function quoteBtn(o, path){
  const q = termQuote(o, path);
  if(!q) return '';
  const id = 'q_' + path.replace(/\W/g, '_');
  const read = o.source && /^\d{4}-\d{2}-\d{2}$/.test(o.source.read || '') ? ` Read ${esc(fmtDate(o.source.read))}.` : '';
  return `<button type="button" class="info-btn" popovertarget="${id}" aria-label="Where this came from">?</button>`
    + `<div popover id="${id}" class="quote-pop"><p>“${esc(q)}”</p><p class="quote-src">From the bank's offer page.${read}</p></div>`;
}
// One fee waiver row. The fields shown follow the type; "Counted as" lists
// the kinds WAIVER_TYPES knows for it.
export function waiverRowHTML(i, w){
  // A kind of waiver this version doesn't know (a newer app added it) is shown
  // by name and kept as it is.
  if(!WAIVER_TYPES[w.type]) return `<div class="wv-row" data-i="${i}" data-keep="1"><div class="row"><div class="row-item"><div class="label">Waived by</div><div>${esc(w.text || w.type)}</div></div></div></div>`;
  const t = w.type;
  const W = WAIVER_TYPES[t], kinds = Object.entries(W.kinds);
  const v = n => n == null ? '' : esc(String(n));
  const types = Object.entries(WAIVER_TYPES).map(([k, x]) => `<option value="${k}"${k === t ? ' selected' : ''}>${esc(x.label)}</option>`).join('');
  const kindSel = kinds.length > 1 ? `<div class="row-item"><div class="label">Counted as</div><select id="eo_wv_kind_${i}">${
    kinds.map(([k, l]) => `<option value="${k}"${(w.kind || kinds[0][0]) === k ? ' selected' : ''}>${esc(l)}</option>`).join('')}</select></div>` : '';
  const money = (label, val) => `<div class="row-item"><div class="label">${label}</div><div class="money-field"><span class="money-prefix">$</span><input type="text" inputmode="decimal" id="eo_wv_amt_${i}" value="${fmtMoneyInput(val)}" data-blur="reformatMoney"></div></div>`;
  const count = (label, val) => `<div class="row-item"><div class="label">${label}</div><input type="number" inputmode="numeric" min="0" id="eo_wv_count_${i}" value="${v(val)}"></div>`;
  const text = (label, val, ph) => `<div class="row-item"><div class="label">${label}</div><input type="text" id="eo_wv_text_${i}" value="${esc(val || '')}" placeholder="${ph}"></div>`;
  let fields = '';
  if(t === 'deposit') fields = `${money('Amount', w.amount)}${kindSel}${(w.kind === 'count') ? count('Deposits a month', w.count) : ''}`;
  else if(t === 'balance') fields = `${money('Amount', w.amount)}${kindSel}`;
  else if(t === 'purchases') fields = `${count('Purchases a month', w.count)}<div class="row-item"><div class="label">Each at least</div><div class="money-field"><span class="money-prefix">$</span><input type="text" inputmode="decimal" id="eo_wv_min_${i}" value="${fmtMoneyInput(w.minAmount)}" data-blur="reformatMoney"></div></div>`;
  else if(t === 'activity') fields = `${count('Number a month', w.count)}${text('What counts', w.text, 'e.g. bill pays')}`;
  else if(t === 'age') fields = `<div class="row-item"><div class="label">Age</div><input type="number" inputmode="numeric" min="0" id="eo_wv_age_${i}" value="${v(w.age)}"></div>${kindSel}`;
  else if(t === 'product' || t === 'other') fields = text('What it takes', w.text, t === 'product' ? 'e.g. a savings account' : 'e.g. a student');
  return `<div class="wv-row" data-i="${i}">
    <div class="row"><div class="row-item"><div class="label">Waived by</div><select id="eo_wv_type_${i}" data-change="waiverTypeChange" data-a1="${i}">${types}</select></div>
    <div class="row-item wv-remove"><button type="button" class="sec" data-action="removeWaiverRow" data-a1="${i}" aria-label="Remove this way">Remove</button></div></div>
    <div class="row wv-fields">${fields}</div>
  </div>`;
}
export function addWaiverRow(){
  const box = document.querySelector('.modal-ov:not([data-closing]) #eo_waivers');
  if(!box) return;
  const i = Math.max(-1, ...[...box.querySelectorAll('.wv-row')].map(r => +r.dataset.i)) + 1;
  box.insertAdjacentHTML('beforeend', waiverRowHTML(i, {type: 'balance'}));
  const sel = box.querySelector(`#eo_wv_type_${i}`);
  if(sel) sel.focus();
}
export function removeWaiverRow(i){
  const row = document.querySelector(`.modal-ov:not([data-closing]) .wv-row[data-i="${CSS.escape(String(i))}"]`);
  if(row) row.remove();
}
// The wait and what it's counted from only matter when the bonus can be had again.
export function editReopenRule(sel){
  const row = sel.closest('.reopen-card').querySelector('.reopen-wait');
  if(row) row.classList.toggle('off', sel.value !== 'wait');
}
export function waiverTypeChange(sel, i){
  const row = sel.closest('.wv-row');
  if(!row) return;
  row.removeAttribute('data-orig');
  const tmp = document.createElement('div');
  tmp.innerHTML = waiverRowHTML(i, {type: sel.value});
  row.replaceWith(tmp.firstElementChild);
  const again = document.getElementById('eo_wv_type_' + i);
  if(again) again.focus();
}
// Reads the waiver rows back. A row keeps any extra fields its waiver had
// (e.g. combined) while its type is unchanged; a row with nothing in it is dropped.
export function readWaiverRows(orig){
  const out = [];
  document.querySelectorAll('.modal-ov #eo_waivers .wv-row').forEach(row => {
    const i = row.dataset.i, g = id => document.getElementById(`eo_wv_${id}_${i}`);
    const t = (g('type') || {}).value;
    const o = row.dataset.orig != null ? orig[+row.dataset.orig] : null;
    if(row.dataset.keep && o) out.push(o);
    if(!WAIVER_TYPES[t]) return;
    const w = o && o.type === t ? {...o} : {type: t};
    const money = el => { const n = el ? parseMoney(el.value) : null; return n == null ? null : Math.max(0, n); };
    const whole = el => { const n = money(el); return n == null ? null : Math.round(n); };
    const set = (k, val) => { if(val == null || val === '') delete w[k]; else w[k] = val; };
    if(g('kind')) set('kind', g('kind').value);
    if(g('amt')) set('amount', money(g('amt')));
    if(g('count')) set('count', whole(g('count')));
    if(g('min')) set('minAmount', money(g('min')));
    if(g('age')) set('age', whole(g('age')));
    if(g('text')) set('text', g('text').value.trim());
    if(t === 'deposit' && w.kind !== 'count') delete w.count;
    const filled = {deposit: w.amount || w.count, balance: w.amount, purchases: w.count, activity: w.count, age: w.age,
      estatements: true, product: true, other: w.text}[t];
    if(filled) out.push(w);
  });
  return out;
}
// The minutes an offer takes, from its own time (o.time) or Settings.
export const TIME_LINES = [['open', 'Open the account'], ['transfer', 'Each transfer in or out'], ['upkeep', 'Keep the balance up'],
  ['purchase', 'Each debit purchase'], ['purchaseMin', 'Each purchase with a minimum'], ['close', 'Close the account']];
export function fmtMinutes(m){
  m = Math.round(m || 0);
  const h = Math.floor(m / 60), r = m % 60;
  return h ? `${h} hr${r ? ' ' + r + ' min' : ''}` : `${r} min`;
}
export function editTimeTotal(){
  const ov = document.querySelector('.modal-ov:not([data-closing])');
  const out = ov && ov.querySelector('#eo_time_total');
  if(!out) return;
  const o = offers.find(x => x.id === out.dataset.offer);
  if(!o) return;
  const time = {...(o.time || {})};
  TIME_LINES.forEach(([k]) => {
    const el = ov.querySelector('#eo_t_' + k);
    if(!el) return;
    const n = parseMoney(el.value);
    if(n == null) delete time[k]; else time[k] = Math.max(0, n);
  });
  const fm = ov.querySelector('#eo_feemin');
  const fee = fm ? {...(o.fee || {}), minutes: parseMoney(fm.value)} : o.fee;
  out.textContent = fmtMinutes(rankOffer({...o, time, fee}).minutes);
}
export async function editOffer(offerId, focus){
  const o = offers.find(x => x.id === offerId);
  if(!o) return;
  const opened = JSON.parse(JSON.stringify(o));   // as it was when the form opened
  const askLink = focus === 'link' && !bankPage(o);
  const fee = o.fee || {};
  const v = n => n == null ? '' : esc(String(n));
  const field = (path, label, input) => `<div class="row-item"><div class="label"><label for="${(/id="([^"]+)"/.exec(input) || [])[1]}">${label}</label>${quoteBtn(o, path)}</div>${input}</div>`;
  const mon = (id, path, label, val) => field(path, label, `<div class="money-field"><span class="money-prefix">$</span><input type="text" inputmode="decimal" id="${id}" value="${fmtMoneyInput(val)}" data-blur="reformatMoney"></div>`);
  const num = (id, path, label, val, unit) => field(path, label, `<div class="unit-field"><input type="number" inputmode="numeric" min="0" id="${id}" value="${v(val)}"><span class="unit">${unit}</span></div>`);
  const reviewed = [o.checked, o.source && o.source.read].filter(d => /^\d{4}-\d{2}-\d{2}$/.test(d || '')).sort().pop();
  const avoid = (fee.avoid || []).filter(w => w && w.type);
  const rows = avoid.map((w, i) => waiverRowHTML(i, w).replace('class="wv-row"', `class="wv-row" data-orig="${i}"`)).join('');
  const expect = fee.expectAvoid !== false;
  // What this offer takes in time. Waiver and purchase lines show only when
  // the offer has them.
  const S = rankSettings(), T = timeOverrides(o), r = rankOffer(o);
  const hasPurch = bonusPurchases(o).count > 0 || avoid.some(w => w.type === 'purchases' || w.type === 'activity');
  const hasBal = (o.minBalance || 0) > 0 || avoid.some(w => w.type === 'balance');
  const timeRow = ([k, label]) => {
    if((k === 'purchase' || k === 'purchaseMin') && !hasPurch) return '';
    if(k === 'upkeep' && !hasBal) return '';
    return `<div class="time-line"><label for="eo_t_${k}">${label}</label><div class="unit-field"><input type="number" inputmode="numeric" min="0" id="eo_t_${k}" value="${v(T[k])}" placeholder="${v(S.minutes[k])}" data-input="editTimeTotal"><span class="unit">min</span></div></div>`;
  };
  const result = await modal(`
    <h2>${esc(o.institution)}</h2><div class="edit-head">
    <p class="soft">${reviewed ? `Terms checked ${esc(fmtDate(reviewed))}` : 'Terms not checked yet'}. Saving counts as a check.</p></div>
    ${askLink ? `<p class="edit-banner">There's no link to this bank's terms yet. Add the bank's offer page below, or type the terms in yourself.</p>` : ''}
    <div class="edit-card">
      <div class="label">Bank's offer page${quoteBtn(o, 'source.bank')}</div>
      <input type="url" id="eo_bank" value="${esc(bankPage(o))}" placeholder="https://"${askLink ? ' autofocus' : ''}>
    </div>
    <div class="edit-card">
      <div class="edit-sub">Terms</div>
      <div class="row"><div class="row-item"><label class="label" for="eo_inst">Bank</label><input type="text" id="eo_inst" value="${esc(o.institution || '')}"></div></div>
      <div class="row">${mon('eo_bonus', 'bonus', 'Bonus', o.bonus)}${mon('eo_dd', 'directDepositTotal', 'Direct deposit required', o.directDepositTotal)}</div>
      <div class="row">${num('eo_nbdep', 'nbDeposits', 'Number of deposits', o.nbDeposits, 'deposits')}${num('eo_days', 'daysToCompleteReq', 'Days to meet the requirements', o.daysToCompleteReq, 'days')}</div>
      <div class="row">${mon('eo_minbal', 'minBalance', 'Minimum balance', o.minBalance)}${num('eo_minbaldays', 'minBalDays', 'Days to hold the balance', o.minBalDays, 'days')}</div>
      <div class="row">${num('eo_keepopen', 'keepOpenDays', 'Days to keep the account open', o.keepOpenDays, 'days')}</div>
      <label class="ended-row"><input type="checkbox" id="eo_ended"${o.ended === true ? ' checked' : ''}> The offer has ended (gone from the bank's page)</label>
      <label class="ended-row"><input type="checkbox" id="eo_noreturn"${o.noReturn === true ? ' checked' : ''}> Won't come back after it ends (the plan won't count on it)</label>
      <div class="row">${field('expires', 'Offer ends', `<input type="date" id="eo_expires" value="${esc(/^\d{4}-\d{2}-\d{2}$/.test(o.expires || '') ? o.expires : '')}">`)}
      ${field('states', 'Open in states', `<input type="text" id="eo_states" value="${esc((o.states || []).join(', '))}" placeholder="e.g. IN, OH (blank = anywhere)" autocapitalize="characters">`)}</div>
      <div class="label">Other requirements${quoteBtn(o, 'additionalRequirements')}</div>
      <textarea id="eo_req" rows="2">${esc(o.additionalRequirements || '')}</textarea>
    </div>
    <div class="edit-card reopen-card">
      <div class="edit-sub">Getting it again</div>
      <div class="row">${field('reopenRule', 'Can you get this bonus again?', `<select id="eo_rrule" data-change="editReopenRule">${[['', 'Not on file'], ['wait', 'Yes, after a wait'], ['once', 'No, only once']].map(([v2, l]) => `<option value="${v2}"${(reopenRule(o) || '') === v2 ? ' selected' : ''}>${l}</option>`).join('')}</select>`)}</div>
      <div class="row reopen-wait${reopenRule(o) === 'wait' ? '' : ' off'}">${num('eo_reopen', 'monthsTillReopen', 'Wait before you can get it again', o.monthsTillReopen, 'months')}
      ${field('reopenFrom', 'Counted from', `<select id="eo_rfrom">${Object.entries(REOPEN_FROM).map(([v2, l]) => `<option value="${v2}"${(o.reopenFrom || 'paid') === v2 ? ' selected' : ''}>${esc(l)}</option>`).join('')}</select>`)}</div>
      <p class="edit-hint">From the bank's eligibility terms, like "not for anyone who closed an account in the last 12 months". Each account you open keeps these, and its reopen date is worked out from them.</p>
    </div>
    <div class="edit-card fee-card">
      <div class="edit-sub">Fees</div>
      <div class="fee-group">
        <div class="row">${mon('eo_fee', 'fee.monthly', 'Monthly fee', fee.monthly)}</div>
        <p class="edit-hint">Leave it blank if you don't know it. Put 0 for no fee.</p>
        <div class="waive-box">
          <div class="label">How to get it waived${quoteBtn(o, 'fee.avoid')}</div>
          <div id="eo_waivers">${rows}</div>
          <button type="button" class="sec" data-action="addWaiverRow">Add another way</button>
        </div>
        <label class="switch-row"><span>I'll meet the waiver</span><input type="checkbox" role="switch" class="switch" id="eo_expect"${expect ? ' checked' : ''}></label>
        <div class="grace-row">${num('eo_grace', 'fee.graceMonths', 'Months before the fee starts', fee.graceMonths, 'months')}</div>
      </div>
      <div class="fee-group">
        <div class="row">${mon('eo_ecfee', 'fee.earlyCloseFee', 'Early closing fee', fee.earlyCloseFee)}${num('eo_ecdays', 'fee.earlyCloseDays', 'Charged if closed within', fee.earlyCloseDays, 'days')}</div>
      </div>
      <div class="label">Fee notes</div>
      <input type="text" id="eo_feenotes" value="${esc(o.avoidFees || '')}">
    </div>
    <div class="edit-card">
      <div class="edit-sub time-head"><span>Time it takes</span><span id="eo_time_total" data-offer="${esc(o.id)}">${esc(fmtMinutes(r.minutes))}</span></div>
      <p class="edit-hint">Blank uses your Settings. The total is for the best way to do this offer.</p>
      ${TIME_LINES.map(timeRow).join('')}
      ${avoid.length ? `<div class="time-line"><label for="eo_feemin">Meet the waiver, each month</label><div class="unit-field"><input type="number" inputmode="numeric" min="0" id="eo_feemin" value="${v(fee.minutes)}" placeholder="auto" data-input="editTimeTotal"><span class="unit">min</span></div></div>` : ''}
    </div>
    <div class="edit-card">
      <div class="edit-sub">Your notes</div>
      <textarea id="eo_notes" rows="3" aria-label="Your notes">${esc(o.myNotes || '')}</textarea>
    </div>
    <div class="m-foot"><button class="sec" data-mval="delete">Delete</button><button class="sec" data-mcancel>Cancel</button><button data-mval="save">Save</button></div>
  `);
  if(result === 'delete'){ deleteOffer(offerId); return; }
  if(result !== 'save') return;
  const gs = id => { const e = $('#' + id); return e ? (e.value || '').trim() : ''; };
  const gn = id => { const e = $('#' + id); if(!e) return null; const n = parseMoney(e.value); return n == null ? null : Math.max(0, n); };
  const int = id => { const n = gn(id); return n == null ? null : Math.round(n); };
  const live = offers.find(x => x.id === offerId);
  if(!live){ toast('That offer was removed, so the edit wasn\'t saved'); return; }
  // The form is read onto the offer as it was when it opened; only what changed
  // goes onto the offer as it is now (the weekly review may have updated it).
  const before = opened, cur = JSON.parse(JSON.stringify(opened));
  const inst = gs('eo_inst') || cur.institution;
  const waivers = readWaiverRows(avoid);
  const newFee = {...(cur.fee || {}), monthly: gn('eo_fee'), graceMonths: int('eo_grace') || 0, avoid: waivers,
    earlyCloseFee: gn('eo_ecfee'), earlyCloseDays: int('eo_ecdays'), minutes: $('#eo_feemin') ? gn('eo_feemin') : ((cur.fee || {}).minutes ?? null)};
  // The switch only sets fee.expectAvoid once it's been used or was already
  // set; until then the ranking picks paying or meeting the waiver itself.
  const sw = $('#eo_expect').checked;
  if(sw !== expect || typeof fee.expectAvoid === 'boolean') newFee.expectAvoid = sw;
  Object.assign(cur, {
    institution: inst,
    bonus: gn('eo_bonus') || 0,
    directDepositTotal: gn('eo_dd') || 0,
    nbDeposits: int('eo_nbdep'),
    daysToCompleteReq: int('eo_days'),
    minBalance: gn('eo_minbal'),
    minBalDays: int('eo_minbaldays'),
    keepOpenDays: int('eo_keepopen'),
    ...(() => {
      // Only a changed answer is saved, so an untouched card leaves the terms
      // (and the fields you typed) as they were.
      const rule = $('#eo_rrule').value;
      const out = {monthsTillReopen: rule === 'wait' ? int('eo_reopen') : null};
      if(rule !== (reopenRule(cur) || '')){ out.reopenRule = rule || undefined; out.churnable = rule === 'wait'; }
      const from = rule === 'wait' && $('#eo_rfrom').value !== 'paid' ? $('#eo_rfrom').value : undefined;
      if(from !== (cur.reopenFrom || undefined)) out.reopenFrom = from;
      return out;
    })(),
    additionalRequirements: gs('eo_req'),
    avoidFees: gs('eo_feenotes'),
    myNotes: gs('eo_notes'),
    states: parseStates(gs('eo_states')),
    fee: newFee,
  });
  const time = {...(cur.time || {})};
  TIME_LINES.forEach(([k]) => { if($('#eo_t_' + k)){ const n = int('eo_t_' + k); if(n == null) delete time[k]; else time[k] = n; } });
  if(Object.keys(time).length) cur.time = time; else delete cur.time;
  cur.requiresMultipleDeposits = (cur.nbDeposits || 0) > 1;
  // Confirm is a review of the terms (Isaiah, Dec 5): it replaces Mark verified.
  const wasFlagged = !!cur.needsVerification;
  delete cur.needsVerification;
  cur.checked = todayISO();
  const ends = gs('eo_expires');
  if(/^\d{4}-\d{2}-\d{2}$/.test(ends)) cur.expires = ends; else if(!ends) delete cur.expires;
  const endedBox = $('#eo_ended');
  if(endedBox){ if(endedBox.checked) cur.ended = true; else delete cur.ended; }
  const noBack = $('#eo_noreturn');
  if(noBack){ if(noBack.checked) cur.noReturn = true; else delete cur.noReturn; }
  const bank = gs('eo_bank');
  if(bank && !/^https:\/\/[^\s"'<>]+$/.test(bank)){ toast('The bank page must start with https://'); }
  else if(bank !== bankPage(cur)){
    cur.source = {...(cur.source || {})};
    if(bank) cur.source.bank = bank; else delete cur.source.bank;
    if(!Object.keys(cur.source).length) delete cur.source;
  }
  // What you typed wins over the weekly review (Isaiah, Dec 5).
  const typed = new Set([...(cur.typedFields || []), ...typedChanges(before, cur)]);
  if(typed.size) cur.typedFields = [...typed].sort();
  adopt('db/offers.json', offers.map(x => x === live ? mergeThreeWay(opened, cur, live).value : x));
  background(saveOffers('Edit offer: ' + inst));
  rerenderCurrent();
  toast(inst + (wasFlagged ? ' checked and saved' : ' saved'));
}

// Kept on file as deleted, so the weekly deal check can tell it from a new
// post (Isaiah, Dec 5).
export function deleteOffer(offerId){
  const offer = offers.find(o => o.id === offerId);
  if(!offer) return;
  const go = afterIgnore(offerId, view && view.kind === 'offer' ? view.person : null);
  undoable(['db/offers.json'], 'Delete offer: ' + offer.institution, offer.institution + ' deleted for everyone', () => { offer.status = 'deleted'; offer.deleted = todayISO(); });
  go();
}
