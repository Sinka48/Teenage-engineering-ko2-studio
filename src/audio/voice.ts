// Sing or beatbox a take into the selected pads. The way DAWs do it: record the take with
// sample-exact timing against the playing pattern, remove the measured mic delay, then
// analyse it (notes: Spotify Basic Pitch model, loaded on first use; rhythm: onsets +
// your trained kick / snare / hat sounds). The audio never leaves the browser and is
// dropped after the take; only the notes are kept.
import { create } from 'zustand';
import { barTicks, GroupId, Note, PAD_LABELS, SCALES, TICKS_PER_STEP } from '../format/project';
import { useStore } from '../store';
import { DEVICE_SAMPLE_RATE } from '../device/ko2';
import { classify, DRUM_CLASSES, DrumClass, findHits, findOnsets, Hit, monoNotes, notesByYin, placeTick, snapToScale, SungNote, hitFeatures, yin } from './voiceAnalysis';

export type VoiceMode = 'sample' | 'chop' | 'notes' | 'rhythm';
export interface Take { mode: VoiceMode; group: GroupId; patNo: number; L: number; tickSec: number; notes: SungNote[]; hits: (Hit & { cls: DrumClass })[]; pad: number; drumPads: Record<DrumClass, number>; chop?: { slot: number; slices: { start: number; len: number }[]; hits: { t: number; amp: number; slice: number }[] } }
interface VS {
  phase: 'idle' | 'mic' | 'count' | 'rec' | 'analyse' | 'review' | 'calib' | 'train';
  msg: string; level: number; countdown: number; progress: number;
  take: Take | null; lagMs: number | null; model: 'none' | 'loading' | 'ready' | 'failed';
  protos: Partial<Record<DrumClass, number[][]>>;
}
const LS = { lag: 'ko2-mic-lag', protos: 'ko2-beatbox' };
const ls = { get: (k: string) => { try { return localStorage.getItem(k); } catch { return null; } }, set: (k: string, v: string) => { try { localStorage.setItem(k, v); } catch { /* */ } } };
export const useVoice = create<VS>(() => ({
  phase: 'idle', msg: '', level: 0, countdown: 0, progress: 0, take: null,
  lagMs: ls.get(LS.lag) ? Number(ls.get(LS.lag)) : null, model: 'none',
  protos: (() => { try { return JSON.parse(ls.get(LS.protos) ?? '{}'); } catch { return {}; } })(),
}));
const V = () => useVoice.getState();
const set = (p: Partial<VS>) => useVoice.setState(p);
const S = () => useStore.getState();

// ---------- microphone + sample-exact recorder ----------
const WORKLET = `class R extends AudioWorkletProcessor{process(i){const c=i[0]&&i[0][0];if(c)this.port.postMessage({f:currentFrame,d:c.slice(0)});return true}}registerProcessor('ko2-rec',R);`;
let mic: { stream: MediaStream; node: AudioWorkletNode; src: MediaStreamAudioSourceNode; ctx: AudioContext } | null = null;
let chunks: { f: number; d: Float32Array }[] = [];
let recording = false;
let meterRaf = 0;

async function engineCtx() { const { engine } = await import('../controller'); return { engine, ctx: engine.ensure() }; }

export async function openMic(): Promise<boolean> {
  if (mic) return true;
  const { ctx } = await engineCtx();
  try {
    const stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: false, autoGainControl: false } /* echo cancelling keeps the app's own sound out of the take */ });
    await ctx.audioWorklet.addModule(URL.createObjectURL(new Blob([WORKLET], { type: 'application/javascript' })));
    const src = ctx.createMediaStreamSource(stream);
    const node = new AudioWorkletNode(ctx, 'ko2-rec');
    let lvl = 0;
    node.port.onmessage = (e) => {
      const { f, d } = e.data as { f: number; d: Float32Array };
      if (recording) chunks.push({ f, d });
      let m = 0; for (let i = 0; i < d.length; i++) m = Math.max(m, Math.abs(d[i]));
      lvl = Math.max(m, lvl * 0.95);
    };
    src.connect(node);
    // keep the worklet running without making sound
    const mute = ctx.createGain(); mute.gain.value = 0; node.connect(mute).connect(ctx.destination);
    mic = { stream, node, src, ctx };
    const meter = () => { set({ level: Math.min(1, lvl * 1.4) }); meterRaf = requestAnimationFrame(meter); };
    meter();
    return true;
  } catch {
    set({ phase: 'idle', msg: 'The microphone is blocked. Allow it for this page (the icon in the address bar), then try again.' });
    return false;
  }
}

export function closeMic() {
  cancelAnimationFrame(meterRaf);
  if (!mic) return;
  mic.stream.getTracks().forEach((t) => t.stop());
  mic.src.disconnect(); mic.node.disconnect();
  mic = null;
}

/** Mic samples whose ctx time is in [t0, t1). */
function grab(t0: number, t1: number): Float32Array {
  const sr = mic!.ctx.sampleRate;
  const f0 = Math.round(t0 * sr), f1 = Math.round(t1 * sr);
  const out = new Float32Array(Math.max(0, f1 - f0));
  for (const c of chunks) {
    for (let i = 0; i < c.d.length; i++) { const k = c.f + i - f0; if (k >= 0 && k < out.length) out[k] = c.d[i]; }
  }
  return out;
}
const waitUntil = (ctx: AudioContext, t: number, tick?: () => void) => new Promise<void>((done) => {
  const h = setInterval(() => { tick?.(); if (ctx.currentTime >= t) { clearInterval(h); done(); } }, 30);
});
function click(ctx: AudioContext, when: number, hi: boolean, vol = 0.5) {
  const o = ctx.createOscillator(), g = ctx.createGain();
  o.frequency.value = hi ? 1600 : 1000;
  g.gain.setValueAtTime(vol, when); g.gain.exponentialRampToValueAtTime(0.001, when + 0.04);
  o.connect(g).connect(ctx.destination); o.start(when); o.stop(when + 0.05);
}
const lagSec = () => (V().lagMs ?? defaultLagMs()) / 1000;
function defaultLagMs() { const c = mic?.ctx; return Math.round(((c?.outputLatency || 0.015) + (c?.baseLatency || 0.01)) * 1000 + 25); }

// ---------- one-time delay check: clap along with 8 clicks ----------
export async function calibrate() {
  if (!(await openMic())) return;
  const ctx = mic!.ctx;
  set({ phase: 'calib', msg: 'clap (or say "ta") on each click', countdown: 8 });
  const t0 = ctx.currentTime + 1.0, gap = 0.5;
  const clicks = Array.from({ length: 8 }, (_, i) => t0 + i * gap);
  clicks.forEach((t, i) => click(ctx, t, i % 4 === 0, 0.6));
  chunks = []; recording = true;
  await waitUntil(ctx, t0 + 8 * gap + 0.5, () => set({ countdown: Math.max(0, 8 - Math.floor((ctx.currentTime - t0) / gap)) }));
  recording = false;
  const x = grab(t0 - 0.2, t0 + 8 * gap + 0.4);
  const on = findOnsets(x, ctx.sampleRate, 0.2).map((o) => o.t - 0.2);
  // match each click with the first clap after it (within 0.35 s)
  const lags = clicks.map((c) => on.find((t) => t + t0 >= c - 0.05 && t + t0 < c + 0.35)).map((t, i) => (t == null ? null : t + t0 - clicks[i])).filter((v): v is number => v != null).sort((a, b) => a - b);
  chunks = [];
  if (lags.length < 5) { set({ phase: 'mic', msg: `I heard ${lags.length} of 8 claps. Clap a bit louder, close to the mic, and try again.` }); return; }
  const mid = lags[Math.floor(lags.length / 2)];
  const spread = lags[lags.length - 2] - lags[1];
  if (spread > 0.06) { set({ phase: 'mic', msg: 'The claps were uneven. Try again, clap exactly with the clicks.' }); return; }
  const ms = Math.round(mid * 1000);
  ls.set(LS.lag, String(ms));
  set({ phase: 'mic', lagMs: ms, msg: `delay measured: ${ms} ms. Takes now line up with what you hear.` });
}

// ---------- the note model (separate file, loaded on first use, then cached) ----------
let bp: Promise<{ transcribe: (a: AudioBuffer, model: string) => Promise<SungNote[]> }> | null = null;
const mlBase = () => (/^https?:/.test(location.protocol) ? new URL('ml/', location.href).href : 'https://sinka48.github.io/Teenage-engineering-ko2-studio/ml/');
export function loadModel() {
  if (!bp) {
    set({ model: 'loading' });
    bp = import(/* @vite-ignore */ `${mlBase()}bp.js`).then(async (m) => {
      // the first run compiles the model for the graphics chip (~10 s on a Mac); do it now, not after a take
      const oc = new OfflineAudioContext(1, 22050, 22050);
      await m.transcribe(oc.createBuffer(1, 22050, 22050), `${mlBase()}model.json`).catch(() => undefined);
      set({ model: 'ready' });
      return m;
    }).catch((e) => { set({ model: 'failed' }); bp = null; throw e; });
  }
  return bp;
}

async function transcribe(x: Float32Array, sr: number): Promise<SungNote[]> {
  try {
    const m = await loadModel();
    const oc = new OfflineAudioContext(1, Math.ceil((x.length / sr) * 22050), 22050);
    const b = oc.createBuffer(1, x.length, sr); b.copyToChannel(new Float32Array(x), 0);
    const src = oc.createBufferSource(); src.buffer = b; src.connect(oc.destination); src.start();
    const mono = await oc.startRendering();
    return monoNotes(await m.transcribe(mono, `${mlBase()}model.json`));
  } catch {
    // offline without the model: simpler pitch tracking
    return monoNotes(notesByYin(x, sr));
  }
}

// ---------- a take ----------
export interface TakeOpts { mode: VoiceMode; bars: number; click: boolean }
const PRE = 0.25, POST = 0.3; // a little before (early notes) and after the window

export async function record(o: TakeOpts) {
  if (!(await openMic())) return;
  const { engine, ctx } = await engineCtx();
  const s = S();
  const group = s.group, pad = s.pad;
  const sc = s.project.scenes[Math.min(s.scene, s.project.scenes.length - 1)];
  const patNo = sc.patterns['abcd'.indexOf(group)];
  const pat = s.project.groups[group].patterns[patNo];
  const bar = barTicks(sc);
  const L = (pat?.bars ?? 1) * bar;
  if (o.mode === 'notes') void loadModel().catch(() => undefined);
  if (!s.playing) { const { togglePlay } = await import('../ui/transport'); await togglePlay(); await new Promise((r) => setTimeout(r, 150)); }
  const ts = engine.secPerTick();
  // start at the top of the pattern, with at least one bar to get ready
  const now = ctx.currentTime, tick = engine.tickAt(now);
  const local = tick % L;
  let T0 = now + (L - local) * ts;
  if (T0 - now < bar * ts * 0.9) T0 += L * ts;
  const takeTicks = Math.max(1, o.bars) * bar;
  const T1 = T0 + takeTicks * ts;
  const metro = engine.metronome;
  if (o.click) engine.metronome = Math.max(metro, 0.6);
  chunks = []; recording = true;
  set({ phase: 'count', take: null, msg: 'get ready…' });
  const beat = (bar / 4) * ts;
  await waitUntil(ctx, T0, () => set({ countdown: Math.max(1, Math.ceil((T0 - ctx.currentTime) / beat)) }));
  set({ phase: 'rec', msg: o.mode === 'notes' ? 'sing now' : 'beatbox now', countdown: 0 });
  const lag = lagSec();
  await waitUntil(ctx, T1 + lag + POST + 0.05, () => set({ progress: Math.min(1, (ctx.currentTime - T0) / (T1 - T0)) }));
  recording = false;
  engine.metronome = metro;
  set({ phase: 'analyse', msg: o.mode === 'notes' ? (V().model === 'ready' ? 'finding your notes…' : 'loading the note model (first time only)…') : 'finding your hits…', progress: 1 });
  // musical time 0 = T0; the voice reaches us `lag` later than what it sang along to
  const x = grab(T0 - PRE + lag, T1 + POST + lag);
  chunks = [];
  const sr = ctx.sampleRate;
  const toMusic = (t: number) => t - PRE;
  const drumPads = drumPadsFor(group);
  if (o.mode === 'sample' || o.mode === 'chop') {
    // the take is exactly the pattern window (T0..T1), so it loops in time like SHIFT + pad + PLAY on the KO II
    const body = x.subarray(Math.round(PRE * sr), Math.round((PRE + (T1 - T0)) * sr));
    await keepSample(body, sr, o.mode, { group, pad, patNo, takeTicks, ts, drumPads });
    return;
  }
  let take: Take;
  if (o.mode === 'notes') {
    const notes = (await transcribe(x, sr)).map((n) => ({ ...n, start: toMusic(n.start) })).filter((n) => n.start > -PRE * 0.8 && n.start < (T1 - T0));
    take = { mode: 'notes', group, patNo, L: takeTicks, tickSec: ts, notes, hits: [], pad, drumPads };
  } else {
    const protos = V().protos;
    const hits = findHits(x, sr).map((h) => ({ ...h, t: toMusic(h.t), cls: classify(h.feat, protos) })).filter((h) => h.t > -PRE * 0.8 && h.t < (T1 - T0));
    take = { mode: 'rhythm', group, patNo, L: takeTicks, tickSec: ts, notes: [], hits, pad, drumPads };
  }
  const n = take.mode === 'notes' ? take.notes.length : take.hits.length;
  if (!n) { set({ phase: 'mic', take: null, msg: take.mode === 'notes' ? 'I heard no notes. Sing louder or closer to the mic, one clear syllable per note ("da da da").' : 'I heard no hits. Beatbox louder or closer to the mic.' }); return; }
  set({ phase: 'review', take, msg: '' });
}

// ---------- sample + chop: your voice becomes real KO II samples ----------
function wav(x: Float32Array, sr: number): File {
  const b = new ArrayBuffer(44 + x.length * 2), v = new DataView(b);
  const str = (o: number, t: string) => { for (let i = 0; i < t.length; i++) v.setUint8(o + i, t.charCodeAt(i)); };
  str(0, 'RIFF'); v.setUint32(4, 36 + x.length * 2, true); str(8, 'WAVEfmt '); v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true);
  v.setUint32(24, sr, true); v.setUint32(28, sr * 2, true); v.setUint16(32, 2, true); v.setUint16(34, 16, true); str(36, 'data'); v.setUint32(40, x.length * 2, true);
  for (let i = 0; i < x.length; i++) v.setInt16(44 + i * 2, Math.max(-1, Math.min(1, x[i])) * 32767, true);
  const d = new Date();
  return new File([b], `voice ${String(d.getHours()).padStart(2, '0')}${String(d.getMinutes()).padStart(2, '0')}.wav`, { type: 'audio/wav' });
}

/** The sung pitch of a sample (median of steady voiced frames), or null when it isn't one clear note. */
export function samplePitch(x: Float32Array, sr: number): number | null {
  const ms: number[] = [];
  const N = 2048, step = Math.round(sr * 0.02);
  const half = new Float32Array(N / 2);
  for (let a = 0; a + N < x.length; a += step) {
    for (let i = 0; i < N / 2; i++) half[i] = (x[a + 2 * i] + x[a + 2 * i + 1]) / 2;
    let r = 0; for (let i = 0; i < half.length; i++) r += half[i] * half[i];
    if (Math.sqrt(r / half.length) < 0.02) continue;
    const { f, c } = yin(half, sr / 2);
    if (f > 60 && c > 0.85) ms.push(69 + 12 * Math.log2(f / 440));
  }
  if (ms.length < 5) return null;
  ms.sort((a, b) => a - b);
  const med = ms[Math.floor(ms.length / 2)];
  const steady = ms.filter((m) => Math.abs(m - med) < 0.7).length / ms.length;
  return steady > 0.6 ? Math.round(med) : null;
}

function normalize(x: Float32Array) {
  let pk = 0; for (let i = 0; i < x.length; i++) pk = Math.max(pk, Math.abs(x[i]));
  const g = pk > 0.001 ? 0.89 / pk : 1;
  const y = new Float32Array(x.length);
  const fade = Math.min(200, x.length >> 2);
  for (let i = 0; i < x.length; i++) y[i] = x[i] * g * Math.min(1, i / 40, (x.length - i) / fade);
  return y;
}

/** Trim silence from both ends (free sampling, like the KO II threshold). */
function trimSilence(x: Float32Array, sr: number) {
  let pk = 0; for (let i = 0; i < x.length; i++) pk = Math.max(pk, Math.abs(x[i]));
  const th = Math.max(0.01, pk * 0.06);
  let a = 0, b = x.length - 1;
  while (a < b && Math.abs(x[a]) < th) a++;
  while (b > a && Math.abs(x[b]) < th * 0.5) b--;
  return x.subarray(Math.max(0, a - Math.round(sr * 0.01)), Math.min(x.length, b + Math.round(sr * 0.08)));
}

interface Ctx { group: GroupId; pad: number; patNo: number; takeTicks: number; ts: number; drumPads: Record<DrumClass, number> }
async function keepSample(raw: Float32Array, sr: number, kind: 'sample' | 'chop', c: Ctx) {
  let pk = 0; for (let i = 0; i < raw.length; i++) pk = Math.max(pk, Math.abs(raw[i]));
  if (pk < 0.01) { set({ phase: 'mic', msg: 'I heard nothing. Check the mic level (the meter) and try again.' }); return; }
  // a sample for KEYS starts where you start singing; a chop keeps the pattern window so it stays in time
  const body = normalize(kind === 'sample' ? trimSilence(raw, sr) : raw);
  const { importAudioFiles } = await import('../controller');
  const [slot] = await importAudioFiles([wav(body, sr)]);
  if (!slot) { set({ phase: 'mic', msg: 'Could not keep the sample.' }); return; }
  const frames = S().library[slot]?.frames ?? Math.round((body.length / sr) * DEVICE_SAMPLE_RATE);
  if (kind === 'sample') {
    const root = samplePitch(body, sr);
    S().edit((p) => {
      Object.assign(p.groups[c.group].pads[c.pad], { slot, trimStart: 0, trimLength: frames, pitch: 0, attack: 0, release: 255, timeMode: 0, ...(root != null ? { rootNote: root, playMode: 1 } : { rootNote: 60, playMode: 0 }) });
    });
    const { loadSlotAudio } = await import('../controller');
    void loadSlotAudio(slot);
    set({ phase: 'mic', take: null, msg: `sampled onto ${c.group.toUpperCase()}${PAD_LABELS[c.pad]} (slot ${slot})${root != null ? ` · you sang ${NOTE[root % 12]}${Math.floor(root / 12) - 1}, so KEYS plays it in tune` : ' · one-shot (no single note heard)'} · it goes to the KO II with the next save` });
    return;
  }
  // chop: cut at every hit, one pad per sound (similar sounds share a pad when there are more than 12)
  const on = findOnsets(body, sr, 0.06);
  if (!on.length) { set({ phase: 'mic', msg: 'No hits to chop. Try a beatbox or short syllables.' }); return; }
  const feats = on.map((o) => hitFeatures(body, sr, o.t));
  let groupOf = on.map((_, i) => i);
  if (on.length > 12) groupOf = cluster(feats, 12);
  const reps = new Map<number, number>(); // cluster → loudest hit
  groupOf.forEach((g, i) => { const r = reps.get(g); if (r == null || on[i].amp > on[r].amp) reps.set(g, i); });
  const order = [...reps.keys()].sort((a, b) => on[reps.get(a)!].t - on[reps.get(b)!].t);
  const slices = order.map((g) => {
    const i = reps.get(g)!;
    const t0 = Math.max(0, on[i].t - 0.004);
    const next = on.find((o) => o.t > on[i].t + 0.03);
    const t1 = next ? next.t - 0.004 : body.length / sr;
    return { start: Math.round(t0 * DEVICE_SAMPLE_RATE), len: Math.max(64, Math.min(frames - Math.round(t0 * DEVICE_SAMPLE_RATE), Math.round((t1 - t0) * DEVICE_SAMPLE_RATE))) };
  });
  const hits = on.map((o, i) => ({ t: o.t, amp: o.amp, slice: order.indexOf(groupOf[i]) }));
  const take: Take = { mode: 'chop', group: c.group, patNo: c.patNo, L: c.takeTicks, tickSec: c.ts, notes: [], hits: [], pad: c.pad, drumPads: c.drumPads, chop: { slot, slices, hits } };
  const { loadSlotAudio } = await import('../controller');
  void loadSlotAudio(slot);
  set({ phase: 'review', take, msg: '' });
}
const NOTE = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];

/** Simple k-means on hit shapes: which hits sound alike. */
function cluster(f: number[][], k: number): number[] {
  const cent = Array.from({ length: k }, (_, i) => [...f[Math.floor((i * f.length) / k)]]);
  let lab = new Array(f.length).fill(0);
  for (let it = 0; it < 12; it++) {
    lab = f.map((v) => { let b = 0, bd = Infinity; cent.forEach((c, j) => { const d = c.reduce((s, x, q) => s + (x - v[q]) ** 2, 0); if (d < bd) { bd = d; b = j; } }); return b; });
    cent.forEach((c, j) => { const m = f.filter((_, i) => lab[i] === j); if (m.length) for (let q = 0; q < c.length; q++) c[q] = m.reduce((s, v) => s + v[q], 0) / m.length; });
  }
  return lab;
}

/** Which pad of the group plays kick / snare / hat (by sound name), editable in the window. */
export function drumPadsFor(g: GroupId): Record<DrumClass, number> {
  const s = S();
  const pads = s.project.groups[g].pads;
  const find = (re: RegExp, def: number) => { const i = pads.findIndex((p) => p.slot && re.test((s.library[p.slot]?.name ?? '').toLowerCase())); return i >= 0 ? i : def; };
  const saved = (() => { try { return JSON.parse(ls.get(`ko2-beatbox-pads-${g}`) ?? 'null'); } catch { return null; } })();
  const pick = (res: RegExp[], def: number) => { for (const re of res) { const i = find(re, -1); if (i >= 0) return i; } return def; };
  return saved ?? { kick: pick([/kick|\bbd\b/, /808/], 9), snare: pick([/snare|\bsd\b/, /clap/, /rim/], 10), hat: pick([/^(?!.*open).*(hat|\bhh\b)/, /hat|shaker/], 11) };
}
export function setDrumPad(g: GroupId, c: DrumClass, pad: number) {
  const t = V().take;
  const next = { ...(t?.drumPads ?? drumPadsFor(g)), [c]: pad };
  ls.set(`ko2-beatbox-pads-${g}`, JSON.stringify(next));
  if (t) set({ take: { ...t, drumPads: next } });
}

export interface PlaceOpts { correct: number; inKey: boolean; octave: number }
/** The take as KO II notes, with timing correct / key / octave applied. */
export function takeNotes(t: Take, o: PlaceOpts): Note[] {
  const s = S();
  const steps = SCALES[s.scale]?.steps ?? SCALES[0].steps;
  const out: Note[] = [];
  const used = new Set<string>();
  if (t.mode === 'notes') {
    for (const n of t.notes) {
      const tick = placeTick(n.start, t.tickSec, TICKS_PER_STEP, o.correct, t.L);
      const raw = n.midi + 12 * o.octave;
      const note = Math.max(0, Math.min(127, o.inKey ? snapToScale(raw, steps, s.keyRoot) : Math.round(raw)));
      const durT = n.dur / t.tickSec;
      const dur = Math.max(6, Math.round(durT + (Math.max(TICKS_PER_STEP, Math.round(durT / TICKS_PER_STEP) * TICKS_PER_STEP) - durT) * o.correct));
      const k = `${tick}`;
      if (used.has(k)) continue;
      used.add(k);
      out.push({ tick, pad: t.pad, note, velocity: Math.round(70 + 55 * Math.min(1, n.amp * 1.4)), duration: Math.min(dur, t.L), flag: 0 });
    }
  } else if (t.mode === 'chop' && t.chop) {
    for (const h of t.chop.hits) {
      const pad = h.slice;
      const tick = placeTick(h.t, t.tickSec, TICKS_PER_STEP, o.correct, t.L);
      const k = `${pad}:${tick}`;
      if (used.has(k)) continue;
      used.add(k);
      const sl = t.chop.slices[h.slice];
      out.push({ tick, pad, note: 60, velocity: Math.round(70 + 57 * Math.min(1, h.amp)), duration: Math.max(TICKS_PER_STEP, Math.round(sl.len / DEVICE_SAMPLE_RATE / t.tickSec)), flag: 0 });
    }
  } else {
    for (const h of t.hits) {
      const pad = t.drumPads[h.cls];
      const tick = placeTick(h.t, t.tickSec, TICKS_PER_STEP, o.correct, t.L);
      const k = `${pad}:${tick}`;
      if (used.has(k)) continue;
      used.add(k);
      out.push({ tick, pad, note: 60, velocity: Math.round(60 + 67 * Math.min(1, h.amp)), duration: TICKS_PER_STEP, flag: 0 });
    }
  }
  return out.sort((a, b) => a.tick - b.tick);
}

/** Put the take into the pattern (one undo step). Replaces what those pads had. */
export function applyTake(t: Take, o: PlaceOpts, replaceUndo: boolean) {
  const s = S();
  if (replaceUndo) s.undoEdit();
  const notes = takeNotes(t, o);
  const pads = new Set(t.mode === 'notes' ? [t.pad] : t.mode === 'chop' ? Array.from({ length: 12 }, (_, i) => i) : DRUM_CLASSES.map((c) => t.drumPads[c]));
  S().edit((p) => {
    if (t.mode === 'chop' && t.chop) {
      // like CHOP on the KO II: the group's pads become the slices (pad 1 = first slice)
      t.chop.slices.forEach((sl, i) => Object.assign(p.groups[t.group].pads[i], { slot: t.chop!.slot, trimStart: sl.start, trimLength: sl.len, pitch: 0, rootNote: 60, playMode: 0, attack: 0, release: 255, timeMode: 0 }));
    }
    const pat = p.groups[t.group].patterns[t.patNo] ?? { bars: Math.round(t.L / barTicks()), notes: [], auto: [], extra: [] };
    const bars = Math.max(pat.bars, Math.round(t.L / barTicks(p.scenes[Math.min(s.scene, p.scenes.length - 1)])));
    pat.bars = bars;
    pat.notes = [...pat.notes.filter((n) => !pads.has(n.pad)), ...notes].sort((a, b) => a.tick - b.tick).slice(0, 255);
    p.groups[t.group].patterns[t.patNo] = pat;
    if (t.mode === 'notes' && p.groups[t.group].pads[t.pad].playMode === 0) p.groups[t.group].pads[t.pad].playMode = 1; // pitches need KEY mode
  });
  return notes.length;
}

// ---------- training your beatbox sounds ----------
export async function train(c: DrumClass) {
  if (!(await openMic())) return;
  const ctx = mic!.ctx;
  set({ phase: 'train', msg: `make your ${c} sound 4 times, one per count`, countdown: 4 });
  const t0 = ctx.currentTime + 0.8, gap = 0.6;
  chunks = []; recording = true;
  await waitUntil(ctx, t0 + 4 * gap + 0.4, () => set({ countdown: Math.max(0, 4 - Math.floor((ctx.currentTime - t0) / gap)) }));
  recording = false;
  const x = grab(t0 - 0.3, t0 + 4 * gap + 0.4);
  chunks = [];
  const sr = ctx.sampleRate;
  const hits = findOnsets(x, sr, 0.15).map((h) => hitFeatures(x, sr, h.t));
  if (hits.length < 2) { set({ phase: 'mic', msg: `I didn't hear your ${c}. Try again a bit louder.` }); return; }
  const protos = { ...V().protos, [c]: hits.slice(0, 6) };
  ls.set(LS.protos, JSON.stringify(protos));
  set({ phase: 'mic', protos, msg: `${c} learned (${Math.min(6, hits.length)} hits).` });
}
export function forgetTraining() { ls.set(LS.protos, '{}'); set({ protos: {}, msg: 'back to the default sounds' }); }
export const endReview = () => set({ phase: 'mic', take: null });
