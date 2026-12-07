/* Auto layout (Figma's): a group that arranges its own members in a row or a column, with a gap, padding,
   alignment and Hug / Fixed sizing. The group keeps its settings on `al`; a background rectangle member
   (role 'al-bg') gives it its size, fill and corner radius. This file holds the rules, the layout maths,
   applying them to a fabric group, and the panel both shells mount. */
export const AL_BG = 'al-bg';

const num = (v, min, max, fallback) => (Number.isFinite(+v) && v !== '' && v !== null ? Math.min(max, Math.max(min, +v)) : fallback);
const unit = (v) => (v === 0.5 || v === 1 ? v : 0);
const limit = (v) => (v === null || v === undefined || v === '' || !Number.isFinite(+v) ? null : Math.min(16000, Math.max(1, +v)));

export function normalizeAutoLayout(a = {}) {
  const p = a.padding || {};
  return {
    dir: a.dir === 'column' || a.dir === 'grid' ? a.dir : 'row',
    cols: Math.round(num(a.cols, 1, 50, 2)),   // grid: columns; rows follow from the items
    rows: Math.round(num(a.rows, 0, 200, 0)),  // grid: at least this many rows (0 = as needed)
    baseline: !!a.baseline,                    // a row lines its text up on the first baseline
    strokes: a.strokes !== false,              // whether members' borders count in their size
    gap: num(a.gap, -4000, 4000, 10),   // negative: items overlap
    autoGap: !!a.autoGap,                // spread the items out (space between) instead of using `gap`
    wrap: !!a.wrap, crossGap: a.crossGap === null || a.crossGap === undefined || a.crossGap === '' ? null : num(a.crossGap, -4000, 4000, 10),
    minW: limit(a.minW), maxW: limit(a.maxW), minH: limit(a.minH), maxH: limit(a.maxH),
    stack: a.stack === 'first' ? 'first' : 'last',   // which item is drawn on top when they overlap
    clip: !!a.clip,
    padding: { t: num(p.t, 0, 4000, 16), r: num(p.r, 0, 4000, 16), b: num(p.b, 0, 4000, 16), l: num(p.l, 0, 4000, 16) },
    // where the content sits: 0 start, 0.5 centre, 1 end
    alignX: unit(a.alignX), alignY: unit(a.alignY),
    sizeW: a.sizeW === 'fixed' ? 'fixed' : 'hug', sizeH: a.sizeH === 'fixed' ? 'fixed' : 'hug',
    w: num(a.w, 1, 16000, 100), h: num(a.h, 1, 16000, 100),
    fill: /^#[0-9a-f]{6}$/i.test(a.fill) ? a.fill.toLowerCase() : null,
    radius: num(a.radius, 0, 4000, 0),
  };
}

const clamp = (v, min, max) => Math.max(min ?? -Infinity, Math.min(max ?? Infinity, v));

/* sizes: [{w, h, fillW, fillH}] in flow order. Returns the container size, and each item's centre (from
   the container's top-left) and size. A frame is never smaller than its padding; min / max limits apply
   to it. With `wrap`, items move to a new row (or column) when the next one wouldn't fit. A child set to
   Fill takes the room left over on its line (all of the line when wrapping), and its parent can no longer
   Hug that way: callers fix the parent's size on that axis first (see applyAutoLayout). */
export function computeAutoLayout(layout, sizes) {
  const al = normalizeAutoLayout(layout);
  if (al.dir === 'grid') return computeGrid(al, sizes);
  const row = al.dir === 'row', { t, r, b, l } = al.padding;
  const fillMain = (s) => (row ? s.fillW : s.fillH), fillCross = (s) => (row ? s.fillH : s.fillW);
  const main = (s) => (row ? s.w : s.h), cross = (s) => (row ? s.h : s.w);
  const padMain = row ? l + r : t + b, padCross = row ? t + b : l + r;
  const startMain = row ? l : t, startCross = row ? t : l;
  const alignMain = row ? al.alignX : al.alignY, alignCross = row ? al.alignY : al.alignX;
  const axis = (m) => (row === m ? { mode: al.sizeW, size: al.w, min: al.minW, max: al.maxW } : { mode: al.sizeH, size: al.h, min: al.minH, max: al.maxH });
  const M = axis(true), C = axis(false);
  const spacing = al.autoGap ? 0 : al.gap;
  const run = (list) => list.reduce((n, s) => n + main(s), 0) + spacing * Math.max(0, list.length - 1);

  // along the flow
  const outerMain = Math.max(clamp(M.mode === 'hug' ? padMain + run(sizes) : M.size, M.min, M.max), padMain);
  const innerMain = outerMain - padMain;
  const lines = [];
  for (const s of sizes) {
    const line = lines[lines.length - 1], wide = al.wrap && fillMain(s) ? { ...s, [row ? 'w' : 'h']: innerMain } : s;
    if (line && (!al.wrap || run([...line, wide]) <= innerMain + 0.01)) line.push(wide);
    else lines.push([wide]);
  }
  // across it
  // on baselines, a line is as tall as the highest ascent plus the deepest descent
  const onBase = al.baseline && row;
  const ascent = lines.map((line) => line.reduce((n, s) => Math.max(n, s.base ?? s.h), 0));
  const natural = lines.map((line, i) => line.reduce((n, s) => Math.max(n, onBase ? ascent[i] - (s.base ?? s.h) + s.h : cross(s)), 0));
  const between = al.crossGap ?? al.gap;
  const stacked = natural.reduce((n, v) => n + v, 0) + between * Math.max(0, lines.length - 1);
  const outerCross = Math.max(clamp(C.mode === 'hug' ? padCross + stacked : C.size, C.min, C.max), padCross);
  const innerCross = outerCross - padCross;

  const centers = [], out = [];
  let across = startCross + (al.wrap ? (innerCross - stacked) * alignCross : 0);
  lines.forEach((line, n) => {
    // a single line has the whole frame to align within
    const room = al.wrap ? natural[n] : innerCross;
    const filling = al.wrap ? 0 : line.filter(fillMain).length;
    const share = filling ? Math.max(1, (innerMain - spacing * (line.length - 1) - line.reduce((v, s) => v + (fillMain(s) ? 0 : main(s)), 0)) / filling) : 0;
    const sized = line.map((s) => {
      const m = filling && fillMain(s) ? share : main(s), c = fillCross(s) ? Math.max(1, room) : cross(s);
      return row ? { w: m, h: c } : { w: c, h: m };
    });
    const used = sized.reduce((v, s) => v + main(s), 0);
    const gap = al.autoGap ? (line.length > 1 ? Math.max(0, (innerMain - used) / (line.length - 1)) : 0) : al.gap;
    const total = used + gap * (line.length - 1);
    let at = startMain + (al.autoGap && line.length > 1 ? 0 : (innerMain - total) * alignMain);
    sized.forEach((s, k) => {
      const off = onBase ? across + (room - natural[n]) * alignCross + ascent[n] - (line[k].base ?? line[k].h) : across + (room - cross(s)) * alignCross;
      centers.push(row ? { x: at + s.w / 2, y: off + s.h / 2 } : { x: off + s.w / 2, y: at + s.h / 2 });
      out.push(s);
      at += main(s) + gap;
    });
    across += room + between;
  });
  return { w: row ? outerMain : outerCross, h: row ? outerCross : outerMain, centers, sizes: out };
}

/* Where each item sits in a grid: in order, left to right then down, skipping cells a span already took.
   sizes may carry colSpan / rowSpan. */
export function placeInGrid(cols, sizes) {
  const taken = new Set();
  let at = 0;
  return sizes.map((s) => {
    const cw = Math.min(cols, Math.max(1, s.colSpan || 1)), rh = Math.max(1, s.rowSpan || 1);
    for (;; at++) {
      const c = at % cols, r = Math.floor(at / cols);
      const free = c + cw <= cols && Array.from({ length: rh }, (_, y) => Array.from({ length: cw }, (_, x) => !taken.has(`${r + y}:${c + x}`))).flat().every(Boolean);
      if (free) {
        for (let y = 0; y < rh; y++) for (let x = 0; x < cw; x++) taken.add(`${r + y}:${c + x}`);
        return { col: c, row: r, colSpan: cw, rowSpan: rh };
      }
    }
  });
}

/* Grid: `cols` columns, rows added as needed. Hugging, each column is as wide as its widest item; at a
   fixed width the columns share it equally. Rows are as tall as their content (or share a fixed height).
   `cells` are every cell as [x, y, w, h] from the top-left, for drawing the empty ones. */
function computeGrid(al, sizes) {
  const { t, r, b, l } = al.padding, cols = al.cols;
  const gx = Math.max(0, al.gap), gy = Math.max(0, al.crossGap ?? al.gap);
  const places = placeInGrid(cols, sizes);
  const rows = Math.max(1, al.rows, ...places.map((p) => p.row + p.rowSpan));
  const sum = (list) => list.reduce((n, v) => n + v, 0);
  // natural track sizes: from single-cell items, then widen for spans that still don't fit
  const natural = (count, at, span, size, fill, gap) => {
    const track = Array(count).fill(0);
    const wanted = (i) => (sizes[i][fill] ? 0 : sizes[i][size]);
    places.forEach((p, i) => { if (p[span] === 1) track[p[at]] = Math.max(track[p[at]], wanted(i)); });
    places.forEach((p, i) => {
      if (p[span] === 1) return;
      const short = wanted(i) - sum(track.slice(p[at], p[at] + p[span])) - gap * (p[span] - 1);
      if (short > 0) for (let k = 0; k < p[span]; k++) track[p[at] + k] += short / p[span];
    });
    return track;
  };
  const colNatural = natural(cols, 'col', 'colSpan', 'w', 'fillW', gx), rowNatural = natural(rows, 'row', 'rowSpan', 'h', 'fillH', gy);
  const w = Math.max(clamp(al.sizeW === 'hug' ? l + r + sum(colNatural) + gx * (cols - 1) : al.w, al.minW, al.maxW), l + r);
  const h = Math.max(clamp(al.sizeH === 'hug' ? t + b + sum(rowNatural) + gy * (rows - 1) : al.h, al.minH, al.maxH), t + b);
  const share = (total, count, gap) => Math.max(1, (total - gap * (count - 1)) / count);
  const colW = al.sizeW === 'hug' ? colNatural : Array(cols).fill(share(w - l - r, cols, gx));
  const rowH = al.sizeH === 'hug' ? rowNatural : Array(rows).fill(share(h - t - b, rows, gy));
  const start = (track, i, gap) => sum(track.slice(0, i)) + gap * i;
  const rect = (col, row, cw, rh) => [l + start(colW, col, gx), t + start(rowH, row, gy), sum(colW.slice(col, col + cw)) + gx * (cw - 1), sum(rowH.slice(row, row + rh)) + gy * (rh - 1)];
  const centers = [], out = [];
  places.forEach((p, i) => {
    const [x, y, cw, ch] = rect(p.col, p.row, p.colSpan, p.rowSpan), s = sizes[i];
    const iw = s.fillW ? Math.max(1, cw) : s.w, ih = s.fillH ? Math.max(1, ch) : s.h;
    out.push({ w: iw, h: ih });
    centers.push({ x: x + (cw - iw) * al.alignX + iw / 2, y: y + (ch - ih) * al.alignY + ih / 2 });
  });
  const cells = [];
  for (let row = 0; row < rows; row++) for (let col = 0; col < cols; col++) cells.push(rect(col, row, 1, 1));
  return { w, h, centers, sizes: out, cells, places };
}

/* How far below an item's top its first line of text sits (undefined for anything but text: those sit
   on the baseline with their bottom edge). */
function baselineOf(o) {
  if (!/text/.test(o.type)) return undefined;
  return o.fontSize * (o._fontSizeMult || 1.13) * (1 - (o._fontSizeFraction || 0.222)) * Math.abs(o.scaleY || 1);
}
/* A member's size for layout: without its border when the frame says borders don't count. */
function layoutSize(o, al) {
  const s = sizeOf(o);
  if (al.strokes || !o.stroke || !o.strokeWidth) return s;
  return { w: Math.max(1, s.w - o.strokeWidth * Math.abs(o.scaleX || 1)), h: Math.max(1, s.h - o.strokeWidth * Math.abs(o.scaleY || 1)) };
}

export const isAutoLayout = (o) => !!o && o.type === 'group' && !!o.al;

/* Makes a member `w` × `h` (null leaves that way alone), in the way that suits what it is: text re-wraps,
   shapes change their geometry, an auto layout child re-arranges, anything else scales. */
function resizeMember(fabric, o, w, h) {
  const extra = o.stroke && o.strokeWidth ? o.strokeWidth : 0;
  if (o.al) {
    o.al = { ...o.al, ...(w != null && { sizeW: 'fixed', w }), ...(h != null && { sizeH: 'fixed', h }) };
    applyAutoLayout(fabric, o);
    return;
  }
  if (w != null) {
    if (o.type === 'textbox') o.set({ scaleX: 1, scaleY: 1, width: w });
    else if (o.type === 'rect' || o.type === 'triangle') o.set({ scaleX: 1, width: Math.max(1, w - extra) });
    else if (o.type === 'ellipse') o.set({ scaleX: 1, rx: Math.max(0.5, (w - extra) / 2), width: Math.max(1, w - extra) });
    else o.set({ scaleX: Math.max(1, w - extra) / (o.width || 1) });
    if (o.type === 'textbox' && o.initDimensions) o.initDimensions();
  }
  // text has the height its words need
  if (h != null && !/text/.test(o.type)) {
    if (o.type === 'rect' || o.type === 'triangle') o.set({ scaleY: 1, height: Math.max(1, h - extra) });
    else if (o.type === 'ellipse') o.set({ scaleY: 1, ry: Math.max(0.5, (h - extra) / 2), height: Math.max(1, h - extra) });
    else o.set({ scaleY: Math.max(1, h - extra) / (o.height || 1) });
  }
  o.dirty = true;
}

/* A member's size as its parent sees it: stroke, scale and rotation included. */
export function sizeOf(o) {
  const d = o._getTransformedDimensions(), a = ((o.angle || 0) * Math.PI) / 180, c = Math.abs(Math.cos(a)), s = Math.abs(Math.sin(a));
  return { w: d.x * c + d.y * s, h: d.x * s + d.y * c };
}

/* Re-arranges one auto layout group in place. Its top-left corner stays where it is. */
export function applyAutoLayout(fabric, g) {
  let bg = g._objects.find((o) => o.role === AL_BG);
  if (!bg) {
    bg = new fabric.Rect({ originX: 'center', originY: 'center', left: 0, top: 0, width: g.width, height: g.height, strokeWidth: 0 });
    bg.set({ role: AL_BG, name: 'Background', group: g });
    g._objects.unshift(bg);
  } else if (g._objects[0] !== bg) {   // "send to back" and the like can't put a member under the background
    g._objects.splice(g._objects.indexOf(bg), 1);
    g._objects.unshift(bg);
  }
  const al = normalizeAutoLayout(g.al);
  // a corner-handle resize means "make it this big", not "stretch the contents"
  const sx = Math.abs(g.scaleX || 1), sy = Math.abs(g.scaleY || 1);
  if (Math.abs(sx - 1) > 1e-3) { al.sizeW = 'fixed'; al.w = Math.round(bg.width * sx); }
  if (Math.abs(sy - 1) > 1e-3) { al.sizeH = 'fixed'; al.h = Math.round(bg.height * sy); }

  // where the background's top-left is now (members may have been put back around it)
  const topLeft = new fabric.Point(bg.left - (bg.originX === 'center' ? bg.width / 2 : 0), bg.top - (bg.originY === 'center' ? bg.height / 2 : 0));
  // in the parent's coordinates (its own matrix), which is what setPositionByOrigin below expects
  const anchor = fabric.util.transformPoint(topLeft, g.calcOwnMatrix());

  const items = g._objects.filter((o) => o.role !== AL_BG && o.visible !== false && !o.alAbsolute);
  // members that ignore the layout keep their place relative to the frame's top-left
  const oldW = bg.width, oldH = bg.height;
  const free = g._objects.filter((o) => o.alAbsolute).map((o) => ({ o, dx: o.getCenterPoint().x - topLeft.x, dy: o.getCenterPoint().y - topLeft.y }));
  // wrapping and Auto gap need a set length to work within
  const mainKey = al.dir === 'row' ? ['sizeW', 'w', 'width', 'maxW'] : ['sizeH', 'h', 'height', 'maxH'];
  if ((al.autoGap || (al.wrap && al[mainKey[3]] === null)) && al[mainKey[0]] === 'hug') { al[mainKey[0]] = 'fixed'; al[mainKey[1]] = Math.round(bg[mainKey[2]]); }
  const measure = () => items.map((o) => ({ ...layoutSize(o, al), base: baselineOf(o), fillW: o.alW === 'fill', fillH: o.alH === 'fill',
    colSpan: o.alColSpan, rowSpan: o.alRowSpan }));
  // a Fill child means this frame can't Hug that way: it keeps the size it has now
  if (al.sizeW === 'hug' && items.some((o) => o.alW === 'fill')) { al.sizeW = 'fixed'; al.w = Math.round(bg.width); }
  if (al.sizeH === 'hug' && items.some((o) => o.alH === 'fill')) { al.sizeH = 'fixed'; al.h = Math.round(bg.height); }
  const wanted = computeAutoLayout(al, measure()).sizes;
  items.forEach((o, i) => { if (o.alW === 'fill' || o.alH === 'fill') resizeMember(fabric, o, o.alW === 'fill' ? wanted[i].w : null, o.alH === 'fill' ? wanted[i].h : null); });
  const { w, h, centers } = computeAutoLayout(al, measure().map((s) => ({ ...s, fillW: false, fillH: false })));
  g.set({ scaleX: 1, scaleY: 1, width: w, height: h, strokeWidth: 0 });
  bg.set({ width: w, height: h, scaleX: 1, scaleY: 1, angle: 0, originX: 'center', originY: 'center', left: 0, top: 0, rx: al.radius, ry: al.radius,
    fill: al.fill || 'rgba(0,0,0,0)', stroke: null });
  items.forEach((o, i) => {
    o.setPositionByOrigin(new fabric.Point(centers[i].x - w / 2, centers[i].y - h / 2), 'center', 'center');
    o.setCoords();
  });
  // pinned to an edge or the middle (constraints): keep that distance as the frame changes size
  const moved = (pin, grew) => (pin === 'end' ? grew : pin === 'center' ? grew / 2 : 0);
  free.forEach(({ o, dx, dy }) => {
    o.setPositionByOrigin(new fabric.Point(dx + moved(o.alPin?.h, w - oldW) - w / 2, dy + moved(o.alPin?.v, h - oldH) - h / 2), 'center', 'center');
    o.setCoords();
  });
  g.objectCaching = false;   // an ignoring member may stick out past the frame; a cache would cut it off
  g.setPositionByOrigin(anchor, 'left', 'top');
  g.al = { ...al, w: al.sizeW === 'fixed' ? al.w : Math.round(w), h: al.sizeH === 'fixed' ? al.h : Math.round(h) };
  g.dirty = true;
  g.setCoords();
}

/* Teaches fabric's groups to draw an auto layout frame: "first item on top" and "clip content". */
export function installAutoLayoutRender(fabric) {
  const proto = fabric.Group.prototype;
  if (proto._alRender) return;
  proto._alRender = true;
  // not cached: a member may stick out past the frame, and a cache would cut it off
  const caches = proto.shouldCache;
  proto.shouldCache = function (...args) {
    if (!this.al) return caches.call(this, ...args);
    this.objectCaching = false;
    this.ownCaching = false;
    return false;
  };
  const plain = proto.drawObject;
  proto.drawObject = function (ctx, ...rest) {
    const al = this.al;
    if (!al || (!al.clip && al.stack !== 'first')) return plain.call(this, ctx, ...rest);
    const [bg, ...others] = this._objects;
    const draw = (o) => { o.canvas = this.canvas; o.render(ctx); };
    this._renderBackground(ctx);
    if (bg) draw(bg);
    ctx.save();
    if (al.clip) {
      const w = this.width, h = this.height, r = Math.min(al.radius || 0, w / 2, h / 2);
      ctx.beginPath();
      ctx.moveTo(-w / 2 + r, -h / 2);
      ctx.arcTo(w / 2, -h / 2, w / 2, h / 2, r); ctx.arcTo(w / 2, h / 2, -w / 2, h / 2, r);
      ctx.arcTo(-w / 2, h / 2, -w / 2, -h / 2, r); ctx.arcTo(-w / 2, -h / 2, w / 2, -h / 2, r);
      ctx.closePath();
      ctx.clip();
    }
    (al.stack === 'first' ? others.slice().reverse() : others).forEach(draw);
    ctx.restore();
    this._drawClipPath?.(ctx, this.clipPath);
  };
}

/* Every auto layout group under `objects`, innermost first, so a parent measures its children's new size. */
export function relayoutAll(fabric, objects) {
  for (const o of objects) {
    if (o.type !== 'group') continue;
    relayoutAll(fabric, o._objects);
    if (o.al && !(o.group && o.group.type === 'activeSelection')) applyAutoLayout(fabric, o);
  }
}

/* "Suggest auto layout": layers that share a band of height form a row; the rows stack in a column.
   boxes: [{left, top, width, height}] -> rows of indices, top to bottom, each left to right. */
export function suggestRows(boxes) {
  const order = boxes.map((_, i) => i).sort((a, b) => boxes[a].top - boxes[b].top);
  const rows = [];
  for (const i of order) {
    const mid = boxes[i].top + boxes[i].height / 2;
    const row = rows.find((r) => mid >= r.top && mid <= r.bottom);
    if (row) { row.items.push(i); row.top = Math.min(row.top, boxes[i].top); row.bottom = Math.max(row.bottom, boxes[i].top + boxes[i].height); }
    else rows.push({ items: [i], top: boxes[i].top, bottom: boxes[i].top + boxes[i].height });
  }
  return rows.map((r) => r.items.sort((a, b) => boxes[a].left - boxes[b].left));
}

/* Flow order and a starting gap for layers that are about to be wrapped: sorted along whichever way
   they're spread out, with their average spacing. boxes: [{left, top, width, height}] */
export function guessFlow(boxes, forced) {
  const spread = (k) => Math.max(...boxes.map((b) => b[k])) - Math.min(...boxes.map((b) => b[k]));
  const dir = forced || (boxes.length < 2 || spread('left') >= spread('top') ? 'row' : 'column');
  const [pos, len] = dir === 'row' ? ['left', 'width'] : ['top', 'height'];
  const order = boxes.map((_, i) => i).sort((a, b) => boxes[a][pos] - boxes[b][pos]);
  const gaps = order.slice(1).map((i, n) => boxes[i][pos] - (boxes[order[n]][pos] + boxes[order[n]][len]));
  const gap = gaps.length ? Math.max(0, Math.round(gaps.reduce((a, b) => a + b, 0) / gaps.length)) : 10;
  return { dir, order, gap };
}

const CSS = `
.al{font-size:11.5px;color:var(--cm-ink,var(--ink));margin:0 0 12px}
.al button,.al input,.al select{font:inherit;color:inherit;border:0;margin:0;border-radius:6px;background:var(--cm-ctl,var(--ctl));box-sizing:border-box}
.al button{cursor:pointer}
.al .al-head{display:flex;align-items:center;justify-content:space-between;font-weight:600;margin-bottom:6px}
.al .al-icon{flex:0 0 26px;width:26px;height:26px;min-height:0;padding:0;display:grid;place-items:center;background:transparent;font-size:15px;line-height:1}
.al .al-icon:hover,.al .al-icon[aria-pressed=true]{background:var(--cm-ctl,var(--ctl))}
.al .al-two{display:grid;grid-template-columns:1fr 1fr;gap:6px;margin-bottom:6px}
.al .al-flow{display:flex;gap:2px;padding:2px;border-radius:7px;background:var(--cm-ctl,var(--ctl));margin-bottom:6px}
.al .al-flow button{flex:1;height:26px;min-height:0;padding:0;background:transparent;display:grid;place-items:center}
.al .al-flow button[aria-pressed=true]{background:var(--cm-seg-on,var(--panel))}
.al label{display:flex;align-items:center;gap:6px;height:30px;padding:0 8px;border-radius:6px;background:var(--cm-ctl,var(--ctl))}
.al label>span{color:var(--cm-dim-2,var(--dim-2));flex:none;min-width:12px}
.al label input{width:100%;min-width:0;height:26px;padding:0;background:transparent}
.al label select{flex:none;width:auto;height:24px;min-height:0;padding:0 2px;font-size:11px;background:transparent;cursor:pointer}
.al .al-grid{display:grid;grid-template-columns:repeat(3,1fr);padding:3px;border-radius:6px;background:var(--cm-ctl,var(--ctl))}
.al .al-grid button{height:18px;min-height:0;padding:0;background:transparent;display:grid;place-items:center}
.al .al-grid button::before{content:'';width:3px;height:3px;border-radius:2px;background:var(--cm-dim-2,var(--dim-2))}
.al .al-grid button:hover::before{width:10px;height:10px;background:color-mix(in srgb,var(--cm-accent,var(--accent)) 45%,transparent)}
.al .al-grid button[aria-pressed=true]::before{width:10px;height:10px;background:var(--cm-accent,var(--accent))}
.al label input[type=number]{flex:1 1 0;width:0;padding:0;margin:0;border:0;background:transparent;-moz-appearance:textfield}
.al label input[type=number]::-webkit-inner-spin-button{display:none}
.al .al-two label select{flex:0 0 62px;width:62px;height:24px!important;min-height:0;margin:0;padding:0 0 0 2px!important;border:0;line-height:normal;text-indent:0;font-size:11px;color:var(--cm-ink,var(--ink));background:transparent none;appearance:auto;-webkit-appearance:menulist}
.al input[type=color]{width:22px;height:22px;min-height:0;padding:0;flex:none;cursor:pointer;background:transparent}
.al .al-flow .al-wrap{flex:0 0 34px;margin-left:4px}
.al .al-check{height:26px;background:transparent;padding:0;gap:8px;cursor:pointer}
.al .al-check input{width:14px;height:14px;min-height:0;margin:0;flex:none}
.al .al-check span{color:inherit}
.al .al-add{width:100%;height:30px;min-height:0}
.al :focus-visible{outline:2px solid var(--cm-accent,var(--accent));outline-offset:1px}
`;
const icon = (d) => `<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${d}"/></svg>`;
const WRAP = 'M4 6h16M4 12h13a3 3 0 0 1 0 6h-4m0 0 2-2m-2 2 2 2M4 18h4';
/* "10" all four, "10,20" top/bottom then left/right, "1,2,3,4" top, right, bottom, left (Figma's shorthand). */
export function parsePadding(text) {
  const v = String(text).split(/[,\s]+/).filter(Boolean).map(Number);
  if (!v.length || v.length > 4 || v.some((n) => !Number.isFinite(n) || n < 0)) return null;
  const [t, r = t, b = t, l = r] = v;
  return { t, r, b, l };
}
const GRID_ICON = 'M4 4h6v6H4zM14 4h6v6h-6zM4 14h6v6H4zM14 14h6v6h-6z';
const FLOW = [['grid', 'Grid', GRID_ICON], ['column', 'Vertical', 'M6 4h6v6H6zM6 14h6v6H6zM18 5v14m0 0-2.5-3m2.5 3 2.5-3'], ['row', 'Horizontal', 'M4 6h6v6H4zM14 6h6v6h-6zM5 18h14m0 0-3-2.500m3 2.5-3 2.5']];

/* get() -> null (nothing selected), {al: null} (can be wrapped) or {al, w, h}. */
export function mountAutoLayout(host, { get, set, add, remove, setChild, suggest, preview = () => {}, canvas }) {
  const root = document.createElement('div');
  root.className = 'al';
  host.appendChild(root);
  let sides = false, limits = false;

  const field = (key, label, value, extra = '', min = 'min="0"', hint = '') => `<label title="${extra}"><span>${label}</span><input data-k="${key}" type="number" ${min} value="${value ?? ''}" placeholder="${hint}" aria-label="${extra || label}"></label>`;
  // padding fields are text, so "10,20,30,40" can be typed into any of them
  const pad = (key, label, value, extra) => `<label title="${extra}. Or type top, right, bottom, left"><span>${label}</span><input data-k="${key}" type="text" inputmode="numeric" value="${value}" aria-label="${extra}"></label>`;
  const check = (key, text, on) => `<label class="al-check"><input type="checkbox" data-k="${key}" ${on ? 'checked' : ''}><span>${text}</span></label>`;
  const name = (label) => (label === 'W' ? 'Width' : 'Height');
  const options = (list, now) => list.map(([v, text]) => `<option value="${v}" ${now === v ? 'selected' : ''}>${text}</option>`).join('');
  const size = (key, label, mode, value, modes) => `<label><span>${label}</span><input data-k="${key}" type="number" min="1" value="${Math.round(value)}" aria-label="${name(label)}" ${modes ? '' : 'readonly'}>
    <select data-k="${key}-mode" aria-label="${name(label)} sizing">${options(modes || [['fixed', 'Fixed'], ['fill', 'Fill']], mode)}</select></label>`;
  const HUG = [['hug', 'Hug'], ['fixed', 'Fixed']];
  /* inside another auto layout frame, "Fill" is offered too */
  const modes = (info) => (info.child ? [...HUG, ['fill', 'Fill']] : HUG);
  const pinned = (key, label, list, now) => `<label><span>${label}</span><select data-k="${key}" aria-label="${label === '↔' ? 'Horizontal' : 'Vertical'} constraint" style="flex:1">${options(list, now)}</select></label>`;
  const inChild = (info) => {
    const c = info.child;
    return `<div class="al-head"><span>In auto layout</span></div><div class="al-two">${size('cw', 'W', c.fillW ? 'fill' : 'fixed', info.w)}${size('ch', 'H', c.fillH ? 'fill' : 'fixed', info.h)}</div>
      ${c.grid && !c.absolute ? `<div class="al-two">${field('colSpan', 'Span ↔', c.colSpan, 'Column span', 'min="1"')}${field('rowSpan', 'Span ↕', c.rowSpan, 'Row span', 'min="1"')}</div>` : ''}
      ${check('absolute', 'Ignore auto layout', c.absolute)}
      ${c.absolute ? `<div class="al-two">${pinned('pinH', '↔', [['start', 'Left'], ['center', 'Centre'], ['end', 'Right']], c.pin.h)}${pinned('pinV', '↕', [['start', 'Top'], ['center', 'Centre'], ['end', 'Bottom']], c.pin.v)}</div>` : ''}`;
  };

  function sync() {
    const info = get();
    const focus = root.contains(document.activeElement) && document.activeElement.dataset.k;
    root.hidden = !info;
    if (!info) { root.innerHTML = ''; return; }
    const al = info.al;
    if (!al) {
      root.innerHTML = `<style>${CSS}</style>${info.child ? inChild(info) : ''}${info.suggest ? '<button type="button" class="al-add" data-k="suggest" title="Suggest auto layout (Ctrl+Shift+A)" style="margin-bottom:6px">Suggest auto layout</button>' : ''}<div class="al-head"><span>Auto layout</span><button type="button" class="al-icon" data-k="add" aria-label="Add auto layout" title="Add auto layout (Shift+A)">+</button></div>`;
      return;
    }
    const p = al.padding;
    const split = sides || p.l !== p.r || p.t !== p.b;   // a pair of fields can't show two different sides
    root.innerHTML = `<style>${CSS}</style>
      <div class="al-head"><span>Auto layout</span><button type="button" class="al-icon" data-k="remove" aria-label="Remove auto layout" title="Remove auto layout (Option+Shift+A)">−</button></div>
      <div class="al-flow" role="group" aria-label="Direction">${FLOW.map(([d, name, path]) => `<button type="button" data-k="dir-${d}" data-dir="${d}" aria-pressed="${al.dir === d}" aria-label="${name}" title="${name}">${icon(path)}</button>`).join('')}<button type="button" class="al-wrap" data-k="wrap" aria-pressed="${al.wrap}" aria-label="Wrap" title="Wrap onto new lines" ${al.dir === 'grid' ? 'disabled' : ''}>${icon(WRAP)}</button></div>
      <div class="al-two">${size('w', 'W', info.child?.fillW ? 'fill' : al.sizeW, info.w, modes(info))}${size('h', 'H', info.child?.fillH ? 'fill' : al.sizeH, info.h, modes(info))}</div>
      <div class="al-two">
        <div class="al-grid" role="group" aria-label="Alignment">${[0, 0.5, 1].flatMap((y, i) => [0, 0.5, 1].map((x, j) => `<button type="button" data-k="a-${i}${j}" data-x="${x}" data-y="${y}" aria-pressed="${al.alignX === x && al.alignY === y}" aria-label="Align ${['top', 'middle', 'bottom'][i]} ${['left', 'centre', 'right'][j]}"></button>`)).join('')}</div>
        <div>${al.dir === 'grid' ? `${field('cols', 'Cols', al.cols, 'Columns', 'min="1"')}<div style="height:4px"></div>${field('rows', 'Rows', al.rows || '', 'Rows', 'min="1"', 'Auto')}<div style="height:4px"></div>` : ''}${al.autoGap && al.dir !== 'grid' ? '' : field('gap', 'Gap', al.gap, 'Gap between items', '')}${al.wrap || al.dir === 'grid' ? `<div style="height:4px"></div>${field('crossGap', al.dir === 'row' ? 'Rows' : 'Cols', al.crossGap, al.dir === 'row' ? 'Gap between rows' : 'Gap between columns', '', String(al.gap))}` : ''}
          ${al.dir === 'grid' ? '' : check('autoGap', 'Auto gap', al.autoGap)}</div>
      </div>
      <div class="al-head"><span style="font-weight:400">Min and max size</span><button type="button" class="al-icon" data-k="limits" aria-expanded="${limits || [al.minW, al.maxW, al.minH, al.maxH].some((v) => v !== null)}" aria-label="Min and max size">${icon('M4 5v14M20 5v14M8 12h8')}</button></div>
      ${limits || [al.minW, al.maxW, al.minH, al.maxH].some((v) => v !== null)
        ? `<div class="al-two">${field('minW', 'Min W', al.minW, 'Min width', 'min="1"', '–')}${field('maxW', 'Max W', al.maxW, 'Max width', 'min="1"', '–')}${field('minH', 'Min H', al.minH, 'Min height', 'min="1"', '–')}${field('maxH', 'Max H', al.maxH, 'Max height', 'min="1"', '–')}</div>` : ''}
      ${split
        ? `<div class="al-two">${pad('pl', 'L', p.l, 'Padding left')}${pad('pt', 'T', p.t, 'Padding top')}${pad('pr', 'R', p.r, 'Padding right')}${pad('pb', 'B', p.b, 'Padding bottom')}</div>`
        : `<div class="al-two">${pad('px', '↔', p.l, 'Padding left and right')}${pad('py', '↕', p.t, 'Padding top and bottom')}</div>`}
      <div class="al-head"><span style="font-weight:400">Padding per side</span><button type="button" class="al-icon" data-k="sides" aria-pressed="${split}" aria-label="Padding per side">${icon('M8 4h8M8 20h8M4 8v8M20 8v8')}</button></div>
      <div class="al-two">
        <label><input type="color" data-k="fill" value="${al.fill || '#ffffff'}" aria-label="Background colour"><span>${al.fill ? al.fill.slice(1).toUpperCase() : 'No fill'}</span>${al.fill ? '<button type="button" class="al-icon" data-k="nofill" aria-label="Remove background">−</button>' : ''}</label>
        ${field('radius', '◜', al.radius, 'Corner radius')}
      </div>
      <div class="al-two">${check('clip', 'Clip content', al.clip)}<label title="Which item is drawn on top when they overlap"><span>On top</span><select data-k="stack" aria-label="Item on top" style="flex:1">${options([['last', 'Last'], ['first', 'First']], al.stack)}</select></label></div>
      <div class="al-two">${al.dir === 'row' ? check('baseline', 'Text baseline', al.baseline) : '<span></span>'}${check('strokes', 'Borders count', al.strokes)}</div>`;
    if (focus) root.querySelector(`[data-k="${focus}"]`)?.focus();
  }

  root.addEventListener('click', (e) => {
    const b = e.target.closest('button');
    if (!b) return;
    const k = b.dataset.k;
    if (k === 'add') add();
    else if (k === 'remove') remove();
    else if (k === 'suggest') suggest();
    else if (k === 'sides') sides = !sides;
    else if (k === 'limits') limits = !limits;
    else if (k === 'wrap') set({ wrap: !get().al.wrap });
    else if (k === 'nofill') { e.preventDefault(); set({ fill: null }); }
    else if (b.dataset.dir) set({ dir: b.dataset.dir });
    else if (b.dataset.x !== undefined) set({ alignX: +b.dataset.x, alignY: +b.dataset.y });
    sync();
  });
  root.addEventListener('change', (e) => {
    const k = e.target.dataset.k, v = e.target.value, info = get();
    if (!k || !info) return;
    if (k === 'cw-mode') { setChild({ fillW: v === 'fill' }); return sync(); }
    if (k === 'ch-mode') { setChild({ fillH: v === 'fill' }); return sync(); }
    if (k === 'absolute') { setChild({ absolute: e.target.checked }); return sync(); }
    if (k === 'pinH' || k === 'pinV') { setChild({ pin: { ...info.child.pin, [k === 'pinH' ? 'h' : 'v']: v } }); return sync(); }
    if (k === 'colSpan' || k === 'rowSpan') { setChild({ [k]: +v }); return sync(); }
    if (!info.al) return;
    if (['autoGap', 'clip', 'baseline', 'strokes'].includes(k)) { set({ [k]: e.target.checked }); return sync(); }
    if (['px', 'py', 'pl', 'pt', 'pr', 'pb'].includes(k)) {
      const parsed = parsePadding(v), p = info.al.padding;
      if (!parsed) return sync(true);
      const one = !/[,\s]/.test(v.trim()), n = parsed.t;
      set({ padding: !one ? parsed : k === 'px' ? { ...p, l: n, r: n } : k === 'py' ? { ...p, t: n, b: n } : { ...p, [k[1]]: n } });
      return sync();
    }
    if (k === 'rows') { set({ rows: v === '' ? 0 : +v }); return sync(); }
    if (k === 'stack') { set({ stack: v }); return sync(); }
    // an emptied limit (or row gap) is removed, not an error
    if (['minW', 'maxW', 'minH', 'maxH', 'crossGap'].includes(k)) { set({ [k]: v === '' ? null : +v }); return sync(); }
    const n = v === '' ? NaN : +v;
    if ((k === 'w-mode' || k === 'h-mode') && info.child) {
      const wide = k === 'w-mode';
      setChild({ [wide ? 'fillW' : 'fillH']: v === 'fill' });
      if (v !== 'fill') set(wide ? { sizeW: v, w: info.w } : { sizeH: v, h: info.h });
    } else if (k === 'w-mode') set({ sizeW: v, w: info.w });
    else if (k === 'h-mode') set({ sizeH: v, h: info.h });
    else if (k === 'fill') set({ fill: v });
    else if (!Number.isFinite(n)) return sync();
    else if (k === 'w') set({ sizeW: 'fixed', w: n });
    else if (k === 'h') set({ sizeH: 'fixed', h: n });
    else set({ [k]: n });
    sync();
  });
  const guide = (el) => {
    const k = el?.dataset?.k || '';
    return /^w(-mode)?$/.test(k) ? 'sizeW' : /^h(-mode)?$/.test(k) ? 'sizeH' : /^(min|max)[WH]$/.test(k) || k === 'limits' ? 'limits' : null;
  };
  ['mouseover', 'focusin'].forEach((n) => root.addEventListener(n, (e) => preview(guide(e.target.closest?.('[data-k]') || e.target.closest?.('label')?.querySelector('[data-k]')))));
  ['mouseleave', 'focusout'].forEach((n) => root.addEventListener(n, () => preview(null)));
  root.addEventListener('keydown', (e) => e.stopPropagation());   // typing here must not trigger tool shortcuts
  // follow the canvas: selection, undo, a resize drag… anything that changes what get() says
  let last = '';
  const watch = () => {
    const now = JSON.stringify(get());
    if (now !== last) { last = now; setTimeout(sync); }
  };
  canvas?.on('after:render', watch);
  sync();
  return { sync, destroy: () => { canvas?.off('after:render', watch); root.remove(); } };
}
