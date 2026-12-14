import { describe, expect, it } from "vitest"
import { seedDemo } from "../data/seed"
import { appendLog, reducer, type Action } from "../data/store"
import { profilePatch } from "../data/settings"

// Since 2026-12-12 officers' email addresses, phone numbers and ASU IDs are real. The on-device log keeps entries after sign-out
// (Privacy Policy, Section 13), so it records only whether each detail is filled, never its value, old or new.
const VALUES = ["maya.new@school.test", "480 222 3344", "1234567890", "maya.chen@example.org"]
const logged = (action: Action, viewer = "alex") => {
  const before = { ...seedDemo(), viewerId: viewer }
  const after = reducer(before, action)
  return { applied: after !== before, text: JSON.stringify(appendLog([], before, after, action, 0)) }
}

describe("contact details in the on-device log", () => {
  it("a directory save logs which details are filled, not the addresses, numbers or ASU IDs", () => {
    const { applied, text } = logged({ type: "saveDirectory", entries: [{ id: "maya", name: "Maya Chen", email: VALUES[0], phone: VALUES[1], asuId: VALUES[2] }] })
    expect(applied).toBe(true)
    for (const value of VALUES) expect(text).not.toContain(value)
    expect(text).toContain("[given]")
    expect(text).toContain("Maya Chen")
  })

  it("a person's own profile save does the same, and leaves out the invite code a preview save carries", () => {
    const own = logged({ type: "saveProfile", personId: "maya", fieldsOnly: true, patch: { email: VALUES[0], phone: VALUES[1] } }, "maya")
    expect(own.applied).toBe(true)
    for (const value of VALUES) expect(own.text).not.toContain(value)
    const s = seedDemo()
    const maya = s.people.find(p => p.id === "maya")!
    const preview = logged({ type: "saveProfile", personId: "maya", patch: { ...profilePatch(maya), freeSlots: [] }, invite: s.org.inviteCode })
    expect(preview.text).not.toContain(s.org.inviteCode)
    expect(preview.text).toContain("freeSlots")
  })

  it("a CRM contact add or edit logs which details are filled, not the address or number", () => {
    const added = logged({ type: "addContact", name: "Sam Rivera", organization: "Desert Table", relation: "Vendor", ownerRoleId: "r-pres", cadenceDays: 30, email: VALUES[0], phone: VALUES[1] })
    for (const value of VALUES) expect(added.text).not.toContain(value)
    const edited = logged({ type: "updateContact", id: "c-caterer", patch: { email: VALUES[3], phone: VALUES[1] } })
    expect(edited.applied).toBe(true)
    for (const value of VALUES) expect(edited.text).not.toContain(value)
    expect(edited.text).not.toContain("jamie@desert-table.example.org")
    expect(edited.text).toContain("[given]")
  })
})
