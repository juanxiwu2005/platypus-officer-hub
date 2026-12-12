import { useNavigate } from "react-router-dom"
import type { AnswerSource, ChatCard } from "../../lib/assistant"
import { ruleById } from "../../lib/assistant"
import { DEFAULT_CLOSING, sentences } from "../../lib/chatCards"
import { policySourceById } from "../../data/policyCatalog"
import { distinctSources, withSourceNames } from "../../lib/sourceNames"
import { Feedback } from "../Feedback"
import { useRail } from "./RailContext"
import { showInPlaybook } from "../playbook/shared"

/**
 * An answer in the Ask panel, in one shape (Juanxi 2026-12-12): the conclusion in one sentence, the points behind it, a closing on
 * what it may miss, and a link for every source it used. AI answers (kind "answer") arrive in this shape; a rule-book or policy
 * answer (kind "rule") is laid out the same way from its own text. Loaded on first use, outside the startup bundle.
 */
type Card = Extract<ChatCard, { kind: "answer" | "rule" }>

function SourceLink({ source }: { source: AnswerSource }) {
  const rail = useRail()
  const navigate = useNavigate()
  // Sources read as links, not buttons (Juanxi 2026-12-12): underlined text in the link colour.
  if (source.href) return <a className="answer-source-link" data-source-id={source.id} href={source.href} target="_blank" rel="noreferrer">{source.label} ↗</a>
  const open = () => {
    if (source.kind === "task") rail.show({ kind: "task", id: source.id })
    else if (source.kind === "event") navigate(`/events?event=${encodeURIComponent(source.id)}`)
    else if (source.kind === "playbook") {
      navigate("/playbook")
      // The Playbook page listens once it has mounted; on the Playbook already, the first call shows it.
      showInPlaybook({ questionId: source.id })
      window.setTimeout(() => showInPlaybook({ questionId: source.id }), 300)
    }
  }
  const what = source.kind === "task" ? "Task" : source.kind === "event" ? "Event" : source.kind === "playbook" ? "Playbook" : "Source"
  return source.kind === "task" || source.kind === "event" || source.kind === "playbook"
    ? <button type="button" className="answer-source-link" data-source-id={source.id} onClick={open}>{what}: {source.label}</button>
    : <span className="small muted" data-source-id={source.id}>{source.label} · source saved</span>
}

/**
 * The friendly opening before the conclusion (Juanxi 2026-12-12: "Oh, I checked three results, and here's what we found…"). The
 * app writes it, so the count always matches the sources listed under the answer.
 */
export function answerLead(count: number, conclusion: string): string {
  if (/[\u3400-\u9fff]/.test(conclusion)) return count === 1 ? "我查了 1 个来源，结论是：" : `我查了 ${count} 个来源，结论是：`
  return count === 1 ? "I checked one source, and here's what I found: " : `I checked ${count} sources, and here's what I found: `
}

function Layout({ conclusion, points, closing, sources, children }: { conclusion: string; points: string[]; closing: string; sources: AnswerSource[]; children?: React.ReactNode }) {
  // One font for the whole answer, as in a chat reply: only the conclusion is bold; the closing is body text, not small print.
  return <>
    <p className="answer-conclusion">{sources.length > 0 && <span className="answer-lead">{answerLead(sources.length, conclusion)}</span>}<b>{conclusion}</b></p>
    {points.length > 0 && <ul className="answer-points">{points.map((p, i) => <li key={i}>{p}</li>)}</ul>}
    <p className="answer-closing">{closing}</p>
    {sources.length > 0 && <div className="answer-sources">
      <span className="answer-sources-title">{sources.length === 1 ? "Source" : `Sources (${sources.length})`}</span>
      <ul className="answer-source-list">{sources.map(s => <li key={s.id}><SourceLink source={s} /></li>)}</ul>
    </div>}
    {children}
  </>
}

export default function AnswerCard({ card }: { card: Card }) {
  if (card.kind === "answer") {
    return <div className="mini-card answer-card" data-testid="ai-answer">
      <Layout conclusion={card.conclusion} points={card.points} closing={card.closing} sources={card.sources}>
        <span className="ask-source">{card.label}</span>
        <Feedback id={`ask:${card.question}:${card.conclusion}`} text={[card.conclusion, ...card.points, card.closing].join(" ")} />
      </Layout>
    </div>
  }
  // Rule-book answers are written by the app, so their "[R06]" tags become names; AI-written archive answers stay as written.
  const named = distinctSources(card.citations), ruleBook = card.citations.every(id => ruleById(id))
  const text = ruleBook ? withSourceNames(card.answer) : card.answer
  const label = <span className="ask-source">{card.label}{named.length ? ` · ${named[0].name} checked ${policySourceById(named[0].id)?.extractedAt ?? ruleById(named[0].id)?.checkedOn}` : ""}</span>
  const feedback = <Feedback id={`ask:${card.question}:${card.answer}`} text={card.answer} />
  if (!card.inScope || !named.length) return <div className="mini-card" data-testid="rule-answer"><p className="pre-line">{text}</p>{label}{feedback}</div>
  const sources: AnswerSource[] = named.map(({ id, name }) => {
    const policy = policySourceById(id), rule = ruleById(id)
    return { id, kind: policy ? "policy" : "rule", label: name, href: policy?.sourceUrl ?? rule?.sources[0].url }
  })
  const [conclusion, ...points] = sentences(text)
  return <div className="mini-card answer-card" data-testid="rule-answer">
    <Layout conclusion={conclusion} points={points} closing={DEFAULT_CLOSING} sources={sources}>{label}{feedback}</Layout>
  </div>
}
