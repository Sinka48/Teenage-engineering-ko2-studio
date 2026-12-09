import { useRef, useState } from 'react';
import { GenPanel } from './GenPanel';
import { barTicks, GROUP_IDS, GroupId, PAD_LABELS, Pattern, TICKS_PER_BAR } from '../format/project';
import { actions, TIMINGS, useStore } from '../store';
import { engine, loadSlotAudio } from '../controller';
import { DragNum, pressProps, Seg } from './controls';
import { DENS } from './modes';
import { pressPad, releasePad } from './transport';
import { SwapButton } from './SamplePicker';

const PX_PER_BAR = 128;

export function Song() {
  const s = useStore();
  const [genOpen, setGenOpen] = useState(false);
  const { project, scene, playing, playMode, songIndex, tick, mutes } = s;
  const sceneBars = (i: number) => {
    const sc = project.scenes[i];
    let b = 1;
    GROUP_IDS.forEach((g, gi) => (b = Math.max(b, project.groups[g].patterns[sc.patterns[gi]]?.bars ?? 1)));
    return b;
  };
  const toggleMute = (g: GroupId) => {
    const next = mutes.includes(g) ? mutes.filter((x) => x !== g) : [...mutes, g];
    useStore.setState({ mutes: next });
    engine.mutes = new Set(next);
  };
  const moveSong = (i: number, d: number) => s.edit((p) => {
    const j = i + d;
    if (j < 0 || j >= p.song.length) return;
    [p.song[i], p.song[j]] = [p.song[j], p.song[i]];
  });

  return (
    <div className="sheet">
      <div className="toolbar">
        <div className="field">
          <label>play</label>
          <Seg value={playMode} options={[{ v: 'scene', label: 'scene loop' }, { v: 'song', label: 'song' }]} onChange={(v) => useStore.setState({ playMode: v })} />
        </div>
        <div className="sep" />
        <button className="btn sm" onClick={() => actions.addScene()}>+ new scene</button>
        <button className={`btn sm gen-btn ${genOpen ? 'dark' : ''}`} onClick={() => setGenOpen(!genOpen)} title="generate a whole scene: every group gets a part (drums, bass, chords, melody) from its sounds">✦ generate scene</button>
        <button className="btn sm" onClick={() => actions.addScene(scene)}>duplicate scene {scene + 1}</button>
        <button className="btn sm" onClick={() => s.edit((p) => { p.song.push(scene + 1); })}>add scene {scene + 1} to song</button>
        <button className="btn sm ghost" disabled={project.scenes.length <= 1} onClick={() => actions.removeScene(scene)}>delete scene {scene + 1}</button>
        <span className="muted mono" style={{ marginLeft: 'auto' }}>{project.scenes.length}/99 scenes · song {project.song.length} steps</span>
      </div>
      {genOpen && <GenPanel mode="scene" onClose={() => setGenOpen(false)} />}
      <div className="scroll">
        <div className="song">
          <div className="song-ruler">
            {project.song.map((sc, i) => (
              <div key={i} className={`cell ${playing && playMode === 'song' && songIndex === i ? 'now' : ''}`} style={{ width: sceneBars(sc - 1) * (barTicks(project.scenes[sc - 1]) / TICKS_PER_BAR) * PX_PER_BAR }}
                onClick={() => useStore.setState({ scene: sc - 1 })} title={`song step ${i + 1}: scene ${sc}`}>
                <span>{i + 1}·SC{String(sc).padStart(2, '0')}</span>
                <span>
                  <button onClick={(e) => { e.stopPropagation(); moveSong(i, -1); }} title="move left">‹</button>
                  <button onClick={(e) => { e.stopPropagation(); moveSong(i, 1); }} title="move right">›</button>
                  <button onClick={(e) => { e.stopPropagation(); s.edit((p) => { if (p.song.length > 1) p.song.splice(i, 1); }); }} title="remove from song">×</button>
                </span>
              </div>
            ))}
            <div className="cell add" onClick={() => actions.addScene()} title="add a new scene at the end of the song">+</div>
          </div>
          {GROUP_IDS.map((g, gi) => (
            <div className="lane" key={g}>
              <div className={`lane-head ${mutes.includes(g) ? 'muted' : ''}`} style={{ borderLeft: `6px solid var(--${g})` }} onClick={() => toggleMute(g)} title="mute / unmute group">
                {g.toUpperCase()}
                <small>{mutes.includes(g) ? 'muted' : 'on'}</small>
              </div>
              {project.song.map((sc, i) => {
                const scn = project.scenes[sc - 1];
                const n = scn?.patterns[gi] ?? 1;
                const pat = project.groups[g].patterns[n];
                const bt = barTicks(scn);
                const w = sceneBars(sc - 1) * (bt / TICKS_PER_BAR) * PX_PER_BAR;
                const now = playing && playMode === 'song' && songIndex === i;
                return (
                  <div key={i} className={`clip ${scene === sc - 1 && s.group === g ? 'sel' : ''} ${now ? 'now' : ''}`} style={{ width: w }}
                    onClick={() => useStore.setState({ scene: sc - 1, group: g })}
                    onDoubleClick={() => useStore.setState({ scene: sc - 1, group: g, view: 'sequencer' })}
                    title="click to edit its notes below · double-click to open it in the sequencer">
                    <span className="tag">{g.toUpperCase()}{String(n).padStart(2, '0')}</span>
                    {pat && <MiniPattern pattern={pat} bars={sceneBars(sc - 1)} bar={bt} color={`var(--${g})`} />}
                    {now && <div className="playhead" style={{ left: `${(tick / (sceneBars(sc - 1) * bt)) * 100}%` }} />}
                  </div>
                );
              })}
              <div className="clip add" onClick={() => actions.addScene()} title="add a new scene: every group gets a fresh empty pattern">
                <span>+</span><small>new scene</small>
              </div>
            </div>
          ))}

          <ClipEditor />

          <p className="song-help">
            The song is the order scenes play in. Each scene picks one pattern per group (A–D), like on the KO II.
            Shorter patterns loop until the longest one in the scene ends. Click a clip to edit its notes above; double-click to open it in the sequencer.
          </p>

          <table className="scenes-table">
            <thead>
              <tr><th>scene</th>{GROUP_IDS.map((g) => <th key={g}>{g}</th>)}<th>bars</th><th title="time signature (TEMPO, then TEMPO again on the faceplate)">time sig</th><th /></tr>
            </thead>
            <tbody>
              {project.scenes.map((sc, i) => (
                <tr key={i} className={i === scene ? 'sel' : ''} onClick={() => useStore.setState({ scene: i })}>
                  <td>{String(i + 1).padStart(2, '0')}</td>
                  {GROUP_IDS.map((g, gi) => (
                    <td key={g} onClick={(e) => e.stopPropagation()}>
                      <DragNum value={sc.patterns[gi]} min={1} max={99} pxPerStep={8} format={(v) => `${g.toUpperCase()}${String(v).padStart(2, '0')}`}
                        onChange={(v, f) => f && actions.setScenePattern(i, g, v)} />
                    </td>
                  ))}
                  <td>{sceneBars(i)}</td>
                  <td onClick={(e) => e.stopPropagation()} className="sig">
                    <DragNum value={sc.num} min={1} max={16} pxPerStep={8} onChange={(v, f) => f && actions.setTimeSig(i, v, sc.den)} />
                    <span>/</span>
                    <DragNum value={DENS.indexOf(sc.den) < 0 ? 2 : DENS.indexOf(sc.den)} min={0} max={DENS.length - 1} pxPerStep={12} format={(v) => String(DENS[v])}
                      onChange={(v, f) => f && actions.setTimeSig(i, sc.num, DENS[v])} />
                  </td>
                  <td>
                    <button className="btn sm ghost" onClick={(e) => { e.stopPropagation(); useStore.setState({ scene: i, playMode: 'scene' }); if (playing) engine.queueScene(i); }}>cue</button>
                  </td>
                </tr>
              ))}
              <tr className="add-row" onClick={() => actions.addScene()}>
                <td colSpan={8}>+ add scene <span className="muted">({project.scenes.length}/99)</span></td>
              </tr>
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}

function MiniPattern({ pattern, bars, bar, color }: { pattern: Pattern; bars: number; bar: number; color: string }) {
  const L = pattern.bars * bar;
  const total = bars * bar;
  const reps = Math.ceil(total / L);
  return (
    <svg viewBox={`0 0 ${total} 12`} preserveAspectRatio="none">
      {Array.from({ length: reps }, (_, k) =>
        pattern.notes.map((n, j) => {
          const x = k * L + n.tick;
          return x < total ? <rect key={`${k}-${j}`} x={x} y={11 - n.pad} width={Math.max(8, n.duration)} height={1} fill={color} opacity={k ? 0.45 : 1} /> : null;
        }),
      )}
    </svg>
  );
}

const STEP_PX = 26;
const ROW_H = 20;

/**
 * The selected clip's notes, laid out in time. This edits the pattern itself
 * (group + pattern number), exactly what the KO II stores, so every scene that
 * uses this pattern plays the change — the same as editing it on the device.
 */
function ClipEditor() {
  const s = useStore();
  const { project, group, scene, playing, tick, playMode } = s;
  const si = Math.min(scene, project.scenes.length - 1);
  const sc = project.scenes[si];
  const gi = GROUP_IDS.indexOf(group);
  const patNo = sc.patterns[gi] ?? 1;
  const pattern = project.groups[group].patterns[patNo];
  const STEP = s.stepTicks;
  const BAR = barTicks(sc);
  const bars = pattern?.bars ?? 1;
  const L = bars * BAR;
  const px = STEP_PX / STEP; // pixels per tick
  const gridRef = useRef<HTMLDivElement>(null);
  const pads = project.groups[group].pads;
  const users = project.scenes.map((x, i) => (x.patterns[gi] === patNo ? i + 1 : 0)).filter(Boolean);
  const color = `var(--${group})`;

  const at = (e: { clientX: number; clientY: number }) => {
    const r = gridRef.current!.getBoundingClientRect();
    return { t: (e.clientX - r.left) / px, row: Math.floor((e.clientY - r.top) / ROW_H) };
  };
  const snap = (t: number, free: boolean) => Math.max(0, Math.min(L - 1, free ? Math.round(t) : Math.round(t / STEP) * STEP));

  const addAt = (e: React.PointerEvent) => {
    if (e.button !== 0 || e.target !== e.currentTarget) return;
    const { t, row } = at(e);
    if (row < 0 || row > 11) return;
    const tk = Math.max(0, Math.min(L - 1, Math.floor(t / STEP) * STEP));
    try { actions.toggleStep(group, patNo, row, tk, 100, STEP); } catch (err) { s.notify((err as Error).message, 'error'); return; }
    if (pads[row].slot) void loadSlotAudio(pads[row].slot).then(() => engine.trigger(group, row, { velocity: 100 }));
  };
  const grab = (e: React.PointerEvent, index: number) => {
    e.stopPropagation();
    e.preventDefault();
    if (e.button === 2) return;
    const n = pattern!.notes[index];
    const start = at(e);
    const t0 = n.tick, p0 = n.pad;
    let moved = false;
    s.checkpoint();
    const move = (ev: PointerEvent) => {
      const cur = at(ev);
      if (!moved && Math.abs(cur.t - start.t) * px < 3 && cur.row === start.row) return;
      moved = true;
      const pad = Math.max(0, Math.min(11, p0 + cur.row - start.row));
      actions.moveNote(group, patNo, index, snap(t0 + cur.t - start.t, ev.shiftKey), pad, true);
    };
    const up = () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      if (!moved) {
        useStore.setState((x) => ({ undo: x.undo.slice(0, -1) }));
        if (pads[n.pad].slot) void loadSlotAudio(pads[n.pad].slot).then(() => engine.trigger(group, n.pad, { velocity: n.velocity, note: n.note }));
      }
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
  };

  const live = playing && (playMode === 'scene' ? scene === si : (project.song[s.songIndex] ?? 1) - 1 === si);
  return (
    <div className="clip-ed" style={{ ['--g' as string]: color }}>
      <div className="clip-ed-bar">
        <b>{group.toUpperCase()}{String(patNo).padStart(2, '0')}</b>
        <span>scene {si + 1} · {bars} bar{bars > 1 ? 's' : ''} · {pattern?.notes.length ?? 0} notes</span>
        <span>grid {TIMINGS.find((t) => t.t === STEP)?.label ?? STEP}</span>
        {users.length > 1 && <span className="warn">also in scene {users.filter((u) => u !== si + 1).join(', ')} — changes play there too</span>}
        <span className="muted" style={{ marginLeft: 'auto' }}>click: add · drag: move (time / pad) · SHIFT+drag: off the grid · right-click: delete</span>
      </div>
      <div className="clip-ed-body">
        <div className="clip-ed-pads">
          {pads.map((pd, p) => (
            <div key={p} className={pd.slot ? '' : 'empty'} style={{ height: ROW_H }} title="play this pad — while RECORD and PLAY are on it records, like pressing the pad"
              {...pressProps(() => { if (s.keys) { useStore.setState({ pad: p }); if (pd.slot) void loadSlotAudio(pd.slot).then(() => engine.trigger(group, p, { velocity: 100 })); } else pressPad(p); }, () => releasePad(p))}>
              <span className="lb">{PAD_LABELS[p] === 'E' ? '⏎' : PAD_LABELS[p]}</span>
              <span className="cn">{pd.slot ? s.library[pd.slot]?.name ?? `#${pd.slot}` : '—'}</span>
              <SwapButton group={group} pad={p} />
            </div>
          ))}
        </div>
        <div className="clip-ed-grid" ref={gridRef} onPointerDown={addAt} onContextMenu={(e) => e.preventDefault()}
          style={{ width: L * px, height: 12 * ROW_H, ['--step' as string]: `${STEP_PX}px`, ['--beat' as string]: `${96 * px}px`, ['--bar' as string]: `${BAR * px}px`, ['--row' as string]: `${ROW_H}px` }}>
          {pattern?.notes.map((n, i) => {
            const held = pads[n.pad]?.playMode !== 0;
            const w = Math.max(6, (held ? n.duration : Math.min(n.duration || STEP, STEP)) * px - 2);
            return (
              <i key={i} className={n.tick % STEP ? 'off' : ''} style={{ left: n.tick * px, top: n.pad * ROW_H + 2, width: w, height: ROW_H - 4, opacity: 0.45 + (n.velocity / 127) * 0.55 }}
                title={`tick ${n.tick} · velocity ${n.velocity}${n.tick % STEP ? ' · off the grid' : ''}`}
                onPointerDown={(e) => grab(e, i)}
                onContextMenu={(e) => { e.preventDefault(); e.stopPropagation(); actions.removeNote(group, patNo, i); }} />
            );
          })}
          {live && <div className="playhead" style={{ left: (tick % L) * px }} />}
        </div>
      </div>
    </div>
  );
}
