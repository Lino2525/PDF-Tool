// Lokale Speicherung: IndexedDB für das aktuelle Dokument, localStorage für Einstellungen.
// Nichts davon verlässt das Gerät.

const DB = 'pdftool';
const STORE = 'session';

function db() {
  return new Promise((res, rej) => {
    const r = indexedDB.open(DB, 1);
    r.onupgradeneeded = () => r.result.createObjectStore(STORE);
    r.onsuccess = () => res(r.result);
    r.onerror = () => rej(r.error);
  });
}

async function tx(mode, fn) {
  const d = await db();
  return new Promise((res, rej) => {
    const t = d.transaction(STORE, mode);
    const s = t.objectStore(STORE);
    const out = fn(s);
    t.oncomplete = () => { d.close(); res(out && out.result); };
    t.onerror = () => { d.close(); rej(t.error); };
  });
}

export const idbPut = (key, val) => tx('readwrite', (s) => s.put(val, key));
export const idbGet = (key) => tx('readonly', (s) => s.get(key));
export const idbDel = (key) => tx('readwrite', (s) => s.delete(key));

export function lsGet(key, def) {
  try { const v = localStorage.getItem('pdftool.' + key); return v == null ? def : JSON.parse(v); }
  catch { return def; }
}
export function lsSet(key, val) {
  try { localStorage.setItem('pdftool.' + key, JSON.stringify(val)); } catch { /* voll/privat */ }
}

// Bittet den Browser, die Daten nicht automatisch zu löschen
export async function requestPersist() {
  try { if (navigator.storage && navigator.storage.persist) await navigator.storage.persist(); } catch { /* egal */ }
}
