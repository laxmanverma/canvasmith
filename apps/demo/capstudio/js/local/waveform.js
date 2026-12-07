// The loudness outline drawn on the timeline: the peak level of the file's sound, `rate` values per
// second (0..1). Read in the browser; null when the sound can't be decoded here.
import { mediabunny } from './audio.js';

export async function waveformPeaks(file, rate = 50) {
  const mb = await mediabunny();
  const input = new mb.Input({ source: new mb.BlobSource(file), formats: mb.ALL_FORMATS });
  const track = await input.getPrimaryAudioTrack().catch(() => null);
  if (!track || !(await track.canDecode())) return null;
  const duration = await input.computeDuration();
  const peaks = new Float32Array(Math.ceil(duration * rate) + 1);
  const sink = new mb.AudioBufferSink(track);
  for await (const { buffer, timestamp } of sink.buffers()) {
    const sr = buffer.sampleRate, ch = buffer.numberOfChannels, n = buffer.length;
    const data = Array.from({ length: ch }, (_, c) => buffer.getChannelData(c));
    for (let i = 0; i < n; i++) {
      let v = 0;
      for (let c = 0; c < ch; c++) v += data[c][i];
      v = Math.abs(v / ch);
      const k = Math.floor((timestamp + i / sr) * rate);
      if (k >= 0 && k < peaks.length && v > peaks[k]) peaks[k] = v;
    }
  }
  return { rate, peaks: Array.from(peaks, (v) => Math.round(Math.min(1, v) * 1000) / 1000) };
}
