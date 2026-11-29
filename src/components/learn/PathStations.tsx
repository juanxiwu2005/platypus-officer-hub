import type { Station, StationId } from "../../data/learning/types"
import { NOT_IN_HANDOFF, STATION_LABELS, fraction } from "./shared"

export interface PathStationsProps {
  stations: Station[]
  selected?: StationId
  onSelect?(id: StationId): void
}

const STATE_WORD = { done: "done", now: "current", todo: "not started" } as const

/**
 * The five-stop learning track, drawn with the shared Chain look (.chain dots and lines) plus a done/total count under
 * each label. Chain itself names each stop from its state alone, so this is its own small list. A stop that waits for
 * the handover is muted and says so to screen readers.
 */
export function PathStations({ stations, selected, onSelect }: PathStationsProps) {
  const lastDone = stations.reduce((i, s, k) => (s.state === "done" ? k : i), -1)
  return <ol className="chain lp-stations" aria-label="Learning path" data-testid="path-stations">
    {stations.map((s, i) => {
      const label = STATION_LABELS[s.id]
      const waiting = s.state === "notInHandoff"
      const dot = s.state === "done" || s.state === "now" ? s.state : "todo"
      const name = waiting ? `${label}: ${NOT_IN_HANDOFF}` : `${label}: ${s.done} of ${s.total}, ${STATE_WORD[dot]}`
      const body = <>
        <span className={`dot ${dot}`} aria-hidden="true" />
        <span className="chain-label">{label}</span>
        <span className="lp-count">{waiting ? "–" : fraction(s.done, s.total)}</span>
      </>
      return <li key={s.id} className={`${i <= lastDone ? "past " : ""}${dot}${waiting ? " lp-waiting" : ""}`} data-station={s.id}>
        {onSelect
          ? <button type="button" className="chain-btn" aria-label={name} aria-pressed={selected === s.id} onClick={() => onSelect(s.id)}>{body}</button>
          : <span className="chain-btn" role="img" aria-label={name}>{body}</span>}
      </li>
    })}
  </ol>
}
