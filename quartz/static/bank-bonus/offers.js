// Bank Bonus Tracker: offers.js, one part of the app (app.js starts it).
import { esc } from '/static/shared/text.js';
import { accounts, offers } from './store.js';
import { $, confirmModal, el, fmtDate, fmtMoneyInput, modal, money, parseMoney, personChip, reformatMoney, toast, todayISO, uid } from './ui.js';
import { adopt, background, mergeThreeWay, saveBatch } from './sync.js';
import { afterAccountsSaved, saveOffers, show } from './load.js';
import { REOPEN_FROM, WAIVER_TYPES, bonusPurchases, checkedLine, dollars, eligibility, eligibilityLine, endsLine, floatInUse, ignoreOffer, ignoreState, inPlanByHand, isBusinessOffer, offerPeople, parseStates, personGroup, planSummaryHTML, rankOffer, rankSettings, reopenRule, showFloat, timeOverrides, unignoreOffer } from './rules.js';
import { showHowItWorks } from './hood.js';
import { render_today } from './today.js';
import { render_planned } from './accounts.js';

export function render_offers(){
  const section = $('#section-offers');
  const backlog = offers.filter(o => o.status === 'backlog');

  // Cards (not a table) so there's no horizontal scroll on phones and the
  // action buttons get full, non-overlapping tap targets.
  let html = `<div class="filter-bar"><button data-action="addOffer">+ Add Offer</button></div>`;

  if(backlog.length === 0) {
    html += `<div class="empty">No offers in your backlog yet.
      <div class="empty-cta"><button data-action="addOffer">+ Add Offer</button></div></div>`;
    section.innerHTML = html;
    return;
  }
  const S = rankSettings();
  const free = S.floatLimit - floatInUse();
  const GROUP_LABEL = ['', 'Terms missing', 'Waiting to reopen', 'Already have one', 'Had one, no reopen date', 'Not in your state', 'Offer ended', 'Once only, already had it'];
  // One card for each person who could open it (Isaiah, Dec 5): Centra shows
  // twice for Me and Grace, and each can be opened or ignored on its own.
  const rows = [], ignored = [];
  backlog.forEach(o => {
    const r = rankOffer(o);
    const people = offerPeople(o);
    (people.length ? people : [null]).forEach(p => {
      const ig = ignoreState(o, p);
      if(ig && ig.active) ignored.push({o, p, ig});
      else rows.push({o, r, p, ig, g: personGroup(o, r, p)});
    });
  });
  rows.sort((x, y) => x.g - y.g || y.r.perHour - x.r.perHour);
  html += planSummaryHTML();
  html += `<div class="rank-summary">Ranked by after-tax dollars per hour of your time. <button class="rank-how-btn" data-action="showFloat">Float in use: ${dollars(S.floatLimit - free)} of ${dollars(S.floatLimit)}</button>. <button class="rank-how-btn" data-action="showHowItWorks">How it works</button></div>`;
  let n = 0;
  rows.forEach(({o, r, p, ig, g}) => {
    const fits = r.float <= free;
    const rankTag = g === 0 ? `<span class="rank-no">#${++n}</span>` : `<span class="pill rank-group">${GROUP_LABEL[g]}</span>`;
    const uses = [
      `Paycheck ${r.paycheck ? dollars(r.paycheck) : 'none'}`,
      `Float ${r.float ? dollars(r.float) + (r.lost >= 0.5 ? ` (${dollars(r.lost)} lost interest)` : '') : 'none'}`,
      `${Math.round(r.minutes)} min`,
    ].join(' · ');
    const how = [r.feeHow, r.mode === 'sweep' ? 'sweep deposits out' : '', r.transferIn ? `move in ${dollars(r.transferIn)}` : ''].filter(Boolean).join(' · ');
    const canOpen = g === 0 || g === 1;
    const page = bankPage(o);
    html += `<div class="card clickable offer-card${g ? ' rank-dim' : ''}" data-action="editOffer" data-a1="${esc(o.id)}" data-person="${esc(p || '')}">
      <div class="card-header"><span class="card-title">${esc(o.institution)}${p ? ' ' + personChip(p) : ''}</span>${o.needsVerification ? `<span class="pill pill-verify" data-verify-pill="${esc(o.id)}">Verify terms</span>` : ''}</div>
      <div class="row">
        <div class="row-item"><div class="label">Bonus</div><div class="value money">${money(o.bonus)}</div></div>
        <div class="row-item"><div class="label">DD required</div><div class="value money">${money(o.directDepositTotal)}</div></div>
      </div>
      <div class="rank-line">${rankTag} <span class="rank-rate">${r.missingTerms ? '—' : dollars(r.perHour) + '/hr'}</span></div>
      <div class="rank-uses">${esc(uses)}</div>
      <div class="rank-how">${esc(how)}</div>
      ${endsLine(o)}
      ${checkedLine(o)}
      ${(o.states || []).length ? `<div class="rank-how">${esc(o.states.length > 6 ? o.states.length + ' states' : o.states.join(', ') + ' only')}</div>` : ''}
      ${g === 0 && !fits ? `<div class="rank-warn">Float full: needs ${dollars(r.float)}, ${dollars(Math.max(0, free))} free</div>` : ''}
      ${ig && ig.changed ? `<div class="rank-warn">Back from Ignored: the terms changed since ${esc(fmtDate(ig.on))}</div>` : ''}
      ${page ? '' : `<div class="offer-nolink">No link to the bank's terms yet</div>`}
      ${isBusinessOffer(o) ? `<div class="rank-how biz-plan">${inPlanByHand(o) ? 'In the plan: you added it' : 'Business offer: not in the plan unless you add it'}</div>` : ''}
      ${eligibilityLine(o, p)}
      ${o.notes ? `<div class="offer-notes">${esc(o.notes)}</div>` : ''}
      <div class="action-bar offer-actions">
        ${canOpen ? `<button data-stop="1" data-action="openOffer" data-a1="${esc(o.id)}" data-a2="${esc(p || '')}">Open</button>` : ''}
        ${isBusinessOffer(o) ? `<button class="sec" data-stop="1" data-action="togglePlanInclude" data-a1="${esc(o.id)}">${inPlanByHand(o) ? 'Take out of plan' : 'Add to plan'}</button>` : ''}
        <button class="sec" data-stop="1" data-action="ignoreOffer" data-a1="${esc(o.id)}" data-a2="${esc(p || '')}">Ignore</button>
        ${page ? `<a class="btn sec" data-stop="1" href="${esc(page)}" target="_blank" rel="noopener noreferrer">Terms</a>`
          : `<button class="sec" data-stop="1" data-action="addOfferLink" data-a1="${esc(o.id)}">Terms</button>`}
      </div>
    </div>`;
  });
  if(ignored.length){
    ignored.sort((x, y) => (x.o.institution || '').localeCompare(y.o.institution || ''));
    html += `<div class="offers-sec">Ignored</div>`;
    ignored.forEach(({o, p, ig}) => {
      html += `<div class="card offer-ignored">
        <div class="card-header"><span class="card-title">${esc(o.institution)}${p ? ' ' + personChip(p) : ''}</span><span class="rank-how">${money(o.bonus)}</span></div>
        <div class="rank-how">Ignored ${esc(fmtDate(ig.on))}. It comes back here if its terms change.</div>
        <div class="action-bar offer-actions">
          <button class="sec" data-action="unignoreOffer" data-a1="${esc(o.id)}" data-a2="${esc(p || '')}">Bring back</button>
        </div>
      </div>`;
    });
  }
  section.innerHTML = html;
}

export async function addOffer(){
  const result = await modal(`
    <p><strong>Add a new offer to backlog</strong></p>
    <input type="text" id="off_inst" placeholder="Institution name" autofocus>
    <div class="row">
      <div class="row-item"><div class="label">Bonus</div><div class="money-field"><span class="money-prefix">$</span><input type="text" inputmode="decimal" id="off_bonus" placeholder="0" data-blur="reformatMoney"></div></div>
      <div class="row-item"><div class="label">DD required</div><div class="money-field"><span class="money-prefix">$</span><input type="text" inputmode="decimal" id="off_dd" placeholder="0" data-blur="reformatMoney"></div></div>
    </div>
    <div class="row" style="justify-content:flex-end">
      <button class="sec" data-mcancel>Cancel</button>
      <button data-mval="save">Add</button>
    </div>
  `);

  if(result === 'save') {
    const inst = $('#off_inst').value.trim();
    const bonus = parseMoney($('#off_bonus').value) || 0;
    const dd = parseMoney($('#off_dd').value) || 0;

    if(!inst) { toast('Institution name required'); return; }

    offers.push({
      id: uid('o'),
      institution: inst,
      person: null,
      bonus,
      referralValue: null,
      directDepositTotal: dd,
      requiresMultipleDeposits: false,
      nbDeposits: null,
      minBalance: null,
      minBalDays: null,
      additionalRequirements: '',
      daysToCompleteReq: 90,
      bonusTiming: '',
      avoidFees: '',
      churnable: false,
      monthsTillReopen: null,
      notes: '',
      status: 'backlog'
    });

    render_offers();
    toast(inst + ' added to backlog');
    background(saveOffers('Add offer: ' + inst));
  }
}

export async function promoteOffer(offerId, toStatus, who, extra, toastText, mutate){
  const offer = offers.find(o => o.id === offerId);
  if(!offer) return;

  // Ask which person
  // esc() on both: the attribute (which a hostile name would otherwise close)
  // and the label (which would otherwise inject markup). The rewrite above took
  // names out of executable positions; this keeps them out of markup too.
  const personList = offerPeople(offer)
    .map(p => { const e = eligibility(offer, p);
      return `<button ${e.state === 'ok' ? '' : 'class="sec" '}data-mval="${esc(p)}">${esc(p)}${e.state === 'ok' ? '' : ` <span style="font-size:11px">(${esc(e.label)})</span>`}</button>`; })
    .join('');
  const result = who || await modal(`
    <p><strong>Who is opening ${esc(offer.institution)}?</strong></p>
    ${offer.needsVerification ? '<p class="offer-notes">These terms haven\'t been verified. Check the bank\'s current offer first.</p>' : ''}
    <div class="row">${personList}</div>
  `);

  if(!result) return;

  const person = result;
  const acc = {
    id: uid('a'),
    offerId: offerId,
    institution: offer.institution,
    person: person,
    status: toStatus,
    bonus: offer.bonus,
    referralValue: offer.referralValue,
    directDepositTotal: offer.directDepositTotal,
    requiresMultipleDeposits: offer.requiresMultipleDeposits,
    nbDeposits: offer.nbDeposits,
    minBalance: offer.minBalance,
    minBalDays: offer.minBalDays,
    additionalRequirements: offer.additionalRequirements,
    daysToCompleteReq: offer.daysToCompleteReq,
    bonusTiming: offer.bonusTiming,
    avoidFees: offer.avoidFees,
    fee: offer.fee ? JSON.parse(JSON.stringify(offer.fee)) : undefined,
    time: offer.time ? {...offer.time} : undefined,
    keepOpenDays: offer.keepOpenDays ?? null,
    churnable: offer.churnable,
    monthsTillReopen: offer.monthsTillReopen,
    ...(offer.reopenRule ? {reopenRule: offer.reopenRule} : {}),
    ...(offer.reopenFrom ? {reopenFrom: offer.reopenFrom} : {}),
    notes: offer.notes,
    source: offer.source ? JSON.parse(JSON.stringify(offer.source)) : undefined,
    dates: {
      plannedOpen: null,
      opened: toStatus === 'open' ? todayISO() : null,
      firstDD: null,
      bonusPaidOut: null,
      closed: null,
      reopenAfter: null
    },
    tasks: {
      estatements: false,
      alerts: false,
      ddSetup: false,
      documented: false,
      reminders: false,
      referrals: false
    },
    reminders: [],
    ddPlan: []
  };

  if(extra){
    const {dates, ...rest} = extra;
    Object.keys(rest).forEach(k => { if(rest[k] !== undefined) acc[k] = rest[k]; });
    if(dates) Object.assign(acc.dates, dates);
  }
  if(mutate) mutate(acc);
  accounts.push(acc);
  // The offer stays for anyone else who could still open it (Isaiah, Dec 5:
  // one person's deal doesn't take the offer from the other).
  const others = offerPeople(offer).filter(q => q !== person);
  if(others.every(q => eligibility(offer, q).state === 'has')) offer.status = 'archived';

  background(saveBatch(['db/accounts.json', 'db/offers.json'], 'Promote offer: ' + offer.institution).then(afterAccountsSaved));
  render_offers();
  render_planned();
  render_today();
  if(toastText !== null) toast(toastText || (toStatus === 'open' ? `${offer.institution} opened for ${person}` : `${offer.institution} added to Planned for ${person}`));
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
  'minBalDays', 'keepOpenDays', 'monthsTillReopen', 'reopenRule', 'reopenFrom', 'expires', 'states', 'additionalRequirements', 'source.bank',
  'fee.monthly', 'fee.avoid', 'fee.expectAvoid', 'fee.graceMonths', 'fee.earlyCloseFee', 'fee.earlyCloseDays',
  'fee.minutes', 'avoidFees', 'time.open', 'time.transfer', 'time.upkeep', 'time.purchase', 'time.purchaseMin',
  'time.close', 'notes'];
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
  return `<button type="button" class="info-btn" popovertarget="${id}" aria-label="Where this came from" title="Where this came from">i</button>`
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
    ${fields ? `<div class="row">${fields}</div>` : ''}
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
  if(row) row.hidden = sel.value !== 'wait';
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
  const field = (path, label, input) => `<div class="row-item"><div class="label">${label}${quoteBtn(o, path)}</div>${input}</div>`;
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
    <div class="edit-head"><p><strong>Edit ${esc(o.institution)}</strong></p>
    <p class="edit-reviewed">${reviewed ? `Reviewed ${esc(fmtDate(reviewed))}` : 'Not reviewed yet'}</p></div>
    ${askLink ? `<p class="edit-banner">There's no link to this bank's terms yet. Add the bank's offer page below, or type the terms in yourself.</p>` : ''}
    <div class="edit-card">
      <div class="label">Bank's offer page${quoteBtn(o, 'source.bank')}</div>
      <input type="url" id="eo_bank" value="${esc(bankPage(o))}" placeholder="https://" style="width:100%"${askLink ? ' autofocus' : ''}>
    </div>
    <div class="edit-card">
      <div class="edit-sub">Terms</div>
      <div class="label">Bank</div>
      <input type="text" id="eo_inst" value="${esc(o.institution || '')}" style="width:100%;margin-bottom:12px">
      <div class="row">${mon('eo_bonus', 'bonus', 'Bonus', o.bonus)}${mon('eo_dd', 'directDepositTotal', 'Direct deposit required', o.directDepositTotal)}</div>
      <div class="row">${num('eo_nbdep', 'nbDeposits', 'Number of deposits', o.nbDeposits, 'deposits')}${num('eo_days', 'daysToCompleteReq', 'Days to meet the requirements', o.daysToCompleteReq, 'days')}</div>
      <div class="row">${mon('eo_minbal', 'minBalance', 'Minimum balance', o.minBalance)}${num('eo_minbaldays', 'minBalDays', 'Days to hold the balance', o.minBalDays, 'days')}</div>
      <div class="row">${num('eo_keepopen', 'keepOpenDays', 'Days to keep the account open', o.keepOpenDays, 'days')}</div>
      <label class="ended-row"><input type="checkbox" id="eo_ended"${o.ended === true ? ' checked' : ''}> The offer has ended (gone from the bank's page)</label>
      <label class="ended-row"><input type="checkbox" id="eo_noreturn"${o.noReturn === true ? ' checked' : ''}> Won't come back after it ends (the plan won't count on it)</label>
      <div class="row">${field('expires', 'Offer ends', `<input type="date" id="eo_expires" value="${esc(/^\d{4}-\d{2}-\d{2}$/.test(o.expires || '') ? o.expires : '')}" style="width:100%">`)}
      ${field('states', 'Open in states', `<input type="text" id="eo_states" value="${esc((o.states || []).join(', '))}" placeholder="e.g. IN, OH (blank = anywhere)" autocapitalize="characters" style="width:100%">`)}</div>
      <div class="label">Other requirements${quoteBtn(o, 'additionalRequirements')}</div>
      <textarea id="eo_req" rows="2" style="width:100%">${esc(o.additionalRequirements || '')}</textarea>
    </div>
    <div class="edit-card reopen-card">
      <div class="edit-sub">Getting it again</div>
      <div class="row">${field('reopenRule', 'Can you get this bonus again?', `<select id="eo_rrule" data-change="editReopenRule" style="width:100%">${[['', 'Not on file'], ['wait', 'Yes, after a wait'], ['once', 'No, only once']].map(([v2, l]) => `<option value="${v2}"${(reopenRule(o) || '') === v2 ? ' selected' : ''}>${l}</option>`).join('')}</select>`)}</div>
      <div class="row reopen-wait"${reopenRule(o) === 'wait' ? '' : ' hidden'}>${num('eo_reopen', 'monthsTillReopen', 'Wait before you can get it again', o.monthsTillReopen, 'months')}
      ${field('reopenFrom', 'Counted from', `<select id="eo_rfrom" style="width:100%">${Object.entries(REOPEN_FROM).map(([v2, l]) => `<option value="${v2}"${(o.reopenFrom || 'paid') === v2 ? ' selected' : ''}>${esc(l)}</option>`).join('')}</select>`)}</div>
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
      <input type="text" id="eo_feenotes" value="${esc(o.avoidFees || '')}" style="width:100%">
    </div>
    <div class="edit-card">
      <div class="edit-sub time-head"><span>Time it takes</span><span id="eo_time_total" data-offer="${esc(o.id)}">${esc(fmtMinutes(r.minutes))}</span></div>
      <p class="edit-hint">Blank uses your Settings. The total is for the best way to do this offer.</p>
      ${TIME_LINES.map(timeRow).join('')}
      ${avoid.length ? `<div class="time-line"><label for="eo_feemin">Meet the waiver, each month</label><div class="unit-field"><input type="number" inputmode="numeric" min="0" id="eo_feemin" value="${v(fee.minutes)}" placeholder="auto" data-input="editTimeTotal"><span class="unit">min</span></div></div>` : ''}
    </div>
    <div class="edit-card">
      <div class="edit-sub">Notes</div>
      <textarea id="eo_notes" rows="3" style="width:100%" aria-label="Notes">${esc(o.notes || '')}</textarea>
    </div>
    <div class="row edit-btns">
      <button class="danger" data-mval="delete">Delete</button>
      <span class="edit-gap"></span>
      <button class="sec" data-mcancel>Cancel</button>
      <button data-mval="save">Confirm</button>
    </div>
  `);
  if(result === 'delete'){ await deleteOffer(offerId); return; }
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
    notes: gs('eo_notes'),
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
  render_offers();
  // Its rank may have changed: bring the edited card back into view.
  const btn = document.querySelector(`#section-offers [data-action="editOffer"][data-a1="${CSS.escape(offerId)}"]`);
  if(btn) btn.closest('.card').scrollIntoView({block: 'nearest'});
  toast(inst + (wasFlagged ? ' marked verified' : ' saved'));
}

export async function deleteOffer(offerId){
  const offer = offers.find(o => o.id === offerId);
  if(!offer) return;
  if(!await confirmModal(`Delete "${offer.institution}" for everyone? It won't come back from the weekly deal check unless its terms change.`, 'Delete', true)) return;
  // Kept on file as deleted, so the weekly deal check can tell it from a new
  // post (Isaiah, Dec 5).
  offer.status = 'deleted';
  offer.deleted = todayISO();
  render_offers();
  toast('Offer deleted');
  background(saveOffers('Delete offer: ' + offer.institution));
}
