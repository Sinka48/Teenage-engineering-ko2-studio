import { describe, expect, it } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import { pack7, unpack7 } from '../src/device/sysex';
import { putPayloadBytes } from '../src/device/fileapi';
import { buildTar, parseTar } from '../src/format/tar';
import {
  buildProjectTar, decodeFx, encodeFx, compareArchives, decodePattern, encodePattern, encodeScenes, decodeScenes, newProject, parseProjectTar,
} from '../src/format/project';
import { MockKo2 } from '../src/device/mockDevice';
import { Ko2Device } from '../src/device/ko2';
import { DeviceDebugError } from '../src/device/sysex';

describe('packed7', () => {
  it('matches the documented worked example', () => {
    expect(Array.from(pack7(Uint8Array.from([0x07, 0xd0, 0x00, 0x2c])))).toEqual([0x02, 0x07, 0x50, 0x00, 0x2c]);
  });
  it('round-trips random data', () => {
    const d = Uint8Array.from({ length: 1000 }, (_, i) => (i * 37 + 11) & 0xff);
    expect(Array.from(unpack7(pack7(d)))).toEqual(Array.from(d));
  });
  it('computes 433 bytes per put page for a 512 chunk', () => expect(putPayloadBytes(512)).toBe(433));
});

describe('tar dialect', () => {
  it('round-trips members', () => {
    const t = buildTar([{ name: 'pads', type: 'dir', data: new Uint8Array() }, { name: 'pads/a/p01', type: 'file', data: Uint8Array.from([0, 1, 2]) }]);
    const m = parseTar(t);
    expect(m.map((x) => x.name)).toEqual(['pads', 'pads/a/p01']);
    expect(Array.from(m[1].data)).toEqual([0, 1, 2]);
    expect(t.length % 512).toBe(0);
  });
  const factory = '/tmp/claude-0/-home-user/697dcf84-ab32-51e9-9dff-81b8e086e396/scratchpad/pak/projects/P01.tar';
  it.runIf(existsSync(factory))('parses a real factory project and rebuilds identical pad bytes', () => {
    const bytes = new Uint8Array(readFileSync(factory));
    const p = parseProjectTar(bytes, 'p01', { kind: 'pak', project: 1 });
    expect(p.groups.a.pads[0].slot).toBe(343);
    const rebuilt = buildProjectTar(p).tar;
    const diffs = compareArchives(bytes, rebuilt);
    expect(diffs).toEqual([]);
  });
});

describe('patterns + scenes', () => {
  it('encodes header byte 0 as zero and round-trips notes', () => {
    const pat = { bars: 2, notes: [{ tick: 24, pad: 3, note: 60, velocity: 100, duration: 24, flag: 0 }, { tick: 0, pad: 0, note: 62, velocity: 90, duration: 12, flag: 0 }], auto: [], extra: [[6, 0, 1, 0, 0, 0xff, 0x7f, 0]] };
    const b = encodePattern(pat);
    expect(b[0]).toBe(0);
    expect(b[1]).toBe(2);
    expect(b[2]).toBe(3);
    const back = decodePattern(b);
    expect(back.notes.map((n) => n.tick)).toEqual([0, 24]);
    expect(back.extra.length).toBe(0);
    expect(back.auto).toEqual([{ tick: 6, param: 0, value: 32767, kind: 1, tail: 0 }]);
  });
  it('clamps fader points to 0..32767', () => {
    const b = encodePattern({ bars: 1, notes: [], extra: [], auto: [{ tick: 12, param: 3, value: 65535, kind: 1, tail: 0 }] });
    expect(Array.from(b.subarray(4))).toEqual([12, 0, 1, 3, 0, 0xff, 0x7f, 0]);
  });
  it('patches fx_settings in place and round-trips', () => {
    const base = new Uint8Array(160).fill(0);
    const fx = decodeFx(base);
    fx.type = 2; fx.x[1] = 0.25; fx.y[1] = 0.75; fx.outDrive = 0.4; fx.sc!.route = [0x8000, 0b101, 0, 0];
    const out = encodeFx(fx, base);
    const back = decodeFx(out);
    expect(back.type).toBe(2);
    expect(back.x[1]).toBeCloseTo(0.25);
    expect(back.y[1]).toBeCloseTo(0.75);
    expect(back.outDrive).toBeCloseTo(0.4);
    expect(back.sc!.route).toEqual([0x8000, 5, 0, 0]);
    expect(out.length).toBe(160);
  });
  it('never writes zero pattern refs and keeps unused chunks at 4/4', () => {
    const s = encodeScenes([{ patterns: [1, 2, 0 as any, 1], num: 3, den: 4 }], [1, 1]);
    expect(s.length).toBe(712);
    expect(Array.from(s.subarray(7, 13))).toEqual([1, 2, 1, 1, 3, 4]);
    expect(Array.from(s.subarray(13, 19))).toEqual([0, 0, 0, 0, 4, 4]);
    const d = decodeScenes(s);
    expect(d.scenes.length).toBe(1);
    expect(d.song).toEqual([1, 1]);
  });
  it('materializes every pattern a scene references', () => {
    const p = newProject();
    p.scenes.push({ patterns: [2, 3, 1, 1], num: 4, den: 4 });
    const names = parseTar(buildProjectTar(p).tar).map((m) => m.name);
    expect(names).toContain('patterns/a02');
    expect(names).toContain('patterns/b03');
    expect(names).toContain('scenes');
    expect(names).not.toContain('settings');
  });
});

describe('device client against the mock KO II', () => {
  it('greets, lists, uploads + reads sounds, writes + reads a project', async () => {
    const mock = new MockKo2();
    mock.addSound(1, 'kick', Int16Array.from({ length: 2000 }, (_, i) => (i * 13) % 3000));
    const dev = new Ko2Device(mock);
    const info = await dev.greet();
    expect(info.os).toBe('2.5.1');
    const sounds = await dev.listSounds();
    expect(sounds.map((s) => [s.slot, s.name, s.frames])).toEqual([[1, 'kick', 2000]]);
    const pcm = new Uint8Array(5000).map((_, i) => i & 0xff);
    await dev.writeSound(7, pcm, 'My Snare.wav', 1);
    expect((await dev.listSounds()).find((s) => s.slot === 7)?.name).toBe('my snare');
    expect(Array.from(await dev.readSound(7))).toEqual(Array.from(pcm));

    const p = newProject('t');
    p.groups.a.pads[0].slot = 1;
    p.groups.a.patterns[1].notes.push({ tick: 0, pad: 0, note: 60, velocity: 100, duration: 24, flag: 0 });
    const { tar } = buildProjectTar(p);
    await dev.writeProject(9, tar);
    const back = await dev.readProject(9);
    expect(compareArchives(tar, back)).toEqual([]);
    await dev.reloadProject(9);
    expect(await dev.activeProject()).toBe(9);
  });

  it('halts all traffic when the device emits a debug frame', async () => {
    const mock = new MockKo2();
    const dev = new Ko2Device(mock);
    await dev.greet();
    mock.failNextPut = true;
    await expect(dev.writeProject(9, buildProjectTar(newProject()).tar)).rejects.toBeInstanceOf(DeviceDebugError);
    await expect(dev.listSounds()).rejects.toBeInstanceOf(DeviceDebugError);
  });
});

describe('settings + fx_settings', () => {
  const settings = new Uint8Array(222);
  const sdv = new DataView(settings.buffer);
  sdv.setFloat32(4, 98, true);
  for (let i = 0; i < 48; i++) sdv.setFloat32(24 + i * 4, -1, true);
  sdv.setFloat32(24 + 5 * 4, 0.6, true);
  settings.set([5, 3, 0, 0, 0, 1], 216);
  const fx = new Uint8Array(160);
  const fdv = new DataView(fx.buffer);
  fx[4] = 1;
  for (let i = 0; i < 6; i++) { fdv.setFloat32(12 + i * 4, 0.5, true); fdv.setFloat32(76 + i * 4, 0.5, true); }
  fdv.setFloat32(140, 0.5, true);
  const tar = buildTar([
    { name: 'pads', type: 'dir', data: new Uint8Array() },
    { name: 'settings', type: 'file', data: settings },
    { name: 'fx_settings', type: 'file', data: fx },
  ]);
  it('decodes faders and fx, and writes untouched bytes back unchanged', () => {
    const p = parseProjectTar(tar, 't', { kind: 'device' });
    expect(p.bpm).toBe(98);
    expect(p.faders.assign).toEqual({ a: 5, b: 3, c: 0, d: 0 });
    expect(p.faders.base.a[5]).toBeCloseTo(0.6);
    expect(p.faders.base.b[0]).toBe(-1);
    expect(p.fx?.type).toBe(1);
    const out = parseTar(buildProjectTar(p).tar);
    expect(Array.from(out.find((m) => m.name === 'settings')!.data)).toEqual(Array.from(settings));
    expect(Array.from(out.find((m) => m.name === 'fx_settings')!.data)).toEqual(Array.from(fx));
  });
  it('patches fader assignment and positions in place', () => {
    const p = parseProjectTar(tar, 't', { kind: 'device' });
    p.faders.assign.c = 3;
    p.faders.base.c[3] = 0.25;
    const s2 = parseTar(buildProjectTar(p).tar).find((m) => m.name === 'settings')!.data;
    expect(s2.length).toBe(222);
    expect(s2[218]).toBe(3);
    expect(new DataView(s2.buffer, s2.byteOffset).getFloat32(24 + 2 * 48 + 3 * 4, true)).toBeCloseTo(0.25);
    expect(Array.from(s2.subarray(220))).toEqual([0, 1]);
  });
  it('never invents a settings member for a new project', () => {
    const p = newProject('x');
    p.faders.assign.a = 3;
    const r = buildProjectTar(p);
    expect(parseTar(r.tar).some((m) => m.name === 'settings')).toBe(false);
    expect(r.warnings.join(' ')).toMatch(/Fader settings/);
  });
});

