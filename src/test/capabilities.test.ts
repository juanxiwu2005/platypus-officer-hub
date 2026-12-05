import { beforeEach, describe, expect, it } from "vitest"
import { seedDemo } from "../data/seed"
import { loadStateWithNotice, reducer, STORAGE_KEY } from "../data/store"
import { blockedReason, can, capabilityRows, DEFAULT_EVENT_CREATORS, withEventCreatorRoles, type Capability } from "../data/capabilities"
import { canLead, isPresident } from "../data/permissions"
import { canCreateEvent, notAllowedText } from "../data/changeReview"
import { patchRole, roleChangeError } from "../data/roleEdits"
import { clubDraft } from "../data/settings"
import { getWorkflowTemplate, workflowTemplateDraftError } from "../data/workflowTemplates"
import type { DemoState, OnboardingChecklist, Role, WorkflowTemplate, WorkflowTemplateContent } from "../data/types"

/** Settings overhaul ①B/②B (docs/feedback-fix/SETTINGS_OVERHAUL_PLAN.md, "Capabilities" and "Roles"). Seed: alex president, maya Treasurer, sam marketing. */
const base = seedDemo("2026-10-22", "v2")
const as = (viewerId: string, s: DemoState = base): DemoState => ({ ...s, viewerId })
/** Jordan becomes the vice president (a new role), so the seed has a president, a VP, a finance officer and plain officers. */
const withVp = (s: DemoState = base): DemoState => ({ ...s, roles: [...s.roles.map(r => r.holderId === "jordan" ? { ...r, holderId: null } : r), { id: "r-vp", fn: "vice_president", displayName: "Vice President", holderId: "jordan", reportsToId: "r-pres" }], people: s.people.map(p => p.id === "jordan" ? { ...p, roleId: "r-vp" } : p) })
const vp = withVp()
const withCreators = (mode: "leads" | "everyone" | "chosen", roleIds?: string[], s: DemoState = vp): DemoState => ({ ...s, org: { ...s.org, settings: { ...s.org.settings, eventCreators: mode, ...(roleIds ? { eventCreatorRoleIds: roleIds } : {}) } } })
const former = (s: DemoState, id: string): DemoState => ({ ...s, people: s.people.map(p => p.id === id ? { ...p, leftOn: "2026-10-01" } : p) })
const incoming = (s: DemoState): DemoState => ({ ...s, people: [...s.people, { ...s.people.find(p => p.id === "maya")!, id: "riley", name: "Riley Example", email: "riley.example@example.org", incomingFor: "r-fin" }] })

const LEAD_ONLY: Capability[] = ["club.edit", "roles.edit", "workflow.edit", "reminders.edit", "onboarding.edit", "events.editSteps", "changes.approve", "reports.review", "invite"]

describe("can: today's rules in one table", () => {
  it("the president and VP lead; plain officers do not", () => {
    for (const c of LEAD_ONLY) {
      expect(can(as("alex", vp), c), c).toBe(true)
      expect(can(as("jordan", vp), c), c).toBe(true)
      expect(can(as("maya", vp), c), c).toBe(false)
      expect(can(as("sam", vp), c), c).toBe(false)
    }
  })

  it("only the president sets a role's function and changes Playbook settings (the VP may not)", () => {
    for (const c of ["roles.setFunction", "playbook.settings"] as const) {
      expect(can(as("alex", vp), c)).toBe(true)
      expect(can(as("jordan", vp), c)).toBe(false)
      expect(can(as("maya", vp), c)).toBe(false)
    }
  })

  it("funding moves for the president, the VP and the finance function only", () => {
    expect(["alex", "jordan", "maya", "sam"].map(id => can(as(id, vp), "funding.advance"))).toEqual([true, true, true, false])
  })

  it("budgets and one's own preferences are every current officer's; former and incoming officers read only", () => {
    for (const c of ["budget.edit", "profile.editOwn"] as const) {
      expect(can(as("sam", vp), c)).toBe(true)
      expect(can(as("sam", former(vp, "sam")), c)).toBe(false)
      expect(can(as("riley", incoming(vp)), c)).toBe(false)
    }
  })

  it("events follow the Settings choice, by role, and never reach former or incoming officers", () => {
    expect(DEFAULT_EVENT_CREATORS).toBe("leads")
    for (const c of ["events.create", "events.change"] as const) {
      expect(can(as("jordan", vp), c)).toBe(true)
      expect(can(as("sam", vp), c)).toBe(false)
      expect(can(as("sam", withCreators("everyone")), c)).toBe(true)
      expect(can(as("riley", incoming(withCreators("everyone"))), c)).toBe(false)
      expect(can(as("sam", withCreators("chosen", ["r-mkt"])), c)).toBe(true)
      expect(can(as("maya", withCreators("chosen", ["r-mkt"])), c)).toBe(false)
      // The right follows the seat: once Sam has left the marketing role, holding it no longer counts for him.
      expect(can(as("sam", former(withCreators("chosen", ["r-mkt"]), "sam")), c)).toBe(false)
    }
    expect(canCreateEvent(as("sam", withCreators("chosen", ["r-mkt"])))).toBe(true)
  })

  it("Playbook managers follow Settings › Playbook", () => {
    const managers = (who: "president" | "lead" | "officers") => ({ ...vp, playbook: { questions: [], answers: [], votes: [], settings: { managers: who, ownTips: true } } } as DemoState)
    expect(["alex", "jordan", "sam"].map(id => can(as(id, vp), "playbook.manage"))).toEqual([true, true, false])
    expect(["alex", "jordan", "sam"].map(id => can(as(id, managers("president")), "playbook.manage"))).toEqual([true, false, false])
    expect(["alex", "jordan", "sam"].map(id => can(as(id, managers("officers")), "playbook.manage"))).toEqual([true, true, true])
  })

  it("an unknown viewer has no rights (no fallback to the first person)", () => {
    const nobody = as("nobody", vp)
    expect(canLead(nobody)).toBe(false)
    expect(isPresident(nobody)).toBe(false)
    expect((["club.edit", "events.create", "budget.edit", "profile.editOwn", "funding.advance"] as const).some(c => can(nobody, c))).toBe(false)
  })

  it("asks about someone else with personId", () => {
    expect(can(as("sam", vp), "club.edit", "alex")).toBe(true)
    expect(can(as("alex", vp), "club.edit", "sam")).toBe(false)
  })
})

describe("blockedReason names who can", () => {
  it("is null when allowed and a short sentence otherwise", () => {
    expect(blockedReason(as("alex", vp), "club.edit")).toBeNull()
    expect(blockedReason(as("sam", vp), "club.edit")).toBe("Only the president and vice president can change the club's details.")
    expect(blockedReason(as("jordan", vp), "roles.setFunction")).toBe("Only the president can make a role president, vice president or finance, or change it back.")
    expect(blockedReason(as("sam", vp), "funding.advance")).toBe("Only the president, vice president and Treasurer can move funding forward.")
    expect(blockedReason(as("maya", withCreators("chosen", ["r-mkt"])), "events.change")).toBe("Only the president, vice president and Marketing lead can change, cancel or delete events.")
    expect(blockedReason(as("riley", incoming(vp)), "budget.edit")).toBe("Only current officers can change budgets.")
  })

  // Settings redesign (DECISIONS §1.1): only the president changes permissions, so only the president chooses.
  it("the AI and review copy say the president chooses, and that it covers changing events", () => {
    expect(notAllowedText({ op: "create_event" })).toBe("The president chooses who can create, change, cancel and delete events (Settings › Permissions).")
  })
})

describe("capabilityRows: the rows of the Permissions matrix", () => {
  it("has one row per grantable right, with the club's own role titles; president-only rights are not rows", () => {
    const rows = capabilityRows(vp)
    expect(rows.map(r => r.id)).toEqual(["events.create", "events.editSteps", "budget.edit", "funding.advance", "changes.approve", "club.edit", "roles.edit", "invite", "workflow.edit", "reminders.edit", "onboarding.edit", "playbook.manage", "reports.review"])
    const row = (id: Capability, s = vp) => capabilityRows(s).find(r => r.id === id)!
    expect(row("club.edit")).toEqual({ id: "club.edit", label: "Edit the club profile", group: "Club setup", who: ["President", "Vice President"], where: "club" })
    expect(row("funding.advance").who).toEqual(["President", "Vice President", "Treasurer"])
    expect(row("events.create").who).toEqual(["President", "Vice President"])
    expect(row("events.create", withCreators("chosen", ["r-mkt"])).who).toEqual(["President", "Vice President", "Marketing lead"])
    expect(row("events.create", withCreators("everyone")).who).toEqual(["Every current officer"])
    expect(row("budget.edit").who).toEqual(["Every current officer"])
    // REVIEW §1: budgets are edited on the event, not in People & teams, so the row links nowhere.
    expect(row("budget.edit").where).toBeUndefined()
    expect(row("events.create").where).toBeUndefined()
    // DECISIONS §11.11: reported AI answers stay on the Playbook tab.
    expect(row("reports.review")).toMatchObject({ label: "Review reported AI answers", group: "Playbook", where: "playbook" })
    expect(rows.some(r => (r.id as string) === "roles.setFunction" || (r.id as string) === "playbook.settings")).toBe(false)
    // Without a VP role, only the president holds a leads-only right.
    expect(row("club.edit", base).who).toEqual(["President"])
  })
})

describe("event creators are stored by role (filled once on load)", () => {
  const legacy = (ids: string[], s: DemoState = base): DemoState => ({ ...s, org: { ...s.org, settings: { ...s.org.settings, eventCreators: "chosen", eventCreatorIds: ids } } })

  it("maps chosen people to the roles they hold now, dropping former and incoming officers and unknown ids", () => {
    const s = withEventCreatorRoles(incoming(former(legacy(["maya", "sam", "riley", "ghost"]), "sam")))
    expect(s.org.settings.eventCreatorRoleIds).toEqual(["r-fin"])
    expect(s.org.settings.eventCreatorIds).toEqual(["maya", "sam", "riley", "ghost"]) // kept for export and rollback
  })

  it("runs once: a saved role list and data without chosen people come back as the same object", () => {
    const once = withEventCreatorRoles(legacy(["maya"]))
    expect(withEventCreatorRoles(once)).toBe(once)
    expect(withEventCreatorRoles(base)).toBe(base)
    // The people list is no longer read: changing it does not change who may create events.
    const stale = { ...once, org: { ...once.org, settings: { ...once.org.settings, eventCreatorIds: ["sam"] } } }
    expect(canCreateEvent(as("sam", stale))).toBe(false)
    expect(canCreateEvent(as("maya", stale))).toBe(true)
  })

  beforeEach(() => window.localStorage.clear())
  it("loading saved data and importing a file fill the role list", () => {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(legacy(["maya"])))
    expect(loadStateWithNotice().state.org.settings.eventCreatorRoleIds).toEqual(["r-fin"])
    const imported = reducer(base, { type: "replace", state: legacy(["sam"]) })
    expect(imported.org.settings.eventCreatorRoleIds).toEqual(["r-mkt"])
  })
})

describe("a role's function is explicit (②B)", () => {
  it("a rename keeps a saved role's function; only a new role gets a suggestion from its title", () => {
    expect(patchRole(base.roles, "r-mkt", { displayName: "Vice President" }).find(r => r.id === "r-mkt")!.fn).toBe("marketing")
    expect(patchRole(base.roles, "r-mkt", { displayName: "Treasurer" }, true).find(r => r.id === "r-mkt")!.fn).toBe("finance")
    // Still one president: a second "President" title is suggested as vice president.
    expect(patchRole(base.roles, "r-mkt", { displayName: "President" }, true).find(r => r.id === "r-mkt")!.fn).toBe("vice_president")
  })

  const fnOf = (roles: Role[], id: string, fn: Role["fn"]) => roles.map(r => r.id === id ? { ...r, fn } : r)
  it("roleChangeError: only the president moves a role into or out of president, VP or finance", () => {
    expect(roleChangeError(as("alex", vp), fnOf(vp.roles, "r-mkt", "finance"))).toBeNull()
    expect(roleChangeError(as("jordan", vp), fnOf(vp.roles, "r-mkt", "finance"))).toBe("Only the president can make a role president, vice president or finance, or change it back.")
    expect(roleChangeError(as("jordan", vp), fnOf(vp.roles, "r-fin", "programs"))).not.toBeNull() // out of finance
    expect(roleChangeError(as("jordan", vp), fnOf(vp.roles, "r-vp", "programs"))).not.toBeNull() // out of VP
    expect(roleChangeError(as("jordan", vp), fnOf(vp.roles, "r-mkt", "outreach"))).toBeNull() // between ordinary functions
    expect(roleChangeError(as("jordan", vp), vp.roles)).toBeNull() // nothing changed
    // A new role counts as moving in.
    const added: Role = { id: "r-new", displayName: "Co-Treasurer", fn: "finance", holderId: null, reportsToId: "r-pres" }
    expect(roleChangeError(as("jordan", vp), [...vp.roles, added])).not.toBeNull()
    expect(roleChangeError(as("jordan", vp), [...vp.roles, { ...added, fn: "programs" }])).toBeNull()
    expect(roleChangeError(as("alex", vp), [...vp.roles, added])).toBeNull()
  })

  it("roleChangeError: never a second president, and never none", () => {
    expect(roleChangeError(as("alex", vp), fnOf(vp.roles, "r-vp", "president"))).toBe("The club has one president. Give the other role another function.")
    expect(roleChangeError(as("alex", vp), fnOf(vp.roles, "r-pres", "vice_president"))).toBe("Keep one role as president.")
  })
})

describe("closing a role leaves nothing in Settings that names it", () => {
  const club = (): DemoState => {
    const s = as("alex")
    const d = clubDraft(s)
    d.roles = [...d.roles, { id: "r-out", displayName: "Outreach Chair", fn: "outreach", holderId: null, reportsToId: "r-pres" }]
    return reducer(s, { type: "saveClubSettings", draft: d, defaults: s.org.settings })
  }
  const content: WorkflowTemplateContent = {
    name: "Partner mixer", kind: "custom",
    steps: [{ key: "invite", title: "Invite partners", fn: "outreach", ownerRoleId: "r-out", phase: "prepare", estDays: 1, tier: "light", why: "", source: "" }],
    branches: [{ id: "partners", title: "Partners", order: 1, side: "before_event", conditions: [], defaultRoleId: "r-out" }],
  }
  const template: WorkflowTemplate = { id: "mixer", updatedOn: "2026-10-22", versions: [{ ...structuredClone(content), version: 1, savedOn: "2026-10-22" }], draft: { ...structuredClone(content), baseVersion: 1 } }
  const checklist: OnboardingChecklist = { version: 1, updatedOn: "2026-10-22", modules: [{ id: "m1", title: "Week one", when: "week1", items: [
    { id: "i1", title: "Meet the partners", everyone: false, roleIds: ["r-out"], hiddenFor: [] },
    { id: "i2", title: "Read the handbook", everyone: true, roleIds: [], hiddenFor: ["r-out", "r-sec"] },
  ] }] }
  const withSettings = (s: DemoState): DemoState => ({ ...s, org: { ...s.org, workflowTemplates: [template], workflowRoleTeams: { ...s.org.workflowRoleTeams, "r-out": "team-x", "r-sec": "team-x" }, onboardingChecklist: checklist } })
  const close = (s: DemoState) => reducer(s, { type: "roleChange", change: { kind: "closeRole", roleId: "r-out", intoRoleId: "r-events" } })

  it("a workflow template that named the closed role saves again afterwards", () => {
    const before = withSettings(club())
    expect(workflowTemplateDraftError(before.org.workflowTemplates![0].draft!, before.roles)).toBeNull()
    const s = close(before)
    expect(s.archivedRoles.map(r => r.id)).toEqual(["r-out"])
    const saved = getWorkflowTemplate(s, "mixer")!
    expect(saved.draft!.steps[0].ownerRoleId).toBe("r-events")
    expect(saved.draft!.branches![0].defaultRoleId).toBe("r-events")
    expect(saved.versions[0].steps[0].ownerRoleId).toBe("r-events")
    const next = reducer(s, { type: "saveWorkflowTemplateDraft", id: "mixer", draft: { ...saved.draft!, name: "Partner mixer 2" } })
    expect(next).not.toBe(s)
    expect(getWorkflowTemplate(next, "mixer")!.draft!.name).toBe("Partner mixer 2")
  })

  it("the role's team entry and its checklist columns go; other roles keep theirs", () => {
    const s = close(withSettings(club()))
    expect(s.org.workflowRoleTeams).not.toHaveProperty("r-out")
    expect(s.org.workflowRoleTeams!["r-sec"]).toBe("team-x")
    const [only, everyone] = s.org.onboardingChecklist!.modules[0].items
    expect(only.roleIds).toEqual(["r-events"])
    expect(everyone.hiddenFor).toEqual(["r-sec"])
  })

  it("leaves settings that do not name the role as they were", () => {
    const before = club()
    const s = close(before)
    expect(s.org.workflowTemplates).toBe(before.org.workflowTemplates)
    expect(s.org.onboardingChecklist).toBe(before.org.onboardingChecklist)
  })
})
