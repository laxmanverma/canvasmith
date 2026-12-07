// "Video with a subtitle track": the original picture and sound copied as they are (no re-encoding),
// with the captions added as a WebVTT track viewers can switch on and off. Done in the browser with mediabunny.
import { Unsupported, exportName } from './browserexport.js';

const LIB = '/vendor/mediabunny-1.61.0.min.js';
const ISO3 = { en: 'eng', hi: 'hin', bn: 'ben', ta: 'tam', te: 'tel', mr: 'mar', gu: 'guj', kn: 'kan', ml: 'mal', pa: 'pan',
  ur: 'urd', as: 'asm', ne: 'nep', ar: 'ara', zh: 'zho', fr: 'fra', de: 'deu', es: 'spa', pt: 'por', ja: 'jpn', ko: 'kor',
  ru: 'rus', it: 'ita', nl: 'nld', tr: 'tur', id: 'ind', ms: 'msa', th: 'tha', vi: 'vie', sa: 'san', sd: 'snd' };

export const iso3 = (code) => ISO3[String(code || '').split('-')[0]] || 'und';

export async function exportSoftSubs({ file, name, vtt, language = 'und', onProgress, signal }) {
  if (!file) throw new Unsupported('The original file is not in this tab.');
  const mb = await import(LIB);
  const ext = /\.mkv$/i.test(name) ? '.mkv' : /\.mov$/i.test(name) ? '.mov' : '.mp4';
  const format = ext === '.mkv' ? new mb.MkvOutputFormat() : ext === '.mov' ? new mb.MovOutputFormat({ fastStart: 'in-memory' }) : new mb.Mp4OutputFormat({ fastStart: 'in-memory' });
  const input = new mb.Input({ source: new mb.BlobSource(file), formats: mb.ALL_FORMATS });
  const output = new mb.Output({ format, target: new mb.BufferTarget() });

  const vt = await input.getPrimaryVideoTrack();
  const at = await input.getPrimaryAudioTrack().catch(() => null);
  if (!vt?.codec) throw new Unsupported('This video’s format can’t be copied into a new file here. Download the caption files instead.');
  const duration = await input.computeDuration();

  // The picture and the sound are copied packet by packet, as they are: nothing is re-encoded.
  const vsrc = new mb.EncodedVideoPacketSource(vt.codec);
  output.addVideoTrack(vsrc, { rotation: vt.rotation || 0 });
  const asrc = at?.codec ? new mb.EncodedAudioPacketSource(at.codec) : null;
  if (asrc) output.addAudioTrack(asrc);
  const subs = new mb.TextSubtitleSource('webvtt');
  output.addSubtitleTrack(subs, { languageCode: iso3(language), name: 'Captions' });

  const t0 = performance.now();
  let done = 0;
  const copy = async (track, source) => {
    const meta = { decoderConfig: await track.getDecoderConfig() };
    let first = true;
    for await (const packet of new mb.EncodedPacketSink(track).packets()) {
      if (signal?.aborted) throw new DOMException('Cancelled', 'AbortError');
      await source.add(packet, first ? meta : undefined);
      first = false;
      if (track === vt) { done = Math.max(done, packet.timestamp); onProgress?.(Math.min(0.99, done / (duration || 1)), (performance.now() - t0) / 1000); }
    }
    source.close();
  };
  try {
    await output.start();
    await subs.add(vtt);
    subs.close();
    await Promise.all([copy(vt, vsrc), at && asrc ? copy(at, asrc) : null]);
    await output.finalize();
  } catch (e) {
    await output.cancel?.().catch(() => {});
    if (e?.name === 'AbortError') throw e;
    throw new Unsupported(`${e.message} Download the caption files instead.`);
  }
  const blob = new Blob([output.target.buffer], { type: ext === '.mkv' ? 'video/x-matroska' : ext === '.mov' ? 'video/quicktime' : 'video/mp4' });
  return { blob, file: exportName(name, ext), size: blob.size, elapsed: (performance.now() - t0) / 1000 };
}
