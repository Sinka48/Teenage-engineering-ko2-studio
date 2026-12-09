import { useEffect, useMemo, useRef, useState } from 'react';
import { GroupId, PAD_LABELS } from '../format/project';
import { useStore } from '../store';
import { previewSlot, swapPadSample } from '../controller';

/**
 * Sample selector next to a pad name: ▲ number ▼ steps to the next / previous
 * sample in the library (like turning through sounds on the KO II) and plays it;
 * clicking the number opens the searchable list.
 */
export function SwapButton({ group, pad }: { group: GroupId; pad: number }) {
  const [at, setAt] = useState<{ x: number; y: number } | null>(null);
  const slot = useStore((s) => s.project.groups[group].pads[pad].slot);
  const library = useStore((s) => s.library);
  const stop = (e: React.SyntheticEvent) => e.stopPropagation();
  const step = (dir: 1 | -1) => {
    const slots = Object.values(library).filter(Boolean).map((e) => e.slot).sort((a, b) => a - b);
    if (!slots.length) return;
    const next = dir > 0 ? slots.find((n) => n > (slot || 0)) ?? slots[0] : [...slots].reverse().find((n) => n < (slot || 1000)) ?? slots[slots.length - 1];
    swapPadSample(group, pad, next);
    void previewSlot(next);
  };
  const btn = (dir: 1 | -1) => (
    <button className="sel-arrow" title={dir > 0 ? 'next sample' : 'previous sample'} onPointerDown={stop} onPointerUp={stop}
      onClick={(e) => { e.stopPropagation(); step(dir); }}>{dir > 0 ? '▲' : '▼'}</button>
  );
  return (
    <span className="sample-sel" onPointerDown={stop} onPointerUp={stop} onClick={stop}>
      {btn(1)}
      <button className="sel-no" title="choose sample from the list"
        onClick={(e) => { const r = (e.currentTarget as HTMLElement).getBoundingClientRect(); setAt(at ? null : { x: r.right + 4, y: r.top }); }}>
        {slot ? String(slot).padStart(3, '0') : '---'}
      </button>
      {btn(-1)}
      {at && <SamplePicker group={group} pad={pad} x={at.x} y={at.y} onClose={() => setAt(null)} />}
    </span>
  );
}

function SamplePicker({ group, pad, x, y, onClose }: { group: GroupId; pad: number; x: number; y: number; onClose: () => void }) {
  const library = useStore((s) => s.library);
  const current = useStore((s) => s.project.groups[group].pads[pad].slot);
  const [q, setQ] = useState('');
  const [hi, setHi] = useState(0);
  const box = useRef<HTMLDivElement>(null);
  const list = useMemo(() => {
    const t = q.trim().toLowerCase();
    return Object.values(library).filter(Boolean).sort((a, b) => a.slot - b.slot)
      .filter((e) => !t || e.name.toLowerCase().includes(t) || String(e.slot).padStart(3, '0').startsWith(t));
  }, [library, q]);

  useEffect(() => {
    const away = (e: PointerEvent) => { if (box.current && !box.current.contains(e.target as Node)) onClose(); };
    const t = setTimeout(() => window.addEventListener('pointerdown', away), 0);
    return () => { clearTimeout(t); window.removeEventListener('pointerdown', away); };
  }, [onClose]);
  useEffect(() => { const i = list.findIndex((e) => e.slot === current); setHi(i >= 0 && !q ? i : 0); }, [q]); // eslint-disable-line
  useEffect(() => { box.current?.querySelector('.pk-row.hi')?.scrollIntoView({ block: 'nearest' }); }, [hi]);

  const pick = (slot: number) => { swapPadSample(group, pad, slot); onClose(); };
  const H = 320;
  const top = Math.max(8, Math.min(y, window.innerHeight - H - 8));
  const left = Math.min(x, window.innerWidth - 268);
  return (
    <div className="picker" ref={box} style={{ top, left }} onPointerDown={(e) => e.stopPropagation()} onClick={(e) => e.stopPropagation()}>
      <div className="pk-top">
        <b>{group.toUpperCase()} {PAD_LABELS[pad] === 'E' ? '⏎' : PAD_LABELS[pad]}</b>
        <input autoFocus placeholder="find sample or slot" value={q} onChange={(e) => setQ(e.target.value)}
          onKeyDown={(e) => {
            e.stopPropagation();
            if (e.key === 'ArrowDown') { e.preventDefault(); const n = Math.min(list.length - 1, hi + 1); setHi(n); if (list[n]) void previewSlot(list[n].slot); }
            else if (e.key === 'ArrowUp') { e.preventDefault(); const n = Math.max(0, hi - 1); setHi(n); if (list[n]) void previewSlot(list[n].slot); }
            else if (e.key === 'Enter' && list[hi]) pick(list[hi].slot);
            else if (e.key === 'Escape') onClose();
          }} />
      </div>
      <div className="pk-list">
        {list.length === 0 && <div className="pk-empty">{Object.keys(library).length ? 'no match' : 'no samples yet: connect the KO II or import audio in the samples tab'}</div>}
        {list.map((e, i) => (
          <div key={e.slot} className={`pk-row ${i === hi ? 'hi' : ''} ${e.slot === current ? 'cur' : ''}`} onMouseEnter={() => setHi(i)}>
            <button className="pk-play" title="listen" onClick={() => void previewSlot(e.slot)}>▶</button>
            <span className="pk-name" onClick={() => pick(e.slot)} title="put this sample on the pad">
              <span className="no">{String(e.slot).padStart(3, '0')}</span> {e.name}
            </span>
            {e.localOnly && <span className="pk-tag" title="only in the browser: uploaded to the KO II when you save">new</span>}
          </div>
        ))}
      </div>
      <div className="pk-foot">▶ listen · click name to load it on the pad · ↑↓ Enter</div>
    </div>
  );
}
