import { PersonalTaskExportChanged, type PersonalTaskExportClient } from "../../taskDetails/personalExportContracts"
import { reducer, TEST_TOOL_MESSAGES, type Action, type RemoteStore, type TestToolRequest, type TestToolResult } from "../../data/store"
import type { DemoState } from "../../data/types"
import type { TaskAttachment } from "../../taskDetails/contracts"
import { reminderActionEligible } from "../../reminders/activation"
import { draftsAfterAction } from "../../reminders/draftLoader"
import type { SubmissionHistoryClient } from "../../taskDetails/contracts"
import type { ClubSnapshot } from "../contract"
import type { ClubBackupAuditPage } from "../clubBackup"
import { MAX_ACTIONS_PER_REQUEST } from "../contract"
import type { TestViewResult } from "../session"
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
 * `actAs` waits for an authorized snapshot of that member. Each action remembers the actor whose view was live when it was made,
 * and is sent with that person as `actAs`, so the server runs it under that member's own permission rules.
 *
 * The test tools (DECISIONS.md §10): when the server says they are allowed (`testTools`), `testTool` runs reset, start fresh or
 * move clock on the server, once this browser's own changes have been saved, and shows the club the server answers with.
 */
export type SyncStatus =
  | { kind: "saved" }
  | { kind: "saving" }
  | { kind: "retrying" }
  /** The site in front of the server refused the request (a Deploy Preview's Netlify sign-in lapsed); edits wait. */
  | { kind: "locked" }
  | { kind: "refused"; count: number }
  | { kind: "signin" }
  | { kind: "removed" }
  /** Creating the club was refused: this account already belongs to a club (one club per account). Nothing more is sent. */
  | { kind: "otherClub" }

/** An action waiting to be sent, and the member it was made as (null: the account's own seat). */
interface Confirmation { resolve: (accepted: boolean) => void }
interface Queued { action: Action; actAs: string | null; confirmation?: Confirmation }

export const POLL_MS = 15_000
export const TEST_TOOL_WAIT = "Your last changes are still saving. Try again in a moment."
const VIEW_FAILED: TestViewResult = { ok: false, message: "That view could not be opened. Try again." }
const VIEW_WAIT: TestViewResult = { ok: false, message: TEST_TOOL_WAIT }
const TEST_BUSY = { ok: false, message: "Test tools are working. Try again in a moment." } as const
const RETRY_MS = [1_000, 2_000, 5_000, 10_000, 30_000]

const writesReminderMode = ({ action }: Queued) =>
  action.type === "completeSetup" || action.type === "saveClubSettings"
  || action.type === "saveClubRules" && Object.hasOwn(action.rules, "reminderMode")

export class ClubSync implements RemoteStore {
  private confirmed: ClubSnapshot | null
  private receivedAt = performance.now()
  private pending: Queued[] = []
  private inflight: Queued[] = []
  private mutationId = ""
  private switchingView = false
  private toolRunning = false
  private apply: ((state: DemoState) => void) | null = null
  private statusListeners = new Set<(s: SyncStatus) => void>()
  private createdListeners = new Set<(s: ClubSnapshot) => void>()
  private retries = 0
  private timer: ReturnType<typeof setTimeout> | null = null
  private stopped = false
  private privateReadGeneration = 0
  private reading: { from: ClubSnapshot; actor: string | null; full: boolean; request: Promise<void> } | null = null
  status: SyncStatus = { kind: "saved" }

  constructor(private api: ClubApi, snapshot: ClubSnapshot | null, private wait: (ms: number, run: () => void) => ReturnType<typeof setTimeout> = (ms, run) => setTimeout(run, ms)) {
    this.confirmed = snapshot
  }

  get canSendHandoverInvite(): boolean {
    return !this.stopped && !this.switchingView && !this.actingAs && !!this.confirmed?.handoverMail && !!this.api.sendHandoverInvite
  }

  async sendHandoverInvite(roleId: string, personId: string): Promise<"accepted" | "retry" | "not_allowed"> {
    const club = this.confirmed?.clubId
    if (!club || !this.canSendHandoverInvite || !this.api.sendHandoverInvite) return "not_allowed"
    try {
      return (await this.api.sendHandoverInvite(club, roleId, personId)).outcome
    } catch (error) {
      this.failed(error, false)
      return "retry"
    }
  }

  readonly submissionHistory: SubmissionHistoryClient = {
    page: (query, signal) => this.readHistory(query.scope, (club, actor) => {
      if (!this.api.taskSubmissions) throw new Error("Submission history unavailable.")
      return this.api.taskSubmissions(club, query, actor, signal)
    }, signal),
    file: (query, submissionId, fileId, signal) => this.readHistory(query.scope, (club, actor) => {
      if (!this.api.taskSubmissionFile) throw new Error("Submission history unavailable.")
      return this.api.taskSubmissionFile(club, query, submissionId, fileId, actor, signal)
    }, signal),
  }

  private async readHistory<T>(scope: string, read: (clubId: string, actor?: string) => Promise<T>, signal?: AbortSignal): Promise<T> {
    const from = this.confirmed
    const generation = this.privateReadGeneration
    const stale = () => new ClubApiError(409, "history_changed", "Reopen this task's history.")
    const current = () => !this.stopped && !this.switchingView && this.privateReadGeneration === generation
      && this.confirmed?.state.memberReadScope === scope && !signal?.aborted
    if (!from || !current()) throw stale()
    try {
      const result = await read(from.clubId, from.actingAs)
      if (!current()) throw stale()
      return result
    } catch (e) {
      if (current()) {
        if (e instanceof ClubApiError && e.reason === "history_changed") void this.reload()
        else this.failed(e, false)
      }
      throw e
    }
  }

  openPersonalTaskExport(): PersonalTaskExportClient {
    const from = this.confirmed
    const scope = from?.state.memberReadScope
    const generation = this.privateReadGeneration
    const current = () => !this.stopped && !this.switchingView && !this.actingAs && this.privateReadGeneration === generation
    const stale = () => new PersonalTaskExportChanged("Your club data or access changed. Start the export again.")
    if (!from || !scope || !current()) throw stale()
    const { clubId, version: revision } = from
    const query = { revision, scope }
    const read = async <T,>(operation: () => Promise<T> | undefined, waitOnLimit = false): Promise<T> => {
      if (!current()) throw stale()
      try {
        const pending = operation()
        if (!pending) throw new Error("Personal export is unavailable.")
        const result = await pending
        if (!current()) throw stale()
        return result
      } catch (e) {
        if (!current()) throw stale()
        if (e instanceof ClubApiError) {
          if (e.reason === "export_changed") { void this.reload(); throw stale() }
          if (e.reason === "signin" || e.reason === "not_member") { this.failed(e, false); throw stale() }
          // Export can span multiple request windows. Wait once for the server's short Retry-After before reporting a failure.
          const retryAfter = e.retryAfterMs
          if (waitOnLimit && e.status === 429 && retryAfter && retryAfter <= 60_000) {
            await new Promise(resolve => setTimeout(resolve, retryAfter + 100))
            return read(operation)
          }
        }
        throw e
      }
    }
    return {
      page: after => read(() => this.api.personalTaskExportPage?.(clubId, query, after), true),
      file: async (nodeId, fileId) => (await read(() => this.api.personalTaskExportFile?.(clubId, query, nodeId, fileId), true)).file,
      cloud: (nodeId, fileId) => read(() => this.downloadTaskFile(nodeId, fileId), true),
      verify: async () => { await read(() => this.api.verifyPersonalTaskExport?.(clubId, query), true) },
    }
  }

  get clubId(): string | null { return this.confirmed?.clubId ?? null }

  async prepareClubBackup(): Promise<object> {
    const api = this.api.clubBackup
    const clubId = this.clubId
    const generation = this.privateReadGeneration
    const checkAccess = () => {
      if (this.stopped || this.switchingView || this.actingAs || this.privateReadGeneration !== generation || this.clubId !== clubId) {
        throw new PersonalTaskExportChanged("Club access changed. Start the backup again.")
      }
    }
    if (!api || !clubId) throw new Error("Club backups are temporarily unavailable.")
    checkAccess()
    const { version, through, contents } = await api.snapshot(clubId)
    const activityLog: ClubBackupAuditPage["records"] = []
    let before: ClubBackupAuditPage["next"] = null
    do {
      checkAccess()
      const page = await api.audit(clubId, version, through, before)
      checkAccess()
      if (page.next && before?.at === page.next.at && before?.id === page.next.id) throw new Error("The club activity log could not advance.")
      activityLog.push(...page.records)
      before = page.next
    } while (before)
    await api.verify(clubId, version, through)
    checkAccess()
    return { format: "platypus-club-backup", version: 1, revision: version, exportedAt: through, ...contents, activityLog }
  }

  get canUseTaskFiles(): boolean { return !this.stopped && !this.switchingView && this.actingAs === null && this.confirmed?.taskFiles === true }
  get canUploadTaskFiles(): boolean { return this.canUseTaskFiles && this.confirmed?.taskFileUploads === true }
  get canQueueAssignmentEmail(): boolean { return !this.stopped && !this.switchingView && !this.actingAs && this.confirmed?.assignmentEmail === true }
  /** Whether this deployment's reminder worker emails this club; otherwise officers send reminders themselves from Today. */
  get automaticReminderEmail(): boolean { return !this.stopped && this.confirmed?.reminderEmail === true }

  async uploadTaskFile(nodeId: string, ownerVersion: number, file: TaskAttachment, bytes: Blob) {
    const clubId = this.clubId
    if (!clubId || !this.canUploadTaskFiles || !this.api.uploadTaskFile) throw new Error("Shared task file upload is unavailable.")
    return this.api.uploadTaskFile(clubId, nodeId, ownerVersion, file, bytes)
  }

  async downloadTaskFile(nodeId: string, attachmentId: string) {
    const clubId = this.clubId
    if (!clubId || !this.canUseTaskFiles || !this.api.downloadTaskFile) throw new Error("Shared task file download is unavailable.")
    const generation = this.privateReadGeneration
    const current = () => this.canUseTaskFiles && this.privateReadGeneration === generation
    try {
      const bytes = await this.api.downloadTaskFile(clubId, nodeId, attachmentId)
      if (!current()) throw new Error("Shared task file access changed.")
      return bytes
    } catch (e) {
      if (current()) this.failed(e, false)
      throw e
    }
  }

  /** The server's verified account for this seat. Closed or signed-out workspaces cannot recover local edits. */
  get draftAccountId(): string | null {
    const snapshot = this.confirmed
    if (this.stopped || !snapshot || !snapshot.accountId) return null
    const person = snapshot.state.people.find(entry => entry.id === snapshot.personId)
    return person && !person.leftOn && !person.incomingFor ? snapshot.accountId : null
  }
  get version(): number { return this.confirmed?.version ?? 0 }
  get busy(): boolean { return this.inflight.length > 0 || this.pending.length > 0 }
  /** The signed-in account's own seat in the club. */
  get ownPersonId(): string | null { return this.stopped ? null : this.confirmed?.personId ?? null }
  /** Whether the server allows test-mode member switching for this account in this club. */
  get testViewAs(): boolean { return this.confirmed?.testViewAs === true }
  /** The member this browser is testing as, or null for the account's own seat. */
  get actingAs(): string | null { return this.confirmed?.actingAs ?? null }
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
   * Test tools always run as the signed-in president. The response is projected for the member already being tested,
   * or for the president if that member's view is no longer available.
   */
  async testTool(request: TestToolRequest): Promise<TestToolResult> {
    const from = this.confirmed
    if (this.stopped || !from) return { ok: false, message: TEST_TOOL_MESSAGES.refused }
    if (this.switchingView || this.toolRunning) return TEST_BUSY
    if (this.busy || this.timer !== null) return { ok: false, message: TEST_TOOL_WAIT }
    const actor = this.actingAs
    this.toolRunning = true
    this.reading = null
    let reload = false
    try {
      const r = await this.api.test(request.kind, from.clubId, request.kind === "clock" ? request.date : undefined, actor ?? undefined)
      const next = r.snapshot
      if (this.stopped || next.clubId !== from.clubId || next.personId !== from.personId || next.version < from.version
        || (!this.matchesView(next, actor) && !this.matchesView(next, null))) return { ok: false, message: TEST_TOOL_MESSAGES.refused }
      this.take(next)
      return { ok: true }
    } catch (e) {
      if (e instanceof ClubApiError && (e.reason === "signin" || e.reason === "not_member")) this.failed(e, false)
      // A refusal may mean the server stopped allowing the tools: load again and follow its answer.
      reload = true
      return { ok: false, message: e instanceof ClubApiError ? e.message : TEST_TOOL_MESSAGES.refused }
    } finally {
      this.toolRunning = false
      if (reload) void this.reload()
      this.flush()
    }
  }

  /** The current view and write actor remain live until a matching, current server snapshot arrives. */
  async actAs(personId: string | null): Promise<TestViewResult> {
    const from = this.confirmed
    if (this.stopped || !from) return VIEW_FAILED
    const target = personId === from.personId ? null : personId
    if (target !== null && (!this.testViewAs || !from.state.people.some(p => p.id === target))) return VIEW_FAILED
    if (this.switchingView || this.toolRunning) return TEST_BUSY
    if (target === this.actingAs) return { ok: true }
    if (this.busy) return VIEW_WAIT
    this.switchingView = true
    this.privateReadGeneration++
    this.reading = null
    try {
      const r = await this.api.load(from.clubId, undefined, target ?? undefined)
      if (this.stopped || !("snapshot" in r)) return VIEW_FAILED
      if (this.busy || this.confirmed !== from) return VIEW_WAIT
      const next = r.snapshot
      if (next.clubId !== from.clubId || next.personId !== from.personId || next.version < from.version) return VIEW_FAILED
      if (!this.matchesView(next, target)) {
        // Follow an explicitly revoked test capability using only the authenticated account's actual projection.
        if (!next.testViewAs && this.matchesView(next, null)) this.take(next)
        return VIEW_FAILED
      }
      this.take(next)
      return { ok: true }
    } catch (e) {
      this.failed(e, false)
      return VIEW_FAILED
    } finally {
      this.switchingView = false
    }
  }

  attach(apply: (state: DemoState) => void): () => void {
    this.apply = apply
    const protectPending = (event: BeforeUnloadEvent) => {
      if (!this.busy || this.stopped) return
      event.preventDefault()
      event.returnValue = ""
    }
    if (typeof window !== "undefined") window.addEventListener("beforeunload", protectPending)
    return () => {
      if (this.apply === apply) this.apply = null
      if (typeof window !== "undefined") window.removeEventListener("beforeunload", protectPending)
    }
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
      this.pending.push(...actions.map(action => ({ action, actAs: this.actingAs })))
    }
    this.flush()
  }

  /** Queue a change whose caller waits for the server verdict. Keep it out of the optimistic view. */
  confirm(action: Action): Promise<boolean> {
    if (!this.confirmed && action.type === "completeSetup") {
      if (this.stopped || this.busy) return Promise.resolve(false)
      return new Promise(resolve => {
        this.pending = [{ action: { ...action, sample: false }, actAs: null, confirmation: { resolve } }]
        this.flush()
      })
    }
    return this.confirmPlan([action])
  }

  /** Keep all the actions in one acknowledged request, even alongside unrelated queued changes. */
  confirmPlan(actions: readonly Action[]): Promise<boolean> {
    if (this.stopped || !this.confirmed || this.status.kind === "signin" || !actions.length || actions.length > MAX_ACTIONS_PER_REQUEST) return Promise.resolve(false)
    return new Promise(resolve => {
      const confirmation = { resolve }
      this.pending.push(...actions.map(action => ({ action, actAs: this.actingAs, confirmation })))
      this.flush()
    })
  }

  /** Ask the server for a newer copy. Skipped while this browser's own changes are on their way. */
  refresh(): Promise<void> { return this.read(false) }

  /** Load the whole club again to learn whether the server still allows test-mode member switching. */
  private reload(): Promise<void> { return this.read(true) }

  private read(full: boolean): Promise<void> {
    const from = this.confirmed
    if (this.stopped || !from || this.busy || this.switchingView || this.toolRunning) return Promise.resolve()
    const actor = this.actingAs
    const pending = this.reading
    if (pending?.from === from && pending.actor === actor && (!full || pending.full)) return pending.request
    const read = { from, actor, full, request: Promise.resolve() }
    this.reading = read
    read.request = (async () => {
      try {
        // A capability may be revoked without a data write, so views with Test tools always refresh in full.
        const useVersion = !full && !actor && !from.testViewAs && !from.testTools
        const r = await this.api.load(from.clubId, useVersion ? from.version : undefined, actor ?? undefined, useVersion ? from.personId : undefined)
        if (this.reading !== read || this.stopped || this.busy || this.confirmed !== from || actor !== this.actingAs) return
        // The site let this read through again: clear a "locked" line left by an earlier request, also when nothing changed.
        if (this.status.kind === "locked") this.setStatus(this.inflight.length || this.pending.length ? { kind: "saving" } : { kind: "saved" })
        if (!("snapshot" in r)) return
        const next = r.snapshot
        if (next.clubId !== from.clubId) return
        if (this.otherAccount(next)) return
        if (!this.matchesView(next, actor) && !this.matchesView(next, null)) return
        const changedView = next.state.memberReadScope !== from.state.memberReadScope || next.personId !== from.personId || next.actingAs !== from.actingAs || next.testViewAs !== from.testViewAs || next.testTools !== from.testTools
          || next.reminderEmail !== from.reminderEmail
        if (next.version > from.version || (next.version === from.version && (full || changedView))) this.take(next)
      } catch (e) {
        if (this.reading === read && this.confirmed === from && actor === this.actingAs && !this.stopped) this.failed(e, false)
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
    for (const item of [...this.inflight, ...this.pending]) item.confirmation?.resolve(false)
  }

  private flush() {
    if (this.stopped || this.toolRunning || this.inflight.length || !this.pending.length || this.timer !== null) return
    // A request carries one person's independent actions or exactly one acknowledged group.
    const first = this.pending[0]
    const run = this.pending.findIndex(q => q.actAs !== first.actAs || q.confirmation !== first.confirmation)
    this.inflight = this.pending.splice(0, Math.min(run === -1 ? this.pending.length : run, MAX_ACTIONS_PER_REQUEST))
    this.mutationId = crypto.randomUUID()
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
        batch[0].confirmation?.resolve(true)
      } else {
        const { actAs, confirmation } = batch[0]
        const r = await this.api.actions(this.confirmed.clubId, batch.map(q => q.action), actAs ?? undefined, {
          expectedPersonId: this.confirmed.personId, mutationId: this.mutationId, ...(confirmation ? { atomic: true } : {}),
        })
        if (this.stopped) return
        if (this.otherAccount(r.snapshot)) return
        if (r.snapshot.personId !== this.confirmed.personId) throw new ClubApiError(403, "not_member", "Your club seat changed.")
        if (r.snapshot.clubId !== this.confirmed.clubId || !this.matchesView(r.snapshot, actAs)) {
          throw new ClubApiError(503, "unavailable", "The server returned a different test view.")
        }
        this.inflight = []
        this.retries = 0
        this.take(r.snapshot)
        confirmation?.resolve(r.refused.length === 0)
        if (r.refused.length) { this.setStatus({ kind: "refused", count: r.refused.length }); this.flush(); return }
      }
      if (!this.busy) this.setStatus({ kind: "saved" })
      this.flush()
    } catch (e) {
      if (!this.stopped) this.failed(e, true)
    }
  }

  /** A refused request (400) is dropped and rolled back; a lost connection or a busy server is retried with growing waits. */
  private failed(e: unknown, sending: boolean) {
    if (this.stopped) return
    const reason = e instanceof ClubApiError ? e.reason : "network"
    if (reason === "signin") { this.stop(); this.setStatus({ kind: "signin" }); return }
    if (reason === "not_member") { this.stop(); this.setStatus({ kind: "removed" }); return }
    if (reason === "already_in_other_club") { this.stop(); this.inflight = []; this.pending = []; this.setStatus({ kind: "otherClub" }); return }
    if (reason === "locked") {
      // Not a Platypus sign-out: keep every edit and keep trying, so the club saves once the page is reloaded or unlocked.
      this.setStatus({ kind: "locked" })
      if (!sending) return
      const wait = RETRY_MS[Math.min(this.retries++, RETRY_MS.length - 1)]
      this.timer = this.wait(wait, () => { this.timer = null; if (!this.stopped) void this.push() })
      return
    }
    if (!sending) return
    if (reason === "invalid") {
      const dropped = this.inflight.length
      this.inflight[0]?.confirmation?.resolve(false)
      const tested = this.inflight.some(q => q.actAs !== null)
      this.inflight = []
      this.show()
      this.setStatus({ kind: "refused", count: dropped })
      this.flush()
      // A refused test-mode request may mean the server stopped allowing it: ask again, and follow its answer.
      if (tested) void this.reload()
      return
    }
    // Keep the batch and its identifier intact, even if more edits are queued before the retry.
    this.setStatus({ kind: "retrying" })
    const ms = RETRY_MS[Math.min(this.retries++, RETRY_MS.length - 1)]
    this.timer = this.wait(ms, () => { this.timer = null; if (!this.stopped) void this.push() })
  }

  /**
   * Another tab signed in to a different account, so this browser's session now belongs to it: stop, keep the other account's
   * club off this workspace, and show the signed-out screen. Older deployments may omit accountId; then nothing is compared.
   */
  private otherAccount(snapshot: ClubSnapshot): boolean {
    const own = this.confirmed?.accountId
    if (!own || !snapshot.accountId || snapshot.accountId === own) return false
    this.stop()
    this.setStatus({ kind: "signin" })
    return true
  }

  private matchesView(snapshot: ClubSnapshot, actor: string | null): boolean {
    return snapshot.state.viewerId === (actor ?? snapshot.personId) && (snapshot.actingAs ?? null) === actor
      && (actor === null || snapshot.testViewAs === true)
  }

  private take(snapshot: ClubSnapshot) {
    const previous = this.confirmed
    const before = previous?.state
    if (previous && (previous.clubId !== snapshot.clubId || previous.accountId !== snapshot.accountId || previous.personId !== snapshot.personId
      || before?.memberReadScope !== snapshot.state.memberReadScope || before?.viewerId !== snapshot.state.viewerId)) this.privateReadGeneration++
    if (before && before.viewerId !== snapshot.state.viewerId) draftsAfterAction("setViewer", before, snapshot.state)
    this.receivedAt = performance.now()
    this.confirmed = snapshot
    this.show()
  }

  /** Replay optimistic changes only against the server projection of the actor who made them. */
  private show() {
    if (!this.confirmed || !this.apply) return
    let state = this.confirmed.state
    for (const q of [...this.inflight, ...this.pending]) {
      if (q.actAs === this.actingAs && !q.confirmation && reminderActionEligible(state, q.action, this.automaticReminderNow())) {
        state = reducer(state, q.action)
      }
    }
    this.apply(state)
  }

  private setStatus(s: SyncStatus) {
    this.status = s
    for (const listener of this.statusListeners) listener(s)
  }
}
