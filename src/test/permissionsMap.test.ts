import { beforeEach, describe, expect, it } from "vitest"
import { seedDemo } from "../data/seed"
import { loadStateWithNotice, reducer, STORAGE_KEY, type Action } from "../data/store"
import { can, changesFromRecommended, cleanPermissionMap, legacyPermissions, PERMISSION_RIGHTS, seatsOf, withPermissionMap, type Capability } from "../data/capabilities"
import { canApplyOp, canCreateEvent, eventBlocked } from "../data/changeReview"
import { PRESIDENT_ONLY_PERMISSIONS_MESSAGE, savePermissions, whyRefused } from "../data/settings"
import { applyForPerson } from "../server/core"
import { aiSnapshot } from "../lib/aiContext"
import { cannotDelete } from "../lib/flowEdit"
import type { DemoState, OnboardingChecklist, PermissionMap } from "../data/types"

/*
 * Settings redesign: the permissions map (DECISIONS §1.1, §5; REVIEW §1). Seed: alex President, maya Treasurer (finance), jordan Events
 * lead, sam Marketing lead, priya Secretary. `withVp` makes Jordan's role the vice president's.
 */
const base = seedDemo("2026-10-22", "v2")
const as = (viewerId: string, s: DemoState = base): DemoState => ({ ...s, viewerId })
const withVp = (s: DemoState = base): DemoState => ({ ...s, roles: s.roles.map(r => r.id === "r-events" ? { ...r, displayName: "Vice President", fn: "vice_president" } : r) })
const vp = withVp()
const withMap = (permissions: PermissionMap, s: DemoState = vp): DemoState => ({ ...s, org: { ...s.org, settings: { ...s.org.settings, permissions } } })
const legacy = (s: DemoState, eventCreators: "leads" | "everyone" | "chosen", roleIds: string[] = [], managers?: "president" | "lead" | "officers"): DemoState => ({
  ...s,
  org: { ...s.org, settings: { ...s.org.settings, eventCreators, eventCreatorRoleIds: roleIds } },
  ...(managers ? { playbook: { ...(s.playbook ?? { questions: [], answers: [] }), settings: { managers, ownTips: true } } } : {}),
})
const ALL: Capability[] = [...PERMISSION_RIGHTS, "events.change", "roles.setFunction", "playbook.settings", "profile.editOwn"]
const PEOPLE = ["alex", "jordan", "maya", "sam", "priya"]
/** Every capability for every person, as a table, so two states can be compared right by right. */
const rights = (s: DemoState) => Object.fromEntries(PEOPLE.map(id => [id, Object.fromEntries(ALL.map(c => [c, can(s, c, id)]))]))

describe("can() reads the permissions map", () => {
  it("a right given to a role reaches whoever holds it; a right taken away is gone, even from the VP", () => {
    const s = withMap({ "roles.edit": ["r-fin"], "club.edit": [] })
    expect(can(as("maya", s), "roles.edit")).toBe(true)
    expect(can(as("jordan", s), "roles.edit")).toBe(false)
    expect(can(as("jordan", s), "club.edit")).toBe(false)
    // The president's seat always holds every right.
    expect(can(as("alex", s), "club.edit")).toBe(true)
    // A right not in the map keeps its recommended seats.
    expect(["alex", "jordan", "maya"].map(id => can(as(id, s), "funding.advance"))).toEqual([true, true, true])
  })

  it("\"everyone\" reaches every current officer, never a former or incoming one", () => {
    const s = withMap({ "workflow.edit": "everyone" })
    expect(PEOPLE.every(id => can(as(id, s), "workflow.edit"))).toBe(true)
    const gone = { ...s, people: s.people.map(p => p.id === "sam" ? { ...p, leftOn: "2026-10-01" } : p) }
    expect(can(as("sam", gone), "workflow.edit")).toBe(false)
  })

  it("changing events reads the same entry as creating them", () => {
    const s = withMap({ "events.create": ["r-mkt"] })
    expect(can(as("sam", s), "events.change")).toBe(true)
    expect(canCreateEvent(as("sam", s))).toBe(true)
    expect(can(as("jordan", s), "events.change")).toBe(false)
    expect(eventBlocked(as("jordan", s), "change")).toBe("Only the president and Marketing lead can change events.")
  })

  it("a map edited by hand is read safely: unknown roles drop out, a bad value means recommended, president-only rights stay the president's", () => {
    const s = withMap({ "club.edit": ["r-ghost", "r-mkt", "r-pres"], "roles.edit": 7 as never, "roles.setFunction": "everyone", "playbook.settings": ["r-events"] } as never)
    expect(seatsOf(s, "club.edit")).toEqual(["r-mkt"])
    expect(seatsOf(s, "roles.edit")).toEqual(["r-events"])
    expect(can(as("jordan", s), "roles.setFunction")).toBe(false)
    expect(can(as("jordan", s), "playbook.settings")).toBe(false)
    expect(can(as("alex", s), "roles.setFunction")).toBe(true)
  })

  it("counts a role once per changed bundle, including grants that hold only some rights", () => {
    expect(changesFromRecommended(withMap({}))).toBe(0)
    expect(changesFromRecommended(withMap({ "club.edit": ["r-events", "r-fin"], "roles.edit": ["r-events", "r-fin"], "budget.edit": ["r-events", "r-fin"] }))).toBe(2)
  })

  it("the AI context's you.can says the same as can() for the asker", () => {
    const s = as("maya", withMap({ "workflow.edit": ["r-fin"] }))
    const you = aiSnapshot(s).you!
    expect(you.can).toEqual(Object.fromEntries(ALL.map(c => [c, can(s, c)])))
    expect(you.can["workflow.edit"]).toBe(true)
    expect(you.can["club.edit"]).toBe(false)
    expect(you.canApprove).toBe(false)
  })
})

describe("reducers deny what the map denies, and allow what it grants", () => {
  const checklist: OnboardingChecklist = { version: 1, updatedOn: "2026-10-22", modules: [{ id: "m1", title: "Week one", when: "week1", items: [{ id: "i1", title: "Read the handbook", everyone: true, roleIds: [], hiddenFor: [] }] }] }
  const step = base.nodes.find(n => n.eventId === "e-night" && !cannotDelete(n))!
  const cases: [Capability, Action][] = [
    ["events.editSteps", { type: "removeEventStep", eventId: "e-night", nodeId: step.id }],
    ["workflow.edit", { type: "newWorkflowTemplate", id: "wf-new", name: "Mixer" }],
    ["onboarding.edit", { type: "saveOnboardingChecklist", checklist }],
    ["reminders.edit", { type: "saveClubRules", rules: { taskDueDays: 7 } }],
    ["club.edit", { type: "saveClubProfile", profile: { mission: "Help students start ventures." } }],
    ["roles.edit", { type: "saveDirectory", entries: [{ id: "sam", phone: "" }] }],
  ]
  it.each(cases)("%s", (right, action) => {
    const allowed = as("jordan", vp)
    expect(reducer(allowed, action), "the VP may by default").not.toBe(allowed)
    const denied = as("jordan", withMap({ [right]: [] }))
    expect(reducer(denied, action), "taken from the VP").toBe(denied)
    const granted = as("sam", withMap({ [right]: ["r-mkt"] }))
    expect(reducer(granted, action), "given to Marketing").not.toBe(granted)
  })

  it("changes Ask suggests follow changes.approve; event steps Ask suggests follow events.editSteps", () => {
    // assign_owner, not set_tier: since O-5 a small edit (set_tier and the like) follows the viewer's own rights (aiChangeReview.test.ts).
    expect(canApplyOp(as("jordan", vp), { op: "assign_owner" })).toBe(true)
    expect(canApplyOp(as("jordan", withMap({ "changes.approve": [] })), { op: "assign_owner" })).toBe(false)
    expect(canApplyOp(as("sam", withMap({ "changes.approve": ["r-mkt"] })), { op: "assign_owner" })).toBe(true)
    expect(canApplyOp(as("sam", withMap({ "events.editSteps": ["r-mkt"] })), { op: "add_node", eventId: "e-night" })).toBe(true)
    expect(canApplyOp(as("jordan", withMap({ "events.editSteps": [] })), { op: "add_node", eventId: "e-night" })).toBe(false)
  })
})

describe("only the president changes permissions (DECISIONS §1.1, §11.10)", () => {
  const map: PermissionMap = { "club.edit": ["r-fin"] }
  it("the president saves the map; a right set to its recommended seats is left out", () => {
    const s = savePermissions(as("alex", vp), { ...map, "roles.edit": ["r-events"], "budget.edit": ["r-events"] })
    expect(s.org.settings.permissions).toEqual({ "club.edit": ["r-fin"] })
    expect(can(as("maya", s), "club.edit")).toBe(true)
    // Null goes back to recommended.
    expect(savePermissions(s, null).org.settings.permissions).toEqual({})
  })

  it("uses the leads-only default in server mode and keeps an explicit legacy budget grant", () => {
    const event = base.events.find(candidate => candidate.id === "e-night")!
    expect(can(withMap({}, vp), "budget.edit", "maya")).toBe(false)
    expect(can(withMap({ "budget.edit": "everyone" }, vp), "budget.edit", "maya")).toBe(true)
    const action = { type: "savePermissions" as const, permissions: { "budget.edit": "everyone" as const, "workflow.edit": ["r-fin"] } }
    const saved = applyForPerson(withMap({ "budget.edit": "everyone" }, vp), "alex", [action])
    expect(saved.refused).toEqual([])
    expect(saved.state.org.settings.permissions).toMatchObject(action.permissions)
    expect(saved.state.events.find(candidate => candidate.id === event.id)).toEqual(event)
  })

  it("keeps an explicit all-officers grant distinct from the recommended lead list in a club with only leads", () => {
    const leads = { ...vp, roles: vp.roles.filter(role => role.fn === "president" || role.fn === "vice_president") }
    expect(cleanPermissionMap(leads, { "budget.edit": "everyone" })).toEqual({ "budget.edit": "everyone" })
    expect(cleanPermissionMap(leads, { "budget.edit": ["r-events"] })).toEqual({})
  })

  it("the VP and every other seat are refused, even when the map was edited by hand to give them every right", () => {
    const everything = withMap(Object.fromEntries(PERMISSION_RIGHTS.map(r => [r, "everyone"])) as PermissionMap)
    for (const id of ["jordan", "maya", "sam", "priya"]) {
      const s = as(id, everything)
      expect(whyRefused(s, { type: "savePermissions", permissions: map }), id).toEqual({ reason: "denied", message: PRESIDENT_ONLY_PERMISSIONS_MESSAGE })
      expect(reducer(s, { type: "savePermissions", permissions: map }), id).toBe(s)
      expect(reducer(s, { type: "savePermissions", permissions: null }), id).toBe(s)
    }
    // The ability to change permissions is not a right in the map: a "permissions" key is not accepted.
    expect(cleanPermissionMap(vp, { permissions: "everyone" })).toBeNull()
    expect(whyRefused(as("alex", vp), { type: "savePermissions", permissions: { permissions: "everyone" } as never })?.reason).toBe("invalid")
  })

  it("a former president is refused too, and the server refuses the same save as the VP", () => {
    const handedOver = { ...vp, people: vp.people.map(p => p.id === "alex" ? { ...p, leftOn: "2026-10-01" } : p) }
    expect(reducer(as("alex", handedOver), { type: "savePermissions", permissions: map })).toEqual(as("alex", handedOver))
    expect(applyForPerson(vp, "jordan", [{ type: "savePermissions", permissions: map }]).refused).toEqual([0])
    const ok = applyForPerson(vp, "alex", [{ type: "savePermissions", permissions: map }])
    expect(ok.refused).toEqual([])
    expect(ok.state.org.settings.permissions).toEqual(map)
  })

  it("club rules cannot carry who can create events any more", () => {
    const s = as("jordan", vp)
    expect(reducer(s, { type: "saveClubRules", rules: { eventCreators: "everyone" } as never })).toBe(s)
  })
})

describe("older saved data loads into the same effective permissions", () => {
  const clubs: [string, DemoState][] = [
    ["recommended", vp],
    ["events for everyone", legacy(vp, "everyone")],
    ["events for chosen roles", legacy(vp, "chosen", ["r-mkt", "r-gone"])],
    ["chosen roles without a VP role", legacy(base, "chosen", ["r-fin"])],
    ["Playbook managed by the president", legacy(vp, "leads", [], "president")],
    ["Playbook managed by every officer", legacy(vp, "chosen", ["r-sec"], "officers")],
  ]
  it.each(clubs)("%s", (name, old) => {
    const migrated = withPermissionMap(old)
    // A club on the recommended seats is left as it was; any other gets its map.
    if (name === "recommended") expect(migrated).toBe(old)
    else expect(migrated.org.settings.permissions).toBeDefined()
    expect(rights(migrated)).toEqual(rights(old))
    // Once: the map is there, so it comes back as the same object, and the older fields are kept as they were.
    expect(withPermissionMap(migrated)).toBe(migrated)
    expect(migrated.org.settings.eventCreators).toBe(old.org.settings.eventCreators)
  })

  it("copies the older fields into the map and keeps the president-only managers choice", () => {
    expect(legacyPermissions(vp)).toEqual({})
    expect(legacyPermissions(legacy(vp, "chosen", ["r-mkt"]))).toEqual({ "events.create": ["r-events", "r-mkt"] })
    expect(legacyPermissions(legacy(vp, "everyone", [], "president"))).toEqual({ "events.create": "everyone", "playbook.manage": [] })
    expect(legacyPermissions(legacy(vp, "leads", [], "officers"))).toEqual({ "playbook.manage": "everyone" })
  })

  beforeEach(() => window.localStorage.clear())
  it("on the browser load path, on import, and on the server before its first action", () => {
    const old = legacy(vp, "chosen", ["r-mkt"], "president")
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(old))
    const loaded = loadStateWithNotice().state
    expect(loaded.org.settings.permissions).toEqual({ "events.create": ["r-events", "r-mkt"], "playbook.manage": [] })
    expect(rights(loaded)).toEqual(rights(old))
    expect(reducer(base, { type: "replace", state: old }).org.settings.permissions).toEqual({ "events.create": ["r-events", "r-mkt"], "playbook.manage": [] })
    const served = applyForPerson(old, "jordan", [{ type: "saveClubRules", rules: { taskDueDays: 7 } }])
    expect(served.refused).toEqual([])
    expect(served.state.org.settings.permissions).toEqual({ "events.create": ["r-events", "r-mkt"], "playbook.manage": [] })
    // A request that changes nothing does not rewrite the stored club just to add the map.
    expect(applyForPerson(old, "sam", [{ type: "saveClubRules", rules: { taskDueDays: 7 } }]).state.org).toBe(old.org)
  })
})
