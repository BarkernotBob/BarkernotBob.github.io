// Bank Bonus Tracker: backup.js, one part of the app (app.js starts it).
// For someone who keeps everything on this device: a backup file, a reminder
// to make one, and getting an iPhone onto the Home Screen, where Safari won't
// clear it. Synced to GitHub, none of this shows.
import { STORE, accounts, config, offers } from './store.js';
import { $, fmtDate, shiftISO, toast, todayISO } from './ui.js';
import { DATA_VERSION } from './load.js';

const BKEY = 'bb_backup', BACKUP_EVERY = 30;   // days
const lastBackup = () => { try { return JSON.parse(localStorage.getItem(BKEY) || '{}') || {}; } catch(_){ return {}; } };
const keepBackup = b => { try { localStorage.setItem(BKEY, JSON.stringify(b)); } catch(_){} };
// Changes when anything a person entered does. The deal list's updates don't count.
function enteredSum(){
  const s = JSON.stringify([accounts, config, offers.map(o => [o.id, o.status, o.myNotes, o.typedFields, o.time])]);
  let h = 5381;
  for(let i = 0; i < s.length; i++) h = (h * 33 ^ s.charCodeAt(i)) >>> 0;
  return h;
}
// What's here is also in a file now: just saved to one, or opened from one.
export function noteBackup(){ keepBackup({at: todayISO(), sum: enteredSum()}); }
export function backupDue(today = todayISO()){
  if(STORE.mode === 'github' || !accounts.length) return false;
  const b = lastBackup();
  if(b.later && b.later > today) return false;
  return !b.at || (b.at <= shiftISO(today, -BACKUP_EVERY) && b.sum !== enteredSum());
}
export const lastBackupText = () => { const {at} = lastBackup(); return at ? ` Last backup: ${fmtDate(at)}.` : ''; };

// An iPhone or iPad with the page open in a browser. What's entered there can
// be cleared, and doesn't come along to the Home Screen app.
export function onPhoneTab(){
  const ios = /iPhone|iPad|iPod/.test(navigator.userAgent) || (/Macintosh/.test(navigator.userAgent) && navigator.maxTouchPoints > 1);
  return ios && STORE.mode !== 'github' && !navigator.standalone && !matchMedia('(display-mode: standalone)').matches;
}
export const IPHONE_STEPS = '<ol class="token-steps"><li>Open this page in Safari.</li><li>Tap Share. On newer iPhones it is in the menu beside the web address.</li><li>Tap Add to Home Screen, then Add. It can be under View More.</li><li>Open it from the new icon from now on.</li></ol>';

// On Today, once there's an account to lose.
export function keepSafeHTML(){
  if(STORE.mode === 'github' || !accounts.length) return '';
  if(onPhoneTab()) return `<div class="list keep-card"><h2>Move this to your Home Screen</h2>
    <p class="soft">The browser can erase what you've entered here. Save a backup, put the app on your Home Screen, then open it there and tap I have a backup.</p>
    <div class="set-btns"><button data-action="exportData">Save a backup</button><button class="sec" data-action="showInstall">Show me how</button></div></div>`;
  if(!backupDue()) return '';
  return `<div class="list keep-card"><h2>Save a backup</h2>
    <p class="soft">What you've entered is only on this device. A backup file brings it back if the device is lost or cleared.</p>
    <div class="set-btns"><button data-action="exportData">Save a backup</button><button class="sec" data-action="backupLater">Later</button></div></div>`;
}
// Answered: the card stays where it is until Today is next drawn, so nothing moves.
function answerCard(text){
  const card = $('#section-today .keep-card');
  if(!card || onPhoneTab()) return;
  card.style.minHeight = card.offsetHeight + 'px';
  card.querySelector('p').textContent = text;
  card.classList.add('answered');
}
export function backupLater(){
  keepBackup({...lastBackup(), later: shiftISO(todayISO(), 7)});
  answerCard("You'll be asked again in a week.");
}

export async function exportData(){
  const name = `bank-bonus-backup-${todayISO()}.json`;
  const file = new File([JSON.stringify({ config, accounts, offers, exportedFrom: 'bank-bonus-tracker', version: DATA_VERSION }, null, 2)], name, {type: 'application/json'});
  let said = 'Backup downloaded';
  // On a phone the share sheet can put it in Files or iCloud Drive.
  let shared = false;
  if(matchMedia('(pointer: coarse)').matches && navigator.canShare && navigator.canShare({files: [file]})){
    try { await navigator.share({files: [file]}); shared = true; said = 'Backup saved'; }
    catch(e){ if(e.name === 'AbortError'){ toast('No backup saved'); return; } }
  }
  if(!shared){
    const a = document.createElement('a');
    a.href = URL.createObjectURL(file);
    a.download = name;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  }
  noteBackup();
  answerCard('Saved. You\'ll be asked again in a month if anything changes.');
  toast(said);
}
