import { describe, expect, it } from "vitest"
import { allowsSetupAction } from "../data/accountAvailability"
import { seedDemo } from "../data/seed"
import { readyToHandOver } from "../test/handoverHelpers"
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

  it("lets a verified nominee record availability, complete setup, and update their own preferences after handover", () => {
    const s = seedDemo(date, "v2")
    const officer = s.people.find(person => person.id !== s.viewerId)!
    const nomination = applyForPerson(s, s.viewerId, [{ type: "handoffAction", action: {
      kind: "setIncoming", roleId: officer.roleId,
      successor: { kind: "new", name: "Fictional Successor", email: "successor@sample-club.edu" },
    } }])
    expect(nomination.refused).toEqual([])
    const personId = nomination.state.handoffRoles.find(role => role.roleId === officer.roleId)!.incomingId!
    const initial = syncVerifiedAccountEmail(nomination.state, personId, email)
    const person = initial.people.find(item => item.id === personId)!
    const finish = { type: "saveProfile" as const, personId: person.id, fieldsOnly: true as const,
      patch: { remindAt: "evening" as const }, acceptedPolicyVersion: PRIVACY_POLICY_VERSION }
    expect(applyForPerson(initial, person.id, [finish]).refused).toEqual([0])
    expect(allowsSetupAction(person, { ...finish, personId: s.viewerId })).toBe(false)
    expect(allowsSetupAction(person, { ...finish, patch: { email: "spoof@example.test" } })).toBe(false)
    expect(allowsSetupAction(person, { type: "setAi", enabled: true })).toBe(false)
    const availability = applyForPerson(initial, person.id, [{
      type: "saveAvailability", personId: person.id, overrides: { [`${date}:18`]: true },
    }])
    expect(availability.refused).toEqual([])
    const saved = applyForPerson(availability.state, person.id, [finish])
    expect(saved.refused).toEqual([])
    expect(saved.state.people.find(item => item.id === person.id)).toMatchObject({
      email: person.email, accountEmail: email, incomingFor: officer.roleId, setupCompletedOn: date, remindAt: "evening",
      reminderEmailConsent: { policyVersion: PRIVACY_POLICY_VERSION, acceptedOn: date },
    })
    expect(saved.state.people.find(item => item.id === person.id)?.accountSetup).toBeUndefined()

    const promotion = applyForPerson(readyToHandOver(saved.state, officer.roleId), s.viewerId, [{
      type: "handoffAction", action: { kind: "complete", roleId: officer.roleId },
    }])
    expect(promotion.refused).toEqual([])
    expect(promotion.state.roles.find(role => role.id === officer.roleId)?.holderId).toBe(person.id)
    const preferences = { type: "saveProfile" as const, personId: person.id, fieldsOnly: true as const,
      patch: { remindAt: "morning" as const } }
    const updated = applyForPerson(promotion.state, person.id, [preferences])
    expect(updated.refused).toEqual([])
    expect(updated.state.people.find(item => item.id === person.id)).toMatchObject({
      email: person.email, accountEmail: email, remindAt: "morning",
    })
    expect(applyForPerson(promotion.state, person.id, [{
      ...preferences, patch: { email: "replacement@sample-club.edu" },
    }]).refused).toEqual([0])
    expect(applyForPerson(promotion.state, s.viewerId, [preferences]).refused).toEqual([0])
    const unverified = syncVerifiedAccountEmail(promotion.state, person.id, null)
    // Real emails are accepted since the research phase ended (2026-12-01), so a seat without a confirmed sign-in email keeps its
    // stored address and may still save its preferences; only a seat an account holds has its email fixed.
    expect(applyForPerson(unverified, person.id, [preferences]).refused).toEqual([])
  })
})
