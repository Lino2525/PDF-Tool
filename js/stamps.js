// Stempel-Bibliothek: eingebaute Stempel + eigene Bilder (lokal in IndexedDB)
import { idbGet, idbPut } from './store.js';

const BUILTIN = [{ id: 'entwurf', name: 'Entwurf', url: new URL('../stamps/entwurf.png', import.meta.url).href, type: 'image/png' }];

const lib = new Map(); // id -> {id, name, type, bytes, img, w, h, builtin}
let onChange = () => {};
export const setStampListener = (fn) => { onChange = fn; };

function loadImg(entry) {
  return new Promise((res) => {
    const url = URL.createObjectURL(new Blob([entry.bytes], { type: entry.type }));
    const img = new Image();
    img.onload = () => { entry.img = img; entry.w = img.naturalWidth; entry.h = img.naturalHeight; res(entry); };
    img.onerror = () => res(entry);
    img.src = url;
  });
}

export async function loadStamps() {
  for (const b of BUILTIN) {
    try {
      const bytes = new Uint8Array(await (await fetch(b.url)).arrayBuffer());
      lib.set(b.id, await loadImg({ ...b, bytes, builtin: true }));
    } catch (err) { console.warn('Stempel', b.id, err); }
  }
  const custom = (await idbGet('stamps').catch(() => null)) || [];
  for (const c of custom) lib.set(c.id, await loadImg({ ...c, bytes: new Uint8Array(c.bytes) }));
  onChange();
}

async function persist() {
  const custom = [...lib.values()].filter((e) => !e.builtin).map(({ id, name, type, bytes }) => ({ id, name, type, bytes }));
  await idbPut('stamps', custom);
}

export const stampList = () => [...lib.values()];
export const getStamp = (id) => lib.get(id);

export async function addStampBytes(bytes, type, name, id) {
  id = id || 'st' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
  if (lib.has(id)) return lib.get(id);
  const e = await loadImg({ id, name: name || 'Stempel', type, bytes });
  if (!e.img) throw new Error('Bild konnte nicht gelesen werden');
  lib.set(id, e);
  await persist();
  onChange();
  return e;
}

export async function addStampFile(file) {
  let type = file.type;
  let bytes = new Uint8Array(await file.arrayBuffer());
  // Nur PNG/JPEG lassen sich direkt einbetten – alles andere über Canvas in PNG umwandeln
  if (type !== 'image/png' && type !== 'image/jpeg') {
    const img = await loadImg({ bytes, type });
    if (!img.img) throw new Error('Bildformat wird nicht unterstützt');
    const c = document.createElement('canvas');
    c.width = img.w; c.height = img.h;
    c.getContext('2d').drawImage(img.img, 0, 0);
    bytes = new Uint8Array(await (await new Promise((r) => c.toBlob(r, 'image/png'))).arrayBuffer());
    type = 'image/png';
  }
  return addStampBytes(bytes, type, file.name.replace(/\.[^.]+$/, ''));
}

export async function removeStamp(id) {
  const e = lib.get(id);
  if (!e || e.builtin) return;
  lib.delete(id);
  await persist();
  onChange();
}

// Für den bearbeitbaren Export: verwendete eigene Stempel als Base64 mitgeben
export function stampPayload(ids) {
  const out = {};
  for (const id of ids) {
    const e = lib.get(id);
    if (!e || e.builtin) continue;
    let s = '';
    for (let i = 0; i < e.bytes.length; i++) s += String.fromCharCode(e.bytes[i]);
    out[id] = { name: e.name, type: e.type, b64: btoa(s) };
  }
  return out;
}
export async function importPayload(p) {
  for (const [id, v] of Object.entries(p || {})) {
    if (lib.has(id)) continue;
    const bin = atob(v.b64);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    await addStampBytes(bytes, v.type, v.name, id);
  }
}
