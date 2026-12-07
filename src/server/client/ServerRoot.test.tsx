import { act, cleanup, render, screen, waitFor } from "@testing-library/react"
import { afterEach, describe, expect, it, vi } from "vitest"
import { ServerRoot } from "./ServerRoot"
import { serverCopy as c } from "./copy"

const fake = vi.hoisted(() => ({
  listener: null as (() => void) | null,
  start: vi.fn(),
  finishWorkspace: vi.fn(() => ({ sync: { onCreated: vi.fn(), stop: vi.fn() }, state: {} })),
}))

vi.mock("./auth", () => ({
  createAuth: () => ({
    start: fake.start,
    token: async () => "fictional-token-for-tests",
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
})
