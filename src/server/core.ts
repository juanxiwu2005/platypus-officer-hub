import { createHash, randomUUID } from "node:crypto"
import { reducer, reduceServerAction, withOrgSettingsDefaults, type Action } from "../data/store"
import { seedDemo } from "../data/seed"
import { newClubPeople, withOwnClubIdentity } from "../data/newClub"
import { clubDraft } from "../data/settings"
import { isOfficer, isPresident } from "../data/permissions"
import { can, isPresidentAs, withPermissionMap, type SeatView } from "../data/capabilities"
import { withWorkflowTeams } from "../data/workflowTeamDefaults"
import { withoutOrphanFollowups } from "../data/followupLinks"
import type { DemoState, Node } from "../data/types"
import type { TaskAttachment } from "../taskDetails/contracts"
import { taskWork } from "../taskDetails/data"
import { getWorkflowTemplate, withStandardTemplateName, workflowDraftHead } from "../data/workflowTemplates"
import { validDate } from "../lib/commands"
import { operationalEmail } from "../lib/operationalEmail"
import { daysBetween } from "../lib/dates"
import { sameJson, stableJson } from "../lib/sameJson"
import { reminderActionEligible, stampAutomaticActivation } from "../reminders/activation"
import { usableTaskAccessGrant } from "../reminders/taskAccess"
import { taskWorkActor } from "../taskDetails/authorization"
import { memberView } from "./memberView"
import { cleanSetupPerson } from "./accountSetup"
import { allowsSetupAction } from "../data/accountAvailability"
import { MAX_ACTIONS_PER_REQUEST, MAX_CLOCK_DAYS, SERVER_REFUSED_ACTIONS, type CreateRequest } from "./contract"

/**
 * The server's club rules (server migration step 1, docs/server-migration/PLAN.md). Pure functions: no network, no storage.
 * The server runs the app's own reducer as the signed-in person, so a change the app refuses for that person is refused here too.
 */

export { arizonaToday, dateIn, DEFAULT_TIME_ZONE } from "../lib/clubDate"

/**
 * Move the club's date forward to `today`, running each day's follow-ups as the app's clock does. The clock may only be moved by
 * a club lead, so the server runs it as the first person the app lets do it. A club without a lead just takes the new date.
 */
export function catchUpToday(state: DemoState, today: string): DemoState {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(today) || state.today >= today) return state
  let next = state
  let days = daysBetween(next.today, today)
  while (days > 0) {
    const step = Math.min(30, days)
    const moved = asLead(next, step)
    if (!moved) return { ...next, today }
    next = moved
    days -= step
  }
  return { ...next, viewerId: state.viewerId }
}

function asLead(state: DemoState, days: number): DemoState | null {
  for (const person of state.people) {
    const viewed = { ...state, viewerId: person.id }
    const moved = reducer(viewed, { type: "advanceClock", days })
    if (moved !== viewed) return moved
  }
  return null
}

/** Bind private drafts to the effective member and remove demo-only profile delegation. */
export function serverAction(action: Action, personId: string): Action {
  if (action.type === "saveProfile" && action.invite !== undefined) {
    const { invite: _invite, ...own } = action
    void _invite
    return own
  }
  if (action.type === "draftChanges") {
    const { id, sentence, ops, workflowChoices, formInputs, source } = action.changeSet
    return { ...action, changeSet: { id, sentence, ops, workflowChoices, formInputs, source, by: personId, status: "pending" } }
  }
  return action
}

export const isAction = (value: unknown): value is Action => typeof value === "object" && value !== null && typeof (value as { type?: unknown }).type === "string"

/**
 * Run `actions` on the club as `personId`. Each action the server's list refuses, or the app's rules leave unchanged, is skipped
 * and its index reported in `refused`. A club stored before the permissions map is migrated first (withPermissionMap), so the
 * rights it runs with are exactly the ones it had. The stored viewerId is not meaningful on the server; the result keeps the person's id.
 */
export function applyForPerson(state: DemoState, personId: string, actions: readonly Action[], now = 0,
  acceptsNewFile?: (node: Node, file: TaskAttachment) => boolean,
): { state: DemoState; refused: number[]; attachedIds: string[] } {
  // A club saved before the permissions map gets it first, from its older fields, as the browser does on load (capabilities.ts).
  // Stored data from an older build: the browser's load path runs the same migrations (store.tsx normalizeLoadedDemo).
  // Teams: the same one-time migration as the browser's load (withWorkflowTeams), so both modes place roles alike (REVIEW §3).
  // The club rules too: a missing rule gets its default, the withdrawn "I review, then I send" becomes "I review, then Platypus sends",
  // and the reminder timeline is filled from the reminder limit (DECISIONS §7a, §7b). A follow-up left without its task is removed (followupLinks.ts).
  // The preset's tasks follow the team lead (withStandardTemplateName) once the teams are in place, as in the browser's load.
  let current: DemoState = { ...withoutOrphanFollowups(withStandardTemplateName(withWorkflowTeams(withPermissionMap(withOrgSettingsDefaults(state))))), viewerId: personId }
  const refused: number[] = []
  const attachedIds: string[] = []
  actions.forEach((raw, index) => {
    if (!isAction(raw) || SERVER_REFUSED_ACTIONS.has(raw.type)) { refused.push(index); return }
    const actor = current.people.find(person => person.id === personId)
    if (actor?.accountSetup && !allowsSetupAction(actor, raw)) { refused.push(index); return }
    if ((raw.type === "recordReminderBatch" || raw.type === "recordReminderDigests" || raw.type === "confirmPlannedReminder")
      && (raw.via !== "manual" || !can(current, "reminders.edit"))) { refused.push(index); return }
    if (raw.type === "confirmNudgeSent" && raw.via === "platypus") { refused.push(index); return }
    if (raw.type === "reviewChange" && !can(current, "changes.approve")
      && current.changeSets.find(change => change.id === raw.id)?.by !== personId) { refused.push(index); return }
    if (!reminderActionEligible(current, raw, now)) { refused.push(index); return }
    // A task link from a reminder email acts for the person it was sent to. On the server it works only when that person is the
    // signed-in account, so nobody can act for someone else through a link; the older same-browser link kind stays refused.
    if ((raw.type === "saveTaskWork" || raw.type === "updateTaskTarget") && raw.authorization !== undefined
      && (raw.authorization.kind !== "access" || taskWorkActor(current, raw.nodeId, raw.authorization) !== personId)) { refused.push(index); return }
    if (raw.type === "taskAccessAction" && usableTaskAccessGrant(current, raw.token)?.recipientId !== personId) { refused.push(index); return }
    if (raw.type === "publishWorkflowTemplate" && !raw.expectedDraft) { refused.push(index); return }
    let next: DemoState
    let additions: TaskAttachment[] = []
    try {
      if (raw.type === "saveWorkflowTemplateDraft" || raw.type === "discardWorkflowTemplateDraft" || raw.type === "restoreWorkflowPreset"
        || raw.type === "restoreWorkflowTemplateVersion" || raw.type === "archiveWorkflowTemplate") {
        const template = getWorkflowTemplate(current, raw.id)
        if (!template || template.archivedOn || !raw.expected) { refused.push(index); return }
        const head = workflowDraftHead(template)
        const digest = head.draft === null ? null : createHash("sha256").update(stableJson(head.draft)).digest("hex")
        if (raw.expected.version !== head.version || raw.expected.digest !== digest) { refused.push(index); return }
      }
      if (raw.type === "restoreEventNodes") {
        // A chart-undo request may not recreate task work from a browser-provided copy.
        const currentIds = new Set(current.nodes.filter(node => node.eventId === raw.eventId).map(node => node.id))
        if (raw.nodes.some(node => !currentIds.has(node.id) && node.taskWork !== undefined)) { refused.push(index); return }
      }
      if (raw.type === "saveTaskWork" && raw.input.attachments.length) {
        const node = current.nodes.find(node => node.id === raw.nodeId)
        const work = node && taskWork(node)
        const visibleIds = new Set([...(work?.submissions ?? []), ...(work?.drafts.filter(draft => draft.authorId === personId) ?? [])].flatMap(record => record.attachmentIds))
        const files = work?.files.filter(file => visibleIds.has(file.id)) ?? []
        additions = raw.input.attachments.filter(file => !files.some(known => sameJson(known, file)))
        // Shared submissions can add only reserved and verified cloud references. Older references can still be retained.
        if (additions.length && (!node || !raw.input.submit || !additions.every(file => acceptsNewFile?.(node, file)))) { refused.push(index); return }
      }
      if (raw.type === "handoffAction") {
        const projectedAuthority: DemoState = { ...current, memberSnapshot: true }
        const result = reducer(projectedAuthority, raw)
        if (result === projectedAuthority) { refused.push(index); return }
        const { memberSnapshot: _projection, ...state } = result
        void _projection
        next = state
        const action = raw.action
        if (action.kind === "setIncoming" || action.kind === "prepareInvite") {
          const role = state.handoffRoles.find(entry => entry.roleId === action.roleId && !entry.completed)
          const nominee = state.people.find(person => person.id === role?.incomingId)
          if (role && nominee?.incomingFor === role.roleId && !nominee.setupCompletedOn) {
            const inviteCode = randomUUID()
            next = { ...next, handoffRoles: state.handoffRoles.map(entry => entry === role ? { ...entry, inviteCode } : entry) }
          }
        }
      } else next = reduceServerAction(current, serverAction(raw, personId))
    } catch { refused.push(index); return }
    next = stampAutomaticActivation(current, next, now)
    if (next === current) { refused.push(index); return }
    attachedIds.push(...additions.map(file => file.id))
    // A reducer path that changes who is viewing would act for someone else next time.
    current = { ...next, viewerId: personId }
  })
  // Nothing applied: the stored club is not rewritten just for the migration (its older fields still give the same rights).
  return { state: refused.length === actions.length ? { ...state, viewerId: personId } : current, refused, attachedIds }
}

/**
 * What the server's test switches allow for one club (DECISIONS.md §10). `viewAs`: the legacy PLATYPUS_TEST_VIEW_AS, member
 * switching only. `tools`: PLATYPUS_TEST_TOOLS, member switching and the test tools, both only in a club marked `is_test`.
 */
export interface TestGate { viewAs: boolean; tools: boolean; isTest: boolean }

export const NO_TEST_GATE: TestGate = { viewAs: false, tools: false, isTest: false }

/**
 * Test-mode member switching (docs/server-migration/PLAN.md): whether this seat may run requests as another member. Only with a
 * test switch on (the legacy view-as switch or the test tools), only in a club marked `is_test` (real clubs share the database
 * with every preview), and only for the seat that holds the club's president role in the club's current record.
 */
export const mayTestViewAs = (state: SeatView, ownPersonId: string, gate: TestGate): boolean =>
  (gate.viewAs || gate.tools) && gate.isTest && isPresidentAs(state, ownPersonId)

/** The test tools (reset, start fresh, move clock): only with PLATYPUS_TEST_TOOLS on, in a test club, for its president's seat. */
export const mayUseTestTools = (state: DemoState, ownPersonId: string, gate: TestGate): boolean =>
  gate.tools && gate.isTest && isPresident(state, ownPersonId)

/**
 * The test tools "Reset demo data" (`withSample`) and "Start fresh club": the club's own first-time setup run again on its current
 * name, roles and people, with or without the fictional sample scenario (startWorkspace). Events, tasks and contacts are replaced;
 * people, seats and the invite code stay, so every account keeps its seat. Runs as `presidentId`. Null when the setup refuses.
 */
export function rebuildClub(state: DemoState, presidentId: string, withSample: boolean): DemoState | null {
  const invite = state.org.inviteCode
  if (!/^[a-f0-9-]{36}$/i.test(invite ?? "")) return null
  const settings = state.org.settings
  const asPresident: DemoState = { ...state, viewerId: presidentId }
  let next: DemoState
  try {
    next = reducer(asPresident, {
      type: "completeSetup", draft: clubDraft(state), event: null, date: "", inviteCode: invite, sample: withSample,
      taskDueDays: settings.taskDueDays, clubBufferBusinessDays: settings.clubBufferBusinessDays, reminderMode: settings.reminderMode ?? null,
    })
  } catch { return null }
  return next === asPresident ? null : { ...next, viewerId: presidentId }
}

/**
 * The test tool "Move clock": the club's date moves forward to `date` (YYYY-MM-DD), running each day's follow-ups as the app's
 * clock does (catchUpToday). Only forward, and at most MAX_CLOCK_DAYS. Null for any other date.
 */
export function moveClubClock(state: DemoState, date: unknown): DemoState | null {
  if (typeof date !== "string" || !validDate(date)) return null
  const days = daysBetween(state.today, date)
  if (days < 1 || days > MAX_CLOCK_DAYS) return null
  return catchUpToday(state, date)
}

export type Actor = { ok: true; personId: string; actingAs?: string } | { ok: false }

/**
 * The person a request runs as. No `actAs`, or the account's own seat: the seat. Otherwise the named person, only when
 * mayTestViewAs allows it and the person is in this club's record; anything else is `{ ok: false }`.
 */
export function actorFor(state: SeatView, ownPersonId: string, actAs: unknown, gate: TestGate): Actor {
  if (actAs === undefined || actAs === null || actAs === "" || actAs === ownPersonId) return { ok: true, personId: ownPersonId }
  if (typeof actAs !== "string" || actAs.length > 100 || !mayTestViewAs(state, ownPersonId, gate)) return { ok: false }
  if (!state.people.some(p => p.id === actAs)) return { ok: false }
  return { ok: true, personId: actAs, actingAs: actAs }
}

/** Check the actions list a browser sent: an array of 1 to MAX_ACTIONS_PER_REQUEST objects with a type. */
export function validActions(value: unknown): value is Action[] {
  return Array.isArray(value) && value.length >= 1 && value.length <= MAX_ACTIONS_PER_REQUEST && value.every(isAction)
}

/** The signed-in member's authorized browser snapshot, including during a test-only member switch. */
export function personalize(state: DemoState, personId: string, ownerId: string = personId, compact = false): DemoState {
  return memberView(state, personId, ownerId, compact)
}

/** Whether `personId` is a seat an invite may claim: a current officer in the club's record. */
export function claimableSeat(state: DemoState, personId: string): boolean {
  const person = state.people.find(p => p.id === personId)
  return Boolean(person && isOfficer(person))
}

/**
 * Whether an account with this verified sign-in email may claim `personId` through the club-wide invite (owner decision O-1,
 * 2026-12-15). A seat saved with a real operational email needs the same address (trimmed, any case); a seat saved without one,
 * or with a reserved example address, stays first-come.
 */
export function seatEmailMatches(state: DemoState, personId: string, verifiedEmail: string | null | undefined): boolean {
  const saved = operationalEmail(state.people.find(p => p.id === personId)?.email)
  return !saved || verifiedEmail?.trim().toLowerCase() === saved
}

export type NewClub = { ok: true; state: DemoState; personId: string; name: string; invite: string } | { ok: false }

/**
 * Build a brand-new club from the founder onboarding's completeSetup action, on a fresh starting record dated today.
 * Nothing from the browser's own saved club is used (Juanxi, 2026-12-03: every account starts fresh).
 */
export function newClub(request: CreateRequest | undefined, today: string): NewClub {
  const action = request?.action
  if (!isAction(action) || action.type !== "completeSetup") return { ok: false }
  const start = seedDemo(today, "v2")
  let state: DemoState
  // A real club starts with its own data only: no fictional sample scenario.
  try {
    state = reducer(start, { ...action, draft: { ...action.draft, people: action.draft.people.map(cleanSetupPerson) }, sample: false })
  } catch { return { ok: false } }
  if (state === start || !state.org.setupCompletedOn) return { ok: false }
  const name = state.org.name.trim()
  if (!name || !/^[a-f0-9-]{36}$/i.test(state.org.inviteCode ?? "")) return { ok: false }
  // Its own id and no sample school, and no sample contact detail from an older browser's draft (src/data/newClub.ts).
  state = { ...withOwnClubIdentity(state), people: newClubPeople(state.people) }
  return { ok: true, state, personId: state.viewerId, name, invite: state.org.inviteCode }
}

