/* Auto layout on the canvas: drag a member to reorder it, drag layers into or out of a frame, and the
   padding and gap bars on a selected frame. A member is edited "lifted" (see Editor#_enterMember): it's
   a top-level object while selected, and `_iso` remembers where it came from. */
import { AL_BG, isAutoLayout, sizeOf, computeAutoLayout } from './auto-layout.js';

const PINK = '#ff4fa3';
const items = (g, skip) => g._objects.filter((o) => o.role !== AL_BG && o.visible !== false && !o.alAbsolute && o !== skip);

export function installAutoLayoutCanvas(ed) {
  const fc = ed.fc, F = ed.fabric, U = F.util;
  const toLocal = (g, p) => U.transformPoint(p, U.invertTransform(g.calcTransformMatrix()));
  const toStage = (g, x, y) => U.transformPoint(U.transformPoint({ x, y }, g.calcTransformMatrix()), fc.viewportTransform);
  const contains = (g, p) => { const q = toLocal(g, p); return Math.abs(q.x) <= g.width / 2 && Math.abs(q.y) <= g.height / 2; };

  /* The innermost auto layout frame under a scene point, never the dragged layer or anything in it. */
  function frameAt(p, dragged) {
    let best = null, depth = -1;
    const walk = (list, d) => list.forEach((o) => {
      if (o === dragged || o.type !== 'group' || o.visible === false || o.locked) return;
      const level = d + (ed._isoEntry(o) ? depthOf(o) : 0);
      if (isAutoLayout(o) && contains(o, p) && level >= depth) { best = o; depth = level; }
      walk(o._objects, level + 1);
    });
    walk(fc.getObjects(), 0);
    return best;
  }
  const depthOf = (o) => { let n = 0; for (let e = ed._isoEntry(o); e; e = ed._isoEntry(e.parent)) n++; return n; };

  /* A grid's cells as [x, y, w, h] in the group's own coordinates. */
  function cellsOf(g) {
    // the selected (lifted) item still counts: its cell must not vanish while it's being edited or dragged
    const list = ed._isoKids(g).filter((o) => o.role !== AL_BG && o.visible !== false && !o.alAbsolute);
    const sizes = list.map((o) => ({ ...sizeOf(o), fillW: o.alW === 'fill', fillH: o.alH === 'fill', colSpan: o.alColSpan, rowSpan: o.alRowSpan }));
    const out = computeAutoLayout({ ...g.al, sizeW: 'fixed', w: g.width, sizeH: 'fixed', h: g.height }, sizes);
    // hugging, tracks follow the content rather than sharing the frame equally
    const own = g.al.sizeW === 'hug' || g.al.sizeH === 'hug' ? computeAutoLayout(g.al, sizes) : out;
    return own.cells.map(([x, y, w, h]) => [x - g.width / 2, y - g.height / 2, w, h]);
  }
  /* Grid: the drop goes before whatever is in the cell under the pointer; the "line" is that cell. */
  function gridSlot(g, q, list) {
    const cells = cellsOf(g);
    let n = cells.findIndex(([x, y, w, h]) => q.x <= x + w && q.y <= y + h);
    if (n < 0) n = cells.length - 1;
    const [x, y, w, h] = cells[n];
    // items fill cells in order, so landing in cell n means becoming the n-th item
    const index = Math.min(n, list.length);
    return { index, line: [[x, y], [x + w, y], [x + w, y + h], [x, y + h], [x, y]] };
  }

  /* Where in `g`'s flow a drop at scene point `p` lands, and the line to show there (local coords). */
  function slot(g, p, dragged) {
    const row = g.al.dir === 'row', list = items(g, dragged), q = toLocal(g, p);
    const main = row ? 'x' : 'y', cross = row ? 'y' : 'x';   // members' coords are group-local
    if (g.al.dir === 'grid') return gridSlot(g, q, list);
    if (g.al.wrap && list.length) return wrapSlot(g, q, list, row, main, cross);
    const mid = list.map((o) => o.getCenterPoint()[main]);
    const index = mid.filter((m) => m < q[main]).length;
    const edge = (o, side) => o.getCenterPoint()[row ? 'x' : 'y'] + (side * sizeOf(o)[row ? 'w' : 'h']) / 2;
    const half = (row ? g.width : g.height) / 2, pad = g.al.padding;
    const at = !list.length ? 0 : index === 0 ? edge(list[0], -1) - (row ? pad.l : pad.t) / 2
      : index === list.length ? edge(list[index - 1], 1) + (row ? pad.r : pad.b) / 2 : (edge(list[index - 1], 1) + edge(list[index], -1)) / 2;
    const across = (row ? g.height / 2 - pad.t : g.width / 2 - pad.l), end = (row ? g.height / 2 - pad.b : g.width / 2 - pad.r);
    const clamped = Math.max(-half, Math.min(half, at));
    const line = row ? [[clamped, -across], [clamped, end]] : [[-across, clamped], [end, clamped]];
    return { index, line };
  }

  function wrapSlot(g, q, list, row, main, cross) {
    const lines = [];
    list.forEach((o, i) => {
      const last = lines[lines.length - 1], prev = list[i - 1];
      if (last && o.getCenterPoint()[main] > prev.getCenterPoint()[main]) last.push(o); else lines.push([o]);
    });
    const reach = (line) => Math.max(...line.map((o) => o.getCenterPoint()[cross] + sizeOf(o)[row ? 'h' : 'w'] / 2));
    const n = Math.max(0, lines.findIndex((line) => q[cross] <= reach(line)));
    const line = q[cross] > reach(lines[lines.length - 1]) ? lines[lines.length - 1] : lines[n];
    const before = line.filter((o) => o.getCenterPoint()[main] < q[main]).length;
    const index = list.indexOf(line[0]) + before;
    const neighbour = line[Math.min(before, line.length - 1)], s = sizeOf(neighbour), c = neighbour.getCenterPoint();
    const at = c[main] + ((before < line.length ? -1 : 1) * s[row ? 'w' : 'h']) / 2;
    const half = s[row ? 'h' : 'w'] / 2;
    return { index, line: row ? [[at, c.y - half], [at, c.y + half]] : [[c.x - half, at], [c.x + half, at]] };
  }

  /* ── drag a layer: reorder, move in, move out ─────────────────────────────────────────── */
  let drag = null;
  fc.on('object:moving', (opt) => {
    const o = opt.target;
    if (!o || o.type === 'activeSelection' || !opt.e || o.role === 'bg' || o.role === 'adjustment') return;
    const entry = ed._isoEntry(o), from = entry && isAutoLayout(entry.parent) ? entry.parent : null;
    const p = fc.getPointer(opt.e), target = frameAt(p, o);
    // a member that ignores the layout is simply moved about inside its own frame
    if ((!from && !target) || (o.alAbsolute && target === from)) { endDrag(); return; }
    if (!drag) drag = { o, opacity: o.opacity };
    o.opacity = drag.opacity * 0.5;   // the ghost
    const where = target ? slot(target, p, o) : null;
    Object.assign(drag, { from, target, p: { x: p.x, y: p.y }, line: where?.line });
    // the Layers panel shows the same place (it lists the top of the stack first)
    if (where) {
      const list = items(target, o);
      announce({ before: list[where.index - 1]?.id || null, after: list[where.index]?.id || null, frame: target.id });
    } else announce(null);
  });
  let announced = '';
  function announce(info) {
    const key = JSON.stringify(info);
    if (key !== announced) { announced = key; ed._emit('aldrop', info); }
  }
  function endDrag() {
    announce(null);
    if (!drag) return null;
    const d = drag;
    drag = null;
    d.o.set('opacity', d.opacity);
    return d;
  }

  /* Called by Editor#_onModified before anything else. True when the move was an auto layout drop.
     `dup` is an Option-drag in progress: its copy was left at the drag's start, on the canvas. */
  ed._autoLayoutDrop = (o, dup) => {
    const d = drag && drag.o === o ? endDrag() : null;
    const entry = ed._isoEntry(o), home = entry && isAutoLayout(entry.parent) ? entry.parent : null;
    const copying = !!dup?.spawned;
    // a move that isn't a drop still has to bring an Option-drag's copy inside the frame it came from
    if (!d && !(copying && home)) return false;
    if (d && !d.target && !entry) return false;
    const settle = () => {
      const copy = copying ? dup.clones?.[0] : null, index = entry?.index;
      ed._isoBusy = true;
      fc.discardActiveObject();
      if (entry && d) ed._iso.splice(ed._iso.indexOf(entry), 1);
      if (d) ed._rawRemove(o);
      ed._exitIsolation();   // every other lifted layer goes home, so the target's members are complete
      ed._isoBusy = false;
      if (copy && home) {   // the copy takes the original's old place in the frame
        ed._rawRemove(copy);
        put(home, copy, index);
        copy.set({ alW: o.alW, alH: o.alH, alAbsolute: o.alAbsolute });
      }
      if (d?.target) insert(d.target, o, slot(d.target, d.p, o).index);
      else if (d) { o.group = undefined; fc.add(o); delete o.alW; delete o.alH; }   // dropped outside every frame
      if (d) delete o.alAbsolute;   // it joins the new frame's flow
      o.setCoords();
      ed.commit(copy ? 'duplicate-drag' : 'auto-layout-drop');
      select(o);
    };
    if (copying) Promise.resolve(dup.ready).then(settle); else settle();
    return true;
  };
  /* Into a group at a raw stack position, converting canvas coordinates to the group's own. */
  function put(g, o, at) {
    U.removeTransformFromObject(o, g.calcTransformMatrix());
    g._objects.splice(Math.min(at, g._objects.length), 0, o);
    o.group = g;
    o.canvas = fc;
    g.dirty = true;
    o.setCoords();
  }
  /* Into a group at a place in its flow. `o` comes in canvas coordinates. */
  function insert(g, o, index) {
    const list = items(g, o);
    put(g, o, index >= list.length ? g._objects.length : g._objects.indexOf(list[index]));
  }
  function select(o) {
    if (o.group) ed._enterMember(o);
    fc.setActiveObject(o);
    fc.requestRenderAll();
    ed._emit('change', { label: 'activate' });
  }

  /* Arrow keys on a member move it along the flow. */
  ed.moveInAutoLayout = (dx, dy) => {
    const o = fc.getActiveObject(), entry = o && ed._isoEntry(o);
    if (!entry || !isAutoLayout(entry.parent) || o.alAbsolute) return false;
    const g = entry.parent, step = g.al.dir === 'grid' ? Math.sign(dx) + Math.sign(dy) * g.al.cols : Math.sign(g.al.dir === 'row' ? dx : dy);
    if (!step) return true;
    const list = ed._isoKids(g).filter((k) => k.role !== AL_BG && !k.alAbsolute), i = list.indexOf(o), other = list[Math.max(0, Math.min(list.length - 1, i + step))];
    if (!other || other === o) return true;
    entry.index = ed._isoKids(g).indexOf(other);
    ed.commit('auto-layout-reorder');
    ed._emit('change', { label: 'reorder' });
    return true;
  };
  /* ⌘D on a member: the copy goes next to it, inside the frame. */
  ed.duplicateInAutoLayout = () => {
    const o = fc.getActiveObject(), entry = o && ed._isoEntry(o);
    if (!entry || !isAutoLayout(entry.parent)) return null;
    const g = entry.parent;
    return new Promise((resolve) => {
      o.clone((copy) => {
        copy.set({ id: ed._newId(), name: o.name, alW: o.alW, alH: o.alH, alAbsolute: o.alAbsolute });
        // still in canvas coordinates here (the original is lifted): nudge it, then insert converts
        if (o.alAbsolute) copy.set({ left: o.left + 12, top: o.top + 12 });
        fc.discardActiveObject();   // puts the original home first
        insert(g, copy, items(g).indexOf(o) + 1);
        ed.commit('duplicate');
        select(copy);
        resolve(copy.id);
      }, ed._cloneProps);
    });
  };

  /* ── padding and gap bars ─────────────────────────────────────────────────────────────── */
  let hover = null, scrub = null, input = null;
  const framed = () => {
    const a = fc.getActiveObject();
    return a && isAutoLayout(a) && ed.tool === 'select' && !a.locked && !(a.angle % 360) ? a : null;
  };
  /* Every padding side and gap of `g` as a local rectangle [x0, y0, x1, y1]. */
  function regions(g) {
    const w = g.width / 2, h = g.height / 2, { t, r, b, l } = g.al.padding, row = g.al.dir === 'row';
    const out = [
      { key: 't', rect: [-w, -h, w, -h + t], axis: 'y', sign: 1 }, { key: 'b', rect: [-w, h - b, w, h], axis: 'y', sign: -1 },
      { key: 'l', rect: [-w, -h, -w + l, h], axis: 'x', sign: 1 }, { key: 'r', rect: [w - r, -h, w, h], axis: 'x', sign: -1 },
    ];
    const list = g.al.wrap || g.al.autoGap || g.al.dir === 'grid' ? [] : items(g);
    for (let i = 1; i < list.length; i++) {
      const a = list[i - 1].getCenterPoint(), c = list[i].getCenterPoint(), sa = sizeOf(list[i - 1]), sc = sizeOf(list[i]);
      out.push(row ? { key: 'gap', rect: [a.x + sa.w / 2, -h + t, c.x - sc.w / 2, h - b], axis: 'x', sign: 1 }
        : { key: 'gap', rect: [-w + l, a.y + sa.h / 2, w - r, c.y - sc.h / 2], axis: 'y', sign: 1 });
    }
    // contents can overflow a small frame: no bars out there
    return out.filter((reg) => Math.abs((reg.rect[0] + reg.rect[2]) / 2) <= w && Math.abs((reg.rect[1] + reg.rect[3]) / 2) <= h);
  }
  const valueOf = (g, key) => (key === 'gap' ? g.al.gap : g.al.padding[key]);
  /* The little bar in the middle of a region, in stage pixels. */
  function bar(g, reg) {
    const [x0, y0, x1, y1] = reg.rect, c = toStage(g, (x0 + x1) / 2, (y0 + y1) / 2);
    return reg.axis === 'x' ? { x: c.x - 2, y: c.y - 8, w: 4, h: 16, cx: c.x, cy: c.y } : { x: c.x - 8, y: c.y - 2, w: 16, h: 4, cx: c.x, cy: c.y };
  }
  function hit(g, sp) {
    const list = regions(g);
    const onBar = list.find((r) => { const b = bar(g, r); return Math.abs(sp.x - b.cx) <= 8 && Math.abs(sp.y - b.cy) <= 8; });
    if (onBar) return { reg: onBar, onBar: true };
    const inside = list.find((r) => {
      const a = toStage(g, r.rect[0], r.rect[1]), c = toStage(g, r.rect[2], r.rect[3]);
      return sp.x >= a.x && sp.x <= c.x && sp.y >= a.y && sp.y <= c.y;
    });
    return inside ? { reg: inside, onBar: false } : null;
  }
  const stagePoint = (e) => { const r = fc.upperCanvasEl.getBoundingClientRect(); return { x: e.clientX - r.left, y: e.clientY - r.top }; };
  const patchFor = (g, key, value, e) => {
    const v = Math.max(0, Math.round(value)), p = g.al.padding;
    if (key === 'gap') return { gap: v };
    if (e.altKey && e.shiftKey) return { padding: { t: v, r: v, b: v, l: v } };
    const opposite = { t: 'b', b: 't', l: 'r', r: 'l' }[key];
    return { padding: { ...p, [key]: v, ...(e.altKey && { [opposite]: v }) } };
  };

  function closeInput() { const el = input; input = null; if (el?.isConnected) { el.onblur = null; el.remove(); } }   // removing it fires blur
  function typeValue(g, key, at) {
    closeInput();
    input = document.createElement('input');
    Object.assign(input, { type: 'number', min: 0, value: valueOf(g, key) });
    input.setAttribute('aria-label', key === 'gap' ? 'Gap' : 'Padding');
    input.style.cssText = `position:absolute;left:${at.cx - 28}px;top:${at.cy - 13}px;width:56px;height:26px;z-index:20;border:2px solid ${PINK};border-radius:6px;text-align:center;font:12px system-ui;background:#fff;color:#111`;
    const field = input;
    const done = (save) => {
      if (input !== field) return;
      const value = field.value;
      closeInput();
      if (save && value !== '' && fc.getActiveObject() === g) ed.setAutoLayout(patchFor(g, key, +value, {}));
    };
    input.addEventListener('keydown', (e) => { e.stopPropagation(); if (e.key === 'Enter') done(true); else if (e.key === 'Escape') done(false); });
    input.addEventListener('blur', () => done(true));
    fc.wrapperEl.appendChild(input);
    input.focus();
    input.select();
  }

  // capture phase on the canvas wrapper: a press on a bar must not start fabric's move of the group
  const down = (e) => {
    const g = framed();
    if (!g || e.button !== 0 || e.target === input) return;
    const found = hit(g, stagePoint(e));
    if (!found?.onBar) return;
    e.preventDefault();
    e.stopPropagation();
    const { key, axis, sign } = found.reg;
    scrub = { g, key, start: axis === 'x' ? e.clientX : e.clientY, from: valueOf(g, key), moved: false };
    const move = (ev) => {
      const d = ((axis === 'x' ? ev.clientX : ev.clientY) - scrub.start) * sign;
      if (!scrub.moved && Math.abs(d) < 3) return;
      scrub.moved = true;
      ed._applyAutoLayout(g, patchFor(g, key, scrub.from + d / (fc.getZoom() || 1), ev));
      scrub.at = stagePoint(ev);
      fc.requestRenderAll();
    };
    const up = () => {
      window.removeEventListener('mousemove', move);
      window.removeEventListener('mouseup', up);
      const moved = scrub.moved;
      scrub = null;
      if (moved) ed.commit('auto-layout');
      else typeValue(g, key, bar(g, found.reg));
      fc.requestRenderAll();
    };
    window.addEventListener('mousemove', move);
    window.addEventListener('mouseup', up);
  };
  const over = (e) => {
    const g = framed();
    if (!g || scrub || e.buttons) return;
    const found = hit(g, stagePoint(e));
    const key = found ? `${found.reg.key}:${found.reg.rect.join()}:${found.onBar}` : '';
    if ((hover?.key || '') !== key) { hover = found ? { ...found, key } : null; fc.requestRenderAll(); }
    // after fabric's own mousemove has set the group's "move" cursor
    if (found?.onBar) setTimeout(() => { fc.upperCanvasEl.style.cursor = found.reg.axis === 'x' ? 'ew-resize' : 'ns-resize'; });
  };
  fc.wrapperEl.addEventListener('mousedown', down, true);
  fc.upperCanvasEl.addEventListener('pointermove', over);
  ['selection:cleared', 'selection:updated'].forEach((n) => fc.on(n, () => { hover = null; closeInput(); }));

  /* Double-click an edge of a frame: hug that way. With Option, fill (for a frame or layer inside one). */
  const edgeDouble = (e) => {
    const a = fc.getActiveObject();
    if (!a || ed.tool !== 'select' || a.type === 'activeSelection' || a.angle % 360) return;
    const entry = ed._isoEntry(a), inside = entry && isAutoLayout(entry.parent);
    if (!isAutoLayout(a) && !inside) return;
    const sp = stagePoint(e), box = a.getBoundingRect();
    const withinX = sp.x >= box.left - 6 && sp.x <= box.left + box.width + 6, withinY = sp.y >= box.top - 6 && sp.y <= box.top + box.height + 6;
    const side = withinY && (Math.abs(sp.x - box.left) <= 6 || Math.abs(sp.x - box.left - box.width) <= 6) ? 'W'
      : withinX && (Math.abs(sp.y - box.top) <= 6 || Math.abs(sp.y - box.top - box.height) <= 6) ? 'H' : null;
    if (!side) return;
    e.preventDefault();
    e.stopPropagation();   // not a request to step into the group
    if (e.altKey) { if (inside) ed.setAutoLayoutChild({ [`fill${side}`]: true }); return; }
    if (!isAutoLayout(a)) return;
    if (inside) ed.setAutoLayoutChild({ [`fill${side}`]: false });
    ed.setAutoLayout({ [`size${side}`]: 'hug' });
  };
  fc.wrapperEl.addEventListener('dblclick', edgeDouble, true);

  /* Hovering a frame that isn't selected: its outline solid, its members dashed. */
  let hot = null;
  fc.on('mouse:move', (opt) => {
    if (drag || scrub || ed.tool !== 'select' || !opt.e || opt.e.buttons) return;
    const found = frameAt(fc.getPointer(opt.e), null), next = found && found !== fc.getActiveObject() ? found : null;
    if (next !== hot) { hot = next; fc.requestRenderAll(); }
  });
  fc.on('mouse:out', (opt) => { if (!opt.target && hot) { hot = null; fc.requestRenderAll(); } });
  const outline = (ctx, g, x, y, w, h) => {
    ctx.beginPath();
    [[x, y], [x + w, y], [x + w, y + h], [x, y + h]].forEach(([px, py], i) => { const s = toStage(g, px, py); ctx[i ? 'lineTo' : 'moveTo'](s.x, s.y); });
    ctx.closePath();
    ctx.stroke();
  };

  /* Overlay: drop target and insertion line while dragging; bars, shading and values on a selected frame. */
  ed._drawAutoLayoutGuides = (ctx) => {
    ctx.save();
    if (hot && !drag && hot !== fc.getActiveObject() && fc.getObjects().some((o) => o === hot || o.contains?.(hot, true))) {
      ctx.strokeStyle = ed.accent;
      ctx.lineWidth = 1.5;
      outline(ctx, hot, -hot.width / 2, -hot.height / 2, hot.width, hot.height);
      ctx.setLineDash([3, 3]);
      ctx.lineWidth = 1;
      items(hot).forEach((o) => { const c = o.getCenterPoint(), s = sizeOf(o); outline(ctx, hot, c.x - s.w / 2, c.y - s.h / 2, s.w, s.h); });
      ctx.setLineDash([]);
    }
    const sel = fc.getActiveObject();
    // grid cells (the empty ones too) while the grid, one of its items, or a drag over it is active
    const grid = [drag?.target, sel, sel && ed._isoEntry(sel)?.parent].find((g) => isAutoLayout(g) && g.al.dir === 'grid');
    if (grid) {
      ctx.strokeStyle = 'rgba(128,128,150,.7)';
      ctx.lineWidth = 1;
      cellsOf(grid).forEach(([x, y, w, h]) => outline(ctx, grid, x, y, w, h));
    }
    // guides asked for by the panel
    if (ed._alPreview && isAutoLayout(sel)) {
      const g = sel, W = g.width / 2, H = g.height / 2, al = g.al;
      const line = (a, b, dashed = true) => { const p = toStage(g, ...a), q = toStage(g, ...b); ctx.setLineDash(dashed ? [4, 3] : []); ctx.beginPath(); ctx.moveTo(p.x, p.y); ctx.lineTo(q.x, q.y); ctx.stroke(); };
      ctx.strokeStyle = '#f24822';
      ctx.lineWidth = 1.5;
      const wide = ed._alPreview === 'sizeW';
      if (ed._alPreview === 'sizeW' || ed._alPreview === 'sizeH') {
        // arrows across the frame; "Contents" when it hugs them
        const a = wide ? [-W, 0] : [0, -H], b = wide ? [W, 0] : [0, H];
        line(a, b);
        for (const [end, dir] of [[a, 1], [b, -1]]) {
          line(end, wide ? [end[0] + dir * 8, end[1] - 5] : [end[0] - 5, end[1] + dir * 8], false);
          line(end, wide ? [end[0] + dir * 8, end[1] + 5] : [end[0] + 5, end[1] + dir * 8], false);
        }
        const c = toStage(g, 0, 0), text = al[ed._alPreview] === 'hug' ? 'Contents' : 'Fixed';
        ctx.font = '600 11px Inter, system-ui, sans-serif';
        const tw = ctx.measureText(text).width + 10;
        ctx.fillStyle = '#9747ff'; ctx.fillRect(c.x - tw / 2, c.y - 9, tw, 18);
        ctx.fillStyle = '#fff'; ctx.textBaseline = 'middle'; ctx.fillText(text, c.x - tw / 2 + 5, c.y + 0.5);
      } else {
        for (const v of [al.minW, al.maxW]) if (v !== null) line([-W + v, -H - 10], [-W + v, H + 10]);
        for (const v of [al.minH, al.maxH]) if (v !== null) line([-W - 10, -H + v], [W + 10, -H + v]);
      }
      ctx.setLineDash([]);
    }
    if (drag?.target) {
      const g = drag.target, w = g.width / 2, h = g.height / 2;
      ctx.strokeStyle = ed.accent;
      ctx.lineWidth = 2;
      ctx.beginPath();
      [[-w, -h], [w, -h], [w, h], [-w, h]].forEach(([x, y], i) => { const p = toStage(g, x, y); ctx[i ? 'lineTo' : 'moveTo'](p.x, p.y); });
      ctx.closePath();
      ctx.stroke();
      ctx.lineWidth = 3;
      ctx.beginPath();
      (drag.line || []).forEach(([x, y], i) => { const s = toStage(g, x, y); ctx[i ? 'lineTo' : 'moveTo'](s.x, s.y); });
      ctx.stroke();
    }
    const g = !drag && framed();
    if (g) {
      const shade = (r) => {
        const a = toStage(g, r.rect[0], r.rect[1]), c = toStage(g, r.rect[2], r.rect[3]);
        ctx.fillStyle = 'rgba(255,79,163,.18)';
        ctx.fillRect(a.x, a.y, c.x - a.x, c.y - a.y);
      };
      if (scrub && scrub.key !== 'gap') {
        const { t, r, b, l } = g.al.padding, W = g.width / 2, H = g.height / 2;
        ctx.strokeStyle = ed.accent;
        ctx.lineWidth = 1;
        [[[-W, -H + t], [W, -H + t]], [[-W, H - b], [W, H - b]], [[-W + l, -H], [-W + l, H]], [[W - r, -H], [W - r, H]]].forEach(([a, z]) => {
          const p = toStage(g, ...a), q = toStage(g, ...z); ctx.beginPath(); ctx.moveTo(p.x, p.y); ctx.lineTo(q.x, q.y); ctx.stroke();
        });
      }
      const active = scrub ? regions(g).filter((r) => r.key === scrub.key) : hover ? regions(g).filter((r) => r.key === hover.reg.key && r.rect.join() === hover.reg.rect.join()) : [];
      active.forEach(shade);
      regions(g).forEach((r) => {
        const b = bar(g, r);
        ctx.fillStyle = '#fff';
        ctx.fillRect(b.x - 1, b.y - 1, b.w + 2, b.h + 2);
        ctx.fillStyle = PINK;
        ctx.fillRect(b.x, b.y, b.w, b.h);
      });
      if (scrub?.at) {
        const text = String(valueOf(g, scrub.key));
        ctx.font = '600 11px Inter, system-ui, sans-serif';
        const tw = ctx.measureText(text).width + 10;
        ctx.fillStyle = PINK;
        ctx.fillRect(scrub.at.x + 12, scrub.at.y - 24, tw, 18);
        ctx.fillStyle = '#fff';
        ctx.textBaseline = 'middle';
        ctx.fillText(text, scrub.at.x + 17, scrub.at.y - 14.5);
      }
    }
    ctx.restore();
  };
}
