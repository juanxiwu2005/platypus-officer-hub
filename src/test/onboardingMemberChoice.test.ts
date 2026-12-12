import { describe, expect, it } from "vitest"
import { seedDemo } from "../data/seed"
import { CHANNELS, defaultPersonId, fill, inviteProblem, mergeChoice, parseChoice, wordCount, type MemberChoice } from "../onboarding/member/invitation/choice"
import { previewPatch, previewProblem } from "../onboarding/member/invitation/profile"
import { sampleTask } from "../onboarding/member/invitation/sampleTask"
import { getWorkflowTemplates } from "../data/workflowTemplates"
import { onboardingCopy } from "../onboarding/copy"

const state = seedDemo()
const maya = state.people.find(p => p.id === "maya")!

describe("member preview: what is remembered between the screens", () => {
  it("keeps only the known fields with the right types and drops everything else", () => {
    const raw = JSON.stringify({ v: 1, personId: "maya", name: "Maya Chen", email: "m@example.org", phone: "480-555-0100", channel: "sms", remindAt: "evening", asuId: "9999000001", careerGoal: "x", extra: { a: 1 } })
    expect(parseChoice(raw)).toEqual({ v: 1, personId: "maya", name: "Maya Chen", email: "m@example.org", phone: "480-555-0100", channel: "sms", remindAt: "evening" })
  })
  it("rejects a broken value, the wrong version, a missing person and bad channels", () => {
    expect(parseChoice(null)).toBeNull()
    expect(parseChoice("{nope")).toBeNull()
    expect(parseChoice("[]")).toBeNull()
    expect(parseChoice(JSON.stringify({ v: 2, personId: "maya" }))).toBeNull()
    expect(parseChoice(JSON.stringify({ v: 1 }))).toBeNull()
    expect(parseChoice(JSON.stringify({ v: 1, personId: "maya", channel: "fax", remindAt: "noon", name: 5 }))).toEqual({ v: 1, personId: "maya" })
    expect(CHANNELS).toEqual(["whatsapp", "sms", "email"])
  })
  it("keeps the consent times (2026-12-12) only when they are real times", () => {
    const at = "2026-12-12T15:00:00.000Z"
    expect(parseChoice(JSON.stringify({ v: 1, personId: "maya", emailsAt: at, policyAt: at }))).toEqual({ v: 1, personId: "maya", emailsAt: at, policyAt: at })
    expect(parseChoice(JSON.stringify({ v: 1, personId: "maya", emailsAt: "yes", policyAt: true }))).toEqual({ v: 1, personId: "maya" })
  })
  it("merges a change and removes a key that is set to undefined", () => {
    const base: MemberChoice = { v: 1, personId: "maya", phone: "480-555-0100", channel: "sms" }
    expect(mergeChoice(base, { channel: "email", phone: undefined })).toEqual({ v: 1, personId: "maya", channel: "email" })
  })
})

describe("member preview: who is shown", () => {
  it("defaults to the first officer who is not the president", () => {
    expect(defaultPersonId(state.people, state.roles)).toBe("maya")
    expect(defaultPersonId([], [])).toBeNull()
    const pres = state.people.filter(p => state.roles.find(r => r.id === p.roleId)?.fn === "president")
    expect(defaultPersonId(pres, state.roles)).toBe(pres[0].id)
  })
  it("treats a link with no invite as this browser's invitation, and rejects a wrong code, an unknown officer or an empty club", () => {
    const code = state.org.inviteCode
    expect(inviteProblem(state.people, code, null, null)).toBeNull()
    expect(inviteProblem(state.people, code, code, "maya")).toBeNull()
    expect(inviteProblem(state.people, code, "nope", null)).toBe("invite")
    expect(inviteProblem(state.people, code, code, "ghost")).toBe("person")
    expect(inviteProblem([], code, null, null)).toBe("empty")
  })
})

describe("member preview: the profile rules are Settings' rules", () => {
  it("accepts the officer's own record, never carries an ASU ID, and rejects what Settings rejects", () => {
    const ok = previewPatch(maya, null)
    expect(ok.asuId).toBe("")
    expect(previewProblem(state.people, maya, ok)).toBeNull()
    expect(previewProblem(state.people, maya, previewPatch(maya, null, { email: "maya@gmail" }))).toMatch(/valid email/)
    expect(previewProblem(state.people, maya, previewPatch(maya, null, { email: "maya.chen@asu.edu" }))).toBeNull()
    expect(previewProblem(state.people, maya, previewPatch(maya, null, { name: "  " }))).toBeTruthy()
    expect(previewProblem(state.people, maya, previewPatch(maya, null, { phone: "480-123" }))).toMatch(/10 to 15 digits/)
    expect(previewProblem(state.people, maya, previewPatch(maya, null, { phone: "480-555-0142" }))).toBeNull()
    expect(previewProblem(state.people, maya, previewPatch(maya, null, { name: "alex rivera" }))).toBe(onboardingCopy.member.invitation.duplicate)
  })
  it("uses the stored choices over the officer's record", () => {
    const patch = previewPatch(maya, { v: 1, personId: "maya", channel: "email", remindAt: "morning", name: "Maya C." })
    expect(patch).toMatchObject({ name: "Maya C.", channels: ["email"], remindAt: "morning" })
  })
})

describe("member preview: copy", () => {
  it("fills templates and counts only readable words", () => {
    expect(fill(onboardingCopy.member.invitation.emails, { email: "maya@asu.edu" })).toBe("Platypus may email me task reminders at maya@asu.edu.")
    expect(fill("Hi {name}", {})).toBe("Hi ")
    expect(wordCount("Previewing as Maya Chen · Change — now")).toBe(6)
  })
  it("no longer promises the three removed lines anywhere in the walkthrough copy (Juanxi, 2026-12-12)", () => {
    const all = JSON.stringify(onboardingCopy)
    for (const line of ["One thing at a time", "Reminders where you choose", "Never called out in public"]) expect(all).not.toContain(line)
    expect(onboardingCopy.member.invitation).not.toHaveProperty("gets")
    // Morning and Evening differ only in a same-length word, so the example email never changes height.
    const r = onboardingCopy.member.reminders
    expect(r.arrivesMorning.length).toBe(r.arrivesEvening.length)
  })
})

describe("member preview: the example reminder email uses a real task of the club", () => {
  const role = (id: string) => state.roles.find(r => r.holderId === id) ?? null
  it("prefers the officer's own open task with the nearest club date", () => {
    const own = state.nodes.filter(n => n.ownerId === "maya" && n.status !== "done").sort((a, b) => (a.clubDeadline ?? "9999").localeCompare(b.clubDeadline ?? "9999"))[0]
    expect(own).toBeTruthy()
    expect(sampleTask(state, maya, role("maya"))).toEqual({ title: own.title.trim(), event: state.events.find(e => e.id === own.eventId)?.name ?? null, due: own.clubDeadline })
  })
  it("otherwise takes a step of the club's workflow template that this role does", () => {
    const empty = { ...state, nodes: state.nodes.filter(n => n.ownerId !== "maya") }
    const task = sampleTask(empty, maya, role("maya"))!
    expect(task.title.length).toBeGreaterThan(2)
    const steps = getWorkflowTemplates(state)[0].versions.at(-1)!.steps
    expect(steps.length).toBeGreaterThan(0)
    const mine = steps.find(s => s.ownerRoleId === role("maya")!.id) ?? steps.find(s => !s.ownerRoleId && s.fn === role("maya")!.fn)
    expect(task.title).toBe((mine ?? steps[0]).title.trim())
    expect(task.due === null || /^\d{4}-\d{2}-\d{2}$/.test(task.due)).toBe(true)
  })
  it("is null for a club with no tasks and no workflow steps", () => {
    const bare = { ...state, nodes: [], org: { ...state.org, workflowTemplates: [{ id: "standard-event", updatedOn: state.today, versions: [{ version: 1, savedOn: state.today, name: "General event", kind: "standard" as const, steps: [] }] }] } }
    expect(sampleTask(bare, maya, role("maya"))).toBeNull()
  })
})
