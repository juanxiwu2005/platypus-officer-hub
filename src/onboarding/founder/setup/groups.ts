import type { Person, Role, RoleFunction, WorkflowTeam } from "../../../data/types"
import type { ClubDraft } from "../../../data/settings"
import { MAX_ROLES, newRole, presidentRole } from "../../../data/structure"
import { WORKFLOW_PRESET_TEAMS } from "../../../data/workflowTeamDefaults"
import { MAX_WORKFLOW_TEAMS, teamNameError } from "../../../data/workflowTeamSettings"
import { setPersonName, treeOrderRoles } from "../team/rows"
import { onboardingCopy } from "../../copy"

/**
 * Work groups and roles for the ob-7 founder setup (Juanxi, 2026-12-02). Everything here is pure so it can be tested without a page.
 * The groups are the organization's workflow teams (Settings → Roles & teams and Settings → Workflow use the same ones): the four preset
 * groups keep their stable IDs, so the standard event steps stay with Finance, Marketing and so on, and, as in Settings, they can be renamed
 * but not removed. Groups the president adds get new IDs and can be removed again. A role's group is stored explicitly ("" = no group);
 * advisors are never in a group.
 */
const c = onboardingCopy.founder.groups

export type SetupStart = "standard" | "constitution" | "solo"

/** The four preset groups, with the IDs and names Settings uses. */
export const presetGroups = (): WorkflowTeam[] => WORKFLOW_PRESET_TEAMS.map(p => ({ id: p.id, name: p.name }))
export const isPresetGroup = (id: string) => WORKFLOW_PRESET_TEAMS.some(p => p.id === id)

/** Where a role starts: the preset group for its function (as Settings would place it), else no group. */
const EXTRA: Partial<Record<RoleFunction, string>> = { outreach: "marketing", membership: "operations" }
export function defaultGroup(fn: RoleFunction): string {
  if (fn === "advisor") return ""
  const key = WORKFLOW_PRESET_TEAMS.find(p => p.functions.includes(fn))?.key ?? EXTRA[fn]
  return WORKFLOW_PRESET_TEAMS.find(p => p.key === key)?.id ?? ""
}

/** The group a role is in now: its explicit choice if it has one and that group still exists, else its default. */
export function groupOf(teams: readonly WorkflowTeam[], roleTeams: Readonly<Record<string, string>>, role: Role): string {
  if (role.fn === "advisor") return ""
  const chosen = Object.hasOwn(roleTeams, role.id) ? roleTeams[role.id] : defaultGroup(role.fn)
  return chosen && teams.some(t => t.id === chosen) ? chosen : ""
}

/** The role → group map completeSetup stores: every role except advisors, explicitly. */
export function setupRoleTeams(teams: readonly WorkflowTeam[], roleTeams: Readonly<Record<string, string>>, roles: readonly Role[]): Record<string, string> {
  return Object.fromEntries(roles.filter(r => r.fn !== "advisor").map(r => [r.id, groupOf(teams, roleTeams, r)]))
}

/** Add a group named "New group", "New group 2"… Null at the limit Settings uses. */
export function addGroup(teams: readonly WorkflowTeam[]): { teams: WorkflowTeam[]; id: string } | null {
  if (teams.length >= MAX_WORKFLOW_TEAMS) return null
  const used = new Set(teams.map(t => t.name.trim().toLowerCase()))
  let name: string = c.newGroup, n = 2
  while (used.has(name.toLowerCase())) name = `${c.newGroup} ${n++}`
  const id = `workflow-team-${crypto.randomUUID()}`
  return { teams: [...teams, { id, name }], id }
}
export const renameGroup = (teams: readonly WorkflowTeam[], id: string, name: string): WorkflowTeam[] => teams.map(t => t.id === id ? { ...t, name: name.slice(0, 80) } : t)

/** Remove a group the president added; its roles move to no group. Preset groups stay. */
export function removeGroup(teams: readonly WorkflowTeam[], roleTeams: Readonly<Record<string, string>>, id: string): { teams: WorkflowTeam[]; roleTeams: Record<string, string> } {
  if (isPresetGroup(id)) return { teams: [...teams], roleTeams: { ...roleTeams } }
  return { teams: teams.filter(t => t.id !== id), roleTeams: Object.fromEntries(Object.entries(roleTeams).map(([role, team]) => [role, team === id ? "" : team])) }
}

/** The first problem with the group names (the same rules as Settings), or null. */
export function groupsError(teams: readonly WorkflowTeam[]): string | null {
  for (const t of teams) { const e = teamNameError(teams, t.id, t.name); if (e) return e }
  return null
}

/** The standard officers: the president and five roles. The president keeps their own person; every other seat starts without a name. */
const STANDARD: { title: string; under: "president" | "vp" }[] = [
  { title: "Vice president", under: "president" }, { title: "Treasurer", under: "vp" }, { title: "Events lead", under: "vp" },
  { title: "Marketing lead", under: "president" }, { title: "Secretary", under: "president" },
]
/** The roles and people a start choice gives. The constitution starts from the standard officers until its reading arrives. */
export function rolesForStart(start: SetupStart, base: Pick<ClubDraft, "roles" | "people">): { roles: Role[]; people: Person[] } {
  const found = presidentRole(base.roles)
  const holder = base.people.find(p => p.id === found?.holderId)
  const president: Role = found ? { ...found, displayName: found.displayName.trim() || "President", reportsToId: null } : { ...newRole("President", null), fn: "president" }
  const people = holder ? [{ ...holder, roleId: president.id }] : []
  if (start === "solo") return { roles: [president], people }
  const vp = newRole(STANDARD[0].title, president.id)
  const rest = STANDARD.slice(1).map(s => newRole(s.title, s.under === "vp" ? vp.id : president.id))
  return { roles: treeOrderRoles([president, vp, ...rest]), people }
}

/** Add a role under another one (the same group by default). Titles differ: "New role", "New role 2"… */
export function addRoleUnder(roles: Role[], parentId: string | null): { roles: Role[]; id: string } | null {
  if (roles.length >= MAX_ROLES) return null
  const taken = new Set(roles.map(r => r.displayName.trim().toLowerCase()))
  const base = onboardingCopy.founder.team.newRole
  let title: string = base, n = 2
  while (taken.has(title.toLowerCase())) title = `${base} ${n++}`
  const parent = roles.find(r => r.id === parentId) ?? presidentRole(roles) ?? null
  const role = newRole(title, parent?.id ?? null)
  return { roles: treeOrderRoles([...roles, role]), id: role.id }
}

/** Fictional names for "Use sample names" (study rule: fictional people only). Names already in use are skipped. */
export const SAMPLE_NAMES = ["Jordan Lee", "Sam Patel", "Riley Chen", "Morgan Diaz", "Taylor Kim", "Casey Nguyen", "Jamie Park", "Avery Brooks", "Quinn Foster", "Drew Alvarez"]
export function sampleNames(roles: Role[], people: Person[]): { roles: Role[]; people: Person[] } {
  const used = new Set(people.map(p => p.name.trim().toLowerCase()))
  const free = SAMPLE_NAMES.filter(n => !used.has(n.toLowerCase()))
  let out = { roles, people }
  for (const r of roles) {
    if (!free.length) break
    if (r.fn === "president" || out.people.some(p => p.id === r.holderId && p.name.trim())) continue
    out = setPersonName(out.roles, out.people, r.id, free.shift()!)
  }
  return out
}
