import { can, isLead, isOfficer, isPresidentAs } from "../data/capabilities"
import { cheersOf, isInCheer } from "../data/cheers"
import { weeklyLine } from "../data/cheerViews"
import { canSeeContact } from "../data/crm"
import { canReviewExtension } from "../data/taskWorkflow"
import { DEFAULT_ORG_SETTINGS } from "../data/settingsDefaults"
import type { DemoState, Event, Node, Person, Role, RoleHandoff } from "../data/types"
import { DEFAULT_PERSONAL_BUFFER } from "../engine/schedule"
import { handoverLearning, visibleHandoverRoleIds } from "../lib/handoverSteps"
import { formerTask, incomingTask, projectNode } from "../taskDetails/memberWork"

function directoryPerson(person: Person, directory: boolean, availability: boolean, editRoles: boolean, reminders: boolean): Person {
  return {
    id: person.id, name: person.name, roleId: person.roleId,
    email: directory ? person.email : "", phone: directory ? person.phone : "",
    ...(editRoles && person.asuId !== undefined ? { asuId: person.asuId } : {}),
    // Whoever builds reminders sees when each person's daily email goes out (the board says "8:00 AM" or "6:00 PM"); nobody else does.
    channels: reminders ? person.channels.slice(0, 1) : ["email"], remindAt: reminders && person.remindAt === "evening" ? "evening" : "morning",
    // A member's extra days stay private: the server's plan already holds them in each task's saved latest start, which every view
    // shows (memberSchedule.ts). Whoever builds reminders also gets them, so a plan recomputed in their browser matches the server's.
    // The older latest-start reminder delay is no longer read by any reminder (2026-12-12), so it is not sent to anyone else.
    ...(reminders ? { daysEarly: person.daysEarly } : {}),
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
  const leftOn = person?.leftOn ?? ""
  const former = !person || !!leftOn
  const reminders = active && can(viewer, "reminders.edit")
  const reports = active && can(viewer, "reports.review")
  const editRoles = active && can(viewer, "roles.edit")
  const approver = active && can(viewer, "changes.approve")
  const privateId = personId === ownerId ? ownerId : null
  const open = active || former ? [] : state.nodes.filter(node => node.status !== "done")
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
  const handoffRoles = state.handoffRoles.filter(record => former ? pastHandover(record) : visibleRoles.has(record.roleId))
  const learnerIds = new Set(handoffRoles.flatMap(record => record.incomingId && !record.completed && record.incomingId !== privateId ? [record.incomingId] : []))
  const protocols = active ? state.protocolLog.filter(entry => reminders || entry.recipientIds.includes(personId)) : []
  const caseIds = new Set(protocols.map(entry => entry.caseId))
  const scopedNotice = (notice: { recipientId: string; createdOn: string }) => notice.recipientId === personId && onRecord(notice.createdOn)
  const runtime = active ? state.reminderRuntime : undefined
  const deleted = active && (state.deletedEvent?.by === personId || approver) ? state.deletedEvent : undefined
  const book = state.cheers && cheersOf(state)
  const canInvite = active && (reminders || can(viewer, "invite"))
  return {
    memberSnapshot: true, schemaVersion: state.schemaVersion, today: state.today, viewerId: personId,
    ...(isLead(viewer) ? { weeklyRecognition: weeklyLine(state, personId)?.personIds ?? [] } : {}),
    aiEnabled: active && state.aiEnabled,
    org: active ? {
      ...state.org, inviteCode: canInvite ? state.org.inviteCode : "",
      workspace: { ...state.org.workspace, files: [] },
    } : {
      id: state.org.id, name: state.org.name, school: state.org.school, mission: former ? "" : state.org.mission, goals: [],
      settings: { ...DEFAULT_ORG_SETTINGS, permissions: {} }, setupCompletedOn: state.org.setupCompletedOn, inviteCode: "",
      workspace: { calendarUrl: "", driveLink: "", planningNotes: "", files: [], messaging: "email" },
      handoverReadings: former ? state.org.handoverReadings?.filter(reading => reading.kind === "school") : state.org.handoverReadings,
    },
    roles: state.roles.map(role => roleView(role, !former && visibleRoles.has(role.id), active || (!former && visibleRoles.has(role.id)))),
    people: state.people.map(entry => entry.id === ownerId ? entry : directoryPerson(entry,
      active && (!entry.leftOn || editRoles), active && isOfficer(entry), editRoles, reminders)),
    nodes,
    events: active ? state.events : state.events.filter(event => eventIds.has(event.id)).map(incomingEvent),
    nudges: reminders ? state.nudges : [],
    contributions: state.contributions.filter(entry => entry.personId === privateId && (!former || !!entry.completedOn && onRecord(entry.completedOn))),
    contacts,
    organizations: active ? state.organizations : [],
    interactions: active ? state.interactions.filter(entry => !entry.contactId || contactIds.has(entry.contactId)) : [],
    funding: active ? state.funding : [],
    handoff: !former && state.handoff ? { ...state.handoff, roleIds: state.handoff.roleIds.filter(id => visibleRoles.has(id)) } : null,
    handoffRoles: handoffRoles.map(record => former ? formerHandover(record) : handoverView(record, viewer)),
    ...(state.handoffHistory ? { handoffHistory: state.handoffHistory.filter(record => former ? pastHandover(record) : participated(record) || isPresidentAs(viewer))
      .map(record => ({ ...(former ? formerHandover(record) : handoverView(record, viewer)), season: record.season })) } : {}),
    ...(privateId && isPresidentAs(viewer) && state.presidentHandoffReviews ? { presidentHandoffReviews: state.presidentHandoffReviews } : {}),
    ...(learnerIds.size ? { handoverLearningSummary: Object.fromEntries([...learnerIds].map(id => [id, handoverLearning(state, id)])) } : {}),
    ...(state.playbook ? { playbook: {
      ...state.playbook,
      ...(state.playbook.reads ? { reads: state.playbook.reads[personId] ? { [personId]: state.playbook.reads[personId] } : {} } : {}),
      ...(state.playbook.asked ? { asked: state.playbook.asked.filter(question => question.askedBy === personId) } : {}),
      ...(state.playbook.reports ? { reports: state.playbook.reports.filter(report => reports || report.by === personId) } : {}),
    } } : {}),
    roleTerms: active ? state.roleTerms : state.roleTerms.filter(term => term.personId === personId && (!former || term.status === "former")),
    archivedRoles: active ? state.archivedRoles.map(role => ({ ...roleView(role, visibleRoles.has(role.id) || isPresidentAs(viewer), true), archivedOn: role.archivedOn, closedInto: role.closedInto })) : [],
    feedback: state.feedback.filter(entry => (reports || entry.reportedBy === personId) && onRecord(entry.on)),
    changeSets: active ? state.changeSets.filter(change => change.by === personId || approver).map(change => change.before ? {
      ...change, before: { nodes: change.before.nodes.map(node => projectNode(node, privateId, "club", compact)), contacts: change.before.contacts.filter(contact => canSeeContact(viewer, contact)) },
    } : change) : [],
    extensionRequests: active ? state.extensionRequests.filter(request => request.ownerId === personId || request.requestedBy === personId || request.reviewedBy === personId || canReviewExtension(viewer, request)) : [],
    notifications: state.notifications.filter(scopedNotice),
    ...(deleted ? { deletedEvent: {
      ...deleted, nodes: deleted.nodes.map(node => projectNode(node, privateId, "club", compact)),
      linkedTasks: deleted.linkedTasks.map(node => projectNode(node, privateId, "club", compact)), notifications: deleted.notifications.filter(scopedNotice),
    } } : {}),
    // Whoever builds reminders sees every assignment email record (ids and dates only, no address): the reminder plan skips the
    // "task created" email when the owner already had one, and the plan in their browser must match the server's.
    ...(state.taskEmails ? { taskEmails: state.taskEmails.filter(mail => (reminders || mail.toId === personId || mail.fromId === personId) && onRecord(mail.sentOn)) } : {}),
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
    ...(book ? { cheers: {
      cheers: book.cheers.filter(cheer => isInCheer(cheer, personId) && onRecord(cheer.on)).map(cheer => ({
        ...cheer, seenBy: cheer.seenBy.filter(id => id === personId),
      })),
      ...(book.weeklyLineDismissed?.[personId] ? { weeklyLineDismissed: { [personId]: book.weeklyLineDismissed[personId] } } : {}),
    } } : {}),
    ...(state.reminderMarks?.[personId] ? { reminderMarks: { [personId]: state.reminderMarks[personId] } } : {}),
    ...(state.learning ? { learning: privateId && state.learning[privateId] ? { [privateId]: state.learning[privateId] } : {} } : {}),
  }
}
