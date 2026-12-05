import type { DemoState, Role, TeamDeletion, WorkflowPresetTeam, WorkflowTeam, WorkflowTemplate, WorkflowTemplateContent, WorkflowTemplateVersion } from "./types"
import { can } from "./capabilities"
import { effectiveStepTeams, getWorkflowTemplates, STANDARD_WORKFLOW_TEMPLATE_ID } from "./workflowTemplates"
import { defaultTeamFor, presetWorkflowStepTeams } from "./workflowTeamDefaults"
import { TEAM_TONES, teamTone } from "../engine/teamOrgChart"
import { sameJson } from "../lib/sameJson"

/*
 * Teams (DECISIONS §1.2, §4; REVIEW §3): the groups of roles that own work. They are stored on the club as `org.workflowTeams`
 * (the list) and `org.workflowRoleTeams` (role → team, "" = explicitly no team); the stored keys keep their older names. Teams are
 * edited only in Settings › People & roles, by whoever may change roles (`roles.edit`): saveRoles carries the list and the map
 * (teamsProblem, withTeams), and deleteTeam moves a team's roles and its tasks in the current workflows before it goes.
 */

export const MAX_WORKFLOW_TEAMS = 30
export interface TeamSnapshot { teams: WorkflowTeam[]; roleTeams: Record<string, string> }

/** The organization's teams and role → team map as stored now. */
export const teamSnapshot = (state: DemoState): TeamSnapshot => ({ teams: state.org.workflowTeams ?? [], roleTeams: state.org.workflowRoleTeams ?? {} })

/** A role's team: its stored choice ("" = no team) if that team exists, else the default for a role nobody placed yet. Advisors: none. */
export function teamOfRole(state: DemoState, snapshot: TeamSnapshot, role: Pick<Role, "id" | "fn">): string {
  if (role.fn === "advisor") return ""
  const chosen = Object.hasOwn(snapshot.roleTeams, role.id) ? snapshot.roleTeams[role.id] : defaultTeamFor(role, snapshot.teams, state.org.workflowPresetTeamIds)
  return chosen && snapshot.teams.some(team => team.id === chosen) ? chosen : ""
}

const withoutLead = (team: WorkflowTeam): WorkflowTeam => { const { leadRoleId: _lead, ...rest } = team; void _lead; return rest }
/**
 * Move one role to a team ("" = no team). Its old team loses it as lead. Null when the role cannot join a team (an advisor, an
 * unknown role or team). Works on a draft, so a role that is not saved yet can be placed too.
 */
export function withRoleTeam(snapshot: TeamSnapshot, roles: readonly Role[], roleId: string, teamId: string): TeamSnapshot | null {
  const role = roles.find(r => r.id === roleId)
  if (!role || role.fn === "advisor" || (teamId !== "" && !snapshot.teams.some(team => team.id === teamId))) return null
  const teams = snapshot.teams.map(team => team.leadRoleId === roleId && team.id !== teamId ? withoutLead(team) : team)
  return { teams, roleTeams: { ...snapshot.roleTeams, [roleId]: teamId } }
}

/** "New team", then "New team 2", "New team 3"… whichever is free. */
export function nextTeamName(teams: readonly WorkflowTeam[]): string {
  const used = new Set(teams.map(team => team.name.trim().toLowerCase()))
  if (!used.has("new team")) return "New team"
  let n = 2
  while (used.has(`new team ${n}`)) n++
  return `New team ${n}`
}

/** A new team with the first colour no other team has (by position once all six are used). */
export function newTeam(teams: readonly WorkflowTeam[], id: string): WorkflowTeam {
  const used = new Set(teams.map(team => teamTone(teams, team.id)))
  const tone = Array.from({ length: TEAM_TONES }, (_, i) => i).find(i => !used.has(i)) ?? teams.length % TEAM_TONES
  return { id, name: nextTeamName(teams), tone }
}

/** Why a team name cannot be saved, or null. Names are distinct (ignoring case), not empty, up to 80 characters. */
export function teamNameError(teams: readonly WorkflowTeam[], teamId: string, name: string): string | null {
  if (!name.trim()) return "Give the team a name."
  if (name.length > 80) return "Keep the team name under 80 characters."
  if (teams.some(team => team.id !== teamId && team.name.trim().toLowerCase() === name.trim().toLowerCase())) return "Another team has this name."
  return null
}

/**
 * The workflow the club starts events from (the default template): its name, and how many of its steps each team owns.
 * Counted from the latest saved version, else the draft, else the preset grouping of its steps.
 */
export function teamStepCounts(state: DemoState): { templateName: string; counts: Record<string, number> } {
  const templates = getWorkflowTemplates(state)
  const template = templates.find(t => t.id === (state.org.defaultWorkflowTemplateId ?? STANDARD_WORKFLOW_TEMPLATE_ID)) ?? templates[0]
  const source = template?.versions[template.versions.length - 1] ?? template?.draft
  if (!source) return { templateName: "the workflow", counts: {} }
  const stepTeams = source.teamMap?.stepTeams ?? presetWorkflowStepTeams(state, source.steps)
  const counts: Record<string, number> = {}
  for (const step of source.steps) { const team = stepTeams[step.key]; if (team) counts[team] = (counts[team] ?? 0) + 1 }
  return { templateName: source.name || "Untitled workflow", counts }
}

const latestOf = (template: WorkflowTemplate) => template.versions[template.versions.length - 1] as WorkflowTemplateVersion | undefined
/** The tasks of one version or draft that belong to this team, and the team branches of its graph that point at it. */
function useIn(state: DemoState, content: WorkflowTemplateContent, teamId: string): { steps: string[]; branches: string[] } {
  const stepTeams = effectiveStepTeams(state, content)
  return { steps: content.steps.filter(step => stepTeams[step.key] === teamId).map(step => step.key), branches: content.milestoneGraph?.teamBranches.filter(branch => branch.teamId === teamId).map(branch => branch.id) ?? [] }
}
const uses = (use: { steps: string[]; branches: string[] } | null) => !!use && (use.steps.length > 0 || use.branches.length > 0)

/**
 * How the current workflows use a team (§11.6: the current version only, never older ones): per workflow, its tasks in the
 * latest saved version, else in its draft. `tasks` adds them up; `workflows` counts the workflows whose latest version or draft
 * uses the team at all (a task or a team branch).
 */
export function teamWorkflowUse(state: DemoState, teamId: string): { tasks: number; workflows: number } {
  let tasks = 0, workflows = 0
  for (const template of getWorkflowTemplates(state)) {
    const latest = latestOf(template)
    const inLatest = latest ? useIn(state, latest, teamId) : null
    const inDraft = template.draft ? useIn(state, template.draft, teamId) : null
    tasks += (latest ? inLatest : inDraft)?.steps.length ?? 0
    if (uses(inLatest) || uses(inDraft)) workflows++
  }
  return { tasks, workflows }
}

/**
 * Why this team list and role map cannot be saved with these roles (saveRoles), or null. Names follow teamNameError; a colour is
 * 0–5; each role in the map is one of these roles, not an advisor, and points at one of these teams or "". A team can leave the
 * list here only when nothing in the current workflows uses it: a used team is deleted with deleteTeam, which moves its tasks.
 */
export function teamsProblem(state: DemoState, roles: readonly Role[], teams: unknown, roleTeams: unknown): string | null {
  if (!Array.isArray(teams) || !teams.length || teams.length > MAX_WORKFLOW_TEAMS) return `Keep 1 to ${MAX_WORKFLOW_TEAMS} teams.`
  for (const team of teams as WorkflowTeam[]) {
    if (!team || typeof team.id !== "string" || !team.id || team.id.length > 100 || typeof team.name !== "string") return "Each team needs a name."
    const nameError = teamNameError(teams as WorkflowTeam[], team.id, team.name)
    if (nameError) return nameError
    if (team.tone !== undefined && (!Number.isInteger(team.tone) || team.tone < 0 || team.tone >= TEAM_TONES)) return "Choose one of the team colours."
    if (team.leadRoleId !== undefined && (typeof team.leadRoleId !== "string" || team.leadRoleId.length > 100)) return "Choose the team lead from its roles."
  }
  const ids = new Set((teams as WorkflowTeam[]).map(team => team.id))
  if (ids.size !== teams.length) return "Each team needs its own ID."
  if (!roleTeams || typeof roleTeams !== "object" || Array.isArray(roleTeams)) return "Choose a team for each role."
  const members = new Set(roles.filter(role => role.fn !== "advisor").map(role => role.id))
  if (Object.entries(roleTeams as Record<string, unknown>).some(([role, team]) => !members.has(role) || typeof team !== "string" || (team !== "" && !ids.has(team)))) return "Choose a team for each role."
  for (const old of state.org.workflowTeams ?? []) {
    if (!ids.has(old.id) && teamWorkflowUse(state, old.id).workflows) return `${old.name} has tasks in a workflow. Use Delete team to move them.`
  }
  return null
}

/**
 * Store a checked team list and role map with these roles: names trimmed, a lead kept only while its role is in that team, map
 * entries only for current non-advisor roles, and preset slots of removed teams dropped. Roles new to the club that the map does
 * not place start in their default team (defaultTeamFor), so the browser and the server place them the same way at save time.
 */
export function withTeams(state: DemoState, teams: readonly WorkflowTeam[], roleTeams: Readonly<Record<string, string>>, previousRoles: readonly Role[]): DemoState {
  const ids = new Set(teams.map(team => team.id))
  const map: Record<string, string> = {}
  for (const role of state.roles) {
    if (role.fn === "advisor") continue
    if (Object.hasOwn(roleTeams, role.id)) map[role.id] = roleTeams[role.id]
    else if (!previousRoles.some(old => old.id === role.id)) map[role.id] = defaultTeamFor(role, teams, state.org.workflowPresetTeamIds)
  }
  const clean = teams.map(team => {
    const lead = team.leadRoleId && map[team.leadRoleId] === team.id ? team.leadRoleId : undefined
    return { id: team.id, name: team.name.trim(), ...(team.tone !== undefined ? { tone: team.tone } : {}), ...(lead ? { leadRoleId: lead } : {}) }
  })
  const presetIds = state.org.workflowPresetTeamIds && Object.fromEntries(Object.entries(state.org.workflowPresetTeamIds).filter(([, id]) => !!id && ids.has(id))) as Partial<Record<WorkflowPresetTeam, string>>
  const org = { ...state.org, workflowTeams: clean, workflowRoleTeams: map, ...(presetIds ? { workflowPresetTeamIds: presetIds } : {}) }
  return sameJson(org, state.org) ? state : { ...state, org }
}

/** Roles saved without a team list: each role new to the club that has no team yet starts in its default team. Nothing else changes. */
export function withDefaultTeams(state: DemoState, previousRoles: readonly Role[]): DemoState {
  const teams = state.org.workflowTeams
  const fresh = state.roles.filter(role => role.fn !== "advisor" && !previousRoles.some(old => old.id === role.id) && !Object.hasOwn(state.org.workflowRoleTeams ?? {}, role.id))
  if (!fresh.length || !teams) return state
  const add = Object.fromEntries(fresh.map(role => [role.id, defaultTeamFor(role, teams, state.org.workflowPresetTeamIds)]))
  return { ...state, org: { ...state.org, workflowRoleTeams: { ...state.org.workflowRoleTeams, ...add } } }
}

/** Why this team cannot be deleted with these choices, or null. Roles may go to another team or to no team (""); tasks only to another team. */
export function deleteTeamProblem(state: DemoState, teamId: string, rolesTo: string, tasksTo: string): string | null {
  const teams = state.org.workflowTeams ?? []
  if (!teams.some(team => team.id === teamId)) return "This team is no longer there."
  if (teams.length <= 1) return "Keep at least one team."
  const other = (id: unknown) => typeof id === "string" && id !== teamId && teams.some(team => team.id === id)
  if (rolesTo !== "" && !other(rolesTo)) return "Choose where its roles go."
  if (teamWorkflowUse(state, teamId).workflows && !other(tasksTo)) return "Choose a team for its tasks."
  return null
}

/** This version or draft with the team's tasks and branches moved to `to`, every task's team stored explicitly. */
function moveTeam<T extends WorkflowTemplateContent>(state: DemoState, templateId: string, content: T, from: string, to: string): T {
  const stepTeams = Object.fromEntries(Object.entries(effectiveStepTeams(state, content)).map(([key, team]) => [key, team === from ? to : team]))
  const copy = structuredClone(content)
  const graph = copy.milestoneGraph && { ...copy.milestoneGraph, teamBranches: copy.milestoneGraph.teamBranches.map(branch => branch.teamId === from ? { ...branch, teamId: to } : branch) }
  return { ...copy, teamMap: { version: 1, workflowId: templateId, stepTeams }, ...(graph ? { milestoneGraph: graph } : {}) }
}
/** A version's definition without its number and date: what a new version copies. */
const definition = (version: WorkflowTemplateVersion): WorkflowTemplateContent => { const { version: _v, savedOn: _d, ...rest } = structuredClone(version); void _v; void _d; return rest }

/**
 * Delete a team (§4, §11.6, §11.17). Its roles move to `rolesTo` ("" = no team) and its tasks in the current workflows to
 * `tasksTo`. For each workflow whose latest version uses the team, that version stays saved as it was, and a new version with the
 * tasks moved is saved after it, so new events use the new one and Undo can bring the old one back. An unsaved draft that uses the
 * team has its tasks moved too and stays a draft. Older versions and events already made are not touched: an event keeps its own
 * copy of the workflow and team names. Preset teams can be deleted like any other. The other teams keep their colours.
 */
export function deleteTeam(state: DemoState, teamId: string, rolesTo: string, tasksTo: string): DemoState {
  if (!can(state, "roles.edit") || deleteTeamProblem(state, teamId, rolesTo, tasksTo)) return state
  const teams = state.org.workflowTeams!
  const index = teams.findIndex(team => team.id === teamId)
  const records: TeamDeletion["templates"] = []
  const templates = getWorkflowTemplates(state).map(template => {
    const latest = latestOf(template)
    const inLatest = latest ? useIn(state, latest, teamId) : null
    const inDraft = template.draft ? useIn(state, template.draft, teamId) : null
    if (!uses(inLatest) && !uses(inDraft)) return template
    const movedVersion = uses(inLatest) ? latest!.version + 1 : undefined
    const versions = movedVersion ? [...template.versions, { ...moveTeam(state, template.id, definition(latest!), teamId, tasksTo), version: movedVersion, savedOn: state.today }] : template.versions
    let draft = template.draft
    if (draft && uses(inDraft)) draft = moveTeam(state, template.id, draft, teamId, tasksTo)
    // A draft made from the version just moved now builds on the new version, so it can still be saved.
    if (draft && movedVersion && draft.baseVersion === latest!.version) draft = { ...draft, baseVersion: movedVersion }
    records.push({ id: template.id, ...(latest ? { savedVersion: latest.version } : {}), ...(movedVersion ? { movedVersion } : {}), draftSteps: uses(inDraft) ? inDraft!.steps : [], draftBranches: uses(inDraft) ? inDraft!.branches : [] })
    return { ...template, versions, ...(draft ? { draft } : {}), updatedOn: state.today }
  })
  const roleIds = Object.entries(state.org.workflowRoleTeams ?? {}).filter(([, id]) => id === teamId).map(([role]) => role)
  const presetKeys = Object.entries(state.org.workflowPresetTeamIds ?? {}).filter(([, id]) => id === teamId).map(([key]) => key as WorkflowPresetTeam)
  const presetIds = Object.fromEntries(Object.entries(state.org.workflowPresetTeamIds ?? {}).filter(([, id]) => id !== teamId)) as Partial<Record<WorkflowPresetTeam, string>>
  // Colours were by position: pin them, so no other team changes colour when this one leaves the list.
  const pinned = teams.map(team => ({ ...team, tone: teamTone(teams, team.id)! }))
  const deletion: TeamDeletion = { team: pinned[index], index, presetKeys, roleIds, rolesTo, tasksTo: records.length ? tasksTo : "", on: state.today, templates: records }
  return {
    ...state,
    org: {
      ...state.org,
      workflowTeams: pinned.filter(team => team.id !== teamId),
      workflowRoleTeams: { ...state.org.workflowRoleTeams, ...Object.fromEntries(roleIds.map(role => [role, rolesTo])) },
      workflowPresetTeamIds: presetIds, lastTeamDeletion: deletion,
      ...(records.length ? { workflowTemplates: templates } : {}),
    },
  }
}

/**
 * Undo the last team deletion (§11.17): the team comes back where it was, with its colour, lead and preset slot; its roles that are
 * still where they were moved return to it; each workflow whose newest version is still the one the deletion saved gets its earlier
 * version saved again as a new version; the draft's moved tasks and branches that were not changed since go back. Changes made
 * after the deletion are kept. Refused when there is nothing to undo or another team has taken its ID or name.
 */
export function undoDeleteTeam(state: DemoState, teamId: string): DemoState {
  const record = state.org.lastTeamDeletion
  const teams = state.org.workflowTeams ?? []
  if (!can(state, "roles.edit") || !record || record.team.id !== teamId || teams.length >= MAX_WORKFLOW_TEAMS) return state
  if (teams.some(team => team.id === teamId || team.name.trim().toLowerCase() === record.team.name.trim().toLowerCase())) return state
  const roles = new Set(state.roles.map(role => role.id))
  const back = record.roleIds.filter(id => roles.has(id) && (state.org.workflowRoleTeams?.[id] ?? "") === record.rolesTo)
  const lead = record.team.leadRoleId && back.includes(record.team.leadRoleId) ? record.team.leadRoleId : undefined
  const list = [...teams]
  list.splice(Math.min(Math.max(0, record.index), list.length), 0, { ...withoutLead(record.team), ...(lead ? { leadRoleId: lead } : {}) })
  const presetIds = { ...state.org.workflowPresetTeamIds }
  for (const key of record.presetKeys) if (!presetIds[key] || !teams.some(team => team.id === presetIds[key])) presetIds[key] = teamId
  const templates = state.org.workflowTemplates?.map(template => {
    const entry = record.templates.find(item => item.id === template.id)
    if (!entry) return template
    let versions = template.versions, newest: number | undefined
    if (entry.movedVersion && latestOf(template)?.version === entry.movedVersion) {
      const saved = template.versions.find(version => version.version === entry.savedVersion)
      if (saved) { newest = entry.movedVersion + 1; versions = [...versions, { ...definition(saved), version: newest, savedOn: state.today }] }
    }
    let draft = template.draft
    if (draft && (entry.draftSteps.length || entry.draftBranches.length)) {
      const stepTeams = { ...draft.teamMap?.stepTeams }
      for (const key of entry.draftSteps) if (stepTeams[key] === record.tasksTo) stepTeams[key] = teamId
      const graph = draft.milestoneGraph && { ...draft.milestoneGraph, teamBranches: draft.milestoneGraph.teamBranches.map(branch => entry.draftBranches.includes(branch.id) && branch.teamId === record.tasksTo ? { ...branch, teamId } : branch) }
      draft = { ...draft, teamMap: { version: 1, workflowId: template.id, stepTeams }, ...(graph ? { milestoneGraph: graph } : {}) }
    }
    if (draft && newest && draft.baseVersion === entry.movedVersion) draft = { ...draft, baseVersion: newest }
    return versions === template.versions && draft === template.draft ? template : { ...template, versions, ...(draft ? { draft } : {}), updatedOn: state.today }
  })
  const { lastTeamDeletion: _done, ...org } = state.org
  void _done
  return {
    ...state,
    org: {
      ...org, workflowTeams: list, workflowPresetTeamIds: presetIds,
      workflowRoleTeams: { ...state.org.workflowRoleTeams, ...Object.fromEntries(back.map(id => [id, teamId])) },
      ...(templates ? { workflowTemplates: templates } : {}),
    },
  }
}

/**
 * An event's own copy of its teams, named as the club's teams are named now (REVIEW §3 finding 4): a team renamed after the event
 * was made shows its new name and colour; a team deleted since keeps the name the event saved. The stored copy is not changed.
 */
export function currentRunTeams(state: Pick<DemoState, "org">, saved: readonly WorkflowTeam[]): WorkflowTeam[] {
  const now = state.org.workflowTeams ?? []
  return saved.map(team => {
    const live = now.find(item => item.id === team.id)
    return live ? { ...team, name: live.name, tone: teamTone(now, live.id)! } : team
  })
}
