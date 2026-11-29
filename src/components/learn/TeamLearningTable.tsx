import type { Station } from "../../data/learning/types"
import { Bar, NOT_IN_HANDOFF, STATION_LABELS, STATION_ORDER, fraction } from "./shared"

export interface TeamLearningRow { personId: string; label: string; stations: Station[] }
export interface TeamLearningTableProps {
  rows: TeamLearningRow[]
  onNudge?(personId: string): void
}

/** Everyone's path at a glance: one row per person, one small bar and count per station; a dash before the handover. */
export function TeamLearningTable({ rows, onNudge }: TeamLearningTableProps) {
  return <div className="tbl-wrap">
    <table className="tbl lp-team" data-testid="team-learning">
      <thead><tr>
        <th scope="col">Person</th>
        {STATION_ORDER.map(id => <th key={id} scope="col">{STATION_LABELS[id]}</th>)}
        {onNudge && <th scope="col" aria-label="Nudge" />}
      </tr></thead>
      <tbody>
        {rows.map(row => <tr key={row.personId}>
          <th scope="row">{row.label}</th>
          {STATION_ORDER.map(id => {
            const s = row.stations.find(x => x.id === id)
            const label = STATION_LABELS[id]
            return <td key={id} data-station={id}>{!s || s.state === "notInHandoff"
              ? <span className="lp-dash" role="img" aria-label={`${label}: ${NOT_IN_HANDOFF}`}>–</span>
              : <span className="lp-cell"><Bar value={s.done} max={s.total} label={`${row.label}, ${label}: ${s.done} of ${s.total}`} /><span className="lp-count">{fraction(s.done, s.total)}</span></span>}</td>
          })}
          {onNudge && <td className="num"><button type="button" className="btn" aria-label={`Nudge ${row.label}`} onClick={() => onNudge(row.personId)}>Nudge</button></td>}
        </tr>)}
      </tbody>
    </table>
  </div>
}
