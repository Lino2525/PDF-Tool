// Filtert den Inhalt einer PDF-Seite auf einen Bereich: Nur Pfade, Texte usw., die den
// Bereich berühren, bleiben übrig. Grafikzustand (q/Q, cm, Farben, …) bleibt vollständig erhalten.
// Damit muss ein eingefügter Ausschnitt nicht mehr die ganze Seite mitzeichnen.
// Alles bleibt Vektor – es wird nur weggelassen, was außerhalb liegt.

const WS = new Set([0x00, 0x09, 0x0a, 0x0c, 0x0d, 0x20]);
const DELIM = new Set([0x28, 0x29, 0x3c, 0x3e, 0x5b, 0x5d, 0x7b, 0x7d, 0x2f, 0x25]);

// Zerlegt einen Inhaltsstrom in Operatoren: {op, args:[...], s:start, e:ende}
export function tokenizeOps(str) {
  const ops = [];
  let i = 0, n = str.length, args = [], start = -1;
  const isWs = (c) => WS.has(c);
  while (i < n) {
    const c = str.charCodeAt(i);
    if (isWs(c)) { i++; continue; }
    if (c === 0x25) { while (i < n && str.charCodeAt(i) !== 0x0a && str.charCodeAt(i) !== 0x0d) i++; continue; } // Kommentar
    if (start < 0) start = i;
    if (c === 0x28) { // (String)
      let depth = 0, j = i;
      for (; j < n; j++) {
        const ch = str.charCodeAt(j);
        if (ch === 0x5c) { j++; continue; }
        if (ch === 0x28) depth++;
        else if (ch === 0x29) { depth--; if (depth === 0) break; }
      }
      args.push({ str: j - i - 1 }); i = j + 1; continue;
    }
    if (c === 0x3c && str.charCodeAt(i + 1) === 0x3c) { // << Dict >>
      let depth = 0, j = i;
      for (; j < n - 1; j++) {
        if (str.charCodeAt(j) === 0x3c && str.charCodeAt(j + 1) === 0x3c) { depth++; j++; }
        else if (str.charCodeAt(j) === 0x3e && str.charCodeAt(j + 1) === 0x3e) { depth--; j++; if (depth === 0) break; }
        else if (str.charCodeAt(j) === 0x28) { let d = 0; for (; j < n; j++) { const ch = str.charCodeAt(j); if (ch === 0x5c) { j++; continue; } if (ch === 0x28) d++; else if (ch === 0x29) { d--; if (d === 0) break; } } }
      }
      args.push({ dict: true }); i = j + 1; continue;
    }
    if (c === 0x3c) { const j = str.indexOf('>', i); args.push({ str: Math.max(0, (j - i - 1) / 2) }); i = j + 1; continue; } // <hex>
    if (c === 0x5b) { // [Array] – für TJ: Zeichenanzahl schätzen
      let j = i + 1, chars = 0, depth = 1;
      while (j < n && depth > 0) {
        const ch = str.charCodeAt(j);
        if (ch === 0x28) { let d = 0, k = j; for (; k < n; k++) { const x = str.charCodeAt(k); if (x === 0x5c) { k++; continue; } if (x === 0x28) d++; else if (x === 0x29) { d--; if (d === 0) break; } } chars += k - j - 1; j = k + 1; continue; }
        if (ch === 0x3c) { const k = str.indexOf('>', j); chars += (k - j - 1) / 2; j = k + 1; continue; }
        if (ch === 0x5b) depth++; else if (ch === 0x5d) depth--;
        j++;
      }
      args.push({ str: chars }); i = j; continue;
    }
    if (c === 0x2f) { let j = i + 1; while (j < n && !isWs(str.charCodeAt(j)) && !DELIM.has(str.charCodeAt(j))) j++; args.push({ name: true }); i = j; continue; }
    // Zahl oder Operator
    let j = i;
    while (j < n && !isWs(str.charCodeAt(j)) && !DELIM.has(str.charCodeAt(j))) j++;
    if (j === i) { i++; continue; }
    const tok = str.slice(i, j);
    const num = Number(tok);
    if (tok !== '' && !Number.isNaN(num) && /^[+\-.\d]/.test(tok)) { args.push(num); i = j; continue; }
    if (tok === 'true' || tok === 'false' || tok === 'null') { args.push({ kw: true }); i = j; continue; }
    // Operator
    if (tok === 'BI') { // Inline-Bild: bis "EI" überspringen
      let k = str.indexOf('ID', j);
      k = k < 0 ? n : k + 2;
      let m = k;
      for (;;) {
        m = str.indexOf('EI', m);
        if (m < 0) { m = n; break; }
        const before = str.charCodeAt(m - 1), after = m + 2 < n ? str.charCodeAt(m + 2) : 0x20;
        if (isWs(before) && (isWs(after) || DELIM.has(after))) break;
        m += 2;
      }
      ops.push({ op: 'BI', args: [], s: start, e: Math.min(n, m + 2) });
      i = Math.min(n, m + 2); args = []; start = -1; continue;
    }
    ops.push({ op: tok, args, s: start, e: j });
    args = []; start = -1; i = j;
  }
  return ops;
}

const mul = (m, n) => [
  m[0] * n[0] + m[2] * n[1], m[1] * n[0] + m[3] * n[1],
  m[0] * n[2] + m[2] * n[3], m[1] * n[2] + m[3] * n[3],
  m[0] * n[4] + m[2] * n[5] + m[4], m[1] * n[4] + m[3] * n[5] + m[5],
];
const ap = (m, x, y) => [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]];
const PATH = new Set(['m', 'l', 'c', 'v', 'y', 're', 'h']);
const PAINT = new Set(['S', 's', 'f', 'F', 'f*', 'B', 'B*', 'b', 'b*', 'n']);

// Farbe eines Farb-Operators als [r,g,b] (0..255) oder null (unbekannt, z. B. Muster)
function colorOf(op, a) {
  const nums = a.filter((x) => typeof x === 'number');
  if (a.some((x) => x && x.name)) return null; // Muster/benannte Farben
  const to = (v) => Math.round(Math.max(0, Math.min(1, v)) * 255);
  if (op === 'g' || op === 'G') return [to(nums[0]), to(nums[0]), to(nums[0])];
  if (op === 'rg' || op === 'RG') return [to(nums[0]), to(nums[1]), to(nums[2])];
  if (op === 'k' || op === 'K') { const [c, m, y, k] = nums; return [to((1 - c) * (1 - k)), to((1 - m) * (1 - k)), to((1 - y) * (1 - k))]; }
  // sc/scn: nach Anzahl der Werte raten
  if (nums.length === 1) return [to(nums[0]), to(nums[0]), to(nums[0])];
  if (nums.length === 3) return [to(nums[0]), to(nums[1]), to(nums[2])];
  if (nums.length === 4) { const [c, m, y, k] = nums; return [to((1 - c) * (1 - k)), to((1 - m) * (1 - k)), to((1 - y) * (1 - k))]; }
  return null;
}
const FILL_C = new Set(['g', 'rg', 'k', 'sc', 'scn']);
const STROKE_C = new Set(['G', 'RG', 'K', 'SC', 'SCN']);

// rect = [x0,y0,x1,y1] im Benutzerraum der Seite. Gibt gefilterten Inhalt als String zurück.
// excl = Liste von [r,g,b] (0..255): Pfade/Texte in diesen Farben weglassen (Magnet). tol = Farbtoleranz.
export function filterOps(str, ops, rect, excl, tol = 48) {
  const out = [];
  let ctm = [1, 0, 0, 1, 0, 0], lw = 1;
  let fillC = [0, 0, 0], strokeC = [0, 0, 0];
  const isEx = (c) => !!(excl && excl.length && c && excl.some((e) => Math.hypot(e[0] - c[0], e[1] - c[1], e[2] - c[2]) <= tol));
  const stack = [];
  let path = [], bb = null, isClip = false;
  let inText = false, tbuf = [], tkeep = false, tm = null, tlm = null, fs = 12, tl = 0, tz = 1;
  const grow = (x, y) => {
    const [X, Y] = ap(ctm, x, y);
    if (!bb) bb = [X, Y, X, Y];
    else { if (X < bb[0]) bb[0] = X; if (Y < bb[1]) bb[1] = Y; if (X > bb[2]) bb[2] = X; if (Y > bb[3]) bb[3] = Y; }
  };
  const hits = (b, pad) => b && b[2] + pad >= rect[0] && b[0] - pad <= rect[2] && b[3] + pad >= rect[1] && b[1] - pad <= rect[3];
  const raw = (o) => str.slice(o.s, o.e);
  const scaleOf = (m) => Math.sqrt(Math.abs(m[0] * m[3] - m[1] * m[2])) || 1;

  for (const o of ops) {
    const a = o.args, op = o.op;
    if (FILL_C.has(op)) fillC = colorOf(op, a);
    else if (STROKE_C.has(op)) strokeC = colorOf(op, a);
    else if (op === 'cs') fillC = [0, 0, 0];
    else if (op === 'CS') strokeC = [0, 0, 0];
    if (inText) {
      if ((op === 'Tj' || op === 'TJ' || op === "'" || op === '"') && isEx(fillC)) {
        // Text in Magnet-Farbe weglassen, Position trotzdem weiterführen
        if (op === "'" || op === '"') { tlm = mul(tlm, [1, 0, 0, 1, 0, -tl]); tm = tlm.slice(); }
        continue;
      }
      tbuf.push(raw(o));
      if (op === 'ET') { if (tkeep) out.push(...tbuf); inText = false; tbuf = []; continue; }
      if (op === 'Tf' && typeof a[1] === 'number') fs = a[1];
      else if (op === 'TL' && typeof a[0] === 'number') tl = a[0];
      else if (op === 'Tz' && typeof a[0] === 'number') tz = a[0] / 100;
      else if (op === 'Tm' && a.length >= 6) { tm = a.slice(0, 6); tlm = tm.slice(); }
      else if ((op === 'Td' || op === 'TD') && a.length >= 2) { if (op === 'TD') tl = -a[1]; tlm = mul(tlm, [1, 0, 0, 1, a[0], a[1]]); tm = tlm.slice(); }
      else if (op === 'T*' || op === "'" || op === '"') { tlm = mul(tlm, [1, 0, 0, 1, 0, -tl]); tm = tlm.slice(); }
      else if (op === 'cm' && a.length >= 6) ctm = mul(ctm, a);
      if (op === 'Tj' || op === 'TJ' || op === "'" || op === '"') {
        const chars = a.reduce((s, x) => s + (x && x.str ? x.str : 0), 0);
        const w = Math.max(1, chars) * fs * 0.62 * tz;
        const M = mul(ctm, tm);
        const pts = [ap(M, 0, -fs * 0.3), ap(M, w, -fs * 0.3), ap(M, w, fs * 1.1), ap(M, 0, fs * 1.1)];
        const xs = pts.map((p) => p[0]), ys = pts.map((p) => p[1]);
        if (hits([Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)], 2)) tkeep = true;
        tm = mul(tm, [1, 0, 0, 1, w, 0]);
      }
      continue;
    }
    if (PATH.has(op)) {
      path.push(raw(o));
      if (op === 're' && a.length >= 4) { grow(a[0], a[1]); grow(a[0] + a[2], a[1] + a[3]); grow(a[0] + a[2], a[1]); grow(a[0], a[1] + a[3]); }
      else if (op !== 'h') for (let k = 0; k + 1 < a.length; k += 2) if (typeof a[k] === 'number') grow(a[k], a[k + 1]);
      continue;
    }
    if (op === 'W' || op === 'W*') { path.push(raw(o)); isClip = true; continue; }
    if (PAINT.has(op)) {
      const pad = (lw * scaleOf(ctm)) / 2 + 1;
      let paint = raw(o);
      if (!isClip && op !== 'n' && excl && excl.length) {
        const strokes = op === 'S' || op === 's' || op.startsWith('B') || op.startsWith('b');
        const fills = op !== 'S' && op !== 's';
        const sx = strokes && isEx(strokeC), fx = fills && isEx(fillC);
        if ((strokes ? sx : true) && (fills ? fx : true)) paint = null; // alles in Magnet-Farbe
        else if (sx && fills) paint = op === 'B*' || op === 'b*' ? (op === 'b*' ? 'h f*' : 'f*') : (op === 'b' ? 'h f' : 'f');
        else if (fx && strokes) paint = op === 'b' || op === 'b*' ? 's' : 'S';
      }
      if (paint && (isClip || (op !== 'n' && hits(bb, pad)))) out.push(...path, paint);
      else if (isClip) out.push(...path, raw(o));
      path = []; bb = null; isClip = false;
      continue;
    }
    if (op === 'BT') { inText = true; tbuf = [raw(o)]; tkeep = false; tm = [1, 0, 0, 1, 0, 0]; tlm = tm.slice(); continue; }
    if (op === 'q') { stack.push([ctm, lw, fillC, strokeC]); out.push(raw(o)); continue; }
    if (op === 'Q') { const s = stack.pop(); if (s) [ctm, lw, fillC, strokeC] = s; out.push(raw(o)); continue; }
    if (op === 'cm' && a.length >= 6) { ctm = mul(ctm, a); out.push(raw(o)); continue; }
    if (op === 'w' && typeof a[0] === 'number') lw = a[0];
    out.push(raw(o)); // Zustand, Farben, Bilder, Schattierungen, Formulare … immer behalten
  }
  return out.join('\n');
}
