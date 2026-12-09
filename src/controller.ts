// Glue between the UI store, the audio engine, local storage and the device.
import { Engine } from './audio/engine';
import { installAudioUnlock } from './audio/unlock';
import { fileToDevicePcm, pcmToAudioBuffer, peaks } from './audio/pcm';
import { renderStarterKit, STARTER_FIRST_SLOT } from './audio/starterKit';
import { db, StoredSample } from './db';
import { connectWebMidi, DeviceSound, Ko2Device, normalizeName, webMidiSupported } from './device/ko2';
import { MockKo2 } from './device/mockDevice';
import { DeviceDebugError } from './device/sysex';
import { buildProjectTar, compareArchives, GROUP_IDS, GroupId, newProject, parseProjectTar, Project } from './format/project';
import { readPak, soundFromPakWav, writePpak } from './format/pak';
import { LibEntry, useStore } from './store';

const S = () => useStore.getState();
export const engine = new Engine(() => S().project);
installAudioUnlock(engine);
// handy for checking audio from the browser console
(window as unknown as { ko2?: unknown }).ko2 = { engine, store: useStore };
// Show unexpected errors on screen (handy on iPad, where there is no console).
window.addEventListener('error', (e) => useStore.getState().notify(`error: ${e.message}`, 'error'));
window.addEventListener('unhandledrejection', (e) => useStore.getState().notify(`error: ${(e.reason as Error)?.message ?? e.reason}`, 'error'));
let device: Ko2Device | null = null;
let midiOut: MIDIOutput | null = null;
let deviceSounds = new Map<number, DeviceSound>();
const loading = new Map<number, Promise<void>>();

engine.onState = (st) => useStore.setState({ playing: st.playing, tick: st.tick, songIndex: st.songIndex });
/** Keep the engine in step with the store: faders, FX, metronome, MIDI clock to the KO II. */
export function syncEngine() {
  const s = S();
  engine.metronome = s.metronome;
  engine.swing = s.swing;
  engine.mutes = new Set(s.mutes);
  const pm = new Set(s.padMutes), ps = new Set(s.padSolos);
  engine.padSilent = (g, p) => pm.has(`${g}:${p}`) || (ps.size > 0 && !ps.has(`${g}:${p}`));
  engine.local = !s.sync.clock || s.sync.local || !midiOut;
  engine.clockOut = s.sync.clock && midiOut ? sendRealtime : undefined;
  engine.applyMix();
}

function sendRealtime(byte: number, when: number) {
  const ctx = engine.ctx;
  if (!midiOut || !ctx) return;
  const at = performance.now() + Math.max(0, (when - ctx.currentTime) * 1000);
  try { midiOut.send([byte], at); } catch { /* port gone */ }
}

/** Is there a real KO II to send MIDI clock to? (not the demo device) */
export function canSendClock() {
  return !!midiOut;
}

useStore.subscribe((s, prev) => {
  if (s.project.faders !== prev.project.faders || s.project.fx !== prev.project.fx || s.metronome !== prev.metronome || s.swing !== prev.swing || s.sync !== prev.sync || s.mutes !== prev.mutes || s.padMutes !== prev.padMutes || s.padSolos !== prev.padSolos) syncEngine();
});

engine.onHit = (g, p) => useStore.setState((s) => ({ hits: { ...s.hits, [`${g}${p}`]: performance.now() } }));

function setBusy(label: string | null, done = 0, total = 0) {
  useStore.setState({ busy: label ? { label, done, total } : null });
}

function libFromStored(s: StoredSample): LibEntry {
  return {
    slot: s.slot, name: s.name, channels: s.channels, frames: s.frames, onDevice: s.onDevice, local: true,
    localOnly: !s.onDevice, deviceSize: s.deviceSize, peaks: peaks(s.pcm, s.channels, 48),
  };
}

function putLib(e: LibEntry) {
  useStore.setState((s) => ({ library: { ...s.library, [e.slot]: e } }));
}

// ------------------------------------------------------------ startup

export async function boot() {
  const [projects, samples, lastId] = await Promise.all([db.projects.all(), db.samples.all(), db.kv.get<string>('lastProject')]);
  let lib: Record<number, LibEntry> = {};
  for (const s of samples) lib[s.slot] = libFromStored(s);
  if (!samples.length) {
    // First run: give the user a playable kit + a demo beat.
    const kit = await renderStarterKit();
    for (const k of kit) {
      const rec: StoredSample = { slot: k.slot, name: k.name, channels: 1, frames: k.frames, pcm: k.pcm, onDevice: false, addedAt: Date.now() };
      await db.samples.put(rec);
      lib[k.slot] = libFromStored(rec);
    }
  }
  useStore.setState({ library: lib });
  projects.sort((a, b) => b.updatedAt - a.updatedAt);
  let current = projects.find((p) => p.id === lastId) ?? projects[0];
  if (!current) {
    current = demoProject();
    await db.projects.put(current);
    projects.unshift(current);
  }
  useStore.setState({ projects });
  S().openProject(current);
  void ensureProjectAudio();
}

function demoProject(): Project {
  const p = newProject('demo beat');
  p.bpm = 104;
  const a = p.groups.a;
  for (let i = 0; i < 12; i++) a.pads[i].slot = STARTER_FIRST_SLOT + i;
  // archive pads: 0='7' 1='8' 2='9' 3='4' ... 9='.' 10='0' 11='E'
  const kick = 9, snare = 10, hat = 11, oh = 6, clap = 7;
  const n = (pad: number, step: number, vel = 100) => ({ tick: step * 24, pad, note: 60, velocity: vel, duration: 24, flag: 0 });
  a.patterns[1] = {
    bars: 1, auto: [], extra: [],
    notes: [n(kick, 0), n(kick, 7, 80), n(kick, 10), n(snare, 4), n(snare, 12), ...[0, 2, 4, 6, 8, 10, 12, 14].map((s) => n(hat, s, s % 4 ? 70 : 100)), n(oh, 15, 70), n(clap, 12, 60)],
  };
  a.pads[kick].slot = STARTER_FIRST_SLOT; a.pads[snare].slot = STARTER_FIRST_SLOT + 1; a.pads[hat].slot = STARTER_FIRST_SLOT + 2;
  a.pads[oh].slot = STARTER_FIRST_SLOT + 3; a.pads[clap].slot = STARTER_FIRST_SLOT + 4;
  a.pads[0].slot = STARTER_FIRST_SLOT + 5; a.pads[1].slot = STARTER_FIRST_SLOT + 6; a.pads[2].slot = STARTER_FIRST_SLOT + 7;
  a.pads[3].slot = STARTER_FIRST_SLOT + 8; a.pads[4].slot = STARTER_FIRST_SLOT + 9; a.pads[5].slot = STARTER_FIRST_SLOT + 10; a.pads[8].slot = STARTER_FIRST_SLOT + 11;
  const b = p.groups.b;
  b.pads[9].slot = STARTER_FIRST_SLOT + 8; b.pads[9].playMode = 1; b.pads[9].release = 40;
  b.patterns[1] = { bars: 1, auto: [], extra: [], notes: [0, 3, 6, 8, 11, 14].map((s, i) => ({ tick: s * 24, pad: 9, note: [60, 60, 63, 60, 67, 65][i], velocity: 100, duration: 36, flag: 0 })) };
  return p;
}

// ------------------------------------------------------------ audio loading

/** Make sure every sample used by the project is decoded (fetching from the device if needed). */
export async function ensureProjectAudio() {
  const slots = new Set<number>();
  for (const g of GROUP_IDS) S().project.groups[g].pads.forEach((p) => p.slot && slots.add(p.slot));
  const need = [...slots].filter((s) => !engine.buffers.has(s));
  let i = 0;
  for (const slot of need) {
    if (need.length > 2) setBusy('loading samples', i, need.length);
    await loadSlotAudio(slot).catch(() => undefined);
    i++;
  }
  setBusy(null);
}

export function loadSlotAudio(slot: number): Promise<void> {
  if (engine.buffers.has(slot)) return Promise.resolve();
  if (loading.has(slot)) return loading.get(slot)!;
  const job = (async () => {
    const ctx = engine.ensure();
    const stored = await db.samples.get(slot);
    const dev = deviceSounds.get(slot);
    const stale = stored && dev && stored.onDevice && stored.deviceSize !== dev.size;
    if (stored && !stale) {
      engine.setBuffer(slot, pcmToAudioBuffer(ctx, stored.pcm, stored.channels));
      return;
    }
    if (dev && device) {
      const pcm = await device.readSound(slot, (d, t) => setBusy(`downloading ${dev.name}`, d, t));
      const rec: StoredSample = { slot, name: dev.name, channels: dev.channels, frames: dev.frames, pcm, onDevice: true, deviceSize: dev.size, addedAt: Date.now() };
      await db.samples.put(rec);
      putLib(libFromStored(rec));
      engine.setBuffer(slot, pcmToAudioBuffer(ctx, pcm, dev.channels));
    }
  })().finally(() => loading.delete(slot));
  loading.set(slot, job);
  return job;
}

export async function previewSlot(slot: number) {
  try {
    await loadSlotAudio(slot);
    setBusy(null);
    engine.previewSlot(slot);
  } catch (e) {
    fail(e);
  }
}

export function assignSlotToPad(slot: number) {
  const { group, pad, library } = S();
  const e = library[slot];
  S().edit((p) => {
    Object.assign(p.groups[group].pads[pad], {
      slot, trimStart: 0, trimLength: e?.frames ?? 0, pitch: 0, rootNote: 60, attack: 0, release: 255, playMode: 0, volume: 100, timeMode: 0,
    });
  });
  void loadSlotAudio(slot).then(() => setBusy(null));
}

/**
 * Swap the sample on one pad (like loading a new sound onto a pad on the KO II):
 * the trim resets to the whole new sample, the pad's other settings stay.
 */
export function swapPadSample(group: GroupId, pad: number, slot: number) {
  const e = S().library[slot];
  S().edit((p) => {
    Object.assign(p.groups[group].pads[pad], { slot, trimStart: 0, trimLength: e?.frames ?? 0 });
  });
  void loadSlotAudio(slot).then(() => setBusy(null));
}

// ------------------------------------------------------------ import

function freeSlot(from = 1): number {
  const lib = S().library;
  for (let s = from; s <= 999; s++) if (!lib[s] && !deviceSounds.has(s)) return s;
  for (let s = 1; s < from; s++) if (!lib[s] && !deviceSounds.has(s)) return s;
  throw new Error('All 999 sample slots are in use.');
}

/** Import audio files into the local library (first free slot from `startSlot`). Returns slots. */
export async function importAudioFiles(files: File[], startSlot?: number) {
  const slots: number[] = [];
  let at = startSlot ?? 700;
  for (const f of files) {
    try {
      setBusy(`importing ${f.name}`, slots.length, files.length);
      const { pcm, channels, frames, truncated } = await fileToDevicePcm(await f.arrayBuffer());
      const slot = startSlot && slots.length === 0 && !S().library[startSlot]?.onDevice ? startSlot : freeSlot(at);
      const rec: StoredSample = { slot, name: normalizeName(f.name), channels, frames, pcm, onDevice: false, addedAt: Date.now() };
      await db.samples.put(rec);
      engine.buffers.delete(slot);
      putLib(libFromStored(rec));
      slots.push(slot);
      at = slot + 1;
      if (truncated) S().notify(`${f.name} was longer than 20 s and was cut (KO II limit).`, 'info');
    } catch {
      S().notify(`Could not read ${f.name}. Try WAV, AIFF, MP3 or FLAC.`, 'error');
    }
  }
  setBusy(null);
  if (slots.length) S().notify(`Imported ${slots.length} sample${slots.length > 1 ? 's' : ''} (slot ${slots.join(', ')}).`, 'ok');
  return slots;
}

/** Import a .pak/.ppak backup: projects become local projects, sounds go into the library. */
export async function importPak(file: File) {
  try {
    setBusy(`reading ${file.name}`);
    const pak = readPak(new Uint8Array(await file.arrayBuffer()));
    let n = 0;
    for (const s of pak.sounds) {
      const w = soundFromPakWav(s.wav);
      if (!w) continue;
      setBusy('importing sounds', ++n, pak.sounds.length);
      const existing = S().library[s.slot];
      const dev = deviceSounds.get(s.slot);
      const sameAsDevice = !!dev && dev.size === w.pcm.length;
      const rec: StoredSample = {
        slot: s.slot, name: s.name.slice(0, 20), channels: w.channels, frames: Math.floor(w.pcm.length / 2 / w.channels), pcm: w.pcm,
        onDevice: sameAsDevice || (!!existing?.onDevice && existing.deviceSize === w.pcm.length), deviceSize: sameAsDevice ? dev!.size : existing?.deviceSize, addedAt: Date.now(),
      };
      await db.samples.put(rec);
      engine.buffers.delete(s.slot);
      putLib(libFromStored(rec));
    }
    const base = file.name.replace(/\.p?pak$/i, '');
    const imported: Project[] = [];
    for (const pr of pak.projects) {
      const p = parseProjectTar(pr.tar, `${base} p${String(pr.number).padStart(2, '0')}`, { kind: 'pak', project: pr.number });
      const used = GROUP_IDS.some((g) => Object.values(p.groups[g].patterns).some((pt) => pt.notes.length));
      if (!used && pak.projects.length > 1 && pr !== pak.projects[0]) continue; // skip empty projects of a full backup
      await db.projects.put(p);
      imported.push(p);
    }
    useStore.setState((s) => ({ projects: [...imported, ...s.projects] }));
    if (imported[0]) S().openProject(imported[0]);
    setBusy(null);
    S().notify(`Imported ${imported.length} project(s) and ${n} sound(s) from ${file.name}.`, 'ok');
    await ensureProjectAudio();
  } catch (e) {
    fail(e);
  }
}

export function exportPpak() {
  const p = S().project;
  const { tar } = buildProjectTar(p);
  const slots = new Set<number>();
  GROUP_IDS.forEach((g) => p.groups[g].pads.forEach((pad) => pad.slot && slots.add(pad.slot)));
  return (async () => {
    const sounds = [];
    for (const slot of slots) {
      const s = await db.samples.get(slot);
      if (s) sounds.push({ slot, name: s.name, pcm: s.pcm, channels: s.channels });
    }
    const bytes = writePpak({ projectNumber: p.origin?.project ?? 1, tar, sounds, deviceVersion: S().device.info?.os });
    download(bytes, `${p.name.replace(/[^\w -]+/g, '_')}.ppak`);
  })();
}

export function download(bytes: Uint8Array, name: string) {
  const url = URL.createObjectURL(new Blob([bytes as BlobPart]));
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}

// ------------------------------------------------------------ device

export async function connectDevice(demo = false) {
  if (device) return;
  useStore.setState({ device: { status: 'connecting', demo } });
  try {
    if (demo) {
      const mock = new MockKo2();
      mock.latencyMs = 1;
      // a few fake sounds so the demo device has content
      const kit = await renderStarterKit();
      kit.slice(0, 6).forEach((k, i) => mock.addSound(i + 1, k.name.replace('syn', 'demo'), new Int16Array(k.pcm.buffer.slice(0))));
      device = new Ko2Device(mock);
    } else {
      if (!webMidiSupported()) throw new Error('This browser has no WebMIDI. Use Chrome or Edge on your Mac.');
      const r = await connectWebMidi((msg) => useStore.setState({ device: { status: 'connecting', demo: false, step: msg } }));
      device = r.device;
      midiOut = r.output;
      r.access.addEventListener('statechange', (e) => {
        const ev = e as MIDIConnectionEvent;
        if (ev.port?.state === 'disconnected' && /EP-?133|K\.?O/i.test(ev.port?.name ?? '')) disconnectDevice('The KO II was unplugged.');
      });
    }
    device.client.onDebug = (err) => {
      useStore.setState({ device: { ...S().device, status: 'error', error: err.message } });
      S().notify(err.message, 'error');
    };
    if (!demo) useStore.setState({ device: { status: 'connecting', demo, step: 'saying hello to the KO II' } });
    const info = await device.greet().catch((e) => {
      throw new Error(`The KO II didn't answer the greeting (${(e as Error).message}). Make sure it's on the main screen (not in a menu), unplug and replug it, then connect again.`);
    });
    useStore.setState({ device: { status: 'on', info, demo } });
    syncEngine();
    await refreshDeviceSounds();
    S().notify(`Connected to ${info.product} (OS ${info.os}).`, 'ok');
  } catch (e) {
    device?.dispose();
    device = null;
    useStore.setState({ device: { status: 'error', error: (e as Error).message } });
    fail(e);
  }
}

export function disconnectDevice(msg?: string) {
  device?.dispose();
  device = null;
  midiOut = null;
  syncEngine();
  deviceSounds = new Map();
  useStore.setState((s) => {
    const lib: Record<number, LibEntry> = {};
    for (const e of Object.values(s.library)) if (e.local) lib[e.slot] = { ...e, onDevice: false };
    return { device: { status: 'off' }, library: lib };
  });
  if (msg) S().notify(msg, 'info');
}

export async function refreshDeviceSounds() {
  if (!device) return;
  setBusy('reading sample library');
  const list = await device.listSounds((d, t) => setBusy('reading sample library', d, t));
  deviceSounds = new Map(list.map((s) => [s.slot, s]));
  const stored = new Map((await db.samples.all()).map((s) => [s.slot, s]));
  const lib: Record<number, LibEntry> = {};
  for (const s of stored.values()) lib[s.slot] = libFromStored(s);
  for (const d of list) {
    let st = stored.get(d.slot);
    if (st && !st.onDevice && st.pcm.length === d.size) {
      // Same slot, same size (e.g. imported from this device's own backup): treat as the device's sound.
      st = { ...st, onDevice: true, deviceSize: d.size };
      await db.samples.put(st);
      stored.set(d.slot, st);
    }
    const same = st && (st.onDevice ? st.deviceSize === d.size : false);
    if (st && !st.onDevice) {
      // A browser-only sample sits on a slot the device uses: move ours out of the way.
      const to = freeSlotAvoiding(new Set([...stored.keys(), ...deviceSounds.keys()]));
      await relocateLocalSample(st, to);
      lib[to] = libFromStored({ ...st, slot: to });
      stored.set(to, { ...st, slot: to });
    }
    lib[d.slot] = {
      slot: d.slot, name: d.name, channels: d.channels, frames: d.frames, onDevice: true, local: !!same, localOnly: false,
      deviceSize: d.size, peaks: same ? lib[d.slot]?.peaks : undefined,
    };
    if (st && st.onDevice && !same) engine.buffers.delete(d.slot);
  }
  // Cached device sounds that are no longer on the device become browser-only.
  for (const st of stored.values()) if (st.onDevice && !deviceSounds.has(st.slot)) {
    await db.samples.put({ ...st, onDevice: false });
    lib[st.slot] = libFromStored({ ...st, onDevice: false });
  }
  useStore.setState({ library: lib });
  setBusy(null);
}

function freeSlotAvoiding(used: Set<number>) {
  for (let s = 999; s >= 1; s--) if (!used.has(s)) return s;
  throw new Error('No free sample slot.');
}

async function relocateLocalSample(st: StoredSample, to: number) {
  await db.samples.del(st.slot);
  await db.samples.put({ ...st, slot: to });
  const buf = engine.buffers.get(st.slot);
  engine.buffers.delete(st.slot);
  if (buf) engine.setBuffer(to, buf);
  remapSlots(new Map([[st.slot, to]]));
}

function remapSlots(map: Map<number, number>) {
  const fix = (p: Project) => {
    let changed = false;
    GROUP_IDS.forEach((g) => p.groups[g].pads.forEach((pad) => {
      const to = map.get(pad.slot);
      if (to) { pad.slot = to; changed = true; }
    }));
    return changed;
  };
  const cur = S().project;
  const copy: Project = JSON.parse(JSON.stringify(cur));
  if (fix(copy)) S().edit((p) => fix(p), { noUndo: true });
  for (const p of S().projects) if (p.id !== cur.id && fix(p)) void db.projects.put(p);
}

export async function loadProjectFromDevice(n: number) {
  if (!device) return;
  try {
    setBusy(`reading project ${n}`);
    const tar = await device.readProject(n, (d, t) => setBusy(`reading project ${n}`, d, t));
    const p = parseProjectTar(tar, `ko2 project ${n}`, { kind: 'device', project: n });
    await db.backups.add({ project: n, createdAt: Date.now(), label: `read from KO II project ${n}`, tar });
    await db.projects.put(p);
    useStore.setState((s) => ({ projects: [p, ...s.projects] }));
    S().openProject(p);
    useStore.setState({ dirtyDevice: false });
    setBusy(null);
    await ensureProjectAudio();
    S().notify(`Loaded project ${n} from the KO II.`, 'ok');
  } catch (e) {
    fail(e);
  }
}

export interface SavePlan { target: number; uploads: { from: number; to: number; name: string }[]; missing: number[]; warnings: string[] }

/** Work out what saving to the device will do, without touching it. */
export function planSave(target: number): SavePlan {
  const p = S().project;
  const lib = S().library;
  const uploads: SavePlan['uploads'] = [];
  const missing: number[] = [];
  // Slots that are taken: every device sound and every sample the browser knows,
  // so a moved upload can never land on another browser sample's slot.
  const taken = new Set<number>([...deviceSounds.keys(), ...Object.keys(lib).map(Number)]);
  const assigned = new Set<number>();
  const slots = new Set<number>();
  GROUP_IDS.forEach((g) => p.groups[g].pads.forEach((pad) => pad.slot && slots.add(pad.slot)));
  for (const slot of [...slots].sort((a, b) => a - b)) {
    const e = lib[slot];
    if (deviceSounds.has(slot) && !(e && e.localOnly)) continue; // already on the device
    if (!e || !e.local) { missing.push(slot); continue; }
    let to = slot;
    if (deviceSounds.has(to) || assigned.has(to)) {
      to = 999;
      while (to >= 1 && (taken.has(to) || assigned.has(to))) to--;
      if (to < 1) { missing.push(slot); continue; } // no free slot left on the KO II
    }
    assigned.add(to);
    uploads.push({ from: slot, to, name: e.name });
  }
  return { target, uploads, missing, warnings: buildProjectTar(p).warnings };
}

/**
 * Save the current project into a KO II project slot:
 *  1. upload browser-only samples (never overwriting a device sound)
 *  2. read the slot's current archive and keep it as a backup
 *  3. build the new archive on top of it (keeps tempo, FX and unknown data)
 *  4. write, read back and compare, then make the device reload it
 */
export async function saveToDevice(plan: SavePlan) {
  if (!device) return;
  const dev = device;
  try {
    for (const u of plan.uploads) {
      const s = await db.samples.get(u.from);
      if (!s) continue;
      setBusy(`uploading ${u.name}`);
      await dev.writeSound(u.to, s.pcm, s.name, s.channels, (d, t) => setBusy(`uploading ${u.name}`, d, t));
      const rec = { ...s, slot: u.to, onDevice: true, deviceSize: s.pcm.length };
      if (u.to !== u.from) { await db.samples.del(u.from); remapSlots(new Map([[u.from, u.to]])); }
      await db.samples.put(rec);
      deviceSounds.set(u.to, { slot: u.to, name: s.name, size: s.pcm.length, channels: s.channels, samplerate: 46875, frames: s.frames });
      const buf = engine.buffers.get(u.from);
      if (buf) engine.setBuffer(u.to, buf);
      putLib(libFromStored(rec));
      if (u.to !== u.from) useStore.setState((st) => { const l = { ...st.library }; delete l[u.from]; return { library: l }; });
    }
    setBusy(`backing up project ${plan.target}`);
    const before = await dev.readProject(plan.target);
    await db.backups.add({ project: plan.target, createdAt: Date.now(), label: `before saving "${S().project.name}"`, tar: before });

    const p: Project = JSON.parse(JSON.stringify(S().project));
    const checkpoint = parseProjectTar(before, '', { kind: 'device', project: plan.target });
    p.base = checkpoint.base; // merge onto the device's own archive for this slot
    const { tar } = buildProjectTar(p);
    await dev.writeProject(plan.target, tar, (d, t) => setBusy(`writing project ${plan.target}`, d, t));
    setBusy('verifying');
    const back = await dev.readProject(plan.target);
    const diffs = compareArchives(tar, back);
    if (diffs.length) throw new Error(`The KO II stored something different from what was sent (${diffs.slice(0, 3).join(', ')}). A backup of the previous version is in Projects → Backups.`);
    setBusy('reloading project on the KO II');
    await dev.reloadProject(plan.target);
    const saved = parseProjectTar(back, p.name, { kind: 'device', project: plan.target });
    S().edit((cur) => { cur.base = saved.base; cur.origin = { kind: 'device', project: plan.target }; }, { noUndo: true });
    useStore.setState({ dirtyDevice: false });
    setBusy(null);
    S().notify(`Saved to KO II project ${plan.target}. Give it a few seconds before pressing play on the device.`, 'ok');
  } catch (e) {
    fail(e);
  }
}

export async function uploadSampleToDevice(slot: number) {
  if (!device) return;
  try {
    const s = await db.samples.get(slot);
    if (!s) return;
    let to = slot;
    if (deviceSounds.has(slot)) to = freeSlotAvoiding(new Set([...deviceSounds.keys(), ...Object.keys(S().library).map(Number).filter((x) => x !== slot)]));
    await device.writeSound(to, s.pcm, s.name, s.channels, (d, t) => setBusy(`uploading ${s.name}`, d, t));
    if (to !== slot) { await db.samples.del(slot); remapSlots(new Map([[slot, to]])); }
    await db.samples.put({ ...s, slot: to, onDevice: true, deviceSize: s.pcm.length });
    setBusy(null);
    await refreshDeviceSounds();
    S().notify(`Uploaded ${s.name} to slot ${to}.`, 'ok');
  } catch (e) {
    fail(e);
  }
}

export async function deleteLocalSample(slot: number) {
  await db.samples.del(slot);
  engine.buffers.delete(slot);
  useStore.setState((s) => {
    const l = { ...s.library };
    const e = l[slot];
    if (e?.onDevice) l[slot] = { ...e, local: false, localOnly: false, peaks: undefined };
    else delete l[slot];
    return { library: l };
  });
}

/** KO II sample memory (64 MB). */
export const DEVICE_MEMORY = 64 * 1024 * 1024;

/** Rename a sample: on the KO II (if it is there) and in this browser. */
export async function renameSample(slot: number, name: string) {
  const clean = normalizeName(name);
  if (!clean) return;
  try {
    const e = S().library[slot];
    if (e?.onDevice) {
      if (!device) throw new Error('Connect the KO II to rename a sound that lives on it.');
      setBusy(`renaming ${slot}`);
      await device.renameSound(slot, clean);
      const d = deviceSounds.get(slot);
      if (d) deviceSounds.set(slot, { ...d, name: clean });
    }
    const st = await db.samples.get(slot);
    if (st) await db.samples.put({ ...st, name: clean });
    useStore.setState((s) => ({ library: { ...s.library, [slot]: { ...s.library[slot], name: clean } } }));
    setBusy(null);
    S().notify(`Slot ${String(slot).padStart(3, '0')} is now "${clean}".`, 'ok');
  } catch (e) {
    fail(e);
  }
}

/** Pads (in browser projects) that use a slot — to warn before deleting it. */
export function slotUsers(slot: number) {
  const out: string[] = [];
  for (const p of [S().project, ...S().projects.filter((x) => x.id !== S().project.id)]) {
    GROUP_IDS.forEach((g) => p.groups[g].pads.forEach((pad, i) => { if (pad.slot === slot) out.push(`${p.name} ${g.toUpperCase()}·${['7', '8', '9', '4', '5', '6', '1', '2', '3', '.', '0', 'ENTER'][i]}`); }));
  }
  return out;
}

/** Delete a sound from the KO II. A cached copy stays in the browser (as "only here"), so nothing is lost. */
export async function deleteDeviceSample(slot: number) {
  if (!device) return;
  try {
    // keep a copy first, so a delete can always be undone by uploading again
    if (!(await db.samples.get(slot))) await loadSlotAudio(slot);
    setBusy(`deleting slot ${slot}`);
    await device.deleteSound(slot);
    deviceSounds.delete(slot);
    const st = await db.samples.get(slot);
    if (st) await db.samples.put({ ...st, onDevice: false, deviceSize: undefined });
    setBusy(null);
    await refreshDeviceSounds();
    S().notify(st ? `Deleted slot ${slot} from the KO II. A copy is kept in this browser — upload it again any time.` : `Deleted slot ${slot} from the KO II.`, 'ok');
  } catch (e) {
    fail(e);
  }
}

/** Back up the whole KO II: all 9 projects and every sound, into one .pak download. */
export async function backupWholeDevice() {
  if (!device) return;
  try {
    const projects: { number: number; tar: Uint8Array }[] = [];
    for (let n = 1; n <= 9; n++) {
      setBusy(`backup: project ${n} of 9`, n - 1, 9);
      try { projects.push({ number: n, tar: await device.readProject(n) }); } catch { /* empty project slot */ }
    }
    if (!deviceSounds.size) await refreshDeviceSounds();
    const list = [...deviceSounds.values()];
    const sounds: { slot: number; name: string; pcm: Uint8Array; channels: number }[] = [];
    let i = 0;
    for (const d of list) {
      setBusy(`backup: sound ${++i} of ${list.length} · ${d.name}`, i, list.length);
      const st = await db.samples.get(d.slot);
      const pcm = st && st.onDevice && st.deviceSize === d.size ? st.pcm : await device.readSound(d.slot);
      sounds.push({ slot: d.slot, name: d.name, pcm, channels: d.channels });
    }
    const { writeFullPak } = await import('./format/pak');
    const bytes = writeFullPak({ projects, sounds, deviceVersion: S().device.info?.os });
    const stamp = new Date().toISOString().slice(0, 16).replace(/[:T]/g, '-');
    download(bytes, `ko2-full-backup-${stamp}.pak`);
    setBusy(null);
    S().notify(`Backed up ${projects.length} projects and ${sounds.length} sounds (${(bytes.length / 1048576).toFixed(1)} MB). Keep the file safe.`, 'ok');
  } catch (e) {
    fail(e);
  }
}

export async function backups() {
  return (await db.backups.all()).sort((a, b) => b.createdAt - a.createdAt);
}

export function isConnected() {
  return !!device;
}

function fail(e: unknown) {
  setBusy(null);
  const msg = e instanceof Error ? e.message : String(e);
  if (e instanceof DeviceDebugError) {
    useStore.setState({ device: { ...S().device, status: 'error', error: msg } });
  }
  S().notify(msg, 'error');
  console.error(e);
}

export { fail };
