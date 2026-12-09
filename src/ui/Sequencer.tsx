import { useRef, useState } from 'react';
import { barTicks, FADER_PARAMS, GROUP_IDS, GroupId, PAD_LABELS } from '../format/project';
import { actions, inStep, setSwing, stepOffset, useStore } from '../store';
import { engine, loadSlotAudio, fail } from '../controller';
import { DragNum, pressProps, Seg, startDrag } from './controls';

let stepDown = 0;
let taps: number[] = [];
/** Tap tempo: the average of the last few taps sets the project tempo. */
export function tapTempo() {
  const now = performance.now();
  if (taps.length && now - taps[taps.length - 1] > 2000) taps = [];
  taps = [...taps.slice(-5), now];
  if (taps.length < 2) return;
  const gaps = taps.slice(1).map((t, i) => t - taps[i]);
  const bpm = Math.round(60000 / (gaps.reduce((a, b) => a + b, 0) / gaps.length));
  if (bpm < 40 || bpm > 399) return;
  const st = useStore.getState();
  st.edit((p) => { p.bpm = bpm; }, { noUndo: taps.length > 2 });
  st.set({ flash: { text: `${bpm} BPM`, at: Date.now() } });
}
import { noteName } from './modes';
import { StepEdit } from './StepEdit';
import { faderShown } from './Faceplate';
import { pressPad, releasePad } from './transport';
import { SwapButton } from './SamplePicker';
import { GenPanel } from './GenPanel';

const VELS = [{ v: 40, label: 'soft' }, { v: 90, label: 'med' }, { v: 127, label: 'hard' }];
type Lane = 'velocity' | 'note' | 'length' | 'fader';
const NOTE_LO = 36, NOTE_HI = 84; // two octaves around the root, like KEYS over the pads

export function Sequencer() {
  const s = useStore();
  const { project, group, scene, pad, playing, tick, playMode, songIndex } = s;
  const [vel, setVel] = useState(90);
  const [stepEd, setStepEd] = useState<{ index: number; step: number; x: number; y: number } | null>(null);
  const [lane, setLane] = useState<Lane>('velocity');
  const [laneOpen, setLaneOpen] = useState(() => { try { return localStorage.getItem('ko2-lane-open') === '1'; } catch { return false; } });
  const showLane = (v: boolean) => { setLaneOpen(v); try { localStorage.setItem('ko2-lane-open', v ? '1' : '0'); } catch { /* */ } };
  const [copyOpen, setCopyOpen] = useState(false);
  const [genOpen, setGenOpen] = useState(false);
  const [copyG, setCopyG] = useState<GroupId>('b');
  const [copyN, setCopyN] = useState(1);
  const sceneIdx = Math.min(scene, project.scenes.length - 1);
  const sc = project.scenes[sceneIdx];
  const STEP = s.stepTicks;
  const BAR = barTicks(sc);
  const SPB = Math.max(1, Math.floor(BAR / STEP)); // steps per bar for this scene's time signature
  const { pattern, number: patNo } = s.currentPattern();
  const bars = pattern.bars;
  const pads = project.groups[group].pads;
  const sel = pads[pad];
  const keyed = sel.playMode !== 0;
  const [lanePar, setLanePar] = useState<number | null>(null); // fader lane parameter (null = the group's assigned fader)
  const fparam = lanePar ?? project.faders.assign[group];
  const liveScene = playing ? (playMode === 'song' ? (project.song[songIndex] ?? 1) - 1 : scene) : -1;
  const playStep = playing && liveScene === sceneIdx ? Math.floor((tick % (bars * BAR)) / STEP) : -1;
  const LEN = bars * BAR;
  // A note belongs to the nearest step (as TIMING CORRECT would put it); its
  // exact timing is drawn as a mark inside the box.
  const noteAt = (p: number, step: number) => pattern.notes.find((n) => n.pad === p && inStep(n.tick, step * STEP, STEP, LEN));
  // steps covered by a held (key/legato) note, for drawing its tail
  const tails = (p: number) => {
    const t = new Set<number>();
    if (pads[p].playMode === 0) return t;
    for (const n of pattern.notes) if (n.pad === p) for (let k = Math.round(n.tick / STEP) + 1; k * STEP < n.tick + n.duration; k++) t.add(k % (SPB * bars));
    return t;
  };
  const color = `var(--${group})`;
  const events = pattern.notes.length + pattern.auto.length + pattern.extra.length;

  const toggle = (p: number, step: number) => {
    try {
      const existing = noteAt(p, step);
      actions.toggleStep(group, patNo, p, step * STEP, vel, STEP);
      if (!existing && !playing) {
        const slot = pads[p].slot;
        if (slot) void loadSlotAudio(slot).then(() => engine.trigger(group, p, { velocity: vel }));
      }
    } catch (e) {
      fail(e);
    }
  };

  // latched fader value at each step (recorded move > resting position)
  const faderAt = (step: number) => {
    let v = -1;
    for (const a of pattern.auto) if (a.param === fparam && a.tick <= step * STEP + STEP - 1) v = a.value / 32767;
    return v >= 0 ? v : faderShown(fparam, project.faders.base[group][fparam]);
  };
  const pointIn = (step: number) => pattern.auto.some((a) => a.param === fparam && a.tick >= step * STEP && a.tick < (step + 1) * STEP);

  /** Draw (or erase) fader moves across the lane, one latching point per step, like moving the fader while recording. */
  const drawFader = (e: React.PointerEvent, erase: boolean) =>
    drawLane(e, (k, v) => (erase ? actions.removeFaderPoints(group, patNo, k * STEP, (k + 1) * STEP, fparam) : actions.setFaderPoint(group, patNo, k * STEP, fparam, v, true, STEP)));

  /** Drag across the lane to draw: every step passed gets a value (interpolated between mouse samples). */
  const drawLane = (e: React.PointerEvent, apply: (step: number, v01: number) => void) => {
    e.preventDefault();
    const laneEl = (e.currentTarget as HTMLElement).closest('.vel-lane');
    if (!laneEl) return;
    const cells = [...laneEl.querySelectorAll<HTMLElement>('[data-st]')].map((c) => ({ st: Number(c.dataset.st), r: c.getBoundingClientRect() }));
    const hit = (x: number) => cells.reduce((best, c) => (Math.abs(c.r.left + c.r.width / 2 - x) < Math.abs(best.r.left + best.r.width / 2 - x) ? c : best), cells[0]);
    const val = (y: number, r: DOMRect) => Math.max(0, Math.min(1, (r.bottom - y) / r.height));
    let last: { st: number; v: number } | null = null;
    s.checkpoint();
    const put = (x: number, y: number) => {
      const c = hit(x);
      const v = val(y, c.r);
      const from = last ?? { st: c.st, v };
      const lo = Math.min(from.st, c.st), hi = Math.max(from.st, c.st);
      for (let k = lo; k <= hi; k++) {
        const t = hi === lo ? 1 : (k - from.st) / (c.st - from.st);
        apply(k, from.v + (v - from.v) * t);
      }
      last = { st: c.st, v };
    };
    put(e.clientX, e.clientY);
    startDrag(e, (_dy, ev) => put(ev.clientX, ev.clientY));
  };

  /** Velocity / note / length lanes: draw across steps; steps without a note of this pad are skipped. */
  const drawNotes = (e: React.PointerEvent) => drawLane(e, (k, f) => {
    if (!noteAtLive(pad, k)) return;
    const patch = lane === 'note' ? { note: Math.round(NOTE_LO + f * (NOTE_HI - NOTE_LO)) }
      : lane === 'length' ? { duration: Math.max(1, Math.round(f * SPB) * STEP || 6) }
      : { velocity: Math.max(1, Math.min(127, Math.round(f * 127))) };
    actions.setNote(group, patNo, pad, k * STEP, patch, true, STEP);
  });
  const noteAtLive = (p: number, step: number) => {
    const pat = useStore.getState().currentPattern().pattern;
    return pat.notes.find((n) => n.pad === p && inStep(n.tick, step * STEP, STEP, LEN));
  };

  const laneCell = (st: number) => {
    const n = noteAt(pad, st);
    if (lane === 'fader') {
      const v = faderAt(st);
      return (
        <div key={st} data-st={st} className={`vel fdr ${pointIn(st) ? 'pt' : ''}`} title={`${FADER_PARAMS[fparam]} ${Math.round(v * 100)} — draw across the steps · right-drag or ALT-drag erases`}
          onContextMenu={(e) => e.preventDefault()}
          onPointerDown={(e) => drawFader(e, e.button === 2 || e.altKey)}>
          <i style={{ height: `${v * 100}%` }} />
        </div>
      );
    }
    if (!n) return <div key={st} data-st={st} className="vel none" onPointerDown={(e) => e.button === 0 && drawNotes(e)} />;
    if (lane === 'note') {
      const frac = (n.note - NOTE_LO) / (NOTE_HI - NOTE_LO);
      return (
        <div key={st} data-st={st} className="vel note" title={`${noteName(n.note)} — drag up/down, or draw across steps`}
          onPointerDown={(e) => e.button === 0 && drawNotes(e)}>
          <i style={{ bottom: `${Math.max(0, Math.min(1, frac)) * 100}%` }} />
          <span>{noteName(n.note).replace('#', '♯')}</span>
        </div>
      );
    }
    if (lane === 'length') {
      const steps = n.duration / STEP;
      return (
        <div key={st} data-st={st} className={`vel len ${keyed ? '' : 'off'}`} title={`${steps.toFixed(2).replace(/\.00$/, '')} steps (${n.duration} ticks) — drag up/down, or draw across steps`}
          onPointerDown={(e) => keyed && e.button === 0 && drawNotes(e)}>
          <i style={{ height: `${Math.min(1, n.duration / BAR) * 100}%` }} />
          <span>{Number.isInteger(steps) ? steps : steps.toFixed(1)}</span>
        </div>
      );
    }
    return (
      <div key={st} data-st={st} className="vel" title={`velocity ${n.velocity} — drag up/down, or draw across steps`} onPointerDown={(e) => e.button === 0 && drawNotes(e)}>
        <i style={{ height: `${(n.velocity / 127) * 100}%` }} />
      </div>
    );
  };

  return (
    <div className="sheet">
      <div className="toolbar">
        <Seg className="groups" value={group} options={GROUP_IDS.map((g) => ({ v: g, label: g }))} onChange={(g) => useStore.setState({ group: g as GroupId })} />
        <div className="sep" />
        <div className="field">
          <label>scene</label>
          <button className="iconbtn" onClick={() => useStore.setState({ scene: Math.max(0, sceneIdx - 1) })}>‹</button>
          <span className="num">{String(sceneIdx + 1).padStart(2, '0')}</span>
          <button className="iconbtn" onClick={() => useStore.setState({ scene: Math.min(project.scenes.length - 1, sceneIdx + 1) })}>›</button>
        </div>
        <div className="field">
          <label>pattern</label>
          <DragNum value={patNo} min={1} max={99} pxPerStep={8} format={(v) => `${group.toUpperCase()}${String(v).padStart(2, '0')}`}
            onChange={(v, f) => f && actions.setScenePattern(sceneIdx, group, v)} title="which pattern this group plays in this scene" />
        </div>
        <div className="field">
          <label>bars</label>
          <button className="iconbtn" disabled={bars <= 1} title="one bar shorter (notes past the end are removed)" onClick={() => actions.setBars(group, patNo, bars - 1, BAR)}>−</button>
          <DragNum value={bars} min={1} max={99} pxPerStep={10} onChange={(v, f) => f && actions.setBars(group, patNo, v, BAR)} />
          <button className="iconbtn" disabled={bars >= 99} title={`one bar longer${bars * 2 === bars + 1 ? ' (like the KO II, doubling copies the notes)' : ''}`} onClick={() => actions.setBars(group, patNo, bars + 1, BAR)}>+</button>
        </div>
        <div className="field" title="time signature of this scene (TEMPO mode, press TEMPO again)">
          <label>sig</label>
          <span className="num">{sc.num}/{sc.den}</span>
        </div>
        <button className="btn sm" onClick={() => actions.duplicatePattern(sceneIdx, group)} title="copy into a new pattern number">copy to new</button>
        <button className={`btn sm ${copyOpen ? 'dark' : ''}`} onClick={() => setCopyOpen(!copyOpen)} title="copy this pattern to another group or pattern number">copy to…</button>
        <button className="btn sm" onClick={() => actions.clearPattern(group, patNo)}>clear</button>
        <button className={`btn sm gen-btn ${genOpen ? 'dark' : ''}`} onClick={() => setGenOpen(!genOpen)} title="generate a pattern for this group: drums, bass, chords or melody in a genre style, with your own sounds">✦ generate</button>
        <div className="sep" />
        <div className="field">
          <label>velocity</label>
          <Seg value={vel} options={VELS} onChange={setVel} />
        </div>
      {copyOpen && (() => {
        const dst = project.groups[copyG].patterns[copyN];
        const same = copyG === group && copyN === patNo;
        return (
          <div className="toolbar copy-row">
            <span className="up">copy {group.toUpperCase()}{String(patNo).padStart(2, '0')} to</span>
            <Seg value={copyG} options={GROUP_IDS.map((g) => ({ v: g, label: g.toUpperCase() }))} onChange={(v) => setCopyG(v as GroupId)} />
            <DragNum value={copyN} min={1} max={99} pxPerStep={8} format={(v) => `${copyG.toUpperCase()}${String(v).padStart(2, '0')}`} onChange={(v) => setCopyN(v)} />
            <span className="muted">{same ? 'that is this pattern' : dst?.notes.length ? `replaces its ${dst.notes.length} notes` : 'empty — nothing is replaced'}</span>
            <button className="btn sm primary" disabled={same} onClick={() => {
              actions.copyPattern(group, patNo, copyG, copyN);
              s.notify(`Copied ${group.toUpperCase()}${String(patNo).padStart(2, '0')} to ${copyG.toUpperCase()}${String(copyN).padStart(2, '0')}. Pick it in a scene to hear it.`, 'ok');
              setCopyOpen(false);
            }}>copy</button>
            <span className="muted" style={{ marginLeft: 'auto' }}>notes keep their pad position (pad 7 stays pad 7), like on the KO II</span>
          </div>
        );
      })()}
        <div className="field">
          <label>tempo</label>
          <DragNum value={project.bpm} min={40} max={399} step={1} onChange={(v, f) => s.edit((p) => { p.bpm = v; }, { noUndo: !f })} />
          <button className="btn sm" onPointerDown={tapTempo} title="tap tempo: tap 3 or more times in time">tap</button>
        </div>
        <div className="field" title="SWING (SHIFT + Y on the KO II): delays the off-beat 16ths. Plays here and shows in the grid. Set the same swing on your KO II: it is not saved into the project yet (waiting for the real-device check).">
          <label>swing</label>
          <DragNum value={s.swing} min={0} max={100} step={1} onChange={(v) => setSwing(v)} />
        </div>
        <span className="muted mono" style={{ marginLeft: 'auto' }}>{events}/255 events</span>
      </div>

      {genOpen && <GenPanel mode="pattern" onClose={() => setGenOpen(false)} />}
      <div className="scroll">
        <div className="seq-wrap">
        <div className="seq" style={{ ['--g' as string]: color, ['--sw' as string]: STEP === 24 ? s.swing / 200 : 0 }}>
          <div className="corner">pad · sample</div>
          <div className="ruler">
            {Array.from({ length: bars }, (_, b) => (
              <div className="bar" key={b}>
                {Array.from({ length: SPB }, (_, i) => {
                  const st = b * SPB + i;
                  const t = i * STEP;
                  const beat = t % 96 === 0 && (i === 0 || Math.floor(t / 96) !== Math.floor((t - STEP) / 96));
                  return <span key={i} className={`rs ${st === playStep ? 'p' : ''}`}>{beat ? (i === 0 ? `${b + 1}` : `.${t / 96 + 1}`) : ''}</span>;
                })}
              </div>
            ))}
          </div>
          {pads.map((pd, p) => {
            const tail = tails(p);
            return (
              <div className="seq-row" key={p}>
                <div className={`seq-head ${p === pad ? 'sel' : ''}`} title="play this pad — while RECORD and PLAY are on it records, like pressing the pad"
                  {...pressProps(() => { if (s.keys) { useStore.setState({ pad: p }); if (pd.slot) void loadSlotAudio(pd.slot).then(() => engine.trigger(group, p, { velocity: vel })); } else pressPad(p, vel); }, () => releasePad(p))}>
                  <span className="lbl">{PAD_LABELS[p] === 'E' ? '⏎' : PAD_LABELS[p]}</span>
                  <span className="nm">{pd.slot ? s.library[pd.slot]?.name ?? `#${pd.slot}` : '—'}</span>
                  {pd.playMode !== 0 && <span className="pm">{pd.playMode === 1 ? 'key' : 'leg'}</span>}
                  {pd.slot ? <PadTools group={group} pad={p} /> : null}
                  <SwapButton group={group} pad={p} />
                </div>
                <div className="steps">
                  {Array.from({ length: bars }, (_, b) => (
                    <div className="bar" key={b}>
                      {Array.from({ length: SPB }, (_, i) => {
                        const st = b * SPB + i;
                        const n = noteAt(p, st);
                        const off = n ? stepOffset(n.tick, STEP) : 0;
                        return (
                          <button
                            key={i}
                            className={`step ${(i * STEP) % 48 === 24 ? 'swung' : ''} ${(i * STEP) % 96 < STEP ? 'beat' : ''} ${n ? 'on' : ''} ${!n && tail.has(st) ? 'tail' : ''} ${off ? 'off-grid' : ''} ${st === playStep ? 'play' : ''}`}
                            title={n ? `velocity ${n.velocity} · ${noteName(n.note)} · ${n.duration} ticks${off ? ` · played ${Math.abs(off)} ticks ${off < 0 ? 'early' : 'late'} (SHIFT+TIMING corrects)` : ' · on the grid'} — drag up/down: velocity · drag left/right: move it in time (SHIFT = whole steps) · ⌘-click, right-click or long-press: edit this step` : undefined}
                            onClick={() => { if (performance.now() - stepDown > 600 && !n) toggle(p, st); }}
                            onContextMenu={(e) => { if (n) { e.preventDefault(); const r = e.currentTarget.getBoundingClientRect(); setStepEd({ index: pattern.notes.indexOf(n), step: st, x: r.left, y: r.bottom + 6 }); } }}
                            onPointerDown={(e) => {
                              stepDown = performance.now();
                              const r = e.currentTarget.getBoundingClientRect();
                              const openEd = () => n && setStepEd({ index: pattern.notes.indexOf(n), step: st, x: r.left, y: r.bottom + 6 });
                              if (n && (e.metaKey || e.ctrlKey || e.altKey)) { e.preventDefault(); return openEd(); }
                              if (e.button !== 0) return;
                              if (!n) return toggle(p, st);
                              let moved = false;
                              let long = false;
                              const lp = setTimeout(() => { if (!moved) { long = true; openEd(); } }, 550); // long-press (iPad)
                              let axis: 'x' | 'y' | null = null;
                              const v0 = n.velocity;
                              const idx = pattern.notes.indexOf(n);
                              const x0 = e.clientX;
                              const w = (e.currentTarget.parentElement?.getBoundingClientRect().width ?? SPB * 30) / SPB;
                              s.checkpoint();
                              startDrag(e, (dy, ev) => {
                                const dx = ev.clientX - x0;
                                if (!axis && (Math.abs(dy) > 3 || Math.abs(dx) > 3)) axis = Math.abs(dx) > Math.abs(dy) ? 'x' : 'y';
                                if (!axis) return;
                                moved = true;
                                clearTimeout(lp);
                                if (axis === 'y') actions.setNote(group, patNo, p, st * STEP, { velocity: Math.max(1, Math.min(127, Math.round(v0 + dy))) }, true, STEP);
                                else {
                                  // move the note in time, 1 tick at a time (it can go into other steps); near a grid line it snaps; SHIFT = whole steps
                                  let t = n.tick + (dx / w) * STEP;
                                  const g = Math.round(t / STEP) * STEP;
                                  t = ev.shiftKey || Math.abs(t - g) <= 1.5 ? g : Math.round(t);
                                  t = ((t % LEN) + LEN) % LEN;
                                  const cur = useStore.getState().currentPattern().pattern;
                                  const clash = cur.notes.some((o, j) => j !== idx && o.pad === p && inStep(o.tick, Math.round(t / STEP) * STEP, STEP, LEN));
                                  if (!clash) actions.moveNote(group, patNo, idx, t, p, true);
                                }
                              }, () => {
                                clearTimeout(lp);
                                if (!moved) { useStore.setState((x) => ({ undo: x.undo.slice(0, -1) })); if (!long) toggle(p, st); }
                              });
                            }}
                          >
                            {n && <i style={{ height: `${(n.velocity / 127) * 100}%`, opacity: 0.85 }} />}
                            {off !== 0 && <b className="offbox" style={{ ['--off' as string]: off / STEP, ['--h' as string]: `${((n?.velocity ?? 100) / 127) * 100}%` }} />}
                            {n && n.note !== 60 && <em>{noteName(n.note).replace('#', '♯')}</em>}
                          </button>
                        );
                      })}
                    </div>
                  ))}
                </div>
              </div>
            );
          })}
          {!laneOpen ? (
            <>
              <div className="corner lane-corner lane-closed">
                <button className="lane-toggle" onClick={() => showLane(true)} title="show the velocity / note / length / fader lane">▸ velocity · note · length · fader</button>
              </div>
              <div className="vel-lane lane-closed-strip" onClick={() => showLane(true)} title="show the lane" />
            </>
          ) : (<>
          <div className="corner lane-corner">
            <div className="lane-tabs">
              <button className="lane-toggle x" onClick={() => showLane(false)} title="hide this lane">▾</button>
              {(['velocity', 'note', 'length', 'fader'] as Lane[]).map((l) => (
                <button key={l} className={lane === l ? 'on' : ''} onClick={() => setLane(l)}>{l}</button>
              ))}
            </div>
            <span className="lane-what">
              {lane === 'fader' ? (
                <>
                  <span className="lw-row">fader {group.toUpperCase()}
                  <select className="lane-par" value={fparam} onChange={(e) => setLanePar(Number(e.target.value))} title="which fader parameter to draw (the KO II stores it with each fader move)">
                    {FADER_PARAMS.map((n, i) => <option key={n} value={i}>{n}{i === project.faders.assign[group] ? ' (fader)' : ''}</option>)}
                  </select></span>
                  <span className="lw-hint">draw · right-drag erases · {pattern.auto.filter((a) => a.param === fparam).length} moves</span>
                </>
              ) : `pad ${PAD_LABELS[pad] === 'E' ? '⏎' : PAD_LABELS[pad]}`}
              {lane === 'length' && !keyed && <span className="lw-hint">oneshot: length plays only in KEY / LEG</span>}
            </span>
          </div>
          <div className="vel-lane">
            {Array.from({ length: bars }, (_, b) => (
              <div className="bar" key={b}>
                {Array.from({ length: SPB }, (_, i) => laneCell(b * SPB + i))}
              </div>
            ))}
          </div>
          </>)}
        </div>
        {bars < 99 && (
          <button className="add-bar" title={`add bar ${bars + 1} to this pattern${bars + 1 === bars * 2 ? ' (like the KO II, doubling the length copies the notes)' : ''}`}
            onClick={() => actions.setBars(group, patNo, bars + 1, BAR)}>
            <span>+</span><span>add bar</span><span className="muted">{bars}/99</span>
          </button>
        )}
        </div>
        {pattern.extra.length > 0 && (
          <p className="muted" style={{ padding: '8px 12px' }}>This pattern also has {pattern.extra.length} record(s) from the KO II this app doesn't read. They are kept as they are.</p>
        )}
      </div>
      {stepEd && <StepEdit group={group} patNo={patNo} index={stepEd.index} step={stepEd.step} stepTicks={STEP} len={LEN} x={stepEd.x} y={stepEd.y} onClose={() => setStepEd(null)} />}
    </div>
  );
}

/** Per pad: level (stored in the KO II pad, saved) and mute / solo for listening (live, not saved, like group mute on the device). */
function PadTools({ group, pad }: { group: GroupId; pad: number }) {
  const vol = useStore((x) => x.project.groups[group].pads[pad].volume);
  const key = `${group}:${pad}`;
  const muted = useStore((x) => x.padMutes.includes(key));
  const solo = useStore((x) => x.padSolos.includes(key));
  const started = useRef(false);
  const stop = (e: React.SyntheticEvent) => e.stopPropagation();
  const flip = (k: 'padMutes' | 'padSolos', e: React.MouseEvent) => {
    e.stopPropagation();
    useStore.setState((x) => {
      const cur = x[k];
      // ALT / SHIFT-click: only this one (clear the others)
      const next = e.altKey || e.shiftKey ? (cur.includes(key) && cur.length === 1 ? [] : [key]) : cur.includes(key) ? cur.filter((y) => y !== key) : [...cur, key];
      return { [k]: next } as Partial<ReturnType<typeof useStore.getState>>;
    });
  };
  return (
    <span className="pad-tools" onPointerDown={stop} onClick={stop}>
      <span className="pt-lvl" title="pad level (LEVEL on the KO II, saved with the project) · drag up/down, double-click to type">
        <DragNum value={vol} min={0} max={200} width={28} onChange={(v, final) => {
          if (!started.current) { useStore.getState().checkpoint(); started.current = true; }
          actions.setPad(group, pad, { volume: Math.round(v) }, true);
          if (final) started.current = false;
        }} />
      </span>
      <button className={`pt-b ${muted ? 'm-on' : ''}`} onClick={(e) => flip('padMutes', e)} title="mute this pad while listening (not saved; SHIFT-click: only this one)">M</button>
      <button className={`pt-b ${solo ? 's-on' : ''}`} onClick={(e) => flip('padSolos', e)} title="solo: hear only soloed pads (not saved; SHIFT-click: only this one)">S</button>
    </span>
  );
}
