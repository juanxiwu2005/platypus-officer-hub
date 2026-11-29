import { useMemo, useState } from "react"
import { useStore, useViewer } from "../data/store"
import { useRail } from "../components/rail/RailContext"
import { POLICY_CATALOG } from "../data/policyCatalog"
import { CHAPTERS, REQUIRED_READING } from "../data/learning/content"
import { progressOf } from "../data/learning/progress"
import type { ChapterId, ReadingId, StationId } from "../data/learning/types"
import { incomingRecord, stationsFor, teamRows } from "../lib/learningPath"
import { CardDeck, ChapterList, PathStations, ReadingList, TeamLearningTable, type ReadingItem } from "../components/learn"

/**
 * Handoff option B (Juanxi chose it 2026-11-28): each person's own five-station path. Loaded lazily from the Handoff page,
 * so the rule-card content never reaches the startup bundle. Everyone studies; progress is the viewer's own (learnAction).
 */

const href = (recordId: string) => POLICY_CATALOG.find(p => p.recordId === recordId)?.sourceUrl ?? null
const READING_TITLES = Object.fromEntries(REQUIRED_READING.map(r => [r.id, r.title])) as Record<ReadingId, string>

/** What the three handoff stations ask of the person; the work itself stays in the role's handoff panel. */
const HANDOFF_STEP: Record<"handbook" | "firstWeek" | "day30", string> = {
  handbook: "Read your predecessor's handbook and mark each section.",
  firstWeek: "Tick off your first-week list.",
  day30: "Do your day-30 review.",
}

export default function MyPath({ station }: { station?: StationId }) {
  const { state, dispatch } = useStore()
  const rail = useRail()
  const me = state.viewerId
  const progress = progressOf(state, me)
  const known = useMemo(() => new Set(progress.known), [progress])
  const readIds = useMemo(() => new Set(progress.read), [progress])
  const stations = stationsFor(state, me, CHAPTERS)
  const [selected, setSelected] = useState<StationId>(() => station ?? stations.find(s => s.state === "now")?.id ?? "reading")
  const [open, setOpen] = useState<ChapterId | null>(null)
  const [optional, setOptional] = useState(false)
  const record = incomingRecord(state, me)
  const items: ReadingItem[] = REQUIRED_READING.map(r => ({ id: r.id, title: r.title, why: r.why, href: href(r.policyRecordId), read: readIds.has(r.id) }))
  const chapter = open ? CHAPTERS.find(c => c.id === open) : undefined
  const first = chapter?.readFirst ? REQUIRED_READING.find(r => r.id === chapter.readFirst) : undefined

  return <section className="card stack" data-testid="my-path" aria-label="My path">
    <PathStations stations={stations} selected={selected} onSelect={setSelected} />
    {selected === "reading" && <ReadingList items={items} onToggle={(readingId, read) => dispatch({ type: "learnAction", action: { kind: "read", readingId, read } })} />}
    {selected === "cards" && <>
      <ChapterList chapters={CHAPTERS} known={known} readIds={readIds} readingTitles={READING_TITLES} onOpen={setOpen} showOptional={optional} />
      <div className="action-row"><button type="button" className="btn small" aria-pressed={optional} onClick={() => setOptional(o => !o)}>{optional ? "Hide optional" : "Show optional"}</button></div>
    </>}
    {(selected === "handbook" || selected === "firstWeek" || selected === "day30") && (record
      ? <div className="action-row"><span className="small">{HANDOFF_STEP[selected]}</span><button type="button" className="btn small" onClick={() => rail.show({ kind: "handoff", roleId: record.roleId })}>Open my handoff</button></div>
      : <p className="small muted">This starts when your role is handed to you.</p>)}
    {chapter && <CardDeck chapter={chapter} known={known} onClose={() => setOpen(null)}
      onMark={(cardId, k) => dispatch({ type: "learnAction", action: { kind: "card", cardId, known: k } })}
      readFirst={first ? { title: first.title, read: readIds.has(first.id), href: href(first.policyRecordId) } : undefined} />}
  </section>
}

/** The president's view of everyone's path (option B): who is stuck at which station. Leads only. */
export function TeamLearning() {
  const { state } = useStore()
  const { canNudge } = useViewer()
  if (!canNudge) return null
  return <section className="card" aria-label="Learning progress"><TeamLearningTable rows={teamRows(state, CHAPTERS)} /></section>
}
