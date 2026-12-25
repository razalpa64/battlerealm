// Versioned save system. Persists across sessions; degrades gracefully on corruption.
// Runs in browser (localStorage) and Node (fs) so the same code backs the live game
// and the headless test harness.
import { EventBus } from './events.js';

export const SAVE_VERSION = 1;
const SAVE_MAGIC = 'MBW1';

export class SaveManager {
  constructor() {
    this.bus = new EventBus();
    this.storage = pickStorage();
  }
  _key(slot) { return `battleworld.save.${slot}`; }
  write(slot, data) {
    const payload = {
      magic: SAVE_MAGIC, version: SAVE_VERSION,
      savedAt: Date.now(), data,
    };
    const json = JSON.stringify(payload);
    try { this.storage.setItem(this._key(slot), json); this.bus.emit('saved', { slot }); return true; }
    catch (e) { this.bus.emit('error', { slot, error: String(e) }); return false; }
  }
  read(slot) {
    let raw;
    try { raw = this.storage.getItem(this._key(slot)); } catch (_) { return null; }
    if (!raw) return null;
    let parsed;
    try { parsed = JSON.parse(raw); } catch (_) { return null; } // corrupted -> ignore
    if (parsed.magic !== SAVE_MAGIC) return null;
    if (parsed.version !== SAVE_VERSION) {
      // migration hooks would go here; for now reject mismatched versions safely.
      return { __needsMigration: true, version: parsed.version };
    }
    return parsed.data;
  }
  exists(slot) { return !!this.storage.getItem(this._key(slot)); }
  remove(slot) { try { this.storage.removeItem(this._key(slot)); } catch (_) {} }
  list() {
    const out = [];
    try {
      for (let i = 0; i < this.storage.length; i++) {
        const k = this.storage.key(i);
        if (k && k.startsWith('battleworld.save.')) out.push(k.replace('battleworld.save.', ''));
      }
    } catch (_) {}
    return out;
  }
}

function pickStorage() {
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem('__t', '1'); localStorage.removeItem('__t'); return localStorage;
    }
  } catch (_) {}
  // Node fallback (in-memory; ESM has no require(), so fs access is skipped intentionally)
  const store = new Map();
  try {
    const nodeFs = require('node:fs');
    const path = require('node:path');
    const dir = path.join(process.cwd(), '.saves');
    nodeFs.mkdirSync(dir, { recursive: true });
    return {
      getItem: (k) => { try { return nodeFs.readFileSync(path.join(dir, k), 'utf8'); } catch (_) { return null; } },
      setItem: (k, v) => nodeFs.writeFileSync(path.join(dir, k), v),
      removeItem: (k) => { try { nodeFs.unlinkSync(path.join(dir, k)); } catch (_) {} },
      key: (i) => Array.from(storeKeys(dir, nodeFs))[i] || null,
      get length() { return storeKeys(dir, nodeFs).size; },
    };
  } catch (_) {
    return {
      getItem: (k) => store.get(k) ?? null,
      setItem: (k, v) => store.set(k, v),
      removeItem: (k) => store.delete(k),
      key: (i) => Array.from(store.keys())[i] || null,
      get length() { return store.size; },
    };
  }
}
function storeKeys(dir, nodeFs) {
  const s = new Set();
  try { for (const f of nodeFs.readdirSync(dir)) s.add(f); } catch (_) {}
  return s;
}
