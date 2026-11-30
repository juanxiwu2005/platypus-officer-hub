import { useMemo } from "react"
import { useStore } from "../../data/store"
import { progressOf } from "../../data/learning/progress"
import { handoverReadingList } from "../../data/learning/readingList"
import type { Chapter, ReadingId } from "../../data/learning/types"
import type { CardDeckProps, ReadingItem } from "../../components/learn"

/**
 * The viewer's readings for the handover's step 2 and Rules → Study (2026-11-30): the club's list (Settings → Onboarding; default
 * the six school documents) with the viewer's read and opened marks, and the actions. Opening a link records it once (open first);
 * a chapter's "read first" hint applies only while its school document is on the list.
 */
export function useReadings() {
  const { state, dispatch } = useStore()
  const progress = progressOf(state, state.viewerId)
  const list = useMemo(() => handoverReadingList(state), [state.org.handoverReadings])
  const known = useMemo(() => new Set(progress.known), [progress])
  const readIds = useMemo(() => new Set(progress.read), [progress])
  const openedIds = useMemo(() => new Set(progress.opened ?? []), [progress])
  const items: ReadingItem[] = list.map(r => ({ id: r.id, title: r.title, why: r.why, href: r.url || null, read: readIds.has(r.id), opened: openedIds.has(r.id), custom: r.custom }))
  const titles: Partial<Record<ReadingId, string>> = Object.fromEntries(list.filter(r => r.kind === "school").map(r => [r.id, r.title]))
  const onOpen = (readingId: ReadingId) => { if (!openedIds.has(readingId)) dispatch({ type: "learnAction", action: { kind: "open", readingId } }) }
  const onToggle = (readingId: ReadingId, read: boolean) => dispatch({ type: "learnAction", action: { kind: "read", readingId, read } })
  const readFirst = (chapter: Chapter | undefined): CardDeckProps["readFirst"] => {
    const r = chapter?.readFirst ? list.find(x => x.id === chapter.readFirst) : undefined
    return r ? { title: r.title, read: readIds.has(r.id), href: r.url || null, custom: r.custom, onOpen: () => onOpen(r.id) } : undefined
  }
  return { items, known, readIds, titles, onOpen, onToggle, readFirst, dispatch }
}
