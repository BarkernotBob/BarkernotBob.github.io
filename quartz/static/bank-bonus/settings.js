// Bank Bonus Tracker: settings.js, one part of the app (app.js starts it).
import { esc } from '/static/shared/text.js';
import { API, LS, STORE, accounts, config, offers } from './store.js';
import { $, confirmModal, currentTab, fmtDate, fmtMoneyInput, modal, money, parseMoney, personChip, reformatMoney, shiftISO, statusPill, toast, todayISO } from './ui.js';
import { adopt, background, connectGitHub, dataBranch, disconnectGitHub, ghFile, ghHeaders, ghJson, replaceToken, saveBatch, syncNow } from './sync.js';
import { DATA_VERSION, dataNotices, dataProblems, init, loadError, migrateData, saveConfig, show, updateAppbarUser } from './load.js';
import { RANK_DEFAULTS, US_STATES, dollars, planSettings, rankOffer, rankSettings } from './rules.js';
import { pct } from './hood.js';
import { nudgeOnOpen } from './today.js';
import { pcAmounts } from './paycheck.js';

// The Settings footer shows which build is live, so you can tell a phone isn't
// serving a cached old copy. The deploy stamps the date and commit in place of
// 'dev' (.github/workflows/deploy.yml, "Stamp the bank bonus build").
export const BUILD = 'dev';
export let reportPerson = 'all';
export function setReportPerson(p){ reportPerson = p; render_reports(); }

export function render_reports(){
  const section = $('#section-reports');

  const open = accounts.filter(a => a.status === 'open');
  const closed = accounts.filter(a => a.status === 'closed');
  const planned = accounts.filter(a => a.status === 'planned');

  // Gross income per account = bonus + referral
  const gross = a => (a.bonus || 0) + (a.referralValue || 0);
  const sum = arr => arr.reduce((s, a) => s + gross(a), 0);

  const taxRate = config.taxRate || 0;
  const afterTax = v => v * (1 - taxRate);

  // A bonus is earned once it's paid out, even if the account is still open
  // (kept for its minimum period). Closed accounts count as earned as before.
  // A payout date in the future is an expectation, not money received.
  const todayStr = todayISO();
  const isPaid = a => !!(a.dates && a.dates.bonusPaidOut && a.dates.bonusPaidOut <= todayStr);
  const earnedAccts = accounts.filter(a => a.status === 'closed' || (a.status === 'open' && isPaid(a)));
  const pendingAccts = open.filter(a => !isPaid(a));
  const paidOpen = earnedAccts.length - closed.length;
  const earned = sum(earnedAccts);
  const pending = sum(pendingAccts);
  const plannedTot = sum(planned);
  const total = earned + pending + plannedTot;

  // Realized + in-progress effort (planned accounts not yet worked), timed the
  // same way as the offer ranking (Settings → Offer ranking). An open account
  // hasn't been closed yet, so its closing time isn't counted.
  const closeMin = rankSettings().minutes.close || 0;
  const acctMinutes = a => { const m = rankOffer(a).minutes || 0; return a.status === 'closed' ? m : Math.max(0, m - closeMin); };
  const totalHours = open.concat(closed).reduce((s, a) => s + acctMinutes(a), 0) / 60;
  const afterTaxRealized = afterTax(earned + pending);

  const pct = (taxRate * 100).toFixed(2);

  // Headline numbers up top.
  let html = `<div class="summary-strip">
      <div class="stat"><div class="stat-label">Total projected (after-tax)</div><div class="stat-value">${money(afterTax(total))}</div><div class="stat-sub">${money(total)} gross · ${accounts.length} accounts</div></div>
      <div class="stat"><div class="stat-label">Earned</div><div class="stat-value">${money(afterTax(earned))}</div><div class="stat-sub">${earnedAccts.length} paid or closed</div></div>
      <div class="stat"><div class="stat-label">Pending</div><div class="stat-value">${money(afterTax(pending))}</div><div class="stat-sub">${pendingAccts.length} open, unpaid</div></div>
      <div class="stat"><div class="stat-label">After-tax $/hr</div><div class="stat-value">${money(afterTaxRealized / Math.max(totalHours, 1))}</div><div class="stat-sub">${totalHours.toFixed(1)}h invested</div></div>
    </div>`;

  html += '<div class="card" style="padding:0"><div class="card-header" style="padding:16px 16px 0">Bonuses (gross → after-tax)</div>';
  html += '<div class="table-wrap"><table><thead><tr><th></th><th class="num">Gross</th><th class="num">After-tax</th><th class="num">#</th></tr></thead><tbody>';
  html += `<tr><td>Earned (paid or closed)</td><td class="num">${money(earned)}</td><td class="num">${money(afterTax(earned))}</td><td class="num">${earnedAccts.length}</td></tr>`;
  html += `<tr><td>Pending (open, unpaid)</td><td class="num">${money(pending)}</td><td class="num">${money(afterTax(pending))}</td><td class="num">${pendingAccts.length}</td></tr>`;
  html += `<tr><td>Planned</td><td class="num">${money(plannedTot)}</td><td class="num">${money(afterTax(plannedTot))}</td><td class="num">${planned.length}</td></tr>`;
  html += `<tr style="font-weight:700"><td>Total projected</td><td class="num">${money(total)}</td><td class="num">${money(afterTax(total))}</td><td class="num">${accounts.length}</td></tr>`;
  html += '</tbody></table></div>';
  html += `<div style="font-size:12px;color:var(--muted);padding:8px 16px 16px">${paidOpen ? `Earned includes ${paidOpen} paid bonus${paidOpen === 1 ? '' : 'es'} on accounts still open. ` : ''}After-tax applies your ${pct}% marginal rate to bonus + referral income.</div>`;
  html += '</div>';

  html += '<div class="card"><div class="card-header">Effort & return</div><div class="row">';
  html += `<div class="row-item"><div class="label">Est. hours (opened)</div><div class="value">${totalHours.toFixed(1)}h</div></div>`;
  html += `<div class="row-item"><div class="label">After-tax realized+pending</div><div class="value money">${money(afterTaxRealized)}</div></div>`;
  html += `<div class="row-item"><div class="label">After-tax $/hr</div><div class="value money">${money(afterTaxRealized / Math.max(totalHours, 1))}/hr</div></div>`;
  html += '</div></div>';

  // All-accounts table, filterable by person.
  const personChips = ['all', ...(config.people || [])].map(p =>
    `<button class="chip ${reportPerson===p?'active':''}" data-action="setReportPerson" data-a1="${esc(p)}">${p==='all'?'Everyone':esc(p)}</button>`).join('');
  const rows = accounts.filter(a => reportPerson==='all' || a.person===reportPerson);

  html += '<div class="card" style="padding:0"><div class="card-header" style="padding:16px 16px 0">All accounts</div>';
  html += `<div style="padding:0 16px 12px"><div class="chips">${personChips}</div></div>`;
  html += '<div class="table-wrap"><table><thead><tr><th>Institution</th><th>Person</th><th>Status</th><th class="num">Bonus</th><th class="num">Referral</th><th class="num">APY</th></tr></thead><tbody>';
  rows.forEach(a => {
    let apy = '—';
    if (a.minBalance && a.minBalance > 0 && a.minBalDays && a.minBalDays > 0) {
      const afterTaxBonus = (a.bonus || 0) * (1 - taxRate);
      apy = `${(afterTaxBonus / a.minBalance * 365 / a.minBalDays * 100).toFixed(1)}%`;
    }
    html += `<tr><td>${esc(a.institution)}</td><td>${personChip(a.person)}</td><td>${statusPill(a.status)}</td><td class="num">${money(a.bonus)}</td><td class="num">${a.referralValue ? money(a.referralValue) : '—'}</td><td class="num">${apy}</td></tr>`;
  });
  html += '</tbody></table></div></div>';

  section.innerHTML = html;
}

export function render_settings(){
  const section = $('#section-settings');

  let html = '';
  if(loadError) {
    html += `<div class="card" style="border-left:4px solid #cc8800;background:#fff8e6"><p style="margin:0">${esc(loadError)}</p></div>`;
  }

  const synced = STORE.mode === 'github';

  // Storage / sync card.
  html += `<div class="card">
    <div class="card-header">Your data &amp; sync</div>`;
  if(synced){
    html += `<p class="small" style="margin:0 0 10px"><b>Synced to GitHub</b> — repo <code>${esc(LS.repo)}</code>${LS.login?(' · @'+esc(LS.login)):''}. Saved on every change; open on any device by connecting the same repo. <a href="#" data-prevent="1" data-action="disconnectGitHub">Disconnect</a></p>
      <div class="action-bar" style="margin:4px 0 6px"><button class="sec" data-action="restoreVersion">Restore an earlier version</button><button class="sec" data-action="showToken">Replace token</button></div>`;
  } else {
    html += `<p class="small" style="margin:0 0 10px"><b>Saved on this device only.</b> Your data lives in this browser and is never sent anywhere. Clearing the browser erases it — back it up with <b>Export</b>, or turn on optional GitHub sync below.</p>`;
  }
  // Local backup / restore — works in either mode.
  html += `<div class="action-bar" style="margin:4px 0 6px">
      <button class="sec" data-action="exportData">⬇︎ Export backup</button>
      <button class="sec" data-action="openImportPicker">⬆︎ Import backup</button>
      <input type="file" id="importFile" accept="application/json" style="display:none" data-change="importData">
    </div>`;
  html += `<div class="row"><div class="row-item">
      <div class="label">Your name (on this device)</div>
      <select id="set_me" data-change="saveMe">`;
  (config.people || []).forEach(p => {
    html += `<option value="${esc(p)}" ${p === LS.me ? 'selected' : ''}>${esc(p)}</option>`;
  });
  html += `</select>
    </div></div>`;
  // Optional GitHub sync (bring your own token) — only shown when local.
  if(!synced){
    html += `<details style="margin-top:10px"><summary>Sync across devices with GitHub (optional)</summary>
      <p class="small muted" style="margin:8px 0">One-time setup, then this device stays connected. Your token is stored only here and talks straight to GitHub — no middle-man server.</p>
      <ol class="small muted" style="margin:0 0 10px 18px;padding:0;line-height:1.5">
        <li>Make a free account at <a href="https://github.com/signup" target="_blank" rel="noopener">github.com/signup</a> (skip if you have one).</li>
        <li>Create a private repo: <a href="https://github.com/new?name=bank-bonus-data&visibility=private" target="_blank" rel="noopener">github.com/new</a> → name it <code>bank-bonus-data</code> → <b>Private</b> → Create.</li>
        <li>Make a token: <a href="https://github.com/settings/personal-access-tokens/new" target="_blank" rel="noopener">Fine-grained token</a> → <b>Expiration: 1 year</b> (make a new one when GitHub emails that it's about to expire) → <b>Repository access</b>: Only select repositories → pick <code>bank-bonus-data</code> → <b>Permissions → Contents: Read and write</b> → Generate, then copy it.</li>
      </ol>
      <div class="row"><div class="row-item">
        <div class="label">Data repo (your-username/bank-bonus-data)</div>
        <input type="text" id="set_repo" value="${esc(LS.repo)}" placeholder="your-username/bank-bonus-data">
      </div></div>
      <div class="row"><div class="row-item">
        <div class="label">GitHub token (stored only on this device)</div>
        <input type="password" id="set_token" value="" placeholder="github_pat_...">
      </div></div>
      <div class="row"><div class="row-item">
        <div class="label">Token runs out on</div>
        <input type="date" id="set_token_ends" value="${esc(shiftISO(todayISO(), 365))}">
      </div></div>
      <button style="margin-top:10px" data-action="saveSettings">Connect &amp; sync</button>
    </details>`;
  }
  html += `</div>`;

  // Install to the device — the single action that (1) lets the token persist
  // forever (separate storage, exempt from Safari's 7-day wipe), and (2) unlocks
  // on-device notifications + the icon badge on iPhone.
  html += `<div class="card">
    <div class="card-header">Install on your device</div>
    <p style="margin:-8px 0 12px;color:var(--muted);font-size:13px">Installing makes the app open like a normal app, keeps your data from being cleared, and is <b>required on iPhone</b> for reminders and the icon badge to work.</p>
    <details><summary style="cursor:pointer;font-weight:600">iPhone / iPad (Safari)</summary>
      <ol class="small muted" style="margin:8px 0 0 18px;padding:0;line-height:1.6">
        <li>Open this page in <b>Safari</b> (not Chrome).</li>
        <li>Tap the <b>Share</b> button (the square with an ↑ arrow).</li>
        <li>Scroll down → tap <b>Add to Home Screen</b> → <b>Add</b>.</li>
        <li>Open the app from the <b>new Home Screen icon</b> from now on.</li>
      </ol>
      <p style="margin:8px 0 0;color:var(--faint);font-size:12px">Why it matters: a Safari <i>tab</i> can have its saved data (including your sync token) wiped after 7 days of no use. The installed Home Screen app is exempt — your data and token stay put.</p>
    </details>
    <details style="margin-top:8px"><summary style="cursor:pointer;font-weight:600">Android (Chrome)</summary>
      <ol class="small muted" style="margin:8px 0 0 18px;padding:0;line-height:1.6">
        <li>Tap the <b>⋮</b> menu (top right).</li>
        <li>Tap <b>Install app</b> (or <b>Add to Home screen</b>) → <b>Install</b>.</li>
      </ol>
    </details>
    <details style="margin-top:8px"><summary style="cursor:pointer;font-weight:600">Desktop (Chrome / Edge)</summary>
      <ol class="small muted" style="margin:8px 0 0 18px;padding:0;line-height:1.6">
        <li>Click the <b>install icon</b> (a monitor with a ↓) at the right of the address bar.</li>
        <li>Click <b>Install</b>.</li>
      </ol>
    </details>
  </div>`;

  // On-device reminders — local notification + icon badge, no account, no server.
  html += `<div class="card">
    <div class="card-header">Reminders on this device</div>
    <p style="margin:-8px 0 12px;color:var(--muted);font-size:13px">Free and private — no account, no GitHub. When you open the app it puts a count on the app icon and shows a notification for anything due today. Works offline.</p>
    ${notifButtonHTML()}
    <p style="margin:12px 0 0;color:var(--faint);font-size:12px"><b>iPhone:</b> install the app first (see <b>Install on your device</b> above) — notifications and the icon badge only work on the installed Home Screen app, never in a Safari tab. These appear <b>when you open the app</b>; for reminders that arrive while the app is closed, use email below.</p>
  </div>`;

  // People — editable list that drives every Person dropdown.
  html += `<div class="card">
    <div class="card-header">People</div>
    <p style="margin:-8px 0 12px;color:var(--muted);font-size:13px">Who you track accounts for. These fill the <b>Person</b> dropdowns everywhere.</p>
    <div class="people-list">`;
  (config.people || []).forEach(p => {
    html += `<span class="person-tag">${personChip(p)}<button class="person-x" data-action="removePerson" data-a1="${esc(p)}" aria-label="Remove ${esc(p)}">×</button></span>`;
  });
  if(!(config.people || []).length) html += `<span style="color:var(--muted);font-size:13px">No people yet.</span>`;
  html += `</div>
    <div class="row" style="margin-top:12px">
      <input type="text" id="new_person" placeholder="Add a person…" style="flex:1" data-enter="addPerson">
      <button data-action="addPerson">Add</button>
    </div>
    <div class="label" style="margin-top:14px">Your state</div>
    <select id="set_state" data-change="saveState" style="width:100%">
      <option value=""${config.state ? '' : ' selected'}>Not set (show every offer)</option>
      ${US_STATES.map(c => `<option value="${c}"${config.state === c ? ' selected' : ''}>${c}</option>`).join('')}
    </select>
    <p style="margin:6px 0 0;color:var(--muted);font-size:12px">Offers limited to other states move to the bottom of Offers and stay out of the plan.</p>
  </div>`;

  // Paycheck schedule with amount-over-time history.
  const amts = pcAmounts();
  let amtsHtml = '';
  amts.forEach((e, i) => {
    amtsHtml += `<div class="reminder-item">
      <div><strong>${money(e.amount)}</strong> <span class="reminder-date">from ${esc(fmtDate(e.from))}</span></div>
      ${amts.length > 1 ? `<button class="danger" style="font-size:12px;padding:2px 10px" data-action="removePaycheckAmount" data-a1="${i}">×</button>` : ''}
    </div>`;
  });
  html += `<div class="card">
    <div class="card-header">Paycheck schedule</div>
    <p style="margin:-8px 0 14px;color:var(--muted);font-size:13px">Used by <b>Auto-suggest</b> and the <b>Calendar</b> to know your paydays and how much take-home each one is.</p>
    <div class="label">Paycheck amount over time</div>
    <div class="reminder-list" style="margin-top:6px">${amtsHtml}</div>
    <div class="row" style="margin-top:8px">
      <input type="date" id="pa_from" aria-label="Effective from date">
      <div class="money-field" style="flex:1;min-width:120px"><span class="money-prefix">$</span><input type="text" inputmode="decimal" id="pa_amount" placeholder="New amount" data-blur="reformatMoney"></div>
      <button data-action="addPaycheckAmount">Add</button>
    </div>
    <p style="margin:6px 0 16px;color:var(--muted);font-size:12px">Add a row when your take-home changes (e.g. a raise). For any payday, the amount with the latest date on/before it is used.</p>
    <div class="row">
      <div class="row-item">
        <div class="label">Paid every (days)</div>
        <input type="number" id="set_interval" inputmode="numeric" value="${config.paycheck?.intervalDays || 14}">
      </div>
      <div class="row-item">
        <div class="label">First payday</div>
        <input type="date" id="set_firstdate" value="${esc(config.paycheck?.firstDate || '2024-12-27')}">
      </div>
    </div>
    <div class="row">
      <div class="row-item">
        <div class="label">Days for DD to clear</div>
        <input type="number" id="set_ddclear" inputmode="numeric" value="${config.paycheck?.ddClearDays || 21}">
      </div>
    </div>
    <button data-action="savePaycheckSettings">Save</button>
  </div>`;

  // Offer ranking: the time each step takes and the float limit (agreed Nov 2026).
  const RS = rankSettings(), RM = RS.minutes;
  const rnum = (id, label, v, step = '1') => `<div class="row-item"><div class="label">${label}</div><input type="number" id="${id}" inputmode="decimal" step="${step}" min="0" value="${esc(String(v))}"></div>`;
  html += `<div class="card">
    <div class="card-header">Offer ranking</div>
    <p style="margin:-8px 0 14px;color:var(--muted);font-size:13px">Offers are ranked by after-tax dollars per hour of your time. These set how long each step takes, how much cash you can keep parked, and what that cash would earn in savings.</p>
    <div class="label">Minutes per step</div>
    <div class="row">${rnum('rk_open', 'Open', RM.open)}${rnum('rk_close', 'Close', RM.close)}${rnum('rk_transfer', 'Transfer', RM.transfer)}</div>
    <div class="row">${rnum('rk_upkeep', 'Balance upkeep', RM.upkeep)}${rnum('rk_purchase', 'Purchase', RM.purchase)}${rnum('rk_purchaseMin', 'Purchase with a minimum', RM.purchaseMin)}</div>
    <div class="row">
      <div class="row-item"><div class="label">Float you can park</div><div class="money-field"><span class="money-prefix">$</span><input type="text" inputmode="decimal" id="rk_float" value="${esc(fmtMoneyInput(RS.floatLimit))}" data-blur="reformatMoney"></div></div>
      ${rnum('rk_rate', 'Savings rate (%)', +(RS.savingsRate * 100).toFixed(2), '0.01')}
      ${rnum('rk_post', 'Days for a bonus to post', RS.bonusPostDays)}
    </div>
    <div class="row">${rnum('rk_tax', 'Tax rate on bonuses (%)', +((config.taxRate || 0) * 100).toFixed(2), '0.01')}</div>
    <label class="row-item check-row" style="display:flex;gap:10px;align-items:flex-start;margin:4px 0 14px"><input type="checkbox" id="rk_early"${RS.moveOutEarly ? ' checked' : ''} style="width:auto;margin-top:3px"><span><span class="label" style="margin:0">Move money out early</span><span style="display:block;color:var(--muted);font-size:13px">Move deposits and balances back to your main bank as soon as no term needs them, keeping only what skips a monthly fee. Parks less cash, so more accounts fit, but takes more transfers.</span></span></label>
    <div class="label">Opening plan</div>
    <div class="row"><div class="row-item"><div class="label">Plan for</div><select id="pl_opt">
      <option value="now"${planSettings().optimize === 'long' ? '' : ' selected'}>Most cash now (best $/hr first)</option>
      <option value="long"${planSettings().optimize === 'long' ? ' selected' : ''}>Most total (searches the order; 36 months unless you pick dates)</option>
    </select></div></div>
    <div class="row">${rnum('pl_months', 'Months ahead', planSettings().months || Math.round(planSettings().horizonDays / 30.4))}${rnum('pl_per', 'Most new accounts per pay period (blank for no limit)', planSettings().perPeriod || '')}</div>
    <div class="row">${rnum('pl_reopen', 'When the terms set no wait, reopen this many months after closing', planSettings().minReopenMonths || 0)}</div>
    <label class="row-item check-row" style="display:flex;gap:10px;align-items:flex-start;margin:4px 0 14px"><input type="checkbox" id="pl_back"${planSettings().assumeReturn ? ' checked' : ''} style="width:auto;margin-top:3px"><span><span class="label" style="margin:0">Plan as if offers come back after they end</span><span style="display:block;color:var(--muted);font-size:13px">Most offers run all year with small changes. With this on, a coming end date doesn't stop the plan, except on offers marked "Won't come back after it ends"; those openings say they count on the bank bringing the offer back. Offers that have already ended stay out of the plan.</span></span></label>
    <button data-action="saveRankingSettings">Save</button>
  </div>`;

  // Daily email: the daily-alert workflow in the data repo emails the repo
  // owner (through a GitHub issue) on mornings when something new is due.
  if(synced){
  html += `<div class="card">
    <div class="card-header">Daily email (when the app is closed)</div>
    <p style="margin:-8px 0 12px;color:var(--muted);font-size:13px">On mornings when something new is due (a deposit to make, an account to open or close, a reminder or a deadline), GitHub emails you a short list. It goes to the email on your GitHub account, so there's nothing to set up.</p>
    <div class="action-bar" style="margin-top:4px">
      <button class="sec" data-action="testNotification">Send a test email</button>
    </div>
    <p style="margin:8px 0 0;color:var(--muted);font-size:12px">The test arrives in a minute or two. If it doesn't, check that GitHub emails you about issues in your repos (GitHub → Settings → Notifications).</p>
  </div>`;
  } else {
    html += `<div class="card">
      <div class="card-header">Daily email (when the app is closed)</div>
      <p style="margin:0;color:var(--muted);font-size:13px">Turn on <b>GitHub sync</b> (in <b>Your data &amp; sync</b> above) and GitHub will email you on mornings when something new is due.</p>
    </div>`;
  }

  html += `<p style="text-align:center;color:var(--faint);font-size:11px;margin:18px 0 0">Bank Bonus Tracker · build ${esc(BUILD)}</p>`;

  section.innerHTML = html;
}

// "Connect & sync": validate the repo+token and switch this device to GitHub
// sync (connectGitHub reconciles the data and re-inits).
export async function saveSettings(){
  const repoEl = $('#set_repo'), tokenEl = $('#set_token');
  if(repoEl && tokenEl){
    toast('Connecting', 15000);
    try { await connectGitHub(repoEl.value, tokenEl.value, ($('#set_token_ends') || {}).value); }
    catch(e){ toast(e.message, 6000); }
    return;
  }
  toast('Saved');
  updateAppbarUser();
}

// "Your name on this device" — remembered locally, no save round-trip.
export async function saveState(v){
  const prev = config.state;
  config.state = US_STATES.includes(v) ? v : null;
  try { await saveConfig('Set state: ' + (config.state || 'none')); toast(config.state ? 'State set to ' + config.state : 'State cleared'); }
  catch(e){ config.state = prev; toast('Error: ' + e.message); }
}
export function saveMe(v){ LS.me = v; updateAppbarUser(); toast('Saved'); }

// On-device notification permission: the button shown in Settings reflects the
// current browser permission state, and the click handler requests it.
export function notifButtonHTML(){
  if(!('Notification' in window))
    return `<p style="margin:0;color:var(--muted);font-size:13px">This browser doesn't support notifications. The app-icon badge may still appear on an installed app.</p>`;
  if(Notification.permission === 'granted')
    return `<p style="margin:0;color:var(--muted);font-size:13px">Notifications are on. You'll get a nudge for anything due when you open the app.</p>`;
  if(Notification.permission === 'denied')
    return `<p style="margin:0;color:var(--muted);font-size:13px">Notifications are blocked in your browser/site settings. Re-allow them for this site to get nudges.</p>`;
  return `<button data-action="enableNotifications">Turn on notifications</button>`;
}
export async function enableNotifications(){
  if(!('Notification' in window)){ toast('Notifications not supported here'); return; }
  try {
    const p = await Notification.requestPermission();
    render_settings();
    if(p === 'granted'){ toast('Notifications on ✓'); nudgeOnOpen(); }
    else toast('Notifications not enabled');
  } catch(e){ toast('Could not enable notifications'); }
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
const countOf = d => `${d.accounts.length} account${d.accounts.length === 1 ? '' : 's'} and ${d.offers.length} offer${d.offers.length === 1 ? '' : 's'}`;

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
  const pick = await modal(`<p><strong>Restore an earlier version</strong></p>
    <p class="plan-text">Each line is one save. You'll see what's in it before anything changes.</p>
    <div class="version-list">${list.slice(from).map(c => `<button class="sec version" data-mval="${esc(c.sha)}"><span>${esc(whenSaved(c.commit.committer.date))}</span><span class="version-what">${esc(c.commit.message.split('\n')[0])}</span></button>`).join('') || '<p>No earlier versions.</p>'}</div>
    <div class="row"><button class="sec" data-mcancel>Cancel</button>${list.length === 30 ? '<button class="sec" data-mval="older">Older</button>' : ''}</div>`);
  if(!pick) return;
  if(pick === 'older') return restoreVersion(page + 1);
  const at = list.find(c => c.sha === pick).commit.committer.date;
  let data;
  try {
    const [c, a, o] = await Promise.all(['db/config.json', 'db/accounts.json', 'db/offers.json'].map(p => ghFile(p, pick)));
    data = {config: JSON.parse(c.text), accounts: JSON.parse(a.text), offers: JSON.parse(o.text)};
  } catch(e){ toast("That version couldn't be read. Nothing changed.", 5000); return; }
  const what = await modal(`<p><strong>${esc(whenSaved(at))}</strong></p>
    <p class="plan-text">That version has ${esc(countOf(data))}. Now you have ${esc(countOf({accounts, offers}))}.</p>
    <div class="more-sheet"><button data-mval="accounts">Bring back the accounts</button><button class="sec" data-mval="all">Bring back everything, settings and offers too</button><button class="sec" data-mcancel>Cancel</button></div>`);
  if(!what) return;
  if(what === 'accounts') data = {config: JSON.parse(JSON.stringify(config)), accounts: data.accounts, offers: JSON.parse(JSON.stringify(offers))};
  await replaceAll(data, 'Restore the version from ' + whenSaved(at), 'Restored the version from ' + whenSaved(at));
}

// --------- The GitHub token ---------
export const TOKEN_PAGE = 'https://github.com/settings/personal-access-tokens';
export async function showToken(){
  const done = await modal(`<p><strong>Replace your GitHub token</strong></p>
    <ol class="token-steps"><li>Open <a href="${TOKEN_PAGE}" target="_blank" rel="noopener">your tokens on GitHub</a>, pick the one for ${esc(LS.repo.split('/')[1] || 'your data')}, then Regenerate token. Choose 1 year.</li><li>Copy it and paste it here.</li></ol>
    <label class="label" for="tk_new">New token</label>
    <input type="password" id="tk_new" autocomplete="off" placeholder="github_pat_" style="width:100%">
    <label class="label" for="tk_ends">Runs out on</label>
    <input type="date" id="tk_ends" value="${esc(shiftISO(todayISO(), 365))}" style="width:100%">
    <p class="edit-hint">You'll see a reminder here two weeks before.</p>
    <div class="row"><button class="sec" data-mcancel>Cancel</button><button data-mval="save">Replace</button></div>`);
  if(done !== 'save') return;
  try {
    const r = await replaceToken($('#tk_new').value, $('#tk_ends').value);
    toast(r === 'waiting' ? 'Token replaced. Still sending your changes.' : 'Token replaced. Everything is synced.', 4000);
    if(loadError) await init(); else { dataNotices(); if(currentTab() === 'settings') render_settings(); }
  } catch(e){ toast(e.message, 6000); showToken(); }
}

export async function saveRankingSettings(){
  const n = (id, dflt) => { const v = parseFloat($('#' + id).value); return isNaN(v) || v < 0 ? dflt : v; };
  const D = RANK_DEFAULTS, M = D.minutes;
  const float = parseMoney($('#rk_float').value);
  const was = config.ranking || {};
  config.ranking = {...was,
    minutes: {...(was.minutes || {}), open: n('rk_open', M.open), close: n('rk_close', M.close), transfer: n('rk_transfer', M.transfer),
      upkeep: n('rk_upkeep', M.upkeep), purchase: n('rk_purchase', M.purchase), purchaseMin: n('rk_purchaseMin', M.purchaseMin)},
    floatLimit: float == null || float < 0 ? D.floatLimit : float,
    savingsRate: n('rk_rate', D.savingsRate * 100) / 100,
    bonusPostDays: n('rk_post', D.bonusPostDays),
    moveOutEarly: !!($('#rk_early') || {}).checked,
  };
  const tax = n('rk_tax', (config.taxRate || 0) * 100);
  config.taxRate = Math.min(tax, 100) / 100;
  const ps = planSettings();
  const months = Math.max(1, Math.round(n('pl_months', ps.months || ps.horizonDays / 30.4)));
  config.plan = {...ps, months, horizonDays: Math.max(14, Math.round(months * 30.4)), perPeriod: (v => isNaN(v) || v < 1 ? 0 : Math.round(v))(parseFloat($('#pl_per').value)),
    optimize: ($('#pl_opt') || {}).value === 'long' ? 'long' : 'now',
    minReopenMonths: Math.max(0, Math.round(n('pl_reopen', ps.minReopenMonths || 0))),
    assumeReturn: !!($('#pl_back') || {}).checked};
  try {
    await saveConfig('Update offer ranking settings');
    toast('Ranking settings saved');
  } catch(e) {
    toast('Error: ' + e.message);
  }
}

export async function savePaycheckSettings(){
  const pc = config.paycheck || (config.paycheck = {});
  pc.intervalDays = parseInt($('#set_interval').value) || 14;
  pc.firstDate = $('#set_firstdate').value.trim();
  pc.ddClearDays = parseInt($('#set_ddclear').value) || 21;
  pcAmounts();   // ensure the amounts list exists; it's the source of truth for amount
  try {
    await saveConfig('Update paycheck settings');
    toast('Paycheck settings saved');
  } catch(e) {
    toast('Error: ' + e.message);
  }
}

// Add / remove a take-home amount that takes effect on a date.
export async function addPaycheckAmount(){
  const from = $('#pa_from').value;
  const amount = parseMoney($('#pa_amount').value);
  if(!from || amount == null){ toast('Pick an effective date and amount'); return; }
  const pc = config.paycheck || (config.paycheck = {});
  const arr = pcAmounts();
  const existing = arr.find(e => e.from === from);
  if(existing) existing.amount = amount; else arr.push({ from, amount });
  arr.sort((a, b) => a.from.localeCompare(b.from));
  pc.amount = arr[arr.length - 1].amount;   // keep legacy field = latest
  try { await saveConfig('Update paycheck amount'); render_settings(); toast('Saved'); }
  catch(e){ toast('Error: ' + e.message); }
}
export async function removePaycheckAmount(i){
  const arr = pcAmounts();
  if(arr.length <= 1){ toast('Keep at least one amount'); return; }
  if(!await confirmModal('Remove this paycheck amount?', 'Remove', true)) return;
  arr.splice(i, 1);
  config.paycheck.amount = arr[arr.length - 1].amount;
  try { await saveConfig('Remove paycheck amount'); render_settings(); }
  catch(e){ toast('Error: ' + e.message); }
}

// People list (drives every Person dropdown).
export async function addPerson(){
  const v = ($('#new_person').value || '').trim();
  if(!v) return;
  if(!config.people) config.people = [];
  if(config.people.includes(v)){ toast('Already in the list'); return; }
  config.people.push(v);
  try { await saveConfig('Add person: ' + v); render_settings(); toast(v + ' added'); }
  catch(e){ toast('Error: ' + e.message); }
}
export async function removePerson(p){
  if(!await confirmModal('Remove "' + p + '"? Existing accounts keep their label, but you won\'t be able to pick this person for new ones.', 'Remove', true)) return;
  config.people = (config.people || []).filter(x => x !== p);
  try { await saveConfig('Remove person: ' + p); render_settings(); }
  catch(e){ toast('Error: ' + e.message); }
}

// Runs the data repo's daily-alert workflow now, which sends a test email even
// on a day with nothing new.
export async function testNotification(){
  if(STORE.mode !== 'github' || !LS.token || !LS.repo){ toast('Connect GitHub sync first'); return; }
  try {
    const r = await fetch(`${API}/repos/${LS.repo}/actions/workflows/daily-alert.yml/dispatches`, {
      method: 'POST', headers: ghHeaders(),
      body: JSON.stringify({ ref: await dataBranch(), inputs: { test: 'true' } })
    });
    if(r.status === 204){ toast('Test email on its way. Check your inbox in a minute or two'); }
    else { const j = await r.json().catch(() => ({})); toast('Could not send the test: ' + (j.message || ('HTTP ' + r.status))); }
  } catch(e){ toast('Error: ' + e.message); }
}
