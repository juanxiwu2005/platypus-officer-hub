import { useEffect, useId, useRef, useState, type FocusEvent, type ReactNode } from "react"
import { useTouch } from "../ui"

/**
 * An (i) button whose card is in the DOM only while it is open. The shared Hover / Info keep their card in the page
 * (hidden), so its words would count toward the page word budget; this one renders nothing until it opens. It reuses
 * the Hover classes, so it looks and behaves the same: hover or focus on a computer, a tap (a bottom sheet) on touch,
 * Escape or a tap elsewhere closes it.
 */
export function RevealTip({ label, children }: { label: string; children: ReactNode }) {
  const touch = useTouch()
  const [open, setOpen] = useState(false)
  const box = useRef<HTMLSpanElement>(null)
  const id = useId()
  const show = () => setOpen(true)
  const hide = () => setOpen(false)
  const hideRef = useRef(hide)
  hideRef.current = hide
  useEffect(() => {
    if (!open) return
    const away = (e: PointerEvent) => { if (!box.current?.contains(e.target as Element | null)) hideRef.current() }
    const esc = (e: KeyboardEvent) => { if (e.key === "Escape") hideRef.current() }
    document.addEventListener("pointerdown", away); window.addEventListener("keydown", esc)
    return () => { document.removeEventListener("pointerdown", away); window.removeEventListener("keydown", esc) }
  }, [open])
  const desk = touch ? {} : {
    onMouseEnter: show,
    onMouseLeave: () => { if (!box.current?.contains(document.activeElement)) hide() },
    onFocus: show,
    onBlur: (e: FocusEvent<HTMLElement>) => { if (!e.currentTarget.contains(e.relatedTarget as Node | null)) hide() },
  }
  return <span ref={box} className="hover info-wrap lp-tip" data-open={touch ? open : undefined} {...desk}>
    <button type="button" className="info" aria-label={label} aria-expanded={open} aria-describedby={open ? id : undefined}
      onClick={e => { e.stopPropagation(); if (!touch || !open) show(); else hide() }}>
      <svg viewBox="0 0 16 16" aria-hidden="true"><circle cx="8" cy="8" r="7" fill="none" stroke="currentColor" strokeWidth="1.4" /><path d="M8 7v4.2M8 4.6v.1" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" /></svg>
    </button>
    {open && <span className="hover-card" role="tooltip" id={id}>{children}</span>}
  </span>
}
