// Storage: everything lives in IndexedDB on the device. Nothing is sent anywhere.
const NAME = 'diary';
const VERSION = 2;
export const STORES = { habits: 'id', checks: 'date', journal: 'id', books: 'id', toread: 'id', food: 'id', meta: 'key' };

let dbPromise;
function open() {
  if (!dbPromise) {
    dbPromise = new Promise((resolve, reject) => {
      const req = indexedDB.open(NAME, VERSION);
      req.onupgradeneeded = () => {
        const d = req.result;
        for (const [store, keyPath] of Object.entries(STORES)) {
          if (!d.objectStoreNames.contains(store)) d.createObjectStore(store, { keyPath });
        }
      };
      req.onsuccess = () => {
        req.result.onversionchange = () => { req.result.close(); dbPromise = undefined; };
        resolve(req.result);
      };
      req.onerror = () => reject(req.error);
    });
  }
  return dbPromise;
}

async function run(store, mode, fn) {
  const d = await open();
  return new Promise((resolve, reject) => {
    const tx = d.transaction(store, mode);
    let out;
    const req = fn(tx.objectStore(store));
    if (req) req.onsuccess = () => { out = req.result; };
    tx.oncomplete = () => resolve(out);
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error);
  });
}

export const getAll = (store) => run(store, 'readonly', (s) => s.getAll());
export const put = (store, value) => run(store, 'readwrite', (s) => s.put(value));
export const del = (store, key) => run(store, 'readwrite', (s) => s.delete(key));

// Replace all diary data at once (used when restoring a backup).
export async function replaceAll(data) {
  const d = await open();
  const names = Object.keys(STORES).filter((n) => n !== 'meta' && Array.isArray(data[n]));
  return new Promise((resolve, reject) => {
    const tx = d.transaction(names, 'readwrite');
    for (const n of names) {
      const s = tx.objectStore(n);
      s.clear();
      for (const v of data[n] || []) s.put(v);
    }
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error);
  });
}
