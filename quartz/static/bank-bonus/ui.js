// Bank Bonus Tracker: ui.js, one part of the app (app.js starts it).
import { esc } from '/static/shared/text.js';
import { accounts, config, offers } from './store.js';
import { show } from './load.js';
import { addAccount } from './accounts.js';
import { addOffer } from './offers.js';
import { backFromDetail, saveAccountDetail } from './detail.js';

// --------- UI helpers ---------
export const $ = sel => document.querySelector(sel);
export const $$ = sel => document.querySelectorAll(sel);
export const el = (tag, attrs={}, html='') => {
  const e = document.createElement(tag);
  for(const k in attrs) e.setAttribute(k, attrs[k]);
  if(html !== '') e.innerHTML = html;
  return e;
};
export const money = n => (n == null || isNaN(n)) ? '—' : '$' + Number(n).toLocaleString('en-US', {minimumFractionDigits: 2, maximumFractionDigits: 2});
// Money INPUT helpers: format with thousands separators (no forced decimals) for
// display in a text field, and parse back to a number tolerating "$" and commas.
export function parseMoney(str){
  if(str == null) return null;
  const c = String(str).replace(/[^0-9.\-]/g, '');
  if(c === '' || c === '-' || c === '.') return null;
  const n = parseFloat(c);
  return isNaN(n) ? null : n;
}
export function fmtMoneyInput(v){
  if(v == null || v === '') return '';
  const n = Number(v);
  if(isNaN(n)) return '';
  return n.toLocaleString('en-US', {minimumFractionDigits: 0, maximumFractionDigits: 2});
}
export function reformatMoney(elm){ const n = parseMoney(elm.value); elm.value = (n == null ? '' : fmtMoneyInput(n)); }
// "Today" in the user's configured timezone (not the browser/UTC day), so
// date-based alerts don't roll over a day early/late.
export function todayISO(){
  const tz = (typeof config !== 'undefined' && config && config.timezone) || 'America/New_York';
  try {
    return new Intl.DateTimeFormat('en-CA', {timeZone: tz, year:'numeric', month:'2-digit', day:'2-digit'}).format(new Date());
  } catch(e) {
    return new Date().toISOString().split('T')[0];
  }
}
// Shift an ISO date by N days (anchored at noon UTC to dodge DST edges).
// Dates go through a day number, each kept once worked out: the plan shifts and
// compares dates millions of times.
export const shiftMemo = new Map(), dayMemo = new Map();
export function dayNum(iso){
  let v = dayMemo.get(iso);
  if(v === undefined){
    v = Math.floor(Date.parse(iso + 'T12:00:00Z') / 86400000);
    if(dayMemo.size > 20000) dayMemo.clear();
    dayMemo.set(iso, v);
  }
  return v;
}
export function isoOfDay(n){
  let v = shiftMemo.get(n);
  if(v === undefined){
    v = new Date(n * 86400000 + 43200000).toISOString().split('T')[0];
    if(shiftMemo.size > 20000) shiftMemo.clear();
    shiftMemo.set(n, v);
  }
  return v;
}
export function shiftISO(iso, days){ return isoOfDay(dayNum(iso) + Math.trunc(days)); }
// Format a stored ISO date (YYYY-MM-DD) for DISPLAY as MM/DD/YY. Storage and
// all date math stay ISO; this only affects what the user sees. Returns ''
// for empty/invalid input so callers can fall back to a placeholder.
export function fmtDate(iso){
  if(!iso) return '';
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso);
  if(!m) return iso;
  return m[2] + '/' + m[3] + '/' + m[1].slice(2);
}

// A short message at the bottom. With a label it carries one button (Undo,
// Retry). The next toast replaces it, button and all.
export function toast(msg, ms = 2600, label, fn){
  const t = $('#toast');
  t.textContent = msg;
  if(label){
    const b = document.createElement('button');
    b.type = 'button'; b.className = 'toast-btn'; b.textContent = label;
    b.addEventListener('click', () => { t.classList.remove('show'); fn(); });
    t.appendChild(b);
  }
  t.classList.add('show');
  clearTimeout(t._t);
  t._t = setTimeout(() => t.classList.remove('show'), ms);
}
// A message that stays until it's dealt with (an expired token, an old app).
// One at a time; notice(null) clears it.
export function notice(msg, label, action){
  const bar = $('#noticeBar');
  if(!bar) return;
  bar.hidden = !msg;
  if(!msg) return;
  bar.innerHTML = `<span>${esc(msg)}</span><button>${esc(label)}</button>`;
  bar.lastElementChild.dataset.action = action;
}
// Whether a field was changed since it was drawn, or since it was last read.
// Only changed fields are written back, so a form drawn before a change from
// another device arrived can't put the old value back over it.
export function edited(f){
  const was = f.dataset.was !== undefined ? f.dataset.was
    : f.tagName === 'SELECT' ? ([...f.options].find(o => o.defaultSelected) || f.options[0] || {}).value : f.defaultValue;
  if(f.value === was) return false;
  f.dataset.was = f.value;
  return true;
}

// --------- Theme (light / dark) ---------
export const THEME_ICON = {
  sun: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" aria-hidden="true"><circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/></svg>',
  moon: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20 14.5A8 8 0 0 1 9.5 4a8 8 0 1 0 10.5 10.5z"/></svg>',
};
export function applyTheme(){
  const stored = localStorage.getItem('bb_theme');
  const dark = stored ? stored === 'dark'
    : (window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches);
  document.documentElement.setAttribute('data-theme', dark ? 'dark' : 'light');
  const btn = $('#themeBtn');
  if(btn){ btn.innerHTML = dark ? THEME_ICON.sun : THEME_ICON.moon; btn.setAttribute('aria-label', dark ? 'Use light theme' : 'Use dark theme'); }
}
export function toggleTheme(){
  const dark = document.documentElement.getAttribute('data-theme') === 'dark';
  localStorage.setItem('bb_theme', dark ? 'light' : 'dark');
  applyTheme();
}

// --------- Status pills & person tokens ---------
export function statusPill(status){
  const s = (status||'').toLowerCase();
  const cls = s==='open'?'pill-open':s==='closed'||s==='declined'?'pill-closed':'pill-planned';
  return `<span class="pill ${cls}">${esc(s||'—')}</span>`;
}
// Stable color per person name, so each person reads as the same chip everywhere.
export const PERSON_PALETTE = ['#0969da','#1a7f37','#9a3fb0','#bc4c00','#0a7ea3','#a8431e','#6e40c9','#2d7d46'];
export function personColor(name){
  let h = 0; const s = String(name||'');
  for(let i=0;i<s.length;i++) h = (h*31 + s.charCodeAt(i)) >>> 0;
  return PERSON_PALETTE[h % PERSON_PALETTE.length];
}
export function personChip(name){
  if(!name) return '';
  const initial = String(name).trim().charAt(0).toUpperCase() || '?';
  return `<span class="person-chip"><span class="person-dot" style="background:${personColor(name)}">${esc(initial)}</span>${esc(name)}</span>`;
}

// --------- Current visible tab helpers (for keyboard shortcuts) ---------
export function currentTab(){
  const s = document.querySelector('.section.active');
  return s ? s.id.replace('section-','') : '';
}
// Close every open dialog, as if cancelled. Used when saved data replaces what
// was on screen: a dialog left open would be working on records that are gone.
export function closeModals(){ document.querySelectorAll('.modal-ov:not([data-closing])').forEach(o => o._esc && o._esc()); }
export function modalOpen(){ return !!document.querySelector('.modal-ov:not([data-closing])'); }

// --------- Keyboard shortcuts ---------
export const TAB_KEYS = {'t':'today','a':'active','p':'planned','o':'offers','c':'calendar','r':'reports','s':'settings'};
export function showShortcuts(){
  modal(`<p><strong>Keyboard shortcuts</strong></p>
    <table class="sc-table" style="width:100%;font-size:13px">
      <tr><td><kbd>T</kbd><kbd>A</kbd><kbd>P</kbd><kbd>O</kbd><kbd>C</kbd><kbd>R</kbd><kbd>S</kbd></td><td>Go to Today, Accounts, Planned accounts, Offers, Calendar, Reports, Settings</td></tr>
      <tr><td><kbd>n</kbd></td><td>New account (Accounts) or offer (Offers)</td></tr>
      <tr><td><kbd>s</kbd></td><td>Save now (an account saves as you go)</td></tr>
      <tr><td><kbd>e</kbd></td><td>Edit — focus the first field (while editing an account)</td></tr>
      <tr><td><kbd>/</kbd></td><td>Focus the search box (Accounts)</td></tr>
      <tr><td><kbd>Esc</kbd></td><td>Exit a text field, close a dialog, or go back from an account</td></tr>
      <tr><td><kbd>?</kbd></td><td>Show this help</td></tr>
    </table>
    <div class="row" style="margin-top:8px;justify-content:flex-end"><button data-mval="ok">Got it</button></div>`);
}
document.addEventListener('keydown', e => {
  if(e.metaKey || e.ctrlKey || e.altKey) return;
  const activeTag = (document.activeElement && document.activeElement.tagName) || '';
  const inInput = activeTag === 'INPUT' || activeTag === 'TEXTAREA' || activeTag === 'SELECT';
  // Escape: blur focused input first; if nothing focused, close modal or go back.
  if(e.key === 'Escape'){
    if(inInput && !modalOpen()){ document.activeElement.blur(); return; }
    if(modalOpen()){ const o = document.querySelector('.modal-ov:not([data-closing])'); if(o && o._esc) o._esc(); return; }
    if(currentTab() === 'detail'){ backFromDetail(); }
    return;
  }
  // Don't hijack keys while typing or while a dialog is open.
  if(inInput || modalOpen()) return;

  const tab = currentTab();
  // Tab nav keys (TAPOCRS). In detail view, 's' means save — don't switch tabs.
  if(TAB_KEYS[e.key] && !(tab === 'detail' && (e.key === 's' || e.key === 'e'))){ show(TAB_KEYS[e.key]); return; }
  if(e.key === '?'){ showShortcuts(); return; }
  if(e.key === 'n'){
    if(tab === 'offers') addOffer();
    else if(tab === 'active' || tab === 'planned') addAccount(tab === 'active' ? 'open' : 'planned');
    return;
  }
  if(e.key === '/' && (tab === 'active' || tab === 'planned')){
    const s = document.querySelector(`#section-${tab} .search-input`); if(s){ e.preventDefault(); s.focus(); }
    return;
  }
  if(tab === 'detail'){
    if(e.key === 's'){ e.preventDefault(); saveAccountDetail(); }
    else if(e.key === 'e'){ const f = document.querySelector('#section-detail input, #section-detail select, #section-detail textarea'); if(f){ e.preventDefault(); f.focus(); } }
  }
});

// ---- Keep the screen still (Isaiah, Dec 6) ----
// An action redraws its whole tab, and anything above that grows or shrinks
// pushes the rest up or down. iPhone Safari doesn't correct for that the way
// Chrome does, so the app does: before an action it notes where the card you
// tapped (and the two after it) sit on screen, and after the redraw it scrolls
// so the same card is in the same place, or the next one if it went away.
// Ignoring several offers in a row then never moves the list under your finger.
function topCards(section){
  return [...section.querySelectorAll('.card')].filter(c => !c.parentElement.closest('.card') && c.offsetParent !== null);
}
function cardKey(c){
  if(c.dataset.key) return c.dataset.key;
  const inner = c.querySelector('[data-a1]');
  const title = c.querySelector('.card-title, .card-header, .acct-name');
  return [c.dataset.action, c.dataset.a1, c.dataset.person, inner && inner.dataset.a1, inner && inner.dataset.a2,
    title && title.textContent.trim().slice(0, 80)].join('|');
}
// Where things sit now: the cards from the one holding `from` (or, with none,
// the first one showing under the top bar), with their keys and positions.
export function markPlace(section, from){
  if(!section) return null;
  const cards = topCards(section);
  const bar = document.getElementById('appbar');
  const edge = bar ? bar.getBoundingClientRect().bottom : 0;
  const i = from ? cards.findIndex(c => c.contains(from)) : cards.findIndex(c => c.getBoundingClientRect().bottom > edge);
  if(i < 0) return null;
  return {section, y: window.scrollY, marks: cards.slice(i, i + 3).map(c => ({key: cardKey(c), top: c.getBoundingClientRect().top}))};
}
// Put the first of those cards still on screen back where it was. Does nothing
// once the tab has changed, while a dialog pins the page, or if you scrolled.
export function holdPlace(p){
  if(!p || !p.section.isConnected || !p.section.classList.contains('active')) return;
  if(document.documentElement.classList.contains('scroll-locked') || window.scrollY !== p.y) return;
  const byKey = new Map();
  topCards(p.section).forEach(c => { const k = cardKey(c); if(!byKey.has(k)) byKey.set(k, c); });
  // The tapped card back in its place; if it went (ignored, moved to another
  // list), the next one that's still here takes that place.
  const want = p.marks[0].top;
  for(const m of p.marks){
    const c = byKey.get(m.key);
    if(!c) continue;
    const d = Math.round(c.getBoundingClientRect().top - want);
    if(d) window.scrollBy(0, d);
    p.y = window.scrollY;
    return;
  }
}
// Run a redraw of the open tab without moving what you're looking at.
export function steady(fn){
  const s = document.querySelector('.section.active');
  const p = markPlace(s, null);
  const r = fn();
  holdPlace(p);
  return r;
}

// Background scroll lock while any dialog or popover is open. overflow:hidden
// alone doesn't hold on iPhone (the Home Screen app keeps scrolling the page),
// so the body is pinned in place at its scroll position and put back on close.
let scrollLocks = 0, lockedY = 0;
export function lockScroll(){
  if(scrollLocks++ > 0) return;
  lockedY = window.scrollY;
  const b = document.body.style;
  b.position = 'fixed'; b.top = `-${lockedY}px`; b.left = '0'; b.right = '0'; b.width = '100%'; b.overflow = 'hidden';
  document.documentElement.classList.add('scroll-locked');
}
export function unlockScroll(){
  if(scrollLocks === 0 || --scrollLocks > 0) return;
  const b = document.body.style;
  b.position = ''; b.top = ''; b.left = ''; b.right = ''; b.width = ''; b.overflow = '';
  document.documentElement.classList.remove('scroll-locked');
  window.scrollTo(0, lockedY);
}
// Native popovers (the "i" quote bubbles) lock too while open.
document.addEventListener('toggle', e => {
  if(!(e.target instanceof HTMLElement) || !e.target.hasAttribute('popover')) return;
  if(e.newState === 'open'){ e.target._locked = true; lockScroll(); }
  else if(e.target._locked){ e.target._locked = false; unlockScroll(); }
}, true);

export function modal(innerHtml){
  return new Promise(resolve => {
    // A dialog chained straight after another: the closed one is still in the
    // page for a macrotask (see close below). Its caller has already read it.
    document.querySelectorAll('.modal-ov[data-closing]').forEach(x => x.remove());
    const o = el('div', {class:'modal-ov'});
    // Every dialog gets a close button that stays in view while its content
    // scrolls: a tall one (the opening plan) leaves little backdrop to tap.
    o.innerHTML = `<div class="modal-card" role="dialog" aria-modal="true"><div class="modal-top"><button type="button" class="modal-x" aria-label="Close dialog" title="Close">×</button></div>${innerHtml}</div>`;
    // Detach AFTER the caller has resumed, not before. Callers that collect
    // input (addAccount, addOffer) read their fields on the line after
    // `await modal(...)`; removing the overlay here left them reading `.value`
    // off null, which threw and silently created nothing. Hide it now so the
    // UI still responds instantly, resolve (the caller resumes as a microtask,
    // fields still attached), then remove on the next macrotask.
    const close = (val) => {
      if(o._done) return;
      o._done = true;
      o.style.visibility = 'hidden';
      o.style.pointerEvents = 'none';
      // It stays in the DOM for one macrotask (above), so mark it: modalOpen()
      // and the Esc handler must not find this closed overlay and treat a
      // chained modal's Escape as already handled.
      o.setAttribute('data-closing', '');
      unlockScroll();
      resolve(val);
      setTimeout(() => o.remove(), 0);
    };
    o._esc = () => close(null);   // let the global Esc handler cancel this modal
    o.addEventListener('click', e => { if(e.target===o) close(null); });
    document.body.appendChild(o);
    lockScroll();
    const focusEl = o.querySelector('[autofocus]') || o.querySelector('input, select, textarea');
    // Only if focus hasn't already moved into the dialog: a late focus() would
    // pull a fast typist (or a test) back to the first field mid-entry.
    // Not on touch screens: focusing a field there pops the keyboard or a
    // date picker over the dialog before you've read it.
    const touch = window.matchMedia && matchMedia('(pointer: coarse)').matches;
    if(focusEl && !touch) setTimeout(() => { if(!o.contains(document.activeElement)) focusEl.focus(); }, 30);
    o.querySelectorAll('[data-mval]').forEach(b => b.addEventListener('click', () => close(b.getAttribute('data-mval'))));
    o.querySelectorAll('[data-mcancel]').forEach(b => b.addEventListener('click', () => close(null)));
    o.querySelector('.modal-x').addEventListener('click', () => close(null));
  });
}

// The last argument is either true for a red button, or the label of the no button.
export function confirmModal(message, okLabel='OK', last=false){
  const danger = last === true, no = typeof last === 'string' ? last : 'Cancel';
  return modal(`<p style="margin:0 0 14px">${esc(message)}</p>
    <div class="row"><button class="sec" data-mcancel>${esc(no)}</button><button class="${danger?'danger':''}" data-mval="yes">${esc(okLabel)}</button></div>`)
    .then(v=>v==='yes');
}

export function uid(p){ return p + '_' + Math.floor(Date.now()/1000) + '_' + Math.random().toString(36).slice(2,6); }
export function b64encode(str){ return btoa(unescape(encodeURIComponent(str))); }
export function b64decode(b64){ return decodeURIComponent(escape(atob(b64))); }
