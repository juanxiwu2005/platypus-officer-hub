import type { DemoState } from "../data/types"
import type { ChatCard, Reply } from "./assistant"
import { addDays, daysBetween } from "./dates"
import { answerSet, PLAYBOOK_CATEGORIES, playbookOf, questionsFor } from "../data/playbook"
import { officers } from "../data/permissions"
import { budgetFor } from "../engine/eventBudget"
import { workload } from "../engine/team"
import { visibleContacts } from "../data/crm"
import { checkPreflight, fundingApplicationPackage } from "./preflight"
import { HANDOVER_STEP_IDS, HANDOVER_STEP_TITLES } from "./handoverSteps"
import { policySourceById } from "../data/policyCatalog"
import { RULES } from "../data/rules"
import { aiMiss, aiWaitMs, ApiError, callApi } from "./api"
import { groundedAnswer, type RuleAnswer } from "./ruleAnswers"
import { keywordRules } from "./assistant"
import { stripDates } from "./chatCards"

/** Local Ask answers that respond (assistant.ts) imports on first use, so they stay out of the startup bundle. */
const textCard = (text: string): ChatCard => ({ kind: "text", text })

/** A catalog button supplies the selected record, independently of the wording in the Ask box. */
export async function selectedPolicyReply(question: string, sourceId: string, aiEnabled: boolean, signal?: AbortSignal): Promise<Reply> {
  const source = policySourceById(sourceId)
  if (!source) return { cards: [textCard("This policy source is no longer available. Choose a source from Rules.")], source: "Platypus" }
  let answer = source.whatItCovers
  let label = "Checked policy source"
  if (aiEnabled) {
    try {
      const result = await callApi<{ inScope: boolean; answer: string; citations: string[] }>("/policy-answer", { question, sourceId }, aiWaitMs(), signal)
      if (result?.inScope && typeof result.answer === "string" && result.answer.trim()
        && Array.isArray(result.citations) && result.citations.length === 1 && result.citations[0] === sourceId) {
        answer = stripDates(result.answer.trim())
        label = "AI checked this policy source"
      }
    } catch { /* The selected catalog summary and its source link are still available offline. */ }
  }
  if (sourceId === "ASU-R-010" || sourceId === "ASU-R-011") {
    const registryRule = RULES.find(rule => rule.id === "R01")!
    answer = `${answer}\nPlanning: ${registryRule.limit}. ${registryRule.note}`
  }
  return { cards: [{ kind: "rule", question, answer, citations: [sourceId], inScope: true, label }], source: label }
}

/** The viewer's open tasks whose Due date (the rule engine's club deadline) falls within the next 7 days, late ones included. */
export function dueThisWeek(s: DemoState, viewerId: string): ChatCard {
  const end = addDays(s.today, 7)
  const nodes = s.nodes.filter(n => n.ownerId === viewerId && n.status !== "done" && n.clubDeadline && n.clubDeadline <= end)
    .sort((a, b) => a.clubDeadline!.localeCompare(b.clubDeadline!) || a.id.localeCompare(b.id))
  return nodes.length ? { kind: "tasks", title: "Due this week", nodeIds: nodes.map(n => n.id) } : textCard("Nothing of yours is due in the next 7 days.")
}

const cut = (text: string, max = 140) => text.length > max ? `${text.slice(0, max - 1).trimEnd()}…` : text
const PLAYBOOK_LIST = 5

/** "Summarize the funding answers": each question in the named Playbook category with its best answer (club, then school rule, then tip). */
export function playbookSummary(t: string, s: DemoState): ChatCard {
  const lower = t.toLowerCase()
  const category = [...PLAYBOOK_CATEGORIES, ...(playbookOf(s).categories ?? [])].find(c => lower.includes(c.label.toLowerCase()) || lower.includes(c.id.toLowerCase()))
  const questions = questionsFor(s, { category: category?.id ?? null })
  const label = category?.label ?? "Playbook"
  if (!questions.length) return textCard(`No ${label} questions in the Playbook yet.`)
  const lines = questions.slice(0, PLAYBOOK_LIST).map((q, i) => {
    const a = answerSet(s, q.id), best = a.club ?? a.rule ?? a.experience
    return `${i + 1}. ${q.text} ${best ? cut(best.text) : "No answer yet."}`
  })
  const more = questions.length - PLAYBOOK_LIST
  return textCard([`${label}: ${questions.length} question${questions.length === 1 ? "" : "s"}.`, ...lines, ...(more > 0 ? [`${more} more on the Playbook page.`] : [])].join("\n"))
}

/** "What should a new treasurer read first?": the Playbook questions tagged for that role (the viewer's own when none is named), then those for everyone. */
export function playbookReadFirst(t: string, s: DemoState, viewerId: string): ChatCard {
  const lower = t.toLowerCase()
  const role = s.roles.find(r => lower.includes(r.displayName.toLowerCase())) ?? s.roles.find(r => r.id === s.people.find(p => p.id === viewerId)?.roleId)
  const all = questionsFor(s)
  const forRole = role ? all.filter(q => q.roleIds !== "all" && q.roleIds.includes(role.id)) : []
  const picks = [...forRole, ...all.filter(q => q.roleIds === "all")].slice(0, PLAYBOOK_LIST)
  if (!picks.length) return textCard("The Playbook has no questions yet.")
  return textCard([`Start with these${role ? ` for the ${role.displayName}` : ""}:`, ...picks.map((q, i) => `${i + 1}. ${q.text}`)].join("\n"))
}

/** "Who is overloaded?": the officers whose next two weeks need support, else who has the most work. */
export function overloadAnswer(s: DemoState): ChatCard {
  const rows = officers(s).map(p => ({ p, w: workload(s, p.id) })).sort((a, b) => b.w.load - a.w.load)
  const needingSupport = rows.filter(r => r.w.band === "Needs support")
  return textCard(needingSupport.length ? `${needingSupport.map(r => r.p.name.split(" ")[0]).join(", ")} could use help in the next two weeks.` : `No one needs support in the next two weeks. ${rows[0].p.name.split(" ")[0]} has the most work.`)
}

/** "Who needs a touch?": the partners past their contact interval. */
export function partnersDue(s: DemoState): ChatCard {
  const due = visibleContacts(s).filter(c => !c.lastContact || daysBetween(c.lastContact, s.today) >= c.cadenceDays)
  return textCard(due.length ? `Due for a touch: ${due.map(c => c.name).join(", ")}.` : "Every partner is within their contact interval.")
}

/** "What's missing in this request?": check the selected event's saved application inputs or budget defaults. */
export function fundingMissing(s: DemoState, eventId: string | undefined): ChatCard | undefined {
  const event = eventId ? s.events.find(item => item.id === eventId)
    : s.events.find(item => !item.archived && !item.cancelledOn && budgetFor(s, item).allocation)
  if (!event) return undefined
  const budget = budgetFor(s, event)
  if (!budget.allocation) return textCard(event.name + ": there is no funding application.")
  const r = checkPreflight(fundingApplicationPackage(event.headcount, budget.requestedForApplication, budget.allocation.application))
  return textCard(r.ready ? event.name + ": the checklist is complete. The office still reviews it." : event.name + " still needs: " + r.issues.map(i => i.text).join(" "))
}

/** "What are the handover steps?": the five steps in their fixed order; each opens when the one before it is done. */
export const handoverStepsAnswer = (): ChatCard => textCard([...HANDOVER_STEP_IDS.map((id, i) => `${i + 1}. ${HANDOVER_STEP_TITLES[id]}`), "Each step opens when the one before it is done."].join("\n"))

interface PolicyAnswer { inScope: boolean; answer: string; citations: string[]; model: string | null; provider?: string }

/**
 * Why the AI gave no answer, in words a person can act on (Juanxi 2026-12-12: "AI unavailable" told him nothing). A 403 is a club
 * whose data may not reach the AI yet; a 401 a sign-in that ran out; a 429 too many questions at once.
 */
export function aiRefusal(e: unknown): string {
  const status = e instanceof ApiError ? e.status : 0
  if (status === 401) return "sign in again to use AI"
  if (status === 403) return "AI can't read this club's data yet"
  // The public demo's limits (netlify/lib/demoAccess.mts) say which limit and when to try again.
  if (status === 429 && e instanceof ApiError && /^(demo limit|this demo visitor|the demo's)/.test(e.message)) return e.message
  if (status === 429) return "too many AI questions, try again in a minute"
  return aiMiss(e) === "timeout" ? "AI didn't answer in time" : "AI unavailable"
}

/** A rule question answered without the chat AI (loaded on first use with the other local answers, outside the startup bundle). */
export async function ruleReply(question: string, s: DemoState, signal?: AbortSignal, alreadyAsked = false, error?: unknown): Promise<Reply> {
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
    label = !s.aiEnabled ? "Matched by keywords · AI off" : signal?.aborted ? "Matched by keywords · AI stopped" : noSource ? "Matched by keywords · AI found no checked source" : `Matched by keywords · ${error === undefined ? "AI unavailable" : aiRefusal(error)}`
  }
  return { cards: [{ kind: "rule", question, answer: answer.answer, citations: answer.citations, inScope: answer.inScope, label }], source: label }
}
