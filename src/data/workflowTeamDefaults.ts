import type { DemoState, Role, RoleFunction, StepTemplate, WorkflowPresetTeam, WorkflowTeam } from "./types"
import { sameJson } from "../lib/sameJson"

/** Production defaults restored from the approved 46-task v3 work-group layout.
 * Names are editable labels. These semantic slots and stable team IDs carry the links.
 * Do not import the fictional people/directory fixture to construct organization data.
 */
export const WORKFLOW_PRESET_TEAMS: readonly { key: WorkflowPresetTeam; id: string; name: string; functions: RoleFunction[] }[] = [
  { key: "leadership", id: "workflow-leadership", name: "Club leadership", functions: ["president", "vice_president"] },
  { key: "operations", id: "workflow-operations", name: "Operations", functions: ["programs", "secretary"] },
  { key: "marketing", id: "workflow-marketing", name: "Marketing", functions: ["marketing"] },
  { key: "finance", id: "workflow-finance", name: "Finance", functions: ["finance"] },
]
const PRESET_STEPS: Record<WorkflowPresetTeam, readonly string[]> = {
  leadership: ["finalcheck"],
  operations: ["plan", "backup", "venuechoice", "registry", "venue", "moderator", "materials", "checkin", "headcount", "thankyou", "feedback", "documentation", "partner", "speakerPacket", "travel", "partnerReview", "parking", "advisor", "access", "security", "eams", "permit", "alcohol", "drone", "schoolApproval"],
  marketing: ["marketingNeeds", "contentCreation", "promotionItems", "rsvp", "content", "reminder", "postmarketing", "photoBackup"],
  finance: ["budget", "foodCompliance", "quotes", "budgetRequest", "budgetApproval", "purchaseRequest", "purchaseApproval", "orderPlaced", "invoice", "attendance", "spending", "financeRecord"],
}

/** Functions with no preset team of their own that still start in one (the setup's choice, ob-7, now shared with Settings). */
const EXTRA_PRESET: Partial<Record<RoleFunction, WorkflowPresetTeam>> = { outreach: "marketing", membership: "operations" }
/** The preset team slot a role function starts in, if any. Advisors are never in a team. */
export function presetKeyFor(fn: RoleFunction): WorkflowPresetTeam | undefined {
  if (fn === "advisor") return undefined
  return WORKFLOW_PRESET_TEAMS.find(p => p.functions.includes(fn))?.key ?? EXTRA_PRESET[fn]
}

/**
 * The team a role starts in when nobody chose one (REVIEW §3: one default for setup and Settings): the preset team for its
 * function, if that team still exists, else no team (""). Setup (src/onboarding/founder/setup/groups.ts) and saveRoles both use it.
 */
export function defaultTeamFor(role: Pick<Role, "fn">, teams: readonly Pick<WorkflowTeam, "id">[], presetIds: Partial<Record<WorkflowPresetTeam, string>> = {}): string {
  const key = presetKeyFor(role.fn)
  if (!key) return ""
  const id = presetIds[key] ?? WORKFLOW_PRESET_TEAMS.find(p => p.key === key)!.id
  return teams.some(team => team.id === id) ? id : ""
}

/**
 * The one-time team migration for a club saved before teams existed: only a club with no team list, or with teams but no preset
 * binding yet, gets the preset teams (ensureWorkflowPresetTeams). A club that has teams is left exactly as it is, so a role is never moved on load and a deleted
 * preset team never comes back (REVIEW §3 finding 1). Run on browser load (store.tsx) and before the server applies actions
 * (server/core.ts applyForPerson), so both modes agree. The same object when nothing changes.
 */
export function withWorkflowTeams(state: DemoState): DemoState {
  return state?.org && (state.org.workflowTeams === undefined || state.org.workflowPresetTeamIds === undefined) ? ensureWorkflowPresetTeams(state) : state
}

/** Additive and idempotent. Preserve custom team names, IDs, explicit mappings and
 * every original role/person/task/version/run; initialize only missing defaults.
 * Existing explicit role→team IDs win. Legacy canonical labels can be adopted
 * once; the stored semantic-slot→ID binding survives every subsequent rename.
 */
export function ensureWorkflowPresetTeams(state: DemoState): DemoState {
  const teams: WorkflowTeam[] = [...(state.org.workflowTeams ?? [])]
  const roleTeams = { ...state.org.workflowRoleTeams }
  const presetIds = { ...state.org.workflowPresetTeamIds }
  const existing = new Set(teams.map(team => team.id))
  for (const preset of WORKFLOW_PRESET_TEAMS) {
    if (!existing.has(presetIds[preset.key] ?? "")) {
      const mapped = preset.functions.flatMap(fn => state.roles.filter(role => role.fn === fn)).map(role => roleTeams[role.id]).find(id => existing.has(id))
      const legacy = teams.filter(team => team.name.toLowerCase() === preset.name.toLowerCase())
      if (mapped) presetIds[preset.key] = mapped
      else if (existing.has(preset.id)) presetIds[preset.key] = preset.id
      else if (legacy.length === 1) presetIds[preset.key] = legacy[0].id
      else {
        const usedNames = new Set(teams.map(team => team.name.toLowerCase()))
        let name = preset.name
        for (let n = 2; usedNames.has(name.toLowerCase()); n++) name = `${preset.name} (${n})`
        teams.push({ id: preset.id, name }); existing.add(preset.id); presetIds[preset.key] = preset.id
      }
    }
    for (const role of state.roles.filter(role => presetKeyFor(role.fn) === preset.key)) {
      // Explicitly ungrouped or custom assignments remain the organizer's choice.
      if (!Object.hasOwn(roleTeams, role.id)) roleTeams[role.id] = presetIds[preset.key]!
    }
  }
  if (sameJson(teams, state.org.workflowTeams) && sameJson(roleTeams, state.org.workflowRoleTeams) && sameJson(presetIds, state.org.workflowPresetTeamIds)) return state
  return { ...state, org: { ...state.org, workflowTeams: teams, workflowRoleTeams: roleTeams, workflowPresetTeamIds: presetIds } }
}

/**
 * The work groups a president named in setup (ob-7, 2026-12-02), stored on the new club before the preset check runs. The four preset
 * groups must all be there (they can be renamed, not removed, as in Settings); names follow Settings' rules (1–80 characters, distinct,
 * up to 30 groups). The role map keeps only the club's non-advisor roles and existing groups ("" = no group). Anything invalid leaves the
 * club as it was, so ensureWorkflowPresetTeams then gives it the standard groups.
 */
export function applySetupTeams(state: DemoState, teams: readonly WorkflowTeam[], roleTeams: Readonly<Record<string, string>>): DemoState {
  if (!Array.isArray(teams) || !teams.length || teams.length > 30 || !roleTeams || typeof roleTeams !== "object") return state
  const clean = teams.map(t => ({ id: typeof t?.id === "string" ? t.id : "", name: typeof t?.name === "string" ? t.name.trim() : "" }))
  if (clean.some(t => !t.id || t.id.length > 100 || !t.name || t.name.length > 80)) return state
  const ids = new Set(clean.map(t => t.id))
  if (ids.size !== clean.length || new Set(clean.map(t => t.name.toLowerCase())).size !== clean.length) return state
  if (WORKFLOW_PRESET_TEAMS.some(p => !ids.has(p.id))) return state
  const roles = state.roles.filter(r => r.fn !== "advisor")
  const map = Object.fromEntries(roles.map(r => { const t = roleTeams[r.id]; return [r.id, typeof t === "string" && ids.has(t) ? t : ""] }))
  const presetIds = Object.fromEntries(WORKFLOW_PRESET_TEAMS.map(p => [p.key, p.id])) as Partial<Record<WorkflowPresetTeam, string>>
  return { ...state, org: { ...state.org, workflowTeams: clean, workflowRoleTeams: map, workflowPresetTeamIds: presetIds } }
}

/** Fill missing standard-template grouping from explicit original step identities.
 * Before/after-event work stays in one team. Custom task names never infer a group.
 */
export function presetWorkflowStepTeams(state: DemoState, steps: readonly StepTemplate[], current: Record<string, string> = {}): Record<string, string> {
  const map = { ...current }
  const valid = new Set(state.org.workflowTeams?.map(team => team.id) ?? [])
  for (const preset of WORKFLOW_PRESET_TEAMS) {
    const id = state.org.workflowPresetTeamIds?.[preset.key]
    if (!id || !valid.has(id)) continue
    const keys = new Set(PRESET_STEPS[preset.key])
    for (const step of steps) if (!Object.hasOwn(map, step.key) && keys.has(step.key)) map[step.key] = id
  }
  for (const step of steps) {
    const team = step.ownerRoleId ? state.org.workflowRoleTeams?.[step.ownerRoleId] : undefined
    if (!Object.hasOwn(map, step.key) && team && valid.has(team)) map[step.key] = team
  }
  return map
}
