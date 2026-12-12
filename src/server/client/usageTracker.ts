import { onUi, routeOf, type UiEvent } from "../../lib/uiLog"
import { MAIL_REF, type ClientEventName, type Device, type PropValue } from "../usage/contract"
import { routeTemplate } from "../usage/ingest"

/**
 * The browser side of usage tracking for the club pilot (docs/usage-tracking/PLAN.md, src/server/usage/contract.ts).
 *
 * Records sessions, active time, pages (as route templates) and a few feature uses, and sends them to POST /api/usage. Feature
 * events come from the in-browser UI event bus (src/lib/uiLog.ts), mapped to fixed names: never a question asked to AI, an answer,
 * a title or anything else a person typed. Input events only mark that the person was active; nothing about the input is read.
 * Whether anything is stored is the server's decision (PLATYPUS_USAGE_TRACKING): a reply with `recording: false` stops sending for
 * this page load. Nothing here may throw into the app.
 */

export interface UsageEvent { event: ClientEventName; at: number; route?: string | null; props?: Record<string, PropValue>; taskId?: string }
export interface UsageBatch { clubId: string; sessionId: string; appVersion?: string; events: UsageEvent[] }
/** One POST. `status` 0 means the request did not reach the server. */
export type UsageSend = (batch: UsageBatch, keepalive: boolean) => Promise<{ status: number; recording?: boolean }>

export interface UsageTrackerOptions {
  /** How often queued events are sent; defaults to FLUSH_MS. */
  flushMs?: number
  send: UsageSend
  /** The member's club, or null while there is none yet (events wait). */
  clubId: () => string | null
  /** True while nothing should be recorded (viewing the club as another member): events are dropped and time is not counted. */
  paused?: () => boolean
  appVersion?: string
  win?: Window
  doc?: Document
  now?: () => number
}

export const PING_MS = 30_000
// One send a minute per open tab keeps a busy pilot well under the shared per-function limit in netlify/lib/http.mts (3000 requests an hour).
export const FLUSH_MS = 60_000
export const ACTIVE_WINDOW_MS = 120_000
export const SESSION_IDLE_MS = 30 * 60_000
export const BATCH_MAX = 50
export const QUEUE_MAX = 500
const PROP_MAX = 60

const clip = (value: unknown): string | null => typeof value === "string" && value ? value.slice(0, PROP_MAX) : null

function newSessionId(): string {
  const chars = "abcdefghijklmnopqrstuvwxyz0123456789"
  const bytes = new Uint8Array(20)
  if (globalThis.crypto?.getRandomValues) globalThis.crypto.getRandomValues(bytes)
  else for (let i = 0; i < bytes.length; i++) bytes[i] = Math.floor(Math.random() * 256)
  return [...bytes].map(b => chars[b % chars.length]).join("")
}

/** Mobile, tablet or desktop from the pointer and the screen size; nothing more specific. */
export function deviceOf(win: Window): Device {
  const width = win.innerWidth || 1024
  const short = Math.min(width, win.innerHeight || width)
  let coarse = false
  try { coarse = !!win.matchMedia?.("(pointer: coarse)")?.matches } catch { /* no matchMedia: a fine pointer */ }
  if (coarse) return short < 600 ? "mobile" : width <= 1366 ? "tablet" : "desktop"
  return width < 600 ? "mobile" : "desktop"
}

/** A feature event for a UI bus event, or null. Only fixed names and short category values are copied. */
export function featureOf(e: UiEvent): Record<string, PropValue> | null {
  const p = e.payload
  switch (e.type) {
    case "ui.ask": return { name: "ask_ai", ...(clip(p.via) ? { source: clip(p.via) } : {}) }
    case "ui.answer": return {
      name: "ai_answer", ...(clip(p.source) ? { source: clip(p.source) } : {}),
      fallback: p.fallback === true || e.applied === false,
      ...(typeof p.ms === "number" && Number.isFinite(p.ms) ? { ms: Math.max(0, Math.round(p.ms)) } : {}),
    }
    case "ui.details": return p.action === "open" ? { name: "details_open", ...(clip(p.kind) ? { kind: clip(p.kind) } : {}) } : null
    case "ui.reminder": return { name: "reminder", ...(clip(p.action) ? { action: clip(p.action) } : {}), ...(clip(p.channel) ? { channel: clip(p.channel) } : {}) }
    case "ui.export": return { name: "export" }
    default: return null
  }
}

export function startUsageTracker(options: UsageTrackerOptions): () => void {
  const win = options.win ?? window
  const doc = options.doc ?? document
  const now = options.now ?? Date.now
  const guard = <A extends unknown[]>(fn: (...args: A) => void) => (...args: A) => { try { fn(...args) } catch { /* never into the app */ } }
  const paused = () => { try { return options.paused?.() === true } catch { return true } }

  let stopped = false
  let off = false
  let sending = false
  const queue: { sessionId: string; event: UsageEvent }[] = []
  let sessionId = newSessionId()
  const start = now()
  let lastActivity = start
  let lastInput = start
  let lastTick = start
  let visible = doc.visibilityState !== "hidden"
  let activeMs = 0
  let visibleMs = 0
  let route: string | null = null

  const push = (event: ClientEventName, props?: Record<string, PropValue>, extra: Partial<UsageEvent> = {}) => {
    if (stopped || off || paused()) return
    queue.push({ sessionId, event: { event, at: now(), route, ...(props && Object.keys(props).length ? { props } : {}), ...extra } })
    if (queue.length > QUEUE_MAX) queue.length = 0
  }

  /** Add the time since the last tick: visible time while the tab is visible, active time within ACTIVE_WINDOW_MS of the last input. */
  const tick = () => {
    const t = now()
    if (visible && t > lastTick) {
      visibleMs += t - lastTick
      activeMs += Math.max(0, Math.min(t, lastInput + ACTIVE_WINDOW_MS) - lastTick)
    }
    lastTick = t
  }
  const ping = () => {
    tick()
    const active = Math.round(activeMs), shown = Math.round(visibleMs)
    activeMs = 0; visibleMs = 0
    if (active > 0 || shown > 0) push("session_ping", { activeMs: active, visibleMs: shown })
  }
  /** Any activity. After SESSION_IDLE_MS without one, a new session starts. */
  const touch = () => {
    const t = now()
    if (t - lastActivity > SESSION_IDLE_MS) {
      ping()
      sessionId = newSessionId()
      push("session_start", { device: deviceOf(win) })
    }
    lastActivity = t
  }

  async function flush(keepalive = false) {
    if (off || (sending && !keepalive)) return
    let clubId: string | null = null
    try { clubId = options.clubId() } catch { clubId = null }
    if (!clubId) return
    sending = !keepalive || sending
    try {
      while (queue.length && !off) {
        const first = queue[0].sessionId
        let count = 0
        while (count < queue.length && count < BATCH_MAX && queue[count].sessionId === first) count++
        const taken = queue.splice(0, count)
        const batch: UsageBatch = { clubId, sessionId: first, ...(options.appVersion ? { appVersion: options.appVersion } : {}), events: taken.map(e => e.event) }
        if (keepalive) { void options.send(batch, true).then(seen, () => {}); continue }
        let result: { status: number; recording?: boolean }
        try { result = await options.send(batch, false) } catch { result = { status: 0 } }
        seen(result)
        const retry = result.status === 0 || result.status === 429 || result.status >= 500
        if (retry && !off) {
          if (queue.length + taken.length <= QUEUE_MAX) queue.unshift(...taken)
          break
        }
      }
    } finally {
      if (!keepalive) sending = false
    }
  }
  const seen = (result: { status: number; recording?: boolean } | undefined) => {
    if (result?.recording === false) { off = true; queue.length = 0 }
  }

  // The start of the session: where it came from, and an assignment email's link (?m=…), which is then removed from the address.
  let referrer: "email" | "direct" | "other" = "direct"
  let ref: string | null = null
  try {
    const params = new URLSearchParams(win.location.search)
    const m = params.get("m")
    if (m !== null) {
      if (MAIL_REF.test(m)) { ref = m; referrer = "email" }
      params.delete("m")
      const search = params.toString()
      win.history.replaceState(win.history.state, "", `${win.location.pathname}${search ? `?${search}` : ""}${win.location.hash}`)
    }
    if (!ref && doc.referrer) {
      try { referrer = new URL(doc.referrer).origin === win.location.origin ? "direct" : "other" } catch { referrer = "other" }
    }
    route = routeTemplate(routeOf(win.location.hash).path)
  } catch { /* keep the defaults */ }
  push("session_start", { device: deviceOf(win), referrer })
  if (ref) push("email_link_opened", { ref })
  push("page_view")

  const onInput = guard(() => { tick(); lastInput = now(); touch() })
  const onVisibility = guard(() => {
    tick()
    visible = doc.visibilityState !== "hidden"
    if (visible) { touch(); return }
    ping()
    void flush(true)
  })
  const onPageHide = guard(() => { ping(); void flush(true) })
  const unsubscribe = onUi(guard((e: UiEvent) => {
    if (e.type === "ui.navigate") {
      const to = typeof e.payload.to === "string" ? routeTemplate(e.payload.to) : null
      // The first navigation entry (no `from`) is the page already recorded at start.
      if (!to || (e.payload.from == null && to === route)) return
      touch()
      const from = route
      route = to
      push("page_view", from ? { from } : undefined)
      return
    }
    const feature = featureOf(e)
    if (!feature) return
    touch()
    push("feature", feature)
  }))

  const passive = { passive: true, capture: true } as const
  const inputs = ["pointerdown", "keydown", "scroll", "touchstart"] as const
  inputs.forEach(name => doc.addEventListener(name, onInput, passive))
  doc.addEventListener("visibilitychange", onVisibility)
  win.addEventListener("pagehide", onPageHide)
  // While visible, a ping every PING_MS once there was activity; an idle tab's visible time waits until ACTIVE_WINDOW_MS has built up.
  const pinger = win.setInterval(guard(() => {
    if (!visible) return
    tick()
    if (activeMs > 0 || visibleMs >= ACTIVE_WINDOW_MS) ping()
  }), PING_MS)
  const flusher = win.setInterval(guard(() => { void flush() }), options.flushMs ?? FLUSH_MS)

  return () => {
    if (stopped) return
    try {
      ping()
      void flush(true)
    } catch { /* never into the app */ }
    stopped = true
    unsubscribe()
    inputs.forEach(name => doc.removeEventListener(name, onInput, passive))
    doc.removeEventListener("visibilitychange", onVisibility)
    win.removeEventListener("pagehide", onPageHide)
    win.clearInterval(pinger)
    win.clearInterval(flusher)
  }
}

/**
 * The production sender: POST /api/usage with the signed-in account's access token. sendBeacon cannot carry an Authorization
 * header, so a request sent while the page is hidden uses fetch with keepalive and the token read last (a token cannot be awaited
 * while the page closes).
 */
export function usageSender(token: () => Promise<string | null>, endpoint = "/api/usage"): UsageSend {
  let last: string | null = null
  return async (batch, keepalive) => {
    try {
      const fresh = keepalive && last ? last : await token()
      if (fresh) last = fresh
      if (!fresh) return { status: 401 }
      const res = await fetch(endpoint, {
        method: "POST", keepalive, credentials: "same-origin",
        headers: { authorization: `Bearer ${fresh}`, "content-type": "application/json" },
        body: JSON.stringify(batch),
      })
      let data: unknown = null
      try { data = await res.json() } catch { /* not JSON */ }
      const recording = data && typeof data === "object" ? (data as { recording?: unknown }).recording : undefined
      return { status: res.status, ...(typeof recording === "boolean" ? { recording } : {}) }
    } catch {
      return { status: 0 }
    }
  }
}
