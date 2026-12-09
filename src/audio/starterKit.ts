// A small synthesized drum kit so the app makes sound offline, before any
// device or sample is loaded. Rendered at the device rate, stored like any
// other local-only sample.
import { DEVICE_SAMPLE_RATE } from '../device/ko2';
import { audioBufferToPcm } from './pcm';

type Voice = (ctx: OfflineAudioContext) => void;

const noise = (ctx: OfflineAudioContext, secs: number) => {
  const b = ctx.createBuffer(1, Math.ceil(secs * ctx.sampleRate), ctx.sampleRate);
  const d = b.getChannelData(0);
  let seed = 1234567;
  for (let i = 0; i < d.length; i++) {
    seed = (seed * 16807) % 2147483647;
    d[i] = (seed / 2147483647) * 2 - 1;
  }
  const s = ctx.createBufferSource();
  s.buffer = b;
  return s;
};

const env = (ctx: OfflineAudioContext, peak: number, decay: number, attack = 0.001) => {
  const g = ctx.createGain();
  g.gain.setValueAtTime(0, 0);
  g.gain.linearRampToValueAtTime(peak, attack);
  g.gain.exponentialRampToValueAtTime(0.0001, attack + decay);
  return g;
};

const KIT: { name: string; secs: number; make: Voice }[] = [
  { name: 'syn kick', secs: 0.6, make: (c) => {
    const o = c.createOscillator(); o.frequency.setValueAtTime(150, 0); o.frequency.exponentialRampToValueAtTime(42, 0.12);
    o.connect(env(c, 1, 0.5)).connect(c.destination); o.start(0); } },
  { name: 'syn snare', secs: 0.35, make: (c) => {
    const n = noise(c, 0.35); const f = c.createBiquadFilter(); f.type = 'highpass'; f.frequency.value = 1200;
    n.connect(f).connect(env(c, 0.7, 0.2)).connect(c.destination); n.start(0);
    const o = c.createOscillator(); o.frequency.setValueAtTime(220, 0); o.frequency.exponentialRampToValueAtTime(160, 0.08);
    o.connect(env(c, 0.5, 0.12)).connect(c.destination); o.start(0); } },
  { name: 'syn hat', secs: 0.12, make: (c) => {
    const n = noise(c, 0.12); const f = c.createBiquadFilter(); f.type = 'highpass'; f.frequency.value = 7000;
    n.connect(f).connect(env(c, 0.6, 0.06)).connect(c.destination); n.start(0); } },
  { name: 'syn open hat', secs: 0.5, make: (c) => {
    const n = noise(c, 0.5); const f = c.createBiquadFilter(); f.type = 'highpass'; f.frequency.value = 6500;
    n.connect(f).connect(env(c, 0.5, 0.4)).connect(c.destination); n.start(0); } },
  { name: 'syn clap', secs: 0.4, make: (c) => {
    const f = c.createBiquadFilter(); f.type = 'bandpass'; f.frequency.value = 1500; f.Q.value = 0.8; f.connect(c.destination);
    [0, 0.012, 0.024].forEach((t) => { const n = noise(c, 0.4); const g = c.createGain(); g.gain.setValueAtTime(0, 0); g.gain.setValueAtTime(0.9, t); g.gain.exponentialRampToValueAtTime(0.001, t + (t === 0.024 ? 0.3 : 0.01)); n.connect(g).connect(f); n.start(0); }); } },
  { name: 'syn rim', secs: 0.1, make: (c) => {
    const o = c.createOscillator(); o.type = 'triangle'; o.frequency.value = 1700; o.connect(env(c, 0.6, 0.04)).connect(c.destination); o.start(0); } },
  { name: 'syn tom', secs: 0.5, make: (c) => {
    const o = c.createOscillator(); o.frequency.setValueAtTime(180, 0); o.frequency.exponentialRampToValueAtTime(90, 0.3);
    o.connect(env(c, 0.8, 0.4)).connect(c.destination); o.start(0); } },
  { name: 'syn cowbell', secs: 0.4, make: (c) => {
    const g = env(c, 0.35, 0.3); const f = c.createBiquadFilter(); f.type = 'bandpass'; f.frequency.value = 800; g.connect(f).connect(c.destination);
    [540, 800].forEach((hz) => { const o = c.createOscillator(); o.type = 'square'; o.frequency.value = hz; o.connect(g); o.start(0); }); } },
  { name: 'syn bass', secs: 1.2, make: (c) => {
    const o = c.createOscillator(); o.type = 'sawtooth'; o.frequency.value = 65.4; const f = c.createBiquadFilter(); f.type = 'lowpass';
    f.frequency.setValueAtTime(1200, 0); f.frequency.exponentialRampToValueAtTime(180, 0.6);
    o.connect(f).connect(env(c, 0.6, 1.1, 0.005)).connect(c.destination); o.start(0); } },
  { name: 'syn chord', secs: 1.5, make: (c) => {
    const g = env(c, 0.25, 1.4, 0.01); g.connect(c.destination);
    [261.6, 311.1, 392, 466.2].forEach((hz) => { const o = c.createOscillator(); o.type = 'triangle'; o.frequency.value = hz; o.connect(g); o.start(0); }); } },
  { name: 'syn blip', secs: 0.3, make: (c) => {
    const o = c.createOscillator(); o.type = 'square'; o.frequency.value = 880; const f = c.createBiquadFilter(); f.frequency.value = 3000;
    o.connect(f).connect(env(c, 0.3, 0.2)).connect(c.destination); o.start(0); } },
  { name: 'syn zap', secs: 0.4, make: (c) => {
    const o = c.createOscillator(); o.type = 'sawtooth'; o.frequency.setValueAtTime(2000, 0); o.frequency.exponentialRampToValueAtTime(80, 0.3);
    o.connect(env(c, 0.4, 0.35)).connect(c.destination); o.start(0); } },
];

export const STARTER_FIRST_SLOT = 988;

export async function renderStarterKit() {
  const out: { slot: number; name: string; pcm: Uint8Array; frames: number }[] = [];
  for (let i = 0; i < KIT.length; i++) {
    const k = KIT[i];
    const ctx = new OfflineAudioContext(1, Math.ceil(k.secs * DEVICE_SAMPLE_RATE), DEVICE_SAMPLE_RATE);
    k.make(ctx);
    const buf = await ctx.startRendering();
    out.push({ slot: STARTER_FIRST_SLOT + i, name: k.name, pcm: audioBufferToPcm(buf), frames: buf.length });
  }
  return out;
}
