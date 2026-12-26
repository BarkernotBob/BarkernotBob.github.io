// Bank Bonus Tracker: ui.js, one part of the app (app.js starts it).
import { esc } from '/static/shared/text.js';
import { config } from './store.js';
import { show } from './load.js';
import { addAccount, openSearch } from './accounts.js';
import { addOffer } from './offers.js';
import { backFromDetail } from './detail.js';

// --------- UI helpers ---------
export const $ = sel => document.querySelector(sel);
export const $$ = sel => document.querySelectorAll(sel);
export const el = (tag, attrs={}, html='') => {
  const e = document.createElement(tag);
  for(const k in attrs) e.setAttribute(k, attrs[k]);
  if(html !== '') e.innerHTML = html;
  return e;
};
// Whole dollars drop the cents: $500, but $4.95.
export const money = n => (n == null || isNaN(n)) ? '' : (n < 0 ? '-' : '') + '$' + Math.abs(Number(n)).toLocaleString('en-US', {minimumFractionDigits: 2, maximumFractionDigits: 2}).replace(/\.00$/, '');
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
// Dates are stored as YYYY-MM-DD and shown in words: "January 12", with the
// year only when that isn't the nearest January 12. `short` is "Jan 12".
// Returns '' for an empty date so callers can fall back.
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
export function fmtDate(iso, short){
  if(!iso) return '';
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso);
  if(!m || !MONTHS[m[2] - 1]) return iso;
  const near = Math.abs(dayNum(m[0]) - dayNum(todayISO())) < 183;
  const mon = MONTHS[m[2] - 1];
  return (short ? mon.slice(0, 3) : mon) + ' ' + Number(m[3]) + (near ? '' : ', ' + m[1]);
}
export const count = (n, one, many = one + 's') => `${n} ${n === 1 ? one : many}`;

// A short message at the bottom. With a label it carries one button (Undo,
// Retry). The next toast replaces it, button and all.
export function toast(msg, ms = 2600, label, fn){
  const t = $('#toast');
  t.textContent = '';
  const s = document.createElement('span'); s.textContent = msg; t.appendChild(s);
  if(label){
    const b = document.createElement('button');
    b.type = 'button'; b.className = 'toast-btn'; b.textContent = label;
    b.addEventListener('click', () => { t.classList.remove('show'); fn(); });
    t.appendChild(b);
  }
  t.classList.add('show');
  t._at = Date.now();
  clearTimeout(t._t);
  t._t = setTimeout(() => t.classList.remove('show'), ms);
}
// It goes once you've moved on: scrolled away, or changed tabs (app.js). Going
// straight to another tab to check keeps it, and its Undo.
export function hideToast(after = 0){ const t = $('#toast'); if(t && Date.now() - (t._at || 0) >= after) t.classList.remove('show'); }
// Only your own scrolling counts: the app moves the page itself after an action.
let handAt = 0, handY = 0;
const byHand = () => { if(Date.now() - handAt > 400) handY = window.scrollY; handAt = Date.now(); };
['touchstart', 'touchmove', 'wheel'].forEach(k => window.addEventListener(k, byHand, {passive: true}));
window.addEventListener('scroll', () => {
  if(Date.now() - handAt < 1500 && !modalOpen() && Math.abs(window.scrollY - handY) > 40) hideToast();
}, {passive: true});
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

// --------- People and rows ---------
// Each person keeps one color everywhere, by their place in the people list.
export function personClass(name){
  const i = (config.people || []).indexOf(name);
  return i < 0 ? '' : 'p' + i % 6;
}
// With only one person, their name on every row says nothing (`always` for the list in Settings).
export const who = (name, always) => name && (always || (config.people || []).length !== 1 || config.people[0] !== name) ? `<span class="who ${personClass(name)}">${esc(name)}</span>` : '';
export const personHue = name => `var(--${personClass(name) || 'act'})`;
// The bar everything is drawn with. Parts are {n, on, hue}: how much, whether
// it's filled, and its color when that isn't the bar's own. A part of nothing
// isn't drawn. The words beside a bar always say the same thing, so screen
// readers skip it.
export const barHTML = (parts, {cls = '', hue = '', attrs = 'aria-hidden="true"'} = {}) =>
  `<span class="bar${cls ? ' ' + cls : ''}" ${attrs}${hue ? ` style="--c:${esc(hue)}"` : ''}>${parts.filter(x => x.n > 0.004).map(x =>
    `<i class="${x.on ? 'on' : ''}${x.sug ? ' sug' : ''}" style="--n:${+x.n}${x.hue ? `;--c:${esc(x.hue)}` : ''}"></i>`).join('')}</span>`;
// One row of a list: the bank and person, up to two lines under it, an amount,
// and buttons beside it. `action` is what tapping the row does. `fill` is how
// far along the account is, drawn as the line under the row.
export function itemHTML({key, sel, action, a1, a2, title, person, subs = [], amount, per, perTitle, end = '', cls = '', fill = null}){
  const line = x => !x ? '' : `<span class="sub${x.late ? ' late' : ''}">${esc(x.late || x)}</span>`;
  return `<div class="item ${cls}" data-key="${esc(key)}" data-inst="${esc(String(title || '').toLowerCase())}"${sel ? ` data-sel="${esc(sel)}"` : ''}>
    <button class="item-main" data-row="1" data-a1="${esc(a1 || '')}" data-a2="${esc(a2 || '')}"><span><b>${esc(title)}</b> ${who(person)}${subs.map(line).join('')}</span>${
      amount || per ? `<span>${amount ? `<span class="amt">${esc(amount)}</span>` : ''}${per ? `<span class="per"${perTitle ? ` title="${esc(perTitle)}"` : ''}>${esc(per)}</span>` : ''}</span>` : ''}</button>
    ${end ? `<div class="item-end">${end}</div>` : ''}${fill ? barHTML(fill, {hue: personHue(person)}) : ''}</div>`.replace('data-row="1"', `data-action="${esc(action)}"`);
}
// A folded list. Which ones are open is remembered while the app is, so a
// redraw doesn't shut one. `show` opens it regardless (a search looks inside).
const openFolds = new Set();
export function foldHTML(key, title, n, body, show){
  return `<details class="fold" data-fold="${esc(key)}"${show || openFolds.has(key) ? ' open' : ''}><summary>${esc(title)}<span class="n">${esc(String(n))}</span></summary>${body}</details>`;
}
document.addEventListener('click', e => {
  const s = e.target.closest && e.target.closest('details[data-fold] > summary');
  if(!s) return;
  const d = s.parentNode;
  if(d.open) openFolds.delete(d.dataset.fold); else openFolds.add(d.dataset.fold);
});
// Someone is filling in a field in here, so it isn't redrawn under them.
export function typingIn(box){
  const f = document.activeElement;
  return !!f && box.contains(f) && /^(INPUT|SELECT|TEXTAREA)$/.test(f.tagName);
}
// Bold text that doesn't change the width of what it's in.
export const still = t => `<span class="t" data-t="${esc(t)}">${esc(t)}</span>`;

// --------- What's on screen ---------
// A computer shows the open account or offer beside the list; a phone shows it
// in place of the list.
export const isWide = () => !!(window.matchMedia && window.matchMedia('(min-width: 1100px)').matches);
export function currentTab(){
  const s = document.querySelector('#main > .section.active') || document.querySelector('.section.active');
  return s ? s.id.replace('section-','') : '';
}
// Close every open dialog, as if cancelled. Used when saved data replaces what
// was on screen: a dialog left open would be working on records that are gone.
export function closeModals(){ document.querySelectorAll('.modal-ov:not([data-closing])').forEach(o => o._esc && o._esc()); }
export function modalOpen(){ return !!document.querySelector('.modal-ov:not([data-closing])'); }

// --------- Keyboard shortcuts ---------
export const TAB_KEYS = {'t':'today','a':'active','o':'offers','c':'calendar','r':'reports','s':'settings'};
export function showShortcuts(){
  const rows = [['T A O C R S', 'Today, Accounts, Offers, Calendar, Reports, Settings'], ['N', 'New account, or new offer on Offers'],
    ['/', 'Search'], ['Esc', 'Close a dialog, or go back'], ['?', 'This list']];
  modal(`<h2>Keyboard shortcuts</h2><table>${rows.map(([k, t]) => `<tr><td>${k.split(' ').map(x => `<kbd>${x}</kbd>`).join(' ')}</td><td style="text-align:left">${t}</td></tr>`).join('')}</table>`);
}
document.addEventListener('keydown', e => {
  if(e.metaKey || e.ctrlKey || e.altKey) return;
  const activeTag = (document.activeElement && document.activeElement.tagName) || '';
  const inInput = activeTag === 'INPUT' || activeTag === 'TEXTAREA' || activeTag === 'SELECT';
  // Escape: blur focused input first; if nothing focused, close modal or go back.
  if(e.key === 'Escape'){
    if(inInput && !modalOpen()){ document.activeElement.blur(); return; }
    if(modalOpen()){ const o = document.querySelector('.modal-ov:not([data-closing])'); if(o && o._esc) o._esc(); return; }
    if(currentTab() === 'detail') backFromDetail();
    return;
  }
  // Don't hijack keys while typing or while a dialog is open.
  if(inInput || modalOpen()) return;

  const tab = currentTab(), key = e.key.toLowerCase();
  if(TAB_KEYS[key]){ show(TAB_KEYS[key]); return; }
  if(e.key === '?'){ showShortcuts(); return; }
  if(key === 'n'){ e.preventDefault(); if(tab === 'offers') addOffer(); else addAccount(); return; }
  if(e.key === '/' && (tab === 'active' || tab === 'offers')){ e.preventDefault(); openSearch(tab); }
});

// ---- Keep the screen still (Isaiah, Dec 6) ----
// An action redraws its whole tab, and anything above that grows or shrinks
// pushes the rest up or down. iPhone Safari doesn't correct for that the way
// Chrome does, so the app does: before an action it notes where the card you
// tapped (and the two after it) sit on screen, and after the redraw it scrolls
// so the same card is in the same place, or the next one if it went away.
// Ignoring several offers in a row then never moves the list under your finger.
function topCards(section){
  return [...section.querySelectorAll('.item, .d-block, .stub, .plan-strip')].filter(c => c.offsetParent !== null && !c.closest('details:not([open])'));
}
function cardKey(c){
  if(c.dataset.key) return c.dataset.key;
  const inner = c.querySelector('[data-a1]');
  const title = c.querySelector('h2');
  return [c.className, inner && inner.dataset.a1, inner && inner.dataset.a2, title && title.textContent.trim().slice(0, 80)].join('|');
}
// Where things sit now: the cards from the one holding `from` (or, with none,
// the first one showing under the top bar), with their keys and positions.
export function markPlace(section, from){
  if(!section) return null;
  const cards = topCards(section);
  const i = from ? cards.findIndex(c => c.contains(from)) : cards.findIndex(c => c.getBoundingClientRect().bottom > 0);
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
  const s = document.querySelector('#main > .section.active');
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
  document.documentElement.classList.add('scroll-locked');
  // On a computer the menu and the open account stick to the window, which a
  // pinned page would undo; holding the scroll is enough there.
  if(isWide()) return;
  const b = document.body.style;
  b.position = 'fixed'; b.top = `-${lockedY}px`; b.left = '0'; b.right = '0'; b.width = '100%'; b.overflow = 'hidden';
}
export function unlockScroll(){
  if(scrollLocks === 0 || --scrollLocks > 0) return;
  const b = document.body.style;
  document.documentElement.classList.remove('scroll-locked');
  if(b.position !== 'fixed') return;
  b.position = ''; b.top = ''; b.left = ''; b.right = ''; b.width = ''; b.overflow = '';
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
    // A plain message still showing would sit on top of the dialog's title.
    const t = $('#toast');
    if(!t.querySelector('button')) t.classList.remove('show');
    document.body.appendChild(o);
    lockScroll();
    const focusEl = o.querySelector('[autofocus]') || o.querySelector('input, select, textarea');
    // Only if focus hasn't already moved into the dialog: a late focus() would
    // pull a fast typist (or a test) back to the first field mid-entry.
    // Not on touch screens: focusing a field there pops the keyboard or a
    // date picker over the dialog before you've read it.
    const touch = window.matchMedia && matchMedia('(pointer: coarse)').matches;
    if(focusEl && !touch) setTimeout(() => { if(!o.contains(document.activeElement)) focusEl.focus(); }, 30);
    o.querySelectorAll('[data-mval]').forEach(b => b.addEventListener('click', () => {
      // Saving with something blank that's needed: stay, and point at it.
      const blank = b.dataset.mval === 'save' ? [...o.querySelectorAll('[required]')].filter(f => !f.value.trim()) : [];
      o.querySelectorAll('[required]').forEach(f => f.classList.toggle('missing', blank.includes(f)));
      if(blank.length){ blank[0].focus(); return; }
      close(b.getAttribute('data-mval'));
    }));
    o.querySelectorAll('[data-mcancel]').forEach(b => b.addEventListener('click', () => close(null)));
    o.querySelector('.modal-x').addEventListener('click', () => close(null));
  });
}

// The last argument is either true for a red button, or the label of the no button.
export function confirmModal(message, okLabel='OK', last=false){
  const danger = last === true, no = typeof last === 'string' ? last : 'Cancel';
  return modal(`<p style="padding-right:36px">${esc(message)}</p>
    <div class="btns"><button class="sec" data-mcancel>${esc(no)}</button><button class="${danger?'danger':''}" data-mval="yes">${esc(okLabel)}</button></div>`)
    .then(v=>v==='yes');
}

export function uid(p){ return p + '_' + Math.floor(Date.now()/1000) + '_' + Math.random().toString(36).slice(2,6); }
export function b64encode(str){ return btoa(unescape(encodeURIComponent(str))); }
export function b64decode(b64){ return decodeURIComponent(escape(atob(b64))); }
