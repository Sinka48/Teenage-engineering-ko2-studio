// minimal browser globals so store/controller modules load under node in tests
const g = globalThis as Record<string, unknown>;
const noop = () => {};
if (!g.window) g.window = Object.assign(globalThis, { addEventListener: noop, removeEventListener: noop, innerWidth: 1400, innerHeight: 900 });
if (!g.document) g.document = { addEventListener: noop, removeEventListener: noop, visibilityState: 'visible', createElement: () => ({ style: {} }) };
if (!g.localStorage) { const m = new Map<string, string>(); g.localStorage = { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => m.set(k, v), removeItem: (k: string) => m.delete(k) }; }
export {};
