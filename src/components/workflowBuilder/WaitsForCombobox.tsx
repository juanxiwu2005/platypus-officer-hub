import { useId, useMemo, useRef, useState, type KeyboardEvent } from "react"
import { groupWaitOptions, waitMatches, type WaitOption } from "./waitsFor"

/**
 * "Waits for" search (DECISIONS §6b), the ARIA combobox pattern: a text input that filters as you type over title, team and
 * deadline, a listbox grouped by deadline, Arrow keys and Enter to add, Escape to close. Options that would make a loop or are
 * due after this task stay listed, disabled, with the reason, so the person sees why a task is missing.
 */
export function WaitsForCombobox({ options, labelledBy, onAdd }: { options: readonly WaitOption[]; labelledBy: string; onAdd: (key: string) => void }) {
  const id = useId()
  const listId = `${id}-list`
  const optionId = (key: string) => `${id}-option-${key}`
  const [query, setQuery] = useState("")
  const [open, setOpen] = useState(false)
  const [active, setActive] = useState<string | null>(null)
  const list = useRef<HTMLDivElement>(null)
  const shown = useMemo(() => options.filter(option => waitMatches(option, query)), [options, query])
  const enabled = shown.filter(option => !option.reason).map(option => option.key)
  const current = active && enabled.includes(active) ? active : enabled[0] ?? null
  const groups = groupWaitOptions(shown)

  const close = () => { setOpen(false); setActive(null) }
  const add = (key: string) => {
    if (!enabled.includes(key)) return
    onAdd(key); setQuery(""); close()
  }
  const move = (step: 1 | -1) => {
    if (!enabled.length) return
    const at = current ? enabled.indexOf(current) : -1
    const next = enabled[at < 0 ? (step > 0 ? 0 : enabled.length - 1) : (at + step + enabled.length) % enabled.length]
    setActive(next); setOpen(true)
    // Keep the active option visible inside the scrolling list.
    requestAnimationFrame(() => list.current?.querySelector(`[id="${CSS.escape(optionId(next))}"]`)?.scrollIntoView?.({ block: "nearest" }))
  }
  const keyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === "ArrowDown") { event.preventDefault(); if (!open) { setOpen(true); return } move(1) }
    else if (event.key === "ArrowUp") { event.preventDefault(); if (!open) { setOpen(true); return } move(-1) }
    else if (event.key === "Enter") { if (open && current) { event.preventDefault(); add(current) } }
    // Escape closes the list first; the side panel closes only on a second Escape.
    else if (event.key === "Escape" && open) { event.preventDefault(); event.stopPropagation(); close() }
  }
  return <div className="wfb-combo">
    <input type="text" role="combobox" aria-labelledby={labelledBy} aria-autocomplete="list" aria-expanded={open} aria-controls={listId}
      aria-activedescendant={open && current ? optionId(current) : undefined} autoComplete="off" placeholder="Add: type a task, team or deadline"
      value={query} onChange={event => { setQuery(event.target.value); setOpen(true); setActive(null) }} onFocus={() => setOpen(true)}
      onBlur={() => close()} onKeyDown={keyDown} />
    <div ref={list} className="wfb-combo-list" id={listId} role="listbox" aria-label="Tasks this can wait for" hidden={!open}>
      {groups.map(group => <div role="group" key={group.key} aria-labelledby={`${id}-group-${group.key}`}>
        <div className="wfb-combo-group" role="presentation" id={`${id}-group-${group.key}`}>{group.label}</div>
        {group.options.map(option => <div key={option.key} id={optionId(option.key)} role="option" aria-selected={option.key === current} aria-disabled={option.reason ? true : undefined}
          className={`wfb-combo-option${option.key === current ? " is-active" : ""}`}
          // mousedown keeps focus in the input, so a click adds without closing the list first.
          onMouseDown={event => event.preventDefault()} onClick={() => add(option.key)}>
          <span>{option.title}</span><span className="wfb-combo-meta">{option.teamName}{option.reason ? <span className="wfb-combo-reason"> · {option.reason}</span> : null}</span>
        </div>)}
      </div>)}
      {!groups.length && <div className="wfb-combo-empty" role="presentation">No matching tasks</div>}
    </div>
  </div>
}
