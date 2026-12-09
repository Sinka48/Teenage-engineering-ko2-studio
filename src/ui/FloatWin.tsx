import { useEffect, useRef, useState } from 'react';

type Box = { x: number; y: number; w: number; h: number; min?: boolean; max?: boolean; rx?: number; ry?: number };
const TRAY_W = 262;
/** Minimized windows line up in a tray at the bottom-left; they remember where they were open. */
const trayPos = (id: string) => {
  const taken = [...document.querySelectorAll<HTMLElement>('.floatwin.min')].filter((n) => n.dataset.id !== id).map((n) => Math.round((n.offsetLeft - 8) / TRAY_W));
  let k = 0; while (taken.includes(k)) k++;
  return { x: 8 + k * TRAY_W, y: window.innerHeight - 40 };
};
const restore = (o: Box): Box => {
  const h = Math.min(o.h, window.innerHeight * 0.8);
  const x = o.rx ?? Math.max(8, Math.min(o.x, window.innerWidth - o.w - 8));
  const y = o.ry ?? o.y;
  return { ...o, min: false, x, y: Math.max(0, Math.min(y, window.innerHeight - h - 8)) };
};
const load = (id: string, d: Box): Box => {
  try { const v = JSON.parse(localStorage.getItem(`ko2-win-${id}`) || 'null'); if (v && typeof v.x === 'number') return { ...d, ...v }; } catch { /* ignore */ }
  return d;
};
const save = (id: string, b: Box) => { try { localStorage.setItem(`ko2-win-${id}`, JSON.stringify(b)); } catch { /* ignore */ } };
const clamp = (b: Box): Box => ({
  ...b,
  x: Math.max(-b.w + 80, Math.min(window.innerWidth - 80, b.x)),
  y: Math.max(0, Math.min(window.innerHeight - 30, b.y)),
});

/** A floating window over the app: drag by its bar, resize from the bottom-right corner. Position and size are remembered. */
export function FloatWin({ id, title, def, onDock, onClose, closeTitle, className = '', autoHeight = false, children }: { id: string; title: string; def: Box; onDock?: () => void; onClose?: () => void; closeTitle?: string; className?: string; autoHeight?: boolean; children: React.ReactNode }) {
  const [b, setB] = useState<Box>(() => clamp(load(id, def)));
  const ref = useRef<HTMLDivElement>(null);
  const [top, setTop] = useState(false);
  const liftRef = useRef<() => void>(() => {});

  useEffect(() => { save(id, b); }, [id, b]);
  useEffect(() => {
    const show = (e: Event) => { if ((e as CustomEvent).detail === id) setB((o) => (o.min ? restore(o) : o)); };
    window.addEventListener('ko2-win-show', show);
    return () => window.removeEventListener('ko2-win-show', show);
  }, [id]);
  // Windows that size to their content never scroll inside: when the content grows past the
  // bottom of the screen, the window moves up to make room (and only scrolls if it is taller than the screen).
  useEffect(() => {
    if (!autoHeight) return;
    const el = ref.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const lift = () => {
      const r = el.getBoundingClientRect();
      if (el.classList.contains('min') || el.classList.contains('max') || el.classList.contains('dragging')) return;
      const body = el.querySelector<HTMLElement>('.fw-body');
      const need = body ? body.scrollHeight - body.clientHeight : 0; // content hidden below
      const over = r.bottom - (window.innerHeight - 8);
      if (over > 0 || need > 0) {
        const up = Math.max(over, need);
        setB((o) => (o.min || o.max ? o : { ...o, y: Math.max(8, o.y - up) }));
      }
    };
    liftRef.current = () => requestAnimationFrame(lift);
    const ro = new ResizeObserver(lift);
    ro.observe(el);
    const body = el.querySelector('.fw-body > *');
    if (body) ro.observe(body);
    lift();
    return () => ro.disconnect();
  }, [autoHeight, b.min, b.max]);
  useEffect(() => {
    const fit = () => setB((o) => clamp(o));
    window.addEventListener('resize', fit);
    return () => window.removeEventListener('resize', fit);
  }, []);

  // Drag from the black bar or the panel's own header (not from its buttons / fields).
  const drag = (e: React.PointerEvent) => {
    const t = e.target as HTMLElement;
    if (e.button !== 0 || t.closest('button, input, select, textarea, .sample-sel')) return;
    if (!t.closest('.fw-bar, .inspector > h3, .piano-bar')) return;
    if (b.max && !b.min) return;
    e.preventDefault();
    e.stopPropagation();
    const el = ref.current!;
    const x0 = e.clientX - el.offsetLeft, y0 = e.clientY - el.offsetTop;
    try { (e.target as Element).setPointerCapture?.(e.pointerId); } catch { /* ignore */ }
    el.classList.add('dragging');
    const move = (ev: PointerEvent) => { ev.preventDefault(); setB((o) => clamp({ ...o, x: ev.clientX - x0, y: ev.clientY - y0 })); };
    const up = () => {
      el.classList.remove('dragging');
      liftRef.current();
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      window.removeEventListener('pointercancel', up);
    };
    window.addEventListener('pointermove', move, { passive: false });
    window.addEventListener('pointerup', up);
    window.addEventListener('pointercancel', up);
  };

  // Resize from the bottom-right corner (works with mouse and touch).
  const resize = (e: React.PointerEvent) => {
    e.preventDefault(); e.stopPropagation();
    const x0 = e.clientX, y0 = e.clientY, w0 = b.w, h0 = b.h;
    const el = ref.current!;
    el.classList.add('dragging');
    const move = (ev: PointerEvent) => {
      ev.preventDefault();
      setB((o) => ({ ...o, w: Math.max(260, Math.min(window.innerWidth - o.x - 4, w0 + ev.clientX - x0)), h: autoHeight ? o.h : Math.max(120, Math.min(window.innerHeight - o.y - 4, h0 + ev.clientY - y0)) }));
    };
    const up = () => { el.classList.remove('dragging'); window.removeEventListener('pointermove', move); window.removeEventListener('pointerup', up); window.removeEventListener('pointercancel', up); };
    window.addEventListener('pointermove', move, { passive: false });
    window.addEventListener('pointerup', up);
    window.addEventListener('pointercancel', up);
  };

  return (
    <div ref={ref} data-id={id} className={`floatwin ${className} ${top ? 'top' : ''} ${b.min ? 'min' : ''} ${b.max && !b.min ? 'max' : ''} ${autoHeight && !(b.max && !b.min) ? 'autoh' : ''}`}
      style={b.max && !b.min ? { left: 8, top: 8, width: 'calc(100vw - 16px)', height: 'calc(100vh - 16px)' } : { left: b.x, top: b.y, width: b.min ? TRAY_W - 8 : b.w, height: b.min || autoHeight ? undefined : b.h, maxHeight: autoHeight ? `calc(100vh - ${Math.max(0, b.y) + 8}px)` : undefined }}
      onPointerDownCapture={(e) => { document.querySelectorAll('.floatwin.top').forEach((n) => n !== ref.current && n.classList.remove('top')); setTop(true); drag(e); }}>
      <div className="fw-bar" title="drag to move · corner to resize · double-click for full screen" onDoubleClick={(e) => { if (!(e.target as HTMLElement).closest('button')) setB((o) => (o.min ? o : { ...o, max: !o.max })); }}>
        <span className="fw-grip">⠿</span>
        <span className="fw-title">{title}</span>
        <button className="fw-btn" onClick={() => setB((o) => (o.min ? restore(o) : { ...o, min: true, rx: o.x, ry: o.y, ...trayPos(id) }))} title={b.min ? 'restore' : 'minimize'}>{b.min ? '▢' : '–'}</button>
        {!b.min && <button className="fw-btn" onClick={() => setB((o) => ({ ...o, max: !o.max }))} title={b.max ? 'back to window size' : 'full screen'}>{b.max ? '❐' : '⛶'}</button>}
        {onDock && <button className="fw-btn" onClick={onDock} title="put back into the layout">dock</button>}
        {onClose && <button className="fw-btn" onClick={onClose} title={closeTitle ?? (id === 'keys' ? 'close (KEYS opens it again)' : 'close (SAMPLE opens it again)')}>×</button>}
      </div>
      {!b.min && <div className="fw-body">{children}</div>}
      {!b.min && !b.max && <div className="fw-resize" onPointerDown={resize} title={autoHeight ? "drag to change the width (height follows the content)" : "drag to resize"} />}
    </div>
  );
}
