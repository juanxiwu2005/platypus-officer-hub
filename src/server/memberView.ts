import { can, isLead, isOfficer, isPresidentAs } from "../data/capabilities"
import { cheersOf, isInCheer } from "../data/cheers"
import { weeklyLine } from "../data/cheerViews"
import { canSeeContact } from "../data/crm"
import { canReviewExtension } from "../data/taskWorkflow"
import { DEFAULT_ORG_SETTINGS } from "../data/settingsDefaults"
import type { DemoState, Event, Node, Person, Role, RoleHandoff } from "../data/types"
import { DEFAULT_PERSONAL_BUFFER } from "../engine/schedule"
import { handoverLearning, mayManageHandover, successorJoined, visibleHandoverRoleIds } from "../lib/handoverSteps"
import { formerTask, incomingTask, projectNode } from "../taskDetails/memberWork"

function directoryPerson(person: Person, directory: boolean, availability: boolean, editRoles: boolean, reminders: boolean, accountDirectory: boolean): Person {
  return {
    id: person.id, name: person.name, roleId: person.roleId,
    email: directory ? person.email : "", phone: directory ? person.phone : "",
    ...(accountDirectory && !person.leftOn && !person.incomingFor && person.accountEmail ? { accountEmail: person.accountEmail } : {}),
    ...(editRoles && person.asuId !== undefined ? { asuId: person.asuId } : {}),
    channels: reminders ? person.channels.slice(0, 1) : ["email"], remindAt: "morning",
    ...(reminders ? { latestStartReminderDelay: person.latestStartReminderDelay } : {}),
    careerGoal: "", interests: "", expectations: "", busyWeeks: [],
    personalBufferDays: DEFAULT_PERSONAL_BUFFER, personalBufferEnabled: false,
    freeSlots: availability ? person.freeSlots : [],
    ...(availability ? { availabilityOverrides: person.availabilityOverrides, weeklyAvailabilityHistory: person.weeklyAvailabilityHistory } : {}),
    leftOn: person.leftOn, incomingFor: person.incomingFor,
    setupCompletedOn: directory ? person.setupCompletedOn : null,
    ...(editRoles ? { invitedOn: person.invitedOn, invitationConfirmedOn: person.invitationConfirmedOn } : {}),
  }
}

function roleView(role: Role, showNotes: boolean, showDuties: boolean): Role {
  return {
    id: role.id, displayName: role.displayName, fn: role.fn, holderId: role.holderId,
    ...(showDuties ? { reportsToId: role.reportsToId, duties: role.duties, formerNames: role.formerNames, renamedOn: role.renamedOn } : {}),
    ...(showNotes ? { startNotes: role.startNotes } : {}),
  }
}

function incomingEvent(event: Event): Event {
  return {
    id: event.id, name: event.name, date: event.date, type: event.type, headcount: event.headcount, venue: event.venue,
    food: event.food, funding: event.funding, speaker: event.speaker, goalId: null, playbookId: "",
    archived: event.archived, cancelledOn: event.cancelledOn,
  }
}

function formerNodes(state: DemoState, personId: string, leftOn: string, includePrivate: boolean, compact: boolean): Node[] {
  const completions = new Map(state.contributions.flatMap(entry => entry.personId === personId && entry.completedOn && entry.completedOn <= leftOn ? [[entry.nodeId, entry.completedOn] as const] : []))
  return state.nodes.flatMap(node => {
    const ownedCompletion = node.ownerId === personId && node.status === "done" && node.completedOn && node.completedOn <= leftOn ? node.completedOn : undefined
    return formerTask(node, personId, leftOn, completions.get(node.id) ?? ownedCompletion, includePrivate, compact) ?? []
  })
}

function formerHandover(record: RoleHandoff): RoleHandoff {
  return {
    roleId: record.roleId, outgoingId: record.outgoingId, incomingId: record.incomingId,
    completed: true, completedOn: record.completedOn, confirmed: record.confirmed, approved: record.approved,
    reviewed: record.reviewed, checks: [], interview: [], entries: [], sources: [], fingerprint: "", source: "", model: null,
  }
}

function handoverView(record: RoleHandoff, viewer: DemoState, allowInvite = false): RoleHandoff {
  const { inviteCode, incomingJoined: _joined, ...rest } = record
  void _joined
  const manages = !record.completed && mayManageHandover(viewer, record.roleId)
  // A manager learns only whether the new next officer has joined (their Undo goes away), never the account behind it.
  const projected = manages && successorJoined(viewer, record.roleId) ? { ...rest, incomingJoined: true } : rest
  const view = inviteCode && allowInvite && manages ? { ...projected, inviteCode } : projected
  // The former day 7/30 questionnaire was visible to the President and successor only.
  if (viewer.viewerId === record.incomingId || isPresidentAs(viewer)) return view
  const { reviews: _reviews, ...shared } = view
  void _reviews
  return shared
}

/** Allowlisted browser state. Only the server reducer gets the unprojected versioned club record. */
export function memberView(state: DemoState, personId: string, ownerId = personId, compact = false): DemoState {
  const viewer: DemoState = { ...state, viewerId: personId, memberSnapshot: true }
  const person = state.people.find(p => p.id === personId)
  const pending = person?.accountSetup === "member"
  const active = !!person && !pending && isOfficer(person)
  const leftOn = person?.leftOn ?? ""
  const former = !person || !!leftOn
  const reminders = active && can(viewer, "reminders.edit")
  const reports = active && can(viewer, "reports.review")
  const editRoles = active && can(viewer, "roles.edit")
  const approver = active && can(viewer, "changes.approve")
  const privateId = personId === ownerId ? ownerId : null
  const open = active || former || pending ? [] : state.nodes.filter(node => node.status !== "done")
  const openIds = new Set(open.map(node => node.id))
  const nodes = active ? state.nodes.map(node => projectNode(node, privateId, "club", compact))
    : former ? formerNodes(state, personId, leftOn, privateId !== null, compact) : open.map(node => incomingTask(node, privateId, openIds, compact))
  const eventIds = new Set(open.map(node => node.eventId))
  const contacts = active ? state.contacts.filter(contact => canSeeContact(viewer, contact)) : []
  const contactIds = new Set(contacts.map(contact => contact.id))
  const visibleRoles = new Set(visibleHandoverRoleIds(viewer))
  const participated = (record: RoleHandoff) => record.outgoingId === personId || record.incomingId === personId
  const pastHandover = (record: RoleHandoff) => participated(record) && record.completed && (!record.completedOn || record.completedOn <= leftOn)
  const onRecord = (on: string) => !former || on <= leftOn
  const handoffRoles = state.handoffRoles.filter(record => pending ? !record.completed && record.incomingId === personId
    : former ? pastHandover(record) : visibleRoles.has(record.roleId))
  const learnerIds = new Set(pending ? [] : handoffRoles.flatMap(record => record.incomingId && !record.completed && record.incomingId !== privateId ? [record.incomingId] : []))
  const protocols = active ? state.protocolLog.filter(entry => reminders || entry.recipientIds.includes(personId)) : []
  const caseIds = new Set(protocols.map(entry => entry.caseId))
  const scopedNotice = (notice: { recipientId: string; createdOn: string }) => !pending && notice.recipientId === personId && onRecord(notice.createdOn)
  const runtime = active ? state.reminderRuntime : undefined
  const deleted = active && (state.deletedEvent?.by === personId || approver) ? state.deletedEvent : undefined
  const book = state.cheers && cheersOf(state)
  const canInvite = active && (reminders || can(viewer, "invite"))
  return {
    memberSnapshot: true, schemaVersion: state.schemaVersion, today: state.today, viewerId: personId,
    ...(active && isLead(viewer) ? { weeklyRecognition: weeklyLine(state, personId)?.personIds ?? [] } : {}),
    aiEnabled: active && state.aiEnabled,
    org: active ? {
      ...state.org, inviteCode: canInvite ? state.org.inviteCode : "",
      workspace: { ...state.org.workspace, files: [] },
    } : {
      id: state.org.id, name: state.org.name, school: state.org.school, mission: former ? "" : state.org.mission, goals: [],
      settings: { ...DEFAULT_ORG_SETTINGS, permissions: {} }, setupCompletedOn: state.org.setupCompletedOn, inviteCode: "",
      workspace: { calendarUrl: "", driveLink: "", planningNotes: "", files: [], messaging: "email" },
      handoverReadings: pending ? undefined : former ? state.org.handoverReadings?.filter(reading => reading.kind === "school") : state.org.handoverReadings,
    },
    roles: state.roles.map(role => pending ? { ...roleView(role, false, false), reportsToId: role.reportsToId }
      : roleView(role, !former && visibleRoles.has(role.id), active || (!former && visibleRoles.has(role.id)))),
    people: state.people.filter(entry => !pending || entry.id === personId || entry.id === ownerId).map(entry => entry.id === ownerId ? entry : directoryPerson(entry,
      active && (!entry.leftOn || editRoles), active && isOfficer(entry), editRoles, reminders, active && !person?.accountSetup)),
    nodes,
    events: active ? state.events : state.events.filter(event => eventIds.has(event.id)).map(incomingEvent),
    nudges: reminders ? state.nudges : [],
    contributions: pending ? [] : state.contributions.filter(entry => entry.personId === privateId && (!former || !!entry.completedOn && onRecord(entry.completedOn))),
    contacts,
    organizations: active ? state.organizations : [],
    interactions: active ? state.interactions.filter(entry => !entry.contactId || contactIds.has(entry.contactId)) : [],
    funding: active ? state.funding : [],
    handoff: !pending && !former && state.handoff ? { ...state.handoff, roleIds: state.handoff.roleIds.filter(id => visibleRoles.has(id)) } : null,
    handoffRoles: handoffRoles.map(record => pending ? { ...formerHandover(record), completed: false }
      : former ? formerHandover(record) : handoverView(record, viewer, personId === ownerId)),
    ...(!pending && state.handoffHistory ? { handoffHistory: state.handoffHistory.filter(record => former ? pastHandover(record) : participated(record) || isPresidentAs(viewer))
      .map(record => ({ ...(former ? formerHandover(record) : handoverView(record, viewer)), season: record.season })) } : {}),
    ...(privateId && isPresidentAs(viewer) && state.presidentHandoffReviews ? { presidentHandoffReviews: state.presidentHandoffReviews } : {}),
    ...(learnerIds.size ? { handoverLearningSummary: Object.fromEntries([...learnerIds].map(id => [id, handoverLearning(state, id)])) } : {}),
    ...(!pending && state.playbook ? { playbook: {
      ...state.playbook,
      ...(state.playbook.reads ? { reads: state.playbook.reads[personId] ? { [personId]: state.playbook.reads[personId] } : {} } : {}),
      ...(state.playbook.asked ? { asked: state.playbook.asked.filter(question => question.askedBy === personId) } : {}),
      ...(state.playbook.reports ? { reports: state.playbook.reports.filter(report => reports || report.by === personId) } : {}),
    } } : {}),
    roleTerms: active ? state.roleTerms : state.roleTerms.filter(term => term.personId === personId && (!former || term.status === "former")),
    archivedRoles: active ? state.archivedRoles.map(role => ({ ...roleView(role, visibleRoles.has(role.id) || isPresidentAs(viewer), true), archivedOn: role.archivedOn, closedInto: role.closedInto })) : [],
    feedback: pending ? [] : state.feedback.filter(entry => (reports || entry.reportedBy === personId) && onRecord(entry.on)),
    changeSets: active ? state.changeSets.filter(change => change.by === personId || approver).map(change => change.before ? {
      ...change, before: { nodes: change.before.nodes.map(node => projectNode(node, privateId, "club", compact)), contacts: change.before.contacts.filter(contact => canSeeContact(viewer, contact)) },
    } : change) : [],
    extensionRequests: active ? state.extensionRequests.filter(request => request.ownerId === personId || request.requestedBy === personId || request.reviewedBy === personId || canReviewExtension(viewer, request)) : [],
    notifications: state.notifications.filter(scopedNotice),
    ...(deleted ? { deletedEvent: {
      ...deleted, nodes: deleted.nodes.map(node => projectNode(node, privateId, "club", compact)),
      linkedTasks: deleted.linkedTasks.map(node => projectNode(node, privateId, "club", compact)), notifications: deleted.notifications.filter(scopedNotice),
    } } : {}),
    ...(!pending && state.taskEmails ? { taskEmails: state.taskEmails.filter(mail => (mail.toId === personId || mail.fromId === personId) && onRecord(mail.sentOn)) } : {}),
    silenceCases: active ? state.silenceCases.filter(entry => reminders || entry.ownerId === personId || caseIds.has(entry.id)) : [],
    protocolLog: protocols,
    officerGrants: active ? state.officerGrants.filter(grant => grant.ownerId === personId) : [],
    ...(active && state.taskAccessGrants ? { taskAccessGrants: state.taskAccessGrants.filter(grant => grant.recipientId === personId) } : {}),
    // The same value still namespaces existing drafts and signs legacy simulated links.
    demoLinkKey: state.demoLinkKey,
    ...(runtime ? { reminderRuntime: reminders ? runtime : {
      ...runtime,
      updates: runtime.updates.filter(entry => entry.ownerId === personId || entry.actorId === personId),
      deliveries: runtime.deliveries.filter(entry => entry.recipientId === personId),
      waitingRequests: runtime.waitingRequests.filter(request => request.ownerId === personId || request.recipientId === personId),
      ...(runtime.digests ? { digests: runtime.digests.filter(digest => digest.recipientId === personId) } : {}),
    } } : {}),
    ...(!pending && book ? { cheers: {
      cheers: book.cheers.filter(cheer => isInCheer(cheer, personId) && onRecord(cheer.on)).map(cheer => ({
        ...cheer, seenBy: cheer.seenBy.filter(id => id === personId),
      })),
      ...(book.weeklyLineDismissed?.[personId] ? { weeklyLineDismissed: { [personId]: book.weeklyLineDismissed[personId] } } : {}),
    } } : {}),
    ...(!pending && state.learning ? { learning: privateId && state.learning[privateId] ? { [privateId]: state.learning[privateId] } : {} } : {}),
  }
}
