// "voice": sing a melody / arp onto the selected pad, or beatbox a rhythm onto kick / snare / hat.
import { useEffect, useMemo, useRef, useState } from 'react';
import { PAD_LABELS, TICKS_PER_STEP } from '../format/project';
import { useStore } from '../store';
import { FloatWin } from './FloatWin';
import { noteName } from './modes';
import { applyTake, calibrate, closeMic, endReview, forgetTraining, loadModel, openMic, record, setDrumPad, takeNotes, train, useVoice, VoiceMode } from '../audio/voice';
import { DRUM_CLASSES } from '../audio/voiceAnalysis';

const lsGet = (k: string, d: string) => { try { return localStorage.getItem(k) ?? d; } catch { return d; } };
const lsSet = (k: string, v: string) => { try { localStorage.setItem(k, v); } catch { /* */ } };

export function VoiceWin({ onClose }: { onClose: () => void }) {
  const v = useVoice();
  const s = useStore();
  const [mode, setMode] = useState<VoiceMode>(() => (lsGet('ko2-voice-mode', 'sample') as VoiceMode));
  const [bars, setBars] = useState(() => Number(lsGet('ko2-voice-bars', '0')));
  const [clickOn, setClickOn] = useState(() => lsGet('ko2-voice-click', '1') === '1');
  const [corrects, setCorrects] = useState<Record<string, number>>(() => { try { return JSON.parse(lsGet('ko2-voice-corrects', '{}')); } catch { return {}; } });
  // chop plays back exactly as performed (0%) by default; notes / beatbox lean on the grid
  const correct = corrects[mode] ?? (mode === 'chop' ? 0 : 75);
  const setCorrect = (n: number) => setCorrects((c) => ({ ...c, [mode]: n }));
  const [inKey, setInKey] = useState(() => lsGet('ko2-voice-inkey', '1') === '1');
  const [octave, setOctave] = useState(0);
  const applied = useRef(false);
  const pat = s.currentPattern().pattern;
  const patBars = pat.bars;
  const takeBars = bars || patBars;
  const g = s.group;
  const pads = s.project.groups[g].pads;
  const padName = (i: number) => (pads[i]?.slot ? s.library[pads[i].slot]?.name ?? `#${pads[i].slot}` : 'empty');
  const busy = ['count', 'rec', 'analyse', 'calib', 'train'].includes(v.phase);

  useEffect(() => { void openMic(); if (mode === 'notes') void loadModel().catch(() => undefined); return () => { closeMic(); }; }, []); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { lsSet('ko2-voice-mode', mode); lsSet('ko2-voice-bars', String(bars)); lsSet('ko2-voice-click', clickOn ? '1' : '0'); lsSet('ko2-voice-corrects', JSON.stringify(corrects)); lsSet('ko2-voice-inkey', inKey ? '1' : '0'); }, [mode, bars, clickOn, corrects, inKey]);

  // a new take goes straight into the pattern so you hear it; changing the knobs re-places it (same undo step)
  const opts = { correct: correct / 100, inKey, octave };
  useEffect(() => {
    if (v.phase !== 'review' || !v.take) { applied.current = false; return; }
    applyTake(v.take, opts, applied.current);
    applied.current = true;
  }, [v.take, correct, inKey, octave]); // eslint-disable-line react-hooks/exhaustive-deps
  const notes = useMemo(() => (v.take ? takeNotes(v.take, opts) : []), [v.take, correct, inKey, octave]); // eslint-disable-line react-hooks/exhaustive-deps

  const retry = () => { if (applied.current) s.undoEdit(); applied.current = false; endReview(); void record({ mode, bars: takeBars, click: clickOn }); };
  const discard = () => { if (applied.current) s.undoEdit(); applied.current = false; endReview(); };
  const keep = () => { applied.current = false; endReview(); };

  const steps = v.take ? Math.round(v.take.L / TICKS_PER_STEP) : takeBars * 16;
  const rows = v.take?.chop ? v.take.chop.slices.map((_, i) => ({ label: PAD_LABELS[i], pad: i })) : v.take?.mode === 'rhythm' ? DRUM_CLASSES.map((c) => ({ label: c, pad: v.take!.drumPads[c] })) : [{ label: v.take ? `${g.toUpperCase()}${PAD_LABELS[v.take.pad]}` : '', pad: v.take?.pad ?? -1 }];

  return (
    <FloatWin id="voice" title="voice · sing or beatbox" className="voicewin" autoHeight def={{ x: Math.max(8, Math.round(window.innerWidth / 2 - 300)), y: 110, w: 600, h: 420 }} onClose={() => { discardIfBusy(); onClose(); }} closeTitle="close">
      <div className="voice">
        <div className="voice-row">
          <div className="seg">
            {([['sample', 'record your voice onto the selected pad as a real sample (like SAMPLE on the KO II). One sung note → KEYS plays it in tune'], ['chop', 'record a beatbox or phrase for one loop and chop it onto the group\'s pads, played back exactly as you performed (like CHOP)'], ['notes', 'sing a melody or arp: it becomes notes for the sound already on the selected pad'], ['rhythm', 'beatbox: your kick / snare / hat play the group\'s own drum sounds']] as [VoiceMode, string][]).map(([m, tip]) => (
              <button key={m} className={mode === m ? 'on' : ''} disabled={busy} title={tip} onClick={() => { setMode(m); if (m === 'notes') void loadModel().catch(() => undefined); }}>{m === 'rhythm' ? 'beatbox → kit' : m === 'notes' ? 'voice → notes' : m}</button>
            ))}
          </div>
          {mode === 'chop'
            ? <span className="voice-target">onto group <b>{g.toUpperCase()}</b> <span className="muted">(its 12 pads become the slices)</span></span>
            : mode === 'sample' || mode === 'notes'
            ? <span className="voice-target">onto <b>{g.toUpperCase()}{PAD_LABELS[s.pad]}</b> {padName(s.pad)} <span className="muted">(pick a pad in the sequencer)</span></span>
            : <span className="voice-target">{DRUM_CLASSES.map((c) => { const dp = (v.take?.drumPads ?? null) || undefined; const cur = dp?.[c] ?? (JSON.parse(lsGet(`ko2-beatbox-pads-${g}`, 'null')) ?? {})[c]; return (
              <label key={c}>{c}<select value={cur ?? ''} onChange={(e) => setDrumPad(g, c, Number(e.target.value))}>
                {cur == null && <option value="">auto</option>}
                {pads.map((_, i) => <option key={i} value={i}>{PAD_LABELS[i]} {padName(i)}</option>)}
              </select></label>); })}</span>}
        </div>

        <div className="voice-row small">
          <span className="muted">length</span>
          <div className="seg">{[0, 1, 2, 4].map((b) => <button key={b} className={bars === b ? 'on' : ''} disabled={busy} onClick={() => setBars(b)}>{b ? `${b} bar${b > 1 ? 's' : ''}` : `pattern (${patBars})`}</button>)}</div>
          <button className={`btn sm ${clickOn ? '' : 'ghost'}`} onClick={() => setClickOn(!clickOn)} title="metronome clicks while you record (use headphones so the mic doesn't hear them)">click {clickOn ? 'on' : 'off'}</button>
          <span className="spacer" />
          <span className="muted" title="the time between what you hear and what the mic records, on this device">delay {v.lagMs != null ? `${v.lagMs} ms` : 'not measured'}</span>
          <button className="btn sm ghost" disabled={busy} onClick={() => void calibrate()} title="clap along with 8 clicks once, so takes line up exactly">{v.lagMs != null ? 'measure again' : 'measure (clap 8×)'}</button>
        </div>

        {mode === 'rhythm' && (
          <div className="voice-row small">
            <span className="muted">your sounds</span>
            {DRUM_CLASSES.map((c) => <button key={c} className={`btn sm ${v.protos[c]?.length ? '' : 'ghost'}`} disabled={busy} onClick={() => void train(c)} title={`record your ${c} sound 4 times so I can tell it apart`}>{v.protos[c]?.length ? '✓ ' : ''}teach {c}</button>)}
            {Object.keys(v.protos).length > 0 && <button className="btn sm ghost" disabled={busy} onClick={forgetTraining}>forget</button>}
            <span className="muted">{Object.keys(v.protos).length ? '' : 'optional: works better after teaching'}</span>
          </div>
        )}

        <div className="voice-main">
          <span className="hum-meter big"><i style={{ width: `${Math.round(v.level * 100)}%` }} /></span>
          {v.phase === 'review'
            ? <>
              <button className="btn primary" onClick={keep}>keep</button>
              <button className="btn" onClick={retry}>● again</button>
              <button className="btn ghost" onClick={discard}>discard</button>
            </>
            : <button className={`btn voice-rec ${v.phase === 'rec' ? 'on' : ''}`} disabled={busy} onClick={() => void record({ mode, bars: takeBars, click: clickOn })}>
              {v.phase === 'count' ? `in ${v.countdown}…` : v.phase === 'rec' ? '● recording' : v.phase === 'analyse' ? 'listening back…' : v.phase === 'calib' || v.phase === 'train' ? `${v.countdown}` : `● record ${takeBars} bar${takeBars > 1 ? 's' : ''}`}
            </button>}
          <span className="voice-msg">{v.msg || (v.phase === 'review' ? `${notes.length} ${mode === 'notes' ? 'notes' : 'hits'}${v.take?.chop ? ` on ${v.take.chop.slices.length} pads` : ''} in the pattern. Press play to hear, adjust below.` : mode === 'sample' ? 'Records one loop of the pattern (starts at the top after one bar), trims the silence and puts it on the pad. Sing one long note to play it with KEYS.' : mode === 'chop' ? 'Records one loop, then cuts it at every hit onto the pads and writes the pattern, so it plays back just as you did it.' : mode === 'notes' ? 'Starts at the top of the pattern after one bar. Sing one clear syllable per note ("da da da").' : 'Starts at the top of the pattern after one bar. Kick "bm", snare "ka" or "pf", hat "ts".')}</span>
        </div>
        {v.phase === 'rec' && <div className="voice-prog"><i style={{ width: `${Math.round(v.progress * 100)}%` }} /></div>}

        {v.phase === 'review' && v.take && (
          <>
            <div className="voice-grid" style={{ gridTemplateColumns: `52px repeat(${steps}, 1fr)` }}>
              {rows.map((r) => (
                <div key={r.label} className="vg-row" style={{ display: 'contents' }}>
                  <span className="vg-l">{r.label}</span>
                  {Array.from({ length: steps }, (_, i) => {
                    const n = notes.find((x) => x.pad === r.pad && Math.round(x.tick / TICKS_PER_STEP) % steps === i);
                    return <span key={i} className={`vg-c ${i % 4 === 0 ? 'beat' : ''} ${n ? 'on' : ''}`} title={n ? `${noteName(n.note)} · vel ${n.velocity}` : ''}>{n && v.take!.mode === 'notes' ? noteName(n.note).replace(/(\d)$/, '') : ''}</span>;
                  })}
                </div>
              ))}
            </div>
            <div className="voice-row small">
              <span className="muted" title="like TIMING CORRECT on the KO II: 0 = exactly as you sang, 100 = on the steps">timing correct</span>
              <input type="range" min={0} max={100} step={5} value={correct} onChange={(e) => setCorrect(Number(e.target.value))} />
              <span className="mono">{correct}%</span>
              {v.take.mode === 'notes' && <>
                <button className={`btn sm ${inKey ? '' : 'ghost'}`} onClick={() => setInKey(!inKey)} title="snap notes to the KEYS scale set in the keys window">in key {inKey ? 'on' : 'off'}</button>
                <span className="muted">octave</span>
                <button className="btn sm ghost" onClick={() => setOctave(octave - 1)}>−</button><span className="mono">{octave > 0 ? `+${octave}` : octave}</span><button className="btn sm ghost" onClick={() => setOctave(octave + 1)}>+</button>
              </>}
            </div>
          </>
        )}
        {mode === 'notes' && v.model === 'loading' && v.phase !== 'analyse' && <p className="se-note">Getting the note model ready (first time takes a few seconds)…</p>}
        {mode === 'notes' && v.model === 'failed' && <p className="se-note">The note model couldn't load (offline?), so a simpler pitch tracker is used.</p>}
        <p className="se-note">Use headphones if you can. {mode === 'sample' || mode === 'chop' ? 'Your take becomes a sample in this browser and goes to the KO II with your next save, like sampling on the device.' : 'Only the notes are kept; your voice is not saved or sent anywhere.'}</p>
      </div>
    </FloatWin>
  );
  function discardIfBusy() { if (v.phase === 'review') keep(); }
}
