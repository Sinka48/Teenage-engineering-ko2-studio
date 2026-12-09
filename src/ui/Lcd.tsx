// The display: a field of status icons around a 14-segment readout, with
// mode labels (SOUND, MAIN, TEMPO, ERASE, FX …) that light up like the
// device's. The icons are original drawings that mean the same things.
import { useEffect, useReducer, useState, type ReactNode } from 'react';
import { barTicks, GROUP_IDS } from '../format/project';
import { actions, flash as showFlash, useStore } from '../store';
import { connectDevice, engine } from '../controller';
import { displayText, DENS } from './modes';
import { btnDown, btnUp, pressGroup, togglePlay, type Btn } from './transport';

const I = (d: ReactNode, vb = '0 0 16 16') => <svg viewBox={vb} width="100%" height="100%" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="square">{d}</svg>;

const ICON = {
  rec: I(<circle cx="8" cy="8" r="5.5" fill="currentColor" stroke="none" />),
  play: I(<path d="M4 2.5v11l9.5-5.5z" fill="currentColor" stroke="none" />),
  loop: I(<><path d="M3 9a5 5 0 1 0 2-4" /><path d="M2.5 2.5v3.5H6" /></>),
  metro: I(<><path d="M5.5 2.5h5l2.5 11h-10z" /><path d="M8 11l3.5-7" /></>),
  keys: I(<><rect x="1.5" y="3" width="13" height="10" /><path d="M5.8 3v10M10.2 3v10" /><path d="M4.6 3v5.5h2.4V3M9 3v5.5h2.4V3" fill="currentColor" /></>),
  midi: I(<><circle cx="8" cy="8" r="6" /><circle cx="4.8" cy="8.6" r=".7" fill="currentColor" /><circle cx="11.2" cy="8.6" r=".7" fill="currentColor" /><circle cx="5.8" cy="5.5" r=".7" fill="currentColor" /><circle cx="10.2" cy="5.5" r=".7" fill="currentColor" /><circle cx="8" cy="4.6" r=".7" fill="currentColor" /></>),
  usb: I(<><path d="M8 14.5V2M8 2L6 4.5M8 2l2 2.5" /><path d="M8 11.5L4.5 9V7M8 10l3.5-2V6" /><rect x="10.5" y="4.5" width="2" height="2" fill="currentColor" stroke="none" /><circle cx="4.5" cy="6.3" r="1.1" fill="currentColor" stroke="none" /></>),
  undo: I(<><path d="M1.5 8.5a6.5 5.5 0 0 1 13 0z" fill="currentColor" /><path d="M8 8.5v4.5a1.6 1.6 0 0 1-3.2 0" /></>),
  copy: I(<><path d="M8 1.5v8M4.5 5L8 1.5 11.5 5" /><path d="M2.5 14h11" /></>),
  paste: I(<><path d="M8 1.5v8M4.5 6L8 9.5 11.5 6" /><path d="M2.5 14h11" /></>),
  quant: I(<><path d="M1.5 14h13" /><path d="M3.5 14V9M8 14V5M12.5 14V9" /></>),
  env: I(<path d="M1.5 14L5 3l3 5h3l3.5 6" />),
  fader: I(<><path d="M8 1.5v13" /><rect x="5" y="6" width="6" height="4" fill="currentColor" /></>),
  stereo: I(<><circle cx="5.5" cy="8" r="4" /><circle cx="10.5" cy="8" r="4" /></>),
  save: I(<><path d="M2 2h9.5L14 4.5V14H2z" fill="currentColor" stroke="none" /><rect x="4.5" y="2.8" width="6" height="3.5" fill="#000" /></>),
  warn: I(<><path d="M8 1.5L15 14H1z" fill="currentColor" stroke="none" /><path d="M8 6v4M8 11.5v1" stroke="#000" /></>),
  batt: I(<><rect x="1" y="4.5" width="12" height="7" /><path d="M13 6.5h1.5v3H13" /><path d="M3 6.5h8v3H3z" fill="currentColor" stroke="none" /></>),
};

/** One 14-segment field with its unlit segments drawn behind. */
function Seg14({ text, width, cls = '' }: { text: string; width: number; cls?: string }) {
  // '!' is DSEG's blank cell; '.' sits inside the previous cell, so it takes no width.
  const up = text.toUpperCase();
  const t = '!'.repeat(Math.max(0, width - up.replace(/\./g, '').length)) + up;
  return (
    <span className={`seg14 ${cls}`}>
      <span className="ghost">{'~'.repeat(width)}</span>
      <span className="lit">{t}</span>
    </span>
  );
}

// Everything on the display can be clicked: it does what the matching button or setting does.
const Ic = ({ k, on, c = 'w', title, act }: { k: keyof typeof ICON; on: boolean; c?: string; title?: string; act?: () => void }) => (
  <i className={`ic ${c} ${on ? 'on' : ''} ${act ? 'act' : ''}`} title={title} onClick={act}>{ICON[k]}</i>
);
const Box = ({ t, on, c = 'w', act, title }: { t: string; on: boolean; c?: string; act?: () => void; title?: string }) => (
  <b className={`box ${c} ${on ? 'on' : ''} ${act ? 'act' : ''}`} onClick={act} title={title}>{t}</b>
);
/** Tap a display label like pressing its button once. */
const tap = (b: Btn) => () => { btnDown(b); btnUp(b); };
const setMode = (mode: ReturnType<typeof useStore.getState>['mode']) => useStore.setState({ mode, shift: false, faderHeld: false, flash: { text: '', at: -1e9 } });

export function Lcd() {
  const s = useStore();
  const { project, group, pad, scene, playing, rec, keys, mode, erase, faderHeld, tick, device, undo, clip, flash, metronome, sync } = s;
  const { pattern, number: patNo } = s.currentPattern();
  const [edit, setEdit] = useState<string | null>(null);
  const TICK = s.stepTicks;
  const sc = project.scenes[Math.min(scene, project.scenes.length - 1)];
  const BAR = barTicks(sc);
  const L = pattern.bars * BAR;
  const t = playing ? tick % L : 0;
  const bar = Math.floor(t / BAR) + 1;
  const beat = Math.floor((t % BAR) / 96) + 1;
  const stepsPerBar = Math.max(1, Math.floor(BAR / TICK));
  const step = Math.floor((t % BAR) / TICK);
  const sel = project.groups[group].pads[pad];
  const flashing = flash && performance.now() - flash.at < 900;
  // Redraw once the flashed value has had its moment.
  const [, redraw] = useReducer((n: number) => n + 1, 0);
  useEffect(() => { if (!flash) return; const id = setTimeout(redraw, Math.max(0, 920 - (performance.now() - flash.at))); return () => clearTimeout(id); }, [flash]);
  let { main, side } = displayText();
  if (flashing) {
    const [a, ...b] = flash!.text.split(' ');
    main = b.join(' ').slice(0, 5) || a;
    side = a.slice(0, 4);
  } else if (mode === 'main' && !erase && !faderHeld) side = `${bar}.${beat}`;
  const conn = device.status === 'on';
  // notes snap to their nearest step, like the sequencer and TIMING CORRECT
  const allSteps = Math.max(1, pattern.bars * stepsPerBar);
  const notes = new Set(pattern.notes.filter((n) => n.pad === pad).map((n) => Math.round(n.tick / TICK) % allSteps)
    .filter((st) => Math.floor(st / stepsPerBar) === bar - 1).map((st) => st % stepsPerBar));
  const si = Math.min(scene, project.scenes.length - 1);

  // What typing into the readout changes in each mode.
  const editable: { value: string; apply: (v: string) => void; hint: string } | null = (() => {
    switch (mode) {
      case 'tempo': return { value: String(project.bpm), hint: 'BPM 40–399', apply: (v) => { const n = Number(v); if (n >= 40 && n <= 399) s.edit((p) => { p.bpm = Math.round(n * 10) / 10; }); } };
      case 'timesig': return { value: `${sc.num}/${sc.den}`, hint: 'e.g. 3/4', apply: (v) => { const [a, b] = v.split(/[/\-\s]/).map(Number); if (a >= 1 && a <= 16 && DENS.includes(b)) actions.setTimeSig(si, a, b); } };
      case 'sound': case 'edit': return { value: String(sel.slot || ''), hint: 'sample slot 1–999', apply: (v) => { const n = Number(v); if (n >= 0 && n <= 999) actions.setPad(group, pad, { slot: Math.round(n) }); } };
      case 'main': return { value: String(patNo), hint: `pattern 1–99 for group ${group.toUpperCase()}`, apply: (v) => { const n = Number(v); if (n >= 1 && n <= 99) actions.setScenePattern(si, group, Math.round(n)); } };
      default: return null;
    }
  })();
  const hasAuto = pattern.auto.some((a) => a.param === project.faders.assign[group]);

  return (
    <div className="lcd">
      <div className="lcd-left">
        <Ic k="rec" c="r" on={rec} title="record" act={tap('record')} />
        <Ic k="play" on={playing} title="play / stop" act={() => void togglePlay()} />
        <Ic k="loop" on={s.playMode === 'scene'} title={s.playMode === 'scene' ? 'looping the scene — click to play the song' : 'playing the song — click to loop the scene'} act={() => { const playMode = s.playMode === 'scene' ? 'song' : 'scene'; useStore.setState({ playMode }); showFlash(playMode === 'scene' ? 'LOOP ON' : 'SONG'); }} />
        <Ic k="metro" on={metronome > 0} title="metronome on / off" act={() => useStore.setState({ metronome: metronome > 0 ? 0 : 0.6 })} />
        <Ic k="keys" on={keys} title="keys" act={tap('keys')} />
        <Ic k="env" c="o" on={mode === 'edit' && s.soundPage === 2} title="sound edit: envelope" act={() => useStore.setState({ mode: 'edit', soundPage: 2 })} />
        <Ic k="quant" on={mode === 'timing'} title="timing (step resolution)" act={tap('timing')} />
        <Ic k="fader" c="o" on={faderHeld || hasAuto} title="FADER: then a pad picks the parameter" act={() => useStore.setState({ faderHeld: !faderHeld })} />
        <Ic k="undo" c="r" on={undo.length > 0} title="undo" act={() => s.undoEdit()} />
        <Ic k="copy" on={!!clip} title="copy this pattern" act={() => { useStore.setState({ shift: true }); pressGroup('c'); }} />
        <Ic k="paste" on={!!clip} title="paste into this pattern" act={() => { if (clip) { useStore.setState({ shift: true }); pressGroup('d'); } }} />
        <Ic k="stereo" c="b" on={sel.pan !== 0} title="sound edit: play mode and pan" act={() => useStore.setState({ mode: 'edit', soundPage: 0 })} />
      </div>
      <div className="lcd-mid">
        {edit != null && editable ? (
          <form className="lcd-edit" onSubmit={(e) => { e.preventDefault(); editable.apply(edit); setEdit(null); }}>
            <input autoFocus value={edit} onChange={(e) => setEdit(e.target.value)} onBlur={() => { editable.apply(edit); setEdit(null); }}
              onKeyDown={(e) => { e.stopPropagation(); if (e.key === 'Escape') setEdit(null); }} inputMode={mode === 'timesig' ? 'text' : 'decimal'} />
            <small>{editable.hint} · enter</small>
          </form>
        ) : (
          <span className={editable ? 'act' : ''} title={editable ? `click to type: ${editable.hint}` : undefined} onClick={() => editable && setEdit(editable.value)}>
            <Seg14 text={main} width={5} cls="big" />
          </span>
        )}
        <div className="lcd-steps" style={{ gridTemplateColumns: `repeat(${stepsPerBar}, 1fr)` }} title={`pad ${pad + 1}, bar ${bar}: click a step to add or remove a note`}>
          {Array.from({ length: stepsPerBar }, (_, i) => (
            <i key={i} className={playing && i === step ? 'p' : notes.has(i) ? 'n' : ''}
              onClick={() => {
                const tick = (bar - 1) * BAR + i * TICK;
                actions.toggleStep(group, patNo, pad, tick, 100, TICK);
                const slot = sel.slot;
                if (slot && !notes.has(i) && !playing) engine.trigger(group, pad, { velocity: 100 });
              }} />
          ))}
        </div>
      </div>
      <div className="lcd-right">
        <div className="lcd-codes">
          <Box t="BPM" on={mode === 'tempo'} act={() => setMode('tempo')} title="tempo" />
          <Box t="BAR" on={mode === 'main'} c="o" act={() => setMode('main')} title="main: pattern and bar" />
          <Box t="TIC" on={mode === 'timesig'} act={() => setMode('timesig')} title="time signature" />
          <Seg14 text={side} width={4} cls="mid" />
        </div>
        <div className="lcd-groups">
          {GROUP_IDS.map((g) => <Box key={g} t={g.toUpperCase()} on={group === g} c={s.mutes.includes(g) ? 'r' : 'w'} act={() => useStore.setState({ group: g })} title={`group ${g.toUpperCase()}${s.mutes.includes(g) ? ' (muted)' : ''}`} />)}
          <Ic k="midi" c="b" on={conn && !device.demo} title={conn ? 'KO II connected' : 'connect the KO II'} act={conn ? undefined : () => void connectDevice(false)} />
          <Ic k="usb" c="b" on={conn} title={conn ? 'KO II connected' : 'connect the KO II'} act={conn ? undefined : () => void connectDevice(false)} />
          <Ic k="save" c="p" on={!!s.busy} title="transfer" />
          <Ic k="warn" c="r" on={device.status === 'error'} title="device error" />
        </div>
        <div className="lcd-modes">
          <Box t="SOUND" on={mode === 'sound' || mode === 'edit'} c="w" act={() => setMode(mode === 'sound' ? 'edit' : 'sound')} title="sound · click again for sound edit" />
          <Box t="MAIN" on={mode === 'main'} c="o" act={() => setMode('main')} />
          <Box t="TEMPO" on={mode === 'tempo' || mode === 'timesig'} c="b" act={() => setMode('tempo')} />
          <Box t="FX" on={mode === 'fx' || mode === 'output'} c="w" act={tap('fx')} />
          <Box t="ERASE" on={erase} c="r" act={() => useStore.setState({ erase: !erase })} />
          <Box t="SYNC" on={sync.clock} c="p" act={() => useStore.setState({ sync: { ...sync, clock: !sync.clock } })} title="MIDI clock to the KO II" />
        </div>
      </div>
    </div>
  );
}
