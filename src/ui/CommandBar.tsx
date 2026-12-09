import { useEffect, useRef, useState } from 'react';
import type Anthropic from '@anthropic-ai/sdk';
import { useStore } from '../store';
import { FloatWin } from './FloatWin';
import { describe, parseCommand } from '../cmd/parse';
import { runActions } from '../cmd/actions';
import { togglePlay } from './transport';
import { OLD_DEFAULTS, PROVIDERS, providerById } from '../cmd/llm';
import { setReference, useReference } from '../cmd/reference';
import { keyName } from '../audio/analyze';

interface Entry { id: number; cmd: string; ai: boolean; lines: string[]; text?: string; error?: string; busy?: boolean }

const EXAMPLES: [string, string][] = [
  ['trap drums on group a, then 140 bpm', 'several steps in one go: join with “then”'],
  ['acid bass in f minor', 'a part in a key'],
  ['trance arp on group c', 'arp with a preset'],
  ['house chords for pling chord', 'only one pad'],
  ['pitch the snare down 2', 'sound settings'],
  ['nudge snares late', 'timing'],
  ['filter sweep up on group b', 'fader moves'],
  ['use a different sound for piano', 'swap a sample'],
  ['change sample pack on group a', 'new sounds on every pad'],
  ['mutate it 30%', 'vary what is there'],
  ['make a dark techno drop scene', 'a new scene'],
];

const ls = {
  get: (k: string) => { try { return localStorage.getItem(k) ?? ''; } catch { return ''; } },
  set: (k: string, v: string) => { try { if (v) localStorage.setItem(k, v); else localStorage.removeItem(k); } catch { /* */ } },
};

/** A saved model, unless it is an old default that misread unusual commands. */
const savedModel = (saved: string, def: string) => (!saved || OLD_DEFAULTS.includes(saved) ? def : saved);

/** Type what you want: offline phrases, or an AI model (Claude, OpenAI, Gemini, DeepSeek, Qwen, Kimi, GLM…) with your own key. Every command is one undo step. */
export function CommandBar({ onClose }: { onClose: () => void }) {
  const [text, setText] = useState('');
  const [log, setLog] = useState<Entry[]>([]);
  const [ai, setAi] = useState(() => ls.get('ko2-ai-on') === '1');
  const [prov, setProv] = useState(() => ls.get('ko2-ai-provider') || 'anthropic');
  const kk = (base: string) => (prov === 'anthropic' ? base : `${base}-${prov}`);
  const pdef = providerById(prov);
  const [key, setKeyS] = useState(() => ls.get(kk('ko2-ai-key')));
  const [model, setModelS] = useState(() => savedModel(ls.get(kk('ko2-ai-model')), pdef.model));
  const [base, setBaseS] = useState(() => ls.get('ko2-ai-base-custom') || PROVIDERS.find((x) => x.id === 'custom')!.base);
  const setKey = (v: string) => { setKeyS(v); ls.set(kk('ko2-ai-key'), v.trim()); };
  const setModel = (v: string) => { setModelS(v); ls.set(kk('ko2-ai-model'), v.trim()); };
  const setBase = (v: string) => { setBaseS(v); ls.set('ko2-ai-base-custom', v.trim()); };
  const pickProv = (id: string) => {
    const p = providerById(id);
    setProv(id); ls.set('ko2-ai-provider', id);
    const k = (b: string) => (id === 'anthropic' ? b : `${b}-${id}`);
    setKeyS(ls.get(k('ko2-ai-key'))); setModelS(savedModel(ls.get(k('ko2-ai-model')), p.model));
    setModels([]); setModelNote(''); aiHist.current = [];
  };
  const [showSet, setShowSet] = useState(false);
  const [models, setModels] = useState<{ id: string; label: string }[]>([]);
  const [modelNote, setModelNote] = useState('');
  const past = useRef<string[]>([]);
  const pastAt = useRef(-1);
  const aiHist = useRef<unknown[]>([]);
  const input = useRef<HTMLInputElement>(null);
  const logBox = useRef<HTMLDivElement>(null);
  const idc = useRef(0);

  useEffect(() => { setTimeout(() => input.current?.focus(), 30); }, []);
  useEffect(() => { logBox.current?.scrollTo({ top: 1e6 }); }, [log]);
  useEffect(() => { if (ai && prov === 'anthropic' && !models.length) void import('../cmd/claude').then((m) => setModels(m.AI_MODELS)); }, [ai, prov, models.length]);
  const loadModels = async () => {
    setModelNote('asking the provider…');
    try {
      const m = await import('../cmd/llm');
      const list = await m.listModels(pdef, key.trim(), prov === 'custom' ? base : undefined);
      setModels(list.map((id) => ({ id, label: id })));
      setModelNote(`${list.length} models for this key`);
    } catch (e) { setModelNote((e as Error).message); }
  };

  const soundNames = () => Object.values(useStore.getState().library).map((e) => e?.name ?? '').filter(Boolean);
  const parsed = text.trim() ? parseCommand(text, soundNames()) : null;
  const aiReady = ai && (pdef.noKey || key.trim().length > 8) && !!model.trim();

  const run = async () => {
    const cmd = text.trim();
    if (!cmd) return;
    past.current = [...past.current.filter((x) => x !== cmd), cmd].slice(-40);
    pastAt.current = -1;
    setText('');
    const id = ++idc.current;
    // "undo", "undo that", "redo": real undo / redo, no AI round trip
    const ur = /^(please\s+)?(undo|redo|go back|take (that|it) back)\b(\s+(that|it|the)?\s*(last)?\s*(thing|step|change|one)?)?\s*(please)?[.!]*$/i.exec(cmd);
    if (ur) {
      const st = useStore.getState();
      const redo = /redo/i.test(ur[2]);
      const can = redo ? st.redo.length : st.undo.length;
      if (can) (redo ? st.redoEdit : st.undoEdit)();
      setLog((l) => [...l, { id, cmd, ai: false, lines: [can ? (redo ? 'redone' : 'undone: back one step') : `nothing to ${redo ? 'redo' : 'undo'}`] }]);
      return;
    }
    // no internet: offline commands take over instead of failing
    const runOffline = (why: string) => {
      const p = parseCommand(cmd, soundNames());
      if (!p.calls.length) return false;
      const lines = runActions(p.calls);
      setLog((l) => [...l.filter((e) => e.id !== id), { id, cmd, ai: false, text: `${why}, so this ran as an offline command${p.readAs ? ` (read as: ${p.readAs})` : ''}.`, lines, error: p.missed.length ? `skipped: ${p.missed.join('; ')}` : undefined }]);
      if (p.calls.some((c) => c.name.startsWith('generate')) && !useStore.getState().playing) void togglePlay();
      return true;
    };
    if (aiReady && typeof navigator !== 'undefined' && navigator.onLine === false && runOffline('No internet')) return;
    if (aiReady) {
      setLog((l) => [...l, { id, cmd, ai: true, lines: [], busy: true }]);
      // long or unusual commands (ones the offline reader doesn't get) get more thought
      const hard = cmd.length > 60 || !parseCommand(cmd, soundNames()).calls.length;
      try {
        const r = prov === 'anthropic'
          ? await (await import('../cmd/claude')).runAi(cmd, key.trim(), model, aiHist.current as Anthropic.MessageParam[], hard ? 'medium' : 'low')
          : await (await import('../cmd/llm')).runOpenAiCompat(pdef, cmd, key.trim(), model.trim(), aiHist.current as never, prov === 'custom' ? base : undefined);
        // keep a plain-text memory of earlier turns (user command + what happened); raw tool
        // messages can't be cut safely and providers reject orphaned tool results
        const said = [r.text, r.done.length ? `Done: ${r.done.join('; ')}` : ''].filter(Boolean).join('\n') || 'Nothing changed.';
        aiHist.current = [...aiHist.current, { role: 'user', content: cmd }, { role: 'assistant', content: said }].slice(-12);
        setLog((l) => l.map((e) => (e.id === id ? { ...e, busy: false, lines: r.done, text: r.text } : e)));
        if (r.done.length && !useStore.getState().playing && !/stop/.test(cmd)) void togglePlay();
      } catch (e) {
        const m = await import('../cmd/claude');
        const offline = prov === 'anthropic' ? m.isOfflineError(e) : !!(e as { offline?: boolean })?.offline;
        if (offline && runOffline(`${prov === 'anthropic' ? 'Claude' : pdef.name.split(' ·')[0].split(' (')[0]} couldn't be reached`)) return;
        setLog((l) => l.map((x) => (x.id === id ? { ...x, busy: false, error: prov === 'anthropic' ? m.aiErrorText(e) : (e as Error).message } : x)));
      }
      return;
    }
    const p = parseCommand(cmd, soundNames());
    if (!p.calls.length) {
      setLog((l) => [...l, { id, cmd, ai: false, lines: [], error: `I didn't understand "${p.missed.join('; ')}". Try one of the examples${ai ? '' : ', or switch on AI for free-form commands'}.` }]);
      return;
    }
    const lines = runActions(p.calls);
    setLog((l) => [...l, { id, cmd, ai: false, text: p.readAs ? `read as: ${p.readAs}` : undefined, lines, error: p.missed.length ? `skipped: ${p.missed.join('; ')}` : undefined }]);
    const gen = p.calls.some((c) => c.name.startsWith('generate'));
    if (gen && !useStore.getState().playing) void togglePlay();
  };

  const entryText = (e: Entry) => [`> ${e.cmd}`, e.text, ...e.lines.map((x) => `- ${x}`), e.error].filter(Boolean).join('\n');
  const copy = (txt: string) => {
    const done = () => useStore.getState().notify('copied');
    if (navigator.clipboard?.writeText) navigator.clipboard.writeText(txt).then(done, () => fallbackCopy(txt, done)); else fallbackCopy(txt, done);
  };
  const fallbackCopy = (txt: string, done: () => void) => { const t = document.createElement('textarea'); t.value = txt; document.body.appendChild(t); t.select(); try { document.execCommand('copy'); done(); } catch { /* */ } t.remove(); };
  const undo = () => { useStore.getState().undoEdit(); setLog((l) => [...l, { id: ++idc.current, cmd: 'undo', ai: false, lines: ['undid the last change'] }]); };

  const ref = useReference((x) => x.ref);
  const [drag, setDrag] = useState(false);
  const [reading, setReading] = useState('');
  const fileIn = useRef<HTMLInputElement>(null);
  const takeFile = async (f?: File | null) => {
    if (!f) return;
    if (!/^audio\/|\.(mp3|wav|aiff?|m4a|aac|ogg|flac)$/i.test(f.type || f.name)) { setLog((l) => [...l, { id: ++idc.current, cmd: f.name, ai: false, lines: [], error: 'Drop an audio file (mp3, wav, aiff, m4a, ogg, flac).' }]); return; }
    setReading(f.name);
    try {
      const r = await (await import('../audio/analyze')).analyzeTrack(f);
      setReference(r);
      setLog((l) => [...l, { id: ++idc.current, cmd: `reference: ${r.name}`, ai: false, lines: [`read ${r.seconds}s: ${r.bpm} BPM · ${keyName(r)} · sounds like ${r.genre}${r.feel ? ` (${r.feel})` : ''}`], text: 'Now say "make something like this" or "drums like the reference". With AI on you can ask anything about it.' }]);
    } catch (e) {
      setLog((l) => [...l, { id: ++idc.current, cmd: f.name, ai: false, lines: [], error: `Couldn't read this file: ${(e as Error).message || 'unknown format'}` }]);
    } finally { setReading(''); }
  };
  const useRefNow = () => { setText('make something like the reference'); input.current?.focus(); };

  return (
    <FloatWin id="cmd" title="✦ ask KO2 studio" className="cmdwin" autoHeight def={{ x: Math.max(8, Math.round(window.innerWidth / 2 - 330)), y: 90, w: 680, h: 600 }} onClose={onClose} closeTitle="close (Esc)">
      <div className={`cmd ${drag ? 'drag' : ''}`}
        onDragOver={(e) => { if ([...e.dataTransfer.types].includes('Files')) { e.preventDefault(); setDrag(true); } }}
        onDragLeave={(e) => { if (e.currentTarget === e.target) setDrag(false); }}
        onDrop={(e) => { e.preventDefault(); setDrag(false); void takeFile(e.dataTransfer.files[0]); }}>
        {drag && <div className="cmd-drop">drop the track: I'll read its tempo, key and groove</div>}
        <div className="cmd-ref">
          {reading ? <span className="muted">reading {reading}…</span>
            : ref ? <><b title="reference track (only its tempo, key and groove are kept, not the audio)">♫ {ref.name}</b><span>{ref.bpm} BPM · {keyName(ref)} · {ref.genre}</span>
              <button className="btn sm" onClick={useRefNow} title="make the current pattern like this track">use it</button>
              <button className="btn sm ghost" onClick={() => setReference(null)} title="forget the reference">×</button></>
            : <><span className="muted">drop a track here to use it as a reference</span><button className="btn sm ghost" onClick={() => fileIn.current?.click()}>♫ pick a track</button></>}
          <input ref={fileIn} type="file" accept="audio/*" hidden onChange={(e) => { void takeFile(e.target.files?.[0]); e.target.value = ''; }} />
        </div>
        <div className="cmd-log" ref={logBox}>
          {!log.length && (
            <div className="cmd-empty">
              <p>Type what you want, Enter runs it. Try one:</p>
              <ul className="cmd-howto">{EXAMPLES.map(([x, why]) => <li key={x}><button title={why} onClick={() => { setText(x); input.current?.focus(); }}>{x}</button></li>)}</ul>
            </div>
          )}
          {log.map((e) => (
            <div key={e.id} className="cmd-entry">
              <div className="cmd-q"><span>{e.ai ? '✦' : '›'}</span>{e.cmd}
                <button className="cmd-copy" title="copy this command and its answer" onClick={() => copy(entryText(e))}>copy</button></div>
              {e.busy && <div className="cmd-a muted">{prov === 'anthropic' ? 'Claude' : pdef.name.split(' ·')[0].split(' (')[0]} is working…</div>}
              {e.text && <div className="cmd-a">{e.text}</div>}
              {e.lines.map((x, i) => { const warn = /^(no |this project has no|nothing|unknown|.*failed|.*: nothing called)/.test(x); return <div key={i} className={`cmd-a ${warn ? 'err' : 'done'}`}>{warn ? '! ' : '✓ '}{x}</div>; })}
              {e.error && <div className="cmd-a err">{e.error}</div>}
            </div>
          ))}
        </div>
        <div className="cmd-preview">
          {aiReady ? <span className="muted">{text.trim() ? 'the AI will read this and use the app’s own actions' : `AI on · ${prov === 'anthropic' ? '' : `${pdef.name.split(' ·')[0].split(' (')[0]} · `}${model.replace('claude-', '')}`}</span>
            : parsed ? (parsed.calls.length ? <>{parsed.calls.map((c, i) => <span key={i} className="cmd-will">→ {describe(c)}</span>)}{parsed.readAs && <span className="cmd-miss" style={{ opacity: .7 }}>read as “{parsed.readAs}”</span>}{parsed.missed.length > 0 && <span className="cmd-miss">? {parsed.missed.join('; ')}</span>}</> : <span className="cmd-miss">not understood yet{ai ? '' : ' · switch on AI for free-form'}</span>)
            : <span className="muted">offline commands · ↑ for earlier ones · Enter runs</span>}
        </div>
        <div className="cmd-row">
          <input ref={input} className="cmd-in" value={text} placeholder={aiReady ? 'ask anything about this project…' : 'e.g. trap drums on group a, then random velocity on hats'}
            onChange={(e) => setText(e.target.value)}
            onKeyDown={(e) => {
              e.stopPropagation();
              if (e.key === 'Enter') void run();
              else if (e.key === 'Escape') onClose();
              else if (e.key === 'ArrowUp' && past.current.length) { e.preventDefault(); pastAt.current = pastAt.current < 0 ? past.current.length - 1 : Math.max(0, pastAt.current - 1); setText(past.current[pastAt.current]); }
              else if (e.key === 'ArrowDown' && pastAt.current >= 0) { e.preventDefault(); pastAt.current = Math.min(past.current.length, pastAt.current + 1); setText(past.current[pastAt.current] ?? ''); }
            }} onKeyUp={(e) => e.stopPropagation()} />
          <button className="btn primary" onClick={() => void run()} disabled={!text.trim()}>run</button>
          <button className="btn" onClick={undo} title="undo the last change (⌘Z)">↶ undo</button>
          {log.length > 0 && <button className="btn ghost" onClick={() => copy(log.map(entryText).join('\n\n'))} title="copy the whole conversation">copy all</button>}
          <button className={`btn ${ai ? 'dark' : 'ghost'}`} onClick={() => { const v = !ai; setAi(v); ls.set('ko2-ai-on', v ? '1' : ''); if (v && !key) setShowSet(true); }} title="use an AI model for free-form commands (pick the provider in ⚙)">AI {ai ? 'on' : 'off'}</button>
          <button className="btn ghost" onClick={() => setShowSet(!showSet)} title="AI settings">⚙</button>
        </div>
        {showSet && (
          <div className="cmd-set">
            <label>AI provider</label>
            <select value={prov} onChange={(e) => pickProv(e.target.value)}>
              {PROVIDERS.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
            </select>
            {prov === 'custom' && <><label>server address</label>
              <input value={base} placeholder="http://localhost:11434/v1" onKeyDown={(e) => e.stopPropagation()} onChange={(e) => setBase(e.target.value)} /></>}
            <label>API key{pdef.noKey ? ' (if the server needs one)' : ''}</label>
            <input type="password" value={key} placeholder={prov === 'anthropic' ? 'sk-ant-…' : 'paste your key'} autoComplete="off" onKeyDown={(e) => e.stopPropagation()} onChange={(e) => setKey(e.target.value)} />
            <label>model</label>
            <div className="cmd-model">
              {prov === 'anthropic'
                ? <select value={model} onChange={(e) => setModel(e.target.value)}>{(models.length ? models : [{ id: model, label: model }]).map((m) => <option key={m.id} value={m.id}>{m.label}</option>)}</select>
                : <><input list="ko2-models" value={model} onKeyDown={(e) => e.stopPropagation()} onChange={(e) => setModel(e.target.value)} />
                  <datalist id="ko2-models">{models.map((m) => <option key={m.id} value={m.id} />)}</datalist>
                  <button className="btn sm" onClick={() => void loadModels()} disabled={!pdef.noKey && key.trim().length < 8} title="ask the provider which models this key can use">load models</button></>}
            </div>
            {modelNote && <span className="se-hint cmd-mnote">{modelNote}</span>}
            <p className="se-note">
              {pdef.keyUrl && <>Get a key at <a href={pdef.keyUrl} target="_blank" rel="noreferrer">{pdef.keyUrl.replace(/^https:\/\//, '').split('/')[0]}</a>. </>}
              {pdef.note && <>{pdef.note} </>}
              The key is stored only in this browser and sent only to {pdef.name.split(' ·')[0].split(' (')[0]}. With AI on, each command sends a short summary of this project (pad names, pattern sizes, tempo) and costs a little on your account. The model needs tool calling. Offline commands stay free and work without internet.
              {key && <button className="btn sm ghost" style={{ marginLeft: 6 }} onClick={() => setKey('')}>forget key</button>}</p>
          </div>
        )}
      </div>
    </FloatWin>
  );
}
