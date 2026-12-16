// Zeichenobjekte. Objekte sind unveränderlich: Änderungen erzeugen neue Objekte.
//  Strich : {t:'s', pts:[x,y,...], w, c, k}
//  Kreis  : {t:'c', cx, cy, r, w, c, k}
//  Bogen  : {t:'a', cx, cy, r, a0, da, w, c, k}
//  Ausschnitt aus PDF: {t:'k', src, sx, sy, sw, sh, x, y, s}
//  Text   : {t:'x', x, y, fs, c, r (Grad), text}
//  Messung: {t:'m', x0, y0, x1, y1, w, c, fs, den (Maßstab 1:den), u ('mm'|'cm'|'m'), dec, bg}
//  Stempel: {t:'i', sid, x, y, w, h}
//  Striche mit p:1 = gerader Linienzug, z:1 = geschlossen; f/fa = Füllfarbe/Deckkraft
// w = Linienbreite in pt, c = Farbe '#rrggbb', k = 'solid'|'dash'|'dashdot'|'marker'

import { mm2pt, arcPoints, distToSeg, dist, clipPolyline, round3, pointInPoly, boundsOf } from './geom.js';

const K = 0.5522847498307936;

export const MARKER_ALPHA = 0.35;

export function dashFor(k, w) {
  // ISO 128 Verhältnisse, Basisbreite min. 0,25 mm, damit dünne Linien sichtbar gestrichelt bleiben
  const d = Math.max(w, mm2pt(0.25));
  if (k === 'dash') return [12 * d, 3 * d];
  if (k === 'dashdot') return [24 * d, 3 * d, 0.5 * d, 3 * d];
  return null;
}

// Pfadbefehle: ['M',x,y] ['L',x,y] ['C',x1,y1,x2,y2,x,y]
function arcCommands(cx, cy, r, a0, da, out, move) {
  const n = Math.max(1, Math.ceil(Math.abs(da) / (Math.PI / 2) - 1e-9));
  const step = da / n;
  const k = (4 / 3) * Math.tan(step / 4);
  let a = a0;
  let x = cx + r * Math.cos(a), y = cy + r * Math.sin(a);
  if (move) out.push(['M', x, y]);
  for (let i = 0; i < n; i++) {
    const b = a + step;
    const x2 = cx + r * Math.cos(b), y2 = cy + r * Math.sin(b);
    out.push(['C',
      x - k * r * Math.sin(a), y + k * r * Math.cos(a),
      x2 + k * r * Math.sin(b), y2 - k * r * Math.cos(b),
      x2, y2]);
    a = b; x = x2; y = y2;
  }
}

export function itemCommands(it) {
  const out = [];
  if (it.t === 's') {
    const p = it.pts, n = p.length / 2;
    if (n === 1) { out.push(['M', p[0], p[1]], ['L', p[0] + 0.001, p[1]]); return out; }
    out.push(['M', p[0], p[1]]);
    if (n === 2) { out.push(['L', p[2], p[3]]); return out; }
    if (it.p || it.z) {
      const m = it.z && p[0] === p[p.length - 2] && p[1] === p[p.length - 1] ? n - 1 : n;
      for (let i = 1; i < m; i++) out.push(['L', p[i * 2], p[i * 2 + 1]]);
      if (it.z) out.push(['Z']);
      return out;
    }
    let cx = p[0], cy = p[1];
    for (let i = 1; i < n - 1; i++) {
      const qx = p[i * 2], qy = p[i * 2 + 1];
      const ex = (qx + p[i * 2 + 2]) / 2, ey = (qy + p[i * 2 + 3]) / 2;
      // quadratisch -> kubisch
      out.push(['C', cx + (2 / 3) * (qx - cx), cy + (2 / 3) * (qy - cy), ex + (2 / 3) * (qx - ex), ey + (2 / 3) * (qy - ey), ex, ey]);
      cx = ex; cy = ey;
    }
    out.push(['L', p[p.length - 2], p[p.length - 1]]);
  } else if (it.t === 'c') {
    arcCommands(it.cx, it.cy, it.r, 0, Math.PI * 2, out, true);
    out.push(['Z']);
  } else if (it.t === 'a') {
    arcCommands(it.cx, it.cy, it.r, it.a0, it.da, out, true);
  }
  return out;
}

const pathCache = new WeakMap();
export function path2d(it) {
  let p = pathCache.get(it);
  if (p) return p;
  p = new Path2D();
  for (const c of itemCommands(it)) {
    if (c[0] === 'M') p.moveTo(c[1], c[2]);
    else if (c[0] === 'L') p.lineTo(c[1], c[2]);
    else if (c[0] === 'C') p.bezierCurveTo(c[1], c[2], c[3], c[4], c[5], c[6]);
    else if (c[0] === 'Z') p.closePath();
  }
  pathCache.set(it, p);
  return p;
}

export const canFill = (it) => it.t === 'c' || (it.t === 's' && !!it.z);
export const FONT = 'Helvetica, Arial, sans-serif';
export const TEXT_ASCENT = 0.77, TEXT_LH = 1.2;
let mctx = null;
export function textWidth(str, fs) {
  if (!mctx) { mctx = document.createElement('canvas').getContext('2d'); mctx.font = `100px ${FONT}`; }
  return (mctx.measureText(str).width / 100) * fs;
}
export function textLines(it) { return String(it.text || '').split('\n'); }
export function textBoxLocal(it) {
  const lines = textLines(it);
  return [lines.reduce((m, l) => Math.max(m, textWidth(l, it.fs)), 1), lines.length * it.fs * TEXT_LH];
}
function textCorners(it) {
  const [w, h] = textBoxLocal(it);
  const a = ((it.r || 0) * Math.PI) / 180, c = Math.cos(a), s = Math.sin(a);
  return [[0, 0], [w, 0], [w, h], [0, h]].map(([x, y]) => [it.x + x * c - y * s, it.y + x * s + y * c]);
}
export function drawText(ctx, it, colorOverride) {
  ctx.save();
  ctx.translate(it.x, it.y);
  if (it.r) ctx.rotate((it.r * Math.PI) / 180);
  ctx.font = `${it.fs}px ${FONT}`;
  ctx.fillStyle = colorOverride || it.c;
  ctx.textBaseline = 'alphabetic';
  textLines(it).forEach((l, i) => ctx.fillText(l, 0, it.fs * TEXT_ASCENT + i * it.fs * TEXT_LH));
  ctx.restore();
}

// ---------- Messung
const UNIT_DIV = { mm: 1, cm: 10, m: 1000 };
export function measureValue(it) {
  const paperMm = (Math.hypot(it.x1 - it.x0, it.y1 - it.y0) * 25.4) / 72;
  return (paperMm * (it.den || 1)) / (UNIT_DIV[it.u] || 1);
}
export function measureLabel(it) {
  return `${measureValue(it).toFixed(it.dec == null ? 2 : it.dec).replace('.', ',')} ${it.u || 'mm'}`;
}
// Geometrie: Hauptlinie, Endstriche, Textlage und Hintergrund
export function measureGeom(it) {
  const dx = it.x1 - it.x0, dy = it.y1 - it.y0;
  const L = Math.hypot(dx, dy) || 1e-6;
  const ux = dx / L, uy = dy / L, nx = -uy, ny = ux;
  const t = it.fs * 0.45;
  const segs = [
    [it.x0, it.y0, it.x1, it.y1],
    [it.x0 - nx * t, it.y0 - ny * t, it.x0 + nx * t, it.y0 + ny * t],
    [it.x1 - nx * t, it.y1 - ny * t, it.x1 + nx * t, it.y1 + ny * t],
    // Architektur-Schrägstriche (45°)
    [it.x0 - (ux + nx) * t * 0.6, it.y0 - (uy + ny) * t * 0.6, it.x0 + (ux + nx) * t * 0.6, it.y0 + (uy + ny) * t * 0.6],
    [it.x1 - (ux + nx) * t * 0.6, it.y1 - (uy + ny) * t * 0.6, it.x1 + (ux + nx) * t * 0.6, it.y1 + (uy + ny) * t * 0.6],
  ];
  let a = Math.atan2(dy, dx);
  if (a > Math.PI / 2 + 1e-6 || a <= -Math.PI / 2 + 1e-6) a += Math.PI; // lesbar halten
  const str = measureLabel(it);
  const tw = textWidth(str, it.fs);
  const up = [Math.sin(a), -Math.cos(a)]; // "oben" für gedrehten Text
  const gap = it.fs * 0.3 + it.w / 2;
  const mx = (it.x0 + it.x1) / 2, my = (it.y0 + it.y1) / 2;
  const bx = mx + up[0] * gap, by = my + up[1] * gap; // Grundlinienmitte
  const c = Math.cos(a), sn = Math.sin(a);
  const pad = it.fs * 0.15;
  const loc = [[-tw / 2 - pad, -it.fs * 0.78 - pad], [tw / 2 + pad, -it.fs * 0.78 - pad], [tw / 2 + pad, it.fs * 0.2], [-tw / 2 - pad, it.fs * 0.2]];
  const box = loc.map(([x, y]) => [bx + x * c - y * sn, by + x * sn + y * c]);
  return { segs, a, str, tw, bx, by, box };
}
function drawMeasure(ctx, it, minW, colorOverride) {
  const g = measureGeom(it);
  ctx.save();
  if (it.bg !== false) {
    ctx.fillStyle = 'rgba(255,255,255,0.85)';
    ctx.beginPath(); g.box.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y))); ctx.closePath(); ctx.fill();
  }
  ctx.strokeStyle = colorOverride || it.c;
  ctx.lineWidth = Math.max(it.w, minW);
  ctx.lineCap = 'butt';
  ctx.beginPath();
  for (const [a, b, c, d] of g.segs) { ctx.moveTo(a, b); ctx.lineTo(c, d); }
  ctx.stroke();
  ctx.translate(g.bx, g.by);
  ctx.rotate(g.a);
  ctx.font = `${it.fs}px ${FONT}`;
  ctx.fillStyle = colorOverride || it.c;
  ctx.fillText(g.str, -g.tw / 2, 0);
  ctx.restore();
}

// ---------- Gedrehte Ausschnitte / Stempel
// Ausschnitt: Quellpunkt -> Zielseite
export function clipToDest(it, px, py) {
  const lx = (px - it.sx) * it.s, ly = (py - it.sy) * it.s;
  const r = it.rot || 0, c = Math.cos(r), n = Math.sin(r);
  return [it.x + lx * c - ly * n, it.y + lx * n + ly * c];
}
export function destToClip(it, X, Y) {
  const r = -(it.rot || 0), c = Math.cos(r), n = Math.sin(r);
  const dx = X - it.x, dy = Y - it.y;
  return [it.sx + (dx * c - dy * n) / it.s, it.sy + (dx * n + dy * c) / it.s];
}
function clipCorners(it) {
  return [[it.sx, it.sy], [it.sx + it.sw, it.sy], [it.sx + it.sw, it.sy + it.sh], [it.sx, it.sy + it.sh]].map(([x, y]) => clipToDest(it, x, y));
}
export function imageCorners(it) {
  const cx = it.x + it.w / 2, cy = it.y + it.h / 2, r = it.rot || 0, c = Math.cos(r), n = Math.sin(r);
  return [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([a, b]) => {
    const lx = (a * it.w) / 2, ly = (b * it.h) / 2;
    return [cx + lx * c - ly * n, cy + lx * n + ly * c];
  });
}
// Zeichnet einen gerenderten Ausschnitt (Canvas) inkl. Drehung und Freihand-Beschnitt
export function drawClipCanvas(ctx, it, canvas) {
  ctx.save();
  ctx.translate(it.x, it.y);
  if (it.rot) ctx.rotate(it.rot);
  for (const poly of it.polys || []) {
    ctx.beginPath();
    for (let k = 0; k < poly.length; k += 2) {
      const X = (poly[k] - it.sx) * it.s, Y = (poly[k + 1] - it.sy) * it.s;
      k ? ctx.lineTo(X, Y) : ctx.moveTo(X, Y);
    }
    ctx.closePath(); ctx.clip();
  }
  // abgedeckte Stellen: Rechteck + Loch mit gerade/ungerade-Regel
  for (const hole of it.holes || []) {
    ctx.beginPath();
    ctx.rect(-1e5, -1e5, 2e5, 2e5);
    for (let k = 0; k < hole.length; k += 2) {
      const X = (hole[k] - it.sx) * it.s, Y = (hole[k + 1] - it.sy) * it.s;
      k ? ctx.lineTo(X, Y) : ctx.moveTo(X, Y);
    }
    ctx.closePath(); ctx.clip('evenodd');
  }
  // Magnet-Wiederherstellung: nur innerhalb der überstrichenen Fläche (Vereinigung der Pinsel-Stücke)
  for (const group of it.unions || []) {
    ctx.beginPath();
    for (const poly of group) {
      for (let k = 0; k < poly.length; k += 2) {
        const X = (poly[k] - it.sx) * it.s, Y = (poly[k + 1] - it.sy) * it.s;
        k ? ctx.lineTo(X, Y) : ctx.moveTo(X, Y);
      }
      ctx.closePath();
    }
    ctx.clip('nonzero');
  }
  ctx.drawImage(canvas, 0, 0, it.sw * it.s, it.sh * it.s);
  ctx.restore();
}
function inQuad(x, y, c) {
  let inside = false;
  for (let i = 0, j = 3; i < 4; j = i++) {
    const [xi, yi] = c[i], [xj, yj] = c[j];
    if ((yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}
const cornersBox = (c) => {
  const xs = c.map((p) => p[0]), ys = c.map((p) => p[1]);
  return [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)];
};

// ---------- Stempel (Bild)
let imageResolver = () => null;
export const setImageResolver = (fn) => { imageResolver = fn; };
function drawImageItem(ctx, it) {
  const img = imageResolver(it.sid);
  ctx.save();
  ctx.translate(it.x + it.w / 2, it.y + it.h / 2);
  if (it.rot) ctx.rotate(it.rot);
  if (img) ctx.drawImage(img, -it.w / 2, -it.h / 2, it.w, it.h);
  else {
    ctx.strokeStyle = '#c62828'; ctx.lineWidth = it.h / 60; ctx.setLineDash([it.h / 15, it.h / 25]);
    ctx.strokeRect(-it.w / 2, -it.h / 2, it.w, it.h);
  }
  ctx.restore();
}

// Zeichnet ein Objekt auf einen Canvas-Kontext, dessen Transformation bereits Seitenkoordinaten abbildet.
// minW = minimale Linienbreite in Seiteneinheiten (damit Haarlinien sichtbar bleiben)
export function strokeItem(ctx, it, minW, colorOverride) {
  if (it.t === 'x') return drawText(ctx, it, colorOverride);
  if (it.t === 'm') return drawMeasure(ctx, it, minW, colorOverride);
  if (it.t === 'i') return drawImageItem(ctx, it);
  if (it.k === 'cover' && it.t === 's') {
    ctx.save();
    if (it.z) { ctx.fillStyle = colorOverride || it.f || '#ffffff'; ctx.fill(path2d(it)); }
    else { // Abdeck-Pinsel
      ctx.strokeStyle = colorOverride || it.c || '#ffffff';
      ctx.lineWidth = it.w; ctx.lineCap = 'round'; ctx.lineJoin = 'round';
      ctx.stroke(path2d(it));
    }
    ctx.restore();
    return;
  }
  ctx.save();
  if (it.f && canFill(it)) {
    ctx.globalAlpha = it.fa == null ? 1 : it.fa;
    ctx.fillStyle = it.f;
    ctx.fill(path2d(it));
    ctx.globalAlpha = 1;
  }
  ctx.lineCap = 'round';
  ctx.lineJoin = it.p || it.z ? 'miter' : 'round';
  ctx.miterLimit = 10;
  ctx.strokeStyle = colorOverride || it.c;
  ctx.lineWidth = Math.max(it.w, minW);
  if (it.k === 'marker') ctx.globalAlpha = MARKER_ALPHA;
  const dash = dashFor(it.k, it.w);
  ctx.setLineDash(dash || []);
  ctx.stroke(path2d(it));
  ctx.restore();
}

export function bbox(it) {
  if (it.t === 's') {
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (let i = 0; i < it.pts.length; i += 2) {
      const x = it.pts[i], y = it.pts[i + 1];
      if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y;
    }
    const h = it.w / 2;
    return [x0 - h, y0 - h, x1 + h, y1 + h];
  }
  if (it.t === 'c' || it.t === 'a') {
    if (it.t === 'a') {
      const pts = arcPoints(it.cx, it.cy, it.r, it.a0, it.da, it.r / 8);
      return bbox({ t: 's', pts, w: it.w });
    }
    const h = it.r + it.w / 2;
    return [it.cx - h, it.cy - h, it.cx + h, it.cy + h];
  }
  if (it.t === 'k') return cornersBox(clipCorners(it));
  if (it.t === 'x' || it.t === 'm') {
    const c = it.t === 'x' ? textCorners(it) : [...measureGeom(it).box, [it.x0, it.y0], [it.x1, it.y1]];
    const xs = c.map((p) => p[0]), ys = c.map((p) => p[1]);
    return [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)];
  }
  if (it.t === 'i') return cornersBox(imageCorners(it));
  return [0, 0, 0, 0];
}

export function samplePoints(it) {
  if (it.t === 's') return it.pts;
  if (it.t === 'c') return arcPoints(it.cx, it.cy, it.r, 0, Math.PI * 2, it.r / 6);
  if (it.t === 'a') return arcPoints(it.cx, it.cy, it.r, it.a0, it.da, it.r / 6);
  if (it.t === 'k') { const b = bbox(it); return [(b[0] + b[2]) / 2, (b[1] + b[3]) / 2]; }
  if (it.t === 'x') { const c = textCorners(it); const b = bbox(it); return [...c.flat(), (b[0] + b[2]) / 2, (b[1] + b[3]) / 2]; }
  if (it.t === 'm') return [it.x0, it.y0, (it.x0 + it.x1) / 2, (it.y0 + it.y1) / 2, it.x1, it.y1];
  if (it.t === 'i') return [...imageCorners(it).flat(), it.x + it.w / 2, it.y + it.h / 2];
  return [];
}

export function toPolyline(it, segLen) {
  if (it.t === 's') {
    const p = it.pts;
    if (it.z && (p[0] !== p[p.length - 2] || p[1] !== p[p.length - 1])) return [...p, p[0], p[1]];
    return p;
  }
  if (it.t === 'c') return arcPoints(it.cx, it.cy, it.r, 0, Math.PI * 2, segLen);
  if (it.t === 'a') return arcPoints(it.cx, it.cy, it.r, it.a0, it.da, segLen);
  return [];
}

function inPoly4(x, y, c) {
  let inside = false;
  for (let i = 0, j = 3; i < 4; j = i++) {
    const [xi, yi] = c[i], [xj, yj] = c[j];
    if ((yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}
export function hitText(it, x, y, pad = 0) {
  if (it.t !== 'x') return false;
  if (!pad) return inPoly4(x, y, textCorners(it));
  const [w, h] = textBoxLocal(it);
  const a = ((it.r || 0) * Math.PI) / 180, c = Math.cos(a), s = Math.sin(a);
  const lx = (x - it.x) * c + (y - it.y) * s, ly = -(x - it.x) * s + (y - it.y) * c;
  return lx >= -pad && lx <= w + pad && ly >= -pad && ly <= h + pad;
}

export function hit(it, x, y, r) {
  if (it.t === 'x') return hitText(it, x, y);
  if (it.t === 'm') return distToSeg(x, y, it.x0, it.y0, it.x1, it.y1) <= r + it.w / 2 || inPoly4(x, y, measureGeom(it).box);
  if (it.t === 'i') return inQuad(x, y, imageCorners(it));
  const rr = r + it.w / 2;
  if (it.t === 's') {
    const p = it.pts;
    if (p.length === 2) return dist(x, y, p[0], p[1]) <= rr;
    for (let i = 2; i < p.length; i += 2) if (distToSeg(x, y, p[i - 2], p[i - 1], p[i], p[i + 1]) <= rr) return true;
    if (it.z && p.length >= 6 && distToSeg(x, y, p[p.length - 2], p[p.length - 1], p[0], p[1]) <= rr) return true;
    if (it.z && it.f && pointInPoly(x, y, p)) return true;
    return false;
  }
  if (it.t === 'c') return Math.abs(dist(x, y, it.cx, it.cy) - it.r) <= rr || (!!it.f && dist(x, y, it.cx, it.cy) <= it.r);
  if (it.t === 'a') {
    if (Math.abs(dist(x, y, it.cx, it.cy) - it.r) > rr) return false;
    return hit({ t: 's', pts: toPolyline(it, it.r / 20), w: it.w }, x, y, r);
  }
  if (it.t === 'k') return inQuad(x, y, clipCorners(it));
  return false;
}

const withProps = (it, props) => Object.assign({}, it, props);

// Teilweises Radieren: gibt null zurück, wenn nichts getroffen wurde, sonst Ersatzliste.
export function eraseFrom(it, x, y, r, segLen) {
  if (it.t === 'k' || it.t === 'x' || it.t === 'm' || it.t === 'i' || it.k === 'cover') return null;
  if (!hit(it, x, y, r)) return null;
  const p = toPolyline(it, segLen);
  // Verdichten, damit auch lange Segmente sauber geteilt werden
  const dense = [];
  for (let i = 0; i < p.length; i += 2) {
    if (i > 0) {
      const ax = p[i - 2], ay = p[i - 1], bx = p[i], by = p[i + 1];
      const L = dist(ax, ay, bx, by);
      const steps = Math.ceil(L / Math.max(r / 2, 1e-3));
      for (let s = 1; s < steps; s++) dense.push(ax + ((bx - ax) * s) / steps, ay + ((by - ay) * s) / steps);
    }
    dense.push(p[i], p[i + 1]);
  }
  const rr = r + it.w / 2;
  const parts = [];
  let cur = [];
  for (let i = 0; i < dense.length; i += 2) {
    if (dist(x, y, dense[i], dense[i + 1]) <= rr) {
      if (cur.length >= 4) parts.push(cur);
      cur = [];
    } else cur.push(dense[i], dense[i + 1]);
  }
  if (cur.length >= 4) parts.push(cur);
  return parts.map((pts) => ({ t: 's', pts, w: it.w, c: it.c, k: it.k, ...(it.p || it.z || it.t !== 's' ? { p: 1 } : {}) }));
}

export function translateItem(it, dx, dy) {
  if (it.t === 's') {
    const pts = new Array(it.pts.length);
    for (let i = 0; i < pts.length; i += 2) { pts[i] = it.pts[i] + dx; pts[i + 1] = it.pts[i + 1] + dy; }
    return withProps(it, { pts });
  }
  if (it.t === 'c' || it.t === 'a') return withProps(it, { cx: it.cx + dx, cy: it.cy + dy });
  if (it.t === 'k' || it.t === 'x' || it.t === 'i') return withProps(it, { x: it.x + dx, y: it.y + dy });
  if (it.t === 'm') return withProps(it, { x0: it.x0 + dx, y0: it.y0 + dy, x1: it.x1 + dx, y1: it.y1 + dy });
  return it;
}

// Skaliert um (ox,oy) mit Faktor f. Linienbreiten bleiben (technisches Zeichnen).
export function scaleItem(it, ox, oy, f) {
  const sx = (x) => ox + (x - ox) * f, sy = (y) => oy + (y - oy) * f;
  if (it.t === 's') {
    const pts = new Array(it.pts.length);
    for (let i = 0; i < pts.length; i += 2) { pts[i] = sx(it.pts[i]); pts[i + 1] = sy(it.pts[i + 1]); }
    return withProps(it, { pts });
  }
  if (it.t === 'c' || it.t === 'a') return withProps(it, { cx: sx(it.cx), cy: sy(it.cy), r: it.r * f });
  if (it.t === 'k') return withProps(it, { x: sx(it.x), y: sy(it.y), s: it.s * f });
  if (it.t === 'x') return withProps(it, { x: sx(it.x), y: sy(it.y), fs: it.fs * f });
  if (it.t === 'i') { const cx = sx(it.x + it.w / 2), cy = sy(it.y + it.h / 2); return withProps(it, { x: cx - (it.w * f) / 2, y: cy - (it.h * f) / 2, w: it.w * f, h: it.h * f }); }
  if (it.t === 'm') return withProps(it, { x0: sx(it.x0), y0: sy(it.y0), x1: sx(it.x1), y1: sy(it.y1) });
  return it;
}

// Dreht um (ox,oy) um th (Bogenmaß, im Uhrzeigersinn auf dem Bildschirm)
export function rotateItem(it, ox, oy, th) {
  const c = Math.cos(th), n = Math.sin(th);
  const R = (x, y) => [ox + (x - ox) * c - (y - oy) * n, oy + (x - ox) * n + (y - oy) * c];
  if (it.t === 's') {
    const pts = new Array(it.pts.length);
    for (let i = 0; i < pts.length; i += 2) { const q = R(it.pts[i], it.pts[i + 1]); pts[i] = round3(q[0]); pts[i + 1] = round3(q[1]); }
    return withProps(it, { pts });
  }
  if (it.t === 'c') { const [cx, cy] = R(it.cx, it.cy); return withProps(it, { cx, cy }); }
  if (it.t === 'a') { const [cx, cy] = R(it.cx, it.cy); return withProps(it, { cx, cy, a0: it.a0 + th }); }
  if (it.t === 'x') { const [x, y] = R(it.x, it.y); return withProps(it, { x, y, r: (((it.r || 0) + (th * 180) / Math.PI) % 360 + 360) % 360 }); }
  if (it.t === 'm') { const [x0, y0] = R(it.x0, it.y0), [x1, y1] = R(it.x1, it.y1); return withProps(it, { x0, y0, x1, y1 }); }
  if (it.t === 'i') {
    const [cx, cy] = R(it.x + it.w / 2, it.y + it.h / 2);
    return withProps(it, { x: cx - it.w / 2, y: cy - it.h / 2, rot: (it.rot || 0) + th });
  }
  if (it.t === 'k') { const [x, y] = R(it.x, it.y); return withProps(it, { x, y, rot: (it.rot || 0) + th }); }
  return it;
}

export function restyle(it, props) {
  if (it.t === 'k' || it.t === 'i') return it;
  const p = {};
  for (const [k, v] of Object.entries(props)) {
    if (it.t === 'x' && k !== 'c') continue;
    if (it.t === 'm' && k !== 'c' && k !== 'w') continue;
    if ((k === 'f' || k === 'fa') && !canFill(it)) continue;
    p[k] = v;
  }
  if (it.k === 'cover' && p.c) p.f = p.c;
  if (!Object.keys(p).length) return it;
  const out = withProps(it, p);
  if (out.f == null) { delete out.f; delete out.fa; }
  return out;
}

// Schneidet Objekt auf Rechteck [x0,y0,x1,y1] zu (für "Bereich kopieren").
export function clipItemToRect(it, R, segLen) {
  if (it.t === 'k') return clipNested(it, [R[0], R[1], R[2], R[1], R[2], R[3], R[0], R[3]]);
  const b = bbox(it);
  if (it.t === 'x' || it.t === 'm' || it.t === 'i') { const cx = (b[0] + b[2]) / 2, cy = (b[1] + b[3]) / 2; return cx >= R[0] && cx <= R[2] && cy >= R[1] && cy <= R[3] ? [it] : []; }
  if (b[0] >= R[0] && b[1] >= R[1] && b[2] <= R[2] && b[3] <= R[3]) return [it];
  if (b[2] < R[0] || b[0] > R[2] || b[3] < R[1] || b[1] > R[3]) return [];
  const p = toPolyline(it, segLen);
  return clipPolyline(p, R[0], R[1], R[2], R[3]).map((pts) => ({ t: 's', pts, w: it.w, c: it.c, k: it.k, ...(it.p || it.z || it.t !== 's' ? { p: 1 } : {}) }));
}

function densify(p, step) {
  const out = [];
  for (let i = 0; i < p.length; i += 2) {
    if (i > 0) {
      const ax = p[i - 2], ay = p[i - 1], bx = p[i], by = p[i + 1];
      const n = Math.ceil(dist(ax, ay, bx, by) / Math.max(step, 1e-3));
      for (let k = 1; k < n; k++) out.push(ax + ((bx - ax) * k) / n, ay + ((by - ay) * k) / n);
    }
    out.push(p[i], p[i + 1]);
  }
  return out;
}

// Eingefügter Ausschnitt innerhalb einer Kopierfläche: Umriss als weiteren Beschnitt anhängen
function clipNested(it, outline) {
  const D = bbox(it);
  const O = boundsOf(outline);
  if (D[2] < O[0] || D[0] > O[2] || D[3] < O[1] || D[1] > O[3]) return [];
  const src = [];
  for (let i = 0; i < outline.length; i += 2) src.push(...destToClip(it, outline[i], outline[i + 1]));
  return [{ ...it, polys: [...(it.polys || []), src.map(round3)] }];
}

// Schneidet Objekt auf eine Freihand-Fläche (Polygon, flaches Array) zu.
export function clipItemToPoly(it, poly, segLen) {
  const R = boundsOf(poly);
  if (it.t === 'k') return clipNested(it, poly);
  const b = bbox(it);
  if (it.t === 'x' || it.t === 'm' || it.t === 'i') return pointInPoly((b[0] + b[2]) / 2, (b[1] + b[3]) / 2, poly) ? [it] : [];
  if (b[2] < R[0] || b[0] > R[2] || b[3] < R[1] || b[1] > R[3]) return [];
  const dense = densify(toPolyline(it, segLen), segLen);
  const parts = [];
  let cur = [], all = true;
  for (let i = 0; i < dense.length; i += 2) {
    if (pointInPoly(dense[i], dense[i + 1], poly)) cur.push(dense[i], dense[i + 1]);
    else { all = false; if (cur.length >= 4) parts.push(cur); cur = []; }
  }
  if (all) return [it];
  if (cur.length >= 4) parts.push(cur);
  return parts.map((pts) => ({ t: 's', pts: pts.map(round3), w: it.w, c: it.c, k: it.k, p: 1 }));
}

// ---------- Bearbeitbare Formen (Griffpunkte)
// Gerade Linien, Linienzüge, Vielecke, Rechtecke, Kreise, Bögen und Messungen
export function isEditable(it) {
  if (it.t === 'm' || it.t === 'c' || it.t === 'a') return true;
  return it.t === 's' && (it.pts.length === 4 || !!it.p || !!it.z);
}
function verts(it) {
  const p = it.pts, V = [];
  for (let i = 0; i < p.length; i += 2) V.push([p[i], p[i + 1]]);
  if (it.z && V.length > 2) { const a = V[0], b = V[V.length - 1]; if (a[0] === b[0] && a[1] === b[1]) V.pop(); }
  return V;
}
export function isRect(it) {
  if (it.t !== 's' || !it.z) return false;
  const V = verts(it);
  if (V.length !== 4) return false;
  for (let i = 0; i < 4; i++) {
    const a = V[(i + 3) % 4], b = V[i], c = V[(i + 1) % 4];
    const ux = a[0] - b[0], uy = a[1] - b[1], vx = c[0] - b[0], vy = c[1] - b[1];
    const cos = (ux * vx + uy * vy) / (Math.hypot(ux, uy) * Math.hypot(vx, vy) || 1);
    if (Math.abs(cos) > 0.01) return false;
  }
  return true;
}
// [x, y, key]
export function handlesOf(it) {
  if (it.t === 'm') return [[it.x0, it.y0, 'h0'], [it.x1, it.y1, 'h1']];
  if (it.t === 'c') return [[it.cx, it.cy, 'c'], [it.cx + it.r, it.cy, 'r']];
  if (it.t === 'a') {
    const am = it.a0 + it.da / 2;
    return [
      [it.cx + it.r * Math.cos(it.a0), it.cy + it.r * Math.sin(it.a0), 'as'],
      [it.cx + it.r * Math.cos(it.a0 + it.da), it.cy + it.r * Math.sin(it.a0 + it.da), 'ae'],
      [it.cx + it.r * Math.cos(am), it.cy + it.r * Math.sin(am), 'ar'],
    ];
  }
  if (it.t === 's') return verts(it).map(([x, y], i) => [x, y, 'v' + i]);
  return [];
}
// Fangpunkte anderer Objekte (Ecken, Endpunkte, Mittelpunkte)
export function keyPoints(it) {
  if (it.t === 'm') return [[it.x0, it.y0], [it.x1, it.y1]];
  if (it.t === 'c') return [[it.cx, it.cy]];
  if (it.t === 'a') return handlesOf(it).slice(0, 2).map(([x, y]) => [x, y]).concat([[it.cx, it.cy]]);
  if (it.t === 's' && isEditable(it)) return verts(it);
  return [];
}
// Nachbarpunkt (für Winkelfang beim Ziehen)
export function handleNeighbor(it, key) {
  if (it.t === 'm') return key === 'h0' ? [it.x1, it.y1] : [it.x0, it.y0];
  if (it.t === 's' && key[0] === 'v' && !isRect(it)) {
    const V = verts(it), i = +key.slice(1);
    if (V.length === 2 || (!it.z && i === 0)) return V[i === 0 ? 1 : 0];
    return V[(i - 1 + V.length) % V.length];
  }
  return null;
}
export function applyHandle(it, key, x, y) {
  if (it.t === 'm') return key === 'h0' ? { ...it, x0: x, y0: y } : { ...it, x1: x, y1: y };
  if (it.t === 'c') return key === 'c' ? { ...it, cx: x, cy: y } : { ...it, r: Math.max(0.5, dist(it.cx, it.cy, x, y)) };
  if (it.t === 'a') {
    const ang = Math.atan2(y - it.cy, x - it.cx);
    const norm = (d) => { while (d > Math.PI) d -= 2 * Math.PI; while (d < -Math.PI) d += 2 * Math.PI; return d; };
    if (key === 'ar') return { ...it, r: Math.max(0.5, dist(it.cx, it.cy, x, y)) };
    if (key === 'as') {
      const end = it.a0 + it.da;
      let da = norm(end - ang);
      if (Math.sign(da) !== Math.sign(it.da) && Math.abs(it.da) > Math.PI / 2) da += Math.sign(it.da) * 2 * Math.PI;
      return { ...it, a0: ang, da };
    }
    let da = norm(ang - it.a0);
    if (Math.sign(da) !== Math.sign(it.da) && Math.abs(it.da) > Math.PI / 2) da += Math.sign(it.da) * 2 * Math.PI;
    return { ...it, da };
  }
  if (it.t === 's') {
    const V = verts(it), i = +key.slice(1);
    if (isRect(it)) {
      // Rechteck bleibt Rechteck: gegenüberliegende Ecke fest, Seiten parallel
      const o = V[(i + 2) % 4];
      const u = [V[1][0] - V[0][0], V[1][1] - V[0][1]], w = [V[3][0] - V[0][0], V[3][1] - V[0][1]];
      const lu = Math.hypot(...u) || 1, lw = Math.hypot(...w) || 1;
      const U = [u[0] / lu, u[1] / lu], W = [w[0] / lw, w[1] / lw];
      const loc = (P) => [(P[0] - o[0]) * U[0] + (P[1] - o[1]) * U[1], (P[0] - o[0]) * W[0] + (P[1] - o[1]) * W[1]];
      const [na, nb] = loc([x, y]);
      const N = V.map((P) => {
        const [a, b] = loc(P);
        const A = Math.abs(a) > 1e-6 ? na : 0, B = Math.abs(b) > 1e-6 ? nb : 0;
        return [o[0] + A * U[0] + B * W[0], o[1] + A * U[1] + B * W[1]];
      });
      return { ...it, pts: N.flat().map(round3) };
    }
    V[i] = [x, y];
    return { ...it, pts: V.flat().map(round3) };
  }
  return it;
}
export function shapeInfo(it) {
  const f = (v) => v.toFixed(1).replace('.', ',');
  const mm = (pt) => (pt * 25.4) / 72;
  if (it.t === 'c') return `Ø ${f(mm(it.r * 2))} mm`;
  if (it.t === 'a') return `R ${f(mm(it.r))} mm · ${f(Math.abs(it.da) * 180 / Math.PI)}°`;
  if (it.t === 's') {
    const V = verts(it);
    if (isRect(it)) return `${f(mm(dist(...V[0], ...V[1])))} × ${f(mm(dist(...V[1], ...V[2])))} mm`;
    if (V.length === 2) {
      let a = (-Math.atan2(V[1][1] - V[0][1], V[1][0] - V[0][0]) * 180) / Math.PI;
      a = ((a % 360) + 360) % 360;
      return `${f(mm(dist(...V[0], ...V[1])))} mm · ${f(a)}°`;
    }
  }
  return '';
}

// ---------- Abdeck-Pinsel
export function hexRgb(hex) { const v = parseInt(String(hex).slice(1), 16); return [(v >> 16) & 255, (v >> 8) & 255, v & 255]; }
export function colorClose(a, b, tol) {
  const A = hexRgb(a), B = hexRgb(b);
  return Math.hypot(A[0] - B[0], A[1] - B[1], A[2] - B[2]) <= tol;
}
function signedArea(p) { let s = 0; for (let i = 0, j = p.length - 2; i < p.length; j = i, i += 2) s += (p[j] - p[i]) * (p[j + 1] + p[i + 1]); return s; }
// Pinselstrich -> Liste konvexer "Kapsel"-Polygone (gleiche Umlaufrichtung, Vereinigung = Pinselfläche)
export function capsulePolys(pts, r) {
  const out = [];
  const N = 8;
  const cap = (x, y, a0, list) => { for (let k = 0; k <= N; k++) { const a = a0 + (Math.PI * k) / N; list.push(x + r * Math.cos(a), y + r * Math.sin(a)); } };
  if (pts.length < 4) {
    const c = [];
    for (let k = 0; k < 2 * N; k++) { const a = (Math.PI * k) / N; c.push(pts[0] + r * Math.cos(a), pts[1] + r * Math.sin(a)); }
    out.push(c);
  }
  for (let i = 2; i < pts.length; i += 2) {
    const ax = pts[i - 2], ay = pts[i - 1], bx = pts[i], by = pts[i + 1];
    const th = Math.atan2(by - ay, bx - ax);
    const poly = [];
    cap(bx, by, th - Math.PI / 2, poly);
    cap(ax, ay, th + Math.PI / 2, poly);
    out.push(poly);
  }
  return out.map((p) => (signedArea(p) < 0 ? reversePoly(p) : p).map(round3));
}
function reversePoly(p) { const o = []; for (let i = p.length - 2; i >= 0; i -= 2) o.push(p[i], p[i + 1]); return o; }
export function distToPolyline(x, y, pts) {
  if (pts.length < 4) return dist(x, y, pts[0], pts[1]);
  let d = Infinity;
  for (let i = 2; i < pts.length; i += 2) d = Math.min(d, distToSeg(x, y, pts[i - 2], pts[i - 1], pts[i], pts[i + 1]));
  return d;
}
// Eigene Striche/Formen innerhalb des Pinsels abschneiden (optional nur passende Farbe)
export function cutItemByBrush(it, pts, r, segLen, onlyColor, tol) {
  if (it.t === 'x' || it.t === 'm' || it.t === 'i' || it.t === 'k' || it.k === 'cover') return null;
  if (onlyColor && !colorClose(it.c, onlyColor, tol)) return null;
  const R = boundsOf(pts), b = bbox(it);
  if (b[2] < R[0] - r || b[0] > R[2] + r || b[3] < R[1] - r || b[1] > R[3] + r) return null;
  const dense = densify(toPolyline(it, segLen), segLen);
  const parts = [];
  let cur = [], cut = false;
  for (let i = 0; i < dense.length; i += 2) {
    if (distToPolyline(dense[i], dense[i + 1], pts) > r) cur.push(dense[i], dense[i + 1]);
    else { cut = true; if (cur.length >= 4) parts.push(cur); cur = []; }
  }
  if (!cut) return null;
  if (cur.length >= 4) parts.push(cur);
  return parts.map((q) => ({ t: 's', pts: q.map(round3), w: it.w, c: it.c, k: it.k, p: 1 }));
}
// Kapseln (Seitenkoordinaten) in Quellkoordinaten eines Ausschnitts umrechnen
export function polysToClip(it, polys) {
  return polys.map((poly) => { const o = []; for (let i = 0; i < poly.length; i += 2) o.push(...destToClip(it, poly[i], poly[i + 1])); return o.map(round3); });
}

// Abdecken: Teile eines Objekts innerhalb der Fläche entfernen.
// Rückgabe null = unverändert, sonst Ersatzliste.
export function cutItemByPoly(it, poly, segLen) {
  if (it.t === 'x' || it.t === 'm' || it.t === 'i' || it.k === 'cover') return null;
  const R = boundsOf(poly), b = bbox(it);
  if (b[2] < R[0] || b[0] > R[2] || b[3] < R[1] || b[1] > R[3]) return null;
  if (it.t === 'k') {
    const src = [];
    for (let i = 0; i < poly.length; i += 2) src.push(...destToClip(it, poly[i], poly[i + 1]));
    return [{ ...it, holes: [...(it.holes || []), src.map(round3)] }];
  }
  const dense = densify(toPolyline(it, segLen), segLen);
  const parts = [];
  let cur = [], cut = false;
  for (let i = 0; i < dense.length; i += 2) {
    if (!pointInPoly(dense[i], dense[i + 1], poly)) cur.push(dense[i], dense[i + 1]);
    else { cut = true; if (cur.length >= 4) parts.push(cur); cur = []; }
  }
  if (!cut) return null;
  if (cur.length >= 4) parts.push(cur);
  return parts.map((pts) => ({ t: 's', pts: pts.map(round3), w: it.w, c: it.c, k: it.k, p: 1 }));
}

// Kompakte Serialisierung (3 Nachkommastellen)
const ser = (v) => (Array.isArray(v) ? v.map(ser) : typeof v === 'number' ? round3(v) : v);
export function serialize(it) {
  const o = {};
  for (const [k, v] of Object.entries(it)) {
    if (Array.isArray(v)) o[k] = v.map(ser);
    else if (typeof v === 'number') o[k] = k === 'src' ? v : Math.round(v * 100000) / 100000;
    else o[k] = v;
  }
  return o;
}
