// Reads a reference track in the browser (no upload, no AI): tempo, key, the drum groove
// (where kick / snare / hats land in a bar), energy and brightness. Used by ask to make
// patterns "like this track".

export interface Reference {
  name: string;
  seconds: number;
  bpm: number;
  root: number; // 0 = C … 11 = B
  minor: boolean;
  keyConf: number; // 0..1
  kick: number[]; // 16 steps, 0..1 how often a hit lands there
  snare: number[];
  hat: number[];
  swing: number; // 0..1 off-beat 16ths late
  energy: number; // 0..1
  bright: number; // 0..1
  busy: number; // 0..1 how many 16ths have hits
  genre: string; // closest generator style
  feel: string; // short words: four on the floor, half-time…
}

const NOTE = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
export const keyName = (r: Reference) => `${NOTE[r.root]} ${r.minor ? 'minor' : 'major'}`;

const SR = 11025;
const HOP = 128; // ~11.6 ms per frame

async function render(buf: AudioBuffer, from: number, len: number, filter?: (ctx: OfflineAudioContext) => AudioNode[]): Promise<Float32Array> {
  const ctx = new OfflineAudioContext(1, Math.ceil(len * SR), SR);
  const src = ctx.createBufferSource();
  src.buffer = buf;
  let node: AudioNode = src;
  for (const f of filter?.(ctx) ?? []) { node.connect(f); node = f; }
  node.connect(ctx.destination);
  src.start(0, from, len);
  return (await ctx.startRendering()).getChannelData(0);
}

const biq = (ctx: OfflineAudioContext, type: BiquadFilterType, f: number, q = 0.7) => { const b = ctx.createBiquadFilter(); b.type = type; b.frequency.value = f; b.Q.value = q; return b; };

/** Onset strength per frame: rise of the frame energy (log), half-wave rectified. */
function onsets(x: Float32Array): Float32Array {
  const n = Math.floor(x.length / HOP);
  const e = new Float32Array(n);
  for (let i = 0; i < n; i++) { let s = 0; for (let k = 0; k < HOP; k++) { const v = x[i * HOP + k]; s += v * v; } e[i] = Math.log(1e-6 + s / HOP); }
  const o = new Float32Array(n);
  for (let i = 1; i < n; i++) o[i] = Math.max(0, e[i] - e[i - 1]);
  // remove a local mean so steady noise doesn't count
  const w = 16, out = new Float32Array(n);
  let acc = 0;
  for (let i = 0; i < n; i++) { acc += o[i]; if (i >= w) acc -= o[i - w]; out[i] = Math.max(0, o[i] - acc / Math.min(i + 1, w)); }
  return out;
}

function tempo(o: Float32Array): number {
  const fps = SR / HOP;
  let best = 120, bestS = -1;
  for (let bpm = 70; bpm <= 180; bpm += 0.5) {
    const lag = (60 / bpm) * fps;
    let s = 0;
    for (const m of [1, 2, 4]) {
      const L = lag * m; const l0 = Math.floor(L), fr = L - l0;
      let c = 0;
      for (let i = 0; i + l0 + 1 < o.length; i++) c += o[i] * (o[i + l0] * (1 - fr) + o[i + l0 + 1] * fr);
      s += c / m;
    }
    // mild preference for the usual dance range
    s *= bpm >= 85 && bpm <= 160 ? 1 : 0.9;
    if (s > bestS) { bestS = s; best = bpm; }
  }
  return best;
}

export function fft(re: Float64Array, im: Float64Array) {
  const n = re.length;
  for (let i = 1, j = 0; i < n; i++) { let b = n >> 1; for (; j & b; b >>= 1) j ^= b; j ^= b; if (i < j) { [re[i], re[j]] = [re[j], re[i]]; [im[i], im[j]] = [im[j], im[i]]; } }
  for (let len = 2; len <= n; len <<= 1) {
    const a = (-2 * Math.PI) / len, wr = Math.cos(a), wi = Math.sin(a);
    for (let i = 0; i < n; i += len) {
      let cr = 1, ci = 0;
      for (let k = 0; k < len / 2; k++) {
        const ur = re[i + k], ui = im[i + k];
        const vr = re[i + k + len / 2] * cr - im[i + k + len / 2] * ci, vi = re[i + k + len / 2] * ci + im[i + k + len / 2] * cr;
        re[i + k] = ur + vr; im[i + k] = ui + vi; re[i + k + len / 2] = ur - vr; im[i + k + len / 2] = ui - vi;
        const t = cr * wr - ci * wi; ci = cr * wi + ci * wr; cr = t;
      }
    }
  }
}

/** Pitch-class energy and brightness from 4096-point frames. */
function chroma(x: Float32Array): { pc: number[]; bright: number } {
  const N = 4096, pc = new Array(12).fill(0);
  let cen = 0, cnt = 0;
  for (let s = 0; s + N <= x.length; s += N * 2) {
    const re = new Float64Array(N), im = new Float64Array(N);
    for (let i = 0; i < N; i++) re[i] = x[s + i] * (0.5 - 0.5 * Math.cos((2 * Math.PI * i) / N));
    fft(re, im);
    let num = 0, den = 0;
    for (let k = 1; k < N / 2; k++) {
      const f = (k * SR) / N, m = Math.hypot(re[k], im[k]);
      num += f * m; den += m;
      if (f < 60 || f > 2000) continue;
      const p = Math.round(12 * Math.log2(f / 440)) + 69;
      pc[((p % 12) + 12) % 12] += Math.sqrt(m);
    }
    if (den) { cen += num / den; cnt++; }
  }
  return { pc, bright: Math.min(1, cnt ? cen / cnt / 2500 : 0.5) };
}

const MAJ = [6.35, 2.23, 3.48, 2.33, 4.38, 4.09, 2.52, 5.19, 2.39, 3.66, 2.29, 2.88];
const MIN = [6.33, 2.68, 3.52, 5.38, 2.6, 3.53, 2.54, 4.75, 3.98, 2.69, 3.34, 3.17];
function corr(a: number[], b: number[]) {
  const ma = a.reduce((s, v) => s + v, 0) / 12, mb = b.reduce((s, v) => s + v, 0) / 12;
  let n = 0, da = 0, db = 0;
  for (let i = 0; i < 12; i++) { n += (a[i] - ma) * (b[i] - mb); da += (a[i] - ma) ** 2; db += (b[i] - mb) ** 2; }
  return n / Math.sqrt(da * db || 1);
}
function key(pc: number[]) {
  const all: { root: number; minor: boolean; r: number }[] = [];
  for (let r = 0; r < 12; r++) for (const minor of [false, true]) all.push({ root: r, minor, r: corr(pc, (minor ? MIN : MAJ).map((_, i) => (minor ? MIN : MAJ)[(i - r + 12) % 12])) });
  all.sort((a, b) => b.r - a.r);
  return { ...all[0], conf: Math.max(0, Math.min(1, (all[0].r - all[1].r) * 8 + all[0].r * 0.5)) };
}

/** Average onset strength at each 16th of the bar (bar start = strongest low-end beat). */
function grid(o: Float32Array, bpm: number, phase: number, swingLag = 0): number[] {
  const fps = SR / HOP, step = (60 / bpm / 4) * fps;
  const g = new Array(16).fill(0), n = new Array(16).fill(0);
  for (let k = 0; ; k++) {
    const pos = phase + k * step + (k % 2 ? swingLag : 0);
    const i = Math.round(pos);
    if (i + 2 >= o.length) break;
    if (i < 2) continue;
    const v = Math.max(o[i - 1], o[i], o[i + 1], o[i + 2]);
    g[k % 16] += v; n[k % 16]++;
  }
  const out = g.map((v, i) => (n[i] ? v / n[i] : 0));
  const mx = Math.max(...out) || 1;
  return out.map((v) => +(v / mx).toFixed(2));
}

function phaseOf(o: Float32Array, bpm: number, sub = 1): number {
  const fps = SR / HOP, beat = (60 / bpm) * fps * sub;
  let best = 0, bestS = -1;
  for (let ph = 0; ph < beat; ph += 0.5) {
    let s = 0;
    for (let t = ph; t < o.length - 1; t += beat) s += o[Math.round(t)];
    if (s > bestS) { bestS = s; best = ph; }
  }
  return best;
}

function guessGenre(bpm: number, kick: number[], snare: number[], hat: number[], swing: number): { genre: string; feel: string } {
  const on = (a: number[], i: number) => a[i] > 0.5;
  const four = [0, 4, 8, 12].every((i) => on(kick, i));
  const half = on(snare, 8) && !on(snare, 4) && !on(snare, 12);
  const back = on(snare, 4) && on(snare, 12);
  const offHat = [2, 6, 10, 14].filter((i) => on(hat, i)).length >= 3;
  const feel = [four ? 'four on the floor' : half ? 'half-time snare' : back ? 'backbeat on 2 and 4' : 'broken beat', offHat ? 'off-beat hats' : '', swing > 0.25 ? 'swung 16ths' : ''].filter(Boolean).join(', ');
  let genre = 'house';
  if (bpm >= 160) genre = four ? 'footwork' : 'dnb';
  else if (half && bpm >= 130) genre = bpm > 141 ? 'drill' : 'trap';
  else if (four) genre = bpm >= 128 ? 'techno' : swing > 0.25 ? 'deephouse' : bpm < 116 ? 'disco' : 'house';
  else if (bpm < 100) genre = swing > 0.25 ? (bpm < 85 ? 'lofi' : 'boombap') : 'dembow';
  else if (swing > 0.3 && bpm >= 125) genre = 'ukg';
  else genre = 'breaks';
  return { genre, feel };
}

export async function analyzeTrack(file: File): Promise<Reference> {
  const ac = new (window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext)();
  const buf = await ac.decodeAudioData(await file.arrayBuffer());
  void ac.close();
  // up to 60 s from the middle of the track (skips most intros)
  const len = Math.min(60, buf.duration);
  const from = Math.max(0, Math.min(buf.duration - len, buf.duration * 0.35));
  const [full, low, mid, high] = await Promise.all([
    render(buf, from, len),
    render(buf, from, len, (c) => [biq(c, 'lowpass', 120), biq(c, 'lowpass', 120)]),
    render(buf, from, len, (c) => [biq(c, 'bandpass', 1800, 0.8)]),
    render(buf, from, len, (c) => [biq(c, 'highpass', 5000)]),
  ]);
  const oFull = onsets(full), oLow = onsets(low), oMid = onsets(mid), oHigh = onsets(high);
  let bpm = tempo(oFull.map((v, i) => v + oLow[i]));
  if (bpm < 85) bpm *= 2; else if (bpm > 175) bpm /= 2;
  // bar start: the beat phase where the low end hits hardest
  const fps = SR / HOP, beatF = (60 / bpm) * fps;
  const ph0 = phaseOf(oLow, bpm);
  // pick which of the 4 beats is the downbeat: the kick is usually strongest on beat 1
  let ph = ph0, bestS = -1;
  for (let b = 0; b < 4; b++) { const p = ph0 + b * beatF; const s = grid(oLow, bpm, p)[0] + grid(oMid, bpm, p)[4] + grid(oMid, bpm, p)[12]; if (s > bestS) { bestS = s; ph = p; } }
  ph = ph % (beatF * 4);
  // swing: how late the off-beat 16ths land (try 0..45% of a 16th)
  const step = beatF / 4;
  let swing = 0, sw = -1;
  for (let s = 0; s <= 0.45; s += 0.05) { const g = grid(oHigh, bpm, ph, s * step); const v = [1, 3, 5, 7, 9, 11, 13, 15].reduce((a, i) => a + g[i], 0); if (v > sw + 0.05) { sw = v; swing = s; } }
  const kick = grid(oLow, bpm, ph), snare0 = grid(oMid, bpm, ph), hat0 = grid(oHigh, bpm, ph, swing * step);
  // the bands bleed into each other: kick clicks and hats show up weaker in the snare band,
  // and claps / snares show up in the hat band
  const norm = (a: number[]) => { const m = Math.max(...a) || 1; return a.map((v) => +(v / m).toFixed(2)); };
  const snare = snare0.map((v) => (v >= 0.6 ? v : +(v * 0.5).toFixed(2)));
  const hat = norm(hat0.map((v, i) => Math.max(0, v - 0.6 * (snare0[i] >= 0.6 ? snare0[i] : 0))));
  const { pc, bright } = chroma(full);
  const k = key(pc);
  let rms = 0; for (let i = 0; i < full.length; i++) rms += full[i] * full[i];
  rms = Math.sqrt(rms / full.length);
  const busy = [...kick, ...snare, ...hat].filter((v) => v > 0.5).length / 48;
  const swing01 = +(swing / 0.45).toFixed(2);
  const { genre, feel } = guessGenre(bpm, kick, snare, hat, swing01);
  return {
    name: file.name.replace(/\.[^.]+$/, ''), seconds: Math.round(buf.duration), bpm: Math.round(bpm * 2) / 2,
    root: k.root, minor: k.minor, keyConf: +k.conf.toFixed(2), kick, snare, hat, swing: swing01,
    energy: +Math.min(1, rms * 5).toFixed(2), bright: +bright.toFixed(2), busy: +busy.toFixed(2), genre, feel,
  };
}

/** One line for the AI and the ask window. */
export function describeRef(r: Reference): string {
  const steps = (a: number[]) => a.map((v) => (v > 0.6 ? 'X' : v > 0.35 ? 'x' : '.')).join('');
  return `Reference track "${r.name}": ${r.bpm} BPM, ${keyName(r)}${r.keyConf < 0.3 ? ' (unsure)' : ''}, closest style ${r.genre}, ${r.feel || 'no clear groove'}; ` +
    `energy ${r.energy}, brightness ${r.bright} (0 dark … 1 bright), busy ${r.busy}, swing ${r.swing}. ` +
    `Drum groove per 16th (X strong, x some): kick ${steps(r.kick)} snare ${steps(r.snare)} hats ${steps(r.hat)}.`;
}
