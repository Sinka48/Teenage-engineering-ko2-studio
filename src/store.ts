import { create } from 'zustand';
import {
  barTicks, emptyPattern, eventCount, FADER_MAX, GroupId, GROUP_IDS, MasterFx, newProject, normalizeProject, Note, Pad, Pattern, Project, Scene, TICKS_PER_STEP,
} from './format/project';
import { db } from './db';
import type { DeviceInfo } from './device/ko2';

export type View = 'sequencer' | 'song' | 'fx' | 'samples' | 'projects';
/** Faceplate modes, like the device's: SOUND, SHIFT+SOUND (edit), MAIN, TEMPO, MAIN+TEMPO (time signature), FX, SHIFT+FX (output). */
export type Mode = 'main' | 'sound' | 'edit' | 'tempo' | 'timesig' | 'fx' | 'output' | 'timing';
/** TIMING: step-sequencer resolution, in ticks (96 per beat). */
export const TIMINGS = [{ label: '1/1', t: 384 }, { label: '1/2', t: 192 }, { label: '1/4', t: 96 }, { label: '1/8', t: 48 }, { label: '1/8T', t: 32 }, { label: '1/16', t: 24 }, { label: '1/16T', t: 16 }, { label: '1/32', t: 12 }];
export const SOUND_PAGES = ['SND', 'TRIM', 'ENV', 'TIME', 'MIDI', 'MUTE'] as const;

export interface LibEntry {
  slot: number;
  name: string;
  channels: number;
  frames: number;
  onDevice: boolean; // device has a sound in this slot
  local: boolean; // audio is cached / stored in the browser
  localOnly: boolean; // exists only in the browser (needs upload before saving to the KO II)
  deviceSize?: number;
  peaks?: number[];
}

export interface Busy { label: string; done: number; total: number }

interface State {
  project: Project;
  projects: Project[];
  view: View;
  group: GroupId;
  pad: number;
  scene: number; // index into project.scenes
  page: number; // bar page in the sequencer
  library: Record<number, LibEntry>;
  device: { status: 'off' | 'connecting' | 'on' | 'error'; info?: DeviceInfo; demo?: boolean; error?: string; step?: string };
  busy: Busy | null;
  toast: { text: string; kind: 'info' | 'error' | 'ok'; id: number } | null;
  playing: boolean;
  playMode: 'scene' | 'song';
  tick: number;
  songIndex: number;
  hits: Record<string, number>;
  mutes: GroupId[];
  /** pad mute / solo while listening ("a:3"); like group mute on the KO II, a live state that is not saved */
  padMutes: string[];
  padSolos: string[];
  undo: string[];
  redo: string[];
  dirtyDevice: boolean; // edited since last save to the KO II
  // faceplate state, mirroring the KO II's own modes
  mode: Mode;
  soundPage: number; // index into SOUND_PAGES while in sound edit
  stepTicks: number; // TIMING: sequencer step length in ticks
  outPage: 0 | 1; // SHIFT+FX: 0 = output compressor, 1 = sidechain
  metronome: number; // 0..1, TEMPO mode knob Y
  /** MIDI clock to the KO II: clock = send start/stop/clock, local = also play in the browser. */
  sync: { clock: boolean; local: boolean };
  /** Short-lived display text (knob values), like the device shows while you turn a knob. */
  flash: { text: string; at: number } | null;
  shift: boolean;
  keys: boolean;
  /** on-screen piano: octave (C of octave n = n*12), notes held, QWERTY plays it */
  pianoOct: number;
  /** KEYS mode scale (KO II system setting SCA), root (0–11, hold KEYS + pad) and octave (hold KEYS + − / +) */
  scale: number;
  keyRoot: number;
  keysOct: number;
  pianoHeld: number[];
  qwerty: boolean;
  rec: boolean;
  erase: boolean;
  faderHeld: boolean;
  clip: Pattern | null;
  /** copied pad settings (sound edit · copy) */
  padClip: Pad | null;
  /** device panel, keys and sound edit hidden to give the sequencer room */
  hideDevice: boolean;
  floatPanels: boolean;
  editOpen: boolean;
  keysHidden: boolean; // keys window closed with × (KEYS shows it again) // sound edit panel shown (SAMPLE button toggles it) // sound edit + keys as floating windows
  swing: number; // 0..100, app playback only until the KO II project field is confirmed

  set: (p: Partial<State>) => void;
  edit: (fn: (p: Project) => void, opts?: { noUndo?: boolean }) => void;
  undoEdit: () => void;
  checkpoint: () => void;
  redoEdit: () => void;
  notify: (text: string, kind?: 'info' | 'error' | 'ok') => void;
  openProject: (p: Project) => void;
  currentPattern: () => { pattern: Pattern; number: number };
}

let toastId = 0;
let saveTimer: ReturnType<typeof setTimeout> | null = null;

export const useStore = create<State>((set, get) => ({
  project: newProject('untitled'),
  projects: [],
  view: 'sequencer',
  group: 'a',
  pad: 0,
  scene: 0,
  page: 0,
  library: {},
  device: { status: 'off' },
  busy: null,
  toast: null,
  playing: false,
  playMode: 'scene',
  tick: 0,
  songIndex: 0,
  hits: {},
  mutes: [],
  padMutes: [],
  padSolos: [],
  undo: [],
  redo: [],
  dirtyDevice: false,
  mode: 'main',
  soundPage: 0,
  stepTicks: 24,
  outPage: 0,
  metronome: 0,
  sync: { clock: false, local: true },
  flash: null,
  shift: false,
  keys: false,
  keysHidden: false,
  pianoOct: 4,
  scale: 0,
  keyRoot: 0,
  keysOct: 0,
  pianoHeld: [],
  qwerty: true,
  rec: false,
  erase: false,
  faderHeld: false,
  clip: null,
  padClip: null,
  swing: (() => { try { return Math.max(0, Math.min(100, Number(localStorage.getItem('ko2-swing')) || 0)); } catch { return 0; } })(),
  editOpen: (() => { try { return localStorage.getItem('ko2-edit-open') !== '0'; } catch { return true; } })(),
  floatPanels: (() => {
    try {
      // layout v2: sound edit + keys start as floating windows, minimized bottom-left
      if (localStorage.getItem('ko2-layout') !== '2') {
        localStorage.setItem('ko2-layout', '2');
        localStorage.setItem('ko2-float', '1');
        localStorage.removeItem('ko2-win-edit'); localStorage.removeItem('ko2-win-keys'); localStorage.removeItem('ko2-edit-open');
      }
      return localStorage.getItem('ko2-float') !== '0';
    } catch { return true; }
  })(),
  hideDevice: (() => { try { return localStorage.getItem('ko2-hide-device') === '1'; } catch { return false; } })(),

  set: (p) => set(p),

  edit: (fn, opts) => {
    const cur = get().project;
    const before = JSON.stringify(cur);
    const next: Project = JSON.parse(before);
    fn(next);
    next.updatedAt = Date.now();
    set({
      project: next,
      dirtyDevice: true,
      ...(opts?.noUndo ? {} : { undo: [...get().undo.slice(-60), before], redo: [] }),
    });
    scheduleSave();
  },

  checkpoint: () => set({ undo: [...get().undo.slice(-60), JSON.stringify(get().project)], redo: [] }),

  undoEdit: () => {
    const { undo, project, redo } = get();
    if (!undo.length) return;
    const p: Project = JSON.parse(undo[undo.length - 1]);
    set({ project: p, scene: Math.min(get().scene, p.scenes.length - 1), undo: undo.slice(0, -1), redo: [...redo, JSON.stringify(project)] });
    scheduleSave();
  },
  redoEdit: () => {
    const { undo, project, redo } = get();
    if (!redo.length) return;
    const p: Project = JSON.parse(redo[redo.length - 1]);
    set({ project: p, scene: Math.min(get().scene, p.scenes.length - 1), redo: redo.slice(0, -1), undo: [...undo, JSON.stringify(project)] });
    scheduleSave();
  },

  notify: (text, kind = 'info') => set({ toast: { text, kind, id: ++toastId } }),

  openProject: (p) => {
    normalizeProject(p);
    set({ project: p, scene: 0, page: 0, undo: [], redo: [], dirtyDevice: p.origin?.kind !== 'device' });
    db.kv.set('lastProject', p.id);
    // bring back this project's steps of work (saved with it in this browser)
    void db.kv.get<{ undo: string[]; redo: string[] }>(`history:${p.id}`).then((h) => {
      if (h && get().project.id === p.id && !get().undo.length && !get().redo.length) set({ undo: h.undo ?? [], redo: h.redo ?? [] });
    }).catch(() => undefined);
    scheduleSave();
  },

  currentPattern: () => {
    const { project, group, scene } = get();
    const s = project.scenes[Math.min(scene, project.scenes.length - 1)];
    const number = s.patterns[GROUP_IDS.indexOf(group)];
    return { pattern: project.groups[group].patterns[number] ?? emptyPattern(1), number };
  },
}));

function scheduleSave() {
  if (saveTimer) clearTimeout(saveTimer);
  saveTimer = setTimeout(async () => {
    const { project, projects, undo, redo } = useStore.getState();
    await db.projects.put(project);
    void db.kv.set(`history:${project.id}`, { undo: undo.slice(-60), redo: redo.slice(-60) }).catch(() => undefined);
    const others = projects.filter((p) => p.id !== project.id);
    useStore.setState({ projects: [project, ...others].sort((a, b) => b.updatedAt - a.updatedAt) });
  }, 400);
}

// ------------------------------------------------------------ edit helpers

/**
 * Which step a note belongs to. Like the KO II's TIMING CORRECT, a note that
 * was played a little early or late belongs to the nearest step, so a step owns
 * the ticks from half a step before it to half a step after it (wrapping at the
 * end of the pattern, so a note just before the loop point is on step 1).
 */
export function inStep(noteTick: number, stepTick: number, win: number, len: number) {
  const d = len > 0 ? (((noteTick - stepTick) % len) + len) % len : noteTick - stepTick;
  return d < win / 2 || (len > 0 && d >= len - win / 2);
}
/** How far a note sits from its step, in ticks: negative = early, positive = late. */
export function stepOffset(noteTick: number, win: number) {
  return noteTick - Math.round(noteTick / win) * win;
}

export const actions = {
  toggleStep(group: GroupId, patternNo: number, pad: number, tick: number, velocity = 100, win = TICKS_PER_STEP) {
    useStore.getState().edit((p) => {
      const pat = (p.groups[group].patterns[patternNo] ??= emptyPattern(1));
      const L = pat.bars * currentBarTicks();
      const i = pat.notes.findIndex((n) => n.pad === pad && inStep(n.tick, tick, win, L));
      if (i >= 0) pat.notes.splice(i, 1);
      else {
        if (eventCount(pat) >= 255) throw new Error('A pattern can hold at most 255 events on the KO II.');
        pat.notes.push({ tick, pad, note: 60, velocity, duration: win, flag: 0 });
      }
    });
  },
  setNote(group: GroupId, patternNo: number, pad: number, tick: number, patch: Partial<Note>, noUndo = false, win = TICKS_PER_STEP) {
    useStore.getState().edit((p) => {
      const pat = p.groups[group].patterns[patternNo];
      const n = pat?.notes.find((n) => n.pad === pad && inStep(n.tick, tick, win, pat.bars * currentBarTicks()));
      if (n) Object.assign(n, patch);
    }, { noUndo });
  },
  /** Move one note (by its index in the pattern) to another time and/or pad. */
  moveNote(group: GroupId, patternNo: number, index: number, tick: number, pad: number, noUndo = false) {
    useStore.getState().edit((p) => {
      const pat = p.groups[group].patterns[patternNo];
      const n = pat?.notes[index];
      if (!n) return;
      const L = pat.bars * currentBarTicks();
      n.tick = Math.max(0, Math.min(L - 1, Math.round(tick)));
      n.pad = Math.max(0, Math.min(11, pad));
    }, { noUndo });
  },
  removeNote(group: GroupId, patternNo: number, index: number) {
    useStore.getState().edit((p) => { p.groups[group].patterns[patternNo]?.notes.splice(index, 1); });
  },
  /** Copy a pattern to another group and/or pattern number (replaces what is there). */
  copyPattern(from: GroupId, fromNo: number, to: GroupId, toNo: number) {
    useStore.getState().edit((p) => {
      const src = p.groups[from].patterns[fromNo];
      p.groups[to].patterns[toNo] = src ? JSON.parse(JSON.stringify(src)) : emptyPattern(1);
    });
  },
  setPad(group: GroupId, pad: number, patch: Partial<Pad>, noUndo = false) {
    useStore.getState().edit((p) => Object.assign(p.groups[group].pads[pad], patch), { noUndo });
  },
  setBars(group: GroupId, patternNo: number, bars: number, bar = 384) {
    useStore.getState().edit((p) => {
      const pat = (p.groups[group].patterns[patternNo] ??= emptyPattern(1));
      const old = pat.bars;
      pat.bars = Math.max(1, Math.min(99, bars));
      // Growing a pattern repeats its content, like the device's bar copy.
      if (pat.bars > old && pat.notes.length && Number.isInteger(pat.bars / old) && eventCount(pat) * (pat.bars / old) <= 255) {
        const base = pat.notes.slice();
        const L = old * bar;
        for (let k = 1; k < pat.bars / old; k++) base.forEach((n) => pat.notes.push({ ...n, tick: n.tick + k * L }));
      }
      pat.notes = pat.notes.filter((n) => n.tick < pat.bars * bar);
      pat.auto = pat.auto.filter((a) => a.tick < pat.bars * bar);
    });
  },
  clearPattern(group: GroupId, patternNo: number) {
    useStore.getState().edit((p) => {
      const pat = p.groups[group].patterns[patternNo];
      if (pat) { pat.notes = []; pat.auto = []; }
    });
  },
  /** Group fader resting position for a parameter (0..1, or -1 = untouched). */
  setFaderBase(group: GroupId, param: number, value: number, noUndo = false) {
    useStore.getState().edit((p) => { p.faders.base[group][param] = value < 0 ? -1 : Math.max(0, Math.min(1, value)); }, { noUndo });
  },
  /** FADER + pad: pick what the group's fader controls. */
  setFaderAssign(group: GroupId, param: number) {
    useStore.getState().edit((p) => { p.faders.assign[group] = Math.max(0, Math.min(11, param)); });
  },
  /** Write a latching fader point at a tick (replaces a point of the same parameter within half a step). */
  setFaderPoint(group: GroupId, patternNo: number, tick: number, param: number, value01: number, noUndo = false, window = 3) {
    useStore.getState().edit((p) => {
      const pat = (p.groups[group].patterns[patternNo] ??= emptyPattern(1));
      const value = Math.max(0, Math.min(FADER_MAX, Math.round(value01 * FADER_MAX)));
      const hit = pat.auto.find((a) => a.param === param && Math.abs(a.tick - tick) < window);
      if (hit) { hit.value = value; return; }
      if (eventCount(pat) >= 255) return;
      pat.auto.push({ tick, param, value, kind: 1, tail: 0 });
      pat.auto.sort((a, b) => a.tick - b.tick);
    }, { noUndo });
  },
  removeFaderPoints(group: GroupId, patternNo: number, from: number, to: number, param?: number) {
    useStore.getState().edit((p) => {
      const pat = p.groups[group].patterns[patternNo];
      if (pat) pat.auto = pat.auto.filter((a) => !(a.tick >= from && a.tick < to && (param == null || a.param === param)));
    });
  },
  setFx(patch: Partial<MasterFx>, noUndo = false) {
    useStore.getState().edit((p) => { if (p.fx) Object.assign(p.fx, patch); }, { noUndo });
  },
  setTimeSig(sceneIdx: number, num: number, den: number) {
    useStore.getState().edit((p) => {
      const sc = p.scenes[sceneIdx];
      if (sc) { sc.num = Math.max(1, Math.min(16, Math.round(num))); sc.den = [1, 2, 4, 8, 16].includes(den) ? den : 4; }
    });
  },
  setScenePattern(sceneIdx: number, group: GroupId, n: number) {
    useStore.getState().edit((p) => {
      const nn = Math.max(1, Math.min(99, n));
      p.scenes[sceneIdx].patterns[GROUP_IDS.indexOf(group)] = nn;
      p.groups[group].patterns[nn] ??= emptyPattern(1);
    });
  },
  addScene(copyFrom?: number) {
    const st = useStore.getState();
    if (st.project.scenes.length >= 99) return st.notify('The KO II holds at most 99 scenes.', 'error');
    st.edit((p) => {
      // a new scene gets the next empty pattern in every group, ready to fill
      const fresh = GROUP_IDS.map((g) => { let n = 1; while (n < 99 && (p.groups[g].patterns[n]?.notes.length || p.scenes.some((x) => x.patterns[GROUP_IDS.indexOf(g)] === n))) n++; return n; }) as Scene['patterns'];
      const last = p.scenes[p.scenes.length - 1];
      const src: Scene = copyFrom != null ? p.scenes[copyFrom] : { patterns: fresh, num: last?.num ?? 4, den: last?.den ?? 4 };
      p.scenes.push({ ...src, patterns: [...src.patterns] as Scene['patterns'] });
      p.song.push(p.scenes.length);
    });
    useStore.setState({ scene: useStore.getState().project.scenes.length - 1 });
  },
  removeScene(idx: number) {
    const st = useStore.getState();
    if (st.project.scenes.length <= 1) return;
    st.edit((p) => {
      p.scenes.splice(idx, 1);
      p.song = p.song.filter((s) => s !== idx + 1).map((s) => (s > idx + 1 ? s - 1 : s));
      if (!p.song.length) p.song = [1];
    });
    useStore.setState({ scene: Math.max(0, Math.min(idx, useStore.getState().project.scenes.length - 1)) });
  },
  /** Copy a pattern into the first free pattern number of the group and point the scene at it. */
  duplicatePattern(sceneIdx: number, group: GroupId) {
    useStore.getState().edit((p) => {
      const gi = GROUP_IDS.indexOf(group);
      const from = p.scenes[sceneIdx].patterns[gi];
      let n = 1;
      while (p.groups[group].patterns[n] && n < 99) n++;
      p.groups[group].patterns[n] = JSON.parse(JSON.stringify(p.groups[group].patterns[from] ?? emptyPattern(1)));
      p.scenes[sceneIdx].patterns[gi] = n;
    });
  },
};

export function flash(text: string) {
  useStore.setState({ flash: { text, at: performance.now() } });
}

/** Bar length of the scene being edited. */
export function currentBarTicks() {
  const { project, scene } = useStore.getState();
  return barTicks(project.scenes[Math.min(scene, project.scenes.length - 1)]);
}

export function padKey(g: GroupId, i: number) {
  return `${g}${i}`;
}

/** Hide / show the device panel, keys and sound edit (remembered in this browser). */
export function toggleDevice() {
  const v = !useStore.getState().hideDevice;
  useStore.setState({ hideDevice: v });
  try { localStorage.setItem('ko2-hide-device', v ? '1' : '0'); } catch { /* private mode */ }
}

export function setSwing(v: number) {
  const n = Math.max(0, Math.min(100, Math.round(v)));
  useStore.setState({ swing: n });
  try { localStorage.setItem('ko2-swing', String(n)); } catch { /* private mode */ }
}

export function setFloatPanels(v: boolean) {
  useStore.setState({ floatPanels: v });
  try { localStorage.setItem('ko2-float', v ? '1' : '0'); } catch { /* private mode */ }
}

export function toggleEdit(v = !useStore.getState().editOpen) {
  useStore.setState({ editOpen: v });
  try { localStorage.setItem('ko2-edit-open', v ? '1' : '0'); } catch { /* private mode */ }
}
