// What knob X and knob Y do in each faceplate mode, and what the display
// shows — following the KO II's own modes and sound-edit pages.
import { FX_KNOBS, FX_TYPES, GROUP_IDS } from '../format/project';
import { actions, flash, SOUND_PAGES, TIMINGS, useStore } from '../store';

export interface KnobDef { label: string; value: number; min: number; max: number; step?: number; disabled?: boolean; fmt: (v: number) => string; set: (v: number, final: boolean) => void }

const pct = (v: number) => `${Math.round(v)}`;
const sign = (v: number) => (v > 0 ? `+${v}` : `${v}`);
export const PLAY_MODES = ['ONE', 'KEY', 'LEG'];
export const TIME_MODES = ['OFF', 'BPM', 'BAR', 'REV'];
export const DENS = [1, 2, 4, 8, 16];
export const FX_SHORT = ['OFF', 'DLY', 'REV', 'DIST', 'CHO', 'FILT', 'COMP'];
const NOTES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
export const noteName = (n: number) => `${NOTES[((n % 12) + 12) % 12]}${Math.floor(n / 12) - 1}`;

/** Knob X / Y for the current mode. Turning a knob shows its value on the display. */
export function knobs(): { x: KnobDef; y: KnobDef } {
  const s = useStore.getState();
  const { project, group, pad, mode, soundPage } = s;
  const sel = project.groups[group].pads[pad];
  const setPad = (patch: Parameters<typeof actions.setPad>[2], f: boolean) => actions.setPad(group, pad, patch, !f);
  const shown = (label: string, fmt: (v: number) => string, set: (v: number, f: boolean) => void) => (v: number, f: boolean) => { set(v, f); flash(`${label} ${fmt(v)}`); };
  const def = (label: string, value: number, min: number, max: number, fmt: (v: number) => string, set: (v: number, f: boolean) => void, extra: Partial<KnobDef> = {}): KnobDef =>
    ({ label, value, min, max, fmt, set: shown(label, fmt, set), ...extra });
  const none: KnobDef = { label: '', value: 0, min: 0, max: 1, disabled: true, fmt: () => '', set: () => {} };
  const frames = (sel.slot && s.library[sel.slot]?.frames) || 0;

  if (mode === 'edit') {
    switch (SOUND_PAGES[soundPage]) {
      case 'SND': return {
        x: def('MODE', sel.playMode, 0, 2, (v) => PLAY_MODES[v], (v, f) => setPad({ playMode: v as 0 | 1 | 2 }, f)),
        y: def('PAN', sel.pan, -16, 16, (v) => (v === 0 ? 'C' : v < 0 ? `L${-v}` : `R${v}`), (v, f) => setPad({ pan: v }, f)),
      };
      case 'TRIM': {
        const len = sel.trimLength || Math.max(0, frames - sel.trimStart);
        return {
          x: def('STRT', sel.trimStart, 0, Math.max(1, frames - 1), (v) => (v / 46875).toFixed(2), (v, f) => setPad({ trimStart: v, trimLength: Math.min(len, Math.max(1, frames - v)) }, f), { step: 1, disabled: !frames }),
          y: def('LEN', len, 1, Math.max(1, frames - sel.trimStart), (v) => (v / 46875).toFixed(2), (v, f) => setPad({ trimLength: v }, f), { disabled: !frames }),
        };
      }
      case 'ENV': return {
        x: def('ATK', sel.attack, 0, 255, pct, (v, f) => setPad({ attack: v }, f)),
        y: def('REL', sel.release, 0, 255, (v) => (v === 255 ? 'FULL' : pct(v)), (v, f) => setPad({ release: v }, f)),
      };
      case 'TIME': return {
        x: def('TIME', Math.min(3, sel.timeMode), 0, 3, (v) => TIME_MODES[v], (v, f) => setPad({ timeMode: v }, f)),
        y: sel.timeMode === 1
          ? def('BPM', Math.round(sel.sampleBpm || project.bpm), 40, 399, pct, (v, f) => setPad({ sampleBpm: v }, f))
          : none,
      };
      case 'MIDI': return {
        x: def('CH', Math.max(1, sel.midiChannel), 1, 16, pct, (v, f) => setPad({ midiChannel: v }, f)),
        y: def('ROOT', sel.rootNote, 0, 127, noteName, (v, f) => setPad({ rootNote: v }, f)),
      };
      default: return {
        x: def('MUTE', sel.choke ? 1 : 0, 0, 1, (v) => (v ? 'ON' : 'OFF'), (v, f) => setPad({ choke: v === 1 }, f)),
        y: none,
      };
    }
  }
  if (mode === 'timing') {
    const i = Math.max(0, TIMINGS.findIndex((t) => t.t === s.stepTicks));
    return {
      x: def('STEP', i, 0, TIMINGS.length - 1, (v) => TIMINGS[v].label, (v) => useStore.setState({ stepTicks: TIMINGS[v].t })),
      y: { ...none, label: 'swing is a global KO II setting' },
    };
  }
  if (mode === 'tempo') return {
    x: def('BPM', Math.round(project.bpm), 40, 399, pct, (v, f) => s.edit((p) => { p.bpm = v; }, { noUndo: !f })),
    y: def('MET', Math.round(s.metronome * 100), 0, 100, pct, (v) => useStore.setState({ metronome: v / 100 })),
  };
  if (mode === 'timesig') {
    const si = Math.min(s.scene, project.scenes.length - 1);
    const sc = project.scenes[si];
    return {
      x: def('SIG', sc.num, 1, 16, (v) => `${v}-${sc.den}`, (v, f) => f && actions.setTimeSig(si, v, sc.den)),
      y: def('SIG', Math.max(0, DENS.indexOf(sc.den)), 0, DENS.length - 1, (v) => `${sc.num}-${DENS[v]}`, (v, f) => f && actions.setTimeSig(si, sc.num, DENS[v])),
    };
  }
  if (mode === 'fx' || mode === 'output') {
    const fx = project.fx;
    if (!fx) return { x: none, y: none };
    if (mode === 'output') {
      if (s.outPage === 1 && fx.sc) {
        const sc = fx.sc;
        return {
          x: def('LEN', Math.round(sc.length * 100), 0, 100, pct, (v, f) => actions.setFx({ sc: { ...sc, length: v / 100 } }, !f)),
          y: def('SHPE', Math.round(sc.shape * 100), 0, 100, pct, (v, f) => actions.setFx({ sc: { ...sc, shape: v / 100 } }, !f)),
        };
      }
      return {
        x: def('DRIV', Math.round(fx.outDrive * 100), 0, 100, pct, (v, f) => actions.setFx({ outDrive: v / 100 }, !f)),
        y: def('SPD', Math.round(fx.outSpeed * 100), 0, 100, pct, (v, f) => actions.setFx({ outSpeed: v / 100 }, !f)),
      };
    }
    if (!fx.type) return { x: none, y: none };
    const i = fx.type - 1;
    const [xl, yl] = FX_KNOBS[fx.type];
    return {
      x: def(xl.slice(0, 4).toUpperCase(), Math.round(fx.x[i] * 100), 0, 100, pct, (v, f) => { const x = [...fx.x]; x[i] = v / 100; actions.setFx({ x }, !f); }),
      y: def(yl.slice(0, 4).toUpperCase(), Math.round(fx.y[i] * 100), 0, 100, pct, (v, f) => { const y = [...fx.y]; y[i] = v / 100; actions.setFx({ y }, !f); }),
    };
  }
  // MAIN / SOUND: the selected pad's pitch and level
  return {
    x: def('PTC', sel.pitch, -12, 12, sign, (v, f) => setPad({ pitch: v }, f)),
    y: def('LVL', sel.volume, 0, 200, pct, (v, f) => setPad({ volume: v }, f)),
  };
}

/** The 4-character main readout and the small side readout for a mode. */
export function displayText(): { main: string; side: string } {
  const s = useStore.getState();
  const { project, group, pad, mode, soundPage } = s;
  const sel = project.groups[group].pads[pad];
  const G = group.toUpperCase();
  if (s.erase) return { main: 'ERAS', side: '' };
  if (s.faderHeld) return { main: 'FDR', side: ['LVL', 'PTC', 'TIM', 'LPF', 'HPF', 'FX', 'ATK', 'REL', 'PAN', 'TUNE', 'VEL', 'MOD'][project.faders.assign[group]] };
  switch (mode) {
    case 'tempo': return { main: project.bpm.toFixed(1), side: 'BPM' };
    case 'timing': return { main: TIMINGS.find((t) => t.t === s.stepTicks)?.label ?? '1/16', side: 'STEP' };
    case 'timesig': { const sc = project.scenes[Math.min(s.scene, project.scenes.length - 1)]; return { main: `${sc.num}-${sc.den}`, side: 'SIG' }; }
    case 'sound': return { main: sel.slot ? String(sel.slot).padStart(3, '0') : '---', side: `${G}${pad + 1}` };
    case 'edit': return { main: SOUND_PAGES[soundPage], side: `${G}${pad + 1}` };
    case 'fx': return { main: project.fx ? FX_SHORT[project.fx.type] : 'NOFX', side: 'FX' };
    case 'output': return { main: s.outPage ? 'SIDE' : 'OUT', side: s.outPage ? GROUP_IDS.filter((_g, i) => (project.fx?.sc?.route[i] ?? 0) & 0x8000).join('').toUpperCase() || '--' : 'COMP' };
    default: return { main: `${G}${String(s.currentPattern().number).padStart(2, '0')}`, side: '' };
  }
}

export const fxName = (t: number) => FX_TYPES[t];
