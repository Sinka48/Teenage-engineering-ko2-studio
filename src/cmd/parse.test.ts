import { describe, expect, it } from 'vitest';
import { parseCommand } from './parse';

const one = (t: string) => parseCommand(t).calls;
describe('offline commands', () => {
  it('understands the examples', () => {
    const cases: [string, string, Record<string, unknown>][] = [
      ['generate hip hop', 'generate_pattern', { genre: 'boombap' }],
      ['hip hop drums on group a', 'generate_pattern', { genre: 'boombap', part: 'drums', group: 'a' }],
      ['change velocity on random for hat on pad 2', 'edit_notes', { op: 'random_velocity' }],
      ['random velocity for hats', 'edit_notes', { op: 'random_velocity', pads: ['hat'] }],
      ['add some reverb', 'set_fx', { type: 'reverb' }],
      ['tempo 128', 'set_tempo', { bpm: 128 }],
      ['make a dark techno scene', 'generate_scene', { genre: 'techno', progression: 1 }],
      ['pitch the snare down 2', 'set_pad', { pitch: -2 }],
      ['delete the claps on b', 'edit_notes', { op: 'delete', group: 'b' }],
      ['filter sweep up on group c', 'fader_sweep', { param: 'LPF', group: 'c' }],
      ['make it 4 bars', 'pattern', { op: 'set_bars', value: 4 }],
      ['acid bass in f minor', 'generate_pattern', { part: 'bass', root: 5, scale: 'minor', bass_style: 'acid' }],
      ['nudge snares late', 'edit_notes', { op: 'shift' }],
      ['humanize', 'edit_notes', { op: 'humanize' }],
      ['trance arp on group c', 'generate_pattern', { part: 'arp', arp_preset: 'trance', group: 'c' }],
      ['octave pump arp 1/16', 'generate_pattern', { part: 'arp', arp_preset: 'pump', arp_rate: '1/16' }],
      ['song 1 2 2 3', 'scenes', { op: 'set_song', order: [1, 2, 2, 3] }],
    ];
    for (const [t, name, args] of cases) {
      const c = one(t);
      expect(c.length, t).toBeGreaterThan(0);
      expect(c[0].name, t).toBe(name);
      expect(c[0].args, t).toMatchObject(args);
    }
  });
  it('splits several commands', () => {
    const r = parseCommand('trap drums on a, then random velocity on hats and then 140 bpm');
    expect(r.calls.map((c) => c.name)).toEqual(['generate_pattern', 'edit_notes', 'set_tempo']);
    expect(r.calls[1].args.group).toBe('a');
    expect(r.calls[0].args.genre).toBe('trap');
  });
  it('reports what it did not get', () => {
    expect(parseCommand('blorp the zorp').missed).toEqual(['blorp the zorp']);
  });
});

describe('one pad', () => {
  it('generates for a named sound or pad', () => {
    expect(parseCommand('generate reggaeton for pling chord').calls[0].args).toMatchObject({ genre: 'dembow', pad: 'pling chord' });
    expect(parseCommand('trance arp on pad 7').calls[0].args).toMatchObject({ part: 'arp', pad: '7' });
    expect(parseCommand('house chords for the selected pad').calls[0].args).toMatchObject({ part: 'chords', pad: 'selected' });
    expect(parseCommand('hip hop drums on group a').calls[0].args.pad).toBeUndefined();
  });
});

describe('keys are not groups', () => {
  it('in d minor stays a key', () => {
    expect(parseCommand('trance arp for sky lead in d minor').calls[0].args.group).toBeUndefined();
    expect(parseCommand('acid bass in c').calls[0].args.group).toBe('c');
  });
});

describe('swap sounds', () => {
  const sw = (x: string) => parseCommand(x).calls[0];
  it('understands sound swaps', () => {
    expect(sw('use different sound for piano')).toMatchObject({ name: 'swap_sample', args: { pads: ['piano'], query: 'similar' } });
    expect(sw('another kick')).toMatchObject({ name: 'swap_sample', args: { query: 'similar' } });
    expect(sw('change the piano sound')).toMatchObject({ name: 'swap_sample', args: { pads: ['piano'] } });
    expect(sw('change sample pack')).toMatchObject({ name: 'swap_sample', args: { pads: 'all', query: 'similar' } });
    expect(sw('change sample pack to 808 on group b')).toMatchObject({ name: 'swap_sample', args: { pads: 'all', query: '808', group: 'b' } });
    expect(sw('new kit on group a')).toMatchObject({ name: 'swap_sample', args: { pads: 'all', group: 'a' } });
    expect(sw('swap the snare with 909 snare')).toMatchObject({ name: 'swap_sample', args: { query: '909 snare' } });
    expect(sw('different sound for this pad')).toMatchObject({ name: 'swap_sample', args: { pads: ['this pad'] } });
  });
  it('leaves other commands alone', () => {
    expect(sw('random velocity on the hats').name).toBe('edit_notes');
    expect(sw('trap drums on group a').name).toBe('generate_pattern');
  });
});

describe('load sounds', () => {
  it('parses kit loading', () => {
    expect(parseCommand('load a trap kit on group a').calls[0]).toMatchObject({ name: 'load_sounds', args: { group: 'a', parts: ['drums'], genre: 'trap' } });
    expect(parseCommand('fill the empty pads').calls[0].name).toBe('load_sounds');
    expect(parseCommand('load a bass sound on group b').calls[0]).toMatchObject({ name: 'load_sounds', args: { parts: ['bass'] } });
  });
});

describe('several pads', () => {
  it('chords on pads 7 and 8', () => {
    expect(parseCommand('house chords on pads 7 and 8').calls[0].args).toMatchObject({ part: 'chords', pad: ['7', '8'] });
  });
});

describe('typos', () => {
  it('reads typos of command words', () => {
    const r = parseCommand('add drumm samples in group a');
    expect(r.calls[0]).toMatchObject({ name: 'load_sounds', args: { group: 'a', parts: ['drums'] } });
    expect(r.readAs).toBe('add drum samples in group a');
    expect(parseCommand('randon veloctiy on the hats').calls[0].name).toBe('edit_notes');
    expect(parseCommand('tarp drums on group b').calls[0].args).toMatchObject({ genre: 'trap', part: 'drums' });
  });
  it('leaves plain words and sound names alone', () => {
    expect(parseCommand('make the kick louder').readAs).toBeUndefined();
    expect(parseCommand('house chords for pling chord', ['pling chord']).calls[0].args.pad).toBe('pling chord');
  });
});

describe('mute / solo', () => {
  it('parses', () => {
    expect(parseCommand('mute the hats').calls[0]).toMatchObject({ name: 'listen', args: { op: 'mute', pads: ['hat'] } });
    expect(parseCommand('solo kick and snare').calls[0]).toMatchObject({ name: 'listen', args: { op: 'solo' } });
    expect(parseCommand('unmute all').calls[0]).toMatchObject({ name: 'listen', args: { op: 'clear' } });
  });
});
