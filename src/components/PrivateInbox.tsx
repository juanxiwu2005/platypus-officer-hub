import { Link } from "react-router-dom"
import { useStore } from "../data/store"
import { cheersOf } from "../data/cheers"
import type { DemoState, Notice } from "../data/types"

/** Cheers (R1): a cheer notice shows only while its cheer exists and is not withdrawn; otherwise it would open nothing. */
const shown = (s: DemoState) => {
  const live = new Set(cheersOf(s).cheers.filter(c => !c.withdrawnOn).map(c => c.id))
  return (n: Notice) => n.kind !== "cheer" || (!!n.cheerId && live.has(n.cheerId))
}

/**
 * Where a notice opens. A cheer opens its card; the five-step handover's naming notice (no task) has the id
 * `handoff-named:<season>:<roleId>:<recipientId>` (addNotices appends the recipient) and opens that role's page; anything else
 * opens its task.
 */
export function noticeTo(n: Notice): string {
  if (n.kind === "cheer" && n.cheerId) return `/?cheer=${encodeURIComponent(n.cheerId)}`
  if (!n.id.startsWith("handoff-named:")) return `/tasks?node=${encodeURIComponent(n.nodeId)}`
  const tail = `:${n.recipientId}`
  if (!n.recipientId || !n.id.endsWith(tail)) return "/handoff"
  let rest = n.id.slice(0, -tail.length)
  // Saves from before the fix carry the recipient twice (the key already ended with it and addNotices appended it again).
  if (rest.endsWith(tail)) rest = rest.slice(0, -tail.length)
  const roleId = rest.slice(rest.lastIndexOf(":") + 1)
  return roleId && rest.length > "handoff-named:".length ? `/handoff/${encodeURIComponent(roleId)}` : "/handoff"
}

/** Private updates for the current viewer (shown from the bell in the top bar). */
export function PrivateInbox({ onPick }: { onPick?: () => void }) {
  const { state, dispatch } = useStore()
  const notices = state.notifications.filter(n => n.recipientId === state.viewerId).filter(shown(state)).slice().reverse()
  return <section aria-label="Private inbox" data-testid="private-inbox" className="inbox">
    <header><b>Private updates</b><span className="small muted">{notices.filter(n => !n.read).length} unread</span></header>
    {notices.length ? <ul className="inbox-list">{notices.slice(0, 12).map(n => <li key={n.id} className={n.read ? "read" : ""}>
      {/* Cheers (R1): a cheer notice opens its card (F5), which only the people in the cheer can open. Its text names the
          sender (and, for someone the sender let know, R1.1, the recipients and the note), so the research log records the
          link by a fixed name. */}
      <Link to={noticeTo(n)} data-testid={n.kind === "cheer" ? "inbox-cheer" : undefined} data-log-name={n.kind === "cheer" ? "inbox-cheer" : undefined} onClick={() => { if (!n.read) dispatch({ type: "markNoticeRead", id: n.id }); onPick?.() }}>{n.text}</Link>
      {!n.read && <button type="button" className="btn small btn-quiet" onClick={() => dispatch({ type: "markNoticeRead", id: n.id })}>Mark read</button>}
    </li>)}</ul> : <p className="small muted">Nothing new.</p>}
  </section>
}
