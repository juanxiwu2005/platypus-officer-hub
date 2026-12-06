import { isOfficer } from "./capabilities"
import { holdsSeat } from "./seats"
import type { DemoState, Role, StepTemplate } from "./types"
import { defaultTeamFor } from "./workflowTeamDefaults"

const staffed = (s: DemoState, role: Role) => role.fn !== "advisor" && !!role.holderId
  && s.people.some(person => person.id === role.holderId && person.roleId === role.id && isOfficer(person))
  && holdsSeat(s, role.holderId)

export function eligibleEventTeamLeads(s: DemoState): string[] {
  return s.roles.filter(role => staffed(s, role)).map(role => role.holderId!)
}

export function teamTaskOwner(s: DemoState, teamId: string | undefined, eventLead?: string) {
  if (!teamId) return { role: null, source: null } as const
  const appointed = eventLead && s.roles.find(role => role.holderId === eventLead && staffed(s, role))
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
