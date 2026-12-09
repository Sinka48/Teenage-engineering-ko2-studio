import { describe, expect, it } from 'vitest';
import { defaultPad, eventCount } from '../format/project';
import { GENRES, generatePattern, mutate, padRoles, roleOf } from './generate';

const names = ['syn kick', 'syn snare', 'syn hat', 'syn open hat', 'syn clap', 'syn rim', 'syn tom', 'syn cowbell', 'syn bass', 'syn chord', 'syn blip', 'syn zap'];
const pads = names.map((_, i) => ({ ...defaultPad(), slot: 900 + i }));
const roles = padRoles(pads, (s) => names[s - 900]);

describe('generator', () => {
  it('reads roles from names', () => {
    expect(roles.slice(0, 5)).toEqual(['kick', 'snare', 'hat', 'ohat', 'clap']);
    expect(roleOf('808 Sub')).toBe('bass');
    expect(roleOf('808 kick')).toBe('kick');
  });
  it('makes valid patterns for every genre and part', () => {
    for (const g of GENRES) for (const part of ['drums', 'bass', 'chords', 'melody', 'perc'] as const) {
      const r = generatePattern({ genre: g.id, part, bars: 4, barTicks: 384, density: 1, variation: 1, humanize: 1, fill: true, scale: 2, root: 9, seed: 42 }, pads, roles, 0);
      expect(eventCount(r.pattern)).toBeLessThanOrEqual(255);
      expect(r.pattern.notes.length).toBeGreaterThan(0);
      for (const n of r.pattern.notes) {
        expect(n.tick).toBeGreaterThanOrEqual(0); expect(n.tick).toBeLessThan(4 * 384);
        expect(n.note).toBeGreaterThanOrEqual(0); expect(n.note).toBeLessThanOrEqual(127);
        expect(n.velocity).toBeGreaterThan(0); expect(n.velocity).toBeLessThanOrEqual(127);
      }
    }
  });
  it('puts the kick on the kick pad in house', () => {
    const r = generatePattern({ genre: 'house', groove: 0, part: 'drums', bars: 1, barTicks: 384, density: 0.5, variation: 0, humanize: 0, fill: false, scale: 2, root: 0, seed: 1 }, pads, roles, 0);
    expect(r.pattern.notes.filter((n) => n.pad === 0).map((n) => n.tick)).toEqual([0, 96, 192, 288]);
  });
  it('bass stays in key', () => {
    const r = generatePattern({ genre: 'techno', part: 'bass', bars: 2, barTicks: 384, density: 0.6, variation: 0.8, humanize: 0, fill: false, scale: 2, root: 0, seed: 5 }, pads, roles, 0);
    const minor = [0, 2, 3, 5, 7, 8, 10];
    for (const n of r.pattern.notes) expect(minor).toContain((((n.note - 60) % 12) + 12) % 12);
  });
  it('every groove and playing style makes valid notes', () => {
    const base = { part: 'drums' as const, bars: 2, barTicks: 384, density: 0.7, variation: 0.6, humanize: 0.3, fill: true, scale: 3, root: 4, seed: 9, shuffle: 0.5, rolls: 0.8, sync: 0.6, octave: 1 };
    for (const g of GENRES) g.grooves.forEach((_, i) => {
      const r = generatePattern({ ...base, genre: g.id, groove: i }, pads, roles, 0);
      expect(r.pattern.notes.length).toBeGreaterThan(0);
      expect(r.pattern.notes.length).toBeLessThanOrEqual(255);
    });
    for (const b of ['root', 'offbeat', 'octave', 'walking', 'arp', 'sub', 'syncopated', 'acid'] as const)
      expect(generatePattern({ ...base, genre: 'techno', part: 'bass', bassStyle: b }, pads, roles, 0).pattern.notes.length).toBeGreaterThan(0);
    for (const l of ['motif', 'riff', 'calls', 'arp', 'sparse', 'stabs', 'rising'] as const)
      expect(generatePattern({ ...base, genre: 'lofi', part: 'melody', leadStyle: l }, pads, roles, 0).pattern.notes.length).toBeGreaterThan(0);
    for (const c of ['held', 'stabs', 'skank', 'pulse', 'push'] as const)
      expect(generatePattern({ ...base, genre: 'disco', part: 'chords', chordStyle: c }, pads, roles, 0).pattern.notes.length).toBeGreaterThan(0);
  });
  it('every arp preset plays in key', () => {
    for (const preset of ['up', 'down', 'updown', 'random', 'broken', 'pump', 'trance', 'pluck', 'pinky', 'cascade'] as const) {
      const r = generatePattern({ genre: 'techno', part: 'arp', arp: { preset }, bars: 2, barTicks: 384, density: 0.6, variation: 0.4, humanize: 0, fill: false, scale: 2, root: 0, seed: 4 }, pads, roles, 0);
      expect(r.pattern.notes.length, preset).toBeGreaterThan(8);
      for (const n of r.pattern.notes) expect([0, 2, 3, 5, 7, 8, 10]).toContain((((n.note - 60) % 12) + 12) % 12);
    }
  });
  it('mutate keeps most notes', () => {
    const a = generatePattern({ genre: 'house', groove: 0, part: 'drums', bars: 1, barTicks: 384, density: 0.5, variation: 0, humanize: 0, fill: false, scale: 2, root: 0, seed: 1 }, pads, roles, 0).pattern.notes;
    const b = generatePattern({ genre: 'house', groove: 1, part: 'drums', bars: 1, barTicks: 384, density: 0.5, variation: 0, humanize: 0, fill: false, scale: 2, root: 0, seed: 2 }, pads, roles, 0).pattern.notes;
    const m = mutate(a, b, 0.3, 3);
    const same = m.filter((n) => a.some((x) => x.tick === n.tick && x.pad === n.pad)).length;
    expect(same).toBeGreaterThan(a.length * 0.6);
  });
});
