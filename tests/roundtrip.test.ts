import { describe, expect, it } from 'vitest';
import { buildProjectTar, compareArchives, GROUP_IDS, newProject, parseProjectTar } from '../src/format/project';
import { parseTar } from '../src/format/tar';
import { MockKo2 } from '../src/device/mockDevice';
import { Ko2Device } from '../src/device/ko2';

// Small deterministic RNG so failures are reproducible.
function rng(seed: number) {
  return () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 2 ** 32);
}

function randomProject(seed: number) {
  const r = rng(seed);
  const int = (lo: number, hi: number) => lo + Math.floor(r() * (hi - lo + 1));
  const p = newProject(`rt${seed}`);
  for (const g of GROUP_IDS) {
    p.groups[g].pads.forEach((pad) => {
      pad.slot = r() < 0.7 ? int(1, 999) : 0;
      pad.volume = int(0, 200); pad.pitch = int(-12, 12); pad.pan = int(-16, 16);
      pad.attack = int(0, 255); pad.release = int(0, 255); pad.playMode = int(0, 2) as 0 | 1 | 2;
    });
    const pats = int(1, 4);
    for (let n = 1; n <= pats; n++) {
      const bars = int(1, 4);
      const notes = Array.from({ length: int(0, 40) }, () => ({
        tick: int(0, bars * 384 - 1), pad: int(0, 11), note: int(36, 84), velocity: int(1, 127), duration: int(1, 384), flag: 0,
      }));
      p.groups[g].patterns[n] = { bars, notes, auto: [], extra: [] };
    }
  }
  p.scenes = Array.from({ length: int(1, 6) }, () => ({ patterns: [int(1, 4), int(1, 4), int(1, 4), int(1, 4)] as [number, number, number, number], num: 4, den: 4 }));
  p.song = p.scenes.map((_, i) => i + 1);
  return p;
}

describe('save/load round trip', () => {
  for (const seed of [1, 2, 3, 7, 42, 99, 1234, 31337]) {
    it(`build → parse → build is stable (seed ${seed})`, () => {
      const p = randomProject(seed);
      const a = buildProjectTar(p).tar;
      const q = parseProjectTar(a, p.name, { kind: 'device', project: 9 });
      const b = buildProjectTar(q).tar;
      expect(compareArchives(a, b)).toEqual([]);
      expect(Array.from(b)).toEqual(Array.from(a));
      for (const g of GROUP_IDS) {
        expect(q.groups[g].pads.map((x) => x.slot)).toEqual(p.groups[g].pads.map((x) => x.slot));
        for (const n of Object.keys(p.groups[g].patterns).map(Number)) {
          const sortN = (ns: { tick: number; pad: number }[]) => [...ns].sort((x, y) => x.tick - y.tick || x.pad - y.pad).map((x) => `${x.tick}:${x.pad}`);
          expect(sortN(q.groups[g].patterns[n].notes)).toEqual(sortN(p.groups[g].patterns[n].notes));
        }
      }
      expect(q.scenes.map((s) => s.patterns)).toEqual(p.scenes.map((s) => s.patterns));
    });
  }

  it('saves to a simulated KO II slot 9 and reads back the same bytes', async () => {
    const mock = new MockKo2();
    mock.latencyMs = 0;
    const dev = new Ko2Device(mock);
    await dev.greet();
    const p = randomProject(5);
    const before = await dev.readProject(9);
    p.base = parseProjectTar(before, '', { kind: 'device', project: 9 }).base;
    const { tar } = buildProjectTar(p);
    await dev.writeProject(9, tar);
    const back = await dev.readProject(9);
    expect(compareArchives(tar, back)).toEqual([]);
    await dev.reloadProject(9);
    expect(await dev.activeProject()).toBe(9);
    dev.dispose();
  });

  it('reads archives whose member names start with ./', () => {
    const p = randomProject(3);
    const t = buildProjectTar(p).tar;
    const names = parseTar(t).map((m) => m.name);
    // rewrite every header name with a ./ prefix (checksum is not checked by the parser)
    const u = new Uint8Array(t);
    let o = 0;
    for (const n of names) {
      const enc = new TextEncoder().encode(`./${n}`);
      u.fill(0, o, o + 100); u.set(enc, o);
      const size = parseInt(new TextDecoder().decode(u.subarray(o + 124, o + 136)).replace(/\0.*$/, '').trim() || '0', 8);
      o += 512 + Math.ceil(size / 512) * 512;
    }
    expect(compareArchives(t, u)).toEqual([]);
  });
});
