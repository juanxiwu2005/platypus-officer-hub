import type { DemoState, Role, StepTemplate } from "../../data/types"
import { roleLabels } from "../../data/structure"
import type { BuilderSnapshot, BuilderTeam } from "./model"

/**
 * Who does a task by default (DECISIONS §6a): a task in a team's row belongs to that team's lead role, else to the team's
 * first role. Moving a task to another team changes its owner only while it still has the old team's default, so an owner
 * someone picked by hand never changes behind their back.
 */
export interface OwnerContext {
  roles: readonly Role[]
  /** Role id → team id (Settings › People & teams). */
  roleTeams: Readonly<Record<string, string>>
  teams: readonly BuilderTeam[]
}

export function ownerContext(state: Pick<DemoState, "roles" | "org">, teams: readonly BuilderTeam[]): OwnerContext {
  // An event's own copy of its teams may predate team leads; the club's teams name the lead today.
  const live = state.org.workflowTeams ?? []
  return {
    roles: state.roles,
    roleTeams: state.org.workflowRoleTeams ?? {},
    teams: teams.map(team => team.leadRoleId !== undefined ? team : { ...team, leadRoleId: live.find(item => item.id === team.id)?.leadRoleId }),
  }
}

/** The roles on a team, in role order. Advisors never own workflow tasks. */
export function teamRoles(context: OwnerContext, teamId: string): Role[] {
  return context.roles.filter(role => role.fn !== "advisor" && context.roleTeams[role.id] === teamId)
}

export interface TeamDefaultOwner { roleId: string | null; hasLead: boolean }

/** The team's lead role when it still exists; else the team's first role; else nobody. */
export function teamDefaultOwner(context: OwnerContext, teamId: string | undefined): TeamDefaultOwner {
  if (!teamId) return { roleId: null, hasLead: false }
  const lead = context.teams.find(team => team.id === teamId)?.leadRoleId
  if (lead && context.roles.some(role => role.id === lead && role.fn !== "advisor")) return { roleId: lead, hasLead: true }
  return { roleId: teamRoles(context, teamId)[0]?.id ?? null, hasLead: false }
}

const withOwner = (step: StepTemplate, roleId: string, context: OwnerContext): StepTemplate => {
  const role = context.roles.find(item => item.id === roleId)
  return { ...step, ownerRoleId: roleId, ...(role ? { fn: role.fn } : {}) }
}

/**
 * Applies the default-owner rules to one edit. A new task with no owner gets its team's default. A task whose team changed gets
 * the new team's default only if this edit did not also change its owner and its owner was the old team's default.
 */
export function withTeamOwners(before: BuilderSnapshot, next: BuilderSnapshot, context: OwnerContext): BuilderSnapshot {
  const previous = new Map(before.steps.map(step => [step.key, step]))
  let changed = false
  const steps = next.steps.map(step => {
    const old = previous.get(step.key), team = next.stepTeams[step.key]
    if (!old) {
      if (step.ownerRoleId || !team) return step
      const fallback = teamDefaultOwner(context, team).roleId
      if (!fallback) return step
      changed = true
      return withOwner(step, fallback, context)
    }
    const oldTeam = before.stepTeams[step.key]
    if (!team || team === oldTeam || step.ownerRoleId !== old.ownerRoleId || !old.ownerRoleId) return step
    if (old.ownerRoleId !== teamDefaultOwner(context, oldTeam).roleId) return step
    const fallback = teamDefaultOwner(context, team).roleId
    if (!fallback || fallback === step.ownerRoleId) return step
    changed = true
    return withOwner(step, fallback, context)
  })
  return changed ? { ...next, steps } : next
}

/** "Jordan Patel (Events lead)"; an empty seat reads "Open seat (Vice president)". */
export function ownerOptionLabel(state: Pick<DemoState, "roles" | "people">, roleId: string, labels = roleLabels(state.roles)): string {
  const role = state.roles.find(item => item.id === roleId)
  if (!role) return "Missing role"
  const holder = role.holderId ? state.people.find(person => person.id === role.holderId)?.name.trim() : undefined
  return `${holder || "Open seat"} (${labels.get(role.id) ?? role.displayName})`
}

export interface OwnerGroup { label: string; roleIds: string[] }

/** The owner choices, grouped by team in team order; roles on no team come last. */
export function ownerGroups(context: OwnerContext): OwnerGroup[] {
  const grouped = context.teams.map(team => ({ label: team.name, roleIds: teamRoles(context, team.id).map(role => role.id) })).filter(group => group.roleIds.length)
  const placed = new Set(grouped.flatMap(group => group.roleIds))
  const rest = context.roles.filter(role => role.fn !== "advisor" && !placed.has(role.id)).map(role => role.id)
  return rest.length ? [...grouped, { label: grouped.length ? "Other roles" : "Roles", roleIds: rest }] : grouped
}
