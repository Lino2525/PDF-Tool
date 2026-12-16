// Export: Zeichnungen werden als echte Vektorpfade in die Original-PDF geschrieben.
// Die Originalinhalte bleiben unverändert (keine Rasterung). Kopierte PDF-Bereiche
// werden als Form-XObject (ebenfalls Vektor) eingebettet.
import {
  PDFDocument, pushGraphicsState, popGraphicsState, concatTransformationMatrix, drawObject,
  setLineWidth, setLineCap, setLineJoin, setDashPattern, setStrokingRgbColor, moveTo, lineTo,
  appendBezierCurve, closePath, stroke, setGraphicsState, LineCapStyle, LineJoinStyle,
  fillAndStroke, fill, clip, clipEvenOdd, endPath, setFillingRgbColor,
  decodePDFRawStream, PDFRawStream, PDFArray, PDFStream, beginText, endText, setFontAndSize, setTextMatrix, showText, StandardFonts,
} from '../vendor/pdf-lib/pdf-lib.esm.min.js';
import { inv, mul, apply, translate, simplify } from './geom.js';
import { tokenizeOps, filterOps } from './contentfilter.js';
import { itemCommands, dashFor, MARKER_ALPHA, canFill, textLines, TEXT_ASCENT, TEXT_LH, measureGeom, clipToDest, hexRgb } from './items.js';

export const ATTACH_ORIGINAL = 'pdftool-original.pdf';
export const ATTACH_DATA = 'pdftool-data.json';

function hexToRgb(hex) {
  const v = parseInt(hex.slice(1), 16);
  return [((v >> 16) & 255) / 255, ((v >> 8) & 255) / 255, (v & 255) / 255];
}

const r4 = (v) => Math.round(v * 10000) / 10000;
const r2 = (v) => Math.round(v * 100) / 100; // 0,01 pt = 0,0035 mm – für Pfadkoordinaten völlig ausreichend

// Wie itemCommands, aber Kurvenstücke, die praktisch gerade sind (Abweichung < 0,03 pt),
// werden als Linie geschrieben – gleiche Optik, deutlich weniger Daten und schnellere Anzeige.
function compactCommands(it) {
  const cmds = itemCommands(it);
  if (!(it.t === 's' && !it.p && !it.z)) return cmds;
  const out = [];
  let cx = 0, cy = 0;
  for (const c of cmds) {
    if (c[0] === 'C') {
      // aus quadratisch erzeugter Kurve den Kontrollpunkt zurückrechnen: Q = A + 1.5*(C1 - A)
      const qx = cx + 1.5 * (c[1] - cx), qy = cy + 1.5 * (c[2] - cy);
      const dev = Math.hypot(qx - (cx + c[5]) / 2, qy - (cy + c[6]) / 2) / 2;
      out.push(dev < 0.03 ? ['L', c[5], c[6]] : c);
      cx = c[5]; cy = c[6];
    } else { out.push(c); if (c[0] !== 'Z') { cx = c[1]; cy = c[2]; } }
  }
  return out;
}

export async function exportPdf({ bytes, pages, ann, editableJson, getImage, pageList }) {
  const out = await PDFDocument.load(bytes, { updateMetadata: false, ignoreEncryption: true });
  if (out.isEncrypted) throw new Error('Diese PDF ist verschlüsselt und kann nicht verändert werden.');
  const needsClips = ann.some((list) => list && list.some((it) => it.t === 'k'));
  const src = needsClips ? await PDFDocument.load(bytes, { updateMetadata: false, ignoreEncryption: true }) : null;
  const opages = out.getPages();
  const hasText = ann.some((list) => list && list.some((it) => it.t === 'x' || it.t === 'm'));
  const imgCache = new Map();
  const pageEmbeds = new Map(); // Fallback: Quellseite -> eingebettete ganze Seite
  // Für Ausschnitte: Inhalt + Ressourcen der Quellseiten (vor allen Änderungen gesichert)
  const srcInfo = new Map();
  const getSrcInfo = (i) => {
    if (srcInfo.has(i)) return srcInfo.get(i);
    let info = null;
    try {
      const sp = src.getPage(i);
      const c = sp.node.Contents();
      const streams = [];
      if (c instanceof PDFArray) for (let k = 0; k < c.size(); k++) streams.push(src.context.lookup(c.get(k)));
      else if (c) streams.push(c);
      let text = '';
      for (const st of streams) {
        const bytes = st instanceof PDFRawStream ? decodePDFRawStream(st).decode() : st.getContents();
        for (let k = 0; k < bytes.length; k += 8192) text += String.fromCharCode.apply(null, bytes.subarray(k, k + 8192));
        text += '\n';
      }
      const res = out.getPage(i).node.Resources();
      info = { text, ops: tokenizeOps(text), res: res ? res.clone(out.context) : out.context.obj({}) };
    } catch (err) { console.warn('Ausschnitt-Filter nicht möglich, nutze ganze Seite', err); info = null; }
    srcInfo.set(i, info);
    return info;
  };
  const formCache = new Map();
  const clipForm = (it) => {
    const info = getSrcInfo(it.src);
    if (!info) return null;
    // Bereich des Ausschnitts im Benutzerraum der Quellseite (etwas großzügiger)
    const iv = inv(pages[it.src].vt);
    const cs = [[it.sx, it.sy], [it.sx + it.sw, it.sy], [it.sx + it.sw, it.sy + it.sh], [it.sx, it.sy + it.sh]].map(([x, y]) => apply(iv, x, y));
    const xs = cs.map((p) => p[0]), ys = cs.map((p) => p[1]);
    const R = [Math.min(...xs) - 1, Math.min(...ys) - 1, Math.max(...xs) + 1, Math.max(...ys) + 1].map(r4);
    const excl = (it.excl || []).map(hexRgb);
    const key = `${it.src}|${R.join(',')}|${(it.excl || []).join(',')}|${it.tol || 48}`;
    if (formCache.has(key)) return formCache.get(key);
    const body = filterOps(info.text, info.ops, R, excl, it.tol || 48);
    const bytes = new Uint8Array(body.length);
    for (let k = 0; k < body.length; k++) bytes[k] = body.charCodeAt(k) & 255;
    const stream = out.context.flateStream(bytes, { Type: 'XObject', Subtype: 'Form', BBox: R, Resources: info.res });
    const ref = out.context.register(stream);
    formCache.set(key, ref);
    return ref;
  };
  const font = hasText ? await out.embedFont(StandardFonts.Helvetica) : null;
  const encCache = new Map();
  const encodable = (ch) => {
    if (!encCache.has(ch)) { try { font.encodeText(ch); encCache.set(ch, true); } catch { encCache.set(ch, false); } }
    return encCache.get(ch);
  };
  const safe = (str) => [...str].map((ch) => (encodable(ch) ? ch : '?')).join('');

  for (let i = 0; i < opages.length; i++) {
    const items = ann[i];
    if (!items || !items.length) continue;
    const page = opages[i];

    // Bestehenden Inhalt in q/Q kapseln, damit dessen Grafikzustand unsere Pfade nicht verschiebt
    page.node.normalize();
    const start = out.context.register(page.createContentStream(pushGraphicsState()));
    const end = out.context.register(page.createContentStream(popGraphicsState()));
    page.node.wrapContentStreams(start, end);

    const gsCache = new Map();
    const gs = (CA, ca) => {
      const key = `${CA}|${ca}`;
      if (!gsCache.has(key)) gsCache.set(key, page.node.newExtGState('PdfToolGS', out.context.obj({ Type: 'ExtGState', CA, ca })));
      return gsCache.get(key);
    };
    let fontName = null;
    const clipNames = new Map(); // Quellseite -> XObject-Name auf dieser Seite
    const ops = [pushGraphicsState(), concatTransformationMatrix(...inv(pages[i].vt).map(r4))];

    // Abdeckflächen liegen immer direkt über dem Original-Plan, unter allen eigenen Zeichnungen
    const ordered = [...items.filter((it) => it.k === 'cover'), ...items.filter((it) => it.k !== 'cover')];
    for (const it of ordered) {
      if (it.t === 'k') {
        const sp = pages[it.src];
        // Nur der Inhalt im Ausschnitt wird übernommen (schnelle Anzeige, kleine Datei).
        // Fallback: ganze Quellseite einmal einbetten und wiederverwenden.
        // Ausschnitte mit Magnet-Farben brauchen den Filter zwingend (sonst würde die Farbe wieder auftauchen)
        const formRef = clipForm(it);
        if (!formRef && it.excl && it.excl.length) continue;
        let name;
        if (formRef) {
          name = clipNames.get(formRef);
          if (!name) { name = page.node.newXObject('PdfToolClip', formRef); clipNames.set(formRef, name); }
        } else {
          let emb = pageEmbeds.get(it.src);
          if (!emb) { emb = await out.embedPage(src.getPage(it.src), undefined, [1, 0, 0, 1, 0, 0]); pageEmbeds.set(it.src, emb); }
          name = clipNames.get(emb);
          if (!name) { name = page.node.newXObject('PdfToolSrc', emb.ref); clipNames.set(emb, name); }
        }
        // Quell-Benutzerraum -> Quell-Seitenraum -> Ziel-Seitenraum
        const rc = Math.cos(it.rot || 0), rn = Math.sin(it.rot || 0);
        const M = mul(mul(translate(it.x, it.y), mul([rc, rn, -rn, rc, 0, 0], [it.s, 0, 0, it.s, 0, 0])), mul(translate(-it.sx, -it.sy), sp.vt));
        ops.push(pushGraphicsState());
        // Rechteck des Ausschnitts
        const corners = [[it.sx, it.sy], [it.sx + it.sw, it.sy], [it.sx + it.sw, it.sy + it.sh], [it.sx, it.sy + it.sh]].map(([x, y]) => clipToDest(it, x, y).map(r4));
        corners.forEach(([X, Y], k) => ops.push(k ? lineTo(X, Y) : moveTo(X, Y)));
        ops.push(closePath(), clip(), endPath());
        // Abgedeckte Stellen als echte Löcher (gerade/ungerade-Regel: Rechteck + Loch)
        for (const hole of it.holes || []) {
          const hp = [];
          for (let k = 0; k < hole.length; k += 2) hp.push(clipToDest(it, hole[k], hole[k + 1]).map(r4));
          // äußerer Rahmen deutlich größer als Ausschnitt und Loch (verhindert Haarlinien an gemeinsamen Kanten)
          const all = [...corners, ...hp];
          const X0 = Math.min(...all.map((q) => q[0])) - 20, Y0 = Math.min(...all.map((q) => q[1])) - 20;
          const X1 = Math.max(...all.map((q) => q[0])) + 20, Y1 = Math.max(...all.map((q) => q[1])) + 20;
          ops.push(moveTo(X0, Y0), lineTo(X1, Y0), lineTo(X1, Y1), lineTo(X0, Y1), closePath());
          hp.forEach(([X, Y], k) => ops.push(k ? lineTo(X, Y) : moveTo(X, Y)));
          ops.push(closePath(), clipEvenOdd(), endPath());
        }
        // Magnet: nur innerhalb der überstrichenen Fläche (alle Pinsel-Stücke in einem Pfad = Vereinigung)
        for (const group of it.unions || []) {
          for (const poly of group) {
            for (let k = 0; k < poly.length; k += 2) {
              const [X, Y] = clipToDest(it, poly[k], poly[k + 1]).map(r4);
              ops.push(k ? lineTo(X, Y) : moveTo(X, Y));
            }
            ops.push(closePath());
          }
          ops.push(clip(), endPath());
        }
        for (const poly of it.polys || []) {
          // Freihand-Fläche als Beschneidungspfad (in Ziel-Seitenkoordinaten)
          for (let k = 0; k < poly.length; k += 2) {
            const [X, Y] = clipToDest(it, poly[k], poly[k + 1]).map(r4);
            ops.push(k ? lineTo(X, Y) : moveTo(X, Y));
          }
          ops.push(closePath(), clip(), endPath());
        }
        ops.push(concatTransformationMatrix(...M.map(r4)), drawObject(name), popGraphicsState());
        continue;
      }
      if (it.t === 'i') {
        let emb = imgCache.get(it.sid);
        if (emb === undefined) {
          const src = getImage && getImage(it.sid);
          emb = null;
          if (src) {
            try { emb = src.type === 'image/jpeg' ? await out.embedJpg(src.bytes) : await out.embedPng(src.bytes); } catch (e) { console.warn(e); }
          }
          imgCache.set(it.sid, emb);
        }
        if (!emb) continue;
        const name = page.node.newXObject('PdfToolImg', emb.ref);
        const ic = Math.cos(it.rot || 0), isn = Math.sin(it.rot || 0);
        const IM = mul([ic, isn, -isn, ic, it.x + it.w / 2, it.y + it.h / 2], [it.w, 0, 0, -it.h, -it.w / 2, it.h / 2]);
        ops.push(pushGraphicsState(), concatTransformationMatrix(...IM.map(r4)), drawObject(name), popGraphicsState());
        continue;
      }
      if (it.t === 'm') {
        if (!fontName) fontName = page.node.newFontDictionary('PdfToolF', font.ref);
        const g = measureGeom(it);
        ops.push(pushGraphicsState());
        if (it.bg !== false) {
          ops.push(setGraphicsState(gs(1, 0.85)), setFillingRgbColor(1, 1, 1), moveTo(r4(g.box[0][0]), r4(g.box[0][1])));
          for (let k = 1; k < 4; k++) ops.push(lineTo(r4(g.box[k][0]), r4(g.box[k][1])));
          ops.push(closePath(), fill(), setGraphicsState(gs(1, 1)));
        }
        ops.push(setStrokingRgbColor(...hexToRgb(it.c)), setLineWidth(r4(it.w)), setLineCap(LineCapStyle.Butt));
        for (const [a, b, c, d] of g.segs) ops.push(moveTo(r4(a), r4(b)), lineTo(r4(c), r4(d)));
        ops.push(stroke());
        const c = Math.cos(g.a), sn = Math.sin(g.a);
        ops.push(
          concatTransformationMatrix(r4(c), r4(sn), r4(-sn), r4(c), r4(g.bx), r4(g.by)),
          concatTransformationMatrix(1, 0, 0, -1, 0, 0),
          setFillingRgbColor(...hexToRgb(it.c)), beginText(), setFontAndSize(fontName, r4(it.fs)),
          setTextMatrix(1, 0, 0, 1, r4(-g.tw / 2), 0), showText(font.encodeText(safe(g.str))), endText(), popGraphicsState());
        continue;
      }
      if (it.t === 'x') {
        if (!fontName) fontName = page.node.newFontDictionary('PdfToolF', font.ref);
        const a = ((it.r || 0) * Math.PI) / 180, c = Math.cos(a), sn = Math.sin(a);
        ops.push(pushGraphicsState(),
          concatTransformationMatrix(r4(c), r4(sn), r4(-sn), r4(c), r4(it.x), r4(it.y)),
          concatTransformationMatrix(1, 0, 0, -1, 0, 0),
          setFillingRgbColor(...hexToRgb(it.c)),
          beginText(), setFontAndSize(fontName, r4(it.fs)));
        textLines(it).forEach((line, i) => {
          ops.push(setTextMatrix(1, 0, 0, 1, 0, r4(-(it.fs * TEXT_ASCENT + i * it.fs * TEXT_LH))));
          if (line) ops.push(showText(font.encodeText(safe(line))));
        });
        ops.push(endText(), popGraphicsState());
        continue;
      }
      const cover = it.k === 'cover';
      const filled = it.f && canFill(it);
      const fa = it.fa == null ? 1 : it.fa;
      const CA = it.k === 'marker' ? MARKER_ALPHA : 1;
      ops.push(pushGraphicsState());
      if (CA < 1 || (filled && fa < 1)) ops.push(setGraphicsState(gs(CA, filled ? fa : CA)));
      if (filled) ops.push(setFillingRgbColor(...hexToRgb(it.f)));
      ops.push(
        setStrokingRgbColor(...hexToRgb(it.c)),
        setLineWidth(r4(it.w)),
        setLineCap(LineCapStyle.Round),
        setLineJoin(it.p || it.z ? LineJoinStyle.Miter : LineJoinStyle.Round),
      );
      const dash = dashFor(it.k, it.w);
      if (dash) ops.push(setDashPattern(dash.map(r4), 0));
      // Freihandstriche: unsichtbar feine Zwischenpunkte entfernen (Toleranz 0,04 pt ≈ 0,014 mm)
      const geo = it.t === 's' && !it.p && !it.z && it.pts.length > 8 ? { ...it, pts: simplify(it.pts, 0.04) } : it;
      for (const c of compactCommands(geo)) {
        if (c[0] === 'M') ops.push(moveTo(r2(c[1]), r2(c[2])));
        else if (c[0] === 'L') ops.push(lineTo(r2(c[1]), r2(c[2])));
        else if (c[0] === 'C') ops.push(appendBezierCurve(...c.slice(1).map(r2)));
        else if (c[0] === 'Z') ops.push(closePath());
      }
      const coverFill = cover && it.z;
      ops.push(coverFill ? fill() : cover ? stroke() : filled ? fillAndStroke() : stroke(), popGraphicsState());
    }
    ops.push(popGraphicsState());
    // In Paketen übergeben: Safari begrenzt die Anzahl der Argumente pro Funktionsaufruf
    for (let k = 0; k < ops.length; k += 2000) page.pushOperators(...ops.slice(k, k + 2000));
  }

  // Nur ausgewählte Seiten behalten
  if (pageList && pageList.length) {
    const keep = new Set(pageList);
    for (let i = opages.length - 1; i >= 0; i--) if (!keep.has(i)) out.removePage(i);
  }

  if (editableJson) {
    const now = new Date();
    await out.attach(bytes, ATTACH_ORIGINAL, {
      mimeType: 'application/pdf', description: 'Original ohne Zeichnungen (PDF-Tool)', creationDate: now, modificationDate: now,
    });
    await out.attach(new TextEncoder().encode(editableJson), ATTACH_DATA, {
      mimeType: 'application/json', description: 'Bearbeitbare Zeichnungen (PDF-Tool)', creationDate: now, modificationDate: now,
    });
  }
  return out.save();
}

// Leeres Blatt erzeugen (mm)
export async function blankPdf(wMm, hMm) {
  const doc = await PDFDocument.create();
  doc.addPage([(wMm * 72) / 25.4, (hMm * 72) / 25.4]);
  return doc.save();
}

// Weitere PDF oder ein Bild in das Dokument einfügen (ab Seite insertAt).
// Die Originalinhalte bleiben Vektor; Bilder kommen als eigene A4-Seite.
export async function mergeInto(baseBytes, addBytes, type, insertAt) {
  const base = await PDFDocument.load(baseBytes, { updateMetadata: false, ignoreEncryption: true });
  if (base.isEncrypted) throw new Error('Das aktuelle Dokument ist verschlüsselt.');
  let count = 0;
  if (type === 'application/pdf') {
    const add = await PDFDocument.load(addBytes, { updateMetadata: false, ignoreEncryption: true });
    if (add.isEncrypted) throw new Error('Die hinzugefügte PDF ist verschlüsselt.');
    const pages = await base.copyPages(add, add.getPageIndices());
    pages.forEach((p, k) => base.insertPage(insertAt + k, p));
    count = pages.length;
  } else {
    const img = type === 'image/png' ? await base.embedPng(addBytes) : await base.embedJpg(addBytes);
    const landscape = img.width > img.height;
    const W = ((landscape ? 297 : 210) * 72) / 25.4, H = ((landscape ? 210 : 297) * 72) / 25.4;
    const m = (10 * 72) / 25.4;
    const f = Math.min((W - 2 * m) / img.width, (H - 2 * m) / img.height);
    const w = img.width * f, h = img.height * f;
    const page = base.insertPage(insertAt, [W, H]);
    page.drawImage(img, { x: (W - w) / 2, y: (H - h) / 2, width: w, height: h });
    count = 1;
  }
  return { bytes: await base.save(), count };
}
