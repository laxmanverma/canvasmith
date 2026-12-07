/* Layout guides (Figma's "Layout guide"): a grid, columns or rows drawn over a frame to line things up.
   On screen only, never exported. The data lives on the frame; this file holds its rules, the drawing,
   and the panel both shells mount. */
export const GUIDE_TYPES = [['grid', 'Grid'], ['columns', 'Columns'], ['rows', 'Rows']];
const MAX_GUIDES = 4;

const num = (v, min, max, fallback) => (Number.isFinite(+v) && v !== '' && v !== null ? Math.min(max, Math.max(min, +v)) : fallback);

export function normalizeGuide(g = {}) {
  return {
    type: GUIDE_TYPES.some(([t]) => t === g.type) ? g.type : 'grid',
    size: Math.round(num(g.size, 1, 1000, 10)),
    count: Math.round(num(g.count, 1, 100, 5)),
    margin: Math.round(num(g.margin, 0, 4000, 0)),
    gutter: Math.round(num(g.gutter, 0, 4000, 20)),
    color: /^#[0-9a-f]{6}$/i.test(g.color) ? g.color.toLowerCase() : '#ff0000',
    alpha: num(g.alpha, 0, 1, 0.1),
    visible: g.visible !== false,
  };
}
export const normalizeGuides = (list) => (Array.isArray(list) ? list.slice(0, MAX_GUIDES).map(normalizeGuide) : []);

/* [start, length] of each column (or row) across `total` frame pixels. Empty when they don't fit. */
export function guideBands(total, { count, margin, gutter }) {
  const size = (total - 2 * margin - (count - 1) * gutter) / count;
  return size > 0 ? Array.from({ length: count }, (_, i) => [margin + i * (size + gutter), size]) : [];
}

/* x, y: the frame's top-left on screen; w, h: its size in frame pixels; k: screen pixels per frame pixel. */
export function drawLayoutGuides(ctx, guides, { x, y, w, h, k }) {
  const shown = (guides || []).filter((g) => g.visible);
  if (!shown.length) return;
  ctx.save();
  ctx.beginPath();
  ctx.rect(x, y, w * k, h * k);
  ctx.clip();
  for (const g of shown) {
    ctx.fillStyle = g.color;
    ctx.globalAlpha = g.alpha;
    if (g.type === 'grid') {
      if (g.size * k < 4) continue;   // zoomed so far out that the lines would merge into a wash
      for (let i = g.size; i < w; i += g.size) ctx.fillRect(Math.round(x + i * k), y, 1, h * k);
      for (let i = g.size; i < h; i += g.size) ctx.fillRect(x, Math.round(y + i * k), w * k, 1);
    } else if (g.type === 'columns') {
      for (const [at, len] of guideBands(w, g)) ctx.fillRect(x + at * k, y, len * k, h * k);
    } else {
      for (const [at, len] of guideBands(h, g)) ctx.fillRect(x, y + at * k, w * k, len * k);
    }
  }
  ctx.restore();
}

const CSS = `
.lg{font-size:12px;color:var(--cm-ink,var(--ink))}
.lg-head,.lg-row,.lg-field{display:flex;align-items:center;gap:6px}
.lg-head{justify-content:space-between;font-weight:600;margin:12px 0 6px}
.lg-row{margin:4px 0}
.lg button,.lg select,.lg input{font:inherit;color:inherit;border:0;border-radius:6px;background:var(--cm-ctl,var(--ctl));box-sizing:border-box;height:28px}
.lg button{cursor:pointer;min-width:28px;padding:0 7px}
.lg button[aria-expanded=true]{background:color-mix(in srgb,var(--cm-accent,var(--accent)) 22%,transparent)}
.lg button:disabled{opacity:.4;cursor:default}
.lg select{flex:1;min-width:0;padding:0 6px;cursor:pointer}
.lg-body{padding:2px 0 8px}
.lg-field{margin:4px 0}
.lg-field>span{width:56px;flex:none;color:var(--cm-dim,var(--dim))}
.lg-field input{min-width:0;flex:1;padding:0 8px}
.lg-field input[type=color]{flex:none;width:36px;padding:3px;cursor:pointer}
.lg .lg-head button,.lg .lg-row button{flex:0 0 30px;width:30px;height:28px;min-height:0;margin:0;padding:0;display:grid;place-items:center;line-height:1}
.lg .lg-row select{flex:1 1 auto;width:100%;height:28px;min-height:0;margin:0;padding:0 6px;line-height:normal;font-size:12px;color:var(--cm-ink,var(--ink));appearance:auto;-webkit-appearance:menulist}
.lg-head>span{white-space:nowrap}
.lg :focus-visible{outline:2px solid var(--cm-accent,var(--accent));outline-offset:1px}
`;
const EYE = '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true"><path d="M2 12s4-7 10-7 10 7 10 7-4 7-10 7-10-7-10-7Z"/><circle cx="12" cy="12" r="3"/>';
const GRID = '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true"><path d="M8 3v18M16 3v18M3 8h18M3 16h18"/></svg>';

/* get() -> the working frame's guides; set(list) stores them. Call sync() whenever frames change. */
export function mountLayoutGuides(host, { get, set }) {
  const open = new Set();
  const root = document.createElement('div');
  root.className = 'lg';
  host.appendChild(root);

  const field = (i, key, label, value, attrs = '') =>
    `<label class="lg-field"><span>${label}</span><input data-k="${key}" data-i="${i}" value="${value}" ${attrs}></label>`;
  const body = (g, i) => `<div class="lg-body">
    ${g.type === 'grid' ? field(i, 'size', 'Size', g.size, 'type="number" min="1" max="1000"')
      : field(i, 'count', 'Count', g.count, 'type="number" min="1" max="100"') + field(i, 'margin', 'Margin', g.margin, 'type="number" min="0"') + field(i, 'gutter', 'Gutter', g.gutter, 'type="number" min="0"')}
    <div class="lg-field"><span>Color</span><input type="color" data-k="color" data-i="${i}" value="${g.color}" aria-label="Guide colour"><input type="number" data-k="alpha" data-i="${i}" min="0" max="100" value="${Math.round(g.alpha * 100)}" aria-label="Guide opacity, percent">%</div>
  </div>`;
  const label = (g) => (g.type === 'grid' ? `Grid ${g.size}px` : `${g.type === 'columns' ? 'Columns' : 'Rows'} ${g.count}`);

  function sync() {
    const list = get(), at = root.contains(document.activeElement) ? document.activeElement.dataset : null;
    const focus = at && at.k ? `[data-k="${at.k}"][data-i="${at.i}"]` : null;
    root.innerHTML = `<style>${CSS}</style>
      <div class="lg-head"><span>Layout guide</span><button type="button" data-k="add" data-i="0" aria-label="Add layout guide" title="Add layout guide" ${list.length >= MAX_GUIDES ? 'disabled' : ''}>+</button></div>
      ${list.map((g, i) => `<div class="lg-row">
        <button type="button" data-k="open" data-i="${i}" aria-expanded="${open.has(i)}" aria-label="Guide settings" title="Guide settings">${GRID}</button>
        <select data-k="type" data-i="${i}" aria-label="Guide type">${GUIDE_TYPES.map(([t, n]) => `<option value="${t}" ${t === g.type ? 'selected' : ''}>${t === g.type ? label(g) : n}</option>`).join('')}</select>
        <button type="button" data-k="visible" data-i="${i}" aria-pressed="${g.visible}" aria-label="${g.visible ? 'Hide' : 'Show'} guide" title="${g.visible ? 'Hide' : 'Show'} guide">${EYE}${g.visible ? '' : '<path d="M3 3l18 18"/>'}</svg></button>
        <button type="button" data-k="remove" data-i="${i}" aria-label="Remove guide" title="Remove guide">−</button>
      </div>${open.has(i) ? body(g, i) : ''}`).join('')}`;
    if (focus) root.querySelector(focus)?.focus();
  }

  const apply = (list) => { set(list); sync(); };
  root.addEventListener('click', (e) => {
    const b = e.target.closest('button');
    if (!b) return;
    const list = get(), i = +b.dataset.i, k = b.dataset.k;
    if (k === 'add') { open.add(list.length); apply([...list, normalizeGuide()]); }
    else if (k === 'open') { if (!open.delete(i)) open.add(i); sync(); }
    else if (k === 'visible') apply(list.map((g, n) => (n === i ? { ...g, visible: !g.visible } : g)));
    else if (k === 'remove') { open.clear(); apply(list.filter((_, n) => n !== i)); }
  });
  root.addEventListener('change', (e) => {
    const { k, i } = e.target.dataset;
    if (!k) return;
    const v = k === 'alpha' ? (e.target.value === '' ? '' : e.target.value / 100) : e.target.value;
    apply(get().map((g, n) => (n === +i ? normalizeGuide({ ...g, [k]: v }) : g)));
  });
  root.addEventListener('keydown', (e) => e.stopPropagation());   // typing here must not trigger tool shortcuts
  sync();
  return { sync, destroy: () => root.remove() };
}
