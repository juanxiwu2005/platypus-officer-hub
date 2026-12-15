// @vitest-environment node
import { describe, expect, it, vi } from "vitest"
import { seedDemo } from "../../data/seed"
import { reducer, type Action } from "../../data/store"
import type { DemoState } from "../../data/types"
import { PersonalTaskExportChanged, type PersonalTaskExportPage } from "../../taskDetails/personalExportContracts"
import type { ActionsRequest, ActionsResponse, ClubSnapshot, LoadResponse, TestToolResponse } from "../contract"
import { ClubApiError, type ClubApi } from "./api"
import { ClubSync, TEST_TOOL_WAIT, type SyncStatus } from "./sync"

// Server migration step 1: the browser's sync with the server (src/server/client/sync.ts), against a scripted API.
const CLUB = "aaaaaaaa-0000-4000-8000-000000000001"
const base = () => seedDemo(undefined, "v2")
const snap = (state: DemoState, version: number): ClubSnapshot => ({ clubId: CLUB, version, personId: state.viewerId, state })

type Pending = { actions: Action[]; actAs?: string; options: Pick<ActionsRequest, "expectedPersonId" | "atomic" | "mutationId">; resolve: (r: ActionsResponse) => void; reject: (e: unknown) => void }
type PendingTest = { kind: string; date?: string; actAs?: string; resolve: (r: TestToolResponse) => void; reject: (e: unknown) => void }

function scriptedApi() {
  const calls: Pending[] = []
  const tests: PendingTest[] = []
  const loads: string[] = []
  const api: ClubApi = {
    bootstrap: async () => ({ ok: true, email: null, snapshot: null }),
    me: async () => { throw new Error("unused") },
    load: async club => { loads.push(club); return { ok: true, unchanged: true, version: 0 } },
    actions: (_club, actions, actAs, options) => new Promise((resolve, reject) => calls.push({ actions, actAs, options, resolve, reject })),
    create: async action => ({ ok: true, snapshot: snap(reducer(base(), action), 1) }),
    seats: async () => { throw new Error("unused") },
    join: async () => { throw new Error("unused") },
    test: (kind, _club, date, actAs) => new Promise((resolve, reject) => tests.push({ kind, date, actAs, resolve, reject })),
  }
  return { api, calls, tests, loads }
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
    expect(calls[0].options.expectedPersonId).toBe(start.viewerId)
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

  it("coalesces simultaneous polling and focus refreshes for the same confirmed view", async () => {
    const { api } = scriptedApi()
    const initial = snap(base(), 1)
    api.load = vi.fn<ClubApi["load"]>(async () => ({ ok: true, snapshot: { ...initial, version: 2 } }))
    const sync = new ClubSync(api, initial)
    await Promise.all([sync.refresh(), sync.refresh(), sync.refresh()])
    expect(api.load).toHaveBeenCalledExactlyOnceWith(CLUB, 1, undefined, initial.personId)
    expect(sync.version).toBe(2)
  })

  it("ignores a late successful write after a read confirms membership was revoked", async () => {
    const { api, calls } = scriptedApi()
    const initial = snap(base(), 1)
    let revoke: () => void = () => {}
    api.load = () => new Promise((_, reject) => { revoke = () => reject(new ClubApiError(403, "not_member", "Removed")) })
    const sync = new ClubSync(api, initial)
    expect(sync.ownPersonId).toBe(initial.personId)
    const reading = sync.refresh()
    sync.send([{ type: "setAi", enabled: false }])
    revoke()
    await reading
    expect(sync.status).toEqual({ kind: "removed" })
    expect(sync.ownPersonId).toBeNull()
    calls[0].resolve({ ok: true, snapshot: { ...initial, version: 2 }, refused: [] })
    await tick()
    expect(sync.version).toBe(1)
    expect(sync.status).toEqual({ kind: "removed" })
  })

  it("fails queued confirmations without retry when the write comes back under another seat", async () => {
    const { api, calls } = scriptedApi()
    const start = base()
    const initial = snap(start, 1)
    const wait = vi.fn()
    const sync = new ClubSync(api, initial, wait)
    const result = sync.confirm({ type: "setAi", enabled: false })
    const queued = sync.confirm({ type: "setAi", enabled: true })
    calls[0].resolve({ ok: true, snapshot: { ...initial, personId: "replacement" }, refused: [] })
    await expect(result).resolves.toBe(false)
    await expect(queued).resolves.toBe(false)
    expect(sync.status).toEqual({ kind: "removed" })
    expect(wait).not.toHaveBeenCalled()
  })

  it("does not release an attachment that arrives after the active read permission changes", async () => {
    const { api } = scriptedApi()
    const initial = snap({ ...base(), memberReadScope: "before" }, 1)
    let finish: (blob: Blob) => void = () => {}
    api.downloadTaskFile = () => new Promise(resolve => { finish = resolve })
    api.load = async () => ({ ok: true, snapshot: { ...initial, taskFiles: true, state: { ...initial.state, memberReadScope: "after" } } })
    const sync = new ClubSync(api, { ...initial, taskFiles: true })
    const download = sync.downloadTaskFile("task", "attachment")
    const verdict = expect(download).rejects.toThrow("Shared task file access changed.")
    await sync.refresh()
    finish(new Blob(["fictional attachment"]))
    await verdict
  })

  it("discards an own export page if workspace authority changes while the response is outstanding", async () => {
    const { api } = scriptedApi()
    const initial = snap({ ...base(), memberReadScope: "own-authority" }, 17)
    let finish: (page: PersonalTaskExportPage) => void = () => {}
    api.personalTaskExportPage = vi.fn(() => new Promise<PersonalTaskExportPage>(resolve => { finish = resolve }))
    api.load = async () => ({ ok: true, snapshot: { ...initial, version: 18, state: { ...initial.state, memberReadScope: "new-authority" } } })
    const sync = new ClubSync(api, initial)
    const exportClient = sync.openPersonalTaskExport()
    const verdict = expect(exportClient.page("1.8")).rejects.toBeInstanceOf(PersonalTaskExportChanged)
    expect(api.personalTaskExportPage).toHaveBeenCalledExactlyOnceWith(CLUB, { scope: "own-authority", revision: 17 }, "1.8")
    await sync.refresh()
    finish({ ok: true, entries: [], next: null })
    await verdict
    await expect(exportClient.verify()).rejects.toBeInstanceOf(PersonalTaskExportChanged)
  })

  it("honors one short rate window before verifying an in-progress personal export", async () => {
    vi.useFakeTimers()
    try {
      const { api } = scriptedApi()
      const initial = snap({ ...base(), memberReadScope: "own-authority" }, 17)
      api.verifyPersonalTaskExport = vi.fn<NonNullable<ClubApi["verifyPersonalTaskExport"]>>()
        .mockRejectedValueOnce(new ClubApiError(429, "unavailable", "Wait briefly", 1000))
        .mockResolvedValueOnce({ ok: true })
      const pending = new ClubSync(api, initial).openPersonalTaskExport().verify()
      await vi.advanceTimersByTimeAsync(999)
      expect(api.verifyPersonalTaskExport).toHaveBeenCalledTimes(1)
      await vi.advanceTimersByTimeAsync(102)
      await pending
      expect(api.verifyPersonalTaskExport).toHaveBeenCalledTimes(2)
    } finally { vi.useRealTimers() }
  })

  it("schedules automatic reminders from confirmed server time across device clock drift and mode saves", async () => {
    const { api, calls } = scriptedApi()
    const start = base()
    const online: DemoState = { ...start, org: { ...start.org, settings: { ...start.org.settings, reminderMode: "auto_email" } } }
    const oldClock = vi.spyOn(Date, "now").mockReturnValue(999_999_999)
    const elapsed = vi.spyOn(performance, "now").mockReturnValue(5_000)
    try {
      const sync = new ClubSync(api, { ...snap(online, 1), serverNow: 20_000 })
      expect(sync.automaticReminderNow()).toBe(20_000)
      elapsed.mockReturnValue(34_999)
      expect(sync.automaticReminderNow()).toBe(49_999)
      sync.send([{ type: "saveClubRules", rules: { reminderMode: "review_then_auto" } }])
      expect(sync.automaticReminderNow()).toBeNull()
      calls[0].resolve({ ok: true, snapshot: { ...snap(start, 2), serverNow: 50_000 }, refused: [] })
      await tick()
      expect(sync.automaticReminderNow()).toBeNull()
      sync.send([{ type: "saveClubRules", rules: { reminderMode: "auto_email" } }])
      expect(sync.automaticReminderNow()).toBeNull()
      calls[1].resolve({ ok: true, snapshot: { ...snap(online, 3), serverNow: 51_000 }, refused: [] })
      await tick()
      elapsed.mockReturnValue(64_999)
      expect(sync.automaticReminderNow()).toBe(81_000)
    } finally {
      elapsed.mockRestore()
      oldClock.mockRestore()
    }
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

  it("releases a permanently refused request and sends the next queued edit", async () => {
    const { api, calls } = scriptedApi()
    const start = base()
    const sync = new ClubSync(api, snap(start, 1))
    const refused = sync.confirm({ type: "setAi", enabled: !start.aiEnabled })
    const next = sync.confirm({ type: "setAi", enabled: !start.aiEnabled })
    expect(calls).toHaveLength(1)
    calls[0].reject(new ClubApiError(413, "invalid", "Request is too large."))
    await expect(refused).resolves.toBe(false)
    expect(calls).toHaveLength(2)
    calls[1].resolve({ ok: true, snapshot: snap({ ...start, aiEnabled: !start.aiEnabled }, 2), refused: [] })
    await expect(next).resolves.toBe(true)
    expect(sync.status.kind).toBe("saved")
  })

  it("returns the verdict for a confirmed action and only then shows the accepted server change", async () => {
    const { api, calls } = scriptedApi()
    const start = base()
    const sync = new ClubSync(api, snap(start, 1))
    const shown: DemoState[] = []
    sync.attach(s => shown.push(s))
    const action = { type: "setAi", enabled: !start.aiEnabled } as const
    const refused = sync.confirm(action)
    const accepted = sync.confirm(action)
    expect(shown).toHaveLength(0)
    calls[0].resolve({ ok: true, snapshot: snap(start, 1), refused: [0] })
    expect(await refused).toBe(false)
    expect(shown.at(-1)?.aiEnabled).toBe(start.aiEnabled)
    const saved = reducer(start, action)
    calls[1].resolve({ ok: true, snapshot: snap(saved, 2), refused: [] })
    expect(await accepted).toBe(true)
    expect(shown.at(-1)).toBe(saved)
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
    expect(calls[1].actions).toEqual([{ type: "setAi", enabled: false }])
    expect(calls[1].options).toEqual(calls[0].options)
    calls[1].reject(new ClubApiError(401, "signin", "again"))
    await tick()
    expect(sync.status).toEqual({ kind: "signin" })
  })

  it("a snapshot for a different account stops the workspace", async () => {
    // A read: another tab signed in to a different account, and this tab's next poll comes back for it.
    const { api, calls } = scriptedApi()
    const own: ClubSnapshot = { ...snap(base(), 1), accountId: "account-own" }
    api.load = vi.fn<ClubApi["load"]>(async () => ({ ok: true, snapshot: { ...own, version: 2, accountId: "account-other", state: { ...own.state, aiEnabled: false } } }))
    const sync = new ClubSync(api, own)
    const shown: DemoState[] = []
    sync.attach(s => shown.push(s))
    await sync.refresh()
    expect(sync.status).toEqual({ kind: "signin" })
    expect(sync.version).toBe(1)
    expect(sync.ownPersonId).toBeNull()
    expect(shown.every(s => s.aiEnabled === own.state.aiEnabled)).toBe(true)
    sync.send([{ type: "setAi", enabled: false }])
    expect(calls).toHaveLength(0)

    // A write: the answer to this tab's change names another account.
    const second = scriptedApi()
    const writer = new ClubSync(second.api, own)
    writer.send([{ type: "setAi", enabled: false }])
    second.calls[0].resolve({ ok: true, snapshot: { ...own, version: 2, accountId: "account-other" }, refused: [] })
    await tick()
    expect(writer.status).toEqual({ kind: "signin" })
    expect(writer.version).toBe(1)
    writer.send([{ type: "setAi", enabled: true }])
    expect(second.calls).toHaveLength(1)

    // An older deployment without accountId is not treated as a change.
    const third = scriptedApi()
    third.api.load = vi.fn<ClubApi["load"]>(async () => ({ ok: true, snapshot: { ...snap(base(), 2) } }))
    const legacy = new ClubSync(third.api, own)
    await legacy.refresh()
    expect(legacy.version).toBe(2)
    expect(legacy.status).toEqual({ kind: "saved" })
  })

  it("reports automatic reminder email only while the server says it handles this club", async () => {
    const { api } = scriptedApi()
    const off = new ClubSync(api, snap(base(), 1))
    expect(off.automaticReminderEmail).toBe(false)
    const on = new ClubSync(api, { ...snap(base(), 1), reminderEmail: true })
    expect(on.automaticReminderEmail).toBe(true)
    on.stop()
    expect(on.automaticReminderEmail).toBe(false)
    const none = new ClubSync(api, null)
    expect(none.automaticReminderEmail).toBe(false)
  })

  it("keeps changes and retries, without signing out, when the preview site's own sign-in lapses", async () => {
    const { api, calls } = scriptedApi()
    const waits: (() => void)[] = []
    const sync = new ClubSync(api, snap(base(), 1), (_ms, run) => { waits.push(run); return 0 as unknown as ReturnType<typeof setTimeout> })
    sync.send([{ type: "setAi", enabled: false }])
    calls[0].reject(new ClubApiError(401, "locked", "reload"))
    await tick()
    expect(sync.status).toEqual({ kind: "locked" })
    waits[0]()
    expect(calls[1].actions).toEqual([{ type: "setAi", enabled: false }])
  })

  it("clears the locked line once a read gets through, even when the club did not change", async () => {
    const { api } = scriptedApi()
    let locked = true
    const load = api.load
    api.load = async (...args) => { if (locked) throw new ClubApiError(401, "locked", "reload"); return load(...args) }
    const sync = new ClubSync(api, snap(base(), 1))
    await sync.refresh()
    expect(sync.status).toEqual({ kind: "locked" })
    locked = false
    await sync.refresh()
    expect(sync.status).toEqual({ kind: "saved" })
  })

  it("keeps a reviewed group intact and waits for the whole verdict", async () => {
    const { api, calls } = scriptedApi()
    const start = base()
    const sync = new ClubSync(api, snap(start, 1))
    sync.send([{ type: "setAi", enabled: false }])
    const group: Action[] = [
      { type: "saveClubProfile", profile: { name: "Fictional Club Review" } },
      { type: "saveClubProfile", profile: { mission: "A confirmed mission." } },
    ]
    const completed = vi.fn()
    const plan = sync.confirmPlan(group).then(completed)
    sync.send([{ type: "setAi", enabled: true }])
    expect(calls).toHaveLength(1)
    calls[0].resolve({ ok: true, snapshot: snap(start, 2), refused: [] })
    await tick()
    expect(calls[1]).toMatchObject({ actions: group, options: { atomic: true, mutationId: expect.any(String) } })
    expect(completed).not.toHaveBeenCalled()
    calls[1].resolve({ ok: true, snapshot: snap(start, 2), refused: [0, 1] })
    await plan
    expect(completed).toHaveBeenCalledWith(false)
    expect(calls[2].actions).toEqual([{ type: "setAi", enabled: true }])
    expect(calls[2].options?.mutationId).not.toEqual(calls[1].options?.mutationId)
    sync.stop()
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

  it("stops, without retrying, when the server refuses to create a club because the account already has one", async () => {
    const { api, calls } = scriptedApi()
    const waits: (() => void)[] = []
    const sync = new ClubSync(api, null, (_ms, run) => { waits.push(run); return 0 as unknown as ReturnType<typeof setTimeout> })
    let creates = 0
    api.create = async () => { creates++; throw new ClubApiError(409, "already_in_other_club", "This account already belongs to a club.") }
    const created: ClubSnapshot[] = []
    sync.onCreated(s => created.push(s))
    const setup = { type: "completeSetup", draft: {} as never, event: null, date: "", inviteCode: "x" } as Extract<Action, { type: "completeSetup" }>
    sync.send([setup])
    await tick()
    expect(sync.status).toEqual({ kind: "otherClub" })
    expect(waits).toHaveLength(0)
    expect(sync.busy).toBe(false)
    expect(created).toHaveLength(0)
    expect(sync.clubId).toBeNull()
    // Nothing more is sent.
    sync.send([setup])
    await tick()
    expect(creates).toBe(1)
    expect(calls).toHaveLength(0)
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

  describe("test-mode member switching", () => {
    // The seed's president is the viewer; another officer to test as.
    const start = base()
    const own = start.viewerId
    const member = start.people.find(p => p.id !== own && start.roles.some(r => r.holderId === p.id))!.id
    const allowed = (state: DemoState, version: number, actingAs?: string): ClubSnapshot => ({ ...snap(state, version), personId: own, testViewAs: true, ...(actingAs ? { actingAs, state: { ...state, viewerId: actingAs } } : {}) })

    it("does nothing unless the server allows it", async () => {
      const { api } = scriptedApi()
      const sync = new ClubSync(api, snap(start, 1))
      const shown: DemoState[] = []
      sync.attach(s => shown.push(s))
      expect(sync.testViewAs).toBe(false)
      expect(await sync.actAs(member)).toMatchObject({ ok: false })
      expect(sync.actingAs).toBeNull()
      expect(shown).toHaveLength(0)
    })

    it("waits for the member's server projection before showing it and sending actions as them", async () => {
      const { api, calls } = scriptedApi()
      let answer: (r: LoadResponse) => void = () => {}
      api.load = vi.fn<ClubApi["load"]>(() => new Promise(resolve => { answer = resolve }))
      const sync = new ClubSync(api, allowed(start, 1))
      const shown: DemoState[] = []
      sync.attach(s => shown.push(s))

      const switching = sync.actAs(member)
      expect(sync.actingAs).toBeNull()
      expect(shown).toHaveLength(0)
      expect(api.load).toHaveBeenCalledExactlyOnceWith(CLUB, undefined, member)

      const projected = allowed({ ...start, aiEnabled: false }, 1, member)
      answer({ ok: true, snapshot: projected })
      expect(await switching).toEqual({ ok: true })
      expect(sync.actingAs).toBe(member)
      expect(shown.at(-1)).toBe(projected.state)
      expect(calls).toHaveLength(0)

      sync.send([{ type: "setAi", enabled: false }])
      expect(calls[0]).toMatchObject({ actions: [{ type: "setAi", enabled: false }], actAs: member })
      calls[0].resolve({ ok: true, snapshot: allowed({ ...start, aiEnabled: false }, 2, member), refused: [] })
      await tick()

      const back = sync.actAs(null)
      expect(sync.actingAs).toBe(member)
      answer({ ok: true, snapshot: allowed(start, 2) })
      expect(await back).toEqual({ ok: true })
      expect(sync.actingAs).toBeNull()
      expect(shown.at(-1)!.viewerId).toBe(own)
      sync.send([{ type: "setAi", enabled: true }])
      expect(calls[1].actAs).toBeUndefined()
      expect(calls.flatMap(c => c.actions).some(a => a.type === "setViewer")).toBe(false)
    })

    it("leaves the current view intact when the switch fails or its projection does not match the target", async () => {
      const { api } = scriptedApi()
      api.load = async () => { throw new ClubApiError(503, "unavailable", "Try again") }
      const sync = new ClubSync(api, allowed(start, 1))
      const shown: DemoState[] = []
      sync.attach(s => shown.push(s))

      expect(await sync.actAs(member)).toMatchObject({ ok: false })
      api.load = async () => ({ ok: true, snapshot: { ...allowed(start, 1, member), state: start } })
      expect(await sync.actAs(member)).toMatchObject({ ok: false })
      expect(sync.actingAs).toBeNull()
      expect(shown).toEqual([])
    })

    it("keeps writes under the live actor and declines switching until those writes are acknowledged", async () => {
      const { api, calls } = scriptedApi()
      let answer: (r: LoadResponse) => void = () => {}
      api.load = vi.fn<ClubApi["load"]>(() => new Promise(resolve => { answer = resolve }))
      const sync = new ClubSync(api, allowed(start, 1))
      const switching = sync.actAs(member)

      sync.send([{ type: "setAi", enabled: false }])
      expect(calls[0]).toMatchObject({ actions: [{ type: "setAi", enabled: false }], actAs: undefined })
      answer({ ok: true, snapshot: allowed(start, 1, member) })
      expect(await switching).toMatchObject({ ok: false, message: TEST_TOOL_WAIT })
      expect(await sync.actAs(member)).toMatchObject({ ok: false, message: TEST_TOOL_WAIT })
      expect(api.load).toHaveBeenCalledTimes(1)
      expect(sync.actingAs).toBeNull()

      calls[0].resolve({ ok: true, snapshot: allowed({ ...start, aiEnabled: false }, 2), refused: [] })
      await tick()
      const retry = sync.actAs(member)
      answer({ ok: true, snapshot: allowed(start, 1, member) })
      expect(await retry).toMatchObject({ ok: false })
      const fresh = sync.actAs(member)
      answer({ ok: true, snapshot: allowed(start, 2, member) })
      expect(await fresh).toEqual({ ok: true })
      expect(sync.actingAs).toBe(member)
    })

    it("goes back to the own seat when the server stops allowing it", async () => {
      const { api, calls } = scriptedApi()
      let flag = true
      api.load = async (_club, _since, actAs) => ({ ok: true, snapshot: flag ? allowed(start, 1, actAs) : snap(start, 1) })
      const sync = new ClubSync(api, allowed(start, 1))
      const shown: DemoState[] = []
      sync.attach(s => shown.push(s))
      expect(await sync.actAs(member)).toEqual({ ok: true })
      flag = false
      sync.send([{ type: "setAi", enabled: false }])
      calls[0].reject(new ClubApiError(400, "invalid", "not allowed"))
      await tick()
      await tick()
      expect(sync.actingAs).toBeNull()
      expect(sync.testViewAs).toBe(false)
      expect(shown.at(-1)!.viewerId).toBe(own)
    })
  })

  describe("test tools (DECISIONS.md §10)", () => {
    const allowed = (state: DemoState, version: number): ClubSnapshot => ({ ...snap(state, version), testTools: true, testViewAs: true })

    it("says whether the server allows them", () => {
      const { api } = scriptedApi()
      expect(new ClubSync(api, snap(base(), 1)).testTools).toBe(false)
      expect(new ClubSync(api, allowed(base(), 1)).testTools).toBe(true)
    })

    it("runs a tool on the server and shows the club it answers with, keeping the member being tested as", async () => {
      const { api, tests } = scriptedApi()
      const start = base()
      const member = start.people.find(p => p.id !== start.viewerId && start.roles.some(r => r.holderId === p.id))!.id
      const sync = new ClubSync(api, allowed(start, 4))
      const shown: DemoState[] = []
      sync.attach(s => shown.push(s))
      api.load = async () => ({ ok: true, snapshot: { ...allowed({ ...start, viewerId: member }, 4), personId: start.viewerId, actingAs: member } })
      expect(await sync.actAs(member)).toEqual({ ok: true })
      const running = sync.testTool({ kind: "clock", date: "2026-12-10" })
      expect(tests).toEqual([expect.objectContaining({ kind: "clock", date: "2026-12-10", actAs: member })])
      tests[0].resolve({ ok: true, snapshot: { ...allowed({ ...start, viewerId: member, today: "2026-12-10" }, 5), personId: start.viewerId, actingAs: member } })
      expect(await running).toEqual({ ok: true })
      expect(sync.version).toBe(5)
      expect(shown.at(-1)).toMatchObject({ today: "2026-12-10", viewerId: member })
    })

    it("waits for this browser's own changes to be saved first", async () => {
      const { api, calls, tests } = scriptedApi()
      const sync = new ClubSync(api, allowed(base(), 1))
      sync.send([{ type: "setAi", enabled: false }])
      expect(calls).toHaveLength(1)
      const r = await sync.testTool({ kind: "reset" })
      expect(r.ok).toBe(false)
      expect(tests).toEqual([])
    })

    it("passes the server's refusal on and loads the club again", async () => {
      const { api, tests, loads } = scriptedApi()
      const sync = new ClubSync(api, allowed(base(), 1))
      const running = sync.testTool({ kind: "fresh" })
      tests[0].reject(new ClubApiError(403, "not_allowed", "Test tools are not switched on for this club."))
      expect(await running).toEqual({ ok: false, message: "Test tools are not switched on for this club." })
      await tick()
      expect(loads).toEqual([CLUB])
      expect(sync.status).toEqual({ kind: "saved" })
    })
  })
})
