import type { DemoState, Role } from "../../data/types"
import { teamTaskOwner } from "../../data/teamTaskOwner"
import { roleLabels } from "../../data/structure"
import type { BuilderSnapshot, BuilderTeam } from "./model"

export interface OwnerContext {
  state: DemoState
  roles: readonly Role[]
  roleTeams: Readonly<Record<string, string>>
  teams: readonly BuilderTeam[]
}

export function ownerContext(state: DemoState, teams: readonly BuilderTeam[]): OwnerContext {
  return { state, roles: state.roles, roleTeams: state.org.workflowRoleTeams ?? {}, teams }
}

/** The roles on a team, in role order. Advisors never own workflow tasks. */
export function teamRoles(context: OwnerContext, teamId: string): Role[] {
  return context.roles.filter(role => role.fn !== "advisor" && context.roleTeams[role.id] === teamId)
}

export interface TeamDefaultOwner { roleId: string | null; hasLead: boolean }

/** The current staffed lead, a staffed fallback role, or nobody. */
export function teamDefaultOwner(context: OwnerContext, teamId: string | undefined, eventLead?: string): TeamDefaultOwner {
  const { role, source } = teamTaskOwner(context.state, teamId, eventLead)
  return { roleId: role?.id ?? null, hasLead: source === "club" || source === "event" }
}

/** Mark new team tasks as dynamic. An older fixed owner remains fixed even if it matches the current team lead. */
export function withTeamOwners(before: BuilderSnapshot, next: BuilderSnapshot, context: OwnerContext): BuilderSnapshot {
  const previous = new Set(before.steps.map(step => step.key))
  const teamIds = new Set(context.teams.map(team => team.id))
  const steps = next.steps.map(step => previous.has(step.key) || !teamIds.has(next.stepTeams[step.key])
    ? step
    : { ...step, ownerRoleId: null, teamDefaultOwner: true as const })
  return steps.every((step, i) => step === next.steps[i]) ? next : { ...next, steps }
}

/** "Jordan Patel (Events lead)"; an empty seat reads "Open seat (Vice president)". */
export function ownerOptionLabel(state: Pick<DemoState, "roles" | "people">, roleId: string, labels = roleLabels(state.roles)): string {
  const role = state.roles.find(item => item.id === roleId)
  if (!role) return "Missing role"
  const holder = role.holderId ? state.people.find(person => person.id === role.holderId)?.name.trim() : undefined
  return `${holder || "Open seat"} (${labels.get(role.id) ?? role.displayName})`
}

export interface OwnerGroup { label: string; roleIds: string[] }

/** The owner choices, grouped by team in team order; roles on no team come last. The task's own team, when given, comes first. */
export function ownerGroups(context: OwnerContext, firstTeamId?: string): OwnerGroup[] {
  const ordered = [...context.teams].sort((a, b) => Number(b.id === firstTeamId) - Number(a.id === firstTeamId))
  const grouped = ordered.map(team => ({ label: team.name, roleIds: teamRoles(context, team.id).map(role => role.id) })).filter(group => group.roleIds.length)
  const placed = new Set(grouped.flatMap(group => group.roleIds))
  const rest = context.roles.filter(role => role.fn !== "advisor" && !placed.has(role.id)).map(role => role.id)
  return rest.length ? [...grouped, { label: grouped.length ? "Other roles" : "Roles", roleIds: rest }] : grouped
}
