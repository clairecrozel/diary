import * as db from './db.js';
import { GOTTMAN } from './gottman.js';
import * as sync from './sync.js';

/* ================= helpers ================= */
const $ = (sel, el = document) => el.querySelector(sel);
const pad = (n) => String(n).padStart(2, '0');
const ymd = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const today = () => ymd(new Date());
const parseYmd = (s) => { const [y, m, d] = s.split('-').map(Number); return new Date(y, m - 1, d); };
const monthKey = (y, m) => `${y}-${pad(m + 1)}`;
const uid = () => (crypto.randomUUID ? crypto.randomUUID() : Date.now().toString(36) + Math.random().toString(36).slice(2));
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const WD = ['Su', 'Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa'];
const fmtShort = (s) => parseYmd(s).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
const fmtLong = (s) => parseYmd(s).toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long' });

const ICON = {
  left: '<svg viewBox="0 0 24 24"><path d="M15 5l-7 7 7 7"/></svg>',
  right: '<svg viewBox="0 0 24 24"><path d="M9 5l7 7-7 7"/></svg>',
  plus: '<svg viewBox="0 0 24 24"><path d="M12 5v14M5 12h14"/></svg>',
  pen: '<svg viewBox="0 0 24 24"><path d="M4 20h4L19 9l-4-4L4 16v4z"/><path d="M13.5 6.5l4 4"/></svg>',
  check: '<svg viewBox="0 0 24 24"><path d="M5 12.5l4.5 4.5L19 7.5"/></svg>',
  camera: '<svg viewBox="0 0 24 24"><path d="M4 8h3l2-2.5h6L17 8h3v11H4z"/><circle cx="12" cy="13" r="3.5"/></svg>',
};

// Pastel watercolour palette (first six match the paper tracker).
const PALETTE = [
  { name: 'blush', c: '#f2a0ae' }, { name: 'peach', c: '#f6b07e' }, { name: 'aqua', c: '#8fd3d1' },
  { name: 'lilac', c: '#b9a2e3' }, { name: 'butter', c: '#f4d662' }, { name: 'mint', c: '#9fd59a' },
  { name: 'sky', c: '#94c4ec' }, { name: 'rose', c: '#e88a9e' }, { name: 'sage', c: '#c2cf8f' }, { name: 'sand', c: '#e6bf94' },
];

// Book titles: chunky cut-out capitals, each book in its own colour.
const TITLE_COLORS = ['#d7372f', '#1f5f9e', '#e8731c', '#2e8b57', '#8a4bb0', '#d6457f', '#0f8c94', '#b57d00', '#24356b', '#8c3b2a', '#5d7d1f', '#4a55c4'];
function bookTitle(title, color, cls = '') {
  return `<span class="btitle ${cls}" style="color:${color || TITLE_COLORS[0]}">${esc(title)}</span>`;
}
// The colour used by the fewest books so far (read and to-read together).
function freeTitleColor() {
  const used = [...S.books, ...S.toread].map((b) => b.titleColor);
  const count = (c) => used.filter((u) => u === c).length;
  return TITLE_COLORS.reduce((best, c) => (count(c) < count(best) ? c : best));
}
// Give books saved before titles had colours one each, oldest first.
async function colorTitles() {
  for (const store of ['books', 'toread']) {
    for (const b of [...S[store]].sort((x, y) => x.createdAt - y.createdAt)) {
      if (b.titleColor) continue;
      b.titleColor = freeTitleColor();
      await db.put(store, b);
    }
  }
}

function toast(msg, ms = 2200) {
  const t = document.createElement('div');
  t.className = 'toast';
  t.textContent = msg;
  document.body.append(t);
  requestAnimationFrame(() => t.classList.add('show'));
  setTimeout(() => { t.classList.remove('show'); setTimeout(() => t.remove(), 300); }, ms);
}

/* ================= state ================= */
const S = { habits: [], checks: new Map(), journal: [], books: [], toread: [], food: [], meta: {} };
const now = new Date();
const V = { tab: 'habits', y: now.getFullYear(), m: now.getMonth(), books: 'read', food: 'protein', road: 'art' };
const TABS = ['habits', 'brain', 'journal', 'books', 'food', 'roadmaps', 'backup'];

async function load() {
  let rows, edits;
  do { // read again if something was ticked or written meanwhile
    edits = db.editCount();
    rows = await Promise.all(['habits', 'checks', 'journal', 'books', 'toread', 'food', 'meta'].map((s) => db.getAll(s)));
  } while (edits !== db.editCount());
  const [habits, checks, journal, books, toread, food, meta] = rows;
  S.habits = habits.sort((a, b) => a.order - b.order);
  S.checks = new Map(checks.map((c) => [c.date, new Set(c.done)]));
  S.journal = journal;
  S.books = books;
  S.toread = toread;
  S.food = food;
  S.meta = Object.fromEntries(meta.map((r) => [r.key, r.value]));
}

// Changes arrived from another device: show them, but never under an open form.
const contents = () => JSON.stringify([S.habits, [...S.checks].map(([d, s]) => [d, [...s].sort()]).filter(([, s]) => s.length).sort(), S.journal, S.books, S.toread, S.food]);
let refreshDue = false;
async function refresh() {
  if ($('.sheet-wrap')) { refreshDue = true; return; }
  refreshDue = false;
  const before = contents();
  await load();
  if (contents() !== before && !$('.sheet-wrap') && V.tab !== 'backup') render();
  if (V.tab === 'backup') showSync();
}

async function setMeta(key, value) {
  S.meta[key] = value;
  await db.put('meta', { key, value });
}

// Your daily habits. If this list changes, raise HABIT_SET by one so that a phone
// which already has the app picks up the new list (once) the next time it opens.
const HABIT_SET = 2;
const MY_HABITS = ['drink 1.5L water', 'Ginger lemon shot', 'Newa', 'Workout', 'chicken broth', '2 fruits', 'Neck exercise'];
const STARTER_HABITS = ['meditate', 'exercise 30 mins', 'water plants', 'no cheat meal', 'read a book', 'write in journal'];

async function setUpHabits() {
  const start = `${today().slice(0, 7)}-01`;
  const same = (a, b) => a.toLowerCase() === b.toLowerCase();

  const mine = MY_HABITS.map((name, i) => {
    const had = S.habits.find((h) => same(h.name, name));
    return { id: had?.id || uid(), name, color: PALETTE[i].c, order: i, start: had && had.start < start ? had.start : start, archived: null };
  });

  const others = [];
  for (const h of S.habits) {
    if (mine.some((m) => m.id === h.id)) continue;
    if (!STARTER_HABITS.includes(h.name)) {
      others.push({ ...h, order: mine.length + others.length }); // habits you added yourself stay
    } else if ([...S.checks.values()].some((done) => done.has(h.id))) {
      others.push({ ...h, order: mine.length + others.length, archived: '2000-01-01' }); // only shows in months with ticks
    } else {
      await db.del('habits', h.id);
    }
  }

  S.habits = [...mine, ...others];
  for (const h of S.habits) await db.put('habits', h);
  await setMeta('habitSet', HABIT_SET);
}

// The two daily trackers. A habit without a group belongs to Daily Health.
const TRACKERS = { habits: { group: 'health', title: 'Daily Health' }, brain: { group: 'brain', title: 'Daily Brain' } };
const groupOf = (h) => h.group || 'health';
const BRAIN_HABITS = [
  ['brain-theo', '30mn quality time with Theo', 'sky'], ['brain-hugo', 'Discuss politics with Hugo', 'lilac'],
  ['brain-cards', 'Russell Brand flashcards', 'butter'], ['brain-tbd', 'RIH Flashcards', 'mint'],
];

// Adds the Daily Brain columns once; after that you can rename or delete them.
async function setUpBrain() {
  if (!S.habits.some((h) => h.group === 'brain')) {
    const start = `${today().slice(0, 7)}-01`;
    const first = Math.max(-1, ...S.habits.map((h) => h.order)) + 1;
    for (const [i, [id, name, color]] of BRAIN_HABITS.entries()) {
      const rec = { id, name, color: PALETTE.find((p) => p.name === color).c, order: first + i, start, archived: null, group: 'brain' };
      S.habits.push(rec);
      await db.put('habits', rec);
    }
  }
  await setMeta('brainSet', 1);
}

// The "TBD" column became RIH Flashcards (once; if that column already exists, TBD just goes).
async function fillTbd() {
  const tbd = S.habits.find((h) => h.id === 'brain-tbd' && h.name.trim().toUpperCase() === 'TBD');
  if (tbd) {
    if (S.habits.some((h) => h.name.trim().toLowerCase() === 'rih flashcards')) {
      S.habits = S.habits.filter((h) => h !== tbd);
      await db.del('habits', tbd.id);
    } else {
      tbd.name = 'RIH Flashcards';
      await db.put('habits', tbd);
    }
  }
  await setMeta('tbdFilled', 1);
}

/* ================= routing ================= */
function route() {
  const t = location.hash.slice(1);
  V.tab = TABS.includes(t) ? t : 'habits';
  document.querySelectorAll('.tab').forEach((a) => {
    if (a.dataset.tab === V.tab) a.setAttribute('aria-current', 'page');
    else a.removeAttribute('aria-current');
  });
  render();
  window.scrollTo(0, 0);
  if (TRACKERS[V.tab]) scrollToToday();
}

function render() {
  ({ habits: renderHabits, brain: renderHabits, journal: renderJournal, books: renderBooks, food: renderFood, roadmaps: renderRoadmaps, backup: renderBackup })[V.tab]();
  updateBackupDot();
}

/* ================= habits ================= */
function monthCount(id, y, m) {
  const days = new Date(y, m + 1, 0).getDate();
  let n = 0;
  for (let d = 1; d <= days; d++) {
    if (S.checks.get(`${monthKey(y, m)}-${pad(d)}`)?.has(id)) n++;
  }
  return n;
}

// A habit shows in a month if it was being tracked then (or has ticks that month).
function habitsFor(y, m) {
  const mk = monthKey(y, m);
  const { group } = TRACKERS[V.tab];
  return S.habits.filter((h) => {
    if (groupOf(h) !== group) return false;
    if (h.start.slice(0, 7) <= mk && (!h.archived || h.archived.slice(0, 7) >= mk)) return true;
    return monthCount(h.id, y, m) > 0;
  });
}

function renderHabits() {
  const { y, m } = V;
  const days = new Date(y, m + 1, 0).getDate();
  const t = today();
  const hs = habitsFor(y, m);
  const isCurrent = monthKey(y, m) === t.slice(0, 7);

  const head = `<th class="day-h" scope="col">Day</th>`
    + hs.map((h) => `<th class="col-h" scope="col" data-hid="${h.id}"><span class="vt">${esc(h.name)}</span></th>`).join('')
    + `<th class="col-h add-h" scope="col" data-act="add-habit"><span class="vt">+ add a habit</span></th>`;

  let rows = '';
  for (let d = 1; d <= days; d++) {
    const date = `${monthKey(y, m)}-${pad(d)}`;
    const future = date > t;
    const set = S.checks.get(date);
    const wd = WD[new Date(y, m, d).getDay()];
    const cells = hs.map((h, i) => {
      const v = ((d * 7 + i * 5) % 3) + 1;
      const f = (d + i * 3) % 4;
      const flip = f === 1 ? ' fx' : f === 2 ? ' fy' : f === 3 ? ' fx fy' : '';
      const done = set?.has(h.id);
      if (future) return `<td class="cell future v${v}${flip}" style="--c:${h.color}"></td>`;
      return `<td class="cell v${v}${flip}${done ? ' done' : ''}" data-d="${date}" data-h="${h.id}" style="--c:${h.color}"
        role="checkbox" aria-checked="${!!done}" aria-label="${esc(h.name)}, ${d} ${MONTHS[m]}"></td>`;
    }).join('');
    rows += `<tr class="${date === t ? 'is-today' : ''}${future ? ' is-future' : ''}">
      <td class="day"><span>${d}</span><small>${wd}</small></td>${cells}<td class="blank"></td></tr>`;
  }

  const foot = `<td class="tot">total</td>`
    + hs.map((h) => `<td class="cnt" data-cnt="${h.id}">${monthCount(h.id, y, m) || ''}</td>`).join('')
    + `<td></td>`;

  $('#view').innerHTML = `
    <header class="habit-head">
      <h1 class="page-title">${TRACKERS[V.tab].title}</h1>
      <div class="my">
        <div class="my-line"><span class="lbl">Month</span><span class="val">${MONTHS[m]}</span></div>
        <div class="my-line"><span class="lbl">Year</span><span class="val">${y}</span></div>
        <div class="month-nav">
          ${isCurrent ? '' : '<button class="pill" data-act="m-today">Today</button>'}
          <button class="icon-btn" data-act="m-prev" aria-label="Previous month">${ICON.left}</button>
          <button class="icon-btn" data-act="m-next" aria-label="Next month">${ICON.right}</button>
        </div>
      </div>
    </header>
    <table class="hgrid ${TRACKERS[V.tab].group}">
      <colgroup><col class="c-day">${hs.map(() => '<col>').join('')}<col></colgroup>
      <thead><tr>${head}</tr></thead>
      <tbody>${rows}</tbody>
      <tfoot><tr>${foot}</tr></tfoot>
    </table>
    <p class="hint">${hs.length ? 'Tap a square to tick it off · tap a habit to edit it' : 'Tap “+ add a habit” to start'}</p>`;
}

function scrollToToday() {
  const row = $('.is-today');
  if (!row) return;
  const r = row.getBoundingClientRect();
  if (r.bottom <= window.innerHeight - 120) return;
  let y = window.scrollY + r.top - window.innerHeight * 0.55;
  // Keep the latest ticks in sight, so the page never looks empty after a few days away.
  const last = [...document.querySelectorAll('.hgrid .done')].pop();
  if (last) y = Math.min(y, window.scrollY + last.getBoundingClientRect().top - $('.hgrid thead').offsetHeight - 40);
  window.scrollTo(0, Math.max(0, y));
}

function toggleCell(td) {
  const { d: date, h: id } = td.dataset;
  const set = S.checks.get(date) || new Set();
  const on = !set.has(id);
  if (on) set.add(id); else set.delete(id);
  S.checks.set(date, set);
  td.classList.toggle('done', on);
  td.classList.toggle('anim', on);
  td.setAttribute('aria-checked', String(on));
  navigator.vibrate?.(8);
  const c = $(`[data-cnt="${id}"]`);
  if (c) c.textContent = monthCount(id, V.y, V.m) || '';
  db.tick(date, id, on);
}

function shiftMonth(delta) {
  const d = new Date(V.y, V.m + delta, 1);
  V.y = d.getFullYear();
  V.m = d.getMonth();
  renderHabits();
}

function nextColor() {
  const used = new Set(habitsFor(V.y, V.m).map((h) => h.color));
  return (PALETTE.find((p) => !used.has(p.c)) || PALETTE[S.habits.length % PALETTE.length]).c;
}

function habitSheet(habit) {
  const isNew = !habit;
  const h = habit ? { ...habit } : { name: '', color: nextColor() };
  openSheet(`
    <h2 class="sheet-title">${isNew ? 'New habit' : 'Edit habit'}</h2>
    <label class="field"><span>Habit</span>
      <input name="name" maxlength="40" value="${esc(h.name)}" placeholder="e.g. meditate" autocomplete="off" enterkeyhint="done"></label>
    <div class="field"><span>Colour</span>
      <div class="swatches">${PALETTE.map((p) => `<button type="button" class="sw${p.c === h.color ? ' on' : ''}" data-c="${p.c}" style="--c:${p.c}" aria-label="${p.name}"></button>`).join('')}</div>
    </div>
    ${isNew ? '' : `
      <div class="row-btns">
        <button class="btn ghost sm" data-act="left">← Move left</button>
        <button class="btn ghost sm" data-act="right">Move right →</button>
      </div>
      <button class="link" data-act="archive">Stop tracking from next month (keeps history)</button>
      <button class="link danger" data-act="delete">Delete habit and all its ticks</button>`}
    <div class="sheet-actions">
      <button class="btn ghost" data-act="cancel">Cancel</button>
      <button class="btn" data-act="save">Save</button>
    </div>`, (sh, close) => {
    const input = $('[name=name]', sh);
    let color = h.color;
    input.addEventListener('keydown', (e) => { if (e.key === 'Enter') $('[data-act=save]', sh).click(); });
    sh.addEventListener('click', async (e) => {
      const sw = e.target.closest('.sw');
      if (sw) {
        color = sw.dataset.c;
        sh.querySelectorAll('.sw').forEach((b) => b.classList.toggle('on', b === sw));
        return;
      }
      const act = e.target.closest('[data-act]')?.dataset.act;
      if (act === 'cancel') close();
      if (act === 'save') {
        const name = input.value.trim();
        if (!name) { input.classList.add('err'); input.focus(); return; }
        if (isNew) {
          // Start in the month being viewed, so you can add habits to earlier months too.
          const viewStart = `${monthKey(V.y, V.m)}-01`;
          const start = viewStart < today() ? viewStart : `${today().slice(0, 7)}-01`;
          const rec = { id: uid(), name, color, order: Math.max(-1, ...S.habits.map((x) => x.order)) + 1, start, archived: null, group: TRACKERS[V.tab].group };
          S.habits.push(rec);
          await db.put('habits', rec);
        } else {
          const rec = S.habits.find((x) => x.id === h.id);
          Object.assign(rec, { name, color });
          await db.put('habits', rec);
        }
        close();
        renderHabits();
      }
      if (act === 'left' || act === 'right') {
        const list = habitsFor(V.y, V.m);
        const i = list.findIndex((x) => x.id === h.id);
        const j = act === 'left' ? i - 1 : i + 1;
        if (j < 0 || j >= list.length) return;
        const a = list[i], b = list[j];
        [a.order, b.order] = [b.order, a.order];
        S.habits.sort((x, y) => x.order - y.order);
        await Promise.all([db.put('habits', a), db.put('habits', b)]);
        renderHabits();
      }
      if (act === 'archive') {
        if (!confirm(`Stop tracking “${h.name}”? It stays in this month and earlier months.`)) return;
        const rec = S.habits.find((x) => x.id === h.id);
        rec.archived = today();
        await db.put('habits', rec);
        close();
        renderHabits();
      }
      if (act === 'delete') {
        if (!confirm(`Delete “${h.name}” and every tick it has, in all months? This can’t be undone.`)) return;
        S.habits = S.habits.filter((x) => x.id !== h.id);
        await db.del('habits', h.id);
        for (const [date, set] of S.checks) {
          if (set.delete(h.id)) await db.tick(date, h.id, false);
        }
        close();
        renderHabits();
      }
    });
    if (isNew) setTimeout(() => input.focus(), 320);
  });
}

/* ================= journal ================= */
// Each entry gets one picture from the Pinterest board (listed in pins.json).
let PINS = [], FOOD_PINS = []; // from the boards "journal inspo" and "Journal inspo 2"
async function loadPins() {
  try {
    const all = await (await fetch('pins.json')).json();
    const safe = (list) => (list || []).filter((u) => u.startsWith('https://i.pinimg.com/'));
    PINS = safe(all.pins);
    FOOD_PINS = safe(all.food);
  } catch { PINS = []; FOOD_PINS = []; }
}
// A picture used by the fewest entries, picked at random among those.
function nextPin(not, pins = PINS, inUse = S.journal.map((x) => x.pin)) {
  const pool = pins.filter((p) => p !== not);
  if (!pool.length) return not;
  const uses = (p) => inUse.filter((x) => x === p).length;
  const least = Math.min(...pool.map(uses));
  const best = pool.filter((p) => uses(p) === least);
  return best[Math.floor(Math.random() * best.length)];
}
// Pictures alternate between the right and left side from one day to the next.
const pinSide = (date) => (Math.round(parseYmd(date) / 86400000) % 2 ? 'left' : 'right');
// Entries written before pictures existed get one too (pin: '' means it was removed).
async function pinEntries() {
  if (!PINS.length) return;
  for (const x of [...S.journal].sort((a, b) => a.date.localeCompare(b.date))) {
    if (x.pin !== undefined) continue;
    x.pin = nextPin();
    await db.put('journal', x);
  }
}
function renderJournal() {
  const entries = [...S.journal].sort((a, b) => b.date.localeCompare(a.date) || b.createdAt - a.createdAt);
  const t = today();
  const hasToday = entries.some((e) => e.date === t);
  let html = '<h1 class="page-title">Journal</h1>';
  if (!hasToday) {
    html += `<button class="today-card" data-act="new-entry">
      <span><small>${esc(fmtLong(t))}</small><span class="hand">Write about today…</span></span>${ICON.pen}</button>`;
  }
  if (!entries.length) {
    html += `<div class="empty"><span class="hand">Nothing written yet</span><p>Your entries will collect here, newest first.</p></div>`;
  }
  let lastMonth = '';
  for (const e of entries) {
    const mk = e.date.slice(0, 7);
    if (mk !== lastMonth) {
      lastMonth = mk;
      const d = parseYmd(e.date);
      html += `<div class="group-h"><h2>${MONTHS[d.getMonth()]}</h2><span>${d.getFullYear()}</span></div>`;
    }
    const d = parseYmd(e.date);
    const excerpt = e.text.trim().slice(0, 280);
    html += `<button class="entry" data-entry="${e.id}">
      <span class="e-date"><span class="e-day">${d.getDate()}</span><span class="e-wd">${WD[d.getDay()]}</span></span>
      <span class="e-body">${e.pin ? `<span class="e-pin ${pinSide(e.date)}"><img src="${esc(e.pin)}" alt="" loading="lazy"></span>` : ''}${e.title ? `<span class="e-title">${esc(e.title)}</span>` : ''}
        <p class="e-excerpt">${esc(excerpt) || '<em>Empty entry</em>'}</p></span>
    </button>`;
  }
  html += `<button class="fab" data-act="new-entry" aria-label="New journal entry">${ICON.plus}</button>`;
  $('#view').innerHTML = html;
}

function entrySheet(entry) {
  const isNew = !entry;
  const e = entry ? { ...entry } : { id: uid(), date: today(), title: '', text: '', createdAt: Date.now() };
  let stored = !isNew;
  if (e.pin === undefined) e.pin = nextPin();
  let timer;

  const save = async () => {
    clearTimeout(timer);
    const empty = !e.title.trim() && !e.text.trim();
    if (empty) {
      if (stored) { S.journal = S.journal.filter((x) => x.id !== e.id); await db.del('journal', e.id); stored = false; }
      return;
    }
    e.updatedAt = Date.now();
    const i = S.journal.findIndex((x) => x.id === e.id);
    if (i < 0) S.journal.push({ ...e }); else S.journal[i] = { ...e };
    stored = true;
    await db.put('journal', { ...e });
  };

  openSheet(`
    <div class="ed">
      <div class="ed-bar">
        ${isNew ? '<span></span>' : '<button class="link danger" data-act="del">Delete</button>'}
        <button class="btn sm" data-act="done">Done</button>
      </div>
      <label class="ed-date"><span class="ed-date-txt">${esc(fmtLong(e.date))}</span>
        <input type="date" value="${e.date}" aria-label="Entry date"></label>
      <input class="ed-title" placeholder="Title (optional)" value="${esc(e.title)}" maxlength="120">
      <div class="ed-page">
        <div class="ed-flow"></div>
        <div class="ed-text" role="textbox" aria-multiline="true" aria-label="Journal text" data-placeholder="Dear diary…"></div>
      </div>
      <div class="pin-btns">
        <button type="button" class="link" data-act="pin-next">Change picture</button>
        <button type="button" class="link" data-act="pin-none">Remove picture</button>
      </div>
    </div>`, (sh, close) => {
    const ti = $('.ed-title', sh), tx = $('.ed-text', sh), di = $('.ed-date input', sh);
    try { tx.contentEditable = 'plaintext-only'; } catch { tx.contentEditable = 'true'; }
    tx.textContent = e.text;
    const text = () => tx.innerText.replace(/\n$/, '');
    const mark = () => tx.classList.toggle('blank', !text());
    const showPin = () => {
      const side = pinSide(e.date);
      $('.ed-flow', sh).innerHTML = e.pin
        ? `<span class="pin-gap ${side}"></span><figure class="pin ${side}"><img src="${esc(e.pin)}" alt="Journal picture"></figure>` : '';
      $('[data-act=pin-next]', sh).textContent = e.pin ? 'Change picture' : 'Add a picture';
      $('[data-act=pin-next]', sh).hidden = !PINS.length;
      $('[data-act=pin-none]', sh).hidden = !e.pin;
    };
    mark();
    showPin();
    const queue = () => { e.title = ti.value; e.text = text(); mark(); clearTimeout(timer); timer = setTimeout(save, 600); };
    ti.addEventListener('input', queue);
    tx.addEventListener('input', queue);
    di.addEventListener('change', () => {
      if (!di.value) return;
      e.date = di.value;
      showPin();
      $('.ed-date-txt', sh).textContent = fmtLong(e.date);
      queue();
    });
    sh.addEventListener('click', async (ev) => {
      const act = ev.target.closest('[data-act]')?.dataset.act;
      if (act === 'done') { e.title = ti.value; e.text = text(); await save(); close(); render(); }
      if (act === 'pin-next' || act === 'pin-none') {
        e.pin = act === 'pin-next' ? nextPin(e.pin) : '';
        showPin();
        queue();
      }
      if (act === 'del' && confirm('Delete this entry? This can’t be undone.')) {
        clearTimeout(timer);
        S.journal = S.journal.filter((x) => x.id !== e.id);
        await db.del('journal', e.id);
        close();
        render();
      }
    });
    // Save straight away if the app is sent to the background mid-sentence.
    const onHide = () => { if (document.hidden) { e.title = ti.value; e.text = text(); save(); } };
    document.addEventListener('visibilitychange', onHide);
    return () => document.removeEventListener('visibilitychange', onHide);
  }, { full: true });
}

/* ================= books ================= */
function renderBooks() {
  const read = [...S.books].sort((a, b) => (b.dateRead || '').localeCompare(a.dateRead || '') || b.createdAt - a.createdAt);
  const tbr = [...S.toread].sort((a, b) => b.createdAt - a.createdAt);
  let html = `<h1 class="page-title">Books</h1>
    <div class="seg" role="tablist">
      <button role="tab" class="${V.books === 'read' ? 'on' : ''}" aria-selected="${V.books === 'read'}" data-act="bt-read">Read<span>${read.length}</span></button>
      <button role="tab" class="${V.books === 'tbr' ? 'on' : ''}" aria-selected="${V.books === 'tbr'}" data-act="bt-tbr">To read<span>${tbr.length}</span></button>
    </div>`;

  if (V.books === 'read') {
    if (!read.length) html += `<div class="empty"><span class="hand">No books yet</span><p>Tap + to add the first book you’ve read.</p></div>`;
    let lastYear = '';
    for (const b of read) {
      const yr = (b.dateRead || '').slice(0, 4);
      if (yr !== lastYear) {
        lastYear = yr;
        const n = read.filter((x) => (x.dateRead || '').slice(0, 4) === yr).length;
        html += `<div class="group-h"><h2>${yr || 'Undated'}</h2><span>${n} book${n === 1 ? '' : 's'}</span></div>`;
      }
      html += `<article class="book" data-book="${b.id}" role="button" tabindex="0">
        ${coverHtml(b)}
        <div class="book-info">
          ${bookTitle(b.title, b.titleColor)}
          ${b.author ? `<div class="author">${esc(b.author)}</div>` : ''}
          <div class="book-meta"><span>${b.dateRead ? esc(fmtShort(b.dateRead)) : ''}</span>
            ${b.rating ? `<span class="score"><b>${b.rating}</b>/10</span>` : ''}</div>
        </div>
      </article>`;
    }
    html += `<button class="fab" data-act="add-book" aria-label="Add a book">${ICON.plus}</button>`;
  } else {
    if (!tbr.length) html += `<div class="empty"><span class="hand">Nothing on the pile</span><p>Tap + to save a book you want to read.</p></div>`;
    for (const t of tbr) {
      html += `<div class="tbr">
        ${coverHtml(t)}
        <button class="tbr-main" data-tbr="${t.id}">
          ${bookTitle(t.title, t.titleColor, 'sm')}
          ${t.author ? `<span class="author">${esc(t.author)}</span>` : ''}
          ${t.note ? `<span class="note">${esc(t.note)}</span>` : ''}
        </button>
        <button class="tbr-done" data-tbr-done="${t.id}" aria-label="Mark “${esc(t.title)}” as read">${ICON.check}<span>Read</span></button>
      </div>`;
    }
    html += `<button class="fab" data-act="add-tbr" aria-label="Add a book to read">${ICON.plus}</button>`;
  }
  $('#view').innerHTML = html;
}

function coverHtml(b, cls = '') {
  if (b.cover) return `<div class="cover ${cls}"><img src="${b.cover}" alt="Cover of ${esc(b.title)}" loading="lazy"></div>`;
  const first = (b.title || '?').trim()[0] || '?';
  return `<div class="cover empty ${cls}">${bookTitle(first, b.titleColor, 'initial')}</div>`;
}

// Shrink a photo to a small JPEG so hundreds of them fit comfortably on the phone.
const fileToCover = (file) => shrinkPhoto(file, 420, 630);
async function shrinkPhoto(file, maxW, maxH) {
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = rej; i.src = url; });
    const scale = Math.min(1, maxW / img.naturalWidth, maxH / img.naturalHeight);
    const w = Math.round(img.naturalWidth * scale), h = Math.round(img.naturalHeight * scale);
    const c = document.createElement('canvas');
    c.width = w; c.height = h;
    const g = c.getContext('2d');
    g.fillStyle = '#fff'; // see-through pictures get a white background, not black
    g.fillRect(0, 0, w, h);
    g.drawImage(img, 0, 0, w, h);
    return c.toDataURL('image/jpeg', 0.82);
  } finally {
    URL.revokeObjectURL(url);
  }
}

function bookSheet(book, { fromTbr } = {}) {
  const isNew = !book?.id;
  const b = { title: '', author: '', dateRead: today(), rating: 0, cover: '', notes: '', ...book };
  let cover = b.cover, rating = b.rating;
  const titleColor = b.titleColor || freeTitleColor();
  const coverInner = () => cover ? `<img src="${cover}" alt="">` : `<span>${ICON.camera}<br>Add cover</span>`;

  openSheet(`
    <h2 class="sheet-title">${isNew ? 'A book I read' : 'Edit book'}</h2>
    <div class="bk-top">
      <button type="button" class="cover cover-pick${cover ? '' : ' empty'}" data-act="pick-cover" aria-label="Choose cover photo">${coverInner()}</button>
      <div class="bk-preview">${bookTitle(b.title || 'Title', titleColor)}</div>
    </div>
    <input type="file" accept="image/*" class="file-in" hidden>
    <button class="link" data-act="rm-cover" ${cover ? '' : 'hidden'}>Remove cover</button>
    <label class="field"><span>Title</span><input name="title" value="${esc(b.title)}" autocomplete="off"></label>
    <label class="field"><span>Author</span><input name="author" value="${esc(b.author)}" autocomplete="off"></label>
    <label class="field"><span>Date read</span><input type="date" name="dateRead" value="${esc(b.dateRead)}"></label>
    <div class="field"><span>Rating out of 10</span>
      <div class="rate">${Array.from({ length: 10 }, (_, i) => `<button type="button" class="tile${i < rating ? ' on' : ''}" data-r="${i + 1}" aria-label="${i + 1} out of 10">${i + 1}</button>`).join('')}</div>
    </div>
    <label class="field"><span>Notes (optional)</span><textarea name="notes" rows="3">${esc(b.notes)}</textarea></label>
    ${isNew ? '' : '<button class="link danger" data-act="del-book">Delete this book</button>'}
    <div class="sheet-actions">
      <button class="btn ghost" data-act="cancel">Cancel</button>
      <button class="btn" data-act="save">Save</button>
    </div>`, (sh, close) => {
    const fileIn = $('.file-in', sh);
    const titleIn = $('[name=title]', sh);
    const setCover = () => {
      const p = $('.cover-pick', sh);
      p.classList.toggle('empty', !cover);
      p.innerHTML = coverInner();
      $('[data-act=rm-cover]', sh).hidden = !cover;
    };
    titleIn.addEventListener('input', () => {
      titleIn.classList.remove('err');
      $('.bk-preview', sh).innerHTML = bookTitle(titleIn.value || 'Title', titleColor);
    });
    fileIn.addEventListener('change', async () => {
      const f = fileIn.files[0];
      if (!f) return;
      try { cover = await fileToCover(f); setCover(); } catch { toast('Couldn’t read that image'); }
      fileIn.value = '';
    });
    sh.addEventListener('click', async (e) => {
      const r = e.target.closest('[data-r]');
      if (r) {
        const n = Number(r.dataset.r);
        rating = rating === n ? 0 : n;
        sh.querySelectorAll('[data-r]').forEach((t) => t.classList.toggle('on', Number(t.dataset.r) <= rating));
        return;
      }
      const act = e.target.closest('[data-act]')?.dataset.act;
      if (act === 'pick-cover') fileIn.click();
      if (act === 'rm-cover') { cover = ''; setCover(); }
      if (act === 'cancel') close();
      if (act === 'del-book' && confirm(`Delete “${b.title}”? This can’t be undone.`)) {
        S.books = S.books.filter((x) => x.id !== b.id);
        await db.del('books', b.id);
        close();
        render();
      }
      if (act === 'save') {
        const title = titleIn.value.trim();
        if (!title) { titleIn.classList.add('err'); titleIn.focus(); return; }
        const rec = {
          ...b, id: b.id || uid(), title,
          author: $('[name=author]', sh).value.trim(),
          dateRead: $('[name=dateRead]', sh).value || today(),
          titleColor, rating, cover, notes: $('[name=notes]', sh).value.trim(),
          createdAt: b.createdAt || Date.now(),
        };
        delete rec.note;
        const i = S.books.findIndex((x) => x.id === rec.id);
        if (i < 0) S.books.push(rec); else S.books[i] = rec;
        await db.put('books', rec);
        if (fromTbr) {
          S.toread = S.toread.filter((x) => x.id !== fromTbr);
          await db.del('toread', fromTbr);
        }
        close();
        V.books = 'read';
        render();
        toast(isNew ? 'Added to your books' : 'Saved');
      }
    });
  });
}

// Fills in the missing author and cover of books to read, one at a time.
// "looked" remembers what was searched for, so each book is searched once until you change it.
const lookKey = (t) => `${t.title}|${t.author || ''}`.toLowerCase();
let filling = false;
async function fillToRead() {
  if (filling || !navigator.onLine) return;
  filling = true;
  const skip = new Set();
  let found = 0;
  try {
    const { findBook } = await import('./covers.js');
    for (;;) {
      const t = S.toread.find((x) => (!x.cover || !x.author) && x.looked !== lookKey(x) && !skip.has(x.id));
      if (!t) break;
      skip.add(t.id);
      const key = lookKey(t);
      let hit, cover = '';
      try {
        hit = await findBook(t.title, t.author, !t.cover);
        if (hit?.cover) cover = await fileToCover(hit.cover);
      } catch (e) { console.warn('book search', t.title, e); continue; } // tried again next time
      const now = S.toread.find((x) => x.id === t.id);
      if (!now || lookKey(now) !== key) { skip.delete(t.id); continue; } // removed or changed meanwhile
      const rec = { ...now, author: now.author || hit?.author || '' };
      if (!now.cover && cover) { rec.cover = cover; rec.autoCover = true; }
      rec.looked = lookKey(rec);
      S.toread[S.toread.indexOf(now)] = rec;
      await db.put('toread', rec);
      if (rec.author !== now.author || cover) found++;
      if (V.tab === 'books' && V.books === 'tbr' && !$('.sheet-wrap')) renderBooks();
      await new Promise((r) => setTimeout(r, 1500)); // go easy on the free catalogues
    }
  } finally { filling = false; }
  if (found) toast(`Filled in ${found} book${found === 1 ? '' : 's'}`);
}

function tbrSheet(item) {
  const isNew = !item;
  const t = { title: '', author: '', note: '', ...item };
  let cover = t.cover || '', touched = false;
  const coverInner = () => cover ? `<img src="${cover}" alt="">` : `<span>${ICON.camera}<br>Add cover</span>`;
  openSheet(`
    <h2 class="sheet-title">${isNew ? 'Want to read' : 'Edit'}</h2>
    ${isNew ? '<p class="fill-hint">Just type the title. The author and cover are added for you.</p>' : `<div class="bk-top">
      <button type="button" class="cover cover-pick${cover ? '' : ' empty'}" data-act="pick-cover" aria-label="Choose cover photo">${coverInner()}</button>
      <div class="bk-preview">${bookTitle(t.title, t.titleColor)}</div>
    </div>
    <input type="file" accept="image/*" class="file-in" hidden>
    <button class="link" data-act="rm-cover" ${cover ? '' : 'hidden'}>Remove cover</button>`}
    <label class="field"><span>Title</span><input name="title" value="${esc(t.title)}" autocomplete="off"></label>
    <label class="field"><span>Author</span><input name="author" value="${esc(t.author)}" autocomplete="off"></label>
    <label class="field"><span>Note (optional)</span><input class="pen" name="note" value="${esc(t.note)}" placeholder="Recommended by…" autocomplete="off"></label>
    ${isNew ? '' : '<button class="link danger" data-act="del">Remove from the list</button>'}
    <div class="sheet-actions">
      <button class="btn ghost" data-act="cancel">Cancel</button>
      <button class="btn" data-act="save">Save</button>
    </div>`, (sh, close) => {
    const titleIn = $('[name=title]', sh), fileIn = $('.file-in', sh);
    const setCover = (c) => {
      cover = c; touched = true;
      const p = $('.cover-pick', sh);
      p.classList.toggle('empty', !cover);
      p.innerHTML = coverInner();
      $('[data-act=rm-cover]', sh).hidden = !cover;
    };
    fileIn?.addEventListener('change', async () => {
      const f = fileIn.files[0];
      if (!f) return;
      try { setCover(await fileToCover(f)); } catch { toast('Couldn’t read that image'); }
      fileIn.value = '';
    });
    sh.addEventListener('click', async (e) => {
      const act = e.target.closest('[data-act]')?.dataset.act;
      if (act === 'pick-cover') fileIn.click();
      if (act === 'rm-cover') setCover('');
      if (act === 'cancel') close();
      if (act === 'del') {
        S.toread = S.toread.filter((x) => x.id !== t.id);
        await db.del('toread', t.id);
        close();
        render();
      }
      if (act === 'save') {
        const title = titleIn.value.trim();
        if (!title) { titleIn.classList.add('err'); titleIn.focus(); return; }
        const old = S.toread.find((x) => x.id === t.id) || t; // may have been filled in while this was open
        const typed = $('[name=author]', sh).value.trim();
        const author = typed === t.author ? old.author || '' : typed;
        const rec = { ...old, titleColor: t.titleColor || freeTitleColor(), id: t.id || uid(), title, author, note: $('[name=note]', sh).value.trim(), createdAt: t.createdAt || Date.now() };
        const changed = title.toLowerCase() !== old.title.toLowerCase() || (typed && author.toLowerCase() !== (old.author || '').toLowerCase());
        if (touched) { rec.cover = cover; delete rec.autoCover; }
        else if (changed && rec.autoCover) { rec.cover = ''; delete rec.autoCover; } // look for the right one
        if (!changed && (touched || !author) && t.looked) rec.looked = lookKey(rec); // you emptied it on purpose
        const i = S.toread.findIndex((x) => x.id === rec.id);
        if (i < 0) S.toread.push(rec); else S.toread[i] = rec;
        await db.put('toread', rec);
        close();
        render();
        fillToRead();
      }
    });
    if (isNew) setTimeout(() => titleIn.focus(), 320);
  });
}

/* ================= food ================= */
const FOOD = {
  protein: { label: 'protein', add: 'Add a protein food', empty: 'No protein foods yet', example: 'e.g. eggs' },
  avoid: { label: 'glucose crash - avoid', field: 'Section title', add: 'New section', empty: 'Nothing to avoid yet', example: 'e.g. what gave you a crash' },
  hair: { label: 'Hair', field: 'Section title', add: 'New section in Hair', empty: 'Nothing for hair yet', example: 'e.g. hair mask' },
  skin: { label: 'Skin', field: 'Section title', add: 'New section in Skin', empty: 'Nothing for skin yet', example: 'e.g. sunscreen' },
  gottman: { label: 'Gottman', field: 'Section title', add: 'New section in Gottman', empty: 'Nothing here yet', example: 'e.g. 2. Les besoins' },
  military: { label: 'Military Macro', field: 'Name', add: 'New in Military Macro', example: 'e.g. Global Security Briefing', groups: { podcasts: 'Podcasts', newsletters: 'Newsletters' } },
};

// Protein reference tables: [food, portion, protein, portion photo file].
// Tapping a portion flips it to its photo; add the file name as a 4th value when there is one.
const PROTEINS = [
  ['Meat, poultry & fish', [
    ['Chicken breast', '100 g cooked', '31 g'], ['Turkey breast', '100 g cooked', '29 g'], ['Lean beef', '100 g cooked', '26 g'],
    ['Pork tenderloin', '100 g cooked', '27 g'], ['Salmon', '100 g cooked', '22 g'], ['Tuna (canned, drained)', '100 g', '25 g'],
    ['Prawns', '100 g cooked', '24 g'], ['Cod / white fish', '100 g cooked', '22 g'], ['Sardines', '100 g', '24 g'],
    ['Mackerel', '100 g cooked', '23 g'], ['Chicken thigh', '100 g cooked, skinless', '26 g'],
  ]],
  ['Eggs & dairy', [
    ['Whole egg', '1 large', '6–7 g'], ['Egg whites', '2 whites', '7 g'], ['Greek yogurt', '200 g', '18–20 g'], ['Skyr', '150 g', '16–17 g'],
    ['Cottage cheese', '100 g', '11–13 g'], ['Regular yogurt', '200 g', '7–10 g'], ['Cow’s milk', '250 ml', '8 g'],
    ['Cheddar cheese', '30 g', '7 g'], ['Parmesan', '30 g', '10 g'], ['Mozzarella', '100 g', '22 g'],
  ]],
  ['Vegetarian: tofu, beans & legumes', [
    ['Firm tofu', '150 g', '18–22 g'], ['Tempeh', '100 g', '19–20 g'], ['Edamame (shelled)', '100 g cooked', '12 g'], ['Soy milk', '250 ml', '7–9 g'],
    ['Lentils', '150 g cooked', '13–14 g'], ['Chickpeas', '150 g cooked', '13 g'], ['Black beans', '150 g cooked', '13 g'],
    ['Kidney beans', '150 g cooked', '12 g'], ['Seitan', '100 g', '20–25 g'], ['Quinoa', '185 g cooked', '8 g'],
  ]],
  ['Nuts, seeds & snacks', [
    ['Almonds', '30 g handful', '6 g'], ['Peanuts', '30 g handful', '8 g'], ['Pumpkin seeds', '30 g', '9 g'], ['Chia seeds', '30 g', '5 g'],
    ['Peanut butter', '1 tbsp (16 g)', '4 g'], ['Walnuts', '30 g', '4–5 g'], ['Oats', '40 g dry', '5 g'], ['Roasted chickpeas', '50 g', '10 g'],
    ['Protein bar', '1 bar', '15–20 g'], ['Whey protein', '1 scoop (30 g)', '20–25 g'],
  ]],
];

function proteinTables() {
  return PROTEINS.map(([section, rows], s) => `
    <h2 class="p-title">${s + 1}. ${esc(section)}</h2>
    <table class="p-table">
      <thead><tr><th scope="col">Food</th><th scope="col">Portion</th><th scope="col">Protein</th></tr></thead>
      <tbody>${rows.map(([food, portion, protein], r) => `<tr>
        <td>${esc(food)}</td>
        <td><button class="flip" data-flip="${s}-${r}" aria-pressed="false" aria-label="${esc(food)}, ${esc(portion)}: show portion photo">${esc(portion)}</button></td>
        <td>${esc(protein)}</td></tr>`).join('')}</tbody>
    </table>`).join('') + '<p class="hint">Tap a portion to flip it · nuts and seeds work better as extras than as your main protein</p>';
}

function flipPortion(btn) {
  const [s, r] = btn.dataset.flip.split('-').map(Number);
  const [food, portion, , photo] = PROTEINS[s][1][r];
  if (btn.classList.contains('turning')) return;
  btn.classList.add('turning'); // turn edge-on, swap the face, turn back
  setTimeout(() => {
    const back = btn.classList.toggle('back');
    btn.setAttribute('aria-pressed', String(back));
    btn.innerHTML = !back ? esc(portion)
      : photo ? `<img src="${photo}" alt="${esc(portion)} of ${esc(food)}"><small>${esc(portion)}</small>`
      : `<span>photo coming soon</span><small>${esc(portion)}</small>`;
    btn.classList.remove('turning');
  }, 180);
}

/* Notes keep their line breaks; lines starting with "• " show as bullets.
   Colours are kept beside the text in `ink`: one digit per character, 0 = normal. */
const INKS = [
  { name: 'black', c: '#2b2926' }, { name: 'red', c: '#d7372f' }, { name: 'orange', c: '#e06a12' }, { name: 'green', c: '#2e8b57' },
  { name: 'blue', c: '#1f5f9e' }, { name: 'purple', c: '#8a4bb0' }, { name: 'pink', c: '#d6457f' },
];
const fitInk = (ink, n) => (ink || '').slice(0, n).padEnd(n, '0');

function inkHtml(text, ink) {
  let html = '';
  for (let i = 0, j = 0; i < text.length; i = j) {
    for (j = i + 1; j < text.length && ink[j] === ink[i]; j++);
    const part = esc(text.slice(i, j));
    html += ink[i] !== '0' && INKS[ink[i]] ? `<span style="color:${INKS[ink[i]].c}">${part}</span>` : part;
  }
  return html;
}

function noteHtml(note, ink) {
  const colours = fitInk(ink, note.length);
  let at = 0;
  return note.split('\n').map((l) => {
    const html = inkHtml(l, colours.slice(at, at + l.length));
    at += l.length + 1;
    return `<span class="n-line${l.startsWith('• ') ? ' bullet' : ''}">${html || '&nbsp;'}</span>`;
  }).join('');
}

// Colour picker for a notes box. The coloured text is drawn underneath the (see-through) box.
// Select words and tap a colour, or tap a colour and then type.
function inkNotes(box, mirror, bar, startInk) {
  let text = box.value, ink = fitInk(startInk, text.length), pen = null;
  const draw = () => { mirror.innerHTML = inkHtml(text, ink) + '\u200b'; };
  // Call after any change to the text, so each colour stays with its characters.
  const sync = () => {
    const now = box.value;
    if (now === text) return;
    // A same-length swap ("- " becoming a bullet) keeps the colours as they are.
    if (now.length === text.length) { text = now; draw(); return; }
    const caret = box.selectionStart;
    let tail = 0;
    while (tail < now.length - caret && tail < text.length && now[now.length - 1 - tail] === text[text.length - 1 - tail]) tail++;
    let head = 0;
    while (head < now.length - tail && head < text.length - tail && now[head] === text[head]) head++;
    const added = now.length - head - tail;
    let colour = head ? ink[head - 1] : '0';
    if (pen && pen.at === head) { colour = pen.colour; pen.at = head + added; }
    ink = ink.slice(0, head) + colour.repeat(added) + ink.slice(text.length - tail);
    text = now;
    draw();
  };
  box.addEventListener('input', sync);
  bar.addEventListener('pointerdown', (e) => e.preventDefault()); // keeps the selection and keyboard
  bar.addEventListener('click', (e) => {
    const sw = e.target.closest('[data-ink]');
    if (!sw) return;
    const c = sw.dataset.ink, a = box.selectionStart, b = box.selectionEnd;
    if (a === b) pen = { colour: c, at: a };
    else { ink = ink.slice(0, a) + c.repeat(b - a) + ink.slice(b); pen = null; draw(); }
    bar.querySelectorAll('[data-ink]').forEach((x) => x.classList.toggle('on', x === sw));
    box.focus();
  });
  draw();
  return {
    sync,
    // The colours that go with the trimmed text, or '' when nothing is coloured.
    value: () => {
      const lead = text.length - text.trimStart().length;
      const out = ink.slice(lead, lead + text.trim().length);
      return /[1-9]/.test(out) ? out : '';
    },
  };
}

// Typing "- " starts a bullet, Return carries it on, Return on an empty bullet ends the list.
function bulletNotes(box, btn, changed) {
  const lineStart = (at) => box.value.lastIndexOf('\n', at - 1) + 1;
  box.addEventListener('beforeinput', (e) => {
    if (e.inputType !== 'insertLineBreak' && e.inputType !== 'insertParagraph') return;
    const { selectionStart: a, selectionEnd: b } = box;
    const from = a ? lineStart(a) : 0;
    if (!box.value.startsWith('• ', from) || a < from + 2) return;
    e.preventDefault();
    if (a === b && a === from + 2 && (box.value[a] ?? '\n') === '\n') box.setRangeText('', from, a, 'end');
    else box.setRangeText('\n• ', a, b, 'end');
    changed();
  });
  box.addEventListener('input', () => {
    const at = box.selectionStart;
    const from = at ? lineStart(at) : 0;
    if (at < from + 2 || !/^[-*] /.test(box.value.slice(from, from + 2))) return;
    box.setRangeText('• ', from, from + 2);
    box.setSelectionRange(at, at);
    changed();
  });
  btn.addEventListener('pointerdown', (e) => e.preventDefault()); // keeps the keyboard open
  btn.addEventListener('click', () => {
    const a = box.selectionStart, b = box.selectionEnd;
    const from = a ? lineStart(a) : 0;
    const next = box.value.indexOf('\n', b);
    const to = next < 0 ? box.value.length : next;
    const starts = [from];
    for (let i = from; i < to; i++) if (box.value[i] === '\n') starts.push(i + 1);
    const remove = starts.every((i) => box.value.startsWith('• ', i));
    let end = to, first = 0;
    for (const i of [...starts].reverse()) {
      if (!remove && box.value.startsWith('• ', i)) continue;
      box.setRangeText(remove ? '' : '• ', i, remove ? i + 2 : i);
      const shift = remove ? -2 : 2;
      box.setSelectionRange(i + Math.max(shift, 0), i + Math.max(shift, 0));
      changed();
      end += shift;
      if (i === from) first = shift;
    }
    box.focus();
    if (a === b) { const at = Math.max(from, a + first); box.setSelectionRange(at, at); }
    else box.setSelectionRange(from, end);
  });
}

// Every section has a picture. One written before pictures existed always shows the same one,
// worked out from its id, so nothing needs saving (pin: '' means the picture was removed).
function foodPin(f) {
  if (f.pin !== undefined) return f.pin;
  const score = (p) => [...(f.id + p)].reduce((h, c) => Math.imul(h ^ c.charCodeAt(0), 16777619) >>> 0, 2166136261);
  return FOOD_PINS.reduce((best, p) => (!best || score(p) > score(best) ? p : best), '');
}
// Podcast covers get the same stamp frame as the books; other pictures are taped.
const foodPicture = (pin, alt = '') => (pin.includes('.mzstatic.com/')
  ? `<span class="cover square"><img src="${esc(pin)}" alt="${alt}" loading="lazy"></span>`
  : `<span class="taped"><img src="${esc(pin)}" alt="${alt}" loading="lazy"></span>`);
const nextFoodPin = (not) => nextPin(not, FOOD_PINS, S.food.map(foodPin)) || '';

// What Military Macro starts with.
const MILITARY = [
  { name: 'Global Security Briefing', note: 'RUSI', pin: 'https://is1-ssl.mzstatic.com/image/thumb/Podcasts211/v4/37/8e/fe/378efee9-0be1-c5cf-b9fa-43f69b544fda/mza_2571466634186281743.png/600x600bb.jpg' },
  { name: 'The Last Line of Defense', note: 'CSIS', pin: 'https://is1-ssl.mzstatic.com/image/thumb/Podcasts211/v4/04/28/15/0428151e-3e85-da96-7784-b41160fbf7cd/mza_10883018169271214458.jpg/600x600bb.jpg' },
  { name: 'Defence Forward Podcast', note: 'FWD', pin: 'https://is1-ssl.mzstatic.com/image/thumb/Podcasts211/v4/0a/65/8f/0a658fe9-ba20-0d5d-0981-09cf71a5446c/mza_12881962404910432826.png/600x600bb.jpg' },
  { name: 'Drone Wars Podcast', note: '', pin: 'https://is1-ssl.mzstatic.com/image/thumb/Podcasts221/v4/e2/c8/06/e2c80693-dc0a-b841-b77e-9b372a817e3c/mza_1425168876632677125.jpg/600x600bb.jpg' },
  { name: 'Global News Podcast', note: 'BBC World Service', pin: 'https://is1-ssl.mzstatic.com/image/thumb/Podcasts211/v4/f1/4f/d1/f14fd1cf-7b5c-0bb7-683d-325c83bb089e/mza_17540730169954302156.jpg/600x600bb.jpg' },
  { list: 'newsletters', name: 'RUSI', note: '', pin: 'https://i.pinimg.com/736x/bb/06/b6/bb06b6c83edfdbd534d9c9d931c5164c.jpg' },
  { list: 'newsletters', name: 'Cove', note: '', pin: 'https://i.pinimg.com/736x/f6/da/28/f6da28f5b335579d09a16cda80813c34.jpg' },
].map((p, i) => ({ list: 'podcasts', ...p, id: `military-${i + 1}`, createdAt: i + 1 }));

// Gottman and Military Macro start with ready-made entries. Like the roadmap ones, they are only saved
// once you change them. A deleted one is remembered as `gone`.
const READY = [...GOTTMAN, ...MILITARY];
function foodItems(list) {
  const saved = S.food.filter((f) => f.list === list);
  const ready = READY.filter((g) => g.list === list && !S.food.some((f) => f.id === g.id));
  return [...ready, ...saved].filter((f) => !f.gone).sort((a, b) => a.createdAt - b.createdAt);
}

// Everything in the open tab; Military Macro is split into smaller lists.
const tabItems = () => Object.keys(FOOD[V.food].groups || { [V.food]: 1 }).flatMap(foodItems);

function renderFood() {
  const cur = FOOD[V.food];
  const items = tabItems(), reads = V.food === 'gottman';
  let html = `<h1 class="page-title">Keep in mind</h1>
    <div class="food-tabs" role="tablist">${Object.entries(FOOD).map(([k, v]) =>
      `<button role="tab" class="${k}${V.food === k ? ' on' : ''}" aria-selected="${V.food === k}" data-act="food-${k}">${v.label}</button>`).join('')}</div>`;
  if (V.food === 'protein') html += proteinTables() + (items.length ? '<h2 class="p-title">My foods</h2>' : '');
  else if (!items.length && !cur.groups) html += `<div class="empty"><span class="hand">${cur.empty}</span><p>Tap + to add one.</p></div>`;
  const row = (f, i) => {
    const pin = foodPin(f);
    return `<button class="food-item" data-food="${f.id}">${pin ? `<span class="f-pin${i % 2 ? ' left' : ''}">${foodPicture(pin)}</span>` : ''}<span class="f-name">${esc(f.name)}</span>${reads ? (f.sub ? `<small>${esc(f.sub)}</small>` : '') + '<small class="f-more">Tap to read</small>' : f.note ? `<small>${noteHtml(f.note, f.ink)}</small>` : ''}</button>`;
  };
  if (!cur.groups) html += items.map(row).join('');
  for (const [list, title] of Object.entries(cur.groups || {})) {
    html += `<h2 class="p-title g-title">${title}</h2>${foodItems(list).map(row).join('') || '<p class="g-empty">Nothing here yet</p>'}`;
  }
  html += `<button class="fab" data-act="add-food" aria-label="${cur.add}">${ICON.plus}</button>`;
  $('#view').innerHTML = html;
}

// Shows each big title with the paragraph that starts with `lead`; the rest unfolds with Read more.
function foldParts(lines, lead) {
  const parts = [{ rest: [] }];
  for (const x of lines) {
    const part = parts.at(-1);
    if (x.big) parts.push({ title: x, rest: [] });
    else if (part.title && !part.lead && [].concat(lead).some((s) => x.l.startsWith(s))) part.lead = x;
    else if (x.l || (part.rest.length && part.rest.at(-1).l)) part.rest.push(x); // no empty line first, or twice
  }
  // A part without that paragraph shows its first line instead.
  for (const p of parts) {
    if (!p.title || p.lead || !p.rest.length) continue;
    p.lead = p.rest.shift();
    if (p.rest.length && !p.rest[0].l) p.rest.shift();
  }
  const join = (list) => list.map((x) => x.html).join('');
  return parts.map((p) => !p.title ? join(p.rest) : p.title.html + (p.lead?.html || '') + (p.rest.length
    ? `<details class="r-more"><summary><span class="more">Read more &gt;&gt;</span><span class="less">Read less</span></summary>${join(p.rest)}</details>` : '')).join('');
}

// Gottman sections open as a page to read; Edit is a button there.
function readSheet(f) {
  const pin = foodPin(f), note = f.note || '', ink = fitInk(f.ink, note.length);
  let at = 0;
  // A line that is coloured from start to end is a title, the red ones larger.
  // A line with a tab in it is a table row (that is also how a table arrives when it is pasted).
  const lines = note.split('\n').map((l) => {
    const c = ink.slice(at, at + l.length);
    at += l.length + 1;
    if (l.includes('\t')) {
      let from = 0;
      return { l, html: `<div class="r-row">${l.split('\t').map((cell) => { const part = c.slice(from, from + cell.length); from += cell.length + 1; return `<span>${inkHtml(cell, part)}</span>`; }).join('')}</div>` };
    }
    const title = l && c[0] !== '0' && c === c[0].repeat(l.length);
    const big = title && c[0] === '1';
    return { l, big, html: `<div class="${big ? 'r-big' : title ? 'r-head' : l ? '' : 'r-gap'}">${l ? noteHtml(l, c) : ''}</div>` };
  });
  const fold = GOTTMAN.find((g) => g.id === f.id)?.fold;
  const body = fold ? foldParts(lines, fold) : lines.map((x) => x.html).join('');
  openSheet(`
    <div class="ed-bar r-bar">
      <button class="btn ghost sm" data-act="edit">Edit</button>
      <button class="btn sm" data-act="done">Done</button>
    </div>
    <h2 class="sheet-title r-title">${esc(f.name)}</h2>
    ${f.sub ? `<p class="r-sub">${esc(f.sub)}</p>` : ''}
    ${pin ? `<div class="r-pic${pin.startsWith('https:') ? '' : ' wide'}"><span class="taped"><img src="${esc(pin)}" alt=""></span></div>` : ''}
    <div class="r-text">${body}</div>`, (sh, close) => {
    sh.addEventListener('click', (ev) => {
      const act = ev.target.closest('[data-act]')?.dataset.act;
      if (act) close();
      if (act === 'edit') foodSheet(f);
    });
  }, { full: true });
}

function foodSheet(item) {
  const isNew = !item;
  const tab = FOOD[V.food];
  const f = { name: '', note: '', list: tab.groups ? Object.keys(tab.groups)[0] : V.food, ...item };
  let pin = isNew ? nextFoodPin() : foodPin(f);
  openSheet(`
    <h2 class="sheet-title">${isNew ? tab.add : 'Edit'}</h2>
    ${tab.groups ? `<label class="field"><span>Section</span><select name="list">${Object.entries(tab.groups).map(([k, v]) => `<option value="${k}"${k === f.list ? ' selected' : ''}>${v}</option>`).join('')}</select></label>` : ''}
    <label class="field"><span>${tab.field || 'Food'}</span><input name="name" value="${esc(f.name)}" placeholder="${tab.example}" autocomplete="off"></label>
    ${f.list === 'gottman' ? `<label class="field"><span>Subtitle (optional)</span><input name="sub" value="${esc(f.sub || '')}" autocomplete="off"></label>` : ''}
    <label class="field"><span>${f.list === 'gottman' ? 'Text' : 'Notes (optional)'}</span>
      <div class="ink-box"><div class="ink-mirror" aria-hidden="true"></div><textarea name="note" rows="7">${esc(f.note)}</textarea></div></label>
    <div class="note-tools">
      <button type="button" class="pill bullet-btn">• Bullet</button>
      <div class="inks" role="group" aria-label="Text colour">${INKS.map((k, i) => `<button type="button" class="ink-sw" data-ink="${i}" style="--c:${k.c}" aria-label="${k.name} text"></button>`).join('')}</div>
    </div>
    <div class="m-pick"></div>
    <div class="pin-btns">
      <button type="button" class="link" data-act="pin-next">Change picture</button>
      <button type="button" class="link" data-act="pin-none">Remove picture</button>
    </div>
    ${isNew ? '' : '<button class="link danger" data-act="del">Delete</button>'}
    <div class="sheet-actions">
      <button class="btn ghost" data-act="cancel">Cancel</button>
      <button class="btn" data-act="save">Save</button>
    </div>`, (sh, close) => {
    const nameIn = $('[name=name]', sh);
    const noteIn = $('[name=note]', sh);
    const colours = inkNotes(noteIn, $('.ink-mirror', sh), $('.inks', sh), f.ink);
    bulletNotes(noteIn, $('.bullet-btn', sh), colours.sync);
    const showPin = () => {
      $('.m-pick', sh).hidden = !pin;
      $('.m-pick', sh).innerHTML = pin ? foodPicture(pin, 'Section picture') : '';
      $('[data-act=pin-next]', sh).textContent = pin ? 'Change picture' : 'Add a picture';
      $('[data-act=pin-next]', sh).hidden = !FOOD_PINS.length;
      $('[data-act=pin-none]', sh).hidden = !pin;
    };
    showPin();
    sh.addEventListener('click', async (ev) => {
      const act = ev.target.closest('[data-act]')?.dataset.act;
      if (act === 'cancel') close();
      if (act === 'pin-next' || act === 'pin-none') { pin = act === 'pin-next' ? nextFoodPin(pin) : ''; showPin(); }
      if (act === 'del' && (f.list !== 'gottman' || confirm(`Delete “${f.name}” and its text? This can’t be undone.`))) {
        const ready = READY.some((g) => g.id === f.id);
        S.food = S.food.filter((x) => x.id !== f.id);
        if (ready) { // remembers not to show it again
          const rec = { id: f.id, list: f.list, name: '', note: '', gone: true, createdAt: f.createdAt };
          S.food.push(rec);
          await db.put('food', rec);
        } else await db.del('food', f.id);
        close();
        render();
      }
      if (act === 'save') {
        const name = nameIn.value.trim();
        if (!name) { nameIn.classList.add('err'); nameIn.focus(); return; }
        const rec = { ...f, id: f.id || uid(), name, pin, note: noteIn.value.trim(), ink: colours.value(), createdAt: f.createdAt || Date.now() };
        if (tab.groups) rec.list = $('[name=list]', sh).value;
        if (f.list === 'gottman') rec.sub = $('[name=sub]', sh).value.trim();
        const i = S.food.findIndex((x) => x.id === rec.id);
        if (i < 0) S.food.push(rec); else S.food[i] = rec;
        await db.put('food', rec);
        close();
        render();
      }
    });
    if (isNew) setTimeout(() => nameIn.focus(), 320);
  });
}

/* ================= roadmaps ================= */
// Milestones are kept in the same saved list as the Food & Beauty notes (each item says which
// list it belongs to), so they are synced and backed up with everything else.
const ROADS = {
  art: { label: 'Art', list: 'road-art', pictures: [1, 2, 3, 4, 5] },
  podcast: { label: 'Podcast', list: 'road-podcast', pictures: [4, 5, 1, 3, 2] },
};
// Each road starts with five picture milestones to fill in. They are only saved once you change
// them, so a device that opens the app later can never overwrite what you wrote on another one.
const starters = (list, pictures) => pictures.map((p, i) => ({ id: `${list}-${i + 1}`, list, name: '', when: '', note: '', image: `road-${p}.jpg`, order: i, createdAt: 0 }));
function milestones(road = V.road) {
  const { list, pictures } = ROADS[road];
  const saved = S.food.filter((x) => x.list === list);
  return [...saved, ...starters(list, pictures).filter((x) => !saved.some((y) => y.id === x.id))]
    .filter((x) => !x.gone).sort((a, b) => a.order - b.order || a.createdAt - b.createdAt);
}

function renderRoadmaps() {
  const items = milestones();
  let html = `<h1 class="page-title">Roadmaps</h1>
    <div class="food-tabs road-tabs" role="tablist">${Object.entries(ROADS).map(([k, v]) =>
      `<button role="tab" class="${k}${V.road === k ? ' on' : ''}" aria-selected="${V.road === k}" data-act="road-${k}">${v.label}</button>`).join('')}</div>
    <div class="road ${V.road}">`;
  items.forEach((m, i) => {
    html += `<button class="mile" data-mile="${m.id}">
      <span class="m-dot">${i + 1}</span>
      <span class="m-pic">${m.image ? `<span class="taped"><img src="${m.image}" alt="" loading="lazy"></span>` : ''}</span>
      <span class="m-text"><small class="${m.when ? '' : 'todo'}">${esc(m.when) || 'Date'}</small><b class="${m.name ? (m.name.includes('• ') ? 'list' : '') : 'todo'}">${m.name ? noteHtml(m.name) : 'Milestone name'}</b></span>
    </button>`;
  });
  html += `<svg class="road-tip" viewBox="0 0 40 34" aria-hidden="true"><path d="M20 0C19.4 10 20.5 20 20 31M6 16C11 21 16 26 20 31.5C24 26 29 20.500 34.500 15.500"/></svg></div>
    <button class="fab" data-act="add-mile" aria-label="Add a milestone">${ICON.plus}</button>`;
  $('#view').innerHTML = html;
}

function mileSheet(item) {
  const isNew = !item;
  const m = { name: '', when: '', note: '', image: '', list: ROADS[V.road].list, ...item };
  let image = m.image;
  const picInner = () => image ? `<span class="taped"><img src="${image}" alt="Milestone picture"></span>` : `<span class="taped"><span class="m-blank">${ICON.camera}Add picture</span></span>`;
  const save = async (rec) => {
    const i = S.food.findIndex((x) => x.id === rec.id);
    if (i < 0) S.food.push(rec); else S.food[i] = rec;
    await db.put('food', rec);
  };
  openSheet(`
    <h2 class="sheet-title">${isNew ? 'New milestone' : 'Edit milestone'}</h2>
    <label class="field"><span>Date</span><input class="pen" name="when" value="${esc(m.when)}" placeholder="e.g. March 2027" autocomplete="off"></label>
    <label class="field"><span>Milestone name</span><textarea name="name" rows="4">${esc(m.name)}</textarea></label>
    <div class="note-tools"><button type="button" class="pill bullet-btn">• Bullet</button></div>
    <button type="button" class="m-pick" data-act="pick" aria-label="Choose a picture">${picInner()}</button>
    <input type="file" accept="image/*" class="file-in" hidden>
    <button class="link" data-act="rm-pic" ${image ? '' : 'hidden'}>Remove picture</button>
    ${isNew ? '' : `
      <div class="row-btns">
        <button class="btn ghost sm" data-act="up">↑ Move up</button>
        <button class="btn ghost sm" data-act="down">Move down ↓</button>
      </div>
      <button class="link danger" data-act="del">Delete this milestone</button>`}
    <div class="sheet-actions">
      <button class="btn ghost" data-act="cancel">Cancel</button>
      <button class="btn" data-act="save">Save</button>
    </div>`, (sh, close) => {
    const nameIn = $('[name=name]', sh), whenIn = $('[name=when]', sh), fileIn = $('.file-in', sh);
    bulletNotes(nameIn, $('.bullet-btn', sh), () => {});
    const showPic = () => { $('.m-pick', sh).innerHTML = picInner(); $('[data-act=rm-pic]', sh).hidden = !image; };
    fileIn.addEventListener('change', async () => {
      const f = fileIn.files[0];
      if (!f) return;
      try { image = await shrinkPhoto(f, 800, 1000); showPic(); } catch { toast('Couldn’t read that image'); }
      fileIn.value = '';
    });
    sh.addEventListener('click', async (ev) => {
      const act = ev.target.closest('[data-act]')?.dataset.act;
      if (act === 'pick') fileIn.click();
      if (act === 'rm-pic') { image = ''; showPic(); }
      if (act === 'cancel') close();
      if (act === 'up' || act === 'down') {
        const list = milestones();
        const i = list.findIndex((x) => x.id === m.id), j = i + (act === 'up' ? -1 : 1);
        if (i < 0 || j < 0 || j >= list.length) return;
        [list[i], list[j]] = [list[j], list[i]];
        for (const [n, x] of list.entries()) if (x.order !== n) await save({ ...x, order: n });
        renderRoadmaps();
      }
      if (act === 'del' && confirm(`Delete “${m.name.split('\n')[0].replace('• ', '') || 'this milestone'}”? This can’t be undone.`)) {
        if (m.id.startsWith(`${m.list}-`)) await save({ ...m, name: '', when: '', image: '', gone: true }); // remembers not to show it again
        else {
          S.food = S.food.filter((x) => x.id !== m.id);
          await db.del('food', m.id);
        }
        close();
        render();
      }
      if (act === 'save') {
        const name = nameIn.value.replace(/(^|\n)•\s*$/, '').trim(), when = whenIn.value.trim();
        if (isNew && !name) { nameIn.classList.add('err'); nameIn.focus(); return; }
        const cur = milestones().find((x) => x.id === m.id); // its place may have moved
        const rec = { ...m, ...cur, id: m.id || uid(), name, when, image, createdAt: m.createdAt ?? Date.now() };
        rec.order ??= Math.max(-1, ...milestones().map((x) => x.order)) + 1;
        await save(rec);
        close();
        render();
      }
    });
    setTimeout(() => { if (!whenIn.value) whenIn.focus(); }, 320);
  });
}

/* ================= backup ================= */
function daysSince(iso) {
  return iso ? Math.floor((Date.now() - new Date(iso).getTime()) / 86400000) : Infinity;
}
function hasData() {
  return S.journal.length || S.books.length || S.toread.length || S.food.length || [...S.checks.values()].some((s) => s.size);
}
function updateBackupDot() {
  const due = hasData() && daysSince(S.meta.lastBackup) > 14;
  $('.tab[data-tab=backup]').classList.toggle('dot', !!due);
}
const isStandalone = () => matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;

function renderBackup() {
  const d = daysSince(S.meta.lastBackup);
  const last = d === Infinity ? 'never' : d === 0 ? 'today' : d === 1 ? 'yesterday' : `${d} days ago`;
  const active = S.habits.filter((h) => !h.archived).length;
  $('#view').innerHTML = `
    <h1 class="page-title">Backup</h1>
    ${sync.available ? '<section class="card sync-card"></section>' : ''}
    <section class="card">
      ${sync.available ? `<h2>Backup file</h2>
      <p class="muted">An extra copy to keep in iCloud Drive or Files. Handy once in a while, even with sync on.</p>` : `<p class="lead">Everything you write stays on this device. Nothing is uploaded anywhere.</p>
      <p class="muted">That also means if the app is deleted, so is your diary. Save a backup now and then to iCloud Drive, Google Drive or Files.</p>`}
      <div class="stats">
        <div><b>${active}</b><span>habits</span></div>
        <div><b>${S.journal.length}</b><span>entries</span></div>
        <div><b>${S.books.length}</b><span>books</span></div>
        <div><b>${S.toread.length}</b><span>to read</span></div>
      </div>
      <p class="last">Last backup: <b>${last}</b></p>
      <div class="stack">
        <button class="btn" data-act="export">Save a backup</button>
        <button class="btn ghost" data-act="import">Restore from a backup</button>
      </div>
      <input type="file" accept=".json,application/json" class="import-in" hidden>
    </section>
    ${isStandalone() ? '' : `
    <section class="card">
      <h2>Put it on your home screen</h2>
      <p class="muted">Then it opens full screen like a normal app and works offline.</p>
      <ol class="steps">
        <li><b>iPhone:</b> open this page in Safari → tap <b>Share</b> → <b>Add to Home Screen</b>.</li>
        <li><b>Android:</b> open it in Chrome → tap <b>⋮</b> → <b>Install app</b> (or <b>Add to Home screen</b>).</li>
      </ol>
    </section>`}
    <p class="foot">Diary · version 31</p>`;
  showSync();
}

/* ---- sync card ---- */
function syncLine() {
  const s = sync.status;
  if (s.error) return s.error;
  if (!s.on) return '';
  if (s.phase === 'offline') return 'No internet right now. Your changes are safe here and will sync by themselves.';
  if (s.phase === 'working') return 'Syncing…';
  return 'Everything is up to date.';
}
function showSync() {
  const card = $('.sync-card');
  if (!card) return;
  const mode = sync.status.on ? 'on' : 'off';
  if (card.dataset.mode !== mode || !card.firstChild) {
    card.dataset.mode = mode;
    card.innerHTML = mode === 'on' ? `
      <h2>Sync is on</h2>
      <p class="muted sync-email"></p>
      <p class="sync-line" role="status"></p>
      <button class="link" data-act="sync-off">Turn off sync on this device</button>` : `
      <h2>Sync your phone and laptop</h2>
      <p class="muted">Sign in with the same email and password on each device. Whatever you add on one then appears on the other.</p>
      <form class="sync-form">
        <label class="field"><span>Email</span><input type="email" name="email" autocomplete="username" autocapitalize="off" required></label>
        <label class="field"><span>Password</span><input type="password" name="password" autocomplete="current-password" required></label>
        <p class="sync-line" role="status"></p>
        <button class="btn">Turn on sync</button>
      </form>`;
    $('.sync-form', card)?.addEventListener('submit', async (e) => {
      e.preventDefault();
      const f = e.target, btn = $('.btn', f);
      btn.disabled = true;
      $('.sync-line', f).textContent = 'Signing in…';
      const problem = await sync.signIn(f.email.value.trim(), f.password.value);
      btn.disabled = false;
      if (f.isConnected) $('.sync-line', f).textContent = problem;
    });
  }
  if ($('.sync-email', card)) $('.sync-email', card).textContent = sync.status.email;
  const line = syncLine();
  if (mode === 'on' || line) $('.sync-line', card).textContent = line;
}

async function exportBackup() {
  const data = {
    app: 'diary', version: 1, exportedAt: new Date().toISOString(),
    habits: S.habits,
    checks: [...S.checks].filter(([, s]) => s.size).map(([date, s]) => ({ date, done: [...s] })),
    journal: S.journal, books: S.books, toread: S.toread, food: S.food,
  };
  const name = `diary-backup-${today()}.json`;
  const blob = new Blob([JSON.stringify(data)], { type: 'application/json' });
  const file = new File([blob], name, { type: 'application/json' });
  const mobile = matchMedia('(pointer: coarse)').matches;
  if (mobile && navigator.canShare?.({ files: [file] })) {
    try {
      await navigator.share({ files: [file], title: 'Diary backup' });
    } catch (err) {
      if (err.name === 'AbortError') return;
      downloadBlob(blob, name);
    }
  } else {
    downloadBlob(blob, name);
  }
  await setMeta('lastBackup', new Date().toISOString());
  render();
  toast('Backup saved');
}

function downloadBlob(blob, name) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = name;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 5000);
}

// A books-only file adds to the diary; nothing already there is changed or removed.
async function addBooks(data) {
  const key = (b) => String(b.title).trim().toLowerCase();
  const have = new Set([...S.books, ...S.toread].map(key));
  const fresh = (list) => (list || []).filter((b) => b.id && b.title && !have.has(key(b)));
  const books = fresh(data.books), toread = fresh(data.toread);
  if (!books.length && !toread.length) { toast('Those books are already here'); return; }
  if (!confirm(`Add ${books.length} read and ${toread.length} to-read books? Nothing else changes.`)) return;
  for (const b of books) await db.put('books', b);
  for (const b of toread) await db.put('toread', b);
  await load();
  await colorTitles();
  render();
  toast('Books added');
}

async function importBackup(file) {
  let data;
  try { data = JSON.parse(await file.text()); } catch { toast('That file isn’t a diary backup'); return; }
  if (data?.app !== 'diary') { toast('That file isn’t a diary backup'); return; }
  if (data.kind === 'books') return addBooks(data);
  const when = data.exportedAt ? new Date(data.exportedAt).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' }) : 'an unknown date';
  const summary = `${(data.journal || []).length} entries, ${(data.books || []).length} books`;
  if (!confirm(`Replace everything in the app with the backup from ${when} (${summary})?\n\nWhat’s in the app now will be overwritten${sync.status.on ? ', on all your devices' : ''}.`)) return;
  await db.replaceAll(data);
  await load();
  await setUpBrain(); // older backups have no Daily Brain columns
  await colorTitles();
  await pinEntries();
  render();
  toast('Diary restored');
}

/* ================= sheets ================= */
function openSheet(inner, mount, { full = false } = {}) {
  const wrap = document.createElement('div');
  wrap.className = 'sheet-wrap';
  wrap.innerHTML = `<div class="scrim"></div><div class="sheet${full ? ' full' : ''}" role="dialog" aria-modal="true">${inner}</div>`;
  $('#sheet-root').append(wrap);
  document.body.classList.add('noscroll');
  let cleanup;
  const close = () => {
    cleanup?.();
    wrap.classList.remove('open');
    document.body.classList.remove('noscroll');
    setTimeout(() => { wrap.remove(); if (updateDue) reloadForUpdate(); else if (refreshDue) refresh(); }, 300);
  };
  $('.scrim', wrap).addEventListener('click', close);
  cleanup = mount?.($('.sheet', wrap), close);
  requestAnimationFrame(() => requestAnimationFrame(() => wrap.classList.add('open')));
  return close;
}

/* ================= events ================= */
async function onClick(e) {
  const el = e.target.closest('[data-d],[data-hid],[data-entry],[data-book],[data-tbr],[data-tbr-done],[data-food],[data-mile],[data-flip],[data-act]');
  if (!el) return;
  const ds = el.dataset;
  if (ds.d) return toggleCell(el);
  if (ds.hid) return habitSheet(S.habits.find((h) => h.id === ds.hid));
  if (ds.entry) return entrySheet(S.journal.find((x) => x.id === ds.entry));
  if (ds.book) return bookSheet(S.books.find((x) => x.id === ds.book));
  if (ds.flip) return flipPortion(el);
  if (ds.mile) return mileSheet(milestones().find((x) => x.id === ds.mile));
  if (ds.food) {
    const f = tabItems().find((x) => x.id === ds.food);
    return f.list === 'gottman' ? readSheet(f) : foodSheet(f);
  }
  if (ds.tbr) return tbrSheet(S.toread.find((x) => x.id === ds.tbr));
  if (ds.tbrDone) {
    const t = S.toread.find((x) => x.id === ds.tbrDone);
    return bookSheet({ title: t.title, author: t.author, titleColor: t.titleColor, cover: t.cover || '' }, { fromTbr: t.id });
  }
  switch (ds.act) {
    case 'm-prev': return shiftMonth(-1);
    case 'm-next': return shiftMonth(1);
    case 'm-today': V.y = new Date().getFullYear(); V.m = new Date().getMonth(); renderHabits(); return scrollToToday();
    case 'add-habit': return habitSheet(null);
    case 'new-entry': return entrySheet(null);
    case 'bt-read': V.books = 'read'; return renderBooks();
    case 'bt-tbr': V.books = 'tbr'; fillToRead(); return renderBooks();
    case 'add-book': return bookSheet(null);
    case 'add-tbr': return tbrSheet(null);
    case 'food-protein': V.food = 'protein'; return renderFood();
    case 'food-avoid': V.food = 'avoid'; return renderFood();
    case 'food-hair': V.food = 'hair'; return renderFood();
    case 'food-skin': V.food = 'skin'; return renderFood();
    case 'food-gottman': V.food = 'gottman'; return renderFood();
    case 'food-military': V.food = 'military'; return renderFood();
    case 'add-food': return foodSheet(null);
    case 'road-art': V.road = 'art'; return renderRoadmaps();
    case 'road-podcast': V.road = 'podcast'; return renderRoadmaps();
    case 'add-mile': return mileSheet(null);
    case 'sync-off':
      if (confirm('Turn off sync on this device? Your diary stays here, but new entries won’t be shared.')) sync.signOut();
      return;
    case 'export': return exportBackup();
    case 'import': {
      const inp = $('.import-in');
      inp.onchange = () => { if (inp.files[0]) importBackup(inp.files[0]); inp.value = ''; };
      return inp.click();
    }
  }
}

function registerSW() {
  if (!('serviceWorker' in navigator)) return;
  const local = ['localhost', '127.0.0.1'].includes(location.hostname);
  if (local && !location.search.includes('sw')) return; // keep local testing fresh
  const sw = navigator.serviceWorker;
  // When a new version has been downloaded, switch to it straight away.
  if (sw.controller) sw.addEventListener('controllerchange', () => { updateDue = true; reloadForUpdate(); });
  sw.register('sw.js', { updateViaCache: 'none' }).then((reg) => {
    document.addEventListener('visibilitychange', () => { if (!document.hidden) reg.update().catch(() => {}); });
  }).catch(() => {});
}
// Never under an open form: then it waits until the form is closed.
let updateDue = false;
function reloadForUpdate() {
  if (!$('.sheet-wrap')) location.reload();
}

async function init() {
  db.whenFailed(() => toast('That didn’t save. Reload the page and try again.', 6000));
  await load();
  if (S.meta.habitSet !== HABIT_SET) await setUpHabits();
  $('#view').addEventListener('click', onClick);
  $('#view').addEventListener('keydown', (e) => {
    if ((e.key === 'Enter' || e.key === ' ') && e.target.matches('[data-book]')) { e.preventDefault(); e.target.click(); }
  });
  window.addEventListener('hashchange', route);
  // When the app is reopened on a new day, move "today" along.
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden && TRACKERS[V.tab] && !$('.sheet-wrap')) renderHabits();
  });
  if (!S.meta.brainSet) await setUpBrain();
  if (!S.meta.tbdFilled) await fillTbd();
  await colorTitles();
  await loadPins();
  await pinEntries();
  route();
  navigator.storage?.persist?.().catch(() => {});
  const starters = [...MY_HABITS, ...STARTER_HABITS].map((n) => n.toLowerCase());
  sync.start({
    onData: refresh,
    onStatus: showSync,
    isStarter: (h) => starters.includes(h.name.toLowerCase()) || BRAIN_HABITS.some(([id, name]) => h.id === id && h.name === name),
  }).catch((e) => console.warn('sync', e));
  registerSW();
  setTimeout(() => fillToRead().catch(() => {}), 5000); // after changes from other devices have arrived
}

init().catch((err) => {
  console.error(err);
  $('#view').innerHTML = `<div class="empty"><span class="hand">Something went wrong</span><p>${esc(err.message)}</p></div>`;
});
