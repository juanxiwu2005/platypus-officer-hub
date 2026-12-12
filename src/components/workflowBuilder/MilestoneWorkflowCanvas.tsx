import { useEffect, useMemo, useRef, useState, type CSSProperties, type MouseEvent, type PointerEvent } from "react"
import type { StepTemplate, WorkflowMilestoneGraph } from "../../data/types"
import { workflowMilestoneDates, WORKFLOW_DONE, WORKFLOW_START } from "../../engine/workflowMilestones"
import { workflowStepKind } from "../../engine/workflowStepKind"
import { fmtShort } from "../../lib/dates"
import { buildDeadlineLaneLayout, buildLaneLayout, deadlineLaneTarget, clearLaneOrder, hasLaneOrder, laneDropSlots, moveLane, nearestDropSlot, type DeadlineLaneCell, type Lane, type LaneDropSlot, type LaneStation } from "./laneLayout"
import "./lane-editor.css"
import { teamTone } from "../../engine/teamOrgChart"
import { taskOrderArrow, type ViewTeam } from "./views/deadlineLayout"
import { MAX_STEPS } from "../../engine/workflow"

interface CanvasProps {
  steps: StepTemplate[]; graph: WorkflowMilestoneGraph; teams: readonly ViewTeam[]
  eventDate: string; selected: string | null
  onSelect: (id: string) => void
}

interface SequenceProps extends CanvasProps {
  mode?: "sequence"
  selectMode: boolean; checked: ReadonlySet<string>
  /** Branch tasks report here instead of onSelect while selectMode is on. */
  onToggleCheck: (stepKey: string) => void
  onMove: (stepId: string, branchId: string, targetId?: string, before?: boolean) => void
  onAddTask: (branchId?: string) => void
  /** Up/down arrows on a lane and "Auto-arrange lanes" save the graph with the new lane positions. */
  onLaneOrder: (graph: WorkflowMilestoneGraph) => void
}

interface DeadlineProps extends CanvasProps {
  mode: "deadline"
  stepTeams: Record<string, string>
  teamFilter: readonly string[]
  laneOrder: readonly string[]
  onLaneOrder: (ids: string[]) => void
  onMoveToCell: (keys: string[], teamId: string | null, groupId: string) => void
  onAddTask: (teamId: string, groupId: string) => void
  onReorder?: (key: string, target: string, before: boolean) => void
  onSelectGroup: (groupId: string) => void
}

export type MilestoneWorkflowCanvasProps = SequenceProps | DeadlineProps
type DropTarget = LaneDropSlot | DeadlineLaneCell
interface Gesture { pointerId: number; stepId: string; x: number; y: number; clientX: number; clientY: number; scrollLeft: number; scrollTop: number; active: boolean; slots: LaneDropSlot[]; startCell?: string }
interface Moving { stepId: string; x: number; y: number; slots: LaneDropSlot[]; near: DropTarget | null; order?: { target: string; before: boolean } }
/** A drop counts when the pointer is this close to a diamond, in screen pixels. */
const SNAP_PX = 48
const MISSED_DROP = "Dropped away from a diamond, so nothing changed. Drop a step on a diamond."
const MIN_ZOOM = 0.5, MAX_ZOOM = 1.6, READABLE_ZOOM = 0.85, ZOOM_STEP = 0.15

const stationTestId = (station: LaneStation) => station.id === WORKFLOW_START ? "workflow-start" : station.id === WORKFLOW_DONE ? "workflow-done" : station.kind === "day" ? `workflow-event-day-${(station.dayIndex ?? 0) + 1}` : `workflow-task-${station.id}`

/** The workflow canvas adapts the same controls and drag gestures to the legacy route or deadline layout. */
export function MilestoneWorkflowCanvas(props: MilestoneWorkflowCanvasProps) {
  const { steps, graph, teams, eventDate, selected, onSelect } = props
  const sequence = props.mode === "deadline" ? null : props
  const deadline = props.mode === "deadline" ? props : null
  const selectMode = sequence?.selectMode ?? false
  const viewport = useRef<HTMLDivElement>(null), stage = useRef<HTMLDivElement>(null), gesture = useRef<Gesture | null>(null), suppressClick = useRef(false)
  const [available, setAvailable] = useState(1040), [zoom, setZoom] = useState<number | null>(null), [moving, setMoving] = useState<Moving | null>(null), [dropNote, setDropNote] = useState("")
  const isDeadline = !!deadline
  const layout = useMemo(() => isDeadline ? null : buildLaneLayout(steps, graph, { availableWidth: available - 4, spacing: "compact" }), [isDeadline, steps, graph, available])
  const stepTeams = deadline?.stepTeams, filter = deadline?.teamFilter, order = deadline?.laneOrder
  const calendar = useMemo(() => stepTeams && filter ? buildDeadlineLaneLayout(steps, graph, {
    teams, stepTeams, filter, order, availableWidth: available - 4,
  }) : null, [steps, graph, teams, stepTeams, filter, order, available])
  const scene = (layout ?? calendar)!
  const dates = useMemo(() => workflowMilestoneDates(graph, eventDate), [graph, eventDate])
  // Each sequence lane's up/down result, worked out once per layout so an arrow is disabled when it would change nothing.
  const laneMoves = useMemo(() => new Map(layout?.lanes.map(lane => [lane.branch.id, {
    up: moveLane(steps, graph, lane.branch.id, -1, { availableWidth: available - 4, spacing: "compact" }),
    down: moveLane(steps, graph, lane.branch.id, 1, { availableWidth: available - 4, spacing: "compact" }),
  }])), [layout, steps, graph, available])
  // Fit shows the whole chart; the default opens at a readable size and scrolls sideways when the chart is wider.
  const fit = Math.min(1, Math.max(MIN_ZOOM, (available - 4) / scene.width))
  const scale = zoom ?? Math.max(READABLE_ZOOM, fit)
  const cancel = () => { gesture.current = null; setMoving(null) }
  // A task's ring takes its branch line's colour (lane-editor.css --wfx-line).
  const toneOfBranch = (branchId: string) => { const lane = layout?.lanes.find(item => item.branch.id === branchId); return lane ? teamOf(lane).tone : "none" }
  const teamOf = (lane: Lane) => {
    const index = teams.findIndex(team => team.id === lane.branch.teamId)
    return { name: index < 0 ? "Choose team" : teams[index].name, tone: String(teamTone(teams, lane.branch.teamId) ?? "none") }
  }

  useEffect(() => {
    const element = viewport.current
    if (!element) return
    const measure = () => setAvailable(element.clientWidth || 1040)
    measure()
    if (typeof ResizeObserver !== "undefined") { const observer = new ResizeObserver(measure); observer.observe(element); return () => observer.disconnect() }
    window.addEventListener("resize", measure); return () => window.removeEventListener("resize", measure)
  }, [])
  useEffect(() => {
    const escape = (event: KeyboardEvent) => { if (event.key === "Escape" && gesture.current) { event.preventDefault(); event.stopPropagation(); suppressClick.current = true; cancel() } }
    window.addEventListener("keydown", escape, true); return () => window.removeEventListener("keydown", escape, true)
  }, [])
  const selectedLane = layout?.lanes.find(item => `branch:${item.branch.id}` === selected)
  const selectedPoint = calendar
    ? calendar.stations.find(station => `group:${station.id}` === selected)
      ?? calendar.lanes.flatMap(row => row.cells.flatMap(cell => cell.points)).find(point => point.step.key === selected)
    : layout?.stations.find(station => station.id === selected) ?? layout?.points.find(point => point.step.key === selected)
      ?? (selectedLane ? { x: selectedLane.x + selectedLane.width / 2, y: selectedLane.y + 20 } : null)
  const selectedX = selectedPoint?.x, selectedY = selectedPoint?.y
  useEffect(() => {
    const element = viewport.current
    if (!element) return
    if (selectedX === undefined || selectedY === undefined) {
      if (!selected && !isDeadline) element.scrollTop = Math.max(0, scene.mainY * scale - (element.clientHeight || 560) / 2)
      return
    }
    const x = selectedX * scale, y = selectedY * scale
    if (x < element.scrollLeft + 60 || x > element.scrollLeft + element.clientWidth - 60) element.scrollLeft = Math.max(0, x - element.clientWidth / 2)
    if (y < element.scrollTop + 60 || y > element.scrollTop + element.clientHeight - 100) element.scrollTop = Math.max(0, y - element.clientHeight / 2)
  }, [selected, selectedX, selectedY, isDeadline, scene.mainY, scale])

  // Tasks in a lane and tasks on the main line drag the same way; event days, Start and Done stay put.
  const begin = (event: PointerEvent<HTMLButtonElement>, stepId: string, x: number, y: number, startCell?: string) => {
    if (event.button !== 0 || gesture.current) return
    suppressClick.current = false
    gesture.current = { pointerId: event.pointerId, stepId, x, y, clientX: event.clientX, clientY: event.clientY, scrollLeft: viewport.current?.scrollLeft ?? 0, scrollTop: viewport.current?.scrollTop ?? 0, active: false, slots: [], startCell }
    event.currentTarget.setPointerCapture?.(event.pointerId)
  }
  const position = (event: PointerEvent<HTMLButtonElement>, active: Gesture) => ({ x: active.x + (event.clientX - active.clientX + (viewport.current?.scrollLeft ?? 0) - active.scrollLeft) / scale, y: active.y + (event.clientY - active.clientY + (viewport.current?.scrollTop ?? 0) - active.scrollTop) / scale })
  const target = (event: PointerEvent<HTMLButtonElement>, active: Gesture, point: { x: number; y: number }): DropTarget | null => {
    if (calendar && stage.current && viewport.current) {
      const bounds = stage.current.getBoundingClientRect(), visible = viewport.current.getBoundingClientRect()
      if (event.clientX < visible.left || event.clientX >= visible.right || event.clientY < visible.top || event.clientY >= visible.bottom) return null
      return deadlineLaneTarget(calendar, (event.clientX - bounds.left) / scale, (event.clientY - bounds.top) / scale)
    }
    return nearestDropSlot(active.slots, point.x, point.y, SNAP_PX / scale)
  }
  const orderAt = (active: Gesture, slot: DropTarget | null, clientY: number) => {
    if (!stage.current || !slot || !("groupId" in slot) || slot.id !== active.startCell) return
    const y = (clientY - stage.current.getBoundingClientRect().top) / scale
    const target = slot.points.find(point => y < point.y + 30) ?? slot.points.at(-1)
    if (!target || target.step.key === active.stepId) return
    return { target: target.step.key, before: y < target.y }
  }
  const shiftTask = (cell: DeadlineLaneCell, key: string) => {
    if (moving?.near?.id !== cell.id || !moving.order) return 0
    const keys = cell.points.map(point => point.step.key)
    const start = keys.indexOf(moving.stepId), current = keys.indexOf(key)
    const end = keys.indexOf(moving.order.target) + (moving.order.before ? 0 : 1)
    if (start < current && current < end) return -60
    if (end <= current && current < start) return 60
    return 0
  }
  const move = (event: PointerEvent<HTMLButtonElement>) => {
    const active = gesture.current
    if (!active || active.pointerId !== event.pointerId) return
    if (!active.active && Math.hypot(event.clientX - active.clientX, event.clientY - active.clientY) < 7) return
    if (!active.active) { active.active = true; active.slots = layout ? laneDropSlots(layout, active.stepId) : []; setDropNote("") }
    suppressClick.current = true; event.preventDefault()
    const point = position(event, active)
    const near = target(event, active, point)
    setMoving({ stepId: active.stepId, ...point, slots: active.slots, near, order: orderAt(active, near, event.clientY) })
    const element = viewport.current
    if (element && element.clientWidth > 0) {
      const bounds = element.getBoundingClientRect()
      if (event.clientX < bounds.left + 28) element.scrollLeft -= 16
      else if (event.clientX > bounds.right - 28) element.scrollLeft += 16
      if (event.clientY < bounds.top + 28) element.scrollTop -= 14
      else if (event.clientY > bounds.bottom - 28) element.scrollTop += 14
    }
  }
  const finish = (event: PointerEvent<HTMLButtonElement>) => {
    const active = gesture.current
    if (!active || active.pointerId !== event.pointerId) return
    const point = position(event, active), slot = active.active ? target(event, active, point) : null
    const order = orderAt(active, slot, event.clientY)
    cancel()
    if (event.currentTarget.hasPointerCapture?.(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId)
    if (order) deadline?.onReorder?.(active.stepId, order.target, order.before)
    else if (slot && "groupId" in slot) deadline?.onMoveToCell([active.stepId], slot.teamId || null, slot.groupId)
    else if (slot) sequence?.onMove(active.stepId, slot.branchId, slot.targetId, slot.before)
    else if (active.active) setDropNote(deadline ? "Drop a task in a team and deadline cell." : MISSED_DROP)
  }
  const dragHandlers = (stepId: string, x: number, y: number, cellId?: string) => ({
    onPointerDown: (event: PointerEvent<HTMLButtonElement>) => begin(event, stepId, x, y, cellId), onPointerMove: move, onPointerUp: finish,
    onPointerCancel: () => { suppressClick.current = true; cancel() }, onLostPointerCapture: cancel, onDragStart: (event: { preventDefault: () => void }) => event.preventDefault(),
  })
  /** A click right after a drag is the drag's own release, not a selection. */
  const swallowDragClick = (event: MouseEvent<HTMLButtonElement>) => {
    const swallow = suppressClick.current && event.detail !== 0
    suppressClick.current = false
    if (swallow) event.preventDefault()
    return swallow
  }
  const clickTask = (event: MouseEvent<HTMLButtonElement>, key: string) => {
    if (swallowDragClick(event)) return
    if (selectMode) sequence?.onToggleCheck(key)
    else onSelect(key)
  }
  const clickStation = (event: MouseEvent<HTMLButtonElement>, id: string) => { if (!swallowDragClick(event)) onSelect(id) }

  return <div className={`wfx is-compact${deadline ? " is-deadline" : ""}${moving?.order ? " is-reordering" : ""}`} data-testid="workflow-dot-canvas">
    <div className="wfx-controls">
      <div className="wfx-zoom" role="group" aria-label="Canvas zoom">
        <button type="button" className="btn small" aria-label="Zoom out" disabled={scale <= MIN_ZOOM} onClick={() => setZoom(Math.max(MIN_ZOOM, scale - ZOOM_STEP))}>−</button>
        <output aria-live="polite">{Math.round(scale * 100)}%</output>
        <button type="button" className="btn small" aria-label="Zoom in" disabled={scale >= MAX_ZOOM} onClick={() => setZoom(Math.min(MAX_ZOOM, scale + ZOOM_STEP))}>+</button>
        <button type="button" className="btn small" onClick={() => setZoom(fit)}>Fit</button>
      </div>
      {(deadline ? !!deadline.laneOrder.length : hasLaneOrder(graph)) && <button type="button" className="btn small btn-quiet" data-testid="workflow-auto-arrange" title="Let Platypus place the team lanes again" onClick={() => { if (deadline) deadline.onLaneOrder([]); else sequence?.onLaneOrder(clearLaneOrder(graph)) }}>Auto-arrange lanes</button>}
    </div>
    <p className="small wfx-drop-note" role="status" data-testid="workflow-drop-note">{dropNote}</p>
    <div className="wfx-scroll" ref={viewport} role="region" tabIndex={0} aria-label={deadline ? "Workflow deadlines and team lanes" : "Workflow main line and team branches"} style={{ "--wfx-scale": scale} as CSSProperties}>
      <div className="wfx-size" style={{ width: scene.width * scale, height: scene.height * scale }}>
        <div className="wfx-stage" ref={stage} style={{ width: scene.width, height: scene.height }}>
          {layout && sequence && <>
          {layout.lanes.map(lane => {
            const team = teamOf(lane), count = lane.branch.stepIds.length
            return <div key={lane.branch.id} data-testid={`workflow-segment-${lane.branch.id}`} data-branch-id={lane.branch.id} role="group" aria-label={`${team.name} branch`} className={`wfx-lane wfx-tone-${team.tone}${selected === `branch:${lane.branch.id}` ? " is-selected" : ""}${moving?.near && "branchId" in moving.near && moving.near.branchId === lane.branch.id ? " is-drop-target" : ""}`} style={{ left: lane.x, top: lane.y, width: lane.width, height: lane.height }}>
              <div className="wfx-lane-head">
                <button type="button" className="wfx-pill" data-testid={`workflow-branch-pill-${lane.branch.id}`} aria-label={`${team.name} · ${count} ${count === 1 ? "step" : "steps"}, edit branch`} aria-pressed={selected === `branch:${lane.branch.id}`} title={`${team.name} · ${count} ${count === 1 ? "step" : "steps"}`} onClick={() => onSelect(`branch:${lane.branch.id}`)}>{team.name} · {count} {count === 1 ? "step" : "steps"}</button>
                <span className="wfx-lane-tools">
                  {(["up", "down"] as const).map(way => {
                    const next = laneMoves.get(lane.branch.id)?.[way]
                    return <button key={way} type="button" className="wfx-add wfx-move" data-testid={`workflow-lane-${way}-${lane.branch.id}`} aria-label={`Move ${team.name} branch ${way}`} title={way === "up" ? "Move lane up" : "Move lane down"} disabled={!next} onClick={() => { if (next) sequence.onLaneOrder(next) }}>{way === "up" ? "↑" : "↓"}</button>
                  })}
                  <button type="button" className="wfx-add" aria-label={`Add task to ${team.name} branch`} title="Add task" onClick={() => sequence.onAddTask(lane.branch.id)}>+</button>
                </span>
              </div>
            </div>
          })}
          <svg className="wfx-lines" width={layout.width} height={layout.height} aria-hidden="true">
            <path className="wfx-main-track" data-testid="workflow-main-track" d={`M${layout.stations[0]?.x ?? 0} ${layout.mainY} H${layout.stations.at(-1)?.x ?? layout.width}`} />
            {layout.lanes.map(lane => <path key={lane.branch.id} className={`wfx-branch-track wfx-tone-${teamOf(lane).tone}`} data-testid="workflow-branch-track" data-branch-id={lane.branch.id} d={lane.path} />)}
          </svg>
          {layout.stations.map(station => {
            const situation = station.step && workflowStepKind(station.step) === "situation", dragging = moving?.stepId === station.id
            return <button key={station.id} type="button" data-testid={stationTestId(station)} data-station-id={station.id} title={station.title} aria-label={`Edit ${station.title}`} aria-pressed={selected === station.id} className={`wfx-station is-${station.kind}${situation ? " is-situation" : ""}${selected === station.id ? " is-selected" : ""}${dragging ? " is-dragging" : ""}`} style={{ left: dragging ? moving.x : station.x, top: dragging ? moving.y : station.y }} {...(station.kind === "task" ? dragHandlers(station.id, station.x, station.y) : {})} onClick={event => station.kind === "task" ? clickStation(event, station.id) : onSelect(station.id)}>
              <i aria-hidden="true" />
              <strong>{station.title}</strong>
              {station.kind === "day" && <><span>{dates[station.id] ? fmtShort(dates[station.id]) : "Date unavailable"}</span><small>{station.dayIndex === 0 ? "Event day" : `Event day + ${graph.eventDays[station.dayIndex ?? 0].offsetDays}`}</small></>}
            </button>
          })}
          {layout.points.map(point => {
            const key = point.step.key, isChecked = selectMode && sequence.checked.has(key), dragging = moving?.stepId === key
            return <button key={key} type="button" data-testid={`workflow-task-${key}`} data-branch-id={point.branchId} title={point.step.title} aria-label={`${selectMode ? "Select" : "Edit"} ${point.step.title}`} aria-pressed={selectMode ? isChecked : selected === key} className={`wfx-task wfx-tone-${toneOfBranch(point.branchId)}${workflowStepKind(point.step) === "situation" ? " is-situation" : ""}${!selectMode && selected === key ? " is-selected" : ""}${isChecked ? " is-checked" : ""}${dragging ? " is-dragging" : ""}`} style={{ left: dragging ? moving.x : point.x, top: dragging ? moving.y : point.y }} {...dragHandlers(key, point.x, point.y)} onClick={event => clickTask(event, key)}>
              <i aria-hidden="true">{isChecked ? "✓" : ""}</i>
              <strong>{point.step.title || "Untitled task"}</strong>
            </button>
          })}
          {moving?.slots.map(slot => <span key={slot.id} aria-hidden="true" data-testid="workflow-drop-slot" data-branch-id={slot.branchId} data-target-id={slot.targetId} data-before={slot.before === undefined ? undefined : String(slot.before)} className={`wfx-slot${moving.near?.id === slot.id ? " is-near" : ""}`} style={{ left: slot.x, top: slot.y }} />)}
          </>}
          {calendar && deadline && <>
            {calendar.lanes.map(({ team, y, height, cells }, index) => {
              const moveLane = (direction: -1 | 1) => {
                const neighbour = calendar.lanes[index + direction]
                if (!neighbour) return
                const all = [...deadline.laneOrder, ...teams.map(item => item.id), ""].filter((id, at, ids) => ids.indexOf(id) === at)
                const from = all.indexOf(team.id), to = all.indexOf(neighbour.team.id)
                all[from] = neighbour.team.id
                all[to] = team.id
                deadline.onLaneOrder(all)
              }
              return <div key={team.id} className={`wfx-lane wfx-deadline-lane wfx-tone-${team.tone}`} role="group" aria-label={team.name} style={{ top: y, height }}>
                <div className="wfx-deadline-team">
                  <span className="wfx-pill" title={team.name}>{team.name}</span>
                  <span className="wfx-lane-tools">
                    <button type="button" className="wfx-add wfx-move" aria-label={`Move ${team.name} lane up`} disabled={index === 0} onClick={() => moveLane(-1)}>↑</button>
                    <button type="button" className="wfx-add wfx-move" aria-label={`Move ${team.name} lane down`} disabled={index === calendar.lanes.length - 1} onClick={() => moveLane(1)}>↓</button>
                  </span>
                </div>
                {cells.map((cell, column) => <div key={cell.id} className={`wfx-deadline-cell${moving?.near?.id === cell.id ? " is-drop-target" : ""}`} data-testid={`workflow-lane-cell-${team.id}-${cell.groupId}`} style={{ left: cell.x, width: cell.width }}>
                  {cell.points.map(({ step, x, y }) => {
                    const dragging = moving?.stepId === step.key
                    return <button key={step.key} type="button" className={`wfx-task wfx-deadline-task${workflowStepKind(step) === "situation" ? " is-situation" : ""}${selected === step.key ? " is-selected" : ""}${dragging ? " is-dragging" : ""}`} data-testid={`workflow-task-${step.key}`} aria-pressed={selected === step.key} title={step.title} aria-label={`Edit ${step.title || "Untitled task"}`} style={{
                      left: x - cell.x, top: y - cell.y, width: cell.width - 36,
                      "--wfx-shift-x": dragging ? `${moving.x - x}px` : "0px",
                      "--wfx-shift-y": `${dragging ? moving.y - y : shiftTask(cell, step.key)}px`,
                    } as CSSProperties} {...dragHandlers(step.key, x, y, cell.id)} onClick={event => clickTask(event, step.key)}
                      aria-keyshortcuts="Alt+ArrowUp Alt+ArrowDown" onKeyDown={event => taskOrderArrow(event, cell.points.map(point => point.step.key), step.key, deadline.onReorder)}>
                      <i aria-hidden="true" /><strong>{step.title || "Untitled task"}</strong>
                    </button>
                  })}
                  {team.id && <button type="button" className="wfx-add wfx-deadline-add" aria-label={`Add task for ${team.name}, ${calendar.stations[column].title}`} disabled={steps.length >= MAX_STEPS} onClick={() => deadline.onAddTask(team.id, cell.groupId)}>+</button>}
                </div>)}
              </div>
            })}
            <svg className="wfx-lines" width={calendar.width} height={calendar.height} aria-hidden="true">
              <path className="wfx-main-track" data-testid="workflow-main-track" d={`M${calendar.stations[0]?.x ?? 0} ${calendar.mainY} H${calendar.stations.at(-1)?.x ?? calendar.width}`} />
              {calendar.lanes.map(lane => <g key={lane.team.id} className={`wfx-tone-${lane.team.tone}`}>
                <path className="wfx-branch-track wfx-deadline-guide" d={lane.track} />
                {lane.tasksTrack && <path className="wfx-branch-track wfx-deadline-stack" d={lane.tasksTrack} />}
              </g>)}
            </svg>
            {calendar.stations.map(station => <button key={station.id} type="button" className={`wfx-station wfx-deadline-station${station.eventDay ? " is-day" : ""}${selected === `group:${station.id}` ? " is-selected" : ""}`} data-testid={`workflow-deadline-station-${station.id}`} aria-pressed={selected === `group:${station.id}`} aria-label={`Edit deadline group ${station.title}`} style={{ left: station.x, top: station.y }} onClick={() => deadline.onSelectGroup(station.id)}>
              <i aria-hidden="true" /><strong>{station.title}</strong>
            </button>)}
          </>}
        </div>
      </div>
    </div>
    {layout && <ul className="wfx-legend small" aria-label="Legend">
      <li><i className="wfx-key is-core" aria-hidden="true" /><strong>Core step</strong></li>
      <li><i className="wfx-key is-situation" aria-hidden="true" /><strong>Conditional step</strong></li>
      <li><i className="wfx-key is-team" aria-hidden="true" /><strong>Team area</strong></li>
      <li><i className="wfx-key is-day" aria-hidden="true" /><strong>Event day</strong></li>
    </ul>}
    {!!layout?.unplaced.length && <section className="wfx-unplaced" aria-label="Tasks needing a workflow position"><span className="small muted">Choose a position for these tasks:</span>{layout.unplaced.map(step => <button key={step.key} type="button" className="btn small" data-testid={`workflow-task-${step.key}`} aria-label={`Edit ${step.title}`} onClick={() => onSelect(step.key)}>{step.title}</button>)}</section>}
  </div>
}
