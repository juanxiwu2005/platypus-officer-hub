import { createContext, useContext, useEffect, useRef, useState, type CSSProperties, type PointerEvent as ReactPointerEvent, type ReactNode } from "react"
import { createPortal } from "react-dom"
import { workflowStepKind } from "../../../engine/workflowStepKind"
import { isAsuStep } from "../../../engine/workflowPolicy"
import { MAX_STEPS } from "../../../engine/workflow"
import type { BuilderSnapshot } from "../model"
import { cellId, milestoneSections, NO_TEAM_ID, taskOrderArrow, viewRows, type ViewTeam } from "./deadlineLayout"

/** Passed to onSelectGroup by "+ Deadline group": the host opens its new-group editor. */
export const NEW_DEADLINE_GROUP = "__new_group__"
export type DeadlineView = "milestones" | "lanes"

/** Where Milestones puts its Collapse all button: the end of the team filter row, so it never takes a row of its own. */
const ChartToolsSlot = createContext<HTMLElement | null>(null)

interface ToolbarProps {
  /** Shown before the task count when the page has no other title for the workflow (an event's own copy). */
  templateName?: string
  teams: readonly ViewTeam[]
  snapshot: BuilderSnapshot
  view: DeadlineView
  onView: (view: DeadlineView) => void
  filter: readonly string[]
  onFilter: (teams: string[]) => void
  duration?: ReactNode
  actions?: ReactNode
  children: ReactNode
}

export function DeadlineWorkflowViews({ templateName, snapshot, teams, view, onView, filter, onFilter, duration, actions, children }: ToolbarProps) {
  const rows = viewRows(snapshot, teams, [])
  const [query, setQuery] = useState("")
  const filterBox = useRef<HTMLDetailsElement>(null)
  const filterButton = useRef<HTMLElement>(null)
  useEffect(() => {
    const closeOutside = (event: PointerEvent) => {
      const box = filterBox.current
      if (box && event.target instanceof Node && !box.contains(event.target)) box.open = false
    }
    document.addEventListener("pointerdown", closeOutside)
    return () => document.removeEventListener("pointerdown", closeOutside)
  }, [])
  const [chartTools, setChartTools] = useState<HTMLElement | null>(null)
  const toggleTeam = (teamId: string) => onFilter(filter.includes(teamId) ? filter.filter(id => id !== teamId) : [...filter, teamId])
  const all = !filter.length
  const chooseAll = <button type="button" className="chip wfdv-team-chip" aria-pressed={all} onClick={() => onFilter([])}>All teams</button>
  const teamChip = (row: typeof rows[number]) => {
    const selected = filter.includes(row.id)
    return <button type="button" key={row.id} className={`chip wfdv-team-chip wfx-tone-${row.tone}`} aria-pressed={selected} onClick={() => toggleTeam(row.id)}>
      <span className="wfdv-team-mark" aria-hidden="true">{selected ? "✓" : ""}</span>{row.name}
    </button>
  }
  const count = `${snapshot.steps.length} ${snapshot.steps.length === 1 ? "task" : "tasks"}`
  // Juanxi 2026-12-12: one frame and two short rows above the chart. Row 1: view, task count, length and edit tools.
  // Row 2: the team filter, with Collapse all at its end. The page title already names the workflow, so no heading here.
  return <section className="wfdv wfdv-editor" aria-label="Workflow" data-testid="deadline-workflow-views">
    <div className="wfdv-bar">
      <div className="seg" role="group" aria-label="Workflow view">
        <button type="button" aria-pressed={view === "milestones"} onClick={() => onView("milestones")}>Milestones</button>
        <button type="button" aria-pressed={view === "lanes"} onClick={() => onView("lanes")}>Lanes</button>
      </div>
      <p className="wfdv-total">{templateName ? `${templateName} · ${count}` : count}</p>
      {duration}
      {actions && <div className="wfdv-toolbar-actions">{actions}</div>}
    </div>
    <div className="wfdv-controls">
      {rows.length <= 5 ? <div className="wfdv-team-chips" role="group" aria-label="Team filter">{chooseAll}{rows.map(teamChip)}</div> :
        <div className="wfdv-team-chips">
          {rows.filter(row => filter.includes(row.id)).slice(0, 2).map(teamChip)}
          <details className="wfdv-filter" ref={filterBox} onKeyDown={event => {
            if (event.key !== "Escape" || !filterBox.current?.open) return
            event.preventDefault(); event.stopPropagation()
            filterBox.current.open = false; filterButton.current?.focus()
          }}>
            <summary className="btn small" ref={filterButton}>Teams: {all ? "All" : filter.length}</summary>
            <div className="wfdv-filter-options" role="group" aria-label="Team filter">
              <label>Find a team<input type="search" value={query} onChange={event => setQuery(event.target.value)} /></label>
              {chooseAll}
              {rows.filter(row => row.name.toLowerCase().includes(query.trim().toLowerCase())).map(teamChip)}
            </div>
          </details>
        </div>}
      <div className="wfdv-chart-tools" ref={setChartTools} />
    </div>
    <ChartToolsSlot.Provider value={chartTools}>{children}</ChartToolsSlot.Provider>
  </section>
}

interface MilestonesProps {
  snapshot: BuilderSnapshot
  teams: readonly ViewTeam[]
  selected: string | null
  filter: readonly string[]
  onSelect: (id: string) => void
  onMove: (keys: string[], teamId: string | null, groupId: string) => void
  onReorder?: (key: string, target: string, before: boolean) => void
  onAddTask: (teamId: string, groupId: string) => void
  onSelectGroup: (groupId: string) => void
}

export function DeadlineMilestones({ snapshot, teams, selected, filter, onSelect, onMove, onReorder, onAddTask, onSelectGroup }: MilestonesProps) {
  const drag = useRef<string | null>(null)
  const pointer = useRef<{ pointerId: number; key: string; x: number; y: number } | null>(null)
  const suppressClick = useRef(false)
  const [dragPosition, setDragPosition] = useState<{ key: string; x: number; y: number } | null>(null)
  const [dropTarget, setDropTarget] = useState<string | null>(null)
  const [collapsed, setCollapsed] = useState<ReadonlySet<string>>(new Set())
  const chartTools = useContext(ChartToolsSlot)
  const sections = milestoneSections(snapshot, teams, filter)
  const byKey = new Map(snapshot.steps.map(step => [step.key, step]))
  const rows = viewRows(snapshot, teams, filter)
  const canAdd = snapshot.steps.length < MAX_STEPS
  const [reorderTarget, setReorderTarget] = useState<{ key: string; target: string; before: boolean } | null>(null)
  const taskRows = useRef(new Map<string, HTMLLIElement>())
  const endDrag = () => { drag.current = null; pointer.current = null; setDropTarget(null); setReorderTarget(null); setDragPosition(null) }
  useEffect(() => {
    const escape = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || !drag.current) return
      event.preventDefault(); event.stopPropagation(); endDrag()
    }
    window.addEventListener("keydown", escape, true)
    return () => window.removeEventListener("keydown", escape, true)
  }, [])
  const orderAt = (id: string, clientY: number) => {
    const key = drag.current
    const source = key && taskRows.current.get(key), block = source && source.closest<HTMLElement>(".wfdv-block")
    if (!key || !block || cellId(block.dataset.wfdvDropTeam ?? NO_TEAM_ID, block.dataset.wfdvDropGroup ?? "") !== id) return null
    const choices = [...block.querySelectorAll<HTMLLIElement>("[data-wfdv-task-key]")]
    const target = choices.find(item => clientY < item.getBoundingClientRect().bottom) ?? choices.at(-1)
    if (!target || target === source) return null
    const rect = target.getBoundingClientRect()
    return { key, target: target.dataset.wfdvTaskKey!, before: clientY < (rect.top + rect.bottom) / 2 }
  }
  const finishDrop = (id: string, teamId: string | null, groupId: string, key: string, clientY: number) => {
    const reorder = orderAt(id, clientY)
    endDrag()
    if (reorder) onReorder?.(key, reorder.target, reorder.before)
    else onMove([key], teamId, groupId)
  }
  const shift = (key: string, keys: string[]) => {
    if (!reorderTarget) return 0
    const start = keys.indexOf(reorderTarget.key), end = keys.indexOf(reorderTarget.target), current = keys.indexOf(key)
    if (start < 0 || end < 0) return 0
    const insertion = end + (reorderTarget.before ? 0 : 1)
    const pixels = (taskRows.current.get(reorderTarget.key)?.offsetHeight ?? 0) + 4
    if (start < current && current < insertion) return -pixels
    if (insertion <= current && current < start) return pixels
    return 0
  }
  const hit = (event: ReactPointerEvent) => {
    const target = document.elementFromPoint(event.clientX, event.clientY)?.closest<HTMLElement>("[data-wfdv-drop-group]")
    const groupId = target?.dataset.wfdvDropGroup
    const teamId = target?.dataset.wfdvDropTeam ?? null
    return groupId ? { groupId, teamId, id: teamId ? cellId(teamId, groupId) : `group\u0000${groupId}` } : null
  }
  const dragHandle = (key: string, touchHandle = false) => ({
    onPointerDown: (event: ReactPointerEvent<HTMLElement>) => {
      if (event.button !== 0 || pointer.current || (!touchHandle && event.pointerType === "touch")) return
      suppressClick.current = false
      pointer.current = { pointerId: event.pointerId, key, x: event.clientX, y: event.clientY }
      event.currentTarget.setPointerCapture?.(event.pointerId)
    },
    onPointerMove: (event: ReactPointerEvent<HTMLElement>) => {
      const held = pointer.current
      if (!held || event.pointerId !== held.pointerId) return
      const x = event.clientX - held.x, y = event.clientY - held.y
      if (!drag.current && Math.hypot(x, y) < 7) return
      drag.current = held.key
      suppressClick.current = true
      event.preventDefault()
      const edge = 36
      if (event.clientY < edge) window.scrollBy(0, -14)
      else if (event.clientY > window.innerHeight - edge) window.scrollBy(0, 14)
      const target = hit(event)
      setDragPosition({ key, x, y })
      setDropTarget(target?.id ?? null)
      setReorderTarget(target ? orderAt(target.id, event.clientY) : null)
    },
    onPointerUp: (event: ReactPointerEvent<HTMLElement>) => {
      if (pointer.current?.pointerId !== event.pointerId) return
      const target = drag.current && hit(event)
      if (target) finishDrop(target.id, target.teamId, target.groupId, key, event.clientY)
      else endDrag()
    },
    onPointerCancel: (event: ReactPointerEvent<HTMLElement>) => { if (pointer.current?.pointerId === event.pointerId) endDrag() },
    onLostPointerCapture: (event: ReactPointerEvent<HTMLElement>) => { if (pointer.current?.pointerId === event.pointerId) endDrag() },
  })
  const dropZone = (teamId: string | null, groupId: string) => ({ "data-wfdv-drop-group": groupId, "data-wfdv-drop-team": teamId ?? undefined })
  const blockIds = sections.flatMap(({ column, blocks }) => blocks.map(block => cellId(block.row.id, column.group.id)))
  const allOpen = blockIds.every(id => !collapsed.has(id))
  const expand = blockIds.length > 0 && <button type="button" className="btn small wfdv-expand" onClick={() => setCollapsed(allOpen ? new Set(blockIds) : new Set())}>{allOpen ? "Collapse all" : "Expand all"}</button>

  return <>
    {chartTools ? expand && createPortal(expand, chartTools) : expand}
    <ol className={`wfdv-ms${dragPosition ? " is-dragging" : ""}`} data-testid="wfdv-milestone">{sections.map(({ column, blocks }) => {
      const groupId = column.group.id, zone = `group\u0000${groupId}`
      return <li key={groupId} className={`wfdv-ms-group${column.eventDay ? " is-event-day" : ""}${dropTarget === zone ? " is-drop" : ""}`} data-testid={`wfdv-ms-group-${groupId}`} {...dropZone(null, groupId)} onClick={event => {
        if (!drag.current && event.target instanceof Element && !event.target.closest("button, .wfdv-block, .wfdv-touch-handle")) onSelectGroup(groupId)
      }}>
        <button type="button" className="wfdv-ms-label" aria-pressed={selected === `group:${groupId}`} aria-label={`Edit deadline group ${column.label}`} onClick={() => onSelectGroup(groupId)}>{column.label}</button>
        <div className="wfdv-ms-blocks">
          {!blocks.length && <p className="wfdv-ms-empty">No tasks yet</p>}
          {blocks.map(({ row, stepKeys }) => {
            const id = cellId(row.id, groupId), open = !collapsed.has(id), count = stepKeys.length
            // The unassigned lane can show and move its tasks to a date, while real team blocks change the team too.
            const teamId = row.id === NO_TEAM_ID ? null : row.id
            return <section key={row.id} className={`wfdv-block wfx-tone-${row.tone}${dropTarget === id ? " is-drop" : ""}`} data-testid={`wfdv-block-${row.id}-${groupId}`} {...dropZone(teamId, groupId)}>
              <div className="wfdv-block-controls"><button type="button" className="wfdv-block-head" aria-expanded={open} onClick={() => setCollapsed(previous => {
                const next = new Set(previous)
                if (open) next.add(id)
                else next.delete(id)
                return next
              })}><span className="wfdv-team">{row.name}</span><span className="wfdv-count">{count} {count === 1 ? "task" : "tasks"}</span></button>
                {teamId && <button type="button" className="btn small wfdv-cell-add" aria-label={`Add task for ${row.name}, ${column.label}`} disabled={!canAdd} onClick={() => onAddTask(teamId, groupId)}>+</button>}
              </div>
              {open && <ul className="wfdv-block-tasks">{stepKeys.map(key => {
                const step = byKey.get(key)!
                const conditional = workflowStepKind(step, snapshot.branches) === "situation"
                const moving = dragPosition?.key === key ? dragPosition : null
                return <li key={key} data-wfdv-task-key={key} ref={element => { if (element) taskRows.current.set(key, element); else taskRows.current.delete(key) }}>
                  <div className={`wfdv-task-position${moving ? " is-dragging" : ""}`} style={{
                    "--wfdv-shift-x": `${moving?.x ?? 0}px`,
                    "--wfdv-shift": `${moving?.y ?? shift(key, stepKeys)}px`,
                  } as CSSProperties}>
                  <span className="wfdv-touch-handle" aria-hidden="true" data-testid={`workflow-task-handle-${key}`} {...dragHandle(key, true)} />
                  <button type="button" className={`wfdv-item${conditional ? " is-conditional" : ""}`} aria-pressed={selected === key} data-testid={`workflow-task-${key}`} title={step.title}
                    {...dragHandle(key)} aria-keyshortcuts="Alt+ArrowUp Alt+ArrowDown" onKeyDown={event => taskOrderArrow(event, stepKeys, key, onReorder)} onClick={event => {
                      const suppress = suppressClick.current && event.detail !== 0
                      suppressClick.current = false
                      if (!suppress) onSelect(key)
                    }}>
                  <span className="wfdv-task-title">{step.title || "Untitled task"}</span>
                  {isAsuStep(step) && <span className="wfdv-tag">ASU</span>}
                  {conditional && <span className="wfdv-tag">If needed</span>}
                </button></div></li>
              })}</ul>}
            </section>
          })}
          <div className="wfdv-empty-teams">
            {rows.filter(row => row.id && !blocks.some(block => block.row.id === row.id)).map(row => <button key={row.id} type="button" className={`chip wfdv-cell-empty wfx-tone-${row.tone}`} disabled={!canAdd} aria-label={`Add task for ${row.name}, ${column.label}`} {...dropZone(row.id, groupId)} onClick={() => onAddTask(row.id, groupId)}><span aria-hidden="true">+</span> {row.name}</button>)}
          </div>
        </div>
      </li>
    })}</ol>
  </>
}
