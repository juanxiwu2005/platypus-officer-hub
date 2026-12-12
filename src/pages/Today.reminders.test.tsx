import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react"
import { MemoryRouter } from "react-router-dom"
import { webcrypto } from "node:crypto"
import { RailProvider, useRail } from "../components/rail/RailContext"
import { BtsProvider, useBts } from "../components/Bts"
import { StoreProvider, reducer, STORAGE_KEY, useStore } from "../data/store"
import { seedDemo } from "../data/seed"
import { applySchedule } from "../engine/schedule"
import type { DemoState, ReminderMode } from "../data/types"
import { createReminderRuntime } from "../reminders/engine"
import * as digest from "../reminders/digest"
import type { PreparedDigest, ReminderDigestSnapshot } from "../reminders/digestContracts"
import { BoardDetails, closeDetails, openBand, openEmail, openTask, showAllLights } from "../test/boardHarness"
import { addDays } from "../lib/dates"
import type { ReminderDelivery } from "../reminders/contracts"
import Today from "./Today"
import { clearDrafts } from "../reminders/draft"
import { AUTO_READ_MS } from "../reminders/BoardItemDetail"
import { olderRemindersClub } from "../test/olderRemindersFixture"

// The engine's prepare/record/send are owned elsewhere; the page is tested against the frozen contract.
// By default each mock calls the real function, so engine-driven paths (automatic mode) keep their real behaviour.
vi.mock("../reminders/digest", async importOriginal => {
  const real = await importOriginal<typeof import("../reminders/digest")>()
  return { ...real, prepareReminderDigest: vi.fn(real.prepareReminderDigest), recordReminderDigests: vi.fn(real.recordReminderDigests), sendReminderDigests: vi.fn(real.sendReminderDigests) }
})
const prepare = vi.mocked(digest.prepareReminderDigest), record = vi.mocked(digest.recordReminderDigests), sendAll = vi.mocked(digest.sendReminderDigests)
const actual = await vi.importActual<typeof import("../reminders/digest")>("../reminders/digest")

let latest: DemoState
let rail: ReturnType<typeof useRail>
function Observer() { latest = useStore().state; rail = useRail(); return null }
function HideNotes() { const {setOn} = useBts(); return <button type="button" onClick={() => setOn(false)}>Hide calculation notes</button> }
function fixture(mode: ReminderMode = "review_then_auto", active = true): DemoState {
  const s = seedDemo(undefined, "v2")
  const event = { ...s.events[0], id: "centre-event", name: "Speaker Night", date: "2026-11-19", headcount: 40, venue: "campus" as const, budgetItems: [] }
  const original = s.nodes.find(n => n.id === "t-room")!
  const nodes = ["room", "room-two"].map(id => ({ ...original, id, eventId: event.id, title: id === "room" ? "Reserve a room" : "Confirm the room layout", ownerVersion: 0,
    dependsOn: [], status: "accepted" as const, anchor: { kind: "fixed" as const, official: null, club: "2026-11-05" } }))
  const scheduled = applySchedule({ ...s, nodes, events: [event], nudges: [], protocolLog: [], notifications: [], funding: [], silenceCases: [], extensionRequests: [],
    org: { ...s.org, settings: { ...s.org.settings, reminderMode: mode } } })
  const state = { ...scheduled, today: scheduled.nodes[0].latestStart! }
  return active ? reducer(state, { type: "upgradeReminderPlan" }) : state
}
/** The shipped seed club on its demo day (Sat Oct 31) with the four older reminders (see the fixture): 3 people, 5 tasks, 8 to fix. */
const seedClub = (mode: ReminderMode | null = "review_then_auto") => olderRemindersClub(mode)
const showFolded = (state = fixture(), path = "/") => render(<MemoryRouter initialEntries={[path]}><StoreProvider initial={state}><RailProvider><Observer /><Today /><BoardDetails /></RailProvider></StoreProvider></MemoryRouter>)
/** Most checks read all three lights, so this unfolds them first ("Show all reminders", Dec 12); showFolded keeps the default. */
const show = (state = fixture(), path = "/") => { const view = showFolded(state, path); showAllLights(); return view }
const feedback = () => screen.getByTestId("rq-feedback")
const section = (id: string) => within(screen.getByTestId(id))
/** A light's tiles, opening that light first (which folds the others); with no light, the tiles showing now. */
const tiles = (band?: "red" | "amber" | "green") => {
  if (band) openBand(band)
  return [...(band ? screen.getByTestId(`band-${band}`) : document).querySelectorAll<HTMLElement>('[data-testid="rq-tile"]')]
}
const summaryOf = (band: "red" | "amber" | "green") => screen.getByTestId(band === "red" ? "rq-summary-line" : `band-summary-${band}`).textContent
const detail = () => within(screen.getByTestId("board-detail"))
const fakePrepared = (state: DemoState, groupId: string): PreparedDigest => {
  const group = digest.planReminderDigests(state).groups.find(g => g.id === groupId)!
  const urls = group.candidates.map((c, i) => `http://localhost/#/events?node=${c.nodeId}&access=t${i}`)
  const name = state.people.find(p => p.id === group.recipientId)!.name
  const subject = `${group.candidates.length} Platypus task${group.candidates.length === 1 ? "" : "s"} need you`
  const body = `Hi ${name.split(" ")[0]},\n\n${group.candidates.map((c, i) => `${i + 1}. ${state.nodes.find(n => n.id === c.nodeId)!.title}\nOpen task: ${urls[i]}`).join("\n\n")}\n\nThank you`
  return { groupId, recipientId: group.recipientId, entries: [], digest: { version: 1, groupId, recipientId: group.recipientId, recipientName: name, intendedEmail: `${group.recipientId}@example.org`,
    channel: "email", preparedOn: state.today, subject, body, text: `${subject}\n\n${body}`, taskUrls: urls, nodeIds: group.candidates.map(c => c.nodeId), wordCount: 20, checked: true, source: "rules" } }
}
/** A complete saved ledger in which one group was recorded today as one email (digest + one delivery per task). */
function recordedToday(state: DemoState, groupIndex: number, via: "platypus" | "automatic" = "platypus"): DemoState {
  const runtime = state.reminderRuntime!, group = digest.planReminderDigests(state).groups[groupIndex], base = runtime.sequence
  const id = `reminder-digest:${base + group.candidates.length + 1}`
  const name = state.people.find(p => p.id === group.recipientId)!.name
  const snap: ReminderDigestSnapshot = { version: 1, id, groupId: group.id, recipientId: group.recipientId, recipientName: name, intendedEmail: `${group.recipientId}@example.org`,
    channel: "email", preparedOn: state.today, sentOn: state.today, via, subject: "Your tasks", body: "Hi", text: "Your tasks\n\nHi",
    taskUrls: group.candidates.map((_, i) => `http://localhost/#/t${i}`), nodeIds: group.candidates.map(c => c.nodeId), wordCount: 1, checked: true, source: "rules" }
  const deliveries = group.candidates.map((c, i) => ({ id: `d${i}`, candidateId: c.id, nodeId: c.nodeId, recipientId: group.recipientId, ownerId: c.ownerId, ownerVersion: c.ownerVersion,
    planKey: c.planKey, reason: c.reason, scheduledOn: c.scheduledOn, sentOn: state.today, sequence: base + i + 1, via, recipientName: name,
    taskTitle: state.nodes.find(n => n.id === c.nodeId)!.title, eventName: null, due: c.due, outcome: "simulated" as const, digestId: id }))
  const sequence = base + group.candidates.length + 1
  return { ...state, reminderRuntime: { ...runtime, deliveries: [...runtime.deliveries, ...deliveries], digests: [snap], sequence, mailRequiredAfter: sequence } }
}
beforeEach(() => {
  localStorage.clear(); vi.stubGlobal("crypto", webcrypto); vi.stubGlobal("fetch", vi.fn())
  prepare.mockImplementation(async (store, groupId) => fakePrepared(store.getState(), groupId))
  record.mockImplementation((_store, prepared) => ({ recordedGroupIds: prepared.map(p => p.groupId), failedGroupIds: [], error: null }))
})
afterEach(() => { cleanup(); clearDrafts(); localStorage.clear(); vi.unstubAllGlobals(); vi.restoreAllMocks(); prepare.mockReset(); record.mockReset(); sendAll.mockReset() })
const sendAllSucceeds = () => sendAll.mockImplementation(async (_store, groupIds) => ({ recordedGroupIds: groupIds, failedGroupIds: [], error: null }))

describe("reminder centre (concept F): one email per person", () => {
  it.each(["alex", "jordan"])("keeps optional calculation notes for %s and removes them from the DOM when off", viewerId => {
    localStorage.setItem("platypus.v1.bts", "1")
    render(<MemoryRouter><StoreProvider initial={{...fixture(), viewerId}}><BtsProvider><RailProvider><Today /><HideNotes /></RailProvider></BtsProvider></StoreProvider></MemoryRouter>)
    const area = screen.getByTestId(viewerId === "alex" ? "reminder-centre" : "your-reminders")
    expect(area.querySelectorAll(".bts").length).toBeGreaterThan(0)
    fireEvent.click(screen.getByRole("button", {name: "Hide calculation notes"}))
    expect(document.querySelector(".bts, .bts-row")).toBeNull()
  })

  it("groups one person's tasks into one email with a reason chip per task; the board starts with every light collapsed", async () => {
    const s = fixture()
    show({ ...s, today: s.nodes[0].clubDeadline! })
    for (const band of ["red", "green"]) expect(screen.getByTestId(`band-toggle-${band}`).getAttribute("aria-expanded")).toBe("false")
    // With nothing waiting or stuck, "Keep an eye on" is not shown at all (Juanxi, 2026-12-11).
    expect(screen.queryByTestId("band-amber")).toBeNull()
    expect(tiles()).toHaveLength(0)
    expect(summaryOf("red")).toContain("1 simulation to approve")
    expect(tiles("red").filter(t => t.dataset.kind === "mail").map(t => t.dataset.recipient)).toEqual(["jordan"])
    const jordan = within(await openEmail("jordan"))
    expect(screen.getAllByTestId("rq-person")).toHaveLength(1)
    expect(jordan.getAllByTestId("rq-person-task").map(t => t.dataset.node)).toEqual(["room", "room-two"])
    expect(jordan.getAllByText("Due today")).toHaveLength(2)
    expect(rail.detail).toEqual({ kind: "reminderItem", id: "mail:jordan" })
    // The page names the sending mode once; it is changed only in Settings.
    expect(screen.getByTestId("rq-mode").textContent).toMatch(/^Demo emails: .+\. Change$/)
    for (const id of ["reminder-mode-chip", "change-mode", "rq-held", "rq-next", "rq-fix", "rq-people", "rq-history"]) expect(screen.queryByTestId(id)).toBeNull()
  })

  it("sorts the seed club into three lights: what needs you, what to keep an eye on, and what Platypus does", () => {
    const s = seedClub()
    show(s)
    const groups = digest.planReminderDigests(s).groups
    // Each light is a heading that reads its name, count and summary (the coloured count itself is hidden from screen readers).
    for (const name of ["Needs you now: 2. 2 urgent tasks · 3 simulations to approve · 2 without an owner · 1 behind schedule", "Keep an eye on: 6. 4 waiting on someone · 2 stuck", "Drafts are ready: 0. Review drafts before simulating."])
      expect(screen.getByRole("button", { name })).toBeTruthy()
    const red = tiles("red")
    expect(red.filter(t => t.dataset.kind === "mail").map(t => t.dataset.recipient)).toEqual(groups.map(g => g.recipientId))
    expect(red.filter(t => t.dataset.kind === "no_owner").map(t => t.dataset.node)).toEqual(["t-photos", "t-tabling"])
    // Overdue first, then the tasks that should have started.
    expect(red.filter(t => ["overdue", "behind"].includes(t.dataset.kind!)).map(t => t.dataset.kind)).toEqual(["overdue", "overdue", "behind"])
    expect(within(screen.getByTestId("band-red")).getAllByRole("heading", { level: 3 }).map(h => h.textContent)).toEqual(["Urgent", "Email simulations to approve", "No owner yet", "Behind schedule"])
    const amber = tiles("amber")
    expect(amber.map(t => t.dataset.kind)).toEqual(["waiting", "waiting", "waiting", "waiting", "stuck", "stuck"])
    expect(within(amber[0]).getByText(/^Maya · Waiting on a reply from the USG/)).toBeTruthy()
    // Nothing is listed twice inside a light, and the old Fix first list is gone.
    for (const band of ["red", "amber"] as const) { const t = tiles(band); expect(new Set(t.map(x => x.dataset.item)).size).toBe(t.length) }
    expect(screen.queryByRole("heading", { name: /^Fix first/ })).toBeNull()
    expect(screen.getByTestId("band-toggle-green").hasAttribute("disabled")).toBe(true)
  })

  it("only one light is open at a time: opening one folds the others, and pressing it again folds it", () => {
    show(seedClub("auto_email"))
    const expanded = () => (["red", "amber", "green"] as const).filter(b => screen.getByTestId(`band-toggle-${b}`).getAttribute("aria-expanded") === "true")
    fireEvent.click(screen.getByTestId("band-toggle-red"))
    expect(expanded()).toEqual(["red"])
    fireEvent.click(screen.getByTestId("band-toggle-amber"))
    expect(expanded()).toEqual(["amber"])
    expect(screen.getByTestId("band-red").querySelectorAll('[data-testid="rq-tile"]')).toHaveLength(0)
    fireEvent.click(screen.getByTestId("band-toggle-green"))
    expect(expanded()).toEqual(["green"])
    fireEvent.click(screen.getByTestId("band-toggle-green"))
    expect(expanded()).toEqual([])
  })

  it("day to day only Needs you now shows; the light is red only for urgent tasks (Juanxi 2026-12-12)", () => {
    const s = seedClub()
    showFolded(s)
    expect(screen.getByTestId("band-red")).toBeTruthy()
    expect(screen.queryByTestId("band-amber")).toBeNull()
    expect(screen.queryByTestId("band-green")).toBeNull()
    expect(screen.getByTestId("tb-more").textContent).toMatch(/^\d+ more in Keep an eye on and Reminder activity\./)
    expect(screen.getByTestId("band-red").querySelector(".tb-light")!.classList.contains("tb-l-red")).toBe(true)
    fireEvent.click(screen.getByTestId("tb-show-all"))
    expect(screen.getByTestId("band-amber")).toBeTruthy()
    expect(screen.getByTestId("tb-show-all").getAttribute("aria-expanded")).toBe("true")
    cleanup()
    // Overdue by less than three days, nothing is urgent: the light stays grey.
    showFolded({ ...s, nodes: s.nodes.map(n => n.id === "t-recon" || n.id === "t-silence" ? { ...n, status: "done" as const } : n) })
    expect(summaryOf("red")).toMatch(/^Nothing urgent · /)
    expect(screen.getByTestId("band-red").querySelector(".tb-light")!.classList.contains("tb-l-calm")).toBe(true)
  })

  it("with nothing to send or watch, the lights say so and cannot be opened", () => {
    const s = seedClub()
    show({ ...s, nodes: s.nodes.map(n => ({ ...n, status: "done" as const })) })
    expect(summaryOf("red")).toBe("Nothing needs you right now.")
    expect(screen.getByTestId("band-toggle-red").hasAttribute("disabled")).toBe(true)
    expect(screen.queryByTestId("band-amber")).toBeNull()
    expect(screen.queryByTestId("send-all-digests")).toBeNull()
  })

  it("review_then_auto: Send all records every group through the digest service and keeps focus on the red light", async () => {
    sendAllSucceeds()
    const s = seedClub("review_then_auto")
    show(s)
    const ids = digest.planReminderDigests(s).groups.map(g => g.id)
    // The button names its count, and its accessible name is the same.
    expect(screen.getAllByRole("button", { name: /^Simulate \d+ emails?$/ })).toHaveLength(1)
    expect(within(screen.getByTestId("rq-summary")).getByTestId("send-all-digests")).toBeTruthy()
    fireEvent.click(screen.getByRole("button", { name: "Simulate 3 emails" }))
    await waitFor(() => expect(feedback().textContent).toBe("Simulated for all 3 today."))
    expect(feedback().getAttribute("role")).toBe("status")
    // Focus goes to the red light's button, never to the page body.
    expect(document.activeElement).toBe(screen.getByTestId("band-toggle-red"))
    expect(sendAll).toHaveBeenCalledTimes(1)
    expect(sendAll.mock.calls[0].slice(1, 4)).toEqual([ids, window.location.origin, "platypus"])
    expect(fetch).not.toHaveBeenCalled()
  })

  it("shows the service's error in the status line instead of claiming success", async () => {
    sendAll.mockResolvedValueOnce({ recordedGroupIds: [], failedGroupIds: ["x"], error: "Not implemented yet." })
    show(seedClub("review_then_auto"))
    fireEvent.click(screen.getByTestId("send-all-digests"))
    await screen.findByText("Not implemented yet.")
    expect(screen.queryByText(/^Simulated for/)).toBeNull()
  })

  it("an email tile opens that person's full email in Details, as an editable draft", async () => {
    show(seedClub("review_then_auto"))
    expect(prepare).not.toHaveBeenCalled()
    const row = await openEmail("maya")
    expect(rail.detail).toEqual({ kind: "reminderItem", id: "mail:maya" })
    expect(screen.getByTestId("board-detail").dataset.item).toBe("mail:maya")
    expect(detail().getByRole("heading", { level: 2, name: "Email to Maya Chen" })).toBeTruthy()
    // The pressed tile is marked as the current one.
    expect(tiles("red").find(t => t.dataset.item === "mail:maya")!.getAttribute("aria-current")).toBe("true")
    // R-S0: a review mode opens the email as an editable draft; the task link shows as a token, never the address.
    const email = within(row)
    expect((await email.findByTestId("rq-draft-to")).textContent).toBe("maya@example.org")
    expect((email.getByRole("textbox", { name: "Subject" }) as HTMLInputElement).value).toBe("1 Platypus task need you")
    const body = (email.getByRole("textbox", { name: "Message" }) as HTMLTextAreaElement).value
    expect(body.match(/\[Open task: [^\]]+\]/g)).toHaveLength(1)
    expect(body).not.toMatch(/https?:/)
    expect(prepare.mock.calls[0][3]).toBe("manual")
    const gmail = email.getByRole("link", { name: "Open in Gmail" })
    expect(gmail.getAttribute("href")).toMatch(/^https:\/\/mail\.google\.com\/mail\/\?view=cm&/)
    expect(gmail.getAttribute("href")).toContain("to=maya%40example.org")
    expect(gmail.getAttribute("target")).toBe("_blank")
    expect(email.getByRole("button", { name: "Mark as sent" })).toBeTruthy()
    closeDetails()
    expect(screen.queryByTestId("board-detail")).toBeNull()
  })

  it("review_then_auto: an email's Send records that person's email once through the same record action", async () => {
    show(seedClub("review_then_auto"))
    const jordan = within(await openEmail("jordan"))
    await jordan.findByTestId("rq-draft-subject")
    const send = jordan.getByRole("button", { name: "Simulate email for Jordan" })
    fireEvent.click(send, { detail: 1 })
    fireEvent.click(send, { detail: 2 })
    await waitFor(() => expect(record).toHaveBeenCalledTimes(1))
    expect(record.mock.calls[0][1].map(p => p.recipientId)).toEqual(["jordan"])
    expect(record.mock.calls[0][2]).toBe("platypus")
    // The email on screen is the one recorded.
    const maya = within(await openEmail("maya"))
    await maya.findByTestId("rq-draft-subject")
    fireEvent.click(maya.getByRole("button", { name: "Simulate email for Maya" }))
    await waitFor(() => expect(record).toHaveBeenCalledTimes(2))
    expect(record.mock.calls[1][1][0].digest.subject).toBe("1 Platypus task need you")
    expect(fetch).not.toHaveBeenCalled()
  })

  it("review_then_auto: a failed Send shows the error on that email and records nothing", async () => {
    record.mockReturnValueOnce({ recordedGroupIds: [], failedGroupIds: ["x"], error: "This email changed. Please review the latest plan." })
    show(seedClub("review_then_auto"))
    const jordan = within(await openEmail("jordan"))
    await jordan.findByTestId("rq-draft-subject")
    fireEvent.click(jordan.getByRole("button", { name: "Simulate email for Jordan" }))
    await jordan.findByText("This email changed. Please review the latest plan.")
    expect(latest.reminderRuntime!.digests ?? []).toEqual([])
  })

  it("review_then_auto: Send all is the board's one filled button, and an email's Send announces who it went to once", async () => {
    show(seedClub("review_then_auto"))
    const centre = screen.getByTestId("reminder-centre")
    expect([...centre.querySelectorAll(".btn-primary")]).toEqual([screen.getByTestId("send-all-digests")])
    const jordan = within(await openEmail("jordan"))
    await jordan.findByTestId("rq-draft-subject")
    fireEvent.click(jordan.getByRole("button", { name: "Simulate email for Jordan" }), { detail: 1 })
    await waitFor(() => expect(record).toHaveBeenCalledTimes(1))
    // The status line inside Details says it once; the page's own status line does not repeat it.
    await waitFor(() => expect(detail().getAllByText("Simulated reminder recorded for Jordan.")).toHaveLength(1))
    expect(feedback().textContent).toBe("")
  })

  it("review_then_auto: an open email's Send is disabled while Send all runs", async () => {
    let finish: (v: { recordedGroupIds: string[]; failedGroupIds: string[]; error: null }) => void = () => {}
    sendAll.mockImplementation(() => new Promise(r => { finish = r }))
    show(seedClub("review_then_auto"))
    const maya = within(await openEmail("maya"))
    await maya.findByTestId("rq-draft-subject")
    prepare.mockClear()
    fireEvent.click(screen.getByTestId("send-all-digests"))
    await waitFor(() => expect(screen.getByTestId("send-all-digests").textContent).toBe("Recording…"))
    expect(screen.getByTestId("reminder-centre").dataset.busy).toBe("true")
    finish({ recordedGroupIds: [], failedGroupIds: [], error: null })
    await waitFor(() => expect(screen.getByTestId("send-all-digests").textContent).toBe("Simulate 3 emails"))
    expect(screen.getByTestId("reminder-centre").dataset.busy).toBe("false")
    expect(screen.getByTestId("reminder-centre").hasAttribute("aria-busy")).toBe(false)
  })

  // DECISIONS §7a: "I review, then I send" is withdrawn. An old stored manual choice, and no choice, both review through Platypus.
  it.each(["review_then_self", null] as const)("an old reminder mode %s reviews like review_then_auto: Simulate, never I sent this", async mode => {
    show(seedClub(mode as ReminderMode | null))
    expect(screen.getByTestId("send-all-digests").textContent).toBe("Simulate 3 emails")
    expect(summaryOf("red")).toContain("3 simulations to approve")
    expect(screen.queryByTestId("choose-mode")).toBeNull()
    const maya = within(await openEmail("maya"))
    expect(await maya.findByRole("button", { name: "Simulate email for Maya" })).toBeTruthy()
    expect(maya.queryByRole("button", { name: "I sent this" })).toBeNull()
  })

  it("auto_email shows no send button; today's emails are in the green light", async () => {
    show(seedClub("auto_email"))
    expect(screen.queryByTestId("send-all-digests")).toBeNull()
    expect(screen.queryByTestId("open-first-draft")).toBeNull()
    expect(summaryOf("red")).not.toMatch(/email/)
    cleanup()
    show(recordedToday(seedClub("auto_email"), 0, "automatic"))
    expect(screen.getByTestId("band-toggle-green").querySelector(".tb-title")!.textContent).toMatch(/^Reminder activity/)
    // The other two emails go out automatically; the count follows today's records.
    await waitFor(() => expect(summaryOf("green")).toMatch(/^3 recorded today · 0 replied/), { timeout: 5000 })
    expect(tiles("green").map(t => t.dataset.kind)).toEqual(["sent", "sent", "sent"])
    expect(screen.queryByTestId("rq-auto-failed")).toBeNull()
  })

  it("a sent email moves from red to green and its Details follow it; Send all counts today", { timeout: 20000 }, async () => {
    prepare.mockImplementation(actual.prepareReminderDigest)
    record.mockImplementation(actual.recordReminderDigests)
    sendAll.mockImplementation(actual.sendReminderDigests)
    show(seedClub("review_then_auto"))
    const jordan = within(await openEmail("jordan"))
    await jordan.findByTestId("rq-draft-subject", {}, { timeout: 5000 })
    fireEvent.click(jordan.getByRole("button", { name: "Simulate email for Jordan" }), { detail: 1 })
    await waitFor(() => expect(latest.reminderRuntime!.digests).toHaveLength(1), { timeout: 5000 })
    await waitFor(() => expect(screen.getByTestId("board-detail").dataset.item).toBe("sent:jordan"), { timeout: 5000 })
    expect(screen.getByTestId("rq-person").dataset.state).toBe("sent")
    expect(tiles("red").filter(t => t.dataset.kind === "mail").map(t => t.dataset.recipient)).toEqual(["maya", "priya"])
    expect(summaryOf("green")).toMatch(/^1 recorded today · 0 replied/)
    fireEvent.click(screen.getByRole("button", { name: "Simulate 2 emails" }))
    await waitFor(() => expect(feedback().textContent).toBe("Simulated for 2 people. 1 was recorded earlier today."), { timeout: 5000 })
    expect(latest.reminderRuntime!.digests).toHaveLength(3)
    expect(screen.queryByTestId("send-all-digests")).toBeNull()
    expect(document.activeElement).toBe(screen.getByTestId("band-toggle-red"))
  })

  it("a ?person= link opens that person's email in Details and opens its light", async () => {
    show(seedClub("review_then_auto"), "/?person=jordan")
    await waitFor(() => expect(rail.detail).toEqual({ kind: "reminderItem", id: "mail:jordan" }))
    expect((await detail().findByTestId("rq-draft-to")).textContent).toBe("jordan@example.org")
    expect(screen.getByTestId("band-toggle-red").getAttribute("aria-expanded")).toBe("true")
    expect(tiles("red").find(t => t.dataset.item === "mail:jordan")!.getAttribute("aria-current")).toBe("true")
  })

  it("History → Follow up opens that person's email in Details; History has no second send flow", async () => {
    sendAllSucceeds()
    const s = seedClub("review_then_auto")
    const jordanAt = digest.planReminderDigests(s).groups.findIndex(g => g.recipientId === "jordan")
    show(reducer(recordedToday(s, jordanAt), { type: "advanceClock", days: 3 }))
    fireEvent.click(screen.getByRole("button", { name: "History" }))
    const wait = within(await screen.findByTestId("rq-no-reply"))
    fireEvent.click(wait.getAllByRole("button", { name: "Follow up" })[0])
    await waitFor(() => expect(rail.detail).toMatchObject({ kind: "reminderItem" }))
    expect(screen.getByTestId("rq-person").dataset.recipient).toBe("jordan")
    expect(screen.queryByTestId("digest-send-next")).toBeNull()
    expect(screen.queryByTestId("digest-skip")).toBeNull()
  })

  it("a preparation error is shown on the open email and recorded nothing", async () => {
    prepare.mockResolvedValue({ error: "Not implemented yet." })
    show(seedClub("review_then_auto"))
    const maya = within(await openEmail("maya"))
    expect((await maya.findByText("Not implemented yet.")).getAttribute("role")).toBe("alert")
    fireEvent.click(maya.getByRole("button", { name: "Simulate email for Maya" }), { detail: 1 })
    await waitFor(() => expect(prepare).toHaveBeenCalledTimes(2))
    expect(record).not.toHaveBeenCalled()
    expect(feedback().textContent).toBe("")
  })

  it("auto_email: an email going out today opens as a read-only preview", async () => {
    show(seedClub("auto_email"))
    const maya = within(await openEmail("maya"))
    await maya.findByText("To: maya@example.org")
    expect(maya.queryAllByRole("button", { name: /Simulate|Skip|I sent/ })).toHaveLength(0)
    expect(maya.queryByRole("link", { name: "Open in Gmail" })).toBeNull()
  })

  it("a limit that moves tasks to a person's next email shows them in green as Next email", async () => {
    const s = seedClub("review_then_auto"), runtime = s.reminderRuntime!
    const ready = Object.fromEntries(digest.planReminderDigests(s).groups.map(g => [g.recipientId, g.candidates.length]))
    // Earlier fictional emails without a saved mail: two to Maya today (daily limit), six to Jordan this week (weekly limit).
    const earlier = [
      ...[0, 1].map(i => ({ recipientId: "maya", recipientName: "Maya Chen", sentOn: s.today, i })),
      ...[1, 2, 3, 4, 5, 6].map(i => ({ recipientId: "jordan", recipientName: "Jordan Patel", sentOn: addDays(s.today, -i), i })),
    ].map(({ recipientId, recipientName, sentOn, i }, k): ReminderDelivery => ({
      id: `earlier-${recipientId}-${i}`, candidateId: `earlier-${recipientId}-${i}`, nodeId: `earlier-node-${recipientId}-${i}`, recipientId, ownerId: recipientId, ownerVersion: 0,
      planKey: "earlier", reason: "start", scheduledOn: sentOn, sentOn, sequence: runtime.sequence + k + 1, via: "platypus", recipientName,
      taskTitle: "Earlier fictional task", eventName: null, due: null, outcome: "simulated",
    }))
    const sequence = runtime.sequence + earlier.length
    show({ ...s, reminderRuntime: { ...runtime, sequence, mailRequiredAfter: sequence, deliveries: [...runtime.deliveries, ...earlier] } })
    expect(tiles("red").filter(t => t.dataset.kind === "mail").map(t => t.dataset.recipient)).toEqual(["priya"])
    expect(summaryOf("red")).toMatch(/^2 urgent tasks · 1 simulation to approve/)
    const held = tiles("green").filter(t => t.dataset.kind === "held")
    expect(held.map(t => t.dataset.recipient).sort()).toEqual(["jordan", "maya"])
    fireEvent.click(held.find(t => t.dataset.recipient === "maya")!)
    const row = await waitFor(() => screen.getByTestId("rq-person"))
    expect(row.dataset.state).toBe("held")
    expect(within(row).getByTestId("rq-person-held").textContent).toBe(`+${ready.maya} in the next email`)
    // A person with only held tasks has no email to open and no Send.
    expect(within(row).queryByRole("button")).toBeNull()
  })

  it("an email recorded today moves to green as Sent and opens to the recorded email; History is one link", async () => {
    show(recordedToday(seedClub("review_then_auto"), 0))
    expect(tiles("red").some(t => t.dataset.item === "mail:maya")).toBe(false)
    const sent = tiles("green").find(t => t.dataset.recipient === "maya")!
    expect(sent.dataset.kind).toBe("sent")
    expect(within(sent).getByText("Simulated")).toBeTruthy()
    fireEvent.click(sent)
    const maya = within(await waitFor(() => screen.getByTestId("rq-person")))
    expect(maya.queryByRole("button", { name: /^Simulate/ })).toBeNull()
    expect(maya.getByTestId("digest-subject").textContent).toBe("Your tasks")
    expect(screen.getByRole("button", { name: "Simulate 2 emails" })).toBeTruthy()
    expect(screen.getByTestId("rq-history").textContent).toBe("History")
    fireEvent.click(screen.getByRole("button", { name: "History" }))
    const history = within(screen.getByTestId("rq-sent"))
    expect(history.getByText(/1 task ·/).textContent).toBeTruthy()
    expect(history.getAllByTestId("rq-row")).toHaveLength(1)
    expect(screen.queryByText(/not proof of email delivery/)).toBeNull()
  })

  it("a task tile's Details hold its actions: the legacy review, a no-owner task, and choosing who a task waits on", async () => {
    // Explicit upgrade (S2): until saves upgrade automatically on load, the test puts the plan into the updated state itself.
    const s = fixture("review_then_auto", false)
    const old = { id: "old", nodeId: "room", channel: "email" as const, text: "Earlier mail", sentBy: "alex", sentOn: s.today, response: null }
    const legacy = { ...s, reminderRuntime: { ...createReminderRuntime(s.today), legacyUnresolvedNodeIds: ["room"] }, nudges: [old] }
    show(reducer(legacy, { type: "upgradeReminderPlan" }))
    expect(latest.nudges).toEqual([old])
    const fix = tiles("red").find(t => t.dataset.node === "room")!
    expect(fix.dataset.kind).toBe("fix")
    const room = within(await openTask("room"))
    fireEvent.click(room.getByRole("button", { name: "I checked · allow future reminders" }))
    await screen.findByText("Reminders on again.")
    expect(latest.reminderRuntime!.legacyUnresolvedNodeIds).toEqual([])
    expect(latest.reminderRuntime!.deliveries).toEqual([])
    fireEvent.click(screen.getByRole("button", { name: "History" }))
    expect(section("rq-sent").getByText("Earlier reminder · recipient not recorded")).toBeTruthy()
    cleanup()
    show(seedClub())
    // A no-owner task's Details never claim it for the viewer by opening.
    const photos = latest.nodes.find(n => n.id === "t-photos")!
    await openTask("t-photos")
    expect(detail().getByRole("heading", { level: 2, name: photos.title })).toBeTruthy()
    expect(latest.nodes.find(n => n.id === "t-photos")).toEqual(photos)
    // An unresolved waiting task opens Task Details at its waiting-details editor.
    await openTask("t-news")
    fireEvent.click(detail().getByRole("button", { name: "Choose who it waits on" }))
    expect(rail.detail).toEqual({ kind: "task", id: "t-news", reply: "waiting" })
    cleanup()
    // A vice president who does not own the task cannot use that editor, so it is not offered.
    const vp = seedClub()
    show({ ...vp, roles: vp.roles.map(r => r.id === "r-pres" ? { ...r, fn: "vice_president" as const } : r) })
    await openTask("t-news")
    expect(detail().queryByRole("button", { name: "Choose who it waits on" })).toBeNull()
    // The task's name is the link to it (Dec 12), with "Open in Task" on hover; there is no separate Open in Plan button.
    const name = detail().getByTestId("board-open-task")
    expect(name.textContent).toBe(vp.nodes.find(n => n.id === "t-news")!.title)
    expect(name.getAttribute("title")).toBe("Open in Task")
    expect(detail().queryByRole("link", { name: "Open in Plan" })).toBeNull()
  })

  it("Mark as read takes a tile out of the light's count and Mark as unread brings it back; Details mark it read after five seconds", async () => {
    show(seedClub())
    expect(summaryOf("amber")).toBe("4 waiting on someone · 2 stuck")
    await openTask("t-news")
    // Archive and Snooze are bordered icon buttons named on hover; Mark as read is a checkbox of its own (Dec 12).
    for (const id of ["board-archive", "board-snooze"]) expect(detail().getByTestId(id).className.split(" ")).not.toContain("btn-quiet")
    expect(detail().getByRole("button", { name: "Archive" }).getAttribute("title")).toBe("Archive")
    expect(detail().getByRole("button", { name: "Snooze" }).getAttribute("title")).toBe("Snooze")
    const read = detail().getByRole("checkbox", { name: "Mark as read" }) as HTMLInputElement
    expect(read.checked).toBe(false)
    fireEvent.click(read)
    expect((detail().getByRole("checkbox", { name: "Read" }) as HTMLInputElement).checked).toBe(true)
    expect(summaryOf("amber")).toBe("3 waiting on someone · 2 stuck")
    expect(tiles("amber").find(t => t.dataset.node === "t-news")!.className.split(" ")).toContain("done")
    fireEvent.click(detail().getByTestId("board-read"))
    expect(summaryOf("amber")).toBe("4 waiting on someone · 2 stuck")
    // Pressing Mark as unread keeps it unread for this visit, even after five seconds.
    vi.useFakeTimers()
    try {
      act(() => { vi.advanceTimersByTime(AUTO_READ_MS + 100) })
      expect(summaryOf("amber")).toBe("4 waiting on someone · 2 stuck")
    } finally { vi.useRealTimers() }
  })

  it("opening a tile marks it read after five seconds, and the arrow keys move to the next and previous item", async () => {
    show(seedClub())
    vi.useFakeTimers({ shouldAdvanceTime: true })
    try {
      await openTask("t-news")
      act(() => { vi.advanceTimersByTime(AUTO_READ_MS - 1000) })
      expect(summaryOf("amber")).toBe("4 waiting on someone · 2 stuck")
      act(() => { vi.advanceTimersByTime(1100) })
      expect(summaryOf("amber")).toBe("3 waiting on someone · 2 stuck")
    } finally { vi.useRealTimers() }
    const first = screen.getByTestId("board-detail").dataset.item
    fireEvent.keyDown(window, { key: "ArrowRight" })
    const second = screen.getByTestId("board-detail").dataset.item
    expect(second).not.toBe(first)
    fireEvent.keyDown(window, { key: "ArrowLeft" })
    expect(screen.getByTestId("board-detail").dataset.item).toBe(first)
    // Arrows typed in a field do not move.
    const field = document.createElement("input"); document.body.append(field)
    fireEvent.keyDown(field, { key: "ArrowRight" })
    expect(screen.getByTestId("board-detail").dataset.item).toBe(first)
    field.remove()
  })

  it("Archive and Snooze take a tile off the board and open the next one; the page can show them and move them back", async () => {
    show(seedClub())
    await openTask("t-news")
    fireEvent.click(detail().getByTestId("board-archive"))
    expect(screen.getByTestId("board-detail").dataset.item).not.toBe("task:t-news")
    expect(tiles("amber").some(t => t.dataset.node === "t-news")).toBe(false)
    expect(summaryOf("amber")).toBe("3 waiting on someone · 2 stuck")
    const next = screen.getByTestId("board-detail").dataset.item!.replace("task:", "")
    fireEvent.click(detail().getByTestId("board-snooze"))
    fireEvent.click(detail().getByTestId("board-snooze-1"))
    expect(tiles("amber").some(t => t.dataset.node === next)).toBe(false)
    expect(screen.getByTestId("rq-hidden").textContent).toMatch(/^2 archived or snoozed/)
    fireEvent.click(screen.getByTestId("rq-hidden-toggle"))
    expect(tiles("amber").some(t => t.dataset.node === "t-news")).toBe(true)
    await openTask("t-news")
    expect(detail().getByTestId("board-hidden").textContent).toMatch(/^Archived/)
    fireEvent.click(detail().getByTestId("board-move-back"))
    expect(screen.getByTestId("rq-hidden").textContent).toMatch(/^1 archived or snoozed/)
  })

  it("plan A: a crowded light shows one tile per event; pressing it lists that event's tasks, and Details open from there", async () => {
    const s = seedClub()
    const room = s.nodes.find(n => n.id === "t-room")!
    const event = s.events[0]
    // Each crowd task should have started yesterday (due Mon Nov 2 with one day of work).
    const crowd = Array.from({ length: 14 }, (_, i) => ({ ...room, id: `crowd-${i}`, title: `Crowd task ${i}`, eventId: i < 7 ? event.id : null,
      anchor: { kind: "fixed" as const, official: null, club: "2026-11-02" }, clubDeadline: "2026-11-02", latestStart: "2026-10-30" }))
    show({ ...s, nodes: [...s.nodes, ...crowd] })
    openBand("red")
    const red = within(screen.getByTestId("band-red"))
    // Emails stay as their own tiles; tasks fold into one tile per event.
    expect(red.getAllByTestId("rq-tile").every(t => t.dataset.kind === "mail")).toBe(true)
    const scopes = red.getAllByTestId("rq-scope")
    expect(scopes.map(t => t.dataset.scope)).toContain(event.id)
    expect(scopes.map(t => t.dataset.scope)).toContain("club")
    const gala = scopes.find(t => t.dataset.scope === event.id)!
    expect(gala.textContent).toContain(event.name)
    expect(gala.textContent).toMatch(/\d+ (overdue|behind)/)
    fireEvent.click(gala)
    expect(gala.getAttribute("aria-expanded")).toBe("true")
    const listed = red.getAllByTestId("rq-tile").filter(t => t.dataset.kind !== "mail")
    expect(listed.length).toBeGreaterThanOrEqual(7)
    expect(listed.every(t => s.nodes.concat(crowd).find(n => n.id === t.dataset.node)?.eventId === event.id)).toBe(true)
    // Opening another event folds the first.
    fireEvent.click(scopes.find(t => t.dataset.scope === "club")!)
    expect(gala.getAttribute("aria-expanded")).toBe("false")
    await openTask("crowd-9")
    expect(screen.getByTestId("board-detail").dataset.item).toBe("task:crowd-9")
  })

  it("a task behind schedule offers Remind now: inside today's email it opens that person's email, and nothing is sent until Send", async () => {
    show(seedClub("review_then_auto"))
    await openTask("e-founder:materials")
    expect(detail().getByText(/^Start by/)).toBeTruthy()
    fireEvent.click(detail().getByTestId("board-remind"))
    await waitFor(() => expect(screen.getByTestId("rq-person").dataset.recipient).toBe("jordan"))
    expect(detail().getByText("In Jordan's reminder draft today.")).toBeTruthy()
    expect(record).not.toHaveBeenCalled()
    expect(sendAll).not.toHaveBeenCalled()
  })

  it("an older plan is not a blank page: a short reason and one way to update it, without enabling anything here", () => {
    const s = fixture("review_then_auto", false)
    show(s)
    expect(screen.queryByRole("button", { name: "Enable updated reminders" })).toBeNull()
    expect(screen.queryByRole("heading", { name: "Enable updated reminders" })).toBeNull()
    const card = within(screen.getByTestId("reminder-plan-status"))
    expect(card.getByRole("heading", { name: "Reminders are paused" })).toBeTruthy()
    expect(card.getAllByRole("button").map(b => b.textContent)).toEqual(["Reload"])
    expect(card.getByRole("status")).toBe(feedback())
    expect(screen.queryByTestId("rq-summary")).toBeNull()
    expect(latest.reminderRuntime).toBeUndefined()
  })

  it("automatic preparation exposes a real failure and retries only on request", async () => {
    const original = Storage.prototype.setItem
    let fail = true
    const write = vi.spyOn(Storage.prototype, "setItem").mockImplementation(function (this: Storage, key, value) {
      if (key === STORAGE_KEY && fail) throw new Error("No storage")
      original.call(this, key, value)
    })
    const s = fixture("auto_email")
    show({ ...s, today: s.nodes[0].clubDeadline! })
    const retry = await screen.findByRole("button", { name: "Retry automatic reminders" })
    expect(latest.reminderRuntime!.deliveries).toEqual([])
    // Failures are listed apart from what was sent.
    expect(screen.getByTestId("rq-auto-failed").textContent).toBe("Simulation not recorded: Jordan Patel")
    expect(summaryOf("green")).toMatch(/^0 recorded today/)
    const calls = write.mock.calls.length
    await new Promise(resolve => setTimeout(resolve, 30))
    expect(write.mock.calls).toHaveLength(calls)
    fail = false
    fireEvent.click(retry)
    await waitFor(() => expect(latest.reminderRuntime!.deliveries).toHaveLength(2))
    expect(latest.reminderRuntime!.deliveries.every(d => !!d.message?.checked)).toBe(true)
    expect(screen.queryByRole("button", { name: "Retry automatic reminders" })).toBeNull()
    expect(summaryOf("green")).toMatch(/^1 recorded today · 0 replied/)
    expect(screen.queryByTestId("rq-auto-failed")).toBeNull()
    expect(screen.getByTestId("rq-history")).toBeTruthy()
    expect(fetch).not.toHaveBeenCalled()
    write.mockRestore()
  })

  it("a failed legacy review keeps its prior saved state, and a save failure is one short line", async () => {
    const active = fixture("review_then_auto")
    show({ ...active, reminderRuntime: { ...active.reminderRuntime!, legacyUnresolvedNodeIds: ["room"] } })
    await openTask("room")
    const block = vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => { throw new Error("No storage") })
    fireEvent.click(screen.getByRole("button", { name: "I checked · allow future reminders" }))
    await screen.findByText("This review was not saved. Check the current assignment and browser saving.")
    expect(latest.reminderRuntime!.legacyUnresolvedNodeIds).toEqual(["room"])
    expect(latest.reminderRuntime!.deliveries).toEqual([])
    expect(screen.getAllByRole("alert").map(a => a.textContent)).toContain("Can't save in this browser.")
    block.mockRestore()
  })

  it.each([null, false, 0, "", { version: 12 }])("preserves an invalid saved plan and offers no overwrite (%j)", invalid => {
    show({ ...fixture(), reminderRuntime: invalid as unknown as NonNullable<DemoState["reminderRuntime"]> })
    expect(screen.getByRole("heading", { name: "Reminder plan needs review" })).toBeTruthy()
    // Not a dead end: one recovery action, which only downloads the saved data as it is.
    expect(within(screen.getByTestId("reminder-plan-status")).getAllByRole("button").map(b => b.textContent)).toEqual(["Download saved data"])
    expect(screen.queryByRole("button", { name: "Enable updated reminders" })).toBeNull()
    expect(screen.queryByTestId("send-all-digests")).toBeNull()
    expect(screen.queryByTestId("rq-person")).toBeNull()
    expect(latest.reminderRuntime).toBe(invalid)
    expect(latest.taskAccessGrants).toBeUndefined()
  })

  it("a member sees today's email to them before Coming up, with no \"To <own name>\" (R-S0 W2)", () => {
    const s = seedClub()
    const group = digest.planReminderDigests(s).groups.find(g => g.recipientId === "maya")!
    const titles = group.candidates.map(c => s.nodes.find(n => n.id === c.nodeId)!.title)
    show({ ...s, viewerId: "maya" })
    const mine = screen.getByTestId("your-reminders")
    const today = within(mine).getByTestId("your-today")
    expect(today.textContent).toBe(`Today's reminder draft: ${titles.join(", ")}`)
    expect(today.compareDocumentPosition(within(mine).getByRole("heading", { name: "Coming up" })) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    expect(within(mine).queryByText("Maya Chen")).toBeNull()
    expect(mine.textContent).not.toMatch(/To Maya/)
    expect(mine.querySelector(".rq-mark")).toBeNull()
    // Read-only: nothing is prepared or recorded for the member.
    expect(prepare).not.toHaveBeenCalled()
    expect(latest.reminderRuntime!.digests ?? []).toHaveLength(0)
    cleanup()
    show({ ...s, viewerId: "sam" })
    expect(screen.queryByTestId("your-today")).toBeNull()
  })

  it("ordinary members cannot send, enable or review legacy reminders and only see their recorded recipient history", async () => {
    const s = fixture()
    show({ ...s, viewerId: "sam" })
    expect(screen.getByTestId("your-reminders")).toBeTruthy()
    expect(screen.queryByTestId("reminder-centre")).toBeNull()
    expect(screen.queryByRole("button", { name: /Simulate|Enable|allow future|draft/ })).toBeNull()
    expect(latest.reminderRuntime!.deliveries).toEqual([])
    cleanup()
    const recorded = { ...s, reminderRuntime: { ...createReminderRuntime(s.today), sequence: 1, deliveries: [{ id: "old-delivery", candidateId: "old", nodeId: "room", ownerId: "jordan", ownerVersion: 0, recipientId: "jordan", recipientName: "Jordan when sent", taskTitle: "Original room task", eventName: "Earlier event", due: s.today, reason: "start" as const, planKey: "old", scheduledOn: s.today, sentOn: s.today, sequence: 1, via: "manual" as const, outcome: "recorded_by_sender" as const }] } }
    show({ ...recorded, viewerId: "jordan", nodes: recorded.nodes.map(n => ({ ...n, ownerId: "sam", ownerVersion: 1 })) })
    // R-S0 W2: the viewer is the saved recipient, so the row has no "To <your own name>"; it is listed by the saved recipient, not the current owner.
    expect(section("your-reminders").getByText("Original room task")).toBeTruthy()
    expect(section("your-reminders").queryByText("Jordan when sent")).toBeNull()
    expect(section("your-reminders").queryByText(/^To /)).toBeNull()
    expect(section("your-reminders").queryByText("Sam Okafor")).toBeNull()
    expect(section("your-reminders").getByText("Reported sent", { exact: true })).toBeTruthy()
    expect(section("your-reminders").queryByText(/Recorded by sender|Approved demo|Automatic demo/)).toBeNull()
    expect(section("your-reminders").queryByText(/No reminders coming up/)).toBeNull()
  })
})
