// What the server's ffprobe used to tell the pages about a video: size, length, frame rate, codecs.
// Read in the browser with mediabunny; a plain <video> element is the fallback for containers it can't open.
import { mediabunny } from './audio.js';

export class MediaError extends Error {}

const CODEC_NAMES = { avc: 'h264', hevc: 'hevc', vp9: 'vp9', vp8: 'vp8', av1: 'av1' };

function elementProbe(file) {
  return new Promise((resolve, reject) => {
    const v = document.createElement('video');
    const url = URL.createObjectURL(file);
    const done = (fn, x) => { URL.revokeObjectURL(url); fn(x); };
    v.preload = 'metadata';
    v.muted = true;
    v.onloadedmetadata = () => done(resolve, {
      width: v.videoWidth, height: v.videoHeight, rotation: 0, fps: null, duration: v.duration,
      vcodec: 'unknown', acodec: 'unknown', pixFmt: null, bitRate: 0, format: null, size: file.size,
    });
    v.onerror = () => done(reject, new MediaError('This file could not be read as a video.'));
    v.src = url;
  });
}

export async function probeFile(file) {
  let info;
  try {
    const mb = await mediabunny();
    const input = new mb.Input({ source: new mb.BlobSource(file), formats: mb.ALL_FORMATS });
    const vt = await input.getPrimaryVideoTrack();
    if (!vt) throw new MediaError('No video stream found in this file.');
    const at = await input.getPrimaryAudioTrack().catch(() => null);
    const duration = await input.computeDuration();
    const stats = await vt.computePacketStats(120).catch(() => null);
    info = {
      width: vt.displayWidth, height: vt.displayHeight, rotation: vt.rotation || 0,
      fps: stats?.averagePacketRate ? Math.round(stats.averagePacketRate * 1000) / 1000 : null,
      duration,
      vcodec: CODEC_NAMES[vt.codec] || vt.codec || 'unknown',
      profile: null, pixFmt: null,
      bitRate: duration ? Math.round((file.size * 8) / duration) : 0,
      acodec: at ? (at.codec || 'unknown') : null,
      format: null, size: file.size,
    };
  } catch (e) {
    if (e instanceof MediaError) throw e;
    info = await elementProbe(file); // a container mediabunny doesn't open: whatever the browser can play
  }
  if (!(info.width > 0 && info.height > 0 && info.duration > 0)) throw new MediaError('This file could not be read as a video.');
  return info;
}
