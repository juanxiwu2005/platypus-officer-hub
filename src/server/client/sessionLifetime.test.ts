import { describe, expect, it } from "vitest"
import { sessionId, sessionLifetime, SESSION_IDLE_MS } from "./sessionLifetime"

describe("server session inactivity", () => {
  it("does not count background access-token checks as user activity", () => {
    let at = 10_000
    const values = new Map<string, string>()
    const store = () => ({ getItem: (key: string) => values.get(key) ?? null, setItem: (key: string, value: string) => { values.set(key, value) } })
    const session = sessionLifetime(store, () => at)
    expect(session.accepts("old", true)).toBe(true)
    at += SESSION_IDLE_MS - 10
    expect(session.accepts("old")).toBe(true)
    at += 10
    expect(session.accepts("old")).toBe(false)
    session.touch()
    expect(session.accepts("old", true)).toBe(false)
    expect(session.accepts("new", true)).toBe(true)
  })

  it("counts activity in one tab without letting an old tab extend a new session", () => {
    let at = 10_000
    const values = new Map<string, string>()
    const store = () => ({ getItem: (key: string) => values.get(key) ?? null, setItem: (key: string, value: string) => { values.set(key, value) } })
    const first = sessionLifetime(store, () => at)
    const second = sessionLifetime(store, () => at)
    first.accepts("old", true)
    at += SESSION_IDLE_MS - 1
    first.touch()
    at += 1
    expect(first.accepts("old")).toBe(true)
    second.accepts("new", true)
    const snapshot = [...values]
    first.touch()
    expect([...values]).toEqual(snapshot)
  })

  it("reads the per-session claim and tolerates invalid tokens", () => {
    const payload = btoa(JSON.stringify({ session_id: "fictional-session" }))
    expect(sessionId(`header.${payload}.signature`)).toBe("fictional-session")
    expect(sessionId("bad-token")).toBeNull()
  })
})
