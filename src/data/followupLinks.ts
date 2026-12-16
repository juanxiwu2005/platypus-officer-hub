import type { DemoState, Node } from "./types"

/*
 * Follow-up tasks follow the task they review (Juanxi, 2026-12-11). The reminder protocol adds a private
 * "Review the handover: <task>" club task when a task stays quiet past its deadline (`retroNode` in engine/followup.ts).
 * It has no event of its own, so deleting the reviewed task or its event used to leave it behind, overdue on the
 * reminder board and in Club tasks. An open follow-up whose task is gone now goes with it; a finished one stays as a record.
 */

/** `retro:<case id>`; a case id is `silence:<task id>:<date>:v<n>` (reminder plan) or `silence:<task id>:<date>:<n>` (older protocol). */
const RETRO_ID = /^retro:silence:(.+):\d{4}-\d{2}-\d{2}:v?\d+$/

/** The task a follow-up reviews, or null when the task is not a follow-up. */
export function followupSourceId(s: Pick<DemoState, "silenceCases">, n: Pick<Node, "id">): string | null {
  if (!n.id.startsWith("retro:")) return null
  const caseId = n.id.slice("retro:".length)
  return s.silenceCases.find(c => c.id === caseId)?.nodeId ?? RETRO_ID.exec(n.id)?.[1] ?? null
}

/**
 * Open follow-ups whose reviewed task is missing from `s.nodes`, or is in `leaving` (tasks about to be removed).
 * A finished follow-up is never listed.
 */
export function orphanFollowupIds(s: Pick<DemoState, "nodes" | "silenceCases">, leaving?: ReadonlySet<string>): Set<string> {
  const present = new Set(s.nodes.map(n => n.id))
  const out = new Set<string>()
  for (const n of s.nodes) {
    if (n.status === "done") continue
    const source = followupSourceId(s, n)
    if (source && (!present.has(source) || leaving?.has(source))) out.add(n.id)
  }
  return out
}

/** Remove open follow-ups left without their task, with their notices and any edge to them. The same object when none. */
export function withoutOrphanFollowups(s: DemoState): DemoState {
  const gone = orphanFollowupIds(s)
  if (!gone.size) return s
  return {
    ...s,
    nodes: s.nodes.filter(n => !gone.has(n.id)).map(n => n.dependsOn.some(d => gone.has(d)) ? { ...n, dependsOn: n.dependsOn.filter(d => !gone.has(d)) } : n),
    notifications: s.notifications.filter(x => !gone.has(x.nodeId)),
  }
}
