import type { ChangeSet, DemoState } from "../data/types"
import { commandContext, humanEventDate } from "./commands"
import { groundedAnswer } from "./ruleAnswers"
import { sanitizeCards, sourceKind, type SourceCheck, type WireCard } from "./chatCards"
import { policySourceById } from "../data/policyCatalog"
import { defaultTaskDue } from "../engine/taskDates"
import { RULES } from "../data/rules"
import { splitChanges, tasksCard, textCard, uid, type AnswerSource, type ChatCard, type Focus, type Reply, type SourceLabels } from "./assistant"

/**
 * Checking an /api/chat reply and turning it into Ask panel cards (moved out of assistant.ts on 2026-12-12 so the startup bundle stays
 * under its budget). Loaded with the first AI reply. Every card is checked again here as on the server (sanitizeCards), and an answer
 * card keeps only the sources the server showed the AI, each with its name and link.
 */

/** An answer card's source ids as the person sees them: a name for each, and a link where the source has one. */
export function answerSources(ids: readonly string[], s: DemoState, check: SourceCheck, labels: SourceLabels): AnswerSource[] {
  return ids.flatMap((id): AnswerSource[] => {
    const kind = sourceKind(id, commandContext(s), check)
    if (kind === "policy") { const p = policySourceById(id)!; return [{ id, kind, label: p.officialName, href: p.sourceUrl ?? undefined }] }
    if (kind === "rule") { const r = RULES.find(x => x.id === id)!; return [{ id, kind, label: r.sources[0]?.label ?? r.short, href: r.sources[0]?.url }] }
    if (kind === "playbook") return [{ id, kind, label: labels.playbook.get(id) ?? "Playbook question" }]
    if (kind === "catering") { const c = labels.catering.get(id); return [{ id, kind, label: c?.label ?? "Catering planner", href: c?.url ?? undefined }] }
    if (kind === "task") return [{ id, kind, label: s.nodes.find(n => n.id === id)?.title ?? "Task" }]
    if (kind === "event") return [{ id, kind, label: s.events.find(e => e.id === id)?.name ?? "Event" }]
    return []
  })
}

/** Turn checked wire cards into panel cards (tasks are ranked here, change sets drafted for review, never applied). */
function fromWire(cards: WireCard[], text: string, s: DemoState, viewerId: string, source: string, focus: Focus | null, check: SourceCheck = { policyIds: new Set(), dates: new Set() }, labels: SourceLabels = { playbook: new Map(), catering: new Map() }): Reply {
  const out: ChatCard[] = []
  let changeSet: ChangeSet | undefined
  for (const c of cards) {
    if (c.kind === "text") out.push(textCard(c.text))
    if (c.kind === "form" && c.intent === "plan_event") out.push({ kind: "form", id: uid(), prefill: c.prefill, date: humanEventDate(text, s.today) })
    if (c.kind === "form" && c.intent === "add_task") out.push({ kind: "taskform", id: uid(), title: c.prefill.title, owners: c.prefill.owners, eventId: c.prefill.eventId, due: humanEventDate(text, s.today) || defaultTaskDue(s) })
    if (c.kind === "tasks") out.push(tasksCard(s, viewerId, c.scope, c.limit, focus?.kind === "event" ? focus.id : undefined))
    if (c.kind === "nudge") out.push({ kind: "nudge", nodeId: c.nodeId })
    if (c.kind === "answer") {
      const sources = answerSources(c.sources, s, check, labels)
      if (sources.length) out.push({ kind: "answer", question: text, conclusion: c.conclusion, points: c.points, closing: c.closing, sources, citations: sources.map(x => x.id), label: source })
    }
    if (c.kind === "rule" && c.answer) out.push({ kind: "rule", question: text, answer: c.answer, citations: c.citations, inScope: c.inScope, label: `${source} · checked policy sources` })
    else if (c.kind === "rule") { const a = groundedAnswer({ inScope: c.inScope, confidence: 1, citations: c.citations }, null); out.push({ kind: "rule", question: text, answer: a.answer, citations: a.citations, inScope: a.inScope, label: source }) }
    // Every change the AI proposes waits for Apply in one reviewed set; nothing it sends applies on its own (O-5, audit H-04).
    if (c.kind === "changes" && !changeSet) { const r = splitChanges(text, c.ops, source); changeSet = r.changeSet; out.push(...r.cards) }
  }
  return { cards: out, source, changeSet }
}

/** One /api/chat reply, checked: its cards as the panel shows them, or null when no card survived the checks. */
export function checkedReply(r: { cards: unknown; source: string; model?: string; sources?: { policyIds?: unknown; dates?: unknown; playbook?: unknown; catering?: unknown } }, t: string, s: DemoState, viewerId: string, focus: Focus | null, allowedDates: Set<string>, purpose?: "form"): Reply | null {
  const strings = (v: unknown) => Array.isArray(v) ? v.filter((x): x is string => typeof x === "string").slice(0, 200) : []
  // The names of the Playbook questions and catering records the AI was shown: short text, checked and capped like any reply.
  const named = (v: unknown) => (Array.isArray(v) ? v : []).slice(0, 20).flatMap(x => {
    const o = x && typeof x === "object" ? x as Record<string, unknown> : {}
    const id = typeof o.id === "string" ? o.id.slice(0, 120) : "", label = typeof o.label === "string" ? o.label.trim().slice(0, 160) : ""
    const url = typeof o.url === "string" && /^https:\/\//.test(o.url) ? o.url.slice(0, 400) : null
    return id && label ? [{ id, label, url }] : []
  })
  const playbook = named(r.sources?.playbook), catering = named(r.sources?.catering)
  const check: SourceCheck = { policyIds: new Set(strings(r.sources?.policyIds)), dates: new Set(strings(r.sources?.dates)), playbookIds: new Set(playbook.map(x => x.id)), cateringIds: new Set(catering.map(x => x.id)) }
  const checked = sanitizeCards(r.cards, commandContext(s), allowedDates, check)
  const cards = purpose === "form" ? checked.filter(card => card.kind === "form" || card.kind === "text") : checked
  const label = r.source === "ai" ? `AI draft${r.model ? ` · ${r.model}` : ""}` : "Platypus"
  const labels: SourceLabels = { playbook: new Map(playbook.map(x => [x.id, x.label])), catering: new Map(catering.map(x => [x.id, { label: x.label, url: x.url }])) }
  return cards.length ? fromWire(cards, t, s, viewerId, label, focus, check, labels) : null
}
