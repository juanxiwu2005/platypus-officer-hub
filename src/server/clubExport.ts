import { canSeeContact } from "../data/crm"
import { cheersOf, isInCheer } from "../data/cheers"
import { isPresidentAs } from "../data/capabilities"
import type { DemoState, Node, Person, RoleHandoff } from "../data/types"
import { withoutEditedText } from "../reminders/digest"
import type { TaskAttachment, TaskWork } from "../taskDetails/contracts"
import { projectNode } from "../taskDetails/memberWork"
import type { ClubRow } from "./handler"
import { withoutMutationReceipts } from "./mutations"
import { CLUB_EXPORT_FORMAT, CLUB_EXPORT_VERSION, type ClubExportRecords, type ClubHistoryPage } from "./clubExportContracts"

/**
 * Settings > My preferences > Export my data, for a club lead in server mode (Preview 24, 2026-12-12): a backup of the whole club,
 * built on the server from the stored club record, so it does not depend on the lead's member projection in the browser.
 *
 * It holds every club-wide record (events, tasks with their status, workflows, Playbook, settings, roles, people with their contact
 * details, reminders, notifications, the activity record, change requests) and the full server change history. It leaves out:
 * secrets (calendar links, the invite code, the link-signing key, signed access grants and the signed task links in saved reminder
 * emails and nudges, mutation receipts), file contents (names
 * and sizes stay; files download from their task), and what the app keeps private to another member even from leads (their
 * unsent task drafts and private target-change notes, their About Me answers, cheers and cheer notes they were not part of, their
 * Playbook reads and "ask a person" questions, their learning progress, and president-only handover reviews for a vice president).
 */

export const OMITTED = "[omitted]"

const PRIVATE_ANSWERS = ["careerGoal", "interests", "expectations"] as const

function withoutFileContents<T extends TaskAttachment | { dataUrl?: string }>(file: T): T {
  if (!file || typeof file !== "object" || !("dataUrl" in file)) return file
  const { dataUrl: _content, ...rest } = file
  void _content
  return { ...rest, contentOmitted: true } as unknown as T
}

function backupNode(node: Node, exporterId: string): Node {
  const shown = projectNode(node, exporterId, "club")
  const work = shown.taskWork as TaskWork | undefined
  if (!work || !Array.isArray(work.files) || !work.files.length) return shown
  return { ...shown, taskWork: { ...work, files: work.files.map(withoutFileContents) } }
}

function backupPerson(person: Person, exporterId: string): Person {
  if (!person || typeof person !== "object") return person
  let next: Person = person.calendarLink ? { ...person, calendarLink: OMITTED } : person
  if (person.id !== exporterId) {
    next = { ...next }
    for (const key of PRIVATE_ANSWERS) delete (next as Partial<Person>)[key]
  }
  return next
}

/**
 * A signed task link (`<grant id>.<64-hex signature>`, src/reminders/taskAccess.ts and src/lib/officerLinks.ts) opens a task
 * without signing in, and reminder emails, digests and nudges keep a copy of theirs. The signature is cut from every string.
 */
const SIGNED_TOKEN = /([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})(\.|%2E)[0-9a-f]{64}(?![0-9a-f])/gi

export function withoutSignedLinks<T>(value: T): T {
  if (typeof value === "string") return value.replace(SIGNED_TOKEN, `$1.${OMITTED}`) as T
  if (Array.isArray(value)) return value.map(withoutSignedLinks) as T
  if (value && typeof value === "object") {
    return Object.fromEntries(Object.entries(value).map(([key, entry]) => [key, withoutSignedLinks(entry)])) as T
  }
  return value
}

function handoverRecord<T extends RoleHandoff>(record: T, exporterId: string, president: boolean): T {
  if (president || record.incomingId === exporterId || record.reviews === undefined) return record
  const { reviews: _reviews, ...shared } = record
  void _reviews
  return shared as T
}

/** The stored club record as a lead's backup: everything club-wide, nothing secret, nothing private to another member. */
export function clubBackupState(stored: DemoState, exporterId: string): Record<string, unknown> {
  const state = withoutEditedText(withoutMutationReceipts(stored))
  const viewer = { ...state, viewerId: exporterId }
  const president = isPresidentAs(viewer)
  const book = state.cheers && cheersOf(state)
  const shownCheers = book ? book.cheers.filter(cheer => isInCheer(cheer, exporterId)) : []
  const cheerIds = new Set(shownCheers.map(cheer => cheer.id))
  const contacts = state.contacts.filter(contact => canSeeContact(viewer, contact))
  const contactIds = new Set(contacts.map(contact => contact.id))
  const {
    demoLinkKey: _key, memberSnapshot: _member, memberReadScope: _scope, weeklyRecognition: _weekly, handoverLearningSummary: _summary,
    presidentHandoffReviews, ...rest
  } = state
  void _key; void _member; void _scope; void _weekly; void _summary
  const { inviteCode: _invite, ...org } = state.org
  void _invite
  const workspace = org.workspace && {
    ...org.workspace,
    ...(org.workspace.calendarUrl ? { calendarUrl: OMITTED } : {}),
    files: Array.isArray(org.workspace.files) ? org.workspace.files.map(withoutFileContents) : [],
  }
  const playbook = state.playbook && {
    ...state.playbook,
    ...(state.playbook.reads ? { reads: state.playbook.reads[exporterId] ? { [exporterId]: state.playbook.reads[exporterId] } : {} } : {}),
    ...(state.playbook.asked ? { asked: state.playbook.asked.filter(question => question.askedBy === exporterId) } : {}),
  }
  const deleted = state.deletedEvent
  return withoutSignedLinks({
    ...rest,
    org: { ...org, ...(workspace ? { workspace } : {}) },
    people: state.people.map(person => backupPerson(person, exporterId)),
    nodes: state.nodes.map(node => backupNode(node, exporterId)),
    contacts,
    interactions: state.interactions.filter(entry => !entry.contactId || contactIds.has(entry.contactId)),
    notifications: state.notifications.filter(notice => notice.recipientId === exporterId || notice.kind !== "cheer"
      || (notice.cheerId !== undefined && cheerIds.has(notice.cheerId))),
    handoffRoles: state.handoffRoles.map(record => handoverRecord(record, exporterId, president)),
    ...(state.handoffHistory ? { handoffHistory: state.handoffHistory.map(record => handoverRecord(record, exporterId, president)) } : {}),
    ...(president && presidentHandoffReviews ? { presidentHandoffReviews } : {}),
    officerGrants: state.officerGrants.map(grant => ({ ...grant, signature: OMITTED })),
    ...(state.taskAccessGrants ? { taskAccessGrants: state.taskAccessGrants.map(grant => ({ ...grant, signature: OMITTED })) } : {}),
    ...(deleted ? { deletedEvent: {
      ...deleted, nodes: deleted.nodes.map(node => backupNode(node, exporterId)),
      linkedTasks: deleted.linkedTasks.map(node => backupNode(node, exporterId)),
    } } : {}),
    ...(playbook ? { playbook } : {}),
    ...(book ? { cheers: { ...book, cheers: shownCheers, ...(book.weeklyLineDismissed
      ? { weeklyLineDismissed: book.weeklyLineDismissed[exporterId] ? { [exporterId]: book.weeklyLineDismissed[exporterId] } : {} } : {}) } } : {}),
    ...(state.learning ? { learning: state.learning[exporterId] ? { [exporterId]: state.learning[exporterId] } : {} } : {}),
    // An assistant change keeps the tasks and contacts it touched for Undo: shown as the tasks and contacts above are.
    changeSets: state.changeSets.map(change => change.before ? { ...change, before: {
      ...change.before,
      nodes: change.before.nodes.map(node => backupNode(node, exporterId)),
      contacts: change.before.contacts.filter(contact => canSeeContact(viewer, contact)),
    } } : change),
  })
}

/** The club part of a lead's backup. The browser adds the history pages after the first, and the lead's own personal export. */
export function buildClubExport(row: Pick<ClubRow, "id" | "name" | "version" | "timezone" | "is_test">, state: DemoState, exporterId: string,
  records: ClubExportRecords | null, history: ClubHistoryPage | null, at: number) {
  return {
    format: CLUB_EXPORT_FORMAT,
    formatVersion: CLUB_EXPORT_VERSION,
    exportedAt: new Date(at).toISOString(),
    exportedBy: exporterId,
    club: {
      id: row.id, name: state.org.name.trim() || row.name, school: state.org.school, timezone: row.timezone,
      createdAt: records?.createdAt ?? null, isTest: row.is_test ?? null, version: row.version, today: state.today,
    },
    state: clubBackupState(state, exporterId),
    members: records?.members ?? null,
    memberAccountEmails: records?.accountEmails ?? false,
    history: history
      ? { order: "oldest first", complete: history.next === null, entries: history.entries, next: history.next }
      : { order: "oldest first", complete: false, entries: [], next: null, unavailable: true },
    omitted: [
      "Calendar links, the invite code, the link-signing key, signed access grants (also inside saved reminder emails) and save receipts.",
      "File contents: each file keeps its name and size; download it from its task.",
      "What stays private to another member: unsent task drafts, private notes on target-date changes, About Me answers, cheers they did not include you in, Playbook reads and asked questions, and learning progress.",
      ...(isPresidentAs({ ...state, viewerId: exporterId }) ? [] : ["Handover reviews only the president may read."]),
    ],
  }
}
