// TE SysEx wire layer for the EP-133 K.O. II.
//
// Frame: F0 00 20 76 <product> 40 <flags|reqid_hi> <reqid_lo> <cmd> <packed7 payload> F7
// Responses carry a RAW status byte right after <cmd>, then the packed7 body.
// A frame with 0x33 in the protocol-byte position (byte 5) is a firmware DEBUG
// frame: the device hit an internal error and all file traffic must stop.
//
// Protocol facts were learned from public community reverse-engineering
// (kmorrill/ep-series-sysex, MIT) and the behaviour of TE's own sample tool.

export const TE_MANUFACTURER = [0x00, 0x20, 0x76];
export const PROTOCOL_MARKER = 0x40;
export const DEBUG_MARKER = 0x33;
export const BIT_IS_REQUEST = 0x40;
export const BIT_REQUEST_ID = 0x20;

export const CMD_GREET = 0x01;
export const CMD_FILE = 0x05;

export const IDENTITY_REQUEST = [0xf0, 0x7e, 0x7f, 0x06, 0x01, 0xf7];

/** Abstract MIDI transport so the client can run against WebMIDI or a mock device. */
export interface SysexTransport {
  send(bytes: Uint8Array | number[]): void;
  /** Subscribe to incoming messages. Returns an unsubscribe fn. */
  listen(cb: (bytes: Uint8Array) => void): () => void;
}

export class DeviceDebugError extends Error {
  constructor(public log: string) {
    super(
      `The KO II reported an internal error ("${log.trim()}"). All transfers were stopped. ` +
        'Power-cycle the device before trying again.',
    );
  }
}

export class DeviceRejectError extends Error {
  constructor(public status: number, public reason: string) {
    super(`Device rejected the request (status ${status}${reason ? `: ${reason}` : ''})`);
  }
}

/** packed7: each group of up to 7 raw bytes becomes 1 flag byte (MSBs, bit0 = first) + 7 low-7 bytes. */
export function pack7(data: Uint8Array): Uint8Array {
  const out = new Uint8Array(data.length + Math.ceil(data.length / 7));
  let o = 0;
  for (let i = 0; i < data.length; i += 7) {
    const flagPos = o++;
    let flags = 0;
    for (let j = 0; j < 7 && i + j < data.length; j++) {
      const b = data[i + j];
      if (b & 0x80) flags |= 1 << j;
      out[o++] = b & 0x7f;
    }
    out[flagPos] = flags;
  }
  return out;
}

export function unpack7(packed: Uint8Array): Uint8Array {
  const out: number[] = [];
  for (let i = 0; i < packed.length; i += 8) {
    const flags = packed[i];
    for (let j = 0; j < 7 && i + 1 + j < packed.length; j++) {
      out.push((packed[i + 1 + j] & 0x7f) | ((flags >> j) & 1 ? 0x80 : 0));
    }
  }
  return Uint8Array.from(out);
}

export function isTeFrame(b: Uint8Array) {
  return (
    b.length >= 6 && b[0] === 0xf0 && b[1] === 0x00 && b[2] === 0x20 && b[3] === 0x76 &&
    b[b.length - 1] === 0xf7
  );
}

export function isDebugFrame(b: Uint8Array) {
  return isTeFrame(b) && b[5] === DEBUG_MARKER;
}

export function debugFrameText(b: Uint8Array) {
  return String.fromCharCode(...Array.from(b.subarray(6, b.length - 1)).filter((c) => c >= 0x20 && c < 0x7f));
}

export interface TeResponse {
  requestId: number;
  command: number;
  status: number;
  data: Uint8Array;
}

export function buildRequest(product: number, requestId: number, command: number, payload: Uint8Array) {
  const packed = pack7(payload);
  const msg = new Uint8Array(10 + packed.length);
  msg.set([0xf0, ...TE_MANUFACTURER, product, PROTOCOL_MARKER,
    BIT_IS_REQUEST | BIT_REQUEST_ID | ((requestId >> 7) & 0x1f), requestId & 0x7f, command]);
  msg.set(packed, 9);
  msg[msg.length - 1] = 0xf7;
  return msg;
}

export function parseResponse(b: Uint8Array): TeResponse | null {
  if (!isTeFrame(b) || b[5] !== PROTOCOL_MARKER || b.length < 11) return null;
  if (b[6] & BIT_IS_REQUEST) return null; // our own echo / a request
  if (!(b[6] & BIT_REQUEST_ID)) return null;
  const requestId = ((b[6] & 0x1f) << 7) | (b[7] & 0x7f);
  return { requestId, command: b[8], status: b[9], data: unpack7(b.subarray(10, b.length - 1)) };
}

/**
 * Request/response client. Every request is serialized through one queue: the
 * device's FILE subsystem is single-threaded and overlapping sessions wedge it.
 */
export class SysexClient {
  private nextId = Math.floor(Math.random() * 4000);
  private chain: Promise<unknown> = Promise.resolve();
  private pending = new Map<number, { resolve: (r: TeResponse) => void; reject: (e: Error) => void }>();
  private unlisten: () => void;
  /** Set once a debug frame was seen; every later request fails until reconnect. */
  public halted: DeviceDebugError | null = null;
  public onDebug?: (err: DeviceDebugError) => void;
  public onTraffic?: (dir: 'tx' | 'rx') => void;

  constructor(private transport: SysexTransport, public product = 0x33) {
    this.unlisten = transport.listen((b) => this.handle(b));
  }

  dispose() {
    this.unlisten();
    for (const p of this.pending.values()) p.reject(new Error('disconnected'));
    this.pending.clear();
  }

  private handle(b: Uint8Array) {
    if (isDebugFrame(b)) {
      const err = new DeviceDebugError(debugFrameText(b));
      if (!this.halted) {
        this.halted = err;
        this.onDebug?.(err);
      }
      for (const p of this.pending.values()) p.reject(err);
      this.pending.clear();
      return;
    }
    const r = parseResponse(b);
    if (!r) return;
    this.onTraffic?.('rx');
    const p = this.pending.get(r.requestId);
    if (p) {
      this.pending.delete(r.requestId);
      p.resolve(r);
    }
  }

  /** Low-level single request. Prefer `exclusive` for multi-step sessions. */
  private raw(command: number, payload: Uint8Array | number[], timeoutMs: number): Promise<TeResponse> {
    if (this.halted) return Promise.reject(this.halted);
    const id = (this.nextId = (this.nextId + 1) % 4096);
    const data = payload instanceof Uint8Array ? payload : Uint8Array.from(payload);
    return new Promise<TeResponse>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error(`The KO II did not answer in time (command ${command}).`));
      }, timeoutMs);
      this.pending.set(id, {
        resolve: (r) => {
          clearTimeout(timer);
          if (r.status !== 0 && r.status < 64) {
            const reason = String.fromCharCode(...Array.from(r.data).filter((c) => c >= 0x20 && c < 0x7f));
            reject(new DeviceRejectError(r.status, reason));
          } else resolve(r);
        },
        reject: (e) => {
          clearTimeout(timer);
          reject(e);
        },
      });
      this.transport.send(buildRequest(this.product, id, command, data));
      this.onTraffic?.('tx');
    });
  }

  /**
   * Run `fn` with exclusive access to the device. All device work goes through
   * here so two operations can never interleave on the wire.
   */
  exclusive<T>(fn: (req: (command: number, payload: Uint8Array | number[], timeoutMs?: number) => Promise<TeResponse>) => Promise<T>): Promise<T> {
    const run = this.chain.then(() => fn((c, p, t = 5000) => this.raw(c, p, t)));
    this.chain = run.catch(() => undefined);
    return run;
  }
}
