// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react"
import { afterEach, describe, expect, it } from "vitest"
import { MemoryRouter, Route, Routes } from "react-router-dom"
import { seedDemo } from "../data/seed"
import { StoreProvider, useStore } from "../data/store"
import type { DemoState } from "../data/types"
import { onboardingCopy } from "../onboarding/copy"
import { availabilityCopy } from "../onboarding/availability/copy"
import { OnboardingDraftProvider } from "../onboarding/draft"
import { Done } from "../onboarding/member/Done"
import { Invitation } from "../onboarding/member/Invitation"
import { Reminders } from "../onboarding/member/Reminders"
import { MemberAvailability } from "../onboarding/member/Availability"
import { PRIVACY_POLICY_VERSION } from "../server/client/consent"
import { applyForPerson, serverAction } from "../server/core"
import { profilePatch } from "../data/settings"
import { ServerSessionContext, type ServerSession } from "../server/session"

// Officer onboarding after the owner's review on Preview 24 (Juanxi, 2026-12-12): the verified account email, consent to reminder
// emails before continuing, email-only reminders with a stable example, no role duties card, and a Done save that writes all of it.
const inv = onboardingCopy.member.invitation
const rem = onboardingCopy.member.reminders
const ACCOUNT = "maya.chen@asu.edu"

afterEach(() => { cleanup(); window.sessionStorage.clear(); window.localStorage.clear() })

function walk(session: ServerSession | null) {
  const state: DemoState = { ...seedDemo(), viewerId: "maya" }
  let store!: ReturnType<typeof useStore>
  const Probe = () => { store = useStore(); return null }
  const app = <StoreProvider initial={state} initialLog={[]}>
    <MemoryRouter initialEntries={["/welcome/member/invitation"]}>
      <OnboardingDraftProvider><Routes>
        <Route path="/welcome/member/invitation" element={<Invitation />} />
        <Route path="/welcome/member/reminders" element={<Reminders />} />
        <Route path="/welcome/member/availability" element={<MemberAvailability />} />
        <Route path="/welcome/member/done" element={<Done />} />
        <Route path="*" element={<p>elsewhere</p>} />
      </Routes></OnboardingDraftProvider>
    </MemoryRouter>
    <Probe />
  </StoreProvider>
  render(session ? <ServerSessionContext.Provider value={session}>{app}</ServerSessionContext.Provider> : app)
  return { maya: () => store.state.people.find(p => p.id === "maya")! }
}
const press = async (name: string) => { await act(async () => { fireEvent.click(screen.getByRole("button", { name })) }) }

describe("officer onboarding on the server", () => {
  it("uses the verified account email, asks for reminder-email consent, offers email only and saves it all on Done", async () => {
    const { maya } = walk({ email: ACCOUNT, menu: null })

    await screen.findByTestId("account-email")
    // Invitation: the account email, read-only and marked verified; no duties card, no promises list, no "stays in this browser".
    const email = screen.getByTestId("account-email") as HTMLInputElement
    expect(email.value).toBe(ACCOUNT)
    expect(email.readOnly).toBe(true)
    expect(screen.getByTestId("email-verified").textContent).toBe(inv.verified)
    expect(screen.getByTestId("invite-line").textContent).toContain(inv.joined)
    expect(screen.queryByTestId("role-card")).toBeNull()
    expect(document.body.textContent).not.toMatch(/One thing at a time|Reminders where you choose|Never called out in public/)
    expect(document.body.textContent).not.toContain(inv.trust)
    // The account agreed to the Privacy Policy before it could open the club, so only the reminder emails are asked for.
    expect(screen.getByTestId("policy-agreed")).toBeTruthy()
    expect(screen.queryByTestId("agree-policy")).toBeNull()
    expect(screen.getByTestId("privacy-link").getAttribute("href")).toBe("/privacy/")
    expect(screen.getByLabelText(`Platypus may email me task reminders at ${ACCOUNT}.`)).toBeTruthy()

    await press("Continue")
    expect(screen.getByRole("alert").textContent).toBe(inv.mustAgree)
    expect(screen.getByTestId("account-email")).toBeTruthy()   // still on Invitation

    fireEvent.change(screen.getByLabelText("Name"), { target: { value: "Maya C." } })
    fireEvent.click(screen.getByTestId("agree-emails"))
    await press("Continue")

    // Reminders: email only, no phone; Morning and Evening; the example is an email about a real task and never remounts.
    await screen.findByRole("heading", { name: rem.title })
    expect(screen.queryByRole("radio", { name: "WhatsApp" })).toBeNull()
    expect(screen.queryByRole("radio", { name: "SMS" })).toBeNull()
    expect(screen.queryByLabelText(/Phone/)).toBeNull()
    expect(screen.getByTestId("reminder-address").textContent).toBe(`Reminders go to ${ACCOUNT}.`)
    const own = seedDemo().nodes.filter(n => n.ownerId === "maya" && n.status !== "done").sort((a, b) => (a.clubDeadline ?? "9999").localeCompare(b.clubDeadline ?? "9999"))[0]
    expect(screen.getByTestId("sample-subject").textContent).toContain(own.title)
    const mail = screen.getByTestId("sample-reminder").querySelector("article")!
    const subject = screen.getByTestId("sample-subject").textContent
    expect(screen.getByTestId("sample-arrives").textContent).toBe(rem.arrivesEvening)   // Maya's stored time
    fireEvent.click(screen.getByRole("radio", { name: "Morning" }))
    expect(screen.getByTestId("sample-reminder").querySelector("article")).toBe(mail)
    expect(screen.getByTestId("sample-arrives").textContent).toBe(rem.arrivesMorning)
    expect(screen.getByTestId("sample-subject").textContent).toBe(subject)
    expect(mail.textContent).toContain("Hi Maya,")

    // Availability (required, 2026-12-12): Maya's usual times from the sample club are already marked, so Continue goes on.
    await press("Continue")
    await screen.findByRole("heading", { name: availabilityCopy.title })
    await press("Continue")
    await screen.findByText(onboardingCopy.member.done.joinedTitle)
    await waitFor(() => expect(maya().setupCompletedOn).not.toBeNull())
    const saved = maya()
    expect(saved).toMatchObject({ name: "Maya C.", email: ACCOUNT, channels: ["email"], remindAt: "morning" })
    expect(saved.reminderEmailConsent?.policyVersion).toBe(PRIVACY_POLICY_VERSION)
    expect(Number.isNaN(Date.parse(saved.reminderEmailConsent!.at))).toBe(false)
    expect(screen.queryByTestId("save-problem")).toBeNull()
  })

  it("does not save on Done when the reminder-email consent is missing, and says so", async () => {
    window.sessionStorage.setItem("platypus.v1.onboarding.member", JSON.stringify({ v: 1, personId: "maya", channel: "email", remindAt: "morning" }))
    const state: DemoState = { ...seedDemo(), viewerId: "maya" }
    let store!: ReturnType<typeof useStore>
    const Probe = () => { store = useStore(); return null }
    render(<ServerSessionContext.Provider value={{ email: ACCOUNT, menu: null }}>
      <StoreProvider initial={state} initialLog={[]}>
        <MemoryRouter initialEntries={["/welcome/member/done"]}><OnboardingDraftProvider><Routes><Route path="/welcome/member/done" element={<Done />} /></Routes></OnboardingDraftProvider></MemoryRouter>
        <Probe />
      </StoreProvider>
    </ServerSessionContext.Provider>)
    expect((await screen.findByTestId("save-problem")).textContent).toContain(onboardingCopy.member.done.consentMissing)
    expect(store.state.people.find(p => p.id === "maya")!.setupCompletedOn).toBeNull()
  })
})

describe("officer onboarding in the local preview", () => {
  it("asks for the Privacy Policy and reminder emails, keeps the email editable and says changes stay in this browser", async () => {
    walk(null)
    await screen.findByTestId("consent")
    expect(screen.queryByTestId("account-email")).toBeNull()
    expect((screen.getByLabelText("Email") as HTMLInputElement).readOnly).toBe(false)
    expect(document.body.textContent).toContain(inv.trust)
    fireEvent.click(screen.getByTestId("agree-emails"))
    await press("Continue")
    expect(screen.getByRole("alert").textContent).toBe(inv.mustAgree)
    fireEvent.click(screen.getByTestId("agree-policy"))
    await press("Continue")
    await screen.findByRole("heading", { name: rem.title })
  })
})

describe("officer onboarding: the server accepts what Done sends", () => {
  it("applies the officer's own saveProfile with the verified email and the consent record", () => {
    const state = seedDemo()
    const maya = state.people.find(p => p.id === "maya")!
    const consent = { at: "2026-12-12T15:00:00.000Z", policyVersion: PRIVACY_POLICY_VERSION }
    const action = serverAction({ type: "saveProfile", personId: "maya", invite: state.org.inviteCode, patch: { ...profilePatch(maya), email: ACCOUNT, channels: ["email"], reminderEmailConsent: consent } }, "maya")
    const result = applyForPerson(state, "maya", [action])
    expect(result.refused).toEqual([])
    expect(result.state.people.find(p => p.id === "maya")).toMatchObject({ email: ACCOUNT, channels: ["email"], reminderEmailConsent: consent })
  })
})
