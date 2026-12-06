import { useState } from "react"
import { useStore } from "../../data/store"
import { can } from "../../data/capabilities"
import { answerSet, canDeleteQuestion, canEditQuestion, MAX_QUESTION_TEXT, playbookOf, reportsOn } from "../../data/playbook"
import { playbookAskContext } from "../../lib/playbookAsk"
import type { PlaybookAnswer, PlaybookQuestion } from "../../data/types"
import { useRail } from "../rail/RailContext"
import { MenuButton } from "../workflowLibrary/MenuButton"
import { CategorySelect, Chevron, Dots, focusSoon, KIND_LABEL, playbookDispatch, rowButton, Spark, ThumbUp, type PlaybookViewer } from "./shared"

/**
 * One question (Playbook design A, Juanxi 2026-12-02): a compact row with the question, the chevron and an Ask AI icon button. The
 * row expands in place (AGENTS.md §6 Playbook exception) to a short list of its answers, each a button: a small bullet, the text,
 * and on the right the answer type (with "Reported" and the score on hover). Pressing an answer opens it in Details and marks it
 * selected; pressing it again clears both. Its answers are rendered only while the row is open, so closed rows add no words.
 *
 * Research log: the row's button, its Ask AI button and each answer carry `data-log-name`, so a press is logged by a fixed name and
 * the club's text never enters the log; their accessible names still name the question or the answer.
 */
export function QuestionRow({ q, read, open, onToggle, onDelete, viewer, selectedId, onPick, showAll, onShowAll }: {
  q: PlaybookQuestion; read: boolean; open: boolean; onToggle: () => void; onDelete: () => void; viewer: PlaybookViewer
  /** The answer that Details shows, if it is one of this question's. */
  selectedId: string | null
  onPick: (a: PlaybookAnswer | null) => void
  showAll: boolean
  onShowAll: () => void
}) {
  const { state } = useStore()
  const rail = useRail()
  const headId = `pb-q-${q.id}`
  // The question's own actions sit in its head row while it is open, so they take no line of their own (Juanxi, 2026-12-02).
  const [editingQuestion, setEditingQuestion] = useState(false)
  const [confirming, setConfirming] = useState(false)
  const menu = open ? [
    ...(canEditQuestion(state, q) ? [{ label: "Edit question", onSelect: () => setEditingQuestion(true) }] : []),
    ...(canDeleteQuestion(state, q) ? [{ label: "Delete question", onSelect: () => { setConfirming(true); focusSoon(() => document.querySelector<HTMLElement>(`#${headId}-answers [data-confirm]`)) } }] : []),
  ] : []
  const askAi = () => {
    const context = playbookAskContext(state, q.id)
    if (context) rail.askAbout(context)
    else rail.ask(q.text, false)
  }
  return <li className={`pb-q${read ? " is-read" : ""}${open ? " is-open" : ""}${menu.length ? " has-menu" : ""}`} data-testid="pb-question" data-question-id={q.id}>
    <div className="pb-q-head">
      <button type="button" className="pb-q-btn" id={headId} data-log-name="Playbook question" aria-expanded={open} aria-controls={open ? `${headId}-answers` : undefined} onClick={() => { if (open) { setConfirming(false); setEditingQuestion(false) } onToggle() }}>
        <span className="pb-q-text">{q.text}</span>
        {!read && <span className="pb-new">New</span>}
        <Chevron />
      </button>
      <button type="button" className="btn small icon-btn pb-ask" data-log-name="Playbook Ask AI" aria-label={`Ask AI about ${q.text}`} title="Ask AI" onClick={askAi}><Spark /></button>
      {menu.length > 0 && <span className="pb-q-more"><MenuButton label={<Dots />} ariaLabel="More actions for this question" className="pb-icon pb-more" items={menu} /></span>}
    </div>
    {open && <Answers q={q} viewer={viewer} id={`${headId}-answers`} labelledBy={headId} onDelete={onDelete} selectedId={selectedId} onPick={onPick} showAll={showAll} onShowAll={onShowAll}
      editingQuestion={editingQuestion} onEdited={() => setEditingQuestion(false)} confirming={confirming} onNoDelete={() => setConfirming(false)} />}
  </li>
}

function Answers({ q, viewer, id, labelledBy, onDelete, selectedId, onPick, showAll, onShowAll, editingQuestion, onEdited, confirming, onNoDelete }: {
  q: PlaybookQuestion; viewer: PlaybookViewer; id: string; labelledBy: string; onDelete: () => void
  selectedId: string | null; onPick: (a: PlaybookAnswer | null) => void; showAll: boolean; onShowAll: () => void
  editingQuestion: boolean; onEdited: () => void; confirming: boolean; onNoDelete: () => void
}) {
  const { state } = useStore()
  const set = answerSet(state, q.id)
  const toRow = () => focusSoon(() => rowButton(q.id))
  const toMenu = () => focusSoon(() => rowButton(q.id)?.closest(".pb-q-head")?.querySelector<HTMLElement>("[aria-haspopup=menu]") ?? rowButton(q.id))
  const primaries = [set.rule, set.club, set.experience].filter((a): a is PlaybookAnswer => !!a)
  const shown = showAll ? [...primaries, ...set.alternates] : primaries
  const hidden = showAll ? 0 : set.alternates.length
  const answerCount = playbookOf(state).answers.filter(a => a.questionId === q.id).length
  return <div className="pb-answers" id={id} role="region" aria-labelledby={labelledBy}>
    {editingQuestion && <EditQuestion q={q} onDone={() => { onEdited(); toRow() }} />}
    {primaries.length === 0 && <p className="muted pb-none">No answer yet.{viewer.officer && <> <button type="button" className="link" onClick={() => onPick(null)}>Add the first one</button></>}</p>}
    {shown.map(a => <AnswerRow key={a.id} a={a} selected={a.id === selectedId} onPick={() => onPick(a)} />)}
    {(hidden > 0 || confirming) && <div className="pb-row-foot">
      {confirming
        ? <Confirm text={answerCount ? `Delete this question and its ${answerCount === 1 ? "answer" : `${answerCount} answers`}?` : "Delete this question?"} onYes={onDelete} onNo={() => { onNoDelete(); toMenu() }} />
        : <button type="button" className="link pb-more-answers" onClick={() => {
          const first = set.alternates[0]?.id
          onShowAll()
          focusSoon(() => document.querySelector<HTMLElement>(`[data-answer-id="${first}"]`) ?? rowButton(q.id))
        }}>{hidden} more</button>}
    </div>}
  </div>
}

/** One answer in an open row: a button that opens it in Details. */
function AnswerRow({ a, selected, onPick }: { a: PlaybookAnswer; selected: boolean; onPick: () => void }) {
  const { state } = useStore()
  const reported = a.kind !== "rule" && can(state, "reports.review") && reportsOn(state, a.id).length > 0
  return <button type="button" className={`pb-ans${selected ? " is-selected" : ""}`} data-testid="pb-answer" data-kind={a.kind} data-answer-id={a.id} data-log-name="Playbook answer" aria-pressed={selected} onClick={onPick}>
    <span className="pb-ans-text">{a.text}</span>
    <span className="pb-ans-side">
      <span className="pb-hover">
        {reported && <span className="pb-flag">Reported</span>}
        {a.kind !== "rule" && <span className="pb-score" aria-hidden="true"><ThumbUp />{a.votes.up.length}</span>}
      </span>
      <span className={`pb-flair pb-flair-${a.kind}`}>{KIND_LABEL[a.kind]}</span>
      <span className="pb-hover pb-go" aria-hidden="true">›</span>
    </span>
  </button>
}

/** The inline "Delete …? Delete / Cancel" (no dialog). The Delete button gets the focus when it appears. */
function Confirm({ text, onYes, onNo }: { text: string; onYes: () => void; onNo: () => void }) {
  return <div className="pb-confirm" role="group" aria-label={text} data-testid="pb-confirm" onKeyDown={e => { if (e.key === "Escape") { e.preventDefault(); onNo() } }}>
    <span>{text}</span>
    <button type="button" className="btn small pb-delete" data-confirm onClick={onYes}>Delete</button>
    <button type="button" className="btn small btn-quiet" onClick={onNo}>Cancel</button>
  </div>
}

function EditQuestion({ q, onDone }: { q: PlaybookQuestion; onDone: () => void }) {
  const { state, dispatch } = useStore()
  const [text, setText] = useState(q.text)
  const [category, setCategory] = useState(q.category)
  return <form className="pb-form" aria-label="Edit question" onSubmit={e => {
    e.preventDefault()
    if (text.trim()) dispatch(playbookDispatch({ kind: "editQuestion", questionId: q.id, text, category }))
    onDone()
  }}>
    <label className="field"><span>Question</span><input maxLength={MAX_QUESTION_TEXT} value={text} onChange={e => setText(e.target.value)} autoFocus /></label>
    <CategorySelect state={state} value={category} onChange={setCategory} />
    <div className="action-row"><button className="btn btn-primary small" disabled={!text.trim()}>Save</button><button type="button" className="btn small" onClick={onDone}>Cancel</button></div>
  </form>
}
