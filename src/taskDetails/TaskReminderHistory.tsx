import { useMemo } from "react"
import type { DemoState, Node } from "../data/types"
import type { ReminderReason } from "../reminders/contracts"
import { reminderCentre } from "../reminders/centre"
import { fmtShort } from "../lib/dates"

const REASON: Record<ReminderReason, string> = {
  created: "Task assigned", before_due: "Before the due date", start: "Start date", due: "Due day", overdue: "Past the due date",
  waiting_on: "Waiting on input", no_reply: "No reply yet", waiting_followup: "Follow-up on waiting",
}

/**
 * Juanxi 2026-12-12: each task's Details shows when its reminder emails went out, and the next one the plan has for it.
 * Read only, from the reminder plan (src/reminders/centre.ts); the reminders themselves stay automatic.
 */
export function TaskReminderHistory({ state, node }: { state: DemoState; node: Node }) {
  const centre = useMemo(() => reminderCentre(state), [state])
  if (centre.runtimeState !== "active") return null
  const sent = centre.sent.filter(row => row.nodeId === node.id && row.sentOn)
  const next = node.status === "done" ? undefined : [...centre.needsOk, ...centre.thisWeek].filter(row => row.nodeId === node.id && row.scheduledOn)
    .sort((a, b) => a.scheduledOn!.localeCompare(b.scheduledOn!))[0]
  const last = sent[0]?.sentOn
  return <details className="task-reminders small" data-testid="task-reminder-history">
    <summary>Reminders ({sent.length}){last ? <span className="muted"> · last sent {fmtShort(last)}</span> : <span className="muted"> · none sent yet</span>}</summary>
    {sent.length ? <ol>{sent.map(row => <li key={row.id}><time dateTime={row.sentOn}>{fmtShort(row.sentOn!)}</time> {row.reason ? REASON[row.reason] : "Reminder"} · emailed {row.recipientName ?? "an earlier owner"}</li>)}</ol>
      : <p className="muted">No reminder emails have gone out for this task.</p>}
    {next && <p className="muted" data-testid="task-reminder-next">Next reminder {fmtShort(next.scheduledOn!)}{next.reason ? ` · ${REASON[next.reason]}` : ""}</p>}
  </details>
}
