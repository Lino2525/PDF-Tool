// Export: Zeichnungen werden als echte Vektorpfade in die Original-PDF geschrieben.
// Die Originalinhalte bleiben unverändert (keine Rasterung). Kopierte PDF-Bereiche
// werden als Form-XObject (ebenfalls Vektor) eingebettet.
import {
  PDFDocument, pushGraphicsState, popGraphicsState, concatTransformationMatrix, drawObject,
  setLineWidth, setLineCap, setLineJoin, setDashPattern, setStrokingRgbColor, moveTo, lineTo,
  appendBezierCurve, closePath, stroke, setGraphicsState, LineCapStyle, LineJoinStyle,
  fillAndStroke, fill, clip, endPath, setFillingRgbColor, beginText, endText, setFontAndSize, setTextMatrix, showText, StandardFonts,
} from '../vendor/pdf-lib/pdf-lib.esm.min.js';
import { inv, mul, apply, translate } from './geom.js';
import { itemCommands, dashFor, MARKER_ALPHA, canFill, textLines, TEXT_ASCENT, TEXT_LH, measureGeom, clipToDest } from './items.js';

export const ATTACH_ORIGINAL = 'pdftool-original.pdf';
export const ATTACH_DATA = 'pdftool-data.json';

function hexToRgb(hex) {
  const v = parseInt(hex.slice(1), 16);
  return [((v >> 16) & 255) / 255, ((v >> 8) & 255) / 255, (v & 255) / 255];
}

const r4 = (v) => Math.round(v * 10000) / 10000;

export async function exportPdf({ bytes, pages, ann, editableJson, getImage }) {
  const out = await PDFDocument.load(bytes, { updateMetadata: false, ignoreEncryption: true });
  if (out.isEncrypted) throw new Error('Diese PDF ist verschlüsselt und kann nicht verändert werden.');
  const needsClips = ann.some((list) => list && list.some((it) => it.t === 'k'));
  const src = needsClips ? await PDFDocument.load(bytes, { updateMetadata: false, ignoreEncryption: true }) : null;
  const opages = out.getPages();
  const hasText = ann.some((list) => list && list.some((it) => it.t === 'x' || it.t === 'm'));
  const imgCache = new Map();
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
    const ops = [pushGraphicsState(), concatTransformationMatrix(...inv(pages[i].vt).map(r4))];

    for (const it of items) {
      if (it.t === 'k') {
        const sp = pages[it.src];
        // Quellrechteck in PDF-Benutzerkoordinaten der Quellseite
        const iv = inv(sp.vt);
        const c = [apply(iv, it.sx, it.sy), apply(iv, it.sx + it.sw, it.sy + it.sh)];
        const bb = {
          left: Math.min(c[0][0], c[1][0]), right: Math.max(c[0][0], c[1][0]),
          bottom: Math.min(c[0][1], c[1][1]), top: Math.max(c[0][1], c[1][1]),
        };
        const emb = await out.embedPage(src.getPage(it.src), bb, [1, 0, 0, 1, 0, 0]);
        const name = page.node.newXObject('PdfToolClip', emb.ref);
        // Quell-Benutzerraum -> Quell-Seitenraum -> Ziel-Seitenraum
        const rc = Math.cos(it.rot || 0), rn = Math.sin(it.rot || 0);
        const M = mul(mul(translate(it.x, it.y), mul([rc, rn, -rn, rc, 0, 0], [it.s, 0, 0, it.s, 0, 0])), mul(translate(-it.sx, -it.sy), sp.vt));
        ops.push(pushGraphicsState());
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
      for (const c of itemCommands(it)) {
        if (c[0] === 'M') ops.push(moveTo(r4(c[1]), r4(c[2])));
        else if (c[0] === 'L') ops.push(lineTo(r4(c[1]), r4(c[2])));
        else if (c[0] === 'C') ops.push(appendBezierCurve(...c.slice(1).map(r4)));
        else if (c[0] === 'Z') ops.push(closePath());
      }
      ops.push(filled ? fillAndStroke() : stroke(), popGraphicsState());
    }
    ops.push(popGraphicsState());
    // In Paketen übergeben: Safari begrenzt die Anzahl der Argumente pro Funktionsaufruf
    for (let k = 0; k < ops.length; k += 2000) page.pushOperators(...ops.slice(k, k + 2000));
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
