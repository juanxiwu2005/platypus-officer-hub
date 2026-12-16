import { useEffect, useId, useRef, useState } from "react"
import { SAVE_MESSAGES, useStore } from "../../data/store"
import { can } from "../../data/capabilities"
import { answerSet, canDeleteAnswer, canEditAnswer, canReport, liveQuestion, MAX_QUESTION_TEXT, PLAYBOOK_CATEGORIES, MAX_REPORT_NOTE, newPlaybookId, ownReportOn, playbookOf, REPORT_REASONS, reportsOn, type PlaybookAction } from "../../data/playbook"
import { policySourceById } from "../../data/policyCatalog"
import { sourceName } from "../../lib/sourceNames"
import { similarQuestions } from "../../lib/playbookMatch"
import { communityQuestion, similarCommunityQuestions, type CommunityQuestion } from "../../data/community"
import { useCommunityLibrary } from "./useCommunity"
import type { DemoState, PlaybookAnswer, PlaybookQuestion, PlaybookReportReason } from "../../data/types"
import { useRail, type Detail } from "../rail/RailContext"
import { AnswerFields } from "./AnswerFields"
import { CategorySelect, categoriesOf, dayLabel, KIND_LABEL, managerWho, permissionLine, playbookDispatch, playbookViewer, previewPlaybook, REASON_LABEL, showInPlaybook, ThumbDown, ThumbUp, type PlaybookViewer } from "./shared"
import "../../styles/pb-01-playbook.css"
import "../../styles/pb-05-community.css"

/*
 * Playbook Details (design A, Juanxi 2026-12-02), in the shared right rail and built like Event Details: a serif heading with a
 * tag, two-column facts, a footer with Edit on the left, and confirmations in the same grey box. One answer shows its source,
 * when it was last updated, thumbs up and down (one vote per officer; a thumbs down asks whether to report it) and any reports;
 * "This is wrong", Edit (which shows the answer type and lets the managers switch Tip and Club rule) and Delete (with Undo) follow
 * Settings › Playbook (round 2, Juanxi 2026-12-02). Below it, "+ Add your experience" answers the same question. Loaded on demand with the rail.
 */

const kindTag = (kind: PlaybookAnswer["kind"]) => <span className={`pb-flair pb-flair-${kind}`} data-testid="pb-detail-kind">{KIND_LABEL[kind]}</span>

export function PlaybookAnswerDetail({ questionId, answerId, compose }: { questionId: string; answerId?: string; compose: boolean }) {
  const { state, dispatch } = useStore()
  const viewer = playbookViewer(state)
  const act = (x: PlaybookAction) => dispatch(playbookDispatch(x))
  const p = playbookOf(state)
  const q = liveQuestion(p, questionId)
  const a = answerId ? p.answers.find(x => x.id === answerId) : undefined
  const [mode, setMode] = useState<"view" | "edit" | "report" | "delete">("view")
  const [gone, setGone] = useState<PlaybookAnswer | null>(null)
  const [undoError, setUndoError] = useState<string | null>(null)
  const [askReport, setAskReport] = useState(false)

  if (gone && !a) return <section className="pb-detail" aria-label="Answer details" data-testid="pb-detail">
    <div className="mini-card" role="status" data-testid="pb-deleted">
      <b>{KIND_LABEL[gone.kind]} deleted.</b>
      <span className="small muted">{gone.text}</span>
      {undoError && <span className="small late-text" role="alert">{undoError}</span>}
      <div className="action-row"><button type="button" className="btn btn-quiet small" data-testid="pb-undo-delete" onClick={() => {
        const action: PlaybookAction = { kind: "restoreAnswer", answer: gone }
        const check = previewPlaybook(state, [action])
        if (check.error !== null) { setUndoError("It can't come back now."); return }
        act(action); setGone(null); setMode("view")
      }}>Undo</button></div>
    </div>
  </section>
  if (!q) return <p className="empty">This question is no longer in the Playbook.</p>
  if (answerId && !a) return <p className="empty">This answer is no longer in the Playbook.</p>

  return <section className="pb-detail" aria-label="Answer details" data-testid="pb-detail">
    <header className="event-detail-head">
      <h2>{q.text}</h2>
      {a && kindTag(a.kind)}
    </header>
    {!a
      ? <p className="muted pb-detail-none">No answer yet.</p>
      : mode === "edit"
        ? <EditAnswer a={a} onDone={() => setMode("view")} />
        : <AnswerFacts a={a} viewer={viewer} onDown={setAskReport} />}
    {a && mode === "view" && askReport && canReport(state, a) && <div className="mini-card" role="status" data-testid="pb-down-ask">
      <b>Is something wrong with this {KIND_LABEL[a.kind].toLowerCase()}?</b>
      <span className="small muted">The club can review your report in Settings.</span>
      <div className="action-row">
        <button type="button" className="btn small" data-testid="pb-down-report" onClick={() => { setAskReport(false); setMode("report") }}>Report it</button>
        <button type="button" className="btn btn-quiet small" onClick={() => setAskReport(false)}>Not now</button>
      </div>
    </div>}
    {a && mode === "report" && <ReportForm a={a} onDone={() => setMode("view")} />}
    {a && mode === "delete" && <div className="event-confirm" role="group" aria-label={`Delete this ${KIND_LABEL[a.kind].toLowerCase()}?`} data-testid="pb-delete-confirm">
      <b>Delete this {KIND_LABEL[a.kind].toLowerCase()}?</b>
      <span className="small muted">It is removed from the Playbook for every officer. You can undo right after.</span>
      <div className="action-row">
        <button type="button" className="btn btn-danger" data-testid="pb-delete-yes" autoFocus onClick={() => { act({ kind: "deleteAnswer", answerId: a.id }); setGone(a); setUndoError(null) }}>Delete</button>
        <button type="button" className="btn" onClick={() => setMode("view")}>Go back</button>
      </div>
    </div>}
    {a && mode === "view" && <Footer a={a} onEdit={() => setMode("edit")} onReport={() => setMode("report")} onDelete={() => setMode("delete")} />}
    {viewer.officer && mode === "view" && <Composer key={`${q.id}:${a?.id ?? ""}`} q={q} viewer={viewer} open={compose || !a} />}
  </section>
}

function AnswerFacts({ a, viewer, onDown }: { a: PlaybookAnswer; viewer: PlaybookViewer; onDown: (asked: boolean) => void }) {
  const { state, dispatch } = useStore()
  const reports = a.kind !== "rule" && can(state, "reports.review") ? reportsOn(state, a.id) : []
  const mine = ownReportOn(state, a.id)
  // One vote per officer: thumbs up and thumbs down are one choice, so pressing the other moves the vote and pressing it again takes it back.
  const up = a.votes.up.includes(viewer.id), down = a.votes.down.includes(viewer.id), ups = a.votes.up.length, downs = a.votes.down.length
  const vote = (v: 1 | -1 | 0) => { dispatch(playbookDispatch({ kind: "vote", answerId: a.id, vote: v })); onDown(v === -1) }
  // The server's review status wins over the club's own mark (src/components/playbook/useCommunity.ts).
  const reviewed = useCommunityLibrary().status.get(a.id)
  const share = reviewed ?? (a.share === "shared" ? "approved" : a.share === "pending" ? "pending" : null)
  const shareLabel = share === "pending" ? "Waiting for an admin's review" : share === "approved" ? "Shared with other ASU clubs"
    : share === "declined" ? "Not added to the community library" : null
  return <>
    <p className="pb-detail-text" data-testid="pb-detail-text">{a.text}</p>
    <dl className="event-facts" data-testid="pb-facts">
      <div><dt>Source</dt><dd><Source state={state} a={a} /></dd></div>
      {!!a.sourceLinks?.length && <div><dt>Handoff links</dt><dd>{a.sourceLinks.map((url, index) =>
        <div key={url}><a href={url} title={url} target="_blank" rel="noreferrer">Source {index + 1} ↗</a></div>)}</dd></div>}
      <div><dt>Last updated</dt><dd><time dateTime={a.verifiedOn ?? a.on}>{dayLabel(a.verifiedOn ?? a.on)}</time></dd></div>
      {shareLabel && <div><dt>Community</dt><dd data-testid="pb-share-status">{shareLabel}</dd></div>}
      {reports.length > 0 && <div><dt>Reports</dt><dd className="late-text" data-testid="pb-reports">{reports.length} open · {REASON_LABEL[reports[0].reason]}</dd></div>}
    </dl>
    {a.kind !== "rule" && (viewer.canVote
      ? <div className="pb-votes" role="group" aria-label="Your vote" data-testid="pb-votes">
        <button type="button" className="pb-vote" aria-pressed={up} aria-label={`Helpful, ${ups}`} data-testid="pb-vote-up" onClick={() => vote(up ? 0 : 1)}><ThumbUp /><span aria-hidden="true">{ups}</span></button>
        <button type="button" className="pb-vote" aria-pressed={down} aria-label={`Not helpful, ${downs}`} data-testid="pb-vote-down" onClick={() => vote(down ? 0 : -1)}><ThumbDown /><span aria-hidden="true">{downs}</span></button>
      </div>
      : <p className="pb-votes small muted" data-testid="pb-score"><ThumbUp /> {ups} <ThumbDown /> {downs}</p>)}
    <p className="small muted pb-detail-rights" data-testid="pb-rights">{permissionLine(state, a.kind)}</p>
    {mine && <div className="mini-card" role="status" data-testid="pb-my-report">
      <b>You reported this: {REASON_LABEL[mine.reason]}</b>
      <span className="small muted">{a.kind === "rule" ? "Recorded here. School report delivery is not connected." : mine.reviewedOn ? "Reviewed by the club." : "The club can review it in Settings → Playbook."}</span>
    </div>}
  </>
}

function Source({ state, a }: { state: DemoState; a: PlaybookAnswer }) {
  if (a.kind === "rule" && a.policyId) {
    const name = sourceName(a.policyId), url = policySourceById(a.policyId)?.sourceUrl ?? null
    return url ? <a href={url} target="_blank" rel="noreferrer">{name} <span aria-hidden="true">↗</span></a> : <>{name}</>
  }
  const author = a.authorId ? state.people.find(x => x.id === a.authorId) : undefined
  if (!author) return <>Club</>
  const role = state.roles.find(r => r.id === author.roleId)
  return <>{author.name}{role && <span className="muted"> · {author.leftOn ? `Former ${role.displayName}` : role.displayName}</span>}</>
}

function Footer({ a, onEdit, onReport, onDelete }: { a: PlaybookAnswer; onEdit: () => void; onReport: () => void; onDelete: () => void }) {
  const { state } = useStore()
  const edit = canEditAnswer(state, a), report = canReport(state, a), del = canDeleteAnswer(state, a)
  if (!edit && !report && !del) return null
  return <footer className="event-detail-foot" data-testid="pb-detail-foot">
    {edit && <button type="button" className="btn" data-testid="pb-edit" onClick={onEdit}>Edit</button>}
    <span className="spacer" />
    {report && <button type="button" className="btn" data-testid="pb-report" onClick={onReport}>This is wrong</button>}
    {del && <button type="button" className="btn btn-quiet late-text" data-testid="pb-delete" onClick={onDelete}>Delete</button>}
  </footer>
}

/** Edit: the answer type shows first; the managers can switch it between Tip and Club rule (a school rule is never edited). */
function EditAnswer({ a, onDone }: { a: PlaybookAnswer; onDone: () => void }) {
  const { state, dispatch } = useStore()
  const manage = playbookViewer(state).manage
  const [text, setText] = useState(a.text)
  const [kind, setKind] = useState<"club" | "experience">(a.kind === "club" ? "club" : "experience")
  return <form className="pb-detail-form" data-testid="pb-edit-form" onSubmit={e => {
    e.preventDefault()
    if (!text.trim()) return
    if (text.trim() !== a.text || kind !== a.kind) dispatch(playbookDispatch({ kind: "editAnswer", answerId: a.id, text, ...(kind !== a.kind ? { answerKind: kind } : {}) }))
    onDone()
  }}>
    {!manage && <p className="small muted pb-detail-rights" data-testid="pb-edit-kind">You are editing a {KIND_LABEL[a.kind].toLowerCase()}. Only {managerWho(state)} can change its type.</p>}
    <AnswerFields manage={manage} kind={kind} setKind={setKind} text={text} setText={setText} autoFocus />
    <div className="action-row"><button type="submit" className="btn btn-primary" disabled={!text.trim()}>Save</button><button type="button" className="btn" onClick={onDone}>Cancel</button></div>
  </form>
}

/** The four reasons of "This is wrong", as radios (exported for the stylesheet guard in src/test/playbookAnswerType.test.tsx). */
export function ReasonChoices({ name, value, onChange }: { name: string; value: PlaybookReportReason; onChange: (v: PlaybookReportReason) => void }) {
  return <div className="pb-reasons" role="radiogroup" aria-label="What is wrong?">
    {REPORT_REASONS.map(r => <label key={r}><input type="radio" name={name} value={r} checked={value === r} onChange={() => onChange(r)} />{REASON_LABEL[r]}</label>)}
  </div>
}

function ReportForm({ a, onDone }: { a: PlaybookAnswer; onDone: () => void }) {
  const { confirmDispatch, getState, saveProblem } = useStore()
  const id = useId()
  const [reason, setReason] = useState<PlaybookReportReason>("outdated")
  const [note, setNote] = useState("")
  const [error, setError] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)
  return <form className="event-confirm" aria-label="What is wrong?" aria-busy={saving} data-testid="pb-report-form" onSubmit={async e => {
    e.preventDefault()
    if (saving) return
    setSaving(true)
    setError(null)
    const reportId = `pr-${crypto.randomUUID()}`
    const saved = await confirmDispatch(playbookDispatch({ kind: "report", id: reportId, answerId: a.id, reason, ...(note.trim() ? { note } : {}) }))
    setSaving(false)
    if (saved || ownReportOn(getState(), a.id)?.id === reportId) onDone()
    else setError(saveProblem() === "other-tab" ? SAVE_MESSAGES.otherTab : "The report could not be saved. Try again.")
  }}>
    <b>What is wrong?</b>
    <span className="small muted">{a.kind === "rule" ? "School reports are recorded here. Delivery is not connected." : "Club reviewers can see this report in Settings."}</span>
    <fieldset className="field pb-report-fields" disabled={saving}>
      <ReasonChoices name={`${id}-reason`} value={reason} onChange={setReason} />
      <label className="field"><span>What should it say? (optional)</span><textarea rows={3} maxLength={MAX_REPORT_NOTE} value={note} onChange={e => setNote(e.target.value)} /></label>
    </fieldset>
    {error && <p role="alert" className="small late-text">{error}</p>}
    <div className="action-row"><button type="submit" className="btn btn-primary" data-testid="pb-report-send" disabled={saving}>{saving ? "Saving…" : "Send report"}</button><button type="button" className="btn" disabled={saving} onClick={onDone}>Go back</button></div>
  </form>
}

/** "+ Add your experience" under an answer's Details: a new answer to the same question. */
function Composer({ q, viewer, open: startOpen }: { q: PlaybookQuestion; viewer: PlaybookViewer; open: boolean }) {
  const { state, dispatch } = useStore()
  const rail = useRail()
  const [open, setOpen] = useState(startOpen)
  const [kind, setKind] = useState<"club" | "experience">("experience")
  const [text, setText] = useState("")
  const [error, setError] = useState<string | null>(null)
  const first = useRef<HTMLButtonElement>(null)
  if (!open) return <div className="pb-dadd"><button ref={first} type="button" className="btn pb-addbtn" data-testid="pb-compose" onClick={() => setOpen(true)}>+ Add your experience</button></div>
  return <div className="pb-dadd" data-testid="pb-composer">
    <h3>Add your experience</h3>
    <form className="pb-detail-form" aria-label="Add your experience" onSubmit={e => {
      e.preventDefault()
      if (!text.trim()) return
      const answerId = newPlaybookId(state, "pa-")
      const action: PlaybookAction = { kind: "addAnswer", id: answerId, questionId: q.id, answerKind: viewer.manage ? kind : "experience", text }
      const check = previewPlaybook(state, [action])
      if (check.error !== null) { setError(check.error); return }
      dispatch(playbookDispatch(action))
      showInPlaybook({ questionId: q.id, answerId })
      rail.show({ kind: "playbookAnswer", questionId: q.id, answerId })
    }}>
      <AnswerFields manage={viewer.manage} kind={kind} setKind={setKind} text={text} setText={setText} label="Your answer" autoFocus />
      {error && <p className="small late-text" role="alert">{error}</p>}
      <div className="action-row"><button type="submit" className="btn btn-primary" disabled={!text.trim()}>Post</button><button type="button" className="btn" onClick={() => { setOpen(false); setText(""); setError(null) }}>Cancel</button></div>
    </form>
  </div>
}

/** "+ Add experience": a new question and its first answer, in Details. */
export function PlaybookNewDetail({ n, category: startCategory }: { n: number; category?: string }) {
  const { state, dispatch } = useStore()
  const rail = useRail()
  const viewer = playbookViewer(state)
  const firstField = useRef<HTMLInputElement>(null)
  const cats = categoriesOf(state)
  const [question, setQuestion] = useState("")
  const [category, setCategory] = useState(startCategory && cats.some(c => c.id === startCategory) ? startCategory : cats[0].id)
  const [kind, setKind] = useState<"club" | "experience">("experience")
  const [text, setText] = useState("")
  const [error, setError] = useState<string | null>(null)
  const [posted, setPosted] = useState<{ text: string; submitted: boolean } | null>(null)
  /** The President's choice to send this question and answer to the ASU community library (src/data/community.ts). */
  const [submit, setSubmit] = useState(false)
  /** The community question the writer picked as the same one: the new question takes its words. */
  const [sameAs, setSameAs] = useState<string | null>(null)
  const library = useCommunityLibrary()
  useEffect(() => { firstField.current?.focus() }, [n, posted])
  if (!viewer.officer) return <p className="empty">Former officers can read the Playbook but not add to it.</p>
  if (posted) return <section className="pb-detail" aria-label="New question" data-testid="pb-new-detail">
    <header className="event-detail-head"><h2>New question</h2></header>
    <div className="mini-card" role="status" data-testid="pb-posted">
      <b>Posted: {posted.text}</b>
      {posted.submitted && <span className="small muted" data-testid="pb-submitted">Sent to the community library. Other clubs see it after an admin approves it.</span>}
      <div className="action-row"><button type="button" className="btn" onClick={() => { setPosted(null); setQuestion(""); setText(""); setKind("experience"); setError(null); setSubmit(false); setSameAs(null) }}>Add another</button></div>
    </div>
  </section>
  const similar = similarQuestions(state, question, { category })[0]
  // Suggestion A (Juanxi, 2026-12-11): a similar community question too, unless the writer already picked it. Only the club's
  // own match is offered when both exist, so the form shows at most one suggestion per source.
  const linked = communityQuestion(sameAs, library.questions)
  const similarCommunity = linked && linked.text === question.trim() ? undefined : similarCommunityQuestions(question, { category }, library.questions)[0]
  // The community uses the seven shared categories only, so a question in one of the club's own categories stays in the club.
  const shareable = PLAYBOOK_CATEGORIES.some(c => c.id === category)
  const ready = !!question.trim() && !!text.trim()
  const useCommunity = (target: CommunityQuestion) => { setQuestion(target.text); setCategory(target.category); setSameAs(target.id) }
  const useSimilar = (target: PlaybookQuestion) => {
    const set = answerSet(state, target.id), firstAnswer = set.rule ?? set.club ?? set.experience
    showInPlaybook({ questionId: target.id })
    rail.show({ kind: "playbookAnswer", questionId: target.id, answerId: firstAnswer?.id, compose: true })
  }
  return <section className="pb-detail" aria-label="New question" data-testid="pb-new-detail">
    <header className="event-detail-head"><h2>New question</h2></header>
    <p className="small muted pb-detail-lede">Officers see it in the Playbook as soon as you post it.</p>
    <form className="pb-detail-form" onSubmit={e => {
      e.preventDefault()
      if (!ready) return
      const questionId = newPlaybookId(state, "pq-")
      const actions: PlaybookAction[] = [
        { kind: "addQuestion", id: questionId, text: question, category, roleIds: "all", ...(linked && linked.text === question.trim() ? { communityId: linked.id } : {}) },
        { kind: "addAnswer", id: newPlaybookId(state, "pa-"), questionId, answerKind: viewer.manage ? kind : "experience", text, ...(viewer.president && submit && shareable ? { submit: true } : {}) },
      ]
      // The model is pure: try the save first, and when it would be refused keep the form (and the text) with a short reason.
      const check = previewPlaybook(state, actions)
      if (check.error !== null) { setError(check.error); return }
      for (const x of actions) dispatch(playbookDispatch(x))
      showInPlaybook({ questionId })
      setPosted({ text: question.trim(), submitted: viewer.president && submit && shareable })
    }}>
      <label className="field"><span>Question</span><input ref={firstField} data-testid="pb-new-question" maxLength={MAX_QUESTION_TEXT} placeholder="e.g. Who signs a vendor contract?" value={question} onChange={e => setQuestion(e.target.value)} /></label>
      <div aria-live="polite">
        {similar && <p className="pb-similar" data-testid="pb-similar">Similar: {similar.text} <button type="button" className="link" onClick={() => useSimilar(similar)}>Answer that one instead</button></p>}
        {similarCommunity && <p className="pb-similar" data-testid="pb-similar-community">Similar in the community: {similarCommunity.text} <button type="button" className="link" onClick={() => useCommunity(similarCommunity)}>Use this question</button></p>}
      </div>
      <CategorySelect state={state} value={category} onChange={setCategory} />
      <AnswerFields manage={viewer.manage} kind={kind} setKind={setKind} text={text} setText={setText} />
      {viewer.president && shareable && <label className="pb-share"><input type="checkbox" data-testid="pb-share" checked={submit} onChange={e => setSubmit(e.target.checked)} />
        <span>Also submit to the community library, so other ASU clubs can read it after an admin approves it</span></label>}
      {error && <p className="small late-text" role="alert">{error}</p>}
      <div className="action-row"><button type="submit" className="btn btn-primary" data-testid="pb-new-post" disabled={!ready}>Post</button><button type="button" className="btn" onClick={rail.closeDetail}>Discard</button></div>
    </form>
  </section>
}

/** The rail's Details for the Playbook (one lazy chunk for both kinds). */
export default function PlaybookDetail({ d }: { d: Extract<Detail, { kind: "playbookAnswer" | "playbookNew" }> }) {
  return d.kind === "playbookNew" ? <PlaybookNewDetail n={d.n} category={d.category} /> : <PlaybookAnswerDetail questionId={d.questionId} answerId={d.answerId} compose={!!d.compose} />
}
