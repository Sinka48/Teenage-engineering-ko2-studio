// Sound edit for the selected pad — the same pages as SHIFT+SOUND on the
// device: sound, trim, envelope, time, MIDI and mute group. The waveform
// works like the sample tool's: drag the IN and OUT markers to trim.
import { useEffect, useMemo, useState } from 'react';
import { PAD_LABELS } from '../format/project';
import { actions, useStore } from '../store';
import { engine, loadSlotAudio } from '../controller';
import { DragNum, Seg } from './controls';
import { noteName } from './modes';

const RATE = 46875;
const N = 220;

function usePeaks(slot: number) {
  const [buf, setBuf] = useState<AudioBuffer | undefined>(() => engine.buffers.get(slot));
  useEffect(() => {
    setBuf(engine.buffers.get(slot));
    if (slot && !engine.buffers.get(slot)) void loadSlotAudio(slot).then(() => setBuf(engine.buffers.get(slot))).catch(() => {});
  }, [slot]);
  return useMemo(() => {
    if (!buf) return null;
    const d = buf.getChannelData(0);
    const per = Math.max(1, Math.floor(d.length / N));
    const out: number[] = [];
    for (let i = 0; i < N; i++) {
      let m = 0;
      for (let j = i * per; j < Math.min(d.length, (i + 1) * per); j += 4) m = Math.max(m, Math.abs(d[j]));
      out.push(m);
    }
    return { peaks: out, frames: buf.length };
  }, [buf]);
}

export function PadInspector() {
  const { project, group, pad, library, padClip } = useStore();
  const p = project.groups[group].pads[pad];
  const e = p.slot ? library[p.slot] : undefined;
  const wave = usePeaks(p.slot);
  const frames = wave?.frames ?? e?.frames ?? 0;
  const set = (patch: Parameters<typeof actions.setPad>[2], final: boolean) => actions.setPad(group, pad, patch, !final);
  const start = Math.min(p.trimStart, Math.max(0, frames - 1));
  const len = p.trimLength || Math.max(0, frames - start);
  const end = Math.min(frames, start + len);
  const padName = PAD_LABELS[pad] === 'E' ? 'ENTER' : PAD_LABELS[pad];
  // CHOP: slice points (in frames) between IN and OUT; each slice goes to a pad
  const [chop, setChop] = useState(false);
  const [cuts, setCuts] = useState<number[]>([]);
  useEffect(() => { setCuts([]); }, [group, pad, p.slot]);
  const slices = [start, ...cuts.filter((c) => c > start + 64 && c < end - 64).sort((a, b) => a - b), end];
  const maxSlices = 12 - pad; // pads from this one to ENTER
  const split = (n: number) => setCuts(Array.from({ length: n - 1 }, (_, i) => Math.round(start + ((i + 1) * (end - start)) / n)));
  const detect = () => {
    const buf = engine.buffers.get(p.slot);
    if (!buf) return;
    setCuts(findHits(buf.getChannelData(0), start, end, Math.min(12, maxSlices)));
  };
  const addCut = (ev: React.PointerEvent) => {
    if (!chop || !frames || ev.target !== ev.currentTarget) return;
    const box = ev.currentTarget.getBoundingClientRect();
    const f = Math.round(((ev.clientX - box.left) / box.width) * frames);
    if (f <= start + 64 || f >= end - 64 || slices.length - 1 >= maxSlices) return;
    setCuts([...cuts, f]);
  };
  const sendToPads = () => {
    const n = slices.length - 1;
    const targets = Array.from({ length: n }, (_, i) => pad + i);
    const taken = targets.slice(1).filter((t) => project.groups[group].pads[t].slot && project.groups[group].pads[t].slot !== p.slot);
    if (taken.length && !confirm(`This replaces the sounds on pad ${taken.map((t) => PAD_LABELS[t] === 'E' ? 'ENTER' : PAD_LABELS[t]).join(', ')} in group ${group.toUpperCase()}. Continue?`)) return;
    useStore.getState().edit((pr) => {
      const src = pr.groups[group].pads[pad];
      targets.forEach((t, i) => {
        pr.groups[group].pads[t] = { ...JSON.parse(JSON.stringify(src)), trimStart: slices[i], trimLength: slices[i + 1] - slices[i] };
      });
    });
    setChop(false);
    useStore.getState().notify(`Chopped into ${n} slices on pads ${targets.map((t) => PAD_LABELS[t] === 'E' ? 'ENTER' : PAD_LABELS[t]).join(' ')}.`, 'ok');
  };

  const dragMarker = (which: 'in' | 'out') => (ev: React.PointerEvent) => {
    if (!frames) return;
    ev.preventDefault();
    const box = (ev.currentTarget.parentElement as HTMLElement).getBoundingClientRect();
    useStore.getState().checkpoint();
    const move = (x: number) => {
      const f = Math.round(Math.max(0, Math.min(1, (x - box.left) / box.width)) * frames);
      if (which === 'in') {
        const s2 = Math.min(f, end - 64);
        set({ trimStart: Math.max(0, s2), trimLength: end - Math.max(0, s2) }, false);
      } else set({ trimLength: Math.max(64, f - start) }, false);
    };
    const mv = (e2: PointerEvent) => move(e2.clientX);
    const up = () => { window.removeEventListener('pointermove', mv); window.removeEventListener('pointerup', up); };
    window.addEventListener('pointermove', mv);
    window.addEventListener('pointerup', up);
  };

  return (
    <div className="inspector">
      <h3>
        <span>sound edit · {group.toUpperCase()}·{padName}</span>
        <span className="mono" style={{ textTransform: 'none', letterSpacing: '.04em', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
          {p.slot ? `${String(p.slot).padStart(3, '0')} ${e?.name ?? '(not loaded)'}` : 'empty — drag a sample onto a pad'}
        </span>
        <span className="h3-acts">
          <button className="btn sm ghost" title="copy this pad's sound and settings" onClick={() => { useStore.setState({ padClip: JSON.parse(JSON.stringify(p)) }); useStore.getState().notify(`Copied pad ${group.toUpperCase()}·${padName}. Select another pad and press paste.`, 'ok'); }}>copy</button>
          <button className="btn sm ghost" disabled={!padClip} title={padClip ? 'paste the copied sound and settings onto this pad' : 'copy a pad first'} onClick={() => padClip && actions.setPad(group, pad, JSON.parse(JSON.stringify(padClip)))}>paste</button>
          {p.slot ? <button className="btn sm ghost" onClick={() => actions.setPad(group, pad, { slot: 0 })}>clear</button> : null}
        </span>
      </h3>

      <div className="trim">
        <div className={`trim-wave ${chop ? 'chopping' : ''}`} onPointerDown={addCut}>
          {wave ? (
            <svg viewBox={`0 0 ${N} 100`} preserveAspectRatio="none">
              {wave.peaks.map((v, i) => <rect key={i} x={i} y={50 - v * 46} width={0.8} height={Math.max(1, v * 92)} />)}
            </svg>
          ) : <span className="trim-empty">{p.slot ? 'loading…' : 'no sample'}</span>}
          {frames > 0 && (
            <>
              <div className="trim-shade" style={{ left: 0, width: `${(start / frames) * 100}%` }} />
              <div className="trim-shade" style={{ left: `${(end / frames) * 100}%`, right: 0 }} />
              <div className="trim-mark in" style={{ left: `${(start / frames) * 100}%` }} onPointerDown={dragMarker('in')}><b>in</b></div>
              <div className="trim-mark out" style={{ left: `${(end / frames) * 100}%` }} onPointerDown={dragMarker('out')}><b>out</b></div>
              {chop && slices.slice(0, -1).map((c, i) => (
                <div key={i} className={`chop-mark ${i === 0 ? 'first' : ''}`} style={{ left: `${(c / frames) * 100}%` }}
                  title={i ? 'slice point — click to remove' : 'first slice starts at IN'}
                  onPointerDown={(ev) => { ev.stopPropagation(); if (i) setCuts(cuts.filter((x) => x !== c)); }}>
                  <b>{PAD_LABELS[pad + i] === 'E' ? '⏎' : PAD_LABELS[pad + i]}</b>
                </div>
              ))}
            </>
          )}
        </div>
        <div className="trim-foot mono">
          <span className="padtag">{group.toUpperCase()}</span><span className="padtag">{padName}</span>
          <span>{String(p.slot || 0).padStart(3, '0')}</span>
          <span style={{ flex: 1 }} />
          <span>{(len / RATE).toFixed(2)} sec</span>
          <button className="btn sm ghost" disabled={!frames} onClick={() => set({ trimStart: 0, trimLength: 0 }, true)}>full</button>
          <button className={`btn sm ${chop ? 'primary' : 'ghost'}`} disabled={!frames || maxSlices < 2} onClick={() => setChop(!chop)}
            title="SAMPLE · CHOP: cut this sample into slices and put each slice on its own pad">chop</button>
        </div>
        {chop && (
          <div className="chop-bar mono">
            <span>slices</span>
            {[2, 4, 8, 12].filter((n) => n <= maxSlices).map((n) => <button key={n} className={`btn sm ${slices.length - 1 === n ? 'dark' : 'ghost'}`} onClick={() => split(n)}>{n}</button>)}
            <button className="btn sm ghost" onClick={detect} title="put a slice at each hit / transient">hits</button>
            <button className="btn sm ghost" onClick={() => setCuts([])}>reset</button>
            <span className="muted">click the wave to add a cut · {slices.length - 1} slice{slices.length > 2 ? 's' : ''} → pads {PAD_LABELS[pad]}…{PAD_LABELS[pad + slices.length - 2] === 'E' ? '⏎' : PAD_LABELS[pad + slices.length - 2]}</span>
            <span style={{ flex: 1 }} />
            <button className="btn sm primary" disabled={slices.length < 3} onClick={sendToPads}>to pads</button>
          </div>
        )}
      </div>

      <div className="pages">
        <Page title="sound">
          <Param label="mode"><Seg value={p.playMode} options={[{ v: 0, label: 'one' }, { v: 1, label: 'key' }, { v: 2, label: 'leg' }]} onChange={(v) => set({ playMode: v }, true)} /></Param>
          <Param label="pan"><DragNum value={p.pan} min={-16} max={16} onChange={(v, f) => set({ pan: v }, f)} format={(v) => (v === 0 ? 'C' : v < 0 ? `L${-v}` : `R${v}`)} /></Param>
          <Param label="level"><DragNum value={p.volume} min={0} max={200} onChange={(v, f) => set({ volume: v }, f)} /></Param>
          <Param label="pitch"><DragNum value={p.pitch} min={-12} max={12} onChange={(v, f) => set({ pitch: v }, f)} format={(v) => (v > 0 ? `+${v}` : `${v}`)} /></Param>
        </Page>
        <Page title="envelope">
          <Param label="attack"><DragNum value={p.attack} min={0} max={255} pxPerStep={1.5} onChange={(v, f) => set({ attack: v }, f)} /></Param>
          <Param label="release"><DragNum value={p.release} min={0} max={255} pxPerStep={1.5} onChange={(v, f) => set({ release: v }, f)} format={(v) => (v === 255 ? 'FULL' : String(v))} /></Param>
        </Page>
        <Page title="time">
          <Param label="mode"><Seg value={Math.min(3, p.timeMode)} options={[{ v: 0, label: 'off' }, { v: 1, label: 'bpm' }, { v: 2, label: 'bar' }, { v: 3, label: 'rev' }]} onChange={(v) => set({ timeMode: v, ...(v === 1 && !p.sampleBpm ? { sampleBpm: project.bpm } : {}) }, true)} /></Param>
          {p.timeMode === 1 && <Param label="sample bpm"><DragNum value={Math.round(p.sampleBpm || project.bpm)} min={40} max={399} onChange={(v, f) => set({ sampleBpm: v }, f)} /></Param>}
          {p.timeMode === 2 && <Param label="bars"><span className="num" title="the bar count is chosen on the KO II (knob Y); the app fits the sample to the nearest bar count">auto</span></Param>}
        </Page>
        <Page title="midi">
          <Param label="channel"><DragNum value={Math.max(1, p.midiChannel)} min={1} max={16} onChange={(v, f) => set({ midiChannel: v }, f)} /></Param>
          <Param label="root"><DragNum value={p.rootNote} min={0} max={127} onChange={(v, f) => set({ rootNote: v }, f)} format={noteName} /></Param>
        </Page>
        <Page title="mute group">
          <Param label="choke"><Seg value={p.choke ? 1 : 0} options={[{ v: 0, label: 'off' }, { v: 1, label: 'on' }]} onChange={(v) => set({ choke: v === 1 }, true)} /></Param>
          <Param label="slot"><DragNum value={p.slot} min={0} max={999} onChange={(v, f) => set({ slot: v }, f)} format={(v) => (v ? String(v).padStart(3, '0') : '---')} /></Param>
        </Page>
      </div>
    </div>
  );
}

function Page(props: { title: string; children: React.ReactNode }) {
  return (
    <div className="page">
      <div className="page-t">{props.title}</div>
      <div className="page-b">{props.children}</div>
    </div>
  );
}

function Param(props: { label: string; children: React.ReactNode }) {
  return (
    <div className="param">
      <label>{props.label}</label>
      {props.children}
    </div>
  );
}

export { noteName };

/** Slice points at hits: where short-term energy jumps, at least ~80 ms apart. */
function findHits(d: Float32Array, from: number, to: number, max: number): number[] {
  const W = 512;
  const e: number[] = [];
  for (let i = from; i + W <= to; i += W) {
    let a = 0;
    for (let j = i; j < i + W; j += 2) a += d[j] * d[j];
    e.push(Math.sqrt(a / (W / 2)));
  }
  const peak = Math.max(...e, 1e-6);
  const hits: { at: number; s: number }[] = [];
  const gap = Math.round((RATE * 0.08) / W);
  let last = -gap;
  for (let k = 1; k < e.length; k++) {
    const rise = e[k] - Math.max(e[k - 1], 1e-4);
    if (e[k] > peak * 0.12 && e[k] > e[k - 1] * 1.8 && k - last >= gap) {
      hits.push({ at: from + k * W, s: rise });
      last = k;
    }
  }
  return hits.sort((a, b) => b.s - a.s).slice(0, max - 1).map((h) => h.at).filter((h) => h > from + 64).sort((a, b) => a - b);
}
