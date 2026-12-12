import { describe, expect, it } from "vitest"
import { seedDemo } from "../data/seed"
import { reducer } from "../data/store"
import type { Person, Role } from "../data/types"
import { WORKFLOW_PRESET_TEAMS, applySetupTeams } from "../data/workflowTeamDefaults"
import { teamSnapshot, teamWorkflowUse } from "../data/workflowTeamSettings"
import { freshDraft } from "../onboarding/draft"
import { chartLayout, nextRoleId } from "../onboarding/founder/setup/chart"
import { addGroup, addRoleUnder, defaultGroup, groupOf, groupsError, isPresetGroup, presetGroups, removeGroup, rolesForStart, setupRoleTeams } from "../onboarding/founder/setup/groups"
import { finishSetup } from "../onboarding/founder/team/finish"
import { setPersonName, validateTeam } from "../onboarding/founder/team/rows"

// ob-7 (Juanxi, 2026-12-02): design A with "Who does what" edited on the organization chart. These tests cover the pure parts and the
// data the setup hands to the rest of the app (Settings → Roles & teams, Settings → Workflow, Reminders): work groups, role groups, reminders.
const base = () => seedDemo("2026-10-22")
const code = "12345678-1234-1234-1234-123456789abc"
const role = (id: string, reportsToId: string | null, fn: Role["fn"] = "programs"): Role => ({ id, displayName: id, fn, holderId: null, reportsToId })
/** Names every empty seat but the president's, as a president does by hand on Who does what ("Use sample names" was removed 2026-12-12). */
const nameSeats = (club: { roles: Role[]; people: Person[] }) => club.roles.reduce((out, r, i) =>
  r.fn === "president" ? out : setPersonName(out.roles, out.people, r.id, `Officer ${i}`), club)

describe("work groups", () => {
  it("start as the four Settings preset groups, which can be renamed but not removed", () => {
    const g = presetGroups()
    expect(g.map(t => t.id)).toEqual(WORKFLOW_PRESET_TEAMS.map(p => p.id))
    expect(g.every(t => isPresetGroup(t.id))).toBe(true)
    expect(removeGroup(g, {}, g[0].id).teams).toEqual(g)
  })
  it("adds groups with distinct names and removes them again, moving their roles to no group", () => {
    const one = addGroup(presetGroups())!, two = addGroup(one.teams)!
    expect(two.teams.slice(-2).map(t => t.name)).toEqual(["New group", "New group 2"])
    const out = removeGroup(two.teams, { r1: one.id, r2: "workflow-finance" }, one.id)
    expect(out.teams.some(t => t.id === one.id)).toBe(false)
    expect(out.roleTeams).toEqual({ r1: "", r2: "workflow-finance" })
  })
  it("refuses empty and duplicate names, ignoring case, as Settings does", () => {
    const g = presetGroups()
    expect(groupsError(g)).toBeNull()
    expect(groupsError(g.map((t, i) => i === 1 ? { ...t, name: "club LEADERSHIP" } : t))).toMatch(/name/i)
    expect(groupsError(g.map((t, i) => i === 1 ? { ...t, name: " " } : t))).toMatch(/name/i)
  })
  it("places roles by function, keeps an explicit choice, and never puts an advisor in a group", () => {
    const g = presetGroups()
    expect(defaultGroup("finance")).toBe("workflow-finance")
    expect(defaultGroup("outreach")).toBe("workflow-marketing")
    expect(defaultGroup("advisor")).toBe("")
    const treasurer = role("t", null, "finance"), advisor = role("a", null, "advisor")
    expect(groupOf(g, {}, treasurer)).toBe("workflow-finance")
    expect(groupOf(g, { t: "workflow-marketing" }, treasurer)).toBe("workflow-marketing")
    expect(groupOf(g, { t: "" }, treasurer)).toBe("")
    expect(groupOf(g, { t: "gone" }, treasurer)).toBe("")
    expect(setupRoleTeams(g, {}, [treasurer, advisor])).toEqual({ t: "workflow-finance" })
  })
})

describe("roles", () => {
  it("Standard officers gives six roles under the president, who keeps their own seat; Just me gives the president alone", () => {
    const d = freshDraft(base())
    const std = rolesForStart("standard", d.club)
    expect(std.roles.map(r => r.displayName)).toEqual(["President", "Vice president", "Treasurer", "Events lead", "Marketing lead", "Secretary"])
    expect(std.roles.map(r => r.fn)).toEqual(["president", "vice_president", "finance", "programs", "marketing", "secretary"])
    expect(std.people).toHaveLength(1)
    expect(std.roles[0].holderId).toBe(std.people[0].id)
    expect(rolesForStart("solo", d.club).roles).toHaveLength(1)
    expect(validateTeam(std).error).toBeNull()
  })
  it("adds a role under another one with a fresh title", () => {
    const { roles } = rolesForStart("standard", freshDraft(base()).club)
    const made = addRoleUnder(roles, roles[2].id)!
    expect(made.roles.find(r => r.id === made.id)).toMatchObject({ displayName: "New role", reportsToId: roles[2].id })
    expect(addRoleUnder(made.roles, null)!.roles.find(r => r.displayName === "New role 2")?.reportsToId).toBe(roles[0].id)
  })
  it("gives every standard seat its own person once named, keeping the president's", () => {
    const club = rolesForStart("standard", freshDraft(base()).club)
    const filled = nameSeats(club)
    expect(filled.people).toHaveLength(6)
    expect(new Set(filled.people.map(p => p.name)).size).toBe(6)
    expect(filled.people.find(p => p.id === club.roles[0].holderId)?.name).toBe(club.people[0].name)
    expect(validateTeam(filled).error).toBeNull()
  })
})

describe("organization chart layout", () => {
  it("centres each boss over its reports and keeps leaves in role order", () => {
    const roles = [role("p", null), role("a", "p"), role("b", "p"), role("c", "a"), role("d", "a")]
    const at = Object.fromEntries(chartLayout(roles).nodes.map(n => [n.id, n]))
    expect(chartLayout(roles)).toMatchObject({ leaves: 3, depth: 3 })
    expect([at.c.x, at.d.x, at.b.x]).toEqual([0, 1, 2])
    expect(at.a.x).toBe(0.5)
    expect(at.p.x).toBe(1.25)
  })
  it("still shows every role when a boss is missing or the lines loop", () => {
    expect(chartLayout([role("x", "missing"), role("y", "z"), role("z", "y")]).nodes).toHaveLength(3)
  })
  it("walks Next role row by row and comes back to the top", () => {
    const roles = [role("p", null), role("a", "p"), role("b", "p")]
    expect(nextRoleId(roles, "p")).toBe("a")
    expect(nextRoleId(roles, "a")).toBe("b")
    expect(nextRoleId(roles, "b")).toBe("p")
  })
})

describe("Continue on Who does what: the club the rest of the app reads", () => {
  const setUp = () => {
    const s = base(), d = freshDraft(s)
    const start = rolesForStart("standard", d.club)
    const club = nameSeats(start)
    const g = addGroup(d.teams)!
    const teams = g.teams.map(t => t.id === "workflow-marketing" ? { ...t, name: "Outreach and media" } : t)
    const events = club.roles.find(r => r.displayName === "Events lead")!
    const draft = { ...d, teams, roleTeams: { [events.id]: g.id }, club: { ...d.club, ...club, name: "Fictional Robotics Club", mission: "Build robots together." } }
    const plan = finishSetup(draft, validateTeam(draft.club))
    if (!plan.ok) throw new Error(plan.problem)
    const next = reducer(s, { type: "completeSetup", draft: plan.club, event: null, date: "", inviteCode: code, reminderMode: "auto_email", teams: plan.teams })
    return { s, next, g, events }
  }
  it("stores the work groups, renamed and added ones included, with every role's group, where Settings → Roles & teams reads them", () => {
    const { next, g, events } = setUp()
    const snap = teamSnapshot(next)
    expect(snap.teams.map(t => t.name)).toEqual(["Club leadership", "Operations", "Outreach and media", "Finance", "New group"])
    expect(snap.roleTeams[events.id]).toBe(g.id)
    expect(next.roles.filter(r => r.fn !== "advisor").every(r => Object.hasOwn(snap.roleTeams, r.id))).toBe(true)
    expect(next.org.workflowPresetTeamIds).toEqual(Object.fromEntries(WORKFLOW_PRESET_TEAMS.map(p => [p.key, p.id])))
  })
  it("keeps the standard event steps with the renamed preset groups (Settings → Workflow counts them)", () => {
    const { next } = setUp()
    expect(teamWorkflowUse(next, "workflow-marketing").tasks).toBeGreaterThan(0)
    expect(teamWorkflowUse(next, "workflow-finance").tasks).toBeGreaterThan(0)
  })
  it("starts reminders on automatic sending and creates no first event", () => {
    const { next } = setUp()
    expect(next.org.settings.reminderMode).toBe("auto_email")
    expect(next.org.name).toBe("Fictional Robotics Club")
    expect(next.org.mission).toBe("Build robots together.")
    expect(next.events.some(e => e.id.startsWith("setup-event-"))).toBe(false)
  })
  it("ignores groups Settings would refuse (a preset group missing, a duplicate name) and falls back to the standard groups", () => {
    const s = base()
    expect(applySetupTeams(s, presetGroups().slice(1), {})).toBe(s)
    expect(applySetupTeams(s, [...presetGroups(), { id: "x", name: "finance" }], {})).toBe(s)
  })
})
