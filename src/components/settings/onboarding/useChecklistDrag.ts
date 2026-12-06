import { useCallback, useEffect, useRef, useState, type PointerEvent, type RefObject } from "react"
import type { ChecklistWhen } from "../../../data/types"
import { isWhen } from "../../../lib/checklist"

export interface ChecklistDrop {
  when: ChecklistWhen
  beforeItemId: string | null
}

interface Drag {
  id: number
  originY: number
  x: number
  y: number
  active: boolean
}

function hitTarget(root: HTMLElement, x: number, y: number): ChecklistDrop | null {
  const hit = document.elementFromPoint(x, y)
  const group = hit?.closest<HTMLElement>(".ck-group")
  const when = group?.dataset.when
  if (!group || !root.contains(group) || !isWhen(when)) return null
  const row = hit?.closest<HTMLElement>(".ck-item")
  if (!row) {
    const first = group.querySelector<HTMLElement>(".ck-item")
    return { when, beforeItemId: hit?.closest(".ck-group-heading") ? first?.dataset.itemId ?? null : null }
  }
  const box = row.getBoundingClientRect()
  const next = y < box.top + box.height / 2 ? row : row.nextElementSibling as HTMLElement | null
  return { when, beforeItemId: next?.dataset.itemId ?? null }
}

function scrollParent(root: HTMLElement): HTMLElement {
  for (let parent = root.parentElement; parent; parent = parent.parentElement) {
    if (parent.scrollHeight > parent.clientHeight && /auto|scroll/.test(getComputedStyle(parent).overflowY)) return parent
  }
  return (document.scrollingElement ?? document.documentElement) as HTMLElement
}

/** One pointer at a time. Only the handle captures the gesture, leaving ordinary touch scrolling everywhere else. */
export function useChecklistDrag(root: RefObject<HTMLDivElement | null>, active: boolean, drop: (id: string, to: ChecklistDrop) => void) {
  const gesture = useRef<Drag | null>(null)
  const frame = useRef(0)
  const [itemId, setItemId] = useState<string | null>(null)
  const [target, setTarget] = useState<ChecklistDrop | null>(null)

  const clear = useCallback(() => {
    gesture.current = null
    cancelAnimationFrame(frame.current)
    frame.current = 0
    setTarget(null); setItemId(null)
  }, [])
  useEffect(() => {
    if (!active) clear()
    const cancel = (event: KeyboardEvent) => {
      if (event.key === "Escape" && gesture.current?.active) {
        event.preventDefault(); event.stopPropagation(); clear()
      }
    }
    window.addEventListener("keydown", cancel, true)
    return () => { window.removeEventListener("keydown", cancel, true); cancelAnimationFrame(frame.current); frame.current = 0 }
  }, [active, clear])

  const track = () => {
    frame.current = 0
    const drag = gesture.current, list = root.current
    if (!drag?.active || !list) return
    const next = hitTarget(list, drag.x, drag.y)
    setTarget(previous => previous?.when === next?.when && previous?.beforeItemId === next?.beforeItemId ? previous : next)
    const scroll = scrollParent(list), page = scroll === document.scrollingElement
    const rect = page ? null : scroll.getBoundingClientRect()
    const top = Math.max(rect?.top ?? 0, document.querySelector(".topbar")?.getBoundingClientRect().bottom ?? 0)
    const bottom = Math.min(rect?.bottom ?? window.innerHeight, window.innerHeight)
    const edge = 40
    const delta = drag.y > bottom - edge ? 10 : drag.y < top + edge ? -10 : 0
    if (!delta) return
    const start = scroll.scrollTop
    scroll.scrollTop = start + delta
    if (scroll.scrollTop !== start) frame.current = requestAnimationFrame(track)
  }

  const handlers = (id: string) => ({
    onPointerDown(event: PointerEvent<HTMLButtonElement>) {
      if (!active || event.button !== 0 || gesture.current) return
      event.currentTarget.setPointerCapture(event.pointerId)
      gesture.current = { id: event.pointerId, originY: event.clientY, x: event.clientX, y: event.clientY, active: false }
    },
    onPointerMove(event: PointerEvent<HTMLButtonElement>) {
      const drag = gesture.current
      if (!drag || drag.id !== event.pointerId) return
      drag.x = event.clientX; drag.y = event.clientY
      if (!drag.active && Math.abs(drag.y - drag.originY) < 4) return
      if (!drag.active) { drag.active = true; setItemId(id) }
      if (!frame.current) frame.current = requestAnimationFrame(track)
    },
    onPointerUp(event: PointerEvent<HTMLButtonElement>) {
      const drag = gesture.current
      if (!drag || drag.id !== event.pointerId) return
      const next = drag.active && root.current && hitTarget(root.current, event.clientX, event.clientY)
      clear()
      if (next) drop(id, next)
    },
    onPointerCancel(event: PointerEvent<HTMLButtonElement>) { if (gesture.current?.id === event.pointerId) clear() },
    onLostPointerCapture(event: PointerEvent<HTMLButtonElement>) { if (gesture.current?.id === event.pointerId) clear() },
  })

  return { itemId, target, handlers }
}
