// In-memory fake KO II speaking the FILE protocol. Used by tests and by the
// app's "demo device" mode so everything can be tried without hardware.
import { pack7, unpack7, SysexTransport } from './sysex';
import { buildTar, parseTar } from '../format/tar';

interface Node { id: number; parent: number; name: string; dir: boolean; data: Uint8Array; meta: Record<string, unknown> }

export class MockKo2 implements SysexTransport {
  nodes = new Map<number, Node>();
  private listeners = new Set<(b: Uint8Array) => void>();
  private get?: { data: Uint8Array };
  private put?: { id: number; parent: number; name: string; dir: boolean; size: number; chunks: Uint8Array[]; meta: Record<string, unknown> };
  chunkSize = 512;
  latencyMs = 0;
  /** Test hook: emit a debug frame instead of answering the next PUT data page. */
  failNextPut = false;

  constructor() {
    this.add({ id: 0, parent: 0, name: '', dir: true });
    this.add({ id: 1000, parent: 0, name: 'sounds', dir: true });
    this.add({ id: 2000, parent: 0, name: 'projects', dir: true, meta: { active: 3000 } });
    for (let p = 1; p <= 9; p++) {
      const fid = 3000 + (p - 1) * 1000;
      this.add({ id: fid, parent: 2000, name: String(p).padStart(2, '0'), dir: true, data: buildTar([]) });
      this.add({ id: fid + 100, parent: fid, name: 'groups', dir: true, meta: { active: fid + 200 } });
    }
  }

  add(n: Partial<Node> & { id: number; parent: number; name: string; dir: boolean }) {
    this.nodes.set(n.id, { data: new Uint8Array(), meta: {}, ...n });
  }

  addSound(slot: number, name: string, pcm: Int16Array, channels = 1) {
    this.add({ id: slot, parent: 1000, name: `${String(slot).padStart(3, '0')}.pcm`, dir: false, data: new Uint8Array(pcm.buffer.slice(0)), meta: { name, channels, samplerate: 46875, format: 's16' } });
  }

  projectTar(p: number) {
    return this.nodes.get(3000 + (p - 1) * 1000)!.data;
  }

  listen(cb: (b: Uint8Array) => void) {
    this.listeners.add(cb);
    return () => this.listeners.delete(cb);
  }

  send(bytes: Uint8Array | number[]) {
    const b = bytes instanceof Uint8Array ? bytes : Uint8Array.from(bytes);
    if (b[1] === 0x7e) return this.emit([0xf0, 0x7e, 0x00, 0x06, 0x02, 0x00, 0x20, 0x76, 0x13, 0x00, 0x01, 0x00, 0, 0, 0, 0, 0xf7]);
    const reqHi = b[6] & 0x1f, reqLo = b[7], cmd = b[8];
    const payload = unpack7(b.subarray(9, b.length - 1));
    const reply = (status: number, data: number[] | Uint8Array = []) => {
      const packed = pack7(data instanceof Uint8Array ? data : Uint8Array.from(data));
      this.emit([0xf0, 0x00, 0x20, 0x76, 0x33, 0x40, 0x20 | reqHi, reqLo, cmd, status, ...packed, 0xf7]);
    };
    const err = (msg: string) => reply(1, [...msg].map((c) => c.charCodeAt(0)));
    if (cmd === 0x01) return reply(0, [...'product:EP-133;os_version:2.5.1;serial:MOCK0001;sku:TE032AS001'].map((c) => c.charCodeAt(0)));
    if (cmd !== 0x05) return err('unknown command');
    const op = payload[0];
    const u16 = (at: number) => (payload[at] << 8) | payload[at + 1];
    const u32 = (at: number) => ((payload[at] << 24) | (payload[at + 1] << 16) | (payload[at + 2] << 8) | payload[at + 3]) >>> 0;
    const be16 = (n: number) => [(n >> 8) & 0xff, n & 0xff];
    const be32 = (n: number) => [(n >>> 24) & 0xff, (n >>> 16) & 0xff, (n >>> 8) & 0xff, n & 0xff];
    const cstr = (at: number) => { let e = at; while (e < payload.length && payload[e]) e++; return String.fromCharCode(...payload.subarray(at, e)); };
    const enc = (s: string) => [...s].map((c) => c.charCodeAt(0));
    switch (op) {
      case 0x01: return reply(0, [0, ...be32(this.chunkSize)]);
      case 0x04: {
        const page = u16(1), node = u16(3);
        const kids = [...this.nodes.values()].filter((n) => n.parent === node && n.id !== node);
        const per = 20;
        const slice = kids.slice(page * per, page * per + per);
        const out = [...be16(page)];
        for (const k of slice) out.push(...be16(k.id), k.dir ? 0x06 : 0x05, ...be32(k.data.length), ...enc(k.name), 0);
        return reply(0, out);
      }
      case 0x0b: {
        const n = this.nodes.get(u16(1));
        if (!n) return err('invalid id');
        return reply(0, [...be16(n.id), ...be16(n.parent), n.dir ? 6 : 5, ...be32(n.data.length), ...enc(n.name), 0]);
      }
      case 0x03: {
        if (payload[1] === 0) {
          const n = this.nodes.get(u16(2));
          if (!n) return err('invalid id');
          this.get = { data: n.data };
          return reply(0, [...be16(n.id), 0, ...be32(n.data.length), ...enc(n.name), 0]);
        }
        const page = u16(2), per = 324;
        const chunk = this.get!.data.subarray(page * per, page * per + per);
        return reply(0, [...be16(page), ...chunk]);
      }
      case 0x02: {
        if (payload[1] === 0) {
          const flags = payload[2], id = u16(3), parent = u16(5), size = u32(7), name = cstr(11);
          let metaText = '';
          const nameEnd = 11 + name.length + 1;
          if (nameEnd < payload.length) metaText = cstr(nameEnd);
          this.put = { id, parent, name, dir: !!(flags & 2), size, chunks: [], meta: metaText ? JSON.parse(metaText) : {} };
          return reply(0, be16(id));
        }
        if (this.failNextPut) {
          this.failNextPut = false;
          return this.emit([0xf0, 0x00, 0x20, 0x76, 0x33, 0x33, ...enc('main[331]: err pattern 187 2_5_1'), 0xf7]);
        }
        const data = payload.subarray(4);
        if (data.length) { this.put!.chunks.push(data.slice()); return reply(0, be16(u16(2))); }
        const p = this.put!;
        const all = new Uint8Array(p.chunks.reduce((a, c) => a + c.length, 0));
        let o = 0;
        for (const c of p.chunks) { all.set(c, o); o += c.length; }
        if (all.length !== p.size) return err('size mismatch');
        if (p.dir) {
          for (const m of parseTar(all)) {
            if (m.type === 'file' && m.name.startsWith('patterns/') && m.data[0] !== 0) {
              return this.emit([0xf0, 0x00, 0x20, 0x76, 0x33, 0x33, ...enc('main[331]: err pattern 71 2_5_1'), 0xf7]);
            }
          }
        }
        const existing = this.nodes.get(p.id);
        this.add({ id: p.id, parent: p.parent, name: p.name, dir: p.dir, data: all, meta: { ...(existing?.meta ?? {}), ...p.meta } });
        this.put = undefined;
        return reply(0, be16(u16(2)));
      }
      case 0x06: {
        if (!this.nodes.delete(u16(1))) return err('failed to delete');
        return reply(0);
      }
      case 0x07: {
        const n = this.nodes.get(u16(2));
        if (!n) return err('invalid id');
        if (payload[1] === 0x01) { Object.assign(n.meta, JSON.parse(cstr(4))); return reply(0); }
        const page = u16(4);
        const key = payload.length > 6 ? cstr(6) : '';
        const text = JSON.stringify(key ? { [key]: n.meta[key] } : n.meta);
        if (page > 0) return reply(0, be16(page));
        return reply(0, [...be16(page), ...enc(text), 0]);
      }
    }
    return err('bad request');
  }

  private emit(b: number[]) {
    const out = Uint8Array.from(b);
    const fire = () => this.listeners.forEach((l) => l(out));
    if (this.latencyMs) setTimeout(fire, this.latencyMs);
    else queueMicrotask(fire);
  }
}
