import { deadlineGroupLabel, deadlineGroupOf } from "../../engine/deadlineGroups"
import { taskCalendarOffset, workflowMilestoneSteps } from "../../engine/workflowMilestones"
import { addDays, fmtShort } from "../../lib/dates"
import { graphError, type BuilderSnapshot, type BuilderTeam } from "./model"

/** Settings acceptance round 1 hides dependency authoring while stored links still drive the engine. */
export const WORKFLOW_DEPENDENCIES_VISIBLE: boolean = false

/** One task the selected task could wait for, in the "Waits for" search (DECISIONS §6b). */
export interface WaitOption {
  key: string
  title: string
  teamName: string
  /** The deadline it is listed under: the deadline group, else the exact day offset. */
  groupKey: string
  groupLabel: string
  /** Why it cannot be chosen; null when it can. */
  reason: string | null
}

export const LOOP_REASON = "Would make a loop"
export const LATER_REASON = "Due after this task"

/** Words match the title, team, deadline label ("T-14" or "T−14") and the example date, in any order. */
const normalise = (text: string) => text.toLowerCase().replace(/[−–]/g, "-")
export const waitMatches = (option: WaitOption, query: string): boolean => {
  const words = normalise(query).split(/\s+/).filter(Boolean)
  const hay = normalise(`${option.title} ${option.teamName} ${option.groupLabel}`)
  return words.every(word => hay.includes(word))
}

/**
 * Every task except this one and those it already waits for, earliest deadline first, then in team order. A task that would make
 * a loop (counting team routes where they still count) or that is due after this task is listed with the reason, not hidden.
 */
export function waitOptions(snapshot: BuilderSnapshot, stepKey: string, teams: readonly BuilderTeam[], eventDate: string): WaitOption[] {
  const step = snapshot.steps.find(item => item.key === stepKey)
  if (!step) return []
  const graph = snapshot.milestoneGraph, waits = step.dependsOn ?? []
  const offsetOf = (key: string) => graph ? taskCalendarOffset(graph, key) : null
  const own = offsetOf(stepKey)
  const dayOne = graph?.eventDays[0]?.offsetDays ?? 0
  const teamIndex = (key: string) => { const at = teams.findIndex(team => team.id === snapshot.stepTeams[key]); return at < 0 ? teams.length : at }
  const loops = (key: string) => {
    const steps = snapshot.steps.map(item => item.key === stepKey ? { ...item, dependsOn: [...waits, key] } : item)
    return !!graphError(graph ? workflowMilestoneSteps(steps, graph) : steps)
  }
  const options = snapshot.steps.filter(item => item.key !== stepKey && !waits.includes(item.key)).map(item => {
    const group = graph ? deadlineGroupOf(graph, item.key) : null, offset = offsetOf(item.key)
    const sortOffset = group?.offsetDays ?? offset
    const label = sortOffset === null ? "No deadline" : `${deadlineGroupLabel(sortOffset)} · ${fmtShort(addDays(eventDate, dayOne + sortOffset))}`
    const reason = loops(item.key) ? LOOP_REASON : own !== null && offset !== null && offset > own ? LATER_REASON : null
    return {
      option: { key: item.key, title: item.title || "Untitled task", teamName: teams.find(team => team.id === snapshot.stepTeams[item.key])?.name ?? "No team", groupKey: group?.id ?? (sortOffset === null ? "none" : `offset:${sortOffset}`), groupLabel: label, reason },
      sortOffset: sortOffset ?? Number.MAX_SAFE_INTEGER, team: teamIndex(item.key),
    }
  })
  return options.sort((a, b) => a.sortOffset - b.sortOffset || a.team - b.team).map(item => item.option)
}

/** The matching options in their deadline groups, in order. */
export function groupWaitOptions(options: readonly WaitOption[]): { key: string; label: string; options: WaitOption[] }[] {
  const groups: { key: string; label: string; options: WaitOption[] }[] = []
  for (const option of options) {
    const last = groups.at(-1)
    if (last?.key === option.groupKey) last.options.push(option)
    else groups.push({ key: option.groupKey, label: option.groupLabel, options: [option] })
  }
  return groups
}
