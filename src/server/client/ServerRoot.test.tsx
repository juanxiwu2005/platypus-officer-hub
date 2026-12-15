import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react"
import { afterEach, describe, expect, it, vi } from "vitest"
import { SETTINGS_DRAFTS_KEY, tabSettingsDrafts } from "../../components/settings/draftRecovery"
import { ServerRoot } from "./ServerRoot"
import type { Auth, SignInResult } from "./auth"
import { PRIVACY_POLICY_VERSION } from "./consent"
import { fill, serverCopy as c } from "./copy"
import { PENDING_JOIN_KEY } from "./forms"

const fake = vi.hoisted(() => ({
  listener: null as (() => void) | null,
  start: vi.fn(),
  signIn: vi.fn(),
  signOut: vi.fn(async () => {}),
  token: vi.fn(async (): Promise<string | null> => "fictional-token-for-tests"),
  refresh: vi.fn(),
  acceptPolicy: vi.fn(async (_acceptance: unknown) => null as string | null),
  finishWorkspace: vi.fn(() => ({ sync: { onCreated: vi.fn(), stop: vi.fn() }, state: {} })),
}))

vi.mock("./auth", () => ({ restorePage: () => {} }))

vi.mock("./Workspace", () => ({
  createWorkspace: fake.finishWorkspace,
  Workspace: ({ onSignOut }: { onSignOut: () => void }) => <>
    <p>Test workspace is ready</p>
    <button type="button" onClick={onSignOut}>Mock sign out</button>
  </>,
}))

const auth: Auth = {
  start: fake.start, signIn: fake.signIn, refresh: fake.refresh, token: fake.token, acceptPolicy: fake.acceptPolicy, signOut: fake.signOut,
  signUp: vi.fn(), resendConfirmation: vi.fn(), sendReset: vi.fn(), setPassword: vi.fn(), sendEmail: vi.fn(), verifyCode: vi.fn(),
  onSignedOut(listener) {
    fake.listener = listener
    return () => { fake.listener = null }
  },
}
const signedIn = { signedIn: true, email: "member@example.test", linkError: null, recovery: false, policyVersion: PRIVACY_POLICY_VERSION as string | null }
const signedOut = { ...signedIn, signedIn: false, email: null, policyVersion: null }
const boot = (snapshot: unknown) => new Response(JSON.stringify({ ok: true, email: signedIn.email, snapshot }))

afterEach(() => {
  cleanup()
  window.localStorage.clear()
  window.sessionStorage.clear()
  window.history.replaceState(null, "", "/")
  vi.unstubAllGlobals()
  vi.resetAllMocks()
})

describe("server startup", () => {
  it("uses one authenticated club request and mounts the signed-in workspace", async () => {
    fake.start.mockResolvedValue(signedIn)
    const fetcher = vi.fn(async () => boot({ clubId: "fictional-club" }))
    vi.stubGlobal("fetch", fetcher)

    render(<ServerRoot auth={auth} />)

    await screen.findByText("Test workspace is ready")
    expect(fetcher).toHaveBeenCalledExactlyOnceWith("/api/club/bootstrap", expect.objectContaining({
      headers: { authorization: "Bearer fictional-token-for-tests" },
    }))
  })

  it("ignores a late bootstrap response after another tab signs out", async () => {
    fake.start.mockResolvedValue(signedIn)
    let finish: (response: Response) => void = () => {}
    const fetcher = vi.fn(() => new Promise<Response>(resolve => { finish = resolve }))
    vi.stubGlobal("fetch", fetcher)

    render(<ServerRoot auth={auth} />)
    await waitFor(() => expect(fetcher).toHaveBeenCalledTimes(1))

    act(() => fake.listener?.())
    await screen.findByTestId("sign-in-password")
    await act(async () => finish(boot({ clubId: "fictional-club" })))

    expect(screen.getByTestId("sign-in-password")).toBeTruthy()
    expect(fake.finishWorkspace).not.toHaveBeenCalled()
  })

  it("removes an orphaned seat's recovery draft when the restored session is no longer a club member", async () => {
    fake.start.mockResolvedValue(signedIn)
    const account = { accountId: "account", clubId: "club", personId: "seat" }
    tabSettingsDrafts(account, () => true).stage("about-me", { name: "Before" }, { name: "My draft" })
    vi.stubGlobal("fetch", async () => new Response(JSON.stringify({ ok: false, reason: "not_member", message: "Club membership was removed." }), { status: 403 }))
    render(<ServerRoot auth={auth} />)
    await screen.findByText("Club membership was removed.")
    expect(sessionStorage.getItem(SETTINGS_DRAFTS_KEY)).toBeNull()
  })

  it("keeps password recovery ahead of opening the remembered club", async () => {
    fake.start.mockResolvedValue({ ...signedIn, recovery: true })
    window.localStorage.setItem("platypus.server.club", "fictional-club")
    const fetcher = vi.fn()
    vi.stubGlobal("fetch", fetcher)

    render(<ServerRoot auth={auth} />)

    await screen.findByRole("heading", { name: c.recovery.title })
    expect(fetcher).not.toHaveBeenCalled()
    expect(fake.finishWorkspace).not.toHaveBeenCalled()
  })

  it("replays the start-up once instead of showing sign-in when the same session renews after a 401", async () => {
    fake.start.mockResolvedValue(signedIn)
    fake.refresh.mockResolvedValue("ok")
    const refused = () => new Response(JSON.stringify({ ok: false, reason: "signin", message: "Sign in again to continue." }), { status: 401 })
    const fetcher = vi.fn().mockResolvedValueOnce(refused()).mockResolvedValueOnce(boot({ clubId: "fictional-club" }))
    vi.stubGlobal("fetch", fetcher)

    render(<ServerRoot auth={auth} />)

    await screen.findByText("Test workspace is ready")
    expect(fetcher).toHaveBeenCalledTimes(2)
    expect(fake.refresh).toHaveBeenCalledExactlyOnceWith("fictional-token-for-tests")
  })

  it("shows sign-in without a second start-up when the renewal reports the session gone", async () => {
    fake.start.mockResolvedValue(signedIn)
    fake.refresh.mockResolvedValue("gone")
    const fetcher = vi.fn(async () => new Response(JSON.stringify({ ok: false, reason: "signin", message: "Sign in again to continue." }), { status: 401 }))
    vi.stubGlobal("fetch", fetcher)

    render(<ServerRoot auth={auth} />)

    await screen.findByTestId("sign-in-password")
    expect(fetcher).toHaveBeenCalledTimes(1)
    expect(fake.start).toHaveBeenCalledTimes(1)
    expect(fake.finishWorkspace).not.toHaveBeenCalled()
  })

  it("offers Reload, not sign-in, when the preview site's own sign-in refuses the start-up", async () => {
    fake.start.mockResolvedValue(signedIn)
    const fetcher = vi.fn(async () => new Response("<html>Login Redirect</html>", { status: 401, headers: { "content-type": "text/html" } }))
    vi.stubGlobal("fetch", fetcher)

    render(<ServerRoot auth={auth} />)

    expect(await screen.findByRole("button", { name: c.sync.reload })).toBeTruthy()
    expect(screen.queryByTestId("sign-in-password")).toBeNull()
    expect(fake.refresh).not.toHaveBeenCalled()
  })

  it.each([["an older version", "1.0"], ["no stored version", null]])("asks an account with %s to accept the current Privacy Policy before opening its club", async (_label, stored) => {
    let version: string | null = stored
    fake.start.mockImplementation(async () => ({ ...signedIn, policyVersion: version }))
    fake.acceptPolicy.mockImplementation(async acceptance => { version = (acceptance as { privacy_policy_version: string }).privacy_policy_version; return null })
    const fetcher = vi.fn(async () => boot({ clubId: "fictional-club" }))
    vi.stubGlobal("fetch", fetcher)

    render(<ServerRoot auth={auth} />)

    await screen.findByRole("heading", { name: c.policyUpdate.title })
    expect(fetcher).not.toHaveBeenCalled()
    expect(fake.finishWorkspace).not.toHaveBeenCalled()
    fireEvent.click(screen.getByTestId("agree-privacy"))
    fireEvent.submit(screen.getByTestId("policy-update"))
    await screen.findByText("Test workspace is ready")
    expect(fake.acceptPolicy).toHaveBeenCalledTimes(1)
    expect(version).toBe(PRIVACY_POLICY_VERSION)
  })

  it("does not ask an account that accepted the current version", async () => {
    fake.start.mockResolvedValue(signedIn)
    vi.stubGlobal("fetch", vi.fn(async () => boot({ clubId: "fictional-club" })))

    render(<ServerRoot auth={auth} />)

    await screen.findByText("Test workspace is ready")
    expect(screen.queryByTestId("policy-update")).toBeNull()
    expect(fake.acceptPolicy).not.toHaveBeenCalled()
  })
})

// The owner (2026-12-12) opened his club's invite link while signed in as its president, picked a seat and landed on the dashboard
// with no word: join answered already_member and the club opened silently. A new account must reach the officer onboarding.
describe("joining from an invite link", () => {
  const INVITE = "0f1e2d3c-4b5a-4968-8776-655443322110"
  const seats = { ok: true, club: "Supply Chain Club", seats: [{ personId: "p-vp", name: "Vice president seat", role: "Vice President" }] }
  const club = {
    clubId: "club-1", version: 3, personId: "p-pres",
    state: { org: { name: "Supply Chain Club" }, people: [{ id: "p-pres", roleId: "r-pres" }], roles: [{ id: "r-pres", displayName: "President" }] },
  }
  const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status })
  const pendingSeat = () => {
    window.localStorage.setItem(PENDING_JOIN_KEY, JSON.stringify({ invite: INVITE, person: "p-vp", savedAt: Date.now() }))
    window.history.replaceState(null, "", `/#/join?invite=${INVITE}&person=p-vp`)
  }
  const invalid = () => json({ ok: false, reason: "invalid", message: "This invite is not valid." }, 400)

  it("sends a new account that claimed its seat to the officer onboarding", async () => {
    fake.start.mockResolvedValue(signedIn)
    pendingSeat()
    const joined = { ...club, personId: "p-vp" }
    const fetcher = vi.fn(async (url: string) => url === "/api/club/join" ? json({ ok: true, snapshot: joined }) : json({ ok: false, reason: "unexpected" }, 500))
    vi.stubGlobal("fetch", fetcher)

    render(<ServerRoot auth={auth} />)

    await screen.findByText("Test workspace is ready")
    expect(window.location.hash).toBe("#/welcome/member/invitation")
    expect(fake.finishWorkspace).toHaveBeenCalledWith(expect.anything(), joined)
    expect(window.localStorage.getItem(PENDING_JOIN_KEY)).toBeNull()
  })

  it("tells an account that is already in the club so, instead of opening the dashboard silently", async () => {
    fake.start.mockResolvedValue(signedIn)
    pendingSeat()
    const fetcher = vi.fn(async (url: string) => url === "/api/club/join"
      ? json({ ok: false, reason: "already_member", message: "You are already a member of this club." }, 409)
      : url.startsWith("/api/club/bootstrap") ? json({ ok: true, email: signedIn.email, snapshot: club }) : json({ ok: false }, 500))
    vi.stubGlobal("fetch", fetcher)

    render(<ServerRoot auth={auth} />)

    expect((await screen.findByTestId("already-member")).textContent).toBe(fill(c.alreadyMember.body, { club: "Supply Chain Club", role: "President" }))
    expect(screen.getByRole("heading", { name: fill(c.alreadyMember.title, { club: "Supply Chain Club" }) })).toBeTruthy()
    expect(fake.finishWorkspace).not.toHaveBeenCalled()
    expect(window.location.hash).toContain("#/join?invite=")
    expect(window.localStorage.getItem(PENDING_JOIN_KEY)).toBeNull()

    // Open my club opens the account's own club.
    fireEvent.click(screen.getByTestId("open-my-club"))
    await screen.findByText("Test workspace is ready")
    expect(window.location.hash).toBe("#/")
  })

  it("signing out from that screen shows the club's seats again for the officer's own account", async () => {
    fake.start.mockResolvedValueOnce(signedIn).mockResolvedValue({ signedIn: false, email: null, linkError: null, recovery: false, policyVersion: null })
    pendingSeat()
    vi.stubGlobal("fetch", vi.fn(async (url: string) => url === "/api/club/join"
      ? json({ ok: false, reason: "already_member", message: "You are already a member of this club." }, 409)
      : url.startsWith("/api/club/bootstrap") ? json({ ok: false, reason: "unavailable" }, 503)
      : url.startsWith("/api/club/seats") ? json(seats) : json({ ok: false }, 500)))

    render(<ServerRoot auth={auth} />)

    // Without the account's club the screen still says it plainly.
    expect((await screen.findByTestId("already-member")).textContent).toBe(fill(c.alreadyMember.bodyNoRole, { club: c.alreadyMember.clubFallback }))
    fireEvent.click(screen.getByTestId("already-member-sign-out"))
    await screen.findByTestId("join")
    expect(fake.signOut).toHaveBeenCalledOnce()
    expect(window.location.hash).toBe(`#/join?invite=${INVITE}`)
    expect(screen.getByRole("radio", { name: /Vice President/ })).toBeTruthy()
  })

  // Owner decision O-1: a seat saved for another email shows why, keeps the seat chosen, and offers signing out.
  it("tells an account whose email differs from the seat's saved email which email to use", async () => {
    fake.start.mockResolvedValue(signedIn)
    pendingSeat()
    vi.stubGlobal("fetch", vi.fn(async (url: string) => url === "/api/club/join"
      ? json({ ok: false, reason: "seat_email", message: "Server wording." }, 403)
      : url.startsWith("/api/club/seats") ? json(seats) : json({ ok: false }, 500)))

    render(<ServerRoot auth={auth} />)

    expect((await screen.findByRole("alert")).textContent).toBe(c.join.seatEmail)
    expect(c.join.seatEmail).toBe("This seat is saved for a different email. Sign in with the email your president added for you, or ask your president to update it.")
    expect((screen.getByRole("radio", { name: /Vice President/ }) as HTMLInputElement).checked).toBe(true)
    expect(fake.finishWorkspace).not.toHaveBeenCalled()
    expect(window.localStorage.getItem(PENDING_JOIN_KEY)).toBeNull()
    expect(window.location.hash).toContain(`#/join?invite=${INVITE}`)
  })

  // Audit A01: an incoming officer reopening a used handover link, signed in or not, saw "not valid" with only Try again.
  it("an invalid invite link leads into Platypus, signed in and signed out", async () => {
    fake.start.mockResolvedValue(signedIn)
    window.history.replaceState(null, "", `/#/join?invite=${INVITE}`)
    const fetcher = vi.fn(async (url: string) => url.startsWith("/api/club/seats") ? invalid()
      : url.startsWith("/api/club/bootstrap") ? boot(club) : json({ ok: false }, 500))
    vi.stubGlobal("fetch", fetcher)

    render(<ServerRoot auth={auth} />)

    expect((await screen.findByRole("alert")).textContent).toBe(c.join.invalid)
    fireEvent.click(screen.getByRole("button", { name: c.join.continueHome }))
    await screen.findByText("Test workspace is ready")
    expect(window.location.hash).toBe("#/")
    cleanup()

    // Signed out, the same link leads to the sign-in screen, not to the same failure again.
    fake.start.mockResolvedValue(signedOut)
    window.history.replaceState(null, "", `/#/join?invite=${INVITE}`)
    render(<ServerRoot auth={auth} />)
    expect((await screen.findByRole("alert")).textContent).toBe(c.join.invalid)
    fireEvent.click(screen.getByRole("button", { name: c.join.continueHome }))
    await screen.findByTestId("sign-in-password")
    expect(screen.queryByText(c.join.invalid)).toBeNull()
    expect(window.location.hash).toBe("#/")
  })

  // Audit A02: signed out, a full club's invite page had no way to sign in.
  it("a signed-out visitor to a full club's invite link can sign in", async () => {
    fake.start.mockResolvedValueOnce(signedOut).mockResolvedValue(signedIn)
    fake.signIn.mockResolvedValue({ ok: true })
    window.history.replaceState(null, "", `/#/join?invite=${INVITE}`)
    const fetcher = vi.fn(async (url: string) => url.startsWith("/api/club/seats") ? json({ ...seats, seats: [] })
      : url.startsWith("/api/club/bootstrap") ? boot(club) : json({ ok: false }, 500))
    vi.stubGlobal("fetch", fetcher)

    render(<ServerRoot auth={auth} />)

    await screen.findByText(c.join.none)
    fireEvent.click(screen.getByTestId("join-sign-in"))
    await screen.findByTestId("sign-in-password")
    expect(window.location.hash).toBe("#/")
    fireEvent.change(screen.getByLabelText(c.email), { target: { value: signedIn.email } })
    fireEvent.change(screen.getByLabelText(c.password), { target: { value: "fictional-test-password" } })
    fireEvent.submit(screen.getByTestId("sign-in-password"))
    await screen.findByText("Test workspace is ready")
    expect(fetcher).not.toHaveBeenCalledWith("/api/club/join", expect.anything())
  })

  // Audit A03: a seat picked on a shared computer was claimed for whichever account signed in there next.
  it("a pending seat without an invite in the address is shown, not claimed", async () => {
    fake.start.mockResolvedValue(signedIn)
    window.localStorage.setItem(PENDING_JOIN_KEY, JSON.stringify({ invite: INVITE, person: "p-vp", savedAt: Date.now() }))
    const fetcher = vi.fn(async (url: string) => url.startsWith("/api/club/seats") ? json(seats)
      : url.startsWith("/api/club/bootstrap") ? boot(club) : json({ ok: false }, 500))
    vi.stubGlobal("fetch", fetcher)

    render(<ServerRoot auth={auth} />)

    await screen.findByTestId("join")
    expect((screen.getByRole("radio", { name: /Vice President/ }) as HTMLInputElement).checked).toBe(true)
    expect(fetcher).not.toHaveBeenCalledWith("/api/club/join", expect.anything())
    expect(fake.finishWorkspace).not.toHaveBeenCalled()

    // Back forgets the seat and opens the account's own club.
    fireEvent.click(screen.getByTestId("join-back"))
    await screen.findByText("Test workspace is ready")
    expect(window.localStorage.getItem(PENDING_JOIN_KEY)).toBeNull()
    expect(fetcher).not.toHaveBeenCalledWith("/api/club/join", expect.anything())
  })
})

// Audit A04 and A06: Sign out stopped saving at once, and kept the last page (founder setup) for the next account.
describe("signing out", () => {
  const workspaceWith = (sync: { busy: boolean }) => {
    const stop = vi.fn()
    fake.finishWorkspace.mockReturnValue({ sync: Object.assign(sync, { onCreated: vi.fn(), stop }), state: {} } as never)
    return stop
  }

  it("sign out waits for unsaved changes", async () => {
    fake.start.mockResolvedValue(signedIn)
    vi.stubGlobal("fetch", vi.fn(async () => boot({ clubId: "fictional-club" })))
    const sync = { busy: true }
    const stop = workspaceWith(sync)
    render(<ServerRoot auth={auth} />)
    await screen.findByText("Test workspace is ready")

    // The change saves within the wait: sign-out goes ahead without a question.
    fireEvent.click(screen.getByRole("button", { name: "Mock sign out" }))
    await new Promise(resolve => setTimeout(resolve, 150))
    expect(fake.signOut).not.toHaveBeenCalled()
    expect(stop).not.toHaveBeenCalled()
    sync.busy = false
    await screen.findByTestId("sign-in-password")
    expect(fake.signOut).toHaveBeenCalledOnce()
    expect(screen.queryByRole("dialog")).toBeNull()
  })

  it("asks before signing out when changes are still not saved after the wait", async () => {
    fake.start.mockResolvedValue(signedIn)
    vi.stubGlobal("fetch", vi.fn(async () => boot({ clubId: "fictional-club" })))
    const stop = workspaceWith({ busy: true })
    render(<ServerRoot auth={auth} />)
    await screen.findByText("Test workspace is ready")

    const waitOut = async () => {
      vi.useFakeTimers()
      try {
        fireEvent.click(screen.getByRole("button", { name: "Mock sign out" }))
        await act(() => vi.advanceTimersByTimeAsync(5_200))
      } finally { vi.useRealTimers() }
      return screen.findByRole("dialog")
    }

    const dialog = await waitOut()
    expect(dialog.textContent).toContain(c.account.unsavedSignOut)
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }))
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull())
    expect(fake.signOut).not.toHaveBeenCalled()
    expect(stop).not.toHaveBeenCalled()
    expect(screen.getByText("Test workspace is ready")).toBeTruthy()

    await waitOut()
    fireEvent.click(screen.getByRole("button", { name: c.account.signOut }))
    await screen.findByTestId("sign-in-password")
    expect(fake.signOut).toHaveBeenCalledOnce()
    expect(stop).toHaveBeenCalled()
  })

  it("after sign-out the next account without a club sees Get started", async () => {
    fake.start.mockResolvedValue(signedIn)
    fake.signIn.mockResolvedValue({ ok: true })
    vi.stubGlobal("fetch", vi.fn(async () => boot(null)))
    workspaceWith({ busy: false })
    window.history.replaceState(null, "", "/#/welcome/founder/name")

    render(<ServerRoot auth={auth} />)
    await screen.findByText("Test workspace is ready")
    fireEvent.click(screen.getByRole("button", { name: "Mock sign out" }))
    await screen.findByTestId("sign-in-password")
    expect(window.location.hash).toBe("#/")

    fireEvent.change(screen.getByLabelText(c.email), { target: { value: "second@example.test" } })
    fireEvent.change(screen.getByLabelText(c.password), { target: { value: "fictional-test-password" } })
    fireEvent.submit(screen.getByTestId("sign-in-password"))
    await screen.findByTestId("start-choice")
  })
})

describe("password sign-in recovery", () => {
  it("submits a password filled without an input event only once, and explains a missing session", async () => {
    fake.start.mockResolvedValue(signedOut)
    let finish: (result: SignInResult) => void = () => {}
    fake.signIn.mockReturnValue(new Promise<SignInResult>(resolve => { finish = resolve }))
    const fetcher = vi.fn()
    vi.stubGlobal("fetch", fetcher)
    render(<ServerRoot auth={auth} />)

    const form = await screen.findByTestId("sign-in-password")
    const password = screen.getByLabelText(c.password)
    // Browser autofill may set the native value without firing a change event. Editing the email re-renders React.
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(password, "fictional-test-password")
    fireEvent.change(screen.getByLabelText(c.email), { target: { value: signedIn.email } })
    fireEvent.submit(form)
    fireEvent.submit(form)
    expect(fake.signIn).toHaveBeenCalledExactlyOnceWith(signedIn.email, "fictional-test-password")
    await act(async () => finish({ ok: true }))

    expect((await screen.findByRole("alert")).textContent).toBe(c.signIn.sessionLost)
    expect((screen.getByRole("button", { name: c.signIn.submit }) as HTMLButtonElement).disabled).toBe(false)
    expect(fetcher).not.toHaveBeenCalled()
    expect(fake.finishWorkspace).not.toHaveBeenCalled()

    fake.signIn.mockResolvedValue({ ok: true })
    const retryForm = screen.getByTestId("sign-in-password")
    fireEvent.change(screen.getByLabelText(c.email), { target: { value: signedIn.email } })
    fireEvent.change(screen.getByLabelText(c.password), { target: { value: "fictional-test-password" } })
    fireEvent.submit(retryForm)
    await waitFor(() => expect(screen.getByTestId("sign-in-password")).not.toBe(retryForm))
    expect((await screen.findByRole("alert")).textContent).toBe(c.signIn.sessionLost)
    expect(fake.signIn).toHaveBeenCalledTimes(2)
    expect(fetcher).not.toHaveBeenCalled()
  })

  it("reports a club sign-in refusal after refresh without mounting the workspace", async () => {
    fake.start.mockResolvedValue(signedIn)
    fake.refresh.mockResolvedValue("ok")
    const fetcher = vi.fn(async () => new Response(JSON.stringify({ ok: false, reason: "signin", message: "Sign in again." }), { status: 401 }))
    vi.stubGlobal("fetch", fetcher)
    render(<ServerRoot auth={auth} />)

    expect((await screen.findByRole("alert")).textContent).toBe(c.sync.signin)
    expect(fake.refresh).toHaveBeenCalledTimes(1)
    expect(fetcher).toHaveBeenCalledTimes(2)
    expect(fake.finishWorkspace).not.toHaveBeenCalled()
  })

  it("explains a sign-out that arrives before the post-password loading screen mounts", async () => {
    fake.start.mockResolvedValueOnce(signedOut).mockImplementation(async () => {
      fake.listener?.()
      return signedOut
    })
    fake.signIn.mockResolvedValue({ ok: true })
    const fetcher = vi.fn()
    vi.stubGlobal("fetch", fetcher)
    render(<ServerRoot auth={auth} />)

    const form = await screen.findByTestId("sign-in-password")
    fireEvent.change(screen.getByLabelText(c.email), { target: { value: signedIn.email } })
    fireEvent.change(screen.getByLabelText(c.password), { target: { value: "fictional-test-password" } })
    fireEvent.submit(form)
    expect((await screen.findByRole("alert")).textContent).toBe(c.sync.signin)
    expect(fetcher).not.toHaveBeenCalled()
    expect(fake.finishWorkspace).not.toHaveBeenCalled()
  })
})
