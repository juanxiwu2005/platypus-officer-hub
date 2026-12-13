import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react"
import { afterEach, describe, expect, it, vi } from "vitest"
import { SETTINGS_DRAFTS_KEY, tabSettingsDrafts } from "../../components/settings/draftRecovery"
import { ServerRoot } from "./ServerRoot"
import type { Auth, SignInResult } from "./auth"
import { serverCopy as c } from "./copy"

const fake = vi.hoisted(() => ({
  listener: null as (() => void) | null,
  start: vi.fn(),
  signIn: vi.fn(),
  refresh: vi.fn(),
  finishWorkspace: vi.fn(() => ({ sync: { onCreated: vi.fn(), stop: vi.fn() }, state: {} })),
}))

vi.mock("./auth", () => ({ restorePage: () => {} }))

vi.mock("./Workspace", () => ({
  createWorkspace: fake.finishWorkspace,
  Workspace: () => <p>Test workspace is ready</p>,
}))

const auth: Auth = {
  start: fake.start, signIn: fake.signIn, refresh: fake.refresh, token: async () => "fictional-token-for-tests",
  signUp: vi.fn(), resendConfirmation: vi.fn(), sendReset: vi.fn(), setPassword: vi.fn(),
  sendEmail: vi.fn(), verifyCode: vi.fn(), signOut: vi.fn(),
  onSignedOut(listener) {
    fake.listener = listener
    return () => { fake.listener = null }
  },
}
const signedIn = { signedIn: true, email: "member@example.test", linkError: null, recovery: false }
const signedOut = { ...signedIn, signedIn: false, email: null }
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

  it("can retry a preview's 401 without requesting another password or removing a draft", async () => {
    fake.start.mockResolvedValue(signedIn)
    const account = { accountId: "account", clubId: "club", personId: "seat" }
    tabSettingsDrafts(account, () => true).stage("about-me", { name: "Before" }, { name: "My draft" })
    const fetcher = vi.fn(async () => boot({ clubId: "fictional-club" }))
      .mockResolvedValueOnce(new Response("<html>Login Redirect</html>", { status: 401, headers: { "content-type": "text/html" } }))
    vi.stubGlobal("fetch", fetcher)

    render(<ServerRoot auth={auth} />)

    expect((await screen.findByRole("alert")).textContent).toBe(c.preview.locked)
    expect(screen.getByRole("button", { name: c.preview.reload })).toBeTruthy()
    expect(screen.queryByTestId("sign-in-password")).toBeNull()
    expect(fake.finishWorkspace).not.toHaveBeenCalled()
    expect(sessionStorage.getItem(SETTINGS_DRAFTS_KEY)).not.toBeNull()

    fireEvent.click(screen.getByRole("button", { name: c.retry }))
    await screen.findByText("Test workspace is ready")
    expect(fake.refresh).not.toHaveBeenCalled()
    expect(auth.signOut).not.toHaveBeenCalled()
    expect(fake.signIn).not.toHaveBeenCalled()
    expect(fetcher).toHaveBeenCalledTimes(2)
  })

  it("revalidates a selected invite seat after preview access returns and waits for Join", async () => {
    fake.start.mockResolvedValue(signedIn)
    window.history.replaceState(null, "", "/#/join?invite=12345678-1234-4234-8234-123456789abc")
    const fetcher = vi.fn(async (url: string) => url.endsWith("/join")
      ? new Response("<html>Login Redirect</html>", { status: 401, headers: { "content-type": "text/html" } })
      : new Response(JSON.stringify({ ok: true, club: "Fictional club", seats: [{ personId: "seat", name: "", role: "Operations lead" }] })))
    vi.stubGlobal("fetch", fetcher)

    render(<ServerRoot auth={auth} />)

    fireEvent.click(await screen.findByRole("radio", { name: "Operations lead" }))
    fireEvent.click(screen.getByRole("button", { name: c.join.join }))
    expect((await screen.findByRole("alert")).textContent).toBe(c.preview.locked)

    fireEvent.click(screen.getByRole("button", { name: c.retry }))
    expect((await screen.findByRole("radio", { name: "Operations lead" }) as HTMLInputElement).checked).toBe(true)
    expect(fetcher.mock.calls.map(([url]) => url.split("?")[0])).toEqual(["/api/club/seats", "/api/club/join", "/api/club/seats"])
    expect(fake.finishWorkspace).not.toHaveBeenCalled()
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
