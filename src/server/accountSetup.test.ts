import { describe, expect, it } from "vitest"
import { allowsSetupAction } from "../data/accountAvailability"
import { seedDemo } from "../data/seed"
import { PRIVACY_POLICY_VERSION } from "./client/consent"
import { memberView } from "./memberView"
import { applyForPerson } from "./core"
import { cleanSetupPerson, syncVerifiedAccountEmail } from "./accountSetup"

describe("server account onboarding", () => {
  const date = "2026-12-12"
  const email = "joined-officer@example.test"

  it("uses confirmed auth email, removes unverified directory data at creation, and shows it only to active club members", () => {
    const s = seedDemo(date, "v2")
    const officer = s.people.find(person => person.id !== s.viewerId)!
    const candidate = cleanSetupPerson({ ...officer, accountEmail: "spoof@example.test" })
    expect(candidate.accountEmail).toBeUndefined()
    const initial = { ...s, people: s.people.map(person => person.id === candidate.id ? candidate : person) }
    const synced = syncVerifiedAccountEmail(initial, candidate.id, email)
    const pending = synced.people.find(person => person.id === candidate.id)!
    expect(pending.accountSetup).toBe("member")
    expect(pending.accountEmail).toBe(email)
    expect(memberView(synced, s.viewerId).people.find(person => person.id === candidate.id)?.accountEmail).toBe(email)
    expect(memberView(synced, candidate.id).people.find(person => person.id === s.viewerId)?.accountEmail).toBeUndefined()
    expect(syncVerifiedAccountEmail(synced, candidate.id, email)).toBe(synced)
    expect(syncVerifiedAccountEmail(synced, candidate.id, null).people.find(person => person.id === candidate.id)?.accountEmail).toBeUndefined()
  })

  it("lets an incoming officer complete only their own onboarding after recording availability", () => {
    const s = seedDemo(date, "v2")
    const officer = s.people.find(person => person.id !== s.viewerId)!
    const person = { ...cleanSetupPerson(officer), incomingFor: officer.roleId, accountEmail: email, accountSetup: "member" as const }
    const initial = { ...s, people: s.people.map(item => item.id === person.id ? person : item) }
    const finish = { type: "saveProfile" as const, personId: person.id, fieldsOnly: true as const,
      patch: { remindAt: "evening" as const }, acceptedPolicyVersion: PRIVACY_POLICY_VERSION }
    expect(applyForPerson(initial, person.id, [finish]).refused).toEqual([0])
    expect(allowsSetupAction(person, { ...finish, personId: s.viewerId })).toBe(false)
    expect(allowsSetupAction(person, { ...finish, patch: { email: "spoof@example.test" } })).toBe(false)
    expect(allowsSetupAction(person, { type: "setAi", enabled: true })).toBe(false)
    const ready = { ...initial, people: initial.people.map(item => item.id === person.id
      ? { ...item, availabilityOverrides: { [`${date}:540`]: true } } : item) }
    const saved = applyForPerson(ready, person.id, [finish])
    expect(saved.refused).toEqual([])
    expect(saved.state.people.find(item => item.id === person.id)).toMatchObject({
      email: officer.email, accountEmail: email, setupCompletedOn: date, remindAt: "evening",
      reminderEmailConsent: { policyVersion: PRIVACY_POLICY_VERSION, acceptedOn: date },
    })
    expect(saved.state.people.find(item => item.id === person.id)?.accountSetup).toBeUndefined()
  })
})
