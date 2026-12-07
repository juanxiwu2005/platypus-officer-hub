import { reducer, TEST_TOOL_MESSAGES, type Action, type RemoteStore, type TestToolRequest, type TestToolResult } from "../../data/store"
import type { DemoState } from "../../data/types"
import { reminderActionEligible } from "../../reminders/activation"
import type { ClubSnapshot } from "../contract"
import { MAX_ACTIONS_PER_REQUEST } from "../contract"
import { ClubApiError, type ClubApi } from "./api"

/**
 * Keeps one browser's club in step with the server (server migration step 1, docs/server-migration/PLAN.md).
 *
 * The store applies an action at once, as it always has, and hands it here. Actions go to the server in order, one request at a
 * time. Each answer is the server's whole club: it becomes the confirmed copy, and the actions still waiting are applied on top of
 * it again, so the screen shows the server's truth plus this person's unsent changes. Other officers' changes arrive the same way,
 * on focus and every POLL_MS. Before a club exists (the founder's setup), only completeSetup is sent: it creates the club.
 *
 * Test-mode member switching (docs/server-migration/PLAN.md): when the server says it is allowed (`testViewAs` on the snapshot),
 * `actAs` changes whose view this browser shows, locally, without sending setViewer. Each action remembers who it was made as,
 * and is sent with that person as `actAs`, so the server runs it under that member's own permission rules.
 *
 * The test tools (DECISIONS.md §10): when the server says they are allowed (`testTools`), `testTool` runs reset, start fresh or
 * move clock on the server, once this browser's own changes have been saved, and shows the club the server answers with.
 */
export type SyncStatus =
  | { kind: "saved" }
  | { kind: "saving" }
  | { kind: "retrying" }
  | { kind: "refused"; count: number }
  | { kind: "signin" }
  | { kind: "removed" }
  /** Creating the club was refused: this account already belongs to a club (one club per account). Nothing more is sent. */
  | { kind: "otherClub" }

/** An action waiting to be sent, and the member it was made as (null: the account's own seat). */
interface Queued { action: Action; actAs: string | null; confirm?: (accepted: boolean) => void }

export const POLL_MS = 15_000
export const TEST_TOOL_WAIT = "Your last changes are still saving. Try again in a moment."
const RETRY_MS = [1_000, 2_000, 5_000, 10_000, 30_000]

const writesReminderMode = ({ action }: Queued) =>
  action.type === "completeSetup" || action.type === "saveClubSettings"
  || action.type === "saveClubRules" && Object.hasOwn(action.rules, "reminderMode")

export class ClubSync implements RemoteStore {
  private confirmed: ClubSnapshot | null
  private receivedAt = performance.now()
  private pending: Queued[] = []
  private inflight: Queued[] = []
  private acting: string | null = null
  private actingListeners = new Set<(personId: string | null) => void>()
  private apply: ((state: DemoState) => void) | null = null
  private statusListeners = new Set<(s: SyncStatus) => void>()
  private createdListeners = new Set<(s: ClubSnapshot) => void>()
  private retries = 0
  private timer: ReturnType<typeof setTimeout> | null = null
  private stopped = false
  private reading: { from: ClubSnapshot; actor: string | null; full: boolean; request: Promise<void> } | null = null
  status: SyncStatus = { kind: "saved" }

  constructor(private api: ClubApi, snapshot: ClubSnapshot | null, private wait: (ms: number, run: () => void) => ReturnType<typeof setTimeout> = (ms, run) => setTimeout(run, ms)) {
    this.confirmed = snapshot
  }

  get clubId(): string | null { return this.confirmed?.clubId ?? null }
  get version(): number { return this.confirmed?.version ?? 0 }
  get busy(): boolean { return this.inflight.length > 0 || this.pending.length > 0 }
  /** The signed-in account's own seat in the club. */
  get ownPersonId(): string | null { return this.confirmed?.personId ?? null }
  /** Whether the server allows test-mode member switching for this account in this club. */
  get testViewAs(): boolean { return this.confirmed?.testViewAs === true }
  /** The member this browser is testing as, or null for the account's own seat. */
  get actingAs(): string | null { return this.acting }
  /** Whether the server allows the test tools (reset, start fresh, move clock) for this account in this club. */
  get testTools(): boolean { return this.confirmed?.testTools === true }

  /** Start from the server timestamp and use elapsed time so a different device clock cannot trigger an early attempt. */
  automaticReminderNow(): number | null {
    if (!this.confirmed || this.stopped || this.confirmed.state.org.settings.reminderMode !== "auto_email"
      || this.inflight.some(writesReminderMode) || this.pending.some(writesReminderMode)) return null
    const serverNow = this.confirmed.serverNow
    return serverNow === undefined ? Date.now() : serverNow + performance.now() - this.receivedAt
  }


  /**
   * Run a test tool on the server. Refused while changes are still being saved (their club would be replaced underneath them).
   * The answer's club replaces this browser's copy; the member being tested as stays when they are still in the club.
   */
  async testTool(request: TestToolRequest): Promise<TestToolResult> {
    if (this.stopped || !this.confirmed) return { ok: false, message: TEST_TOOL_MESSAGES.refused }
    if (this.busy || this.timer !== null) return { ok: false, message: TEST_TOOL_WAIT }
    try {
      const r = await this.api.test(request.kind, this.confirmed.clubId, request.kind === "clock" ? request.date : undefined)
      if (this.stopped) return { ok: false, message: TEST_TOOL_MESSAGES.refused }
      this.take(r.snapshot)
      return { ok: true }
    } catch (e) {
      if (e instanceof ClubApiError && (e.reason === "signin" || e.reason === "not_member")) this.failed(e, false)
      // A refusal may mean the server stopped allowing the tools: load again and follow its answer.
      void this.reload()
      return { ok: false, message: e instanceof ClubApiError ? e.message : TEST_TOOL_MESSAGES.refused }
    }
  }

  onActing(listener: (personId: string | null) => void): () => void { this.actingListeners.add(listener); return () => this.actingListeners.delete(listener) }

  /**
   * Test-mode member switching: show the club as `personId` (null or the own seat: back to yourself) and send later actions as
   * them. Only while the server allows it; returns whether the switch happened. Never sends setViewer.
   */
  actAs(personId: string | null): boolean {
    const own = this.ownPersonId
    if (this.stopped || !this.confirmed || !own) return false
    const next = personId === own ? null : personId
    if (next !== null && (!this.testViewAs || !this.confirmed.state.people.some(p => p.id === next))) return false
    if (next === this.acting) return true
    this.setActing(next)
    this.show()
    void this.reload()
    return true
  }

  attach(apply: (state: DemoState) => void): () => void {
    this.apply = apply
    return () => { if (this.apply === apply) this.apply = null }
  }

  onStatus(listener: (s: SyncStatus) => void): () => void { this.statusListeners.add(listener); return () => this.statusListeners.delete(listener) }
  onCreated(listener: (s: ClubSnapshot) => void): () => void { this.createdListeners.add(listener); return () => this.createdListeners.delete(listener) }

  send(actions: readonly Action[]): void {
    if (this.stopped) return
    if (!this.confirmed) {
      // Before the club exists, the founder's other actions stay in this tab only; completeSetup creates the club.
      const setup = actions.find((a): a is Extract<Action, { type: "completeSetup" }> => a.type === "completeSetup")
      if (setup) this.pending = [{ action: { ...setup, sample: false }, actAs: null }]
    } else {
      this.pending.push(...actions.map(action => ({ action, actAs: this.acting })))
    }
    this.flush()
  }

  /** Queue a change whose caller waits for the server verdict. Keep it out of the optimistic view. */
  confirm(action: Action): Promise<boolean> {
    if (this.stopped || !this.confirmed || this.status.kind === "signin") return Promise.resolve(false)
    return new Promise(resolve => {
      this.pending.push({ action, actAs: this.acting, confirm: resolve })
      this.flush()
    })
  }

  /** Ask the server for a newer copy. Skipped while this browser's own changes are on their way. */
  refresh(): Promise<void> { return this.read(false) }

  /** Load the whole club again to learn whether the server still allows test-mode member switching. */
  private reload(): Promise<void> { return this.read(true) }

  private read(full: boolean): Promise<void> {
    const from = this.confirmed
    if (this.stopped || !from || this.busy) return Promise.resolve()
    const actor = this.acting
    const pending = this.reading
    if (pending?.from === from && pending.actor === actor && (!full || pending.full)) return pending.request
    const read = { from, actor, full, request: Promise.resolve() }
    this.reading = read
    read.request = (async () => {
      try {
        // A capability may be revoked without a data write, so views with Test tools always refresh in full.
        const useVersion = !full && !actor && !from.testViewAs && !from.testTools
        const r = await this.api.load(from.clubId, useVersion ? from.version : undefined, actor ?? undefined, useVersion ? from.personId : undefined)
        if (this.reading !== read || this.stopped || this.busy || this.confirmed !== from || actor !== this.acting || !("snapshot" in r)) return
        const next = r.snapshot
        const changedView = next.personId !== from.personId || next.actingAs !== from.actingAs || next.testViewAs !== from.testViewAs || next.testTools !== from.testTools
        if (next.version > from.version || (next.version === from.version && (full || changedView))) this.take(next)
      } catch (e) {
        if (this.reading === read && this.confirmed === from && actor === this.acting && !this.stopped) this.failed(e, false)
      } finally {
        if (this.reading === read) this.reading = null
      }
    })()
    return read.request
  }

  stop() {
    this.stopped = true
    if (this.timer !== null) clearTimeout(this.timer)
    this.failConfirmations()
  }

  private failConfirmations() {
    for (const item of [...this.inflight, ...this.pending]) item.confirm?.(false)
  }

  private flush() {
    if (this.stopped || this.inflight.length || !this.pending.length || this.timer !== null) return
    // One request carries actions made as one person only.
    const as = this.pending[0].actAs
    const run = this.pending.findIndex(q => q.actAs !== as)
    this.inflight = this.pending.splice(0, Math.min(run === -1 ? this.pending.length : run, MAX_ACTIONS_PER_REQUEST))
    this.setStatus({ kind: "saving" })
    void this.push()
  }

  private async push() {
    const batch = this.inflight
    try {
      if (!this.confirmed) {
        const r = await this.api.create(batch[0].action as Extract<Action, { type: "completeSetup" }>)
        if (this.stopped) return
        this.inflight = []
        this.retries = 0
        this.take(r.snapshot)
        for (const listener of this.createdListeners) listener(r.snapshot)
      } else {
        const r = await this.api.actions(this.confirmed.clubId, batch.map(q => q.action), batch[0].actAs ?? undefined)
        if (this.stopped) return
        this.inflight = []
        this.retries = 0
        this.take(r.snapshot)
        batch.forEach((item, index) => item.confirm?.(!r.refused.includes(index)))
        if (r.refused.length) { this.setStatus({ kind: "refused", count: r.refused.length }); this.flush(); return }
      }
      if (!this.busy) this.setStatus({ kind: "saved" })
      this.flush()
    } catch (e) {
      this.failed(e, true)
    }
  }

  /** A refused request (400) is dropped and rolled back; a lost connection or a busy server is retried with growing waits. */
  private failed(e: unknown, sending: boolean) {
    if (this.stopped) return
    const reason = e instanceof ClubApiError ? e.reason : "network"
    if (reason === "signin") { this.stop(); this.setStatus({ kind: "signin" }); return }
    if (reason === "not_member") { this.stop(); this.setStatus({ kind: "removed" }); return }
    if (reason === "already_in_other_club") { this.stop(); this.inflight = []; this.pending = []; this.setStatus({ kind: "otherClub" }); return }
    if (!sending) return
    if (reason === "invalid") {
      const dropped = this.inflight.length
      for (const item of this.inflight) item.confirm?.(false)
      const tested = this.inflight.some(q => q.actAs !== null)
      this.inflight = []
      this.show()
      this.setStatus({ kind: "refused", count: dropped })
      this.flush()
      // A refused test-mode request may mean the server stopped allowing it: ask again, and follow its answer.
      if (tested) void this.reload()
      return
    }
    // Keep the batch in front of anything newer and send it again.
    this.pending = [...this.inflight, ...this.pending]
    this.inflight = []
    this.setStatus({ kind: "retrying" })
    const ms = RETRY_MS[Math.min(this.retries++, RETRY_MS.length - 1)]
    this.timer = this.wait(ms, () => { this.timer = null; this.flush() })
  }

  private take(snapshot: ClubSnapshot) {
    this.receivedAt = performance.now()
    this.confirmed = snapshot
    // The server no longer allows test-mode member switching, or the member left the club: back to the own seat.
    if (this.acting !== null && (!snapshot.testViewAs || !snapshot.state.people.some(p => p.id === this.acting))) this.setActing(null)
    this.show()
  }

  /**
   * The confirmed club with this browser's unsent actions applied on top, each as the person it was made as, shown as the
   * person this browser is testing as (or the own seat).
   */
  private show() {
    if (!this.confirmed || !this.apply) return
    const own = this.confirmed.personId
    const as = (person: string, state: DemoState) => state.viewerId === person ? state : { ...state, viewerId: person }
    let state = this.confirmed.state
    for (const q of [...this.inflight, ...this.pending]) {
      if (!q.confirm && reminderActionEligible(state, q.action, this.automaticReminderNow())) state = reducer(as(q.actAs ?? own, state), q.action)
    }
    this.apply(as(this.acting ?? own, state))
  }

  private setActing(personId: string | null) {
    this.acting = personId
    for (const listener of this.actingListeners) listener(personId)
  }

  private setStatus(s: SyncStatus) {
    this.status = s
    for (const listener of this.statusListeners) listener(s)
  }
}
