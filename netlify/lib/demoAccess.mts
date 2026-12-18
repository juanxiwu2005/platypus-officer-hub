import { createHash } from "node:crypto"
import { getStore } from "@netlify/blobs"
import { AccessDenied, clientIp, TooManyRequests } from "./http.mts"

/**
 * AI limits for the public demo (/demo/, Juanxi 2026-12-18). The demo has no account, so its AI calls are counted per visitor: a random
 * id the demo page keeps in the visitor's browser and sends as the `x-platypus-demo` header. Clearing the browser makes a new id, so the
 * visitor's address and the whole site have daily caps too.
 *
 * Limits (his numbers): at most 10 calls in any 10 minutes, 30 in any hour and 100 in total per visitor. Backstops: 150 a day per address
 * (a campus network shares one address) and 1,000 a day for the whole demo (PLATYPUS_DEMO_AI_DAILY_CAP overrides it). Days are UTC.
 * PLATYPUS_PUBLIC_DEMO=off turns the demo's AI off.
 *
 * Counts are kept in Netlify Blobs (store "demo-ai-limits"), so they hold across function instances and restarts. Two calls at the same
 * moment can both read the old count, so a visitor can go one or two calls over in a burst; the caps are still hard in practice.
 * If Blobs cannot be reached (a local run), the count falls back to this instance's memory. The demo's club data is fictional and is
 * sent by the browser; nothing here reads or writes the club database.
 */

export const DEMO_HEADER = "x-platypus-demo"
export const PUBLIC_DEMO_ENV = "PLATYPUS_PUBLIC_DEMO"
export const DEMO_DAILY_CAP_ENV = "PLATYPUS_DEMO_AI_DAILY_CAP"
export const DEMO_LIMITS = { perTenMinutes: 10, perHour: 30, perVisitor: 100, perAddressPerDay: 150, perDay: 1000 }

const TEN_MINUTES = 600_000, HOUR = 3_600_000
const VISITOR_ID = /^[a-f0-9]{32}$/

/** A demo AI call refused by a limit: a 429 whose message says which limit and when to try again. */
export class DemoLimitReached extends TooManyRequests {
  constructor(retryAfter: number, message: string) {
    super(retryAfter)
    this.message = message
  }
}

/** Where the counts live. Tests pass a memory store; the functions use Netlify Blobs. */
export interface CountStore {
  read(key: string): Promise<unknown>
  write(key: string, value: unknown): Promise<void>
}

export function memoryCountStore(): CountStore {
  const data = new Map<string, string>()
  return {
    read: async key => { const raw = data.get(key); return raw === undefined ? null : JSON.parse(raw) as unknown },
    write: async (key, value) => { data.set(key, JSON.stringify(value)) },
  }
}

const fallback = memoryCountStore()
let blobs: CountStore | null | undefined
function blobStore(): CountStore {
  if (blobs === undefined) {
    try {
      const store = getStore({ name: "demo-ai-limits", consistency: "strong" })
      blobs = {
        read: key => store.get(key, { type: "json" }) as Promise<unknown>,
        write: async (key, value) => { await store.setJSON(key, value) },
      }
    } catch {
      blobs = null
    }
  }
  return blobs ?? fallback
}

/** Reads and writes that fail (Blobs not configured) use this instance's memory instead, so the demo never breaks for lack of a counter. */
function safe(store: CountStore): CountStore {
  return {
    read: key => inTime(store.read(key)).catch(() => fallback.read(key)),
    write: (key, value) => inTime(store.write(key, value)).catch(() => fallback.write(key, value)),
  }
}

/** A counter read or write that takes longer than this uses the fallback, so a slow store never eats the AI's time budget. */
export const COUNT_STORE_TIMEOUT_MS = 1_500
function inTime<T>(work: Promise<T>): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined
  const late = new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new Error("count store timed out")), COUNT_STORE_TIMEOUT_MS) })
  return Promise.race([work, late]).finally(() => clearTimeout(timer))
}

type Env = (name: string) => string | undefined

/** The visitor id the demo sent, or null when the request is not from the demo. A malformed id is refused, not ignored. */
export function demoVisitor(req: Request): string | null {
  const raw = req.headers.get(DEMO_HEADER)
  if (raw === null) return null
  const id = raw.trim().toLowerCase()
  if (!VISITOR_ID.test(id)) throw new AccessDenied(401, "signin", "Reload the demo page to use AI.")
  return id
}

const dayOf = (now: number) => new Date(now).toISOString().slice(0, 10)
const untilTomorrow = (now: number) => Math.max(1, Math.ceil((Date.parse(`${dayOf(now)}T00:00:00Z`) + 86_400_000 - now) / 1000))
const minutes = (seconds: number) => `${Math.max(1, Math.ceil(seconds / 60))} minute${Math.ceil(seconds / 60) > 1 ? "s" : ""}`
const count = (value: unknown) => typeof value === "number" && Number.isFinite(value) && value >= 0 ? value : 0

interface VisitorRecord { total: number; hits: number[] }
function visitorRecord(value: unknown): VisitorRecord {
  const v = value && typeof value === "object" ? value as Partial<VisitorRecord> : {}
  return { total: count(v.total), hits: Array.isArray(v.hits) ? v.hits.filter((t): t is number => typeof t === "number") : [] }
}

export interface DemoLimitDeps { env?: Env; store?: CountStore; now?: number }

/**
 * Count one demo AI call, or throw DemoLimitReached (a 429) when a limit is reached. Throws AccessDenied (503) when the demo's AI is
 * switched off. Messages are short phrases, shown in the demo as the reason an answer came without AI.
 */
export async function demoLimit(req: Request, visitor: string, deps: DemoLimitDeps = {}): Promise<void> {
  const env = deps.env ?? (name => process.env[name])
  if (env(PUBLIC_DEMO_ENV) === "off") throw new AccessDenied(503, "unavailable", "the demo's AI is switched off right now")
  const now = deps.now ?? Date.now()
  const store = safe(deps.store ?? blobStore())
  const capSetting = Number(env(DEMO_DAILY_CAP_ENV))
  const perDay = Number.isInteger(capSetting) && capSetting >= 0 ? capSetting : DEMO_LIMITS.perDay
  const day = dayOf(now)
  const address = createHash("sha256").update(clientIp(req)).digest("hex").slice(0, 32)
  const keys = { visitor: `visitor/${visitor}`, address: `address/${day}/${address}`, site: `site/${day}` }
  const [visitorValue, addressValue, siteValue] = await Promise.all([store.read(keys.visitor), store.read(keys.address), store.read(keys.site)])
  const record = visitorRecord(visitorValue)
  const recent = record.hits.filter(t => t > now - HOUR && t <= now)
  const lastTen = recent.filter(t => t > now - TEN_MINUTES)

  if (record.total >= DEMO_LIMITS.perVisitor) throw new DemoLimitReached(untilTomorrow(now), `this demo visitor has used all ${DEMO_LIMITS.perVisitor} AI answers`)
  if (lastTen.length >= DEMO_LIMITS.perTenMinutes) {
    const wait = Math.ceil((Math.min(...lastTen) + TEN_MINUTES - now) / 1000)
    throw new DemoLimitReached(wait, `demo limit of ${DEMO_LIMITS.perTenMinutes} AI answers per 10 minutes reached, try again in ${minutes(wait)}`)
  }
  if (recent.length >= DEMO_LIMITS.perHour) {
    const wait = Math.ceil((Math.min(...recent) + HOUR - now) / 1000)
    throw new DemoLimitReached(wait, `demo limit of ${DEMO_LIMITS.perHour} AI answers per hour reached, try again in ${minutes(wait)}`)
  }
  if (count(addressValue) >= DEMO_LIMITS.perAddressPerDay || count(siteValue) >= perDay)
    throw new DemoLimitReached(untilTomorrow(now), "the demo's AI answers for today are used up, try again tomorrow")

  await Promise.all([
    store.write(keys.visitor, { total: record.total + 1, hits: [...recent, now] }),
    store.write(keys.address, count(addressValue) + 1),
    store.write(keys.site, count(siteValue) + 1),
  ])
}
