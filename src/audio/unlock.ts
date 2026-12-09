// iPhone / iPad audio: Web Audio stays silent until a sound starts inside a
// tap, and the silent switch mutes it unless the page asks for "playback"
// audio. This unlocks both on the first touch, click or key press.
import type { Engine } from './engine';

// a tiny silent WAV, looped by an <audio> element: on older iOS this moves the
// page into the media category so the silent switch doesn't mute it
function silentWav() {
  const rate = 8000, n = 800;
  const b = new ArrayBuffer(44 + n * 2);
  const v = new DataView(b);
  const w = (o: number, s: string) => [...s].forEach((c, i) => v.setUint8(o + i, c.charCodeAt(0)));
  w(0, 'RIFF'); v.setUint32(4, 36 + n * 2, true); w(8, 'WAVE'); w(12, 'fmt ');
  v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true);
  v.setUint32(24, rate, true); v.setUint32(28, rate * 2, true); v.setUint16(32, 2, true); v.setUint16(34, 16, true);
  w(36, 'data'); v.setUint32(40, n * 2, true);
  return URL.createObjectURL(new Blob([b], { type: 'audio/wav' }));
}

export function installAudioUnlock(engine: Engine) {
  let tag: HTMLAudioElement | null = null;
  const nav = navigator as Navigator & { audioSession?: { type: string } };
  const unlock = () => {
    try { if (nav.audioSession) nav.audioSession.type = 'playback'; } catch { /* not supported */ }
    if (!tag && /iPad|iPhone|iPod|Macintosh/.test(navigator.userAgent) && 'ontouchend' in document) {
      tag = new Audio(silentWav());
      tag.loop = true;
      tag.setAttribute('playsinline', '');
      void tag.play().catch(() => { tag = null; });
    }
    const ctx = engine.ensure();
    try {
      const src = ctx.createBufferSource();
      src.buffer = ctx.createBuffer(1, 1, ctx.sampleRate);
      src.connect(ctx.destination);
      src.start(0);
    } catch { /* ignore */ }
    void ctx.resume().then(() => {
      if (ctx.state === 'running') for (const e of EVENTS) window.removeEventListener(e, unlock, true);
    });
  };
  const EVENTS = ['touchend', 'click', 'keydown', 'pointerup'];
  for (const e of EVENTS) window.addEventListener(e, unlock, true);
  // iOS suspends ("interrupts") audio when the app goes to the background
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden && engine.ctx && engine.ctx.state !== 'running') void engine.ctx.resume();
  });
}
