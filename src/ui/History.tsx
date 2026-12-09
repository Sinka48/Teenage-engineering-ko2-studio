// Undo / redo buttons and a clickable list of the steps of work. The steps are kept with
// the project in this browser, so they survive a reload.
import { useEffect, useMemo, useState } from 'react';
import { FADER_PARAMS, GROUP_IDS, PAD_LABELS, Project } from '../format/project';
import { useStore } from '../store';
import { FloatWin } from './FloatWin';

const lbl = (i: number) => (PAD_LABELS[i] === 'E' ? '⏎' : PAD_LABELS[i]);

/** A short name for what changed between two project states. */
export function diffLabel(a: Project, b: Project, names: (slot: number) => string | undefined): string {
  const out: string[] = [];
  if (a.bpm !== b.bpm) out.push(`tempo ${a.bpm} → ${b.bpm}`);
  if (a.scenes.length !== b.scenes.length) out.push(b.scenes.length > a.scenes.length ? `scene ${b.scenes.length} added` : 'scene removed');
  else if (JSON.stringify(a.scenes) !== JSON.stringify(b.scenes)) out.push('scenes changed');
  if (JSON.stringify(a.song) !== JSON.stringify(b.song)) out.push('song order');
  if (JSON.stringify(a.fx) !== JSON.stringify(b.fx)) out.push('master FX');
  if (JSON.stringify(a.faders) !== JSON.stringify(b.faders)) out.push('faders');
  for (const g of GROUP_IDS) {
    const ga = a.groups[g], gb = b.groups[g];
    gb.pads.forEach((pb, i) => {
      const pa = ga.pads[i];
      if (!pa) return;
      if (pa.slot !== pb.slot) out.push(`${g.toUpperCase()}${lbl(i)} sound → ${pb.slot ? names(pb.slot) ?? `#${pb.slot}` : 'empty'}`);
      else if (JSON.stringify(pa) !== JSON.stringify(pb)) {
        const what = (['volume', 'pitch', 'pan', 'attack', 'release', 'playMode'] as const).filter((k) => pa[k] !== pb[k]).map((k) => (k === 'volume' ? 'level' : k === 'playMode' ? 'mode' : k));
        out.push(`${g.toUpperCase()}${lbl(i)} ${what.join(', ') || 'sound edit'}`);
      }
    });
    const nos = new Set([...Object.keys(ga.patterns), ...Object.keys(gb.patterns)].map(Number));
    for (const n of nos) {
      const x = ga.patterns[n], y = gb.patterns[n];
      if (JSON.stringify(x) === JSON.stringify(y)) continue;
      const name = `${g.toUpperCase()}${String(n).padStart(2, '0')}`;
      if (!x || !y) { out.push(`${name} ${y ? 'new' : 'removed'}`); continue; }
      if (x.bars !== y.bars) out.push(`${name} ${y.bars} bar${y.bars > 1 ? 's' : ''}`);
      const dn = y.notes.length - x.notes.length;
      if (JSON.stringify(x.notes) !== JSON.stringify(y.notes)) out.push(`${name} notes ${dn > 0 ? `+${dn}` : dn < 0 ? dn : 'edited'}`);
      if (JSON.stringify(x.auto) !== JSON.stringify(y.auto)) out.push(`${name} fader ${[...new Set(y.auto.map((m) => FADER_PARAMS[m.param]))].join('/') || 'moves'}`);
    }
  }
  if (!out.length) return a.name !== b.name ? 'renamed' : 'small change';
  return out.length > 3 ? `${out.slice(0, 3).join(' · ')} +${out.length - 3} more` : out.join(' · ');
}

/** Go to a step: n < 0 undoes |n| steps, n > 0 redoes n steps. */
export function jump(n: number) {
  const s = useStore.getState();
  for (let k = 0; k < Math.abs(n); k++) (n < 0 ? s.undoEdit : s.redoEdit)();
}

export function UndoButtons({ onHistory }: { onHistory: () => void }) {
  const u = useStore((x) => x.undo.length);
  const r = useStore((x) => x.redo.length);
  return (
    <span className="undo-btns">
      <button className="btn ghost" disabled={!u} onClick={() => useStore.getState().undoEdit()} title="undo (⌘Z)">↶</button>
      <button className="btn ghost" disabled={!r} onClick={() => useStore.getState().redoEdit()} title="redo (⇧⌘Z)">↷</button>
      <button className="btn ghost" onClick={onHistory} title="every step of work in this project: click one to go back to it">history{u + r ? ` ${u}` : ''}</button>
    </span>
  );
}

export function HistoryWin({ onClose }: { onClose: () => void }) {
  const undo = useStore((x) => x.undo);
  const redo = useStore((x) => x.redo);
  const project = useStore((x) => x.project);
  const library = useStore((x) => x.library);
  const names = (slot: number) => library[slot]?.name;
  // states oldest → newest: undo..., current, redo (reversed)
  const rows = useMemo(() => {
    const states = [...undo, JSON.stringify(project), ...[...redo].reverse()];
    const parsed = states.map((x) => JSON.parse(x) as Project);
    return parsed.map((p, i) => ({ i, label: i === 0 ? 'start of history' : diffLabel(parsed[i - 1], p, names) }));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [undo, redo, project, library]);
  const cur = undo.length;
  // No scrolling: show one page of steps that fits the screen, with newer / older to move through them.
  const per = useRowsPerPage();
  const list = [...rows].reverse();
  const pages = Math.max(1, Math.ceil(list.length / per));
  const curPage = Math.floor((list.length - 1 - cur) / per);
  const [page, setPage] = useState(curPage);
  useEffect(() => { setPage(curPage); }, [curPage, per]);
  const pg = Math.min(page, pages - 1);
  const shown = list.slice(pg * per, pg * per + per);
  return (
    <FloatWin id="history" title="history · steps of work" className="histwin" autoHeight def={{ x: Math.max(8, window.innerWidth - 420), y: 90, w: 380, h: 400 }} onClose={onClose} closeTitle="close">
      <div className="hist">
        <div className="hist-acts">
          <button className="btn sm" disabled={!undo.length} onClick={() => jump(-1)}>↶ undo</button>
          <button className="btn sm" disabled={!redo.length} onClick={() => jump(1)}>↷ redo</button>
          <span className="se-hint">click a step to go back to it · steps after it stay as redo until you change something</span>
        </div>
        <ol className="hist-list">
          {shown.map((r) => (
            <li key={r.i} className={`${r.i === cur ? 'cur' : ''} ${r.i > cur ? 'future' : ''}`}>
              <button onClick={() => jump(r.i - cur)} disabled={r.i === cur} title={r.i === cur ? 'you are here' : r.i < cur ? `undo ${cur - r.i} step${cur - r.i > 1 ? 's' : ''}` : `redo ${r.i - cur} step${r.i - cur > 1 ? 's' : ''}`}>
                <span className="hist-n">{r.i}</span><span className="hist-l">{r.label}</span>{r.i === cur && <span className="hist-here">now</span>}
              </button>
            </li>
          ))}
        </ol>
        {pages > 1 && (
          <div className="hist-pages">
            <button className="btn sm ghost" disabled={pg === 0} onClick={() => setPage(pg - 1)}>◂ newer</button>
            <span className="mono">{pg + 1} / {pages}</span>
            <button className="btn sm ghost" disabled={pg >= pages - 1} onClick={() => setPage(pg + 1)}>older ▸</button>
          </div>
        )}
        <p className="se-note">Keeps the last 60 steps of this project, saved in this browser with the project.</p>
      </div>
    </FloatWin>
  );
}

/** How many history rows fit on screen without scrolling. */
function useRowsPerPage() {
  const calc = () => Math.max(5, Math.min(20, Math.floor((window.innerHeight - 300) / 27)));
  const [n, setN] = useState(calc);
  useEffect(() => {
    const f = () => setN(calc());
    window.addEventListener('resize', f);
    return () => window.removeEventListener('resize', f);
  }, []);
  return n;
}
