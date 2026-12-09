// A two-octave keyboard for the selected sound when its pad is in KEY or
// LEGATO mode (or KEYS is on): it plays the same notes the KO II would play
// from its pads in KEYS mode, just over a wider range. QWERTY plays it too.
import { inScale, SCALES } from '../format/project';
import { useStore } from '../store';
import { noteName } from './modes';
import { PIANO_LETTERS, pianoDown, pianoShown, pianoUp } from './transport';

const BLACK = new Set([1, 3, 6, 8, 10]);
const PLAY_MODES = ['one shot', 'key', 'legato'];

export function Piano() {
  const s = useStore();
  if (!pianoShown()) return null;
  const { group, pad, pianoOct, pianoHeld, qwerty, scale, keyRoot } = s;
  const NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
  const pd = s.project.groups[group].pads[pad];
  const lo = pianoOct * 12;
  const notes = Array.from({ length: 25 }, (_, i) => lo + i).filter((n) => n <= 127);
  const whites = notes.filter((n) => !BLACK.has(n % 12));
  const name = pd.slot ? s.library[pd.slot]?.name ?? `#${pd.slot}` : 'empty pad';
  const setOct = (d: number) => useStore.setState({ pianoOct: Math.max(0, Math.min(8, pianoOct + d)) });

  const key = (n: number) => {
    const i = n - lo;
    const letter = qwerty && i < PIANO_LETTERS.length ? PIANO_LETTERS[i] : '';
    const on = pianoHeld.includes(n);
    const black = BLACK.has(n % 12);
    const wi = whites.filter((w) => w < n).length; // white keys to the left
    const style = black ? { left: `calc(${wi} * var(--wk) - var(--bk) / 2)` } : { left: `calc(${wi} * var(--wk))` };
    return (
      <button key={n} className={`pk ${black ? 'b' : 'w'} ${on ? 'on' : ''} ${n === pd.rootNote ? 'root' : ''} ${scale && !inScale(n, scale, keyRoot) ? 'out' : ''} ${scale && (n - keyRoot) % 12 === 0 ? 'tonic' : ''}`} style={style}
        title={`${noteName(n)}${letter ? ` · key ${letter}` : ''}${n === pd.rootNote ? ' · root (plays the sample as recorded)' : ''}`}
        onPointerDown={(e) => { e.preventDefault(); (e.currentTarget as HTMLElement).releasePointerCapture?.(e.pointerId); pianoDown(n); }}
        onPointerUp={() => pianoUp(n)}
        onPointerCancel={() => pianoHeld.includes(n) && pianoUp(n)}
        onPointerLeave={() => pianoHeld.includes(n) && pianoUp(n)}
        onPointerEnter={(e) => { if (e.buttons & 1) pianoDown(n); }}>
        {letter && <span className="ltr">{letter}</span>}
        {!black && n % 12 === 0 && <span className="oct">{noteName(n)}</span>}
      </button>
    );
  };

  return (
    <div className="piano">
      <div className="piano-bar">
        <b>{group.toUpperCase()}{pad + 1}</b>
        <span className="nm">{name}</span>
        <span className="muted">{s.keys ? 'KEYS' : PLAY_MODES[pd.playMode]}</span>
        <span className="spacer" />
        <button className="btn sm ghost" onClick={() => setOct(-1)} title="octave down (Z)">−</button>
        <span className="mono">{noteName(lo)}</span>
        <button className="btn sm ghost" onClick={() => setOct(1)} title="octave up (X)">+</button>
        <button className="btn sm hum-btn" onClick={() => window.dispatchEvent(new Event('ko2-open-voice'))} title="sing a melody or arp onto this pad">🎙 sing</button>
        <button className={`btn sm ${qwerty ? '' : 'ghost'}`} onClick={() => useStore.setState({ qwerty: !qwerty })}
          title={qwerty ? 'QWERTY plays the piano (A W S E D F T G Y H U J K O L P ;, Z/X octave). Click to give the letter keys back to the buttons.' : 'Letter keys work the buttons. Click to play the piano from QWERTY.'}>qwerty {qwerty ? 'on' : 'off'}</button>
      </div>
      <div className="piano-scale" title="The KO II's KEYS scales. On the device: SHIFT + ERASE (system) → SCA. Hold KEYS + a pad to set the root, KEYS + − / + for the octave. Keys outside the scale are dimmed here.">
        <span className="muted">scale</span>
        {SCALES.map((sc, i) => (
          <button key={sc.id} className={scale === i ? 'on' : ''} title={sc.name} onClick={() => useStore.setState({ scale: i })}>{sc.id}</button>
        ))}
        <span className="muted" style={{ marginLeft: 8 }}>root</span>
        <select value={keyRoot} onChange={(e) => useStore.setState({ keyRoot: +e.target.value })}>
          {NAMES.map((nm, i) => <option key={i} value={i}>{nm}</option>)}
        </select>
        <span className="muted">{SCALES[scale].name}</span>
      </div>
      <div className="piano-keys" style={{ ['--n' as string]: whites.length }}>
        {whites.map(key)}
        {notes.filter((n) => BLACK.has(n % 12)).map(key)}
      </div>
    </div>
  );
}
