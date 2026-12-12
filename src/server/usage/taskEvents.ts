import type { DemoState, Node } from "../../data/types"
import type { PropValue, ServerEventName, UsageEventRow } from "./contract"

/**
 * The server's own usage rows for one accepted /api/club/actions request (docs/usage-tracking/PLAN.md): what changed on the club's
 * tasks between the stored club before the request and the saved club after it, plus one "action" row per accepted action type.
 * Rows carry ids, statuses and dates only; never a title, a note or any other text a club wrote.
 *
 * Every entry of DemoState.nodes is a task (an event workflow step or a standalone club task, src/data/types.ts), so all are compared.
 */

export interface TaskEventContext { userId: string; clubId: string; personId: string; now: number; actionTypes: string[] }

export const MAX_TASK_ROWS = 100
export const MAX_ACTION_ROWS = 20
const DATE = /^\d{4}-\d{2}-\d{2}$/
const ACTION_TYPE = /^[A-Za-z][\w-]{0,59}$/

const date = (value: string | null | undefined) => typeof value === "string" && DATE.test(value) ? value : null
/** The club deadline the task shows: the engine's club deadline, which already includes a person's override. */
const deadlineOf = (node: Node) => date(node.clubDeadline) ?? date(node.clubDeadlineOverride)

export function taskUsageEvents(before: DemoState, after: DemoState, ctx: TaskEventContext): UsageEventRow[] {
  const occurred_at = new Date(ctx.now).toISOString()
  const base = (event: ServerEventName): UsageEventRow => ({
    occurred_at, user_id: ctx.userId, club_id: ctx.clubId, person_id: ctx.personId, session_id: null, event, route: null,
    task_id: null, template_id: null, step_key: null, from_status: null, to_status: null, props: {}, device: null, app_version: null,
  })
  const rows: UsageEventRow[] = []

  const types = [...new Set(ctx.actionTypes.filter(type => typeof type === "string" && ACTION_TYPE.test(type)))].slice(0, MAX_ACTION_ROWS)
  for (const type of types) rows.push({ ...base("action"), props: { type } })

  const task = (event: ServerEventName, node: Node, extra: Partial<UsageEventRow> = {}, props: Record<string, PropValue> = {}): UsageEventRow => ({
    ...base(event), task_id: node.id, template_id: node.workflowSource?.templateId ?? null,
    step_key: node.stepKey ?? node.workflowSource?.templateStepId ?? null, props, ...extra,
  })
  const previous = new Map((before.nodes ?? []).map(node => [node.id, node]))
  for (const node of after.nodes ?? []) {
    if (rows.length >= MAX_TASK_ROWS) break
    const old = previous.get(node.id)
    if (!old) {
      rows.push(task("task_created", node, { to_status: node.status }))
      if (node.ownerId) rows.push(task("task_assigned", node, { to_status: node.status }))
      continue
    }
    if (old === node) continue
    const ownerChanged = node.ownerId !== old.ownerId && !!node.ownerId
    if (ownerChanged) rows.push(task(node.ownerId === ctx.personId ? "task_claimed" : "task_assigned", node, { to_status: node.status }))
    if (node.status !== old.status) {
      const change = { from_status: old.status, to_status: node.status }
      rows.push(task("task_status", node, change))
      // Accepting a task sent to you ("I've got it") is a claim too.
      if (!ownerChanged && old.status === "unclaimed" && node.ownerId === ctx.personId) rows.push(task("task_claimed", node, change))
      if (node.status === "done") {
        const deadline = deadlineOf(node)
        const doneOn = date(node.completedOn) ?? date(after.today)
        rows.push(task("task_done", node, change, { ...(deadline ? { deadline } : {}), ...(doneOn ? { doneOn } : {}) }))
      }
      if (old.status === "done") rows.push(task("task_reopened", node, change))
    }
    if (node.clubDeadlineOverride !== old.clubDeadlineOverride || node.clubDeadline !== old.clubDeadline) {
      rows.push(task("task_target_changed", node, {}, { source: node.clubDeadlineOverride !== old.clubDeadlineOverride ? "override" : "schedule" }))
    }
  }
  return rows.slice(0, MAX_TASK_ROWS)
}
