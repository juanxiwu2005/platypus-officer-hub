import { useEffect, useId, useMemo, useRef, useState, useSyncExternalStore } from "react"
import { createPortal } from "react-dom"
import { Link } from "react-router-dom"
import type { Node, NodeStatus } from "../data/types"
import { useStore } from "../data/store"
import { isOfficer, isPresident } from "../data/permissions"
import { isBudgetControlledNode } from "../engine/eventBudget"
import { MAX_FILES, MAX_TOTAL_BYTES, safeTaskUrl, saveFailedText, taskWork } from "./data"
import { downloadTaskAttachment } from "./attachments"
import { taskAttachmentBlob } from "./fileStorage"
import { taskDraftSession } from "./drafts"
import { taskWorkActor } from "./authorization"
import type { TaskAuthorization, TaskWork } from "./contracts"
import type { ReplyInput, TaskReply } from "../data/taskWorkflow"
import { doneSlotKey, useDoneSlot } from "./completion"
import { sameJson } from "../lib/sameJson"
import { useServerSession } from "../server/session"
import { SubmissionHistory } from "./SubmissionHistory"

export function TaskSubmission({ node, actorId, authorization, readOnly = false }: { node: Node; actorId: string; authorization?: TaskAuthorization; readOnly?: boolean }) {
  const { state } = useStore()
  const work = useMemo(() => taskWork(node), [node])
  const editable = !readOnly && !!work && taskWorkActor(state, node.id, authorization) === actorId && state.people.some(p => p.id === actorId && isOfficer(p)) && node.status !== "unclaimed"
  if (!work) return <section className="task-submission" data-testid="task-submission"><p role="alert">This saved submission needs recovery before it can be edited.</p></section>
  return <>
    {editable ? <EditableSubmission key={`${node.id}:${actorId}:${node.ownerId}:${node.ownerVersion ?? 0}`} node={node} actorId={actorId} authorization={authorization} work={work} /> : <ReadSubmission node={node} work={work} />}
    <SubmissionHistory node={node} revision={work.revision} />
  </>
}
function ReadSubmission({ node, work }: { node: Node; work: TaskWork }) {
  const { state } = useStore(), published = work.submissions.at(-1)
  const files = useServerSession()?.taskFiles
  const [error, setError] = useState("")
  return <section className="task-submission" aria-label="Task submission" data-testid="task-submission">
    <div className="task-details-field"><span>Details</span><span className="task-submission-readback">{published ? published.details || "No note added." : "No details submitted yet."}</span></div>
    {node.draftLink && safeTaskUrl(node.draftLink) && <a className="small" href={node.draftLink} target="_blank" rel="noreferrer">Open current draft ↗</a>}
    {!!published?.attachmentIds.length && <ul className="task-file-list" aria-label="Attachments">{work.files.filter(f => published.attachmentIds.includes(f.id)).map(file => <li key={file.id}><button type="button" className="task-file-download" aria-label={`Download ${file.name}`} onClick={() => { void downloadTaskAttachment(file, undefined, files && (() => files.downloadTaskFile(node.id, file.id))).catch(() => setError("This saved file could not be downloaded. Please try again.")) }}><span aria-hidden="true">▤</span><span>{file.name}</span></button></li>)}</ul>}
    {published && <p className="small muted">Submitted by {state.people.find(p => p.id === published.authorId)?.name ?? "Former teammate"} · {published.savedOn}</p>}
    {error && <p className="small late-text" role="alert">{error}</p>}
  </section>
}
type UndoOffer = { workspaceKey: string; status: NodeStatus; waitingOn: string | null; waitingOnPersonId: string | null; revision: number; ownerVersion: number; ownerId: string | null }
/**
 * S3: the Undo mark done offer outlives closing Task Details, so the task can be reopened from the Tasks page's Done group.
 * It lives in memory only (a reload drops it; then Reopen in Task Details reopens it) and undoCompletion still checks every guard.
 */
const undoOffers = new Map<string, UndoOffer>()
function EditableSubmission({ node, actorId, authorization, work }: { node: Node; actorId: string; authorization?: TaskAuthorization; work: TaskWork }) {
  const { state, serverBacked, confirmDispatch, tryDispatch, saveProblem, getState } = useStore()
  const files = useServerSession()?.taskFiles
  // The club's shared file store still accepts files from the task owner or the president only (task_attachments), so others write Details.
  const canAddFiles = !serverBacked || (files?.canUploadTaskFiles === true && (node.ownerId === actorId || isPresident(state, actorId)))
  const detailsId = useId(), input = useRef<HTMLInputElement>(null), section = useRef<HTMLElement>(null), detailsBox = useRef<HTMLTextAreaElement>(null)
  const initialRecord = work.drafts.find(d => d.authorId === actorId) ?? work.submissions.at(-1)
  const session = useMemo(() => taskDraftSession({ workspaceKey: state.demoLinkKey, nodeId: node.id, actorId, ownerId: node.ownerId, ownerVersion: node.ownerVersion ?? 0, workRevision: work.revision, details: initialRecord?.details ?? "", files: (initialRecord?.attachmentIds ?? []).flatMap(id => work.files.find(f => f.id === id) ?? []), hasDraft: work.drafts.some(d => d.authorId === actorId) }), [state.demoLinkKey, node.id, node.ownerId, node.ownerVersion, actorId])
  const draft = useSyncExternalStore(session.subscribe, session.getSnapshot, session.getSnapshot)
  const [error, setError] = useState(""), [notice, setNotice] = useState(""), [submitting, setSubmitting] = useState(false), [missing, setMissing] = useState(false)
  const undoKey = `${state.demoLinkKey}:${node.id}:${actorId}:${authorization?.kind ?? ""}`
  const [undo, setUndoState] = useState<UndoOffer | null>(() => { const kept = undoOffers.get(undoKey); return kept && kept.revision === work.revision && kept.ownerId === node.ownerId && kept.ownerVersion === (node.ownerVersion ?? 0) ? kept : null })
  const setUndo = (offer: UndoOffer | null) => { if (offer) undoOffers.set(undoKey, offer); else undoOffers.delete(undoKey); setUndoState(offer) }
  const alive = useRef(true), undoButton = useRef<HTMLButtonElement>(null), [focusUndo, setFocusUndo] = useState(false)
  // Juanxi (2026-11-28): one completion button only, Submit & mark done below Details; its Undo shows beside the status.
  const slot = useDoneSlot(doneSlotKey(node.id, actorId, authorization))
  useEffect(() => { if (focusUndo && undo && !submitting) { undoButton.current?.focus(); setFocusUndo(false) } }, [focusUndo, undo, submitting])
  useEffect(() => { alive.current = true; return () => { alive.current = false; void session.flush().catch(() => {}) } }, [session])
  useEffect(() => { const published = work.submissions.at(-1); session.adoptPublished(published?.details ?? "", (published?.attachmentIds ?? []).flatMap(id => work.files.find(f => f.id === id) ?? []), work.revision) }, [session, work, draft.loading])
  function addFiles(selected: FileList | null) {
    if (!selected?.length) return
    setError(""); setNotice("")
    try { session.addFiles(Array.from(selected)) } catch (e) { setError(e instanceof Error ? e.message : "These files could not be added.") }
    finally { if (input.current) input.current.value = "" }
  }
  async function submit() {
    setError(""); setNotice(""); setMissing(false)
    // Juanxi (2026-11-27): Details are required to submit or mark done, so the team sees the result. Files are optional.
    if (!session.getSnapshot().details.trim()) { setMissing(true); detailsBox.current?.focus(); return }
    setSubmitting(true)
    const startingStatus = getState().nodes.find(n => n.id === node.id)?.status
    try {
      await session.flush()
      const current = session.getSnapshot()
      if (!current.details.trim()) { setMissing(true); detailsBox.current?.focus(); return }
      if (current.files.length > MAX_FILES || current.files.reduce((sum, f) => sum + f.size, 0) > MAX_TOTAL_BYTES) throw new Error("Keep up to 3 current attachments, 2 MB each and 5 MB in total.")
      if (getState().demoLinkKey !== session.scope.workspaceKey || taskWorkActor(getState(), node.id, authorization) !== actorId) throw new Error("Your draft is saved, but the task viewer has changed. Return to the original task and member before submitting.")
      const before = getState().nodes.find(n => n.id === node.id)
      const known = before && taskWork(before)?.files
      if (!before || !known || before.status !== startingStatus) throw new Error("The task changed. Review, then submit again.")
      const attachments: TaskWork["files"] = []
      for (const file of current.files) {
        if (serverBacked && !known.some(existing => sameJson(existing, file))) {
          if (!files?.canUploadTaskFiles) throw new Error("File upload is unavailable in this view. Remove new files before submitting.")
          attachments.push(await files.uploadTaskFile(node.id, session.scope.ownerVersion, file, await taskAttachmentBlob(file)))
        } else {
          if (!serverBacked) await taskAttachmentBlob(file)
          attachments.push(file)
        }
      }
      const latest = getState().nodes.find(n => n.id === node.id)
      if (getState().demoLinkKey !== session.scope.workspaceKey || taskWorkActor(getState(), node.id, authorization) !== actorId
        || !latest || latest.status !== startingStatus) throw new Error("The task changed. Review, then submit again.")
      const accepted = await confirmDispatch({ type: "saveTaskWork", nodeId: node.id, authorization, input: { details: current.details, attachments, expectedRevision: current.baseWorkRevision, expectedOwnerId: session.scope.ownerId, expectedOwnerVersion: session.scope.ownerVersion, submit: true } })
      const savedNode = getState().nodes.find(n => n.id === node.id), savedWork = savedNode && taskWork(savedNode), saved = savedWork?.submissions.at(-1)
      if (!accepted || !savedWork || savedWork.revision !== current.baseWorkRevision + 1 || saved?.authorId !== actorId || saved.details !== current.details.trim() || !sameJson(saved.attachmentIds, current.files.map(f => f.id))) throw new Error(saveFailedText(saveProblem(), "Submission not saved. Try again."))
      if (alive.current) {
        setNotice(savedNode?.status === "done" && before.status !== "done" ? "Marked done." : "Submitted.")
        const offerUndo = before.status !== "done" && savedNode?.status === "done" && authorization?.kind !== "legacy"
        if (offerUndo) setUndo({ workspaceKey: session.scope.workspaceKey, status: before.status, waitingOn: before.waitingOn, waitingOnPersonId: before.waitingOnPersonId ?? null, revision: savedWork.revision, ownerVersion: before.ownerVersion ?? 0, ownerId: before.ownerId })
        if (slot && offerUndo) setFocusUndo(true); else section.current?.focus()
      }
      const latestDraft = session.getSnapshot()
      if (latestDraft.details === current.details && sameJson(latestDraft.files, current.files)) await session.submitted(savedWork.revision, attachments)
    } catch (e) { if (alive.current) setError(e instanceof Error ? e.message : "Submission not saved. Try again.") }
    finally { if (alive.current) setSubmitting(false) }
  }
  async function undoCompletion() {
    setError("")
    const current = getState().nodes.find(n => n.id === node.id)
    if (!undo || getState().demoLinkKey !== undo.workspaceKey || !current || current.status !== "done" || taskWork(current)?.revision !== undo.revision || current.ownerId !== undo.ownerId || (current.ownerVersion ?? 0) !== undo.ownerVersion || taskWorkActor(getState(), node.id, authorization) !== actorId) { setError("This task has changed. Press Reopen instead."); return }
    const reply: TaskReply = undo.status === "waiting" ? "waiting" : undo.status === "blocked" ? "help" : undo.status === "accepted" ? "todo" : "working"
    const input: ReplyInput = { waitingOn: undo.waitingOn ?? "", waitingOnPersonId: undo.waitingOnPersonId }
    const action = authorization?.kind === "access"
      ? { type: "taskAccessAction", token: authorization.token, update: { kind: reply === "help" ? "stuck" : reply, ...input } } as const
      : { type: "replyTask", nodeId: node.id, reply, input } as const
    if (serverBacked) setSubmitting(true)
    const accepted = serverBacked ? await confirmDispatch(action) : tryDispatch(action)
    if (!alive.current) return
    if (serverBacked) setSubmitting(false)
    if (!accepted || getState().nodes.find(n => n.id === node.id)?.status !== undo.status) { setError(saveFailedText(saveProblem(), "Task not reopened. Try again.")); return }
    setUndo(null); setNotice("Completion undone.")
  }
  const published = work.submissions.at(-1)
  const full = draft.files.length >= MAX_FILES   // the only state in which "+ Add files" says why it is off
  const completes = node.status !== "done" && !isBudgetControlledNode(node)
  const undoControl = undo && node.status === "done" && <button type="button" ref={undoButton} className="btn small" disabled={submitting} onClick={undoCompletion}>Undo mark done</button>
  return <section className="task-submission" aria-label="Task submission" data-testid="task-submission" ref={section} tabIndex={-1}>
    <div className="task-details-field"><label htmlFor={detailsId}>Details</label><textarea id={detailsId} ref={detailsBox} value={draft.details} disabled={draft.loading || submitting} aria-required="true" aria-invalid={missing || undefined} aria-describedby={missing ? `${detailsId}-missing` : undefined} onChange={e => { session.setDetails(e.target.value); setNotice(""); if (e.target.value.trim()) setMissing(false) }} maxLength={20_000} rows={6} placeholder="Required: the result, location or reference numbers." />{missing && <p className="small late-text task-details-missing" id={`${detailsId}-missing`} role="alert">{completes ? "Add the result in Details before you mark this done." : "Add the result in Details before you submit."}</p>}</div>
    {node.draftLink && safeTaskUrl(node.draftLink) && <a className="small" href={node.draftLink} target="_blank" rel="noreferrer">Open current draft ↗</a>}
    {draft.files.length > 0 && <ul className="task-file-list" aria-label="Attachments">{draft.files.map(file => <li key={file.id}><button type="button" className="task-file-download" aria-label={`Download ${file.name}`} onClick={() => { void downloadTaskAttachment(file, session.pendingBlob(file), files && (() => files.downloadTaskFile(node.id, file.id))).catch(() => setError("This file could not be downloaded. Please try again.")) }}><span aria-hidden="true">▤</span><span>{file.name}</span></button><button type="button" className="btn btn-quiet small" aria-label={`Remove ${file.name}`} disabled={draft.loading || submitting} onClick={() => { session.removeFile(file.id); setNotice("") }}>×</button></li>)}</ul>}
    {/* Juanxi 2026-12-12: where files cannot be added yet, the button is simply left out; uploads come in a later stage. */}
    {canAddFiles && <>
      <input ref={input} className="sr-only" tabIndex={-1} type="file" multiple accept=".pdf,.txt,.md,.csv,.docx,.xlsx,.png,.jpg,.jpeg,.webp" aria-label="Attach files" disabled={draft.loading || submitting} onChange={e => addFiles(e.target.files)} />
      <button type="button" className="btn task-add-files" disabled={draft.loading || submitting || full} aria-describedby={full ? `${detailsId}-files-max` : undefined} onClick={() => input.current?.click()}>+ Add files</button>
      {full && <p className="small muted task-file-limit" id={`${detailsId}-files-max`} data-testid="files-max">{MAX_FILES} files max</p>}
    </>}
    {published && <p className="small muted task-submission-author">Submitted by {state.people.find(p => p.id === published.authorId)?.name ?? "Former teammate"} · {published.savedOn}</p>}
    <div className="task-submit-actions"><span className="small muted" role="status" data-testid="task-autosave-status" aria-live="polite">{draft.loading ? "Opening draft…" : draft.error ? "Draft not saved." : draft.saving ? "Saving draft…" : draft.hasDraft ? "Draft saved" : ""}</span><div className="task-inline-actions">{!slot && undoControl}<button type="button" className="btn btn-primary" disabled={draft.loading || submitting} onClick={() => { void submit() }}>{submitting ? "Submitting…" : node.status === "done" ? "Update submission" : isBudgetControlledNode(node) ? "Submit result" : "Submit & mark done"}</button></div></div>
    {draft.error && <p className="small late-text" role="alert">{draft.error} <button type="button" className="btn small" onClick={() => { void session.flush().catch(() => {}) }}>Retry saving draft</button></p>}
    {isBudgetControlledNode(node) && node.eventId && <p className="small muted">Completion is managed in <Link to={`/events?event=${encodeURIComponent(node.eventId)}&view=budget`}>Event Budget</Link>.</p>}
    {notice && <p role="status" className="small good-text">{notice}</p>}{error && <p role="alert" className="small late-text">{error}</p>}
    {slot && undoControl && createPortal(undoControl, slot)}
  </section>
}
