// FILE protocol (command 0x05) — the device filesystem over SysEx.
// All multi-byte ints in FILE payloads are BIG-endian.
//
// Node ids on the EP-133:
//   1000 /sounds            children = sample slots, fid = slot number (1..999)
//   2000 /projects          children = project dirs, fid = 3000 + (P-1)*1000
//   project_fid + 100       groups dir; group A dir = +200, B = +300 … ; pad = group dir + pad
import { CMD_FILE, TeResponse } from './sysex';

export type Req = (command: number, payload: Uint8Array | number[], timeoutMs?: number) => Promise<TeResponse>;

export const SOUNDS_FID = 1000;
export const PROJECTS_FID = 2000;
export const projectFid = (p: number) => 3000 + (p - 1) * 1000;
export const groupsFid = (p: number) => projectFid(p) + 100;

const OP_INIT = 0x01, OP_PUT = 0x02, OP_GET = 0x03, OP_LIST = 0x04, OP_DELETE = 0x06, OP_META = 0x07, OP_STAT = 0x0b;
const FLAG_FILE = 0x01, FLAG_DIR = 0x02, CAP_READ = 0x04;

export interface FileNode { id: number; flags: number; size: number; name: string; isDir: boolean }

const u16 = (n: number) => [(n >> 8) & 0xff, n & 0xff];
const u32 = (n: number) => [(n >>> 24) & 0xff, (n >>> 16) & 0xff, (n >>> 8) & 0xff, n & 0xff];
const ascii = (s: string) => [...s].map((c) => c.charCodeAt(0) & 0x7f);
const cstr = (b: Uint8Array, at: number) => {
  let e = at;
  while (e < b.length && b[e] !== 0) e++;
  return new TextDecoder().decode(b.subarray(at, e));
};
const rd16 = (b: Uint8Array, at: number) => (b[at] << 8) | b[at + 1];
const rd32 = (b: Uint8Array, at: number) => ((b[at] << 24) | (b[at + 1] << 16) | (b[at + 2] << 8) | b[at + 3]) >>> 0;

/** Max raw bytes per PUT data page for a given device chunk size (433 for 512). */
export function putPayloadBytes(chunkSize: number) {
  const overhead = 8 + 2 + 1;
  const a = chunkSize - 6;
  if (a <= overhead) return 0;
  const x = a - 1 - overhead;
  return x - Math.floor(x / 8);
}

export async function fileInit(req: Req, flags = 1): Promise<number> {
  const r = await req(CMD_FILE, [OP_INIT, flags, ...u32(4 * 1024 * 1024)], 3000);
  const cs = r.data.length >= 5 ? rd32(r.data, 1) : 0;
  return cs > 0 ? cs : 512;
}

export async function listNodes(req: Req, nodeId: number): Promise<FileNode[]> {
  const out: FileNode[] = [];
  for (let page = 0; ; page++) {
    const r = await req(CMD_FILE, [OP_LIST, ...u16(page), ...u16(nodeId)]);
    if (r.data.length <= 2) break;
    if (rd16(r.data, 0) !== page) throw new Error(`unexpected list page ${rd16(r.data, 0)}, expected ${page}`);
    const d = r.data.subarray(2);
    let o = 0;
    let added = 0;
    while (o + 7 <= d.length) {
      const name = cstr(d, o + 7);
      const flags = d[o + 2];
      out.push({ id: rd16(d, o), flags, size: rd32(d, o + 3), name, isDir: !(flags & FLAG_FILE) });
      o += 7 + new TextEncoder().encode(name).length + 1;
      added++;
    }
    if (!added) break;
  }
  return out;
}

export async function stat(req: Req, fid: number) {
  const r = await req(CMD_FILE, [OP_STAT, ...u16(fid)]);
  const d = r.data;
  return { id: rd16(d, 0), parent: rd16(d, 2), flags: d[4], size: rd32(d, 5), name: cstr(d, 9) };
}

/** Read a whole file. Reads exactly the advertised size (reading past EOF upsets the device). */
export async function getFile(req: Req, fid: number, onProgress?: (done: number, total: number) => void) {
  const open = await req(CMD_FILE, [OP_GET, 0x00, ...u16(fid), ...u32(0)], 8000);
  const size = rd32(open.data, 3);
  const name = cstr(open.data, 7);
  const out = new Uint8Array(size);
  let got = 0;
  for (let page = 0; got < size; page++) {
    const r = await req(CMD_FILE, [OP_GET, 0x01, ...u16(page)], 8000);
    if (rd16(r.data, 0) !== (page & 0xffff)) throw new Error(`unexpected data page ${rd16(r.data, 0)}, expected ${page}`);
    const chunk = r.data.subarray(2);
    if (!chunk.length) break;
    out.set(chunk.subarray(0, size - got), got);
    got += chunk.length;
    onProgress?.(Math.min(got, size), size);
  }
  return { name, data: out.subarray(0, Math.min(got, size)) };
}

/**
 * Create/replace a file. `isDir` is used for project archives (the device
 * unpacks the TAR into the project directory). Ends with an empty EOF page and
 * a session re-init, exactly like the official tool.
 */
export async function putFile(
  req: Req,
  opts: { fid: number; parent: number; name: string; data: Uint8Array; isDir?: boolean; metadata?: object; timeoutMs?: number },
  onProgress?: (done: number, total: number) => void,
) {
  const chunkSize = await fileInit(req);
  const per = putPayloadBytes(chunkSize);
  const t = opts.timeoutMs ?? 15000;
  const flags = CAP_READ | (opts.isDir ? FLAG_DIR : FLAG_FILE);
  const head = [OP_PUT, 0x00, flags, ...u16(opts.fid), ...u16(opts.parent), ...u32(opts.data.length), ...ascii(opts.name.slice(0, 54)), 0];
  const meta = opts.metadata ? [...ascii(JSON.stringify(opts.metadata)), 0] : [];
  const r = await req(CMD_FILE, [...head, ...meta], t);
  const returned = r.data.length >= 2 ? rd16(r.data, 0) : opts.fid;
  let page = 0;
  for (let off = 0; off < opts.data.length; off += per, page++) {
    const chunk = opts.data.subarray(off, off + per);
    const p = new Uint8Array(4 + chunk.length);
    p.set([OP_PUT, 0x01, ...u16(page)]);
    p.set(chunk, 4);
    await req(CMD_FILE, p, t);
    onProgress?.(Math.min(off + per, opts.data.length), opts.data.length);
  }
  await req(CMD_FILE, [OP_PUT, 0x01, ...u16(page)], t); // empty page = EOF
  await fileInit(req);
  return returned;
}

export async function deleteFile(req: Req, fid: number) {
  await req(CMD_FILE, [OP_DELETE, ...u16(fid)]);
}

export async function setMetadata(req: Req, fid: number, meta: object) {
  await req(CMD_FILE, [OP_META, 0x01, ...u16(fid), ...ascii(JSON.stringify(meta)), 0]);
}

export async function getMetadata<T = Record<string, unknown>>(req: Req, fid: number, key?: string): Promise<T> {
  let text = '';
  for (let page = 0; ; page++) {
    const r = await req(CMD_FILE, [OP_META, 0x02, ...u16(fid), ...u16(page), ...(key ? [...ascii(key), 0] : [])]);
    if (r.data.length <= 2) break;
    if (rd16(r.data, 0) !== page) throw new Error(`unexpected metadata page`);
    text += cstr(r.data, 2);
    if (r.data[r.data.length - 1] === 0) break;
  }
  if (!text) return {} as T;
  try {
    return JSON.parse(text) as T;
  } catch {
    // Some firmware emits unescaped quotes inside names; repair them.
    return JSON.parse(text.replace(/:"([^"]*?)"([^,}]*)/g, (_m, a, b) => `:"${(a + b).replace(/"/g, '\\"')}"`)) as T;
  }
}
