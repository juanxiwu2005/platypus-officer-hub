import { isOfficer } from "./capabilities"
import { holdsSeat } from "./seats"
import type { DemoState, Role, StepTemplate } from "./types"
import { defaultTeamFor } from "./workflowTeamDefaults"

/**
 * A non-advisor seat with a current officer named to it. The president may choose such an officer as an event's team lead
 * even before they finish their welcome (Juanxi 2026-12-11): their tasks then wait in Not claimed, named to them (§11.5).
 */
const named = (s: DemoState, role: Role) => role.fn !== "advisor" && !!role.holderId
  && s.people.some(person => person.id === role.holderId && person.roleId === role.id && isOfficer(person))
/** A named seat whose officer holds it, so tasks can be accepted for them. Only these are picked by default. */
const staffed = (s: DemoState, role: Role) => named(s, role) && holdsSeat(s, role.holderId!)

/** Everyone who can be chosen as an event's team lead: every named, non-advisor officer, joined or not. */
export function eligibleEventTeamLeads(s: DemoState): string[] {
  return s.roles.filter(role => named(s, role)).map(role => role.holderId!)
}

export function teamTaskOwner(s: DemoState, teamId: string | undefined, eventLead?: string) {
  if (!teamId) return { role: null, source: null } as const
  const appointed = eventLead && s.roles.find(role => role.holderId === eventLead && named(s, role))
  if (appointed) return { role: appointed, source: "event" } as const
  const teams = s.org.workflowTeams ?? []
  const ofTeam = (role: Role) => (s.org.workflowRoleTeams?.[role.id] ?? defaultTeamFor(role, teams, s.org.workflowPresetTeamIds)) === teamId
  const clubLead = teams.find(team => team.id === teamId)?.leadRoleId
  const lead = clubLead && s.roles.find(role => role.id === clubLead && ofTeam(role) && staffed(s, role))
  if (lead) return { role: lead, source: "club" } as const
  const fallback = s.roles.find(role => ofTeam(role) && staffed(s, role))
  return fallback ? { role: fallback, source: "team" } as const : { role: null, source: null } as const
}

/** Resolve only the explicitly dynamic tasks. Older saved choices, including a vacant owner, stay intact. */
export function resolveTeamTaskOwners(s: DemoState, steps: readonly StepTemplate[], stepTeams: Readonly<Record<string, string>>, leads?: Readonly<Record<string, string>>): StepTemplate[] {
  return steps.map(step => {
    if (!step.teamDefaultOwner) return step
    const teamId = stepTeams[step.key], { role } = teamTaskOwner(s, teamId, leads?.[teamId])
    return { ...step, ownerRoleId: role?.id ?? null, ...(role ? { fn: role.fn } : {}) }
  })
}

/**
 * Workflow templates are organized by team, and people are picked when an event is created (Juanxi 2026-12-12). So a template
 * task on a team with no owner follows the team default in the new event. A fixed owner, including an older saved one, stays.
 */
export function withTeamDefaultForUnsetOwners(steps: readonly StepTemplate[], stepTeams: Readonly<Record<string, string>>): StepTemplate[] {
  return steps.map(step => step.teamDefaultOwner || step.ownerRoleId || !stepTeams[step.key] ? step : { ...step, ownerRoleId: null, teamDefaultOwner: true as const })
}

/**
 * Every task on a team follows the team default: the Team lead picked for that team when an event is created (Juanxi 2026-12-12,
 * "switch them all to the team lead"). A fixed owner on such a task is dropped; its function stays. A task with no team keeps its
 * owner. Returns the same array when nothing changes.
 */
export function withTeamDefaultOwners(steps: readonly StepTemplate[], stepTeams: Readonly<Record<string, string>>): StepTemplate[] {
  const fixed = (step: StepTemplate) => !!stepTeams[step.key] && (!step.teamDefaultOwner || !!step.ownerRoleId)
  if (!steps.some(fixed)) return steps as StepTemplate[]
  return steps.map(step => fixed(step) ? { ...step, ownerRoleId: null, teamDefaultOwner: true as const } : step)
}
