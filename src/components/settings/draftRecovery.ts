import { createContext } from "react"

export const SETTINGS_DRAFTS_KEY = "platypus.server.settings-drafts"
const MAX_DRAFT_BYTES = 256_000

export type DraftIdentity = { accountId: string; clubId: string; personId: string }
interface StoredDraft<T = unknown> { revision: string; base: T; value: T; sent?: T }
interface Envelope { version: 1; identity: DraftIdentity; forms: Record<string, StoredDraft> }

function load(): Envelope | null {
  try {
    const encoded = window.sessionStorage.getItem(SETTINGS_DRAFTS_KEY)
    if (!encoded || encoded.length > MAX_DRAFT_BYTES) return null
    const value = JSON.parse(encoded) as Envelope
    return value?.version === 1 && value.identity && value.forms && typeof value.forms === "object" ? value : null
  } catch { return null }
}

function store(value: Envelope | null): boolean {
  try {
    if (!value) { window.sessionStorage.removeItem(SETTINGS_DRAFTS_KEY); return true }
    const json = JSON.stringify(value)
    if (json.length > MAX_DRAFT_BYTES) return false
    window.sessionStorage.setItem(SETTINGS_DRAFTS_KEY, json)
    return true
  } catch { return false }
}

const sameIdentity = (a: DraftIdentity, b: DraftIdentity) => a.accountId === b.accountId && a.clubId === b.clubId && a.personId === b.personId

/** There is one Settings recovery envelope per browser tab, so a different account cannot inherit a prior form. */
export function clearSettingsDrafts() {
  store(null)
}

export function discardForeignSettingsDrafts(identity: DraftIdentity) {
  const stored = load()
  if (stored && !sameIdentity(stored.identity, identity)) clearSettingsDrafts()
}

export function tabSettingsDrafts(identity: DraftIdentity, current: () => boolean) {
  const valueForAccount = () => {
    if (!current()) return null
    const stored = load()
    return stored && sameIdentity(stored.identity, identity) ? stored : null
  }
  return {
    current,
    read<T>(form: string): StoredDraft<T> | null {
      const entry = valueForAccount()?.forms[form]
      return entry && typeof entry.revision === "string" && "base" in entry && "value" in entry ? entry as StoredDraft<T> : null
    },
    stage(form: string, base: unknown, value: unknown, expected?: string, sent?: unknown): string | null {
      if (!current()) return null
      const existing = valueForAccount()?.forms ?? {}
      if (expected !== undefined && existing[form]?.revision !== expected) return null
      try {
        const revision = crypto.randomUUID()
        return store({ version: 1, identity, forms: { ...existing, [form]: { revision, base, value, ...(sent === undefined ? {} : { sent }) } } }) ? revision : null
      } catch { return null }
    },
    clear(form: string, revision: string) {
      const stored = valueForAccount()
      if (stored?.forms[form]?.revision !== revision) return
      delete stored.forms[form]
      store(Object.keys(stored.forms).length ? stored : null)
    },
  }
}

export const SettingsDraftRecovery = createContext<ReturnType<typeof tabSettingsDrafts> | null>(null)
