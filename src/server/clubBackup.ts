import { isPresidentAs } from "../data/capabilities"
import { canSeeContact } from "../data/crm"
import type { DemoState, Node, Person } from "../data/types"
import { projectNode } from "../taskDetails/memberWork"
import type { ClubDb, Reply } from "./handler"

export const CLUB_BACKUP_PAGE_SIZE = 200
const UUID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i
const TIMESTAMP = /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{1,6})?(?:Z|\+00:00)$/
type Cursor = { at: string; id: string }
export type BackupAuditRow = { id: string; created_at: string; person_id: string | null; kind: string; detail: Record<string, unknown> }
type Access = Pick<ClubDb, "userFromToken" | "membership" | "loadClub" | "memberClubVersion">
export type BackupAudit = (clubId: string, through: string, cursor: Cursor | null) => Promise<BackupAuditRow[]>

const refused = (status: number, reason: string, message: string): Reply => ({ status, body: { ok: false, reason, message } })
const changed = () => refused(409, "export_changed", "Club data changed during export. Start the backup again.")

function directory(person: Person) {
  const { id, name, roleId, email, phone, leftOn, setupCompletedOn } = person
  return { id, name, roleId, email: person.accountEmail ?? email, phone, leftOn, setupCompletedOn }
}

function sharedTask(node: Node) {
  const { taskWork, ...task } = projectNode(node, null, "club")
  return {
    ...task,
    ...(taskWork ? { taskWork: {
      revision: taskWork.revision,
      submissions: taskWork.submissions,
      files: taskWork.files.map(({ id, name, size }) => ({ id, name, size })),
    } } : {}),
  }
}

export function backupContents(state: DemoState, personId: string) {
  const { id, name, school, mission, goals, settings, workspace, setupCompletedOn, handoverReadings } = state.org
  const { calendarUrl, driveLink, messaging, planningNotes } = workspace
  const own = state.people.find(person => person.id === personId)
  const playbook = state.playbook
  const contacts = state.contacts.filter(contact => canSeeContact({ ...state, viewerId: personId }, contact))
  const contactIds = new Set(contacts.map(contact => contact.id))
  return {
    organization: { id, name, school, mission, goals, settings, setupCompletedOn, handoverReadings, workspace: { calendarUrl, driveLink, messaging, planningNotes } },
    directory: state.people.map(directory),
    preferences: own && {
      channels: own.channels, remindAt: own.remindAt, personalBufferDays: own.personalBufferDays,
      personalBufferEnabled: own.personalBufferEnabled, latestStartExtraWorkdays: own.latestStartExtraWorkdays, freeSlots: own.freeSlots,
    },
    roles: state.roles, roleTerms: state.roleTerms, archivedRoles: state.archivedRoles,
    workflows: {
      active: state.org.eventWorkflow, templates: state.org.workflowTemplates, defaultTemplateId: state.org.defaultWorkflowTemplateId,
      teams: state.org.workflowTeams, roleTeams: state.org.workflowRoleTeams, defaultsByTeam: state.org.workflowPresetTeamIds,
      onboardingChecklist: state.org.onboardingChecklist,
    },
    events: state.events, tasks: state.nodes.map(sharedTask), funding: state.funding,
    contacts, partnerOrganizations: state.organizations,
    contactInteractions: state.interactions.filter(entry => !entry.contactId || contactIds.has(entry.contactId)),
    handoffStatus: state.handoffRoles.map(({ roleId, outgoingId, incomingId, completed, completedOn }) =>
      ({ roleId, outgoingId, incomingId, completed, completedOn })),
    ...(state.deletedEvent ? { lastDeletedEvent: {
      event: state.deletedEvent.event, on: state.deletedEvent.on, tasks: state.deletedEvent.nodes.map(sharedTask),
    } } : {}),
    playbook: playbook && { questions: playbook.questions, answers: playbook.answers, categories: playbook.categories, settings: playbook.settings },
    activity: (state.activity ?? []).filter(event => /^(task|event|reminder|playbook)\./.test(event.kind)),
  }
}

function auditEntry(row: BackupAuditRow) {
  const { from, to, actions } = row.detail ?? {}
  return {
    id: row.id, at: row.created_at, actorSeat: row.person_id, kind: row.kind,
    ...(typeof from === "number" ? { fromVersion: from } : {}),
    ...(typeof to === "number" ? { toVersion: to } : {}),
    ...(Array.isArray(actions) ? { actions: actions.filter((action): action is string => typeof action === "string") } : {}),
  }
}

/** Recheck the real account and its current President seat for each page of the pinned backup. */
export async function handleClubBackup(token: string | null, query: URLSearchParams, db: Access, audit: BackupAudit, now = Date.now()): Promise<Reply> {
  const clubId = query.get("club") ?? ""
  const operation = query.get("op") ?? "snapshot"
  if (!UUID.test(clubId) || query.has("actAs") || !["snapshot", "audit", "verify"].includes(operation)) {
    return refused(400, "invalid", "Choose a valid club backup request.")
  }
  const user = token ? await db.userFromToken(token) : null
  if (!user) return refused(401, "signin", "Sign in to export a club backup.")
  const member = await db.membership(user.id, clubId)
  if (!member) return refused(403, "not_member", "Only the current President can export a club backup.")
  const row = await db.loadClub(clubId)
  if (!row || !isPresidentAs(row.state, member.person_id) || row.state.people.some(person => person.id === member.person_id && person.accountSetup)) {
    return refused(403, "not_allowed", "Only the current President can export a club backup.")
  }
  const through = operation === "snapshot" ? new Date(now).toISOString() : (query.get("through") ?? "")
  if (operation !== "snapshot" && (
    query.get("version") !== String(row.version) || !TIMESTAMP.test(through) || !Number.isFinite(Date.parse(through)) || Date.parse(through) > now
  )) return changed()
  const at = query.get("beforeAt"), id = query.get("beforeId")
  if ((at !== null || id !== null) && (!at || !id || !TIMESTAMP.test(at) || !Number.isFinite(Date.parse(at)) || !UUID.test(id))) {
    return refused(400, "invalid", "The next page of the backup could not be read.")
  }
  const records = operation === "audit" ? await audit(clubId, through, at && id ? { at, id } : null) : []
  const checked = await db.memberClubVersion?.(user.id, clubId)
  if (checked?.person_id !== member.person_id || checked.club.version !== row.version) return changed()
  if (operation === "verify") return { status: 200, body: { ok: true } }
  if (operation === "snapshot") {
    return { status: 200, body: { ok: true, version: row.version, through, contents: backupContents(row.state, member.person_id) } }
  }
  const page = records.slice(0, CLUB_BACKUP_PAGE_SIZE)
  const last = page.at(-1)
  const next = last && records.length > CLUB_BACKUP_PAGE_SIZE ? { at: last.created_at, id: last.id } : null
  return { status: 200, body: { ok: true, records: page.map(auditEntry), next } }
}

export type ClubBackupSnapshot = { ok: true; version: number; through: string; contents: ReturnType<typeof backupContents> }
export type ClubBackupAuditPage = { ok: true; records: ReturnType<typeof auditEntry>[]; next: Cursor | null }
