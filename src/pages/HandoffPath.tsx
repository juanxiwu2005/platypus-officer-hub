import { Link } from "react-router-dom"
import type { StationId } from "../data/learning/types"

/**
 * Temporary stand-in. Study moved to Rules (src/pages/RulesStudy.tsx, Juanxi 2026-11-29), and the five-station path and
 * the team table are gone. This file only keeps the current Handoff page building until the six-step Handoff rebuild
 * removes it.
 */
export default function MyPath(_props: { station?: StationId }) {
  return <section className="card" data-testid="my-path" aria-label="My path">
    <p className="small">Readings and rule cards are on Rules. <Link to="/rules?view=study">Study the rules</Link></p>
  </section>
}

export function TeamLearning() { return null }
