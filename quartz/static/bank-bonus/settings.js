// Bank Bonus Tracker: settings.js, one part of the app (app.js starts it).
import { esc } from '/static/shared/text.js';
import { API, LS, STORE, accounts, config, offers } from './store.js';
import { $, barHTML, confirmModal, count, currentTab, fmtDate, fmtMoneyInput, foldHTML, itemHTML, modal, money, parseMoney, personClass, personHue, shiftISO, still, toast, todayISO, who } from './ui.js';
import { adopt, background, connectGitHub, dataBranch, ghFile, ghHeaders, ghJson, replaceToken, rerenderCurrent, saveBatch, syncNow, undoable } from './sync.js';
import { DATA_VERSION, dataNotices, dataProblems, init, loadError, migrateData, show } from './load.js';
import { US_STATES, dollars, planSettings, rankOffer, rankSettings } from './rules.js';
import { earnedOn, nudgeOnOpen } from './today.js';
import { pcAmounts } from './paycheck.js';

// The Settings footer shows which build is live, so you can tell a phone isn't
// serving a cached old copy. The deploy stamps the date and commit in place of
// 'dev' (.github/workflows/deploy.yml, "Stamp the bank bonus build").
export const BUILD = 'dev';

// ---- Reports ----
let reportPerson = 'all';
export function setReportPerson(p){ reportPerson = p; render_reports(); }

export function render_reports(){
  const today = todayISO(), gross = a => (a.bonus || 0) + (a.referralValue || 0);
  const sum = arr => arr.reduce((s, a) => s + gross(a), 0), after = v => v * (1 - (config.taxRate || 0));
  // A bonus is earned once it's paid out, even if the account is still open
  // (kept for its minimum period). Closed accounts count as earned as before.
  // A payout date in the future is an expectation, not money received.
  const paidOn = a => { const d = (a.dates || {}).bonusPaidOut; return d && d <= today ? d : null; };
  const isEarned = a => earnedOn(a, today) !== null;   // the same rule as Today's total
  const people = [...new Set([...(config.people || []), ...accounts.map(a => a.person)])].filter(p => p && accounts.some(a => a.person === p));
  if(reportPerson !== 'all' && !people.includes(reportPerson)) reportPerson = 'all';
  const mine = accounts.filter(a => reportPerson === 'all' || a.person === reportPerson);
  const earned = mine.filter(isEarned), waiting = mine.filter(a => a.status === 'open' && !paidOn(a)), planned = mine.filter(a => a.status === 'planned');

  // By year and person: the year the bonus was paid, or the year the account
  // closed when the payout was never dated.
  const yearOf = a => (earnedOn(a, today) || '').slice(0, 4);
  const all = accounts.filter(isEarned), cols = people.length > 1 ? people : [];
  const years = [...new Set(all.filter(a => gross(a)).map(yearOf))].sort().reverse();
  // Each year's line is its bar: split by person, and as long as the year was
  // good next to the best one. The last row splits everything.
  const yearSum = y => sum(all.filter(a => yearOf(a) === y)), best = Math.max(0, ...years.map(yearSum));
  const yearBar = (list, of) => `<td class="year-bar" aria-hidden="true">${barHTML([...(cols.length ? cols : people).map(p => ({n: sum(list.filter(a => a.person === p)), on: true, hue: personHue(p)})), {n: of - sum(list)}])}</td>`;
  const cells = list => cols.map(p => `<td role="cell">${money(sum(list.filter(a => a.person === p))) || '$0'}</td>`).join('') + `<td role="cell">${money(sum(list))}</td>`;
  const table = years.length ? `<table class="years" role="table" style="--cols:${cols.length + 1}"><thead role="rowgroup"><tr role="row"><th></th>${cols.map(p => `<th role="columnheader">${who(p)}</th>`).join('')}<th role="columnheader">Total</th></tr></thead><tbody role="rowgroup">
      ${years.map(y => `<tr role="row"><td role="rowheader">${y || 'No date'}</td>${cells(all.filter(a => yearOf(a) === y))}${yearBar(all.filter(a => yearOf(a) === y), best)}</tr>`).join('')}
      ${years.length > 1 ? `<tr class="sum" role="row"><td role="rowheader">All</td>${cells(all)}${yearBar(all, sum(all))}</tr>` : ''}</tbody></table>` : '<p class="empty">No bonus paid yet.</p>';

  // What your time earned, timed the same way as the offer ranking. An open
  // account hasn't been closed yet, so its closing time isn't counted.
  const closeMin = rankSettings().minutes.close || 0;
  const worked = [...earned, ...waiting].filter(gross);
  const hours = worked.reduce((s, a) => { const m = rankOffer(a).minutes || 0; return s + (a.status === 'closed' ? m : Math.max(0, m - closeMin)); }, 0) / 60;
  const made = after(sum(worked));

  const apy = a => a.minBalance > 0 && a.minBalDays > 0 && a.bonus ? `${(after(a.bonus) / a.minBalance * 365 / a.minBalDays * 100).toFixed(1)}% a year on the ${dollars(a.minBalance)} it held` : null;
  const rows = earned.filter(gross).sort((x, y) => (paidOn(y) || y.dates.closed || '').localeCompare(paidOn(x) || x.dates.closed || '')).map(a => itemHTML({key: 'rep:' + a.id, action: 'editAccount', a1: a.id, title: a.institution, person: a.person,
    subs: [paidOn(a) ? `Paid ${fmtDate(paidOn(a))}` : a.dates.closed ? `Closed ${fmtDate(a.dates.closed)}, no payout date on file` : 'No payout date on file', a.referralValue ? `Includes ${money(a.referralValue)} for a referral` : null, apy(a)], amount: money(gross(a))}));

  // Earned is filled, on the way is the lighter shade, planned is still pale.
  const pc = personClass(reportPerson) || 'act', HUE = pc === 'act' ? ['var(--act)', 'var(--act-b)', 'var(--track)'] : [`var(--${pc})`, `var(--${pc}b)`, 'var(--track)'];
  const totals = [earned, waiting, planned].map((l, i) => ({n: sum(l), on: true, hue: HUE[i]}));
  const stat = (label, v, n, i) => `<div><span class="soft sm"><i class="dot" style="background:${HUE[i]}"></i>${label}</span><span class="amt">${esc(dollars(v))}</span><span class="soft sm">${count(n, 'account')}</span></div>`;
  $('#section-reports').innerHTML = `<div class="top"><h1>Reports</h1><span class="meta">Before tax</span></div>
    <div class="set-group">${table}</div>
    ${people.length > 1 ? `<div class="chips rep-chips">${['all', ...people].map(p => `<button class="chip${reportPerson === p ? ' active' : ''}" aria-pressed="${reportPerson === p}" data-action="setReportPerson" data-a1="${esc(p)}"${p === 'all' ? '' : ` style="--c:${personHue(p)}"`}>${still(p === 'all' ? 'Everyone' : p)}</button>`).join('')}</div>` : ''}
    ${totals.some(x => x.n) ? barHTML(totals, {cls: 'totals'}) : ''}
    <div class="big3">${stat('Earned', sum(earned), earned.filter(gross).length, 0)}${stat('On the way', sum(waiting), waiting.filter(gross).length, 1)}${stat('Planned', sum(planned), planned.filter(gross).length, 2)}</div>
    <dl class="facts"><dt>After tax</dt><dd>${esc(dollars(made))}, earned and on the way, at ${+((config.taxRate || 0) * 100).toFixed(2)}% tax</dd>
      <dt>Your time</dt><dd>About ${count(Math.round(hours), 'hour')}${hours >= 1 ? `, so ${esc(dollars(made / hours))} an hour after tax` : ''}</dd></dl>
    ${rows.length ? foldHTML('repall', 'Every bonus', rows.length, rows.join('')) : ''}`;
}

// ---- Settings ----
// Each setting saves when you change it. One table: what it is called in the
// saved data, how to read what was typed, and what it says once it's saved.
const num = (v, min = 0) => { const n = parseFloat(v); return isNaN(n) || n < min ? null : n; };
const plan = () => (config.plan = {...planSettings()});
const rank = () => (config.ranking = {...(config.ranking || {}), minutes: {...((config.ranking || {}).minutes || {})}});
const minutes = k => ({read: num, set: v => { rank().minutes[k] = v; }});
const SETTINGS = {
  interval: {read: v => num(v, 1), set: v => { config.paycheck.intervalDays = Math.round(v); }},
  firstdate: {read: v => /^\d{4}-\d{2}-\d{2}$/.test(v) ? v : null, set: v => { config.paycheck.firstDate = v; }},
  ddclear: {read: num, set: v => { config.paycheck.ddClearDays = Math.round(v); }},
  state: {read: v => v, set: v => { config.state = US_STATES.includes(v) ? v : null; }},
  float: {read: parseMoney, set: v => { rank().floatLimit = Math.max(0, v); }},
  rate: {read: num, set: v => { rank().savingsRate = v / 100; }},
  post: {read: num, set: v => { rank().bonusPostDays = Math.round(v); }},
  tax: {read: num, set: v => { config.taxRate = Math.min(v, 100) / 100; }},
  early: {read: (v, el) => el.checked, set: v => { rank().moveOutEarly = v; }},
  open: minutes('open'), close: minutes('close'), transfer: minutes('transfer'), upkeep: minutes('upkeep'), purchase: minutes('purchase'), purchaseMin: minutes('purchaseMin'),
  aim: {read: v => v, set: v => { plan().optimize = v === 'long' ? 'long' : 'now'; }},
  months: {read: v => num(v, 1), set: v => { const p = plan(); p.months = Math.round(v); p.horizonDays = Math.max(14, Math.round(p.months * 30.4)); }},
  most: {read: v => v.trim() === '' ? 0 : num(v), set: v => { config.paycheck.mostPct = v > 0 && v < 100 ? Math.round(v) : 0; }},
  per: {read: v => v.trim() === '' ? 0 : num(v), set: v => { plan().perPeriod = Math.round(v); }},
  reopen: {read: num, set: v => { plan().minReopenMonths = Math.round(v); }},
  back: {read: (v, el) => el.checked, set: v => { plan().assumeReturn = v; }},
};
export function setSetting(el, key){
  const S = SETTINGS[key];
  if(!S) return;
  if(!config.paycheck) config.paycheck = {};
  pcAmounts();   // the dated list is where paycheck amounts live; make sure it's there
  const v = S.read(el.value, el);
  if(v == null){ toast('That needs a number'); render_settings(); return; }
  undoable(['db/config.json'], 'Change settings', 'Saved', () => S.set(v), null, 4000);
}

export function render_settings(){
  const synced = STORE.mode === 'github', RS = rankSettings(), RM = RS.minutes, PS = planSettings(), pc = config.paycheck || {};
  const field = (key, label, value, unit, step) => `<div class="field"><label for="set_${key}">${label}</label><div class="unit-field"><input type="number" inputmode="${step ? 'decimal' : 'numeric'}" step="${step || 1}" min="0" id="set_${key}" value="${esc(String(value))}" data-change="setSetting" data-a1="${key}"><span class="unit">${unit}</span></div></div>`;
  const pick = (key, label, options, now) => `<div class="field"><label for="set_${key}">${label}</label><select id="set_${key}" data-change="setSetting" data-a1="${key}">${options.map(([v, l]) => `<option value="${esc(v)}"${v === now ? ' selected' : ''}>${esc(l)}</option>`).join('')}</select></div>`;
  const flip = (key, label, help, on) => `<label class="field set-switch" for="set_${key}"><span>${label}<span class="soft sm">${help}</span></span><input type="checkbox" role="switch" class="switch" id="set_${key}"${on ? ' checked' : ''} data-change="setSetting" data-a1="${key}"></label>`;
  const group = (id, title, help, body) => `<section class="set-group" id="set-${id}"><h2>${title}</h2>${help ? `<p class="help">${help}</p>` : ''}${body}</section>`;
  const amts = pcAmounts();

  $('#section-settings').innerHTML = `<div class="top"><h1>Settings</h1></div>
    ${loadError ? `<p class="d-note bad set-error">${esc(loadError)}</p>` : ''}
    ${group('pay', 'Your paycheck', pc.example ? 'This is an example. Put in your own take-home pay and a day you get paid.' : 'Take-home pay. Add a line when it changes; each payday uses the latest one.',
      `${amts.map((e, i) => `<div class="field"><span>${pc.example ? 'Example' : `From ${esc(fmtDate(e.from))}`}</span><span class="set-amt"><span class="amt">${esc(money(e.amount))}</span><button class="x-btn" data-action="removePaycheckAmount" data-a1="${i}" aria-label="Remove ${esc(money(e.amount))} from ${esc(fmtDate(e.from))}"${amts.length > 1 ? '' : ' disabled'}${pc.example ? ' style="visibility:hidden"' : ''}>×</button></span></div>`).join('')}
      <div class="set-add two"><input type="date" id="pa_from" aria-label="Starting" value="${esc(todayISO())}"><div class="money-field"><span class="money-prefix">$</span><input type="text" inputmode="decimal" id="pa_amount" placeholder="New amount" aria-label="New amount" data-blur="reformatMoney" data-enter="addPaycheckAmount"></div><button class="sec" data-action="addPaycheckAmount">Add</button></div>
      ${field('interval', 'Paid every', pc.intervalDays || 14, 'days')}
      <div class="field"><label for="set_firstdate">A payday, any one</label><input type="date" id="set_firstdate" value="${esc(pc.firstDate || '2024-12-27')}" data-change="setSetting" data-a1="firstdate"></div>
      ${field('ddclear', 'Payroll takes this long to switch', pc.ddClearDays ?? 21, 'days')}`)}
    ${group('people', 'People', 'Who you open accounts for.',
      `${(config.people || []).map(p => `<div class="field">${who(p, true)}<button class="x-btn" data-action="removePerson" data-a1="${esc(p)}" aria-label="Remove ${esc(p)}">×</button></div>`).join('') || '<p class="empty">No one yet.</p>'}
      <div class="set-add"><input type="text" id="new_person" placeholder="Name" aria-label="Add a person" data-enter="addPerson"><button class="sec" data-action="addPerson">Add</button></div>
      ${pick('state', 'Your state', [['', 'Not set'], ...US_STATES.map(s => [s, s])], config.state || '')}`)}
    ${group('plan', 'Your plan', 'What the plan aims for and how far it can go.',
      `${pick('aim', 'Aim for', [['long', 'The biggest total'], ['now', 'The best pay for your time']], PS.optimize === 'long' ? 'long' : 'now')}
      ${PS.optimize === 'long' ? '' : field('months', 'Look ahead', PS.months || Math.round(PS.horizonDays / 30.4), 'months')}
      <div class="field"><label for="set_float">Most cash to keep in bonus accounts</label><div class="money-field"><span class="money-prefix">$</span><input type="text" inputmode="decimal" id="set_float" value="${esc(fmtMoneyInput(RS.floatLimit))}" data-blur="reformatMoney" data-change="setSetting" data-a1="float"></div></div>
      ${foldHTML('planmore', 'More', '', `${field('per', 'New accounts per paycheck, at most', PS.perPeriod || '', 'accounts')}
      ${field('most', 'Most of each paycheck to send', pc.mostPct || '', '%')}
      ${field('reopen', "Wait between bonuses when the terms don't say", PS.minReopenMonths || 0, 'months')}
      ${flip('back', 'Count on offers coming back', 'Most run all year with small changes. The plan says which openings count on it.', PS.assumeReturn)}
      ${flip('early', 'Move money out early', 'Back to your main bank as soon as no term needs it. More transfers, less cash tied up.', RS.moveOutEarly)}`)}`)}
    ${group('worth', 'What an offer is worth', '', `${field('tax', 'Tax on bonuses', +((config.taxRate || 0) * 100).toFixed(2), '%', '0.01')}<p class="help">Bonuses are taxed as income, so use your own rate.${pc.example ? ' This one is a guess.' : ''}</p>
      ${field('rate', 'What your savings pays', +(RS.savingsRate * 100).toFixed(2), '%', '0.01')}
      ${field('post', 'Bonuses usually arrive after', RS.bonusPostDays, 'days')}
      ${foldHTML('minutes', 'How long things take you', '', `${field('open', 'Opening an account', RM.open, 'minutes')}${field('close', 'Closing one', RM.close, 'minutes')}${field('transfer', 'Moving money', RM.transfer, 'minutes')}
        ${field('upkeep', 'Keeping a balance up', RM.upkeep, 'minutes')}${field('purchase', 'A card purchase', RM.purchase, 'minutes')}${field('purchaseMin', 'A purchase with a minimum', RM.purchaseMin, 'minutes')}`)}`)}
    ${group('alerts', 'Alerts', synced ? 'Every morning something is due, you get an email and a phone alert, whether or not the app is open.' : 'For a morning email, set up the online backup below.',
      `${notifButtonHTML()}${synced ? '<div class="set-btns one"><button class="sec" data-action="testNotification">Send me a test</button></div>' : ''}`)}
    ${group('data', 'Your data', synced ? `Kept in your private GitHub repo, <b>${esc(LS.repo)}</b>. Every change is saved there, so nothing is lost if this device is.` : 'Kept on this device only. Clearing the browser erases it, so export a backup now and then, or back it up online.',
      `<div class="set-btns">${synced ? '<button class="sec" data-action="restoreVersion">Restore an earlier version</button><button class="sec" data-action="showToken">Replace token</button>' : ''}
        <button class="sec" data-action="exportData">Export a backup</button><button class="sec" data-action="openImportPicker">Import a backup</button>
        ${synced ? '<button class="sec" data-action="disconnectGitHub">Disconnect this device</button>' : ''}</div>
      <input type="file" id="importFile" accept="application/json" hidden data-change="importData">${synced ? '' : connectHTML()}`)}
    ${group('install', 'Put it on your phone', 'It opens like any app, and iPhone only allows its icon count and notifications this way.',
      foldHTML('ios', 'iPhone', '', '<ol class="token-steps"><li>Open this page in Safari.</li><li>Tap Share. On newer iPhones it is in the menu beside the web address.</li><li>Tap Add to Home Screen, then Add. It can be under View More.</li><li>Open it from the new icon from now on.</li></ol>')
      + foldHTML('android', 'Android', '', '<ol class="token-steps"><li>Open this page in Chrome.</li><li>Tap the menu at the top right, then Install app.</li></ol>')
      + foldHTML('desktop', 'Computer', '', '<ol class="token-steps"><li>In Chrome or Edge, click the install icon at the right of the address bar.</li></ol><button class="link" data-action="showShortcuts">Keyboard shortcuts</button>'))}
    <p class="build">Build ${esc(BUILD)}</p>`;
}
// Optional GitHub sync, with his own token.
function connectHTML(){
  return foldHTML('connect', 'Back up online and get emails (uses GitHub)', '', `<ol class="token-steps">
      <li>Make a free account at <a href="https://github.com/signup" target="_blank" rel="noopener">github.com/signup</a>, if you don't have one.</li>
      <li>Create a private repo: <a href="https://github.com/new?name=bank-bonus-data&visibility=private" target="_blank" rel="noopener">open this page</a>, keep the name and Private, then Create.</li>
      <li>Make a token: <a href="https://github.com/settings/personal-access-tokens/new" target="_blank" rel="noopener">open this page</a>. Set it to run out in 1 year, pick only that repo, and under Permissions give Contents read and write. Generate it and copy it.</li></ol>
    <div class="row"><div class="row-item"><label class="label" for="set_repo">Repo</label><input type="text" id="set_repo" value="${esc(LS.repo)}" placeholder="your-username/bank-bonus-data" autocapitalize="none" autocorrect="off"></div></div>
    <div class="row"><div class="row-item"><label class="label" for="set_token">Token</label><input type="password" id="set_token" autocomplete="off" placeholder="github_pat_"></div>
      <div class="row-item"><label class="label" for="set_token_ends">Runs out on</label><input type="date" id="set_token_ends" value="${esc(shiftISO(todayISO(), 365))}"></div></div>
    <button class="set-connect" data-action="saveSettings">Connect</button>`);
}

// Check the repo and token, and switch this device to GitHub.
export async function saveSettings(){
  toast('Connecting', 15000);
  try { await connectGitHub($('#set_repo').value, $('#set_token').value, $('#set_token_ends').value); }
  catch(e){ toast(e.message, 6000); }
}

// Notifications from this device, shown when the app opens.
export function notifButtonHTML(){
  if(!('Notification' in window)) return '';
  if(Notification.permission === 'granted') return '<div class="field"><span>Notifications when you open the app</span><span class="soft">On</span></div>';
  if(Notification.permission === 'denied') return '<div class="field"><span>Notifications when you open the app<span class="soft sm">Blocked. Allow them for this site in your browser or phone settings.</span></span></div>';
  return '<div class="field"><span>Notifications when you open the app</span><button class="sec" data-action="enableNotifications">Turn on</button></div>';
}
export async function enableNotifications(){
  const p = await Notification.requestPermission();
  render_settings();
  toast(p === 'granted' ? 'Notifications are on' : 'Notifications stay off');
  if(p === 'granted') nudgeOnOpen();
}

// --------- Local backup / restore (works in local or synced mode) ---------
export function exportData(){
  const blob = new Blob([JSON.stringify({ config, accounts, offers, exportedFrom: 'bank-bonus-tracker', version: DATA_VERSION }, null, 2)], {type:'application/json'});
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = `bank-bonus-backup-${todayISO()}.json`;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  toast('Backup downloaded');
}

// Put a whole set of data (a backup or an earlier version) in place of what's
// here, as one save, with Undo. Nothing is touched until all of it checks out.
async function replaceAll(data, message, done){
  const bad = dataProblems(data);
  if(bad.length){ toast(`That can't be used. ${bad.slice(0, 2).join(' ')}`, 8000); return false; }
  const paths = ['db/config.json', 'db/accounts.json', 'db/offers.json'];
  const before = JSON.parse(JSON.stringify([config, accounts, offers]));
  const put = (values, msg) => {
    paths.forEach((p, i) => adopt(p, values[i]));
    migrateData();
    background(saveBatch(paths, msg, {replacing: true}));
    show(currentTab());
  };
  put([data.config, data.accounts, data.offers], message);
  toast(done, 12000, 'Undo', () => { put(before, 'Undo: ' + message); toast('Undone'); });
  return true;
}
const countOf = d => `${count(d.accounts.length, 'account')} and ${count(d.offers.length, 'offer')}`;

export async function importData(input){
  const file = input.files && input.files[0];
  input.value = '';   // allow re-importing the same file later
  if(!file) return;
  let data;
  try { data = JSON.parse(await file.text()); } catch(_){ toast("That file isn't a backup.", 5000); return; }
  const bad = dataProblems(data);
  if(bad.length){ toast(`That backup can't be used. ${bad.slice(0, 2).join(' ')}`, 8000); return; }
  if(!await confirmModal(`Replace what's here (${countOf({accounts, offers})}) with this backup (${countOf(data)})?`, 'Import', true)) return;
  await replaceAll(data, 'Import backup', 'Backup imported');
}

// --------- Restore an earlier version ---------
// Every save is a commit in the data repo, so any of them can be brought back.
const whenSaved = iso => new Intl.DateTimeFormat('en-US', {month: 'long', day: 'numeric', hour: 'numeric', minute: '2-digit',
  timeZone: (config && config.timezone) || 'America/New_York'}).format(new Date(iso));
export async function restoreVersion(page = 1){
  if(STORE.mode !== 'github') return;
  if(await syncNow() !== 'saved'){ toast('Some changes are still waiting to sync. Try again once it says Saved.', 5000); return; }
  toast('Looking up earlier versions', 10000);
  let list;
  try { list = await ghJson(`/commits?path=db&per_page=30&page=${page}`); }
  catch(e){ toast(e.status === 401 ? 'Your GitHub token expired. Replace it first.' : "Can't reach GitHub right now.", 5000); return; }
  toast('', 0);
  const from = page === 1 ? 1 : 0;   // the newest one is what's on screen now
  const pick = await modal(`<h2>Restore an earlier version</h2>
    <p class="soft">Each line is one save. You'll see what's in it before anything changes.</p>
    <div class="version-list">${list.slice(from).map(c => `<button class="sec version" data-mval="${esc(c.sha)}"><span>${esc(whenSaved(c.commit.committer.date))}</span><span class="version-what">${esc(c.commit.message.split('\n')[0])}</span></button>`).join('') || '<p>No earlier versions.</p>'}</div>
    <div class="btns"><button class="sec" data-mval="older"${list.length === 30 ? '' : ' disabled'}>Older</button></div>`);
  if(!pick) return;
  if(pick === 'older') return restoreVersion(page + 1);
  const at = list.find(c => c.sha === pick).commit.committer.date;
  let data;
  try {
    const [c, a, o] = await Promise.all(['db/config.json', 'db/accounts.json', 'db/offers.json'].map(p => ghFile(p, pick)));
    data = {config: JSON.parse(c.text), accounts: JSON.parse(a.text), offers: JSON.parse(o.text)};
  } catch(e){ toast("That version couldn't be read. Nothing changed.", 5000); return; }
  const what = await modal(`<h2>${esc(whenSaved(at))}</h2>
    <p class="soft">That version has ${esc(countOf(data))}. Now you have ${esc(countOf({accounts, offers}))}.</p>
    <div class="pick"><button class="sec" data-mval="accounts">Bring back the accounts</button><button class="sec" data-mval="all">Bring back everything<small>settings and offers too</small></button></div>`);
  if(!what) return;
  if(what === 'accounts') data = {config: JSON.parse(JSON.stringify(config)), accounts: data.accounts, offers: JSON.parse(JSON.stringify(offers))};
  await replaceAll(data, 'Restore the version from ' + whenSaved(at), 'Restored the version from ' + whenSaved(at));
}

// --------- The GitHub token ---------
export const TOKEN_PAGE = 'https://github.com/settings/personal-access-tokens';
export async function showToken(){
  const done = await modal(`<h2>Replace your GitHub token</h2>
    <ol class="token-steps"><li>Open <a href="${TOKEN_PAGE}" target="_blank" rel="noopener">your tokens on GitHub</a>, pick the one for ${esc(LS.repo.split('/')[1] || 'your data')}, then Regenerate token. Choose 1 year.</li><li>Copy it and paste it here.</li></ol>
    <div class="row"><div class="row-item"><label class="label" for="tk_new">New token</label><input type="password" id="tk_new" autocomplete="off" placeholder="github_pat_"></div>
      <div class="row-item"><label class="label" for="tk_ends">Runs out on</label><input type="date" id="tk_ends" value="${esc(shiftISO(todayISO(), 365))}"></div></div>
    <p class="edit-hint">You'll be reminded two weeks before.</p>
    <div class="btns"><button class="sec" data-mcancel>Cancel</button><button data-mval="save">Replace</button></div>`);
  if(done !== 'save') return;
  try {
    const r = await replaceToken($('#tk_new').value, $('#tk_ends').value);
    toast(r === 'waiting' ? 'Token replaced. Still sending your changes.' : 'Token replaced. Everything is synced.', 4000);
    if(loadError) await init(); else { dataNotices(); if(currentTab() === 'settings') render_settings(); }
  } catch(e){ toast(e.message, 6000); showToken(); }
}

// Add or remove a take-home amount that takes effect on a date.
export function addPaycheckAmount(){
  const from = $('#pa_from').value, amount = parseMoney($('#pa_amount').value);
  if(!from || amount == null || amount <= 0){ toast('Enter the day it starts and the amount'); return; }
  undoable(['db/config.json'], 'Update paycheck amount', `${money(amount)} from ${fmtDate(from)}`, () => {
    // The first real amount takes the example's place, for every payday.
    if(config.paycheck.example){ config.paycheck.amounts = [{from: config.paycheck.firstDate && config.paycheck.firstDate < from ? config.paycheck.firstDate : from, amount}]; delete config.paycheck.example; }
    const arr = pcAmounts(), had = arr.find(e => e.from === from);
    if(had) had.amount = amount; else if(arr.length > 1 || arr[0].amount !== amount) arr.push({from, amount});
    arr.sort((a, b) => a.from.localeCompare(b.from));
    config.paycheck.amount = arr[arr.length - 1].amount;   // older versions read this one
  });
  rerenderCurrent();
}
export function removePaycheckAmount(i){
  const arr = pcAmounts();
  if(arr.length <= 1 || !arr[i]) return;
  undoable(['db/config.json'], 'Remove paycheck amount', `${money(arr[i].amount)} removed`, () => {
    arr.splice(i, 1);
    config.paycheck.amount = arr[arr.length - 1].amount;
  });
  rerenderCurrent();
}

// The people list fills every "Whose" choice.
export function addPerson(){
  const v = ($('#new_person').value || '').trim();
  if(!v) return;
  if((config.people || []).includes(v)){ toast(v + ' is already here'); return; }
  undoable(['db/config.json'], 'Add person', v + ' added', () => { config.people = [...(config.people || []), v]; });
  rerenderCurrent();
}
export function removePerson(p){
  undoable(['db/config.json'], 'Remove person', p + ' removed. Their accounts stay', () => { config.people = (config.people || []).filter(x => x !== p); });
  rerenderCurrent();
}

// Runs the data repo's daily-alert workflow now, which sends a test even on a
// day with nothing due.
export async function testNotification(){
  if(STORE.mode !== 'github' || !LS.token || !LS.repo) return;
  try {
    const r = await fetch(`${API}/repos/${LS.repo}/actions/workflows/daily-alert.yml/dispatches`, {
      method: 'POST', headers: ghHeaders(),
      body: JSON.stringify({ ref: await dataBranch(), inputs: { test: 'true' } })
    });
    if(r.status === 204) toast('On its way. It takes a minute or two', 5000);
    else if(r.status === 403 || r.status === 404) toast("Your token can't start the test. On GitHub, give it Actions: Read and write. The morning alert works without it.", 10000);
    else { const j = await r.json().catch(() => ({})); toast('Could not send the test: ' + (j.message || ('HTTP ' + r.status)), 6000); }
  } catch(e){ toast("Can't reach GitHub right now", 5000); }
}
