// PDF-Tool – Hauptlogik: Zustand, Ansicht, Rendering, Eingabe
import { openPdf, getAttachments, renderToCanvas, renderInto, releaseCanvas } from './pdfview.js';
import {
  mul, inv, apply, translate, dist, simplify, boundsOf, recognize, pointInPoly, mm2pt, pt2mm, PT_PER_MM, round3,
} from './geom.js';
import {
  strokeItem, bbox, samplePoints, hit, hitText, eraseFrom, translateItem, scaleItem, restyle, clipItemToRect, clipItemToPoly, cutItemByPoly, serialize,
} from './items.js';
import { exportPdf, blankPdf, mergeInto, ATTACH_DATA, ATTACH_ORIGINAL } from './exporter.js';
import { idbGet, idbPut, idbDel, lsGet, lsSet, requestPersist } from './store.js';
import { initUI } from './ui.js';
import { loadStamps, getStamp, setStampListener, stampPayload, importPayload } from './stamps.js';
import { capsulePolys, cutItemByBrush, polysToClip, hexRgb } from './items.js';
import { setImageResolver, measureGeom, rotateItem, drawClipCanvas, isEditable, handlesOf, applyHandle, keyPoints, handleNeighbor, shapeInfo, canFill } from './items.js';

const $ = (id) => document.getElementById(id);
const GAP = 24;            // Abstand zwischen Seiten (pt)
const RULER_H = 64;        // Linealbreite (CSS-px)
const HOLD_MS = 450;       // Halten bis zur Formerkennung
const MIN_S = 0.05, MAX_S = 80;

// ---------------------------------------------------------------- Zustand
export const S = {
  doc: null,             // {name, bytes, pdf, pages:[{proxy,w,h,vt,ox,oy}]}
  ann: [],               // pro Seite ein Array unveränderlicher Objekte
  undo: [], redo: [],
  view: { s: 1, a: 0, tx: 0, ty: 0 },
  V: [1, 0, 0, 1, 0, 0], Vi: [1, 0, 0, 1, 0, 0],
  settings: Object.assign(
    { grid: false, gridSnap: false, ruler: false, fingerDraw: 'auto', editable: true, rotateGesture: true, sideBySide: false },
    lsGet('settings', {}),
  ),
  penSeen: lsGet('penSeen', false),
  sel: null,             // {refs:[{p,it}], bbox:[x0,y0,x1,y1] (Dokument)}
  clipboard: null,       // {items, w, h}
  area: null,            // {p, r:[x0,y0,x1,y1]}
  ruler: lsGet('ruler', null), // {x,y,a} Dokumentkoordinaten
  scales: [],            // Maßstab pro Seite: {den, u, dec} oder null (= nicht festgelegt)
  mPending: null,        // erster Messpunkt {p, x, y}
  cssW: 0, cssH: 0, dpr: 1,
};

let ui = null;
const stage = $('stage');
const cBase = $('cBase'), cDetail = $('cDetail'), cInk = $('cInk'), cLive = $('cLive');
const xBase = cBase.getContext('2d', { alpha: false });
const xDetail = cDetail.getContext('2d');
const xInk = cInk.getContext('2d');
const xLive = cLive.getContext('2d');

// ---------------------------------------------------------------- Hilfen
export const saveSettings = () => lsSet('settings', S.settings);
const pageOff = (p) => [S.doc.pages[p].ox, S.doc.pages[p].oy];
export const screenToDoc = (x, y) => apply(S.Vi, x, y);
export const docToScreen = (x, y) => apply(S.V, x, y);

function pageAt(dx, dy) {
  if (!S.doc) return -1;
  for (let i = 0; i < S.doc.pages.length; i++) {
    const p = S.doc.pages[i];
    if (dx >= p.ox && dx <= p.ox + p.w && dy >= p.oy && dy <= p.oy + p.h) return i;
  }
  return -1;
}
function nearestPage(dx, dy) {
  let best = 0, bd = Infinity;
  S.doc.pages.forEach((p, i) => {
    const cx = Math.max(p.ox, Math.min(dx, p.ox + p.w)), cy = Math.max(p.oy, Math.min(dy, p.oy + p.h));
    const d = dist(dx, dy, cx, cy);
    if (d < bd) { bd = d; best = i; }
  });
  return best;
}
const pageFor = (dx, dy) => { const p = pageAt(dx, dy); return p >= 0 ? p : nearestPage(dx, dy); };

function pageMatrix(p) { // Seite -> Gerätepixel
  const [ox, oy] = pageOff(p);
  return mul([S.dpr, 0, 0, S.dpr, 0, 0], mul(S.V, translate(ox, oy)));
}

function visiblePages(margin = 0) {
  if (!S.doc) return [];
  const out = [];
  const corners = [[-margin, -margin], [S.cssW + margin, -margin], [-margin, S.cssH + margin], [S.cssW + margin, S.cssH + margin]]
    .map(([x, y]) => screenToDoc(x, y));
  const xs = corners.map((c) => c[0]), ys = corners.map((c) => c[1]);
  const x0 = Math.min(...xs), x1 = Math.max(...xs), y0 = Math.min(...ys), y1 = Math.max(...ys);
  S.doc.pages.forEach((p, i) => {
    if (p.ox + p.w >= x0 && p.ox <= x1 && p.oy + p.h >= y0 && p.oy <= y1) out.push(i);
  });
  return out;
}

const pxToPage = (px) => px / S.view.s; // CSS-px -> pt

// ---------------------------------------------------------------- Ansicht
export function setView(v, { quiet = false } = {}) {
  v.s = Math.max(MIN_S, Math.min(MAX_S, v.s));
  S.view = v;
  const c = Math.cos(v.a) * v.s, s = Math.sin(v.a) * v.s;
  S.V = [c, s, -s, c, v.tx, v.ty];
  S.Vi = inv(S.V);
  invalidate('all');
  scheduleDetail();
  if (!quiet) saveMetaSoon();
}

function applyLayout(pages) {
  if (S.settings.sideBySide) {
    // nebeneinander, oben bündig
    let x = 0;
    for (const pg of pages) { pg.ox = x; pg.oy = 0; x += pg.w + GAP; }
  } else {
    let y = 0;
    for (const pg of pages) { pg.ox = -pg.w / 2; pg.oy = y; y += pg.h + GAP; }
  }
}
export function goToPage(p) {
  if (!S.doc) return;
  const pg = S.doc.pages[Math.max(0, Math.min(S.doc.pages.length - 1, p))];
  const s = Math.min((S.cssW - 32) / pg.w, S.settings.sideBySide ? (S.cssH - 32) / pg.h : 4, 4);
  setView({ s, a: 0, tx: S.cssW / 2 - (pg.ox + pg.w / 2) * s, ty: 16 - pg.oy * s });
}
export function toggleSideBySide() {
  if (!S.doc) { S.settings.sideBySide = !S.settings.sideBySide; saveSettings(); return; }
  const p = pageFor(...screenToDoc(S.cssW / 2, S.cssH / 2));
  S.settings.sideBySide = !S.settings.sideBySide;
  saveSettings();
  clearSelection();
  applyLayout(S.doc.pages);
  goToPage(p);
}
export function fitWidth() {
  if (!S.doc) return;
  if (S.settings.sideBySide) { goToPage(pageFor(...screenToDoc(S.cssW / 2, S.cssH / 2))); return; }
  const p = S.doc.pages[pageFor(...screenToDoc(S.cssW / 2, S.cssH / 2))] || S.doc.pages[0];
  const maxW = Math.max(...S.doc.pages.map((q) => q.w));
  const s = Math.min((S.cssW - 32) / maxW, 4);
  setView({ s, a: 0, tx: S.cssW / 2, ty: 16 - p.oy * s });
}

export function rotateView(delta) {
  const cx = S.cssW / 2, cy = S.cssH / 2;
  const anchor = screenToDoc(cx, cy);
  let a = S.view.a + delta;
  a = Math.round(a / (Math.PI / 2)) * (Math.PI / 2);
  viewAround(anchor, cx, cy, S.view.s, a);
}
export function resetRotation() {
  const cx = S.cssW / 2, cy = S.cssH / 2;
  viewAround(screenToDoc(cx, cy), cx, cy, S.view.s, 0);
}
function viewAround(anchorDoc, sx, sy, s, a) {
  const c = Math.cos(a) * s, n = Math.sin(a) * s;
  const tx = sx - (c * anchorDoc[0] - n * anchorDoc[1]);
  const ty = sy - (n * anchorDoc[0] + c * anchorDoc[1]);
  setView({ s, a, tx, ty });
}

function resize() {
  const r = stage.getBoundingClientRect();
  S.cssW = r.width; S.cssH = r.height;
  S.dpr = Math.min(window.devicePixelRatio || 1, 3);
  for (const c of [cBase, cDetail, cInk, cLive]) {
    c.width = Math.round(r.width * S.dpr);
    c.height = Math.round(r.height * S.dpr);
    c.style.width = r.width + 'px';
    c.style.height = r.height + 'px';
  }
  if (S.doc) setView(S.view, { quiet: true }); else invalidate('all');
}

// ---------------------------------------------------------------- Seiten-Cache (niedrige Auflösung für Gesten)
const cache = new Map(); // p -> {canvas, scale, task}
let cacheBusy = false;
const MAX_CACHE = 8;

function cacheScale(p) {
  const pg = S.doc.pages[p];
  return Math.min(3, Math.sqrt(2.6e6 / (pg.w * pg.h)));
}

function pumpCache() {
  if (cacheBusy || !S.doc) return;
  const vis = visiblePages(S.cssH * 0.6);
  const want = vis.filter((p) => !cache.has(p));
  if (!want.length) return;
  const cy = screenToDoc(S.cssW / 2, S.cssH / 2)[1];
  want.sort((a, b) => Math.abs(S.doc.pages[a].oy + S.doc.pages[a].h / 2 - cy) - Math.abs(S.doc.pages[b].oy + S.doc.pages[b].h / 2 - cy));
  const p = want[0];
  const doc = S.doc;
  const sc = cacheScale(p);
  const job = renderToCanvas(doc.pages[p], sc, null, false);
  cache.set(p, { canvas: null, scale: sc, task: job.task });
  cacheBusy = true;
  job.promise.then((canvas) => {
    if (S.doc !== doc) { releaseCanvas(canvas); return; }
    cache.set(p, { canvas, scale: sc });
    evictCache();
    invalidate('base');
  }).catch(() => { if (S.doc === doc) cache.delete(p); })
    .finally(() => { cacheBusy = false; setTimeout(pumpCache, 0); });
}

function evictCache() {
  if (cache.size <= MAX_CACHE) return;
  const vis = new Set(visiblePages(S.cssH));
  const cy = screenToDoc(S.cssW / 2, S.cssH / 2)[1];
  const cand = [...cache.keys()].filter((p) => !vis.has(p) && cache.get(p).canvas);
  cand.sort((a, b) => Math.abs(S.doc.pages[b].oy - cy) - Math.abs(S.doc.pages[a].oy - cy));
  while (cache.size > MAX_CACHE && cand.length) {
    const p = cand.shift();
    releaseCanvas(cache.get(p).canvas);
    cache.delete(p);
  }
}

function clearCaches() {
  for (const v of cache.values()) { if (v.task) v.task.cancel(); releaseCanvas(v.canvas); }
  cache.clear();
  for (const v of clipCache.values()) { if (v.task) v.task.cancel(); releaseCanvas(v.canvas); }
  clipCache.clear();
  cancelDetail();
}

// ---------------------------------------------------------------- Detail-Rendering (gestochen scharf, inkl. Drehung)
let detailTimer = 0, detailTasks = [], detailGen = 0;

function cancelDetail() {
  clearTimeout(detailTimer);
  detailGen++;
  for (const t of detailTasks) t.cancel();
  detailTasks = [];
  cDetail.style.visibility = 'hidden';
}
function scheduleDetail() {
  cancelDetail();
  if (!S.doc) return;
  detailTimer = setTimeout(renderDetail, 140);
}
async function renderDetail() {
  if (!S.doc || activeGesture) return;
  const gen = ++detailGen;
  const vis = visiblePages();
  // Lohnt sich nur, wenn der Cache nicht scharf genug ist oder gedreht wird
  const need = vis.some((p) => S.view.s * S.dpr > cacheScale(p) * 1.05);
  if (!need) return;
  xDetail.setTransform(1, 0, 0, 1, 0, 0);
  xDetail.clearRect(0, 0, cDetail.width, cDetail.height);
  for (const p of vis) {
    const M = pageMatrix(p);
    const pg = S.doc.pages[p];
    xDetail.setTransform(...M);
    xDetail.fillStyle = '#fff';
    xDetail.fillRect(0, 0, pg.w, pg.h);
    xDetail.setTransform(1, 0, 0, 1, 0, 0);
    xDetail.save();
    const task = renderInto(xDetail, pg, M);
    detailTasks.push(task);
    try { await task.promise; } catch { xDetail.restore(); return; }
    xDetail.restore();
    if (gen !== detailGen) return;
  }
  if (gen === detailGen) cDetail.style.visibility = 'visible';
}

// ---------------------------------------------------------------- Ausschnitt-Cache (für eingefügte PDF-Bereiche)
const clipCache = new Map();
function clipKey(it) { return `${it.src}:${round3(it.sx)}:${round3(it.sy)}:${round3(it.sw)}:${round3(it.sh)}:${(it.excl || []).join(',')}:${it.tol || ''}`; }
// Magnet: Pixel in den ausgeschlossenen Farben durchsichtig machen (nur für die Anzeige; der Export filtert als Vektor)
function removeColors(canvas, excl, tol) {
  const ctx = canvas.getContext('2d');
  const img = ctx.getImageData(0, 0, canvas.width, canvas.height);
  const d = img.data, E = excl.map(hexRgb), t2 = tol * tol;
  for (let i = 0; i < d.length; i += 4) {
    if (!d[i + 3]) continue;
    for (const e of E) {
      const dr = d[i] - e[0], dg = d[i + 1] - e[1], db = d[i + 2] - e[2];
      if (dr * dr + dg * dg + db * db <= t2) { d[i + 3] = 0; break; }
    }
  }
  ctx.putImageData(img, 0, 0);
  return canvas;
}
function drawClip(ctx, it) {
  const key = clipKey(it);
  const need = Math.min(it.s * S.view.s * S.dpr * 1.25, Math.sqrt(6e6 / Math.max(1, it.sw * it.sh)), 12);
  let e = clipCache.get(key);
  if (e && e.canvas) drawClipCanvas(ctx, it, e.canvas);
  else if (!it.excl) {
    ctx.save();
    ctx.translate(it.x, it.y);
    if (it.rot) ctx.rotate(it.rot);
    ctx.setLineDash([4 / S.view.s, 4 / S.view.s]);
    ctx.strokeStyle = '#999'; ctx.lineWidth = 1 / S.view.s;
    ctx.strokeRect(0, 0, it.sw * it.s, it.sh * it.s);
    ctx.restore();
  }
  if (!e || (!e.task && e.scale < need * 0.7)) {
    const doc = S.doc;
    const job = renderToCanvas(doc.pages[it.src], need, [it.sx, it.sy, it.sw, it.sh], true);
    const old = e && e.canvas;
    e = { canvas: old, scale: need, task: job.task };
    clipCache.set(key, e);
    job.promise.then((canvas) => {
      if (S.doc !== doc) return releaseCanvas(canvas);
      releaseCanvas(old);
      if (it.excl && it.excl.length) removeColors(canvas, it.excl, it.tol || 48);
      clipCache.set(key, { canvas, scale: need });
      invalidate('ink');
    }).catch(() => {});
  }
}

// ---------------------------------------------------------------- Zeichnen der Ebenen
const dirty = { base: false, ink: false, live: false };
let rafId = 0;
export function invalidate(what) {
  if (what === 'all') dirty.base = dirty.ink = dirty.live = true;
  else dirty[what] = true;
  if (!rafId) rafId = requestAnimationFrame(frame);
}
function frame() {
  rafId = 0;
  if (dirty.base) { dirty.base = false; drawBase(); }
  if (dirty.ink) { dirty.ink = false; drawInk(); }
  if (dirty.live) { dirty.live = false; drawLive(); }
}

function drawBase() {
  const x = xBase;
  x.setTransform(1, 0, 0, 1, 0, 0);
  x.fillStyle = '#d5d8dd';
  x.fillRect(0, 0, cBase.width, cBase.height);
  if (!S.doc) return;
  x.imageSmoothingEnabled = true;
  x.imageSmoothingQuality = 'high';
  for (const p of visiblePages()) {
    const pg = S.doc.pages[p];
    x.setTransform(...pageMatrix(p));
    x.shadowColor = 'rgba(0,0,0,0.25)';
    x.shadowBlur = 8 * S.dpr;
    x.fillStyle = '#fff';
    x.fillRect(0, 0, pg.w, pg.h);
    x.shadowColor = 'transparent';
    const c = cache.get(p);
    if (c && c.canvas) x.drawImage(c.canvas, 0, 0, pg.w, pg.h);
  }
  pumpCache();
}

const selectedSet = () => (S.sel ? new Set(S.sel.refs.map((r) => r.it)) : null);

function drawGrid(x, p) {
  const pg = S.doc.pages[p];
  const pxPerMm = S.view.s * PT_PER_MM;
  const steps = [0.1, 0.2, 0.5, 1, 2, 5, 10, 20, 50, 100, 200, 500];
  const levels = steps.filter((st) => st * pxPerMm >= 7).slice(0, 3);
  const onePx = 1 / (S.view.s * S.dpr);
  // sichtbarer Bereich in Seitenkoordinaten
  const [ox, oy] = pageOff(p);
  const cs = [[0, 0], [S.cssW, 0], [0, S.cssH], [S.cssW, S.cssH]].map(([a, b]) => screenToDoc(a, b));
  const vx0 = Math.max(0, Math.min(...cs.map((c) => c[0])) - ox), vx1 = Math.min(pg.w, Math.max(...cs.map((c) => c[0])) - ox);
  const vy0 = Math.max(0, Math.min(...cs.map((c) => c[1])) - oy), vy1 = Math.min(pg.h, Math.max(...cs.map((c) => c[1])) - oy);
  if (vx1 <= vx0 || vy1 <= vy0) return;
  levels.forEach((st, li) => {
    const stepPt = mm2pt(st);
    const px = st * pxPerMm;
    const alpha = Math.min(1, (px - 7) / 25) * (li === levels.length - 1 ? 0.55 : 0.32) + 0.08;
    x.beginPath();
    for (let gx = Math.ceil(vx0 / stepPt) * stepPt; gx <= vx1; gx += stepPt) { x.moveTo(gx, vy0); x.lineTo(gx, vy1); }
    for (let gy = Math.ceil(vy0 / stepPt) * stepPt; gy <= vy1; gy += stepPt) { x.moveTo(vx0, gy); x.lineTo(vx1, gy); }
    x.strokeStyle = `rgba(40,110,200,${alpha.toFixed(3)})`;
    x.lineWidth = onePx;
    x.stroke();
  });
}

function drawInk() {
  const x = xInk;
  x.setTransform(1, 0, 0, 1, 0, 0);
  x.clearRect(0, 0, cInk.width, cInk.height);
  if (!S.doc) return;
  const skip = drag && (drag.type === 'seldrag' || drag.type === 'mhandle') ? selectedSet() : null;
  const minW = 0.8 / (S.view.s * S.dpr);
  for (const p of visiblePages()) {
    const pg = S.doc.pages[p];
    x.setTransform(...pageMatrix(p));
    x.save();
    x.beginPath(); x.rect(0, 0, pg.w, pg.h); x.clip();
    if (S.settings.grid) drawGrid(x, p);
    // Abdeckflächen zuerst (direkt über dem Plan, unter allen eigenen Zeichnungen)
    for (const pass of [true, false]) {
      for (const it of S.ann[p]) {
        if ((it.k === 'cover') !== pass) continue;
        if (skip && skip.has(it)) continue;
        if (it.t === 'k') drawClip(x, it); else strokeItem(x, it, minW);
      }
    }
    x.restore();
  }
}

function drawRuler(x) {
  const r = S.ruler;
  const [px, py] = docToScreen(r.x, r.y);
  const ang = r.a + S.view.a;
  const L = Math.hypot(S.cssW, S.cssH) * 2;
  x.save();
  x.translate(px, py);
  x.rotate(ang);
  x.fillStyle = 'rgba(250,250,245,0.82)';
  x.strokeStyle = 'rgba(0,0,0,0.55)';
  x.lineWidth = 1;
  x.fillRect(-L, -RULER_H / 2, 2 * L, RULER_H);
  x.beginPath(); x.moveTo(-L, -RULER_H / 2); x.lineTo(L, -RULER_H / 2); x.moveTo(-L, RULER_H / 2); x.lineTo(L, RULER_H / 2); x.stroke();
  // mm-Skala relativ zum Ankerpunkt
  const pxPerMm = S.view.s * PT_PER_MM;
  let step = 1;
  while (step * pxPerMm < 5) step *= step === 1 ? 5 : 2;
  const n = Math.ceil(L / (step * pxPerMm));
  x.beginPath();
  for (let i = -n; i <= n; i++) {
    const mm = i * step, X = mm * pxPerMm;
    if (Math.abs(X) > L) continue;
    const big = mm % (step * 10) === 0 || (step === 1 && mm % 10 === 0);
    const mid = !big && (step === 1 ? mm % 5 === 0 : false);
    const h = big ? 16 : mid ? 11 : 6;
    x.moveTo(X, -RULER_H / 2); x.lineTo(X, -RULER_H / 2 + h);
    x.moveTo(X, RULER_H / 2); x.lineTo(X, RULER_H / 2 - h);
  }
  x.stroke();
  x.fillStyle = 'rgba(0,0,0,0.7)';
  x.font = '10px -apple-system, system-ui, sans-serif';
  x.textAlign = 'center';
  const labelStep = step * 10 * pxPerMm >= 30 ? step * 10 : step * 50;
  for (let i = -Math.ceil(L / (labelStep * pxPerMm)); i <= Math.ceil(L / (labelStep * pxPerMm)); i++) {
    const mm = i * labelStep;
    if (mm === 0) continue;
    x.fillText(String(Math.abs(mm) >= 10 ? mm / 10 : mm), mm * pxPerMm, -RULER_H / 2 + 27);
  }
  // Ankerpunkt + Winkel
  x.fillStyle = '#d32f2f';
  x.beginPath(); x.arc(0, 0, 3, 0, Math.PI * 2); x.fill();
  let deg = (-(r.a) * 180) / Math.PI;
  deg = ((deg % 360) + 360) % 360;
  x.font = '600 13px -apple-system, system-ui, sans-serif';
  x.fillStyle = 'rgba(0,0,0,0.8)';
  x.fillText(`${deg.toFixed(1).replace('.', ',')}°`, 0, 18);
  x.restore();
}

function label(x, sx, sy, text) {
  x.save();
  x.font = '600 13px -apple-system, system-ui, sans-serif';
  const w = x.measureText(text).width + 14;
  const bx = Math.min(Math.max(4, sx + 18), S.cssW - w - 4), by = Math.max(4, sy - 40);
  x.fillStyle = 'rgba(25,28,33,0.88)';
  x.beginPath();
  if (x.roundRect) x.roundRect(bx, by, w, 24, 8); else x.rect(bx, by, w, 24);
  x.fill();
  x.fillStyle = '#fff';
  x.fillText(text, bx + 7, by + 16.5);
  x.restore();
}

const fmt = (v, d = 1) => v.toFixed(d).replace('.', ',');

function drawLive() {
  const x = xLive;
  x.setTransform(1, 0, 0, 1, 0, 0);
  x.clearRect(0, 0, cLive.width, cLive.height);
  ui && ui.positionBars(drag);
  if (!S.doc) return;
  const minW = 0.8 / (S.view.s * S.dpr);

  // Auswahl
  if (S.sel) {
    let T = [1, 0, 0, 1, 0, 0];
    if (drag && drag.type === 'seldrag') T = drag.T;
    if (drag && drag.type === 'seldrag') {
      for (const r of S.sel.refs) {
        const M = mul([S.dpr, 0, 0, S.dpr, 0, 0], mul(S.V, mul(T, translate(...pageOff(r.p)))));
        x.setTransform(...M);
        if (r.it.t === 'k') drawClip(x, r.it); else strokeItem(x, r.it, minW);
      }
    }
    const mSel = singleEditable();
    if (mSel) {
      const it = drag && drag.type === 'mhandle' ? drag.preview : mSel.it;
      if (drag && drag.type === 'mhandle') { x.setTransform(...pageMatrix(mSel.p)); strokeItem(x, it, minW); }
      else if (!(drag && drag.type === 'seldrag')) {
        // dezente Hervorhebung der ausgewählten Form
        x.setTransform(...pageMatrix(mSel.p));
        x.save(); x.globalAlpha = 0.35; strokeItem(x, { ...it, w: (it.w || 1) + 4 / S.view.s, f: undefined }, minW, '#1a73e8'); x.restore();
      }
      x.setTransform(S.dpr, 0, 0, S.dpr, 0, 0);
      const [ox, oy] = pageOff(mSel.p);
      for (const [px, py, key] of handlesOf(it)) {
        const [hx, hy] = apply(mul(S.V, T), px + ox, py + oy);
        const center = key === 'c';
        x.fillStyle = '#fff'; x.beginPath(); x.arc(hx, hy, 9, 0, Math.PI * 2); x.fill();
        x.fillStyle = center ? '#0b8043' : '#1a73e8'; x.beginPath(); x.arc(hx, hy, 6, 0, Math.PI * 2); x.fill();
      }
      if (drag && drag.type === 'mhandle') label(x, drag.sx, drag.sy, it.t === 'm' ? measureGeom(it).str : shapeInfo(it));
    }
    const b = S.sel.bbox;
    if (!mSel) {
    x.setTransform(...mul([S.dpr, 0, 0, S.dpr, 0, 0], mul(S.V, T)));
    x.save();
    x.setLineDash([5 / S.view.s, 4 / S.view.s]);
    x.lineWidth = 1.2 / S.view.s;
    x.strokeStyle = '#1a73e8';
    x.strokeRect(b[0], b[1], b[2] - b[0], b[3] - b[1]);
    x.restore();
    x.setTransform(S.dpr, 0, 0, S.dpr, 0, 0);
    const [hx, hy] = apply(mul(S.V, T), b[2], b[3]);
    x.fillStyle = '#1a73e8';
    x.beginPath(); x.arc(hx, hy, 9, 0, Math.PI * 2); x.fill();
    x.fillStyle = '#fff';
    x.beginPath(); x.arc(hx, hy, 4, 0, Math.PI * 2); x.fill();
    }
    const rh = rotHandlePos();
    if (rh && !(drag && drag.type === 'seldrag')) {
      x.setTransform(S.dpr, 0, 0, S.dpr, 0, 0);
      x.strokeStyle = '#1a73e8'; x.lineWidth = 1.2;
      x.beginPath(); x.moveTo(rh[0], rh[1] + 11); x.lineTo(rh[0], rh[2]); x.stroke();
      x.fillStyle = '#1a73e8'; x.beginPath(); x.arc(rh[0], rh[1], 12, 0, Math.PI * 2); x.fill();
      x.strokeStyle = '#fff'; x.lineWidth = 1.8; x.lineCap = 'round';
      x.beginPath(); x.arc(rh[0], rh[1], 5.5, -Math.PI * 0.35, Math.PI * 1.25); x.stroke();
      const ax = rh[0] + 5.5 * Math.cos(-Math.PI * 0.35), ay = rh[1] + 5.5 * Math.sin(-Math.PI * 0.35);
      x.beginPath(); x.moveTo(ax - 3.5, ay - 1.5); x.lineTo(ax, ay); x.lineTo(ax + 0.5, ay - 4); x.stroke();
    }
  }

  // erster Messpunkt
  if (S.mPending) {
    const [ox, oy] = pageOff(S.mPending.p);
    x.setTransform(S.dpr, 0, 0, S.dpr, 0, 0);
    const [hx, hy] = docToScreen(S.mPending.x + ox, S.mPending.y + oy);
    x.fillStyle = '#fff'; x.beginPath(); x.arc(hx, hy, 8, 0, Math.PI * 2); x.fill();
    x.fillStyle = '#1a73e8'; x.beginPath(); x.arc(hx, hy, 5, 0, Math.PI * 2); x.fill();
  }

  // Bereich für Kopieren
  if (S.area || (drag && drag.type === 'area')) {
    const A = drag && drag.type === 'area' ? { p: drag.p, r: drag.r, poly: drag.poly } : S.area;
    if (A && A.r) {
      x.setTransform(...pageMatrix(A.p));
      const [x0, y0, x1, y1] = A.r;
      x.beginPath();
      if (A.poly) { for (let k = 0; k < A.poly.length; k += 2) k ? x.lineTo(A.poly[k], A.poly[k + 1]) : x.moveTo(A.poly[k], A.poly[k + 1]); x.closePath(); }
      else x.rect(x0, y0, x1 - x0, y1 - y0);
      x.fillStyle = 'rgba(26,115,232,0.10)';
      x.fill();
      x.setLineDash([6 / S.view.s, 4 / S.view.s]);
      x.lineWidth = 1.5 / S.view.s;
      x.strokeStyle = '#1a73e8';
      x.stroke();
      x.setLineDash([]);
      x.setTransform(S.dpr, 0, 0, S.dpr, 0, 0);
      const [sx, sy] = docToScreen(x1 + pageOff(A.p)[0], y1 + pageOff(A.p)[1]);
      if (drag && drag.type === 'area' && !drag.poly) label(x, sx, sy, `${fmt(pt2mm(x1 - x0))} × ${fmt(pt2mm(y1 - y0))} mm`);
    }
  }

  // Lineal
  if (S.settings.ruler && S.ruler) { x.setTransform(S.dpr, 0, 0, S.dpr, 0, 0); drawRuler(x); }

  if (!drag) return;
  if (drag.type === 'pen') {
    x.setTransform(...pageMatrix(drag.p));
    const it = penPreviewItem(drag);
    if (it) strokeItem(x, it, minW);
    x.setTransform(S.dpr, 0, 0, S.dpr, 0, 0);
    if (drag.labelText) label(x, drag.sx, drag.sy, drag.labelText);
  } else if (drag.type === 'measure' && drag.moved) {
    x.setTransform(...pageMatrix(drag.p));
    const it = measureItem(drag.p, drag.x0, drag.y0, drag.x1, drag.y1);
    strokeItem(x, it, minW);
    x.setTransform(S.dpr, 0, 0, S.dpr, 0, 0);
    label(x, drag.sx, drag.sy, measureGeom(it).str);
  } else if (drag.type === 'cover') {
    x.setTransform(...pageMatrix(drag.p));
    const P = drag.pts, w = drag.slot.w || mm2pt(5);
    x.beginPath(); x.moveTo(P[0], P[1]); for (let k = 2; k < P.length; k += 2) x.lineTo(P[k], P[k + 1]);
    if (P.length === 2) x.lineTo(P[0] + 0.01, P[1]);
    x.lineCap = 'round'; x.lineJoin = 'round';
    x.lineWidth = w + 3 / S.view.s; x.strokeStyle = drag.slot.magnet ? '#1a73e8' : '#e8710a'; x.stroke();
    x.lineWidth = w; x.strokeStyle = drag.slot.magnet ? 'rgba(255,255,255,0.75)' : (drag.slot.c || '#ffffff'); x.stroke();
  } else if (drag.type === 'lasso') {
    x.setTransform(...mul([S.dpr, 0, 0, S.dpr, 0, 0], S.V));
    x.beginPath();
    const p = drag.pts;
    x.moveTo(p[0], p[1]);
    for (let i = 2; i < p.length; i += 2) x.lineTo(p[i], p[i + 1]);
    x.setLineDash([5 / S.view.s, 4 / S.view.s]);
    x.lineWidth = 1.4 / S.view.s;
    x.strokeStyle = '#1a73e8';
    x.stroke();
  } else if (drag.type === 'erase') {
    x.setTransform(S.dpr, 0, 0, S.dpr, 0, 0);
    x.beginPath(); x.arc(drag.sx, drag.sy, drag.rPx, 0, Math.PI * 2);
    x.lineWidth = 1.2; x.strokeStyle = 'rgba(0,0,0,0.6)'; x.stroke();
    x.fillStyle = 'rgba(255,255,255,0.35)'; x.fill();
  } else if (drag.type === 'seldrag' && drag.mode === 'scale') {
    x.setTransform(S.dpr, 0, 0, S.dpr, 0, 0);
    label(x, drag.sx, drag.sy, `${Math.round(drag.f * 100)} %`);
  } else if (drag.type === 'seldrag' && drag.mode === 'rotate') {
    x.setTransform(S.dpr, 0, 0, S.dpr, 0, 0);
    let deg = (-drag.th * 180) / Math.PI;
    label(x, drag.sx, drag.sy, `${deg > 0 ? '⟲' : deg < 0 ? '⟳' : ''} ${fmt(Math.abs(deg))}°`);
  }
}

// ---------------------------------------------------------------- Änderungen / Verlauf
function snapshot() { return S.ann.slice(); }
function pushUndo() {
  S.undo.push(snapshot());
  if (S.undo.length > 150) S.undo.shift();
  S.redo = [];
}
function changed() {
  invalidate('ink'); invalidate('live');
  ui && ui.refresh();
  saveMetaSoon();
}
export function undo() {
  if (!S.undo.length) return;
  S.redo.push(snapshot());
  S.ann = S.undo.pop();
  clearSelection(); changed();
}
export function redo() {
  if (!S.redo.length) return;
  S.undo.push(snapshot());
  S.ann = S.redo.pop();
  clearSelection(); changed();
}
function addItem(p, it) {
  pushUndo();
  S.ann[p] = [...S.ann[p], it];
  changed();
}

// ---------------------------------------------------------------- Auswahl
function computeSelBBox(refs) {
  let b = [Infinity, Infinity, -Infinity, -Infinity];
  for (const r of refs) {
    const [ox, oy] = pageOff(r.p);
    const q = bbox(r.it);
    b = [Math.min(b[0], q[0] + ox), Math.min(b[1], q[1] + oy), Math.max(b[2], q[2] + ox), Math.max(b[3], q[3] + oy)];
  }
  const pad = pxToPage(6);
  return [b[0] - pad, b[1] - pad, b[2] + pad, b[3] + pad];
}
function setSelection(refs) {
  S.sel = refs.length ? { refs, bbox: computeSelBBox(refs) } : null;
  invalidate('ink'); invalidate('live');
  ui && ui.refresh();
}
export function clearSelection() {
  if (!S.sel) return;
  S.sel = null;
  invalidate('ink'); invalidate('live');
  ui && ui.refresh();
}

// Antippen mit dem Lasso: Objekt unter dem Stift auswählen (Text bevorzugt)
function tapSelect(dx, dy) {
  const p = pageAt(dx, dy);
  if (p < 0) return;
  const [ox, oy] = pageOff(p);
  const x = dx - ox, y = dy - oy;
  const t = textAt(p, x, y);
  if (t) { setSelection([{ p, it: t }]); return; }
  const r = pxToPage(10);
  const list = S.ann[p];
  for (let i = list.length - 1; i >= 0; i--) if (hit(list[i], x, y, r)) { setSelection([{ p, it: list[i] }]); return; }
}

function selectInPolygon(poly) {
  const R = boundsOf(poly);
  const refs = [];
  S.doc.pages.forEach((pg, p) => {
    if (pg.ox > R[2] || pg.ox + pg.w < R[0] || pg.oy > R[3] || pg.oy + pg.h < R[1]) return;
    for (const it of S.ann[p]) {
      const sp = samplePoints(it);
      let inside = 0;
      const n = sp.length / 2;
      for (let i = 0; i < sp.length; i += 2) if (pointInPoly(sp[i] + pg.ox, sp[i + 1] + pg.oy, poly)) inside++;
      if (n && inside / n >= 0.5) refs.push({ p, it });
    }
  });
  setSelection(refs);
}

// Wendet Dokument-Transformation (Verschieben/Skalieren) auf Auswahl an und ordnet Seiten neu zu
function commitSelTransform(dx, dy, f, ax, ay, th = 0, cx = 0, cy = 0) {
  pushUndo();
  const removed = new Map();
  for (const r of S.sel.refs) {
    if (!removed.has(r.p)) removed.set(r.p, new Set());
    removed.get(r.p).add(r.it);
  }
  for (const [p, set] of removed) S.ann[p] = S.ann[p].filter((it) => !set.has(it));
  const out = [];
  const adds = new Map();
  for (const r of S.sel.refs) {
    const [ox, oy] = pageOff(r.p);
    let it = r.it;
    if (f !== 1) it = scaleItem(it, ax - ox, ay - oy, f);
    if (th) it = rotateItem(it, cx - ox, cy - oy, th);
    if (dx || dy) it = translateItem(it, dx, dy);
    const b = bbox(it);
    const q = pageFor((b[0] + b[2]) / 2 + ox, (b[1] + b[3]) / 2 + oy);
    if (q !== r.p) { const [qx, qy] = pageOff(q); it = translateItem(it, ox - qx, oy - qy); }
    if (!adds.has(q)) adds.set(q, []);
    adds.get(q).push(it);
    out.push({ p: q, it });
  }
  for (const [q, list] of adds) S.ann[q] = [...S.ann[q], ...list];
  setSelection(out);
  changed();
}

export function rotateSelection(th) {
  if (!S.sel) return;
  const b = S.sel.bbox;
  commitSelTransform(0, 0, 1, 0, 0, th, (b[0] + b[2]) / 2, (b[1] + b[3]) / 2);
}
// Position des Dreh-Griffs (Bildschirm): über der Auswahl, unabhängig von der Ansichtsdrehung
function rotHandlePos() {
  if (!S.sel) return null;
  const m = singleEditable();
  if (m && (m.it.t === 'm' || m.it.t === 'c' || (m.it.t === 's' && m.it.pts.length === 4))) return null;
  const b = S.sel.bbox;
  const cs = [[b[0], b[1]], [b[2], b[1]], [b[0], b[3]], [b[2], b[3]]].map(([x, y]) => docToScreen(x, y));
  const ys = cs.map((c) => c[1]);
  const [cxs] = docToScreen((b[0] + b[2]) / 2, (b[1] + b[3]) / 2);
  return [cxs, Math.min(...ys) - 34, Math.min(...ys)];
}

export function deleteSelection() {
  if (!S.sel) return;
  pushUndo();
  const set = selectedSet();
  S.ann = S.ann.map((list) => (list.some((it) => set.has(it)) ? list.filter((it) => !set.has(it)) : list));
  S.sel = null;
  changed();
}

function toClipboard(refs, origin) {
  const items = refs.map((r) => {
    const [ox, oy] = pageOff(r.p);
    return translateItem(r.it, ox - origin[0], oy - origin[1]);
  });
  return items;
}

export function copySelection() {
  if (!S.sel) return;
  const b = S.sel.bbox;
  S.clipboard = { items: toClipboard(S.sel.refs, [b[0], b[1]]), w: b[2] - b[0], h: b[3] - b[1] };
  ui.toast('Auswahl kopiert');
  ui.refresh();
}
export function cutSelection() { copySelection(); deleteSelection(); }

export function duplicateSelection() {
  if (!S.sel) return;
  const b = S.sel.bbox;
  const cb = { items: toClipboard(S.sel.refs, [b[0], b[1]]), w: b[2] - b[0], h: b[3] - b[1] };
  const off = pxToPage(24);
  pasteAt(cb, b[0] + off, b[1] + off);
}

export function restyleSelection(props) {
  if (!S.sel) return;
  pushUndo();
  const map = new Map();
  const refs = S.sel.refs.map((r) => {
    const it2 = restyle(r.it, props);
    map.set(r.it, it2);
    return { p: r.p, it: it2 };
  });
  S.ann = S.ann.map((list) => list.map((it) => map.get(it) || it));
  setSelection(refs);
  changed();
}

function pasteAt(cb, x0, y0) {
  pushUndo();
  const refs = [];
  const adds = new Map();
  for (const it0 of cb.items) {
    const b = bbox(it0);
    const q = pageFor(x0 + (b[0] + b[2]) / 2, y0 + (b[1] + b[3]) / 2);
    const [qx, qy] = pageOff(q);
    const it = translateItem(it0, x0 - qx, y0 - qy);
    if (!adds.has(q)) adds.set(q, []);
    adds.get(q).push(it);
    refs.push({ p: q, it });
  }
  for (const [q, list] of adds) S.ann[q] = [...S.ann[q], ...list];
  setSelection(refs);
  changed();
}
export function paste() {
  if (!S.clipboard || !S.doc) return;
  const [cx, cy] = screenToDoc(S.cssW / 2, S.cssH / 2);
  pasteAt(S.clipboard, cx - S.clipboard.w / 2, cy - S.clipboard.h / 2);
}

// ---------------------------------------------------------------- Bereich kopieren
function areaClipboard() {
  const { p, r: R, poly } = S.area;
  const base = { t: 'k', src: p, sx: R[0], sy: R[1], sw: R[2] - R[0], sh: R[3] - R[1], x: R[0], y: R[1], s: 1 };
  if (poly) base.polys = [poly.map(round3)];
  const items = [base];
  const seg = pxToPage(1.5);
  for (const it of S.ann[p]) {
    if (it.k === 'cover' && it.t === 's') {
      // abgedeckte Stellen des Plans auch in der Kopie verdecken (als Loch)
      const b = bbox(it);
      if (b[2] >= R[0] && b[0] <= R[2] && b[3] >= R[1] && b[1] <= R[3]) {
        base.holes = base.holes || [];
        if (it.z) base.holes.push(it.pts.map(round3)); else base.holes.push(...capsulePolys(it.pts, it.w / 2));
      }
      continue;
    }
    const src = it.k === 'cover' ? (() => { const c = { ...it }; delete c.k; return c; })() : it; // Magnet-Rest normal einreihen
    items.push(...(poly ? clipItemToPoly(src, poly, seg) : clipItemToRect(src, R, seg)));
  }
  return { items: items.map((it) => translateItem(it, -R[0], -R[1])), w: R[2] - R[0], h: R[3] - R[1] };
}
export function copyArea() {
  if (!S.area) return;
  S.clipboard = areaClipboard();
  S.area = null;
  invalidate('live');
  ui.refresh();
  ui.toast('Bereich kopiert – mit „Einfügen“ platzieren');
}
// Fläche direkt daneben einfügen und auswählen (zum Verschieben)
export function duplicateArea() {
  if (!S.area) return;
  const cb = areaClipboard();
  S.clipboard = cb;
  const { p, r: R } = S.area;
  const [ox, oy] = pageOff(p);
  const off = pxToPage(30);
  S.area = null;
  pasteAt(cb, R[0] + ox + off, R[1] + oy + off);
  ui.toast('Dupliziert – zum Verschieben hineintippen und ziehen');
}

export function cancelArea() { S.area = null; invalidate('live'); ui.refresh(); }

// Bereich als PNG in die Zwischenablage (für andere Apps)
export function copyAreaAsImage() {
  if (!S.area) return;
  const { p, r: R } = S.area;
  const pg = S.doc.pages[p];
  const sw = R[2] - R[0], sh = R[3] - R[1];
  const sc = Math.min(6, Math.sqrt(8e6 / (sw * sh)));
  const blobPromise = renderToCanvas(pg, sc, [R[0], R[1], sw, sh], !!S.area.poly).promise.then((canvas) => {
    if (S.area && S.area.poly) { const c2 = canvas.getContext('2d'); c2.save(); c2.globalCompositeOperation = 'destination-over'; c2.fillStyle = '#fff'; c2.fillRect(0, 0, canvas.width, canvas.height); c2.restore(); }
    const x = canvas.getContext('2d');
    x.setTransform(sc, 0, 0, sc, -R[0] * sc, -R[1] * sc);
    for (const it of S.ann[p]) {
      if (it.t === 'k') {
        const e = clipCache.get(clipKey(it));
        if (e && e.canvas) drawClipCanvas(x, it, e.canvas);
      } else strokeItem(x, it, 0);
    }
    if (S.area && S.area.poly) {
      const poly = S.area.poly;
      x.globalCompositeOperation = 'destination-in';
      x.beginPath();
      for (let k = 0; k < poly.length; k += 2) k ? x.lineTo(poly[k], poly[k + 1]) : x.moveTo(poly[k], poly[k + 1]);
      x.closePath(); x.fillStyle = '#000'; x.fill();
    }
    return new Promise((res) => canvas.toBlob((b) => { releaseCanvas(canvas); res(b); }, 'image/png'));
  });
  const done = () => { ui.toast('Als Bild in die Zwischenablage kopiert'); cancelArea(); };
  try {
    if (navigator.clipboard && window.ClipboardItem) {
      navigator.clipboard.write([new ClipboardItem({ 'image/png': blobPromise })]).then(done).catch(() => shareBlob(blobPromise));
      return;
    }
  } catch { /* Fallback */ }
  shareBlob(blobPromise);
}
async function shareBlob(blobPromise) {
  const blob = await blobPromise;
  const file = new File([blob], 'Ausschnitt.png', { type: 'image/png' });
  ui.offerFile(file, 'Bild bereit');
  cancelArea();
}

// ---------------------------------------------------------------- Werkzeug-Aktionen
let drag = null;            // aktuelle Werkzeug-Aktion
let activeGesture = null;   // Finger-Navigation
const pointers = new Map();

function fingerDraws() {
  const f = S.settings.fingerDraw;
  return f === 'on' || (f === 'auto' && !S.penSeen);
}

function localPt(sx, sy, p) {
  const [dx, dy] = screenToDoc(sx, sy);
  const [ox, oy] = pageOff(p);
  return [dx - ox, dy - oy];
}

// Lineal-Geometrie im Bildschirmraum
function rulerFrame() {
  const r = S.ruler;
  const [px, py] = docToScreen(r.x, r.y);
  const ang = r.a + S.view.a;
  const dx = Math.cos(ang), dy = Math.sin(ang);
  return { px, py, dx, dy, nx: -dy, ny: dx };
}
function rulerDist(sx, sy) {
  const f = rulerFrame();
  return (sx - f.px) * f.nx + (sy - f.py) * f.ny;
}
function rulerProject(sx, sy, side) {
  const f = rulerFrame();
  const along = (sx - f.px) * f.dx + (sy - f.py) * f.dy;
  const off = side * (RULER_H / 2);
  return [f.px + f.dx * along + f.nx * off, f.py + f.dy * along + f.ny * off];
}
const rulerOn = () => S.settings.ruler && S.ruler;

function gridSnapPt(x, y) {
  if (!S.settings.grid || !S.settings.gridSnap) return [x, y];
  const pxPerMm = S.view.s * PT_PER_MM;
  const steps = [0.1, 0.2, 0.5, 1, 2, 5, 10, 20, 50, 100, 200, 500];
  const st = mm2pt(steps.find((s) => s * pxPerMm >= 7) || 500);
  return [Math.round(x / st) * st, Math.round(y / st) * st];
}

function snapAngle(x0, y0, x1, y1) {
  const L = dist(x0, y0, x1, y1);
  if (L < 1e-6) return [x1, y1];
  const a = Math.atan2(y1 - y0, x1 - x0);
  const st = Math.PI / 12; // 15°
  const na = Math.round(a / st) * st;
  if (Math.abs(a - na) < (3.5 * Math.PI) / 180) return [x0 + L * Math.cos(na), y0 + L * Math.sin(na)];
  return [x1, y1];
}

function penPreviewItem(d) {
  const sl = d.slot;
  const base = { w: sl.w, c: sl.c, k: sl.k };
  const fill = sl.fill ? { f: sl.fill, fa: sl.fa == null ? 1 : sl.fa } : {};
  if (d.shape) {
    const s = d.shape;
    if (s.kind === 'line') return { t: 's', pts: [s.x0, s.y0, s.x1, s.y1], ...base };
    if (s.kind === 'circle') return { t: 'c', cx: s.cx, cy: s.cy, r: s.r, ...base, ...fill };
    if (s.kind === 'poly') {
      const pts = s.V.flat().map(round3);
      return s.closed ? { t: 's', pts, z: 1, p: 1, ...base, ...fill } : { t: 's', pts, p: 1, ...base };
    }
    if (s.kind === 'arc') return { t: 'a', cx: s.cx, cy: s.cy, r: s.r, a0: s.a0, da: s.da, ...base };
  }
  if (d.pts.length < 2) return null;
  return { t: 's', pts: d.pts, ...base };
}

function shapeLabel(s) {
  if (s.kind === 'line') {
    const L = pt2mm(dist(s.x0, s.y0, s.x1, s.y1));
    let a = (-Math.atan2(s.y1 - s.y0, s.x1 - s.x0) * 180) / Math.PI;
    a = ((a % 360) + 360) % 360;
    return `${fmt(L)} mm · ${fmt(a)}°`;
  }
  if (s.kind === 'circle') return `Ø ${fmt(pt2mm(s.r * 2))} mm`;
  if (s.kind === 'poly') {
    if (s.rect) return `${fmt(pt2mm(s.rect.w))} × ${fmt(pt2mm(s.rect.h))} mm`;
    return s.closed ? `${s.V.length}-Eck` : `Linienzug`;
  }
  if (s.kind === 'arc') return `R ${fmt(pt2mm(s.r))} mm · ${fmt(Math.abs(s.da) * 180 / Math.PI)}°`;
  return '';
}

function startPen(e, sx, sy, slot) {
  const [dx, dy] = screenToDoc(sx, sy);
  const p = pageFor(dx, dy);
  const d = { type: 'pen', id: e.pointerId, ptype: e.pointerType, p, slot, pts: [], shape: null, side: 0, sx, sy, t0: performance.now() };
  if (rulerOn()) {
    const rd = rulerDist(sx, sy);
    if (Math.abs(rd) < RULER_H / 2 + 34) d.side = rd >= 0 ? 1 : -1;
  }
  drag = d;
  penAddPoint(sx, sy);
  armHold(sx, sy);
}

function penAddPoint(sx, sy) {
  const d = drag;
  let qx = sx, qy = sy;
  if (d.side) [qx, qy] = rulerProject(sx, sy, d.side);
  const [lx, ly] = localPt(qx, qy, d.p);
  d.sx = sx; d.sy = sy;
  if (d.shape) { updateShape(lx, ly); return; }
  const n = d.pts.length;
  if (n >= 2 && dist(d.pts[n - 2], d.pts[n - 1], lx, ly) < pxToPage(0.25)) return;
  d.pts.push(lx, ly);
  if (d.side && d.pts.length >= 4) {
    d.labelText = `${fmt(pt2mm(dist(d.pts[0], d.pts[1], lx, ly)))} mm`;
  }
}

function armHold(sx, sy) {
  const d = drag;
  d.hx = sx; d.hy = sy;
  clearTimeout(d.holdTimer);
  d.holdTimer = setTimeout(onHold, HOLD_MS);
}

function onHold() {
  const d = drag;
  if (!d || d.type !== 'pen' || d.shape || d.side) return;
  const r = recognize(d.pts, pxToPage(3));
  if (!r) return;
  if (r.kind === 'line') {
    [r.x0, r.y0] = gridSnapPt(r.x0, r.y0);
    [r.x1, r.y1] = gridSnapPt(...snapAngle(r.x0, r.y0, r.x1, r.y1));
  } else if (r.kind === 'circle') {
    [r.cx, r.cy] = gridSnapPt(r.cx, r.cy);
  } else if (r.kind === 'arc') {
    r.lastA = Math.atan2(d.pts[d.pts.length - 1] - r.cy, d.pts[d.pts.length - 2] - r.cx);
  } else if (r.kind === 'poly') {
    if (r.rect) {
      if (r.rect.axis && S.settings.grid && S.settings.gridSnap) {
        const [a, b] = [gridSnapPt(...r.V[0]), gridSnapPt(...r.V[2])];
        r.V = [[a[0], a[1]], [b[0], a[1]], [b[0], b[1]], [a[0], b[1]]];
        r.rect = { ...r.rect, w: Math.abs(b[0] - a[0]), h: Math.abs(b[1] - a[1]) };
      }
    } else {
      // Kanten auf 15°-Raster einrasten (wo nah dran), Ecken ggf. ans Raster
      const V = [gridSnapPt(...r.V[0])];
      for (let i = 1; i < r.V.length; i++) V.push(gridSnapPt(...snapAngle(V[i - 1][0], V[i - 1][1], r.V[i][0], r.V[i][1])));
      r.V = V;
    }
  }
  d.shape = r;
  d.labelText = shapeLabel(r);
  if (navigator.vibrate) try { navigator.vibrate(8); } catch { /* */ }
  invalidate('live');
}

function updateShape(lx, ly) {
  const d = drag, s = d.shape;
  if (s.kind === 'poly') return;
  if (s.kind === 'line') {
    [s.x1, s.y1] = gridSnapPt(...snapAngle(s.x0, s.y0, lx, ly));
  } else if (s.kind === 'circle') {
    s.r = Math.max(pxToPage(2), dist(s.cx, s.cy, lx, ly));
    if (S.settings.grid && S.settings.gridSnap) {
      const g = gridSnapPt(s.r, 0)[0];
      if (g > 0) s.r = g;
    }
  } else if (s.kind === 'arc') {
    const a = Math.atan2(ly - s.cy, lx - s.cx);
    let da = a - s.lastA;
    while (da > Math.PI) da -= 2 * Math.PI;
    while (da < -Math.PI) da += 2 * Math.PI;
    s.da += da; s.lastA = a;
  }
  d.labelText = shapeLabel(s);
}

function endPen(d) {
  clearTimeout(d.holdTimer);
  let it;
  if (d.shape) it = penPreviewItem(d);
  else {
    if (!d.pts.length) return;
    // Kurzes Antippen auf eine perfektionierte Form = auswählen statt Punkt setzen
    const isTap = performance.now() - d.t0 < 350 && !d.side && (() => { for (let i = 2; i < d.pts.length; i += 2) if (dist(d.pts[0], d.pts[1], d.pts[i], d.pts[i + 1]) > pxToPage(4)) return false; return true; })();
    if (isTap) {
      const list = S.ann[d.p], r = pxToPage(12);
      for (let i = list.length - 1; i >= 0; i--) {
        const x = list[i];
        if (isEditable(x) && x.t !== 'm' && (hit(x, d.pts[0], d.pts[1], r) || insideFilled(x, d.pts[0], d.pts[1]))) { setSelection([{ p: d.p, it: x }]); return; }
      }
      if (d.deselected) return; // Antippen hat nur die Auswahl aufgehoben
    }
    let pts = d.side ? simplify(d.pts, pxToPage(0.05)) : simplify(d.pts, pxToPage(0.3));
    if (pts.length === 2) pts = [pts[0], pts[1], pts[0] + pxToPage(0.01), pts[1]];
    it = { t: 's', pts: pts.map(round3), w: d.slot.w, c: d.slot.c, k: d.slot.k };
  }
  if (it) addItem(d.p, it);
}

// Text
function startText(e, sx, sy, slot) {
  const [dx, dy] = screenToDoc(sx, sy);
  const p = pageFor(dx, dy);
  const [ox, oy] = pageOff(p);
  drag = { type: 'text', id: e.pointerId, ptype: e.pointerType, p, lx: dx - ox, ly: dy - oy, sx0: sx, sy0: sy, sx, sy, slot };
}
async function endText(d) {
  if (dist(d.sx0, d.sy0, d.sx, d.sy) > 12) return;
  const existing = textAt(d.p, d.lx, d.ly);
  if (existing) { await editText(d.p, existing); return; }
  const sl = d.slot;
  const res = await ui.textDialog({ text: '', fs: sl.fs || mm2pt(3.5) / 0.718, r: 0, c: sl.c || '#000000', edit: false });
  if (!res) return;
  if (res.text.trim()) {
    addItem(d.p, { t: 'x', x: round3(d.lx), y: round3(d.ly), fs: res.fs, c: res.c, r: res.r, text: res.text });
  }
  ui.rememberText(res);
}

function textAt(p, x, y) {
  const list = S.ann[p];
  const pad = pxToPage(10);
  for (let i = list.length - 1; i >= 0; i--) if (list[i].t === 'x' && hitText(list[i], x, y, pad)) return list[i];
  return null;
}
async function editText(p, existing) {
  const res = await ui.textDialog({ text: existing.text, fs: existing.fs, r: existing.r || 0, c: existing.c, edit: true });
  if (!res) return;
  pushUndo();
  const cur = S.ann[p];
  let neu = null;
  if (res.del || !res.text.trim()) S.ann[p] = cur.filter((it) => it !== existing);
  else {
    neu = { ...existing, text: res.text, fs: res.fs, r: res.r, c: res.c };
    S.ann[p] = cur.map((it) => (it === existing ? neu : it));
  }
  if (S.sel) setSelection(neu ? [{ p, it: neu }] : []);
  changed();
}
export function editSelectedText() {
  if (!S.sel || S.sel.refs.length !== 1 || S.sel.refs[0].it.t !== 'x') return;
  const r = S.sel.refs[0];
  editText(r.p, r.it);
}

// ---------- Messen
function pageScale(p) { return S.scales[p] || { den: 1, u: 'mm', dec: 1 }; }
function measureItem(p, x0, y0, x1, y1) {
  const sl = ui.activeSlot();
  const sc = pageScale(p);
  const base = sl && sl.type === 'measure' ? sl : { c: '#1f5fd6', w: mm2pt(0.25), fs: mm2pt(2.5) / 0.718 };
  return { t: 'm', x0, y0, x1, y1, w: base.w, c: base.c, fs: base.fs || mm2pt(2.5) / 0.718, den: sc.den, u: sc.u, dec: sc.dec, bg: true };
}
// Punkt an vorhandenen Messpunkten einrasten (für Kettenmaße)
function snapMeasurePt(p, x, y) {
  const r = pxToPage(12);
  let best = null, bd = r;
  for (const it of S.ann[p]) {
    if (it.t !== 'm') continue;
    for (const [px, py] of [[it.x0, it.y0], [it.x1, it.y1]]) { const d = dist(x, y, px, py); if (d < bd) { bd = d; best = [px, py]; } }
  }
  return best || [x, y];
}
function startMeasure(e, sx, sy) {
  const [dx, dy] = screenToDoc(sx, sy);
  // Auf vorhandene Messung getippt? -> auswählen (Punkte verschiebbar)
  const p0 = pageFor(dx, dy);
  const [ox, oy] = pageOff(p0);
  let hitItem = null;
  if (!S.mPending) {
    const list = S.ann[p0];
    for (let i = list.length - 1; i >= 0; i--) {
      if (list[i].t === 'm' && hit(list[i], dx - ox, dy - oy, pxToPage(12))) { hitItem = list[i]; break; }
    }
  }
  const p = S.mPending ? S.mPending.p : p0;
  const [qx, qy] = pageOff(p);
  const [lx, ly] = snapMeasurePt(p, dx - qx, dy - qy);
  drag = { type: 'measure', id: e.pointerId, ptype: e.pointerType, p, x0: S.mPending ? S.mPending.x : lx, y0: S.mPending ? S.mPending.y : ly, x1: lx, y1: ly, sx0: sx, sy0: sy, sx, sy, moved: false, second: !!S.mPending, hitItem };
}
function moveMeasure(sx, sy) {
  const d = drag;
  d.sx = sx; d.sy = sy;
  if (dist(sx, sy, d.sx0, d.sy0) > 10) d.moved = true;
  const [lx, ly] = localPt(sx, sy, d.p);
  [d.x1, d.y1] = snapMeasurePt(d.p, lx, ly);
}
function endMeasure(d) {
  if (d.second) {
    S.mPending = null;
    if (dist(d.x0, d.y0, d.x1, d.y1) > pxToPage(3)) addMeasure(d);
    return;
  }
  if (d.moved && dist(d.x0, d.y0, d.x1, d.y1) > pxToPage(6)) { addMeasure(d); return; }
  if (d.hitItem) { setSelection([{ p: d.p, it: d.hitItem }]); return; } // Antippen = auswählen
  S.mPending = { p: d.p, x: d.x0, y: d.y0 };
}
function addMeasure(d) {
  const it = measureItem(d.p, round3(d.x0), round3(d.y0), round3(d.x1), round3(d.y1));
  addItem(d.p, it);
}
function startHandleDrag(e, sx, sy, which) {
  const m = singleEditable();
  drag = { type: 'mhandle', id: e.pointerId, ptype: e.pointerType, which, p: m.p, orig: m.it, preview: m.it, sx, sy };
  invalidate('ink');
}
// Fangen: Punkte anderer Objekte > Winkel 15° zum Nachbarpunkt > Raster
function snapHandle(p, orig, key, lx, ly) {
  const r = pxToPage(12);
  let best = null, bd = r;
  for (const it of S.ann[p]) {
    if (it === orig) continue;
    for (const [px, py] of keyPoints(it)) { const d = dist(lx, ly, px, py); if (d < bd) { bd = d; best = [px, py]; } }
  }
  if (best) return best;
  const nb = handleNeighbor(orig, key);
  if (nb) { const q = snapAngle(nb[0], nb[1], lx, ly); if (q[0] !== lx || q[1] !== ly) return q; }
  return gridSnapPt(lx, ly);
}
function moveHandleDrag(sx, sy) {
  const d = drag;
  d.sx = sx; d.sy = sy;
  const [lx, ly] = localPt(sx, sy, d.p);
  const [x, y] = snapHandle(d.p, d.orig, d.which, lx, ly);
  d.preview = applyHandle(d.orig, d.which, round3(x), round3(y));
}
function endHandleDrag(d) {
  if (d.preview === d.orig) { invalidate('ink'); return; }
  pushUndo();
  S.ann[d.p] = S.ann[d.p].map((it) => (it === d.orig ? d.preview : it));
  setSelection([{ p: d.p, it: d.preview }]);
  changed();
}

export function setScale(sc, all, p) {
  const pages = all ? S.doc.pages.map((_, i) => i) : [p];
  pushUndo();
  for (const i of pages) {
    S.scales[i] = { ...sc };
    if (S.ann[i].some((it) => it.t === 'm')) S.ann[i] = S.ann[i].map((it) => (it.t === 'm' ? { ...it, den: sc.den, u: sc.u, dec: sc.dec } : it));
  }
  S.sel = null;
  changed();
  ui.toast(`Maßstab 1:${String(sc.den).replace('.', ',')} (${sc.u}) ${all ? 'für alle Seiten' : 'für diese Seite'}`);
}
export function currentPage() { return S.doc ? pageFor(...screenToDoc(S.cssW / 2, S.cssH / 2)) : 0; }
export async function openScaleDialog(calibrateFrom) {
  if (!S.doc) return;
  const p = calibrateFrom ? calibrateFrom.p : currentPage();
  const sc = S.scales[p] || { den: 100, u: 'm', dec: 2 };
  let den = sc.den;
  if (calibrateFrom) {
    const it = calibrateFrom.it;
    const real = await ui.prompt(`Tatsächliche Länge dieser Strecke in ${it.u || sc.u}:`, measureGeom(it).str.replace(/\s.*$/, ''));
    if (real == null) return;
    const v = parseFloat(String(real).replace(',', '.'));
    const paperMm = (Math.hypot(it.x1 - it.x0, it.y1 - it.y0) * 25.4) / 72;
    const div = { mm: 1, cm: 10, m: 1000 }[it.u || sc.u];
    if (!(v > 0) || !(paperMm > 0)) return;
    den = Math.round(((v * div) / paperMm) * 1000) / 1000;
    const res = await ui.scaleDialog({ den, u: it.u || sc.u, dec: sc.dec, pages: S.doc.pages.length });
    if (res) setScale(res, res.all, p);
    return;
  }
  const res = await ui.scaleDialog({ den, u: sc.u, dec: sc.dec, pages: S.doc.pages.length, isSet: !!S.scales[p] });
  if (res) setScale(res, res.all, p);
}
export function calibrateSelected() { const m = singleMeasure(); if (m) openScaleDialog(m); }
export const scaleIsSet = () => !!(S.doc && S.scales[currentPage()]);
export const scaleText = () => { if (!S.doc) return ''; const s = S.scales[currentPage()]; return s ? `1:${String(s.den).replace('.', ',')}` : '1:?'; };

// ---------- Stempel
function startStamp(e, sx, sy, slot) {
  const [dx, dy] = screenToDoc(sx, sy);
  const p = pageFor(dx, dy);
  const [ox, oy] = pageOff(p);
  drag = { type: 'stamp', id: e.pointerId, ptype: e.pointerType, p, lx: dx - ox, ly: dy - oy, sx0: sx, sy0: sy, sx, sy, slot };
}
function endStamp(d) {
  if (dist(d.sx0, d.sy0, d.sx, d.sy) > 12) return;
  // vorhandenen Stempel antippen -> auswählen
  const list = S.ann[d.p];
  for (let i = list.length - 1; i >= 0; i--) {
    if (list[i].t === 'i' && hit(list[i], d.lx, d.ly, 0)) { setSelection([{ p: d.p, it: list[i] }]); return; }
  }
  const st = getStamp(d.slot.sid) || getStamp('entwurf');
  if (!st || !st.w) { ui.toast('Stempel nicht verfügbar'); return; }
  const w = mm2pt(d.slot.wmm || 60), h = (w * st.h) / st.w;
  const it = { t: 'i', sid: st.id, x: round3(d.lx - w / 2), y: round3(d.ly - h / 2), w: round3(w), h: round3(h) };
  addItem(d.p, it);
  setSelection([{ p: d.p, it }]);
}

// ---------- Abdecken (Pinsel) und Magnet
const MAG_TOL = 48;
function startCover(e, sx, sy, slot) {
  const [dx, dy] = screenToDoc(sx, sy);
  const p = pageFor(dx, dy);
  const [ox, oy] = pageOff(p);
  drag = { type: 'cover', id: e.pointerId, ptype: e.pointerType, p, slot, pts: [dx - ox, dy - oy], sx, sy };
}
function moveCover(sx, sy, e) {
  const d = drag;
  const add = (x, y) => {
    const [lx, ly] = localPt(x, y, d.p);
    const n = d.pts.length;
    if (dist(d.pts[n - 2], d.pts[n - 1], lx, ly) > pxToPage(0.8)) d.pts.push(lx, ly);
  };
  const evs = e && e.getCoalescedEvents ? e.getCoalescedEvents() : [];
  if (evs.length > 1) { const r = stage.getBoundingClientRect(); for (const ce of evs) add(ce.clientX - r.left, ce.clientY - r.top); }
  else add(sx, sy);
  d.sx = sx; d.sy = sy;
}
function endCover(d) {
  const sl = d.slot;
  const w = sl.w || mm2pt(5), r = w / 2;
  const pts = simplify(d.pts, Math.max(r * 0.12, pxToPage(0.4))).map(round3);
  const caps = capsulePolys(pts, r);
  // wieder eingesetzter Plan minimal breiter als die Unterlage -> keine Haarlinien an der Kante
  const capsOver = capsulePolys(pts, r + Math.max(0.35, pxToPage(1)));
  const B = boundsOf(capsOver.flat());
  const magnet = false; // Magnet-Modus entfernt (zu langsam); bestehende Magnet-Striche werden weiter angezeigt
  const target = sl.c || '#ffffff';
  const tol = sl.tol || MAG_TOL;
  const p = d.p;
  pushUndo();
  const seg = pxToPage(1.2);
  const out = [];
  const overlaps = (it) => { const b = bbox(it); return b[2] >= B[0] && b[0] <= B[2] && b[3] >= B[1] && b[1] <= B[3]; };
  const late = []; // Magnet-Reste früherer Magnete: müssen über die neue Abdeckung
  const holesForNew = []; // Stellen, die schon abgedeckt sind bzw. von früheren Magneten verwaltet werden
  const list = S.ann[p];
  for (let i = 0; i < list.length; i++) {
    const it = list[i];
    if (it.t === 'k' && overlaps(it)) {
      // eingefügter Bereich: echtes Loch; beim Magnet den Rest (ohne Zielfarbe) gleich wieder einsetzen
      const local = polysToClip(it, caps);
      out.push({ ...it, holes: [...(it.holes || []), ...local] });
      if (magnet) {
        const restore = { ...it, unions: [...(it.unions || []), polysToClip(it, capsOver)], excl: [...new Set([...(it.excl || []), target])], tol };
        if (it.k === 'cover') { late.push(restore); (it.unions || []).forEach((g) => holesForNew.push(...g)); }
        else out.push(restore);
      }
      continue;
    }
    if (magnet && it.k === 'cover' && it.t === 's' && overlaps(it)) {
      const next = list[i + 1];
      const isMagnetBase = next && next.t === 'k' && next.k === 'cover';
      if (!isMagnetBase) holesForNew.push(...(it.z ? [it.pts.map(round3)] : capsulePolys(it.pts, it.w / 2)));
    }
    const rep = cutItemByBrush(it, pts, r, seg, magnet ? target : null, tol);
    if (rep) out.push(...rep); else out.push(it);
  }
  // Original-Plan: weiße (bzw. gewählte) Abdeckung im Abdeck-Layer
  out.push({ t: 's', pts, w, c: magnet ? '#ffffff' : target, k: 'cover' });
  if (magnet) {
    // ... und darüber den Plan ohne die Zielfarbe wieder einsetzen (nur in der überstrichenen Fläche)
    const pg = S.doc.pages[p];
    const R = [Math.max(0, B[0]), Math.max(0, B[1]), Math.min(pg.w, B[2]), Math.min(pg.h, B[3])];
    if (R[2] > R[0] && R[3] > R[1]) {
      const restore = { t: 'k', src: p, sx: R[0], sy: R[1], sw: R[2] - R[0], sh: R[3] - R[1], x: R[0], y: R[1], s: 1, unions: [capsOver], excl: [target], tol, k: 'cover' };
      if (holesForNew.length) restore.holes = holesForNew;
      out.push(restore);
    }
    out.push(...late);
  }
  S.ann[p] = out;
  changed();
}

// ---------- Alte Magnet-Striche vollständig entfernen (Stellen wie vorher)
export const hasMagnet = () => !!S.doc && S.ann.some((l) => l.some((it) => it.t === 'k' && it.excl));
export function removeMagnets() {
  if (!hasMagnet()) return 0;
  pushUndo();
  let n = 0;
  const same = (a, b) => a.t === 'k' && a.src === b.src && a.sx === b.sx && a.sy === b.sy && a.sw === b.sw && a.sh === b.sh && a.x === b.x && a.y === b.y && a.s === b.s && (a.rot || 0) === (b.rot || 0);
  S.ann = S.ann.map((list) => {
    if (!list.some((it) => it.t === 'k' && it.excl)) return list;
    const out = list.slice();
    for (let i = out.length - 1; i >= 0; i--) {
      const it = out[i];
      if (!it || !(it.t === 'k' && it.excl)) continue;
      n++;
      out.splice(i, 1);
      if (it.k === 'cover' && !(it.holes && it.unions && it.unions.length > 1)) {
        // Seiten-Magnet: zugehörige weiße Unterlage direkt davor entfernen
        const prev = out[i - 1];
        if (prev && prev.k === 'cover' && prev.t === 's' && !prev.z) { out.splice(i - 1, 1); i--; }
      } else {
        // Magnet auf eingefügtem Bereich: das dabei gestanzte Loch wieder schließen
        const n0 = (it.holes || []).length, len = it.unions && it.unions.length ? it.unions[it.unions.length - 1].length : 0;
        for (let j = i - 1; j >= 0; j--) {
          const o = out[j];
          if (same(o, it) && !o.excl && o.holes && o.holes.length >= n0 + len) {
            const holes = o.holes.slice(); holes.splice(n0, len);
            out[j] = { ...o, holes };
            if (!holes.length) delete out[j].holes;
            break;
          }
        }
      }
    }
    return out;
  });
  clearSelection();
  changed();
  return n;
}

// ---------- Pipette: Farbe aus der Darstellung aufnehmen
let pickCb = null;
export function startPick(cb) { pickCb = cb; ui.toast('Pipette: Tippe auf die Farbe im Plan', 3000); }
function sampleColor(sx, sy) {
  const D = S.dpr, X = Math.round(sx * D), Y = Math.round(sy * D), R = 3;
  const c = document.createElement('canvas');
  c.width = c.height = 2 * R + 1;
  const x = c.getContext('2d');
  x.fillStyle = '#d5d8dd'; x.fillRect(0, 0, c.width, c.height);
  for (const cv of [cBase, cDetail.style.visibility === 'visible' ? cDetail : null, cInk]) if (cv) x.drawImage(cv, X - R, Y - R, c.width, c.height, 0, 0, c.width, c.height);
  const d = x.getImageData(0, 0, c.width, c.height).data;
  const at = (i, j) => { const k = (j * c.width + i) * 4; return [d[k], d[k + 1], d[k + 2]]; };
  let best = at(R, R);
  // dünne Linien: wenn die Mitte fast weiß ist, die "kräftigste" Farbe in der Nähe nehmen
  if (best[0] + best[1] + best[2] > 3 * 225) {
    let score = -1;
    for (let j = 0; j < c.width; j++) for (let i = 0; i < c.width; i++) {
      const q = at(i, j), s = 765 - (q[0] + q[1] + q[2]);
      if (s > score) { score = s; best = q; }
    }
    if (score < 60) best = at(R, R);
  }
  return '#' + best.map((v) => v.toString(16).padStart(2, '0')).join('');
}

// Radierer
function startErase(e, sx, sy, slot) {
  drag = { type: 'erase', id: e.pointerId, ptype: e.pointerType, mode: slot.mode || 'part', rPx: slot.size || 12, sx, sy, lx: sx, ly: sy, changed: false };
  eraseAt(sx, sy);
}
function eraseAt(sx, sy) {
  const d = drag;
  const steps = Math.max(1, Math.ceil(dist(d.lx, d.ly, sx, sy) / (d.rPx / 2)));
  const r = pxToPage(d.rPx);
  for (let i = 1; i <= steps; i++) {
    const qx = d.lx + ((sx - d.lx) * i) / steps, qy = d.ly + ((sy - d.ly) * i) / steps;
    const [dx, dy] = screenToDoc(qx, qy);
    const p = pageAt(dx, dy);
    if (p < 0) continue;
    const [ox, oy] = pageOff(p);
    const x = dx - ox, y = dy - oy;
    let list = S.ann[p], out = null;
    for (let j = 0; j < list.length; j++) {
      const it = list[j];
      let rep = null;
      if (d.mode === 'stroke') { if (it.t !== 'k' && hit(it, x, y, r)) rep = []; }
      else rep = eraseFrom(it, x, y, r, pxToPage(1.5));
      if (rep) {
        if (!out) out = list.slice(0, j);
        out.push(...rep);
      } else if (out) out.push(it);
    }
    if (out) {
      if (!d.changed) { pushUndo(); d.changed = true; }
      S.ann[p] = out;
      invalidate('ink');
    }
  }
  d.lx = d.sx = sx; d.ly = d.sy = sy;
}

// Auswahl ziehen/skalieren
function singleMeasure() {
  return S.sel && S.sel.refs.length === 1 && S.sel.refs[0].it.t === 'm' ? S.sel.refs[0] : null;
}
function singleEditable() {
  return S.sel && S.sel.refs.length === 1 && isEditable(S.sel.refs[0].it) ? S.sel.refs[0] : null;
}
function insideFilled(it, x, y) {
  if (!it.f || !canFill(it)) return false;
  if (it.t === 'c') return dist(x, y, it.cx, it.cy) <= it.r;
  return pointInPoly(x, y, it.pts);
}
function selHitTest(sx, sy) {
  if (!S.sel) return null;
  const rh = rotHandlePos();
  if (rh && dist(sx, sy, rh[0], rh[1]) < 22) return 'rotate';
  const m = singleEditable();
  if (m) {
    const [ox, oy] = pageOff(m.p);
    for (const [hx, hy, key] of handlesOf(m.it)) if (dist(sx, sy, ...docToScreen(hx + ox, hy + oy)) < 24) return 'H:' + key;
    const [dx, dy] = screenToDoc(sx, sy);
    return hit(m.it, dx - ox, dy - oy, pxToPage(12)) || insideFilled(m.it, dx - ox, dy - oy) ? 'move' : null;
  }
  const b = S.sel.bbox;
  const [hx, hy] = docToScreen(b[2], b[3]);
  if (dist(sx, sy, hx, hy) < 22) return 'scale';
  const [dx, dy] = screenToDoc(sx, sy);
  if (dx >= b[0] && dx <= b[2] && dy >= b[1] && dy <= b[3]) return 'move';
  return null;
}
function startSelDrag(e, sx, sy, mode) {
  const [dx, dy] = screenToDoc(sx, sy);
  const b = S.sel.bbox;
  drag = { type: 'seldrag', id: e.pointerId, ptype: e.pointerType, mode, x0: dx, y0: dy, T: [1, 0, 0, 1, 0, 0], dx: 0, dy: 0, f: 1, ax: b[0], ay: b[1], sx, sy, th: 0,
    cx: (b[0] + b[2]) / 2, cy: (b[1] + b[3]) / 2 };
  drag.a0 = Math.atan2(dy - drag.cy, dx - drag.cx);
  ui.refresh();
  invalidate('ink');
}
function moveSelDrag(sx, sy) {
  const d = drag;
  const [dx, dy] = screenToDoc(sx, sy);
  d.sx = sx; d.sy = sy;
  if (d.mode === 'move') {
    d.dx = dx - d.x0; d.dy = dy - d.y0;
    d.T = translate(d.dx, d.dy);
  } else if (d.mode === 'rotate') {
    let th = Math.atan2(dy - d.cy, dx - d.cx) - d.a0;
    while (th > Math.PI) th -= 2 * Math.PI;
    while (th < -Math.PI) th += 2 * Math.PI;
    const st = Math.PI / 12, sn = Math.round(th / st) * st;
    if (Math.abs(th - sn) < (3 * Math.PI) / 180) th = sn; // 15°-Raster
    d.th = th;
    const c = Math.cos(th), n = Math.sin(th);
    d.T = mul(translate(d.cx, d.cy), mul([c, n, -n, c, 0, 0], translate(-d.cx, -d.cy)));
  } else {
    const b = S.sel.bbox;
    const d0 = dist(d.ax, d.ay, b[2], b[3]);
    d.f = Math.max(0.02, dist(d.ax, d.ay, dx, dy) / d0);
    d.T = mul(translate(d.ax, d.ay), mul([d.f, 0, 0, d.f, 0, 0], translate(-d.ax, -d.ay)));
  }
}
function endSelDrag() {
  const d = drag;
  drag = null;
  if (d.mode === 'move' && Math.hypot(d.dx, d.dy) < pxToPage(1)) { invalidate('ink'); ui.refresh(); return; }
  if (d.mode === 'move') commitSelTransform(d.dx, d.dy, 1, 0, 0);
  else if (d.mode === 'rotate') { if (Math.abs(d.th) > 1e-4) commitSelTransform(0, 0, 1, 0, 0, d.th, d.cx, d.cy); else { invalidate('ink'); ui.refresh(); } }
  else commitSelTransform(0, 0, d.f, d.ax, d.ay);
}

// Lasso
function startLasso(e, sx, sy) {
  const [dx, dy] = screenToDoc(sx, sy);
  drag = { type: 'lasso', id: e.pointerId, ptype: e.pointerType, pts: [dx, dy] };
}

// Bereich
function startArea(e, sx, sy) {
  const [dx, dy] = screenToDoc(sx, sy);
  const p = pageFor(dx, dy);
  const pg = S.doc.pages[p];
  const lx = Math.max(0, Math.min(pg.w, dx - pg.ox)), ly = Math.max(0, Math.min(pg.h, dy - pg.oy));
  S.area = null;
  const lasso = ui.activeSlot().mode === 'lasso';
  drag = { type: 'area', id: e.pointerId, ptype: e.pointerType, p, x0: lx, y0: ly, r: null, poly: lasso ? [lx, ly] : null };
}
function moveArea(sx, sy) {
  const d = drag, pg = S.doc.pages[d.p];
  const [lx0, ly0] = localPt(sx, sy, d.p);
  const lx = Math.max(0, Math.min(pg.w, lx0)), ly = Math.max(0, Math.min(pg.h, ly0));
  d.sx = sx; d.sy = sy;
  if (d.poly) {
    const n = d.poly.length;
    if (dist(d.poly[n - 2], d.poly[n - 1], lx, ly) > pxToPage(2)) d.poly.push(lx, ly);
    d.r = boundsOf(d.poly);
    return;
  }
  d.r = [Math.min(d.x0, lx), Math.min(d.y0, ly), Math.max(d.x0, lx), Math.max(d.y0, ly)];
}

function startAction(e, sx, sy) {
  if (!S.doc) return;
  if (ui.popOpen()) { ui.closePopovers(); return; } // Antippen schließt nur das Menü
  const slot = ui.activeSlot();
  // Auswahl hat Vorrang
  const sh = selHitTest(sx, sy);
  if (sh && sh.startsWith('H:')) { startHandleDrag(e, sx, sy, sh.slice(2)); return; }
  if (sh) { startSelDrag(e, sx, sy, sh); return; }
  let deselected = false;
  if (S.sel) {
    clearSelection();
    deselected = true;
    if (slot.type === 'stamp' || slot.type === 'measure') return; // Antippen daneben hebt nur die Auswahl auf
  }
  if (S.mPending && slot.type !== 'measure') { S.mPending = null; invalidate('live'); }
  if (S.area) cancelArea();
  if (slot.type === 'pen') { startPen(e, sx, sy, slot); drag.deselected = deselected; }
  else if (slot.type === 'eraser') startErase(e, sx, sy, slot);
  else if (slot.type === 'lasso') startLasso(e, sx, sy);
  else if (slot.type === 'area') startArea(e, sx, sy);
  else if (slot.type === 'text') startText(e, sx, sy, slot);
  else if (slot.type === 'measure') startMeasure(e, sx, sy);
  else if (slot.type === 'stamp') startStamp(e, sx, sy, slot);
  else if (slot.type === 'cover') startCover(e, sx, sy, slot);
  invalidate('live');
}

function moveAction(sx, sy, e) {
  const d = drag;
  if (d.type === 'pen') {
    const evs = e.getCoalescedEvents ? e.getCoalescedEvents() : [];
    if (evs.length > 1) {
      const r = stage.getBoundingClientRect();
      for (const ce of evs) penAddPoint(ce.clientX - r.left, ce.clientY - r.top);
    } else penAddPoint(sx, sy);
    if (!d.shape && dist(sx, sy, d.hx, d.hy) > 4) armHold(sx, sy);
  } else if (d.type === 'erase') eraseAt(sx, sy);
  else if (d.type === 'lasso') {
    const [dx, dy] = screenToDoc(sx, sy);
    const p = d.pts;
    if (dist(p[p.length - 2], p[p.length - 1], dx, dy) > pxToPage(2)) p.push(dx, dy);
  } else if (d.type === 'seldrag') moveSelDrag(sx, sy);
  else if (d.type === 'area') moveArea(sx, sy);
  else if (d.type === 'text' || d.type === 'stamp') { d.sx = sx; d.sy = sy; }
  else if (d.type === 'measure') moveMeasure(sx, sy);
  else if (d.type === 'cover') moveCover(sx, sy, e);
  else if (d.type === 'mhandle') { moveHandleDrag(sx, sy); invalidate('ink'); }
  invalidate('live');
  if (d.type === 'seldrag') invalidate('ink');
}

function endAction() {
  const d = drag;
  if (!d) return;
  if (d.type === 'seldrag') { endSelDrag(); invalidate('live'); return; }
  drag = null;
  if (d.type === 'mhandle') { endHandleDrag(d); invalidate('live'); return; }
  if (d.type === 'measure') { endMeasure(d); invalidate('live'); return; }
  if (d.type === 'stamp') { endStamp(d); invalidate('live'); return; }
  if (d.type === 'cover') { endCover(d); invalidate('live'); return; }
  if (d.type === 'pen') endPen(d);
  else if (d.type === 'text') endText(d);
  else if (d.type === 'erase') { if (d.changed) changed(); }
  else if (d.type === 'lasso') {
    if (d.pts.length >= 6) selectInPolygon(d.pts);
    else tapSelect(d.pts[0], d.pts[1]);
  }
  else if (d.type === 'area') {
    if (d.r && (d.r[2] - d.r[0]) > pxToPage(6) && (d.r[3] - d.r[1]) > pxToPage(6) && (!d.poly || d.poly.length >= 6)) {
      S.area = { p: d.p, r: d.r, poly: d.poly ? simplify(d.poly, pxToPage(0.7)) : null };
    }
    ui.refresh();
  }
  invalidate('live');
}

function cancelAction() {
  if (!drag) return;
  clearTimeout(drag.holdTimer);
  if (drag.type === 'erase' && drag.changed) { S.ann = S.undo.pop(); invalidate('ink'); }
  drag = null;
  invalidate('live'); invalidate('ink');
  ui.refresh();
}

// ---------------------------------------------------------------- Finger-Gesten
function touchList() { return [...pointers.entries()].filter(([, p]) => p.type === 'touch'); }

function startGesture(kind) {
  const ts = touchList();
  if (!ts.length) { activeGesture = null; return; }
  const prev = activeGesture;
  const g = {
    kind, ids: ts.map(([id]) => id),
    view0: { ...S.view },
    t0: prev ? prev.t0 : performance.now(),
    maxTouches: Math.max(prev ? prev.maxTouches : 0, ts.length),
    moved: prev ? prev.moved : 0,
    rotating: prev ? prev.rotating : false,
  };
  const pts = ts.map(([, p]) => [p.x, p.y]);
  if (pts.length >= 2) {
    const [a, b] = pts;
    g.mid0 = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
    g.d0 = dist(a[0], a[1], b[0], b[1]);
    g.ang0 = Math.atan2(b[1] - a[1], b[0] - a[0]);
  } else g.mid0 = pts[0];
  g.anchor = screenToDoc(...g.mid0);
  if (kind === 'ruler') { g.ruler0 = { ...S.ruler }; g.anchorDoc0 = screenToDoc(...g.mid0); }
  activeGesture = g;
  cancelDetail();
}

function updateGesture() {
  const g = activeGesture;
  const pts = g.ids.map((id) => pointers.get(id)).filter(Boolean).map((p) => [p.x, p.y]);
  if (!pts.length) return;
  let mid, s = g.view0.s, a = g.view0.a, dAng = 0;
  if (pts.length >= 2 && g.d0) {
    const [p0, p1] = pts;
    mid = [(p0[0] + p1[0]) / 2, (p0[1] + p1[1]) / 2];
    const d = dist(p0[0], p0[1], p1[0], p1[1]);
    s = g.view0.s * (d / g.d0);
    dAng = Math.atan2(p1[1] - p0[1], p1[0] - p0[0]) - g.ang0;
    while (dAng > Math.PI) dAng -= 2 * Math.PI;
    while (dAng < -Math.PI) dAng += 2 * Math.PI;
  } else mid = pts[0];
  g.moved = Math.max(g.moved, dist(mid[0], mid[1], g.mid0[0], g.mid0[1]), g.d0 && pts.length >= 2 ? Math.abs(dist(pts[0][0], pts[0][1], pts[1][0], pts[1][1]) - g.d0) : 0);

  if (g.kind === 'ruler') {
    const r0 = g.ruler0;
    const now = screenToDoc(...mid);
    let na = r0.a + dAng;
    const st = Math.PI / 12;
    const sn = Math.round(na / st) * st;
    if (Math.abs(na - sn) < (1.5 * Math.PI) / 180) na = sn;
    const da = na - r0.a;
    // um den Mittelpunkt drehen, mitverschieben
    const vx = r0.x - g.anchorDoc0[0], vy = r0.y - g.anchorDoc0[1];
    const c = Math.cos(da), sn2 = Math.sin(da);
    S.ruler = { x: now[0] + c * vx - sn2 * vy, y: now[1] + sn2 * vx + c * vy, a: na };
    invalidate('live');
    return;
  }

  if (S.settings.rotateGesture && pts.length >= 2) {
    if (!g.rotating && Math.abs(dAng) > 0.2) { g.rotating = true; g.rotOffset = dAng; }
  }
  if (g.rotating) {
    a = g.view0.a + dAng;
    const na = Math.round(a / (Math.PI / 2)) * (Math.PI / 2);
    if (Math.abs(a - na) < 0.09) a = na;
  }
  s = Math.max(MIN_S, Math.min(MAX_S, s));
  const c = Math.cos(a) * s, n = Math.sin(a) * s;
  const [ax, ay] = g.anchor;
  S.view = { s, a, tx: mid[0] - (c * ax - n * ay), ty: mid[1] - (n * ax + c * ay) };
  S.V = [c, n, -n, c, S.view.tx, S.view.ty];
  S.Vi = inv(S.V);
  invalidate('all');
}

function endGesture() {
  const g = activeGesture;
  activeGesture = null;
  if (!g) return;
  if (g.kind === 'ruler') { lsSet('ruler', S.ruler); return; }
  const dt = performance.now() - g.t0;
  if (dt < 350 && g.moved < 12) {
    if (g.maxTouches === 2) { undo(); ui.toast('Rückgängig'); }
    else if (g.maxTouches === 3) { redo(); ui.toast('Wiederholen'); }
  }
  setView(S.view);
}

// ---------------------------------------------------------------- Zeiger-Ereignisse
function evPos(e) {
  const r = stage.getBoundingClientRect();
  return [e.clientX - r.left, e.clientY - r.top];
}

stage.addEventListener('pointerdown', (e) => {
  if (!S.doc) return;
  const [sx, sy] = evPos(e);
  if (pickCb && (e.pointerType !== 'touch' || touchList().length === 0)) {
    e.preventDefault();
    const cb = pickCb; pickCb = null;
    cb(sampleColor(sx, sy));
    return;
  }
  try { stage.setPointerCapture(e.pointerId); } catch { /* */ }
  pointers.set(e.pointerId, { x: sx, y: sy, type: e.pointerType });
  e.preventDefault();

  if (e.pointerType === 'pen' || (e.pointerType === 'mouse' && e.button === 0)) {
    if (e.pointerType === 'pen' && !S.penSeen) { S.penSeen = true; lsSet('penSeen', true); }
    if (activeGesture) { activeGesture = null; setView(S.view); }
    if (drag) cancelAction();
    startAction(e, sx, sy);
    return;
  }
  if (e.pointerType === 'mouse') { pointers.get(e.pointerId).type = 'touch'; startGesture('pan'); return; }

  // Finger
  if (drag && drag.ptype !== 'touch') return; // Handballen ignorieren, während der Stift zeichnet
  const ts = touchList();
  if (drag && drag.ptype === 'touch') {
    // zweiter Finger: Zeichnen abbrechen, Navigation starten
    cancelAction();
    startGesture('pinch');
    return;
  }
  if (ts.length === 1) {
    if (rulerOn() && Math.abs(rulerDist(sx, sy)) < RULER_H / 2) { startGesture('ruler'); return; }
    if (fingerDraws()) { startAction(e, sx, sy); return; }
    startGesture('pan');
  } else {
    startGesture(activeGesture && activeGesture.kind === 'ruler' ? 'ruler' : 'pinch');
  }
}, { passive: false });

stage.addEventListener('pointermove', (e) => {
  const p = pointers.get(e.pointerId);
  if (!p) return;
  const [sx, sy] = evPos(e);
  p.x = sx; p.y = sy;
  if (drag && drag.id === e.pointerId) { moveAction(sx, sy, e); return; }
  if (activeGesture && activeGesture.ids.includes(e.pointerId)) updateGesture();
}, { passive: false });

function pointerEnd(e) {
  const had = pointers.get(e.pointerId);
  pointers.delete(e.pointerId);
  if (!had) return;
  if (drag && drag.id === e.pointerId) {
    if (e.type === 'pointercancel' && drag.type === 'pen' && drag.ptype === 'touch') cancelAction();
    else endAction();
    return;
  }
  if (activeGesture && activeGesture.ids.includes(e.pointerId)) {
    const rest = touchList();
    if (!rest.length) endGesture();
    else startGesture(activeGesture.kind === 'ruler' ? 'ruler' : 'pan');
  }
}
stage.addEventListener('pointerup', pointerEnd);
stage.addEventListener('pointercancel', pointerEnd);

// Desktop: Mausrad
stage.addEventListener('wheel', (e) => {
  if (!S.doc) return;
  e.preventDefault();
  const [sx, sy] = evPos(e);
  if (e.ctrlKey || e.metaKey) {
    const anchor = screenToDoc(sx, sy);
    viewAround(anchor, sx, sy, S.view.s * Math.exp(-e.deltaY * 0.01), S.view.a);
  } else setView({ ...S.view, tx: S.view.tx - e.deltaX, ty: S.view.ty - e.deltaY });
}, { passive: false });

// iOS: Browser-Zoom und Kontextmenü unterbinden
document.addEventListener('gesturestart', (e) => e.preventDefault());
document.addEventListener('gesturechange', (e) => e.preventDefault());
stage.addEventListener('contextmenu', (e) => e.preventDefault());
stage.addEventListener('touchstart', (e) => e.preventDefault(), { passive: false });
stage.addEventListener('touchmove', (e) => e.preventDefault(), { passive: false });

document.addEventListener('keydown', (e) => {
  if (e.target.tagName === 'INPUT') return;
  const mod = e.metaKey || e.ctrlKey;
  if (mod && e.key.toLowerCase() === 'z') { e.preventDefault(); e.shiftKey ? redo() : undo(); }
  else if (mod && e.key.toLowerCase() === 'c') { if (S.sel) copySelection(); else if (S.area) copyArea(); }
  else if (mod && e.key.toLowerCase() === 'x') cutSelection();
  else if (mod && e.key.toLowerCase() === 'v') paste();
  else if (e.key === 'Delete' || e.key === 'Backspace') deleteSelection();
  else if (e.key === 'Escape') { clearSelection(); cancelArea(); }
});

// ---------------------------------------------------------------- Lineal
export function toggleRuler() {
  S.settings.ruler = !S.settings.ruler;
  if (S.settings.ruler && S.doc) {
    // Lineal in die Bildschirmmitte, waagerecht zum Bildschirm
    const [x, y] = screenToDoc(S.cssW / 2, S.cssH / 2);
    S.ruler = { x, y, a: -S.view.a };
    lsSet('ruler', S.ruler);
  }
  saveSettings();
  invalidate('live');
  ui.refresh();
}
export function toggleGrid() {
  S.settings.grid = !S.settings.grid;
  saveSettings();
  invalidate('ink');
  ui.refresh();
}

// ---------------------------------------------------------------- Laden / Speichern
let metaTimer = 0;
function saveMetaSoon() {
  if (!S.doc) return;
  clearTimeout(metaTimer);
  metaTimer = setTimeout(saveMeta, 700);
}
async function saveMeta() {
  if (!S.doc) return;
  try {
    await idbPut('meta', { name: S.doc.name, ann: S.ann.map((l) => l.map(serialize)), scales: S.scales, view: S.view, ts: Date.now() });
  } catch (err) { console.warn('Autosave fehlgeschlagen', err); }
}
window.addEventListener('pagehide', () => { if (S.doc) saveMeta(); });
document.addEventListener('visibilitychange', () => { if (document.hidden && S.doc) saveMeta(); });

async function askPassword(wrong) {
  return ui.prompt(wrong ? 'Falsches Passwort. Bitte erneut eingeben:' : 'Diese PDF ist passwortgeschützt:', '', 'password');
}

export async function loadPdfBytes(bytes, name, opts = {}) {
  ui.busy(true, 'Öffne PDF …');
  try {
    const { pdf, pages } = await openPdf(bytes, askPassword);
    // Eigene Exportdatei? Dann bearbeitbar weiterarbeiten
    if (!opts.ann && !opts.restore) {
      const att = await getAttachments(pdf);
      const vals = Object.values(att || {});
      const data = vals.find((a) => a.filename === ATTACH_DATA);
      const orig = vals.find((a) => a.filename === ATTACH_ORIGINAL);
      if (data && orig) {
        ui.busy(false);
        const ok = await ui.confirm('Diese PDF wurde mit PDF-Tool bearbeitet. Zeichnungen wieder bearbeitbar öffnen?', 'Bearbeitbar öffnen', 'Als normale PDF');
        if (ok) {
          try {
            const json = JSON.parse(new TextDecoder().decode(data.content));
            pdf.destroy();
            if (json.stamps) await importPayload(json.stamps);
            return loadPdfBytes(new Uint8Array(orig.content), name, { ann: json.ann, scales: json.scales });
          } catch (err) { console.warn(err); }
        }
        ui.busy(true, 'Öffne PDF …');
      }
    }
    closeDoc(true);
    applyLayout(pages);
    S.doc = { name: name || 'Dokument.pdf', bytes, pdf, pages };
    const ann = opts.ann && opts.ann.length === pages.length ? opts.ann : pages.map(() => []);
    S.ann = ann.map((l) => (l || []).filter((it) => it.t !== 'k' || (it.src >= 0 && it.src < pages.length)));
    S.undo = opts.undo || []; S.redo = opts.redo || []; S.sel = null; S.area = null; S.mPending = null;
    S.scales = pages.map((_, i) => (opts.scales && opts.scales[i]) || null);
    if (opts.goTo != null) goToPage(opts.goTo);
    else if (opts.view) setView(opts.view, { quiet: true }); else fitWidth();
    if (!opts.restore) {
      await idbPut('bytes', bytes);
      await saveMeta();
      requestPersist();
    }
    ui.refresh();
  } catch (err) {
    console.error(err);
    ui.alert('Die PDF konnte nicht geöffnet werden: ' + (err && err.message ? err.message : err));
  } finally {
    ui.busy(false);
  }
}

export function closeDoc(silent) {
  if (S.doc) { try { S.doc.pdf.destroy(); } catch { /* */ } }
  clearCaches();
  S.doc = null; S.ann = []; S.undo = []; S.redo = []; S.sel = null; S.area = null;
  if (!silent) { idbDel('bytes'); idbDel('meta'); }
  invalidate('all');
  ui && ui.refresh();
}

// Weitere PDF / Bild in das aktuelle Dokument einfügen. Zeichnungen bleiben erhalten.
async function toEmbeddable(file) {
  const type = file.type || (/\.pdf$/i.test(file.name) ? 'application/pdf' : '');
  const bytes = new Uint8Array(await file.arrayBuffer());
  if (type === 'application/pdf' || type === 'image/png' || type === 'image/jpeg') return { bytes, type };
  // z. B. HEIC-Fotos vom iPad: über Canvas nach JPEG umwandeln
  const url = URL.createObjectURL(new Blob([bytes], { type }));
  try {
    const img = await new Promise((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = rej; i.src = url; });
    const c = document.createElement('canvas');
    c.width = img.naturalWidth; c.height = img.naturalHeight;
    c.getContext('2d').drawImage(img, 0, 0);
    const blob = await new Promise((r) => c.toBlob(r, 'image/jpeg', 0.92));
    releaseCanvas(c);
    return { bytes: new Uint8Array(await blob.arrayBuffer()), type: 'image/jpeg' };
  } catch { throw new Error('Dateiformat wird nicht unterstützt (bitte PDF, JPG oder PNG).'); }
  finally { URL.revokeObjectURL(url); }
}
export async function addDocument(file, where) {
  if (!S.doc) { const b = new Uint8Array(await file.arrayBuffer()); return loadPdfBytes(b, file.name); }
  ui.busy(true, 'Füge hinzu …');
  try {
    const add = await toEmbeddable(file);
    const n0 = S.doc.pages.length;
    const insertAt = where === 'after' ? currentPage() + 1 : n0;
    const { bytes, count } = await mergeInto(S.doc.bytes, add.bytes, add.type, insertAt);
    const map = (i) => (i < insertAt ? i : i + count);
    const remap = (list) => {
      const out = Array.from({ length: n0 + count }, () => []);
      list.forEach((l, i) => { out[map(i)] = (l || []).map((it) => (it.t === 'k' ? { ...it, src: map(it.src) } : it)); });
      return out;
    };
    const scales = Array(n0 + count).fill(null);
    S.scales.forEach((sc, i) => { scales[map(i)] = sc; });
    const opts = { ann: remap(S.ann), scales, undo: S.undo.map(remap), redo: S.redo.map(remap), goTo: insertAt };
    ui.busy(false);
    await loadPdfBytes(bytes, S.doc.name, opts);
    ui.toast(`${count} Seite${count === 1 ? '' : 'n'} hinzugefügt (ab Seite ${insertAt + 1})`, 3500);
  } catch (err) {
    console.error(err);
    ui.busy(false);
    ui.alert('Hinzufügen fehlgeschlagen: ' + (err && err.message ? err.message : err));
  }
}

export async function newBlank(wMm, hMm) {
  const bytes = await blankPdf(wMm, hMm);
  await loadPdfBytes(bytes, `Blatt_${new Date().toISOString().slice(0, 10)}.pdf`);
}

function parsePages(str, n) {
  const set = new Set();
  for (const part of String(str).split(/[,;\s]+/)) {
    const m = part.match(/^(\d+)(?:-(\d+))?$/);
    if (!m) continue;
    const a = +m[1], b = m[2] ? +m[2] : a;
    for (let i = Math.min(a, b); i <= Math.max(a, b); i++) if (i >= 1 && i <= n) set.add(i - 1);
  }
  return [...set].sort((x, y) => x - y);
}
export async function doExport() {
  if (!S.doc) return;
  const n = S.doc.pages.length;
  let pageList = null;
  if (n > 1) {
    const cur = currentPage();
    const choice = await ui.choose(`Welche Seiten exportieren? (Dokument hat ${n} Seiten)`, [
      { label: 'Abbrechen', value: null },
      { label: 'Seiten wählen …', value: 'pick' },
      { label: `Nur Seite ${cur + 1}`, value: 'cur' },
      { label: 'Alle Seiten', value: 'all', cls: 'primary' },
    ]);
    if (!choice) return;
    if (choice === 'cur') pageList = [cur];
    if (choice === 'pick') {
      const str = await ui.prompt(`Seiten angeben, z. B. „1“, „1,3“ oder „2-4“ (1–${n}):`, String(cur + 1));
      if (str == null) return;
      pageList = parsePages(str, n);
      if (!pageList.length) { ui.alert('Keine gültigen Seitenzahlen erkannt.'); return; }
    }
    if (pageList && pageList.length === n) pageList = null;
  }
  ui.busy(true, 'Exportiere als Vektor-PDF …');
  try {
    const used = new Set(S.ann.flat().filter((it) => it.t === 'i').map((it) => it.sid));
    // Bearbeitbare Daten nur beim Export aller Seiten (sonst passen Seitenzahlen nicht)
    const json = S.settings.editable && !pageList ? JSON.stringify({ v: 2, ann: S.ann.map((l) => l.map(serialize)), scales: S.scales, stamps: stampPayload(used) }) : null;
    const out = await exportPdf({ bytes: S.doc.bytes, pages: S.doc.pages, ann: S.ann, editableJson: json, getImage: (id) => getStamp(id), pageList });
    const base = S.doc.name.replace(/\.pdf$/i, '').replace(/_bearbeitet$/, '');
    const suffix = pageList ? `_S${pageList.length === 1 ? pageList[0] + 1 : pageList.map((i) => i + 1).join('-')}` : '';
    const file = new File([out], `${base}${suffix}_bearbeitet.pdf`, { type: 'application/pdf' });
    ui.busy(false);
    ui.offerFile(file, 'Export fertig');
  } catch (err) {
    console.error(err);
    ui.busy(false);
    ui.alert('Export fehlgeschlagen: ' + (err && err.message ? err.message : err));
  }
}

async function restore() {
  try {
    const [bytes, meta] = await Promise.all([idbGet('bytes'), idbGet('meta')]);
    if (bytes && meta) await loadPdfBytes(bytes, meta.name, { ann: meta.ann, scales: meta.scales, view: meta.view, restore: true });
  } catch (err) { console.warn('Wiederherstellen fehlgeschlagen', err); }
}

// ---------------------------------------------------------------- Start
export const app = {
  S, undo, redo, paste, copySelection, cutSelection, duplicateSelection, deleteSelection, restyleSelection, clearSelection,
  addDocument, toggleSideBySide, goToPage, currentPage,
  rotateSelection, startPick, hasMagnet, removeMagnets,
  copyArea, duplicateArea, copyAreaAsImage, cancelArea, editSelectedText, openScaleDialog, calibrateSelected, scaleIsSet, scaleText,
  cancelMeasure: () => { S.mPending = null; invalidate('live'); }, toggleRuler, toggleGrid, rotateView, resetRotation, fitWidth,
  loadPdfBytes, closeDoc, newBlank, doExport, invalidate, saveSettings, docToScreen,
  isDragging: () => !!drag,
};

ui = initUI(app);
window.__pdftool = app; // für Tests und Fehlersuche
ui.refresh();
setImageResolver((id) => { const st = getStamp(id); return st && st.img; });
setStampListener(() => { invalidate('ink'); ui.refresh(); });
loadStamps();
window.addEventListener('resize', () => requestAnimationFrame(resize));
resize();
restore();

// ---------------------------------------------------------------- Updates
// Neue Version: Hinweis zeigen, Antippen speichert und lädt neu (Zeichnungen bleiben erhalten)
function showUpdateBanner() {
  const b = $('update');
  if (!b || !b.classList.contains('hidden')) return;
  b.classList.remove('hidden');
  b.onclick = async () => {
    b.textContent = 'Aktualisiere …';
    try { await saveMeta(); } catch { /* */ }
    location.reload();
  };
}
if ('serviceWorker' in navigator && location.protocol !== 'file:') {
  const hadController = !!navigator.serviceWorker.controller;
  navigator.serviceWorker.addEventListener('controllerchange', () => { if (hadController) showUpdateBanner(); });
  navigator.serviceWorker.register('./sw.js', { updateViaCache: 'none' }).then((reg) => {
    reg.addEventListener('updatefound', () => {
      const w = reg.installing;
      w && w.addEventListener('statechange', () => {
        if ((w.state === 'installed' || w.state === 'activated') && hadController) showUpdateBanner();
      });
    });
    // Beim Zurückkehren in die App und alle 30 Minuten nach Updates schauen
    const check = () => { if (navigator.onLine !== false) reg.update().catch(() => {}); };
    document.addEventListener('visibilitychange', () => { if (!document.hidden) check(); });
    setInterval(check, 30 * 60 * 1000);
    check();
  }).catch((err) => console.warn('SW', err));
  // Versionsnummer für das Menü
  fetch('./sw.js', { cache: 'no-store' }).then((r) => r.text()).then((t) => {
    const m = t.match(/VERSION = '([^']+)'/);
    if (m) S.version = m[1];
  }).catch(() => {
    caches.keys().then((k) => { const c = k.find((x) => x.startsWith('pdftool-')); if (c) S.version = c.slice(8); }).catch(() => {});
  });
}
