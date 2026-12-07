import { can, isLead, isOfficer, isPresidentAs } from "../data/capabilities"
import { cheersOf, isInCheer } from "../data/cheers"
import { weeklyLine } from "../data/cheerViews"
import { canSeeContact } from "../data/crm"
import { canReviewExtension } from "../data/taskWorkflow"
import type { DemoState, Event, Person, Role, RoleHandoff } from "../data/types"
import { DEFAULT_PERSONAL_BUFFER } from "../engine/schedule"
import { handoverLearning, visibleHandoverRoleIds } from "../lib/handoverSteps"
import { projectNode } from "../taskDetails/memberWork"

function directoryPerson(person: Person, directory: boolean, availability: boolean, editRoles: boolean, reminders: boolean): Person {
  return {
    id: person.id, name: person.name, roleId: person.roleId,
    email: directory ? person.email : "", phone: directory ? person.phone : "",
    ...(editRoles && person.asuId !== undefined ? { asuId: person.asuId } : {}),
    channels: reminders ? person.channels.slice(0, 1) : ["email"], remindAt: "morning",
    ...(reminders ? { latestStartReminderDelay: person.latestStartReminderDelay } : {}),
    careerGoal: "", interests: "", expectations: "", busyWeeks: [],
    personalBufferDays: DEFAULT_PERSONAL_BUFFER, personalBufferEnabled: false,
    freeSlots: availability ? person.freeSlots : [],
    ...(availability ? { availabilityOverrides: person.availabilityOverrides, weeklyAvailabilityHistory: person.weeklyAvailabilityHistory } : {}),
    leftOn: person.leftOn, incomingFor: person.incomingFor,
    setupCompletedOn: person.setupCompletedOn,
    invitedOn: person.invitedOn, invitationConfirmedOn: person.invitationConfirmedOn,
  }
}

function roleView<T extends Role>(role: T, showNotes: boolean): T {
  if (showNotes) return role
  const { startNotes: _notes, ...shared } = role
  void _notes
  return shared as T
}

function formerEvent(event: Event): Event {
  return {
    id: event.id, name: event.name, date: event.date, type: event.type, headcount: event.headcount, venue: event.venue,
    food: event.food, funding: event.funding, speaker: event.speaker, goalId: null, playbookId: event.playbookId,
    archived: event.archived, cancelledOn: event.cancelledOn,
  }
}

function handoverView(record: RoleHandoff, viewer: DemoState): RoleHandoff {
  // The former day 7/30 questionnaire was visible to the President and successor only.
  if (viewer.viewerId === record.incomingId || isPresidentAs(viewer)) return record
  const { reviews: _reviews, ...shared } = record
  void _reviews
  return shared
}

/** Allowlisted browser state. Only the server reducer gets the unprojected versioned club record. */
export function memberView(state: DemoState, personId: string, ownerId = personId, compact = false): DemoState {
  const viewer = { ...state, viewerId: personId }
  const person = state.people.find(p => p.id === personId)
  const active = !!person && isOfficer(person)
  const former = !person || !!person.leftOn
  const reminders = active && can(viewer, "reminders.edit")
  const reports = active && can(viewer, "reports.review")
  const editRoles = active && can(viewer, "roles.edit")
  const approver = active && can(viewer, "changes.approve")
  const privateId = personId === ownerId ? ownerId : null
  const nodes = former ? state.nodes.filter(node => node.ownerId === personId || (Array.isArray(node.taskWork?.submissions) && node.taskWork.submissions.some(record => record?.authorId === personId))) : state.nodes
  const eventIds = new Set(nodes.map(node => node.eventId))
  const contacts = former ? [] : state.contacts.filter(contact => canSeeContact(viewer, contact))
  const contactIds = new Set(contacts.map(contact => contact.id))
  const visibleRoles = new Set(visibleHandoverRoleIds(viewer))
  const handoffRoles = state.handoffRoles.filter(record => visibleRoles.has(record.roleId))
  const learnerIds = new Set(handoffRoles.flatMap(record => record.incomingId && !record.completed && record.incomingId !== privateId ? [record.incomingId] : []))
  const protocols = state.protocolLog.filter(entry => reminders || entry.recipientIds.includes(personId))
  const caseIds = new Set(protocols.map(entry => entry.caseId))
  const scopedNotice = (notice: { recipientId: string }) => notice.recipientId === personId
  const runtime = state.reminderRuntime
  const deleted = active && (state.deletedEvent?.by === personId || approver) ? state.deletedEvent : undefined
  const book = state.cheers && cheersOf(state)
  const canInvite = active && (reminders || can(viewer, "invite"))
  return {
    memberSnapshot: true, schemaVersion: state.schemaVersion, today: state.today, viewerId: personId,
    ...(isLead(viewer) ? { weeklyRecognition: weeklyLine(state, personId)?.personIds ?? [] } : {}),
    aiEnabled: !former && state.aiEnabled,
    org: former ? {
      id: state.org.id, name: state.org.name, school: state.org.school, mission: state.org.mission, goals: [],
      settings: { ...state.org.settings, permissions: {} }, setupCompletedOn: state.org.setupCompletedOn, inviteCode: "",
      workspace: { calendarUrl: "", driveLink: "", planningNotes: "", files: [], messaging: state.org.workspace.messaging },
      handoverReadings: state.org.handoverReadings,
    } : {
      ...state.org, inviteCode: canInvite ? state.org.inviteCode : "",
      workspace: { ...state.org.workspace, files: [] },
    },
    roles: state.roles.map(role => roleView(role, visibleRoles.has(role.id))),
    people: state.people.map(entry => entry.id === ownerId ? entry : directoryPerson(entry,
      active && (!entry.leftOn || editRoles), !former && isOfficer(entry), editRoles, reminders)),
    nodes: nodes.map(node => projectNode(node, privateId, former ? "own" : "club", compact)),
    events: former ? state.events.filter(event => eventIds.has(event.id)).map(formerEvent) : state.events,
    nudges: reminders ? state.nudges : [],
    contributions: state.contributions.filter(entry => entry.personId === privateId),
    contacts,
    organizations: former ? [] : state.organizations,
    interactions: former ? [] : state.interactions.filter(entry => !entry.contactId || contactIds.has(entry.contactId)),
    funding: former ? [] : state.funding,
    handoff: state.handoff,
    handoffRoles: handoffRoles.map(record => handoverView(record, viewer)),
    ...(state.handoffHistory ? { handoffHistory: state.handoffHistory.filter(record => record.outgoingId === personId || record.incomingId === personId || isPresidentAs(viewer)).map(record => ({ ...handoverView(record, viewer), season: record.season })) } : {}),
    ...(privateId && isPresidentAs(viewer) && state.presidentHandoffReviews ? { presidentHandoffReviews: state.presidentHandoffReviews } : {}),
    ...(learnerIds.size ? { handoverLearningSummary: Object.fromEntries([...learnerIds].map(id => [id, handoverLearning(state, id)])) } : {}),
    ...(state.playbook ? { playbook: {
      ...state.playbook,
      ...(state.playbook.reads ? { reads: state.playbook.reads[personId] ? { [personId]: state.playbook.reads[personId] } : {} } : {}),
      ...(state.playbook.asked ? { asked: state.playbook.asked.filter(question => question.askedBy === personId) } : {}),
      ...(state.playbook.reports ? { reports: state.playbook.reports.filter(report => reports || report.by === personId) } : {}),
    } } : {}),
    roleTerms: state.roleTerms,
    archivedRoles: state.archivedRoles.map(role => roleView(role, visibleRoles.has(role.id) || isPresidentAs(viewer))),
    feedback: state.feedback.filter(entry => reports || entry.reportedBy === personId),
    changeSets: state.changeSets.filter(change => change.by === personId || approver).map(change => change.before ? {
      ...change, before: { nodes: change.before.nodes.map(node => projectNode(node, privateId, former ? "own" : "club")), contacts: former ? [] : change.before.contacts.filter(contact => canSeeContact(viewer, contact)) },
    } : change),
    extensionRequests: state.extensionRequests.filter(request => request.ownerId === personId || request.requestedBy === personId || request.reviewedBy === personId || canReviewExtension(viewer, request)),
    notifications: state.notifications.filter(scopedNotice),
    ...(deleted ? { deletedEvent: {
      ...deleted, nodes: deleted.nodes.map(node => projectNode(node, privateId, "club")),
      linkedTasks: deleted.linkedTasks.map(node => projectNode(node, privateId, "club")), notifications: deleted.notifications.filter(scopedNotice),
    } } : {}),
    ...(state.taskEmails ? { taskEmails: state.taskEmails.filter(mail => mail.toId === personId || mail.fromId === personId) } : {}),
    silenceCases: state.silenceCases.filter(entry => reminders || entry.ownerId === personId || caseIds.has(entry.id)),
    protocolLog: protocols,
    officerGrants: state.officerGrants.filter(grant => grant.ownerId === personId),
    ...(state.taskAccessGrants ? { taskAccessGrants: state.taskAccessGrants.filter(grant => grant.recipientId === personId) } : {}),
    // The same value still namespaces existing drafts and signs legacy simulated links.
    demoLinkKey: state.demoLinkKey,
    ...(runtime ? { reminderRuntime: reminders ? runtime : {
      ...runtime,
      updates: runtime.updates.filter(entry => entry.ownerId === personId || entry.actorId === personId),
      deliveries: runtime.deliveries.filter(entry => entry.recipientId === personId),
      waitingRequests: runtime.waitingRequests.filter(request => request.ownerId === personId || request.recipientId === personId),
      ...(runtime.digests ? { digests: runtime.digests.filter(digest => digest.recipientId === personId) } : {}),
    } } : {}),
    ...(book ? { cheers: {
      cheers: book.cheers.filter(cheer => isInCheer(cheer, personId)).map(cheer => ({
        ...cheer, seenBy: cheer.seenBy.filter(id => id === personId),
      })),
      ...(book.weeklyLineDismissed?.[personId] ? { weeklyLineDismissed: { [personId]: book.weeklyLineDismissed[personId] } } : {}),
    } } : {}),
    ...(state.learning ? { learning: privateId && state.learning[privateId] ? { [privateId]: state.learning[privateId] } : {} } : {}),
  }
}
