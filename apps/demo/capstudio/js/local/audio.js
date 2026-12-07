// The browser side of captioning: read a video's (or sound file's) audio, bring it to what the speech
// model wants (16 kHz mono) and hand it to transcribe.js. No server, no ffmpeg: mediabunny decodes the
// file with the browser's own codecs.
import { SAMPLE_RATE, transcribeSamples } from './transcribe.js';

const LIB = '/vendor/mediabunny-1.61.0.min.js';
let lib = null;
export const mediabunny = () => (lib ||= import(LIB));

export class NoAudioError extends Error {}

/**
 * 16 kHz mono samples of the file's audio, placed at the times they play in the video: sound that starts
 * a little after the picture is padded with silence, so word times are the times they're heard.
 * Each output sample is the average of the source samples that fall into its 1/16000 s slot.
 */
export async function speechSamples(file, { onProgress = () => {}, signal } = {}) {
  const mb = await mediabunny();
  const input = new mb.Input({ source: new mb.BlobSource(file), formats: mb.ALL_FORMATS });
  const track = await input.getPrimaryAudioTrack().catch(() => null);
  if (!track) throw new NoAudioError('This video has no audio track, so there is nothing to caption.');
  if (!(await track.canDecode())) throw new NoAudioError('This browser can’t read this file’s audio. Try Chrome or Edge, or a video with AAC or MP3 sound.');
  const duration = await input.computeDuration();
  const out = new Float32Array(Math.ceil(duration * SAMPLE_RATE) + SAMPLE_RATE);
  let bin = -1, sum = 0, count = 0, last = 0;
  const flush = () => { if (bin >= 0 && bin < out.length && count) out[bin] = sum / count; };

  const sink = new mb.AudioBufferSink(track);
  for await (const { buffer, timestamp } of sink.buffers()) {
    if (signal?.aborted) throw new DOMException('Cancelled', 'AbortError');
    const rate = buffer.sampleRate, ch = buffer.numberOfChannels, n = buffer.length;
    const data = Array.from({ length: ch }, (_, c) => buffer.getChannelData(c));
    for (let i = 0; i < n; i++) {
      let v = 0;
      for (let c = 0; c < ch; c++) v += data[c][i];
      v /= ch;
      const b = Math.floor(((timestamp + i / rate) * SAMPLE_RATE) + 1e-9);
      if (b !== bin) { flush(); bin = b; sum = 0; count = 0; }
      sum += v; count++;
    }
    const done = Math.min(1, (timestamp + n / rate) / (duration || 1));
    if (done - last > 0.02) { last = done; onProgress(done); await new Promise((r) => setTimeout(r)); } // let the page breathe
  }
  flush();
  return { samples: out.subarray(0, Math.ceil(duration * SAMPLE_RATE)), duration };
}

/** Resample decoded audio (an AudioBuffer, e.g. the editor's mixed sound) to 16 kHz mono. */
export async function samplesFromBuffer(buffer) {
  const len = Math.ceil(buffer.duration * SAMPLE_RATE);
  const ctx = new OfflineAudioContext(1, Math.max(1, len), SAMPLE_RATE);
  const src = ctx.createBufferSource();
  src.buffer = buffer;
  src.connect(ctx.destination);
  src.start();
  return (await ctx.startRendering()).getChannelData(0);
}

/**
 * Captions for a video or sound file: read its audio, send it to Groq, tidy the words.
 * onProgress(0..1, stage): stage is 'audio' while the sound is prepared, then 'words'.
 */
export async function transcribeFile(file, { language, vocabulary = '', signal, onProgress = () => {}, ...rest } = {}) {
  const { samples } = await speechSamples(file, { signal, onProgress: (p) => onProgress(0.03 * p, 'audio') });
  return transcribeSamples(samples, { language, vocabulary, signal, onProgress: (p) => onProgress(0.03 + 0.97 * p, 'words'), ...rest });
}
