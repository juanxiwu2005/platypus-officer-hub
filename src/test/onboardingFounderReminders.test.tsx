// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react"
import { afterEach, describe, expect, it, vi } from "vitest"
import { MemoryRouter, Route, Routes } from "react-router-dom"
import { seedDemo } from "../data/seed"
import { clubDraft, clubRulesProblem } from "../data/settings"
import { reducer, StoreProvider, useStore, type Action, type RemoteStore } from "../data/store"
import type { DemoState } from "../data/types"
import { reminderRulesOf } from "../reminders/timing"
import { onboardingCopy } from "../onboarding/copy"
import { availabilityCopy } from "../onboarding/availability/copy"
import { OnboardingDraftProvider } from "../onboarding/draft"
import { FLOWS } from "../onboarding/engine/flows"
import { FounderReminders } from "../onboarding/founder/Reminders"
import { Ready } from "../onboarding/founder/Ready"
import { remindersCopy as c } from "../onboarding/reminders/copy"
import { countOf, rulesFor, SETUP_REMINDER_RULES, setupClubRules } from "../onboarding/reminders/plan"
import { PRIVACY_POLICY_VERSION } from "../server/client/consent"
import { applyForPerson } from "../server/core"
import { ServerSessionContext, type ServerSession, type TestBridge } from "../server/session"

// The president's required Reminders step (Juanxi, 2026-12-12): after Availability, before Invite. Reminders go out by email automatically;
// the president picks how many each task gets (default 3), their own reminder time and the reminder-email consent (required).
const INVITE = "12345678-1234-4234-8234-123456789abc"
const ACCOUNT = "founder@asu.edu"

afterEach(() => { cleanup(); window.sessionStorage.clear(); window.localStorage.clear() })

/** The club right after Who does what and Availability: completeSetup ran with automatic reminders; the president is viewing. */
function founded(): DemoState {
  const s = seedDemo()
  return reducer(s, { type: "completeSetup", draft: clubDraft(s), event: null, date: "", inviteCode: INVITE, reminderMode: "auto_email" })
}
const fakeRemote = (sent: Action[]): RemoteStore => ({
  send: actions => { sent.push(...actions) }, confirm: vi.fn(async () => false), confirmPlan: vi.fn(async () => false), attach: () => () => {},
})
const bridge = (ownPersonId: string | null): TestBridge => ({ testViewAs: false, testTools: false, ownPersonId, actingAs: null, actAs: async () => ({ ok: true }) })
function mount(state: DemoState, start = "/welcome/founder/reminders", session?: ServerSession) {
  let store!: ReturnType<typeof useStore>
  const sent: Action[] = []
  const Probe = () => { store = useStore(); return null }
  const app = <StoreProvider initial={state} initialLog={[]} remote={fakeRemote(sent)}>
    <MemoryRouter initialEntries={[start]}>
      <OnboardingDraftProvider><Routes>
        <Route path="/welcome/founder/availability" element={<p>availability screen</p>} />
        <Route path="/welcome/founder/reminders" element={<FounderReminders />} />
        <Route path="/welcome/founder/invite" element={<p>invite screen</p>} />
        <Route path="/welcome/founder/ready" element={<Ready />} />
        <Route path="*" element={<p>elsewhere</p>} />
      </Routes></OnboardingDraftProvider>
    </MemoryRouter>
    <Probe />
  </StoreProvider>
  render(session ? <ServerSessionContext.Provider value={session}>{app}</ServerSessionContext.Provider> : app)
  return { sent, state: () => store.state, me: () => store.state.people.find(p => p.id === store.state.viewerId)! }
}
const press = async (name: string | RegExp) => { await act(async () => { fireEvent.click(screen.getByRole("button", { name })) }) }
const tick = () => fireEvent.click(screen.getByTestId("agree-emails"))
const clubSaves = (sent: Action[]) => sent.filter(a => a.type === "saveClubRules")

describe("the Reminders step in the founder flow", () => {
  it("comes right after Availability and before Invite, in the Team stage, and is required", () => {
    const ids = FLOWS.founder.map(s => s.id)
    expect(ids.indexOf("founder.reminders")).toBe(ids.indexOf("founder.availability") + 1)
    expect(ids.indexOf("founder.invite")).toBe(ids.indexOf("founder.reminders") + 1)
    expect(FLOWS.founder.find(s => s.id === "founder.reminders")).toEqual({ id: "founder.reminders", path: "founder/reminders", label: "Reminders", optional: false, section: "team" })
  })
})

describe("the rules each choice saves", () => {
  it("keeps the first N of when assigned, last day to start and due day, in that order", () => {
    expect(SETUP_REMINDER_RULES).toEqual([{ id: "created", anchor: "created", days: 0 }, { id: "latest-start", anchor: "latest_start", days: 0 }, { id: "due", anchor: "due", days: 0 }])
    expect(rulesFor(1).map(r => r.id)).toEqual(["created"])
    expect(rulesFor(2).map(r => r.id)).toEqual(["created", "latest-start"])
    expect(rulesFor(3)).toEqual(SETUP_REMINDER_RULES)
    for (const n of [1, 2, 3] as const) expect(countOf(rulesFor(n))).toBe(n)
    expect(countOf(undefined)).toBeNull()
    expect(countOf([{ id: "due", anchor: "due", days: 0 }])).toBeNull()
  })
  it("passes the same checks as Settings > Reminders, in the browser and on the server, and reads back as saved", () => {
    const club = founded()
    for (const n of [1, 2, 3] as const) {
      expect(clubRulesProblem(club, setupClubRules(n)), `${n}`).toBeNull()
      const r = applyForPerson(club, club.viewerId, [{ type: "saveClubRules", rules: setupClubRules(n) }])
      expect(r.refused, `${n}`).toEqual([])
      expect(r.state.org.settings.reminderMode).toBe("auto_email")
      expect(reminderRulesOf(r.state.org.settings)).toEqual(rulesFor(n))
      expect(r.state.org.settings.reminderTimeline).toEqual(club.org.settings.reminderTimeline)   // no timeline written
    }
  })
})

describe("the president's Reminders screen", () => {
  it("says reminders go out automatically, offers 1 to 3 with 3 chosen and Morning chosen, and holds Continue until the box is ticked", async () => {
    const { sent, me } = mount(founded())
    await screen.findByRole("heading", { level: 1, name: c.title })
    expect(screen.getByText(c.lead)).toBeTruthy()
    const counts = within(screen.getByTestId("reminder-count")).getAllByRole("button")
    expect(counts.map(b => b.textContent)).toEqual(c.counts.map((line, i) => `${i + 1} ${line}`))
    expect(counts.map(b => b.getAttribute("aria-pressed"))).toEqual(["false", "false", "true"])
    expect((screen.getByRole("radio", { name: onboardingCopy.member.reminders.morning }) as HTMLInputElement).checked).toBe(true)
    expect(screen.getByLabelText(`Platypus may email me task reminders at ${me().email}.`)).toBeTruthy()
    expect(screen.queryByRole("button", { name: /days early/i })).toBeNull()

    const next = screen.getByRole("button", { name: onboardingCopy.next })
    expect(next.getAttribute("aria-disabled")).toBe("true")
    await press(onboardingCopy.next)
    expect(screen.getByTestId("reminders-required").textContent).toBe(c.required)
    expect(screen.getByRole("heading", { level: 1, name: c.title })).toBeTruthy()
    expect(sent).toEqual([])
    expect(me().reminderEmailConsent).toBeUndefined()
  })

  it("by default saves three reminders and automatic sending in one club save, then the consent and Morning, and goes on to Invite", async () => {
    const before = Date.now()
    const { sent, state, me } = mount(founded())
    await screen.findByRole("heading", { level: 1, name: c.title })
    tick()
    expect(screen.getByRole("button", { name: onboardingCopy.next }).getAttribute("aria-disabled")).toBeNull()
    await press(onboardingCopy.next)
    expect(screen.getByText("invite screen")).toBeTruthy()
    expect(clubSaves(sent)).toEqual([{ type: "saveClubRules", rules: { reminderMode: "auto_email", reminderRules: SETUP_REMINDER_RULES } }])
    expect(state().org.settings.reminderMode).toBe("auto_email")
    expect(state().org.settings.reminderRules).toEqual(SETUP_REMINDER_RULES)
    const consent = me().reminderEmailConsent!
    expect(consent.policyVersion).toBe(PRIVACY_POLICY_VERSION)
    expect(Date.parse(consent.at)).toBeGreaterThanOrEqual(before - 1000)
    expect(me().remindAt).toBe("morning")
    const own = sent.filter(a => a.type === "saveProfile")
    expect(own).toHaveLength(1)
    expect(own[0]).toMatchObject({ personId: me().id, fieldsOnly: true, patch: { remindAt: "morning", reminderEmailConsent: consent } })
    // Only the president's time and consent: the rest of their profile is untouched, and no planning margin is written.
    expect(Object.keys((own[0] as Extract<Action, { type: "saveProfile" }>).patch).sort()).toEqual(["remindAt", "reminderEmailConsent"])
  })

  it("choosing 1 saves only the reminder when the task is assigned; Evening is saved as the president's own time", async () => {
    const { sent, state, me } = mount(founded())
    await screen.findByRole("heading", { level: 1, name: c.title })
    await press(new RegExp(`^1 ${c.counts[0]}$`))
    fireEvent.click(screen.getByRole("radio", { name: onboardingCopy.member.reminders.evening }))
    tick()
    await press(onboardingCopy.next)
    expect(clubSaves(sent)).toHaveLength(1)
    expect(state().org.settings.reminderRules).toEqual([{ id: "created", anchor: "created", days: 0 }])
    expect(me().remindAt).toBe("evening")
  })

  it("opens again with what was saved, and keeps the time the box was first ticked", async () => {
    const club = founded()
    const consent = { at: "2026-12-12T17:00:00.000Z", policyVersion: "1.0" }
    const saved: DemoState = {
      ...club, org: { ...club.org, settings: { ...club.org.settings, reminderRules: rulesFor(2) } },
      people: club.people.map(p => p.id === club.viewerId ? { ...p, remindAt: "evening", reminderEmailConsent: consent } : p),
    }
    const { me } = mount(saved)
    await screen.findByRole("heading", { level: 1, name: c.title })
    expect(within(screen.getByTestId("reminder-count")).getAllByRole("button").map(b => b.getAttribute("aria-pressed"))).toEqual(["false", "true", "false"])
    expect((screen.getByRole("radio", { name: onboardingCopy.member.reminders.evening }) as HTMLInputElement).checked).toBe(true)
    expect((screen.getByTestId("agree-emails") as HTMLInputElement).checked).toBe(true)
    await press(onboardingCopy.next)
    expect(screen.getByText("invite screen")).toBeTruthy()
    expect(me().reminderEmailConsent).toEqual(consent)
  })

  it("on the server names the account's email and waits for the club to be created, saving nothing until it exists", async () => {
    const waiting: ServerSession = { email: ACCOUNT, menu: null, test: bridge(null) }
    const { sent } = mount(founded(), undefined, waiting)
    expect((await screen.findByRole("status")).textContent).toBe(availabilityCopy.creating)
    expect(screen.queryByTestId("agree-emails")).toBeNull()
    expect(screen.getByRole("button", { name: onboardingCopy.next }).getAttribute("aria-disabled")).toBe("true")
    await press(onboardingCopy.next)
    expect(screen.getByRole("heading", { level: 1, name: c.title })).toBeTruthy()
    expect(sent).toEqual([])
    cleanup()

    const club = founded()
    mount(club, undefined, { email: ACCOUNT, menu: null, test: bridge(club.viewerId) })
    expect(await screen.findByLabelText(`Platypus may email me task reminders at ${ACCOUNT}.`)).toBeTruthy()
  })

  it("Ready sends a president who never saved their reminders back to this step", async () => {
    mount(founded(), "/welcome/founder/ready")
    await screen.findByRole("heading", { level: 1, name: c.title })
  })
})

describe("the screen's words", () => {
  it("stay short: under 70 words with the longest email line", () => {
    const words = (s: string) => s.split(/\s+/).filter(w => /[A-Za-z0-9]/.test(w)).length
    const all = [c.title, c.lead, c.count, ...c.counts.map((line, i) => `${i + 1} ${line}`), c.time, onboardingCopy.member.reminders.morning, onboardingCopy.member.reminders.evening,
      onboardingCopy.member.invitation.emails, c.required, onboardingCopy.back, onboardingCopy.next].join(" ")
    expect(words(all)).toBeLessThanOrEqual(70)
  })
})
