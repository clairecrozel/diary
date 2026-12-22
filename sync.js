// Keeps the diary the same on every device where you sign in.
// Changes made here wait in the outbox until the online copy has confirmed them, so nothing is
// lost offline. Changes from other devices arrive by themselves while the app is open.
import * as db from './db.js';
import config from './firebase-config.js';

const { STORES, SYNCED } = db;
const OVERLAP = 5 * 60000; // look back a little so no change slips between two visits
export const available = !!config;
export const status = { on: false, email: '', phase: 'off', waiting: 0, error: '' };

let remote, connecting, user, stopListening, hooks, timer, flushing = false, again = false, hiddenAt = 0;
const set = (s) => { Object.assign(status, s); hooks?.onStatus(); };
const meta = async (key) => (await db.getAll('meta')).find((m) => m.key === key)?.value;

const MESSAGES = {
  'auth/invalid-credential': 'That email or password isn’t right.',
  'auth/wrong-password': 'That email or password isn’t right.',
  'auth/user-not-found': 'That email or password isn’t right.',
  'auth/invalid-email': 'That doesn’t look like an email address.',
  'auth/missing-password': 'Type your password too.',
  'auth/too-many-requests': 'Too many tries. Wait a few minutes, then try again.',
  'auth/network-request-failed': 'No internet connection. Try again when you’re online.',
  'permission-denied': 'The online copy refused access. Its rules need checking.',
  'resource-exhausted': 'Today’s free limit is used up. Syncing carries on tomorrow.',
};
const explain = (e) => MESSAGES[e?.code] || `Something went wrong (${e?.code || e?.message || 'unknown'}).`;

export async function start(h) {
  hooks = h;
  db.whenEdited(schedule);
  if (!available) return;
  addEventListener('online', wake);
  addEventListener('offline', () => status.on && set({ phase: 'offline' }));
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) { hiddenAt = Date.now(); if (status.on) flush(); }
    else if (Date.now() - hiddenAt > 20000) wake();
  });
  if (await meta('syncOn')) { set({ on: true, phase: 'working' }); connect().catch(failed); }
}

function failed(e) {
  console.warn('sync', e);
  if (!navigator.onLine || !remote) set({ phase: 'offline', error: '' });
  else set({ phase: 'error', error: explain(e) });
}

function connect() {
  connecting ||= (async () => {
    const { connect: open } = await import('./remote.js');
    remote = await open(config);
    remote.onUser((u) => { userChanged(u).catch(failed); });
  })().catch((e) => { connecting = undefined; throw e; });
  return connecting;
}

export async function signIn(email, password) {
  try {
    await connect();
    await remote.signIn(email, password);
    return '';
  } catch (e) {
    return !remote ? MESSAGES['auth/network-request-failed'] : explain(e);
  }
}

export async function signOut() {
  stop();
  user = null;
  await db.put('meta', { key: 'syncOn', value: false });
  set({ on: false, email: '', phase: 'off', waiting: 0, error: '' });
  await remote?.signOut();
}

function stop() { stopListening?.(); stopListening = undefined; }

async function userChanged(u) {
  stop();
  user = u;
  if (!u) {
    if (status.on) set({ phase: 'error', error: 'Please sign in again.', on: false });
    return;
  }
  await db.put('meta', { key: 'syncOn', value: true });
  set({ on: true, email: u.email, phase: 'working', error: '' });
  await begin();
}

let beginning;
function begin() {
  beginning ||= (async () => {
    const u = user;
    if (await meta('syncUid') !== u.uid) {
      await firstMerge(u.uid, await remote.all(u.uid));
      await hooks.onData();
    }
    if (user !== u) return;
    await listen();
    await flush();
  })().finally(() => { beginning = undefined; });
  return beginning;
}

async function listen() {
  stop();
  const { uid } = user;
  const since = Math.max(0, (await meta('syncSeen') || 0) - OVERLAP);
  let queue = Promise.resolve();
  stopListening = remote.listen(uid, since, (docs) => {
    if (docs.length) queue = queue.then(() => receive(docs)).catch(failed);
  }, failed);
}

// Coming back online, or back to the app after a while.
async function wake() {
  if (!status.on) return;
  try {
    if (!remote) return await connect();
    if (!user) return;
    if (status.phase !== 'ok') set({ phase: 'working', error: '' });
    await remote.wake();
    await begin();
  } catch (e) { failed(e); }
}

/* ---- receiving ---- */
const keyOf = (store, id) => `${store}~${encodeURIComponent(id)}`;

async function receive(docs) {
  await db.tx([...SYNCED, 'outbox', 'meta'], 'readwrite', (s) => {
    s('outbox').getAllKeys().onsuccess = (e) => {
      const waiting = new Set(e.target.result); // newer changes made here win
      for (const d of docs) {
        if (!SYNCED.includes(d.store)) continue;
        if (d.store === 'checks') {
          s('checks').get(d.id).onsuccess = (ev) => {
            const done = new Set(ev.target.result?.done);
            for (const [h, on] of Object.entries(d.ticks || {})) {
              if (waiting.has(`checks~${d.id}~${h}`)) continue;
              if (on) done.add(h); else done.delete(h);
            }
            s('checks').put({ date: d.id, done: [...done] });
          };
        } else if (!waiting.has(`${d.store}~${d.id}`)) {
          if (d.del) s(d.store).delete(d.id); else s(d.store).put(JSON.parse(d.v));
        }
      }
    };
    s('meta').get('syncSeen').onsuccess = (e) => {
      s('meta').put({ key: 'syncSeen', value: Math.max(e.target.result?.value || 0, ...docs.map((d) => d.t)) });
    };
  });
  await hooks.onData();
}

/* ---- sending ---- */
function schedule() {
  if (!status.on) return;
  clearTimeout(timer);
  timer = setTimeout(flush, 300);
}

async function flush() {
  if (!user || !remote || await meta('syncUid') !== user.uid) return;
  if (flushing) { again = true; return; }
  flushing = true;
  try {
    for (;;) {
      again = false;
      const box = await db.getAll('outbox');
      if (!box.length) break;
      set({ waiting: box.length, phase: navigator.onLine ? 'working' : 'offline' });
      const { docs, sent } = await parcel(box);
      await remote.send(user.uid, docs); // resolves once the online copy has it
      await db.tx(['outbox'], 'readwrite', (s) => {
        for (const b of sent) {
          s('outbox').get(b.k).onsuccess = (e) => { if (e.target.result?.n === b.n) s('outbox').delete(b.k); };
        }
      });
    }
    set({ waiting: 0, phase: 'ok', error: '' });
  } catch (e) { failed(e); } finally {
    flushing = false;
    if (again) schedule();
  }
}

// The next lot to send: at most 200 items or about 3 MB (book covers are the big ones).
async function parcel(box) {
  const docs = new Map(), sent = [];
  let size = 0;
  await db.tx(SYNCED, 'readonly', (s) => {
    const next = (i) => {
      if (i >= box.length || docs.size >= 200 || size > 3e6) return;
      const b = box[i], key = keyOf(b.store, b.id);
      const add = (d) => { docs.set(key, { key, store: b.store, id: b.id, ...d }); sent.push(b); next(i + 1); };
      if (b.store === 'checks') return add({ ticks: { ...docs.get(key)?.ticks, [b.habit]: b.on } });
      s(b.store).get(b.id).onsuccess = (e) => {
        const v = e.target.result && JSON.stringify(e.target.result);
        size += v?.length || 0;
        add({ v: v || '', del: !v });
      };
    };
    next(0);
  });
  return { docs: [...docs.values()], sent };
}

/* ---- first time on this device: join what is here with what is online ---- */
async function firstMerge(uid, docs) {
  const here = Object.fromEntries(await Promise.all(SYNCED.map(async (s) => [s, await db.getAll(s)])));
  const online = Object.fromEntries(SYNCED.map((s) => [s, new Map()]));
  for (const d of docs) online[d.store]?.set(d.id, d.store === 'checks' ? d.ticks || {} : d.del ? null : JSON.parse(d.v));

  const low = (x) => String(x || '').trim().toLowerCase();
  const same = {
    habits: (x) => `${x.group || 'health'}|${low(x.name)}`,
    books: (x) => low(x.title), toread: (x) => low(x.title),
    food: (x) => (x.list.startsWith('road-') ? x.id : `${x.list}|${low(x.name)}|${x.note || ''}`),
  };
  const ticked = new Set(here.checks.flatMap((c) => c.done));
  const puts = [], dels = [], box = [], renamed = new Map();

  for (const store of SYNCED.filter((s) => s !== 'checks')) {
    const twins = new Map();
    if (same[store]) for (const r of online[store].values()) if (r) twins.set(same[store](r), r);
    const keep = new Set();
    for (const x of here[store]) {
      if (online[store].has(x.id)) {
        const r = online[store].get(x.id);
        if (store === 'journal' && r && (x.updatedAt || 0) > (r.updatedAt || 0)) { keep.add(x.id); box.push(db.note(store, x.id)); }
        continue;
      }
      const twin = same[store] && twins.get(same[store](x));
      if (twin) {
        if (store === 'habits') renamed.set(x.id, twin.id);
        dels.push([store, x.id]);
      } else if (store === 'habits' && docs.length && !ticked.has(x.id) && hooks.isStarter(x)) {
        dels.push([store, x.id]); // the app's own starting list, not something you added
      } else box.push(db.note(store, x.id));
    }
    for (const [id, r] of online[store]) if (!keep.has(id)) { if (r) puts.push([store, r]); else dels.push([store, id]); }
  }

  // Ticks from both sides are kept.
  const days = new Map(here.checks.map((c) => [c.date, new Set(c.done.map((h) => renamed.get(h) || h))]));
  for (const [date, done] of days) for (const h of done) if (!online.checks.get(date)?.[h]) box.push(db.note('checks', date, { habit: h, on: true }));
  for (const [date, ticks] of online.checks) {
    const done = days.get(date) || days.set(date, new Set()).get(date);
    for (const [h, on] of Object.entries(ticks)) if (on) done.add(h);
  }
  for (const [date, done] of days) puts.push(['checks', { date, done: [...done] }]);

  await db.tx([...SYNCED, 'outbox', 'meta'], 'readwrite', (s) => {
    s('outbox').clear();
    for (const [store, id] of dels) s(store).delete(id);
    for (const [store, v] of puts) s(store).put(v);
    for (const b of box) s('outbox').put(b);
    s('meta').put({ key: 'beforeSync', value: { at: new Date().toISOString(), ...here } }); // safety copy
    s('meta').put({ key: 'syncSeen', value: Math.max(0, ...docs.map((d) => d.t)) });
    s('meta').put({ key: 'syncUid', value: uid });
  });
}
