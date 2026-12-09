import { describe, expect, it } from 'vitest';
import { classify, findHits, findOnsets, monoNotes, notesByYin, placeTick, snapToScale, yin } from './voiceAnalysis';

const SR = 44100;
let seed = 1;
const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647) * 2 - 1;
function mix(len: number, events: [number, (i: number) => number, number][]) {
  const x = new Float32Array(Math.round(len * SR));
  for (const [t, f, n] of events) { const a = Math.round(t * SR); for (let i = 0; i < n && a + i < x.length; i++) x[a + i] += f(i); }
  for (let i = 0; i < x.length; i++) x[i] += rnd() * 0.002; // room noise
  return x;
}
const kick = (i: number) => Math.sin(2 * Math.PI * (50 + 110 * Math.exp(-i / 700)) * (i / SR)) * Math.exp(-i / 5000) * 0.8;
let hp = 0, hq = 0;
const noise = (decay: number, amp: number) => (i: number) => { const v = rnd(); hq = 0.6 * (hq + v - hp); hp = v; return hq * Math.exp(-i / decay) * amp; };
const snare = (i: number) => (rnd() * 0.5 + Math.sin(2 * Math.PI * 190 * i / SR) * 0.3) * Math.exp(-i / 3500) * 0.7;
const hat = noise(500, 0.6);

describe('voice analysis', () => {
  it('YIN finds a sung pitch', () => {
    const b = new Float32Array(1024);
    for (let i = 0; i < b.length; i++) b[i] = 0.4 * Math.sin((2 * Math.PI * 220 * i) / 24000) + 0.15 * Math.sin((2 * Math.PI * 440 * i) / 24000);
    expect(Math.abs(yin(b, 24000).f - 220)).toBeLessThan(2);
  });

  it('finds each hit of a beatbox, on time', () => {
    const times = [0.1, 0.35, 0.6, 0.85, 1.1, 1.35];
    const x = mix(1.6, times.map((t, i) => [t, i % 2 ? hat : kick, 8000]));
    const on = findOnsets(x, SR).map((o) => o.t);
    expect(on.length).toBe(times.length);
    on.forEach((t, i) => expect(Math.abs(t - times[i])).toBeLessThan(0.012));
  });

  it('tells kick, snare and hat apart with the default shapes', () => {
    const plan: [number, (i: number) => number, string][] = [[0.1, kick, 'kick'], [0.4, hat, 'hat'], [0.7, snare, 'snare'], [1.0, hat, 'hat'], [1.3, kick, 'kick'], [1.6, snare, 'snare']];
    const x = mix(2, plan.map(([t, f]) => [t, f, 9000]));
    const hits = findHits(x, SR);
    expect(hits.map((h) => classify(h.feat, {}))).toEqual(plan.map((p) => p[2]));
  });

  it('repeated notes stay separate (the old version merged them)', () => {
    const notes = [[0.1, 0.2, 57], [0.35, 0.2, 57], [0.6, 0.2, 57], [0.85, 0.2, 64]];
    const x = mix(1.2, notes.map(([t, d, m]) => [t, (i: number) => { const f = 440 * 2 ** ((m - 69) / 12); const env = Math.min(1, i / 300) * Math.min(1, (d * SR - i) / 300); return 0.4 * env * (Math.sin(2 * Math.PI * f * i / SR) + 0.3 * Math.sin(4 * Math.PI * f * i / SR)); }, Math.round(d * SR)]));
    const n = notesByYin(x, SR);
    expect(n.map((q) => q.midi)).toEqual([57, 57, 57, 64]);
    n.forEach((q, i) => expect(Math.abs(q.start - notes[i][0])).toBeLessThan(0.02));
  });

  it('drops octave echoes and blips from the model output', () => {
    const n = monoNotes([
      { start: 0, dur: 0.2, midi: 60, amp: 0.8 }, { start: 0.01, dur: 0.07, midi: 72, amp: 0.3 },
      { start: 0.25, dur: 0.03, midi: 61, amp: 0.5 }, { start: 0.5, dur: 0.2, midi: 75, amp: 0.9 }, { start: 0.51, dur: 0.2, midi: 63, amp: 0.6 },
    ]);
    expect(n.map((q) => q.midi)).toEqual([60, 63]);
  });

  it('timing correct moves notes part of the way to the grid', () => {
    const ts = 0.5 / 96; // 120 BPM
    expect(placeTick(0.135, ts, 24, 1, 384)).toBe(24); // a bit late → step 2
    expect(placeTick(0.135, ts, 24, 0, 384)).toBe(26);
    expect(placeTick(-0.01, ts, 24, 1, 384)).toBe(0); // slightly early on the downbeat
  });

  it('snaps to the scale', () => {
    const minor = [0, 2, 3, 5, 7, 8, 10];
    expect(snapToScale(61.2, minor, 0)).toBe(62);
    expect(snapToScale(60.8, minor, 0)).toBe(60);
    expect(snapToScale(63.9, minor, 0)).toBe(63);
    expect(snapToScale(64.4, minor, 0)).toBe(65);
  });
});
