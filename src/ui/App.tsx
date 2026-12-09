import { useEffect, useState } from 'react';
import { setFloatPanels, toggleDevice, toggleEdit, useStore, View } from '../store';
import { FloatWin } from './FloatWin';
import { boot, engine, canSendClock, connectDevice, disconnectDevice, exportPpak } from '../controller';
import { noMidiHelp, webMidiSupported } from '../device/ko2';
import { Faceplate } from './Faceplate';
import { Piano } from './Piano';
import { PadInspector } from './PadInspector';
import { Sequencer } from './Sequencer';
import { Song } from './Song';
import { FxPanel } from './FxPanel';
import { Samples } from './Samples';
import { Projects } from './Projects';
import { SaveDialog } from './SaveDialog';
import { HistoryWin, UndoButtons } from './History';
import { GuideWin } from './Guide';
import { VoiceWin } from './VoiceWin';
import { CommandBar } from './CommandBar';
import { installKeyboard, pianoShown, togglePlay } from './transport';

const VIEWS: { v: View; label: string }[] = [
  { v: 'sequencer', label: 'sequencer' },
  { v: 'song', label: 'tracks / song' },
  { v: 'fx', label: 'fx / faders' },
  { v: 'samples', label: 'samples' },
  { v: 'projects', label: 'projects' },
];

export function App() {
  const hideDevice = useStore((x) => x.hideDevice);
  const floatPanels = useStore((x) => x.floatPanels);
  const editOpen = useStore((x) => x.editOpen);
  const showPiano = useStore(() => pianoShown());
  
  const { view, device, busy, toast, playing, dirtyDevice, sync } = useStore();
  const [saveOpen, setSaveOpen] = useState<{ n?: number } | null>(null);
  const [ready, setReady] = useState(false);
  const [cmdOpen, setCmdOpen] = useState(false);
  const [histOpen, setHistOpen] = useState(false);
  const [guideOpen, setGuideOpen] = useState(false);
  const [voiceOpen, setVoiceOpen] = useState(false);
  useEffect(() => { const f = () => setVoiceOpen(true); window.addEventListener('ko2-open-voice', f); return () => window.removeEventListener('ko2-open-voice', f); }, []);
  useEffect(() => {
    const k = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement;
      if (e.key === '/' && !(t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT' || t.isContentEditable))) { e.preventDefault(); e.stopPropagation(); setCmdOpen(true); }
    };
    window.addEventListener('keydown', k, true);
    return () => window.removeEventListener('keydown', k, true);
  }, []);
  useEffect(() => {
    void boot().then(() => setReady(true));
    return installKeyboard();
  }, []);
  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => useStore.setState({ toast: null }), toast.kind === 'error' ? 12000 : 4500);
    return () => clearTimeout(t);
  }, [toast]);

  const midi = webMidiSupported();
  const status = (() => {
    if (busy) return { title: busy.label, sub: busy.total ? `${Math.round((busy.done / busy.total) * 100)}%` : 'working…', dot: 'busy', alert: false };
    if (device.status === 'on') return { title: `${device.demo ? 'demo device' : device.info?.product ?? 'KO II'} connected`, sub: `OS ${device.info?.os ?? '?'}${dirtyDevice ? ' · unsaved changes for the KO II' : ' · in sync'}`, dot: 'on', alert: false };
    if (device.status === 'connecting') return { title: 'looking for the KO II…', sub: device.step ? `${device.step}…` : 'allow MIDI access if the browser asks', dot: 'busy', alert: false };
    if (device.status === 'error') return { title: 'device problem', sub: device.error ?? '', dot: 'err', alert: true };
    if (!midi) return { title: 'offline mode', sub: noMidiHelp(), dot: '', alert: false };
    return { title: 'offline mode', sub: 'everything works without the KO II · connect it with USB-C to load and save', dot: '', alert: false };
  })();

  return (
    <div className="app">
      <header className="header">
        <div>
          <div className="logo" aria-label="KO2 Studio" title={`KO2 Studio · V 0.3 · build ${__BUILD__}`}>
            <div className="logo-mark">KO2</div>
            <div className="logo-words"><span>STUDIO</span><span>SNKUENSER</span></div>
          </div>
        </div>
        <div className={`banner ${status.alert ? 'alert' : ''}`}>
          <div className="chip"><i className={status.dot} /></div>
          <div className="msg">
            <b>{status.title}</b>
            <small>{status.sub}</small>
            {busy && busy.total > 0 && <div className="progress"><div style={{ width: `${(busy.done / busy.total) * 100}%` }} /></div>}
          </div>
          <div className="actions">
            <span className="grp" aria-label="tools">
              <button className="btn ghost" onClick={() => setGuideOpen(!guideOpen)} title="what this is and how it works">? guide</button>
              <UndoButtons onHistory={() => setHistOpen(!histOpen)} />
              <button className="btn" onClick={() => setVoiceOpen(!voiceOpen)} title="sing a melody or beatbox a rhythm into the pattern">🎙 voice</button>
              <button className="btn ask-btn" onClick={() => setCmdOpen(!cmdOpen)} title="type what you want: generate, edit notes, sounds, FX, tempo… ( / )">✦ ask</button>
            </span>
            <span className="grp" aria-label="play">
              <AudioBadge />
              <button className={`btn ${playing ? 'dark' : ''}`} onClick={togglePlay} title="space">{playing ? '■ stop' : '▶ play'}</button>
            </span>
            <span className="grp" aria-label="device">
            {device.status === 'on' ? (
              <>
                <button className="btn primary" disabled={!!busy} onClick={() => setSaveOpen({})}>save to KO II</button>
                <button className={`btn ${sync.clock ? 'dark' : ''}`} disabled={!canSendClock()}
                  title={canSendClock() ? 'Send MIDI start / stop / clock so the KO II plays its own project in time with the app. Turn on MIDI clock input in the KO II system settings.' : 'MIDI clock needs a real KO II (not the demo device)'}
                  onClick={() => useStore.setState({ sync: { ...sync, clock: !sync.clock } })}>sync {sync.clock ? 'on' : 'off'}</button>
                {sync.clock && (
                  <button className="btn ghost" title="also play the sounds in the browser while the KO II plays"
                    onClick={() => useStore.setState({ sync: { ...sync, local: !sync.local } })}>{sync.local ? 'app sound on' : 'app sound off'}</button>
                )}
                <button className="btn ghost" onClick={() => disconnectDevice()}>disconnect</button>
              </>
            ) : (
              <>
                <button className="btn primary" disabled={device.status === 'connecting'} onClick={() => midi ? connectDevice(false) : useStore.getState().notify(noMidiHelp(), 'error')}>connect KO II</button>
                <button className="btn ghost" onClick={() => connectDevice(true)} title="try the device features with a simulated KO II">demo device</button>
              </>
            )}
              <button className="btn ghost" onClick={() => exportPpak()} title="download this project + its samples as a .ppak file">export</button>
            </span>
          </div>
        </div>
      </header>

      {ready && (
        <div className={`main ${hideDevice ? 'wide' : ''}`}>
          {!hideDevice && (
            <div>
              <Faceplate />
              {!floatPanels && <Piano />}
              {!floatPanels && editOpen && <PadInspector />}
              {!floatPanels && <FloatToggle />}
            </div>
          )}
          <div className="panel">
            <div className="tabs">
              <button className="tab devtoggle" onClick={() => toggleDevice()} title="hide or show the KO II panel; sound edit and keys move under the sequencer (\\)">
                {hideDevice ? '▸ show device' : '◂ hide device'}
              </button>
              {VIEWS.map((v) => (
                <button key={v.v} className={`tab ${view === v.v ? 'on' : ''}`} onClick={() => useStore.setState({ view: v.v })}>{v.label}</button>
              ))}
              <span className="spacer" />
              <span className="mono hint">
                <span className="kbd">space</span> play · <span className="kbd">a–d</span> groups · <span className="kbd">7…⏎</span> pads · <span className="kbd">⌘Z</span> undo
              </span>
            </div>
            {view === 'sequencer' && <Sequencer />}
            {view === 'song' && <Song />}
            {view === 'fx' && <FxPanel />}
            {view === 'samples' && <Samples />}
            {view === 'projects' && <Projects onSaveToDevice={(n) => setSaveOpen({ n })} />}
            {hideDevice && !floatPanels && (view === 'sequencer' || view === 'song') && (
              <>
                <div className="under">
                  {editOpen && <PadInspector />}
                  <Piano />
                </div>
                <FloatToggle />
              </>
            )}
          </div>
        </div>
      )}

      {ready && floatPanels && (
        <>
          {editOpen && <FloatWin id="edit" title="sound edit" autoHeight def={{ x: 8, y: window.innerHeight - 40, w: 520, h: 560, min: true, rx: 780, ry: 240 }} onDock={() => setFloatPanels(false)} onClose={() => toggleEdit(false)}><PadInspector /></FloatWin>}
          {showPiano && <FloatWin id="keys" title="keys" def={{ x: 270, y: window.innerHeight - 40, w: 520, h: 260, min: true, rx: 600, ry: 520 }} onDock={() => setFloatPanels(false)} onClose={() => useStore.setState({ keys: false, keysHidden: true })}><Piano /></FloatWin>}
        </>
      )}

      {ready && cmdOpen && <CommandBar onClose={() => setCmdOpen(false)} />}
      {ready && histOpen && <HistoryWin onClose={() => setHistOpen(false)} />}
      {guideOpen && <GuideWin onClose={() => setGuideOpen(false)} />}
      {ready && voiceOpen && <VoiceWin onClose={() => setVoiceOpen(false)} />}
      {saveOpen && <SaveDialog initial={saveOpen.n} onClose={() => setSaveOpen(null)} />}
      {toast && (
        <div className={`toast ${toast.kind}`} key={toast.id}>
          <span style={{ flex: 1 }}>{toast.text}</span>
          <button onClick={() => useStore.setState({ toast: null })} aria-label="close">×</button>
        </div>
      )}
    </div>
  );
}

declare const __BUILD__: string;

/** Shows whether the browser lets the app make sound; tap it to switch sound on and hear a test. */
function AudioBadge() {
  const [state, setState] = useState(() => engine.ctx?.state ?? 'suspended');
  useEffect(() => {
    const id = setInterval(() => setState(engine.ctx?.state ?? 'suspended'), 500);
    return () => clearInterval(id);
  }, []);
  const on = state === 'running';
  const test = () => {
    const ctx = engine.ensure();
    void ctx.resume().then(() => {
      setState(ctx.state);
      const o = ctx.createOscillator(), g = ctx.createGain();
      o.frequency.value = 880; g.gain.setValueAtTime(0.25, ctx.currentTime); g.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.25);
      o.connect(g).connect(ctx.destination); o.start(); o.stop(ctx.currentTime + 0.3);
    });
  };
  return (
    <button className={`btn ${on ? 'ghost' : 'primary'}`} onClick={test}
      title={on ? 'sound is on — tap for a test beep' : 'the browser has sound switched off until you tap — tap here'}>
      {on ? 'sound on' : 'tap for sound'}
    </button>
  );
}

function FloatToggle() {
  const editOpen = useStore((x) => x.editOpen);
  return (
    <>
    {!editOpen && <button className="btn sm ghost float-toggle" style={{ marginRight: 8 }} onClick={() => toggleEdit(true)} title="show sound edit again (or press SAMPLE)">show sound edit</button>}
    <button className="btn sm ghost float-toggle" onClick={() => setFloatPanels(true)} title="turn sound edit and keys into windows you can drag and resize anywhere over the app">
      ⧉ float sound edit + keys
    </button>
    </>
  );
}
