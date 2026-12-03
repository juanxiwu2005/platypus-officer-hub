import { useEffect, useRef, useState } from "react"
import type { Node, NodeStatus } from "../data/types"
import { STATUS_DEFAULTS, STATUS_ORDER } from "../components/ui/statusDefaults"
import { useStore, type Action } from "../data/store"
import { canLead, isOfficer, isPresident, officers } from "../data/permissions"
import { teamLeadOf, teamMembers } from "../data/teamLeads"
import { validateReply, type ReplyInput, type TaskReply } from "../data/taskWorkflow"
import type { TaskAuthorization } from "./contracts"
import { isBudgetControlledNode } from "../engine/eventBudget"
import { taskWorkActor } from "./authorization"
import { saveFailedText, taskDefinitionKey } from "./data"
import { TaskTargetForm } from "./TaskTargetForm"
import { doneSlotKey, useDoneSlotRef } from "./completion"

/** The six fixed status names (S3, 2026-11-23); the same words as every StatusPill. */
export const TASK_STATUS = Object.fromEntries(STATUS_ORDER.map(s => [s, STATUS_DEFAULTS[s].label])) as Record<NodeStatus, string>
/** An assignment bumps ownerVersion, which remounts this component (TaskDetail's key); its confirmation and focus carry over here. */
const assignedNotices = new Map<string, string>()
export function TaskProgress({ node, actorId, authorization, initialReply, readOnly = false }: { node: Node; actorId: string; authorization?: TaskAuthorization; initialReply?: string | null; readOnly?: boolean }) {
  const { state, tryDispatch, saveProblem, getState } = useStore()
  const [form, setForm] = useState(initialReply === "waiting" || initialReply === "extension" ? initialReply : "")
  const [person, setPerson] = useState(node.waitingOnPersonId ?? "other")
  const [input, setInput] = useState<ReplyInput>({ waitingOn: node.waitingOn ?? "",  })
  const [error, setError] = useState("")
  const [carried] = useState(() => { const text = assignedNotices.get(node.id) ?? ""; assignedNotices.delete(node.id); return text })
  const [notice, setNotice] = useState(carried)
  const root = useRef<HTMLDivElement>(null)
  useEffect(() => { if (carried) root.current?.focus() }, [carried])
  const label = (status: NodeStatus) => TASK_STATUS[status]
  const doneSlot = useDoneSlotRef(doneSlotKey(node.id, actorId, authorization))
  const editable =!readOnly && taskWorkActor(state, node.id, authorization) === actorId && state.people.some(p => p.id === actorId && isOfficer(p)) && (!node.ownerId || node.ownerId === actorId || isPresident(state, actorId)) && !(node.status === "done" && isBudgetControlledNode(node))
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
  // Juanxi (2026-11-27): the president (or vice president) assigns a Stuck or Not claimed task right here:
  // "I've got it" takes it, or pick a teammate. Same store path as Edit task's Owner (updateNode), so it is ready in their To do.
  const leadAssigns = !readOnly && !authorization && actorId === state.viewerId && canLead(state) && (node.status === "unclaimed" || node.status === "blocked" || (node.status === "waiting" && node.waitingOnPersonId === actorId))
  // Option A (Juanxi 2026-11-28): the event's team lead hands any open task of their team to a teammate.
  const teamAssigns = !leadAssigns && !readOnly && !authorization && actorId === state.viewerId && node.status !== "done" && teamLeadOf(state, node) === actorId
  const assigns = leadAssigns || teamAssigns
  function assign(ownerId: string) {
    setError(""); setNotice("")
    const before = getState().nodes.find(n => n.id === node.id)
    if (!before || !ownerId || before.ownerId === ownerId) return
    const expectedTask = taskDefinitionKey(before)
    const accepted = tryDispatch(teamAssigns ? { type: "assignTeamTask", nodeId: node.id, ownerId, expectedTask } : { type: "updateNode", id: node.id, patch: { ownerId }, expectedTask })
    const saved = getState().nodes.find(n => n.id === node.id)
    if (!accepted || saved?.ownerId !== ownerId) { setError(saveFailedText(saveProblem(), "Not assigned. Try again.")); return }
    const name = state.people.find(p => p.id === ownerId)?.name.split(" ")[0] ?? "them"
    const text = ownerId === actorId ? "It's yours now." : `Assigned to ${name}.`
    assignedNotices.set(node.id, text); setNotice(text)
  }
  const teammates = teamAssigns && node.teamId ? new Set(teamMembers(state, node.teamId)) : null
  const assignees = teammates ? officers(state).filter(p => teammates.has(p.id) && p.id !== node.ownerId) : officers(state).filter(p => p.id !== node.ownerId && p.id !== actorId)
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
    {node.status === "unclaimed" ? (editable && (!node.ownerId || node.ownerId === actorId) ? <button type="button" className="btn small" onClick={() => update("claim")}>I've got it</button> : <span className="task-status-label">{label("unclaimed")}</span>)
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
    {assigns && <div className="task-assign-row ctl-row" role="group" aria-label="Assign this task" data-testid="task-assign">
      {leadAssigns && node.status === "blocked" && node.ownerId !== actorId && <button type="button" className="btn small" onClick={() => assign(actorId)}>I've got it</button>}
      {assignees.length > 0 && <label><span className="sr-only">Assign to</span><select aria-label="Assign to" value="" onChange={e => assign(e.target.value)}><option value="" disabled>{teamAssigns ? "Hand to a teammate…" : node.status === "unclaimed" ? "Or assign to…" : "Reassign to…"}</option>{assignees.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}</select></label>}
    </div>}
    {notice && <p role="status" className="small good-text">{notice}</p>}{error && <p role="alert" className="small late-text">{error}</p>}
  </div>
}
