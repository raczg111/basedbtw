// Songs saved to the playlist are stored on this device so they play without data.
const DB = "basedbtw-offline", STORE = "songs";
function open(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB, 1);
    req.onupgradeneeded = () => req.result.createObjectStore(STORE);
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}
async function run<T>(mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest): Promise<T> {
  const db = await open();
  return new Promise((resolve, reject) => {
    const req = fn(db.transaction(STORE, mode).objectStore(STORE));
    req.onsuccess = () => resolve(req.result as T);
    req.onerror = () => reject(req.error);
  });
}
export const saveSong = (id: string, blob: Blob) => run<void>("readwrite", (s) => s.put(blob, id));
export const loadSong = (id: string) => run<Blob | undefined>("readonly", (s) => s.get(id));
export const deleteSong = (id: string) => run<void>("readwrite", (s) => s.delete(id));
