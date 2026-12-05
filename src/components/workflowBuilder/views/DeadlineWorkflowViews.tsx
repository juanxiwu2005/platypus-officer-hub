import { useMemo, useRef, useState, type CSSProperties, type DragEvent } from "react"
import { deadlineConflicts, sortedDeadlineGroups } from "../../../engine/deadlineGroups"
import { isAsuStep } from "../../../engine/workflowPolicy"
import type { StepTemplate } from "../../../data/types"
import type { BuilderSnapshot } from "../model"
import {
  cellId, compactStations, groupIdOf, MAX_CELL_CARDS, milestoneSections, moveTasksToCell, relatedKeys, relationOf, viewCells, viewColumns, viewRows, visibleCellKeys,
  type DeadlineViewMode, type Relation, type ViewColumn,
} from "./deadlineLayout"

/** Passed to onSelectGroup by "+ Deadline group": the host opens its new-group editor. */
export const NEW_DEADLINE_GROUP = "__new_group__"

export interface DeadlineWorkflowViewsProps {
  snapshot: BuilderSnapshot
  teams: { id: string; name: string }[]
  templateName: string
  selected: string | null
  onSelect: (key: string | null) => void
  /** Every edit goes through here as one whole snapshot, so the host's Undo and validation apply. */
  onChange: (next: BuilderSnapshot) => boolean
  onAddTask?: (teamId: string, groupId: string) => void
  onSelectGroup?: (groupId: string) => void
}

type Drag = { keys: string[] }
type Status = { text: string; tone: "warn" | "error" } | null

const MODES: { id: DeadlineViewMode; label: string }[] = [{ id: "compact", label: "Compact" }, { id: "detailed", label: "Detailed" }, { id: "milestone", label: "Milestone" }]
const RELATION_TEXT: Record<Exclude<Relation, null>, string> = { selected: "Selected", "waits-for": "Waits for", unlocks: "Unlocks", dimmed: "" }
const relationClass = (relation: Relation) => relation ? ` is-rel-${relation}` : ""
const plural = (count: number, word: string) => `${count} ${word}${count === 1 ? "" : "s"}`

/**
 * One workflow, three views, one source of truth (Juanxi 2026-12-03). Compact, Detailed and Milestone read and write the same
 * BuilderSnapshot; selection, the team filter and the dependency highlight survive a view switch. Team routes are display only:
 * the highlight shows explicit Waits for links. Dates stay with the rule engine; drags only change a task's team and group.
 */
export function DeadlineWorkflowViews({ snapshot, teams, templateName, selected, onSelect, onChange, onAddTask, onSelectGroup }: DeadlineWorkflowViewsProps) {
  const [mode, setMode] = useState<DeadlineViewMode>("compact")
  const [filter, setFilter] = useState<string | null>(null)
  const [showDeps, setShowDeps] = useState(true)
  const [expandedCells, setExpandedCells] = useState<ReadonlySet<string>>(new Set())
  const [collapsedBlocks, setCollapsedBlocks] = useState<ReadonlySet<string>>(new Set())
  const [status, setStatus] = useState<Status>(null)
  const [dropTarget, setDropTarget] = useState<string | null>(null)
  const drag = useRef<Drag | null>(null)

  const graph = snapshot.milestoneGraph
  const byKey = useMemo(() => new Map(snapshot.steps.map(step => [step.key, step])), [snapshot.steps])
  const related = useMemo(() => relatedKeys(snapshot, selected), [snapshot, selected])
  const cells = useMemo(() => viewCells(snapshot, teams, filter), [snapshot, teams, filter])
  const rows = useMemo(() => viewRows(snapshot, teams, filter), [snapshot, teams, filter])
  const conflicts = useMemo(() => graph ? deadlineConflicts(snapshot.steps, graph) : [], [snapshot.steps, graph])
  const conflictKeys = useMemo(() => [...new Set(conflicts.map(item => item.key))], [conflicts])
  const relation = (keys: readonly string[]) => relationOf(keys, selected, related, showDeps)

  if (!graph?.deadlineGroups) return <section className="wfdv" aria-label="Workflow"><p className="wfdv-empty">This workflow does not use deadline groups yet.</p></section>

  const firstGroup = sortedDeadlineGroups(graph)[0]?.id ?? null
  const titleOf = (key: string) => byKey.get(key)?.title ?? key

  const move = (keys: string[], teamId: string | null, groupId: string) => {
    const result = moveTasksToCell(snapshot, keys, teamId, groupId)
    if (result.error) { setStatus({ text: result.error, tone: "error" }); return }
    if (!result.changed) return
    if (onChange(result.snapshot)) setStatus(result.warning ? { text: result.warning, tone: "warn" } : null)
  }
  const startDrag = (keys: string[]) => (event: DragEvent) => {
    drag.current = { keys }
    event.dataTransfer?.setData("text/plain", keys.join(","))
    if (event.dataTransfer) event.dataTransfer.effectAllowed = "move"
  }
  const dropZone = (id: string, teamId: string | null, groupId: string) => ({
    onDragOver: (event: DragEvent) => { if (!drag.current) return; event.preventDefault(); event.stopPropagation(); if (dropTarget !== id) setDropTarget(id) },
    onDragLeave: () => setDropTarget(current => current === id ? null : current),
    onDrop: (event: DragEvent) => {
      event.preventDefault(); event.stopPropagation()
      const dragged = drag.current
      drag.current = null; setDropTarget(null)
      if (dragged) move(dragged.keys, teamId, groupId)
    },
  })
  const endDrag = () => { drag.current = null; setDropTarget(null) }
  const zoneClass = (id: string) => dropTarget === id ? " is-drop" : ""

  const selectGroup = (groupId: string) => onSelectGroup?.(groupId)
  const addTask = () => {
    const teamId = filter ?? teams[0]?.id, groupId = groupIdOf(snapshot, selected) ?? firstGroup
    if (teamId && groupId) onAddTask?.(teamId, groupId)
  }
  const nextConflict = () => {
    if (!conflictKeys.length) return
    const at = selected ? conflictKeys.indexOf(selected) : -1
    onSelect(conflictKeys[(at + 1) % conflictKeys.length])
  }

  // Expand all / Collapse all acts on the current view only.
  const overflowing = [...cells].filter(([, keys]) => keys.length > MAX_CELL_CARDS).map(([id]) => id)
  const blockIds = [...cells.keys()]
  const allOpen = mode === "detailed" ? overflowing.length > 0 && overflowing.every(id => expandedCells.has(id)) : !blockIds.some(id => collapsedBlocks.has(id))
  const toggleAll = () => {
    if (mode === "detailed") setExpandedCells(allOpen ? new Set() : new Set(overflowing))
    else setCollapsedBlocks(allOpen ? new Set(blockIds) : new Set())
  }
  const setIn = (set: ReadonlySet<string>, id: string, on: boolean) => { const next = new Set(set); if (on) next.add(id); else next.delete(id); return next }

  const taskButton = (step: StepTemplate, className: string) => {
    const rel = relation([step.key])
    return <button type="button" className={`${className}${relationClass(rel)}${step.cond ? " is-conditional" : ""}`} draggable data-relation={rel ?? undefined}
      aria-pressed={selected === step.key} title={rel && rel !== "dimmed" ? `${step.title} (${RELATION_TEXT[rel]})` : step.title}
      onClick={() => onSelect(step.key)} onDragStart={startDrag([step.key])} onDragEnd={endDrag}>
      {rel === "waits-for" || rel === "unlocks" ? <span className="wfdv-rtag" aria-hidden="true">{RELATION_TEXT[rel]}</span> : null}
      <span className="wfdv-task-title">{step.title}</span>
      {isAsuStep(step) ? <span className="wfdv-tag">ASU</span> : null}
      {step.cond ? <span className="wfdv-tag">If needed</span> : null}
    </button>
  }

  const groupButton = (column: ViewColumn, className: string) =>
    <button type="button" className={className} onClick={() => selectGroup(column.group.id)} aria-label={`Edit deadline group ${column.label}`}>{column.label}</button>

  const detailed = () => {
    const columns = viewColumns(snapshot, "detailed", teams, filter)
    return <div className="wfdv-scroll">
      <table className="wfdv-matrix" data-testid="wfdv-detailed">
        <thead><tr><th scope="col" className="wfdv-corner">Team</th>{columns.map(column =>
          <th scope="col" key={column.group.id} className={column.eventDay ? "is-event-day" : undefined}>{groupButton(column, "wfdv-group")}</th>)}</tr></thead>
        <tbody>{rows.map(row => <tr key={row.id} className={`wfx-tone-${row.tone}`}>
          <th scope="row" className="wfdv-team">{row.name}</th>
          {columns.map(column => {
            const id = cellId(row.id, column.group.id), keys = cells.get(id) ?? [], expanded = expandedCells.has(id)
            const { shown, hidden } = visibleCellKeys(keys, expanded, selected)
            return <td key={column.group.id} className={`wfdv-cell${column.eventDay ? " is-event-day" : ""}${zoneClass(id)}`} data-testid={`wfdv-cell-${row.id}-${column.group.id}`} {...dropZone(id, row.id, column.group.id)}>
              {shown.length ? <ul className="wfdv-cards">{shown.map(key => { const step = byKey.get(key); return step ? <li key={key}>{taskButton(step, "wfdv-card")}</li> : null })}</ul> : null}
              {hidden > 0 ? <button type="button" className="wfdv-more" onClick={() => setExpandedCells(setIn(expandedCells, id, true))}>+{hidden} more</button> : null}
              {expanded && keys.length > MAX_CELL_CARDS ? <button type="button" className="wfdv-more" onClick={() => setExpandedCells(setIn(expandedCells, id, false))}>Less</button> : null}
              {onAddTask && row.id ? <button type="button" className="wfdv-add" aria-label={`Add task for ${row.name} at ${column.label}`} onClick={() => onAddTask(row.id, column.group.id)}>+ Add</button> : null}
            </td>
          })}
        </tr>)}</tbody>
      </table>
    </div>
  }

  const milestone = () => <ol className="wfdv-ms" data-testid="wfdv-milestone">{milestoneSections(snapshot, teams, filter).map(section => {
    const groupId = section.column.group.id, zone = `group\u0000${groupId}`
    return <li key={groupId} className={`wfdv-ms-group${section.column.eventDay ? " is-event-day" : ""}${zoneClass(zone)}`} data-testid={`wfdv-ms-group-${groupId}`} {...dropZone(zone, null, groupId)}>
      {groupButton(section.column, "wfdv-ms-label")}
      <span className="wfdv-ms-rail" aria-hidden="true" />
      <div className="wfdv-ms-blocks">
        {section.blocks.length ? section.blocks.map(block => {
          const id = cellId(block.row.id, groupId), open = !collapsedBlocks.has(id)
          return <section key={block.row.id} className={`wfdv-block wfx-tone-${block.row.tone}${zoneClass(id)}`} data-testid={`wfdv-block-${block.row.id}-${groupId}`} {...dropZone(id, block.row.id, groupId)}>
            <button type="button" className="wfdv-block-head" aria-expanded={open} onClick={() => setCollapsedBlocks(setIn(collapsedBlocks, id, open))}>
              <span className="wfdv-team">{block.row.name}</span><span className="wfdv-count">{plural(block.stepKeys.length, "task")}</span>
            </button>
            {open ? <ul className="wfdv-block-tasks">{block.stepKeys.map(key => { const step = byKey.get(key); return step ? <li key={key}>{taskButton(step, "wfdv-item")}</li> : null })}</ul> : null}
          </section>
        }) : <p className="wfdv-ms-empty">No tasks yet</p>}
      </div>
    </li>
  })}</ol>

  const compact = () => {
    const { columns, rows: stationRows } = compactStations(snapshot, teams, filter)
    const lineAt = (row: { lineStart: number | null; lineEnd: number | null }, index: number) => {
      if (row.lineStart === null || row.lineEnd === null || row.lineStart === row.lineEnd || index < row.lineStart || index > row.lineEnd) return undefined
      return index === row.lineStart ? "start" : index === row.lineEnd ? "end" : "mid"
    }
    const stationClick = (keys: string[]) => {
      const at = selected ? keys.indexOf(selected) : -1
      onSelect(keys[(at + 1) % keys.length])
    }
    return <div className="wfdv-scroll">
      <div className="wfdv-metro" role="table" aria-label="Compact workflow" data-testid="wfdv-compact" style={{ "--wfdv-cols": columns.length } as CSSProperties}>
        <div role="row" className="wfdv-metro-row wfdv-metro-head">
          <span role="columnheader" className="wfdv-corner">Team</span>
          {columns.map(column => <span role="columnheader" key={column.group.id} className={`wfdv-metro-col${column.eventDay ? " is-event-day" : ""}`}>{groupButton(column, "wfdv-group")}</span>)}
        </div>
        {stationRows.map(row => <div role="row" key={row.row.id} className={`wfdv-metro-row wfx-tone-${row.row.tone}`}>
          <span role="rowheader" className="wfdv-team">{row.row.name}</span>
          {columns.map((column, index) => {
            const station = row.stations.find(item => item.groupId === column.group.id), id = cellId(row.row.id, column.group.id)
            const rel = station ? relation(station.stepKeys) : null
            return <span role="cell" key={column.group.id} className={`wfdv-stop${column.eventDay ? " is-event-day" : ""}${zoneClass(id)}`} data-line={lineAt(row, index)} {...dropZone(id, row.row.id, column.group.id)}>
              {station ? <button type="button" draggable className={`wfdv-station${station.allConditional ? " is-conditional" : ""}${relationClass(rel)}`} data-relation={rel ?? undefined}
                data-testid={`wfdv-station-${row.row.id}-${column.group.id}`} aria-pressed={!!selected && station.stepKeys.includes(selected)}
                aria-label={`${row.row.name} at ${column.label}: ${plural(station.count, "task")}${station.allConditional ? ", all only if needed" : ""}${station.hasAsu ? ", includes a school deadline" : ""}${selected && station.stepKeys.includes(selected) ? `, showing ${titleOf(selected)}` : rel === "waits-for" || rel === "unlocks" ? `, ${RELATION_TEXT[rel].toLowerCase()}` : ""}`}
                title={station.stepKeys.map(titleOf).join("\n")} onClick={() => stationClick(station.stepKeys)} onDragStart={startDrag(station.stepKeys)} onDragEnd={endDrag}>
                {station.count}{station.hasAsu ? <span className="wfdv-asu-dot" aria-hidden="true" /> : null}
              </button> : null}
            </span>
          })}
        </div>)}
      </div>
    </div>
  }

  const legend = showDeps ? <ul className="wfdv-legend" aria-label="Dependency legend">
    <li><span className="wfdv-swatch is-rel-selected" aria-hidden="true" />Selected</li>
    <li><span className="wfdv-swatch is-rel-waits-for" aria-hidden="true" />Waits for / unlocks</li>
  </ul> : null

  return <section className="wfdv" aria-label="Workflow">
    <header className="wfdv-head">
      <div className="wfdv-heading">
        <h3 className="wfdv-title">Workflow</h3>
        <p className="wfdv-sub">{templateName} · {plural(snapshot.steps.length, "task")}</p>
      </div>
      <span className="wfdv-pill">Draft</span>
    </header>
    <div className="wfdv-controls">
      <div className="wfdv-seg" role="group" aria-label="Workflow view">
        {MODES.map(item => <button type="button" key={item.id} aria-pressed={mode === item.id} onClick={() => setMode(item.id)}>{item.label}</button>)}
      </div>
      <select className="wfdv-filter" aria-label="Team filter" value={filter ?? ""} onChange={event => setFilter(event.target.value || null)}>
        <option value="">All</option>
        {teams.map(team => <option key={team.id} value={team.id}>{team.name}</option>)}
      </select>
    </div>
    <div className="wfdv-toolbar">
      <label className="wfdv-toggle"><input type="checkbox" checked={showDeps} onChange={event => setShowDeps(event.target.checked)} />Show dependencies</label>
      {mode !== "compact" ? <button type="button" className="btn small" onClick={toggleAll}>{allOpen ? "Collapse all" : "Expand all"}</button> : null}
      {onSelectGroup ? <button type="button" className="btn small" onClick={() => onSelectGroup(NEW_DEADLINE_GROUP)}>+ Deadline group</button> : null}
      {onAddTask ? <button type="button" className="btn small" onClick={addTask}>+ Task</button> : null}
      {conflicts.length ? <button type="button" className="wfdv-conflict" onClick={nextConflict} title="Tasks that wait for something due after them. Select the next one.">{plural(conflicts.length, "date conflict")}</button> : null}
      {legend}
    </div>
    <hr className="wfdv-divider" />
    <p role="status" className={`wfdv-status${status ? ` is-${status.tone}` : ""}`}>{status?.text ?? ""}</p>
    {mode === "detailed" ? detailed() : mode === "milestone" ? milestone() : compact()}
  </section>
}

