/**
 * The public demo keeps nothing (Juanxi 2026-12-18: "a refresh resets everything"). Before the app loads, src/demo/main.tsx puts this
 * in place of window.localStorage and window.sessionStorage, so every save the app makes lives only in this page's memory and a reload
 * starts from the demo club again. The visitor's real storage keeps one thing: the demo's random visitor id, which the server uses to
 * count the demo's AI calls (netlify/lib/demoAccess.mts).
 */
export class MemoryStorage implements Storage {
  private data = new Map<string, string>()
  get length() { return this.data.size }
  clear() { this.data.clear() }
  getItem(key: string) { return this.data.has(String(key)) ? this.data.get(String(key))! : null }
  key(index: number) { return [...this.data.keys()][index] ?? null }
  removeItem(key: string) { this.data.delete(String(key)) }
  setItem(key: string, value: string) { this.data.set(String(key), String(value)) }
}

export const VISITOR_KEY = "platypus.demo.visitor"
/** The browser demo's saved club and chat: removed at start when memory storage could not be put in place. */
const DEMO_KEYS = ["platypus.v1.demo", "platypus.v1.chat"]

const newVisitorId = () => Array.from(crypto.getRandomValues(new Uint8Array(16)), b => b.toString(16).padStart(2, "0")).join("")

/** Read (or make) the visitor id from real storage; a new one each load when storage is blocked. */
export function visitorId(real: Storage | null): string {
  try {
    const saved = real?.getItem(VISITOR_KEY)
    if (saved && /^[a-f0-9]{32}$/.test(saved)) return saved
    const id = newVisitorId()
    real?.setItem(VISITOR_KEY, id)
    return id
  } catch {
    return newVisitorId()
  }
}

/** Put memory storage in place on `win`. Returns the visitor id and whether every save now stays in memory. */
export function installMemoryStorage(win: Window = window): { visitor: string; memory: boolean } {
  let real: Storage | null = null
  try { real = win.localStorage } catch { /* blocked */ }
  const visitor = visitorId(real)
  let memory = true
  for (const name of ["localStorage", "sessionStorage"] as const) {
    try {
      Object.defineProperty(win, name, { value: new MemoryStorage(), configurable: true, enumerable: true, writable: false })
      if (!(win[name] instanceof MemoryStorage)) memory = false
    } catch {
      memory = false
    }
  }
  // A browser that refused: the demo still starts from its club on every load, because its saved copy is removed first.
  if (!memory && real) for (const key of DEMO_KEYS) try { real.removeItem(key) } catch { /* nothing to remove */ }
  return { visitor, memory }
}
