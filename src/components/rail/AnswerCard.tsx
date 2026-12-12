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
  if (source.href) return <a className="btn small" data-source-id={source.id} href={source.href} target="_blank" rel="noreferrer">{source.label} ↗</a>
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
    ? <button type="button" className="btn small" data-source-id={source.id} onClick={open}>{what}: {source.label}</button>
    : <span className="small muted" data-source-id={source.id}>{source.label} · source saved</span>
}

function Layout({ conclusion, points, closing, sources, children }: { conclusion: string; points: string[]; closing: string; sources: AnswerSource[]; children?: React.ReactNode }) {
  return <>
    <p className="answer-conclusion"><b>{conclusion}</b></p>
    {points.length > 0 && <ul className="answer-points">{points.map((p, i) => <li key={i}>{p}</li>)}</ul>}
    <p className="answer-closing small">{closing}</p>
    {sources.length > 0 && <div className="answer-sources">
      <span className="small muted">{sources.length === 1 ? "Source" : `Sources (${sources.length})`}</span>
      <div className="action-row">{sources.map(s => <SourceLink key={s.id} source={s} />)}</div>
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
