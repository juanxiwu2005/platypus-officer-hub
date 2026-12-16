import { lazy, Suspense, useState } from "react"
import { useStore } from "../../data/store"
import { UNDO_UNAVAILABLE, undoStillSafe } from "../../data/changeReview"
import { commandContext, opLabel, type CommandOp } from "../../lib/commands"
import { useRail } from "./RailContext"

/** The review list (option B) loads on demand, so the startup bundle does not carry it. */
const ChangeReview = lazy(() => import("./ChangeReview"))

/** A change set inside the Ask panel: a list of ticked changes applied together with one button (plan §8, option B). */
export function ChangeCard({ id }: { id: string }) {
  const { state } = useStore()
  const rail = useRail()
  const change = state.changeSets.find(c => c.id === id)
  if (!change) return <p className="small muted">This draft is no longer available.</p>
  return <Suspense fallback={<p className="small muted">Loading changes…</p>}><ChangeReview change={change} onNudge={nodeId => rail.show({ kind: "nudge", id: nodeId })} /></Suspense>
}

/** Small edits the assistant already made, with one Undo for the whole set. */
export function AppliedCard({ id }: { id: string }) {
  const { state, confirmDispatch, getState } = useStore()
  // Undo is refused once the tasks it would put back changed since (F-16); the card then says so instead of offering it again.
  const [problem, setProblem] = useState("")
  const [busy, setBusy] = useState(false)
  const change = state.changeSets.find(c => c.id === id)
  if (!change) return <p className="small muted">This change is no longer available.</p>
  const ctx = commandContext(state)
  const done = change.reviews?.some(r => r === "applied")
  const undo = () => {
    if (busy) return
    if (!undoStillSafe(state, change)) { setProblem(UNDO_UNAVAILABLE); return }
    setBusy(true)
    void confirmDispatch({ type: "undoAuto", id }).then(ok => {
      setBusy(false)
      const latest = getState().changeSets.find(c => c.id === id)
      if (!ok) setProblem(latest && !undoStillSafe(getState(), latest) ? UNDO_UNAVAILABLE : "Undo was not saved. Try again.")
    })
  }
  const unavailable = problem === UNDO_UNAVAILABLE
  return <section className="change-set applied" aria-label="Changes made" data-testid="applied-set">
    <header><b>{change.undone ? "Undone" : done ? "Done" : "Not changed"}</b>{done && !change.undone && !unavailable && <button type="button" className="btn small" disabled={busy} onClick={undo} data-testid="undo-auto">Undo</button>}</header>
    {problem && !change.undone && <p className="small muted" role="status" data-testid="undo-problem">{problem}</p>}
    <ul className="applied-list">{change.ops.map((op, i) => <li key={i} className={change.reviews?.[i] === "applied" ? "" : "muted"}>
      <span aria-hidden="true">{change.reviews?.[i] === "applied" ? (change.undone ? "↺" : "✓") : "–"}</span> {opLabel(op as CommandOp, ctx)}{change.notes?.[i] && <span className="small muted"> · {change.notes[i]}</span>}
    </li>)}</ul>
  </section>
}
