import { useState } from "react"
import { useStore } from "../data/store"
import { PageHead } from "../components/Page"
import { useRail } from "../components/rail/RailContext"
import { Avatar, Hover, Info } from "../components/ui"
import { roleName } from "./helpers"
import { contributionBoard, workload } from "../engine/team"
import { MeetingFinder } from "../components/MeetingFinder"
import { officers } from "../data/permissions"
import { YourCheers } from "../components/cheers/YourCheers"

const BAND = { "Room to help": 1, Focused: 2, "Needs support": 3 } as const

export default function Team() {
  return <>
    <PageHead path="/team" />
    {/* Cheers fills the top of the page (Juanxi, 2026-12-12): the Workload card waits for a later stage, see WorkloadCard. */}
    <YourCheers />
    <MeetingFinder />
  </>
}

/**
 * The Workload card (next 14 days per officer). Hidden since 2026-12-12 (Juanxi: keep the idea for a later stage, hide it now),
 * so Cheers can fill the top of Team; its code and engine/team.ts workload() stay so it can return as it was.
 */
export function WorkloadCard() {
  const { state } = useStore()
  return <section className="card" aria-labelledby="off-h">
    <header><h2 id="off-h">Workload</h2><Info>Next 14 days.</Info></header>
    <table className="tbl" data-testid="officers"><tbody>{officers(state).map(p => {
      const w = workload(state, p.id)
      return <tr key={p.id} className="wl-row">
        <td><span className="who"><Avatar name={p.name} />{p.name.split(" ")[0]}</span></td>
        <td className="small muted">{roleName(state, p.roleId)}</td>
        <td><Hover card={w.nodes.length ? <>{w.nodes.slice(0, 5).map(n => <span key={n.id} className="hc-line">{n.title}</span>)}</> : "No open work in the next two weeks."}>
          <span className={`band b${BAND[w.band as keyof typeof BAND]}`} tabIndex={0} role="img" aria-label={`Workload: ${w.band}`}><i /><i /><i /></span>
        </Hover></td>
        <td className="small">{w.band}</td>
      </tr>
    })}</tbody></table>
  </section>
}

/**
 * The Contributions board (impact and reliability). Not rendered since Cheers R1 (2026-11-26); its code and data stay
 * so it can return for the president only (docs/feedback-fix/CHEERS_R1_CONTRACT.md §5).
 */
export function Contributions() {
  const { state } = useStore()
  const rail = useRail()
  const board = contributionBoard(state)
  const [showAll, setShowAll] = useState(false)
  const visibleBoard = state.people.length > 10 && !showAll ? board.slice(0, 10) : board
  return <>
      <section className="card" aria-labelledby="cb-h">
        <header><h2 id="cb-h">Contributions</h2><Info>Impact: effort × importance. Reliability: on time.</Info>{state.people.length > 10 && <button type="button" className="btn small" onClick={() => setShowAll(all => !all)}>{showAll ? "Show top 10" : `Show all ${state.people.length} officers`}</button>}</header>
        <table className="tbl" data-testid="contribution-board"><thead><tr><th>Rank</th><th>Officer</th><th>Impact</th><th>Reliability</th></tr></thead><tbody>{visibleBoard.map(r => <tr key={r.person.id}>
          <td className="small muted">#{r.rank}</td>
          <td><span className="who"><Avatar name={r.person.name} size="sm" />{r.person.name.split(" ")[0]}</span></td>
          <td><Hover card={r.entries.length ? <>{r.entries.map(c => <button key={c.nodeId} type="button" className="hc-line link" onClick={() => rail.show({ kind: "task", id: c.nodeId })}>{state.nodes.find(n => n.id === c.nodeId)?.title}</button>)}</> : "No finished steps yet."}><span tabIndex={0} className={`impact-meter l${r.impactLevel}`} role="img" aria-label={`Impact: ${r.impactLevel} of 4`}><i /><i /><i /><i /></span></Hover></td>
          <td><span className={`reliability ${r.reliabilityTone}`}><i aria-hidden="true" />{r.reliabilityLabel}</span></td>
        </tr>)}</tbody></table>
      </section>
  </>
}
