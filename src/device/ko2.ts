// High-level KO II operations built on the FILE protocol.
import {
  deleteFile, fileInit, getFile, getMetadata, listNodes, projectFid, groupsFid, putFile, setMetadata,
  PROJECTS_FID, Req, SOUNDS_FID,
} from './fileapi';
import { CMD_GREET, IDENTITY_REQUEST, SysexClient, SysexTransport } from './sysex';

export const DEVICE_SAMPLE_RATE = 46875;

export interface DeviceInfo { product: string; os: string; serial: string; sku: string; raw: Record<string, string> }
export interface DeviceSound { slot: number; name: string; size: number; channels: number; samplerate: number; frames: number }

export type Progress = (done: number, total: number, label?: string) => void;

export class Ko2Device {
  readonly client: SysexClient;
  info: DeviceInfo | null = null;

  constructor(public transport: SysexTransport, product = 0x33) {
    this.client = new SysexClient(transport, product);
  }

  private run<T>(fn: (req: Req) => Promise<T>) {
    return this.client.exclusive(fn);
  }

  async greet(): Promise<DeviceInfo> {
    const r = await this.run((req) => req(CMD_GREET, [], 3000));
    const text = String.fromCharCode(...r.data);
    const raw: Record<string, string> = {};
    text.split(';').forEach((kv) => {
      const i = kv.indexOf(':');
      if (i > 0) raw[kv.slice(0, i).trim()] = kv.slice(i + 1).trim();
    });
    this.info = { product: raw.product ?? 'EP-133', os: raw.os_version ?? raw.sw_version ?? '?', serial: raw.serial ?? '', sku: raw.sku ?? '', raw };
    await this.run((req) => fileInit(req));
    return this.info;
  }

  /** Occupied sample slots with names + formats. */
  async listSounds(onProgress?: Progress): Promise<DeviceSound[]> {
    const nodes = await this.run(async (req) => {
      await fileInit(req);
      return (await listNodes(req, SOUNDS_FID)).filter((n) => n.id >= 1 && n.id <= 999);
    });
    const out: DeviceSound[] = [];
    let i = 0;
    for (const n of nodes) {
      const meta = await this.run((req) => getMetadata<Record<string, any>>(req, n.id)).catch(() => ({} as Record<string, any>));
      const channels = Number(meta.channels) || 1;
      const samplerate = Number(meta.samplerate) || DEVICE_SAMPLE_RATE;
      out.push({
        slot: n.id, size: n.size, channels, samplerate,
        name: String(meta.name ?? n.name.replace(/\.pcm$/, '')).trim() || `sound ${n.id}`,
        frames: Math.floor(n.size / 2 / channels),
      });
      onProgress?.(++i, nodes.length, 'reading sample names');
    }
    return out;
  }

  /** Raw interleaved s16le PCM of a slot. */
  async readSound(slot: number, onProgress?: Progress) {
    return this.run(async (req) => {
      await fileInit(req);
      const f = await getFile(req, slot, onProgress);
      return f.data;
    });
  }

  /** Upload raw s16le PCM (already at 46875 Hz) into a slot. Replaces whatever is there. */
  async writeSound(slot: number, pcm: Uint8Array, name: string, channels: number, onProgress?: Progress) {
    const clean = normalizeName(name);
    await this.run(async (req) => {
      await putFile(req, {
        fid: slot, parent: SOUNDS_FID, name: clean, data: pcm,
        metadata: { channels, samplerate: DEVICE_SAMPLE_RATE },
      }, onProgress);
      await setMetadata(req, slot, { name: clean, channels, samplerate: DEVICE_SAMPLE_RATE, format: 's16' });
      await fileInit(req);
    });
  }

  /** Rename a sound in place: only its "name" metadata changes (like renaming in the sample tool). */
  async renameSound(slot: number, name: string) {
    const clean = normalizeName(name);
    await this.run(async (req) => {
      await setMetadata(req, slot, { name: clean });
    });
    return clean;
  }

  async deleteSound(slot: number) {
    await this.run(async (req) => {
      await deleteFile(req, slot);
      await fileInit(req);
    });
  }

  async readProject(p: number, onProgress?: Progress): Promise<Uint8Array> {
    return this.run(async (req) => {
      await fileInit(req);
      const f = await getFile(req, projectFid(p), onProgress);
      return f.data;
    });
  }

  async activeProject(): Promise<number | null> {
    return this.run(async (req) => {
      const m = await getMetadata<{ active?: number }>(req, PROJECTS_FID, 'active');
      return m.active ? (m.active - 3000) / 1000 + 1 : null;
    });
  }

  /**
   * Replace a project archive, then make the firmware reload it by switching
   * the active project away and back (the official tool's activation dance).
   */
  async writeProject(p: number, tar: Uint8Array, onProgress?: Progress) {
    const fid = projectFid(p);
    await this.run(async (req) => {
      await putFile(req, { fid, parent: PROJECTS_FID, name: String(p).padStart(2, '0'), data: tar, isDir: true, timeoutMs: 15000 }, onProgress);
    });
  }

  async reloadProject(p: number) {
    const fid = projectFid(p);
    await this.run(async (req) => {
      await fileInit(req);
      const gRoot = groupsFid(p);
      const activeGroup = (await getMetadata<{ active?: number }>(req, gRoot, 'active').catch(() => ({} as { active?: number }))).active;
      const activePad = activeGroup ? (await getMetadata<{ active?: number }>(req, activeGroup, 'active').catch(() => ({} as { active?: number }))).active : undefined;
      const other = p === 1 ? projectFid(2) : projectFid(1);
      await setMetadata(req, PROJECTS_FID, { active: other });
      await getMetadata(req, PROJECTS_FID, 'active');
      await new Promise((r) => setTimeout(r, 200));
      await setMetadata(req, PROJECTS_FID, { active: fid });
      const back = await getMetadata<{ active?: number }>(req, PROJECTS_FID, 'active');
      if (back.active !== fid) throw new Error('The KO II did not switch to the saved project.');
      if (activeGroup) await setMetadata(req, gRoot, { active: activeGroup });
      if (activeGroup && activePad) await setMetadata(req, activeGroup, { active: activePad });
    });
  }

  dispose() {
    this.client.dispose();
  }
}

export function normalizeName(n: string) {
  return (
    n.replace(/^\d{3}\s/, '').replace(/\.[^.]+$/, '').replace(/\//g, '').trim()
      .normalize('NFD').replace(/\p{Diacritic}/gu, '').replace(/[^\x20-\x7e]/g, '?').replace(/[\\"]/g, '')
      .slice(0, 16).toLowerCase() || 'sample'
  );
}

// ---------------------------------------------------------------- WebMIDI

/** Rough browser family, for help texts. */
export function browserKind(): 'ios' | 'safari' | 'firefox' | 'chromium' | 'other' {
  if (typeof navigator === 'undefined') return 'other';
  const ua = navigator.userAgent;
  const ios = /iPad|iPhone|iPod/.test(ua) || (/Macintosh/.test(ua) && 'ontouchend' in document);
  if (ios) return 'ios';
  if (/Firefox\//.test(ua)) return 'firefox';
  if (/Chrome\/|Chromium\/|Edg\/|OPR\//.test(ua)) return 'chromium';
  if (/Safari\//.test(ua)) return 'safari';
  return 'other';
}

/** What to tell people whose browser cannot reach USB MIDI. */
export function noMidiHelp() {
  const k = browserKind();
  if (k === 'ios') return 'iPad and iPhone browsers can’t reach USB MIDI, so the KO II can’t connect here. Everything else works offline. To load or save on the KO II, open this page on a Mac, PC or Android with Chrome, Edge, Opera or Firefox.';
  if (k === 'safari') return 'Safari has no WebMIDI, so it can’t talk to the KO II. Everything else works here. To connect, open this page in Chrome, Edge, Opera or Firefox.';
  return 'This browser has no WebMIDI, so it can’t talk to the KO II. Use Chrome, Edge, Opera or Firefox (desktop or Android) to connect.';
}

export function webMidiSupported() {
  return typeof navigator !== 'undefined' && 'requestMIDIAccess' in navigator;
}

const looksLikeKo = (name?: string | null) => /EP-?133|K\.?O\.?\s?I{1,2}\b|KO ?II|teenage/i.test(name ?? '');

/** Ask one output who it is; resolve with the input that answered as teenage engineering. */
function identify(output: MIDIOutput, inputs: MIDIInput[], ms: number) {
  return new Promise<MIDIInput | null>((resolve) => {
    const handlers: [MIDIInput, (e: MIDIMessageEvent) => void][] = [];
    const done = (v: MIDIInput | null) => {
      clearTimeout(t);
      handlers.forEach(([i, h]) => i.removeEventListener('midimessage', h as EventListener));
      resolve(v);
    };
    const t = setTimeout(() => done(null), ms);
    for (const input of inputs) {
      const h = (e: MIDIMessageEvent) => {
        const d = e.data;
        // universal identity reply: F0 7E <dev> 06 02 00 20 76 … (00 20 76 = teenage engineering)
        if (d && d.length >= 8 && d[0] === 0xf0 && d[1] === 0x7e && d[3] === 0x06 && d[4] === 0x02 && d[5] === 0x00 && d[6] === 0x20 && d[7] === 0x76) done(input);
      };
      input.addEventListener('midimessage', h as EventListener);
      handlers.push([input, h]);
    }
    try { output.send(IDENTITY_REQUEST); } catch { done(null); }
  });
}

/**
 * Find the KO II among the MIDI ports. Ports are opened explicitly (some
 * browsers don't deliver messages to a port that was only implicitly opened),
 * ports named like the KO II are tried first, and every failure says why.
 */
export async function connectWebMidi(log: (msg: string) => void = () => {}): Promise<{ device: Ko2Device; access: MIDIAccess; output: MIDIOutput }> {
  let access: MIDIAccess;
  try {
    log('asking the browser for MIDI access');
    access = await navigator.requestMIDIAccess({ sysex: true });
  } catch {
    throw new Error(browserKind() === 'firefox'
      ? 'Firefox did not allow MIDI access. When you press connect, Firefox asks to add a small “site permission” add-on for this page: allow it (and allow MIDI system exclusive), then connect again. If you blocked it, open the padlock in the address bar → clear the MIDI permission, reload, and try again.'
      : 'The browser did not allow MIDI access. Click the icon left of the address bar → Site settings → allow “MIDI devices” (control and reprogram), reload the page, then connect again.');
  }
  const inputs = [...access.inputs.values()];
  const outputs = [...access.outputs.values()];
  const names = [...new Set([...inputs, ...outputs].map((p) => p.name || '?'))];
  log(`MIDI ports: ${names.join(', ') || 'none'}`);
  if (!outputs.length || !inputs.length) {
    throw new Error('The browser sees no MIDI devices. Check the KO II is switched on and plugged in with a USB-C data cable (some cables only charge), then try again.');
  }
  await Promise.all([...inputs, ...outputs].map((p) => p.open().catch(() => undefined)));
  outputs.sort((a, b) => Number(looksLikeKo(b.name)) - Number(looksLikeKo(a.name)));
  for (const output of outputs) {
    log(`asking “${output.name}” who it is`);
    let found = await identify(output, inputs, looksLikeKo(output.name) ? 2500 : 1200);
    if (!found && looksLikeKo(output.name)) {
      // No identity reply, but the port is clearly the KO II: try its input directly (the greeting below checks it).
      found = inputs.find((i) => looksLikeKo(i.name)) ?? null;
    }
    if (found) {
      const port = found;
      const transport: SysexTransport = {
        send: (b) => output.send(Array.from(b)),
        listen: (cb) => {
          const h = (e: MIDIMessageEvent) => e.data && e.data[0] === 0xf0 && cb(new Uint8Array(e.data));
          port.addEventListener('midimessage', h as EventListener);
          return () => port.removeEventListener('midimessage', h as EventListener);
        },
      };
      log(`found it on “${output.name}”`);
      // 0x33 = EP-133 product id on the wire. (EP-40 uses 0x3c, not supported here.)
      return { device: new Ko2Device(transport, 0x33), access, output };
    }
  }
  throw new Error(`No KO II answered. MIDI ports the browser sees: ${names.join(', ')}. Close other apps that use the KO II (for example the EP Sample Tool in another tab), unplug and replug it, then try again.`);
}
