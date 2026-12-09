// Button behaviour of the faceplate, following the KO II: pads, groups,
// mode buttons with their SHIFT functions, FADER, ERASE, − / +, RECORD, PLAY.
import { engine, ensureProjectAudio, loadSlotAudio } from '../controller';
import {
  barTicks, emptyPattern, eventCount, SCALES, FADER_PARAMS, FX_TYPES, GROUP_IDS, GroupId, PAD_LABELS, PAD_NOTE_OFFSET, TICKS_PER_STEP,
} from '../format/project';
import { actions, flash, Mode, SOUND_PAGES, TIMINGS, toggleDevice, useStore, toggleEdit } from '../store';

const S = () => useStore.getState();
const NOTE_NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];

export async function togglePlay() {
  const s = S();
  if (s.playing) {
    engine.stop();
    return;
  }
  engine.ensure();
  await ensureProjectAudio();
  engine.mutes = new Set(s.mutes);
  engine.play(s.playMode, s.scene, 0);
}

/** KEYS mode: pads play the selected sound chromatically ('.' = lowest note). */
export function keysNote(padIdx: number) {
  const { scale, keyRoot, keysOct } = S();
  const deg = PAD_NOTE_OFFSET[padIdx]; // '.' = 0 … '9' = 11
  if (scale === 0) return 54 + keyRoot + 12 * keysOct + deg;
  // a scale: the pads walk up its degrees from the root, an octave below the original pitch
  const st = SCALES[scale].steps;
  return Math.max(0, Math.min(127, 48 + keyRoot + 12 * keysOct + 12 * Math.floor(deg / st.length) + st[deg % st.length]));
}

/** Live notes being held, so a release can end them and set their recorded length. */
const heldNotes = new Map<number, { group: GroupId; soundPad: number; patNo: number; tick: number; startTick: number; note: number }>();

function nowTick() {
  const s = S();
  const { pattern } = s.currentPattern();
  const L = pattern.bars * barTicks(s.project.scenes[Math.min(s.scene, s.project.scenes.length - 1)]);
  return { L, raw: s.tick % L };
}

/** A pad press, behaving like the KO II. */
export function pressPad(padIdx: number, velocity = 110) {
  comboUsed();
  const s = S();
  const g = s.group;
  // FADER + pad: choose what this group's fader controls.
  if (s.faderHeld) {
    actions.setFaderAssign(g, padIdx);
    useStore.setState({ faderHeld: false });
    flash(`FDR ${FADER_PARAMS[padIdx]}`);
    return;
  }
  // Sidechain page: pads pick the source sounds of the current group.
  if (s.mode === 'output' && s.outPage === 1 && s.project.fx?.sc) {
    const gi = GROUP_IDS.indexOf(g);
    const route = [...s.project.fx.sc.route];
    route[gi] ^= 1 << padIdx;
    actions.setFx({ sc: { ...s.project.fx.sc, route } });
    flash(`${g.toUpperCase()}${padIdx + 1} ${route[gi] & (1 << padIdx) ? 'ON' : 'OFF'}`);
  }
  const { number: patNo } = s.currentPattern();
  if (s.erase) {
    // ERASE + pad: remove that pad's notes from the current pattern.
    s.edit((p) => {
      const pt = p.groups[g].patterns[patNo];
      if (pt) pt.notes = pt.notes.filter((n) => n.pad !== padIdx);
    });
    useStore.setState({ erase: false });
    return;
  }
  // hold KEYS + pad: move the scale's root to that pad's note
  if (held.has('keys') && s.keys) {
    useStore.setState({ keyRoot: PAD_NOTE_OFFSET[padIdx] });
    return flash(`KEY ${NOTE_NAMES[PAD_NOTE_OFFSET[padIdx]]}`);
  }
  const soundPad = s.keys ? s.pad : padIdx;
  const note = s.keys ? keysNote(padIdx) : 60;
  if (!s.keys) useStore.setState({ pad: padIdx });
  sound(padIdx, g, soundPad, note, velocity, patNo);
}

/** Sound a pad at a note and, when recording, write it into the pattern. */
function sound(id: number, g: GroupId, soundPad: number, note: number, velocity: number, patNo: number) {
  const s = S();
  const padDef = s.project.groups[g].pads[soundPad];
  const hold = padDef.playMode !== 0;
  let startTick = -1;
  let tick = -1;
  if (s.rec && s.playing) {
    const { L, raw } = nowTick();
    startTick = raw;
    tick = (Math.round(raw / TICKS_PER_STEP) * TICKS_PER_STEP) % L;
    s.edit((p) => {
      const pt = (p.groups[g].patterns[patNo] ??= emptyPattern(1));
      if (pt.notes.some((n) => n.pad === soundPad && n.tick === tick && n.note === note)) return;
      if (eventCount(pt) >= 255) return;
      pt.notes.push({ tick, pad: soundPad, note, velocity, duration: TICKS_PER_STEP, flag: 0 });
    });
  }
  const entry = { group: g, soundPad, patNo, tick, startTick, note };
  heldNotes.set(id, entry);
  if (!padDef.slot) { engine.trigger(g, soundPad, { velocity, note }); return; } // still drives the sidechain, like the device
  // The sample may still be loading, or (iPad) audio may only switch on when the
  // finger lifts. Play once both are ready; if the pad was already let go by
  // then, play a short note instead of one that would hang on forever.
  void Promise.all([loadSlotAudio(padDef.slot), audioReady()]).then(() => {
    const still = heldNotes.get(id) === entry;
    engine.trigger(g, soundPad, still ? { velocity, note, hold } : { velocity, note, durSec: hold ? 0.3 : undefined });
  });
}

/** Resolves when the audio context runs (at most ~1.5 s wait, then plays anyway). */
function audioReady(): Promise<void> {
  const ctx = engine.ensure();
  if (ctx.state === 'running') return Promise.resolve();
  void ctx.resume().catch(() => {});
  return new Promise((done) => {
    const on = () => { if (ctx.state === 'running') { ctx.removeEventListener('statechange', on); done(); } };
    ctx.addEventListener('statechange', on);
    setTimeout(() => { ctx.removeEventListener('statechange', on); done(); }, 1500);
  });
}

/**
 * On-screen piano / QWERTY: play the selected pad at any note, the way KEYS
 * mode plays it from the pads. Recording works the same as from the pads.
 */
export function pianoDown(note: number, velocity = 110) {
  const s = S();
  if (heldNotes.has(-1 - note)) return;
  sound(-1 - note, s.group, s.pad, Math.max(0, Math.min(127, note)), velocity, s.currentPattern().number);
  useStore.setState({ pianoHeld: [...s.pianoHeld.filter((n) => n !== note), note] });
}
export function pianoUp(note: number) {
  releasePad(-1 - note);
  useStore.setState((x) => ({ pianoHeld: x.pianoHeld.filter((n) => n !== note) }));
}

/** Pad released: end a held key/legato note and store how long it was held. */
export function releasePad(padIdx: number) {
  const h = heldNotes.get(padIdx);
  if (!h) return;
  heldNotes.delete(padIdx);
  engine.noteOff(h.group, h.soundPad);
  const s = S();
  if (h.tick < 0 || !s.playing) return;
  const pad = s.project.groups[h.group].pads[h.soundPad];
  if (pad.playMode === 0) return;
  const { L, raw } = nowTick();
  const bar = barTicks(s.project.scenes[Math.min(s.scene, s.project.scenes.length - 1)]);
  const len = Math.max(1, Math.min(bar, (raw - h.startTick + L) % L || 1));
  s.edit((p) => {
    const n = p.groups[h.group].patterns[h.patNo]?.notes.find((x) => x.pad === h.soundPad && x.tick === h.tick && x.note === h.note);
    if (n) n.duration = len;
  }, { noUndo: true });
}

/** Group button, with the KO II's SHIFT combos (A: next empty pattern, B: undo, C: copy, D: paste). */
export function pressGroup(g: GroupId) {
  comboUsed();
  const s = S();
  // FX + group: solo that group (press again to hear all)
  if (held.has('fx')) {
    used.add('fx');
    const others = GROUP_IDS.filter((x) => x !== g);
    const solo = s.mutes.length === 3 && !s.mutes.includes(g);
    useStore.setState({ mutes: solo ? [] : others });
    return flash(solo ? 'SOLO OFF' : `SOLO ${g.toUpperCase()}`);
  }
  // Sidechain page: SHIFT + group toggles it as a destination.
  if (s.mode === 'output' && s.outPage === 1 && s.shift && s.project.fx?.sc) {
    const gi = GROUP_IDS.indexOf(g);
    const route = [...s.project.fx.sc.route];
    route[gi] ^= 0x8000;
    actions.setFx({ sc: { ...s.project.fx.sc, route } });
    useStore.setState({ shift: false });
    flash(`${g.toUpperCase()} ${route[gi] & 0x8000 ? 'DEST' : 'OFF'}`);
    return;
  }
  if (!s.shift) {
    useStore.setState({ group: g });
    return;
  }
  useStore.setState({ shift: false });
  const { pattern } = s.currentPattern();
  if (g === 'a') {
    let n = 1;
    while (s.project.groups[s.group].patterns[n]?.notes.length && n < 99) n++;
    actions.setScenePattern(s.scene, s.group, n);
    s.notify(`${s.group.toUpperCase()}${String(n).padStart(2, '0')}: next empty pattern`);
  } else if (g === 'b') s.undoEdit();
  else if (g === 'c') {
    useStore.setState({ clip: JSON.parse(JSON.stringify(pattern)) });
    s.notify('pattern copied');
  } else if (g === 'd' && s.clip) {
    const clip = s.clip;
    const n = s.currentPattern().number;
    s.edit((p) => { p.groups[s.group].patterns[n] = JSON.parse(JSON.stringify(clip)); });
    s.notify('pattern pasted');
  }
}

const setMode = (mode: Mode) => useStore.setState({ mode, shift: false, faderHeld: false });

export const buttons = {
  /** SOUND · SHIFT+SOUND = sound edit (pages with − / +). */
  sound() {
    const s = S();
    if (s.shift) {
      // SHIFT + SOUND = EDIT: open sound edit (press again to close it)
      if (s.mode === 'edit' && s.editOpen) { toggleEdit(false); return setMode('main'); }
      toggleEdit(true);
      showWin('edit');
      return setMode('edit');
    }
    setMode(s.mode === 'sound' || s.mode === 'edit' ? 'main' : 'sound');
  },
  /** MAIN · SHIFT+MAIN = commit (new scene from the current one). */
  main() {
    const s = S();
    if (s.shift) {
      actions.addScene(s.scene);
      useStore.setState({ shift: false });
      s.notify('scene committed');
      return;
    }
    setMode('main');
  },
  /** TEMPO (knob X = BPM, knob Y = metronome). Pressing it again = MAIN+TEMPO: time signature. */
  tempo() {
    const s = S();
    if (held.has('main')) { used.add('main'); return setMode('timesig'); } // MAIN + TEMPO: time signature
    if (s.shift) { // SHIFT + TEMPO (loop): loop the scene, or play the song
      const playMode = s.playMode === 'scene' ? 'song' : 'scene';
      useStore.setState({ playMode, shift: held.has('shift') });
      return flash(playMode === 'scene' ? 'LOOP ON' : 'SONG');
    }
    if (s.mode === 'tempo') return setMode('timesig');
    setMode(s.mode === 'timesig' ? 'main' : 'tempo');
  },
  /** FX · SHIFT+FX = output (compressor; + = sidechain). */
  fx() {
    const s = S();
    if (!s.project.fx) s.notify('Master FX are stored in the KO II project. Load this project from the KO II (or a .ppak backup) to edit them.');
    if (s.shift) { useStore.setState({ outPage: 0 }); return setMode('output'); }
    setMode(s.mode === 'fx' || s.mode === 'output' ? 'main' : 'fx');
  },
  /** FADER: then a pad picks the parameter. ERASE then FADER: clear recorded fader moves (stopped only). */
  fader() {
    const s = S();
    if (s.erase) {
      if (s.playing) return s.notify('Stop playback first: the KO II only clears fader moves while stopped.');
      const { number } = s.currentPattern();
      s.edit((p) => {
        const pt = p.groups[s.group].patterns[number];
        if (pt) pt.auto = [];
        p.faders.base[s.group] = Array(12).fill(-1);
      });
      useStore.setState({ erase: false });
      return flash('FDR CLR');
    }
    useStore.setState({ faderHeld: !s.faderHeld });
  },
  /** TIMING: step resolution (knob X). SHIFT + TIMING (correct): quantize the pattern to it. */
  timing() {
    const s = S();
    if (s.shift) {
      const { number, pattern } = s.currentPattern();
      const st = s.stepTicks;
      const L = pattern.bars * barTicks(s.project.scenes[Math.min(s.scene, s.project.scenes.length - 1)]);
      s.edit((p) => {
        const pt = p.groups[s.group].patterns[number];
        if (!pt) return;
        const seen = new Set<string>();
        pt.notes = pt.notes.map((n) => ({ ...n, tick: (Math.round(n.tick / st) * st) % L })).filter((n) => {
          const k = `${n.pad}:${n.tick}:${n.note}`;
          if (seen.has(k)) return false;
          seen.add(k);
          return true;
        });
      });
      useStore.setState({ shift: held.has('shift') });
      return flash(`CORR ${TIMINGS.find((t) => t.t === st)?.label ?? ''}`);
    }
    setMode(s.mode === 'timing' ? 'main' : 'timing');
  },
  /** SAMPLE / SHIFT + SAMPLE (chop) / SHIFT + ERASE (system): parts that need the device itself. */
  sample() {
    const s = S();
    if (s.shift) { useStore.setState({ shift: held.has('shift') }); return s.notify('CHOP slices a sample you record on the KO II itself — sampling isn’t possible from the browser.'); }
    toggleEdit();
    if (S().editOpen) showWin('edit');
  },
  erase() {
    const s = S();
    if (s.shift) { useStore.setState({ shift: held.has('shift') }); return s.notify('SYSTEM settings (swing, MIDI, scale…) are global on the KO II — change them on the device.'); }
    useStore.setState({ erase: !s.erase });
  },
  /** − / +: scene, or sound-edit page, or effect, or output page. Group held: that group's pattern. */
  step(d: 1 | -1) {
    const s = S();
    // hold KEYS + − / +: octave
    if (held.has('keys') && s.keys) {
      used.add('keys');
      const o = Math.max(-2, Math.min(2, s.keysOct + d));
      useStore.setState({ keysOct: o });
      return flash(`OCT ${o > 0 ? '+' : ''}${o}`);
    }
    const g = GROUP_IDS.find((x) => held.has(`g${x}` as Btn));
    if (g) {
      used.add(`g${g}` as Btn);
      const gi = GROUP_IDS.indexOf(g);
      const sc = Math.min(s.scene, s.project.scenes.length - 1);
      const n = Math.max(1, Math.min(99, s.project.scenes[sc].patterns[gi] + d));
      actions.setScenePattern(sc, g, n);
      return flash(`${g.toUpperCase()}${String(n).padStart(2, '0')}`);
    }
    if (s.mode === 'timing') {
      const i = Math.max(0, Math.min(TIMINGS.length - 1, TIMINGS.findIndex((t) => t.t === s.stepTicks) + d));
      useStore.setState({ stepTicks: TIMINGS[i].t });
      return flash(TIMINGS[i].label);
    }
    if (s.mode === 'edit') return useStore.setState({ soundPage: (s.soundPage + d + SOUND_PAGES.length) % SOUND_PAGES.length });
    if (s.mode === 'fx' && s.project.fx) {
      const t = (s.project.fx.type + d + FX_TYPES.length) % FX_TYPES.length;
      actions.setFx({ type: t });
      return flash(FX_TYPES[t].slice(0, 4).toUpperCase());
    }
    if (s.mode === 'output') {
      if (!s.project.fx?.sc) return s.notify('This KO II project has no sidechain settings (older firmware).');
      return useStore.setState({ outPage: d > 0 ? 1 : 0 });
    }
    const n = Math.max(0, Math.min(s.project.scenes.length - 1, s.scene + d));
    useStore.setState({ scene: n });
    if (s.playing && s.playMode === 'scene') engine.queueScene(n);
  },
};

// ------------------------------------------------------------ held buttons + combos

export type Btn = 'shift' | 'sound' | 'main' | 'tempo' | 'keys' | 'fader' | 'sample' | 'timing' | 'fx' | 'erase' | 'minus' | 'plus' | 'record' | 'play' | 'ga' | 'gb' | 'gc' | 'gd';
/** Buttons physically held right now (touch, mouse or keyboard), like holding keys on the device. */
const held = new Set<Btn>();
/** Held buttons that took part in a combo: releasing them does nothing more. */
const used = new Set<Btn>();
const latchWas = new Map<Btn, boolean>();

/** A pad/group/knob was used while buttons were held: those holds were combos, not taps. */
export function comboUsed() {
  for (const b of held) used.add(b);
}

const LATCH: Partial<Record<Btn, 'shift' | 'faderHeld' | 'erase'>> = { shift: 'shift', fader: 'faderHeld', erase: 'erase' };

/** Button pressed. Acts on press like the device; a second button pressed while one is held makes a combo. */
export function btnDown(b: Btn) {
  if (held.has(b)) return;
  const s = S();
  for (const h of held) used.add(h); // anything already held is now part of a combo
  const latch = LATCH[b];
  if (latch) {
    // SHIFT / FADER / ERASE: on while held; a quick tap latches (tap again to release)
    latchWas.set(b, !!s[latch]);
    if (b === 'fader' && s.erase) { buttons.fader(); used.add(b); }
    else if (b === 'erase' && s.shift) { buttons.erase(); used.add(b); }
    else useStore.setState({ [latch]: true } as never);
    held.add(b);
    return;
  }
  held.add(b);
  switch (b) {
    case 'sound': buttons.sound(); break;
    case 'main': buttons.main(); break;
    case 'tempo': buttons.tempo(); break;
    case 'fx': buttons.fx(); break;
    case 'timing': buttons.timing(); break;
    case 'sample': buttons.sample(); break;
    case 'keys': latchWas.set('keys', s.keys && !s.keysHidden); if (!s.keys || s.keysHidden) useStore.setState({ keys: true, keysHidden: false }); showWin('keys'); break;
    case 'minus': buttons.step(-1); break;
    case 'plus': buttons.step(1); break;
    case 'record': useStore.setState({ rec: !s.rec }); break;
    case 'play':
      if (held.has('record')) { useStore.setState({ rec: true }); used.add('record'); } // RECORD + PLAY: record from the top
      void togglePlay();
      break;
    default: pressGroup(b.slice(1) as GroupId); held.add(b); break;
  }
  if (held.has('shift')) useStore.setState({ shift: true });
}

export function btnUp(b: Btn) {
  if (!held.has(b)) return;
  held.delete(b);
  if (b === 'keys') { if (latchWas.get('keys') && !used.has('keys')) { const st = S(); useStore.setState({ keys: false, ...(st.project.groups[st.group].pads[st.pad].playMode !== 0 ? { keysHidden: true } : {}) }); } used.delete('keys'); return; }
  const latch = LATCH[b];
  if (latch) {
    const wasUsed = used.has(b);
    if (wasUsed || latchWas.get(b)) useStore.setState({ [latch]: false } as never);
  }
  used.delete(b);
}

/** Pointer handlers for a faceplate button (works with several fingers at once). */
export function holdProps(b: Btn) {
  return {
    onPointerDown: (e: React.PointerEvent) => { e.preventDefault(); (e.currentTarget as HTMLElement).setPointerCapture?.(e.pointerId); btnDown(b); },
    onPointerUp: () => btnUp(b),
    onPointerCancel: () => btnUp(b),
    onContextMenu: (e: React.MouseEvent) => e.preventDefault(),
  };
}

/** Keyboard shortcuts for the faceplate buttons (hold them like the real ones). */
export const KEY_BTN: Record<string, Btn> = {
  Shift: 'shift', s: 'sound', m: 'main', t: 'tempo', k: 'keys', f: 'fader', p: 'sample', i: 'timing', x: 'fx', e: 'erase',
  '-': 'minus', '+': 'plus', '=': 'plus', r: 'record', ' ': 'play', a: 'ga', b: 'gb', c: 'gc', d: 'gd',
};

const KEY_TO_PAD: Record<string, number> = {};
PAD_LABELS.forEach((l, i) => (KEY_TO_PAD[l === 'E' ? 'Enter' : l] = i));

/** QWERTY piano, like a DAW's computer keyboard: A W S E D F T G Y H U J K O L P ; = C up to E. Z / X: octave. */
export const PIANO_KEYS = ['KeyA', 'KeyW', 'KeyS', 'KeyE', 'KeyD', 'KeyF', 'KeyT', 'KeyG', 'KeyY', 'KeyH', 'KeyU', 'KeyJ', 'KeyK', 'KeyO', 'KeyL', 'KeyP', 'Semicolon'];
export const PIANO_LETTERS = ['A', 'W', 'S', 'E', 'D', 'F', 'T', 'G', 'Y', 'H', 'U', 'J', 'K', 'O', 'L', 'P', ';'];
/** The piano shows (and QWERTY plays it) when the selected pad is in KEY/LEGATO mode or KEYS is on. */
export function pianoShown() {
  const s = S();
  if (s.keysHidden) return false;
  return s.keys || s.project.groups[s.group].pads[s.pad].playMode !== 0;
}
const pianoDownKeys = new Map<string, number>();
function pianoKey(e: KeyboardEvent): number | 'up' | 'down' | undefined {
  const s = S();
  if (!s.qwerty || !pianoShown() || e.shiftKey) return undefined;
  if (e.code === 'KeyZ') return 'down';
  if (e.code === 'KeyX') return 'up';
  const i = PIANO_KEYS.indexOf(e.code);
  if (i < 0) return undefined;
  const n = s.pianoOct * 12 + i;
  pianoDownKeys.set(e.code, n);
  return n;
}

export function installKeyboard() {
  const down = (e: KeyboardEvent) => {
    const t = e.target as HTMLElement;
    if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT' || t.isContentEditable)) return;
    const s = S();
    if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'z') {
      e.preventDefault();
      e.shiftKey ? s.redoEdit() : s.undoEdit();
      return;
    }
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    if (e.repeat) { if (e.code === 'Space') e.preventDefault(); return; }
    if (e.key === '\\') { e.preventDefault(); toggleDevice(); return; }
    const pk = pianoKey(e);
    if (pk !== undefined) {
      e.preventDefault();
      if (pk === 'down' || pk === 'up') {
        const o = Math.max(0, Math.min(8, s.pianoOct + (pk === 'up' ? 1 : -1)));
        useStore.setState({ pianoOct: o });
        flash(`OCT ${o - 1}`);
      } else pianoDown(pk);
      return;
    }
    const pad = KEY_TO_PAD[e.key];
    if (pad !== undefined) {
      e.preventDefault();
      pressPad(pad);
      return;
    }
    const b = KEY_BTN[e.key.length === 1 ? e.key.toLowerCase() : e.key];
    if (b) {
      e.preventDefault();
      btnDown(b);
    }
  };
  const up = (e: KeyboardEvent) => {
    for (const [code, n] of pianoDownKeys) if (code === e.code) { pianoDownKeys.delete(code); pianoUp(n); return; }
    const pad = KEY_TO_PAD[e.key];
    if (pad !== undefined) releasePad(pad);
    const b = KEY_BTN[e.key.length === 1 ? e.key.toLowerCase() : e.key];
    if (b) btnUp(b);
  };
  // letting go of everything when the window loses focus avoids stuck buttons
  const blur = () => { for (const b of [...held]) btnUp(b); for (const [c, n] of pianoDownKeys) { pianoDownKeys.delete(c); pianoUp(n); } };
  window.addEventListener('blur', blur);
  window.addEventListener('keydown', down);
  window.addEventListener('keyup', up);
  return () => { window.removeEventListener('keydown', down); window.removeEventListener('keyup', up); window.removeEventListener('blur', blur); };
}

/** Un-minimize a floating window (after React has mounted it). */
function showWin(id: 'edit' | 'keys') {
  setTimeout(() => window.dispatchEvent(new CustomEvent('ko2-win-show', { detail: id })), 30);
}
