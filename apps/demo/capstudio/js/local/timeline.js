// A Premiere Pro sequence or After Effects composition rebuilt as one video in the browser, so the whole
// edit can be captioned: every audible clip (voice-over, music, the sound of video clips, on any track)
// mixed at its place in the timeline, under a black picture the size of the sequence.
//
// The Adobe panel sends the clips it found (which file, which part of it, where it sits, its speed and
// track) and the media files themselves. The picture is plain black: captions are drawn, and exported
// as transparent overlays, from the words and their timing, not from the footage.
import { mediabunny } from './audio.js';

const RATE = 48000;
const PREVIEW_LONG_SIDE = 640;

/** All of a file's sound as an AudioBuffer, or null if it has none (or this browser can't decode it). */
export async function decodeAudio(file) {
  const mb = await mediabunny();
  const input = new mb.Input({ source: new mb.BlobSource(file), formats: mb.ALL_FORMATS });
  const track = await input.getPrimaryAudioTrack().catch(() => null);
  if (!track || !(await track.canDecode())) return null;
  const duration = await input.computeDuration();
  let out = null;
  const sink = new mb.AudioBufferSink(track);
  for await (const { buffer, timestamp } of sink.buffers()) {
    out ||= new AudioBuffer({ numberOfChannels: Math.min(2, buffer.numberOfChannels), sampleRate: buffer.sampleRate, length: Math.ceil(duration * buffer.sampleRate) + buffer.length });
    const at = Math.round(timestamp * buffer.sampleRate);
    for (let c = 0; c < out.numberOfChannels; c++) {
      const src = buffer.getChannelData(Math.min(c, buffer.numberOfChannels - 1));
      out.getChannelData(c).set(src.subarray(0, Math.max(0, Math.min(src.length, out.length - at))), at);
    }
  }
  return out;
}

/** The mix of every audio clip: an AudioBuffer `duration` long, plus what was used. */
export async function mixTimeline({ duration, clips, files, onProgress = () => {} }) {
  const used = { audio: 0, video: 0, skipped: 0 };
  const segs = clips.filter((s) => s.end - s.start > 0.01 && s.start < duration);
  const decoded = new Map();
  const ctx = new OfflineAudioContext(2, Math.ceil(duration * RATE), RATE);
  const audio = segs.filter((s) => s.kind === 'audio');
  for (const [i, s] of audio.entries()) {
    if (!decoded.has(s.file)) decoded.set(s.file, files[s.file] ? await decodeAudio(files[s.file]).catch(() => null) : null);
    const buf = decoded.get(s.file);
    onProgress((i + 1) / audio.length * 0.8);
    if (!buf) { used.skipped++; continue; }
    const speed = s.speed || 1;
    const start = Math.max(0, s.start), end = Math.min(duration, s.end);
    const src = ctx.createBufferSource();
    src.buffer = buf;
    src.playbackRate.value = speed;
    src.connect(ctx.destination);
    src.start(start, s.inPoint || 0, (end - start) * speed);
    used.audio++;
  }
  used.video = segs.filter((s) => s.kind === 'video').length;
  if (!used.audio) throw new Error('There’s no sound on the timeline to caption. Unmute the voice-over or video tracks and try again.');
  const mix = await ctx.startRendering();
  // a limiter's job, kept simple: never clip
  for (let c = 0; c < mix.numberOfChannels; c++) {
    const d = mix.getChannelData(c);
    for (let i = 0; i < d.length; i++) d[i] = Math.max(-0.95, Math.min(0.95, d[i]));
  }
  return { mix, used };
}

/** The mix in a small MP4 (a black picture the shape of the sequence, plus the sound). */
export async function timelineFile({ name, sequence, duration, clips, files, onProgress = () => {} }) {
  const { mix, used } = await mixTimeline({ duration, clips, files, onProgress });
  const mb = await mediabunny();
  const k = Math.min(1, PREVIEW_LONG_SIDE / Math.max(sequence.width, sequence.height));
  const W = Math.max(2, Math.round((sequence.width * k) / 2) * 2), H = Math.max(2, Math.round((sequence.height * k) / 2) * 2);
  const output = new mb.Output({ format: new mb.Mp4OutputFormat({ fastStart: 'in-memory' }), target: new mb.BufferTarget() });
  const bitrate = 200e3;
  const vcodec = await mb.getFirstEncodableVideoCodec(globalThis.__exportCodecs || ['avc', 'vp9'], { width: W, height: H, bitrate });
  const acodec = await mb.getFirstEncodableAudioCodec(['aac', 'opus'], { numberOfChannels: 2, sampleRate: mix.sampleRate, bitrate: 160e3 });
  if (!vcodec || !acodec) throw new Error('This browser can’t put the timeline together. Try Chrome or Edge.');
  const cv = new OffscreenCanvas(W, H);
  const g = cv.getContext('2d');
  g.fillStyle = '#000'; g.fillRect(0, 0, W, H);
  const video = new mb.CanvasSource(cv, { codec: vcodec, bitrate, keyFrameInterval: 10 });
  const audio = new mb.AudioBufferSource({ codec: acodec, bitrate: 160e3 });
  output.addVideoTrack(video, { frameRate: 1 });
  output.addAudioTrack(audio);
  await output.start();
  const secs = Math.ceil(duration);
  for (let s = 0; s < secs; s++) {
    const n = Math.min(mix.sampleRate, mix.length - s * mix.sampleRate);
    if (n > 0) {
      const chunk = new AudioBuffer({ numberOfChannels: 2, length: n, sampleRate: mix.sampleRate });
      for (let c = 0; c < 2; c++) chunk.copyToChannel(mix.getChannelData(Math.min(c, mix.numberOfChannels - 1)).subarray(s * mix.sampleRate, s * mix.sampleRate + n), c);
      await audio.add(chunk);
    }
    await video.add(s, 1);
    if (s % 20 === 0) onProgress(0.8 + 0.2 * (s / secs));
  }
  video.close(); audio.close();
  await output.finalize();
  return { file: new File([output.target.buffer], name, { type: 'video/mp4' }), used };
}
