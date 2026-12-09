// The command layer: every command (typed or from Claude) becomes one of these
// actions. They only do what the app can already do by hand, and only write
// data the KO II stores (notes, pad settings, master FX, faders, scenes, tempo).
import { barTicks, FADER_MAX, FADER_PARAMS, FX_KNOBS, FX_TYPES, GROUP_IDS, GroupId, Note, PAD_LABELS, PlayMode } from '../format/project';
import { actions as storeActions, useStore } from '../store';
import { swapPadSample } from '../controller';
import { GENRES, PROGS, padRoles, Part, Role, roleOf } from '../gen/generate';
import { generateIntoCurrent, generateScene, generateSong, makeVariation, Section } from '../gen/apply';
import { defaultPartsFor, fillKit } from '../gen/kit';
import { getReference, refGroove, refScale } from './reference';
import { describeRef, keyName } from '../audio/analyze';
import { togglePlay } from '../ui/transport';

type Args = Record<string, unknown>;
export interface ActionDef {
  name: string;
  description: string;
  input_schema: { type: 'object'; properties: Record<string, unknown>; required?: string[] };
  run: (a: Args) => string;
}

const S = () => useStore.getState();
const str = (v: unknown) => (typeof v === 'string' ? v : v == null ? undefined : String(v));
const num = (v: unknown) => (typeof v === 'number' ? v : typeof v === 'string' && v.trim() !== '' && !isNaN(Number(v)) ? Number(v) : undefined);
const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));

function groupOf(a: Args): GroupId {
  const g = str(a.group)?.toLowerCase();
  return (GROUP_IDS as readonly string[]).includes(g ?? '') ? (g as GroupId) : S().group;
}
const sceneIdx = () => Math.min(S().scene, S().project.scenes.length - 1);
function patNo(g: GroupId) { return S().project.scenes[sceneIdx()].patterns[GROUP_IDS.indexOf(g)]; }
const label = (i: number) => (PAD_LABELS[i] === 'E' ? 'E' : PAD_LABELS[i]);

const ROLE_ALIASES: Record<string, Role> = {
  hat: 'hat', hats: 'hat', hihat: 'hat', hihats: 'hat', 'hi-hat': 'hat', 'hi-hats': 'hat', closed: 'hat',
  openhat: 'ohat', 'open hat': 'ohat', 'open hats': 'ohat', ohat: 'ohat', ride: 'ohat', cymbal: 'ohat',
  kick: 'kick', kicks: 'kick', bd: 'kick', snare: 'snare', snares: 'snare', clap: 'clap', claps: 'clap',
  rim: 'rim', rims: 'rim', tom: 'tom', toms: 'tom', perc: 'perc', percussion: 'perc', cowbell: 'perc', shaker: 'hat',
  bass: 'bass', sub: 'bass', '808': 'bass', chord: 'keys', chords: 'keys', keys: 'keys', pad: 'keys', piano: 'keys',
  lead: 'lead', melody: 'lead', synth: 'lead', fx: 'fx',
};

/** Pads by KO II label ("7", ".", "E"), by sound type ("hats") or by sample name ("syn rim"). */
export function resolvePads(g: GroupId, ref: unknown): number[] {
  const refs = (Array.isArray(ref) ? ref.map(String) : ref == null || ref === '' ? [] : [String(ref)]).flatMap((x) => x.split(/\s*,\s*/)).filter(Boolean);
  if (!refs.length) return [];
  const st = S();
  const pads = st.project.groups[g].pads;
  const roles = padRoles(pads, (slot) => st.library[slot]?.name);
  const out = new Set<number>();
  for (const r0 of refs) {
    const r = r0.trim().toLowerCase().replace(/^(the|my)\s+/, '').replace(/^pad\s*/, '').replace(/\s+(sound|sample|pad)s?$/, '');
    if (r === 'all' || r === 'every' || r === 'group' || r === '*') { pads.forEach((p, i) => p.slot && out.add(i)); continue; }
    if (r === 'selected' || r === 'this' || r === 'current') { out.add(st.pad); continue; }
    const li = PAD_LABELS.findIndex((l) => l.toLowerCase() === r || (l === 'E' && (r === 'enter' || r === '⏎')));
    if (li >= 0) { out.add(li); continue; }
    // sample name first ("piano" finds "epiano 360"), then the sound type ("hats")
    const before = out.size;
    pads.forEach((p, i) => { const n = st.library[p.slot]?.name?.toLowerCase(); if (n && n.includes(r)) out.add(i); });
    if (out.size > before) continue;
    const role = ROLE_ALIASES[r] ?? roleOf(r);
    if (role !== 'none') roles.forEach((x, i) => x === role && out.add(i));
  }
  return [...out].sort((a, b) => a - b);
}

function rand(seed = Date.now()) { let s = seed >>> 0 || 1; return () => { s ^= s << 13; s >>>= 0; s ^= s >> 17; s ^= s << 5; s >>>= 0; return s / 4294967296; }; }

const GENRE_IDS = GENRES.map((g) => g.id);
const PART_ENUM = ['auto', 'drums', 'perc', 'bass', 'chords', 'melody', 'arp'];
const PAD_REF = { description: 'pads: KO II pad labels ("7","8","9","4","5","6","1","2","3",".","0","E"), sound types ("kick","snare","hats","bass"…) or part of a sample name. Leave out for every pad.', anyOf: [{ type: 'string' }, { type: 'array', items: { type: 'string' } }] };
const GROUP = { type: 'string', enum: ['a', 'b', 'c', 'd'], description: 'group A–D; leave out for the selected group' };

export const ACTIONS: ActionDef[] = [
  {
    name: 'generate_pattern',
    description: 'Write a generated pattern into a group (replaces that part; undoable). Uses the group\'s own sounds by name.',
    input_schema: { type: 'object', properties: {
      group: GROUP, pad: { anyOf: [{ type: 'string' }, { type: 'array', items: { type: 'string' } }], description: 'only these pads (KO II label like "7", a sound name like "pling chord", or "selected" for the pad the user has selected); other pads keep their notes. Use when the user names one sound.' }, genre: { type: 'string', enum: GENRE_IDS }, part: { type: 'string', enum: PART_ENUM, description: 'auto = every part the group has sounds for' },
      bars: { type: 'integer', enum: [1, 2, 4, 8] }, density: { type: 'number', description: '0..1' }, variation: { type: 'number', description: '0..1' }, humanize: { type: 'number', description: '0..1' },
      shuffle: { type: 'number', description: '0..1 off-beat 16ths late' }, rolls: { type: 'number', description: '0..1 hat ratchets' }, syncopation: { type: 'number', description: '0..1' },
      root: { type: 'integer', description: '0=C … 11=B' }, scale: { type: 'string', enum: ['minor', 'major', 'dorian', 'phrygian', 'lydian', 'mixolydian', 'locrian', 'major pentatonic', 'minor pentatonic'] },
      progression: { type: 'integer', description: `index: ${PROGS.map((p, i) => `${i}=${p.name}`).join(', ')}` },
      bass_style: { type: 'string', enum: ['auto', 'root', 'offbeat', 'octave', 'walking', 'arp', 'sub', 'syncopated', 'acid'] },
      melody_style: { type: 'string', enum: ['auto', 'motif', 'riff', 'calls', 'arp', 'sparse', 'stabs', 'rising'] },
      chord_style: { type: 'string', enum: ['auto', 'held', 'stabs', 'skank', 'pulse', 'push'] },
      keep: { type: 'array', items: { type: 'string', enum: PART_ENUM.slice(1) }, description: 'parts to keep as they are' },
      mutate: { type: 'number', description: '0..1: blend into what is there instead of replacing' },
      arp_preset: { type: 'string', enum: ['up', 'down', 'updown', 'random', 'broken', 'pump', 'trance', 'pluck', 'pinky', 'cascade'], description: 'for part arp' },
      arp_rate: { type: 'string', enum: ['1/8', '1/16', '1/16T', '1/32'] }, arp_octaves: { type: 'integer', enum: [1, 2, 3] },
      like_reference: { type: 'boolean', description: 'drums follow the groove of the reference track the user dropped in (if there is one)' },
    } },
    run: (a) => {
      const g = groupOf(a);
      useStore.setState({ group: g });
      const hasPad = a.pad != null && a.pad !== '' && !(Array.isArray(a.pad) && !a.pad.length);
      const onlyPads = !hasPad ? [] : a.pad === 'selected' ? [S().pad] : resolvePads(g, a.pad);
      if (hasPad && !onlyPads.length) return `${g.toUpperCase()}: nothing called "${String(a.pad)}"`;
      const only = onlyPads[0];
      if (only != null) useStore.setState({ pad: only });
      const ref = getReference();
      const genre = GENRE_IDS.includes(str(a.genre) ?? '') ? str(a.genre)! : ref?.genre ?? 'house';
      const scaleName = str(a.scale);
      const scale = scaleName ? Math.max(1, ['', 'major', 'minor', 'dorian', 'phrygian', 'lydian', 'mixolydian', 'locrian', 'major pentatonic', 'minor pentatonic'].indexOf(scaleName)) : ref ? refScale(ref) : 2;
      const likeRef = !!ref && a.like_reference === true;
      const r = generateIntoCurrent({
        genre, bars: num(a.bars) ?? 2, density: num(a.density) ?? 0.5, variation: num(a.variation) ?? 0.4, humanize: num(a.humanize) ?? 0.15, fill: true,
        scale, root: num(a.root) ?? ref?.root ?? 9, seed: Math.floor(Math.random() * 1e9), groove: -1, prog: num(a.progression) ?? -1,
        bassStyle: (str(a.bass_style) ?? 'auto') as never, leadStyle: (str(a.melody_style) ?? 'auto') as never, chordStyle: (str(a.chord_style) ?? 'auto') as never,
        shuffle: num(a.shuffle) ?? (likeRef ? ref!.swing * 0.8 : 0), rolls: num(a.rolls) ?? 0, sync: num(a.syncopation) ?? 0,
        customGroove: likeRef ? refGroove(ref!) : undefined,
        arp: { preset: str(a.arp_preset) as never, rate: ({ '1/8': 48, '1/16': 24, '1/16T': 16, '1/32': 12 } as Record<string, number>)[str(a.arp_rate) ?? ''], range: num(a.arp_octaves) },
      }, ((str(a.part) ?? 'auto') as Part | 'auto'), { locks: (a.keep as Part[]) ?? [], mutate: num(a.mutate) ?? 0, onlyPads: onlyPads.length ? onlyPads : undefined });
      return `${r.loaded.length ? `loaded ${r.loaded.join(', ')} · ` : ''}${r.label}${onlyPads.length ? ` pad${onlyPads.length > 1 ? 's' : ''} ${onlyPads.map((i) => PAD_LABELS[i]).join(' ')}` : ''}: ${genre} ${r.part}${r.groove ? ` (${r.groove})` : ''}, ${r.pattern.notes.length} notes${r.message ? ` — ${r.message}` : ''}`;
    },
  },
  {
    name: 'use_reference',
    description: 'Make the current pattern like the reference track the user dropped into ask: sets its tempo, writes drums with its groove and the other parts in its key and style. Use for "make something like this track", "use the reference".',
    input_schema: { type: 'object', properties: { group: GROUP, parts: { type: 'array', items: { type: 'string', enum: PART_ENUM.slice(1) }, description: 'default: drums, or every part the group has sounds for' }, bars: { type: 'integer', enum: [1, 2, 4, 8] }, tempo: { type: 'boolean', description: 'also set the project tempo to the track (default true)' } } },
    run: (a) => {
      const ref = getReference();
      if (!ref) return 'no reference track yet: drop an audio file into the ask window first';
      const out: string[] = [];
      if (a.tempo !== false) { const bpm = clamp(Math.round(ref.bpm), 40, 399); S().edit((p) => { p.bpm = bpm; }); out.push(`tempo ${bpm} BPM`); }
      const gen = ACTIONS.find((x) => x.name === 'generate_pattern')!;
      const parts = Array.isArray(a.parts) && a.parts.length ? (a.parts as string[]) : ['auto'];
      for (const pt of parts) out.push(String(gen.run({ group: a.group, part: pt, bars: a.bars, genre: ref.genre, root: ref.root, like_reference: true })));
      return `like "${ref.name}" (${ref.genre}, ${keyName(ref)}): ${out.join(' · ')}`;
    },
  },
  {
    name: 'generate_scene',
    description: 'Add a new scene at the end of the song, every group gets a generated part from its sounds.',
    input_schema: { type: 'object', properties: { genre: { type: 'string', enum: GENRE_IDS }, section: { type: 'string', enum: ['intro', 'groove', 'break', 'drop'] }, bars: { type: 'integer', enum: [1, 2, 4, 8] }, root: { type: 'integer' }, progression: { type: 'integer' } } },
    run: (a) => {
      const genre = GENRE_IDS.includes(str(a.genre) ?? '') ? str(a.genre)! : 'house';
      const sum = generateScene({ genre, bars: num(a.bars) ?? 2, density: 0.5, variation: 0.4, humanize: 0.15, fill: true, scale: 2, root: num(a.root) ?? 9, seed: Math.floor(Math.random() * 1e9), prog: num(a.progression) ?? -1 }, (str(a.section) ?? 'groove') as Section);
      return sum ? `scene ${S().scene + 1} (${str(a.section) ?? 'groove'}, ${genre}): ${sum.join(' · ') || 'no sounds found'}` : 'no room for another scene (99 max)';
    },
  },
  {
    name: 'generate_song',
    description: 'Make a whole song: intro, groove, break, drop and outro scenes sharing one groove and chord progression, plus the song order (intro, groove x2, break, drop x2, outro). Replaces a blank project, else adds after what is there.',
    input_schema: { type: 'object', properties: { genre: { type: 'string', enum: GENRE_IDS }, bars: { type: 'integer', enum: [1, 2, 4, 8] }, root: { type: 'integer' }, progression: { type: 'integer' }, density: { type: 'number' } } },
    run: (a) => {
      const genre = GENRE_IDS.includes(str(a.genre) ?? '') ? str(a.genre)! : 'house';
      const r = generateSong({ genre, bars: num(a.bars) ?? 2, density: num(a.density) ?? 0.5, variation: 0.4, humanize: 0.15, fill: true, scale: 2, root: num(a.root) ?? 9, seed: Math.floor(Math.random() * 1e9), prog: num(a.progression) ?? -1 });
      return r ? `${genre} song: scenes ${r.first}–${r.first + r.scenes - 1} (${r.order.join(' · ')})` : 'no room for a song (99 scenes max)';
    },
  },
  {
    name: 'make_variation',
    description: 'Copy the current pattern of a group to its next free pattern as a variation and add a scene after the current one that plays it. kind b = B-part (keeps about half, adds new notes in the same style), fill = drum fill at the end of the last bar.',
    input_schema: { type: 'object', properties: { group: GROUP, kind: { type: 'string', enum: ['b', 'fill'] }, genre: { type: 'string', enum: GENRE_IDS } }, required: ['kind'] },
    run: (a) => {
      if (a.group != null) useStore.setState({ group: groupOf(a) });
      const genre = GENRE_IDS.includes(str(a.genre) ?? '') ? str(a.genre)! : 'house';
      const r = makeVariation({ genre, bars: 2, density: 0.5, variation: 0.4, humanize: 0.15, fill: true, scale: S().scale || 2, root: S().keyRoot, seed: Math.floor(Math.random() * 1e9) }, str(a.kind) === 'fill' ? 'fill' : 'b');
      return 'error' in r ? String(r.error) : `${str(a.kind) === 'fill' ? 'fill' : 'B-part'} of ${r.from} → ${r.label}, new scene ${r.scene}`;
    },
  },
  {
    name: 'edit_notes',
    description: 'Change notes in a group\'s current pattern. ops: random_velocity (min/max), set_velocity (value), scale_velocity (amount, 1.2 = 20% louder), accent (every 4th step louder), humanize (amount 0..1: timing+velocity), shift (amount in 16th steps, can be fractional or negative), transpose (amount in semitones), set_length (value in 16th steps), delete, thin (amount 0..1 removes that share), fill (amount 0..1 adds notes on empty 16ths of those pads), reverse.',
    input_schema: { type: 'object', properties: {
      group: GROUP, pads: PAD_REF,
      op: { type: 'string', enum: ['random_velocity', 'set_velocity', 'scale_velocity', 'accent', 'humanize', 'shift', 'transpose', 'set_length', 'delete', 'thin', 'fill', 'reverse'] },
      value: { type: 'number' }, amount: { type: 'number' }, min: { type: 'number' }, max: { type: 'number' },
    }, required: ['op'] },
    run: (a) => {
      const g = groupOf(a);
      const no = patNo(g);
      const pick = a.pads == null || a.pads === '' ? null : resolvePads(g, a.pads);
      if (pick && !pick.length) return `no pads in group ${g.toUpperCase()} match "${String(a.pads)}"`;
      const sel = (n: Note) => !pick || pick.includes(n.pad);
      const op = str(a.op) ?? '';
      const r = rand();
      const BAR = barTicks(S().project.scenes[sceneIdx()]);
      let count = 0;
      S().edit((p) => {
        const pat = p.groups[g].patterns[no];
        if (!pat) return;
        const L = pat.bars * BAR;
        const amt = num(a.amount);
        const v = num(a.value);
        if (op === 'delete') { const b = pat.notes.length; pat.notes = pat.notes.filter((n) => !sel(n)); count = b - pat.notes.length; return; }
        if (op === 'thin') { const b = pat.notes.length; pat.notes = pat.notes.filter((n) => !sel(n) || n.tick % 96 === 0 || r() >= (amt ?? 0.4)); count = b - pat.notes.length; return; }
        if (op === 'fill') {
          const pads = pick ?? [...new Set(pat.notes.map((n) => n.pad))];
          for (const pd of pads) for (let t = 0; t < L; t += 24) {
            if (pat.notes.length >= 255) break;
            if (pat.notes.some((n) => n.pad === pd && Math.abs(n.tick - t) < 12)) continue;
            if (r() < (amt ?? 0.3)) { pat.notes.push({ tick: t, pad: pd, note: pat.notes.find((n) => n.pad === pd)?.note ?? 60, velocity: 60 + Math.round(r() * 40), duration: 24, flag: 0 }); count++; }
          }
          pat.notes.sort((x, y) => x.tick - y.tick);
          return;
        }
        if (op === 'reverse') { pat.notes.forEach((n) => { if (sel(n)) { n.tick = clamp(L - 24 - n.tick, 0, L - 1); count++; } }); pat.notes.sort((x, y) => x.tick - y.tick); return; }
        for (const n of pat.notes) {
          if (!sel(n)) continue;
          count++;
          if (op === 'random_velocity') { const lo = num(a.min) ?? 50, hi = num(a.max) ?? 127; n.velocity = clamp(Math.round(lo + r() * (hi - lo)), 1, 127); }
          else if (op === 'set_velocity') n.velocity = clamp(Math.round(v ?? 100), 1, 127);
          else if (op === 'scale_velocity') n.velocity = clamp(Math.round(n.velocity * (amt ?? 1.2)), 1, 127);
          else if (op === 'accent') n.velocity = clamp(n.tick % 96 === 0 ? Math.round(n.velocity * 1.25) : Math.round(n.velocity * 0.85), 1, 127);
          else if (op === 'humanize') { const h = amt ?? 0.3; n.tick = clamp(Math.round(n.tick + (r() - 0.5) * 8 * h), 0, L - 1); n.velocity = clamp(Math.round(n.velocity * (1 - h * 0.3 * r())), 1, 127); }
          else if (op === 'shift') n.tick = (((Math.round(n.tick + (amt ?? 1) * 24) % L) + L) % L);
          else if (op === 'transpose') n.note = clamp(n.note + Math.round(amt ?? v ?? 12), 0, 127);
          else if (op === 'set_length') n.duration = clamp(Math.round((v ?? amt ?? 1) * 24), 1, L);
          else count--;
        }
        pat.notes.sort((x, y) => x.tick - y.tick);
      });
      const who = pick ? `pad${pick.length > 1 ? 's' : ''} ${pick.map(label).join(' ')}` : 'all pads';
      return `${g.toUpperCase()}${String(no).padStart(2, '0')} ${op.replace('_', ' ')} on ${who}: ${count} note${count === 1 ? '' : 's'}`;
    },
  },
  {
    name: 'set_pad',
    description: 'Sound edit for pads: level 0..200 (100 = normal), pitch -12..12, pan -16..16 (negative = left), attack 0..255, release 0..255 (255 = full), mode one|key|legato, choke true/false.',
    input_schema: { type: 'object', properties: {
      group: GROUP, pads: PAD_REF, level: { type: 'number' }, pitch: { type: 'number' }, pan: { type: 'number' }, attack: { type: 'number' }, release: { type: 'number' },
      mode: { type: 'string', enum: ['one', 'key', 'legato'] }, choke: { type: 'boolean' },
      relative: { type: 'boolean', description: 'true: add the numbers to the current values' },
    }, required: ['pads'] },
    run: (a) => {
      const g = groupOf(a);
      const pads = resolvePads(g, a.pads);
      if (!pads.length) return `no pads in group ${g.toUpperCase()} match "${String(a.pads)}"`;
      const rel = a.relative === true;
      const changed: string[] = [];
      S().edit((p) => {
        for (const i of pads) {
          const pd = p.groups[g].pads[i];
          const setN = (k: 'volume' | 'pitch' | 'pan' | 'attack' | 'release', v: number | undefined, lo: number, hi: number) => { if (v != null) pd[k] = clamp(Math.round(rel ? pd[k] + v : v), lo, hi); };
          setN('volume', num(a.level), 0, 200); setN('pitch', num(a.pitch), -12, 12); setN('pan', num(a.pan), -16, 16); setN('attack', num(a.attack), 0, 255); setN('release', num(a.release), 0, 255);
          const m = str(a.mode); if (m) pd.playMode = ({ one: 0, key: 1, legato: 2 } as Record<string, PlayMode>)[m] ?? pd.playMode;
          if (typeof a.choke === 'boolean') pd.choke = a.choke;
        }
      });
      for (const k of ['level', 'pitch', 'pan', 'attack', 'release', 'mode', 'choke']) if (a[k] != null) changed.push(`${k} ${rel && typeof a[k] === 'number' && (a[k] as number) > 0 ? '+' : ''}${a[k]}`);
      return `group ${g.toUpperCase()} pad${pads.length > 1 ? 's' : ''} ${pads.map(label).join(' ')}: ${changed.join(', ') || 'nothing to change'}`;
    },
  },
  {
    name: 'set_fx',
    description: `The KO II has ONE master effect. type: ${FX_TYPES.join(', ')}. x / y are its two knobs 0..1 (${FX_KNOBS.slice(1).map((k, i) => `${FX_TYPES[i + 1]}: x=${k[0]}, y=${k[1]}`).join('; ')}).`,
    input_schema: { type: 'object', properties: { type: { type: 'string', enum: [...FX_TYPES] }, x: { type: 'number' }, y: { type: 'number' } } },
    run: (a) => {
      const fx = S().project.fx;
      if (!fx) return 'this project has no master FX yet: the FX settings come from the KO II, so load this project from the device (or save it there once) and then set the effect';
      const t = str(a.type);
      const type = t ? Math.max(0, (FX_TYPES as readonly string[]).indexOf(t)) : fx.type;
      const x = [...fx.x], y = [...fx.y];
      if (type > 0) { const xv = num(a.x), yv = num(a.y); if (xv != null) x[type - 1] = clamp(xv, 0, 1); if (yv != null) y[type - 1] = clamp(yv, 0, 1); }
      storeActions.setFx({ type, x, y });
      return type ? `master FX ${FX_TYPES[type]} · ${FX_KNOBS[type][0]} ${Math.round(x[type - 1] * 100)} · ${FX_KNOBS[type][1]} ${Math.round(y[type - 1] * 100)}` : 'master FX off';
    },
  },
  {
    name: 'fader_sweep',
    description: `Draw a group fader move into the pattern (KO II records fader moves). param: ${FADER_PARAMS.join(', ')}. from/to 0..1 over the whole pattern (or over the given bars).`,
    input_schema: { type: 'object', properties: { group: GROUP, param: { type: 'string', enum: [...FADER_PARAMS] }, from: { type: 'number' }, to: { type: 'number' }, bars: { type: 'number' } }, required: ['param'] },
    run: (a) => {
      const g = groupOf(a);
      const no = patNo(g);
      const pi = Math.max(0, (FADER_PARAMS as readonly string[]).indexOf((str(a.param) ?? 'LPF').toUpperCase()));
      const BAR = barTicks(S().project.scenes[sceneIdx()]);
      const from = clamp(num(a.from) ?? 0.1, 0, 1), to = clamp(num(a.to) ?? 1, 0, 1);
      let n = 0;
      S().edit((p) => {
        const pat = p.groups[g].patterns[no];
        if (!pat) return;
        const L = Math.min(pat.bars * BAR, (num(a.bars) ?? pat.bars) * BAR);
        pat.auto = pat.auto.filter((x) => !(x.param === pi && x.tick < L));
        const steps = Math.max(2, Math.min(32, Math.round(L / 48)));
        for (let k = 0; k < steps; k++) {
          if (pat.notes.length + pat.auto.length + pat.extra.length >= 255) break;
          const t = Math.round((k / steps) * L);
          pat.auto.push({ tick: t, param: pi, value: Math.round((from + (to - from) * (k / (steps - 1))) * FADER_MAX), kind: 1, tail: 0 });
          n++;
        }
        pat.auto.sort((x, y) => x.tick - y.tick);
      });
      return `group ${g.toUpperCase()} ${FADER_PARAMS[pi]} sweep ${Math.round(from * 100)} → ${Math.round(to * 100)} (${n} fader points)`;
    },
  },
  {
    name: 'set_tempo',
    description: 'Project tempo in BPM (40..399), or change it by "change" BPM.',
    input_schema: { type: 'object', properties: { bpm: { type: 'number' }, change: { type: 'number' } } },
    run: (a) => {
      const cur = S().project.bpm;
      const bpm = clamp(Math.round(num(a.bpm) ?? cur + (num(a.change) ?? 0)), 40, 399);
      S().edit((p) => { p.bpm = bpm; });
      return `tempo ${bpm} BPM`;
    },
  },
  {
    name: 'pattern',
    description: 'Pattern housekeeping for a group: set_bars (value), clear, copy_to_new (copy into a fresh pattern number for this scene).',
    input_schema: { type: 'object', properties: { group: GROUP, op: { type: 'string', enum: ['set_bars', 'clear', 'copy_to_new'] }, value: { type: 'number' } }, required: ['op'] },
    run: (a) => {
      const g = groupOf(a);
      const no = patNo(g);
      const op = str(a.op);
      if (op === 'clear') { storeActions.clearPattern(g, no); return `cleared ${g.toUpperCase()}${String(no).padStart(2, '0')}`; }
      if (op === 'copy_to_new') { storeActions.duplicatePattern(sceneIdx(), g); return `copied to ${g.toUpperCase()}${String(patNo(g)).padStart(2, '0')}`; }
      const bars = clamp(Math.round(num(a.value) ?? 1), 1, 99);
      storeActions.setBars(g, no, bars, barTicks(S().project.scenes[sceneIdx()]));
      return `${g.toUpperCase()}${String(no).padStart(2, '0')} is ${bars} bar${bars > 1 ? 's' : ''}`;
    },
  },
  {
    name: 'scenes',
    description: 'Scenes and song: new (empty scene), duplicate (copy the current scene), select (value = scene number from 1), set_song (order = list of scene numbers).',
    input_schema: { type: 'object', properties: { op: { type: 'string', enum: ['new', 'duplicate', 'select', 'set_song'] }, value: { type: 'number' }, order: { type: 'array', items: { type: 'integer' } } }, required: ['op'] },
    run: (a) => {
      const op = str(a.op);
      if (op === 'new') { storeActions.addScene(); return `new scene ${S().scene + 1}`; }
      if (op === 'duplicate') { storeActions.addScene(sceneIdx()); return `scene ${S().scene + 1} is a copy`; }
      if (op === 'select') { const n = clamp(Math.round(num(a.value) ?? 1), 1, S().project.scenes.length); useStore.setState({ scene: n - 1 }); return `scene ${n} selected`; }
      const order = (Array.isArray(a.order) ? a.order : []).map(Number).filter((n) => n >= 1 && n <= S().project.scenes.length);
      if (!order.length) return 'song order needs scene numbers';
      S().edit((p) => { p.song = order; });
      return `song: ${order.join(' → ')}`;
    },
  },
  {
    name: 'swap_sample',
    description: 'Put a different sample from the KO II library on pads (pad settings stay). Use for "different sound for the piano", "another kick", "change the sample pack". query = words of a sample name, or a slot number; "similar" = another sample of the same kind (default); "next"/"previous" step through the library. pads "all" = every pad of the group (a whole new kit / sample pack); with query words, each pad gets a sample of its kind that matches the words if there is one.',
    input_schema: { type: 'object', properties: { group: GROUP, pads: PAD_REF, query: { type: 'string' } }, required: ['pads'] },
    run: (a) => {
      const g = groupOf(a);
      const pads = resolvePads(g, a.pads);
      if (!pads.length) return `no pads in group ${g.toUpperCase()} match "${String(a.pads)}"`;
      const lib = Object.values(S().library).filter((e) => e?.name).sort((x, y) => x.slot - y.slot);
      if (!lib.length) return 'the sample library is empty. Connect the KO II (or open the demo device) so I can see its samples.';
      const q0 = (str(a.query) ?? '').toLowerCase().trim();
      const q = /^(similar|different|another|other|new|any|random)?$/.test(q0) ? 'similar' : q0;
      const many = pads.length > 1;
      const out: string[] = [];
      const taken = new Set<number>();
      // "different sound for piano": another piano first
      const refWords = (Array.isArray(a.pads) ? a.pads.map(String) : [String(a.pads)]).flatMap((x) => x.toLowerCase().split(/\s+/)).filter((w) => w.length > 2 && !/^(all|the|pad|pads|this|selected|current|sound|sample)$/.test(w));
      const pickOne = <T,>(xs: T[]) => xs[Math.floor(Math.random() * xs.length)];
      for (const i of pads) {
        const cur = S().project.groups[g].pads[i].slot;
        const role = roleOf(S().library[cur]?.name);
        const sameKind = (e: { slot: number; name: string }) => e.slot !== cur && !taken.has(e.slot) && (role === 'none' ? true : roleOf(e.name) === role);
        let hit = lib.find((e) => String(e.slot) === q);
        if (!hit && q === 'similar' && refWords.length) hit = pickOne(lib.filter((e) => e.slot !== cur && !taken.has(e.slot) && refWords.some((w) => e.name.toLowerCase().includes(w))));
        if (!hit && q === 'similar') hit = pickOne(lib.filter(sameKind)) ?? pickOne(lib.filter((e) => e.slot !== cur && !taken.has(e.slot)));
        if (!hit && many && q !== 'next' && q !== 'previous' && q !== 'prev') {
          // a pack: words that match this pad's kind first, then the same kind
          const words = q.split(/\s+/).filter((w) => w && !/^(pack|kit|samples?|sounds?)$/.test(w));
          const wm = (e: { name: string }) => words.some((w) => e.name.toLowerCase().includes(w));
          hit = pickOne(lib.filter((e) => sameKind(e) && wm(e))) ?? pickOne(lib.filter(sameKind));
        }
        if (!hit && (q === 'next' || q === 'previous' || q === 'prev')) {
          const k = lib.findIndex((e) => e.slot === cur);
          hit = lib[(k + (q === 'next' ? 1 : -1) + lib.length) % lib.length];
        }
        if (!hit) {
          const words = q.split(/\s+/).filter(Boolean);
          const cands = lib.filter((e) => e.slot !== cur && words.every((w) => e.name.toLowerCase().includes(w)));
          hit = cands[Math.floor(Math.random() * cands.length)];
        }
        let note = '';
        if (!hit) {
          // no name has those words: a sample of the same kind that matches any word, else any of the same kind
          const words = q.split(/\s+/).filter((w) => w.length > 2);
          hit = pickOne(lib.filter((e) => sameKind(e) && words.some((w) => e.name.toLowerCase().includes(w)))) ?? pickOne(lib.filter(sameKind));
          if (hit) note = ` (no sample named "${q}", picked another ${role === 'none' ? 'sound' : role})`;
        }
        if (!hit) { out.push(`pad ${label(i)}: no other ${role === 'none' ? 'sample' : role} in your library (${lib.length} samples). Connect the KO II or open the demo device for more sounds`); continue; }
        const was = S().library[cur]?.name;
        swapPadSample(g, i, hit.slot);
        taken.add(hit.slot);
        out.push(`pad ${label(i)}${was ? ` ${was}` : ''} → ${String(hit.slot).padStart(3, '0')} ${hit.name}${note}`);
      }
      return `group ${g.toUpperCase()} ${out.join(', ')}`;
    },
  },
  {
    name: 'load_sounds',
    description: 'Load fitting samples from the KO II library onto a group\'s pads (kit for drums, a bass, keys…). Empty pads only, unless replace is true. Use for "load a trap kit", "fill the empty pads", "load a bass sound". generate_pattern already does this for empty groups.',
    input_schema: { type: 'object', properties: { group: GROUP, parts: { type: 'array', items: { type: 'string', enum: PART_ENUM.slice(1) } }, genre: { type: 'string', enum: GENRE_IDS }, replace: { type: 'boolean', description: 'swap the sounds that are there for new ones of the same kind' } } },
    run: (a) => {
      const g = groupOf(a);
      useStore.setState({ group: g });
      const parts = (Array.isArray(a.parts) && a.parts.length ? a.parts : defaultPartsFor(g)) as Part[];
      const r = fillKit(g, parts, str(a.genre), a.replace === true);
      return r.filled.length ? `group ${g.toUpperCase()} loaded ${r.filled.join(', ')}` : r.message || `group ${g.toUpperCase()}: nothing to load`;
    },
  },
  {
    name: 'listen',
    description: 'Mute or solo pads while listening (a live state like group mute on the KO II, not saved). op mute|unmute|solo|unsolo|clear (clear = hear everything).',
    input_schema: { type: 'object', properties: { group: GROUP, pads: PAD_REF, op: { type: 'string', enum: ['mute', 'unmute', 'solo', 'unsolo', 'clear'] } }, required: ['op'] },
    run: (a) => {
      const op = str(a.op) ?? 'mute';
      if (op === 'clear') { useStore.setState({ padMutes: [], padSolos: [], mutes: [] }); return 'hearing every pad again'; }
      const g = groupOf(a);
      const pads = a.pads == null || a.pads === '' ? S().project.groups[g].pads.map((_, i) => i) : resolvePads(g, a.pads);
      if (!pads.length) return `no pads in group ${g.toUpperCase()} match "${String(a.pads)}"`;
      const keys = pads.map((i) => `${g}:${i}`);
      const k = op === 'mute' || op === 'unmute' ? 'padMutes' : 'padSolos';
      const on = op === 'mute' || op === 'solo';
      useStore.setState((x) => ({ [k]: on ? [...new Set([...x[k], ...keys])] : x[k].filter((y) => !keys.includes(y)) }) as never);
      return `${op} pad${pads.length > 1 ? 's' : ''} ${pads.map((i) => label(i)).join(' ')} in group ${g.toUpperCase()} (listening only)`;
    },
  },
  {
    name: 'transport',
    description: 'play or stop playback in the app.',
    input_schema: { type: 'object', properties: { op: { type: 'string', enum: ['play', 'stop'] } }, required: ['op'] },
    run: (a) => {
      const want = str(a.op) === 'play';
      if (S().playing !== want) void togglePlay();
      return want ? 'playing' : 'stopped';
    },
  },
];

export const actionByName = (n: string) => ACTIONS.find((x) => x.name === n);

/** Run several actions as one undo step. */
export function runActions(list: { name: string; args: Args }[]): string[] {
  const st = S();
  const before = JSON.stringify(st.project);
  const undo0 = st.undo;
  const out: string[] = [];
  for (const c of list) {
    const def = actionByName(c.name);
    if (!def) { out.push(`unknown action ${c.name}`); continue; }
    try { out.push(def.run(c.args)); } catch (e) { out.push(`${c.name} failed: ${(e as Error).message}`); }
  }
  if (JSON.stringify(S().project) !== before) useStore.setState({ undo: [...undo0.slice(-60), before], redo: [] });
  return out;
}

/** A short picture of the project for Claude: groups, pads, sounds, the current scene. */
export function projectSummary(): string {
  const st = S();
  const p = st.project;
  const si = sceneIdx();
  const lines = [`tempo ${p.bpm} BPM · scene ${si + 1} of ${p.scenes.length} · song ${p.song.join(' ')} · selected group ${st.group.toUpperCase()} · master FX ${p.fx ? FX_TYPES[p.fx.type] : 'not available'}`];
  for (const g of GROUP_IDS) {
    const no = p.scenes[si].patterns[GROUP_IDS.indexOf(g)];
    const pat = p.groups[g].patterns[no];
    const pads = p.groups[g].pads.map((pd, i) => (pd.slot ? `${label(i)}=${st.library[pd.slot]?.name ?? `slot ${pd.slot}`}` : null)).filter(Boolean);
    const per = pat ? Object.entries(pat.notes.reduce<Record<string, number>>((m, n) => ((m[label(n.pad)] = (m[label(n.pad)] ?? 0) + 1), m), {})).map(([k, v]) => `${k}:${v}`).join(' ') : '';
    lines.push(`group ${g.toUpperCase()} pattern ${g.toUpperCase()}${String(no).padStart(2, '0')} (${pat?.bars ?? 1} bars, ${pat?.notes.length ?? 0} notes${per ? ` · per pad ${per}` : ''}) · pads ${pads.join(', ') || 'empty'}`);
  }
  const ref = getReference();
  if (ref) lines.push(describeRef(ref));
  return lines.join('\n');
}
