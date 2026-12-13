// Launch fix (Juanxi, 2026-12-12): a member's email in a real club is their sign-in email, and a new club inherits none of the
// sample club's made-up contacts (example.org/.com emails, 555 phone numbers, 9999 ASU IDs), internal ids or school name.
import { describe, expect, it } from "vitest"
import { blankStart } from "../server/client/Workspace"
import { freshDraft } from "../onboarding/draft"
import { rolesForStart } from "../onboarding/founder/setup/groups"
import { finishSetup } from "../onboarding/founder/team/finish"
import { setPersonName, validateTeam } from "../onboarding/founder/team/rows"
import { newClub } from "../server/core"
import { seedDemo } from "../data/seed"
import { freshClubStart } from "../data/newClub"
import { isPlaceholderAsuId, isPlaceholderEmail, isPlaceholderPhone, withoutPlaceholderContacts } from "../data/structure"
import { clubDraft, directoryProblem, validateClub, validateProfile, profilePatch, whyRefused } from "../data/settings"
import type { DemoState } from "../data/types"

const TODAY = "2026-12-12"
const INVITE = "12345678-1234-4234-8234-123456789abc"
const sample = seedDemo(TODAY, "v2")
const sampleIds = new Set([sample.org.id, ...sample.people.map(p => p.id), ...sample.roles.map(r => r.id)])

/** The founder's setup as the server-mode onboarding runs it: blank start, the standard roles, one more officer named by name. */
function founderAction() {
  const draft = freshDraft(blankStart(TODAY))
  const standard = { ...draft.club, ...rolesForStart("standard", draft.club), name: "Fictional Chess Society", mission: "Play chess every week." }
  const named = { ...standard, people: standard.people.map(p => ({ ...p, name: "Fictional Founder" })) }
  const treasurer = named.roles.find(r => r.fn === "finance")!
  const withTreasurer = { ...named, ...setPersonName(named.roles, named.people, treasurer.id, "Fictional Treasurer") }
  const plan = finishSetup({ ...draft, start: "standard", club: withTreasurer }, validateTeam(withTreasurer))
  if (!plan.ok) throw new Error(plan.problem)
  return { type: "completeSetup" as const, draft: plan.club, event: null, date: "", inviteCode: INVITE, reminderMode: "auto_email" as const, teams: plan.teams }
}

function made(action: ReturnType<typeof founderAction>): DemoState {
  const club = newClub({ action } as never, TODAY)
  if (!club.ok) throw new Error("The club was not made.")
  return club.state
}

const placeholders = (s: DemoState) => s.people.flatMap(p => [
  ...(isPlaceholderEmail(p.email) ? [`${p.name}: ${p.email}`] : []),
  ...(isPlaceholderPhone(p.phone) ? [`${p.name}: ${p.phone}`] : []),
  ...(isPlaceholderAsuId(p.asuId) ? [`${p.name}: ${p.asuId}`] : []),
])

describe("the sample contact patterns", () => {
  it("recognizes the sample club's made-up details and nothing real", () => {
    for (const p of sample.people) {
      expect(isPlaceholderEmail(p.email), p.email).toBe(true)
      expect(isPlaceholderPhone(p.phone), p.phone).toBe(true)
      expect(isPlaceholderAsuId(p.asuId), p.asuId).toBe(true)
    }
    for (const email of ["johnc.wood@example.com", "x@mail.example.net", "Casey.Lin@Example.EDU"]) expect(isPlaceholderEmail(email)).toBe(true)
    for (const email of ["juanxi@gmail.com", "someone@asu.edu", "example.org@gmail.com", ""]) expect(isPlaceholderEmail(email)).toBe(false)
    for (const phone of ["480-555-0101", "(602) 555-0199", "+1 480 555 0150"]) expect(isPlaceholderPhone(phone)).toBe(true)
    for (const phone of ["480-555-1234", "602-965-2000", ""]) expect(isPlaceholderPhone(phone)).toBe(false)
    expect(isPlaceholderAsuId("1234567890")).toBe(false)
  })
  it("blanks only those details, and returns the same list when there are none", () => {
    const cleaned = withoutPlaceholderContacts(sample.people)
    expect(cleaned.map(p => [p.email, p.phone, p.asuId])).toEqual(sample.people.map(() => ["", "", ""]))
    expect(cleaned.map(p => p.name)).toEqual(sample.people.map(p => p.name))
    expect(withoutPlaceholderContacts(cleaned)).toBe(cleaned)
  })
})

describe("a new club has no sample contacts and no sample ids", () => {
  it("the founder's blank start has fresh ids, no school and an empty founder profile", () => {
    const start = freshClubStart(TODAY)
    expect(blankStart(TODAY).org.id).not.toBe(start.org.id) // fresh every time
    expect(start.org.id).not.toBe("dfs")
    expect(start.org.school).toBe("")
    expect([start.org.id, ...start.people.map(p => p.id), ...start.roles.map(r => r.id)].filter(id => sampleIds.has(id))).toEqual([])
    expect(start.people).toHaveLength(1)
    expect(start.people[0]).toMatchObject({ id: start.viewerId, name: "", email: "", phone: "", asuId: "", careerGoal: "", interests: "", freeSlots: [] })
    expect(start.roles.find(r => r.fn === "president")?.holderId).toBe(start.viewerId)
    expect(start.roles.filter(r => r.holderId).map(r => r.holderId)).toEqual([start.viewerId])
    // Reporting lines follow the new role ids.
    expect(start.roles.every(r => r.reportsToId === null || start.roles.some(x => x.id === r.reportsToId))).toBe(true)
    expect(start.org.workspace.planningNotes).toBe("")
  })
  it("the club the server makes from the founder's setup keeps none of the sample's ids, school or contacts", () => {
    const s = made(founderAction())
    expect(s.org.id).not.toBe("dfs")
    expect(s.org.school).toBe("")
    expect([s.org.id, ...s.people.map(p => p.id), ...s.roles.map(r => r.id)].filter(id => sampleIds.has(id))).toEqual([])
    expect(placeholders(s)).toEqual([])
    // The officer the founder named has no email or phone until they join.
    expect(s.people.find(p => p.name === "Fictional Treasurer")).toMatchObject({ email: "", phone: "", asuId: "" })
    expect(validateClub(clubDraft(s))).toBeNull()
  })
  it("an older browser's draft with sample contacts and the sample club's id is cleaned on the server", () => {
    const action = founderAction()
    const old = { ...action, draft: { ...action.draft, people: action.draft.people.map((p, i) => ({ ...p, email: `officer${i}@example.com`, phone: `480-555-01${10 + i}`, asuId: `999900000${i}` })) } }
    const s = made(old)
    expect(placeholders(s)).toEqual([])
    expect(s.org.id).not.toBe("dfs")
  })
})

describe("blank emails are accepted where an officer has not joined yet", () => {
  it("club setup and the officer directory accept a blank email; a person's own profile still needs one", () => {
    const s = made(founderAction())
    const treasurer = s.people.find(p => p.name === "Fictional Treasurer")!
    expect(validateClub(clubDraft(s))).toBeNull()
    expect(directoryProblem(s, [{ id: treasurer.id, name: "Fictional Treasurer Two" }])).toBeNull()
    expect(directoryProblem(s, [{ id: treasurer.id, email: "not-an-email" }])?.field).toBe("email")
    expect(validateProfile(profilePatch(treasurer))).toBe("Enter a name and a valid email address.")
    expect(validateProfile(profilePatch(treasurer), { blankEmail: true })).toBeNull()
  })
})

describe("a member's sign-in email is their email in the club (Juanxi, 2026-12-12)", () => {
  const s = seedDemo(TODAY, "v2")
  const officer = s.people.find(p => p.id !== s.viewerId)!
  const held: DemoState = { ...s, people: s.people.map(p => p.id === officer.id ? { ...p, accountEmail: "officer.real@gmail.com" } : p) }
  it("nobody changes the stored email of a seat an account holds: not the president in People & teams", () => {
    expect(directoryProblem(held, [{ id: officer.id, email: "typed@elsewhere.test" }])?.field).toBe("email")
    expect(directoryProblem(held, [{ id: officer.id, name: "Renamed Officer" }])).toBeNull()
    expect(directoryProblem(s, [{ id: officer.id, email: "typed@elsewhere.test" }])).toBeNull()
  })
  it("and not the member in their own profile", () => {
    const own = { ...held, viewerId: officer.id }
    expect(whyRefused(own, { type: "saveProfile", personId: officer.id, fieldsOnly: true, patch: { email: "other@gmail.com" } })?.reason).toBe("invalid")
    expect(whyRefused(own, { type: "saveProfile", personId: officer.id, fieldsOnly: true, patch: { remindAt: "evening" } })).toBeNull()
  })
})
