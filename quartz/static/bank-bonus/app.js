/* =========================================================================
   Bank Bonus Tracker. index.html is the page; this module starts the app and
   holds the click table. The rest is in one module per part, listed below in
   source order: store (saved keys and the shared data), ui, sync (GitHub and
   saving), load (tabs and loading), rules (deadlines, ranking, the plan), hood
   (the plan window and explainers), steps, opening, today, accounts, offers,
   paycheck (paychecks and direct deposit planning), calendar, settings
   (reports, settings, backup) and detail (the account screen).
   Keep the import './x.js' lines one to a line and in that order:
   tools/app_loader.js in bank-bonuses joins the modules back up in that order
   to run the app's rules in Node.
   By default all data lives in this browser (localStorage). Optional GitHub
   sync stores it in the user's own private repo via their own token.
   ========================================================================= */

/* ---- Shared helpers (GAP-W5, #111) ----------------------------------------
   This is a module so it can import them. That only became possible once the
   inline on*= handlers were gone (GAP-W4, #112): a module's top-level names
   are not globals, so an `onclick="setPersonFilter(...)"` in the markup could
   not have found `setPersonFilter`.

   The local esc() this replaces did NOT escape the single quote; the shared
   one does. Read shared/text.js before reaching for it in a new place — it is
   safe for text and for quoted attribute values, and is NOT a fix for putting
   data inside an inline handler.

   starter-offers.js stays a classic script in index.html: it is
   parser-blocking, so its global is set before this deferred module runs. ---- */
import { esc } from '/static/shared/text.js';
import './store.js';
import './ui.js';
import './sync.js';
import './load.js';
import './rules.js';
import './hood.js';
import './steps.js';
import './opening.js';
import './today.js';
import './accounts.js';
import './offers.js';
import './paycheck.js';
import './calendar.js';
import './settings.js';
import './detail.js';
import { offers } from './store.js';
import { applyTheme, el, holdPlace, markPlace, reformatMoney, showShortcuts, toggleTheme } from './ui.js';
import { disconnectGitHub, reportSaveError, syncNow } from './sync.js';
import { init, show } from './load.js';
import { ignoreOffer, showFloat, togglePlanInclude, unignoreOffer } from './rules.js';
import { openPlan, showHowItWorks } from './hood.js';
import { addPurchase, markDeclined, markStep, setDDMethod, undoStep } from './steps.js';
import { approveApplied, declineApplied, futureReminders, openChecklist, snoozeStep } from './opening.js';
import { markReminderDone, nudgeOnOpen } from './today.js';
import { addAccount, openPlanned, quickUpdateDate, setPersonFilter, setSearchFilter, setStatusFilter } from './accounts.js';
import { addOffer, addWaiverRow, deleteOffer, editOffer, editReopenRule, editTimeTotal, promoteOffer, removeWaiverRow, waiverTypeChange } from './offers.js';
import { backToCalendar, calDay, calJumpUpcoming, calNav, calToday, shiftMonth, showCalTotalDD, showOverAllocated } from './calendar.js';
import { addPaycheckAmount, addPerson, enableNotifications, exportData, importData, removePaycheckAmount, removePerson, restoreVersion, saveMe, savePaycheckSettings, saveRankingSettings, saveSettings, saveState, setReportPerson, showToken, testNotification } from './settings.js';
import { addDD, addReminder, autosaveDetail, backFromDetail, closeAccountDetail, deleteAccountDetail, deleteDD, deleteReminder, detailMore, editAccount, moveToOffers, onStatusSelectChange, saveAccountDetail, setDetailTab, suggestDD, toggleAddDD, toggleAddReminder, toggleEditTerms, toggleReminderDetail, toggleTask, transferMoney } from './detail.js';

// Initialize — apply theme, then load (local-first; no sign-in round-trip).
// Once data is in, fire the on-open badge + notification nudge.
(async ()=>{
  applyTheme();
  await init();
  nudgeOnOpen();
})();

/* ---------- Click dispatch: why there are no inline handlers here ----------
   Every control's behaviour is bound here rather than in an on* attribute.

   A browser HTML-decodes an event-handler attribute BEFORE parsing its
   contents as JavaScript, so escaping a value on its way into one cannot make
   it safe: turn ' into &#39; and the decode turns it back into a quote, and a
   person name or account id that closes the quote and adds a comma expression
   runs on click. All five apps are served from one origin and share one
   localStorage, so a value that reaches script here also hands over grocery's
   and pool's GitHub tokens.

   In a data-* attribute esc() genuinely does close the hole, because the value
   stays data and is never parsed as code. Action names resolve through the
   fixed table below rather than off `window`, so even a data-action carrying a
   hostile name can only reach something listed here.

   Every action is called as (el, a1, a2). Taking the element as the first
   argument is what replaces `this`, and it keeps one shape for all of them. */
const ACTIONS = {
  // Values arrive as text, so anything numeric is coerced. calNav matters
  // most: shiftMonth does `m += delta`, and "7" + "1" is "71", not 8.
  calNav: (el, delta) => calNav(Number(delta)),
  deleteDD: (el, i) => deleteDD(Number(i)),
  removePaycheckAmount: (el, i) => removePaycheckAmount(Number(i)),

  // Read off the element, where the attribute used to say `this`.
  reformatMoney: (el) => reformatMoney(el),
  importData: (el) => importData(el),
  saveMe: (el) => saveMe(el.value),
  saveState: (el) => saveState(el.value),
  onStatusSelectChange: (el) => onStatusSelectChange(el),
  setSearchFilter: (el, tab) => setSearchFilter(tab, el.value),
  quickUpdateDate: (el, id, field) => quickUpdateDate(id, field, el.value),

  // Were multi-statement or expression handlers; now each has a name.
  openImportPicker: () => document.getElementById('importFile').click(),

  show: (el, tab) => show(tab),
  editAccount: (el, id) => editAccount(id),
  addAccount: (el, status) => addAccount(status),
  openPlanned: (el, id) => openPlanned(id),
  promoteOffer: (el, id, status) => promoteOffer(id, status),
  openOffer: (el, id, person) => openChecklist(id, person || undefined),
  snoozeStep: (el, id, step) => snoozeStep(el, id, step),
  approveApplied: (el, id) => approveApplied(el, id),
  declineApplied: (el, id) => declineApplied(el, id),
  futureReminders: (el, id) => futureReminders(id),
  ignoreOffer: (el, id, person) => ignoreOffer(id, person || null),
  unignoreOffer: (el, id, person) => unignoreOffer(id, person || null),
  togglePlanInclude: (el, id) => togglePlanInclude(id),
  addOfferLink: (el, id) => editOffer(id, 'link'),
  addWaiverRow: () => addWaiverRow(),
  removeWaiverRow: (el, i) => removeWaiverRow(i),
  waiverTypeChange: (el, i) => waiverTypeChange(el, i),
  editReopenRule: (el) => editReopenRule(el),
  editTimeTotal: () => editTimeTotal(),
  deleteOffer: (el, id) => deleteOffer(id),
  editOffer: (el, id) => editOffer(id),
  openPlan: () => openPlan(),
  showHowItWorks: () => showHowItWorks(),
  showFloat: () => showFloat(),
  markReminderDone: (el, accountId, id) => markReminderDone(el, accountId, id),
  setPersonFilter: (el, tab, person) => setPersonFilter(tab, person),
  setStatusFilter: (el, status) => setStatusFilter(status),
  setReportPerson: (el, person) => setReportPerson(person),
  removePerson: (el, person) => removePerson(person),
  calDay: (el, iso) => calDay(iso),
  toggleTask: (el, key) => toggleTask(key),
  markStep: (el, id, step) => markStep(el, id, step),
  undoStep: (el, id, step) => undoStep(el, id, step),
  addPurchase: (el, id, n) => addPurchase(el, id, n),
  setDDMethod: (el, id) => setDDMethod(el, id),
  markDeclined: () => markDeclined(),
  toggleReminderDetail: (el, id) => toggleReminderDetail(id),
  deleteReminder: (el, id) => deleteReminder(id),

  addOffer: () => addOffer(),
  addPerson: () => addPerson(),
  addReminder: () => addReminder(),
  addDD: () => addDD(),
  addPaycheckAmount: () => addPaycheckAmount(),
  suggestDD: () => suggestDD(),
  saveAccountDetail: () => saveAccountDetail(),
  closeAccountDetail: () => closeAccountDetail(),
  deleteAccountDetail: () => deleteAccountDetail(),
  moveToOffers: () => moveToOffers(),
  detailTab: (el, t) => setDetailTab(t),
  editDetailTerms: () => toggleEditTerms(),
  toggleAddReminder: () => toggleAddReminder(),
  toggleAddDD: () => toggleAddDD(),
  autosaveDetail: () => autosaveDetail(),
  detailMore: () => detailMore(),
  transferMoney: () => transferMoney(),
  saveSettings: () => saveSettings(),
  savePaycheckSettings: () => savePaycheckSettings(),
  saveRankingSettings: () => saveRankingSettings(),
  testNotification: () => testNotification(),
  enableNotifications: () => enableNotifications(),
  exportData: () => exportData(),
  disconnectGitHub: () => disconnectGitHub(),
  toggleTheme: () => toggleTheme(),
  showShortcuts: () => showShortcuts(),
  showCalTotalDD: () => showCalTotalDD(),
  showOverAllocated: () => showOverAllocated(),
  calJumpUpcoming: () => calJumpUpcoming(),
  calToday: () => calToday(),
  backToCalendar: () => backToCalendar(),
  backFromDetail: () => backFromDetail(),
  reloadApp: () => reloadApp(),
  syncNow: () => syncNow(),
  showToken: () => showToken(),
  restoreVersion: () => restoreVersion(),
};

// One listener per event type the markup uses. `data-stop` and `data-prevent`
// carry what the old compound handlers did before their call.
function dispatch(attr, e) {
  // closest(), not e.target: several controls wrap an icon or a <span>, so the
  // event lands on a child and a target-only check would silently do nothing.
  const el = e.target.closest('[' + attr + '], [data-stop], [data-prevent]');
  if (!el) return;
  if (el.hasAttribute('data-stop')) e.stopPropagation();
  if (el.hasAttribute('data-prevent')) e.preventDefault();
  const name = el.getAttribute(attr);
  if (!name) return;
  const fn = ACTIONS[name];
  if (typeof fn !== 'function') return;
  // A tap inside a tab keeps the tapped card where it is through the redraw
  // (markPlace in ui.js). Changing tabs is left alone.
  const place = attr === 'data-action' && name !== 'show' ? markPlace(el.closest('.section'), el) : null;
  const r = fn(el, el.getAttribute('data-a1'), el.getAttribute('data-a2'));
  if(place){
    holdPlace(place);
    requestAnimationFrame(() => holdPlace(place));
    // After a dialog the action opened closes, and the redraw that follows it.
    if(r && typeof r.then === 'function') r.then(() => requestAnimationFrame(() => holdPlace(place)), () => {});
  }
  if(r && typeof r.catch === 'function') r.catch(reportSaveError);
}

document.addEventListener('click', (e) => dispatch('data-action', e));
document.addEventListener('change', (e) => dispatch('data-change', e));
document.addEventListener('input', (e) => dispatch('data-input', e));
document.addEventListener('keydown', (e) => {
  if (e.key !== 'Enter') return;
  dispatch('data-enter', e);
});
// blur does not bubble; its capturing phase does.
document.addEventListener('blur', (e) => dispatch('data-blur', e), true);

// Offline support. Was its own inline script; it lives here now so the page
// can run with a content policy that allows no inline script at all.
// A page that was already running under a service worker gets a new one when
// a new version is deployed (each deploy changes sw.js). The new worker takes
// over at once, so say so and offer a reload instead of leaving the old code
// on screen until the next open. The first visit also changes controller,
// which is why it only counts when there was one before.
if ('serviceWorker' in navigator) {
  const hadController = !!navigator.serviceWorker.controller;
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (hadController) showUpdateReady();
  });
  navigator.serviceWorker.register('/static/bank-bonus/sw.js', { scope: '/static/bank-bonus/' })
    .then(reg => {
      // An app left open for days still finds a new version when it comes back.
      document.addEventListener('visibilitychange', () => {
        if (document.visibilityState === 'visible') reg.update().catch(() => {});
      });
    })
    .catch(() => {});
}

// Reload into the newest version: get it first, or the page would come back
// from the old copy this device keeps for opening offline.
async function reloadApp(){
  try {
    const reg = await navigator.serviceWorker.getRegistration('/static/bank-bonus/');
    if(reg){
      const swapped = new Promise(r => { navigator.serviceWorker.addEventListener('controllerchange', r, {once: true}); setTimeout(r, 4000); });
      await reg.update();
      if(reg.installing || reg.waiting) await swapped;
    }
  } catch(_){}
  location.reload();
}

function showUpdateReady(){
  const bar = document.getElementById('updateBar');
  if (bar) bar.hidden = false;
}
