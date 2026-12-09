// Sample conversions between files, the device's raw PCM and Web Audio.
import { DEVICE_SAMPLE_RATE } from '../device/ko2';

export const MAX_SECONDS = 20;

/** Device raw PCM (interleaved s16le) -> AudioBuffer. */
export function pcmToAudioBuffer(ctx: BaseAudioContext, pcm: Uint8Array, channels: number, rate = DEVICE_SAMPLE_RATE) {
  const view = new DataView(pcm.buffer, pcm.byteOffset, pcm.byteLength);
  const frames = Math.floor(pcm.byteLength / 2 / channels);
  const buf = ctx.createBuffer(channels, Math.max(1, frames), rate);
  for (let c = 0; c < channels; c++) {
    const ch = buf.getChannelData(c);
    for (let i = 0; i < frames; i++) ch[i] = view.getInt16((i * channels + c) * 2, true) / 32768;
  }
  return buf;
}

/** Decode any audio file and convert it to the device format (46875 Hz s16, mono or stereo, ≤ 20 s). */
export async function fileToDevicePcm(file: ArrayBuffer): Promise<{ pcm: Uint8Array; channels: number; frames: number; truncated: boolean }> {
  const tmp = new OfflineAudioContext(1, 1, 44100);
  const decoded = await tmp.decodeAudioData(file.slice(0));
  const channels = Math.min(2, decoded.numberOfChannels);
  let frames = Math.ceil(decoded.duration * DEVICE_SAMPLE_RATE);
  const truncated = frames > MAX_SECONDS * DEVICE_SAMPLE_RATE;
  frames = Math.min(frames, MAX_SECONDS * DEVICE_SAMPLE_RATE);
  const off = new OfflineAudioContext(channels, Math.max(1, frames), DEVICE_SAMPLE_RATE);
  const src = off.createBufferSource();
  src.buffer = decoded;
  src.connect(off.destination);
  src.start();
  const rendered = await off.startRendering();
  return { pcm: audioBufferToPcm(rendered), channels, frames: rendered.length, truncated };
}

export function audioBufferToPcm(buf: AudioBuffer): Uint8Array {
  const ch = buf.numberOfChannels;
  const out = new Uint8Array(buf.length * ch * 2);
  const dv = new DataView(out.buffer);
  const data = Array.from({ length: ch }, (_, c) => buf.getChannelData(c));
  for (let i = 0; i < buf.length; i++)
    for (let c = 0; c < ch; c++) {
      const s = Math.max(-1, Math.min(1, data[c][i]));
      dv.setInt16((i * ch + c) * 2, s < 0 ? s * 32768 : s * 32767, true);
    }
  return out;
}

/** Wrap raw s16 PCM into a WAV file (for exports / .pak backups). */
export function pcmToWav(pcm: Uint8Array, channels: number, rate = DEVICE_SAMPLE_RATE): Uint8Array {
  const out = new Uint8Array(44 + pcm.length);
  const dv = new DataView(out.buffer);
  const w = (o: number, s: string) => [...s].forEach((c, i) => (out[o + i] = c.charCodeAt(0)));
  w(0, 'RIFF'); dv.setUint32(4, 36 + pcm.length, true); w(8, 'WAVE');
  w(12, 'fmt '); dv.setUint32(16, 16, true); dv.setUint16(20, 1, true); dv.setUint16(22, channels, true);
  dv.setUint32(24, rate, true); dv.setUint32(28, rate * channels * 2, true); dv.setUint16(32, channels * 2, true); dv.setUint16(34, 16, true);
  w(36, 'data'); dv.setUint32(40, pcm.length, true);
  out.set(pcm, 44);
  return out;
}

/** Minimal PCM16 WAV reader (device backups are always plain 16-bit WAV). Falls back to null. */
export function wavToPcm(wav: Uint8Array): { pcm: Uint8Array; channels: number; rate: number } | null {
  const dv = new DataView(wav.buffer, wav.byteOffset, wav.byteLength);
  const tag = (o: number) => String.fromCharCode(wav[o], wav[o + 1], wav[o + 2], wav[o + 3]);
  if (wav.length < 12 || tag(0) !== 'RIFF' || tag(8) !== 'WAVE') return null;
  let o = 12, channels = 1, rate = DEVICE_SAMPLE_RATE, bits = 16, fmt = 1;
  while (o + 8 <= wav.length) {
    const id = tag(o), size = dv.getUint32(o + 4, true);
    if (id === 'fmt ') {
      fmt = dv.getUint16(o + 8, true); channels = dv.getUint16(o + 10, true); rate = dv.getUint32(o + 12, true); bits = dv.getUint16(o + 22, true);
    } else if (id === 'data') {
      if (fmt !== 1 || bits !== 16) return null;
      return { pcm: wav.slice(o + 8, o + 8 + Math.min(size, wav.length - o - 8)), channels, rate };
    }
    o += 8 + size + (size & 1);
  }
  return null;
}

/** Downsampled peak data for drawing waveforms. */
export function peaks(pcm: Uint8Array, channels: number, buckets = 64): number[] {
  const dv = new DataView(pcm.buffer, pcm.byteOffset, pcm.byteLength);
  const frames = Math.floor(pcm.byteLength / 2 / channels);
  const per = Math.max(1, Math.floor(frames / buckets));
  const out: number[] = [];
  for (let b = 0; b < buckets; b++) {
    let m = 0;
    for (let i = b * per; i < Math.min(frames, (b + 1) * per); i += 4) m = Math.max(m, Math.abs(dv.getInt16(i * channels * 2, true)));
    out.push(m / 32768);
  }
  return out;
}
