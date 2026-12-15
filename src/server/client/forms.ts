import { serverCopy as c } from "./copy"

/** Pure helpers for the server-mode account screens: email and password checks, invite links, the seat chosen before sign-in. */

export const MIN_PASSWORD = 8
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export const validEmail = (email: string): boolean => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())

/** Inline problems for a new password and its confirmation; an empty object when both are fine. */
export function passwordProblems(password: string, confirm?: string): { password?: string; confirm?: string } {
  const out: { password?: string; confirm?: string } = {}
  if (password.length < MIN_PASSWORD) out.password = c.problems.short
  if (confirm !== undefined && confirm !== password) out.confirm = c.problems.mismatch
  return out
}

export interface Invite { invite: string; person: string | null }

/** The invite in the address (#/join?invite=…&person=…), if the page was opened from one. */
export function inviteInAddress(hash: string): Invite | null {
  const m = /^#\/join\?(.*)$/.exec(hash)
  if (!m) return null
  const params = new URLSearchParams(m[1])
  const invite = params.get("invite")
  return invite ? { invite, person: params.get("person") } : null
}

/**
 * What a person pasted on "Join an existing club": a whole invite link (the Settings link `…#/join?invite=…`, an officer link
 * with `&person=…`, or the member welcome address `…#/welcome/member/invitation?invite=…`), or the bare invite code.
 */
export function parseInvite(text: string): Invite | null {
  const value = text.trim()
  if (UUID.test(value)) return { invite: value, person: null }
  const param = (name: string) => {
    const raw = new RegExp(`[?&]${name}=([^&#\\s]+)`).exec(value)?.[1]
    try { return raw ? decodeURIComponent(raw).trim() : "" } catch { return "" }
  }
  const invite = param("invite")
  if (!UUID.test(invite)) return null
  const person = param("person")
  return { invite, person: person && person.length <= 100 ? person : null }
}

/** The join address for an invite. */
export const joinHash = (i: Invite): string => `#/join?invite=${encodeURIComponent(i.invite)}${i.person ? `&person=${encodeURIComponent(i.person)}` : ""}`

/**
 * The seat a person chose before they had an account. Kept in localStorage beside RETURN_KEY so it survives the email
 * confirmation round trip; the join completes after the next sign-in, then the key is removed. A record carries the time it was
 * saved and is dropped after PENDING_JOIN_MS, so a seat picked on a shared computer does not wait there for the next account.
 */
export const PENDING_JOIN_KEY = "platypus.server.pendingJoin"
export const PENDING_JOIN_MS = 24 * 60 * 60 * 1_000

type Store = Pick<Storage, "getItem" | "setItem" | "removeItem">
const local = (): Store | null => { try { return window.localStorage } catch { return null } }

export function savePendingJoin(join: { invite: string; person: string }, store: Store | null = local(), now = Date.now()) {
  try { store?.setItem(PENDING_JOIN_KEY, JSON.stringify({ invite: join.invite, person: join.person, savedAt: now })) } catch { /* storage unavailable: the person picks again */ }
}

/** The saved seat, or null. A record without a save time (saved before 2026-12-15) or older than a day is removed. */
export function readPendingJoin(store: Store | null = local(), now = Date.now()): { invite: string; person: string } | null {
  try {
    const raw = store?.getItem(PENDING_JOIN_KEY)
    if (!raw) return null
    const v = JSON.parse(raw) as { invite?: unknown; person?: unknown; savedAt?: unknown } | null
    if (typeof v?.savedAt !== "number" || !Number.isFinite(v.savedAt) || now - v.savedAt > PENDING_JOIN_MS || v.savedAt > now + 60_000) {
      if (v) clearPendingJoin(store)
      return null
    }
    return typeof v.invite === "string" && UUID.test(v.invite) && typeof v.person === "string" && v.person && v.person.length <= 100 ? { invite: v.invite, person: v.person } : null
  } catch { return null }
}

export function clearPendingJoin(store: Store | null = local()) {
  try { store?.removeItem(PENDING_JOIN_KEY) } catch { /* storage unavailable */ }
}
