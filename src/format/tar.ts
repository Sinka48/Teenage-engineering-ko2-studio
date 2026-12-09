// The EP project TAR dialect: tar-like, but uid/gid/mtime/magic are null-filled,
// size + checksum are unpadded octal, dirs use typeflag '5'. We emit the same
// stripped dialect so written archives look exactly like device-made ones.

export interface TarMember { name: string; type: 'file' | 'dir'; data: Uint8Array }

const BLOCK = 512;
const pad = (n: number) => (BLOCK - (n % BLOCK)) % BLOCK;

function header(name: string, size: number, dir: boolean) {
  const h = new Uint8Array(BLOCK);
  const nameBytes = new TextEncoder().encode(name);
  if (nameBytes.length > 100) throw new Error(`tar name too long: ${name}`);
  h.set(nameBytes, 0);
  const put = (at: number, s: string) => h.set([...s].map((c) => c.charCodeAt(0)), at);
  put(100, (dir ? 0o755 : 0o644).toString(8).padStart(7, '0'));
  h[107] = 0;
  if (size > 0) put(124, size.toString(8));
  h.fill(0x20, 148, 156);
  h[156] = (dir ? '5' : '0').charCodeAt(0);
  let sum = 0;
  for (const b of h) sum += b;
  const cs = sum.toString(8);
  h.fill(0, 148, 156);
  put(148, cs);
  h[148 + cs.length] = 0;
  for (let i = 149 + cs.length; i < 156; i++) h[i] = 0x20;
  return h;
}

export function buildTar(members: TarMember[]): Uint8Array {
  const parts: Uint8Array[] = [];
  let total = 0;
  for (const m of members) {
    const dir = m.type === 'dir';
    const h = header(m.name, dir ? 0 : m.data.length, dir);
    parts.push(h);
    total += BLOCK;
    if (!dir) {
      parts.push(m.data);
      const p = new Uint8Array(pad(m.data.length));
      parts.push(p);
      total += m.data.length + p.length;
    }
  }
  const out = new Uint8Array(total + 1024);
  let o = 0;
  for (const p of parts) {
    out.set(p, o);
    o += p.length;
  }
  return out;
}

export function parseTar(bytes: Uint8Array): TarMember[] {
  const out: TarMember[] = [];
  let o = 0;
  const str = (a: number, b: number) => {
    let e = a;
    while (e < b && bytes[e] !== 0) e++;
    return new TextDecoder().decode(bytes.subarray(a, e));
  };
  while (o + BLOCK <= bytes.length) {
    let empty = true;
    for (let i = o; i < o + BLOCK; i++) if (bytes[i]) { empty = false; break; }
    if (empty) break;
    let name = str(o, o + 100);
    const prefix = str(o + 345, o + 500);
    if (prefix) name = `${prefix}/${name}`;
    const sizeText = str(o + 124, o + 136).trim();
    const size = sizeText ? parseInt(sizeText, 8) : 0;
    const tf = bytes[o + 156];
    const dir = tf === 0x35 || name.endsWith('/');
    const start = o + BLOCK;
    out.push({ name: name.replace(/^\.\//, '').replace(/\/$/, ''), type: dir ? 'dir' : 'file', data: dir ? new Uint8Array() : bytes.slice(start, start + size) });
    o = start + size + pad(size);
  }
  return out;
}
