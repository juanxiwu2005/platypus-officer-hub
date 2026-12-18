import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react"
import { afterEach, describe, expect, it, vi } from "vitest"
import { AccountFlow, PolicyUpdate, StartChoice } from "./AccountScreens"
import type { Auth } from "./auth"
import { PRICING_PATH, PRIVACY_PATH, PRIVACY_POLICY_VERSION } from "./consent"
import { serverCopy as c } from "./copy"

afterEach(cleanup)

function fakeAuth(): Auth {
  return {
    start: vi.fn(), signIn: vi.fn(), resendConfirmation: vi.fn(), sendReset: vi.fn(), setPassword: vi.fn(),
    sendEmail: vi.fn(async () => null), verifyCode: vi.fn(), token: vi.fn(), refresh: vi.fn(), signOut: vi.fn(),
    onSignedOut: vi.fn(() => () => {}),
    signUp: vi.fn(async () => ({ ok: true as const, confirm: true })),
    acceptPolicy: vi.fn(async () => null),
  }
}

const fillSignUp = () => {
  fireEvent.change(screen.getByLabelText(c.email), { target: { value: "officer@example.org" } })
  fireEvent.change(screen.getByLabelText(c.password), { target: { value: "fictional-pass-123" } })
  fireEvent.change(screen.getByLabelText(c.confirmPassword), { target: { value: "fictional-pass-123" } })
}

describe("sign-up Privacy Policy consent", () => {
  it("starts unticked, keeps Create account disabled, and links the policy", () => {
    render(<AccountFlow auth={fakeAuth()} error={null} initial="signup" onSignedIn={() => {}} />)
    const box = screen.getByTestId("agree-privacy") as HTMLInputElement
    expect(box.checked).toBe(false)
    expect((screen.getByRole("button", { name: c.signUp.submit }) as HTMLButtonElement).disabled).toBe(true)
    expect(screen.getByTestId("privacy-signup").getAttribute("href")).toBe(PRIVACY_PATH)
    expect(screen.getByTestId("privacy-footer").getAttribute("href")).toBe(PRIVACY_PATH)
    expect(screen.getByTestId("pricing-footer").getAttribute("href")).toBe(PRICING_PATH)
    expect(screen.getByTestId("signup-no-card").textContent).toBe(c.signUp.noCard)
    expect(screen.getByText(/content license and research terms in Section 7/)).toBeTruthy()
  })

  it("does not create an account until the box is ticked, then stores the policy version and time", async () => {
    const auth = fakeAuth()
    render(<AccountFlow auth={auth} error={null} initial="signup" onSignedIn={() => {}} />)
    fillSignUp()
    fireEvent.submit(screen.getByTestId("sign-up"))
    expect(auth.signUp).not.toHaveBeenCalled()
    expect(screen.getByText(c.signUp.mustAgree)).toBeTruthy()

    fireEvent.click(screen.getByTestId("agree-privacy"))
    expect((screen.getByRole("button", { name: c.signUp.submit }) as HTMLButtonElement).disabled).toBe(false)
    fireEvent.click(screen.getByRole("button", { name: c.signUp.submit }))
    await waitFor(() => expect(auth.signUp).toHaveBeenCalledTimes(1))
    const [, , acceptance] = vi.mocked(auth.signUp).mock.calls[0]
    expect(acceptance.privacy_policy_version).toBe(PRIVACY_POLICY_VERSION)
    expect(Number.isNaN(Date.parse(acceptance.privacy_policy_accepted_at))).toBe(false)
  })

  it("shows the policy link on the sign-in screen too", () => {
    render(<AccountFlow auth={fakeAuth()} error={null} initial="signin" onSignedIn={() => {}} />)
    expect(screen.getByTestId("privacy-footer").getAttribute("href")).toBe(PRIVACY_PATH)
  })
})

describe("policy-update screen", () => {
  it("is on version 1.1", () => {
    expect(PRIVACY_POLICY_VERSION).toBe("1.1")
  })

  it("keeps Continue disabled until the box is ticked, then stores the current version and continues", async () => {
    const auth = fakeAuth()
    const onDone = vi.fn()
    render(<PolicyUpdate auth={auth} email="officer@example.org" onDone={onDone} onSignOut={() => {}} />)
    expect((screen.getByRole("button", { name: c.policyUpdate.submit }) as HTMLButtonElement).disabled).toBe(true)
    expect((screen.getByTestId("agree-privacy") as HTMLInputElement).checked).toBe(false)
    expect(screen.getByTestId("privacy-signup").getAttribute("href")).toBe(PRIVACY_PATH)
    fireEvent.submit(screen.getByTestId("policy-update"))
    expect(auth.acceptPolicy).not.toHaveBeenCalled()
    fireEvent.click(screen.getByTestId("agree-privacy"))
    fireEvent.submit(screen.getByTestId("policy-update"))
    await waitFor(() => expect(onDone).toHaveBeenCalled())
    expect(auth.acceptPolicy).toHaveBeenCalledTimes(1)
    const stored = vi.mocked(auth.acceptPolicy).mock.calls[0][0]
    expect(stored.privacy_policy_version).toBe("1.1")
    expect(Number.isNaN(Date.parse(stored.privacy_policy_accepted_at))).toBe(false)
  })

  it("shows the problem and stays when saving fails", async () => {
    const auth = fakeAuth()
    vi.mocked(auth.acceptPolicy).mockResolvedValueOnce("Could not save.")
    const onDone = vi.fn()
    render(<PolicyUpdate auth={auth} email={null} onDone={onDone} onSignOut={() => {}} />)
    fireEvent.click(screen.getByTestId("agree-privacy"))
    fireEvent.submit(screen.getByTestId("policy-update"))
    expect(await screen.findByText("Could not save.")).toBeTruthy()
    expect(onDone).not.toHaveBeenCalled()
  })
})

describe("no card needed", () => {
  it("says so on the Get started screen and links Pricing", () => {
    render(<StartChoice email="officer@example.org" onCreate={() => {}} onJoin={() => {}} onSignOut={() => {}} />)
    const note = screen.getByTestId("start-no-card")
    expect(note.textContent).toContain(c.start.noCard)
    expect(note.querySelector("a")?.getAttribute("href")).toBe(PRICING_PATH)
  })
})
