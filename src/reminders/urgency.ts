import { inactiveEventIds, onInactiveEvent } from "../data/eventLifecycle"
import { orphanFollowupIds } from "../data/followupLinks"
import type { DemoState } from "../data/types"
import { daysBetween, fmtShort } from "../lib/dates"

/**
 * When the board's light turns red (Juanxi, 2026-12-12: the board stays quiet day to day and turns red only for something truly
 * urgent; he picked "overdue 3 days"). Shared by the board and the server's urgent email to the president, so both use the
 * same rule. Pure: reads saved facts only.
 *
 * A task is urgent when it is not done, belongs to no cancelled or finished event, and
 * - it is URGENT_OVERDUE_DAYS or more days past its due date, or
 * - its event is within URGENT_EVENT_DAYS days and the task has no owner, or
 * - its event is within URGENT_EVENT_DAYS days and the forecast (when given) says it is likely to be late (red).
 * Both the board and the worker pass a forecast computed from their current workspace view.
 */
export const URGENT_OVERDUE_DAYS = 3
export const URGENT_EVENT_DAYS = 7

export type UrgentReason = "overdue" | "unowned_soon" | "forecast_red_soon"
export interface UrgentItem { nodeId: string; eventId: string | null; title: string; reason: UrgentReason; daysLate: number; dueOn: string | null }
type ForecastColors = { nodes: Record<string, { color: string } | undefined> }

export function urgentItems(state: DemoState, forecast?: ForecastColors): UrgentItem[] {
  const today = state.today
  const taken = orphanFollowupIds(state), inactive = inactiveEventIds(state)
  const eventDate = new Map(state.events.map(e => [e.id, e.date]))
  const items: UrgentItem[] = []
  for (const n of state.nodes) {
    if (n.status === "done" || taken.has(n.id) || onInactiveEvent(state, n, inactive)) continue
    const dueOn = n.clubDeadline ?? null
    const daysLate = dueOn ? daysBetween(dueOn, today) : 0
    const on = n.eventId ? eventDate.get(n.eventId) : undefined
    const soon = !!on && on >= today && daysBetween(today, on) <= URGENT_EVENT_DAYS
    const reason: UrgentReason | null = daysLate >= URGENT_OVERDUE_DAYS ? "overdue"
      : soon && !n.ownerId ? "unowned_soon"
      : soon && forecast?.nodes[n.id]?.color === "red" ? "forecast_red_soon"
      : null
    if (reason) items.push({ nodeId: n.id, eventId: n.eventId ?? null, title: n.title, reason, daysLate: Math.max(0, daysLate), dueOn })
  }
  // Most overdue first, then the ones with no owner, then the forecast ones; each by title.
  const rank: Record<UrgentReason, number> = { overdue: 0, unowned_soon: 1, forecast_red_soon: 2 }
  return items.sort((a, b) => rank[a.reason] - rank[b.reason] || b.daysLate - a.daysLate || a.title.localeCompare(b.title))
}

/** One line per urgent task, in plain English, for the board and the president's email. */
export function urgentLine(item: UrgentItem): string {
  if (item.reason === "overdue") return `${item.daysLate} days overdue${item.dueOn ? ` (due ${fmtShort(item.dueOn)})` : ""}`
  if (item.reason === "unowned_soon") return "No owner, and the event is within a week"
  return "Likely to be late, and the event is within a week"
}

/**
 * The president's urgent email (at most one a day; the server adds the test prefix and the footer). Grouped by event, with
 * club tasks last. Plain text, no links: the president opens Platypus to act.
 */
export function urgentDigestText(state: DemoState, items: UrgentItem[]): { subject: string; body: string } {
  const clean = (value: string, fallback: string) => value.replace(/(?:[a-z][a-z\d+.-]*:\/\/|www\.)\S+/gi, "")
    .replace(/[\u0000-\u001f\u007f]/g, " ").trim().split(/\s+/).slice(0, 12).join(" ").slice(0, 100) || fallback
  const names = new Map(state.events.map(e => [e.id, clean(e.name, "Event")]))
  const groups = new Map<string, UrgentItem[]>()
  for (const item of items) {
    const key = item.eventId && names.has(item.eventId) ? names.get(item.eventId)! : "Club tasks"
    groups.set(key, [...(groups.get(key) ?? []), item])
  }
  const order = [...groups.keys()].sort((a, b) => Number(a === "Club tasks") - Number(b === "Club tasks") || a.localeCompare(b))
  const count = items.length
  const subject = `${count} urgent task${count === 1 ? "" : "s"} in ${clean(state.org.name, "your club")}`
  const lines = [`${count === 1 ? "One task needs" : `${count} tasks need`} your attention today.`, ""]
  for (const name of order) {
    lines.push(name)
    for (const item of groups.get(name)!) lines.push(`- ${clean(item.title, "Task")}: ${urgentLine(item)}`)
    lines.push("")
  }
  lines.push("Open Platypus to follow up with the owners.")
  return { subject, body: lines.join("\n") }
}
