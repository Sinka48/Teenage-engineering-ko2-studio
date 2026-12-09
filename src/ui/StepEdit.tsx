import { useEffect, useRef } from 'react';
import { GroupId, PAD_LABELS } from '../format/project';
import { stepOffset, useStore } from '../store';
import { engine, loadSlotAudio } from '../controller';
import { DragNum } from './controls';
import { noteName } from './modes';
import { FloatWin } from './FloatWin';

/**
 * Edit one note of the pattern: only what the KO II stores per note
 * (velocity, note, length, timing). Sound settings live on the pad.
 */
export function StepEdit({ group, patNo, index, step, stepTicks, len, x, y, onClose }: {
  group: GroupId; patNo: number; index: number; step: number; stepTicks: number; len: number; x: number; y: number; onClose: () => void;
}) {
  const s = useStore();
  const box = useRef<HTMLDivElement>(null);
  const pat = s.project.groups[group].patterns[patNo];
  const n = pat?.notes[index];
  const pd = n ? s.project.groups[group].pads[n.pad] : undefined;

  useEffect(() => { useStore.getState().checkpoint(); }, []);
  useEffect(() => {
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', esc);
    return () => window.removeEventListener('keydown', esc);
  }, [onClose]);
  useEffect(() => { if (!n) onClose(); }, [n, onClose]);
  if (!n || !pd) return null;

  const set = (patch: Partial<typeof n>, final: boolean) => s.edit((p) => {
    const m = p.groups[group].patterns[patNo]?.notes[index];
    if (m) Object.assign(m, patch);
  }, { noUndo: !final });
  const off = stepOffset(n.tick, stepTicks);
  const lim = Math.ceil(stepTicks / 2) - 1;
  const keyed = pd.playMode !== 0 || s.keys;
  const play = () => { if (pd.slot) void loadSlotAudio(pd.slot).then(() => engine.trigger(group, n.pad, { note: n.note, velocity: n.velocity, durSec: keyed ? (n.duration * 60) / (96 * s.project.bpm) : undefined })); };
  const del = () => { s.edit((p) => { p.groups[group].patterns[patNo]?.notes.splice(index, 1); }); onClose(); };

  const W = 270;
  const left = Math.max(8, Math.min(x, window.innerWidth - W - 8));
  const top = Math.max(8, Math.min(y, window.innerHeight - 330));
  return (
    <FloatWin id="step" title={`step · ${group.toUpperCase()}${String(patNo).padStart(2, '0')} · pad ${PAD_LABELS[n.pad] === 'E' ? '⏎' : PAD_LABELS[n.pad]} · step ${step + 1}`}
      def={{ x: left, y: top, w: W, h: 280 }} onClose={onClose} closeTitle="close (Esc)">
    <div className="step-edit" ref={box}>
      <div className="se-grid">
        <label>velocity</label>
        <DragNum value={n.velocity} min={1} max={127} onChange={(v, f) => set({ velocity: v }, f)} />
        <span className="se-hint">{n.velocity < 50 ? 'soft' : n.velocity < 100 ? 'med' : 'hard'}</span>

        <label>note</label>
        <DragNum value={n.note} min={0} max={127} onChange={(v, f) => set({ note: v }, f)} />
        <span className="se-hint">{noteName(n.note)}{!keyed && n.note !== 60 ? ' · plays only in KEY / LEG' : ''}</span>

        <label>length</label>
        <DragNum value={n.duration} min={1} max={len} onChange={(v, f) => set({ duration: v }, f)} />
        <span className="se-hint">{(n.duration / stepTicks).toFixed(n.duration % stepTicks ? 1 : 0)} {n.duration === stepTicks ? 'step' : 'steps'}{pd.playMode === 0 ? ' · oneshot ignores it' : ''}</span>

        <label>timing</label>
        <DragNum value={off} min={-lim} max={lim} onChange={(v, f) => set({ tick: (((step * stepTicks + v) % len) + len) % len }, f)} />
        <span className="se-hint">{off === 0 ? 'on the grid' : `${Math.abs(off)} ticks ${off < 0 ? 'early' : 'late'}`}</span>
      </div>
      <div className="se-acts">
        <button className="btn sm" onClick={play}>▶ play</button>
        {off !== 0 && <button className="btn sm ghost" onClick={() => set({ tick: step * stepTicks }, true)}>snap to grid</button>}
        <button className="btn sm ghost" onClick={del}>delete</button>
      </div>
      <p className="se-note">These are all the KO II stores per step. Level, filter, pan and the rest belong to the pad (sound edit) or change over time with fader moves.</p>
    </div>
    </FloatWin>
  );
}
