// Export: Zeichnungen werden als echte Vektorpfade in die Original-PDF geschrieben.
// Die Originalinhalte bleiben unverändert (keine Rasterung). Kopierte PDF-Bereiche
// werden als Form-XObject (ebenfalls Vektor) eingebettet.
import {
  PDFDocument, pushGraphicsState, popGraphicsState, concatTransformationMatrix, drawObject,
  setLineWidth, setLineCap, setLineJoin, setDashPattern, setStrokingRgbColor, moveTo, lineTo,
  appendBezierCurve, closePath, stroke, setGraphicsState, LineCapStyle, LineJoinStyle,
} from '../vendor/pdf-lib/pdf-lib.esm.min.js';
import { inv, mul, apply, translate } from './geom.js';
import { itemCommands, dashFor, MARKER_ALPHA } from './items.js';

export const ATTACH_ORIGINAL = 'pdftool-original.pdf';
export const ATTACH_DATA = 'pdftool-data.json';

function hexToRgb(hex) {
  const v = parseInt(hex.slice(1), 16);
  return [((v >> 16) & 255) / 255, ((v >> 8) & 255) / 255, (v & 255) / 255];
}

const r4 = (v) => Math.round(v * 10000) / 10000;

export async function exportPdf({ bytes, pages, ann, editableJson }) {
  const out = await PDFDocument.load(bytes, { updateMetadata: false, ignoreEncryption: true });
  if (out.isEncrypted) throw new Error('Diese PDF ist verschlüsselt und kann nicht verändert werden.');
  const needsClips = ann.some((list) => list && list.some((it) => it.t === 'k'));
  const src = needsClips ? await PDFDocument.load(bytes, { updateMetadata: false, ignoreEncryption: true }) : null;
  const opages = out.getPages();

  for (let i = 0; i < opages.length; i++) {
    const items = ann[i];
    if (!items || !items.length) continue;
    const page = opages[i];

    // Bestehenden Inhalt in q/Q kapseln, damit dessen Grafikzustand unsere Pfade nicht verschiebt
    page.node.normalize();
    const start = out.context.register(page.createContentStream(pushGraphicsState()));
    const end = out.context.register(page.createContentStream(popGraphicsState()));
    page.node.wrapContentStreams(start, end);

    let gsName = null;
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
        const M = mul(mul(translate(it.x, it.y), [it.s, 0, 0, it.s, 0, 0]), mul(translate(-it.sx, -it.sy), sp.vt));
        ops.push(pushGraphicsState(), concatTransformationMatrix(...M.map(r4)), drawObject(name), popGraphicsState());
        continue;
      }
      ops.push(pushGraphicsState());
      if (it.k === 'marker') {
        if (!gsName) {
          gsName = page.node.newExtGState('PdfToolGS', out.context.obj({ Type: 'ExtGState', CA: MARKER_ALPHA, ca: MARKER_ALPHA }));
        }
        ops.push(setGraphicsState(gsName));
      }
      ops.push(
        setStrokingRgbColor(...hexToRgb(it.c)),
        setLineWidth(r4(it.w)),
        setLineCap(LineCapStyle.Round),
        setLineJoin(LineJoinStyle.Round),
      );
      const dash = dashFor(it.k, it.w);
      if (dash) ops.push(setDashPattern(dash.map(r4), 0));
      for (const c of itemCommands(it)) {
        if (c[0] === 'M') ops.push(moveTo(r4(c[1]), r4(c[2])));
        else if (c[0] === 'L') ops.push(lineTo(r4(c[1]), r4(c[2])));
        else if (c[0] === 'C') ops.push(appendBezierCurve(...c.slice(1).map(r4)));
        else if (c[0] === 'Z') ops.push(closePath());
      }
      ops.push(stroke(), popGraphicsState());
    }
    ops.push(popGraphicsState());
    page.pushOperators(...ops);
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
