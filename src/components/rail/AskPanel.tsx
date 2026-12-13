import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from "react"
import { useLocation } from "react-router-dom"
import { useStore, useViewer } from "../../data/store"
import { respond, reviewEvent, STOPPED_FORM_SOURCE, suggestionsFor, ruleById, type ChatCard, type ChatMsg, type Focus, type Reply } from "../../lib/assistant"
import { PAGES } from "../../routes"
import { fmtLong, fmtShort } from "../../lib/dates"
import { FINALS, findPeriod } from "../../engine/calendar"
import { NodePill } from "../ui"
import { useRail } from "./RailContext"
import { AppliedCard, ChangeCard } from "./ChangeCard"
import { Bts, BtsRow } from "../Bts"
import { OwnerPicker, ownersToPeople, TaskDueFields } from "./TaskFields"
import { canChangeEvent, eventBlocked } from "../../data/changeReview"
import { policySourceById } from "../../data/policyCatalog"
import { distinctSources, sourceName } from "../../lib/sourceNames"
import { answerSummary, emitUi } from "../../lib/uiLog"
import { readAiBudget } from "../../lib/api"
import { AiWait } from "../AiWait"
import { playbookAskContext } from "../../lib/playbookAsk"
import { useServerSession, type ServerSession } from "../../server/session"
import type { ChangeSet, DemoState } from "../../data/types"
import type { PlanResult } from "./PlanForm"
import { CHAT_KEY } from "../../lib/askStorage"

// The New event form and its "created" card load on demand (Option A): the startup bundle has no room for them.
const PlanFormCard = lazy(() => import("./PlanForm"))
const AnswerCard = lazy(() => import("./AnswerCard"))
const CreatedCard = lazy(() => import("./PlanForm").then(module => ({ default: module.CreatedCard })))
const loadingForm = <p className="small muted" data-testid="form-loading">Opening the form…</p>

function chatKey(session: ServerSession | null, viewerId: string): string | null {
  if (!session) return CHAT_KEY
  const scope = session.chatScope?.()
  return scope?.personId === viewerId ? `${CHAT_KEY}.${JSON.stringify([scope.accountId, scope.clubId, scope.personId])}` : null
}
const load = (key: string | null): ChatMsg[] => {
  if (!key) return []
  try { const v = JSON.parse(window.localStorage.getItem(key) ?? "[]"); return Array.isArray(v) ? settlePendingForms(v.slice(-60)) : [] } catch { return [] }
}
const save = (key: string | null, m: ChatMsg[]) => {
  try { if (key) window.localStorage.setItem(key, JSON.stringify(m.slice(-60))) } catch { /* storage unavailable */ }
}
const uid = () => `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`

/** What the wait card says while Ask works (2026-12-12): one short line at a time, chosen by the kind of message. */
const RULE_WORDS = /\?\s*$|\b(?:rule|polic|asu|usg|fund|budget|permit|allowed|approv|deadline|submit|register|reserv|food|alcohol|raffle|sponsor)|规则|政策|经费|报销|申请|可以吗/i
const PLAN_WORDS = /\b(?:plan|add|create|make|set up|schedule|host|assign|move|rename|mark|remind)\b|任务|活动|安排|提醒/i
const FOOD_WORDS = /\b(?:cater\w*|restaurants?|menus?|pizzas?|lunch|dinner|breakfast|meals?|vegan|vegetarian|halal)\b|吃|餐|披萨|套餐|外卖/i
function waitSteps(text: string): string[] {
  if (FOOD_WORDS.test(text)) return ["Platypus AI is reading your question…", "Platypus AI is checking restaurant menus and packages…", "Platypus AI is checking the ASU food rules…", "Platypus AI is writing the answer…"]
  if (PLAN_WORDS.test(text) && !/\?\s*$/.test(text)) return ["Platypus AI is reading your request…", "Platypus AI is checking your club's events and tasks…", "Platypus AI is getting it ready…"]
  if (RULE_WORDS.test(text)) return ["Platypus AI is reading your question…", "Platypus AI is checking the ASU rules…", "Platypus AI is looking through the Playbook…", "Platypus AI is reading your club's data…", "Platypus AI is writing the answer…"]
  return ["Platypus AI is reading your question…", "Platypus AI is reading your club's data…", "Platypus AI is writing the answer…"]
}

/**
 * Ask answers that outlive the panel (Juanxi, 2026-12-12: "switching pages cuts off the answer"). Moving to another page no
 * longer cancels a message. On a phone or tablet a new page closes the panel, so its request goes on here and the answer is
 * saved to the chat; a panel opened meanwhile shows the wait and picks the answer up. Stop ends these too.
 */
const background = new Map<string, Set<AbortController>>()
const discarded = new WeakSet<AbortController>()
const BACKGROUND_EVENT = "platypus:ask-background"
interface BackgroundNotice { key: string; answer?: ChatMsg }
const announceBackground = (key: string, answer?: ChatMsg) => window.dispatchEvent(new CustomEvent<BackgroundNotice>(BACKGROUND_EVENT, { detail: { key, answer } }))

const isForm = (card: ChatCard) => card.kind === "form" || card.kind === "taskform"
function settlePendingForms(messages: ChatMsg[]): ChatMsg[] {
  return messages.map(message => message?.cards?.some(card => isForm(card) && card.thinking) ? {
    ...message, source: STOPPED_FORM_SOURCE,
    cards: message.cards.map(card => isForm(card) ? { ...card, thinking: false } : card),
  } : message)
}

/** Store edits replace their target records, so an AI change must still refer to the records it read. */
function unchangedTargets(change: ChangeSet, before: DemoState, now: DemoState): boolean {
  return change.ops.every(op => {
    if ("nodeId" in op) {
      const node = before.nodes.find(n => n.id === op.nodeId)
      return !!node && now.nodes.find(n => n.id === op.nodeId) === node
    }
    if ("contactId" in op) {
      const contact = before.contacts.find(c => c.id === op.contactId)
      return !!contact && now.contacts.find(c => c.id === op.contactId) === contact
    }
    return false
  })
}

/** The Ask tab: the one AI conversation, available from every page (v1.1 decision 1). */
export function AskPanel() {
  const { state } = useStore()
  const session = useServerSession()
  const key = chatKey(session, state.viewerId)
  const ownsChat = useCallback((viewerId: string) => key === chatKey(session, viewerId), [key, session])
  return <AskConversation key={key ?? `temporary:${state.viewerId}`} storageKey={key} ownsChat={ownsChat} />
}

function AskConversation({ storageKey, ownsChat }: { storageKey: string | null; ownsChat: (viewerId: string) => boolean }) {
  const { state, dispatch, getState } = useStore()
  const { person } = useViewer()
  const rail = useRail()
  const location = useLocation()
  const [messages, setMessages] = useState<ChatMsg[]>(() => load(storageKey))
  // Messages that were already there when the panel opened do not animate; only ones added afterwards do (DX-17).
  const alreadyThere = useRef<ReadonlySet<string>>(new Set(messages.map(m => m.id)))
  const [text, setText] = useState("")
  const [busy, setBusy] = useState(false)
  const [focusOff, setFocusOff] = useState<string | null>(null)
  const list = useRef<HTMLDivElement>(null)
  const input = useRef<HTMLTextAreaElement>(null)
  // FB-1: every AI request still on its way (a message, the form's second look, a plan check) has a controller here, so
  // Stop can end them all at once. `waiting` drives the AiWait card; `owner` is the request that currently holds `busy`.
  const controllers = useRef(new Set<AbortController>())
  /** The controllers of typed or suggested messages: these carry on in the background when the panel closes. */
  const sends = useRef(new Set<AbortController>())
  const [backgroundWaiting, setBackgroundWaiting] = useState(() => storageKey ? background.get(storageKey)?.size ?? 0 : 0)
  const [waiting, setWaiting] = useState(0)
  const [steps, setSteps] = useState<string[] | undefined>(undefined)
  const [waitKey, setWaitKey] = useState(0)
  const owner = useRef<AbortController | null>(null)
  const mounted = useRef(true)
  const scopeVersion = useRef(0)
  const latestSend = useRef(0)
  const routeKey = useRef(location.key)
  routeKey.current = location.key
  const track = () => {
    const c = new AbortController()
    setWaitKey(k => k + 1) // the count starts again for the newest request
    controllers.current.add(c); setWaiting(controllers.current.size)
    return c
  }
  const untrack = (c: AbortController) => { if (controllers.current.delete(c)) setWaiting(controllers.current.size) }
  const abortRequests = useCallback(() => {
    const all = [...controllers.current]
    controllers.current.clear(); setWaiting(0)
    owner.current = null; setBusy(false)
    all.forEach(c => c.abort())
    // A message sent before the panel last closed is still waiting in the background: Stop ends it as well.
    const left = storageKey ? background.get(storageKey) : undefined
    if (storageKey && left) {
      background.delete(storageKey)
      left.forEach(c => c.abort())
      announceBackground(storageKey)
    }
  }, [storageKey])
  /** Stop leaves the local fallback available for this request. Leaving the view or resetting discards its result. */
  const invalidateRequests = useCallback(() => {
    scopeVersion.current += 1
    const waiting = storageKey ? background.get(storageKey) : undefined
    waiting?.forEach(c => discarded.add(c))
    if (!controllers.current.size && !waiting?.size) return
    abortRequests()
    setMessages(settlePendingForms)
  }, [abortRequests, storageKey])
  function stopAll() { abortRequests(); input.current?.focus() }
  /**
   * Whether a reply still belongs to the conversation that asked. A new viewer, club, demo link or AI setting discards it; a
   * new page does not (2026-12-12), except for an event's plan check (`routeBound`), which belongs to that event's page.
   * `background`: the answer may arrive after the panel closed; it is saved to the chat instead of shown.
   */
  function checkRequestScope(basis: DemoState, opts: { routeBound?: boolean; background?: boolean } = {}) {
    const version = scopeVersion.current, route = routeKey.current
    return () => {
      const now = getState()
      return (mounted.current || !!opts.background && !!storageKey) && ownsChat(basis.viewerId)
        && version === scopeVersion.current && (!opts.routeBound || route === routeKey.current)
        && now.viewerId === basis.viewerId && now.org.id === basis.org.id && now.aiEnabled === basis.aiEnabled
        && now.org.inviteCode === basis.org.inviteCode && now.demoLinkKey === basis.demoLinkKey
    }
  }

  const requestScope = JSON.stringify([state.viewerId, state.org.id, state.org.inviteCode, state.demoLinkKey, state.aiEnabled])
  const previousScope = useRef(requestScope)
  useEffect(() => {
    if (previousScope.current === requestScope) return
    previousScope.current = requestScope
    invalidateRequests()
  }, [requestScope, invalidateRequests])
  useEffect(() => save(storageKey, messages), [storageKey, messages])
  // FB-1: learn the server's AI time budget once, so the wait (and "can take up to N s") follows it.
  useEffect(() => { void readAiBudget() }, [])
  // An answer that arrived while the panel was closed was saved to the chat: show it, and keep the wait while one is still coming.
  useEffect(() => {
    const sync = (e: Event) => {
      const { key, answer } = (e as CustomEvent<BackgroundNotice>).detail
      if (key !== storageKey) return
      setBackgroundWaiting(background.get(key)?.size ?? 0)
      if (answer) setMessages(m => m.some(x => x.id === answer.id) ? m : [...m, answer])
    }
    window.addEventListener(BACKGROUND_EVENT, sync)
    return () => window.removeEventListener(BACKGROUND_EVENT, sync)
  }, [storageKey])
  useEffect(() => {
    const clear = () => { invalidateRequests(); setMessages([]) }
    window.addEventListener("platypus:reset", clear)
    return () => window.removeEventListener("platypus:reset", clear)
  }, [invalidateRequests])
  useEffect(() => { list.current?.scrollTo?.({ top: list.current.scrollHeight, behavior: "smooth" }) }, [messages.length, busy, waiting > 0])

  // A creation review belongs to the new event's route. Starting before that navigation commits would make
  // the route change cancel its own plan check. An in-place review, such as after moving an event, can start now.
  const review = rail.review
  const onReviewPage = location.pathname === "/events" && new URLSearchParams(location.search).get("event") === review?.eventId
  const toReview = review && (!review.waitForEventPage || onReviewPage) ? review.eventId : null
  const reviewing = useRef<{ eventId: string; controller: AbortController } | null>(null)
  useEffect(() => {
    mounted.current = true
    return () => {
      mounted.current = false
      reviewing.current = null
      // A message keeps going when the panel closes (its answer is saved to the chat); plan checks and form fills end here.
      const waiting = storageKey ? background.get(storageKey) ?? new Set<AbortController>() : null
      for (const controller of controllers.current) {
        if (waiting && sends.current.has(controller)) waiting.add(controller)
        else controller.abort()
      }
      controllers.current.clear()
      if (storageKey && waiting?.size) {
        background.set(storageKey, waiting)
        announceBackground(storageKey)
      }
    }
  }, [storageKey])
  useEffect(() => {
    if (!toReview || reviewing.current?.eventId === toReview || !state.events.some(e => e.id === toReview)) return
    setBusy(true)
    const ctrl = track()
    reviewing.current = { eventId: toReview, controller: ctrl }
    owner.current = ctrl
    const started = Date.now()
    const currentScope = checkRequestScope(state, { routeBound: true })
    setSteps(["Platypus AI is reading the new event…", "Platypus AI is checking the ASU rules…", "Platypus AI is listing what to watch…"])
    reviewEvent(state, toReview, ctrl.signal).then(reply => {
      if (!currentScope() || reviewing.current?.controller !== ctrl) return
      // After Stop the reply is the rule engine's own check (FB-1): logged as "stopped".
      emitUi("ui.answer", { ...answerSummary(reply, Date.now() - started), trigger: "plan-check", ...(ctrl.signal.aborted ? { answer: "stopped", fallback: true } : {}) })
      if (reply.changeSet) dispatch({ type: "draftChanges", changeSet: reply.changeSet })
      setMessages(m => [...m, { id: uid(), role: "assistant", cards: reply.cards, source: reply.source }])
    }).catch(() => {
      if (currentScope()) emitUi("ui.answer", { answer: "error", trigger: "plan-check", ms: Date.now() - started }, false)
    }).finally(() => {
      untrack(ctrl)
      if (!mounted.current) return
      if (reviewing.current?.controller === ctrl) { reviewing.current = null; rail.takeReview(toReview) }
      if (owner.current === ctrl) { owner.current = null; setBusy(false) }
    })
  }, [toReview, state])

  // A Playbook question's context lasts while its page is shown (Ask stays open across pages on a computer).
  const askContext = rail.askContext
  useEffect(() => { if (askContext && location.pathname !== "/playbook") rail.clearAskContext() }, [location.pathname, askContext])
  const focus: Focus | null = useMemo(() => {
    // Ask AI on a Playbook question: recomputed from the current state, so votes and edits since the click count; a question
    // deleted since then has no context.
    if (askContext && location.pathname === "/playbook") {
      const id = askContext.questionId
      const now = id.startsWith("asu-q-") || id.startsWith("shared-") ? askContext : playbookAskContext(state, id)
      if (now) return { kind: "playbook-question", id: now.questionId, title: now.question, playbookQuestion: now, selected: true }
    }
    const d = rail.detail
    if (d && (d.kind === "node" || d.kind === "task" || d.kind === "nudge")) { const n = state.nodes.find(x => x.id === d.id); if (n) return { kind: "node", id: n.id, title: n.title } }
    if (d?.kind === "funding") { const e = state.events.find(x => x.id === d.eventId); if (e) return { kind: "event", id: e.id, title: `${e.name} funding` } }
    if (location.pathname === "/events") {
      const e = state.events.find(x => x.id === new URLSearchParams(location.search).get("event")) ?? state.events[0]
      if (e) return { kind: "event", id: e.id, title: e.name }
    }
    // A sub-page (a role's handover at /handoff/<roleId>) is its parent page.
    const page = PAGES.find(p => p.path === location.pathname) ?? PAGES.find(p => p.path !== "/" && location.pathname.startsWith(`${p.path}/`))
    return page ? { kind: "page", id: page.path, title: page.label } : null
  }, [askContext, rail.detail, location.pathname, location.search, state.nodes, state.events, state.playbook, state.people])
  const activeFocus = focus && focusOff !== `${focus.kind}:${focus.id}` ? focus : null

  /** `via`: typed in the box, a suggestion chip, or a question sent from elsewhere ("Ask about this rule"). */
  async function send(raw: string, via: "typed" | "suggestion" | "handoff" = "typed", source?: Focus) {
    const t = raw.trim()
    if (!t || owner.current) return
    const basis = getState(), currentScope = checkRequestScope(basis, { background: true })
    const turn = ++latestSend.current
    const lookingAt = source ?? activeFocus
    const user: ChatMsg = { id: uid(), role: "user", text: t }
    setMessages(m => [...m, user]); setText(""); setBusy(true); setSteps(waitSteps(t))
    // Research log: the question (cut to 200 characters by the log) and, below, the KIND of answer — never the answer text.
    emitUi("ui.ask", { question: t, via, route: location.pathname, focus: lookingAt ? lookingAt.kind : null })
    const started = Date.now()
    const ctrl = track()
    sends.current.add(ctrl)
    owner.current = ctrl
    let refining = false
    /** The answer goes into the chat; when the panel closed while it was on its way, into the saved chat. */
    const deliver = (message: ChatMsg) => {
      if (mounted.current) setMessages(m => [...m, message])
      else if (storageKey) { save(storageKey, [...load(storageKey), message]); announceBackground(storageKey, message) }
    }
    try {
      const reply = await respond(t, basis, basis.viewerId, lookingAt, location.pathname, messages, ctrl.signal)
      if (!currentScope() || discarded.has(ctrl) || turn !== latestSend.current) return
      // After Stop the reply is the local answer (FB-1). Same kind of record, with answer "stopped".
      emitUi("ui.answer", ctrl.signal.aborted ? { ...answerSummary(reply, Date.now() - started), answer: "stopped", fallback: true } : answerSummary(reply, Date.now() - started))
      const staleChange = reply.autoSet && (ctrl.signal.aborted || !unchangedTargets(reply.autoSet, basis, getState()))
      if (reply.autoSet && !staleChange) dispatch({ type: "aiAutoApply", changeSet: reply.autoSet })
      if (reply.changeSet) dispatch({ type: "draftChanges", changeSet: reply.changeSet })
      const msgId = uid()
      const cards: ChatCard[] = staleChange
        ? [{ kind: "text", text: "This item changed while Ask was working. Check its current values and try again." }, ...reply.cards.filter(card => card.kind === "changes")]
        : reply.cards
      deliver({ id: msgId, role: "assistant", cards, source: reply.source })
      if (reply.refine && mounted.current) {
        // The form is showing; the AI's second look is still on its way and Stop can end it (the form stays as it is).
        refining = true
        // Why the AI had nothing: ran out of time, unavailable, stopped, or answered without a usable card ("empty").
        const miss = () => ctrl.signal.aborted ? "stopped" : reply.refineMiss?.why ?? "empty"
        void reply.refine.then(r => {
          if (!currentScope()) return
          if (ctrl.signal.aborted) r = null // never fill the form after Stop
          emitUi("ui.answer", r ? { ...answerSummary(r, Date.now() - started), refine: true } : { answer: miss(), refine: true, fallback: true, ms: Date.now() - started }); applyRefine(msgId, r, miss())
        }, () => {
          if (!currentScope()) return
          emitUi("ui.answer", { answer: ctrl.signal.aborted ? "stopped" : "unavailable", refine: true, fallback: true, ms: Date.now() - started })
          applyRefine(msgId, null, ctrl.signal.aborted ? "stopped" : "unavailable")
        }).finally(() => untrack(ctrl))
      }
    } catch {
      if (!currentScope() || discarded.has(ctrl) || turn !== latestSend.current) return
      emitUi("ui.answer", { answer: "error", ms: Date.now() - started }, false)
      deliver({ id: uid(), role: "assistant", cards: [{ kind: "text", text: "Something went wrong. Try again." }], source: "Platypus" })
    } finally {
      sends.current.delete(ctrl)
      if (storageKey) {
        const waiting = background.get(storageKey)
        if (waiting?.delete(ctrl)) {
          if (!waiting.size) background.delete(storageKey)
          announceBackground(storageKey)
        }
      }
      if (!refining) untrack(ctrl)
      if (owner.current === ctrl) { owner.current = null; setBusy(false) }
    }
  }

  // Questions sent from elsewhere ("Ask about this rule", "Ask AI about this step").
  useEffect(() => {
    const p = rail.pending
    if (!p) return
    rail.takePending()
    if (p.send) {
      const policy = p.policySourceId ? policySourceById(p.policySourceId) : null
      if (policy) invalidateRequests()
      void send(p.text, "handoff", policy ? { kind: "policy-source", id: policy.recordId, title: policy.officialName } : undefined)
    }
    else { setText(p.text); setTimeout(() => input.current?.focus(), 30) }
  }, [rail.pending?.n])


  /**
   * A background answer can fill untouched fields on the form belonging to this message.
   * A different card, or a form the person already submitted, cannot apply changes.
   */
  function applyRefine(msgId: string, refined: Reply | null, miss: "timeout" | "unavailable" | "stopped" | "empty" = "empty") {
    setMessages(messages => messages.map(message => {
      if (message.id !== msgId) return message
      const form = message.cards?.find(isForm)
      const aiCard = refined?.cards.find(card => card.kind === form?.kind)
      const source = !form?.done && aiCard ? refined?.source
        : miss === "timeout" ? "Platypus · AI didn't answer in time, filled from your words"
        : miss === "unavailable" ? "Platypus · AI unavailable, filled from your words"
        : miss === "stopped" ? STOPPED_FORM_SOURCE : "Platypus · AI had nothing to add, filled from your words"
      const cards = message.cards?.map(c => {
        if (c.kind === "form") return { ...c, thinking: false, ...(!c.done && aiCard?.kind === "form" ? { ai: aiCard.prefill } : {}) }
        if (c.kind === "taskform") return { ...c, thinking: false, ...(!c.done && aiCard?.kind === "taskform" ? { ai: { title: aiCard.title, owners: aiCard.owners, eventId: aiCard.eventId } } : {}) }
        return c
      })
      return { ...message, source, cards }
    }))
  }
  const patchCard = (msgId: string, cardIndex: number, card: ChatCard) => setMessages(m => m.map(x => x.id === msgId ? { ...x, cards: x.cards?.map((c, i) => i === cardIndex ? card : c) } : x))
  /**
   * New event (review option B, Juanxi 2026-11-28): Review event drafts the event, and the chat shows it in the change list,
   * where Create event makes it (with Open event and Undo). Nothing is saved before that press.
   */
  function planCreated(msgId: string, index: number, c: Extract<ChatCard, { kind: "form" }>, r: PlanResult) {
    patchCard(msgId, index, c)
    setMessages(m => [...m,
      { id: uid(), role: "user", text: r.summary },
      { id: uid(), role: "assistant", cards: [{ kind: "changes", changeSetId: r.changeSetId }], source: "Saved workflow" },
    ])
  }
  /** The task form creates at once, as the viewer, with Undo: one task per owner. Its one date is Due (FB-5): no buffer. */
  function submitTask(msgId: string, index: number, c: Extract<ChatCard, { kind: "taskform" }>) {
    const id = `tasks-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`
    const people = ownersToPeople(c.owners, state.people, state.roles)
    const tasks = (people.length ? people : [null]).map(ownerId => ({ title: c.title, ownerId, eventId: c.eventId }))
    dispatch({ type: "createTasks", id, sentence: c.title, tasks, date: c.due, buffered: false, source: "Your task form" })
    patchCard(msgId, index, { ...c, done: true, changeSetId: id })
  }
  const suggestions = suggestionsFor(location.pathname, state)
  // The same row sits with the greeting before the first message, and at the foot of the panel afterwards (never both).
  const suggestionRow = <div className="chips" aria-label="Suggestions">{suggestions.map(s => <button key={s} type="button" className="chip" onClick={() => send(s, "suggestion")} disabled={busy}>{s}</button>)}</div>

  return <section className="ask" aria-label="Ask Platypus" data-testid="ask-panel">
    <header className="ask-head">
      <b>Ask Platypus</b>
      {messages.length > 0 && <button type="button" className="btn btn-quiet small" onClick={() => { invalidateRequests(); setMessages([]) }}>New chat</button>}
    </header>
    {activeFocus && <div className="focus-chip" data-testid="focus-chip"><span>Looking at: {activeFocus.title}</span><button type="button" aria-label="Stop using this context" onClick={() => { if (activeFocus.kind === "playbook-question") rail.clearAskContext(); else setFocusOff(`${activeFocus.kind}:${activeFocus.id}`) }}>×</button></div>}
    {!messages.length && <div className="ask-welcome" data-testid="ask-welcome">
      <p className="ask-hello">Hi {person.name.split(" ")[0]}. Ask about this page or your tasks.</p>
      {suggestionRow}
    </div>}
    <div className={`ask-list${messages.length ? "" : " is-empty"}`} ref={list} aria-live="polite">
      {messages.map(m => m.role === "user"
        ? <div key={m.id} className={`bubble user${alreadyThere.current.has(m.id) ? "" : " is-new"}`}>{m.text}</div>
        : <div key={m.id} className={`bubble bot${alreadyThere.current.has(m.id) ? "" : " is-new"}`} data-testid="bot-reply">
          {m.cards?.map((c, i) => <CardView key={i} card={c} onPlan={(card, result) => planCreated(m.id, i, card, result)} onTask={card => submitTask(m.id, i, card)} onMoved={card => patchCard(m.id, i, card)} />)}
          {/* An answer card shows its own label (AI draft · model), so the message does not repeat it (Juanxi 2026-12-12). */}
          {m.source && !m.cards?.some(c => c.kind === "answer" || c.kind === "rule") && <span className="ask-source">{m.source}</span>}
        </div>)}
      {(waiting > 0 || backgroundWaiting > 0) && <AiWait key={waitKey} onStop={stopAll} stopTestId="ask-stop" steps={steps ?? waitSteps("")} />}
    </div>
    {messages.length > 0 && suggestionRow}
    <form className="ask-form" onSubmit={e => { e.preventDefault(); void send(text) }}>
      <textarea id="ask-input" ref={input} rows={2} maxLength={1000} value={text} placeholder="Ask a question or describe a task…" aria-label="Message Platypus"
        onChange={e => setText(e.target.value)} onKeyDown={e => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); void send(text) } }} />
      <button className="btn btn-primary" type="submit" disabled={busy || !text.trim()} aria-label="Send">Send</button>
    </form>
  </section>
}

function CardView({ card, onPlan, onTask, onMoved }: { card: ChatCard; onPlan: (c: Extract<ChatCard, { kind: "form" }>, result: PlanResult) => void; onTask: (c: Extract<ChatCard, { kind: "taskform" }>) => void; onMoved: (c: Extract<ChatCard, { kind: "eventdate" }>) => void }) {
  const { state } = useStore()
  const rail = useRail()
  switch (card.kind) {
    case "text": return <p className="card-text">{card.text}</p>
    case "tasks": {
      const nodes = card.nodeIds.map(id => state.nodes.find(n => n.id === id)).filter((n): n is NonNullable<typeof n> => !!n)
      return <div className="mini-card" data-testid="tasks-card">
        <b>{card.title}</b>
        {nodes.length ? <ol className="mini-list">{nodes.map(n => <li key={n.id}>
          <button type="button" className="row-btn" onClick={() => rail.show({ kind: "task", id: n.id })}>
            <span className="mini-title">{n.title}</span>
            <span className="mini-meta"><NodePill node={n} small />{n.clubDeadline && <span className="small muted">{fmtShort(n.clubDeadline)}</span>}</span>
          </button>
          {card.remind && n.ownerId && n.status !== "done" && <button type="button" className="btn small" onClick={() => rail.show({ kind: "nudge", id: n.id })}>Remind</button>}
        </li>)}</ol> : <p className="small muted">Nothing here right now.</p>}
      </div>
    }
    case "nudge": {
      const n = state.nodes.find(x => x.id === card.nodeId)
      const owner = state.people.find(p => p.id === n?.ownerId)
      if (!n || !owner) return <p className="small muted">That task is no longer open.</p>
      return <div className="mini-card"><b>Reminder for {owner.name.split(" ")[0]}</b><span className="small">{n.title}</span><button type="button" className="btn btn-primary small" onClick={() => rail.show({ kind: "nudge", id: n.id })}>Open the draft</button></div>
    }
    case "rule":
    case "answer": return <Suspense fallback={<p className="small muted">Loading the answer…</p>}><AnswerCard card={card} /></Suspense>
    case "changes": return <ChangeCard id={card.changeSetId} />
    case "applied": return <AppliedCard id={card.changeSetId} />
    case "form": return <Suspense fallback={loadingForm}><PlanFormCard card={card} onCreated={onPlan} /></Suspense>
    case "created": return <Suspense fallback={null}><CreatedCard card={card} /></Suspense>
    case "review": {
      const ev = state.events.find(e => e.id === card.eventId)
      return <div className="mini-card" data-testid="event-review">
        <b>Plan check{ev ? `: ${ev.name}` : ""}</b>
        {card.risks.length ? <ul className="review-risks">{card.risks.map((r, i) => <li key={i}>{r.text}{distinctSources(r.rules).map(({ id, name }) => { const rule = ruleById(id); return rule && <a key={id} className="small" data-source-id={id} href={rule.sources[0].url} target="_blank" rel="noreferrer"> {name} ↗</a> })}</li>)}</ul> : <p className="small">Nothing stands out beyond the playbook's steps.</p>}
        <BtsRow>
          {card.label.startsWith("AI") ? <Bts kind="ai" label={card.label}>The AI suggested these risks from the playbook plus what you wrote. Only rules in the rule book and dates the app already knows are kept.</Bts> : <Bts label={card.label}>No AI wrote this list. These are the rule engine's own warnings for the event, each tied to its rule where there is one.</Bts>}
          <Bts label="Rule engine">Every step date is computed by the rule engine; the AI never sets a date.</Bts>
        </BtsRow>
      </div>
    }
    case "eventdate": return <EventDateCard card={card} onDone={onMoved} />
    case "taskform": return card.done && card.changeSetId ? <AppliedCard id={card.changeSetId} /> : <TaskForm card={card} onDone={onTask} />
  }
}

/** The task form (M2b): name, owners as tags, and one date, Due (FB-5). */
function TaskForm({ card, onDone }: { card: Extract<ChatCard, { kind: "taskform" }>; onDone: (c: Extract<ChatCard, { kind: "taskform" }>) => void }) {
  const { state } = useStore()
  const [c, setC] = useState(card)
  const [error, setError] = useState("")
  const touched = useRef(new Set<string>())
  const edit = (patch: Partial<typeof c>) => { Object.keys(patch).forEach(k => touched.current.add(k)); setC(prev => ({ ...prev, ...patch })) }
  useEffect(() => {
    const ai = card.ai
    if (!ai) return
    setC(prev => ({
      ...prev,
      ...(ai.title && !touched.current.has("title") ? { title: ai.title } : {}),
      ...(ai.owners.length && !touched.current.has("owners") ? { owners: ai.owners } : {}),
    }))
  }, [card.ai])
  const people = ownersToPeople(c.owners, state.people, state.roles).filter(Boolean).length
  return <form className="mini-card plan-form" data-testid="task-form" autoComplete="off" onSubmit={e => {
    e.preventDefault()
    if (!c.title.trim()) return setError("Give the task a name.")
    if (!/^\d{4}-\d{2}-\d{2}$/.test(c.due) || c.due < state.today) return setError("Pick a due date from today on.")
    onDone({ ...c, title: c.title.trim(), thinking: false })
  }}>
    <b>New task</b>
    {card.thinking && <p className="small muted" data-testid="ai-reading">Reading…</p>}
    <label>Task name<input aria-label="Task name" name="platypus-task-title" autoComplete="off" value={c.title} maxLength={100} onChange={e => edit({ title: e.target.value })} placeholder="e.g. Order name tags" /></label>
    <OwnerPicker value={c.owners} onChange={owners => edit({ owners })} />
    {people > 1 && <p className="small muted">Makes {people} tasks, one per person.</p>}
    <TaskDueFields due={c.due} onDue={due => edit({ due })} />
    {error && <p className="small late-text" role="alert">{error}</p>}
    <button className="btn btn-primary" type="submit">{people > 1 ? `Create ${people} tasks` : "Create task"}</button>
  </form>
}

/**
 * Move an event to the date the person typed (M2b). The assistant never supplies this date; the rule engine
 * recomputes every step, and the plan is checked again.
 */
function EventDateCard({ card, onDone }: { card: Extract<ChatCard, { kind: "eventdate" }>; onDone: (c: Extract<ChatCard, { kind: "eventdate" }>) => void }) {
  const { state, dispatch } = useStore()
  const rail = useRail()
  const [eventId, setEventId] = useState(card.eventId)
  const [date, setDate] = useState(card.date)
  const [error, setError] = useState("")
  const ev = state.events.find(e => e.id === eventId)
  const allowed = canChangeEvent(state)
  if (card.done) return <div className="mini-card done"><b>{ev?.name ?? "Event"}</b><span className="small muted">Moved to {fmtLong(card.date)} · steps rescheduled</span></div>
  const finals = /^\d{4}-\d{2}-\d{2}$/.test(date) ? findPeriod(date, FINALS) : null
  return <form className="mini-card plan-form" data-testid="event-date" onSubmit={e => {
    e.preventDefault()
    if (!ev) return setError("Choose an event.")
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || date < state.today) return setError("Pick a date from today on.")
    dispatch({ type: "updateEvent", id: ev.id, patch: { date } })
    onDone({ ...card, eventId: ev.id, date, done: true })
    if (ev.workflowRun?.snapshot.kind !== "custom") rail.requestReview(ev.id)
  }}>
    <b>Move an event</b>
    <label>Event<select aria-label="Event" value={eventId} onChange={e => setEventId(e.target.value)}>{state.events.map(x => <option key={x.id} value={x.id}>{x.name}</option>)}</select></label>
    {ev && <p className="small muted">Now {fmtLong(ev.date)}.</p>}
    <label>New date<input type="date" aria-label="New date" value={date} min={state.today} onChange={e => setDate(e.target.value)} /></label>
    {finals && <p className="small late-text" role="alert">{fmtLong(date)} is during {finals.label}. ASU does not allow events then ({sourceName("R13")}).</p>}
    {!allowed && <p className="small muted">{eventBlocked(state, "change")}</p>}
    {error && <p className="small late-text" role="alert">{error}</p>}
    <button className="btn btn-primary" type="submit" disabled={!allowed}>Move event</button>
  </form>
}

