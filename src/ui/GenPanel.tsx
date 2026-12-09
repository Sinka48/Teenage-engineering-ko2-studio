import { useEffect, useRef, useState } from 'react';
import { SCALES } from '../format/project';
import { useStore } from '../store';
import { ARP_PRESETS, ArpPreset, BassStyle, ChordStyle, GENRES, GenreId, genreById, LeadStyle, Part, PROGS } from '../gen/generate';
import { defaultPartsFor } from '../gen/kit';
import { generateIntoCurrent, generateScene, generateSong, groupParts, makeVariation, padPart, Section, SONG_ORDER, VariationKind } from '../gen/apply';
import { GROUP_IDS, GroupId, PAD_LABELS } from '../format/project';
import { padRoles, partOfRole } from '../gen/generate';
import { DragNum, Seg } from './controls';
import { togglePlay } from './transport';
import { noteName } from './modes';
import { FloatWin } from './FloatWin';

interface Saved {
  genre: GenreId; groove: number; part: Part | 'auto'; section: Section; bars: number; fill: boolean;
  density: number; variation: number; humanize: number; shuffle: number; rolls: number; sync: number;
  scale: number; root: number; prog: number; octave: number;
  bass: BassStyle; lead: LeadStyle; chords: ChordStyle; locks: Part[]; tempo: boolean; mutate: number;
  arpPreset: ArpPreset | 'random'; arpRate: number; arpRange: number; arpGate: number; only: boolean;
}
const DEF: Saved = {
  genre: 'house', groove: -1, part: 'auto', section: 'groove', bars: 2, fill: true,
  density: 50, variation: 40, humanize: 15, shuffle: 0, rolls: 0, sync: 0,
  scale: 2, root: 9, prog: -1, octave: 0, bass: 'auto', lead: 'auto', chords: 'auto', locks: [], tempo: false, mutate: 35,
  arpPreset: 'up', arpRate: 24, arpRange: 1, arpGate: 60, only: false,
};
const secLoad = (): Record<string, boolean> => { try { return JSON.parse(localStorage.getItem('ko2-gen-sec') ?? '{}'); } catch { return {}; } };
/** A section that opens and closes; closed it shows a one-line summary of its settings. */
function Sec({ id, title, summary, open, onToggle, children }: { id: string; title: string; summary: string; open: boolean; onToggle: (id: string) => void; children: React.ReactNode }) {
  return (
    <section className={`gen-sec ${open ? 'open' : ''}`}>
      <button className="gen-sec-h" onClick={() => onToggle(id)} aria-expanded={open}>
        <span className="gen-sec-t">{open ? '▾' : '▸'} {title}</span>
        {!open && <span className="gen-sec-sum">{summary}</span>}
      </button>
      {open && <div className="gen-body">{children}</div>}
    </section>
  );
}
const load = (): Saved => { try { const v = { ...DEF, ...JSON.parse(localStorage.getItem('ko2-gen') ?? '{}') }; if (!GENRES.some((g) => g.id === v.genre)) v.genre = 'house'; return v; } catch { return DEF; } };

const PARTS: { v: Part | 'auto'; label: string }[] = [
  { v: 'auto', label: 'auto' }, { v: 'drums', label: 'drums' }, { v: 'perc', label: 'perc' }, { v: 'bass', label: 'bass' }, { v: 'chords', label: 'chords' }, { v: 'melody', label: 'melody' }, { v: 'arp', label: 'arp' },
];
const LOCKABLE: Part[] = ['drums', 'perc', 'bass', 'chords', 'melody'];
const RATES = [{ v: 48, label: '1/8' }, { v: 24, label: '1/16' }, { v: 16, label: '1/16T' }, { v: 12, label: '1/32' }];
const SECTIONS: { v: Section; label: string }[] = [{ v: 'intro', label: 'intro' }, { v: 'groove', label: 'groove' }, { v: 'break', label: 'break' }, { v: 'drop', label: 'drop' }];
const BASS: { v: BassStyle; label: string }[] = [
  { v: 'auto', label: 'genre pick' }, { v: 'root', label: 'root notes' }, { v: 'offbeat', label: 'off-beat' }, { v: 'octave', label: 'octave jumps' }, { v: 'walking', label: 'walking' },
  { v: 'arp', label: 'arpeggio' }, { v: 'sub', label: 'long sub / 808' }, { v: 'syncopated', label: 'syncopated' }, { v: 'acid', label: 'acid line' },
];
const LEAD: { v: LeadStyle; label: string }[] = [
  { v: 'auto', label: 'genre pick' }, { v: 'motif', label: 'motif' }, { v: 'riff', label: 'short riff' }, { v: 'calls', label: 'call & answer' }, { v: 'arp', label: 'arpeggio' },
  { v: 'sparse', label: 'few long notes' }, { v: 'stabs', label: 'stabs' }, { v: 'rising', label: 'rising run' },
];
const CHORDS: { v: ChordStyle; label: string }[] = [
  { v: 'auto', label: 'genre pick' }, { v: 'held', label: 'held' }, { v: 'stabs', label: 'stabs' }, { v: 'skank', label: 'off-beat skank' }, { v: 'pulse', label: '8th pulse' }, { v: 'push', label: 'pushed' },
];
const rnd = <T,>(a: T[]) => a[Math.floor(Math.random() * a.length)];
const rint = (lo: number, hi: number) => Math.round(lo + Math.random() * (hi - lo));

/** Generator: writes plain KO II notes made from genre rules and the project's own sounds. */
export function GenPanel({ mode, onClose }: { mode: 'pattern' | 'scene'; onClose: () => void }) {
  const s = useStore();
  const [o, setO] = useState<Saved>(load);
  const [last, setLast] = useState<string>('');
  const [secs, setSecs] = useState<Record<string, boolean>>(() => ({ style: true, feel: false, key: false, keep: false, ...secLoad() }));
  const toggleSec = (id: string) => setSecs((x) => { const opening = !x[id]; const n = { ...(opening && window.innerHeight < 960 ? { style: false, feel: false, key: false, keep: false } : x), [id]: opening }; try { localStorage.setItem('ko2-gen-sec', JSON.stringify(n)); } catch { /* */ } return n; });
  // pads picked by clicking their chips (empty = whole group)
  const [pick, setPick] = useState<{ g: GroupId; pads: number[] }>({ g: 'a', pads: [] });
  const picked = pick.g === s.group ? pick.pads.filter((i) => s.project.groups[s.group].pads[i]?.slot) : [];
  const seed = useRef(Math.floor(Math.random() * 1e9));
  const set = (p: Partial<Saved>) => setO((x) => { const n = { ...x, ...p }; try { localStorage.setItem('ko2-gen', JSON.stringify(n)); } catch { /* */ } return n; });
  const g = genreById(o.genre);

  useEffect(() => {
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', esc);
    return () => window.removeEventListener('keydown', esc);
  }, [onClose]);

  // live tweak: after a take, changing a setting reworks that same take (same seed) instead of stacking a new one
  const [live, setLive] = useState(() => { try { return localStorage.getItem('ko2-gen-live') !== '0'; } catch { return true; } });
  const take = useRef<{ undoLen: number; base: string; how: 'same' | 'mutate'; group: GroupId } | null>(null);
  const firstO = useRef(true);
  useEffect(() => {
    if (firstO.current) { firstO.current = false; return; }
    if (!live || mode !== 'pattern' || !take.current) return;
    const t = setTimeout(() => {
      const st = useStore.getState();
      const tk = take.current;
      if (!tk || st.group !== tk.group) return;
      // only rework it when nothing else was edited since that take
      if (st.undo.length !== tk.undoLen || st.undo[st.undo.length - 1] !== tk.base) { take.current = null; return; }
      useStore.setState({ project: JSON.parse(tk.base), undo: st.undo.slice(0, -1) });
      go(tk.how, o, true);
    }, 120);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [o]);
  const baseOf = (v: Saved) => ({
      genre: v.genre, bars: v.bars, density: v.density / 100, variation: v.variation / 100, humanize: v.humanize / 100, fill: v.fill, scale: v.scale, root: v.root, seed: seed.current,
      groove: v.groove, bassStyle: v.bass, leadStyle: v.lead, chordStyle: v.chords, prog: v.prog, shuffle: v.shuffle / 100, rolls: v.rolls / 100, sync: v.sync / 100, octave: v.octave,
  });
  const startPlay = () => { if (!useStore.getState().playing) { useStore.setState({ playMode: 'scene' }); void togglePlay(); } };
  /** Whole song: intro, groove, break, drop, outro scenes + song order, one undo step. */
  const song = () => {
    seed.current = Math.floor(Math.random() * 1e9);
    const gg = genreById(o.genre);
    if (o.tempo && s.project.bpm !== gg.bpm) s.edit((p) => { p.bpm = gg.bpm; });
    const r = generateSong(baseOf(o));
    if (!r) return;
    take.current = null;
    setLast(`song · scenes ${r.first}–${r.first + r.scenes - 1} · order ${SONG_ORDER.join(' · ')}`);
    if (!useStore.getState().playing) { useStore.setState({ playMode: 'song' }); void togglePlay(); }
  };
  /** A variation of this group's pattern on the next free pattern, in a new scene after this one. */
  const vary = (kind: VariationKind) => {
    seed.current = Math.floor(Math.random() * 1e9);
    const r = makeVariation({ ...baseOf(o), groove: o.groove }, kind, o.mutate / 100);
    if ('error' in r) { s.notify(String(r.error), 'error'); return; }
    take.current = null;
    setLast(`${kind === 'fill' ? 'fill' : 'B-part'} of ${r.from} → ${r.label} · new scene ${r.scene} · ${r.notes} notes`);
    startPlay();
  };
  const go = (how: 'same' | 'again' | 'mutate', ov?: Saved, rework = false) => {
    const v = ov ?? o;
    if (!rework && (how !== 'same' || !last)) seed.current = Math.floor(Math.random() * 1e9);
    const gg = genreById(v.genre);
    const base = {
      genre: v.genre, bars: v.bars, density: v.density / 100, variation: v.variation / 100, humanize: v.humanize / 100, fill: v.fill, scale: v.scale, root: v.root, seed: seed.current,
      groove: v.groove, bassStyle: v.bass, leadStyle: v.lead, chordStyle: v.chords, prog: v.prog, arp: v.part === 'arp' ? { preset: v.arpPreset === 'random' ? undefined : v.arpPreset, rate: v.arpRate, range: v.arpRange, gate: v.arpGate / 100 } : undefined, shuffle: v.shuffle / 100, rolls: v.rolls / 100, sync: v.sync / 100, octave: v.octave,
    };
    if (v.tempo && s.project.bpm !== gg.bpm) s.edit((p) => { p.bpm = gg.bpm; });
    if (mode === 'pattern') {
      const r = generateIntoCurrent(base, v.part, { locks: v.locks, mutate: how === 'mutate' ? v.mutate / 100 : 0, onlyPads: picked.length ? picked : undefined });
      setLast(`${how === 'mutate' ? 'mutated ' : ''}${r.label}: ${r.part}${r.groove ? ` · ${r.groove}` : ''} · ${r.pattern.notes.length} notes${r.loaded.length ? ` · loaded ${r.loaded.join(', ')}` : ''}`);
      if (r.message) s.notify(r.message, 'error');
      const st = useStore.getState();
      take.current = { undoLen: st.undo.length, base: st.undo[st.undo.length - 1], how: how === 'mutate' ? 'mutate' : 'same', group: st.group };
      if (rework) setLast((x) => `${x} · live`);
    } else {
      const sum = generateScene(base, v.section);
      if (!sum) return;
      const n = useStore.getState().scene + 1;
      setLast(sum.length ? `scene ${n}: ${sum.join(' · ')}` : `scene ${n}: no sounds found to play`);
      if (!sum.length) s.notify('No sounds in the groups yet. Put samples on the pads first.', 'error');
    }
    if (!useStore.getState().playing) { useStore.setState({ playMode: 'scene' }); void togglePlay(); }
  };

  /** Surprise me: random genre, groove, styles, chords and feel, then generate. */
  const surprise = () => {
    const gg = rnd(GENRES);
    const n: Saved = {
      ...o, genre: gg.id, groove: -1, prog: -1, bass: 'auto', lead: 'auto', chords: 'auto',
      density: rint(30, 85), variation: rint(20, 80), humanize: rint(5, 35), shuffle: gg.shuffle ? Math.round(gg.shuffle * 100) : rnd([0, 0, 20, 40]), rolls: rnd([0, 0, 30, 60]), sync: rnd([0, 0, 20, 50]),
      root: rint(0, 11), scale: rnd([2, 2, 3, 4, 9, 1, 6]), octave: rnd([0, 0, 0, -1, 1]),
    };
    set(n);
    go('again', n);
  };

  const pickGenre = (id: GenreId) => {
    const gg = genreById(id);
    set({ genre: id, groove: -1, shuffle: Math.round((gg.shuffle ?? 0) * 100) });
  };
  const toggleLock = (p: Part) => set({ locks: o.locks.includes(p) ? o.locks.filter((x) => x !== p) : [...o.locks, p] });
  const showMel = mode === 'scene' || o.part === 'auto' || o.part === 'melody';
  // arp follows the chords too
  const showBass = mode === 'scene' || o.part === 'auto' || o.part === 'bass';
  const showChords = mode === 'scene' || o.part === 'auto' || o.part === 'chords';

  return (
    <FloatWin id={`gen-${mode}`} title={`✦ generate ${mode === 'pattern' ? `pattern · group ${s.group.toUpperCase()}` : 'scene'}`} className="genwin" autoHeight
      def={{ x: Math.max(8, window.innerWidth - 640), y: 150, w: 620, h: Math.min(640, window.innerHeight - 170) }} onClose={onClose} closeTitle="close (Esc)">
    <div className="gen">
      <div className="gen-sticky">
      <div className="se-acts gen-top">
        <button className="btn primary" onClick={() => go('same')}>✦ generate</button>
        <button className="btn" onClick={() => go('again')} title="a new take with the same settings">↻ again</button>
        {mode === 'pattern' && <button className="btn" onClick={() => go('mutate')} title="keep most of what is there and change some notes">⟳ mutate</button>}
        {mode === 'pattern' && <DragNum value={o.mutate} min={5} max={100} onChange={(v) => set({ mutate: v })} format={(v) => `${v}%`} title="how much mutate changes" />}
        {mode === 'pattern' && <button className={`btn sm ${live ? 'dark' : 'ghost'} gen-live`} onClick={() => { const v = !live; setLive(v); try { localStorage.setItem('ko2-gen-live', v ? '1' : '0'); } catch { /* */ } }} title="live: after a take, changing any setting reworks that same take right away (one undo step). Off: settings only apply when you press generate.">{live ? '● live' : '○ live'}</button>}
        <button className="btn ghost" onClick={surprise} title="random genre, groove, styles, chords and feel">🎲 surprise me</button>
        {mode === 'scene' && <button className="btn dark" onClick={song} title={`a whole song in one go: ${SONG_ORDER.join(' · ')}. Scenes share one groove and chords, the song order is filled in. One undo step.`}>♫ whole song</button>}
      </div>
      {mode === 'pattern' && <div className="se-acts gen-vary">
        <span className="gen-k" title="writes to the next free pattern and adds a scene after this one that plays it">variation →</span>
        <button className="btn sm" onClick={() => vary('b')} title="B-part: keeps about half (mutate %) and adds new notes in the same style">＋ B-part</button>
        <button className="btn sm" onClick={() => vary('fill')} title="same pattern, the last beat becomes a drum fill">＋ fill</button>
      </div>}
      <div className="se-hint gen-last">{last || (mode === 'pattern' ? 'writes into this group’s pattern · ⌘Z undoes' : 'adds a new scene at the end of the song · ♫ whole song makes intro to outro')}</div>
      </div>
      {mode === 'pattern' && (() => {
        const grp = s.group;
        const pads = s.project.groups[grp].pads;
        const roles = padRoles(pads, (slot) => s.library[slot]?.name);
        const sc = s.project.scenes[Math.min(s.scene, s.project.scenes.length - 1)];
        const pno = sc.patterns[GROUP_IDS.indexOf(grp)];
        const sel = s.pad;
        const selName = pads[sel]?.slot ? (s.library[pads[sel].slot]?.name ?? `slot ${pads[sel].slot}`) : '';
        const some = picked.length > 0;
        const parts: Part[] = some ? (o.part === 'auto' ? [...new Set(picked.map((i) => padPart(roles[i])))] : [o.part]) : o.part === 'auto' ? groupParts(roles, 'groove', new Set()).filter((x) => !o.locks.includes(x)) : [o.part];
        const uses = some ? picked.map((i) => ({ i, pd: pads[i], part: padPart(roles[i]) })) : pads.map((pd, i) => ({ i, pd, part: partOfRole(roles[i]) })).filter((x) => x.pd.slot && x.part && (parts.includes(x.part) || (x.part === 'melody' && parts.includes('arp'))));
        const inUse = new Set(uses.map((x) => x.i));
        const all = pads.map((pd, i) => ({ i, pd })).filter((x) => x.pd.slot);
        const toggle = (i: number) => setPick({ g: grp, pads: picked.includes(i) ? picked.filter((x) => x !== i) : [...picked, i].sort((a, b) => a - b) });
        const onlySel = picked.length === 1 && picked[0] === sel;
        const lbl = (i: number) => (PAD_LABELS[i] === 'E' ? '⏎' : PAD_LABELS[i]);
        return (
          <div className="gen-target" style={{ ['--g' as string]: `var(--${grp})` }}>
            <span className="gen-k">group</span>
            <div className="gen-groups">
              {GROUP_IDS.map((g) => <button key={g} className={`g-${g} ${grp === g ? 'on' : ''}`} onClick={() => useStore.setState({ group: g as GroupId })} title={`generate into group ${g.toUpperCase()}`}>{g.toUpperCase()}</button>)}
            </div>
            <b className="gen-pat">{grp.toUpperCase()}{String(pno).padStart(2, '0')}</b>
            <span className="gen-parts">{parts.join(' + ') || 'nothing (all locked)'}</span>
            <div className="gen-only">
              <button className={!some ? 'on' : ''} onClick={() => setPick({ g: grp, pads: [] })} title="use every sound in this group that fits">whole group</button>
              {some && !onlySel ? <button className="on" title="click the sounds below to add or remove pads">{picked.length} pad{picked.length > 1 ? 's' : ''} picked</button>
                : <button className={onlySel ? 'on' : ''} onClick={() => setPick({ g: grp, pads: [sel] })} disabled={!selName} title="write notes only for the selected pad, the other pads keep their notes">{selName ? `only pad ${lbl(sel)} · ${selName}` : 'select a pad with a sound'}</button>}
              <span className="gen-k">click sounds below to pick pads</span>
            </div>
            <div className="gen-sounds">
              {all.length ? all.map((x) => <button key={x.i} className={`${inUse.has(x.i) ? 'on' : ''} ${picked.includes(x.i) ? 'picked' : ''}`} onClick={() => toggle(x.i)} title={picked.includes(x.i) ? 'picked · click to remove' : inUse.has(x.i) ? 'used by this take · click to pick only chosen pads' : 'not used now · click to pick'}><i>{lbl(x.i)}</i>{s.library[x.pd.slot]?.name ?? x.pd.slot}</button>)
                : <span className="muted">{pads.some((p) => p.slot) ? `no sound names match, so it loads fitting sounds into empty pads (or uses pad ${PAD_LABELS[s.pad]})` : `empty group: generate loads fitting ${o.part === 'auto' ? defaultPartsFor(grp).join(' + ') : o.part} sounds from your KO II library first`}</span>}
            </div>
          </div>
        );
      })()}
      <Sec id="style" title={mode === 'pattern' ? 'style · part' : 'style · section'} open={!!secs.style} onToggle={toggleSec}
        summary={`${g.name} · ${o.groove < 0 ? 'random groove' : g.grooves[o.groove]?.name ?? ''} · ${mode === 'pattern' ? o.part : o.section}${mode === 'pattern' && o.part === 'arp' ? ` ${o.arpPreset}` : ''}`}>
        <label>style</label>
        <div className="gen-chips">
          {GENRES.map((x) => (
            <button key={x.id} className={o.genre === x.id ? 'on' : ''} onClick={() => pickGenre(x.id)} title={`${x.name} · around ${x.bpm} BPM`}>{x.name}</button>
          ))}
        </div>
        <label>groove</label>
        <div className="gen-chips small">
          <button className={o.groove < 0 ? 'on' : ''} onClick={() => set({ groove: -1 })} title="a different groove of this style each take">random</button>
          {g.grooves.map((x, i) => <button key={x.name} className={o.groove === i ? 'on' : ''} onClick={() => set({ groove: i })}>{x.name}</button>)}
        </div>
        {mode === 'pattern' ? (
          <><label>part</label><Seg value={o.part} options={PARTS} onChange={(v) => set({ part: v })} /></>
        ) : (
          <><label>section</label><Seg value={o.section} options={SECTIONS} onChange={(v) => set({ section: v })} /></>
        )}
        {mode === 'pattern' && o.part === 'arp' && (
          <>
            <label>arp</label>
            <div className="gen-chips small">
              <button className={o.arpPreset === 'random' ? 'on' : ''} onClick={() => set({ arpPreset: 'random' })} title="a different preset each take">any</button>
              {ARP_PRESETS.map((x) => <button key={x.id} className={o.arpPreset === x.id ? 'on' : ''} onClick={() => set({ arpPreset: x.id, arpRate: x.rate, arpRange: x.range, arpGate: Math.round(x.gate * 100) })}>{x.name}</button>)}
            </div>
            <label>arp feel</label>
            <div className="gen-row">
              <span className="gen-k">rate</span><Seg value={o.arpRate} options={RATES} onChange={(v) => set({ arpRate: v })} />
              <span className="gen-k">octaves</span><Seg value={o.arpRange} options={[1, 2, 3].map((v) => ({ v, label: String(v) }))} onChange={(v) => set({ arpRange: v })} />
              <span className="gen-k" title="how long each note rings, % of the step">gate</span><DragNum value={o.arpGate} min={10} max={100} onChange={(v) => set({ arpGate: v })} format={(v) => `${v}%`} />
            </div>
          </>
        )}
      </Sec>
      <Sec id="feel" title="length · feel" open={!!secs.feel} onToggle={toggleSec}
        summary={`${o.bars} bar${o.bars > 1 ? 's' : ''}${o.fill ? ' + fill' : ''} · density ${o.density} · variation ${o.variation}${o.shuffle ? ` · shuffle ${o.shuffle}` : ''}${o.rolls ? ` · rolls ${o.rolls}` : ''}${o.sync ? ` · sync ${o.sync}` : ''}`}>
        <label>bars</label>
        <div className="gen-row">
          <Seg value={o.bars} options={[1, 2, 4, 8].map((v) => ({ v, label: String(v) }))} onChange={(v) => set({ bars: v })} />
          <button className={`btn sm ${o.fill ? 'dark' : 'ghost'}`} onClick={() => set({ fill: !o.fill })} title="a drum fill on the last bar">fill {o.fill ? 'on' : 'off'}</button>
        </div>
        <label>feel</label>
        <div className="gen-grid">
          <span className="gen-k">density</span><DragNum value={o.density} min={0} max={100} onChange={(v) => set({ density: v })} />
          <span className="gen-k">variation</span><DragNum value={o.variation} min={0} max={100} onChange={(v) => set({ variation: v })} />
          <span className="gen-k">humanize</span><DragNum value={o.humanize} min={0} max={100} onChange={(v) => set({ humanize: v })} />
          <span className="gen-k" title="off-beat 16ths come late. Written into the notes, so the KO II plays it too">shuffle</span><DragNum value={o.shuffle} min={0} max={100} onChange={(v) => set({ shuffle: v })} />
          <span className="gen-k" title="hat and snare ratchets (1/32, triplets)">rolls</span><DragNum value={o.rolls} min={0} max={100} onChange={(v) => set({ rolls: v })} />
          <span className="gen-k" title="pushes hits off the beat">syncopation</span><DragNum value={o.sync} min={0} max={100} onChange={(v) => set({ sync: v })} />
        </div>
      </Sec>
      <Sec id="key" title="key · chords" open={!!secs.key} onToggle={toggleSec}
        summary={`${noteName(60 + o.root).replace(/-?\d+$/, '')} ${SCALES[o.scale]?.name ?? ''}${o.octave ? ` · octave ${o.octave > 0 ? '+' : ''}${o.octave}` : ''} · ${o.prog < 0 ? 'genre chords' : PROGS[o.prog]?.name}`}>
        <label>key</label>
        <div className="gen-row">
          <select value={o.root} onChange={(e) => set({ root: Number(e.target.value) })}>
            {Array.from({ length: 12 }, (_, i) => <option key={i} value={i}>{noteName(60 + i).replace(/-?\d+$/, '')}</option>)}
          </select>
          <select value={o.scale} onChange={(e) => set({ scale: Number(e.target.value) })}>
            {SCALES.map((sc, i) => <option key={sc.id} value={i}>{i === 0 ? 'minor (chromatic not used)' : sc.name}</option>)}
          </select>
          <button className="btn sm ghost" title="use the KO II KEYS scale and root" onClick={() => set({ scale: s.scale || 2, root: s.keyRoot })}>from KEYS</button>
          <span className="gen-k">octave</span>
          <Seg value={o.octave} options={[{ v: -1, label: '−1' }, { v: 0, label: '0' }, { v: 1, label: '+1' }]} onChange={(v) => set({ octave: v })} />
        </div>
        {(showBass || showMel || showChords || o.part === 'arp') && (
          <>
            <label>chords</label>
            <div className="gen-row">
              <select value={o.prog} onChange={(e) => set({ prog: Number(e.target.value) })} title="one chord per bar; bass, chords and melody follow it">
                <option value={-1}>genre pick ({g.progs.length} choices)</option>
                {PROGS.map((p, i) => <option key={p.name} value={i}>{p.name}</option>)}
              </select>
            </div>
            {(showBass || showChords || showMel) && <><label>playing</label>
            <div className="gen-row">
              {showBass && <><span className="gen-k">bass</span><select value={o.bass} onChange={(e) => set({ bass: e.target.value as BassStyle })}>{BASS.map((x) => <option key={x.v} value={x.v}>{x.label}</option>)}</select></>}
              {showChords && <><span className="gen-k">chords</span><select value={o.chords} onChange={(e) => set({ chords: e.target.value as ChordStyle })}>{CHORDS.map((x) => <option key={x.v} value={x.v}>{x.label}</option>)}</select></>}
              {showMel && <><span className="gen-k">melody</span><select value={o.lead} onChange={(e) => set({ lead: e.target.value as LeadStyle })}>{LEAD.map((x) => <option key={x.v} value={x.v}>{x.label}</option>)}</select></>}
            </div></>}
          </>
        )}
      </Sec>
      <Sec id="keep" title={mode === 'pattern' ? 'keep · tempo' : 'tempo'} open={!!secs.keep} onToggle={toggleSec}
        summary={`${mode === 'pattern' ? (picked.length ? 'picked pads only · ' : o.locks.length ? `keep ${o.locks.join(', ')} · ` : 'nothing locked · ') : ''}${o.tempo ? `set ${g.bpm} BPM` : `keep ${s.project.bpm} BPM`}`}>
        {mode === 'pattern' && !picked.length && (
          <>
            <label>lock</label>
            <div className="gen-chips small">
              {LOCKABLE.map((p) => <button key={p} className={o.locks.includes(p) ? 'on lock' : ''} onClick={() => toggleLock(p)} title={`keep the ${p} that are there now`}>{o.locks.includes(p) ? '🔒 ' : ''}{p}</button>)}
              <span className="gen-k">locked parts stay as they are</span>
            </div>
          </>
        )}
        <label>tempo</label>
        <div className="gen-row">
          <button className={`btn sm ${o.tempo ? 'dark' : 'ghost'}`} onClick={() => set({ tempo: !o.tempo })}>{o.tempo ? `set to ${g.bpm} BPM` : `keep ${s.project.bpm} BPM`}</button>
          {!o.tempo && <span className="gen-k">{g.name} is usually around {g.bpm}</span>}
        </div>
      </Sec>
      <p className="se-note">Uses your own KO II sounds and writes normal KO II notes, so the device plays it the same after you save.</p>
    </div>
    </FloatWin>
  );
}
