/* Auto layout and frame dragging in a real browser (real Fabric, real mouse): the cases a code review
   found. Same fixture as editor.browser.test.mjs: window.__ed is a bare Editor, 400 x 300 at zoom 1. */
import { test, before, after, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const MIME = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript' };
let server, browser, base, page, errors;

before(async () => {
  server = createServer(async (req, res) => {
    try {
      const file = join(ROOT, decodeURIComponent(req.url.split('?')[0]));
      const body = await readFile(file);
      res.writeHead(200, { 'Content-Type': MIME[extname(file)] || 'application/octet-stream' });
      res.end(body);
    } catch { res.writeHead(404).end(); }
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${server.address().port}`;
  browser = await chromium.launch();
});
after(async () => { await browser.close(); await new Promise((r) => server.close(r)); });
beforeEach(async () => {
  page = await browser.newPage({ viewport: { width: 900, height: 700 } });
  errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto(base + '/test/fixtures/browser-editor.html');
  await page.waitForFunction(() => window.__ready === true);
  await page.evaluate(() => {
    const ed = window.__ed, F = window.fabric;
    window.t = {
      rect(left, top, w = 30, h = 20, extra = {}) {
        const o = new F.Rect({ left, top, width: w, height: h, fill: '#000', strokeWidth: 0, ...extra });
        o.id = 'r' + (window.t.n = (window.t.n || 0) + 1);
        ed.fc.add(o);
        return o;
      },
      select(...objs) {
        ed.fc.discardActiveObject();
        ed.fc.setActiveObject(objs.length > 1 ? new F.ActiveSelection(objs, { canvas: ed.fc }) : objs[0]);
      },
      /* top-left of an object on the page, wherever it is in the tree */
      at(o) { const m = o.calcTransformMatrix(); return { x: Math.round(m[4] - (o.width * o.scaleX) / 2), y: Math.round(m[5] - (o.height * o.scaleY) / 2) }; },
    };
  });
});
afterEach(async () => { await page.close(); });
const canvas = async () => page.locator('canvas.upper-canvas').boundingBox();
const run = (fn, arg) => page.evaluate(fn, arg);

test('a frame inside an ordinary group stays put through later edits', async () => {
  const r = await run(() => {
    const ed = window.__ed, t = window.t;
    t.select(t.rect(60, 60), t.rect(100, 60));
    ed.addAutoLayout();
    const frame = ed.fc.getActiveObject();
    const before = t.at(frame);
    t.select(frame, t.rect(200, 150));
    ed.groupSelection();
    const grouped = t.at(frame);
    ed.commit('x'); ed.commit('y');
    return { before, grouped, later: t.at(frame) };
  });
  assert.deepEqual(r.grouped, r.before);
  assert.deepEqual(r.later, r.before);
});

test('suggest auto layout refuses a group that was stepped into, leaving the tree alone', async () => {
  const r = await run(() => {
    const ed = window.__ed, t = window.t;
    t.select(t.rect(40, 40), t.rect(90, 40)); ed.groupSelection();
    const inner = ed.fc.getActiveObject();
    t.select(inner, t.rect(200, 150)); ed.groupSelection();
    const outer = ed.fc.getActiveObject();
    ed._enterMember(inner); ed.fc.setActiveObject(inner);
    const res = ed.suggestAutoLayout();
    ed.fc.discardActiveObject();
    return { status: res.status, top: ed.fc.getObjects().length, outer: outer.getObjects().length, inner: inner.getObjects().length };
  });
  assert.deepEqual(r, { status: 'error', top: 1, outer: 2, inner: 2 });
});

test('suggest auto layout keeps the title above the row of buttons', async () => {
  const r = await run(() => {
    const ed = window.__ed, t = window.t;
    const title = t.rect(250, 40, 60, 20), a = t.rect(40, 140, 50, 20), b = t.rect(110, 140, 50, 20);
    t.select(title, a, b);
    ed.suggestAutoLayout();
    return { title: t.at(title).y, a: t.at(a).y, ax: t.at(a).x, bx: t.at(b).x };
  });
  assert.ok(r.title < r.a, `title at ${r.title}, buttons at ${r.a}`);
  assert.ok(r.ax < r.bx);
});

const framePositions = () => run(() => window.__ed._frames.map((f) => { const r = window.__ed._frameRect(f); return `${Math.round(r.x)},${Math.round(r.y)}`; }).join(' '));
async function twoFrames() {
  await run(() => { const ed = window.__ed; ed.addFrame({ width: 200, height: 200 }); ed.activateFrame(ed.frameList()[0].id); ed.fc.setViewportTransform([0.6, 0, 0, 0.6, 20, 20]); ed.fc.renderAll(); });
}
async function dragScene(from, to) {
  const c = await canvas();
  const px = (p) => [c.x + 20 + p[0] * 0.6, c.y + 20 + p[1] * 0.6];
  await page.mouse.move(...px(from)); await page.mouse.down(); await page.mouse.move(...px(to), { steps: 6 }); await page.mouse.up();
}

test('space-drag over a frame pans instead of moving the frame', async () => {
  await twoFrames();
  const before = await framePositions();
  await page.keyboard.down('Space');
  await dragScene([100, 100], [160, 150]);
  await page.keyboard.up('Space');
  assert.equal(await framePositions(), before);
});

test('pressing on a locked layer does not drag its frame', async () => {
  await twoFrames();
  await run(() => { const o = window.t.rect(60, 60, 120, 120); o.set({ locked: true, selectable: false, evented: false }); window.__ed.commit('x'); });
  const before = await framePositions();
  await dragScene([100, 100], [160, 150]);
  assert.equal(await framePositions(), before);
});

// (Right-clicking empty space does deselect: the context menu has always done that.)
test('right-clicking in another frame does not grab it or switch to it', async () => {
  await twoFrames();
  const before = await run(() => window.__ed.activeFrameId);
  const spot = await run(() => { const ed = window.__ed, f = ed._frames[1], r = ed._frameRect(f); return { x: r.x + r.w / 2, y: r.y + r.h / 2 }; });
  await run(() => { window.__ed.fc.setViewportTransform([0.4, 0, 0, 0.4, 20, 20]); window.__ed.fc.renderAll(); });
  const c = await canvas();
  await page.mouse.click(c.x + 20 + spot.x * 0.4, c.y + 20 + spot.y * 0.4, { button: 'right' });
  assert.equal(await run(() => window.__ed.activeFrameId), before);
});

for (const method of ['addAutoLayout', 'suggestAutoLayout']) {
  test(`${method} on an existing group keeps its place in the stack and its look`, async () => {
    const r = await run((method) => {
      const ed = window.__ed, t = window.t;
      t.select(t.rect(40, 40), t.rect(90, 40)); ed.groupSelection();
      const group = ed.fc.getActiveObject();
      group.set({ opacity: 0.5, globalCompositeOperation: 'multiply' });
      const above = t.rect(60, 45, 40, 40);
      t.select(group); ed[method]();
      const list = ed.fc.getObjects(), frame = list.find((o) => o.al);
      return { index: list.indexOf(frame), above: list.indexOf(above), opacity: frame.opacity, blend: frame.globalCompositeOperation };
    }, method);
    assert.deepEqual(r, { index: 0, above: 1, opacity: 0.5, blend: 'multiply' });
  });
}

test('duplicating an item that ignores auto layout puts the copy beside it', async () => {
  const r = await run(async () => {
    const ed = window.__ed, t = window.t;
    const a = t.rect(150, 120), b = t.rect(200, 120);
    t.select(a, b); ed.addAutoLayout();
    const frame = ed.fc.getActiveObject();
    ed._enterMember(a); ed.fc.setActiveObject(a);
    ed.setAutoLayoutChild({ absolute: true });
    const from = t.at(a);
    await ed.duplicateSelection();
    const copy = ed.fc.getActiveObject(), to = t.at(copy);
    return { dx: to.x - from.x, dy: to.y - from.y, inside: frame.getObjects().length + ed._iso.length };
  });
  assert.deepEqual([r.dx, r.dy], [12, 12]);
});

test('Option-dragging an item in a frame makes a copy', async () => {
  const p = await run(() => {
    const ed = window.__ed, t = window.t;
    const a = t.rect(60, 120, 40, 40), b = t.rect(120, 120, 40, 40);
    t.select(a, b); ed.addAutoLayout();
    const frame = ed.fc.getActiveObject();
    window.frame = frame;
    ed._enterMember(a); ed.fc.setActiveObject(a); ed.fc.renderAll();
    const from = t.at(a), end = t.at(b);
    return { from: [from.x + 20, from.y + 20], to: [end.x + 38, end.y + 20] };
  });
  const c = await canvas();
  await page.keyboard.down('Alt');
  await page.mouse.move(c.x + p.from[0], c.y + p.from[1]); await page.mouse.down();
  await page.mouse.move(c.x + p.to[0], c.y + p.to[1], { steps: 8 }); await page.mouse.up();
  await page.keyboard.up('Alt');
  await page.waitForTimeout(300);
  assert.equal(await run(() => { window.__ed.fc.discardActiveObject(); return window.frame.getObjects().filter((o) => o.role !== 'al-bg').length; }), 3);
});

test('sending a member to the back keeps it above the frame background', async () => {
  const r = await run(() => {
    const ed = window.__ed, t = window.t;
    const a = t.rect(60, 120), b = t.rect(120, 120);
    t.select(a, b); ed.addAutoLayout();
    const frame = ed.fc.getActiveObject();
    ed.moveLayer(b.id, 'bottom');
    ed.moveLayer(a.id, 'down'); ed.moveLayer(a.id, 'down');
    ed.fc.discardActiveObject();
    return frame.getObjects()[0].role;
  });
  assert.equal(r, 'al-bg');
});

test('after undo, a frame still draws members that stick out of it', async () => {
  await run(() => {
    const ed = window.__ed, t = window.t;
    t.select(t.rect(60, 120), t.rect(120, 120)); ed.addAutoLayout();
    ed.setAutoLayout({ gap: 20 });
    ed.setAutoLayout({ gap: 30 });
    ed.undo();
  });
  await page.waitForTimeout(500);
  assert.equal(await run(() => window.__ed.fc.getObjects().find((o) => o.al).objectCaching), false);
});

test('no page errors', () => assert.deepEqual(errors, []));
