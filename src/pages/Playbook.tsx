import { useEffect, useRef, useState } from "react"
import { useSearchParams } from "react-router-dom"
import { PageHead } from "../components/Page"
import { PlaybookImportActions } from "../components/playbook/PlaybookImport"
import { QuestionRow } from "../components/playbook/QuestionRow"
import { categoriesOf, focusSoon, PLAYBOOK_SHOW, playbookDispatch, playbookViewer, rowButton, showInPlaybook, type PlaybookShowDetail } from "../components/playbook/shared"
import { useRail } from "../components/rail/RailContext"
import { answerSet, isRead, liveQuestion, PLAYBOOK_CATEGORIES, playbookOf, QUESTIONS_PER_VIEW, questionsFor } from "../data/playbook"
import { starterPlaybook } from "../data/playbookStarter"
import { useStore } from "../data/store"
import { useServerSession } from "../server/session"
import "../styles/pb-01-playbook.css"

/**
 * Playbook (docs/feedback-fix/PLAYBOOK_P1_CONTRACT.md §3, redesigned 2026-11-26 §6): the club's question-first library, a compact
 * Q&A list. Every viewer sees every question (no role filter). A row opens in place to show at most one school rule, one club rule
 * and one tip, with the rest behind "N more". Its page head carries the "Experience | Handoff" switch (PageHead), which
 * replaced the former link line to Handoff (HANDOFF_PLACEMENT_CONTRACT.md §3).
 * Design A (Juanxi 2026-12-02): an answer opens in Details (source, last updated, helpful, reports, Edit, "This is wrong",
 * Delete), and the one "+ Add experience" opens the New question form there too. Collapsing a row clears the answer it showed.
 * Words stay bounded by design: at most QUESTIONS_PER_VIEW rows (each at most 100 characters and "New"), the seven universal
 * category chips plus one "More" that reveals the club's own, and answers only inside an open row.
 */
export default function Playbook() {
  const { state, dispatch, getState } = useStore()
  const viewer = playbookViewer(state)
  const session = useServerSession()
  const [category, setCategory] = useState<string>("all")
  const [start, setStart] = useState(0)
  const [limit, setLimit] = useState(QUESTIONS_PER_VIEW)
  const [openIds, setOpenIds] = useState<string[]>([])
  /** Rows whose other answers ("N more") are shown. */
  const [allIds, setAllIds] = useState<string[]>([])
  const [moreCategories, setMoreCategories] = useState(false)
  const addButton = useRef<HTMLButtonElement>(null)
  const rail = useRail()
  const [params, setParams] = useSearchParams()
  const linkedAnswer = params.get("answer")
  const presses = useRef(0)
  const detail = rail.detail?.kind === "playbookAnswer" ? rail.detail : null
  const selectedId = detail && rail.open && rail.tab === "details" ? detail.answerId ?? null : null

  // View as: a different person starts from a closed list (what they have read differs).
  const lastViewer = useRef(viewer.id)
  useEffect(() => {
    if (lastViewer.current === viewer.id) return
    lastViewer.current = viewer.id
    setOpenIds([]); setAllIds([]); setStart(0); setLimit(QUESTIONS_PER_VIEW)
  }, [viewer.id])

  // Details posted or picked a question. Show its bounded page with that row open.
  const latest = useRef({ category, viewer })
  latest.current = { category, viewer }
  useEffect(() => {
    let frame = 0
    const onShow = (e: Event) => {
      const { questionId, answerId } = (e as CustomEvent<PlaybookShowDetail>).detail ?? {}
      const { category: cat, viewer: who } = latest.current
      // The event comes right after a dispatch: read the store as it is now, not as this page last rendered it.
      cancelAnimationFrame(frame)
      frame = requestAnimationFrame(() => {
        const now = getState()
        const q = liveQuestion(playbookOf(now), questionId)
        if (!q || playbookViewer(now).id !== who.id) return
        const all = questionsFor(now)
        const allIndex = all.findIndex(x => x.id === q.id)
        if (allIndex < 0) return
        const nextCat = cat === "all" && allIndex < QUESTIONS_PER_VIEW ? cat : q.category
        const index = (nextCat === "all" ? all : questionsFor(now, { category: nextCat })).findIndex(x => x.id === q.id)
        setCategory(nextCat)
        setStart(Math.floor(index / QUESTIONS_PER_VIEW) * QUESTIONS_PER_VIEW)
        setLimit(QUESTIONS_PER_VIEW)
        setOpenIds([q.id])
        setAllIds(answerId && answerSet(now, q.id).alternates.some(a => a.id === answerId) ? [q.id] : [])
        if (who.canMarkRead) dispatch(playbookDispatch({ kind: "markRead", questionId: q.id }))
      })
    }
    window.addEventListener(PLAYBOOK_SHOW, onShow)
    return () => {
      cancelAnimationFrame(frame)
      window.removeEventListener(PLAYBOOK_SHOW, onShow)
    }
  }, [dispatch, getState])

  const showDetail = rail.show
  useEffect(() => {
    if (!linkedAnswer) return
    // The shell closes the previous page's side panel on navigation. Open the linked answer after that reset.
    const frame = requestAnimationFrame(() => {
      const answer = playbookOf(getState()).answers.find(item => item.id === linkedAnswer)
      if (answer) {
        showInPlaybook({ questionId: answer.questionId, answerId: answer.id })
        showDetail({ kind: "playbookAnswer", questionId: answer.questionId, answerId: answer.id })
      }
      setParams(previous => { const next = new URLSearchParams(previous); next.delete("answer"); return next }, { replace: true })
    })
    return () => cancelAnimationFrame(frame)
  }, [linkedAnswer, getState, setParams, showDetail])

  const total = questionsFor(state).length
  const questions = questionsFor(state, { category: category === "all" ? null : category })
  const lastStart = Math.floor(Math.max(0, questions.length - 1) / QUESTIONS_PER_VIEW) * QUESTIONS_PER_VIEW
  const offset = Math.min(start, lastStart)
  const shown = questions.slice(offset, offset + limit)
  const more = Math.min(questions.length - offset - shown.length, QUESTIONS_PER_VIEW)
  const clubCategories = playbookOf(state).categories ?? []
  const clubSelected = clubCategories.some(c => c.id === category)
  const showClub = moreCategories || clubSelected

  const filter = (cat: string) => { setCategory(cat); setStart(0); setLimit(QUESTIONS_PER_VIEW) }
  const toggle = (id: string) => {
    if (openIds.includes(id)) {
      setOpenIds(openIds.filter(x => x !== id))
      // Collapsing the row of the answer in Details clears it too, so nothing stays selected out of sight.
      if (detail && liveQuestion(playbookOf(state), detail.questionId)?.id === id) rail.closeDetail()
      return
    }
    setOpenIds([...openIds, id])
    // A former officer only reads: nothing is written for them.
    if (viewer.canMarkRead && !isRead(state, viewer.id, id)) dispatch(playbookDispatch({ kind: "markRead", questionId: id }))
  }
  const deleteQuestion = (id: string) => {
    // The focus moves to the next row, else the previous one, else "Add experience".
    const i = shown.findIndex(q => q.id === id), next = shown[i + 1] ?? questions[offset + i - 1]
    dispatch(playbookDispatch({ kind: "deleteQuestion", questionId: id }))
    setOpenIds(ids => ids.filter(x => x !== id))
    if (detail && liveQuestion(playbookOf(state), detail.questionId)?.id === id) rail.closeDetail()
    focusSoon(() => (next ? rowButton(next.id) : null) ?? addButton.current)
  }
  const importStarter = () => {
    // Computed here, in the lazily loaded page, so the starter code stays out of the startup bundle; the reducer checks it.
    const add = starterPlaybook(state, playbookOf(state))
    dispatch(playbookDispatch({ kind: "importStarter", questions: add.questions, answers: add.answers }))
  }
  const openNew = () => { presses.current += 1; rail.show({ kind: "playbookNew", n: presses.current, ...(category === "all" ? {} : { category }) }) }
  const pick = (questionId: string, a: { id: string } | null) => {
    if (a && a.id === selectedId) { rail.closeDetail(); return }
    rail.show({ kind: "playbookAnswer", questionId, ...(a ? { answerId: a.id } : { compose: true }) })
  }
  const chip = (c: { id: string; label: string }) => <button key={c.id} type="button" aria-pressed={category === c.id} onClick={() => filter(c.id)}>{c.label}</button>

  return <>
    <PageHead path="/playbook" actions={<>
      {session?.playbookImport && session.test?.ownPersonId === state.viewerId && <PlaybookImportActions client={session.playbookImport}
        categories={categoriesOf(state)} questions={questionsFor(state).map(question => ({ id: question.id, label: question.text }))} />}
      {viewer.officer && total > 0 && <button ref={addButton} type="button" className="btn btn-primary small" onClick={openNew} data-testid="pb-add-open">+ Add experience</button>}
    </>} />
    {total === 0
      ? <section className="card pb-empty" data-testid="pb-empty">
        <p>No questions yet.</p>
        {viewer.officer && <div className="action-row">
          <button ref={addButton} type="button" className="btn btn-primary small" onClick={openNew} data-testid="pb-add-open">+ Add experience</button>
          {viewer.lead && <button type="button" className="btn small" onClick={importStarter}>Start from your handoff notes</button>}
        </div>}
      </section>
      : <section className="card pb-list" aria-label="Questions">
        {/* The selected chip changes only its background and colour, never its width, so no chip moves (Juanxi, 2026-11-26). */}
        <div className="seg pb-cats" role="group" aria-label="Category" data-testid="pb-cats">
          {[{ id: "all", label: "All" }, ...PLAYBOOK_CATEGORIES].map(chip)}
          {clubCategories.length > 0 && <button type="button" aria-expanded={showClub} onClick={() => {
            if (!showClub) { setMoreCategories(true); return }
            setMoreCategories(false)
            if (clubSelected) filter("all")
          }}>More</button>}
          {showClub && clubCategories.map(chip)}
        </div>
        {offset > 0 && <button type="button" className="btn small pb-show-more" onClick={() => { setStart(offset - QUESTIONS_PER_VIEW); setLimit(QUESTIONS_PER_VIEW) }}>Show previous {QUESTIONS_PER_VIEW}</button>}
        {shown.length
          ? <ul className="pb-questions">
            {shown.map(q => <QuestionRow key={q.id} q={q} viewer={viewer} read={isRead(state, viewer.id, q.id)} open={openIds.includes(q.id)} onToggle={() => toggle(q.id)} onDelete={() => deleteQuestion(q.id)}
              selectedId={selectedId} onPick={a => pick(q.id, a)} showAll={allIds.includes(q.id)} onShowAll={() => setAllIds(ids => [...ids, q.id])} />)}
          </ul>
          : <p className="empty">No questions here yet. <button type="button" className="link" onClick={() => filter("all")}>Show all</button></p>}
        {more > 0 && <button type="button" className="btn small pb-show-more" onClick={() => setLimit(limit + QUESTIONS_PER_VIEW)}>Show {more} more</button>}
      </section>}
  </>
}
