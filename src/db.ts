// Local, offline storage in the browser (IndexedDB). Everything the app knows
// lives here so it works with no device and no network.
import type { Project } from './format/project';

export interface StoredSample {
  slot: number;
  name: string;
  channels: number;
  frames: number;
  pcm: Uint8Array; // device format: 46875 Hz s16le interleaved
  /** true when the device has this exact sound in this slot */
  onDevice: boolean;
  /** byte size the device reported for this slot when cached (to detect changes) */
  deviceSize?: number;
  addedAt: number;
}

export interface Backup { id?: number; project: number; createdAt: number; label: string; tar: Uint8Array }

const DB = 'ko2-studio';
let dbp: Promise<IDBDatabase> | null = null;

function open() {
  if (!dbp)
    dbp = new Promise((resolve, reject) => {
      const r = indexedDB.open(DB, 1);
      r.onupgradeneeded = () => {
        const db = r.result;
        db.createObjectStore('projects', { keyPath: 'id' });
        db.createObjectStore('samples', { keyPath: 'slot' });
        db.createObjectStore('backups', { keyPath: 'id', autoIncrement: true });
        db.createObjectStore('kv');
      };
      r.onsuccess = () => resolve(r.result);
      r.onerror = () => reject(r.error);
    });
  return dbp;
}

function tx<T>(store: string, mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  return open().then(
    (db) =>
      new Promise<T>((resolve, reject) => {
        const t = db.transaction(store, mode);
        const req = fn(t.objectStore(store));
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error);
      }),
  );
}

export const db = {
  projects: {
    all: () => tx<Project[]>('projects', 'readonly', (s) => s.getAll() as IDBRequest<Project[]>),
    put: (p: Project) => tx('projects', 'readwrite', (s) => s.put(p)),
    del: (id: string) => tx('projects', 'readwrite', (s) => s.delete(id)),
  },
  samples: {
    all: () => tx<StoredSample[]>('samples', 'readonly', (s) => s.getAll() as IDBRequest<StoredSample[]>),
    get: (slot: number) => tx<StoredSample | undefined>('samples', 'readonly', (s) => s.get(slot)),
    put: (x: StoredSample) => tx('samples', 'readwrite', (s) => s.put(x)),
    del: (slot: number) => tx('samples', 'readwrite', (s) => s.delete(slot)),
  },
  backups: {
    all: () => tx<Backup[]>('backups', 'readonly', (s) => s.getAll() as IDBRequest<Backup[]>),
    add: (b: Backup) => tx('backups', 'readwrite', (s) => s.add(b)),
  },
  kv: {
    get: <T>(k: string) => tx<T | undefined>('kv', 'readonly', (s) => s.get(k)),
    set: (k: string, v: unknown) => tx('kv', 'readwrite', (s) => s.put(v, k)),
  },
};
