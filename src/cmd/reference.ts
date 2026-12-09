// The reference track dropped into ask: what was read from it, kept for this browser session
// (and in localStorage, so it survives a reload). Only the numbers are kept, never the audio.
import { create } from 'zustand';
import type { Groove } from '../gen/generate';
import type { Reference } from '../audio/analyze';

const KEY = 'ko2-reference';
const load = (): Reference | null => { try { return JSON.parse(localStorage.getItem(KEY) ?? 'null'); } catch { return null; } };

export const useReference = create<{ ref: Reference | null }>(() => ({ ref: load() }));

export function setReference(r: Reference | null) {
  useReference.setState({ ref: r });
  try { if (r) localStorage.setItem(KEY, JSON.stringify(r)); else localStorage.removeItem(KEY); } catch { /* */ }
}

export const getReference = () => useReference.getState().ref;

/** The reference's drum groove as a generator groove (one bar of 16ths, digits = strength). */
export function refGroove(r: Reference): Groove {
  const row = (a: number[], min: number) => a.map((v) => (v >= 0.8 ? 'x' : v >= min ? String(Math.max(3, Math.min(9, Math.round(v * 10)))) : '-')).join('');
  const k = row(r.kick, 0.45);
  return { name: `like ${r.name}`, k: k.includes('x') ? k : 'x---x---x---x---', s: row(r.snare, 0.5), h: row(r.hat, 0.5) };
}

/** Scale index used by the generator (1 major, 2 minor). */
export const refScale = (r: Reference) => (r.minor ? 2 : 1);
