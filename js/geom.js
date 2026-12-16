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

// Zitter-Cluster am Ende (Stift wird gehalten) und am Anfang (Aufsetzen) entfernen
function trimEnds(pts, rEnd, rStart) {
  let n = pts.length / 2;
  if (n < 3) return pts;
  const lx = pts[pts.length - 2], ly = pts[pts.length - 1];
  let k = n - 1;
  while (k > 0 && dist(pts[(k - 1) * 2], pts[(k - 1) * 2 + 1], lx, ly) < rEnd) k--;
  let out = pts.slice(0, k * 2);
  out.push(lx, ly);
  n = out.length / 2;
  const fx = out[0], fy = out[1];
  let j = 0;
  while (j < n - 2 && dist(out[(j + 1) * 2], out[(j + 1) * 2 + 1], fx, fy) < rStart) j++;
  if (j > 0) out = [fx, fy, ...out.slice((j + 1) * 2)];
  return out.length >= 4 ? out : pts;
}

// Gleichmäßig neu abtasten (für faire Kreis-/Polygonprüfung)
function resample(pts, count) {
  const L = pathLength(pts);
  if (L <= 0) return pts.slice();
  const step = L / (count - 1);
  const out = [pts[0], pts[1]];
  let acc = 0;
  for (let i = 2; i < pts.length; i += 2) {
    let ax = pts[i - 2], ay = pts[i - 1];
    const bx = pts[i], by = pts[i + 1];
    let seg = dist(ax, ay, bx, by);
    while (acc + seg >= step && seg > 0) {
      const t = (step - acc) / seg;
      ax = ax + (bx - ax) * t; ay = ay + (by - ay) * t;
      out.push(ax, ay);
      seg = dist(ax, ay, bx, by);
      acc = 0;
    }
    acc += seg;
  }
  if (out.length / 2 < count) out.push(pts[pts.length - 2], pts[pts.length - 1]);
  return out;
}

function turnAt(V, i, closed) {
  const n = V.length;
  const a = V[(i - 1 + n) % n], b = V[i], c = V[(i + 1) % n];
  if (!closed && (i === 0 || i === n - 1)) return Math.PI;
  const a1 = Math.atan2(b[1] - a[1], b[0] - a[0]), a2 = Math.atan2(c[1] - b[1], c[0] - b[0]);
  let d = Math.abs(a2 - a1);
  if (d > Math.PI) d = 2 * Math.PI - d;
  return d;
}

function distToPoly(px, py, V, closed) {
  let best = Infinity;
  const n = V.length, m = closed ? n : n - 1;
  for (let i = 0; i < m; i++) {
    const a = V[i], b = V[(i + 1) % n];
    best = Math.min(best, distToSeg(px, py, a[0], a[1], b[0], b[1]));
  }
  return best;
}

// Viereck mit annähernd rechten Winkeln -> exaktes Rechteck
function squareRect(V) {
  let sx = 0, sy = 0;
  for (let i = 0; i < 4; i++) {
    const a = V[i], b = V[(i + 1) % 4];
    const th = Math.atan2(b[1] - a[1], b[0] - a[0]);
    const len = dist(a[0], a[1], b[0], b[1]);
    sx += Math.cos(4 * th) * len; sy += Math.sin(4 * th) * len;
  }
  let phi = Math.atan2(sy, sx) / 4;
  if (Math.abs(phi) < (7 * Math.PI) / 180) phi = 0;
  const c = Math.cos(phi), s = Math.sin(phi);
  const R = V.map(([x, y]) => [x * c + y * s, -x * s + y * c]);
  const xs = R.map((p) => p[0]).sort((a, b) => a - b), ys = R.map((p) => p[1]).sort((a, b) => a - b);
  const l = (xs[0] + xs[1]) / 2, r = (xs[2] + xs[3]) / 2, t = (ys[0] + ys[1]) / 2, b = (ys[2] + ys[3]) / 2;
  const corners = [[l, t], [r, t], [r, b], [l, b]].map(([x, y]) => [x * c - y * s, x * s + y * c]);
  return { corners, w: r - l, h: b - t, axis: phi === 0 };
}

function polyFit(pts, closed, D, tol) {
  const eps = Math.max(tol * 2, 0.045 * D);
  let V = [];
  const sp = simplify(pts, eps);
  for (let i = 0; i < sp.length; i += 2) V.push([sp[i], sp[i + 1]]);
  if (closed && V.length > 2) V.pop(); // Endpunkt = Startpunkt
  // kurze Kanten zusammenführen
  let changed = true;
  while (changed && V.length > 2) {
    changed = false;
    const n = V.length, m = closed ? n : n - 1;
    for (let i = 0; i < m; i++) {
      const a = V[i], b = V[(i + 1) % n];
      if (dist(a[0], a[1], b[0], b[1]) < 0.09 * D) {
        if (!closed && i === 0) V.splice(1, 1);
        else if (!closed && i + 1 === n - 1) V.splice(i, 1);
        else { V[i] = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2]; V.splice((i + 1) % n, 1); }
        changed = true; break;
      }
    }
  }
  // fast gerade Ecken entfernen
  const minTurn = (28 * Math.PI) / 180;
  for (;;) {
    let mi = -1, mt = Infinity;
    for (let i = 0; i < V.length; i++) { const t = turnAt(V, i, closed); if (t < mt) { mt = t; mi = i; } }
    if (mi < 0 || mt >= minTurn || V.length <= (closed ? 3 : 2)) break;
    V.splice(mi, 1);
  }
  const n = V.length;
  if (closed ? (n < 3 || n > 6) : (n < 3 || n > 6)) return null;
  // Passt das Polygon zum gezeichneten Strich?
  const rs = resample(pts, 80);
  const maxDev = Math.max(0.075 * D, tol * 2);
  for (let i = 0; i < rs.length; i += 2) if (distToPoly(rs[i], rs[i + 1], V, closed) > maxDev) return null;
  if (closed && n === 4) {
    let ok = true;
    for (let i = 0; i < 4; i++) { const t = turnAt(V, i, true); if (Math.abs(t - Math.PI / 2) > (22 * Math.PI) / 180) ok = false; }
    if (ok) {
      const r = squareRect(V);
      return { kind: 'poly', closed: true, rect: r, V: r.corners };
    }
  }
  return { kind: 'poly', closed, V };
}

// Formerkennung: {kind:'line'|'circle'|'arc'|'poly', ...} oder null.
// tol = Seiteneinheiten, die ungefähr 3 Bildschirmpixeln entsprechen.
export function recognize(raw, tol) {
  if (raw.length < 6) return null;
  let pts = trimEnds(raw, tol * 2.5, tol * 1.5);
  pts = simplify(pts, tol * 0.35); // Zittern entfernen
  const n = pts.length / 2;
  if (n < 2) return null;
  let bx0 = Infinity, by0 = Infinity, bx1 = -Infinity, by1 = -Infinity;
  for (let i = 0; i < pts.length; i += 2) {
    bx0 = Math.min(bx0, pts[i]); bx1 = Math.max(bx1, pts[i]);
    by0 = Math.min(by0, pts[i + 1]); by1 = Math.max(by1, pts[i + 1]);
  }
  const D = Math.hypot(bx1 - bx0, by1 - by0);
  const x0 = pts[0], y0 = pts[1], x1 = pts[pts.length - 2], y1 = pts[pts.length - 1];
  const chord = dist(x0, y0, x1, y1);
  const P = pathLength(pts);
  if (P < tol * 4) return null;
  const closed = chord < Math.max(0.2 * D, tol * 3) && P > 2.5 * chord;

  // 1) Gerade Linie
  if (!closed && chord > tol * 3) {
    let maxD = 0;
    for (let i = 0; i < pts.length; i += 2) maxD = Math.max(maxD, distToSeg(pts[i], pts[i + 1], x0, y0, x1, y1));
    const Ps = pathLength(simplify(pts, tol));
    if (maxD < Math.max(0.06 * chord, tol * 1.5) && Ps / chord < 1.3) return { kind: 'line', x0, y0, x1, y1 };
  }

  const rs = resample(pts, 64);
  const c = fitCircle(rs);
  const good = c && c.r > tol && c.r < 1e5;
  const rel = good ? c.rms / c.r : 1;
  const sw = good ? sweepAngle(rs, c.cx, c.cy) : 0;
  const abs = Math.abs(sw);

  // 2) Sauberer Kreis
  if (good && abs > Math.PI * 1.65 && rel < 0.075) return { kind: 'circle', cx: c.cx, cy: c.cy, r: c.r };
  // 3) Geschlossenes Polygon (Rechteck, Dreieck, …)
  if (closed) { const pf = polyFit(pts, true, D, tol); if (pf) return pf; }
  // 4) Grober Kreis
  if (good && abs > Math.PI * 1.65 && rel < 0.14) return { kind: 'circle', cx: c.cx, cy: c.cy, r: c.r };
  // 5) Bogen
  if (good && !closed && rel < 0.09 && abs > Math.PI / 7 && abs <= Math.PI * 1.65) {
    return { kind: 'arc', cx: c.cx, cy: c.cy, r: c.r, a0: Math.atan2(y0 - c.cy, x0 - c.cx), da: sw };
  }
  // 6) Offener Linienzug (z. B. L-Form)
  if (!closed) { const pf = polyFit(pts, false, D, tol); if (pf) return pf; }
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

// Begrenzungsrahmen eines flachen Punkt-Arrays ohne Spread (sicher für sehr viele Punkte)
export function boundsOf(pts) {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (let i = 0; i < pts.length; i += 2) {
    const x = pts[i], y = pts[i + 1];
    if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y;
  }
  return [x0, y0, x1, y1];
}
