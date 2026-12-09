import { beforeEach, describe, expect, it } from 'vitest';
import './testDom';
import { GROUP_IDS, newProject } from '../format/project';
import { useStore } from '../store';
import { generateIntoCurrent, generateSong, makeVariation, SONG_ORDER, SONG_PLAN } from './apply';
import { parseCommand } from '../cmd/parse';

const names: Record<number, string> = { 901: 'kick', 902: 'snare', 903: 'hat', 904: 'open hat', 905: 'clap', 911: 'sub bass', 921: 'chord stab', 931: 'lead synth' };
const opts = { genre: 'house', bars: 2, density: 0.5, variation: 0.4, humanize: 0.1, fill: true, scale: 2, root: 9, seed: 7 };

function setup() {
  const p = newProject('t');
  [901, 902, 903, 904, 905].forEach((slot, i) => { p.groups.a.pads[i].slot = slot; });
  p.groups.b.pads[0].slot = 911; p.groups.c.pads[0].slot = 921; p.groups.d.pads[0].slot = 931;
  const library = Object.fromEntries(Object.entries(names).map(([k, v]) => [k, { name: v }]));
  useStore.setState({ project: p, library: library as never, group: 'a', scene: 0, pad: 0, undo: [], redo: [] });
}

describe('song + variations', () => {
  beforeEach(setup);
  it('makes a whole song on a blank project in one undo step', () => {
    const r = generateSong(opts)!;
    const p = useStore.getState().project;
    expect(r.first).toBe(1);
    expect(p.scenes.length).toBe(SONG_PLAN.length);
    expect(p.song).toEqual([1, 2, 2, 3, 4, 4, 5]);
    expect(p.song.length).toBe(SONG_ORDER.length);
    expect(useStore.getState().undo.length).toBe(1);
    // each scene uses its own patterns, every pattern is valid
    for (const g of GROUP_IDS) {
      const nums = p.scenes.map((s) => s.patterns[GROUP_IDS.indexOf(g)]);
      expect(new Set(nums).size).toBe(nums.length);
      for (const n of nums) for (const x of p.groups[g].patterns[n].notes) { expect(x.tick).toBeGreaterThanOrEqual(0); expect(x.tick).toBeLessThan(2 * 384); }
    }
    // drop has drums and bass, intro has no bass
    expect(p.groups.a.patterns[p.scenes[3].patterns[0]].notes.length).toBeGreaterThan(0);
    expect(p.groups.b.patterns[p.scenes[3].patterns[1]].notes.length).toBeGreaterThan(0);
    expect(p.groups.b.patterns[p.scenes[0].patterns[1]].notes.length).toBe(0);
  });
  it('adds the song after existing work', () => {
    generateIntoCurrent(opts, 'auto');
    generateSong(opts);
    const p = useStore.getState().project;
    expect(p.scenes.length).toBe(1 + SONG_PLAN.length);
    expect(p.song).toEqual([1, 2, 3, 3, 4, 5, 5, 6]);
    expect(p.scenes[1].patterns[0]).not.toBe(p.scenes[0].patterns[0]);
  });
  it('makes a B-part and a fill on the next free pattern, with a scene after this one', () => {
    generateIntoCurrent(opts, 'auto');
    const src = useStore.getState().project.groups.a.patterns[1].notes;
    const b = makeVariation(opts, 'b');
    expect('error' in b).toBe(false);
    let p = useStore.getState().project;
    expect(p.scenes.length).toBe(2);
    expect(p.scenes[1].patterns[0]).toBe(2);
    expect(p.song).toEqual([1, 2]);
    expect(useStore.getState().scene).toBe(1);
    expect(p.groups.a.patterns[2].notes).not.toEqual(src);
    expect(p.groups.a.patterns[1].notes).toEqual(src);
    // fill from scene 2 (A02) → A03, placed after scene 2 in the song
    const f = makeVariation({ ...opts, seed: 9 }, 'fill');
    expect('error' in f).toBe(false);
    p = useStore.getState().project;
    expect(p.scenes[2].patterns[0]).toBe(3);
    expect(p.song).toEqual([1, 2, 3]);
    const a2 = p.groups.a.patterns[2].notes, a3 = p.groups.a.patterns[3].notes;
    const cut = 384 + 288;
    expect(a3.filter((x) => x.tick < cut)).toEqual(a2.filter((x) => x.tick < cut));
    expect(a3.some((x) => x.tick >= cut)).toBe(true);
  });
  it('refuses a variation of an empty pattern', () => {
    const r = makeVariation(opts, 'b');
    expect('error' in r).toBe(true);
    expect(useStore.getState().project.scenes.length).toBe(1);
  });
  it('reads song and variation asks offline', () => {
    expect(parseCommand('make a full song trap').calls[0].name).toBe('generate_song');
    expect(parseCommand('make a whole trap song').calls[0]).toMatchObject({ name: 'generate_song', args: { genre: 'trap' } });
    expect(parseCommand('make a b part').calls[0].name).toBe('make_variation');
    expect(parseCommand('add a drum fill variation').calls[0]).toMatchObject({ name: 'make_variation', args: { kind: 'fill' } });
    expect(parseCommand('fill the empty pads').calls[0].name).toBe('load_sounds');
  });
});
