// The front panel, laid out like the KO II: connector strip, name plate and
// speaker, the display, then VOLUME · SOUND · MAIN · TEMPO · knob X · knob Y,
// KEYS / FADER / fader / SHIFT, groups A–D, the 12 pads with the fader
// legends above each row, and SAMPLE · TIMING · FX · ERASE · − · + · RECORD · PLAY.
// All drawings here are made from scratch; only the functional legends match.
import { useEffect, useState } from 'react';
import { barTicks, FADER_PARAMS, GROUP_IDS, PAD_LABELS } from '../format/project';
import { actions, flash, useStore } from '../store';
import { engine, assignSlotToPad } from '../controller';
import { Knob, startDrag } from './controls';
import { Btn, holdProps, pressPad, releasePad } from './transport';
import { knobs } from './modes';
import { Lcd } from './Lcd';

/** Fader legends printed above the pad rows (archive pad order 7 8 9 / 4 5 6 / 1 2 3 / . 0 ENTER = param 0..11). */
export const FADER_LEGENDS = ['level', 'pitch', 'time', 'lpf', 'hpf', '→fx', 'atk', 'rel', 'pan', 'tune', 'vel', 'mod'];

const GroupIcon = ({ g }: { g: string }) => {
  const p = { width: 10, height: 10, viewBox: '0 0 10 10', fill: 'none', stroke: 'currentColor', strokeWidth: 1.2 };
  if (g === 'a') return <svg {...p}><path d="M5 1v8M1.5 3l7 4M8.5 3l-7 4" /></svg>;
  if (g === 'b') return <svg {...p}><path d="M8 3v3H2.5M4.5 4L2.5 6l2 2" /></svg>;
  if (g === 'c') return <svg {...p}><path d="M5 8V2M2.5 4.5L5 2l2.5 2.5M2 9h6" /></svg>;
  return <svg {...p}><path d="M5 1v6M2.5 4.5L5 7l2.5-2.5M2 9h6" /></svg>;
};

export function Faceplate() {
  const s = useStore();
  const { project, group, pad, hits, playing, shift, keys, rec, erase, mode, faderHeld } = s;
  const [dropKey, setDropKey] = useState<string | null>(null);
  const [vol, setVol] = useState(80);
  const [, force] = useState(0);
  useEffect(() => {
    const t = setInterval(() => force((x) => x + 1), 90);
    return () => clearInterval(t);
  }, []);
  const now = performance.now();
  const { x, y } = knobs();
  const assigned = project.faders.assign[group];

  const two = (top: string, bot: string, cls: string, b: Btn, opts: { on?: boolean; title?: string; dim?: boolean } = {}) => (
    <button className={`tt ${cls} ${opts.on ? 'on' : ''} ${opts.dim ? 'dim' : ''}`} title={opts.title} {...holdProps(b)}>
      <span className="t">{top}</span>
      <span className="b">{bot}</span>
    </button>
  );
  const one = (label: string, cls: string, b: Btn, opts: { on?: boolean; title?: string } = {}) => (
    <button className={`sb ${cls} ${opts.on ? 'on' : ''}`} title={opts.title} {...holdProps(b)}>{label}</button>
  );
  const legend = (i: number) => (
    <span className={`legend ${faderHeld ? 'lit' : ''} ${assigned === i ? 'cur' : ''}`}><i />{FADER_LEGENDS[i]}</span>
  );

  return (
    <div className="device">
      <div className="ports">
        <span /><span className="in" /><span className="blk" /><span className="blk" /><span className="usb" /><span />
      </div>
      <div className="plate">
        <div className="nameplate">
          <i className="screw tl" /><i className="screw tr" /><i className="screw bl" /><i className="screw br" />
          <div className="name">KO·2</div>
          <div className="sub">studio</div>
          <div className="spec">pattern sequencer for the K.O. II</div>
        </div>
        <div className="grille" />
      </div>

      <div className="screen"><Lcd /></div>

      <div className="panel-grid">
        {/* top row */}
        <div className="cell c1 r1 knobcell">
          <span className="print">volume</span>
          <Knob value={vol} min={0} max={100} variant="white" size={42}
            onChange={(v) => { setVol(v); engine.ensure(); engine.master.gain.value = v / 100; flash(`VOL ${v}`); }} />
        </div>
        <div className="cell c2 r1">{two('sound', 'edit', 'k-sound', 'sound', { on: mode === 'sound' || mode === 'edit', title: 'SOUND (s) · SHIFT+SOUND = EDIT: opens sound edit (again: closes it), − / + pick the page · SAMPLE also shows / hides it' })}</div>
        <div className="cell c3 r1">{two('main', 'commit', 'k-main', 'main', { on: mode === 'main', title: 'MAIN (m) · SHIFT+MAIN: commit the scene · hold MAIN + TEMPO: time signature' })}</div>
        <div className="cell c4 r1">{two('tempo', 'loop', 'k-tempo', 'tempo', { on: mode === 'tempo' || mode === 'timesig', title: 'TEMPO (t): knob X = BPM, knob Y = metronome · SHIFT+TEMPO: loop scene / play song · MAIN+TEMPO: time signature' })}</div>
        <div className="cell c6 r1 knobcell">
          <span className="print bpmline">bpm</span>
          <span className="print gain">gain</span>
          <Knob value={x.value} min={x.min} max={x.max} step={x.step} variant="orange" size={44} disabled={x.disabled} onChange={x.set} title={`knob X · ${x.label}`} />
          <span className="xy">x</span>
        </div>
        <div className="cell c7 r1 knobcell">
          <span className="print">metronome</span>
          <Knob value={y.value} min={y.min} max={y.max} step={y.step} variant="black" size={44} disabled={y.disabled} onChange={y.set} title={`knob Y · ${y.label}`} />
          <span className="xy dark">y</span>
          <span className="print swing">swing</span>
        </div>

        {/* left column */}
        <div className="cell c1 r2"><span className="legend" />{one('keys', 'k-black', 'keys', { on: keys, title: 'KEYS (k): the pads play the selected sound across the scale · hold KEYS + pad: root · KEYS + − / +: octave' })}</div>
        <div className="cell c1 r3 faderwrap"><span className="legend" />{one('fader', 'k-black', 'fader', { on: faderHeld, title: 'hold FADER (f) + pad: pick what the fader controls · ERASE + FADER: clear fader moves' })}<GroupFader /></div>
        <div className="cell c1 r5"><span className="legend" />{one('shift', 'k-shift', 'shift', { on: shift, title: 'SHIFT (hold, or tap to latch · Shift key)' })}</div>

        {/* groups */}
        {GROUP_IDS.map((g, i) => (
          <div className={`cell c2 r${i + 2}`} key={g}>
            <span className="legend"><i /></span>
            <button className={`gkey ${group === g ? 'sel' : ''}`} {...holdProps(`g${g}` as Btn)}
              title={`group ${g.toUpperCase()} (${g}) · SHIFT+${g.toUpperCase()}: ${['next empty pattern', 'undo', 'copy', 'paste'][i]} · hold + − / +: pattern · FX + ${g.toUpperCase()}: solo`}>
              <span className="lg">{g.toUpperCase()}</span>
              <GroupIcon g={g} />
            </button>
          </div>
        ))}

        {/* the 12 pads */}
        {PAD_LABELS.map((lbl, i) => {
          const p = project.groups[group].pads[i];
          const key = `${group}${i}`;
          const hit = hits[key] && now - hits[key] < 120;
          const name = p.slot ? s.library[p.slot]?.name ?? `#${p.slot}` : '';
          return (
            <div className={`cell c${3 + (i % 3)} r${2 + Math.floor(i / 3)}`} key={i}>
              {legend(i)}
              <button
                className={`pkey ${!keys && pad === i ? 'sel' : ''} ${hit ? 'hit' : ''} ${p.slot || keys ? '' : 'empty'} ${dropKey === key ? 'drop' : ''} ${erase ? 'erasing' : ''}`}
                onPointerDown={(e) => { e.preventDefault(); pressPad(i); }}
                onPointerUp={() => releasePad(i)}
                onPointerLeave={() => releasePad(i)}
                onDragOver={(e) => { e.preventDefault(); setDropKey(key); }}
                onDragLeave={() => setDropKey(null)}
                onDrop={(e) => {
                  e.preventDefault();
                  setDropKey(null);
                  const slot = Number(e.dataTransfer.getData('text/ko2-slot'));
                  if (slot) { useStore.setState({ pad: i }); assignSlotToPad(slot); }
                }}
                title={`${lbl === 'E' ? 'ENTER' : lbl} · ${name || 'empty'}`}
              >
                <span className={`lg ${lbl === 'E' ? 'enter' : ''}`}>{lbl === 'E' ? 'ENTER' : lbl === '.' ? '•' : lbl}</span>
                <small>{keys ? '' : name}</small>
              </button>
            </div>
          );
        })}

        {/* right columns */}
        <div className="cell c6 r2"><span className="legend" />{two('sample', 'chop', 'k-sample', 'sample', { on: s.editOpen, title: 'SAMPLE (p): show / hide sound edit · SHIFT+SAMPLE: chop (on the device) · sample library: samples tab' })}</div>
        <div className="cell c7 r2"><span className="legend" />{two('timing', 'correct', 'k-timing', 'timing', { on: mode === 'timing', title: 'TIMING (i): step resolution with knob X or − / + · SHIFT+TIMING: correct (quantize the pattern)' })}</div>
        <div className="cell c6 r3"><span className="legend" />{two('fx', 'output', 'k-fx', 'fx', { on: mode === 'fx' || mode === 'output', title: 'FX (x): master effect, − / + picks it · SHIFT+FX: output, + sidechain · hold FX + group: solo' })}</div>
        <div className="cell c7 r3"><span className="legend" />{two('erase', 'system', 'k-erase', 'erase', { on: erase, title: 'hold ERASE (e) + pad: clear its notes · ERASE + FADER: clear fader moves' })}</div>
        <div className="cell c6 r4"><span className="legend" />{one('−', 'k-white big', 'minus', { title: '− : scene, page or effect · hold a group + −: its pattern' })}<span className="led" /></div>
        <div className="cell c7 r4"><span className="legend" />{one('+', 'k-white big', 'plus', { title: '+ : scene, page or effect · hold a group + +: its pattern' })}<span className="led" /></div>
        <div className="cell c6 r5"><span className="legend" />{one('record', 'k-rec', 'record', { on: rec, title: 'RECORD (r): while playing, pads and the fader are recorded · hold RECORD + PLAY: record from the top' })}</div>
        <div className="cell c7 r5"><span className="legend" />{one('play', 'k-play', 'play', { on: playing, title: 'PLAY (space)' })}</div>
      </div>
    </div>
  );
}

/** Untouched fader positions shown at a neutral spot for each parameter. */
export function faderShown(param: number, v: number) {
  if (v >= 0) return v;
  return param === 0 || param === 3 ? 1 : param === 1 || param === 8 || param === 9 ? 0.5 : 0;
}

/** The group fader: moves the parameter picked with FADER + pad. With RECORD on while playing, moves are recorded. */
function GroupFader() {
  const s = useStore();
  const { group, project, faderHeld } = s;
  const param = project.faders.assign[group];
  const live = engine.live[group]?.[param];
  const v = live ?? faderShown(param, project.faders.base[group][param]);
  return (
    <div className={`fader ${faderHeld ? 'lit' : ''}`} title={`group ${group.toUpperCase()} fader · ${FADER_PARAMS[param]} (FADER + pad to change)`}
      onPointerDown={(e) => {
        const rect = e.currentTarget.getBoundingClientRect();
        const st = useStore.getState();
        const recording = st.rec && st.playing;
        const { number: patNo, pattern } = st.currentPattern();
        const L = pattern.bars * barTicks(st.project.scenes[Math.min(st.scene, st.project.scenes.length - 1)]);
        if (!recording) st.checkpoint();
        const setY = (yy: number) => {
          const val = Math.max(0, Math.min(1, 1 - (yy - rect.top - 10) / (rect.height - 20)));
          if (recording) {
            engine.live[group] = { ...(engine.live[group] ?? {}), [param]: val };
            engine.applyMix();
            // the device samples fader moves every 6 ticks while recording
            const t = Math.floor((useStore.getState().tick % L) / 6) * 6;
            actions.setFaderPoint(group, patNo, t, param, val, true, 6);
          } else {
            actions.setFaderBase(group, param, val, true);
          }
          flash(`${FADER_PARAMS[param]} ${Math.round(val * 100)}`);
        };
        setY(e.clientY);
        startDrag(e, (_dy, ev) => setY(ev.clientY), () => {
          if (engine.live[group]) { delete engine.live[group]![param]; engine.applyMix(); }
        });
      }}>
      <i className="track" />
      <i className="mid" />
      <div className="fader-cap" style={{ top: `calc(${(1 - v) * 100}% - ${(1 - v) * 20}px)` }} />
    </div>
  );
}
