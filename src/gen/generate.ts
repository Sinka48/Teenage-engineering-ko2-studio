// Built-in pattern generator: genre grooves + rules, played with the
// project's own sounds. Everything it writes is plain KO II notes
// (tick, pad, note, velocity, length), so the device plays it the same.
import { Note, Pad, Pattern, SCALES, TICKS_PER_STEP } from '../format/project';

export type Role = 'kick' | 'snare' | 'clap' | 'hat' | 'ohat' | 'rim' | 'tom' | 'perc' | 'bass' | 'keys' | 'lead' | 'fx' | 'none';
export type Part = 'drums' | 'bass' | 'melody' | 'chords' | 'perc' | 'arp';
export type ArpPreset = 'up' | 'down' | 'updown' | 'random' | 'broken' | 'pump' | 'trance' | 'pluck' | 'pinky' | 'cascade';
export type GenreId = string;
export type BassStyle = 'auto' | 'root' | 'offbeat' | 'octave' | 'walking' | 'arp' | 'sub' | 'syncopated' | 'acid';
export type LeadStyle = 'auto' | 'motif' | 'arp' | 'riff' | 'calls' | 'sparse' | 'stabs' | 'rising';
export type ChordStyle = 'auto' | 'held' | 'stabs' | 'skank' | 'pulse' | 'push';

export interface GenOpts {
  genre: GenreId;
  part: Part;
  bars: number; // 1, 2, 4, 8
  barTicks: number; // ticks per bar (384 in 4/4)
  density: number; // 0..1
  variation: number; // 0..1
  humanize: number; // 0..1
  fill: boolean; // fill on the last bar
  scale: number; // index into SCALES (0 = chromatic → minor is used)
  root: number; // 0..11
  seed: number;
  section?: 'intro' | 'groove' | 'break' | 'drop';
  groove?: number; // drum groove index, -1/undefined = random
  bassStyle?: BassStyle;
  leadStyle?: LeadStyle;
  chordStyle?: ChordStyle;
  prog?: number; // index into PROGS, -1/undefined = genre's own / random
  shuffle?: number; // 0..1: writes the off-beat 16ths late (real note timing, so the KO II plays it too)
  rolls?: number; // 0..1: hat / snare ratchets
  sync?: number; // 0..1: syncopation, pushes hits off the beat
  octave?: number; // -1, 0, +1 for bass / melody
  styleSeed?: number; // shared by all parts of one take, so they agree on groove and chords
  customGroove?: Groove; // a drum groove from a reference track instead of the genre's own
  arp?: { preset?: ArpPreset; rate?: number; range?: number; gate?: number }; // rate in ticks (48 = 1/8, 24 = 1/16, 16 = 1/16T, 12 = 1/32), range in octaves, gate 0.1..1
}

/** Built-in arpeggiator presets: the note order over the chord tones, and their feel. */
export const ARP_PRESETS: { id: ArpPreset; name: string; rate: number; range: number; gate: number }[] = [
  { id: 'up', name: 'up', rate: 24, range: 1, gate: 0.6 },
  { id: 'down', name: 'down', rate: 24, range: 1, gate: 0.6 },
  { id: 'updown', name: 'up-down', rate: 24, range: 2, gate: 0.6 },
  { id: 'random', name: 'random', rate: 24, range: 2, gate: 0.5 },
  { id: 'broken', name: 'broken chord', rate: 48, range: 1, gate: 0.8 },
  { id: 'pump', name: 'octave pump', rate: 24, range: 2, gate: 0.4 },
  { id: 'trance', name: 'trance gate', rate: 24, range: 1, gate: 0.35 },
  { id: 'pluck', name: 'pluck sequence', rate: 24, range: 2, gate: 0.3 },
  { id: 'pinky', name: 'pinky (pedal note)', rate: 24, range: 1, gate: 0.5 },
  { id: 'cascade', name: 'cascade (triplets)', rate: 16, range: 3, gate: 0.5 },
];

/** Step probabilities for one bar of 16ths (index = step). */
type Row = number[];
const R = (s: string): Row => s.split('').map((c) => (c === 'x' ? 1 : c === '-' ? 0 : Number(c) / 10));

export interface Groove { name: string; k: string; s?: string; c?: string; h?: string; o?: string; r?: string; p?: string; t?: string; ghost?: number; late?: number; rolls?: number; half?: boolean }
interface Genre { id: GenreId; name: string; bpm: number; grooves: Groove[]; bass: BassStyle[]; lead: LeadStyle[]; chords: ChordStyle[]; progs: number[]; bassRow: string; shuffle?: number }

/** Chord progressions as scale degrees (0 = root), one chord per bar. */
export const PROGS: { name: string; d: number[] }[] = [
  { name: 'one chord (hypnotic)', d: [0] },
  { name: 'dark: i · i · VI · VII', d: [0, 0, 5, 6] },
  { name: 'epic: i · VI · III · VII', d: [0, 5, 2, 6] },
  { name: 'sad: i · iv · v · i', d: [0, 3, 4, 0] },
  { name: 'lift: I · V · vi · IV', d: [0, 4, 5, 3] },
  { name: 'pop: vi · IV · I · V', d: [5, 3, 0, 4] },
  { name: 'jazzy: ii · V · I · I', d: [1, 4, 0, 0] },
  { name: 'rock: I · VII · IV · I', d: [0, 6, 3, 0] },
  { name: 'two chords: i · VII', d: [0, 6] },
  { name: 'tension: i · ii · i · VII', d: [0, 1, 0, 6] },
  { name: 'soul: i · iv · VII · III', d: [0, 3, 6, 2] },
];

export const GENRES: Genre[] = [
  { id: 'house', name: 'house', bpm: 124, bass: ['offbeat', 'syncopated', 'octave'], lead: ['stabs', 'motif', 'riff'], chords: ['stabs', 'push', 'held'], progs: [1, 3, 8, 10], bassRow: '--x---x---x--5x-', grooves: [
    { name: 'classic', k: 'x---x---x---x---', c: '----x-------x---', h: '3-3---3-3-3---3-', o: '--x---x---x---x-', p: '---2--3-----2--3' },
    { name: 'shuffled', k: 'x---x---x---x---', c: '----x-------x---', h: 'x5x5x5x5x5x5x5x5', o: '--x---x---x---x-', p: '-----3-------3--' },
    { name: 'jackin', k: 'x---x---x---x-4-', c: '----x--3----x---', h: 'x-xxx-xxx-xxx-xx', o: '--x---x---x---x-', r: '---4----4--4----' },
    { name: 'tribal', k: 'x---x---x---x---', c: '----x-------x---', h: '--x---x---x---x-', p: 'x-3x-3x--3x-3x-3', t: '------4------4-4' },
  ] },
  { id: 'deephouse', name: 'deep house', bpm: 120, shuffle: 0.25, bass: ['syncopated', 'walking', 'sub'], lead: ['sparse', 'stabs', 'calls'], chords: ['held', 'push', 'stabs'], progs: [3, 6, 10, 2], bassRow: 'x--4--x---x--4--', grooves: [
    { name: 'smooth', k: 'x---x---x---x---', c: '----x-------x---', h: '--x---x---x---x-', o: '------3-------3-', r: '---3------3-----' },
    { name: 'rolling', k: 'x---x---x---x---', s: '----x-------x---', h: 'x4x4x4x4x4x4x4x4', o: '--x---x---x---x-', p: '-3----3--3----3-' },
    { name: 'broken', k: 'x-----x---x-----', c: '----x-------x---', h: '--x---x-3-x---x-', p: '---3---3---3----' },
  ] },
  { id: 'techno', name: 'techno', bpm: 132, bass: ['offbeat', 'acid', 'root'], lead: ['riff', 'arp', 'stabs'], chords: ['stabs', 'pulse'], progs: [0, 0, 8, 9], bassRow: '-xx--xx--xx--xx-', grooves: [
    { name: 'driving', k: 'x---x---x---x---', c: '----6-------6---', h: '8686868686868686', o: '--x---x---x---x-', r: '---3--2---3--2-3' },
    { name: 'warehouse', k: 'x---x---x---x---', h: '--x---x---x---x-', o: '--x---x---x---x-', r: 'x--x--x--x--x-x-', p: '-2---3---2---3--' },
    { name: 'hypnotic', k: 'x---x---x---x---', c: '------------6---', h: 'x-xx-xx-x-xx-xx-', o: '--x---x---x---x-', t: '---3-----3---3--' },
    { name: 'industrial', k: 'x---x---x-x-x---', s: '----x-------x---', h: '8888888888888888', o: '--x---x---x---x-', rolls: 0.3 },
  ] },
  { id: 'minimal', name: 'minimal', bpm: 126, bass: ['syncopated', 'offbeat', 'sub'], lead: ['sparse', 'riff'], chords: ['stabs', 'push'], progs: [0, 8], bassRow: 'x--x---x--x-----', grooves: [
    { name: 'clicky', k: 'x---x---x---x---', r: '--3-----3--4--3-', h: '--x---x---x---x-', p: '-3--3----3---3--' },
    { name: 'micro', k: 'x---x---x---x---', c: '----x-------x---', h: 'x-3-x-3-x-3-x-3-', r: '---4---4---4----' },
  ] },
  { id: 'electro', name: 'electro', bpm: 128, bass: ['syncopated', 'acid', 'octave'], lead: ['arp', 'riff', 'motif'], chords: ['stabs', 'pulse'], progs: [1, 8, 9], bassRow: 'x--x--x---x-x---', grooves: [
    { name: '808 funk', k: 'x-----x---x-----', s: '----x-------x---', h: 'x-x-x-x-x-x-x-x-', c: '----3-------3---', t: '-----------3-3-3' },
    { name: 'robot', k: 'x--x------x-----', s: '----x-------x---', h: 'xxxxxxxxxxxxxxxx', r: '-------3------3-' },
  ] },
  { id: 'ukg', name: 'uk garage / 2-step', bpm: 132, shuffle: 0.45, bass: ['syncopated', 'sub', 'octave'], lead: ['stabs', 'calls'], chords: ['push', 'stabs'], progs: [3, 10, 6], bassRow: 'x-----x--x------', grooves: [
    { name: '2-step', k: 'x-----x---x-----', s: '----x-------x---', h: '--x---x---x---x-', r: '-3----3--3----3-', ghost: 0.2 },
    { name: 'speed garage', k: 'x---x---x---x---', s: '----x-------x---', h: 'x-xxx-xxx-xxx-xx', o: '--x---x---x---x-' },
    { name: 'skippy', k: 'x------x--x-----', s: '----x-------x--3', h: '-xx-xx-x-xx-xx-x', ghost: 0.3 },
  ] },
  { id: 'boombap', name: 'hip-hop / boom bap', bpm: 90, shuffle: 0.35, bass: ['root', 'walking', 'sub'], lead: ['sparse', 'calls', 'motif'], chords: ['held', 'stabs'], progs: [3, 6, 10, 1], bassRow: 'x------5--x-----', grooves: [
    { name: 'classic', k: 'x------5--x---3-', s: '----x-------x---', h: 'x-x-x-x-x-x-x-x-', o: '--------------3-', ghost: 0.25, late: 4 },
    { name: 'dusty', k: 'x-x-------x--x--', s: '----x-------x---', h: 'x-x-x-xx-x-x-x-x', ghost: 0.3, late: 6 },
    { name: 'head nod', k: 'x--x---x-x------', s: '----x-------x---', h: 'x-x-x-x-x-x-x-x-', r: '-------3-------3', ghost: 0.15, late: 3 },
    { name: 'jazzy', k: 'x-----x---x-----', s: '----x--3----x---', h: 'x-xx-xx-x-xx-xx-', ghost: 0.35, late: 5 },
  ] },
  { id: 'trap', name: 'trap', bpm: 140, bass: ['sub', 'syncopated'], lead: ['sparse', 'riff', 'rising'], chords: ['held', 'pulse'], progs: [1, 2, 3, 9], bassRow: 'x-----x---x-----', grooves: [
    { name: 'classic', k: 'x-----x---x--4--', s: '--------x-------', c: '--------x-------', h: 'x-x-x-x-x-x-x-x-', o: '-------------3--', rolls: 0.6 },
    { name: 'bouncy', k: 'x--x---x--x-----', s: '--------x-------', h: 'xxx-x-xxx-x-x-xx', rolls: 0.8 },
    { name: 'sparse', k: 'x---------x-----', s: '--------x-------', c: '--------x-----3-', h: 'x---x---x---x---', rolls: 1 },
  ] },
  { id: 'drill', name: 'drill', bpm: 142, bass: ['sub', 'syncopated'], lead: ['sparse', 'riff'], chords: ['held'], progs: [1, 3, 9], bassRow: 'x--x------x--x--', grooves: [
    { name: 'uk drill', k: 'x--x------x--x--', s: '------x-------x-', h: 'x--x--x-x--x--x-', p: '---3--------3---', rolls: 0.6 },
    { name: 'sliding', k: 'x------x--x-----', s: '------x---3---x-', h: 'x-xx-x-xx-x--x-x', rolls: 0.5 },
  ] },
  { id: 'phonk', name: 'phonk', bpm: 135, bass: ['sub', 'root'], lead: ['riff', 'arp'], chords: ['pulse', 'held'], progs: [1, 9, 3], bassRow: 'x---x---x---x---', grooves: [
    { name: 'drift', k: 'x---x---x---x---', s: '----x-------x---', h: 'xxxxxxxxxxxxxxxx', p: 'x--x--x---x--x--' },
    { name: 'memphis', k: 'x-----x---x-----', s: '----x-------x---', h: 'x-x-x-x-x-x-x-x-', p: '---x-------x----', rolls: 0.4 },
  ] },
  { id: 'dnb', name: 'drum & bass', bpm: 172, bass: ['sub', 'syncopated', 'acid'], lead: ['sparse', 'calls', 'arp'], chords: ['held', 'push'], progs: [2, 3, 10, 1], bassRow: 'x---------x--4--', grooves: [
    { name: 'two-step', k: 'x---------x-----', s: '----x-------x---', h: 'x-x-x-x-x-x-x-x-', o: '------3-------3-', ghost: 0.3 },
    { name: 'rollers', k: 'x-x-------x-----', s: '----x-------x---', h: 'xxxxxxxxxxxxxxxx', ghost: 0.2 },
    { name: 'liquid', k: 'x---------x-----', s: '----x-------x---', h: 'x-xx-xx-x-xx-xx-', r: '-3-------3------', ghost: 0.25 },
  ] },
  { id: 'jungle', name: 'jungle', bpm: 165, bass: ['sub', 'walking'], lead: ['sparse', 'calls'], chords: ['held'], progs: [3, 10, 2], bassRow: 'x-------x-x-----', grooves: [
    { name: 'amen chop', k: 'x-x-------xx----', s: '----x--x-x--x--x', h: 'x-x-x-x-x-x-x-x-', ghost: 0.35, rolls: 0.3 },
    { name: 'think break', k: 'x-----x-x-------', s: '----x-------x-x-', h: 'xxxxxxxxxxxxxxxx', ghost: 0.3 },
  ] },
  { id: 'dubstep', name: 'dubstep / halftime', bpm: 140, bass: ['sub', 'acid'], lead: ['sparse', 'riff', 'rising'], chords: ['held', 'pulse'], progs: [1, 9, 0], bassRow: 'x-----x---x-----', grooves: [
    { name: 'halftime', k: 'x---------x-----', s: '--------x-------', h: 'x-x-x-x-x-x-x-x-', o: '------------3---', half: true },
    { name: 'wobbly', k: 'x-----x---x-----', s: '--------x-------', h: '--x---x---x---x-', p: '-----3--------3-', half: true },
  ] },
  { id: 'breaks', name: 'breakbeat', bpm: 130, bass: ['syncopated', 'root', 'acid'], lead: ['riff', 'motif'], chords: ['stabs', 'push'], progs: [8, 1, 7], bassRow: 'x-x-------xx----', grooves: [
    { name: 'big beat', k: 'x-x-------xx----', s: '----x--4-4--x--4', h: 'x-x-x-x-x-x-x-x-', o: '------4-------4-', ghost: 0.2 },
    { name: 'nu skool', k: 'x--x------x-----', s: '----x-------x---', h: 'xxxxxxxxxxxxxxxx', ghost: 0.15 },
    { name: 'funky', k: 'x-----x-x-x-----', s: '----x--x-x--x---', h: 'x-x-x-x-x-x-x-x-', o: '--------------x-', ghost: 0.3 },
  ] },
  { id: 'afro', name: 'afro house', bpm: 122, bass: ['syncopated', 'offbeat'], lead: ['riff', 'calls', 'motif'], chords: ['skank', 'push', 'held'], progs: [3, 10, 5], bassRow: 'x--x--x---x-x---', grooves: [
    { name: 'tribal', k: 'x---x---x---x---', c: '----4-------x---', h: '-x-x-x-x-x-x-x-x', r: 'x--x--x---x-x---', p: '--x--x-x--x--x-x', t: '-------4------4-' },
    { name: 'shaker', k: 'x---x---x---x---', c: '----x-------x---', h: 'x6x6x6x6x6x6x6x6', p: 'x--x--x-x--x--x-', t: '----------3--3--' },
  ] },
  { id: 'amapiano', name: 'amapiano', bpm: 113, shuffle: 0.3, bass: ['sub', 'syncopated'], lead: ['calls', 'sparse'], chords: ['held', 'skank'], progs: [6, 10, 3], bassRow: 'x-----x---x--x--', grooves: [
    { name: 'log drum', k: 'x-------x-------', s: '------x-------x-', h: 'x6x6x6x6x6x6x6x6', p: '---x-----x---x--', r: '--x---x---x---x-' },
    { name: 'private school', k: 'x---x---x---x---', c: '----x-------x---', h: '-xxx-xxx-xxx-xxx', p: 'x--x--x--x--x---' },
  ] },
  { id: 'lofi', name: 'lo-fi', bpm: 80, shuffle: 0.4, bass: ['root', 'walking', 'sub'], lead: ['sparse', 'calls', 'motif'], chords: ['held', 'push'], progs: [6, 10, 3, 5], bassRow: 'x------6-x------', grooves: [
    { name: 'chill', k: 'x------6-xx-----', s: '----x-------x---', h: 'x8x8x8x8x8x8x8x8', r: '------3-------3-', ghost: 0.15, late: 6 },
    { name: 'sleepy', k: 'x-----x---x-----', s: '----x-------x---', h: 'x-x-x-x-x-x-x-x-', ghost: 0.1, late: 8 },
  ] },
  { id: 'dembow', name: 'reggaeton / dembow', bpm: 95, bass: ['root', 'syncopated'], lead: ['riff', 'calls'], chords: ['skank', 'held'], progs: [2, 5, 1], bassRow: 'x--x--x-x--x--x-', grooves: [
    { name: 'dembow', k: 'x---x---x---x---', s: '---x--x----x--x-', h: 'x7x7x7x7x7x7x7x7', r: '---x--x----x--x-', p: '-----3-------3--' },
    { name: 'perreo', k: 'x---x---x---x---', s: '---x--x----x--x-', c: '------x-------x-', h: 'x-x-x-x-x-x-x-x-' },
  ] },
  { id: 'jersey', name: 'jersey club', bpm: 140, bass: ['sub', 'syncopated'], lead: ['riff', 'stabs'], chords: ['stabs'], progs: [5, 1, 8], bassRow: 'x---x---x-x-x---', grooves: [
    { name: 'bed squeak', k: 'x---x---x-x-x---', s: '----x-------x---', c: '--x---x-x-x---x-', h: 'x-x-x-x-x-x-x-x-' },
    { name: 'triplet kicks', k: 'x--x--x-x---x---', c: '----x-------x---', h: '--x---x---x---x-' },
  ] },
  { id: 'disco', name: 'disco / funk', bpm: 118, bass: ['octave', 'walking', 'syncopated'], lead: ['riff', 'stabs', 'calls'], chords: ['skank', 'stabs', 'push'], progs: [4, 6, 7, 5], bassRow: 'x-x-x-x-x-x-x-x-', grooves: [
    { name: 'four on the floor', k: 'x---x---x---x---', s: '----x-------x---', h: 'x-x-x-x-x-x-x-x-', o: '--x---x---x---x-' },
    { name: 'funk', k: 'x--x--x---x-----', s: '----x--3-3--x---', h: 'xxxxxxxxxxxxxxxx', ghost: 0.3 },
  ] },
  { id: 'footwork', name: 'footwork / juke', bpm: 160, bass: ['sub', 'syncopated'], lead: ['riff', 'calls'], chords: ['stabs'], progs: [1, 9], bassRow: 'x--x--x---x--x--', grooves: [
    { name: 'juke', k: 'x--x--x---x--x--', c: '--------x-------', h: 'x-x-x-x-x-x-x-x-', t: '---x---x---x-x-x', rolls: 0.4 },
    { name: 'tek', k: 'x--x--x--x--x---', s: '----x-------x---', r: 'x-x-xx-x-x-xx-x-', rolls: 0.5 },
  ] },
  { id: 'ambient', name: 'ambient / downtempo', bpm: 90, bass: ['sub', 'root'], lead: ['sparse', 'rising', 'calls'], chords: ['held'], progs: [3, 4, 5, 10], bassRow: 'x---------------', grooves: [
    { name: 'drift', k: 'x---------x-----', s: '--------x-------', h: '--3---3---3---3-', p: '-----2-------2--' },
    { name: 'pulse', k: 'x-------x-------', r: '----x-------x---', h: 'x-3-x-3-x-3-x-3-' },
  ] },
];
export const genreById = (id: GenreId) => GENRES.find((g) => g.id === id) ?? GENRES[0];

// ------------------------------------------------------------ sound roles

const ROLE_WORDS: [Role, RegExp][] = [
  ['ohat', /open.?h|\bo\.?hh?\b|\boh\b|ride|crash|cymbal/],
  ['hat', /hat|\bhh\b|\bch\b|shaker|shk/],
  ['kick', /kick|\bkik|\bbd\b|bassdrum|bass drum/],
  ['snare', /snare|\bsd\b|snr/],
  ['clap', /clap|\bclp|\bcp\b|snap/],
  ['rim', /rim|\brs\b|stick|click/],
  ['tom', /tom/],
  ['perc', /perc|cowbell|\bcb\b|conga|bongo|tamb|clave|block|tabla|djembe|timb|guiro|agogo/],
  ['bass', /bass|\bsub\b|808|reese/],
  ['keys', /chord|pad|stab|keys|piano|organ|rhodes|ep\b|string|choir|vox|vocal/],
  ['lead', /lead|synth|blip|pluck|arp|bell|flute|guitar|marimba|kalimba|note|tone|saw|square/],
  ['fx', /fx|zap|rise|riser|noise|sweep|hit|impact|laser/],
];

export function roleOf(name: string | undefined): Role {
  if (!name) return 'none';
  const n = name.toLowerCase();
  if (/808/.test(n) && /kick|bd/.test(n)) return 'kick';
  for (const [r, re] of ROLE_WORDS) if (re.test(n)) return r;
  return 'none';
}

/** The KO II's default drum layout in group A, used when names don't tell: '.' kick, '0' snare, 'E' hat, '1' open hat, '2' clap, '3' rim. */
const FALLBACK: Partial<Record<Role, number>> = { kick: 9, snare: 10, hat: 11, ohat: 6, clap: 7, rim: 8 };

export function padRoles(pads: Pad[], nameOf: (slot: number) => string | undefined): Role[] {
  return pads.map((p) => (p.slot ? roleOf(nameOf(p.slot)) : 'none'));
}

/** Pick the pad for a role: by sample name first, then the default layout (only for drum groups with sounds there). */
export function findPad(roles: Role[], pads: Pad[], want: Role, allowFallback: boolean): number {
  const i = roles.indexOf(want);
  if (i >= 0) return i;
  const f = FALLBACK[want];
  if (allowFallback && f != null && pads[f]?.slot && roles[f] === 'none') return f;
  return -1;
}

export const DRUM_ROLES: Role[] = ['kick', 'snare', 'clap', 'hat', 'ohat', 'rim', 'tom', 'perc'];
/** Which part a pad's notes belong to (for "lock"). */
export function partOfRole(r: Role): Part | null {
  if (r === 'kick' || r === 'snare' || r === 'clap' || r === 'hat' || r === 'ohat') return 'drums';
  if (r === 'rim' || r === 'tom' || r === 'perc') return 'perc';
  if (r === 'bass') return 'bass';
  if (r === 'keys') return 'chords';
  if (r === 'lead') return 'melody';
  return null;
}

// ------------------------------------------------------------ random

export function rng(seed: number) {
  let s = seed >>> 0 || 1;
  return () => { s ^= s << 13; s >>>= 0; s ^= s >> 17; s ^= s << 5; s >>>= 0; return s / 4294967296; };
}
const pick = <T,>(r: () => number, a: T[]) => a[Math.floor(r() * a.length) % a.length];

// ------------------------------------------------------------ generation

const clampVel = (v: number) => Math.max(1, Math.min(127, Math.round(v)));
const scaleSteps = (scale: number) => (scale === 0 ? SCALES[2].steps : SCALES[scale].steps);
function degree(steps: number[], d: number) {
  const n = steps.length;
  const o = Math.floor(d / n);
  return steps[((d % n) + n) % n] + 12 * o;
}

type N = Note & { prio?: number };
interface Ctx { o: GenOpts; r: () => number; L: number; spb: number; notes: N[]; shuffle: number }

const S = TICKS_PER_STEP;

function put(c: Ctx, pad: number, tick: number, vel: number, dur = S, note = 60, prio = 1) {
  if (tick < 0 || tick >= c.L) return;
  // shuffle: off-beat 16ths come late, written into the note itself
  const stepPos = Math.round(tick / S);
  const sh = stepPos % 2 === 1 && Math.abs(tick - stepPos * S) < 2 ? Math.round(c.shuffle * 10) : 0;
  const t = Math.round(tick + sh + (c.o.humanize ? (c.r() - 0.5) * 4 * c.o.humanize : 0));
  const v = clampVel(vel * (1 - c.o.humanize * 0.25 * c.r()));
  c.notes.push({ tick: Math.max(0, Math.min(c.L - 1, t)), pad, note: Math.max(0, Math.min(127, note)), velocity: v, duration: Math.max(1, Math.round(dur)), flag: 0, prio });
}

/** Which steps of a row play in this bar (density, variation and syncopation applied). */
function rowHits(c: Ctx, row: Row, bar: number, boost = 0) {
  const out: number[] = [];
  const sync = c.o.sync ?? 0;
  for (let st = 0; st < c.spb; st++) {
    const p = row[st % 16];
    const vary = c.o.variation * (bar % 2 ? 0.6 : 0.3);
    const prob = p >= 1 ? (c.r() < vary * 0.15 ? 0 : 1) : Math.min(1, p * (0.4 + c.o.density * 1.2) + boost);
    if (c.r() >= prob) continue;
    // syncopation: some hits slide one 16th later or earlier, off the beat
    let s2 = st;
    if (sync && st % 4 !== 0 && c.r() < sync * 0.4) s2 = st + (c.r() < 0.5 ? 1 : -1);
    else if (sync && st % 4 === 0 && st > 0 && p < 1 && c.r() < sync * 0.3) s2 = st - 1;
    if (s2 >= 0 && s2 < c.spb && !out.includes(s2)) out.push(s2);
  }
  return out.sort((a, b) => a - b);
}

function drums(c: Ctx, roles: Role[], pads: Pad[], groupIsDrums: boolean, gv: Groove) {
  const sec = c.o.section;
  const pad = (r: Role) => findPad(roles, pads, r, groupIsDrums);
  let kick = pad('kick'), snare = pad('snare'), clap = pad('clap'), hat = pad('hat');
  const ohat = pad('ohat'), rim = pad('rim'), perc = pad('perc'), tom = pad('tom');
  if (snare < 0) snare = clap;
  if (clap < 0 && gv.c && !gv.s) clap = snare;
  if (hat < 0) hat = ohat >= 0 ? ohat : perc;
  if (kick < 0) kick = tom;
  const row = (s?: string) => (s ? R(s) : undefined);
  const rolls = Math.max(c.o.rolls ?? 0, gv.rolls ?? 0) * ((c.o.rolls ?? -1) === 0 ? 0 : 1);
  for (let bar = 0; bar < c.o.bars; bar++) {
    const base = bar * c.o.barTicks;
    const last = bar === c.o.bars - 1 && c.o.fill && c.o.bars > 1;
    const fillFrom = last ? Math.floor(c.spb * 0.75) : c.spb;
    const play = (p: number, rw: Row | undefined, vel: number, prio: number, accent = true) => {
      if (p < 0 || !rw) return;
      for (const st of rowHits(c, rw, bar)) {
        if (st >= fillFrom && prio < 3) continue;
        const acc = accent && st % 4 === 0 ? 1 : 0.82;
        put(c, p, base + st * S + (gv.late && (p === snare || p === clap) ? gv.late : 0), vel * acc, S, 60, prio);
      }
    };
    if (sec !== 'break') play(kick, row(gv.k), 118, 3, false);
    if (sec !== 'intro') { play(snare, row(gv.s), 110, 3, false); play(clap, row(gv.c), 104, 3, false); }
    const hr = row(gv.h);
    play(hat, sec === 'break' && hr ? hr.map((v) => v * 0.5) : hr, 92, 1);
    if (sec !== 'intro') play(ohat >= 0 ? ohat : -1, row(gv.o), 84, 2);
    if (sec !== 'intro') { play(rim, row(gv.r), 80, 1); play(perc, row(gv.p), 78, 1); play(tom, row(gv.t), 90, 1); }
    if (gv.ghost && snare >= 0 && sec !== 'intro') for (let st = 1; st < Math.min(c.spb, fillFrom); st += 2) if (c.r() < gv.ghost * c.o.density) put(c, snare, base + st * S, 38 + c.r() * 14, S, 60, 0);
    // rolls: hat (or snare) ratchets in 1/32 or triplets
    if (rolls > 0 && hat >= 0) {
      const n = Math.floor(rolls * 2.5 + c.r() * (1 + c.o.variation * 2));
      for (let k = 0; k < n; k++) {
        const p = c.r() < 0.2 && snare >= 0 ? snare : hat;
        const at = (1 + Math.floor(c.r() * (c.spb / 2 - 1)) * 2) * S;
        if (at >= fillFrom * S) continue;
        const div = pick(c.r, [12, 8, 16, 6]);
        const len = pick(c.r, [S, S * 2]);
        for (let t = 0; t < len; t += div) put(c, p, base + at + t, 60 + (t / len) * 40, div, 60, 1);
      }
    }
    if (last) {
      const fp = tom >= 0 && c.r() < 0.5 ? tom : snare >= 0 ? snare : kick;
      for (let st = fillFrom; st < c.spb; st++) {
        if (c.r() < 0.55 + c.o.density * 0.4) put(c, fp, base + st * S, 70 + ((st - fillFrom) / (c.spb - fillFrom)) * 50, S, 60, 2);
        if (c.r() < 0.25 * c.o.variation) put(c, fp, base + st * S + S / 2, 60, S / 2, 60, 1);
      }
      if (kick >= 0) put(c, kick, base + fillFrom * S, 110, S, 60, 3);
    }
  }
  return [kick, snare, clap, hat].filter((p) => p >= 0).length;
}

function baseNote(c: Ctx, pd: Pad) {
  return pd.rootNote + (((c.o.root % 12) + 12) % 12) - (c.o.root > 6 ? 12 : 0) + 12 * (c.o.octave ?? 0);
}

function bassLine(c: Ctx, pad: number, pd: Pad, g: Genre, prog: number[]) {
  const steps = scaleSteps(c.o.scale);
  const root = baseNote(c, pd);
  const style = !c.o.bassStyle || c.o.bassStyle === 'auto' ? pick(c.r, g.bass) : c.o.bassStyle;
  const semi = (d: number) => { let s = degree(steps, d); if (s > 7) s -= 12; return s; };
  for (let bar = 0; bar < c.o.bars; bar++) {
    const base = bar * c.o.barTicks;
    const ch = prog[bar % prog.length];
    const nextCh = prog[(bar + 1) % prog.length];
    const note = (st: number, d: number, len: number, vel = st % 4 === 0 ? 112 : 96, oct = 0) => put(c, pad, base + st * S, vel, Math.max(6, len), root + semi(d) + oct, 3);
    if (style === 'offbeat') {
      for (const st of rowHits(c, R('--x---x---x---x-'), bar)) note(st, ch, S * 1.5);
    } else if (style === 'octave') {
      for (let st = 0; st < c.spb; st += 2) if (c.r() < 0.6 + c.o.density * 0.5) note(st, ch, S * 0.9, st % 4 === 0 ? 108 : 92, st % 4 === 2 ? 12 : 0);
    } else if (style === 'walking') {
      const target = semi(nextCh);
      for (let st = 0; st < c.spb; st += 4) {
        const k = st / 4;
        const d = k === 0 ? ch : ch + (target >= semi(ch) ? k : -k);
        note(st, d, S * 3.5);
        if (c.r() < c.o.density * 0.4) note(st + 3, d + 1, S * 0.8, 70);
      }
    } else if (style === 'arp') {
      const tones = [0, 2, 4, 7];
      for (let st = 0; st < c.spb; st++) if (c.r() < 0.5 + c.o.density * 0.5) note(st, ch + tones[st % 4], S * 0.8, st % 4 === 0 ? 108 : 86);
    } else if (style === 'sub') {
      const hits = rowHits(c, R(g.bassRow), bar);
      if (!hits.length || hits[0] !== 0) hits.unshift(0);
      hits.forEach((st, i) => { const nx = hits[i + 1] ?? c.spb; note(st, i && c.r() < c.o.variation * 0.4 ? ch + pick(c.r, [2, 4, -1]) : ch, (nx - st) * S - 2, 115, i && c.r() < 0.15 * c.o.variation ? 12 : 0); });
    } else if (style === 'acid') {
      for (let st = 0; st < c.spb; st++) {
        if (c.r() > 0.35 + c.o.density * 0.55) continue;
        const d = ch + pick(c.r, [0, 0, 0, 2, 4, 6, -1]);
        const oct = c.r() < 0.25 ? 12 : 0;
        note(st, d, c.r() < 0.3 ? S * 1.8 : S * 0.7, c.r() < 0.3 ? 120 : 86, oct);
      }
    } else {
      // root / syncopated: the genre's bass rhythm, with extra pickups when syncopated
      const hits = rowHits(c, R(g.bassRow), bar, style === 'syncopated' ? 0.15 : 0);
      if (style === 'syncopated') for (let st = 1; st < c.spb; st += 2) if (c.r() < 0.12 + c.o.density * 0.15 && !hits.includes(st)) hits.push(st);
      hits.sort((a, b) => a - b);
      hits.forEach((st, i) => {
        let d = ch;
        if (i > 0 && c.r() < c.o.variation * 0.6) d = ch + pick(c.r, [2, 4, -1, 1]);
        const nx = hits[i + 1] ?? c.spb;
        note(st, d, Math.min(style === 'syncopated' ? S * 1.5 : S * 3, (nx - st) * S - 2));
      });
    }
  }
}

function chordPart(c: Ctx, pad: number, pd: Pad, g: Genre, prog: number[]) {
  const steps = scaleSteps(c.o.scale);
  const root = baseNote(c, pd);
  const style = !c.o.chordStyle || c.o.chordStyle === 'auto' ? pick(c.r, g.chords) : c.o.chordStyle;
  const rhythm = { held: 'x---------------', stabs: '--x----x--x-----', skank: '--x---x---x---x-', pulse: 'x-x-x-x-x-x-x-x-', push: 'x-----x---x--x--' }[style as Exclude<ChordStyle, 'auto'>] ?? 'x---------------';
  // a single sample plays one note at a time, so it plays the chord's root, third or fifth
  for (let bar = 0; bar < c.o.bars; bar++) {
    const base = bar * c.o.barTicks;
    const ch = prog[bar % prog.length];
    const hits = rowHits(c, R(rhythm), bar);
    if (style === 'held' && !hits.length) hits.push(0);
    hits.forEach((st, i) => {
      const nx = hits[i + 1] ?? c.spb;
      const tone = c.r() < 0.3 * c.o.variation ? pick(c.r, [2, 4]) : 0;
      const len = style === 'held' ? (nx - st) * S - 4 : style === 'stabs' || style === 'skank' ? S * 0.9 : Math.min((nx - st) * S - 2, S * 2);
      put(c, pad, base + st * S, style === 'held' ? 92 : 100, Math.max(S / 2, len), root + degree(steps, ch + tone), 3);
    });
  }
}

function melody(c: Ctx, pad: number, pd: Pad, g: Genre, prog: number[]) {
  const steps = scaleSteps(c.o.scale);
  const root = baseNote(c, pd);
  const style = !c.o.leadStyle || c.o.leadStyle === 'auto' ? pick(c.r, g.lead) : c.o.leadStyle;
  const N = (bar: number, st: number, d: number, len: number, vel = st % 4 === 0 ? 104 : 88) => put(c, pad, bar * c.o.barTicks + st * S, vel, Math.max(S / 2, len), root + degree(steps, d), 2);
  const spb = Math.min(16, c.spb);
  if (style === 'arp') {
    const shapes = [[0, 2, 4, 7], [0, 4, 2, 4], [7, 4, 2, 0], [0, 2, 4, 2], [0, 4, 7, 9]];
    const shape = pick(c.r, shapes);
    const rate = c.o.density > 0.6 ? 1 : 2;
    for (let bar = 0; bar < c.o.bars; bar++) for (let st = 0, k = 0; st < c.spb; st += rate, k++) N(bar, st, prog[bar % prog.length] + shape[k % shape.length], S * rate * 0.8);
    return;
  }
  if (style === 'stabs') {
    for (let bar = 0; bar < c.o.bars; bar++) for (const st of rowHits(c, R('--x--x----x--x--'), bar)) N(bar, st, prog[bar % prog.length] + pick(c.r, [0, 2, 4, 7]), S * 0.9);
    return;
  }
  if (style === 'rising') {
    const per = Math.max(1, c.o.bars);
    for (let bar = 0; bar < c.o.bars; bar++) {
      const n = 4 + Math.floor(c.o.density * 4);
      for (let k = 0; k < n; k++) { const st = Math.floor((k * spb) / n); N(bar, st, prog[bar % prog.length] + Math.floor((bar / per) * 4) + k, (spb / n) * S - 2); }
    }
    return;
  }
  if (style === 'sparse') {
    for (let bar = 0; bar < c.o.bars; bar++) {
      const n = 1 + Math.floor(c.r() * (1 + c.o.density * 2));
      const starts = [...new Set(Array.from({ length: n }, () => pick(c.r, [0, 4, 6, 8, 10, 12])))].sort((a, b) => a - b);
      starts.forEach((st, i) => N(bar, st, prog[bar % prog.length] + pick(c.r, [0, 2, 4, 6]), ((starts[i + 1] ?? spb) - st) * S - 4));
    }
    return;
  }
  // motif / riff / calls: a short phrase repeated with changes
  const phraseLen = style === 'riff' ? 8 : 16;
  const motif: { st: number; d: number; l: number }[] = [];
  let d = 2 + Math.floor(c.r() * 3);
  const rate = style === 'riff' ? 0.5 : 0.32;
  for (let st = 0; st < phraseLen; st++) {
    const strong = st % 4 === 0 ? 0.25 : st % 2 === 0 ? 0.1 : 0;
    if (c.r() < rate * (0.5 + c.o.density) + strong) {
      d += pick(c.r, [-2, -1, -1, 0, 1, 1, 2, 3]);
      d = Math.max(-2, Math.min(9, d));
      motif.push({ st, d, l: 0 });
    }
  }
  if (!motif.length) motif.push({ st: 0, d: 0, l: 0 });
  motif.forEach((m, i) => (m.l = ((motif[i + 1]?.st ?? phraseLen) - m.st) * S - 2));
  for (let bar = 0; bar < c.o.bars; bar++) {
    const shift = prog[bar % prog.length];
    const answer = bar % 2 === 1;
    if (style === 'calls' && answer) {
      // the answer: same rhythm, moves down and ends on the chord root
      motif.forEach((m, i) => N(bar, m.st, i === motif.length - 1 ? shift : shift + m.d - 2 - (i % 2), Math.min(m.l, S * 3)));
      continue;
    }
    for (let rep = 0; rep < spb; rep += phraseLen) motif.forEach((m, i) => {
      if (answer && c.r() < c.o.variation * 0.35) return;
      let dd = m.d + shift;
      if (answer && i === motif.length - 1) dd = shift;
      else if (c.r() < c.o.variation * 0.25) dd += c.r() < 0.5 ? 1 : -1;
      N(bar, rep + m.st, dd, Math.min(m.l, S * 4));
    });
  }
}

function arpPart(c: Ctx, pad: number, pd: Pad, prog: number[]) {
  const steps = scaleSteps(c.o.scale);
  const root = baseNote(c, pd);
  const pr = ARP_PRESETS.find((x) => x.id === c.o.arp?.preset) ?? pick(c.r, ARP_PRESETS);
  const rate = c.o.arp?.rate ?? pr.rate;
  const range = Math.max(1, Math.min(3, c.o.arp?.range ?? pr.range));
  const gate = Math.max(0.1, Math.min(1, c.o.arp?.gate ?? pr.gate));
  for (let bar = 0; bar < c.o.bars; bar++) {
    const ch = prog[bar % prog.length];
    // chord tones (root, third, fifth, seventh) over the octave range, as scale degrees
    const tones: number[] = [];
    for (let o = 0; o < range; o++) for (const t of [0, 2, 4, 6]) if (!(pr.id !== 'cascade' && t === 6 && c.r() < 0.5)) tones.push(ch + t + o * steps.length);
    const seq: number[] = (() => {
      switch (pr.id) {
        case 'down': return [...tones].reverse();
        case 'updown': return [...tones, ...tones.slice(1, -1).reverse()];
        case 'random': return tones.map(() => tones[Math.floor(c.r() * tones.length)]);
        case 'broken': return [tones[0], tones[2] ?? tones[1], tones[1], tones[3] ?? tones[2]];
        case 'pump': return [tones[0], tones[0] + steps.length, tones[0], tones[0] + steps.length, tones[1], tones[1] + steps.length, tones[2], tones[2] + steps.length];
        case 'trance': return [tones[0], tones[0], tones[2], tones[0], tones[1], tones[0], tones[2], tones[3] ?? tones[1]];
        case 'pinky': return tones.slice(1).flatMap((t) => [tones[tones.length - 1] + steps.length, t]);
        case 'pluck': { const base = tones.slice(0, 4); return [base[0], base[2], base[1], base[3] ?? base[2], base[2], base[0], base[3] ?? base[1], base[1]]; }
        default: return tones;
      }
    })();
    const L = c.o.barTicks;
    let k = 0;
    for (let t = 0; t < L; t += rate, k++) {
      // trance gate leaves holes; density thins the others a little
      if (pr.id === 'trance' && [3, 6, 11, 14].includes(k % 16)) continue;
      if (c.r() > 0.75 + c.o.density * 0.3) continue;
      const d = seq[k % seq.length];
      const accent = k % 4 === 0;
      put(c, pad, bar * L + t, accent ? 108 : 84 + c.r() * 10, Math.max(4, rate * gate), root + degree(steps, d), 2);
    }
  }
}

export interface GenResult { pattern: Pattern; pads: number[]; message: string; groove?: string; detail?: string }

export function generatePattern(o: GenOpts, pads: Pad[], roles: Role[], pickPad: number): GenResult {
  const g = genreById(o.genre);
  const spb = Math.max(1, Math.floor(o.barTicks / S));
  const r = rng(o.seed);
  const c: Ctx = { o, r, L: o.bars * o.barTicks, spb, notes: [], shuffle: o.shuffle ?? 0 };
  // these choices use their own random stream, so the same seed keeps the same groove / progression across parts
  const r2 = rng((o.styleSeed ?? o.seed) ^ 0x5bd1e995);
  const gv = o.customGroove ?? (o.groove != null && o.groove >= 0 && g.grooves[o.groove] ? g.grooves[o.groove] : pick(r2, g.grooves));
  const prog = o.prog != null && o.prog >= 0 && PROGS[o.prog] ? PROGS[o.prog].d : PROGS[pick(r2, g.progs)].d;
  const drumCount = roles.filter((x) => DRUM_ROLES.includes(x)).length;
  const isDrums = drumCount >= 2 || roles.every((x) => x === 'none');
  let msg = '';
  let detail = '';
  const melodicPad = (prefer: Role[]): number => {
    for (const x of prefer) { const i = roles.indexOf(x); if (i >= 0) return i; }
    if (pads[pickPad]?.slot) return pickPad;
    return pads.findIndex((p) => p.slot);
  };
  if (o.part === 'drums') {
    const n = drums(c, roles, pads, isDrums, gv);
    detail = `${gv.name} groove`;
    if (!n) msg = 'No drum sounds found in this group (names like kick, snare, hat). Put drums on its pads or pick another group.';
  } else if (o.part === 'perc') {
    const pr = (x: Role) => findPad(roles, pads, x, false);
    const list: [number, string][] = [[pr('perc'), gv.p ?? '--x--x-x--x--x-x'], [pr('rim'), gv.r ?? 'x--x--x---x-x---'], [pr('tom'), gv.t ?? '-------4------4-'], [pr('hat'), '-x-x-x-x-x-x-x-x']];
    let any = false;
    for (const [p, row] of list) if (p >= 0) {
      any = true;
      for (let bar = 0; bar < o.bars; bar++) for (const st of rowHits(c, R(row), bar, 0.1)) put(c, p, bar * o.barTicks + st * S, 84, S, 60, 1);
    }
    if (!any) {
      const p = pads.findIndex((x) => x.slot);
      if (p >= 0) for (let bar = 0; bar < o.bars; bar++) for (const st of rowHits(c, R('--x--x-x--x--x-x'), bar)) put(c, p, bar * o.barTicks + st * S, 84, S, 60, 1);
      msg = 'No percussion names found, so the first sound plays the perc rhythm.';
    }
  } else if (o.part === 'bass') {
    const p = melodicPad(['bass']);
    if (p < 0) msg = 'This group has no sounds.';
    else bassLine(c, p, pads[p], g, prog);
  } else if (o.part === 'arp') {
    const p = melodicPad(['lead', 'keys']);
    if (p < 0) msg = 'This group has no sounds.';
    else arpPart(c, p, pads[p], prog);
  } else if (o.part === 'chords') {
    const p = melodicPad(['keys', 'lead']);
    if (p < 0) msg = 'This group has no sounds.';
    else chordPart(c, p, pads[p], g, prog);
  } else {
    const p = melodicPad(['lead', 'keys']);
    if (p < 0) msg = 'This group has no sounds.';
    else melody(c, p, pads[p], g, prog);
  }
  let notes = c.notes;
  notes.sort((a, b) => a.tick - b.tick || a.pad - b.pad);
  notes = notes.filter((n, i) => !(i > 0 && notes[i - 1].tick === n.tick && notes[i - 1].pad === n.pad));
  if (notes.length > 255) {
    const keep = new Set([...notes].sort((a, b) => (b.prio ?? 1) - (a.prio ?? 1)).slice(0, 255));
    notes = notes.filter((n) => keep.has(n));
  }
  const clean: Note[] = notes.map(({ tick, pad, note, velocity, duration, flag }) => ({ tick, pad, note, velocity, duration, flag }));
  return { pattern: { bars: o.bars, notes: clean, auto: [], extra: [] }, pads: [...new Set(clean.map((n) => n.pad))], message: msg, groove: gv.name, detail };
}

/** Mutate: keep most of the existing notes, swap some for notes from a fresh take. */
export function mutate(old: Note[], fresh: Note[], amount: number, seed: number): Note[] {
  const r = rng(seed);
  const kept = old.filter(() => r() >= amount * 0.6);
  const added = fresh.filter((n) => r() < amount * 0.6 && !kept.some((k) => k.pad === n.pad && Math.abs(k.tick - n.tick) < 12));
  // small nudges: velocity and occasional pitch steps on the kept notes
  const nudged = kept.map((n) => (r() < amount * 0.3 ? { ...n, velocity: clampVel(n.velocity + (r() - 0.5) * 40) } : n));
  return [...nudged, ...added].sort((a, b) => a.tick - b.tick).slice(0, 255);
}

/** Which part fits a group best, from its sound names. */
export function guessPart(roles: Role[]): Part {
  const has = (x: Role) => roles.includes(x);
  const drum = roles.filter((x) => ['kick', 'snare', 'clap', 'hat', 'ohat'].includes(x)).length;
  if (drum >= 2) return 'drums';
  if (has('bass')) return 'bass';
  if (has('keys')) return 'chords';
  if (has('lead')) return 'melody';
  if (roles.filter((x) => ['perc', 'rim', 'tom'].includes(x)).length >= 2) return 'perc';
  return roles.every((x) => x === 'none') ? 'drums' : 'melody';
}
