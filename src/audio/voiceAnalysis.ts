// Pure analysis for sung / beatboxed takes (no app state here, so it can be tested).
// Times are seconds from the start of the take window (musical time, latency already removed).
import { fft } from './analyze';

export interface SungNote { start: number; dur: number; midi: number; amp: number }
export interface Hit { t: number; amp: number; feat: number[] }
export type DrumClass = 'kick' | 'snare' | 'hat';
export const DRUM_CLASSES: DrumClass[] = ['kick', 'snare', 'hat'];

/** Energy onsets: sharp rises of short-time energy, at least `gap` s apart. */
export function findOnsets(x: Float32Array, sr: number, gap = 0.07): { t: number; amp: number }[] {
  const hop = Math.round(sr * 0.005), win = hop * 2;
  const n = Math.floor((x.length - win) / hop);
  if (n < 3) return [];
  const e = new Float32Array(n);
  for (let i = 0; i < n; i++) { let s = 0; for (let k = 0; k < win; k++) { const v = x[i * hop + k]; s += v * v; } e[i] = Math.sqrt(s / win); }
  const peak = Math.max(...e) || 1;
  const floor = Math.max(0.015, peak * 0.08);
  const out: { t: number; amp: number }[] = [];
  let last = -1e9;
  for (let i = 2; i < n - 1; i++) {
    const prev = Math.max(e[i - 1], e[i - 2]) + 1e-4;
    // a real hit: loud enough, rises fast, and is a local start
    if (e[i] > floor && e[i] / prev > 1.8 && e[i + 1] >= e[i] * 0.6) {
      const t = (i * hop) / sr;
      if (t - last < gap) continue;
      let amp = 0; for (let k = i; k < Math.min(n, i + 12); k++) amp = Math.max(amp, e[k]);
      out.push({ t, amp: amp / peak });
      last = t;
    }
  }
  return out;
}

/** Spectrum shape of the first ~60 ms of a hit: 8 log bands (share of energy), brightness, noisiness. */
export function hitFeatures(x: Float32Array, sr: number, t: number): number[] {
  const N = 2048, a = Math.max(0, Math.floor(t * sr));
  const re = new Float64Array(N), im = new Float64Array(N);
  const len = Math.min(N, Math.round(sr * 0.06));
  let zc = 0;
  for (let i = 0; i < len && a + i < x.length; i++) { re[i] = x[a + i] * (0.5 - 0.5 * Math.cos((2 * Math.PI * i) / len)); if (i && Math.sign(x[a + i]) !== Math.sign(x[a + i - 1])) zc++; }
  fft(re, im);
  const edges = [40, 120, 250, 500, 1000, 2000, 4000, 8000, 16000];
  const bands = new Array(8).fill(0);
  let num = 0, den = 0;
  for (let k = 1; k < N / 2; k++) {
    const f = (k * sr) / N, m = re[k] * re[k] + im[k] * im[k];
    num += f * m; den += m;
    for (let b = 0; b < 8; b++) if (f >= edges[b] && f < edges[b + 1]) { bands[b] += m; break; }
  }
  const tot = bands.reduce((s, v) => s + v, 0) || 1;
  const shape = bands.map((v) => Math.sqrt(v / tot));
  const cen = den ? Math.log2(Math.max(50, num / den) / 50) / 9 : 0; // 0..1
  return [...shape, cen * 1.5, Math.min(1, (zc / len) * 4)];
}

/** Default sound shapes when nothing was trained: low thump, mid crack, high hiss. */
export function defaultProtos(): Record<DrumClass, number[]> {
  return {
    kick: [0.3, 0.75, 0.5, 0.3, 0.15, 0.08, 0.05, 0.03, 0.15, 0.1],
    snare: [0.05, 0.3, 0.3, 0.3, 0.35, 0.45, 0.5, 0.45, 1.0, 0.8],
    hat: [0.01, 0.02, 0.03, 0.05, 0.1, 0.25, 0.5, 0.8, 1.3, 1.0],
  };
}

const dist = (a: number[], b: number[]) => Math.sqrt(a.reduce((s, v, i) => s + (v - (b[i] ?? 0)) ** 2, 0));
export function classify(feat: number[], protos: Partial<Record<DrumClass, number[][]>>): DrumClass {
  const def = defaultProtos();
  let best: DrumClass = 'kick', bd = Infinity;
  for (const c of DRUM_CLASSES) {
    const ps = protos[c]?.length ? protos[c]! : [def[c]];
    for (const p of ps) { const d = dist(feat, p); if (d < bd) { bd = d; best = c; } }
  }
  return best;
}

export function findHits(x: Float32Array, sr: number): Hit[] {
  return findOnsets(x, sr).map((o) => ({ ...o, feat: hitFeatures(x, sr, o.t) }));
}

/**
 * Clean up model notes for one voice: drop blips, octave echoes and overlaps
 * (a voice sings one note at a time), keep the strongest note at each start.
 */
export function monoNotes(ns: SungNote[], minDur = 0.06): SungNote[] {
  const a = ns.filter((n) => n.dur >= minDur).sort((x, y) => x.start - y.start || y.amp - x.amp);
  const out: SungNote[] = [];
  for (const n of a) {
    const prev = out[out.length - 1];
    if (prev && n.start - prev.start < 0.05) {
      // two notes starting together: an octave apart = keep the lower (the voice's own pitch,
      // the upper one is an overtone); otherwise keep the louder one
      const oct = Math.abs(n.midi - prev.midi) % 12 === 0;
      if (oct ? n.midi < prev.midi : n.amp > prev.amp * 1.15) out[out.length - 1] = { ...n, dur: Math.max(n.dur, prev.dur) };
      continue;
    }
    if (prev && n.start < prev.start + prev.dur) {
      // overlap: an echo an octave up inside a held note is not a new note
      if (Math.abs(n.midi - prev.midi) % 12 === 0 && n.amp < prev.amp) continue;
      prev.dur = Math.max(0.03, n.start - prev.start);
    }
    out.push({ ...n });
  }
  return out;
}

/** Fallback without the note model: energy onsets split notes, pitch from YIN in each one. */
export function notesByYin(x: Float32Array, sr: number): SungNote[] {
  const on = findOnsets(x, sr, 0.09);
  const out: SungNote[] = [];
  on.forEach((o, i) => {
    const end = i + 1 < on.length ? on[i + 1].t : x.length / sr;
    const ms: number[] = [];
    let lastVoiced = o.t;
    for (let t = o.t + 0.02; t < end - 0.02; t += 0.015) {
      const a = Math.floor(t * sr), seg = x.subarray(a, a + 1024);
      if (seg.length < 1024) break;
      const { f, c } = yin(seg, sr);
      if (f > 60 && c > 0.75) { ms.push(69 + 12 * Math.log2(f / 440)); lastVoiced = t; }
    }
    if (ms.length < 2) return;
    ms.sort((p, q) => p - q);
    out.push({ start: o.t, dur: Math.max(0.05, lastVoiced - o.t + 0.03), midi: Math.round(ms[Math.floor(ms.length / 2)]), amp: o.amp });
  });
  return out;
}

/** Seconds → ticks with a timing-correct amount (0 = as played, 1 = on the grid). */
export function placeTick(sec: number, tickSec: number, step: number, correct: number, L: number) {
  const raw = sec / tickSec;
  const grid = Math.round(raw / step) * step;
  const t = Math.round(raw + (grid - raw) * correct);
  return ((t % L) + L) % L;
}

/** Nearest note of the scale (scale steps relative to root); chromatic = no change. */
export function snapToScale(m: number, steps: number[], root: number) {
  if (steps.length >= 12) return Math.round(m);
  let best = Math.round(m), bd = 99;
  for (let n = Math.floor(m) - 3; n <= Math.ceil(m) + 3; n++) {
    if (!steps.includes((((n - root) % 12) + 12) % 12)) continue;
    const d = Math.abs(n - m) + (n === Math.round(m) ? -0.01 : 0);
    if (d < bd) { bd = d; best = n; }
  }
  return best;
}

/** YIN pitch detection: frequency (Hz) and clarity (0..1). */
export function yin(buf: Float32Array, sr: number): { f: number; c: number } {
  const half = Math.floor(buf.length / 2);
  const d = new Float32Array(half);
  const maxT = Math.min(half - 1, Math.floor(sr / 70));
  for (let t = 1; t <= maxT; t++) { let s = 0; for (let i = 0; i < half; i++) { const x = buf[i] - buf[i + t]; s += x * x; } d[t] = s; }
  // cumulative mean normalised difference
  let run = 0; d[0] = 1;
  for (let t = 1; t <= maxT; t++) { run += d[t]; d[t] = run ? (d[t] * t) / run : 1; }
  const minT = Math.floor(sr / 1000);
  let tau = -1;
  for (let t = minT; t < maxT; t++) if (d[t] < 0.15) { while (t + 1 < maxT && d[t + 1] < d[t]) t++; tau = t; break; }
  if (tau < 0) return { f: 0, c: 0 };
  // parabolic interpolation
  const a = d[tau - 1], b = d[tau], c = d[tau + 1];
  const shift = (a - c) / (2 * (a - 2 * b + c) || 1);
  return { f: sr / (tau + shift), c: 1 - b };
}

