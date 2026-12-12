import { act, cleanup, render, screen, waitFor } from "@testing-library/react"
import { afterEach, describe, expect, it, vi } from "vitest"
import { SETTINGS_DRAFTS_KEY, tabSettingsDrafts } from "../../components/settings/draftRecovery"
import { ServerRoot } from "./ServerRoot"
import { serverCopy as c } from "./copy"

const fake = vi.hoisted(() => ({
  listener: null as (() => void) | null,
  start: vi.fn(),
  token: vi.fn(async (): Promise<string | null> => "fictional-token-for-tests"),
  signOut: vi.fn(async () => {}),
  notice: vi.fn((): string | null => null),
  refresh: vi.fn(async () => "gone" as const),
  finishWorkspace: vi.fn(() => ({ sync: { onCreated: vi.fn(), stop: vi.fn() }, state: {} })),
}))

vi.mock("./auth", () => ({
  createAuth: () => ({
    start: fake.start,
    token: fake.token,
    signOut: fake.signOut,
    notice: fake.notice,
    refresh: fake.refresh,
    onSignedOut: (listener: () => void) => {
      fake.listener = listener
      return () => { fake.listener = null }
    },
  }),
  restorePage: () => {},
}))

vi.mock("./Workspace", () => ({
  createWorkspace: fake.finishWorkspace,
  Workspace: () => <p>Test workspace is ready</p>,
}))

const config = { url: "https://fictional.supabase.co", publishableKey: "sb_publishable_test" }
const signedIn = { signedIn: true, email: "member@example.test", linkError: null, recovery: false }
const boot = (snapshot: unknown) => new Response(JSON.stringify({ ok: true, email: signedIn.email, snapshot }))

afterEach(() => {
  cleanup()
  window.localStorage.clear()
  window.sessionStorage.clear()
  window.history.replaceState(null, "", "/")
  vi.unstubAllGlobals()
  vi.clearAllMocks()
})

describe("server startup", () => {
  it("uses one authenticated club request and mounts the signed-in workspace", async () => {
    fake.start.mockResolvedValue(signedIn)
    const fetcher = vi.fn(async () => boot({ clubId: "fictional-club" }))
    vi.stubGlobal("fetch", fetcher)

    render(<ServerRoot config={config} />)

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

    render(<ServerRoot config={config} />)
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
    render(<ServerRoot config={config} />)
    await screen.findByText("Club membership was removed.")
    expect(sessionStorage.getItem(SETTINGS_DRAFTS_KEY)).toBeNull()
  })

  it("keeps password recovery ahead of opening the remembered club", async () => {
    fake.start.mockResolvedValue({ ...signedIn, recovery: true })
    window.localStorage.setItem("platypus.server.club", "fictional-club")
    const fetcher = vi.fn()
    vi.stubGlobal("fetch", fetcher)

    render(<ServerRoot config={config} />)

    await screen.findByRole("heading", { name: c.recovery.title })
    expect(fetcher).not.toHaveBeenCalled()
    expect(fake.finishWorkspace).not.toHaveBeenCalled()
  })

  it("tries once more instead of signing out when a 401 arrives while the session is still saved", async () => {
    fake.start.mockResolvedValue(signedIn)
    const refused = () => new Response(JSON.stringify({ ok: false, reason: "signin", message: "Sign in again to continue." }), { status: 401 })
    const fetcher = vi.fn().mockResolvedValueOnce(refused()).mockResolvedValueOnce(boot({ clubId: "fictional-club" }))
    vi.stubGlobal("fetch", fetcher)

    render(<ServerRoot config={config} />)

    await screen.findByText("Test workspace is ready")
    expect(fetcher).toHaveBeenCalledTimes(2)
    expect(fake.signOut).not.toHaveBeenCalled()
  })

  it("signs out after the one extra try when the server still refuses the session", async () => {
    fake.start.mockResolvedValue(signedIn)
    const fetcher = vi.fn(async () => new Response(JSON.stringify({ ok: false, reason: "signin", message: "Sign in again to continue." }), { status: 401 }))
    vi.stubGlobal("fetch", fetcher)

    render(<ServerRoot config={config} />)

    await screen.findByTestId("sign-in-password")
    expect(fetcher).toHaveBeenCalledTimes(2)
    expect(fake.signOut).toHaveBeenCalledOnce()
  })

  it("goes straight to sign-in with the reason when the saved session has ended", async () => {
    fake.start.mockResolvedValue(signedIn)
    fake.token.mockResolvedValueOnce(null).mockResolvedValueOnce(null)
    fake.notice.mockReturnValueOnce(c.signIn.lapsed)
    const fetcher = vi.fn()
    vi.stubGlobal("fetch", fetcher)

    render(<ServerRoot config={config} />)

    await screen.findByText(c.signIn.lapsed)
    expect(screen.getByTestId("sign-in-password")).toBeTruthy()
    expect(fetcher).not.toHaveBeenCalled()
  })
})
