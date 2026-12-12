import { afterAll, beforeAll, describe, expect, it, vi } from "vitest"
import { webcrypto } from "node:crypto"
import { seedDemo } from "../data/seed"
import { reducer, type Action } from "../data/store"
import type { DemoState } from "../data/types"
import { applySchedule } from "../engine/schedule"
import { isOfficer } from "../data/permissions"
import { makeTaskAccessGrant, taskAccessToken } from "../reminders/taskAccess"
import { applyForPerson } from "./core"

beforeAll(() => vi.stubGlobal("crypto", webcrypto))
afterAll(() => vi.unstubAllGlobals())

// A reminder email's task link on the server (Juanxi, 2026-12-12): it saves for the signed-in person it was sent to, and for nobody else.
const id = "t-room"
async function club() {
  const s = seedDemo(undefined, "v2")
  const node = s.nodes.find(n => n.id === id)!
  const fixed = applySchedule({ ...s, nodes: [{ ...node, anchor: { kind: "fixed", official: null, club: "2026-11-05" }, clubDeadlineOverride: null, ownerVersion: 0, dependsOn: [], status: "accepted", waitingOn: null, waitingOnPersonId: null }], events: [], funding: [], nudges: [], protocolLog: [], silenceCases: [], notifications: [] })
  const state: DemoState = { ...fixed, today: fixed.nodes[0].latestStart! }
  const grant = await makeTaskAccessGrant(state, id)
  return { state: reducer(state, { type: "issueTaskAccessGrant", grant }), grant, token: taskAccessToken(grant) }
}
const other = (s: DemoState, me: string) => s.people.find(p => p.id !== me && isOfficer(p) && s.nodes.every(n => n.ownerId !== p.id))!.id

describe("task links on the server", () => {
  it("lets the recipient update the task through the link", async () => {
    const { state, grant, token } = await club()
    const r = applyForPerson(state, grant.recipientId, [{ type: "taskAccessAction", token, update: { kind: "working" } }])
    expect(r.refused).toEqual([])
    expect(r.state.nodes[0].status).toBe("in_progress")
  })

  it("refuses the link for any other signed-in account", async () => {
    const { state, grant, token } = await club()
    const r = applyForPerson(state, other(state, grant.recipientId), [{ type: "taskAccessAction", token, update: { kind: "working" } }])
    expect(r.refused).toEqual([0])
    expect(r.state.nodes[0].status).toBe("accepted")
  })

  it("accepts link-authorized task work only from the recipient and keeps the older link kind refused", async () => {
    const { state, grant, token } = await club()
    const save = (authorization: { kind: "access" | "legacy"; token: string }): Action => ({ type: "saveTaskWork", nodeId: id, authorization,
      input: { details: "Fictional room booking", attachments: [], submit: false, expectedOwnerId: grant.ownerId, expectedOwnerVersion: 0, expectedRevision: 0 } })
    expect(applyForPerson(state, other(state, grant.recipientId), [save({ kind: "access", token })]).refused).toEqual([0])
    expect(applyForPerson(state, grant.recipientId, [save({ kind: "legacy", token })]).refused).toEqual([0])
    const r = applyForPerson(state, grant.recipientId, [save({ kind: "access", token })])
    expect(r.refused).toEqual([])
    expect(r.state.nodes[0].taskWork?.drafts.at(-1)).toMatchObject({ details: "Fictional room booking" })
  })
})
