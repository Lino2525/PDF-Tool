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

import { mm2pt, arcPoints, distToSeg, dist, clipPolyline, round3, pointInPoly } from './geom.js';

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
  return [Math.max(1, ...lines.map((l) => textWidth(l, it.fs))), lines.length * it.fs * TEXT_LH];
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

// ---------- Stempel (Bild)
let imageResolver = () => null;
export const setImageResolver = (fn) => { imageResolver = fn; };
function drawImageItem(ctx, it) {
  const img = imageResolver(it.sid);
  if (img) ctx.drawImage(img, it.x, it.y, it.w, it.h);
  else {
    ctx.save(); ctx.strokeStyle = '#c62828'; ctx.lineWidth = it.h / 60; ctx.setLineDash([it.h / 15, it.h / 25]);
    ctx.strokeRect(it.x, it.y, it.w, it.h); ctx.restore();
  }
}

// Zeichnet ein Objekt auf einen Canvas-Kontext, dessen Transformation bereits Seitenkoordinaten abbildet.
// minW = minimale Linienbreite in Seiteneinheiten (damit Haarlinien sichtbar bleiben)
export function strokeItem(ctx, it, minW, colorOverride) {
  if (it.t === 'x') return drawText(ctx, it, colorOverride);
  if (it.t === 'm') return drawMeasure(ctx, it, minW, colorOverride);
  if (it.t === 'i') return drawImageItem(ctx, it);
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
  if (it.t === 'k') return [it.x, it.y, it.x + it.sw * it.s, it.y + it.sh * it.s];
  if (it.t === 'x' || it.t === 'm') {
    const c = it.t === 'x' ? textCorners(it) : [...measureGeom(it).box, [it.x0, it.y0], [it.x1, it.y1]];
    const xs = c.map((p) => p[0]), ys = c.map((p) => p[1]);
    return [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)];
  }
  if (it.t === 'i') return [it.x, it.y, it.x + it.w, it.y + it.h];
  return [0, 0, 0, 0];
}

export function samplePoints(it) {
  if (it.t === 's') return it.pts;
  if (it.t === 'c') return arcPoints(it.cx, it.cy, it.r, 0, Math.PI * 2, it.r / 6);
  if (it.t === 'a') return arcPoints(it.cx, it.cy, it.r, it.a0, it.da, it.r / 6);
  if (it.t === 'k') { const b = bbox(it); return [(b[0] + b[2]) / 2, (b[1] + b[3]) / 2]; }
  if (it.t === 'x') { const c = textCorners(it); const b = bbox(it); return [...c.flat(), (b[0] + b[2]) / 2, (b[1] + b[3]) / 2]; }
  if (it.t === 'm') return [it.x0, it.y0, (it.x0 + it.x1) / 2, (it.y0 + it.y1) / 2, it.x1, it.y1];
  if (it.t === 'i') return [it.x, it.y, it.x + it.w, it.y, it.x + it.w, it.y + it.h, it.x, it.y + it.h, it.x + it.w / 2, it.y + it.h / 2];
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
  if (it.t === 'i') return x >= it.x && x <= it.x + it.w && y >= it.y && y <= it.y + it.h;
  const rr = r + it.w / 2;
  if (it.t === 's') {
    const p = it.pts;
    if (p.length === 2) return dist(x, y, p[0], p[1]) <= rr;
    for (let i = 2; i < p.length; i += 2) if (distToSeg(x, y, p[i - 2], p[i - 1], p[i], p[i + 1]) <= rr) return true;
    if (it.z && p.length >= 6 && distToSeg(x, y, p[p.length - 2], p[p.length - 1], p[0], p[1]) <= rr) return true;
    return false;
  }
  if (it.t === 'c') return Math.abs(dist(x, y, it.cx, it.cy) - it.r) <= rr;
  if (it.t === 'a') {
    if (Math.abs(dist(x, y, it.cx, it.cy) - it.r) > rr) return false;
    return hit({ t: 's', pts: toPolyline(it, it.r / 20), w: it.w }, x, y, r);
  }
  if (it.t === 'k') { const b = bbox(it); return x >= b[0] && x <= b[2] && y >= b[1] && y <= b[3]; }
  return false;
}

const withProps = (it, props) => Object.assign({}, it, props);

// Teilweises Radieren: gibt null zurück, wenn nichts getroffen wurde, sonst Ersatzliste.
export function eraseFrom(it, x, y, r, segLen) {
  if (it.t === 'k' || it.t === 'x' || it.t === 'm' || it.t === 'i') return null;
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
  if (it.t === 'i') return withProps(it, { x: sx(it.x), y: sy(it.y), w: it.w * f, h: it.h * f });
  if (it.t === 'm') return withProps(it, { x0: sx(it.x0), y0: sy(it.y0), x1: sx(it.x1), y1: sy(it.y1) });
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
  if (!Object.keys(p).length) return it;
  const out = withProps(it, p);
  if (out.f == null) { delete out.f; delete out.fa; }
  return out;
}

// Schneidet Objekt auf Rechteck [x0,y0,x1,y1] zu (für "Bereich kopieren").
export function clipItemToRect(it, R, segLen) {
  if (it.t === 'k') {
    const D = bbox(it);
    const x0 = Math.max(D[0], R[0]), y0 = Math.max(D[1], R[1]);
    const x1 = Math.min(D[2], R[2]), y1 = Math.min(D[3], R[3]);
    if (x1 <= x0 || y1 <= y0) return [];
    return [{
      t: 'k', src: it.src, s: it.s,
      sx: it.sx + (x0 - it.x) / it.s, sy: it.sy + (y0 - it.y) / it.s,
      sw: (x1 - x0) / it.s, sh: (y1 - y0) / it.s,
      x: x0, y: y0,
    }];
  }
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

// Schneidet Objekt auf eine Freihand-Fläche (Polygon, flaches Array) zu.
export function clipItemToPoly(it, poly, segLen) {
  const xs = poly.filter((_, i) => i % 2 === 0), ys = poly.filter((_, i) => i % 2 === 1);
  const R = [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)];
  if (it.t === 'k') {
    return clipItemToRect(it, R, segLen).map((c) => {
      const src = [];
      for (let i = 0; i < poly.length; i += 2) src.push(c.sx + (poly[i] - c.x) / c.s, c.sy + (poly[i + 1] - c.y) / c.s);
      return { ...c, polys: [...(c.polys || []), src.map(round3)] };
    });
  }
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

// Kompakte Serialisierung (3 Nachkommastellen)
export function serialize(it) {
  const o = {};
  for (const [k, v] of Object.entries(it)) {
    if (Array.isArray(v)) o[k] = v.map((x) => (Array.isArray(x) ? x.map(round3) : round3(x)));
    else if (typeof v === 'number') o[k] = k === 'src' ? v : Math.round(v * 100000) / 100000;
    else o[k] = v;
  }
  return o;
}
