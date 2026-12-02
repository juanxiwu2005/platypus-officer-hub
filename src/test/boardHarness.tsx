import { fireEvent, screen, waitFor } from "@testing-library/react"
import { useRail } from "../components/rail/RailContext"
import BoardItemDetail from "../reminders/BoardItemDetail"
import { ReminderHistoryPanel } from "../reminders/DigestPanel"

/**
 * The home page's rail Details for tests (traffic-light board, 2026-12-02): a board item or History, without the rest of the
 * rail (Ask needs a server). Close details stands in for the rail's ✕.
 */
export function BoardDetails() {
  const r = useRail()
  const close = <button type="button" onClick={r.closeDetail}>Close details</button>
  if (r.detail?.kind === "reminderItem") return <div data-testid="test-details">{close}<BoardItemDetail key={r.detail.id} id={r.detail.id} /></div>
  if (r.detail?.kind === "reminderHistory") return <div data-testid="test-details">{close}<ReminderHistoryPanel /></div>
  return r.detail ? <p data-testid="other-detail">{r.detail.kind}:{"id" in r.detail ? r.detail.id : ""}</p> : null
}

const tileOf = (recipientId: string) => [...document.querySelectorAll<HTMLElement>(`[data-testid="rq-tile"][data-recipient="${recipientId}"]`)]
  .sort((a, b) => Number(b.dataset.item!.startsWith("mail:")) - Number(a.dataset.item!.startsWith("mail:")))[0]
/** Opens every collapsed light, so its tiles can be pressed. */
export function expandBands() {
  for (const b of document.querySelectorAll<HTMLButtonElement>('[data-testid^="band-toggle-"][aria-expanded="false"]')) if (!b.disabled) fireEvent.click(b)
}
/** Presses a person's email tile and waits for that email's Details (the person's row, always open). */
export async function openEmail(recipientId: string) {
  if (!tileOf(recipientId)) expandBands()
  const tile = tileOf(recipientId)
  if (!tile) throw new Error(`No email tile for ${recipientId}`)
  fireEvent.click(tile)
  return waitFor(() => {
    const row = document.querySelector<HTMLElement>(`[data-testid="board-detail"] [data-testid="rq-person"][data-recipient="${recipientId}"]`)
    if (!row) throw new Error("Email not open yet")
    return row
  })
}
/** Presses a task's tile (red or amber) and returns its Details. */
export async function openTask(nodeId: string) {
  let tile = document.querySelector<HTMLElement>(`[data-testid="rq-tile"][data-node="${nodeId}"]`)
  if (!tile) { expandBands(); tile = document.querySelector<HTMLElement>(`[data-testid="rq-tile"][data-node="${nodeId}"]`) }
  if (!tile) throw new Error(`No tile for ${nodeId}`)
  fireEvent.click(tile)
  return waitFor(() => {
    const detail = document.querySelector<HTMLElement>(`[data-testid="board-detail"][data-item$=":${nodeId}"]`)
    if (!detail) throw new Error("Details not open yet")
    return detail
  })
}
export const closeDetails = () => fireEvent.click(screen.getByRole("button", { name: "Close details" }))
