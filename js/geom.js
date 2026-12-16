// Geometrie-Hilfen: Matrizen, Vereinfachung, Formerkennung, Clipping.
// Alle Seitenkoordinaten sind PDF-Punkte (1/72 Zoll), Ursprung oben links.

export const PT_PER_MM = 72 / 25.4;
export const mm2pt = (mm) => mm * PT_PER_MM;
export const pt2mm = (pt) => pt / PT_PER_MM;

// Affine Matrix [a,b,c,d,e,f] wie bei Canvas: x' = a*x + c*y + e, y' = b*x + d*y + f
export function mul(m, n) {
  return [
    m[0] * n[0] + m[2] * n[1],
    m[1] * n[0] + m[3] * n[1],
    m[0] * n[2] + m[2] * n[3],
    m[1] * n[2] + m[3] * n[3],
    m[0] * n[4] + m[2] * n[5] + m[4],
    m[1] * n[4] + m[3] * n[5] + m[5],
  ];
}
export function inv(m) {
  const det = m[0] * m[3] - m[1] * m[2];
  return [
    m[3] / det, -m[1] / det, -m[2] / det, m[0] / det,
    (m[2] * m[5] - m[3] * m[4]) / det,
    (m[1] * m[4] - m[0] * m[5]) / det,
  ];
}
export const apply = (m, x, y) => [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]];
export const translate = (x, y) => [1, 0, 0, 1, x, y];
export const scale = (s) => [s, 0, 0, s, 0, 0];

export const dist = (ax, ay, bx, by) => Math.hypot(bx - ax, by - ay);

export function distToSeg(px, py, ax, ay, bx, by) {
  const dx = bx - ax, dy = by - ay;
  const l2 = dx * dx + dy * dy;
  let t = l2 ? ((px - ax) * dx + (py - ay) * dy) / l2 : 0;
  t = Math.max(0, Math.min(1, t));
  return Math.hypot(px - (ax + t * dx), py - (ay + t * dy));
}

// Ramer-Douglas-Peucker auf flachem Array [x0,y0,x1,y1,...]
export function simplify(pts, tol) {
  const n = pts.length / 2;
  if (n <= 2) return pts.slice();
  const keep = new Uint8Array(n);
  keep[0] = keep[n - 1] = 1;
  const stack = [[0, n - 1]];
  while (stack.length) {
    const [a, b] = stack.pop();
    let maxD = 0, idx = -1;
    const ax = pts[a * 2], ay = pts[a * 2 + 1], bx = pts[b * 2], by = pts[b * 2 + 1];
    for (let i = a + 1; i < b; i++) {
      const d = distToSeg(pts[i * 2], pts[i * 2 + 1], ax, ay, bx, by);
      if (d > maxD) { maxD = d; idx = i; }
    }
    if (maxD > tol && idx > 0) {
      keep[idx] = 1;
      stack.push([a, idx], [idx, b]);
    }
  }
  const out = [];
  for (let i = 0; i < n; i++) if (keep[i]) out.push(pts[i * 2], pts[i * 2 + 1]);
  return out;
}

export function pathLength(pts) {
  let L = 0;
  for (let i = 2; i < pts.length; i += 2) L += dist(pts[i - 2], pts[i - 1], pts[i], pts[i + 1]);
  return L;
}

// Kreis-Fit nach Kasa (kleinste Quadrate)
export function fitCircle(pts) {
  const n = pts.length / 2;
  let mx = 0, my = 0;
  for (let i = 0; i < n; i++) { mx += pts[i * 2]; my += pts[i * 2 + 1]; }
  mx /= n; my /= n;
  let Suu = 0, Svv = 0, Suv = 0, Suuu = 0, Svvv = 0, Suvv = 0, Svuu = 0;
  for (let i = 0; i < n; i++) {
    const u = pts[i * 2] - mx, v = pts[i * 2 + 1] - my;
    Suu += u * u; Svv += v * v; Suv += u * v;
    Suuu += u * u * u; Svvv += v * v * v; Suvv += u * v * v; Svuu += v * u * u;
  }
  const A = Suu, B = Suv, C = Svv;
  const D = 0.5 * (Suuu + Suvv), E = 0.5 * (Svvv + Svuu);
  const det = A * C - B * B;
  if (Math.abs(det) < 1e-9) return null;
  const uc = (D * C - B * E) / det, vc = (A * E - B * D) / det;
  const cx = uc + mx, cy = vc + my;
  let r = 0;
  for (let i = 0; i < n; i++) r += dist(cx, cy, pts[i * 2], pts[i * 2 + 1]);
  r /= n;
  let err = 0;
  for (let i = 0; i < n; i++) { const d = dist(cx, cy, pts[i * 2], pts[i * 2 + 1]) - r; err += d * d; }
  return { cx, cy, r, rms: Math.sqrt(err / n) };
}

// Überstrichener Winkel um ein Zentrum (vorzeichenbehaftet)
export function sweepAngle(pts, cx, cy) {
  let total = 0;
  let prev = Math.atan2(pts[1] - cy, pts[0] - cx);
  for (let i = 2; i < pts.length; i += 2) {
    const a = Math.atan2(pts[i + 1] - cy, pts[i] - cx);
    let d = a - prev;
    while (d > Math.PI) d -= 2 * Math.PI;
    while (d < -Math.PI) d += 2 * Math.PI;
    total += d; prev = a;
  }
  return total;
}

// Formerkennung: gibt {kind:'line'|'circle'|'arc', ...} oder null zurück.
// tolPx = Toleranz in Seiteneinheiten, die ungefähr ein paar Bildschirmpixeln entspricht.
export function recognize(pts, tol) {
  const n = pts.length / 2;
  if (n < 3) return null;
  const x0 = pts[0], y0 = pts[1], x1 = pts[pts.length - 2], y1 = pts[pts.length - 1];
  const chord = dist(x0, y0, x1, y1);
  const P = pathLength(pts);
  if (P < tol * 3) return null;

  // Linie
  if (chord > tol * 2) {
    let maxD = 0;
    for (let i = 0; i < n; i++) maxD = Math.max(maxD, distToSeg(pts[i * 2], pts[i * 2 + 1], x0, y0, x1, y1));
    if (maxD < Math.max(0.07 * chord, tol) && P / chord < 1.2) {
      return { kind: 'line', x0, y0, x1, y1 };
    }
  }

  // Kreis / Bogen
  const c = fitCircle(pts);
  if (c && c.r > tol && c.r < 1e5) {
    const rel = c.rms / c.r;
    const sw = sweepAngle(pts, c.cx, c.cy);
    const abs = Math.abs(sw);
    if (rel < 0.14 && abs > Math.PI * 1.65) {
      return { kind: 'circle', cx: c.cx, cy: c.cy, r: c.r };
    }
    if (rel < 0.09 && abs > Math.PI / 7 && abs <= Math.PI * 1.65) {
      // Bogen durch Start- und Endpunkt auf dem gefitteten Kreis
      const a0 = Math.atan2(y0 - c.cy, x0 - c.cx);
      return { kind: 'arc', cx: c.cx, cy: c.cy, r: c.r, a0, da: sw };
    }
  }
  return null;
}

export function pointInPoly(x, y, poly) {
  let inside = false;
  for (let i = 0, j = poly.length - 2; i < poly.length; j = i, i += 2) {
    const xi = poly[i], yi = poly[i + 1], xj = poly[j], yj = poly[j + 1];
    if ((yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

// Kreis/Bogen als Polylinie
export function arcPoints(cx, cy, r, a0, da, maxSegLen) {
  const segs = Math.max(8, Math.ceil((Math.abs(da) * r) / Math.max(maxSegLen, 0.05)));
  const n = Math.min(segs, 720);
  const out = [];
  for (let i = 0; i <= n; i++) {
    const a = a0 + (da * i) / n;
    out.push(cx + r * Math.cos(a), cy + r * Math.sin(a));
  }
  return out;
}

// Liang-Barsky Segment-Clipping gegen Rechteck
function clipSeg(x0, y0, x1, y1, rx0, ry0, rx1, ry1) {
  let t0 = 0, t1 = 1;
  const dx = x1 - x0, dy = y1 - y0;
  const p = [-dx, dx, -dy, dy];
  const q = [x0 - rx0, rx1 - x0, y0 - ry0, ry1 - y0];
  for (let i = 0; i < 4; i++) {
    if (p[i] === 0) { if (q[i] < 0) return null; }
    else {
      const t = q[i] / p[i];
      if (p[i] < 0) { if (t > t1) return null; if (t > t0) t0 = t; }
      else { if (t < t0) return null; if (t < t1) t1 = t; }
    }
  }
  return [x0 + t0 * dx, y0 + t0 * dy, x0 + t1 * dx, y0 + t1 * dy, t0, t1];
}

// Schneidet eine Polylinie auf ein Rechteck zu. Ergebnis: Liste von Polylinien.
export function clipPolyline(pts, rx0, ry0, rx1, ry1) {
  const out = [];
  let cur = null;
  for (let i = 2; i < pts.length; i += 2) {
    const c = clipSeg(pts[i - 2], pts[i - 1], pts[i], pts[i + 1], rx0, ry0, rx1, ry1);
    if (!c) { if (cur) { out.push(cur); cur = null; } continue; }
    if (!cur) cur = [c[0], c[1]];
    else if (c[4] > 0) { out.push(cur); cur = [c[0], c[1]]; }
    cur.push(c[2], c[3]);
    if (c[5] < 1) { out.push(cur); cur = null; }
  }
  if (cur) out.push(cur);
  return out.filter((p) => p.length >= 4);
}

export function rectIntersect(a, b) {
  const x0 = Math.max(a[0], b[0]), y0 = Math.max(a[1], b[1]);
  const x1 = Math.min(a[2], b[2]), y1 = Math.min(a[3], b[3]);
  return x1 > x0 && y1 > y0 ? [x0, y0, x1, y1] : null;
}

export const round3 = (v) => Math.round(v * 1000) / 1000;
