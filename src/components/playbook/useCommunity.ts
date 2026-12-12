import { useCallback, useEffect, useMemo, useSyncExternalStore } from "react"
import { mergeCommunity, type CommunityQuestion } from "../../data/community"
import { ASU_PLAYBOOK } from "../../data/asuPlaybook"
import { playbookOf } from "../../data/playbook"
import type { DemoState } from "../../data/types"
import { useServerSession } from "../../server/session"
import type { CommunityOverview, CommunityReviewItem, CommunityStatus, PlaybookCommunityClient } from "../../server/client/playbookCommunity"

/**
 * The server side of the community library (src/server/community/handler.ts), shared by the Playbook page and its Details: the
 * approved entries merged into the preset, the club's own submissions with their review status, and for a community admin the
 * review list. One read per client, kept in memory; the page reads again when it opens and after a review. Without the server, or
 * while its table is not installed, the community is the preset alone and nothing here is shown.
 */

interface Slot { data: CommunityOverview | null; loading: Promise<void> | null; listeners: Set<() => void>; tries: Map<string, number> }
const slots = new WeakMap<PlaybookCommunityClient, Slot>()
const EMPTY: Slot = { data: null, loading: null, listeners: new Set(), tries: new Map() }

function slotOf(client: PlaybookCommunityClient | undefined): Slot {
  if (!client) return EMPTY
  let slot = slots.get(client)
  if (!slot) { slot = { data: null, loading: null, listeners: new Set(), tries: new Map() }; slots.set(client, slot) }
  return slot
}

function load(client: PlaybookCommunityClient): Promise<void> {
  const slot = slotOf(client)
  if (slot.loading) return slot.loading
  slot.loading = client.overview()
    .then(data => { slot.data = data })
    .catch(() => { /* Unavailable or not set up: the preset stays the whole community. */ })
    .finally(() => { slot.loading = null; slot.listeners.forEach(listener => listener()) })
  return slot.loading
}

export interface CommunityLibrary {
  /** The preset plus the approved entries. */
  questions: CommunityQuestion[]
  /** The club's own submissions by answer id. */
  status: ReadonlyMap<string, CommunityStatus>
  admin: boolean
  review: CommunityReviewItem[]
  reload(): Promise<void>
  decide(id: string, decision: "approve" | "decline"): Promise<void>
}

export function useCommunityLibrary(): CommunityLibrary {
  const client = useServerSession()?.playbookCommunity
  const slot = slotOf(client)
  const data = useSyncExternalStore(
    useCallback(listener => { slot.listeners.add(listener); return () => { slot.listeners.delete(listener) } }, [slot]),
    () => slot.data,
  )
  useEffect(() => { if (client && !slot.data) void load(client) }, [client, slot])
  const questions = useMemo(() => data ? mergeCommunity(data.entries) : ASU_PLAYBOOK, [data])
  const status = useMemo(() => new Map((data?.mine ?? []).map(item => [item.answerId, item.status])), [data])
  const reload = useCallback(async () => { if (client) await load(client) }, [client])
  const decide = useCallback(async (id: string, decision: "approve" | "decline") => {
    if (!client) return
    try { await client.review(id, decision) } finally { await load(client) }
  }, [client])
  return { questions, status, admin: data?.admin === true, review: data?.review ?? [], reload, decide }
}

/** How long after an answer is saved the page waits before sending it, so the club's change reaches the server first. */
export const SUBMIT_DELAY_MS = 2_500
const MAX_TRIES = 3

/**
 * Sends the President's answers marked for the community that the server does not have yet. The club's save goes through its
 * own sync, so the page waits a moment, sends each one, and reads the overview again. A send that fails (not saved yet, offline)
 * is tried again on the next read, at most three times per answer in this tab.
 */
export function useCommunitySubmissions(state: DemoState, president: boolean, viewerId: string) {
  const client = useServerSession()?.playbookCommunity
  const slot = slotOf(client)
  const data = useSyncExternalStore(
    useCallback(listener => { slot.listeners.add(listener); return () => { slot.listeners.delete(listener) } }, [slot]),
    () => slot.data,
  )
  const marked = playbookOf(state).answers.filter(a => a.share === "pending" && a.authorId === viewerId).map(a => a.id).join(" ")
  useEffect(() => {
    if (!client || !data || !president || !marked) return
    const sent = new Set(data.mine.map(item => item.answerId))
    const unsent = marked.split(" ").filter(id => !sent.has(id) && (slot.tries.get(id) ?? 0) < MAX_TRIES)
    if (!unsent.length) return
    const timer = setTimeout(() => {
      void (async () => {
        for (const id of unsent) {
          slot.tries.set(id, (slot.tries.get(id) ?? 0) + 1)
          try { await client.submit(id) } catch { /* Tried again after the next read. */ }
        }
        await load(client)
      })()
    }, SUBMIT_DELAY_MS)
    return () => clearTimeout(timer)
  }, [client, data, president, marked, slot])
}
