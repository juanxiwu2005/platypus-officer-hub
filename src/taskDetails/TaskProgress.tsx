import { useRef, useState } from "react"
import type { Node, NodeStatus } from "../data/types"
import { STATUS_DEFAULTS, STATUS_ORDER } from "../components/ui/statusDefaults"
import { useStore, type Action } from "../data/store"
import { isOfficer, isPresident, officers } from "../data/permissions"
import { validateReply, type ReplyInput, type TaskReply } from "../data/taskWorkflow"
import type { TaskAuthorization } from "./contracts"
import { isBudgetControlledNode } from "../engine/eventBudget"
import { taskWorkActor } from "./authorization"
import { saveFailedText } from "./data"
import { TaskTargetForm } from "./TaskTargetForm"
import { doneSlotKey, useDoneSlotRef } from "./completion"

/** The six fixed status names (S3, 2026-11-23); the same words as every StatusPill. */
export const TASK_STATUS = Object.fromEntries(STATUS_ORDER.map(s => [s, STATUS_DEFAULTS[s].label])) as Record<NodeStatus, string>
export function TaskProgress({ node, actorId, authorization, initialReply, readOnly = false }: { node: Node; actorId: string; authorization?: TaskAuthorization; initialReply?: string | null; readOnly?: boolean }) {
  const { state, tryDispatch, saveProblem, getState } = useStore()
  const [form, setForm] = useState(initialReply === "waiting" || initialReply === "extension" ? initialReply : "")
  const [person, setPerson] = useState(node.waitingOnPersonId ?? "other")
  const [input, setInput] = useState<ReplyInput>({ waitingOn: node.waitingOn ?? "",  })
  const [error, setError] = useState("")
  const [notice, setNotice] = useState("")
  const root = useRef<HTMLDivElement>(null)
  const label = (status: NodeStatus) => TASK_STATUS[status]
  const doneSlot = useDoneSlotRef(doneSlotKey(node.id, actorId, authorization))
  // Juanxi 2026-12-12: every officer can update any task in the club, not only its owner.
  const editable = !readOnly && taskWorkActor(state, node.id, authorization) === actorId && state.people.some(p => p.id === actorId && isOfficer(p)) && !(node.status === "done" && isBudgetControlledNode(node))
  function update(reply: Exclude<TaskReply, "extension"> | "claim", value: ReplyInput = {}) {
    setError(""); setNotice("")
    const before = getState(), current = before.nodes.find(n => n.id === node.id)
    if (!current) return
    const problem = reply === "claim" ? null : validateReply(before, current, actorId, reply, value)
    if (problem) { setError(problem); return }
    let action: Action
    if (authorization?.kind === "access") {
      action = { type: "taskAccessAction", token: authorization.token, update: { kind: reply === "help" ? "stuck" : reply, ...value } }
    } else if (authorization?.kind === "legacy") action = { type: "officerAction", token: authorization.token, reply, input: value }
    else action = reply === "claim" ? { type: "claimTask", nodeId: node.id } : { type: "replyTask", nodeId: node.id, reply, input: value }
    const accepted = tryDispatch(action)
    const after = getState(), saved = after.nodes.find(n => n.id === node.id)
    const expected = reply === "claim" || reply === "todo" ? "accepted" : reply === "waiting" ? "waiting" : reply === "help" ? "blocked" : reply === "done" ? "done" : "in_progress"
    if (!accepted || saved?.status !== expected || (reply === "waiting" && (saved.waitingOn !== value.waitingOn?.trim() || (saved.waitingOnPersonId ?? null) !== (value.waitingOnPersonId ?? null)))) { setError(saveFailedText(saveProblem(), "Update not saved. Try again.")); return }
    setForm(""); setNotice(current.status === "done" ? "Task reopened." : "Saved.")
  }
  function openForm(value: string) {
    if (value === "waiting" || value === "waiting-edit") {
      const current = getState().nodes.find(n => n.id === node.id) ?? node
      setPerson(current.waitingOnPersonId ?? "other")
      setInput(v => ({ ...v, waitingOn: current.waitingOn ?? "" }))
    }
    setForm(value === "waiting-edit" ? "waiting" : value); setError(""); setNotice("")
  }
  // Juanxi (2026-12-02): Task Details has no status menu. An open task is simply in progress until "Submit & mark done";
  // the one state a person sets is "Waiting on someone", which tells the teammate they choose (Stuck folds into it: pick the
  // president). Stored statuses are unchanged, so an older Stuck task still shows here as "Needs help".
  const waitingNow = node.status === "waiting" || node.status === "blocked"
  const waitedOn = state.people.find(p => p.id === node.waitingOnPersonId)
  const waitTitle = node.status === "blocked" ? "Needs help" : waitedOn ? `Waiting on ${waitedOn.name}` : "Waiting on someone outside the club"
  return <div className="task-progress" data-testid="single-task-status" ref={root} tabIndex={-1}>
    {/* Juanxi 2026-12-12: an assigned task is accepted, so only a task with no owner offers "I've got it". Reassigning is Edit › Owner. */}
    {node.status === "unclaimed" && !node.ownerId ? (editable && <button type="button" className="btn small" onClick={() => update("claim")}>I've got it</button>)
      : node.status === "done" ? <div className="task-status-row"><span className="task-status-label good-text">{label("done")}</span>{editable && <button type="button" className="btn small" data-testid="task-reopen" onClick={() => update("todo")}>Reopen</button>}<span className="task-done-slot" ref={doneSlot} /></div>
      : <>
        {waitingNow && form !== "waiting" && <div className={`task-waiting-box${node.status === "blocked" ? " is-help" : ""}`} data-testid="task-waiting">
          <strong>{waitTitle}</strong>{node.waitingOn && <span className="task-waiting-what">{node.waitingOn}</span>}
          {editable && <span className="task-inline-actions"><button type="button" className="link" aria-label="Edit waiting" onClick={() => openForm("waiting")}>Edit</button><button type="button" className="link" onClick={() => update("working")}>No longer waiting</button></span>}
        </div>}
        {editable && <div className="task-status-row">
          {!waitingNow && form !== "waiting" && <button type="button" className="btn small" data-testid="task-wait" onClick={() => openForm("waiting")}>Waiting on someone…</button>}
          <button type="button" className="btn small" data-testid="task-change-date" aria-expanded={form === "extension"} onClick={() => openForm(form === "extension" ? "" : "extension")}>Change date</button>
          <span className="task-done-slot" ref={doneSlot} />
        </div>}
      </>}
    {editable && form === "waiting" && <form className="task-progress-form" onSubmit={e => { e.preventDefault(); const recipient = officers(getState()).find(p => p.id === person && p.id !== actorId && p.id !== node.ownerId); if (!input.waitingOn?.trim() || (person !== "other" && !recipient)) { setError("Choose a current teammate or another dependency and describe the help needed."); return }; update("waiting", { waitingOn: input.waitingOn, waitingOnPersonId: recipient?.id ?? null }) }}>
      <label>Waiting on<select value={person} onChange={e => setPerson(e.target.value)}>{officers(state).filter(p => p.id !== actorId && p.id !== node.ownerId).map(p => <option key={p.id} value={p.id}>{isPresident(state, p.id) ? `${p.name} (I need help)` : p.name}</option>)}<option value="other">Someone outside the club</option></select></label><label>What help or input is needed?<textarea aria-label="What help or input is needed?" value={input.waitingOn} maxLength={180} required onChange={e => setInput({ ...input, waitingOn: e.target.value })} /></label><div className="task-inline-actions"><button type="submit" className="btn small btn-primary">Save waiting</button><button type="button" className="btn btn-quiet small" onClick={() => setForm("")}>Cancel</button></div>
    </form>}
    {editable && node.status !== "done" && form === "extension" && <TaskTargetForm node={node} actorId={actorId} authorization={authorization} onCancel={() => setForm("")} onSaved={text => { setForm(""); setNotice(text) }} />}
    {notice && <p role="status" className="small good-text">{notice}</p>}{error && <p role="alert" className="small late-text">{error}</p>}
  </div>
}
