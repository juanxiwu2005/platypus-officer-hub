// @vitest-environment node
import { describe, expect, it } from "vitest"
import { seedDemo } from "../../data/seed"
import { reducer, type Action } from "../../data/store"
import type { DemoState } from "../../data/types"
import type { ActionsResponse, ClubSnapshot } from "../contract"
import { ClubApiError, type ClubApi } from "./api"
import { ClubSync, type SyncStatus } from "./sync"

// Server migration step 1: the browser's sync with the server (src/server/client/sync.ts), against a scripted API.
const CLUB = "aaaaaaaa-0000-4000-8000-000000000001"
const base = () => seedDemo(undefined, "v2")
const snap = (state: DemoState, version: number): ClubSnapshot => ({ clubId: CLUB, version, personId: state.viewerId, state })

type Pending = { actions: Action[]; resolve: (r: ActionsResponse) => void; reject: (e: unknown) => void }

function scriptedApi() {
  const calls: Pending[] = []
  const api: ClubApi = {
    me: async () => { throw new Error("unused") },
    load: async () => ({ ok: true, unchanged: true, version: 0 }),
    actions: (_club, actions) => new Promise((resolve, reject) => calls.push({ actions, resolve, reject })),
    create: async action => ({ ok: true, snapshot: snap(reducer(base(), action), 1) }),
    seats: async () => { throw new Error("unused") },
    join: async () => { throw new Error("unused") },
  }
  return { api, calls }
}
const tick = () => new Promise(r => setTimeout(r, 0))

describe("ClubSync", () => {
  it("sends one request at a time, in order, and shows the server's copy plus what is still waiting", async () => {
    const { api, calls } = scriptedApi()
    const start = base()
    const sync = new ClubSync(api, snap(start, 1))
    const shown: DemoState[] = []
    sync.attach(s => shown.push(s))
    sync.send([{ type: "setAi", enabled: false }])
    sync.send([{ type: "setAi", enabled: true }])
    expect(calls).toHaveLength(1)
    expect(calls[0].actions).toEqual([{ type: "setAi", enabled: false }])
    // The server answers the first: its copy, with the second (still waiting) applied on top.
    const serverCopy = { ...start, aiEnabled: false, today: "2026-11-01" }
    calls[0].resolve({ ok: true, snapshot: snap(serverCopy, 2), refused: [] })
    await tick()
    expect(shown.at(-1)).toMatchObject({ aiEnabled: true, today: "2026-11-01" })
    expect(calls).toHaveLength(2)
    calls[1].resolve({ ok: true, snapshot: snap({ ...serverCopy, aiEnabled: true }, 3), refused: [] })
    await tick()
    expect(sync.version).toBe(3)
    expect(sync.status).toEqual({ kind: "saved" })
  })

  it("rolls back a change the server refused and says so", async () => {
    const { api, calls } = scriptedApi()
    const start = base()
    const sync = new ClubSync(api, snap(start, 1))
    const shown: DemoState[] = []
    const statuses: SyncStatus[] = []
    sync.attach(s => shown.push(s))
    sync.onStatus(s => statuses.push(s))
    sync.send([{ type: "setAi", enabled: false }])
    calls[0].resolve({ ok: true, snapshot: snap(start, 1), refused: [0] })
    await tick()
    expect(shown.at(-1)!.aiEnabled).toBe(start.aiEnabled)
    expect(statuses.at(-1)).toEqual({ kind: "refused", count: 1 })
  })

  it("keeps changes and retries when the connection drops; stops asking on sign-out", async () => {
    const { api, calls } = scriptedApi()
    const waits: (() => void)[] = []
    const sync = new ClubSync(api, snap(base(), 1), (_ms, run) => { waits.push(run); return 0 as unknown as ReturnType<typeof setTimeout> })
    sync.send([{ type: "setAi", enabled: false }])
    calls[0].reject(new ClubApiError(0, "network", "offline"))
    await tick()
    expect(sync.status).toEqual({ kind: "retrying" })
    sync.send([{ type: "setAi", enabled: true }])
    expect(calls).toHaveLength(1)
    waits[0]()
    expect(calls[1].actions).toEqual([{ type: "setAi", enabled: false }, { type: "setAi", enabled: true }])
    calls[1].reject(new ClubApiError(401, "signin", "again"))
    await tick()
    expect(sync.status).toEqual({ kind: "signin" })
  })

  it("before the club exists, sends only completeSetup, without the sample scenario, and then follows the new club", async () => {
    const { api, calls } = scriptedApi()
    const sync = new ClubSync(api, null)
    const created: ClubSnapshot[] = []
    sync.onCreated(s => created.push(s))
    sync.send([{ type: "setAi", enabled: false }])
    expect(calls).toHaveLength(0)
    let sent: Action | null = null
    api.create = async action => { sent = action; return { ok: true, snapshot: snap(base(), 1) } }
    const setup = { type: "completeSetup", draft: {} as never, event: null, date: "", inviteCode: "x" } as Extract<Action, { type: "completeSetup" }>
    sync.send([setup])
    await tick()
    expect(sent).toMatchObject({ type: "completeSetup", sample: false })
    expect(created).toHaveLength(1)
    expect(sync.clubId).toBe(CLUB)
    sync.send([{ type: "setAi", enabled: false }])
    expect(calls).toHaveLength(1)
  })

  it("takes other officers' newer copies only while nothing of its own is on the way", async () => {
    const { api, calls } = scriptedApi()
    const start = base()
    const sync = new ClubSync(api, snap(start, 1))
    const shown: DemoState[] = []
    sync.attach(s => shown.push(s))
    api.load = async () => ({ ok: true, snapshot: snap({ ...start, aiEnabled: false }, 5) })
    await sync.refresh()
    expect(sync.version).toBe(5)
    expect(shown.at(-1)!.aiEnabled).toBe(false)
    sync.send([{ type: "setAi", enabled: true }])
    api.load = async () => ({ ok: true, snapshot: snap(start, 9) })
    await sync.refresh()
    expect(sync.version).toBe(5)
    calls[0].resolve({ ok: true, snapshot: snap({ ...start, aiEnabled: true }, 6), refused: [] })
    await tick()
    expect(sync.version).toBe(6)
  })
})
