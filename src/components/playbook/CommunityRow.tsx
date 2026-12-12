import { policySourceById } from "../../data/policyCatalog"
import { authorOf, type CommunityAnswer, type CommunityQuestion } from "../../data/community"
import { sourceName } from "../../lib/sourceNames"
import { communityAskContext } from "../../lib/playbookAskMatch"
import { useRail } from "../rail/RailContext"
import { Chevron, KIND_LABEL, Spark } from "./shared"

/**
 * One question of the ASU community library (src/data/community.ts) in the Playbook list. It looks like a club's own row and opens
 * in place, but it is read-only: its answers are plain text with their source (the ASU rule book, the Platypus team or "An ASU
 * club" for an approved submission, never naming the club), so a club
 * cannot edit, vote on or delete them. A "Community" tag sets it apart when the list shows both.
 */
export function CommunityRow({ q, open, onToggle }: { q: CommunityQuestion; open: boolean; onToggle: () => void }) {
  const rail = useRail()
  const headId = `pb-q-${q.id}`
  return <li className={`pb-q pb-q-community${open ? " is-open" : ""}`} data-testid="pb-community-question" data-question-id={q.id}>
    <div className="pb-q-head">
      <button type="button" className="pb-q-btn" id={headId} data-log-name="Playbook community question" aria-expanded={open} aria-controls={open ? `${headId}-answers` : undefined} onClick={onToggle}>
        <span className="pb-q-text">{q.text}</span>
        <span className="pb-tag-community">Community</span>
        <Chevron />
      </button>
      <button type="button" className="btn small icon-btn pb-ask" data-log-name="Playbook Ask AI" aria-label={`Ask AI about ${q.text}`} title="Ask AI" onClick={() => rail.askAbout(communityAskContext(q))}><Spark /></button>
    </div>
    {open && <div className="pb-answers" id={`${headId}-answers`} role="region" aria-labelledby={headId}>
      {q.answers.map(a => <div key={a.id} className="pb-ans pb-ans-static" data-testid="pb-community-answer" data-kind={a.kind}>
        <span className="pb-ans-text">{a.text}<Source a={a} /></span>
        <span className="pb-ans-side"><span className={`pb-flair pb-flair-${a.kind}`}>{KIND_LABEL[a.kind]}</span></span>
      </div>)}
    </div>}
  </li>
}

/** "ASU rule book: <record name>" (a link when the record has one), "Platypus team" or "An ASU club". */
function Source({ a }: { a: CommunityAnswer }) {
  const { policyId } = a
  const url = policyId ? policySourceById(policyId)?.sourceUrl ?? null : null
  const name = policyId ? sourceName(policyId) : null
  return <span className="pb-community-source small muted">
    {authorOf(a)}{name && <>: {url ? <a href={url} target="_blank" rel="noreferrer">{name} <span aria-hidden="true">↗</span></a> : name}</>}
  </span>
}
