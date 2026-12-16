// Oberfläche: anpassbare Werkzeugleiste, Strichstärke, Menüs, Dialoge
import { mm2pt, pt2mm } from './geom.js';
import { lsGet, lsSet } from './store.js';
import { stampList, getStamp, addStampFile, removeStamp } from './stamps.js';

const $ = (id) => document.getElementById(id);

const ICON = {
  open: '<path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/>',
  undo: '<path d="M9 14 4 9l5-5"/><path d="M4 9h11a5 5 0 0 1 0 10h-3"/>',
  redo: '<path d="m15 14 5-5-5-5"/><path d="M20 9H9a5 5 0 0 0 0 10h3"/>',
  pen: '<path d="M4 20l1-4L16.5 4.5a2.1 2.1 0 0 1 3 3L8 19z"/><path d="M14.5 6.5l3 3"/>',
  marker: '<path d="M5 21h5"/><path d="M7 17l-2 2 1.5 1.5L9 18"/><path d="M7 17l2 2 10-10-4-4L5 15z"/>',
  eraser: '<path d="M8 20h12"/><path d="M4.6 15.4 14.5 5.5a1.5 1.5 0 0 1 2.1 0l3.9 3.9a1.5 1.5 0 0 1 0 2.1L12 20H8.2z"/><path d="M9 11l6 6"/>',
  lasso: '<path d="M7 15.5C4.6 14.5 3 12.7 3 10.5 3 7 7 4 12 4s9 3 9 6.5S17 17 12 17c-1 0-2-.1-3-.4" stroke-dasharray="2.6 2.2"/><path d="M8 14.5c-1.6 1-1.8 3 0 4s2 2.5 1 3.5"/>',
  arealasso: '<path d="M6 4.5c4-1.5 9-1 12.5 1.5s2 8-1 11-8.5 3.5-11 1S2 13 3 9s1-3.5 3-4.5z" stroke-dasharray="3 2.4"/><rect x="8.5" y="8.5" width="7" height="7" rx="1"/>',
  area: '<rect x="3.5" y="3.5" width="17" height="17" rx="1.5" stroke-dasharray="3 2.4"/><rect x="8" y="8" width="8" height="8" rx="1"/>',
  ruler: '<path d="M3.5 16.5 16.5 3.5l4 4-13 13z"/><path d="M7.5 12.5l2 2M10 10l1.5 1.5M12.5 7.5l2 2M15 5l1.5 1.5"/>',
  grid: '<rect x="3.5" y="3.5" width="17" height="17" rx="1"/><path d="M3.5 9.2h17M3.5 14.8h17M9.2 3.5v17M14.8 3.5v17"/>',
  export: '<path d="M12 3v12"/><path d="m7 8 5-5 5 5"/><path d="M5 13v6a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-6"/>',
  menu: '<circle cx="5" cy="12" r="1.6" fill="currentColor"/><circle cx="12" cy="12" r="1.6" fill="currentColor"/><circle cx="19" cy="12" r="1.6" fill="currentColor"/>',
  paste: '<rect x="5.5" y="4.5" width="13" height="16.5" rx="2"/><path d="M9 4.5V3h6v1.5"/><path d="M9 11h6M9 15h4"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  cover: '<path d="M19.5 2.5 12.2 11"/><path d="M12.2 11c-1.3-.9-3.3-.5-4.2.9L5.6 15.6c-.6 1 .1 2.3 1.2 2.4l4.6.4c1.1.1 2-.6 2.3-1.6l.8-3.1c.4-1.3-.3-2.7-1.6-3.3z"/><path d="M8 16.5l1.2-2M10.6 17.2l.9-2.2"/><path d="M3 21c3.5-1.8 8.5-1.8 12 0" stroke-dasharray="1.8 1.6"/><path d="M5.5 5.5v3M4 7h3M17 15.5v2.4M15.8 16.7h2.4"/>',
  pipette: '<path d="M14.5 4.5l5 5"/><path d="M17.5 2.5a2.1 2.1 0 0 1 3 3l-2.5 2.5-3-3z"/><path d="M15 7.5 6 16.5 5 20l3.5-1 9-9"/>',
  measure: '<path d="M3 15l12-12 6 6-12 12z"/><path d="M7 11l2 2M10 8l1.5 1.5M13 5l2 2"/><path d="M3 21h4M3 19v4" stroke-width="1.4"/>',
  stamp: '<path d="M9 3h6l-1 7h-4z"/><path d="M4 14a2 2 0 0 1 2-2h12a2 2 0 0 1 2 2v3H4z"/><path d="M5 21h14"/>',
  addpdf: '<path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z"/><path d="M14 3v5h5"/><path d="M12 11v7M8.5 14.5h7"/>',
  text: '<path d="M5 6V4.5h14V6"/><path d="M12 4.5v15"/><path d="M9 19.5h6"/>',
  fill: '<path d="M4 11l7-7 7 7-7 7z"/><path d="M4 11h14"/><path d="M20 15s1.5 2 1.5 3a1.5 1.5 0 0 1-3 0c0-1 1.5-3 1.5-3z"/>',
};
const svg = (name, extra = '') => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" ${extra}>${ICON[name]}</svg>`;

const COLORS = ['#000000', '#5f6368', '#1f5fd6', '#0b8043', '#d32f2f', '#e8710a', '#8e24aa', '#00838f', '#ffd400', '#7cb342', '#f06292', '#ffffff'];
const ISO = [0.13, 0.18, 0.25, 0.35, 0.5, 0.7, 1.0, 1.4, 2.0];
const KIND_LABEL = { solid: 'Linie', dash: 'Strich', dashdot: 'Strichpunkt', marker: 'Marker' };
const TYPE_LABEL = { pen: 'Stift', eraser: 'Radierer', lasso: 'Lasso', area: 'Bereich kopieren', text: 'Text', measure: 'Messen', stamp: 'Stempel', cover: 'Abdecken (Wischen)' };
const TEXT_H = [2.5, 3.5, 5, 7, 10]; // ISO 3098 Schrifthöhen (mm)
const CAP = 0.718; // Versalhöhe Helvetica
const fsFromH = (h) => mm2pt(h) / CAP;
const hFromFs = (fs) => pt2mm(fs * CAP);

const W_MIN = 0.02, W_MAX = 5; // mm
const sliderToMm = (v) => W_MIN * Math.pow(W_MAX / W_MIN, v / 1000);
const mmToSlider = (mm) => Math.round((1000 * Math.log(mm / W_MIN)) / Math.log(W_MAX / W_MIN));
// Bereich je Werkzeug: Stifte fein, Abdeck-Pinsel breit
const rangeOf = (s) => (s && s.type === 'cover' ? [0.5, 40] : [W_MIN, W_MAX]);
const toMm = (v, s) => { const [a, b] = rangeOf(s); return a * Math.pow(b / a, v / 1000); };
const toSl = (mm, s) => { const [a, b] = rangeOf(s); mm = Math.max(a, Math.min(b, mm)); return Math.round((1000 * Math.log(mm / a)) / Math.log(b / a)); };
const fmtMm = (mm) => (mm < 0.1 ? mm.toFixed(3) : mm < 1 ? mm.toFixed(2) : mm.toFixed(1)).replace('.', ',');

let uid = 0;
const newId = () => 's' + Date.now().toString(36) + (uid++);

function defaultSlots() {
  return [
    { id: newId(), type: 'cover', c: '#ffffff', w: mm2pt(5), magnet: false },
    { id: newId(), type: 'pen', k: 'solid', c: '#000000', w: mm2pt(0.35) },
    { id: newId(), type: 'pen', k: 'solid', c: '#1f5fd6', w: mm2pt(0.25) },
    { id: newId(), type: 'pen', k: 'solid', c: '#d32f2f', w: mm2pt(0.5) },
    { id: newId(), type: 'pen', k: 'dashdot', c: '#000000', w: mm2pt(0.25) },
    { id: newId(), type: 'pen', k: 'dash', c: '#5f6368', w: mm2pt(0.25) },
    { id: newId(), type: 'pen', k: 'marker', c: '#ffd400', w: mm2pt(4) },
    { id: newId(), type: 'eraser', mode: 'part', size: 12 },
    { id: newId(), type: 'lasso' },
    { id: newId(), type: 'area' },
    { id: newId(), type: 'area', mode: 'lasso' },
    { id: newId(), type: 'text', c: '#000000', fs: fsFromH(3.5) },
    { id: newId(), type: 'measure', c: '#1f5fd6', w: mm2pt(0.25), fs: fsFromH(2.5) },
    { id: newId(), type: 'stamp', sid: 'entwurf', wmm: 60 },
  ];
}

export function initUI(app) {
  const { S } = app;
  let slots = lsGet('slots', null) || defaultSlots();
  let activeId = lsGet('activeSlot', (slots.find((s) => s.type === 'pen') || slots[0]).id);
  let lastPenId = lsGet('lastPen', slots.find((s) => s.type === 'pen')?.id);
  if (!slots.find((s) => s.id === activeId)) activeId = slots[0].id;
  // Update: Text-Werkzeug für bestehende Leisten ergänzen
  if (!lsGet('mig2', false)) {
    if (!slots.some((s) => s.type === 'text')) slots.push({ id: newId(), type: 'text', c: '#000000', fs: fsFromH(3.5) });
    lsSet('mig2', true);
    lsSet('slots', slots);
  }
  if (!lsGet('mig6', false)) {
    const old = slots.filter((s) => s.type === 'cover');
    slots = slots.filter((s) => s.type !== 'cover');
    const base = old[0] || {};
    slots.unshift({ id: base.id || newId(), type: 'cover', c: base.c || '#ffffff', w: mm2pt(5), magnet: false });
    lsSet('mig6', true); lsSet('mig5', true);
    lsSet('slots', slots);
  }
  if (!lsGet('mig5', false)) {
    if (!slots.some((s) => s.type === 'cover')) {
      const i = slots.findIndex((s) => s.type === 'eraser');
      slots.splice(i >= 0 ? i + 1 : slots.length, 0, { id: newId(), type: 'cover', mode: 'lasso', c: '#ffffff' });
    }
    lsSet('mig5', true);
    lsSet('slots', slots);
  }
  if (!lsGet('mig4', false)) {
    const i = slots.findIndex((s) => s.type === 'area');
    if (!slots.some((s) => s.type === 'area' && s.mode === 'lasso')) slots.splice(i >= 0 ? i + 1 : slots.length, 0, { id: newId(), type: 'area', mode: 'lasso' });
    lsSet('mig4', true);
    lsSet('slots', slots);
  }
  if (!lsGet('mig3', false)) {
    if (!slots.some((s) => s.type === 'measure')) slots.push({ id: newId(), type: 'measure', c: '#1f5fd6', w: mm2pt(0.25), fs: fsFromH(2.5) });
    if (!slots.some((s) => s.type === 'stamp')) slots.push({ id: newId(), type: 'stamp', sid: 'entwurf', wmm: 60 });
    lsSet('mig3', true);
    lsSet('slots', slots);
  }

  const saveSlots = () => { lsSet('slots', slots); lsSet('activeSlot', activeId); lsSet('lastPen', lastPenId); };
  const activeSlot = () => slots.find((s) => s.id === activeId) || slots[0];
  const penSlot = () => {
    const a = activeSlot();
    if (a.type === 'pen' || a.type === 'cover') return a;
    return slots.find((s) => s.id === lastPenId) || slots.find((s) => s.type === 'pen');
  };

  // ------------------------------------------------------------ Leiste aufbauen
  $('bOpen').innerHTML = svg('open');
  $('bUndo').innerHTML = svg('undo');
  $('bRedo').innerHTML = svg('redo');
  $('bGrid').innerHTML = svg('grid');
  $('bAdd').innerHTML = svg('addpdf');
  $('bRuler').innerHTML = svg('ruler');
  $('bPaste').innerHTML = svg('paste');
  $('bExport').innerHTML = svg('export');
  $('bMenu').innerHTML = svg('menu');

  const fileInput = $('fileInput');
  $('bOpen').onclick = () => fileInput.click();
  $('eOpen').onclick = () => fileInput.click();
  $('eBlank').onclick = () => app.newBlank(210, 297);
  $('eBlankQ').onclick = () => app.newBlank(297, 210);
  fileInput.onchange = async () => {
    const f = fileInput.files && fileInput.files[0];
    fileInput.value = '';
    if (!f) return;
    const bytes = new Uint8Array(await f.arrayBuffer());
    app.loadPdfBytes(bytes, f.name);
  };
  $('bUndo').onclick = () => app.undo();
  $('bRedo').onclick = () => app.redo();
  $('bGrid').onclick = () => app.toggleGrid();
  const addInput = $('addInput');
  $('bAdd').onclick = () => addInput.click();
  addInput.onchange = async () => {
    const files = [...(addInput.files || [])];
    addInput.value = '';
    if (!files.length) return;
    let where = 'end';
    if (S.doc && S.doc.pages.length > 1) {
      const cur = app.currentPage() + 1;
      where = await dialog(`<p><b>${files.length > 1 ? files.length + ' Dateien' : esc(files[0].name)}</b> hinzufügen – wo einfügen?</p>`, [
        { label: 'Abbrechen', value: null },
        { label: `Nach Seite ${cur}`, value: 'after' },
        { label: 'Am Ende', value: 'end', cls: 'primary' },
      ]);
      if (!where) return;
    }
    for (const f of files) await app.addDocument(f, where);
  };
  $('bRuler').onclick = () => app.toggleRuler();
  $('bPaste').onclick = () => app.paste();
  $('bExport').onclick = () => app.doExport();
  $('bMenu').onclick = (e) => openMenu(e.currentTarget);

  function slotIcon(s) {
    if (s.type === 'pen') {
      const dash = s.k === 'dash' ? 'stroke-dasharray="5 2"' : s.k === 'dashdot' ? 'stroke-dasharray="7 2 1 2"' : '';
      const sw = Math.max(1.2, Math.min(5, pt2mm(s.w) * 3.2 + 1));
      const op = s.k === 'marker' ? 'stroke-opacity="0.55"' : '';
      const fillDot = s.fill ? `<span class="fd" style="background:${s.fill};opacity:${Math.max(0.35, s.fa == null ? 1 : s.fa)}"></span>` : '';
      return `${svg(s.k === 'marker' ? 'marker' : 'pen', 'class="ic"')}${fillDot}
        <svg class="sw" viewBox="0 0 30 8"><line x1="2" y1="4" x2="28" y2="4" stroke="${s.c}" stroke-width="${s.k === 'marker' ? 5 : sw}" stroke-linecap="round" ${dash} ${op}/></svg>
        <span class="wl">${fmtMm(pt2mm(s.w))}</span>`;
    }
    if (s.type === 'text') {
      return `${svg('text', 'class="ic"')}<svg class="sw" viewBox="0 0 30 8"><line x1="6" y1="4" x2="24" y2="4" stroke="${s.c}" stroke-width="3" stroke-linecap="round"/></svg>
        <span class="wl">${fmtMm(hFromFs(s.fs || fsFromH(3.5)))}</span>`;
    }
    if (s.type === 'measure') {
      return `${svg('measure', 'class="ic"')}<svg class="sw" viewBox="0 0 30 8"><line x1="3" y1="4" x2="27" y2="4" stroke="${s.c}" stroke-width="1.6"/><line x1="3" y1="1" x2="3" y2="7" stroke="${s.c}" stroke-width="1.6"/><line x1="27" y1="1" x2="27" y2="7" stroke="${s.c}" stroke-width="1.6"/></svg>
        <span class="wl">${app.scaleText() || '1:?'}</span>`;
    }
    if (s.type === 'stamp') {
      const st = getStamp(s.sid);
      return st && st.img ? `<img class="stth" src="${st.img.src}" alt=""><span class="wl">${Math.round(s.wmm || 60)} mm</span>` : svg('stamp', 'class="ic"');
    }
    if (s.type === 'area') return svg(s.mode === 'lasso' ? 'arealasso' : 'area', 'class="ic"');
    if (s.type === 'cover') {
      const sw = Math.max(2, Math.min(7, pt2mm(s.w || 14) / 2.5 + 2));
      return `${svg('cover', 'class="ic"')}${s.magnet ? '<span class="mag">🧲</span>' : ''}<svg class="sw" viewBox="0 0 30 8"><line x1="4" y1="4" x2="26" y2="4" stroke="${s.c || '#ffffff'}" stroke-width="${sw}" stroke-linecap="round"/><line x1="4" y1="4" x2="26" y2="4" stroke="#888" stroke-width="${sw + 1}" stroke-linecap="round" stroke-opacity="0.35"/></svg><span class="wl">${fmtMm(pt2mm(s.w || 14))}</span>`;
    }
    return svg(s.type, 'class="ic"');
  }

  function renderSlots() {
    const wrap = $('slots');
    wrap.innerHTML = '';
    for (const s of slots) {
      const b = document.createElement('button');
      b.className = 'slot' + (s.id === activeId ? ' active' : '') + (s.c === '#ffffff' ? ' light' : '');
      b.title = s.type === 'area' && s.mode === 'lasso' ? 'Bereich (Freihand)' : s.type === 'pen' ? `${KIND_LABEL[s.k]} ${fmtMm(pt2mm(s.w))} mm` : TYPE_LABEL[s.type];
      b.innerHTML = slotIcon(s);
      b.onclick = () => {
        if (activeId === s.id) { openSlotEditor(s, b); return; }
        const prev = activeSlot();
        activeId = s.id;
        if (s.type === 'pen') lastPenId = s.id;
        saveSlots();
        closePopovers();
        if (prev.type === 'measure' && s.type !== 'measure') app.cancelMeasure();
        if (s.type === 'measure' && S.doc && !app.scaleIsSet()) setTimeout(() => app.openScaleDialog(), 50);
        if (s.type !== 'lasso' && S.sel) app.clearSelection();
        refresh();
      };
      wrap.appendChild(b);
    }
    const add = document.createElement('button');
    add.className = 'slot add';
    add.title = 'Werkzeug hinzufügen';
    add.innerHTML = svg('plus');
    add.onclick = () => openAddMenu(add);
    wrap.appendChild(add);
    updateSlotFade();
    const act = wrap.querySelector('.active');
    if (act && act.scrollIntoView) act.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }

  function updateSlotFade() {
    const w = $('slots');
    w.classList.toggle('more-l', w.scrollLeft > 4);
    w.classList.toggle('more-r', w.scrollLeft + w.clientWidth < w.scrollWidth - 4);
  }
  $('slots').addEventListener('scroll', updateSlotFade, { passive: true });
  window.addEventListener('resize', updateSlotFade);

  // ------------------------------------------------------------ Strichstärke
  const slider = $('wSlider'), wLabel = $('wLabel');
  slider.min = 0; slider.max = 1000; slider.step = 1;
  slider.oninput = () => {
    const p = penSlot();
    if (!p) return;
    p.w = mm2pt(toMm(+slider.value, p));
    wLabel.textContent = fmtMm(pt2mm(p.w));
    saveSlots();
    renderSlotsSoon();
  };
  let rsTimer = 0;
  const renderSlotsSoon = () => { clearTimeout(rsTimer); rsTimer = setTimeout(renderSlots, 120); };
  wLabel.onclick = () => openWidthEditor(wLabel);

  function syncWidthUI() {
    const p = penSlot();
    if (p) { slider.value = toSl(pt2mm(p.w), p); wLabel.textContent = fmtMm(pt2mm(p.w)); }
  }
  function setPenWidthMm(mm) {
    const p = penSlot();
    if (!p) return;
    mm = Math.max(0.005, Math.min(p.type === 'cover' ? 60 : 20, mm));
    p.w = mm2pt(mm);
    saveSlots();
    refresh();
  }

  function openWidthEditor(anchor) {
    const p = penSlot();
    if (!p) return;
    const el = openPopover(anchor, `
      <div class="pt">${p.type === 'cover' ? 'Pinselbreite' : 'Strichstärke'} (mm)</div>
      <div class="row chips">${(p.type === 'cover' ? [2, 5, 10, 15, 20, 30] : ISO).map((v) => `<button class="chip" data-v="${v}">${String(v).replace('.', ',')}</button>`).join('')}</div>
      <div class="row">
        <button class="step" data-d="-0.01">−</button>
        <input id="wNum" type="number" inputmode="decimal" step="0.005" min="0.005" max="20" value="${pt2mm(p.w).toFixed(3)}">
        <button class="step" data-d="0.01">+</button>
      </div>
      <div class="hint">Feinregler: Schieber in der Leiste ist logarithmisch (0,02–5 mm).</div>`);
    el.querySelectorAll('.chip').forEach((c) => (c.onclick = () => { setPenWidthMm(+c.dataset.v); el.querySelector('#wNum').value = c.dataset.v; }));
    el.querySelectorAll('.step').forEach((c) => (c.onclick = () => {
      const inp = el.querySelector('#wNum');
      const v = Math.max(0.005, Math.round((+inp.value + +c.dataset.d) * 1000) / 1000);
      inp.value = v; setPenWidthMm(v);
    }));
    el.querySelector('#wNum').onchange = (e) => { const v = parseFloat(String(e.target.value).replace(',', '.')); if (v > 0) setPenWidthMm(v); };
  }

  // ------------------------------------------------------------ Popover
  const pop = $('pop');
  function openPopover(anchor, html) {
    pop.innerHTML = html;
    pop.classList.remove('hidden');
    const r = anchor.getBoundingClientRect();
    const pw = pop.offsetWidth;
    let left = Math.min(Math.max(8, r.left + r.width / 2 - pw / 2), window.innerWidth - pw - 8);
    pop.style.left = left + 'px';
    pop.style.top = (r.bottom + 8) + 'px';
    selbar.classList.add('hidden');
    return pop;
  }
  function closePopovers() { pop.classList.add('hidden'); pop.innerHTML = ''; app.invalidate('live'); }
  document.addEventListener('pointerdown', (e) => {
    if (pop.classList.contains('hidden')) return;
    if (pop.contains(e.target) || e.target.closest('#topbar') || e.target.closest('#selbar') || e.target.closest('#stage')) return;
    closePopovers();
  }, true);

  function openSlotEditor(s, anchor) {
    let html = `<div class="pt">${TYPE_LABEL[s.type]}</div>`;
    if (s.type === 'pen') {
      const mm = pt2mm(s.w);
      html += `<div class="row seg">${Object.entries(KIND_LABEL).map(([k, l]) => `<button data-k="${k}" class="${s.k === k ? 'on' : ''}">${l}</button>`).join('')}</div>
        <div class="row colors">${COLORS.map((c) => `<button class="col${s.c === c ? ' on' : ''}" data-c="${c}" style="background:${c}"></button>`).join('')}
          <label class="col custom" title="Eigene Farbe"><input type="color" value="${s.c}"></label></div>
        <div class="pt small">Strichstärke</div>
        <div class="row"><input id="pW" type="range" min="0" max="1000" step="1" value="${mmToSlider(Math.max(W_MIN, Math.min(W_MAX, mm)))}">
          <button class="step" data-wd="-1">−</button><span id="pWv" class="val">${fmtMm(mm)} mm</span><button class="step" data-wd="1">+</button></div>
        <div class="row chips">${ISO.map((v) => `<button class="chip${Math.abs(mm - v) < 0.001 ? ' on' : ''}" data-iso="${v}">${String(v).replace('.', ',')}</button>`).join('')}</div>
        <div class="pt small">Füllung geschlossener Formen (Kreis, Rechteck, Vieleck)</div>
        <div class="row colors">
          <button class="col none${!s.fill ? ' on' : ''}" data-fill="" title="Keine Füllung"></button>
          ${COLORS.map((c) => `<button class="col${s.fill === c ? ' on' : ''}" data-fill="${c}" style="background:${c}"></button>`).join('')}
        </div>
        <div class="row${s.fill ? '' : ' dim'}"><span class="lbl">Deckkraft</span><input id="pFa" type="range" min="5" max="100" value="${Math.round((s.fa == null ? 1 : s.fa) * 100)}"><span id="pFav" class="lbl">${Math.round((s.fa == null ? 1 : s.fa) * 100)} %</span></div>`;
    }
    if (s.type === 'text') {
      const h = hFromFs(s.fs || fsFromH(3.5));
      html += `<div class="row colors">${COLORS.map((c) => `<button class="col${s.c === c ? ' on' : ''}" data-c="${c}" style="background:${c}"></button>`).join('')}
          <label class="col custom" title="Eigene Farbe"><input type="color" value="${s.c || '#000000'}"></label></div>
        <div class="pt small">Schrifthöhe (mm)</div>
        <div class="row chips">${TEXT_H.map((v) => `<button class="chip${Math.abs(h - v) < 0.01 ? ' on' : ''}" data-th="${v}">${String(v).replace('.', ',')}</button>`).join('')}</div>
        <div class="hint">Mit dem Text-Werkzeug auf die Seite tippen, um Text zu setzen. Auf vorhandenen Text tippen, um ihn zu ändern.</div>`;
    }
    if (s.type === 'measure') {
      html += `<button class="wide" data-scale="1">Maßstab: <b>${app.scaleText()}</b> – ändern …</button>
        <div class="row colors">${COLORS.map((c) => `<button class="col${s.c === c ? ' on' : ''}" data-c="${c}" style="background:${c}"></button>`).join('')}</div>
        <div class="pt small">Linienstärke (mm)</div>
        <div class="row chips">${[0.13, 0.18, 0.25, 0.35, 0.5].map((v) => `<button class="chip${Math.abs(pt2mm(s.w) - v) < 0.001 ? ' on' : ''}" data-mw="${v}">${String(v).replace('.', ',')}</button>`).join('')}</div>
        <div class="pt small">Schrifthöhe (mm)</div>
        <div class="row chips">${TEXT_H.map((v) => `<button class="chip${Math.abs(hFromFs(s.fs) - v) < 0.01 ? ' on' : ''}" data-th="${v}">${String(v).replace('.', ',')}</button>`).join('')}</div>
        <div class="hint">Erster Tipp = Startpunkt, zweiter Tipp = Endpunkt (oder in einem Zug ziehen). Messung antippen → blaue Punkte verschieben. Punkte rasten an anderen Messpunkten ein.</div>`;
    }
    if (s.type === 'stamp') {
      const list = stampList();
      html += `<div class="stgrid">${list.map((st) => `<div class="stcell${st.id === s.sid ? ' on' : ''}" data-sid="${st.id}">
          ${st.img ? `<img src="${st.img.src}" alt="">` : ''}<span>${esc(st.name)}</span>${st.builtin ? '' : `<button class="stdel" data-del="${st.id}" title="Entfernen">×</button>`}</div>`).join('')}</div>
        <label class="wide filebtn">+ Eigenen Stempel hinzufügen (PNG/JPG)<input type="file" accept="image/png,image/jpeg,image/*" hidden></label>
        <div class="pt small">Breite beim Setzen</div>
        <div class="row"><input id="stW" type="range" min="10" max="250" value="${Math.round(s.wmm || 60)}"><span id="stWv" class="val">${Math.round(s.wmm || 60)} mm</span></div>
        <div class="hint">Auf die Seite tippen = Stempel setzen. Gesetzten Stempel antippen = auswählen, dann verschieben oder am blauen Punkt größer/kleiner ziehen. Tipp: PNG mit transparentem Hintergrund verwenden.</div>`;
    }
    if (s.type === 'cover') {
      const mm = pt2mm(s.w || mm2pt(5));
      html += `<div class="row pick">
          <button class="pipette" data-pick="1" title="Farbe im Plan aufnehmen">${svg('pipette')}<span>Pipette</span></button>
          <span class="swatch" style="background:${s.c || '#ffffff'}"></span><span class="lbl">${(s.c || '#ffffff').toUpperCase()}</span>
          ${s.c && s.c !== '#ffffff' ? '<button class="pipette" data-white="1" title="Zurück auf Weiß">Weiß</button>' : ''}
          <button class="magnet${s.magnet ? ' on' : ''}" data-mag="1" title="Nur die aufgenommene Farbe entfernen">🧲 <span>${s.magnet ? 'Magnet an' : 'Magnet aus'}</span></button>
        </div>
        <div class="pt small">Pinselbreite</div>
        <div class="row"><input id="cW" type="range" min="0" max="1000" step="1" value="${toSl(mm, s)}"><span id="cWv" class="val">${fmtMm(mm)} mm</span></div>
        <div class="row chips">${[2, 5, 10, 15, 20, 30].map((v) => `<button class="chip${Math.abs(mm - v) < 0.01 ? ' on' : ''}" data-cw="${v}">${v}</button>`).join('')}</div>
        <div class="row${s.magnet ? '' : ' dim'}"><span class="lbl">Toleranz</span><input id="cT" type="range" min="10" max="140" value="${s.tol || 48}"><span id="cTv" class="lbl">${s.tol || 48}</span></div>
        <div class="hint">${s.magnet
          ? 'Magnet an: Überstreichen entfernt nur Linien und Text in der aufgenommenen Farbe – alles andere bleibt (auch im Export als Vektor).'
          : 'Wie ein Stift über die Stellen wischen, die verschwinden sollen. Die Fläche wird mit der aufgenommenen Farbe abgedeckt (Standard: Weiß). Eingefügte Bereiche bekommen ein echtes Loch, eigene Striche werden abgeschnitten. Was du danach zeichnest, liegt darüber.'}</div>`;
    }
    if (s.type === 'area') {
      html += `<div class="row seg"><button data-am="rect" class="${s.mode !== 'lasso' ? 'on' : ''}">Rechteck</button><button data-am="lasso" class="${s.mode === 'lasso' ? 'on' : ''}">Freihand (Lasso)</button></div>
        <div class="hint">Fläche auswählen → „Duplizieren“ (direkt daneben, zum Verschieben) oder „Kopieren“ und später „Einfügen“. PDF-Inhalt und Zeichnungen werden mitgenommen und bleiben Vektor.</div>`;
    }
    if (s.type === 'eraser') {
      html += `<div class="row seg"><button data-m="part" class="${s.mode !== 'stroke' ? 'on' : ''}">Teilweise</button><button data-m="stroke" class="${s.mode === 'stroke' ? 'on' : ''}">Ganzer Strich</button></div>
        <div class="row"><span class="lbl">Größe</span><input id="eSize" type="range" min="3" max="60" value="${s.size || 12}"><span id="eSizeV" class="lbl">${s.size || 12}</span></div>`;
    }
    html += `<div class="row acts">
      <button data-a="left">◀</button><button data-a="right">▶</button>
      <button data-a="dup">Duplizieren</button><button data-a="del" class="danger">Entfernen</button></div>`;
    const el = openPopover(anchor, html);
    el.querySelectorAll('[data-k]').forEach((b) => (b.onclick = () => {
      s.k = b.dataset.k;
      if (s.k === 'marker' && s.w < mm2pt(1.5)) s.w = mm2pt(4);
      saveSlots(); refresh(); openSlotEditor(s, anchorFor(s));
    }));
    el.querySelectorAll('[data-c]').forEach((b) => (b.onclick = () => { s.c = b.dataset.c; saveSlots(); refresh(); openSlotEditor(s, anchorFor(s)); }));
    const ci = el.querySelector('input[type=color]');
    if (ci) ci.oninput = () => { s.c = ci.value; saveSlots(); renderSlotsSoon(); };
    el.querySelectorAll('[data-m]').forEach((b) => (b.onclick = () => { s.mode = b.dataset.m; saveSlots(); openSlotEditor(s, anchorFor(s)); }));
    const pW = el.querySelector('#pW');
    const setW = (mm) => {
      s.w = mm2pt(Math.max(0.005, Math.min(20, mm)));
      el.querySelector('#pWv').textContent = `${fmtMm(pt2mm(s.w))} mm`;
      pW.value = mmToSlider(Math.max(W_MIN, Math.min(W_MAX, pt2mm(s.w))));
      el.querySelectorAll('[data-iso]').forEach((c) => c.classList.toggle('on', Math.abs(pt2mm(s.w) - +c.dataset.iso) < 0.001));
      saveSlots(); syncWidthUI(); renderSlotsSoon();
    };
    if (pW) {
      pW.oninput = () => setW(sliderToMm(+pW.value));
      el.querySelectorAll('[data-wd]').forEach((b) => (b.onclick = () => {
        const mm = pt2mm(s.w), step = mm < 0.1 ? 0.005 : mm < 1 ? 0.01 : 0.1;
        setW(Math.round((mm + step * +b.dataset.wd) * 1000) / 1000);
      }));
      el.querySelectorAll('[data-iso]').forEach((b) => (b.onclick = () => setW(+b.dataset.iso)));
    }
    el.querySelectorAll('[data-fill]').forEach((b) => (b.onclick = () => {
      s.fill = b.dataset.fill || null;
      if (s.fill && s.fa == null) s.fa = 1;
      saveSlots(); refresh(); openSlotEditor(s, anchorFor(s));
    }));
    const pFa = el.querySelector('#pFa');
    if (pFa) pFa.oninput = () => { s.fa = +pFa.value / 100; el.querySelector('#pFav').textContent = pFa.value + ' %'; saveSlots(); renderSlotsSoon(); };
    el.querySelectorAll('[data-th]').forEach((b) => (b.onclick = () => { s.fs = fsFromH(+b.dataset.th); saveSlots(); refresh(); openSlotEditor(s, anchorFor(s)); }));
    const pk = el.querySelector('[data-pick]');
    if (pk) pk.onclick = () => {
      closePopovers();
      app.startPick((hex) => { s.c = hex; saveSlots(); refresh(); toast(`Farbe ${hex.toUpperCase()} aufgenommen${s.magnet ? ' – Magnet entfernt nur diese Farbe' : ''}`, 2500); });
    };
    const wh = el.querySelector('[data-white]');
    if (wh) wh.onclick = () => { s.c = '#ffffff'; if (s.magnet) s.magnet = false; saveSlots(); refresh(); openSlotEditor(s, anchorFor(s)); };
    const mg = el.querySelector('[data-mag]');
    if (mg) mg.onclick = () => {
      s.magnet = !s.magnet;
      if (s.magnet && (!s.c || s.c === '#ffffff')) toast('Tipp: Erst mit der Pipette die Farbe aufnehmen, die entfernt werden soll', 3500);
      saveSlots(); refresh(); openSlotEditor(s, anchorFor(s));
    };
    const cW = el.querySelector('#cW');
    if (cW) cW.oninput = () => { s.w = mm2pt(toMm(+cW.value, s)); el.querySelector('#cWv').textContent = fmtMm(pt2mm(s.w)) + ' mm'; saveSlots(); syncWidthUI(); renderSlotsSoon(); };
    el.querySelectorAll('[data-cw]').forEach((b) => (b.onclick = () => { s.w = mm2pt(+b.dataset.cw); saveSlots(); refresh(); openSlotEditor(s, anchorFor(s)); }));
    const cT = el.querySelector('#cT');
    if (cT) cT.oninput = () => { s.tol = +cT.value; el.querySelector('#cTv').textContent = cT.value; saveSlots(); };
    el.querySelectorAll('[data-am]').forEach((b) => (b.onclick = () => { s.mode = b.dataset.am; saveSlots(); refresh(); openSlotEditor(s, anchorFor(s)); }));
    const sb = el.querySelector('[data-scale]');
    if (sb) sb.onclick = () => { closePopovers(); app.openScaleDialog(); };
    el.querySelectorAll('[data-mw]').forEach((b) => (b.onclick = () => { s.w = mm2pt(+b.dataset.mw); saveSlots(); refresh(); openSlotEditor(s, anchorFor(s)); }));
    el.querySelectorAll('[data-sid]').forEach((c) => (c.onclick = (ev) => {
      if (ev.target.closest('[data-del]')) return;
      s.sid = c.dataset.sid; saveSlots(); refresh(); openSlotEditor(s, anchorFor(s));
    }));
    el.querySelectorAll('[data-del]').forEach((b) => (b.onclick = async () => {
      if (!(await confirm('Diesen Stempel aus der Bibliothek entfernen? Bereits gesetzte Stempel in exportierten PDFs bleiben erhalten.', 'Entfernen', 'Abbrechen'))) return;
      await removeStamp(b.dataset.del);
      if (s.sid === b.dataset.del) s.sid = 'entwurf';
      saveSlots(); refresh();
    }));
    const sf = el.querySelector('.filebtn input');
    if (sf) sf.onchange = async () => {
      const f = sf.files && sf.files[0];
      if (!f) return;
      try { const st = await addStampFile(f); s.sid = st.id; saveSlots(); refresh(); openSlotEditor(s, anchorFor(s)); toast('Stempel hinzugefügt'); }
      catch (err) { alert('Bild konnte nicht hinzugefügt werden: ' + err.message); }
    };
    const stW = el.querySelector('#stW');
    if (stW) stW.oninput = () => { s.wmm = +stW.value; el.querySelector('#stWv').textContent = stW.value + ' mm'; saveSlots(); renderSlotsSoon(); };
    const es = el.querySelector('#eSize');
    if (es) es.oninput = () => { s.size = +es.value; el.querySelector('#eSizeV').textContent = es.value; saveSlots(); };
    el.querySelectorAll('[data-a]').forEach((b) => (b.onclick = () => {
      const i = slots.indexOf(s);
      const a = b.dataset.a;
      if (a === 'left' && i > 0) { slots.splice(i, 1); slots.splice(i - 1, 0, s); }
      if (a === 'right' && i < slots.length - 1) { slots.splice(i, 1); slots.splice(i + 1, 0, s); }
      if (a === 'dup') { const c = { ...s, id: newId() }; slots.splice(i + 1, 0, c); activeId = c.id; if (c.type === 'pen') lastPenId = c.id; }
      if (a === 'del') {
        if (slots.length <= 1) return;
        slots.splice(i, 1);
        if (activeId === s.id) activeId = slots[Math.max(0, i - 1)].id;
        closePopovers(); saveSlots(); refresh(); return;
      }
      saveSlots(); refresh();
      const cur = slots.find((x) => x.id === activeId);
      openSlotEditor(cur, anchorFor(cur));
    }));
  }
  const anchorFor = (s) => $('slots').children[slots.indexOf(s)] || $('slots');

  function openAddMenu(anchor) {
    const el = openPopover(anchor, `<div class="pt">Werkzeug hinzufügen</div>
      <div class="list">${['pen', 'eraser', 'cover', 'lasso', 'area', 'text', 'measure', 'stamp'].map((t) => `<button data-t="${t}">${svg(t === 'area' ? 'area' : t)}<span>${TYPE_LABEL[t]}</span></button>`).join('')}</div>`);
    el.querySelectorAll('[data-t]').forEach((b) => (b.onclick = () => {
      const t = b.dataset.t;
      const p = penSlot();
      const s = t === 'pen' ? { id: newId(), type: 'pen', k: 'solid', c: p ? p.c : '#000000', w: p ? p.w : mm2pt(0.35) }
        : t === 'eraser' ? { id: newId(), type: 'eraser', mode: 'part', size: 12 }
          : t === 'text' ? { id: newId(), type: 'text', c: p ? p.c : '#000000', fs: fsFromH(3.5) }
            : t === 'measure' ? { id: newId(), type: 'measure', c: '#1f5fd6', w: mm2pt(0.25), fs: fsFromH(2.5) }
              : t === 'stamp' ? { id: newId(), type: 'stamp', sid: 'entwurf', wmm: 60 }
                : t === 'cover' ? { id: newId(), type: 'cover', c: '#ffffff', w: mm2pt(5), magnet: false } : { id: newId(), type: t };
      slots.push(s);
      activeId = s.id;
      if (t === 'pen') lastPenId = s.id;
      saveSlots(); refresh();
      openSlotEditor(s, anchorFor(s));
    }));
  }

  // ------------------------------------------------------------ Menü
  function openMenu(anchor) {
    const st = S.settings;
    const tog = (key, label) => `<label class="tog"><span>${label}</span><input type="checkbox" data-s="${key}" ${st[key] ? 'checked' : ''}></label>`;
    const el = openPopover(anchor, `
      <div class="list">
        <button data-a="open">${svg('open')}<span>PDF öffnen …</span></button>
        <button data-a="a4">${svg('plus')}<span>Leeres Blatt A4 hoch</span></button>
        <button data-a="a4q">${svg('plus')}<span>Leeres Blatt A4 quer</span></button>
        <button data-a="a3q">${svg('plus')}<span>Leeres Blatt A3 quer</span></button>
        <button data-a="add">${svg('addpdf')}<span>PDF oder Bild hinzufügen …</span></button>
      </div>
      <div class="sep"></div>
      <div class="row acts"><button data-a="rotL">⟲ 90°</button><button data-a="rotR">⟳ 90°</button><button data-a="rot0">Gerade</button><button data-a="fit">Einpassen</button></div>
      <div class="sep"></div>
      <label class="tog"><span>Seiten nebeneinander</span><input type="checkbox" data-side ${st.sideBySide ? 'checked' : ''}></label>
      ${tog('gridSnap', 'Am Raster fangen (Formen)')}
      ${tog('rotateGesture', 'Mit zwei Fingern drehen')}
      ${tog('editable', 'Export bleibt bearbeitbar (Datei größer)')}
      <div class="pt small">Finger</div>
      <div class="row seg">
        <button data-f="auto" class="${st.fingerDraw === 'auto' ? 'on' : ''}">Automatisch</button>
        <button data-f="on" class="${st.fingerDraw === 'on' ? 'on' : ''}">Zeichnen</button>
        <button data-f="off" class="${st.fingerDraw === 'off' ? 'on' : ''}">Nur bewegen</button>
      </div>
      <div class="sep"></div>
      <div class="list">
        <button data-a="resetbar"><span>Werkzeugleiste zurücksetzen</span></button>
        <button data-a="close" class="danger"><span>Dokument schließen</span></button>
      </div>
      <div class="hint">Version ${S.version ? S.version.slice(0, 7) : '–'} · Drehen: Auswahl → blauer Griff oben oder „↻ 90°“.<br>Läuft komplett offline. PDFs und Zeichnungen bleiben auf diesem Gerät.<br>
      Text ändern: mit Text-Werkzeug oder Lasso auf den Text tippen.<br>Messen: Messwerkzeug erneut antippen = Maßstab festlegen.<br>Weitere PDF oder Bild anhängen: Knopf mit Blatt und Plus.<br>Gesten: 2 Finger tippen = rückgängig, 3 Finger = wiederholen. Linie/Kreis am Ende kurz halten = begradigen.</div>`);
    const sideCb = el.querySelector('[data-side]');
    sideCb.onchange = () => app.toggleSideBySide();
    el.querySelectorAll('[data-s]').forEach((c) => (c.onchange = () => { st[c.dataset.s] = c.checked; app.saveSettings(); app.invalidate('all'); }));
    el.querySelectorAll('[data-f]').forEach((b) => (b.onclick = () => {
      st.fingerDraw = b.dataset.f; app.saveSettings();
      el.querySelectorAll('[data-f]').forEach((x) => x.classList.toggle('on', x === b));
    }));
    el.querySelectorAll('[data-a]').forEach((b) => (b.onclick = async () => {
      const a = b.dataset.a;
      if (a === 'open') { closePopovers(); fileInput.click(); }
      if (a === 'a4') { closePopovers(); app.newBlank(210, 297); }
      if (a === 'a4q') { closePopovers(); app.newBlank(297, 210); }
      if (a === 'a3q') { closePopovers(); app.newBlank(420, 297); }
      if (a === 'add') { closePopovers(); $('addInput').click(); }
      if (a === 'rotL') app.rotateView(-Math.PI / 2);
      if (a === 'rotR') app.rotateView(Math.PI / 2);
      if (a === 'rot0') app.resetRotation();
      if (a === 'fit') app.fitWidth();
      if (a === 'resetbar') {
        closePopovers();
        if (await confirm('Werkzeugleiste auf Standard zurücksetzen?', 'Zurücksetzen', 'Abbrechen')) {
          slots = defaultSlots(); activeId = slots[0].id; lastPenId = activeId; saveSlots(); refresh();
        }
      }
      if (a === 'close') {
        closePopovers();
        if (await confirm('Dokument schließen? Nicht exportierte Zeichnungen gehen verloren.', 'Schließen', 'Abbrechen')) app.closeDoc();
      }
    }));
  }

  // ------------------------------------------------------------ Schwebende Leisten (Auswahl / Bereich)
  const selbar = $('selbar'), areabar = $('areabar');
  selbar.innerHTML = `<button data-a="edit" class="accent">Text bearbeiten</button><button data-a="calib" class="accent" title="Maßstab aus dieser Strecke berechnen">Maßstab kalibrieren</button><button data-a="copy">Kopieren</button><button data-a="cut">Ausschneiden</button><button data-a="dup">Duplizieren</button><button data-a="rot" title="Um 90° drehen">↻ 90°</button>
    <button data-a="color" title="Farbe des aktuellen Stifts übernehmen"><span class="dot"></span>Farbe</button>
    <button data-a="width" title="Stärke des aktuellen Stifts übernehmen">Stärke</button>
    <button data-a="fill" title="Geschlossene Formen füllen">Füllung</button><button data-a="del" class="danger">Löschen</button>`;
  selbar.querySelectorAll('[data-a]').forEach((b) => (b.onclick = () => {
    const a = b.dataset.a, p = penSlot();
    if (a === 'copy') app.copySelection();
    if (a === 'cut') app.cutSelection();
    if (a === 'dup') app.duplicateSelection();
    if (a === 'rot') app.rotateSelection(Math.PI / 2);
    if (a === 'del') app.deleteSelection();
    if (a === 'color' && p) app.restyleSelection({ c: p.c });
    if (a === 'width' && p) app.restyleSelection({ w: p.w });
    if (a === 'fill') openFillPopover(b);
    if (a === 'edit') app.editSelectedText();
    if (a === 'calib') app.calibrateSelected();
  }));
  let lastFa = 1;
  function openFillPopover(anchor) {
    const el = openPopover(anchor, `<div class="pt">Füllung</div>
      <div class="row colors">
        <button class="col none" data-fill="" title="Keine Füllung"></button>
        ${COLORS.map((c) => `<button class="col" data-fill="${c}" style="background:${c}"></button>`).join('')}
        <label class="col custom" title="Eigene Farbe"><input type="color" value="#1f5fd6"></label>
      </div>
      <div class="row"><span class="lbl">Deckkraft</span><input id="sFa" type="range" min="5" max="100" value="${Math.round(lastFa * 100)}"><span id="sFav" class="lbl">${Math.round(lastFa * 100)} %</span></div>
      <div class="hint">Gilt für Kreise, Rechtecke und andere geschlossene Formen in der Auswahl.</div>`);
    let cur = null;
    const fa = el.querySelector('#sFa');
    const apply = () => app.restyleSelection(cur ? { f: cur, fa: lastFa } : { f: null });
    el.querySelectorAll('[data-fill]').forEach((b) => (b.onclick = () => { cur = b.dataset.fill || null; apply(); }));
    const ci = el.querySelector('input[type=color]');
    ci.onchange = () => { cur = ci.value; apply(); };
    fa.oninput = () => { lastFa = +fa.value / 100; el.querySelector('#sFav').textContent = fa.value + ' %'; };
    fa.onchange = () => { if (cur) apply(); };
  }
  areabar.innerHTML = `<button data-a="dup" class="accent">Duplizieren</button><button data-a="copy">Kopieren</button><button data-a="img">Als Bild kopieren</button><button data-a="cancel">Abbrechen</button>`;
  areabar.querySelectorAll('[data-a]').forEach((b) => (b.onclick = () => {
    const a = b.dataset.a;
    if (a === 'copy') app.copyArea();
    if (a === 'dup') app.duplicateArea();
    if (a === 'img') app.copyAreaAsImage();
    if (a === 'cancel') app.cancelArea();
  }));

  function placeBar(bar, x0, y0, x1, y1) {
    const st = $('stage').getBoundingClientRect();
    bar.classList.remove('hidden');
    const w = bar.offsetWidth, h = bar.offsetHeight;
    let left = (x0 + x1) / 2 - w / 2;
    let top = y0 - h - 12;
    if (top < 8) top = y1 + 12;
    if (top + h > st.height - 8) top = 8;
    left = Math.max(8, Math.min(st.width - w - 8, left));
    bar.style.left = left + 'px';
    bar.style.top = (top + st.top) + 'px';
  }
  function screenBox(pts) {
    const xs = pts.map((p) => p[0]), ys = pts.map((p) => p[1]);
    return [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)];
  }
  function positionBars(drag) {
    const popOpen = !pop.classList.contains('hidden');
    if (S.sel && !drag && !popOpen) {
      const b = S.sel.bbox;
      const box = screenBox([[b[0], b[1]], [b[2], b[1]], [b[0], b[3]], [b[2], b[3]]].map(([x, y]) => app.docToScreen(x, y)));
      const p = penSlot();
      const onlyText = S.sel.refs.length === 1 && S.sel.refs[0].it.t === 'x';
      const anyText = S.sel.refs.some((r) => r.it.t === 'x');
      const allText = S.sel.refs.every((r) => r.it.t === 'x');
      selbar.querySelector('[data-a=edit]').classList.toggle('hidden', !onlyText);
      const kinds = new Set(S.sel.refs.map((r) => r.it.t));
      const onlyMeasure = S.sel.refs.length === 1 && S.sel.refs[0].it.t === 'm';
      const canW = [...kinds].some((k) => k === 's' || k === 'c' || k === 'a' || k === 'm');
      const canFillAny = S.sel.refs.some((r) => r.it.t === 'c' || (r.it.t === 's' && r.it.z));
      const canColor = [...kinds].some((k) => k !== 'i' && k !== 'k');
      selbar.querySelector('[data-a=calib]').classList.toggle('hidden', !onlyMeasure);
      selbar.querySelector('[data-a=width]').classList.toggle('hidden', allText || !canW);
      selbar.querySelector('[data-a=fill]').classList.toggle('hidden', !canFillAny);
      selbar.querySelector('[data-a=color]').classList.toggle('hidden', !canColor);
      void anyText;
      const dot = selbar.querySelector('.dot');
      if (dot && p) dot.style.background = p.c;
      placeBar(selbar, box[0], box[1] - 48, box[2], box[3]); // Platz für den Dreh-Griff
    } else selbar.classList.add('hidden');
    if (S.area && !drag) {
      const pg = S.doc.pages[S.area.p], r = S.area.r;
      const box = screenBox([[r[0], r[1]], [r[2], r[1]], [r[0], r[3]], [r[2], r[3]]].map(([x, y]) => app.docToScreen(x + pg.ox, y + pg.oy)));
      placeBar(areabar, ...box);
    } else areabar.classList.add('hidden');
  }

  // ------------------------------------------------------------ Dialoge
  const dlg = $('dlg');
  function dialog(html, buttons) {
    return new Promise((resolve) => {
      dlg.innerHTML = `<div class="box">${html}<div class="btns">${buttons.map((b, i) => `<button data-i="${i}" class="${b.cls || ''}">${b.label}</button>`).join('')}</div></div>`;
      dlg.classList.remove('hidden');
      dlg.querySelectorAll('[data-i]').forEach((b) => (b.onclick = () => {
        const btn = buttons[+b.dataset.i];
        const val = btn.value !== undefined ? btn.value : (dlg.querySelector('input') || {}).value;
        if (btn.keep) { btn.action && btn.action(); return; }
        dlg.classList.add('hidden');
        resolve(typeof btn.value === 'function' ? btn.value() : val);
      }));
      const inp = dlg.querySelector('input');
      if (inp) setTimeout(() => inp.focus(), 50);
    });
  }
  const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  function confirm(msg, yes = 'OK', no = 'Abbrechen') {
    return dialog(`<p>${esc(msg)}</p>`, [{ label: no, value: false }, { label: yes, value: true, cls: 'primary' }]);
  }
  function alert(msg) { return dialog(`<p>${esc(msg)}</p>`, [{ label: 'OK', value: true, cls: 'primary' }]); }
  function prompt(msg, def = '', type = 'text') {
    return dialog(`<p>${esc(msg)}</p><input type="${type}" value="${esc(def)}">`, [
      { label: 'Abbrechen', value: null },
      { label: 'OK', cls: 'primary', value: () => dlg.querySelector('input').value },
    ]);
  }

  // Datei anbieten: Teilen (→ „In Dateien sichern“) oder Herunterladen.
  // Teilen braucht einen direkten Fingertipp, daher eigener Dialog.
  function offerFile(file, title) {
    const url = URL.createObjectURL(file);
    const canShare = navigator.canShare && navigator.canShare({ files: [file] });
    const sizeKb = Math.max(1, Math.round(file.size / 1024));
    dlg.innerHTML = `<div class="box"><p><b>${esc(title)}</b><br>${esc(file.name)} · ${sizeKb.toLocaleString('de-DE')} KB</p>
      <div class="btns">
        <button data-a="close">Schließen</button>
        <a class="btn" href="${url}" download="${esc(file.name)}" data-a="dl">Herunterladen</a>
        ${canShare ? '<button data-a="share" class="primary">Teilen / In Dateien sichern</button>' : ''}
      </div></div>`;
    dlg.classList.remove('hidden');
    const close = () => { dlg.classList.add('hidden'); setTimeout(() => URL.revokeObjectURL(url), 60000); };
    dlg.querySelector('[data-a=close]').onclick = close;
    const sh = dlg.querySelector('[data-a=share]');
    if (sh) sh.onclick = async () => {
      try { await navigator.share({ files: [file], title: file.name }); close(); } catch (e) { if (e && e.name !== 'AbortError') toast('Teilen nicht möglich – bitte „Herunterladen“ nutzen'); }
    };
  }

  let toastTimer = 0;
  function toast(msg, ms = 2200) {
    const t = $('toast');
    t.textContent = msg;
    t.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => t.classList.remove('show'), ms);
  }
  function busy(on, msg) {
    const b = $('busy');
    b.classList.toggle('hidden', !on);
    if (msg) b.querySelector('span').textContent = msg;
  }

  // ------------------------------------------------------------ Text-Dialog
  function textDialog(o) {
    return new Promise((resolve) => {
      let fs = o.fs, r = o.r || 0, c = o.c;
      const ROT = [[0, '0°'], [270, '90°'], [180, '180°'], [90, '270°']];
      dlg.innerHTML = `<div class="box text">
        <p><b>${o.edit ? 'Text bearbeiten' : 'Text einfügen'}</b></p>
        <textarea rows="3" placeholder="Text eingeben (mit Pencil auch per Handschrift)">${esc(o.text)}</textarea>
        <div class="trow"><span>Höhe</span>${TEXT_H.map((v) => `<button class="chip" data-h="${v}">${String(v).replace('.', ',')}</button>`).join('')}
          <input class="num" type="number" inputmode="decimal" step="0.1" min="0.5" max="100" value="${hFromFs(fs).toFixed(1)}"><span>mm</span></div>
        <div class="trow"><span>Drehung</span>${ROT.map(([v, l]) => `<button class="chip" data-r="${v}">${l}</button>`).join('')}</div>
        <div class="trow cols">${COLORS.slice(0, 9).map((cc) => `<button class="cdot" data-c="${cc}" style="background:${cc}"></button>`).join('')}</div>
        <div class="btns">
          ${o.edit ? '<button data-a="del" class="dangerb">Löschen</button>' : ''}
          <button data-a="cancel">Abbrechen</button><button data-a="ok" class="primary">OK</button>
        </div></div>`;
      dlg.classList.remove('hidden');
      const ta = dlg.querySelector('textarea'), num = dlg.querySelector('.num');
      const mark = () => {
        dlg.querySelectorAll('[data-h]').forEach((b) => b.classList.toggle('on', Math.abs(hFromFs(fs) - +b.dataset.h) < 0.01));
        dlg.querySelectorAll('[data-r]').forEach((b) => b.classList.toggle('on', +b.dataset.r === r));
        dlg.querySelectorAll('[data-c]').forEach((b) => b.classList.toggle('on', b.dataset.c === c));
      };
      mark();
      dlg.querySelectorAll('[data-h]').forEach((b) => (b.onclick = () => { fs = fsFromH(+b.dataset.h); num.value = (+b.dataset.h).toFixed(1); mark(); }));
      num.onchange = () => { const v = parseFloat(String(num.value).replace(',', '.')); if (v > 0) { fs = fsFromH(v); mark(); } };
      dlg.querySelectorAll('[data-r]').forEach((b) => (b.onclick = () => { r = +b.dataset.r; mark(); }));
      dlg.querySelectorAll('[data-c]').forEach((b) => (b.onclick = () => { c = b.dataset.c; mark(); }));
      const done = (val) => { dlg.classList.add('hidden'); resolve(val); };
      dlg.querySelector('[data-a=cancel]').onclick = () => done(null);
      dlg.querySelector('[data-a=ok]').onclick = () => done({ text: ta.value.replace(/\r/g, ''), fs, r, c });
      const del = dlg.querySelector('[data-a=del]');
      if (del) del.onclick = () => done({ del: true, text: '', fs, r, c });
      setTimeout(() => ta.focus(), 60);
    });
  }
  function scaleDialog(o) {
    return new Promise((resolve) => {
      let u = o.u || 'm', dec = o.dec == null ? 2 : o.dec;
      const COMMON = [1, 10, 20, 25, 50, 100, 200, 250, 500, 1000];
      dlg.innerHTML = `<div class="box text">
        <p><b>Maßstab festlegen</b></p>
        <div class="trow"><span>Maßstab</span><b style="font-size:18px">1 :</b>
          <input class="num big" type="number" inputmode="decimal" step="any" min="0.001" value="${o.den}"></div>
        <div class="trow"><span></span>${COMMON.map((v) => `<button class="chip" data-den="${v}">1:${v}</button>`).join('')}</div>
        <div class="trow"><span>Einheit</span>${['mm', 'cm', 'm'].map((x) => `<button class="chip" data-u="${x}">${x}</button>`).join('')}</div>
        <div class="trow"><span>Stellen</span>${[0, 1, 2, 3].map((x) => `<button class="chip" data-dec="${x}">${x === 0 ? '0' : '0,' + '0'.repeat(x)}</button>`).join('')}</div>
        ${o.pages > 1 ? '<label class="trow"><span>Seiten</span><input type="checkbox" class="all" checked style="width:22px;height:22px;margin:0"> für alle Seiten übernehmen</label>' : ''}
        <p class="hint2">Unbekannter Maßstab (z. B. Scan)? Messe eine bekannte Strecke, wähle sie aus und tippe auf „Maßstab kalibrieren“.</p>
        <div class="btns"><button data-a="cancel">Abbrechen</button><button data-a="ok" class="primary">Übernehmen</button></div></div>`;
      dlg.classList.remove('hidden');
      const num = dlg.querySelector('.num');
      const mark = () => {
        dlg.querySelectorAll('[data-den]').forEach((b) => b.classList.toggle('on', +b.dataset.den === parseFloat(String(num.value).replace(',', '.'))));
        dlg.querySelectorAll('[data-u]').forEach((b) => b.classList.toggle('on', b.dataset.u === u));
        dlg.querySelectorAll('[data-dec]').forEach((b) => b.classList.toggle('on', +b.dataset.dec === dec));
      };
      mark();
      num.oninput = mark;
      dlg.querySelectorAll('[data-den]').forEach((b) => (b.onclick = () => { num.value = b.dataset.den; mark(); }));
      dlg.querySelectorAll('[data-u]').forEach((b) => (b.onclick = () => { u = b.dataset.u; mark(); }));
      dlg.querySelectorAll('[data-dec]').forEach((b) => (b.onclick = () => { dec = +b.dataset.dec; mark(); }));
      const done = (v) => { dlg.classList.add('hidden'); resolve(v); };
      dlg.querySelector('[data-a=cancel]').onclick = () => done(null);
      dlg.querySelector('[data-a=ok]').onclick = () => {
        const den = parseFloat(String(num.value).replace(',', '.'));
        if (!(den > 0)) { num.focus(); return; }
        const all = dlg.querySelector('.all');
        done({ den, u, dec, all: all ? all.checked : true });
      };
    });
  }
  function rememberText(res) {
    const t = activeSlot();
    if (t.type === 'text' && res && !res.del) { t.fs = res.fs; t.c = res.c; saveSlots(); renderSlotsSoon(); }
  }

  // ------------------------------------------------------------ Apple Pencil: Antippen von Knöpfen zuverlässig machen
  let synth = null;
  document.addEventListener('pointerup', (e) => {
    if (e.pointerType !== 'pen') return;
    const b = e.target.closest && e.target.closest('button, a.btn');
    if (!b || b.disabled || b.closest('#stage') && !b.closest('.card')) return;
    synth = { b, t: performance.now() };
    b.click();
  }, true);
  document.addEventListener('click', (e) => {
    if (synth && e.isTrusted && performance.now() - synth.t < 700 && synth.b.contains(e.target)) {
      e.stopPropagation(); e.preventDefault(); synth = null;
    }
  }, true);

  // ------------------------------------------------------------ Aktualisieren
  function refresh() {
    renderSlots();
    const p = penSlot();
    if (p) { slider.value = toSl(pt2mm(p.w), p); wLabel.textContent = fmtMm(pt2mm(p.w)); }
    $('wBox').classList.toggle('dim', activeSlot().type !== 'pen' && activeSlot().type !== 'cover');
    $('bUndo').disabled = !S.undo.length;
    $('bRedo').disabled = !S.redo.length;
    $('bGrid').classList.toggle('on', !!S.settings.grid);
    $('bRuler').classList.toggle('on', !!S.settings.ruler);
    $('bPaste').classList.toggle('hidden', !S.clipboard);
    $('bExport').disabled = !S.doc;
    $('empty').classList.toggle('hidden', !!S.doc);
    document.title = S.doc ? `${S.doc.name} – PDF-Tool` : 'PDF-Tool';
    app.invalidate('live');
  }

  return { activeSlot, refresh, toast, busy, confirm, alert, prompt, offerFile, closePopovers, positionBars, textDialog, rememberText, scaleDialog, choose: (msg, buttons) => dialog(`<p>${esc(msg)}</p>`, buttons), popOpen: () => !pop.classList.contains('hidden') };
}
