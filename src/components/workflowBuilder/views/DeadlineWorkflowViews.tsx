import { useEffect, useRef, useState, type DragEvent, type PointerEvent as ReactPointerEvent, type ReactNode } from "react"
import { workflowStepKind } from "../../../engine/workflowStepKind"
import { isAsuStep } from "../../../engine/workflowPolicy"
import { MAX_STEPS } from "../../../engine/workflow"
import type { BuilderSnapshot } from "../model"
import { cellId, milestoneSections, NO_TEAM_ID, viewRows, type ViewTeam } from "./deadlineLayout"

/** Passed to onSelectGroup by "+ Deadline group": the host opens its new-group editor. */
export const NEW_DEADLINE_GROUP = "__new_group__"
export type DeadlineView = "milestones" | "lanes"

interface ToolbarProps {
  templateName: string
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
  const toggleTeam = (teamId: string) => onFilter(filter.includes(teamId) ? filter.filter(id => id !== teamId) : [...filter, teamId])
  const all = !filter.length
  const chooseAll = <button type="button" className="chip wfdv-team-chip" aria-pressed={all} onClick={() => onFilter([])}>All teams</button>
  const teamChip = (row: typeof rows[number]) => {
    const selected = filter.includes(row.id)
    return <button type="button" key={row.id} className={`chip wfdv-team-chip wfx-tone-${row.tone}`} aria-pressed={selected} onClick={() => toggleTeam(row.id)}>
      <span className="wfdv-team-mark" aria-hidden="true">{selected ? "✓" : ""}</span>{row.name}
    </button>
  }
  return <section className="wfdv" aria-label="Workflow" data-testid="deadline-workflow-views">
    <header className="wfdv-head">
      <div className="wfdv-heading"><h3 className="wfdv-title">Workflow</h3><p className="wfdv-sub">{templateName} · {snapshot.steps.length} {snapshot.steps.length === 1 ? "task" : "tasks"}</p></div>
      <span className="wfdv-pill">Draft</span>
    </header>
    <div className="wfdv-controls">
      <div className="seg" role="group" aria-label="Workflow view">
        <button type="button" aria-pressed={view === "milestones"} onClick={() => onView("milestones")}>Milestones</button>
        <button type="button" aria-pressed={view === "lanes"} onClick={() => onView("lanes")}>Lanes</button>
      </div>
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
      {duration}
      {actions && <div className="wfdv-toolbar-actions">{actions}</div>}
    </div>
    {children}
  </section>
}

interface MilestonesProps {
  snapshot: BuilderSnapshot
  teams: readonly ViewTeam[]
  selected: string | null
  filter: readonly string[]
  onSelect: (id: string) => void
  onMove: (keys: string[], teamId: string | null, groupId: string) => void
  onAddTask: (teamId: string, groupId: string) => void
  onSelectGroup: (groupId: string) => void
}

export function DeadlineMilestones({ snapshot, teams, selected, filter, onSelect, onMove, onAddTask, onSelectGroup }: MilestonesProps) {
  const drag = useRef<string | null>(null)
  const touch = useRef<{ pointerId: number; key: string; x: number; y: number } | null>(null)
  const [dropTarget, setDropTarget] = useState<string | null>(null)
  const [collapsed, setCollapsed] = useState<ReadonlySet<string>>(new Set())
  const sections = milestoneSections(snapshot, teams, filter)
  const byKey = new Map(snapshot.steps.map(step => [step.key, step]))
  const firstTeam = filter.length ? filter.find(id => teams.some(team => team.id === id)) : teams[0]?.id
  const canAdd = !!firstTeam && snapshot.steps.length < MAX_STEPS
  const endDrag = () => { drag.current = null; touch.current = null; setDropTarget(null) }
  const hit = (event: ReactPointerEvent) => {
    const target = document.elementFromPoint(event.clientX, event.clientY)?.closest<HTMLElement>("[data-wfdv-drop-group]")
    const groupId = target?.dataset.wfdvDropGroup
    const teamId = target?.dataset.wfdvDropTeam ?? null
    return groupId ? { groupId, teamId, id: teamId ? cellId(teamId, groupId) : `group\u0000${groupId}` } : null
  }
  const touchHandle = (key: string) => ({
    onPointerDown: (event: ReactPointerEvent<HTMLSpanElement>) => {
      if (event.button !== 0 || touch.current) return
      touch.current = { pointerId: event.pointerId, key, x: event.clientX, y: event.clientY }
      event.currentTarget.setPointerCapture(event.pointerId)
    },
    onPointerMove: (event: ReactPointerEvent<HTMLSpanElement>) => {
      const held = touch.current
      if (!held || event.pointerId !== held.pointerId) return
      if (!drag.current && Math.hypot(event.clientX - held.x, event.clientY - held.y) < 7) return
      drag.current = held.key
      const edge = 36
      if (event.clientY < edge) window.scrollBy(0, -14)
      else if (event.clientY > window.innerHeight - edge) window.scrollBy(0, 14)
      setDropTarget(hit(event)?.id ?? null)
    },
    onPointerUp: (event: ReactPointerEvent<HTMLSpanElement>) => {
      if (touch.current?.pointerId !== event.pointerId) return
      const target = drag.current && hit(event)
      endDrag()
      if (target) onMove([key], target.teamId, target.groupId)
    },
    onPointerCancel: (event: ReactPointerEvent<HTMLSpanElement>) => { if (touch.current?.pointerId === event.pointerId) endDrag() },
    onLostPointerCapture: (event: ReactPointerEvent<HTMLSpanElement>) => { if (touch.current?.pointerId === event.pointerId) endDrag() },
  })
  const dropZone = (id: string, teamId: string | null, groupId: string) => ({
    "data-wfdv-drop-group": groupId,
    "data-wfdv-drop-team": teamId ?? undefined,
    onDragOver: (event: DragEvent) => { if (!drag.current) return; event.preventDefault(); event.stopPropagation(); setDropTarget(id) },
    onDragLeave: (event: DragEvent) => {
      if (event.relatedTarget instanceof Node && event.currentTarget.contains(event.relatedTarget)) return
      setDropTarget(current => current === id ? null : current)
    },
    onDrop: (event: DragEvent) => {
      if (!drag.current) return
      event.preventDefault(); event.stopPropagation()
      const key = drag.current
      endDrag()
      onMove([key], teamId, groupId)
    },
  })
  const blockIds = sections.flatMap(({ column, blocks }) => blocks.map(block => cellId(block.row.id, column.group.id)))
  const allOpen = blockIds.every(id => !collapsed.has(id))

  return <>
    {blockIds.length > 0 && <button type="button" className="btn small wfdv-expand" onClick={() => setCollapsed(allOpen ? new Set(blockIds) : new Set())}>{allOpen ? "Collapse all" : "Expand all"}</button>}
    <ol className="wfdv-ms" data-testid="wfdv-milestone">{sections.map(({ column, blocks }) => {
      const groupId = column.group.id, zone = `group\u0000${groupId}`
      return <li key={groupId} className={`wfdv-ms-group${column.eventDay ? " is-event-day" : ""}${dropTarget === zone ? " is-drop" : ""}`} data-testid={`wfdv-ms-group-${groupId}`} {...dropZone(zone, null, groupId)} onClick={event => {
        if (!drag.current && event.target instanceof Element && !event.target.closest("button, .wfdv-block, .wfdv-touch-handle")) onSelectGroup(groupId)
      }}>
        <button type="button" className="wfdv-ms-label" aria-pressed={selected === `group:${groupId}`} aria-label={`Edit deadline group ${column.label}`} onClick={() => onSelectGroup(groupId)}>{column.label}</button>
        <div className="wfdv-ms-blocks">
          {!blocks.length && <p className="wfdv-ms-empty">No tasks yet</p>}
          {blocks.map(({ row, stepKeys }) => {
            const id = cellId(row.id, groupId), open = !collapsed.has(id), count = stepKeys.length
            // The unassigned lane can show and move its tasks to a date, while real team blocks change the team too.
            const teamId = row.id === NO_TEAM_ID ? null : row.id
            return <section key={row.id} className={`wfdv-block wfx-tone-${row.tone}${dropTarget === id ? " is-drop" : ""}`} data-testid={`wfdv-block-${row.id}-${groupId}`} {...dropZone(id, teamId, groupId)}>
              <button type="button" className="wfdv-block-head" aria-expanded={open} onClick={() => setCollapsed(previous => {
                const next = new Set(previous)
                if (open) next.add(id)
                else next.delete(id)
                return next
              })}><span className="wfdv-team">{row.name}</span><span className="wfdv-count">{count} {count === 1 ? "task" : "tasks"}</span></button>
              {open && <ul className="wfdv-block-tasks">{stepKeys.map(key => {
                const step = byKey.get(key)!
                const conditional = workflowStepKind(step, snapshot.branches) === "situation"
                return <li key={key}>
                  <span className="wfdv-touch-handle" aria-hidden="true" data-testid={`workflow-task-handle-${key}`} {...touchHandle(key)} />
                  <button type="button" className={`wfdv-item${conditional ? " is-conditional" : ""}`} draggable aria-pressed={selected === key} data-testid={`workflow-task-${key}`} title={step.title}
                  onClick={() => onSelect(key)} onDragStart={event => {
                    drag.current = key
                    event.dataTransfer?.setData("text/plain", key)
                    if (event.dataTransfer) event.dataTransfer.effectAllowed = "move"
                  }} onDragEnd={endDrag}>
                  <span className="wfdv-task-title">{step.title || "Untitled task"}</span>
                  {isAsuStep(step) && <span className="wfdv-tag">ASU</span>}
                  {conditional && <span className="wfdv-tag">If needed</span>}
                </button></li>
              })}</ul>}
            </section>
          })}
          <button type="button" className="btn small wfdv-add-task" disabled={!canAdd} aria-label={`+ Task at ${column.label}`} title={firstTeam ? `Add to ${teams.find(team => team.id === firstTeam)?.name}` : "Choose a team first"} onClick={() => { if (firstTeam) onAddTask(firstTeam, groupId) }}>+ Task</button>
        </div>
      </li>
    })}</ol>
  </>
}
