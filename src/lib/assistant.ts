import type { ChangeSet, DemoState, Node } from "../data/types"
import { AI_WAIT_MS, aiMiss, aiWaitMs, callApi, wasStopped, type AiMiss } from "./api"
import { commandContext, eventFields, GATHERING, humanEventDate, isSmallOp, namesEvent, parseCommand, parseTaskIntent, TASK_WORD, type CommandOp } from "./commands"
import { groundedAnswer, RULE_REFUSAL, type RuleAnswer } from "./ruleAnswers"
import { aiSnapshot, formSnapshot, knownDates } from "./aiContext"
import { sanitizeCards, type PlanPrefill, type TaskScope, type WireCard } from "./chatCards"
import { defaultTaskDue } from "../engine/taskDates"
import type { EventReview, ReviewRisk } from "./eventReview"
import { forecastFor, forecastQueue } from "../engine/forecast"
import { computeSchedule } from "../engine/schedule"
import { eventStrip } from "./today"
import { RULES } from "../data/rules"
import { canLead } from "../data/permissions"
import { isLead } from "../data/capabilities"
import type { PlaybookAskContext } from "./playbookAsk"

interface PolicyAnswer { inScope: boolean; answer: string; citations: string[]; model: string | null; provider?: string }

/** What the Ask panel shows. Cards are the "foundation" of the AI interaction (v1.1 plan, decision 1). */
export type ChatCard =
  | { kind: "text"; text: string }
  // `thinking`: the assistant is still reading the message; `ai`: what it filled in (only empty, untouched fields take it).
  | { kind: "form"; id: string; prefill: Partial<PlanPrefill>; date: string; done?: boolean; thinking?: boolean; ai?: Partial<PlanPrefill> }
  /** The new-task form (M2b). owners are person or role IDs; one task is made per person. */
  | { kind: "taskform"; id: string; title: string; owners: string[]; eventId: string | null; due: string; done?: boolean; changeSetId?: string; thinking?: boolean; ai?: { title: string; owners: string[]; eventId: string | null } }
  /** Move an event to a date the person typed. The rule engine recomputes every step after it. */
  | { kind: "eventdate"; eventId: string; date: string; done?: boolean }
  | { kind: "tasks"; title: string; nodeIds: string[]; remind?: boolean }
  | { kind: "changes"; changeSetId: string }
  | { kind: "applied"; changeSetId: string }
  /** The New event form created this event at once (Option A, 2026-11-28): its name, Open and Undo. */
  | { kind: "created"; changeSetId: string; eventId: string; name: string }
  | { kind: "nudge"; nodeId: string }
  | { kind: "rule"; question: string; answer: string; citations: string[]; inScope: boolean; label: string }
  /** The event review (M2b): risks for one new event; its suggested steps follow as a changes card. */
  | { kind: "review"; eventId: string; risks: ReviewRisk[]; label: string }
export interface ChatMsg { id: string; role: "user" | "assistant"; text?: string; cards?: ChatCard[]; source?: string }
/**
 * What Ask is looking at (the "Looking at: …" chip). A Playbook question (Ask AI on its row) also carries its structured context,
 * sent to /api/chat as `playbookQuestion` (docs/feedback-fix/PLAYBOOK_ASK_INTERFACE.md); `focus` itself stays kind, id and title.
 */
export type Focus =
  | { kind: "node" | "event" | "page" | "policy-source"; id: string; title: string }
  | { kind: "playbook-question"; id: string; title: string; playbookQuestion: PlaybookAskContext }
/**
 * `refine`: the assistant's reading of the same message, still on its way. The panel shows the reply at once and
 * lets the assistant fill in the form when it answers (ASU AIR can take tens of seconds; Juanxi wants speed).
 */
export interface Reply {
  cards: ChatCard[]; source: string; changeSet?: ChangeSet; autoSet?: ChangeSet; refine?: Promise<Reply | null>
  /** Filled in when `refine` settles to null after a failed request: why the AI had nothing, so the label stays honest. */
  refineMiss?: { why?: AiMiss | "stopped" }
}

/** FB-1: the label under a chat answer given from this browser because the person pressed Stop. */
export const STOPPED_SOURCE = "Platypus · stopped, quick answer from this browser"
/** FB-1: the label of a form left as it was filled from the person's words because they pressed Stop. */
export const STOPPED_FORM_SOURCE = "Platypus · AI stopped, filled from your words"

const uid = () => `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 7)}`
const canLeadAs = (s: DemoState, id: string) => isLead(s, id)

/**
 * A NEW gathering: a planning verb followed closely (at most three words) by a gathering word. Task words and
 * existing event names are checked separately (createIntent), so "Set up a task for the workshop" is a task and
 * "Plan the budget for Spring Speaker Night" is about an event that already exists.
 */
export const PLAN_RE = /\b(?:plan|organi[sz]e|host|throw|set up|put on|create|schedule|hold|run|arrange)\s+(?:(?:a|an|our|the|another|new|next|big|small|first)\s+)*(?:[\w'&-]+\s+){0,3}?(?:events?|night|dinner|workshop|mixer|panel|talk|social|meetup|meeting|party|fundraiser|lunch|breakfast|showcase|hackathon|session|conference|competition|trip|tour|visit|gala|banquet|festival|fair|tournament)\b|^plan (a |an )?(new )?event|策划|办.*活动/i
/**
 * Asking for a NEW gathering even though an existing event is named: "Plan an event about March 3 for networking night",
 * "Host another networking night". An indefinite article right after the verb, then a gathering word within two words.
 * "Plan a budget for Networking Night" does not match (a budget is not a gathering).
 */
const NEW_EVENT_RE = /\b(?:plan|organi[sz]e|host|throw|set up|put on|create|hold|run|arrange)\s+(?:a|an|another|one more)\s+(?:new\s+)?(?:[\w'&-]+\s+){0,2}?(?:events?|night|dinner|workshop|mixer|panel|talk|social|meetup|party|fundraiser|lunch|breakfast|showcase|hackathon|conference|competition|trip|tour|visit|gala|banquet|festival|fair|tournament)\b/i
/** Meeting one person is not an event (strategy §3). */
const MEET_ONE_RE = /\bmeet(?:ing)? with (?:our |the |my )?(?:advisor|adviser|sponsor|dean|professor|partner)\b/i
const BARE_EVENT = /^(?:plan|create|organi[sz]e|host|start)\s+(?:a\s+|an\s+)?(?:new\s+)?event[.!]?$/i
const BARE_TASK = /^(?:add|create|make|new|start)\s+(?:a\s+)?(?:new\s+)?task[.!]?$/i

/** Is the person making something new, and which kind? Task words win (strategy §3, step 1). */
export function createIntent(t: string, s: DemoState): "task" | "event" | null {
  if (parseTaskIntent(t, commandContext(s))) return "task"
  if (TASK_WORD.test(t)) return null
  // Naming an existing event usually means working on it ("Plan the budget for Spring Speaker Night"). It is still a new
  // event when the person says "a/an/another …", or gives a date that is not the named event's date ("Plan networking
  // night on March 3" while Networking Night is in November). Production 2026-11-07: the first case went to the AI,
  // which timed out, and the president got no form at all.
  if (namesEvent(t.toLowerCase(), commandContext(s)) && !newDespiteName(t, s)) return null
  // Repeating things and meeting one person are not one-time events; the assistant asks or makes a task.
  if (/\b(?:weekly|biweekly|monthly|every (?:week|month|day)|recurring)\b|每周|每月/i.test(t) || MEET_ONE_RE.test(t)) return null
  return PLAN_RE.test(t) ? "event" : null
}
function newDespiteName(t: string, s: DemoState): boolean {
  if (!PLAN_RE.test(t) || EVENT_DATE_RE.test(t.replace(/\bset up\b/gi, ""))) return false
  if (NEW_EVENT_RE.test(t)) return true
  const date = humanEventDate(t, s.today), lower = t.toLowerCase()
  return !!date && s.events.filter(e => lower.includes(e.name.toLowerCase())).every(e => e.date !== date)
}
/**
 * Reads like planning a new gathering without being one of the clear cases above (for example a weekly one). Used only
 * once the AI could not answer. A message about an existing event ("Plan the budget for Networking Night") is not one.
 */
const looksLikePlan = (t: string, s: DemoState) => PLAN_RE.test(t) && !TASK_WORD.test(t) && !MEET_ONE_RE.test(t) && !namesEvent(t.toLowerCase(), commandContext(s))
/**
 * The task list is deliberately an opt-in shortcut.  Do not infer it from broad phrases such as
 * "most important": those phrases are also natural when someone is weighing policy requirements.
 */
const TOP_TASK_RE = /\btop\s*\d*\s*tasks?\b|\b(?:my|our|team)\s+(?:tasks?|priorities)\b|\b(?:show|list)\s+(?:my|our|team)?\s*(?:tasks?|priorities)\b|(?:我的|团队的)?(?:任务|待办).*(?:前\s*\d+|优先)/i
/** A source or policy question must reach grounded policy retrieval before any UI shortcut. */
const POLICY_REFERENCE_RE = /\b(?:asu|rules?|polic(?:y|ies)|regulation|compliance|official\s+source|source|database|event\s+registry)\b|(?:规则|政策|法规|数据库|来源)/i
const NUDGE_RE = /\bneeds? a nudge\b|\bwho (needs|should).*(nudge|remind|push)|\bat risk\b|\bbehind\b|风险|催/i
const STUCK_RE = /\bstuck\b|\bblocked\b|\bneed(s)? help\b|卡住/i
const NEXT_RE = /\bup next\b|\bnext steps?\b|\bwhat'?s next\b|下一步/i
const OVERLOAD_RE = /\boverload|\bworkload\b|\btoo much\b|\bbusiest\b|工作量/i
const PARTNER_RE = /\bpartners?\b.*\b(touch|contact|reach)|\bneeds? a touch\b|\bwho should (we|i) (contact|call|email)\b|联系/i
const REMIND_RE = /^(remind|nudge|ping|chase)\b/i
const MISSING_RE = /\bwhat'?s missing\b|\bready to submit\b|\bmissing in (this|the) (request|application)\b/i
const DUE_WEEK_RE = /\bdue this week\b|\bdue in the next (?:7|seven) days\b/i
const PLAYBOOK_SUMMARY_RE = /\bsummari[sz]e\b.*\banswers?\b/i
const READ_FIRST_RE = /\bread first\b/i
const HANDOVER_STEPS_RE = /\b(?:handover|handoff) steps?\b/i
const WEEKONE_RE = /\bweek one\b|\bfirst week\b|\bnew officer\b|新干部|交接/i
const DATES_RE = /\bhow (are|do) (deadlines|dates).*(calculat|work|set)|\bwhy (this|that) date\b/i
const STEP_RE = /\babout this step\b|\bexplain this (step|task)\b|\bwhat should happen next\b/i
const EVENT_DATE_RE = /\b(?:change|move|reschedule|push|shift|set|update)\b.*\b(?:date|event|it|to)\b|改.*(?:日期|时间)|推迟|延期到/i
export const RULE_Q_RE = /\?\s*$|^(can|may|do|does|is|are|what|when|how|which|should|must)\b/i

const SYNONYMS: [RegExp, string[]][] = [
  [/outside cater|caterer|catering|food exception/i, ["R06"]], [/aramark|sun devil dining|memorial union/i, ["R05"]],
  [/homemade|home-made|bake|potluck/i, ["R08"]], [/permit|cook on site|prepared on site|grill/i, ["R07"]],
  [/raffle|drawing|lottery/i, ["R15"]], [/advisor|university rep/i, ["R02"]], [/final exam|finals/i, ["R13"]],
  [/contract|sign/i, ["R14"]], [/speaker|performer|sap\b/i, ["R10"]], [/register|registry|ritm/i, ["R01", "R04"]],
  [/room|space|mazevo|book/i, ["R03"]], [/reimburs|amazon|invoice|purchase/i, ["R11"]], [/meal|\$25|per person/i, ["R12"]],
  [/usg.*(food|service)|(food|service).*usg/i, ["R09"]], [/transition|new officers?|re-?register|handbook/i, ["R16"]],
]
/** Deterministic rule lookup for when AI is off or unavailable. It only selects rule IDs. */
export function keywordRules(q: string): string[] {
  const hits = SYNONYMS.filter(([re]) => re.test(q)).flatMap(([, ids]) => ids)
  return [...new Set(hits)].slice(0, 3)
}

/** The event form from the person's own words, without AI: name, size, food, speaker. Dates only from their text. */
function planDefaults(text: string, s: DemoState): { prefill: Partial<PlanPrefill>; date: string } {
  const m = text.trim().match(/^(?:(?:i want to|i'd like to|we want to|let's|lets|please)\s+)?(?:plan|organi[sz]e|host|throw|set up|put on|create|schedule|hold|run|arrange)\s+(?:(?:a|an|our|the|new|another)\s+)*(?:event\s*[:：]?\s*)?(?:for\s+(?:(?:a|an|our|the|new)\s+)*)?(.+?)(?:\s+(?:on|for|with|at|in|next|this|by)\s+|[,.;]|$)/i)
  const raw = m?.[1]?.trim() ?? ""
  const generic = !raw || /^(?:a |an )?(?:new )?event$/i.test(raw) || raw.length > 60 || !GATHERING.test(raw)
  // "…an event, name Jared Byrne Fireside Chat, December 12…", "called X", "titled X", or a quoted name.
  const said = text.match(/\b(?:name(?:d)?|called|titled|title)\s*(?:is\s*)?[:：]?\s*["“]?([^,;."”\n]{3,80}?)["”]?\s*(?:[,;.\n]|\s+on\s+|$)/i)?.[1] ?? text.match(/["“]([^"”]{3,80})["”]/)?.[1]
  // "Plan an event about March 3 for networking night with 50 people": the name follows "for".
  const forName = text.match(/\bfor\s+(?:(?:a|an|our|the|another|new)\s+)*((?:[\w'&-]+\s+){0,3}?(?:night|dinner|workshop|mixer|panel|talk|social|meetup|party|fundraiser|lunch|breakfast|showcase|hackathon|conference|competition|trip|tour|gala|banquet|festival|fair|tournament))\b/i)?.[1]
  const own = !generic ? raw : forName && !/^\d/.test(forName) ? forName : ""
  const name = said?.trim() || (own ? own[0].toUpperCase() + own.slice(1) : "")
  // A start time is not a date the engine uses; it goes into Details so it is not lost.
  const time = text.match(/\b(\d{1,2}(?::\d{2})?\s*(?:am|pm|a\.m\.|p\.m\.))/i)?.[1]
  return { prefill: { ...eventFields(text), name, ...(time ? { details: `Starts at ${time.toUpperCase().replace(/\s+/, " ")}.` } : {}) }, date: humanEventDate(text, s.today) }
}

/**
 * "+ New event" (FB-5): the same event form a "Plan …" message gets, with every field empty. No AI reads anything;
 * the person fills it in and the usual draft, approval and plan check follow.
 */
export function newEventForm(): Extract<ChatCard, { kind: "form" }> {
  return { kind: "form", id: uid(), prefill: {}, date: "" }
}

/** The task form from the person's own words, without AI. */
function taskDefaults(text: string, s: DemoState, _focus: Focus | null): Extract<ChatCard, { kind: "taskform" }> {
  const t = parseTaskIntent(text, commandContext(s))
  // Forms create administrative tasks only. Event work is adjusted through a reviewed
  // change so its schedule continues to be owned by the event rule engine.
  return { kind: "taskform", id: uid(), title: t?.title ?? "", owners: [...(t?.ownerIds ?? []), ...(t?.roleIds ?? [])], eventId: null, due: humanEventDate(text, s.today) || defaultTaskDue(s) }
}

function rankMine(s: DemoState, personId: string, limit: number): Node[] {
  const forecast = forecastFor(s)
  const mine = s.nodes.filter(n => n.ownerId === personId && n.status !== "done")
  const score = (n: Node) => [(n.clubDeadline ?? "9999") < s.today ? 0 : 1, forecast.nodes[n.id]?.probability ?? 1, n.latestStart ?? "9999"] as const
  return mine.sort((a, b) => {
    const x = score(a), y = score(b)
    return x[0] - y[0] || x[1] - y[1] || String(x[2]).localeCompare(String(y[2]))
  }).slice(0, limit)
}

export function taskList(s: DemoState, viewerId: string, scope: TaskScope, limit: number, focusEventId?: string): { title: string; nodes: Node[]; remind?: boolean } {
  const forecast = forecastFor(s)
  if (scope === "risk") {
    const pool = focusEventId ? s.nodes.filter(n => n.eventId === focusEventId && n.status !== "done" && (forecast.nodes[n.id]?.probability ?? 1) < .8).sort((a, b) => forecast.nodes[a.id].probability - forecast.nodes[b.id].probability).slice(0, limit) : forecastQueue(s, forecast)
    return { title: focusEventId ? "At risk in this event" : "Needs a reminder", nodes: pool, remind: true }
  }
  if (scope === "stuck") return { title: "Stuck or waiting", nodes: s.nodes.filter(n => n.status === "blocked" || n.status === "waiting").slice(0, limit), remind: true }
  if (scope === "team") return { title: "Team priorities", nodes: s.nodes.filter(n => n.status !== "done").sort((a, b) => (forecast.nodes[a.id]?.probability ?? 1) - (forecast.nodes[b.id]?.probability ?? 1) || (a.latestStart ?? "9999").localeCompare(b.latestStart ?? "9999")).slice(0, limit), remind: true }
  const nodes = rankMine(s, viewerId, limit)
  return { title: `Your top ${nodes.length}`, nodes }
}

const textCard = (text: string): ChatCard => ({ kind: "text", text })
const tasksCard = (s: DemoState, viewerId: string, scope: TaskScope, limit: number, focusEventId?: string): ChatCard => {
  const t = taskList(s, viewerId, scope, limit, focusEventId)
  const lead = canLeadAs(s, viewerId)
  // Only the president or VP prepares reminders, so others see the same at-risk list without the word.
  return { kind: "tasks", title: !lead && scope === "risk" && !focusEventId ? "At risk" : t.title, nodeIds: t.nodes.map(n => n.id), remind: t.remind && lead }
}

/** The local answers that load with their first question (assistantLocal.ts), outside the startup bundle. */
const local = () => import("./assistantLocal")

/**
 * The Playbook question a message asks (playbookAskMatch.ts, loaded on first use), as an Ask focus. A message the app reads as a
 * change (assign, add a task, ...) is never matched: it keeps its own path.
 */
async function matchedPlaybook(t: string, s: DemoState): Promise<Extract<Focus, { kind: "playbook-question" }> | null> {
  if (parseCommand(t, commandContext(s)).some(op => op.op !== "answer_question")) return null
  const match = (await import("./playbookAskMatch")).matchPlaybookAsk(s, t)
  return match ? { kind: "playbook-question", id: match.questionId, title: match.question, playbookQuestion: match } : null
}

async function ruleReply(question: string, s: DemoState, signal?: AbortSignal, alreadyAsked = false): Promise<Reply> {
  let answer: Pick<RuleAnswer, "inScope" | "answer" | "citations" | "model" | "provider">, label: string
  // The AI answered but found no checked source: say so, instead of calling the AI unavailable (2026-12-12).
  let noSource = false
  try {
    if (!s.aiEnabled || alreadyAsked) throw new Error("Use the local rule book")
    // A question that names a rule-book id (R01–R16) keeps its deterministic renderer. Everything else is searched in the
    // 64-record policy archive on the server; detailed text never enters the browser bundle. (Until 2026-12-12 a keyword such as
    // "purchase" also sent a question to the 16-rule book, so "Who can submit purchase requests?" never reached the archive.)
    if (/\bR\d{2}\b/i.test(question)) {
      const r = await callApi<RuleAnswer>("/ask", { question }, aiWaitMs(), signal)
      answer = groundedAnswer({ ...r, confidence: 1 }, r.model, r.provider)
    } else {
      const r = await callApi<PolicyAnswer>("/policy-answer", { question }, aiWaitMs(), signal)
      if (!r.inScope || !r.answer || !r.citations.length) { noSource = true; throw new Error("No grounded policy answer") }
      answer = r
    }
    label = `AI checked policy sources · ${answer.provider ?? "provider"}`
  } catch {
    const ids = keywordRules(question)
    answer = groundedAnswer({ inScope: ids.length > 0, confidence: 1, citations: ids }, null)
    label = !s.aiEnabled ? "Matched by keywords · AI off" : signal?.aborted ? "Matched by keywords · AI stopped" : noSource ? "Matched by keywords · AI found no checked source" : "Matched by keywords · AI unavailable"
  }
  return { cards: [{ kind: "rule", question, answer: answer.answer, citations: answer.citations, inScope: answer.inScope, label }], source: label }
}

function draftSet(sentence: string, ops: CommandOp[], source: string): ChangeSet {
  return { id: `change-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`, sentence, ops, status: "pending", source }
}

/** Small edits apply at once (with Undo); bigger ones become a change set to review (Juanxi, 2026-10-23). */
function splitChanges(sentence: string, ops: CommandOp[], source: string): { cards: ChatCard[]; changeSet?: ChangeSet; autoSet?: ChangeSet } {
  const small = ops.filter(isSmallOp), big = ops.filter(o => !isSmallOp(o))
  const autoSet = small.length ? draftSet(sentence, small, source) : undefined
  const changeSet = big.length ? { ...draftSet(sentence, big, source), id: `change-${Date.now()}-${Math.random().toString(36).slice(2, 6)}b` } : undefined
  return { cards: [...(autoSet ? [{ kind: "applied", changeSetId: autoSet.id } as ChatCard] : []), ...(changeSet ? [{ kind: "changes", changeSetId: changeSet.id } as ChatCard] : [])], changeSet, autoSet }
}

/** Turn checked wire cards into panel cards (tasks are ranked here, change sets drafted for review). */
function fromWire(cards: WireCard[], text: string, s: DemoState, viewerId: string, source: string, focus: Focus | null): Reply {
  const out: ChatCard[] = []
  let changeSet: ChangeSet | undefined, autoSet: ChangeSet | undefined
  for (const c of cards) {
    if (c.kind === "text") out.push(textCard(c.text))
    if (c.kind === "form" && c.intent === "plan_event") out.push({ kind: "form", id: uid(), prefill: c.prefill, date: humanEventDate(text, s.today) })
    if (c.kind === "form" && c.intent === "add_task") out.push({ kind: "taskform", id: uid(), title: c.prefill.title, owners: c.prefill.owners, eventId: c.prefill.eventId, due: humanEventDate(text, s.today) || defaultTaskDue(s) })
    if (c.kind === "tasks") out.push(tasksCard(s, viewerId, c.scope, c.limit, focus?.kind === "event" ? focus.id : undefined))
    if (c.kind === "nudge") out.push({ kind: "nudge", nodeId: c.nodeId })
    if (c.kind === "rule" && c.answer) out.push({ kind: "rule", question: text, answer: c.answer, citations: c.citations, inScope: c.inScope, label: `${source} · checked policy sources` })
    else if (c.kind === "rule") { const a = groundedAnswer({ inScope: c.inScope, confidence: 1, citations: c.citations }, null); out.push({ kind: "rule", question: text, answer: a.answer, citations: a.citations, inScope: a.inScope, label: source }) }
    if (c.kind === "changes" && !changeSet && !autoSet) { const r = splitChanges(text, c.ops, source); changeSet = r.changeSet; autoSet = r.autoSet; out.push(...r.cards) }
  }
  return { cards: out, source, changeSet, autoSet }
}

const HELP = "I can rank your top tasks, add a task, plan an event, draft a reminder, or check an ASU rule."

/**
 * The browser waits at most aiWaitMs() for an AI answer: the server's budget (26 s by default, /api/health) plus 4 s,
 * or 30 s (AI_WAIT_MS) until the budget is known. There is no second try from the browser: a retry would make the person
 * wait another half minute (production 2026-11-07). FB-1: the person can stop waiting at any time (Stop / `signal`).
 */
export { AI_WAIT_MS, aiWaitMs }

/**
 * One /api/chat round. Returns null when the reply had no usable card, or (unless `rethrow`) when the request failed;
 * `miss.why` then says whether it ran out of time or the service was unavailable.
 * `purpose: "form"`: the form is already showing, so only the club, roles, people and events are sent (formSnapshot).
 */
async function aiReply(t: string, s: DemoState, viewerId: string, focus: Focus | null, page: string, history: ChatMsg[], opts: { rethrow?: boolean; purpose?: "form"; miss?: { why?: AiMiss | "stopped" }; signal?: AbortSignal } = {}): Promise<Reply | null> {
  const snap = aiSnapshot(s)
  const data = opts.purpose === "form" ? formSnapshot(snap) : snap
  try {
    // The club's Playbook questions closest to the message (clubKnowledge.ts, loaded on first use). A server in server mode reads
    // the club's own Playbook instead and ignores these.
    const playbookHits = opts.purpose === "form" ? [] : (await import("./clubKnowledge")).searchPlaybook(s, focus?.kind === "playbook-question" ? `${t}\n${focus.playbookQuestion?.question ?? ""}` : t)
    const r = await callApi<{ cards: unknown; source: string; model?: string; provider?: string; sources?: { policyIds?: unknown; dates?: unknown } }>("/chat", {
      message: t, page, focus: focus && { kind: focus.kind, id: focus.id, title: focus.title }, context: commandContext(s), data, ...(opts.purpose ? { purpose: opts.purpose } : {}),
      ...(playbookHits.length ? { playbookHits } : {}),
      // The Playbook question's context, as data for the assistant (a future AI harness answers from it; see PLAYBOOK_ASK_INTERFACE.md).
      ...(focus?.kind === "playbook-question" && opts.purpose !== "form" ? { playbookQuestion: focus.playbookQuestion } : {}),
      history: history.slice(-6).map(m => ({ role: m.role, text: m.text ?? m.cards?.map(c => c.kind === "text" ? c.text : c.kind).join(" ") ?? "" })),
    }, aiWaitMs(), opts.signal)
    const strings = (v: unknown) => Array.isArray(v) ? v.filter((x): x is string => typeof x === "string").slice(0, 200) : []
    const checked = sanitizeCards(r.cards, commandContext(s), knownDates(data), { policyIds: new Set(strings(r.sources?.policyIds)), dates: new Set(strings(r.sources?.dates)) })
    const cards = opts.purpose === "form" ? checked.filter(card => card.kind === "form" || card.kind === "text") : checked
    const label = r.source === "ai" ? `AI draft${r.model ? ` · ${r.model}` : ""}` : "Platypus"
    return cards.length ? fromWire(cards, t, s, viewerId, label, focus ?? null) : null
  } catch (e) {
    if (opts.miss) opts.miss.why = wasStopped(e) ? "stopped" : aiMiss(e)
    if (opts.rethrow) throw e
    return null
  }
}

/** The event form from the person's own words, for when the AI could not answer a message that reads like planning. */
function localPlanReply(t: string, s: DemoState, why: AiMiss | "off" | "stopped"): Reply {
  const { prefill, date } = planDefaults(t, s)
  if (why === "stopped") return { cards: [textCard("You stopped the AI, so I filled in the event form from your words."), { kind: "form", id: uid(), prefill, date }], source: STOPPED_FORM_SOURCE }
  const lead = why === "off" ? "AI is off, so I filled in the event form from your words." : why === "timeout" ? "The AI didn't answer in time, so I filled in the event form from your words." : "The AI is unavailable right now, so I filled in the event form from your words."
  return {
    cards: [textCard(lead), { kind: "form", id: uid(), prefill, date }],
    source: why === "off" ? "Platypus · AI off" : why === "timeout" ? "Platypus · AI didn't answer in time, filled from your words" : "Platypus · AI unavailable, filled from your words",
  }
}

/**
 * Answer one message. Clear requests are answered by the app itself (no AI needed); anything else goes to
 * /api/chat when AI is on. Every AI reply is re-checked by sanitizeCards() before it is shown.
 */
export async function respond(text: string, s: DemoState, viewerId: string, focus: Focus | null, page: string, history: ChatMsg[], signal?: AbortSignal): Promise<Reply> {
  const t = text.trim()
  if (focus?.kind === "policy-source") return (await local()).selectedPolicyReply(t, focus.id, s.aiEnabled, signal)
  const focusNode = focus?.kind === "node" ? s.nodes.find(n => n.id === focus.id) : undefined
  const focusEvent = focus?.kind === "event" ? s.events.find(e => e.id === focus.id) : focusNode?.eventId ? s.events.find(e => e.id === focusNode.eventId) : undefined
  const limit = Math.max(1, Math.min(10, Number(t.match(/\b(\d{1,2})\b/)?.[1] ?? 5)))

  // Making something new (M2b): the assistant reads the whole message and fills the form; the app's own
  // grammar answers only a bare "new event"/"new task", or when AI is off or unavailable.
  // The form appears at once from the person's own words; the assistant then reads the whole message and fills in
  // what is still empty (or, if it reads the message differently, says so in a new message).
  const intent = createIntent(t, s)
  if (intent) {
    const refineMiss: { why?: AiMiss | "stopped" } = {}
    const refine = s.aiEnabled && !BARE_EVENT.test(t) && !BARE_TASK.test(t) ? aiReply(t, s, viewerId, focus, page, history, { purpose: "form", miss: refineMiss, signal }) : undefined
    const source = !s.aiEnabled ? "Platypus · AI off" : refine ? "Platypus · AI is reading your message" : "Platypus"
    const extra = refine ? { refine, refineMiss } : {}
    if (intent === "task") {
      const card = { ...taskDefaults(t, s, focus), thinking: !!refine }
      return { cards: [textCard(card.title ? "Check the owner and due date." : "What's the task, and who owns it?"), card], source, ...extra }
    }
    const { prefill, date } = planDefaults(t, s)
    return { cards: [textCard("Fill in what's missing."), { kind: "form", id: uid(), prefill, date, thinking: !!refine }], source, ...extra }
  }
  // "Move the event to Jan 30 2027": a date the person typed, applied by a person, recomputed by the rule engine.
  const moved = EVENT_DATE_RE.test(t) ? humanEventDate(t, s.today) : ""
  if (moved) {
    const named = s.events.find(e => t.toLowerCase().includes(e.name.toLowerCase()))
    const ev = named ?? focusEvent ?? s.events.at(-1)
    if (ev) return { cards: [{ kind: "eventdate", eventId: ev.id, date: moved }], source: "Your date" }
  }
  if (STEP_RE.test(t) && focusNode) {
    const p = computeSchedule(s).nodes[focusNode.id]
    const up = s.nodes.filter(n => focusNode.dependsOn.includes(n.id) && n.status !== "done")
    const lines = [focusNode.why || "This step supports the club plan.", up.length ? `It waits for: ${up.map(n => n.title).join("; ")}.` : "Nothing upstream is blocking it.", p?.issues.find(i => i.severity !== "info")?.text].filter(Boolean)
    return { cards: [textCard(lines.join(" ")), { kind: "tasks", title: "This step", nodeIds: [focusNode.id], remind: canLeadAs(s, viewerId) && focusNode.status !== "done" }], source: "Platypus" }
  }
  // Asked from a Playbook question (Ask AI on its row): the message goes to /api/chat first, with the question's context as
  // `playbookQuestion`, so the assistant sees the club's answers. With AI off, or when the AI has nothing, the usual answers below
  // apply unchanged (a rule question still gets the rule book's keyword answer).
  // A question that matches one in the club's Playbook or the ASU community library (typed, or put here by Ask AI on a community
  // row) gets that question's answers too, so the AI answers from the Playbook rather than only the rule book (2026-12-12).
  const playbookFocus = focus?.kind === "playbook-question" ? focus : s.aiEnabled ? await matchedPlaybook(t, s) : null
  const askedPlaybook = !!playbookFocus && s.aiEnabled
  let miss: AiMiss | undefined
  if (askedPlaybook) {
    try {
      const ai = await aiReply(t, s, viewerId, playbookFocus, page, history, { rethrow: true, signal })
      if (ai?.cards.length) return ai
    } catch (e) {
      if (wasStopped(e)) return { cards: [textCard(`Stopped. ${HELP}`)], source: STOPPED_SOURCE }
      miss = aiMiss(e)
    }
  }
  /**
   * A rule question (AI harness, Juanxi 2026-12-12: "the AI must search the rules file and the club's other data"). With AI on, the
   * assistant answers first: /api/chat gives it the policy archive passages and Playbook questions that match the message, beside
   * the club data. The rule book answers only when the AI has no answer (then the policy archive search) or cannot be reached (then
   * the keyword rule book). Before 2026-12-12 these questions went to the rule book alone, which never saw the club's data.
   */
  const ruleAnswer = async (): Promise<Reply> => {
    if (!s.aiEnabled || askedPlaybook) return ruleReply(t, s, signal, askedPlaybook)
    try {
      const ai = await aiReply(t, s, viewerId, focus, page, history, { rethrow: true, signal })
      return ai?.cards.length ? ai : ruleReply(t, s, signal)
    } catch {
      // Stopped or unreachable: the keyword rule book answers at once, labelled with why (FB-1).
      return ruleReply(t, s, signal, true)
    }
  }
  // A policy/source question has precedence over shortcuts. This prevents "top three rules" from
  // incorrectly becoming the user's top-five task table.
  if (POLICY_REFERENCE_RE.test(t)) return ruleAnswer()
  if (TOP_TASK_RE.test(t)) return { cards: [tasksCard(s, viewerId, /team|club|everyone/i.test(t) ? "team" : "mine", limit)], source: "Ranked by risk, then start date" }
  if (STUCK_RE.test(t)) return { cards: [tasksCard(s, viewerId, "stuck", limit)], source: "Platypus" }
  if (NUDGE_RE.test(t)) return { cards: [tasksCard(s, viewerId, "risk", 3, focusEvent?.id)], source: "Forecast" }
  if (DUE_WEEK_RE.test(t)) return { cards: [(await local()).dueThisWeek(s, viewerId)], source: "Rule engine dates" }
  if (PLAYBOOK_SUMMARY_RE.test(t)) return { cards: [(await local()).playbookSummary(t, s)], source: "Playbook" }
  if (READ_FIRST_RE.test(t)) return { cards: [(await local()).playbookReadFirst(t, s, viewerId)], source: "Playbook" }
  // With no event in view, "Who is up next?" reads the next upcoming event (a chip on Events must not end in a refusal).
  const nextEvent = focusEvent ?? s.events.filter(e => e.date >= s.today).sort((a, b) => a.date.localeCompare(b.date) || a.id.localeCompare(b.id))[0]
  if (NEXT_RE.test(t) && nextEvent) return { cards: [{ kind: "tasks", title: `Next in ${nextEvent.name}`, nodeIds: eventStrip(s.nodes.filter(n => n.eventId === nextEvent.id)).map(n => n.id), remind: canLeadAs(s, viewerId) }], source: "Platypus" }
  if (OVERLOAD_RE.test(t)) return { cards: [(await local()).overloadAnswer(s)], source: "Workload" }
  if (PARTNER_RE.test(t)) return { cards: [(await local()).partnersDue(s)], source: "Partners" }
  if (MISSING_RE.test(t)) {
    const card = (await local()).fundingMissing(s, focusEvent?.id)
    if (card) return { cards: [card], source: "Pre-submission check" }
  }
  // A new officer's first week is the five-step handover now (2026-11-29, decision 3 retired the first-week list).
  if (HANDOVER_STEPS_RE.test(t) || WEEKONE_RE.test(t)) return { cards: [(await local()).handoverStepsAnswer()], source: "Handover steps" }
  if (DATES_RE.test(t)) return { cards: [textCard(`Dates work back from the ASU deadline: ${s.org.settings.clubBufferBusinessDays} days early for the club, each officer's extra days, and ASU holidays.`)], source: "Rule engine" }
  if (REMIND_RE.test(t)) {
    const lower = t.toLowerCase()
    const person = s.people.find(p => lower.includes(p.name.split(" ")[0].toLowerCase()))
    const words = lower.replace(REMIND_RE, "").split(/\W+/).filter(w => w.length > 3 && !["about", "their", "please"].includes(w))
    const candidates = s.nodes.filter(n => n.status !== "done" && n.ownerId && (!person || n.ownerId === person.id)).map(n => ({ n, score: words.filter(w => n.title.toLowerCase().includes(w)).length })).sort((a, b) => b.score - a.score)
    const pick = candidates[0]?.score ? candidates[0].n : focusNode && focusNode.status !== "done" ? focusNode : undefined
    if (pick) return { cards: [{ kind: "nudge", nodeId: pick.id }], source: "Platypus" }
  }
  const ops = parseCommand(t, commandContext(s))
  if (ops.length && ops.every(o => o.op === "answer_question") || RULE_Q_RE.test(t)) return ruleAnswer()
  if (ops.length && !ops.some(o => o.op === "answer_question")) {
    const source = s.aiEnabled ? "Platypus" : "Platypus · AI off"
    return { ...splitChanges(t, ops, source), source }
  }
  if (s.aiEnabled && !askedPlaybook) {
    try {
      const ai = await aiReply(t, s, viewerId, focus, page, history, { rethrow: true, signal })
      if (ai?.cards.length) return ai
    } catch (e) {
      // FB-1: the person pressed Stop. Answer from this browser at once; the AI's answer can no longer arrive.
      if (wasStopped(e)) return looksLikePlan(t, s) ? localPlanReply(t, s, "stopped") : { cards: [textCard(`Stopped. ${HELP}`)], source: STOPPED_SOURCE }
      miss = aiMiss(e)
    }
  }
  // Planning something must never end in a dead end. Dates in the fallback form come only from the person's words.
  if ((miss || !s.aiEnabled) && looksLikePlan(t, s)) return localPlanReply(t, s, miss ?? "off")
  if (miss) return miss === "timeout"
    ? { cards: [textCard(`The AI didn't answer in time. ${HELP}`)], source: "Local fallback · AI didn't answer in time" }
    : { cards: [textCard(`The AI service is unavailable right now. ${HELP}`)], source: "Local fallback · server unavailable" }
  if (RULE_Q_RE.test(t)) return { cards: [{ kind: "rule", question: t, answer: RULE_REFUSAL, citations: [], inScope: false, label: "Matched by keywords · AI off" }], source: "Rule book" }
  return { cards: [textCard(s.aiEnabled ? `I couldn't safely match that. ${HELP}` : `AI is off, so I can only handle set requests. ${HELP}`)], source: "Platypus" }
}

/**
 * Review a newly approved event (M2b): the assistant reads the playbook's steps plus everything the organizer
 * wrote and suggests risks; it never adds steps. Without AI, the rule engine's own warnings are shown instead.
 */
export async function reviewEvent(s: DemoState, eventId: string, signal?: AbortSignal): Promise<Reply> {
  // The review checks load with the first review, outside the startup bundle.
  const { checkReview, localReview, reviewPayload } = await import("./eventReview")
  const p = reviewPayload(s, eventId)
  if (!p) return { cards: [textCard("That event is no longer in the plan.")], source: "Platypus" }
  let review: EventReview, label: string
  if (s.aiEnabled) {
    try {
      const r = await callApi<{ risks: unknown; tasks: unknown; model?: string }>("/event/review", { eventId, data: p, context: commandContext(s) }, aiWaitMs(), signal)
      review = checkReview(r, s, eventId)
      label = `AI review${r.model ? ` · ${r.model}` : ""}`
    } catch (e) { review = localReview(s, eventId); label = wasStopped(e) ? "Rule engine check · AI stopped" : aiMiss(e) === "timeout" ? "Rule engine check · AI didn't answer in time" : "Rule engine check · AI unavailable" }
  } else { review = localReview(s, eventId); label = "Rule engine check · AI off" }
  const cards: ChatCard[] = [{ kind: "review", eventId, risks: review.risks, label }]
  let changeSet: ChangeSet | undefined
  if (review.tasks.length) {
    changeSet = draftSet(`Suggested steps for ${p.event.name}`, review.tasks, label)
    cards.push(textCard(`${review.tasks.length === 1 ? "One step" : `${review.tasks.length} steps`} the playbook didn't include. Add the ones you want:`), { kind: "changes", changeSetId: changeSet.id })
  }
  return { cards, source: label, changeSet }
}

/**
 * Suggestion chips for the Ask panel, chosen by page and by role (audit C7). Each one is answered by the app itself
 * (respond's local shortcuts), so a chip never ends in "I couldn't match that", with AI on or off. Only the president
 * or vice president can prepare reminders (canLead, as in ReminderComposer), so only they get the reminder chip.
 */
const REMINDER_CHIP = "Who needs a reminder?"
const DUE_CHIP = "What's due this week?"
/** The five-step handover (2026-11-29) replaced the first-week list on Handoff, so its chip names the steps. */
const HANDOVER_CHIP = "What are the handover steps?"
const PLAYBOOK_CHIPS = ["Can members bring homemade food?", "Summarize the funding answers", "What should a new treasurer read first?"]
const PAGE_SUGGESTIONS: Record<string, { lead: string[]; member: string[] }> = {
  "/": { lead: [REMINDER_CHIP, DUE_CHIP, "Plan a new event"], member: [DUE_CHIP, "What are my top 5 tasks?", "Plan a new event"] },
  "/events": { lead: ["What is at risk in this event?", "Who is up next?", "Plan a new event"], member: ["What is at risk in this event?", "Who is up next?", "Plan a new event"] },
  "/tasks": { lead: ["Add a task", "What are my top 5 tasks?", "What is stuck?"], member: ["Add a task", "What are my top 5 tasks?", "What is stuck?"] },
  "/team": { lead: ["Who is overloaded?", REMINDER_CHIP, "What is stuck?"], member: ["Who is overloaded?", "What is stuck?", DUE_CHIP] },
  "/playbook": { lead: PLAYBOOK_CHIPS, member: PLAYBOOK_CHIPS },
  "/handoff": { lead: [HANDOVER_CHIP, "What should a new treasurer read first?", REMINDER_CHIP], member: [HANDOVER_CHIP, "What should a new treasurer read first?", DUE_CHIP] },
  "/rules": { lead: ["Can we use an outside caterer?", "Can we run a raffle?", "Does the advisor need to attend?"], member: ["Can we use an outside caterer?", "Can we run a raffle?", "Does the advisor need to attend?"] },
  "/settings": { lead: ["How are deadlines calculated?", "Who is overloaded?", "What is stuck?"], member: ["How are deadlines calculated?", "Who is overloaded?", "What is stuck?"] },
}
/** The chips for this page and viewer; a sub-page (/handoff/<roleId>) gets its parent's, an unknown page the home page's. */
export function suggestionsFor(page: string, s: DemoState): string[] {
  const chips = PAGE_SUGGESTIONS[page] ?? PAGE_SUGGESTIONS[page.replace(/^(\/[^/]+)\/.*$/, "$1")] ?? PAGE_SUGGESTIONS["/"]
  return canLead(s) ? chips.lead : chips.member
}
export const ruleById = (id: string) => RULES.find(r => r.id === id)
