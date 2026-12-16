// PDF laden und rendern (pdf.js, komplett lokal)
import * as pdfjsLib from '../vendor/pdfjs/pdf.min.mjs';

pdfjsLib.GlobalWorkerOptions.workerSrc = new URL('../vendor/pdfjs/pdf.worker.min.mjs', import.meta.url).href;

const BASE = new URL('../vendor/pdfjs/', import.meta.url).href;

export async function openPdf(bytes, askPassword) {
  const task = pdfjsLib.getDocument({
    data: bytes.slice(), // Kopie, weil pdf.js den Puffer an den Worker übergibt
    cMapUrl: BASE + 'cmaps/',
    cMapPacked: true,
    standardFontDataUrl: BASE + 'standard_fonts/',
    isEvalSupported: false,
    enableXfa: false,
    disableAutoFetch: true,
  });
  task.onPassword = (update, reason) => {
    const pw = askPassword(reason === pdfjsLib.PasswordResponses.INCORRECT_PASSWORD);
    Promise.resolve(pw).then((p) => (p == null ? task.destroy() : update(p)));
  };
  const pdf = await task.promise;
  const pages = [];
  for (let i = 1; i <= pdf.numPages; i++) {
    const proxy = await pdf.getPage(i);
    const vp = proxy.getViewport({ scale: 1 });
    pages.push({ proxy, w: vp.width, h: vp.height, vt: vp.transform.slice(), rotate: vp.rotation });
  }
  return { pdf, pages };
}

export async function getAttachments(pdf) {
  try { return (await pdf.getAttachments()) || {}; } catch { return {}; }
}

export function releaseCanvas(c) {
  if (!c) return;
  c.width = 0; c.height = 0; // gibt Speicher auf iOS sofort frei
}

// Rendert Seite (oder Ausschnitt) in einen neuen Canvas.
// rect = [sx,sy,sw,sh] in Seitenkoordinaten, scale = Pixel pro pt
export function renderToCanvas(page, scale, rect, transparent) {
  const [sx, sy, sw, sh] = rect || [0, 0, page.w, page.h];
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(sw * scale));
  canvas.height = Math.max(1, Math.round(sh * scale));
  const ctx = canvas.getContext('2d', { alpha: !!transparent });
  const viewport = page.proxy.getViewport({ scale: 1 });
  const task = page.proxy.render({
    canvasContext: ctx,
    viewport,
    transform: [scale, 0, 0, scale, -sx * scale, -sy * scale],
    background: transparent ? 'rgba(0,0,0,0)' : 'rgb(255,255,255)',
    annotationMode: pdfjsLib.AnnotationMode.ENABLE,
  });
  return { canvas, task, promise: task.promise.then(() => canvas) };
}

// Rendert eine Seite direkt in einen bestehenden Kontext mit beliebiger Transformation (Zoom + Drehung).
export function renderInto(ctx, page, transform) {
  const viewport = page.proxy.getViewport({ scale: 1 });
  return page.proxy.render({
    canvasContext: ctx,
    viewport,
    transform,
    background: 'rgba(0,0,0,0)',
    annotationMode: pdfjsLib.AnnotationMode.ENABLE,
  });
}

export { pdfjsLib };
