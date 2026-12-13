// @vitest-environment node
import { describe, expect, it } from "vitest"
import { addContact, logInteraction } from "../data/crm"
import { buildPersonalExport } from "../data/personalExport"
import { seedDemo } from "../data/seed"
import { whyRefused } from "../data/settings"
import type { DemoState, Person } from "../data/types"
import { scheduleForDisplay } from "../engine/memberSchedule"
import { handoverLearning } from "../lib/handoverSteps"
import { buildReminderFacts, reminderPeople } from "../reminders/facts"
import { act, incomingFor, learnedAll, oldSeason, withRecord } from "../test/handoverHelpers"
import { applyForPerson, personalize } from "./core"
import type { LoadResponse } from "./contract"
import { handleClub, type ClubDb } from "./handler"

const day = "2026-12-03"
const clubId = "aaaaaaaa-0000-4000-8000-000000000000"
const fixture = () => {
  let state = seedDemo(day, "v2")
  state = addContact(state, { name: "Private contact", organization: "Test partner", relation: "Partner club", ownerRoleId: "r-fin", cadenceDays: 10, visibility: "leads" })
  const contact = state.contacts.at(-1)!
  state = logInteraction(state, { contactId: contact.id, date: day, kind: "email", summary: "Private CRM update" })
  const room = state.nodes.find(node => node.id === "t-room")!
  return {
    ...state,
    people: state.people.map(person => person.id === "maya" ? {
      ...person, latestStartReminderDelay: 2, channels: ["email", "sms"] as Person["channels"], personalBufferDays: 4, daysEarly: 3,
      expectations: "Private expectations", calendarLink: "Calendar owner only",
    } : person),
    notifications: [
      { id: "mine", recipientId: "sam", text: "Sam inbox", nodeId: room.id, kind: "info", createdOn: day, read: false },
      { id: "theirs", recipientId: "maya", text: "Maya inbox", nodeId: room.id, kind: "info", createdOn: day, read: false },
    ],
    cheers: { cheers: [
      { id: "ch-1", fromId: "maya", toIds: ["alex"], ccIds: ["sam"], points: 100, note: "Cheer copied to Sam", card: "thanks", on: day, seenBy: ["alex"] },
      { id: "ch-2", fromId: "priya", toIds: ["maya"], points: 100, note: "Other private cheer", card: "thanks", on: day, seenBy: [] },
    ] },
    feedback: [
      { id: "fp", outputId: "o", text: "Lead review material", reportedBy: "maya", on: day, resolved: false },
    ],
    nodes: state.nodes.map(node => node.id === room.id ? {
      ...node, ownerId: "maya", latestStart: "2026-12-17", clubDeadline: "2026-12-22",
      taskWork: {
        version: 2, revision: 3,
        files: [{ id: "draft-maya", name: "private.txt", size: 1, blobKey: "other-draft-file" }, { id: "submitted", name: "evidence.txt", size: 1, blobKey: "shared-file" }],
        drafts: [{ authorId: "maya", details: "Private task draft", attachmentIds: ["draft-maya"], savedOn: day }],
        submissions: [{ id: "submission-1", ownerVersion: 0, authorId: "sam", details: "Public team evidence", attachmentIds: ["submitted"], savedOn: day }],
      },
      targetDates: {
        version: 1, revision: 1, changes: [{
          id: "change", actorId: "maya", ownerId: "maya", ownerVersion: 0, on: day, previousDate: null, date: "2026-12-22",
          message: "Private target note", notifiedPersonIds: ["priya"], affectedNodeIds: [],
        }],
      },
    } : node),
    matching: { hidden: "Archived prototype data" },
  } satisfies DemoState
}

const member = (state: DemoState, id: string) => state.people.find(person => person.id === id)!
const load = async (state: DemoState, personId: string) => {
  const db = {
    userFromToken: async () => ({ id: "fictional-account", email: null }),
    membership: async () => ({ club_id: clubId, person_id: personId, is_admin: personId === "alex" }),
    loadClub: async () => ({ id: clubId, name: state.org.name, invite_code: state.org.inviteCode, version: 1, timezone: "America/Phoenix", state }),
  } as unknown as ClubDb
  const result = await handleClub({ op: "load", token: "fictional-token", query: new URLSearchParams({ club: clubId }), now: Date.parse(`${state.today}T18:00:00Z`) }, db)
  if (!("snapshot" in (result.body as LoadResponse))) throw new Error("Expected a club snapshot.")
  return (result.body as Extract<LoadResponse, { snapshot: unknown }>).snapshot.state
}

describe("shared club member snapshot", () => {
  it("returns only this member's notifications, cheer scope, private profiles, and shared submitted work", async () => {
    const state = fixture()
    const view = await load(state, "sam")
    const serialized = JSON.stringify(view)
    for (const secret of ["Maya inbox", "Other private cheer", "Private expectations", "Calendar owner only", "Private contact", "Private CRM update", "Private task draft", "other-draft-file", "Private target note", "Lead review material", "Archived prototype data"]) {
      expect(serialized).not.toContain(secret)
    }
    expect(view.notifications.map(notice => notice.id)).toEqual(["mine"])
    expect(view.cheers?.cheers.map(cheer => [cheer.id, cheer.seenBy])).toEqual([["ch-1", []]])
    expect(view.nodes.find(node => node.id === "t-room")?.taskWork).toMatchObject({ files: [{ id: "submitted" }], drafts: [], submissions: [{ details: "Public team evidence" }] })
    expect(member(view, "maya")).toMatchObject({ personalBufferDays: 1, personalBufferEnabled: false, channels: ["email"], name: "Maya Chen" })
    expect(member(view, "maya")).not.toHaveProperty("asuId")
    expect(member(view, "maya")).not.toHaveProperty("daysEarly")
    // Maya's daily email time (evening) is hers and the reminder builders'; another member reads the default.
    expect([state.people.find(p => p.id === "maya")!.remindAt, member(view, "maya").remindAt]).toEqual(["evening", "morning"])
    expect(scheduleForDisplay(view).nodes["t-room"]).toMatchObject({ latestStart: "2026-12-17", club: "2026-12-22" })
    expect(JSON.stringify(state)).toContain("Private expectations")
  })

  it("keeps the contact visible to its role holder, the recipient's notes, and sender facts within the reminders right", async () => {
    const state = fixture()
    const maya = await load(state, "maya")
    expect(JSON.stringify(maya)).toContain("Private task draft")
    expect(JSON.stringify(maya)).toContain("Private CRM update")
    expect(member(maya, "maya")).toMatchObject({ calendarLink: "Calendar owner only", personalBufferDays: 4 })
    const lead = await load(state, "alex")
    // The president builds reminders, so they need Maya's own early days to send hers on her dates.
    expect(member(lead, "maya").daysEarly).toBe(3)
    // They also see when her daily email goes out, so the board labels it 6:00 PM.
    expect(member(lead, "maya").remindAt).toBe("evening")
    // The older latest-start reminder delay is read by nothing now, so it stays with Maya.
    expect(member(lead, "maya")).not.toHaveProperty("latestStartReminderDelay")
    expect(lead.feedback).toEqual(state.feedback)
    expect(lead.contacts.at(-1)?.name).toBe("Private contact")
    expect(lead.people.find(person => person.id === "maya")?.calendarLink).toBeUndefined()
    expect(buildReminderFacts(lead, "t-room")).toEqual(buildReminderFacts(state, "t-room"))
    // An assignment email that Priya asked for reaches Maya's reminder facts the same way in the lead's view; Sam does not see it.
    const emailed = { ...state, taskEmails: [{ id: "mail:t-room", nodeId: "t-room", toId: "maya", fromId: "priya", sentOn: day, deliveryRequested: true as const, ownerVersion: state.nodes.find(n => n.id === "t-room")!.ownerVersion ?? 0 }] }
    const leadEmailed = await load(emailed, "alex")
    expect(buildReminderFacts(leadEmailed, "t-room")).toEqual(buildReminderFacts(emailed, "t-room"))
    expect(buildReminderFacts(emailed, "t-room")!.announcedByEmail).toBe(true)
    expect((await load(emailed, "sam")).taskEmails ?? []).toEqual([])
    expect(reminderPeople(lead).find(person => person.id === "maya")).toEqual(reminderPeople(state).find(person => person.id === "maya"))
    const rejected = applyForPerson(state, "sam", [{ type: "recordReminderDigests", via: "automatic", context: { orgId: state.org.id, inviteCode: state.org.inviteCode, demoLinkKey: state.demoLinkKey }, digests: [] }])
    expect(rejected.refused).toEqual([0])
  })

  it("keeps calendar links and private profiles scoped to the account when using test View as", () => {
    const state = fixture()
    const view = personalize(state, "maya", "alex")
    expect(view.viewerId).toBe("maya")
    expect(member(view, "maya")).not.toHaveProperty("calendarLink")
    expect(JSON.stringify(view)).not.toContain("Private task draft")
  })

  it("returns a former author only their historical work and own earlier private updates", async () => {
    const state = fixture()
    const departed: DemoState = {
      ...state,
      today: "2026-12-04",
      org: { ...state.org, mission: "Current club mission", handoverReadings: [{ id: "club-23", title: "Current internal guide", kind: "club", url: "https://example.org/current-internal-guide" }] },
      people: state.people.map(person => person.id === "sam" ? { ...person, leftOn: day } : person),
      nodes: state.nodes.map(node => {
        if (node.id !== "t-room") return node
        const work = node.taskWork!
        return {
          ...node,
          title: "Current title after retirement", instructions: "Current private instructions", completionCriteria: "Current requirements",
          draftLink: "https://example.org/current-draft", externalLinks: [{ label: "Current link", url: "https://example.org/current-file" }],
          dependsOn: ["current-relationship"], waitingOn: "Current dependency note",
          taskWork: {
            ...work, revision: 25,
            files: [...work.files, { id: "later-file", name: "later.txt", size: 1, blobKey: "later-file-secret" }],
            drafts: [...work.drafts, { authorId: "sam", details: "Former author draft", attachmentIds: [], savedOn: day }],
            submissions: [...work.submissions, { id: "submission-2", authorId: "maya", ownerVersion: 3, details: "Current owner submitted notes", attachmentIds: ["later-file"], savedOn: "2026-12-04" }],
          },
        }
      }),
      events: state.events.map(event => ({ ...event, name: "Current event title", details: "Current event private details" })),
      notifications: [...state.notifications, { id: "later", nodeId: "t-room", createdOn: "2026-12-04", recipientId: "sam", text: "Current activity notification", kind: "info", read: false }],
      changeSets: [{ id: "before-old", by: "sam", status: "applied", sentence: "Privileged older action context", ops: [], before: { nodes: state.nodes, contacts: state.contacts } }],
    }
    const view = await load(departed, "sam")
    expect(view.org.inviteCode).toBe("")
    expect(view.org.workspace.planningNotes).toBe("")
    expect(view.contacts).toHaveLength(0)
    expect(view.events).toEqual([])
    expect(view.nodes.find(node => node.id === "t-room")).toMatchObject({
      title: "Past task", eventId: null, ownerId: null, dependsOn: [], draftLink: null, waitingOn: null,
      taskWork: { revision: 1, drafts: [], submissions: [{ details: "Public team evidence" }], files: [{ id: "submitted" }] },
    })
    const encoded = JSON.stringify(view)
    for (const name of ["Current title", "Current private", "Current requirements", "current-draft", "current-file", "current-relationship", "Current dependency note", "Former author draft", "Current owner submitted notes", "later-file-secret", "Current event", "Current activity notification", "Privileged older action context", "Current club mission", "current-internal-guide"]) {
      expect(encoded).not.toContain(name)
    }
    expect(member(view, "maya").email).toBe("")
    expect(view.notifications.map(notice => notice.id)).toEqual(["mine"])
    expect(buildPersonalExport(view, "sam", [], 1).taskWork).toMatchObject([{ nodeId: "t-room", work: { submissions: [{ authorId: "sam" }] } }])
  })

  it("keeps earlier completion claims and removes current work that still references a former officer", async () => {
    const state = fixture()
    const example = state.nodes.find(node => node.id === "t-room")!
    state.people = state.people.map(person => person.id === "sam" ? { ...person, leftOn: day } : person)
    state.nodes.push(
      { ...example, taskWork: undefined, id: "historical-claim", title: "Current title with old evidence", ownerId: "maya", status: "in_progress" },
      { ...example, taskWork: undefined, id: "current-owner-link", ownerId: "sam", status: "accepted" },
    )
    state.contributions.push({ personId: "sam", nodeId: "historical-claim", points: 5, onTime: true, completedOn: day })
    const view = await load(state, "sam")
    expect(view.nodes.find(node => node.id === "historical-claim")).toMatchObject({ title: "Past task", ownerId: "sam", completedOn: day })
    expect(view.nodes.some(node => node.id === "current-owner-link")).toBe(false)
    expect(JSON.stringify(view)).not.toContain("Current title with old evidence")
  })

  it("lets the incoming officer read open tasks and their learning without other submissions or operating records", async () => {
    const named = act(oldSeason(fixture()), { kind: "setIncoming", roleId: "r-fin", successor: { kind: "new", name: "Taylor Example" } })
    const incoming = incomingFor(named, "r-fin")!
    const completed = named.nodes.find(node => node.id === "t-room")!
    const state = learnedAll(named, incoming)
    state.nodes = state.nodes.map(node => node.id === completed.id ? {
      ...node, status: "accepted", instructions: "Open handover task instructions",
      draftLink: "https://example.org/incoming-working-draft", externalLinks: [{ label: "Working file", url: "https://example.org/incoming-working-file" }],
    } : node)
    state.nodes.push({ ...completed, id: "other-completed-work", status: "done" })
    state.events = state.events.map(event => ({ ...event, details: "Private event plan for current officers" }))
    const view = await load(state, incoming)
    expect(view.learning?.[incoming].known).toHaveLength(75)
    expect(view.handoffRoles).toMatchObject([{ roleId: "r-fin", incomingId: incoming }])
    expect(view.nodes.find(node => node.id === completed.id)).toMatchObject({ instructions: "Open handover task instructions", draftLink: null, taskWork: { submissions: [], drafts: [], files: [] } })
    expect(view.nodes.some(node => node.id === "other-completed-work")).toBe(false)
    expect(view.contacts).toEqual([])
    expect(view.funding).toEqual([])
    expect(view.org.workflowTemplates).toBeUndefined()
    expect(view.events.some(event => event.details || event.workflowRun || event.budgetItems)).toBe(false)
    expect(JSON.stringify(view)).not.toMatch(/incoming-working|Public team evidence|Private event plan/)
  })

  it("retains private data on role and directory writes from a smaller projection", () => {
    const state = fixture()
    state.org.settings.permissions = { "roles.edit": ["r-mkt"] }
    state.roles = state.roles.map(role => role.id === "r-events" ? { ...role, startNotes: ["Role notes stay on server."] } : role)
    const view = personalize(state, "sam")
    expect(view.roles.find(role => role.id === "r-events")?.startNotes).toBeUndefined()
    const rename = { type: "saveRoles" as const, roles: view.roles.map(role => role.id === "r-events" ? { ...role, displayName: "Program Officer" } : role) }
    expect(whyRefused({ ...state, viewerId: "sam" }, rename)).toBeNull()
    const changed = applyForPerson(state, "sam", [
      rename,
      { type: "saveDirectory", entries: [{ id: "maya", name: "Maya Example" }] },
    ])
    expect(changed.refused).toEqual([])
    expect(changed.state.roles.find(role => role.id === "r-events")).toMatchObject({ displayName: "Program Officer", startNotes: ["Role notes stay on server."] })
    expect(member(changed.state, "maya")).toEqual({ ...member(state, "maya"), name: "Maya Example" })
  })

  it("keeps new plans with the member who drafted them and permits an authorized review", () => {
    const state = fixture()
    const draft = applyForPerson(state, "sam", [{
      type: "draftChanges", changeSet: {
        id: "own-draft", sentence: "Make a normal team task.", status: "pending",
        by: "maya", ops: [{ op: "add_node", title: "Prepare agenda", eventId: null, ownerId: "sam" }],
      },
    }])
    expect(draft.refused).toEqual([])
    expect(personalize(draft.state, "sam").changeSets.at(-1)).toMatchObject({ id: "own-draft", by: "sam" })
    expect(personalize(draft.state, "maya").changeSets.some(change => change.id === "own-draft")).toBe(false)
    expect(personalize(draft.state, "alex").changeSets.at(-1)?.id).toBe("own-draft")
    const reject = { type: "reviewChange" as const, id: "own-draft", index: 0, decision: "rejected" as const }
    expect(applyForPerson(draft.state, "maya", [reject]).refused).toEqual([0])
    expect(applyForPerson(draft.state, "sam", [reject]).refused).toEqual([])
  })

  it("provides learner details to the successor and only progress counts to authorized handover participants", () => {
    const state = act(oldSeason(fixture()), { kind: "setIncoming", roleId: "r-fin", successor: { kind: "new", name: "Taylor Example" } })
    const incoming = incomingFor(state, "r-fin")!
    expect(incoming).toBeTruthy()
    const started = applyForPerson(state, incoming, [{ type: "learnAction", action: { kind: "card", cardId: "c1-01", known: true } }]).state
    const progress = learnedAll(started, incoming)
    const lead = personalize(progress, "alex")
    expect(lead.learning?.[incoming]).toBeUndefined()
    expect(handoverLearning(lead, incoming)).toMatchObject({ read: 6, cards: 75 })
    expect(personalize(progress, incoming).learning?.[incoming].known).toHaveLength(75)
    const unrelated = personalize(withRecord(progress, "r-fin", { interview: ["Legacy private handover notes"] }), "sam")
    expect(unrelated.handoverLearningSummary?.[incoming]).toBeUndefined()
    expect(JSON.stringify(unrelated)).not.toContain("Legacy private handover notes")
  })
})

describe("shared club personal export", () => {
  it("exports the real viewer's authored work and drafts without a club snapshot or someone else's record", () => {
    const source = { ...fixture(), viewerId: "sam" }
    source.people = source.people.map(person => person.id === "sam" ? { ...person, calendarLink: "Own secret calendar" } : person)
    const logs = [{ seq: 1, at: 10, actor: "sam", type: "ui.view", payload: "private application text", applied: true }, { seq: 2, at: 10, actor: "maya", type: "ui.view", payload: "other log record", applied: true }]
    const draft = { key: "local", version: 1 as const, revision: 0, updatedAt: 1, nodeId: "t-room", authorId: "sam", ownerId: "sam", ownerVersion: 0, baseWorkRevision: 1, details: "My local draft", files: [], hasDraft: true }
    const data = buildPersonalExport(source, "sam", logs, 10, [draft, { ...draft, authorId: "maya", details: "Other local draft" }])
    expect(data).toMatchObject({ format: "platypus-personal-export", profile: { id: "sam" }, notifications: [{ id: "mine" }], taskWork: [{ work: { submissions: [{ authorId: "sam" }] } }], taskDrafts: [{ details: "My local draft" }], interactionLog: [{ seq: 1 }] })
    const encoded = JSON.stringify(data)
    for (const secret of ["private application text", "other log record", "Other local draft", "Own secret calendar", "Maya inbox", "Other private cheer", "Private task draft", "other-draft-file", "demoLinkKey", "inviteCode"]) {
      expect(encoded).not.toContain(secret)
    }
    expect(() => buildPersonalExport(source, "maya", [], 10)).toThrow(/your own account/)
  })
})
