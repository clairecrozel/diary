// Storage: everything lives in IndexedDB on the device. When sync is on (sync.js), changes
// are also noted in the "outbox" so they can be sent to your other devices, even much later.
const NAME = 'diary';
const VERSION = 3;
export const STORES = { habits: 'id', checks: 'date', journal: 'id', books: 'id', toread: 'id', food: 'id', meta: 'key' };
export const SYNCED = Object.keys(STORES).filter((s) => s !== 'meta');

let dbPromise;
function open() {
  if (!dbPromise) {
    dbPromise = new Promise((resolve, reject) => {
      const req = indexedDB.open(NAME, VERSION);
      req.onupgradeneeded = () => {
        const d = req.result;
        for (const [store, keyPath] of Object.entries({ ...STORES, outbox: 'k' })) {
          if (!d.objectStoreNames.contains(store)) d.createObjectStore(store, { keyPath });
        }
      };
      req.onsuccess = () => {
        req.result.onversionchange = () => { req.result.close(); dbPromise = undefined; };
        resolve(req.result);
      };
      req.onerror = () => { dbPromise = undefined; reject(req.error); };
    });
  }
  return dbPromise;
}

// Runs fn(store getter, set result) in one transaction: either all of it is saved or none.
export async function tx(names, mode, fn) {
  const d = await open();
  return new Promise((resolve, reject) => {
    const t = d.transaction(names, mode);
    let out;
    fn((n) => t.objectStore(n), (v) => { out = v; });
    t.oncomplete = () => resolve(out);
    t.onerror = () => reject(t.error);
    t.onabort = () => reject(t.error);
  });
}

export const getAll = (store) => tx([store], 'readonly', (s, done) => { s(store).getAll().onsuccess = (e) => done(e.target.result); });

/* ---- changes made on this device ---- */
let edits = 0;
export const editCount = () => edits;
let onEdit = () => {};
export const whenEdited = (fn) => { onEdit = fn; };
let onFail = () => {};
export const whenFailed = (fn) => { onFail = fn; };

let seq = 0;
const stamp = () => `${Date.now()}-${seq++}-${Math.random().toString(36).slice(2)}`;
export const note = (store, id, extra) => ({ k: extra ? `${store}~${id}~${extra.habit}` : `${store}~${id}`, store, id, n: stamp(), ...extra });

async function edit(names, fn) {
  edits++;
  try { await tx([...names, 'outbox'], 'readwrite', fn); } catch (e) { onFail(e); throw e; }
  onEdit();
}

export function put(store, value) {
  if (store === 'meta') return tx(['meta'], 'readwrite', (s) => s('meta').put(value));
  return edit([store], (s) => { s(store).put(value); s('outbox').put(note(store, value[STORES[store]])); });
}
export function del(store, key) {
  return edit([store], (s) => { s(store).delete(key); s('outbox').put(note(store, key)); });
}
// Ticks are saved one by one, so ticking on two devices on the same day never clashes.
export function tick(date, habit, on) {
  return edit(['checks'], (s) => {
    s('checks').get(date).onsuccess = (e) => {
      const done = new Set(e.target.result?.done);
      if (on) done.add(habit); else done.delete(habit);
      s('checks').put({ date, done: [...done] });
      s('outbox').put(note('checks', date, { habit, on }));
    };
  });
}

// Replace all diary data at once (used when restoring a backup).
export function replaceAll(data) {
  const names = SYNCED.filter((n) => Array.isArray(data[n]));
  return edit(names, (s) => {
    for (const n of names) {
      const key = STORES[n];
      s(n).getAll().onsuccess = (e) => {
        const before = e.target.result, after = data[n];
        s(n).clear();
        for (const v of after) s(n).put(v);
        if (n === 'checks') {
          const ticks = (list) => new Set(list.flatMap((c) => c.done.map((h) => `${c.date}~${h}`)));
          const was = ticks(before), is = ticks(after);
          for (const t of new Set([...was, ...is])) {
            const at = t.indexOf('~');
            s('outbox').put(note('checks', t.slice(0, at), { habit: t.slice(at + 1), on: is.has(t) }));
          }
        } else {
          for (const id of new Set([...before, ...after].map((v) => v[key]))) s('outbox').put(note(n, id));
        }
      };
    }
  });
}
