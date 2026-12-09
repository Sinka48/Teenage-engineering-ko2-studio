import { useRef, useState } from 'react';

/** Start a vertical drag; calls onDelta with accumulated pixels (up = positive). */
export function startDrag(e: React.PointerEvent, onDelta: (dy: number, ev: PointerEvent) => void, onEnd?: () => void) {
  e.preventDefault();
  const y0 = e.clientY;
  const move = (ev: PointerEvent) => onDelta(y0 - ev.clientY, ev);
  const up = () => {
    window.removeEventListener('pointermove', move);
    window.removeEventListener('pointerup', up);
    onEnd?.();
  };
  window.addEventListener('pointermove', move);
  window.addEventListener('pointerup', up);
}

/** LCD-style number: drag up/down to change, double-click to type. */
export function DragNum(props: {
  value: number; min: number; max: number; step?: number; onChange: (v: number, final: boolean) => void;
  format?: (v: number) => string; pxPerStep?: number; title?: string; width?: number;
}) {
  const { value, min, max, step = 1, onChange, format, pxPerStep = 4 } = props;
  const [editing, setEditing] = useState(false);
  const last = useRef(value);
  if (editing)
    return (
      <input
        className="num" autoFocus defaultValue={value} style={props.width ? { width: props.width } : undefined}
        onBlur={(e) => { setEditing(false); commit(e.currentTarget.value); }}
        onKeyDown={(e) => { if (e.key === 'Enter') e.currentTarget.blur(); if (e.key === 'Escape') setEditing(false); e.stopPropagation(); }}
      />
    );
  function commit(text: string) {
    const v = Number(text);
    if (Number.isFinite(v)) onChange(clamp(v, min, max), true);
  }
  return (
    <span
      className="num" title={props.title ?? 'drag up/down · double-click to type'} style={props.width ? { minWidth: props.width } : undefined}
      onDoubleClick={() => setEditing(true)}
      onPointerDown={(e) => {
        const start = value;
        last.current = value;
        startDrag(e, (dy, ev) => {
          const fine = ev.shiftKey ? 0.25 : 1;
          const v = clamp(round(start + Math.round((dy / pxPerStep) * fine) * step, step), min, max);
          if (v !== last.current) { last.current = v; onChange(v, false); }
        }, () => onChange(last.current, true));
      }}
      onWheel={(e) => onChange(clamp(round(value + (e.deltaY < 0 ? step : -step), step), min, max), true)}
    >
      {format ? format(value) : value}
    </span>
  );
}

export function Knob(props: {
  label?: string; value: number; min: number; max: number; onChange: (v: number, final: boolean) => void; format?: (v: number) => string;
  variant?: 'white' | 'orange' | 'black'; size?: number; disabled?: boolean; title?: string; showValue?: boolean; step?: number;
}) {
  const { value, min, max, step = 1 } = props;
  const angle = -135 + ((value - min) / (max - min || 1)) * 270;
  const last = useRef(value);
  return (
    <div className={`knob-box ${props.disabled ? 'dim' : ''}`} title={props.title}>
      <div
        className={`knob ${props.variant ?? 'white'}`}
        style={props.size ? { width: props.size, height: props.size } : undefined}
        onPointerDown={(e) => {
          if (props.disabled) return;
          const start = value;
          last.current = value;
          startDrag(e, (dy, ev) => {
            const span = (max - min) * (ev.shiftKey ? 0.25 : 1);
            const v = clamp(round(start + (dy / 160) * span, step), min, max);
            if (v !== last.current) { last.current = v; props.onChange(v, false); }
          }, () => props.onChange(last.current, true));
        }}
        onWheel={(e) => { if (!props.disabled) props.onChange(clamp(round(value + (e.deltaY < 0 ? step : -step), step), min, max), true); }}
      >
        <i style={{ transform: `rotate(${angle}deg)` }} />
      </div>
      {props.showValue && <span className="knob-val">{props.format ? props.format(value) : value}</span>}
      {props.label && <span className="knob-lbl">{props.label}</span>}
    </div>
  );
}

export function Seg<T extends string | number>(props: { value: T; options: { v: T; label: string }[]; onChange: (v: T) => void; className?: string }) {
  return (
    <div className={`seg ${props.className ?? ''}`}>
      {props.options.map((o) => (
        <button key={String(o.v)} data-g={String(o.v)} className={o.v === props.value ? 'on' : ''} onClick={() => props.onChange(o.v)}>{o.label}</button>
      ))}
    </div>
  );
}

const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));
const round = (v: number, step: number) => (step < 1 ? Math.round(v / step) * step : Math.round(v));

/**
 * Press handlers that work for mouse, pen and touch. Some touch browsers
 * (iPad) can swallow the pointer-down of a tap inside a scrolling list; the
 * click that still follows then acts as the press instead, never twice.
 */
let lastDown = 0;
export function pressProps(onDown: (e?: React.PointerEvent) => void, onUp?: () => void) {
  return {
    onPointerDown: (e: React.PointerEvent) => { if (e.button !== 0) return; lastDown = performance.now(); onDown(e); },
    onPointerUp: () => onUp?.(),
    onPointerCancel: () => onUp?.(),
    onPointerLeave: () => onUp?.(),
    onClick: () => { if (performance.now() - lastDown > 600) { onDown(); onUp && setTimeout(onUp, 150); } },
  };
}
