// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react"
import { afterEach, describe, expect, it, vi } from "vitest"
import { MemoryRouter, Route, Routes } from "react-router-dom"
import { seedDemo } from "../data/seed"
import { clubDraft, profilePatch } from "../data/settings"
import { reducer, StoreProvider, useStore, type Action, type RemoteStore } from "../data/store"
import type { DemoState, Person } from "../data/types"
import { MyAvailability, hasWeeklyAvailability } from "../components/MyAvailability"
import { onboardingCopy } from "../onboarding/copy"
import { availabilityCopy as av } from "../onboarding/availability/copy"
import { OnboardingDraftProvider } from "../onboarding/draft"
import { FLOWS } from "../onboarding/engine/flows"
import { FounderAvailability } from "../onboarding/founder/Availability"
import { Ready } from "../onboarding/founder/Ready"
import { MemberAvailability } from "../onboarding/member/Availability"
import { Done } from "../onboarding/member/Done"
import { PRIVACY_POLICY_VERSION } from "../server/client/consent"
import { applyForPerson } from "../server/core"
import { ServerSessionContext, type ServerSession, type TestBridge } from "../server/session"

// Team > Meeting time > My availability is a required onboarding step for everyone (Juanxi, 2026-12-12): the president right after
// Who does what creates the club, every officer after Reminders. The grid is Team's own component, editable from the start on Every week.
const ma = { ...av, lead: av.memberLead }
const fa = { ...av, lead: av.founderLead }
const ACCOUNT = "maya.chen@asu.edu"
const INVITE = "12345678-1234-4234-8234-123456789abc"

afterEach(() => { cleanup(); window.sessionStorage.clear(); window.localStorage.clear() })

const noTimes = (p: Person): Person => ({ ...p, freeSlots: [], weeklyAvailabilityHistory: undefined, availabilityOverrides: undefined })
/** The sample club with Maya's usual times cleared, viewed as `viewer`. */
const club = (viewer: string): DemoState => {
  const s = seedDemo()
  return { ...s, viewerId: viewer, people: s.people.map(p => p.id === "maya" ? noTimes(p) : p) }
}
/** A fake server link: records what the store sends. */
const fakeRemote = (sent: Action[]): RemoteStore => ({
  send: actions => { sent.push(...actions) }, confirm: vi.fn(async () => false), confirmPlan: vi.fn(async () => false), attach: () => () => {},
})
const press = async (name: string) => { await act(async () => { fireEvent.click(screen.getByRole("button", { name })) }) }

function mountMember(state: DemoState, start: string, opts: { session?: ServerSession; remote?: RemoteStore } = {}) {
  let store!: ReturnType<typeof useStore>
  const Probe = () => { store = useStore(); return null }
  const app = <StoreProvider initial={state} initialLog={[]} remote={opts.remote}>
    <MemoryRouter initialEntries={[start]}>
      <OnboardingDraftProvider><Routes>
        <Route path="/welcome/member/availability" element={<MemberAvailability />} />
        <Route path="/welcome/member/done" element={<Done />} />
        <Route path="*" element={<p>elsewhere</p>} />
      </Routes></OnboardingDraftProvider>
    </MemoryRouter>
    <Probe />
  </StoreProvider>
  render(opts.session ? <ServerSessionContext.Provider value={opts.session}>{app}</ServerSessionContext.Provider> : app)
  return { person: (id = "maya") => store.state.people.find(p => p.id === id)! }
}
const stage = (choice: Record<string, unknown>) => window.sessionStorage.setItem("platypus.v1.onboarding.member", JSON.stringify({ v: 1, ...choice }))

describe("the availability step in the flows", () => {
  it("comes after Reminders for officers and right after Who does what (which creates the club) for the president", () => {
    const member = FLOWS.member.map(s => s.id), founder = FLOWS.founder.map(s => s.id)
    expect(member.indexOf("member.availability")).toBe(member.indexOf("member.reminders") + 1)
    expect(member.at(-1)).toBe("member.done")
    expect(founder.indexOf("founder.availability")).toBe(founder.indexOf("founder.team") + 1)
    expect(founder.indexOf("founder.availability")).toBeLessThan(founder.indexOf("founder.invite"))
    expect(founder.indexOf("founder.reminders")).toBe(founder.indexOf("founder.availability") + 1)
  })
})

describe("officer availability on the server", () => {
  it("keeps Continue from going on until a usual half hour is marked, saves it at once as the seat's own times, and Done keeps it", async () => {
    stage({ personId: "maya", channel: "email", remindAt: "morning", emailsAt: "2026-12-12T17:00:00.000Z" })
    const sent: Action[] = []
    const { person } = mountMember(club("maya"), "/welcome/member/availability", { session: { email: ACCOUNT, menu: null }, remote: fakeRemote(sent) })

    await screen.findByRole("heading", { name: ma.title })
    expect(screen.getByText(ma.lead)).toBeTruthy()
    // Team's grid, editable from the start: no week arrows, no Every week / Only this week, no Edit or Done.
    const grid = screen.getByTestId("my-grid")
    expect(grid.getAttribute("aria-readonly")).toBe("false")
    for (const name of ["Previous week", "Next week", "Every week", "Only this week", "Edit", "Done"]) expect(screen.queryByRole("button", { name }), name).toBeNull()
    expect(screen.getByRole("button", { name: "Weekday evenings" })).toBeTruthy()

    const next = screen.getByRole("button", { name: onboardingCopy.next })
    expect(next.getAttribute("aria-disabled")).toBe("true")
    await press(onboardingCopy.next)
    expect(screen.getByTestId("availability-required").textContent).toBe(ma.required)
    expect(screen.getByRole("heading", { name: ma.title })).toBeTruthy()   // still here
    expect(sent).toEqual([])

    // One half hour is enough; it is saved right away through the store as the signed-in seat's own weekly times.
    fireEvent.click(within(grid).getByRole("gridcell", { name: /^Mon .* 6:00 pm/ }))
    expect(hasWeeklyAvailability(person(), seedDemo().today)).toBe(true)
    expect(person().freeSlots).toEqual([{ day: 1, from: "18:00", to: "18:30" }])
    expect(person().setupCompletedOn).toBeNull()   // the rest of setup is still saved once, on Done
    expect(sent).toHaveLength(1)
    expect(sent[0]).toMatchObject({ type: "saveProfile", personId: "maya", fieldsOnly: true, patch: { freeSlots: [{ day: 1, from: "18:00", to: "18:30" }] } })
    expect(screen.queryByTestId("availability-required")).toBeNull()
    expect(next.getAttribute("aria-disabled")).toBeNull()

    await press(onboardingCopy.next)
    await screen.findByText(onboardingCopy.member.done.joinedTitle)
    const saved = person()
    expect(saved.setupCompletedOn).not.toBeNull()
    // Done's one save carries the staged choices and leaves the weekly times as they were saved.
    expect(saved).toMatchObject({ email: ACCOUNT, remindAt: "morning", freeSlots: [{ day: 1, from: "18:00", to: "18:30" }] })
    expect(saved.reminderEmailConsent?.policyVersion).toBe(PRIVACY_POLICY_VERSION)
    expect(sent.at(-1)).toMatchObject({ type: "saveProfile", personId: "maya", patch: { freeSlots: [{ day: 1, from: "18:00", to: "18:30" }] } })
  })

  it("Done refuses to finish without availability (an address typed past the step) and sends the officer back to it", async () => {
    stage({ personId: "maya", channel: "email", remindAt: "morning", emailsAt: "2026-12-12T17:00:00.000Z" })
    const { person } = mountMember(club("maya"), "/welcome/member/done", { session: { email: ACCOUNT, menu: null } })
    await screen.findByRole("heading", { name: ma.title })
    expect(screen.queryByText(onboardingCopy.member.done.joinedTitle)).toBeNull()
    expect(person().setupCompletedOn).toBeNull()
  })

  it("lets an officer's own seat save its weekly times on the server, the same rules the browser runs", () => {
    const state = club("maya")
    const slots = [{ day: 2, from: "18:00", to: "19:00" }]
    const action: Action = { type: "saveProfile", personId: "maya", fieldsOnly: true, patch: { freeSlots: slots, weeklyAvailabilityHistory: [{ startsOn: state.today, freeSlots: slots }] } }
    const r = applyForPerson(state, "maya", [action])
    expect(r.refused).toEqual([])
    const maya = r.state.people.find(p => p.id === "maya")!
    expect(maya.freeSlots).toEqual(slots)
    expect(maya.setupCompletedOn).toBeNull()
    expect(hasWeeklyAvailability(maya, state.today)).toBe(true)
    // Nobody saves another officer's times this way.
    expect(applyForPerson(state, "jordan", [action]).refused).toEqual([0])
  })
})

describe("officer availability in the local preview", () => {
  it("saves the previewed officer's times with the club's invite code while the president is viewing", async () => {
    const state = club("alex")
    stage({ personId: "maya" })
    const { person } = mountMember(state, "/welcome/member/availability")
    await screen.findByRole("heading", { name: ma.title })
    expect(screen.getByRole("grid").getAttribute("aria-label")).toBe("Maya Chen: availability")
    await press("Weekday evenings")
    expect(hasWeeklyAvailability(person(), state.today)).toBe(true)
    expect(person().freeSlots.map(s => s.day).sort()).toEqual([1, 2, 3, 4, 5])
    // The president's own times are untouched.
    expect(person("alex").freeSlots).toEqual(state.people.find(p => p.id === "alex")!.freeSlots)
    // Only the weekly times: the rest of the previewed officer's setup is still saved once, on Done.
    expect(person().setupCompletedOn).toBeNull()
  })

  it("saves the times of an officer named in setup, whose email stays blank until they join", async () => {
    const base = club("alex")
    const state = { ...base, people: base.people.map(p => p.id === "maya" ? { ...p, email: "" } : p) }
    stage({ personId: "maya" })
    const { person } = mountMember(state, "/welcome/member/availability")
    await screen.findByRole("heading", { name: ma.title })
    await press("Weekday evenings")
    expect(hasWeeklyAvailability(person(), state.today)).toBe(true)
    expect(person().email).toBe("")
    await press(onboardingCopy.next)
    expect(screen.queryByTestId("availability-required")).toBeNull()
  })
})

describe("the weekly times of a seat with no email yet", () => {
  const slots = [{ day: 2, from: "18:00", to: "19:00" }]
  const blank = () => { const s = club("maya"); return { ...s, people: s.people.map(p => p.id === "maya" ? { ...p, email: "" } : p) } }
  it("are saved for the seat itself on the server, so the required step cannot trap an officer whose sign-in email is not saved yet", () => {
    const r = applyForPerson(blank(), "maya", [{ type: "saveProfile", personId: "maya", fieldsOnly: true, patch: { freeSlots: slots } }])
    expect(r.refused).toEqual([])
    expect(r.state.people.find(p => p.id === "maya")!.freeSlots).toEqual(slots)
  })
  it("still need a valid email whenever a save sets one, and a whole-profile save still needs one", () => {
    const s = blank()
    expect(applyForPerson(s, "maya", [{ type: "saveProfile", personId: "maya", fieldsOnly: true, patch: { email: "" } }]).refused).toEqual([0])
    expect(applyForPerson(s, "maya", [{ type: "saveProfile", personId: "maya", fieldsOnly: true, patch: { email: "not an email" } }]).refused).toEqual([0])
    const maya = s.people.find(p => p.id === "maya")!
    expect(applyForPerson(s, "maya", [{ type: "saveProfile", personId: "maya", patch: { ...profilePatch(maya), freeSlots: slots } }]).refused).toEqual([0])
  })
})

/** The club right after Who does what's Continue: completeSetup ran, the president is viewing and has no times yet. */
function founded(): DemoState {
  const s = seedDemo()
  const draft = clubDraft(s)
  return reducer(s, { type: "completeSetup", draft: { ...draft, people: draft.people.map(noTimes) }, event: null, date: "", inviteCode: INVITE, reminderMode: "auto_email" })
}
function mountFounder(state: DemoState, start: string, session?: ServerSession, remote?: RemoteStore) {
  let store!: ReturnType<typeof useStore>
  const Probe = () => { store = useStore(); return null }
  const app = <StoreProvider initial={state} initialLog={[]} remote={remote}>
    <MemoryRouter initialEntries={[start]}>
      <OnboardingDraftProvider><Routes>
        <Route path="/welcome/founder/availability" element={<FounderAvailability />} />
        <Route path="/welcome/founder/reminders" element={<p>reminders screen</p>} />
        <Route path="/welcome/founder/ready" element={<Ready />} />
        <Route path="*" element={<p>elsewhere</p>} />
      </Routes></OnboardingDraftProvider>
    </MemoryRouter>
    <Probe />
  </StoreProvider>
  render(session ? <ServerSessionContext.Provider value={session}>{app}</ServerSessionContext.Provider> : app)
  return { me: () => store.state.people.find(p => p.id === store.state.viewerId)! }
}
const bridge = (ownPersonId: string | null): TestBridge => ({ testViewAs: false, testTools: false, ownPersonId, actingAs: null, actAs: async () => ({ ok: true }) })

describe("president availability", () => {
  it("is asked after the club exists, holds Continue until a time is marked, then goes on to Reminders", async () => {
    const state = founded()
    expect(state.org.setupCompletedOn).not.toBeNull()
    const { me } = mountFounder(state, "/welcome/founder/availability")
    await screen.findByRole("heading", { name: fa.title })
    expect(screen.getByText(fa.lead)).toBeTruthy()
    expect(screen.queryByRole("button", { name: onboardingCopy.back })).toBeNull()   // going back would set the club up again
    expect(screen.getByRole("grid").getAttribute("aria-label")).toBe(`${me().name}: availability`)
    await press(onboardingCopy.next)
    expect(screen.getByTestId("availability-required").textContent).toBe(fa.required)
    await press("Weekday evenings")
    expect(hasWeeklyAvailability(me(), state.today)).toBe(true)
    expect(screen.queryByTestId("availability-required")).toBeNull()
    await press(onboardingCopy.next)
    expect(screen.getByText("reminders screen")).toBeTruthy()
  })

  it("on the server waits for the club to be created before showing the grid, so no save is lost", async () => {
    const sent: Action[] = []
    const session: ServerSession = { email: ACCOUNT, menu: null, test: bridge(null) }
    mountFounder(founded(), "/welcome/founder/availability", session, fakeRemote(sent))
    expect((await screen.findByRole("status")).textContent).toBe(fa.creating)
    expect(screen.queryByTestId("my-grid")).toBeNull()
    expect(screen.getByRole("button", { name: onboardingCopy.next }).getAttribute("aria-disabled")).toBe("true")
    await press(onboardingCopy.next)
    expect(screen.getByRole("heading", { name: fa.title })).toBeTruthy()
    expect(sent).toEqual([])
  })

  it("Ready refuses to finish setup without the president's availability and sends them back to it", async () => {
    mountFounder(founded(), "/welcome/founder/ready")
    await screen.findByRole("heading", { name: fa.title })
  })
})

describe("My availability on Team is unchanged", () => {
  it("still opens view-only with the week arrows and Edit", () => {
    render(<MemoryRouter><StoreProvider initial={seedDemo()} initialLog={[]}><MyAvailability /></StoreProvider></MemoryRouter>)
    expect(screen.getByTestId("my-grid").getAttribute("aria-readonly")).toBe("true")
    for (const name of ["Previous week", "Next week", "Edit"]) expect(screen.getByRole("button", { name })).toBeTruthy()
  })
})
