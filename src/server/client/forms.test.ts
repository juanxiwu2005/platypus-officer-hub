// @vitest-environment node
import { describe, expect, it } from "vitest"
import { isRecoveryLink } from "./auth"
import { clearPendingJoin, inviteInAddress, joinHash, MIN_PASSWORD, parseInvite, passwordProblems, PENDING_JOIN_KEY, PENDING_JOIN_MS, readPendingJoin, savePendingJoin, validEmail } from "./forms"
import { serverCopy as c } from "./copy"

// Server mode's account screens (src/server/client/forms.ts): email and password checks, invite links, the seat kept across sign-up.
const CODE = "12345678-1234-4234-8234-123456789abc"

function memoryStore() {
  const data = new Map<string, string>()
  return { getItem: (k: string) => data.get(k) ?? null, setItem: (k: string, v: string) => { data.set(k, v) }, removeItem: (k: string) => { data.delete(k) }, data }
}

describe("account form checks", () => {
  it("accepts a plain email address and refuses others", () => {
    expect(validEmail(" casey@example.test ")).toBe(true)
    for (const bad of ["", "casey", "casey@", "casey@example", "ca sey@example.test"]) expect(validEmail(bad)).toBe(false)
  })

  it("needs at least 8 characters and a matching confirmation", () => {
    expect(MIN_PASSWORD).toBe(8)
    expect(passwordProblems("1234567")).toEqual({ password: c.problems.short })
    expect(passwordProblems("12345678")).toEqual({})
    expect(passwordProblems("12345678", "12345678")).toEqual({})
    expect(passwordProblems("12345678", "1234567")).toEqual({ confirm: c.problems.mismatch })
    expect(passwordProblems("short", "other")).toEqual({ password: c.problems.short, confirm: c.problems.mismatch })
  })
})

describe("invite links", () => {
  it("reads the invite in the address", () => {
    expect(inviteInAddress(`#/join?invite=${CODE}&person=p-1`)).toEqual({ invite: CODE, person: "p-1" })
    expect(inviteInAddress(`#/join?invite=${CODE}`)).toEqual({ invite: CODE, person: null })
    expect(inviteInAddress("#/tasks")).toBeNull()
  })

  it("parses a pasted invite link or a bare code", () => {
    expect(parseInvite(`  ${CODE} `)).toEqual({ invite: CODE, person: null })
    expect(parseInvite(`https://example.org/app/#/join?invite=${CODE}`)).toEqual({ invite: CODE, person: null })
    expect(parseInvite(`https://example.org/#/join?invite=${CODE}&person=p-c-vpf`)).toEqual({ invite: CODE, person: "p-c-vpf" })
    expect(parseInvite(`https://example.org/#/welcome/member/invitation?invite=${encodeURIComponent(CODE)}&person=p%2D2`)).toEqual({ invite: CODE, person: "p-2" })
    for (const bad of ["", "hello", "https://example.org/#/join", "https://example.org/#/join?invite=short", `${CODE}x`]) expect(parseInvite(bad)).toBeNull()
  })

  it("builds the join address back", () => {
    expect(joinHash({ invite: CODE, person: null })).toBe(`#/join?invite=${CODE}`)
    expect(joinHash({ invite: CODE, person: "p 1" })).toBe(`#/join?invite=${CODE}&person=p%201`)
    expect(inviteInAddress(joinHash({ invite: CODE, person: "p 1" }))).toEqual({ invite: CODE, person: "p 1" })
  })
})

describe("the seat chosen before sign-up", () => {
  it("is kept until the join completes", () => {
    const store = memoryStore()
    expect(readPendingJoin(store)).toBeNull()
    savePendingJoin({ invite: CODE, person: "p-c-doe" }, store)
    expect(readPendingJoin(store)).toEqual({ invite: CODE, person: "p-c-doe" })
    clearPendingJoin(store)
    expect(readPendingJoin(store)).toBeNull()
  })

  it("ignores a damaged or foreign value and broken storage", () => {
    const store = memoryStore()
    for (const raw of ["{", "null", JSON.stringify({ invite: "x", person: "p" }), JSON.stringify({ invite: CODE, person: "" })]) {
      store.data.set(PENDING_JOIN_KEY, raw)
      expect(readPendingJoin(store)).toBeNull()
    }
    const broken = { getItem: () => { throw new Error("blocked") }, setItem: () => { throw new Error("blocked") }, removeItem: () => { throw new Error("blocked") } }
    expect(readPendingJoin(broken)).toBeNull()
    expect(() => savePendingJoin({ invite: CODE, person: "p" }, broken)).not.toThrow()
    expect(() => clearPendingJoin(broken)).not.toThrow()
  })

  // Audit A03: a seat picked on a shared computer was claimed silently by the next account that signed in there, days later.
  it("a pending seat older than a day is ignored", () => {
    const store = memoryStore()
    const saved = Date.UTC(2026, 11, 1, 12)
    savePendingJoin({ invite: CODE, person: "p-c-doe" }, store, saved)
    expect(readPendingJoin(store, saved + PENDING_JOIN_MS - 1)).toEqual({ invite: CODE, person: "p-c-doe" })
    expect(readPendingJoin(store, saved + PENDING_JOIN_MS + 1)).toBeNull()
    expect(store.data.has(PENDING_JOIN_KEY)).toBe(false)

    // A record from before save times were stored is dropped as well.
    store.data.set(PENDING_JOIN_KEY, JSON.stringify({ invite: CODE, person: "p-c-doe" }))
    expect(readPendingJoin(store)).toBeNull()
    expect(store.data.has(PENDING_JOIN_KEY)).toBe(false)
  })
})

describe("emailed links", () => {
  it("recognizes a password reset link", () => {
    expect(isRecoveryLink("#access_token=a.b.c&expires_in=3600&refresh_token=r&token_type=bearer&type=recovery")).toBe(true)
    expect(isRecoveryLink("#access_token=a.b.c&type=signup")).toBe(false)
    expect(isRecoveryLink("#/join?type=recovery")).toBe(false)
  })
})
