import { useEffect, useRef, useState } from "react"
import { useSearchParams } from "react-router-dom"
import { PageHead } from "../components/Page"
import { CommunityReview } from "../components/playbook/CommunityReview"
import { CommunityRow } from "../components/playbook/CommunityRow"
import { useCommunityLibrary, useCommunitySubmissions } from "../components/playbook/useCommunity"
import { PlaybookImportActions } from "../components/playbook/PlaybookImport"
import { QuestionRow } from "../components/playbook/QuestionRow"
import { categoriesOf, focusSoon, PLAYBOOK_SHOW, playbookDispatch, playbookViewer, rowButton, showInPlaybook, type PlaybookShowDetail } from "../components/playbook/shared"
import { useRail } from "../components/rail/RailContext"
import { communityQuestions, isScope, PLAYBOOK_SCOPES, readScope, saveScope, type CommunityQuestion, type PlaybookScope } from "../data/community"
import { answerSet, isRead, liveQuestion, PLAYBOOK_CATEGORIES, playbookOf, QUESTIONS_PER_VIEW, questionsFor } from "../data/playbook"
import { starterPlaybook } from "../data/playbookStarter"
import { useStore } from "../data/store"
import { useServerSession } from "../server/session"
import type { PlaybookQuestion } from "../data/types"
import "../styles/pb-01-playbook.css"
import "../styles/pb-05-community.css"

/** One row of the list: a club question or a read-only community one (src/data/community.ts). */
type Entry = { from: "club"; q: PlaybookQuestion } | { from: "community"; q: CommunityQuestion }

/**
 * Playbook (docs/feedback-fix/PLAYBOOK_P1_CONTRACT.md §3, redesigned 2026-11-26 §6): the club's question-first library, a compact
 * Q&A list. Every viewer sees every question (no role filter). A row opens in place to show at most one school rule, one club rule
 * and one tip, with the rest behind "N more". Its page head carries the "Experience | Handoff" switch (PageHead), which
 * replaced the former link line to Handoff (HANDOFF_PLACEMENT_CONTRACT.md §3).
 * Design A (Juanxi 2026-12-02): an answer opens in Details (source, last updated, helpful, reports, Edit, "This is wrong",
 * Delete), and the one "+ Add experience" opens the New question form there too. Collapsing a row clears the answer it showed.
 * Words stay bounded by design: at most QUESTIONS_PER_VIEW rows (each at most 100 characters and "New"), the seven universal
 * category chips plus one "More" that reveals the club's own, and answers only inside an open row.
 * Community library (Juanxi 2026-12-11): the "Show" menu beside the actions picks the club's own questions, the ASU community's
 * (read-only, src/data/community.ts) or both; with both, the club's come first. Every visit starts at both until the viewer picks
 * another, then at their last pick (Juanxi 2026-12-12). An empty club can read the community Playbook.
 * The action buttons sit at the right of the head, with the "Show" menu on the left. On the server, approved club submissions join
 * the community, the President's marked answers are sent for review, and a community admin sees "Review submissions".
 */
export default function Playbook() {
  const { state, dispatch, getState } = useStore()
  const viewer = playbookViewer(state)
  const session = useServerSession()
  const community = useCommunityLibrary()
  useCommunitySubmissions(state, viewer.president, viewer.id)
  const [reviewOpen, setReviewOpen] = useState(false)
  const [category, setCategory] = useState<string>("all")
  const [scope, setScope] = useState<PlaybookScope>(() => readScope(state.viewerId))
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
  const linkedQuestion = params.get("question")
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
  const latest = useRef({ category, viewer, scope })
  latest.current = { category, viewer, scope }
  useEffect(() => {
    let frame = 0
    const onShow = (e: Event) => {
      const { questionId, answerId } = (e as CustomEvent<PlaybookShowDetail>).detail ?? {}
      const { category: cat, viewer: who, scope: where } = latest.current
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
        // Club questions come first in the list, so their index is the same with or without the community.
        if (where === "community") setScope("both")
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
    if (!linkedQuestion) return
    const clubQuestion = liveQuestion(playbookOf(getState()), linkedQuestion)
    const sharedIndex = community.questions.findIndex(question => question.id === linkedQuestion)
    if (!clubQuestion && sharedIndex < 0) return
    if (clubQuestion) showInPlaybook({ questionId: clubQuestion.id })
    else {
      setScope("community")
      setCategory("all")
      setStart(Math.floor(sharedIndex / QUESTIONS_PER_VIEW) * QUESTIONS_PER_VIEW)
      setLimit(QUESTIONS_PER_VIEW)
      setOpenIds([linkedQuestion])
      setAllIds([])
    }
    setParams(previous => { const next = new URLSearchParams(previous); next.delete("question"); return next }, { replace: true })
  }, [linkedQuestion, community.questions, getState, setParams])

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
  const catFilter = category === "all" ? null : category
  const clubQuestions = scope === "community" ? [] : questionsFor(state, { category: catFilter })
  const questions: Entry[] = [
    ...clubQuestions.map(q => ({ from: "club" as const, q })),
    ...(scope === "club" ? [] : communityQuestions(catFilter, community.questions).map(q => ({ from: "community" as const, q }))),
  ]
  const lastStart = Math.floor(Math.max(0, questions.length - 1) / QUESTIONS_PER_VIEW) * QUESTIONS_PER_VIEW
  const offset = Math.min(start, lastStart)
  const shown = questions.slice(offset, offset + limit)
  const more = Math.min(questions.length - offset - shown.length, QUESTIONS_PER_VIEW)
  const clubCategories = playbookOf(state).categories ?? []
  const clubSelected = clubCategories.some(c => c.id === category)
  const showClub = moreCategories || clubSelected

  const filter = (cat: string) => { setCategory(cat); setStart(0); setLimit(QUESTIONS_PER_VIEW) }
  const toggleCommunity = (id: string) => setOpenIds(ids => ids.includes(id) ? ids.filter(x => x !== id) : [...ids, id])
  const changeScope = (next: string) => {
    if (!isScope(next)) return
    setScope(next); saveScope(state.viewerId, next); setStart(0); setLimit(QUESTIONS_PER_VIEW)
  }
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
    const i = shown.findIndex(e => e.q.id === id), next = shown[i + 1] ?? questions[offset + i - 1]
    dispatch(playbookDispatch({ kind: "deleteQuestion", questionId: id }))
    setOpenIds(ids => ids.filter(x => x !== id))
    if (detail && liveQuestion(playbookOf(state), detail.questionId)?.id === id) rail.closeDetail()
    focusSoon(() => (next ? rowButton(next.q.id) : null) ?? addButton.current)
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

  const clubEmpty = total === 0
  return <>
    <PageHead path="/playbook" actions={<>
      <label className="pb-scope ctl-sm"><span>Show</span>
        <select data-testid="pb-scope" value={scope} onChange={e => changeScope(e.target.value)}>
          {PLAYBOOK_SCOPES.map(option => <option key={option.id} value={option.id}>{option.label}</option>)}
        </select>
      </label>
      <span className="pb-head-buttons">
      {community.admin && <button type="button" className="btn small" aria-expanded={reviewOpen} data-testid="pb-review-open"
        onClick={() => { if (!reviewOpen) void community.reload(); setReviewOpen(!reviewOpen) }}>Review submissions ({community.review.length})</button>}
      {viewer.officer && session?.playbookImport && session.test?.ownPersonId === state.viewerId && <PlaybookImportActions client={session.playbookImport}
        buttonLabel={clubEmpty ? "Start from your handoff notes" : "Import handoff"}
        categories={categoriesOf(state)} questions={questionsFor(state).map(question => ({ id: question.id, label: question.text }))} />}
      {viewer.officer && !clubEmpty && <button ref={addButton} type="button" className="btn btn-primary small" onClick={openNew} data-testid="pb-add-open">+ Add experience</button>}
      </span>
    </>} />
    {community.admin && reviewOpen && <CommunityReview items={community.review} decide={community.decide} />}
    {clubEmpty && <section className="card pb-empty" data-testid="pb-empty">
      <p>{session ? scope === "club" ? "Your club has not added a question yet." : "Your club has not added a question yet. Explore community questions below." : "No questions yet."}</p>
      {viewer.officer && <div className="action-row">
        <button ref={addButton} type="button" className="btn btn-primary small" onClick={openNew} data-testid="pb-add-open">+ Add experience</button>
        {!session && viewer.lead && <button type="button" className="btn small" onClick={importStarter}>Start from your handoff notes</button>}
      </div>}
    </section>}
    {(!clubEmpty || scope !== "club") && <section className="card pb-list" aria-label="Questions">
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
            {shown.map(({ from, q }) => from === "community"
              ? <CommunityRow key={q.id} q={q} open={openIds.includes(q.id)} onToggle={() => toggleCommunity(q.id)} />
              : <QuestionRow key={q.id} q={q} viewer={viewer} read={isRead(state, viewer.id, q.id)} open={openIds.includes(q.id)} onToggle={() => toggle(q.id)} onDelete={() => deleteQuestion(q.id)}
              selectedId={selectedId} onPick={a => pick(q.id, a)} showAll={allIds.includes(q.id)} onShowAll={() => setAllIds(ids => [...ids, q.id])} />)}
          </ul>
          : <p className="empty">No questions here yet. <button type="button" className="link" onClick={() => filter("all")}>Show all</button></p>}
        {more > 0 && <button type="button" className="btn small pb-show-more" onClick={() => setLimit(limit + QUESTIONS_PER_VIEW)}>Show {more} more</button>}
      </section>}
  </>
}
