// .pak / .ppak containers: ZIP with leading-slash entries
//   /meta.json, /projects/PNN.tar, /sounds/NNN name.wav
import { unzipSync, zipSync, strToU8 } from 'fflate';
import { pcmToWav, wavToPcm } from '../audio/pcm';

export interface PakContents {
  meta: Record<string, unknown>;
  projects: { number: number; tar: Uint8Array }[];
  sounds: { slot: number; name: string; wav: Uint8Array }[];
}

export function readPak(bytes: Uint8Array): PakContents {
  const files = unzipSync(bytes);
  const out: PakContents = { meta: {}, projects: [], sounds: [] };
  for (const [rawName, data] of Object.entries(files)) {
    const name = rawName.replace(/^\/+/, '');
    if (name === 'meta.json') {
      try { out.meta = JSON.parse(new TextDecoder().decode(data)); } catch { /* ignore */ }
      continue;
    }
    const pm = name.match(/^projects\/P?(\d{2})\.tar$/i);
    if (pm) { out.projects.push({ number: Number(pm[1]), tar: data }); continue; }
    const sm = name.match(/^sounds\/(\d{3}) (.*)\.wav$/i);
    if (sm) out.sounds.push({ slot: Number(sm[1]), name: sm[2], wav: data });
  }
  out.projects.sort((a, b) => a.number - b.number);
  out.sounds.sort((a, b) => a.slot - b.slot);
  return out;
}

export function soundFromPakWav(wav: Uint8Array) {
  return wavToPcm(wav);
}

/** A single-project pack the official EP Sample Tool can also restore. */
/** A whole-device backup: every project plus every sound, in one .pak. */
export function writeFullPak(opts: {
  projects: { number: number; tar: Uint8Array }[];
  sounds: { slot: number; name: string; pcm: Uint8Array; channels: number }[];
  deviceVersion?: string;
}): Uint8Array {
  const meta = {
    info: 'teenage engineering - pak file', pak_version: 1, pak_type: 'user', pak_release: '1.2.0',
    device_name: 'EP-133', device_sku: 'TE032AS001', device_version: opts.deviceVersion ?? '2.0.5',
    generated_at: new Date().toISOString(), author: 'computer', base_sku: 'TE032AS001',
  };
  const files: Record<string, Uint8Array> = { '/meta.json': strToU8(JSON.stringify(meta, null, 2)) };
  for (const p of opts.projects) files[`/projects/P${String(p.number).padStart(2, '0')}.tar`] = p.tar;
  for (const s of opts.sounds) files[`/sounds/${String(s.slot).padStart(3, '0')} ${s.name.replace(/[\\/]/g, '')}.wav`] = pcmToWav(s.pcm, s.channels);
  return zipSync(files as any, { level: 6 });
}

export function writePpak(opts: {
  projectNumber: number;
  tar: Uint8Array;
  sounds: { slot: number; name: string; pcm: Uint8Array; channels: number }[];
  deviceVersion?: string;
}): Uint8Array {
  const meta = {
    info: 'teenage engineering - pak file',
    pak_version: 1,
    pak_type: 'project',
    pak_release: '1.2.0',
    device_name: 'EP-133',
    device_sku: 'TE032AS001',
    device_version: opts.deviceVersion ?? '2.0.5',
    generated_at: new Date().toISOString(),
    author: 'computer',
    base_sku: 'TE032AS001',
  };
  const files: Record<string, Uint8Array | [Uint8Array, { level: 0 }]> = {
    '/meta.json': strToU8(JSON.stringify(meta, null, 2)),
    [`/projects/P${String(opts.projectNumber).padStart(2, '0')}.tar`]: opts.tar,
  };
  for (const s of opts.sounds) {
    files[`/sounds/${String(s.slot).padStart(3, '0')} ${s.name.replace(/[\\/]/g, '')}.wav`] = pcmToWav(s.pcm, s.channels);
  }
  return zipSync(files as any, { level: 6 });
}
