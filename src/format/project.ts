// KO II project model <-> device project TAR.
//
// Byte layouts follow the public reverse-engineering notes (EP-133 OS 2.x).
// Writing obeys the firmware's safety rules:
//   * pad record byte 0 and pattern header byte 0 are always 0
//   * we never fabricate a `settings` member (only patch the device's own)
//   * every defined scene references a pattern for all four groups and every
//     referenced pattern exists as a member
//   * pattern members are kept in device order (a01.., b01.., ...)
import { buildTar, parseTar, TarMember } from './tar';

export const GROUP_IDS = ['a', 'b', 'c', 'd'] as const;
export type GroupId = (typeof GROUP_IDS)[number];
export const PPQN = 96;
export const TICKS_PER_BAR = PPQN * 4;
export const TICKS_PER_STEP = PPQN / 4;

/**
 * Pads in archive order (p01..p12). This is the physical keypad read top-left
 * to bottom-right: 7 8 9 / 4 5 6 / 1 2 3 / . 0 ENTER.
 */
export const PAD_LABELS = ['7', '8', '9', '4', '5', '6', '1', '2', '3', '.', '0', 'E'];
/** MIDI note offset (from the group's base note) for each archive pad. */
export const PAD_NOTE_OFFSET = [9, 10, 11, 6, 7, 8, 3, 4, 5, 0, 1, 2];
/** The KO II's KEYS scales (system settings → SCA), with the names its display shows. */
export const SCALES: { id: string; name: string; steps: number[] }[] = [
  { id: '12T', name: 'chromatic (12 tone, default)', steps: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11] },
  { id: 'MAJ', name: 'major (ionian)', steps: [0, 2, 4, 5, 7, 9, 11] },
  { id: 'MIN', name: 'minor (aeolian)', steps: [0, 2, 3, 5, 7, 8, 10] },
  { id: 'DOR', name: 'dorian', steps: [0, 2, 3, 5, 7, 9, 10] },
  { id: 'PHR', name: 'phrygian', steps: [0, 1, 3, 5, 7, 8, 10] },
  { id: 'LYD', name: 'lydian', steps: [0, 2, 4, 6, 7, 9, 11] },
  { id: 'MIX', name: 'mixolydian', steps: [0, 2, 4, 5, 7, 9, 10] },
  { id: 'LOC', name: 'locrian', steps: [0, 1, 3, 5, 6, 8, 10] },
  { id: 'MA.P', name: 'major pentatonic', steps: [0, 2, 4, 7, 9] },
  { id: 'MI.P', name: 'minor pentatonic', steps: [0, 3, 5, 7, 10] },
];
export const inScale = (note: number, scale: number, root: number) => SCALES[scale].steps.includes((((note - root) % 12) + 12) % 12);
export const GROUP_BASE_NOTE = { a: 36, b: 48, c: 60, d: 72 } as const;

export type PlayMode = 0 | 1 | 2; // oneshot / key / legato

export interface Pad {
  slot: number; // 0 = empty, 1..999 sample slot
  volume: number; // 0..200, 100 = unity
  pitch: number; // -12..12 semitones
  pan: number; // -16..16
  attack: number; // 0..255
  release: number; // 0..255 (255 = play through)
  playMode: PlayMode;
  rootNote: number;
  trimStart: number; // frames
  trimLength: number; // frames, 0 = whole sample
  choke: boolean;
  timeMode: number;
  sampleBpm: number;
  midiChannel: number;
}

export interface Note { tick: number; pad: number; note: number; velocity: number; duration: number; flag: number }
/** A recorded fader move: latching, value 0..32767 (never more — the device loops `err fader 93`). */
export interface FaderPoint { tick: number; param: number; value: number; kind: number; tail: number }
export interface Pattern { bars: number; notes: Note[]; auto: FaderPoint[]; extra: number[][] }

/** Fader parameters, same index as the device (printed above the pads, archive pad order). */
export const FADER_PARAMS = ['LVL', 'PTC', 'TIM', 'LPF', 'HPF', 'FX', 'ATK', 'REL', 'PAN', 'TUNE', 'VEL', 'MOD'] as const;
export const FADER_MAX = 32767;

/** Group faders: which parameter each group's fader controls, and its resting positions (-1 = untouched, else 0..1). */
export interface Faders { assign: Record<GroupId, number>; base: Record<GroupId, number[]> }

export const FX_TYPES = ['off', 'delay', 'reverb', 'distortion', 'chorus', 'filter', 'compressor'] as const;
export const FX_KNOBS: [string, string][] = [['', ''], ['time', 'feedback'], ['length', 'color'], ['drive', 'color'], ['rate', 'feedback'], ['cutoff', 'resonance'], ['drive', 'speed']];
/** Master FX + output compressor + sidechain, as stored in the device's `fx_settings`. */
export interface MasterFx {
  type: number; // 0..6
  x: number[]; // knob X per effect type 1..6 (index 0..5), 0..1
  y: number[]; // knob Y per effect type
  outDrive: number;
  outSpeed: number;
  sc?: { length: number; shape: number; route: number[] }; // route: u16 per group, bit15 = destination, bits 0..11 = source pads
}
export interface Group { pads: Pad[]; patterns: Record<number, Pattern> }
export interface Scene { patterns: [number, number, number, number]; num: number; den: number }

export interface Project {
  id: string;
  name: string;
  bpm: number;
  groups: Record<GroupId, Group>;
  scenes: Scene[];
  song: number[]; // 1-based scene numbers
  faders: Faders;
  /** Only present when the project came from a KO II (we never invent an fx_settings member). */
  fx?: MasterFx;
  /** Device archive this project was loaded from — unknown bytes are preserved on save. */
  base?: { members: { name: string; type: 'file' | 'dir'; data: number[] }[] };
  origin?: { kind: 'device' | 'pak' | 'new'; project?: number };
  updatedAt: number;
}

export function defaultPad(): Pad {
  return {
    slot: 0, volume: 100, pitch: 0, pan: 0, attack: 0, release: 255, playMode: 0, rootNote: 60,
    trimStart: 0, trimLength: 0, choke: false, timeMode: 0, sampleBpm: 120, midiChannel: 0,
  };
}

export function emptyPattern(bars = 1): Pattern {
  return { bars, notes: [], auto: [], extra: [] };
}

export function defaultFaders(): Faders {
  const base = {} as Faders['base'];
  for (const g of GROUP_IDS) base[g] = Array(12).fill(-1);
  return { assign: { a: 0, b: 0, c: 0, d: 0 }, base };
}

/** Bar length in ticks for a scene's time signature (4/4 = 384). */
export function barTicks(scene?: Pick<Scene, 'num' | 'den'>) {
  if (!scene) return TICKS_PER_BAR;
  return Math.max(TICKS_PER_STEP, Math.round((scene.num * TICKS_PER_BAR) / scene.den));
}

export function eventCount(p: Pattern) {
  return p.notes.length + (p.auto?.length ?? 0) + p.extra.length;
}

const isAutoRecord = (r: ArrayLike<number>) => (r[2] === 1 || r[2] === 5) && r[3] < 12 && r[4] === 0;

/** Bring projects saved by older versions up to date (fader lane, faders). */
export function normalizeProject(p: Project): Project {
  p.faders ??= defaultFaders();
  for (const g of GROUP_IDS) for (const pat of Object.values(p.groups[g].patterns)) {
    pat.auto ??= [];
    const keep: number[][] = [];
    for (const r of pat.extra) {
      if (isAutoRecord(r)) pat.auto.push({ tick: r[0] | (r[1] << 8), param: r[3], value: r[5] | (r[6] << 8), kind: r[2], tail: r[7] });
      else keep.push(r);
    }
    pat.extra = keep;
  }
  return p;
}

export function newProject(name = 'new project'): Project {
  const groups = {} as Record<GroupId, Group>;
  for (const g of GROUP_IDS) groups[g] = { pads: Array.from({ length: 12 }, defaultPad), patterns: { 1: emptyPattern(1) } };
  return {
    id: crypto.randomUUID(), name, bpm: 120, groups,
    scenes: [{ patterns: [1, 1, 1, 1], num: 4, den: 4 }], song: [1], faders: defaultFaders(),
    origin: { kind: 'new' }, updatedAt: Date.now(),
  };
}

// ---------------------------------------------------------------- decoding

const f32 = (b: Uint8Array, at: number) => new DataView(b.buffer, b.byteOffset + at, 4).getFloat32(0, true);
const i8 = (v: number) => (v > 127 ? v - 256 : v);
const u32le = (b: Uint8Array, at: number) => (b[at] | (b[at + 1] << 8) | (b[at + 2] << 16) | (b[at + 3] << 24)) >>> 0;

export function decodePad(b: Uint8Array): Pad {
  if (b.length < 26) return defaultPad();
  return {
    slot: b[1] | (b[2] << 8),
    midiChannel: b[3],
    trimStart: u32le(b, 4),
    trimLength: u32le(b, 8),
    sampleBpm: Number.isFinite(f32(b, 12)) ? f32(b, 12) : 0,
    volume: b[16],
    pitch: i8(b[17]),
    pan: i8(b[18]),
    attack: b[19],
    release: b[20],
    timeMode: b[21],
    choke: b[22] !== 0,
    playMode: (b[23] <= 2 ? b[23] : 0) as PlayMode,
    rootNote: b[24] || 60,
  };
}

export function decodePattern(b: Uint8Array): Pattern {
  const bars = Math.max(1, b[1] || 1);
  const notes: Note[] = [];
  const auto: FaderPoint[] = [];
  const extra: number[][] = [];
  for (let o = 4; o + 8 <= b.length; o += 8) {
    const r = b.subarray(o, o + 8);
    if (r[2] % 8 === 0 && r[2] / 8 < 12 && r[4] > 0) {
      notes.push({ tick: r[0] | (r[1] << 8), pad: r[2] / 8, note: r[3], velocity: r[4], duration: r[5] | (r[6] << 8), flag: r[7] });
    } else if (isAutoRecord(r)) {
      auto.push({ tick: r[0] | (r[1] << 8), param: r[3], value: r[5] | (r[6] << 8), kind: r[2], tail: r[7] });
    } else {
      extra.push(Array.from(r)); // unknown — kept verbatim
    }
  }
  return { bars, notes, auto, extra };
}

const SCENE_HEADER = 7, SCENE_CHUNK = 6, SCENES_SIZE = 712;
const TRAILER = SCENE_HEADER + 99 * SCENE_CHUNK; // 601
const CURSOR_AT = TRAILER + 3, SONG_LEN_AT = TRAILER + 11, SONG_AT = TRAILER + 12;

export function decodeScenes(b: Uint8Array): { scenes: Scene[]; song: number[] } {
  const scenes: Scene[] = [];
  let last = 0;
  for (let i = 0; i < 99; i++) {
    const o = SCENE_HEADER + i * SCENE_CHUNK;
    const p = [b[o], b[o + 1], b[o + 2], b[o + 3]];
    if (p.some((x) => x > 0)) last = i + 1;
    scenes.push({ patterns: p as Scene['patterns'], num: b[o + 4] || 4, den: b[o + 5] || 4 });
  }
  const count = Math.max(last, Math.min(99, b[CURSOR_AT] || 0), 1);
  const defined = scenes.slice(0, count).map((s) => ({ ...s, patterns: s.patterns.map((x) => x || 1) as Scene['patterns'] }));
  const songLen = b.length > SONG_LEN_AT ? b[SONG_LEN_AT] : 0;
  const song = Array.from(b.subarray(SONG_AT, SONG_AT + songLen)).filter((x) => x >= 1 && x <= defined.length);
  return { scenes: defined, song: song.length ? song : defined.map((_, i) => i + 1) };
}

const unit = (v: number, d = 0.5) => (Number.isFinite(v) ? Math.max(0, Math.min(1, v)) : d);

export function decodeFx(b: Uint8Array): MasterFx {
  const fx: MasterFx = {
    type: b[4] <= 6 ? b[4] : 0,
    x: Array.from({ length: 6 }, (_, i) => unit(f32(b, 12 + i * 4))),
    y: Array.from({ length: 6 }, (_, i) => unit(f32(b, 76 + i * 4))),
    outDrive: unit(f32(b, 136), 0),
    outSpeed: unit(f32(b, 140)),
  };
  if (b.length >= 160) {
    fx.sc = {
      length: unit(f32(b, 144)), shape: unit(f32(b, 148)),
      route: [0, 1, 2, 3].map((g) => b[152 + g * 2] | (b[153 + g * 2] << 8)),
    };
  }
  return fx;
}

/** Patch our FX values into the device's own fx_settings bytes (unknown bytes untouched). */
export function encodeFx(fx: MasterFx, base: Uint8Array): Uint8Array {
  const b = new Uint8Array(base);
  const dv = new DataView(b.buffer);
  b[4] = clamp(fx.type, 0, 6);
  for (let i = 0; i < 6; i++) {
    dv.setFloat32(12 + i * 4, unit(fx.x[i]), true);
    dv.setFloat32(76 + i * 4, unit(fx.y[i]), true);
  }
  if (b.length >= 144) {
    dv.setFloat32(136, unit(fx.outDrive, 0), true);
    dv.setFloat32(140, unit(fx.outSpeed), true);
  }
  if (fx.sc && b.length >= 160) {
    dv.setFloat32(144, unit(fx.sc.length), true);
    dv.setFloat32(148, unit(fx.sc.shape), true);
    fx.sc.route.forEach((r, g) => dv.setUint16(152 + g * 2, (r & 0x8fff) >>> 0, true));
  }
  return b;
}

export function parseProjectTar(tar: Uint8Array, name: string, origin: Project['origin']): Project {
  const members = parseTar(tar);
  const get = (n: string) => members.find((m) => m.name === n && m.type === 'file')?.data;
  const p = newProject(name);
  p.origin = origin;
  for (const g of GROUP_IDS) {
    p.groups[g].patterns = {};
    for (let i = 0; i < 12; i++) {
      const d = get(`pads/${g}/p${String(i + 1).padStart(2, '0')}`);
      if (d) p.groups[g].pads[i] = decodePad(d);
    }
  }
  for (const m of members) {
    const mm = m.type === 'file' && m.name.match(/^patterns\/([abcd])(\d+)$/);
    if (mm) p.groups[mm[1] as GroupId].patterns[Number(mm[2])] = decodePattern(m.data);
  }
  const scenes = get('scenes');
  if (scenes && scenes.length >= TRAILER) {
    const s = decodeScenes(scenes);
    p.scenes = s.scenes;
    p.song = s.song;
  }
  const settings = get('settings');
  if (settings && settings.length >= 8) {
    const bpm = f32(settings, 4);
    if (bpm >= 40 && bpm <= 400) p.bpm = Math.round(bpm * 100) / 100;
    if (settings.length >= 220) {
      GROUP_IDS.forEach((g, gi) => {
        for (let k = 0; k < 12; k++) {
          const v = f32(settings, 24 + gi * 48 + k * 4);
          p.faders.base[g][k] = Number.isFinite(v) && v >= 0 ? Math.min(1, v) : -1;
        }
        p.faders.assign[g] = settings[216 + gi] < 12 ? settings[216 + gi] : 0;
      });
    }
  }
  const fx = get('fx_settings');
  if (fx && fx.length >= 144) p.fx = decodeFx(fx);
  // Make sure every scene-referenced pattern exists in the model.
  for (const s of p.scenes) GROUP_IDS.forEach((g, gi) => {
    const n = s.patterns[gi];
    if (!p.groups[g].patterns[n]) p.groups[g].patterns[n] = emptyPattern(1);
  });
  p.base = { members: members.map((m) => ({ name: m.name, type: m.type, data: Array.from(m.data) })) };
  return p;
}

// ---------------------------------------------------------------- encoding

function encodePad(pad: Pad, base?: Uint8Array): Uint8Array {
  const b = new Uint8Array(base && base.length >= 26 ? base : new Uint8Array(26));
  if (!base || base.length < 26) {
    new DataView(b.buffer).setFloat32(12, 120, true);
    b[16] = 100; b[20] = 255; b[24] = 60;
  }
  const dv = new DataView(b.buffer);
  b[0] = 0; // must be zero, or the pad is silenced
  b[1] = pad.slot & 0xff;
  b[2] = (pad.slot >> 8) & 0xff;
  b[3] = clamp(pad.midiChannel, 0, 16);
  dv.setUint32(4, Math.max(0, Math.round(pad.trimStart)) >>> 0, true);
  dv.setUint32(8, Math.max(0, Math.round(pad.trimLength)) >>> 0, true);
  dv.setFloat32(12, pad.sampleBpm ? clampF(pad.sampleBpm, 1, 399) : 0, true);
  b[16] = clamp(pad.volume, 0, 200);
  b[17] = clamp(pad.pitch, -12, 12) & 0xff;
  b[18] = clamp(pad.pan, -16, 16) & 0xff;
  b[19] = clamp(pad.attack, 0, 255);
  b[20] = clamp(pad.release, 0, 255);
  b[21] = clamp(pad.timeMode, 0, 3);
  b[22] = pad.choke ? Math.max(1, base?.[22] ?? 1) : 0;
  b[23] = clamp(pad.playMode, 0, 2);
  b[24] = clamp(pad.rootNote, 0, 127);
  return b;
}

export function encodePattern(p: Pattern): Uint8Array {
  const recs: { tick: number; order: number; bytes: number[] }[] = [];
  for (const r of p.extra) recs.push({ tick: r[0] | (r[1] << 8), order: 0, bytes: r });
  for (const a of p.auto ?? []) {
    const tick = clamp(a.tick, 0, 65535);
    const v = clamp(a.value, 0, FADER_MAX); // never above 32767
    recs.push({ tick, order: 0, bytes: [tick & 0xff, tick >> 8, a.kind === 5 ? 5 : 1, clamp(a.param, 0, 11), 0, v & 0xff, v >> 8, a.tail & 0xff] });
  }
  for (const n of p.notes) {
    const tick = clamp(n.tick, 0, 65535);
    const dur = clamp(n.duration, 1, 65535);
    recs.push({ tick, order: 1, bytes: [tick & 0xff, tick >> 8, n.pad * 8, clamp(n.note, 0, 127), clamp(n.velocity, 1, 127), dur & 0xff, dur >> 8, n.flag & 0xff] });
  }
  if (recs.length > 255) throw new Error('A pattern can hold at most 255 events on the KO II.');
  recs.sort((a, b) => a.tick - b.tick || a.order - b.order);
  const out = new Uint8Array(4 + recs.length * 8);
  out.set([0, clamp(p.bars, 1, 99), recs.length, 0]); // header byte 0 MUST be 0
  recs.forEach((r, i) => out.set(r.bytes, 4 + i * 8));
  return out;
}

export function encodeScenes(scenes: Scene[], song: number[], base?: Uint8Array): Uint8Array {
  if (scenes.length < 1 || scenes.length > 99) throw new Error('A project needs 1–99 scenes.');
  const b = base && base.length === SCENES_SIZE ? new Uint8Array(base) : new Uint8Array(SCENES_SIZE);
  if (!base || base.length !== SCENES_SIZE) { b[5] = 4; b[6] = 4; }
  for (let i = 0; i < 99; i++) {
    const o = SCENE_HEADER + i * SCENE_CHUNK;
    const s = scenes[i];
    if (s) {
      b.set(s.patterns.map((x) => clamp(x, 1, 99)), o); // never 0: a partial-zero scene crashes the loader
      b[o + 4] = clamp(s.num, 1, 255);
      b[o + 5] = clamp(s.den, 1, 255);
    } else {
      b.set([0, 0, 0, 0, 4, 4], o); // unused chunks must keep 4/4
    }
  }
  const songList = song.filter((x) => x >= 1 && x <= scenes.length).slice(0, SCENES_SIZE - SONG_AT);
  b[CURSOR_AT] = scenes.length;
  b[SONG_LEN_AT] = songList.length;
  b.fill(0, SONG_AT);
  b.set(songList, SONG_AT);
  return b;
}

export interface BuildReport { tar: Uint8Array; warnings: string[]; slots: number[] }

/** Build the archive to upload, merging over the device's own archive when we have one. */
export function buildProjectTar(p: Project): BuildReport {
  const warnings: string[] = [];
  const baseMembers = (p.base?.members ?? []).map((m) => ({ ...m, data: Uint8Array.from(m.data) }));
  const baseGet = (n: string) => baseMembers.find((m) => m.name === n && m.type === 'file')?.data;
  const out: TarMember[] = [];
  const dir = (name: string) => out.push({ name, type: 'dir', data: new Uint8Array() });

  dir('pads');
  for (const g of GROUP_IDS) {
    dir(`pads/${g}`);
    p.groups[g].pads.forEach((pad, i) => {
      const name = `pads/${g}/p${String(i + 1).padStart(2, '0')}`;
      out.push({ name, type: 'file', data: encodePad(pad, baseGet(name)) });
    });
  }

  // Scenes may only reference patterns that exist: materialize empty ones.
  const patterns: Record<GroupId, Record<number, Pattern>> = { a: {}, b: {}, c: {}, d: {} };
  for (const g of GROUP_IDS) Object.assign(patterns[g], p.groups[g].patterns);
  for (const s of p.scenes) GROUP_IDS.forEach((g, gi) => {
    if (!patterns[g][s.patterns[gi]]) patterns[g][s.patterns[gi]] = emptyPattern(1);
  });
  dir('patterns');
  for (const g of GROUP_IDS) {
    for (const n of Object.keys(patterns[g]).map(Number).sort((a, b) => a - b)) {
      if (n < 1 || n > 99) continue;
      out.push({ name: `patterns/${g}${String(n).padStart(2, '0')}`, type: 'file', data: encodePattern(patterns[g][n]) });
    }
  }

  const baseScenes = baseGet('scenes');
  const trivialScenes = p.scenes.length === 1 && p.scenes[0].patterns.every((x) => x === 1) && p.scenes[0].num === 4 && p.scenes[0].den === 4;
  if (baseScenes || !trivialScenes) out.push({ name: 'scenes', type: 'file', data: encodeScenes(p.scenes, p.song, baseScenes) });

  const settings = baseGet('settings');
  const fadersTouched = GROUP_IDS.some((g) => p.faders.assign[g] !== 0 || p.faders.base[g].some((v) => v >= 0));
  if (settings && settings.length >= 8) {
    const s = new Uint8Array(settings);
    const dv = new DataView(s.buffer);
    dv.setFloat32(4, clampF(p.bpm, 40, 399), true);
    if (s.length >= 220) {
      GROUP_IDS.forEach((g, gi) => {
        for (let k = 0; k < 12; k++) {
          const v = p.faders.base[g][k];
          dv.setFloat32(24 + gi * 48 + k * 4, v < 0 ? -1 : Math.min(1, v), true);
        }
        s[216 + gi] = clamp(p.faders.assign[g], 0, 11);
      });
    }
    out.push({ name: 'settings', type: 'file', data: s });
  } else {
    if (Math.abs(p.bpm - 120) > 0.001) warnings.push(`Tempo (${p.bpm} BPM) is not stored for this project yet. Set it on the KO II once; later saves will keep it.`);
    if (fadersTouched) warnings.push('Fader settings are not stored for this project yet. Move any fader on the KO II once in this project; later saves will keep yours.');
  }
  const fx = baseGet('fx_settings');
  if (fx) out.push({ name: 'fx_settings', type: 'file', data: p.fx && fx.length >= 144 ? encodeFx(p.fx, fx) : fx });
  // Keep any other unknown members from the device untouched.
  const known = new Set(out.map((m) => m.name));
  for (const m of baseMembers) {
    if (known.has(m.name) || m.name.startsWith('patterns/') || m.name.startsWith('pads/')) continue;
    if (['scenes', 'settings', 'fx_settings'].includes(m.name)) continue;
    out.push(m);
  }
  const slots = new Set<number>();
  for (const g of GROUP_IDS) p.groups[g].pads.forEach((pad) => pad.slot && slots.add(pad.slot));
  return { tar: buildTar(out), warnings, slots: [...slots].sort((a, b) => a - b) };
}

/** Compare the member payloads we wrote with what the device reads back. */
export function compareArchives(written: Uint8Array, readback: Uint8Array): string[] {
  const a = parseTar(written).filter((m) => m.type === 'file');
  const b = new Map(parseTar(readback).filter((m) => m.type === 'file').map((m) => [m.name, m.data]));
  const diffs: string[] = [];
  for (const m of a) {
    const r = b.get(m.name);
    if (!r) diffs.push(`${m.name} missing`);
    else if (r.length !== m.data.length || r.some((x, i) => x !== m.data[i])) diffs.push(`${m.name} differs`);
  }
  return diffs;
}

function clampF(v: number, lo: number, hi: number) {
  return Math.max(lo, Math.min(hi, Number(v) || lo));
}

function clamp(v: number, lo: number, hi: number) {
  return Math.max(lo, Math.min(hi, Math.round(Number(v) || 0)));
}

export function sceneLengthTicks(p: Project, scene: Scene) {
  let bars = 1;
  GROUP_IDS.forEach((g, gi) => (bars = Math.max(bars, p.groups[g].patterns[scene.patterns[gi]]?.bars ?? 1)));
  return bars * TICKS_PER_BAR;
}
