// Captions in the editor: caption the edit itself (its mixed sound is sent to the
// same speech engine as Capstudio, so captions follow the cut, music and all), or
// bring in a Capstudio project with its captions and style. Captions are a clip
// on a video track, styled with Capstudio's templates.
import { samplesFromBuffer } from '../local/audio.js';
import { groqKey } from '../local/groq.js';
import { transcribeSamples } from '../local/transcribe.js';
import { icon } from '../app/icons.js';
import { listProjects as listCapstudio, loadProject as loadCapstudio } from '../app/saved.js';
import { fmtTime, h, toast } from '../app/ui.js';
import { chunkWords } from '../engine/chunk.js';
import { ensureFonts } from '../engine/fonts.js';
import { fitsCaption, fontsFor } from '../engine/layout.js';
import { DEFAULT_TEMPLATE, TEMPLATES, templateById } from '../templates/library.js';
import { addAsset } from './actions.js';
import { mixAudio } from './export.js';
import { importFiles } from './media.js';
import { addClip, addTrack, duration, isFree, makeClip } from './model.js';
import { ed, edit, select } from './store.js';

let config = { languages: [] };
export function setConfig(c) { config = c; }

// A captions clip from words (in timeline time), on the top video track.
async function placeCaptions(words, style, spaced = true, name = 'Captions', source = null) {
  const p = ed.project;
  await ensureFonts(fontsFor([{ words }], style));
  const caps = chunkWords(words, style, (ws) => fitsCaption(ws, style, p.W, p.H));
  const dur = Math.max(duration(p), ...caps.map((c) => c.end));
  const c = makeClip('captions', { name, captions: caps, style: { ...style }, dur, spaced, templateId: TEMPLATES.find((t) => JSON.stringify(t.style) === JSON.stringify(style))?.id });
  if (source) c.source = source;
  edit((proj) => {
    const top = proj.tracks.find((t) => t.type === 'video' && !t.locked && isFree(proj, t.id, 0, dur)) || addTrack(proj, 'video');
    addClip(proj, c, { track: top.id, at: 0 });
  });
  select([c.id]);
  return caps.length;
}

export async function autoCaption({ language, templateId, onStatus }) {
  const p = ed.project;
  const dur = duration(p);
  if (dur <= 0) throw new Error('Add a video or sound to the timeline first.');
  if (!groqKey()) throw new Error('Captions need a Groq API key — add yours with the Groq key button in Caption studio.');
  onStatus('Mixing the sound…');
  const mix = await mixAudio(p, dur);
  if (!mix) throw new Error('This edit has no sound to caption.');
  const samples = await samplesFromBuffer(mix);
  const tr = await transcribeSamples(samples, {
    language, onProgress: (x) => onStatus(`Listening… ${Math.round(x * 100)}%`),
  });
  if (!tr.words.length) throw new Error('No speech was found in this edit.');
  const style = (templateById(templateId) || templateById(DEFAULT_TEMPLATE)).style;
  const words = tr.words.filter((w) => w.start < dur).map((w) => ({ ...w, end: Math.min(w.end, dur) }));
  return placeCaptions(words, style, tr.spaced ?? true);
}

// A Capstudio project: its video on the timeline at 0:00, with its captions and style.
export async function fromCapstudio(id, { withVideo = true } = {}) {
  const saved = await loadCapstudio(id);
  if (!saved) throw new Error('That Capstudio project is no longer in this browser.');
  const { record, file } = saved;
  let videoClip = null;
  if (withVideo && file) {
    const { added } = await importFiles([new File([file], record.name || file.name || 'video.mp4', { type: file.type })]);
    if (added[0]) {
      edit((p) => { p.assets[added[0].id] = added[0]; });
      videoClip = addAsset(added[0], 0, ed.project.tracks.filter((t) => t.type === 'video').at(-1).id);
    }
  }
  if (record.captions?.length && record.style) {
    const words = record.captions.flatMap((c) => c.words);
    await placeCaptions(words, record.style, record.transcript?.spaced ?? true, `Captions · ${record.name || 'Capstudio'}`, id);
  }
  edit((p) => { p.source = id; });
  return { videoClip, captions: record.captions?.length || 0 };
}

// Coming back from Capstudio to an edit made from it: bring its captions (words and
// style) up to date, keeping where the captions clip sits. Returns true if changed.
export async function syncFromCapstudio(id) {
  const saved = await loadCapstudio(id);
  if (!saved?.record.captions?.length) return false;
  const { record } = saved;
  const words = record.captions.flatMap((c) => c.words);
  const clip = ed.project.clips.find((c) => c.type === 'captions' && c.source === id);
  if (!clip) { await placeCaptions(words, record.style, record.transcript?.spaced ?? true, `Captions · ${record.name || 'Capstudio'}`, id); return true; }
  const same = JSON.stringify(clip.style) === JSON.stringify(record.style)
    && JSON.stringify(clip.captions.flatMap((c) => c.words)) === JSON.stringify(words);
  if (same) return false;
  const p = ed.project;
  await ensureFonts(fontsFor([{ words }], record.style));
  const caps = chunkWords(words, record.style, (ws) => fitsCaption(ws, record.style, p.W, p.H));
  edit((x) => {
    const c = x.clips.find((o) => o.id === clip.id);
    c.captions = caps; c.style = { ...record.style }; c.templateId = record.templateId || c.templateId;
  });
  return true;
}

// The Captions tab of the library.
export function captionsPanel() {
  const lang = h('select', { class: 'select', 'aria-label': 'Spoken language' },
    h('option', { value: 'auto' }, 'Detect automatically'),
    (config.languages || []).filter((l) => !l.unsupported && l.id !== 'auto').map((l) => h('option', { value: l.id }, l.label)));
  const style = h('select', { class: 'select', 'aria-label': 'Caption style' }, TEMPLATES.map((t) => h('option', { value: t.id }, t.name)));
  style.value = DEFAULT_TEMPLATE;
  const status = h('p', { class: 'hint' });
  const go = h('button', { class: 'btn brand', type: 'button', html: `${icon('captions')}<span>Caption this edit</span>`, onclick: async () => {
    go.disabled = true;
    try {
      const n = await autoCaption({ language: lang.value, templateId: style.value, onStatus: (s) => { status.textContent = s; } });
      status.textContent = '';
      toast(`${n} captions added on the top track. Pick another style on the right any time.`, 'ok', 5000);
    } catch (e) {
      status.textContent = '';
      toast(e.message, 'error', 8000);
    } finally { go.disabled = false; }
  } });
  const recent = h('div', { class: 'lib-recent' }, h('p', { class: 'hint' }, 'Loading…'));
  listCapstudio().then((items) => {
    const done = items.filter((r) => r.captions?.length);
    recent.replaceChildren(...(done.length ? done.slice(0, 8).map((r) => h('div', { class: 'lib-recent-item' },
      r.thumb ? h('img', { src: r.thumb, alt: '' }) : h('span', { class: 'lib-recent-ph', html: icon('film') }),
      h('div', {}, h('b', {}, r.name || 'Video'), h('small', {}, `${r.captions.length} captions${r.info?.duration ? ` · ${fmtTime(r.info.duration, 0)}` : ''}`)),
      h('button', { class: 'btn sm', type: 'button', onclick: async (e) => {
        e.currentTarget.disabled = true;
        try { const r2 = await fromCapstudio(r.id); toast(`Added ${r2.videoClip ? 'the video and ' : ''}${r2.captions} captions.`, 'ok', 3500); } catch (err) { toast(err.message, 'error', 6000); }
      } }, 'Add'))) : [h('p', { class: 'hint' }, 'Videos you caption in Capstudio show up here.')]));
  });
  return [
    h('h4', { class: 'lib-h' }, 'Caption this edit'),
    h('p', { class: 'hint' }, 'Listens to the edit’s sound, so captions match your cuts and speed changes. Each caption is styled like in Capstudio.'),
    h('label', { class: 'field' }, h('span', { class: 'label' }, 'Language'), lang),
    h('label', { class: 'field' }, h('span', { class: 'label' }, 'Style'), style),
    go, status,
    h('h4', { class: 'lib-h' }, 'From Capstudio'),
    recent,
  ];
}
