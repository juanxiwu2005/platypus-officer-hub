import { describe, expect, it } from "vitest"
import { seedDemo } from "../data/seed"
import { reducer } from "../data/store"
import { whyRefused } from "../data/settings"
import { defaultTeamFor, ensureWorkflowPresetTeams, withWorkflowTeams } from "../data/workflowTeamDefaults"
import { currentRunTeams, deleteTeamProblem, newTeam, nextTeamName, teamNameError, teamSnapshot, teamWorkflowUse, withRoleTeam } from "../data/workflowTeamSettings"
import { getWorkflowTemplates, instantiateWorkflowTemplate, STANDARD_WORKFLOW_TEMPLATE_ID } from "../data/workflowTemplates"
import { addRole, canRemoveRole, reportsToChoices } from "../data/roleEdits"
import { applyForPerson } from "../server/core"
import type { DemoState, Event, WorkflowTeam, WorkflowTemplate } from "../data/types"
// Loads the "(ASU detailed)" preset workflows, as the workflow screens do.
import "../data/workflowPresetTemplates"

const demo = (): DemoState => ensureWorkflowPresetTeams(seedDemo(undefined, "v2"))
const event: Event = { id: "team-visit", name: "Fictional speaker event", date: "2027-04-12", type: "speaker", headcount: 30, venue: "campus", food: "none", funding: "none", speaker: true, checks: { speaker: true }, goalId: null, playbookId: "seo-event" }
const ids = { lead: "workflow-leadership", ops: "workflow-operations", mkt: "workflow-marketing", fin: "workflow-finance" }

describe("Roles & teams: deleting a team (DECISIONS §4, §11.6, §11.17)", () => {
  it("locks the President's team by its saved ID in UI edits, server saves and deletion", () => {
    const s = demo(), snapshot = teamSnapshot(s)
    expect(withRoleTeam(snapshot, s.roles, "r-pres", ids.fin)).toBeNull()
    expect(deleteTeamProblem(s, ids.lead, ids.ops, ids.ops)).toBe("The President stays on this team.")
    const move = { type: "saveRoles" as const, roles: s.roles, teams: snapshot.teams, roleTeams: { ...snapshot.roleTeams, "r-pres": ids.fin } }
    expect(applyForPerson(s, "alex", [move]).refused).toEqual([0])
    expect(reducer(s, move).org.workflowRoleTeams).toEqual(s.org.workflowRoleTeams)
    const teams = snapshot.teams.map(team => team.id === ids.lead ? { ...team, name: "Board" } : team)
    expect(reducer(s, { ...move, teams, roleTeams: snapshot.roleTeams }).org.workflowTeams?.find(team => team.id === ids.lead)?.name).toBe("Board")
    const custom = { ...s, org: { ...s.org, workflowRoleTeams: { ...snapshot.roleTeams, "r-pres": ids.fin } } }
    expect(deleteTeamProblem(custom, ids.fin, ids.ops, ids.ops)).toBe("The President stays on this team.")
    expect(deleteTeamProblem(custom, ids.lead, ids.ops, ids.ops)).toBeNull()
  })

  it("deletes a preset team: its roles and its steps move, a new workflow version is saved after the old one", () => {
    const s = demo()
    const before = getWorkflowTemplates(s).find(t => t.id === STANDARD_WORKFLOW_TEMPLATE_ID)!
    // General event has 12 Finance tasks; the four preset workflows add 28.
    expect(teamWorkflowUse(s, ids.fin)).toEqual({ tasks: 40, workflows: 5 })
    const gone = reducer(s, { type: "deleteTeam", teamId: ids.fin, rolesTo: ids.ops, tasksTo: ids.lead })
    expect(gone.org.workflowTeams!.map(t => t.id)).toEqual([ids.lead, ids.ops, ids.mkt])
    // The other teams keep the colours they had by position.
    expect(gone.org.workflowTeams!.map(t => t.tone)).toEqual([0, 1, 2])
    expect(gone.org.workflowRoleTeams!["r-fin"]).toBe(ids.ops)
    expect(gone.org.workflowPresetTeamIds?.finance).toBeUndefined()
    const after = getWorkflowTemplates(gone).find(t => t.id === STANDARD_WORKFLOW_TEMPLATE_ID)!
    expect(after.versions).toHaveLength(before.versions.length + 1)
    expect(after.versions.slice(0, -1)).toEqual(before.versions)
    const latest = after.versions.at(-1)!
    expect(latest.version).toBe(before.versions.at(-1)!.version + 1)
    expect(Object.values(latest.teamMap!.stepTeams).filter(id => id === ids.lead)).toHaveLength(13)
    expect(Object.values(latest.teamMap!.stepTeams)).not.toContain(ids.fin)
    expect(teamWorkflowUse(gone, ids.fin)).toEqual({ tasks: 0, workflows: 0 })
    // General event: 13, 25 and 8 tasks; the four preset workflows' Finance tasks moved to Club leadership too.
    expect([ids.lead, ids.ops, ids.mkt].map(team => teamWorkflowUse(gone, team).tasks)).toEqual([60, 74, 29])
    // A new event uses the new version and runs with the teams that are left.
    expect(instantiateWorkflowTemplate(gone, event, { templateId: STANDARD_WORKFLOW_TEMPLATE_ID }).error).toBeUndefined()
    // The load migration does not bring the deleted preset team back.
    expect(withWorkflowTeams(gone)).toBe(gone)
    expect(ensureWorkflowPresetTeams(gone).org.workflowTeams!.map(t => t.id)).not.toContain(ids.fin)
  })
  it("checks only the current version: a team used only by an older version can go, and the older version stays", () => {
    const s = demo()
    const step = { key: "only", title: "Only task", why: "", source: "", phase: "plan", fn: "programs", estDays: 1, tier: "light" } as WorkflowTemplate["versions"][number]["steps"][number]
    const version = (n: number, team: string) => ({ version: n, savedOn: s.today, name: "Mixer", kind: "custom" as const, steps: [step], teamMap: { version: 1 as const, workflowId: "custom", stepTeams: { only: team } } })
    const template: WorkflowTemplate = { id: "custom", updatedOn: s.today, versions: [version(1, "spare"), version(2, ids.mkt)] }
    const used = { ...s, org: { ...s.org, workflowTeams: [...s.org.workflowTeams!, { id: "spare", name: "Spare" }], workflowTemplates: [template] } }
    expect(teamWorkflowUse(used, "spare")).toEqual({ tasks: 0, workflows: 0 })
    const gone = reducer(used, { type: "deleteTeam", teamId: "spare", rolesTo: "", tasksTo: "" })
    expect(gone.org.workflowTeams!.map(t => t.id)).not.toContain("spare")
    expect(gone.org.workflowTemplates).toBe(used.org.workflowTemplates)
  })
  it("moves an unsaved draft's steps and keeps a draft of the latest version savable", () => {
    const s = demo()
    const step = { key: "only", title: "Only task", why: "", source: "", phase: "plan", fn: "programs", estDays: 1, tier: "light" } as WorkflowTemplate["versions"][number]["steps"][number]
    const content = { name: "Mixer", kind: "custom" as const, steps: [step], teamMap: { version: 1 as const, workflowId: "custom", stepTeams: { only: ids.mkt } } }
    const template: WorkflowTemplate = { id: "custom", updatedOn: s.today, versions: [{ ...content, version: 1, savedOn: s.today }], draft: { ...content, baseVersion: 1, name: "Mixer draft" } }
    const used = { ...s, org: { ...s.org, workflowTemplates: [template] } }
    const gone = reducer(used, { type: "deleteTeam", teamId: ids.mkt, rolesTo: ids.ops, tasksTo: ids.ops })
    const after = gone.org.workflowTemplates!.find(t => t.id === "custom")!
    expect(after.versions.map(v => v.version)).toEqual([1, 2])
    expect(after.versions[0]).toEqual(template.versions[0])
    expect(after.versions[1].teamMap!.stepTeams).toEqual({ only: ids.ops })
    expect(after.draft).toMatchObject({ baseVersion: 2, name: "Mixer draft", teamMap: { stepTeams: { only: ids.ops } } })
  })
  it("Undo brings the team back where it was, with its colour, lead, roles, preset slot and the workflow before", () => {
    const s = demo()
    const led = reducer(s, { type: "saveRoles", roles: s.roles, teams: s.org.workflowTeams!.map(t => t.id === ids.fin ? { ...t, tone: 5, leadRoleId: "r-fin" } : t), roleTeams: s.org.workflowRoleTeams! })
    const gone = reducer(led, { type: "deleteTeam", teamId: ids.fin, rolesTo: "", tasksTo: ids.ops })
    expect(gone.org.workflowRoleTeams!["r-fin"]).toBe("")
    const back = reducer(gone, { type: "undoDeleteTeam", teamId: ids.fin })
    expect(back.org.workflowTeams).toEqual(led.org.workflowTeams!.map((t, i) => ({ ...t, tone: t.tone ?? i })))
    expect(back.org.workflowRoleTeams).toEqual(led.org.workflowRoleTeams)
    expect(back.org.workflowPresetTeamIds).toEqual(led.org.workflowPresetTeamIds)
    expect(back.org.lastTeamDeletion).toBeUndefined()
    const latest = (state: DemoState) => getWorkflowTemplates(state).find(t => t.id === STANDARD_WORKFLOW_TEMPLATE_ID)!.versions.at(-1)!
    // The version before the deletion is saved again as the newest one; every version stays in the history.
    expect(latest(back).version).toBe(latest(gone).version + 1)
    expect(latest(back).teamMap!.stepTeams).toEqual(latest(led).teamMap!.stepTeams)
    expect(teamWorkflowUse(back, ids.fin)).toEqual(teamWorkflowUse(led, ids.fin))
    // Nothing more to undo; a team that took its name since blocks it.
    expect(reducer(back, { type: "undoDeleteTeam", teamId: ids.fin })).toBe(back)
    const taken = reducer(gone, { type: "saveRoles", roles: gone.roles, teams: [...gone.org.workflowTeams!, { id: "other", name: "Finance" }], roleTeams: gone.org.workflowRoleTeams! })
    expect(reducer(taken, { type: "undoDeleteTeam", teamId: ids.fin })).toBe(taken)
  })
  it("refuses the last team, a missing destination and anyone who may not change roles", () => {
    const s = demo()
    expect(deleteTeamProblem(s, "nope", "", ids.ops)).toBe("This team is no longer there.")
    expect(deleteTeamProblem(s, ids.fin, "nope", ids.ops)).toBe("Choose where its roles go.")
    expect(deleteTeamProblem(s, ids.fin, "", "")).toBe("Choose a team for its tasks.")
    expect(deleteTeamProblem(s, ids.fin, "", ids.fin)).toBe("Choose a team for its tasks.")
    const one = { ...s, org: { ...s.org, workflowTeams: [s.org.workflowTeams![0]] } }
    expect(deleteTeamProblem(one, ids.lead, "", "")).toBe("Keep at least one team.")
    const member = { ...s, viewerId: "priya" }
    expect(reducer(member, { type: "deleteTeam", teamId: ids.fin, rolesTo: "", tasksTo: ids.ops })).toBe(member)
  })
  it("saveRoles can drop a team nothing uses, but not one the current workflows use", () => {
    const s = demo()
    const save = (state: DemoState, teams: WorkflowTeam[]) => reducer(state, { type: "saveRoles", roles: state.roles, teams, roleTeams: state.org.workflowRoleTeams! })
    const added = save(s, [...s.org.workflowTeams!, { id: "spare", name: nextTeamName(s.org.workflowTeams!) }])
    expect(added.org.workflowTeams!.map(t => t.name)).toEqual(["Club leadership", "Operations", "Marketing", "Finance", "New team"])
    expect(save(added, s.org.workflowTeams!).org.workflowTeams).toEqual(s.org.workflowTeams)
    expect(save(s, s.org.workflowTeams!.filter(t => t.id !== ids.fin))).toBe(s)
    expect(whyRefused(s, { type: "saveRoles", roles: s.roles, teams: s.org.workflowTeams!.filter(t => t.id !== ids.fin), roleTeams: {} })?.message).toBe("Finance has tasks in a workflow. Use Delete team to move them.")
  })
  it("names new teams distinctly, gives them a free colour, and checks renames", () => {
    expect(nextTeamName([{ id: "a", name: "New team" }, { id: "b", name: "new team 2" }])).toBe("New team 3")
    expect(newTeam([{ id: "a", name: "A" }, { id: "b", name: "B", tone: 0 }], "c")).toEqual({ id: "c", name: "New team", tone: 1 })
    const teams = [{ id: "a", name: "Operations" }, { id: "b", name: "Finance" }]
    expect(teamNameError(teams, "a", " ")).toBe("Give the team a name.")
    expect(teamNameError(teams, "a", "finance")).toBe("Another team has this name.")
    expect(teamNameError(teams, "a", "x".repeat(81))).toMatch(/80/)
    expect(teamNameError(teams, "a", "Operations crew")).toBeNull()
  })
})

describe("Roles & teams: a role's team", () => {
  it("saves with saveRoles (roles.edit) with the teams unchanged, and Undo restores the map", () => {
    const s = demo()
    const next = withRoleTeam(teamSnapshot(s), s.roles, "r-sec", ids.mkt)!
    expect(next.teams).toEqual(s.org.workflowTeams)
    const moved = reducer(s, { type: "saveRoles", roles: s.roles, ...next })
    expect(moved.org.workflowRoleTeams!["r-sec"]).toBe(ids.mkt)
    expect(moved.org.workflowTeams).toEqual(s.org.workflowTeams)
    expect(moved.roles).toBe(s.roles)
    expect(moved.nodes).toBe(s.nodes)
    const undone = reducer(moved, { type: "saveRoles", roles: s.roles, teams: s.org.workflowTeams!, roleTeams: s.org.workflowRoleTeams! })
    expect(undone.org.workflowRoleTeams).toEqual(s.org.workflowRoleTeams)
    // "Not in a team" is stored explicitly, so the load migration does not put the role back.
    const out = reducer(s, { type: "saveRoles", roles: s.roles, ...withRoleTeam(teamSnapshot(s), s.roles, "r-sec", "")! })
    expect(withWorkflowTeams(out).org.workflowRoleTeams!["r-sec"]).toBe("")
    expect(ensureWorkflowPresetTeams(out).org.workflowRoleTeams!["r-sec"]).toBe("")
    // Someone who may not change roles cannot move one.
    const member = { ...s, viewerId: "priya" }
    expect(reducer(member, { type: "saveRoles", roles: s.roles, ...next })).toBe(member)
  })
  it("places a role that is not saved yet, refuses advisors and unknown teams, and takes the lead away from its old team", () => {
    const s = demo()
    const { roles } = addRole(s.roles)
    const fresh = roles.at(-1)!
    expect(withRoleTeam(teamSnapshot(s), roles, fresh.id, ids.ops)!.roleTeams[fresh.id]).toBe(ids.ops)
    expect(withRoleTeam(teamSnapshot(s), s.roles, "r-sec", "nope")).toBeNull()
    const advisor = [...s.roles, { id: "r-adv", displayName: "Advisor", fn: "advisor" as const, holderId: null, reportsToId: null }]
    expect(withRoleTeam(teamSnapshot(s), advisor, "r-adv", ids.ops)).toBeNull()
    const led = { teams: s.org.workflowTeams!.map(t => t.id === ids.fin ? { ...t, leadRoleId: "r-fin" } : t), roleTeams: s.org.workflowRoleTeams! }
    expect(withRoleTeam(led, s.roles, "r-fin", ids.ops)!.teams.find(t => t.id === ids.fin)!.leadRoleId).toBeUndefined()
  })
  it("puts a new role in its default team when saved, the same in the browser and on the server", () => {
    const s = demo()
    const { roles } = addRole(s.roles)
    const fresh = { ...roles.at(-1)!, displayName: "Outreach chair", fn: "outreach" as const }
    const next = [...s.roles, fresh]
    const browser = reducer(s, { type: "saveRoles", roles: next })
    expect(browser.org.workflowRoleTeams![fresh.id]).toBe(ids.mkt)
    const server = applyForPerson(s, "alex", [{ type: "saveRoles", roles: next }])
    expect(server.refused).toEqual([])
    expect(server.state.org.workflowRoleTeams).toEqual(browser.org.workflowRoleTeams)
    // Setup's default is the same function (REVIEW §3 finding 2).
    expect(defaultTeamFor({ fn: "outreach" }, s.org.workflowTeams!, s.org.workflowPresetTeamIds)).toBe(ids.mkt)
    expect(defaultTeamFor({ fn: "membership" }, s.org.workflowTeams!, s.org.workflowPresetTeamIds)).toBe(ids.ops)
  })
  it("migrates a club once on load and never moves roles or brings teams back afterwards (REVIEW §3 finding 1)", () => {
    const raw = seedDemo(undefined, "v2")
    const once = withWorkflowTeams(raw)
    expect(once.org.workflowTeams!.map(t => t.id)).toEqual([ids.lead, ids.ops, ids.mkt, ids.fin])
    const custom = { ...once, org: { ...once.org, workflowTeams: once.org.workflowTeams!.slice(0, 2), workflowRoleTeams: { "r-sec": "" } } }
    expect(withWorkflowTeams(custom)).toBe(custom)
    expect(applyForPerson(custom, "alex", [{ type: "saveDirectory", entries: [] }]).state.org.workflowTeams).toEqual(custom.org.workflowTeams)
  })
})

describe("Roles & teams: events show the teams as named now (REVIEW §3 finding 4)", () => {
  it("renames and recolours a saved team in an event's copy, and keeps the name of a team deleted since", () => {
    const s = demo()
    const saved = [{ id: ids.ops, name: "Operations" }, { id: "gone", name: "Old team" }]
    const renamed = { ...s, org: { ...s.org, workflowTeams: s.org.workflowTeams!.map(t => t.id === ids.ops ? { ...t, name: "Logistics", tone: 4 } : t) } }
    expect(currentRunTeams(renamed, saved)).toEqual([{ id: ids.ops, name: "Logistics", tone: 4 }, { id: "gone", name: "Old team" }])
  })
})

describe("Roles & teams: role edits shared by the chart and the contact list", () => {
  it("keeps the RolesTable rules", () => {
    const s = demo()
    expect(reportsToChoices(s.roles, "r-pres").map(r => r.id)).toEqual([])
    expect(reportsToChoices(s.roles, "r-sec").map(r => r.id)).toEqual(s.roles.filter(r => r.id !== "r-sec").map(r => r.id))
    const { roles, role } = addRole(s.roles)
    expect(role).toMatchObject({ displayName: "New role", reportsToId: "r-pres", holderId: null })
    expect(roles).toHaveLength(s.roles.length + 1)
    expect(canRemoveRole(role, s.people)).toBe(true)
    expect(canRemoveRole(s.roles.find(r => r.id === "r-sec")!, s.people)).toBe(false)
    expect(canRemoveRole({ ...s.roles[0], holderId: null }, s.people)).toBe(false)
  })
})
