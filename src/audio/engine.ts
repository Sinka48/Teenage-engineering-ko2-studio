// Web Audio playback of a KO II project: pads, patterns, scenes and song,
// the four group faders, the master FX, the output compressor and sidechain.
// It follows the device's model; the sound is close to the KO II, not identical.
import {
  barTicks, FX_TYPES, GROUP_IDS, GroupId, MasterFx, Pad, Pattern, PPQN, Project, Scene, TICKS_PER_BAR,
} from '../format/project';

export type PlayMode = 'scene' | 'song';
export interface PlayState { playing: boolean; mode: PlayMode; sceneIndex: number; songIndex: number; tick: number; sceneTicks: number }

interface Voice { src: AudioBufferSourceNode; gain: GainNode; group: GroupId; pad: number; start: number; offset: number; rate: number; held: boolean; release: number }

interface Bus { input: GainNode; hpf: BiquadFilterNode; lpf: BiquadFilterNode; pan: StereoPannerNode; duck: GainNode; send: GainNode }

// Fader parameter indices (same as the device).
export const F = { LVL: 0, PTC: 1, TIM: 2, LPF: 3, HPF: 4, FX: 5, ATK: 6, REL: 7, PAN: 8, TUNE: 9, VEL: 10, MOD: 11 } as const;

export class Engine {
  ctx: AudioContext | null = null;
  master!: GainNode;
  private mix!: GainNode;
  private outComp!: DynamicsCompressorNode;
  private fxIn!: GainNode;
  private fxOut!: GainNode;
  private fxNodes: AudioNode[] = [];
  private fxKey = '';
  private buses = {} as Record<GroupId, Bus>;
  buffers = new Map<number, AudioBuffer>();
  private reversed = new Map<number, AudioBuffer>();
  private voices = new Map<string, Voice>();
  private voiceSeq = 0;
  private timer: ReturnType<typeof setInterval> | null = null;
  private getProject: () => Project;
  mutes = new Set<GroupId>();
  /** pads that should not play from the pattern (pad mute / solo) */
  padSilent: (g: GroupId, pad: number) => boolean = () => false;
  state: PlayState = { playing: false, mode: 'scene', sceneIndex: 0, songIndex: 0, tick: 0, sceneTicks: TICKS_PER_BAR };
  onState?: (s: PlayState) => void;
  onHit?: (group: GroupId, pad: number) => void;
  /** Metronome level 0..1 (TEMPO mode, knob Y). */
  metronome = 0;
  /** 0..100: delays notes on off-beat 16ths by up to half a 16th (KO II SWING). */
  swing = 0;
  /** false = don't make sound here (the KO II plays from MIDI clock instead). */
  local = true;
  /** MIDI realtime out: called with a status byte and the ctx time it belongs to. */
  clockOut?: (byte: number, when: number) => void;
  /** Live fader overrides while a fader is being moved (group -> param -> 0..1). */
  live: Partial<Record<GroupId, Record<number, number>>> = {};

  private sceneStart = 0;
  private scheduledUntil = 0;
  private uiRaf = 0;

  constructor(getProject: () => Project) {
    this.getProject = getProject;
  }

  ensure() {
    if (!this.ctx) {
      const ctx = (this.ctx = new AudioContext({ latencyHint: 'interactive' }));
      this.master = ctx.createGain();
      this.master.gain.value = 0.8;
      this.outComp = ctx.createDynamicsCompressor();
      this.mix = ctx.createGain();
      this.fxIn = ctx.createGain();
      this.fxOut = ctx.createGain();
      this.mix.connect(this.outComp).connect(this.master).connect(ctx.destination);
      this.fxOut.connect(this.mix);
      for (const g of GROUP_IDS) {
        const b: Bus = {
          input: ctx.createGain(), hpf: ctx.createBiquadFilter(), lpf: ctx.createBiquadFilter(),
          pan: ctx.createStereoPanner(), duck: ctx.createGain(), send: ctx.createGain(),
        };
        b.hpf.type = 'highpass'; b.hpf.frequency.value = 10;
        b.lpf.type = 'lowpass'; b.lpf.frequency.value = 20000;
        b.send.gain.value = 0;
        b.input.connect(b.hpf).connect(b.lpf).connect(b.pan).connect(b.duck);
        b.duck.connect(this.mix);
        b.duck.connect(b.send).connect(this.fxIn);
        this.buses[g] = b;
      }
      this.applyMix();
    }
    if (this.ctx.state === 'suspended') void this.ctx.resume();
    return this.ctx;
  }

  setBuffer(slot: number, buf: AudioBuffer) {
    this.buffers.set(slot, buf);
    this.reversed.delete(slot);
  }

  private tickSec() {
    return 60 / (this.getProject().bpm * PPQN);
  }

  // ------------------------------------------------------------ faders

  /** Fader value for a group/param at a pattern-local tick: live move > recorded move > resting position. -1 = untouched. */
  faderValue(group: GroupId, param: number, pat?: Pattern, tick = -1) {
    const live = this.live[group]?.[param];
    if (live != null) return live;
    if (pat && tick >= 0) {
      let v = -1;
      for (const a of pat.auto) if (a.param === param && a.tick <= tick) v = a.value / 32767;
      if (v >= 0) return v;
    }
    return this.getProject().faders?.base[group]?.[param] ?? -1;
  }

  /** Apply the bus-level fader params (LVL, LPF, HPF, FX, PAN) for a group at a time. */
  private applyBus(group: GroupId, when: number, pat?: Pattern, tick = -1) {
    const b = this.buses[group];
    if (!b) return;
    const val = (k: number) => this.faderValue(group, k, pat, tick);
    const lvl = val(F.LVL), lpf = val(F.LPF), hpf = val(F.HPF), fx = val(F.FX), pan = val(F.PAN);
    const t = Math.max(when, this.ctx!.currentTime);
    b.input.gain.setTargetAtTime(this.mutes.has(group) ? 0 : lvl < 0 ? 1 : lvl * lvl, t, 0.01);
    b.lpf.frequency.setTargetAtTime(lpf < 0 ? 20000 : 40 * Math.pow(2, lpf * 9), t, 0.01);
    b.hpf.frequency.setTargetAtTime(hpf < 0 ? 10 : 10 * Math.pow(2, hpf * 10), t, 0.01);
    b.send.gain.setTargetAtTime(fx < 0 ? 0 : fx, t, 0.01);
    b.pan.pan.setTargetAtTime(pan < 0 ? 0 : (pan - 0.5) * 2, t, 0.01);
  }

  /** Re-apply resting faders + FX + output settings (call after edits). */
  applyMix() {
    if (!this.ctx) return;
    for (const g of GROUP_IDS) this.applyBus(g, this.ctx.currentTime, this.state.playing ? this.patternOf(g) : undefined, this.state.playing ? this.localTick(g) : -1);
    this.applyFx(this.getProject().fx);
  }

  private patternOf(g: GroupId) {
    const p = this.getProject();
    const sc = this.currentScene();
    return p.groups[g].patterns[sc.patterns[GROUP_IDS.indexOf(g)]];
  }

  private localTick(g: GroupId) {
    const pat = this.patternOf(g);
    if (!pat) return 0;
    return this.state.tick % (pat.bars * barTicks(this.currentScene()));
  }

  // ------------------------------------------------------------ master FX

  private applyFx(fx?: MasterFx) {
    const ctx = this.ctx!;
    // output compressor: drive pushes the level in and the threshold down; speed = faster attack/release
    const drive = fx?.outDrive ?? 0, speed = fx?.outSpeed ?? 0.5;
    this.outComp.threshold.value = -drive * 30;
    this.outComp.ratio.value = 1 + drive * 7;
    this.outComp.attack.value = 0.003 + (1 - speed) * 0.05;
    this.outComp.release.value = 0.05 + (1 - speed) * 0.5;
    this.mix.gain.value = 1 + drive;

    const type = fx?.type ?? 0;
    const x = fx ? fx.x[type - 1] ?? 0.5 : 0.5;
    const y = fx ? fx.y[type - 1] ?? 0.5 : 0.5;
    const key = `${type}`;
    if (key !== this.fxKey) {
      this.fxNodes.forEach((n) => n.disconnect());
      this.fxIn.disconnect();
      this.fxNodes = [];
      this.fxKey = key;
      if (type === 0) return;
      this.fxNodes = this.buildFx(FX_TYPES[type]);
      this.fxIn.connect(this.fxNodes[0]);
      this.fxNodes[this.fxNodes.length - 1].connect(this.fxOut);
    }
    if (type) this.tuneFx(FX_TYPES[type], x, y, ctx);
  }

  private buildFx(kind: string): AudioNode[] {
    const ctx = this.ctx!;
    if (kind === 'delay') {
      const d = ctx.createDelay(2), fb = ctx.createGain(), tone = ctx.createBiquadFilter();
      tone.type = 'lowpass'; tone.frequency.value = 5000;
      d.connect(tone).connect(fb).connect(d);
      registerInner(d, { fb });
      const out = ctx.createGain();
      tone.connect(out);
      return [d, out];
    }
    if (kind === 'reverb') {
      const c = ctx.createConvolver(), color = ctx.createBiquadFilter();
      color.type = 'lowshelf';
      c.connect(color);
      return [c, color];
    }
    if (kind === 'distortion') {
      const pre = ctx.createGain(), ws = ctx.createWaveShaper(), color = ctx.createBiquadFilter();
      ws.oversample = '2x'; color.type = 'peaking'; color.Q.value = 2;
      pre.connect(ws).connect(color);
      registerInner(pre, { ws });
      return [pre, color];
    }
    if (kind === 'chorus') {
      const d = ctx.createDelay(0.05), lfo = ctx.createOscillator(), depth = ctx.createGain(), fb = ctx.createGain(), out = ctx.createGain();
      d.delayTime.value = 0.015; depth.gain.value = 0.004;
      lfo.connect(depth).connect(d.delayTime); lfo.start();
      d.connect(fb).connect(d); d.connect(out);
      registerInner(d, { fb, lfo });
      return [d, out];
    }
    if (kind === 'filter') {
      const f = ctx.createBiquadFilter();
      return [f];
    }
    const comp = ctx.createDynamicsCompressor(), makeup = ctx.createGain();
    comp.connect(makeup);
    return [comp, makeup];
  }

  private tuneFx(kind: string, x: number, y: number, ctx: AudioContext) {
    const n = this.fxNodes;
    if (kind === 'delay') {
      (n[0] as DelayNode).delayTime.value = 0.03 + x * 1.2;
      // feedback gain lives inside the loop: delay -> tone -> fb -> delay
      const fb = findGain(n[0]);
      if (fb) fb.gain.value = Math.min(0.92, y * 0.95);
    } else if (kind === 'reverb') {
      const c = n[0] as ConvolverNode;
      const len = Math.round(x * 20) / 20;
      if ((c as unknown as { _len?: number })._len !== len) { c.buffer = impulse(ctx, 0.3 + len * 5); (c as unknown as { _len?: number })._len = len; }
      const color = n[1] as BiquadFilterNode;
      color.frequency.value = 500; color.gain.value = (0.5 - y) * 18;
    } else if (kind === 'distortion') {
      (n[0] as GainNode).gain.value = 1 + x * 30;
      const ws = findShaper(n[0]);
      if (ws) ws.curve = shaperCurve(x);
      const color = n[1] as BiquadFilterNode;
      color.frequency.value = 200 * Math.pow(2, y * 6); color.gain.value = 8;
    } else if (kind === 'chorus') {
      const d = n[0] as DelayNode;
      const lfo = findOsc(d);
      if (lfo) lfo.frequency.value = 0.1 + x * 6;
      const fb = findGain(d);
      if (fb) fb.gain.value = y * 0.85;
    } else if (kind === 'filter') {
      const f = n[0] as BiquadFilterNode;
      // left of centre = lowpass closing, right = highpass opening (like knob X on the device)
      if (x < 0.5) { f.type = 'lowpass'; f.frequency.value = 60 * Math.pow(2, (x / 0.5) * 8.4); }
      else { f.type = 'highpass'; f.frequency.value = 20 * Math.pow(2, ((x - 0.5) / 0.5) * 9); }
      f.Q.value = 0.7 + y * 18;
    } else {
      const c = n[0] as DynamicsCompressorNode;
      c.threshold.value = -x * 40; c.ratio.value = 2 + x * 10;
      c.attack.value = 0.002 + (1 - y) * 0.06; c.release.value = 0.04 + (1 - y) * 0.4;
      (n[1] as GainNode).gain.value = 1 + x * 2;
    }
  }

  // ------------------------------------------------------------ voices

  private bufferFor(pad: Pad): AudioBuffer | undefined {
    const buf = this.buffers.get(pad.slot);
    if (!buf || pad.timeMode !== 3) return buf;
    let r = this.reversed.get(pad.slot);
    if (!r) {
      r = this.ctx!.createBuffer(buf.numberOfChannels, buf.length, buf.sampleRate);
      for (let c = 0; c < buf.numberOfChannels; c++) r.getChannelData(c).set(buf.getChannelData(c).slice().reverse());
      this.reversed.set(pad.slot, r);
    }
    return r;
  }

  /**
   * Trigger a pad. `when` in ctx time. `durSec` = note length (key/legato);
   * `hold` = keep sounding until noteOff (live play).
   */
  trigger(group: GroupId, padIdx: number, opts: { note?: number; velocity?: number; when?: number; durSec?: number; hold?: boolean; pat?: Pattern; tick?: number } = {}) {
    const ctx = this.ensure();
    const p = this.getProject();
    const pad = p.groups[group].pads[padIdx];
    const when = Math.max(opts.when ?? ctx.currentTime, ctx.currentTime);
    this.sidechain(group, padIdx, when);
    if (!pad?.slot || !this.local) return;
    const buf = this.bufferFor(pad);
    if (!buf) return;
    const fv = (k: number) => this.faderValue(group, k, opts.pat, opts.tick ?? -1);
    const key = `${group}${padIdx}`;

    // Voices: oneshot + legato are monophonic per pad; key is polyphonic. Mute-group pads choke each other.
    let legatoFrom: Voice | undefined;
    if (pad.playMode === 2) legatoFrom = this.voices.get(key);
    if (pad.playMode !== 1) this.choke(key, when);
    if (pad.choke) p.groups[group].pads.forEach((q, i) => q.choke && i !== padIdx && this.chokePad(group, i, when));

    const src = ctx.createBufferSource();
    src.buffer = buf;
    const ptc = fv(F.PTC), tune = fv(F.TUNE);
    const semis = (opts.note ?? 60) - pad.rootNote + pad.pitch + (ptc < 0 ? 0 : (ptc - 0.5) * 24) + (tune < 0 ? 0 : (tune - 0.5) * 2);
    const sr = buf.sampleRate;
    const offset0 = Math.min(buf.duration, pad.trimStart / sr);
    const length = pad.trimLength ? Math.min(pad.trimLength / sr, buf.duration - offset0) : buf.duration - offset0;
    let rate = Math.pow(2, semis / 12);
    if (pad.timeMode === 1 && pad.sampleBpm > 0) rate *= p.bpm / pad.sampleBpm;
    if (pad.timeMode === 2) {
      const bar = (60 / p.bpm) * 4;
      const bars = Math.pow(2, Math.round(Math.log2(Math.max(0.25, length / bar))));
      rate *= length / (bars * bar);
    }
    src.playbackRate.value = rate;
    const gain = ctx.createGain();
    const pan = ctx.createStereoPanner();
    pan.pan.value = Math.max(-1, Math.min(1, pad.pan / 16));
    src.connect(gain).connect(pan).connect(this.buses[group].input);

    const velF = fv(F.VEL);
    const vel = Math.min(127, (opts.velocity ?? 100) * (velF < 0 ? 1 : Math.min(1.6, velF * 2)));
    const level = padGain(pad) * Math.pow(vel / 127, 0.8);
    const atkF = fv(F.ATK), relF = fv(F.REL);
    const atkByte = atkF < 0 ? pad.attack : atkF * 255;
    const relByte = relF < 0 ? pad.release : Math.round(relF * 255);
    const attack = Math.max(0.002, Math.pow(atkByte / 255, 2) * 2);
    const relSec = Math.max(0.01, Math.pow(relByte / 70, 2));
    gain.gain.setValueAtTime(0, when);
    gain.gain.linearRampToValueAtTime(level, when + (legatoFrom ? 0.004 : attack));
    let stopAt = 0;
    if (pad.playMode === 0) {
      // oneshot: release < 255 decays from note-on, whatever the note length
      if (relByte < 255) gain.gain.setTargetAtTime(0, when + attack, Math.max(0.005, relSec / 4));
    } else if (!opts.hold) {
      const off = when + Math.max(attack, opts.durSec ?? 0.25);
      const r = relByte < 255 ? relSec : 0.03;
      gain.gain.setValueAtTime(level, off);
      gain.gain.linearRampToValueAtTime(0, off + r);
      stopAt = off + r + 0.05;
    }
    // legato: carry on from where the previous note was
    let offset = offset0;
    if (legatoFrom) {
      const played = (when - legatoFrom.start) * legatoFrom.rate;
      offset = Math.min(offset0 + length - 0.001, legatoFrom.offset + Math.max(0, played));
    }
    src.start(when, offset, Math.max(0.001, offset0 + length - offset));
    if (stopAt) src.stop(stopAt);
    const vkey = pad.playMode === 1 ? `${key}:${++this.voiceSeq}` : key;
    const voice: Voice = { src, gain, group, pad: padIdx, start: when, offset, rate, held: !!opts.hold, release: relByte < 255 ? relSec : 0.03 };
    this.voices.set(vkey, voice);
    src.onended = () => this.voices.get(vkey) === voice && this.voices.delete(vkey);
    if (this.onHit) setTimeout(() => this.onHit?.(group, padIdx), Math.max(0, (when - ctx.currentTime) * 1000));
  }

  /** Release held key/legato voices of a pad (live play). */
  noteOff(group: GroupId, padIdx: number) {
    if (!this.ctx) return;
    const now = this.ctx.currentTime;
    for (const [k, v] of this.voices) {
      if (v.group !== group || v.pad !== padIdx || !v.held) continue;
      v.held = false;
      try {
        v.gain.gain.cancelScheduledValues(now);
        v.gain.gain.setValueAtTime(v.gain.gain.value, now);
        v.gain.gain.linearRampToValueAtTime(0, now + v.release);
        v.src.stop(now + v.release + 0.05);
      } catch { /* stopped */ }
      void k;
    }
  }

  /** Sidechain: notes on source pads duck the destination groups (works even without sound, like the device). */
  private sidechain(group: GroupId, padIdx: number, when: number) {
    const sc = this.getProject().fx?.sc;
    if (!sc) return;
    const gi = GROUP_IDS.indexOf(group);
    if (!(sc.route[gi] & (1 << padIdx))) return;
    const len = 0.04 + sc.length * 0.6;
    GROUP_IDS.forEach((g, i) => {
      if (!(sc.route[i] & 0x8000)) return;
      const d = this.buses[g].duck.gain;
      d.cancelScheduledValues(when);
      d.setValueAtTime(0.08, when);
      // shape: low = slow curve back, high = snappy
      d.setTargetAtTime(1, when + len * sc.shape * 0.5, len * (1 - sc.shape * 0.7) / 3);
    });
  }

  /** Audition a raw sample slot. */
  previewSlot(slot: number) {
    const ctx = this.ensure();
    const buf = this.buffers.get(slot);
    if (!buf) return;
    this.choke('preview', ctx.currentTime);
    const src = ctx.createBufferSource();
    const gain = ctx.createGain();
    src.buffer = buf;
    src.connect(gain).connect(this.master);
    src.start();
    this.voices.set('preview', { src, gain, group: 'a', pad: -1, start: ctx.currentTime, offset: 0, rate: 1, held: false, release: 0.03 });
  }

  private chokePad(group: GroupId, pad: number, when: number) {
    for (const [k, v] of [...this.voices]) if (v.group === group && v.pad === pad) this.choke(k, when);
  }

  private choke(key: string, when: number) {
    const v = this.voices.get(key);
    if (!v) return;
    try {
      v.gain.gain.cancelScheduledValues(when);
      v.gain.gain.setTargetAtTime(0, when, 0.004);
      v.src.stop(when + 0.03);
    } catch { /* already stopped */ }
    this.voices.delete(key);
  }

  // ------------------------------------------------------------ transport

  currentScene(): Scene {
    const p = this.getProject();
    const idx = this.state.mode === 'song' ? (p.song[this.state.songIndex] ?? 1) - 1 : this.state.sceneIndex;
    return p.scenes[Math.max(0, Math.min(idx, p.scenes.length - 1))];
  }

  sceneTicks(scene = this.currentScene()) {
    const p = this.getProject();
    let bars = 1;
    GROUP_IDS.forEach((g, i) => (bars = Math.max(bars, p.groups[g].patterns[scene.patterns[i]]?.bars ?? 1)));
    return bars * barTicks(scene);
  }

  play(mode: PlayMode, sceneIndex: number, songIndex = 0) {
    const ctx = this.ensure();
    this.stop(false);
    this.state = { playing: true, mode, sceneIndex, songIndex, tick: 0, sceneTicks: 0 };
    this.state.sceneTicks = this.sceneTicks();
    this.sceneStart = ctx.currentTime + 0.08;
    this.scheduledUntil = 0;
    // MIDI: song position 0, then start exactly on the downbeat.
    this.clockOut?.(0xfa, this.sceneStart);
    for (const g of GROUP_IDS) this.applyBus(g, this.sceneStart, this.patternOf(g), 0);
    this.timer = setInterval(() => this.schedule(), 25);
    this.schedule();
    const loop = () => {
      if (!this.state.playing || !this.ctx) return;
      const t = (this.ctx.currentTime - this.sceneStart) / this.tickSec();
      this.state = { ...this.state, tick: Math.max(0, Math.min(this.state.sceneTicks, t)) };
      this.onState?.(this.state);
      this.uiRaf = requestAnimationFrame(loop);
    };
    this.uiRaf = requestAnimationFrame(loop);
  }

  stop(notify = true) {
    const was = this.state.playing;
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
    cancelAnimationFrame(this.uiRaf);
    if (this.ctx) {
      for (const k of [...this.voices.keys()]) this.choke(k, this.ctx.currentTime);
      if (was) this.clockOut?.(0xfc, this.ctx.currentTime);
    }
    this.state = { ...this.state, playing: false, tick: 0 };
    if (this.ctx) for (const g of GROUP_IDS) this.applyBus(g, this.ctx.currentTime);
    if (notify) this.onState?.(this.state);
  }

  /** Scene tick heard at a ctx time (what plays at that moment), or -1 when stopped. */
  tickAt(ctxTime: number): number {
    if (!this.state.playing) return -1;
    const total = this.state.sceneTicks || 1;
    const t = (ctxTime - this.sceneStart) / this.tickSec();
    return ((t % total) + total) % total;
  }
  /** Seconds per tick at the current tempo. */
  secPerTick() { return this.tickSec(); }

  /** Jump to another scene at the end of the current one (scene mode). */
  queueScene(idx: number) {
    this.state.sceneIndex = idx;
  }

  private schedule() {
    const ctx = this.ctx!;
    const p = this.getProject();
    // Look further ahead when the tab is hidden (timers slow down to ~1 s there).
    const horizon = ctx.currentTime + (document.hidden ? 1.5 : 0.12);
    const ts = this.tickSec();
    for (let guard = 0; guard < 16; guard++) {
      const scene = this.currentScene();
      const total = this.sceneTicks(scene);
      const endTick = Math.min(total, (horizon - this.sceneStart) / ts);
      if (endTick > this.scheduledUntil) {
        this.scheduleRange(p, scene, this.scheduledUntil, endTick, ts);
        this.scheduleClock(this.scheduledUntil, endTick, ts, barTicks(scene));
        this.scheduledUntil = endTick;
      }
      if (endTick < total) break;
      this.sceneStart += total * ts;
      this.scheduledUntil = 0;
      if (this.state.mode === 'song') this.state.songIndex = (this.state.songIndex + 1) % Math.max(1, p.song.length);
      this.state.sceneTicks = this.sceneTicks();
      for (const g of GROUP_IDS) this.applyBus(g, this.sceneStart, this.patternOf(g), 0);
    }
  }

  private scheduleRange(p: Project, scene: Scene, t0: number, t1: number, ts: number) {
    const bar = barTicks(scene);
    GROUP_IDS.forEach((g, gi) => {
      const pat = p.groups[g].patterns[scene.patterns[gi]];
      if (!pat) return;
      const L = pat.bars * bar;
      for (let k = Math.floor(t0 / L); k * L < t1; k++) {
        if (k * L >= t0 && k > 0) this.applyBus(g, this.sceneStart + k * L * ts, pat, 0);
        for (const a of pat.auto) {
          const t = k * L + a.tick;
          if (t >= t0 && t < t1) this.applyBus(g, this.sceneStart + t * ts, pat, a.tick);
        }
        if (this.mutes.has(g)) continue;
        for (const n of pat.notes) {
          const t = k * L + n.tick;
          if (t >= t0 && t < t1 && !this.padSilent(g, n.pad)) {
            const sw = this.swing && Math.round(n.tick / 24) % 2 === 1 ? (this.swing / 100) * 12 : 0;
            this.trigger(g, n.pad, { note: n.note, velocity: n.velocity, when: this.sceneStart + (t + sw) * ts, durSec: n.duration * ts, pat, tick: n.tick });
          }
        }
      }
    });
  }

  /** MIDI clock (24 per quarter = every 4 ticks at 96 PPQN) and the metronome. */
  private scheduleClock(t0: number, t1: number, ts: number, bar: number) {
    if (this.clockOut) for (let t = Math.ceil(t0 / 4) * 4; t < t1; t += 4) this.clockOut(0xf8, this.sceneStart + t * ts);
    if (this.metronome <= 0 || !this.local) return;
    const ctx = this.ctx!;
    for (let b = Math.ceil(t0 / PPQN) * PPQN; b < t1; b += PPQN) {
      const o = ctx.createOscillator();
      const g = ctx.createGain();
      o.frequency.value = b % bar === 0 ? 1600 : 1000;
      const when = this.sceneStart + b * ts;
      g.gain.setValueAtTime(0.3 * this.metronome, when);
      g.gain.exponentialRampToValueAtTime(0.001, when + 0.04);
      o.connect(g).connect(this.master);
      o.start(when);
      o.stop(when + 0.05);
    }
  }
}

// ---------------------------------------------------------------- helpers

/** Device amplitude byte -> linear gain (≈0.5 dB per step below 100, soft +6 dB above). */
export function padGain(pad: Pad) {
  if (pad.volume <= 0) return 0;
  const db = pad.volume <= 100 ? (pad.volume - 100) * 0.5 : (pad.volume - 100) * 0.06;
  return Math.pow(10, db / 20);
}

function impulse(ctx: AudioContext, seconds: number) {
  const len = Math.floor(ctx.sampleRate * seconds);
  const b = ctx.createBuffer(2, len, ctx.sampleRate);
  for (let c = 0; c < 2; c++) {
    const d = b.getChannelData(c);
    for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / len, 3);
  }
  return b;
}

function shaperCurve(drive: number) {
  const n = 1024, c = new Float32Array(n), k = 1 + drive * 40;
  for (let i = 0; i < n; i++) { const x = (i / (n - 1)) * 2 - 1; c[i] = Math.tanh(k * x) / Math.tanh(k); }
  return c;
}

// The fx graphs keep their inner nodes reachable through these small registries.
const inner = new WeakMap<AudioNode, { fb?: GainNode; ws?: WaveShaperNode; lfo?: OscillatorNode }>();
function findGain(n: AudioNode) { return inner.get(n)?.fb; }
function findShaper(n: AudioNode) { return inner.get(n)?.ws; }
function findOsc(n: AudioNode) { return inner.get(n)?.lfo; }
export function registerInner(n: AudioNode, parts: { fb?: GainNode; ws?: WaveShaperNode; lfo?: OscillatorNode }) { inner.set(n, parts); }
