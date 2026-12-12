import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react"
import { useState } from "react"
import { MemoryRouter, useNavigate } from "react-router-dom"
import { afterEach, expect, it, vi } from "vitest"
import { AskPanel } from "../components/rail/AskPanel"
import { RailProvider } from "../components/rail/RailContext"
import { seedDemo } from "../data/seed"
import { StoreProvider } from "../data/store"
import { ServerSessionContext, type ServerSession } from "../server/session"

// Juanxi, 2026-12-12: "When I switch between Reminders, Plan, Team and Playbook, the answer is cut off." A new page used to cancel
// the message on its way. Now the answer arrives on the new page, and when the panel closed meanwhile (a phone or tablet closes it
// on a new page), the answer is saved to the chat and a reopened panel shows it.
afterEach(() => { cleanup(); localStorage.clear(); vi.unstubAllGlobals() })

function Shell() {
  const navigate = useNavigate()
  const [open, setOpen] = useState(true)
  return <>
    <button type="button" onClick={() => navigate("/team")}>Go to Team</button>
    <button type="button" onClick={() => setOpen(o => !o)}>Toggle panel</button>
    {open && <AskPanel />}
  </>
}
function stubChat() {
  let finish!: (response: Response) => void
  const answer = new Promise<Response>(resolve => { finish = resolve })
  const request = vi.fn((url: string) => url === "/api/chat" ? answer : Promise.resolve(Response.json({ ok: true })))
  vi.stubGlobal("fetch", request)
  return { request, finish }
}
const mount = () => render(<MemoryRouter initialEntries={["/playbook"]}><StoreProvider initial={seedDemo(undefined, "v2")}><RailProvider><Shell /></RailProvider></StoreProvider></MemoryRouter>)
async function ask(request: ReturnType<typeof vi.fn>) {
  fireEvent.change(screen.getByRole("textbox", { name: "Message Platypus" }), { target: { value: "Tell me something fun about the club" } })
  fireEvent.click(screen.getByRole("button", { name: /^Send$/ }))
  await waitFor(() => expect(request).toHaveBeenCalledWith("/api/chat", expect.anything()))
}

it("an answer still arrives after moving to another page", async () => {
  const { request, finish } = stubChat()
  mount()
  await ask(request)
  fireEvent.click(screen.getByRole("button", { name: "Go to Team" }))
  expect(screen.getByTestId("ai-wait")).toBeTruthy()
  await act(async () => finish(Response.json({ source: "ai", cards: [{ kind: "text", text: "The club has a lot going on." }] })))
  expect(await screen.findByText("The club has a lot going on.")).toBeTruthy()
  expect(screen.queryByTestId("ai-wait")).toBeNull()
})

it("an answer that arrives while the panel is closed shows when it opens again", async () => {
  const { request, finish } = stubChat()
  mount()
  await ask(request)
  fireEvent.click(screen.getByRole("button", { name: "Toggle panel" }))
  fireEvent.click(screen.getByRole("button", { name: "Toggle panel" }))
  expect(screen.getByTestId("ai-wait")).toBeTruthy()
  await act(async () => finish(Response.json({ source: "ai", cards: [{ kind: "text", text: "Answer while away." }] })))
  expect(await screen.findByText("Answer while away.")).toBeTruthy()
  expect(screen.queryByTestId("ai-wait")).toBeNull()
  expect(localStorage.getItem("platypus.v1.chat")).toContain("Answer while away.")
})

it("an answer that arrives with the panel closed is saved for later", async () => {
  const { request, finish } = stubChat()
  mount()
  await ask(request)
  fireEvent.click(screen.getByRole("button", { name: "Toggle panel" }))
  await act(async () => finish(Response.json({ source: "ai", cards: [{ kind: "text", text: "Saved while closed." }] })))
  await waitFor(() => expect(localStorage.getItem("platypus.v1.chat")).toContain("Saved while closed."))
  fireEvent.click(screen.getByRole("button", { name: "Toggle panel" }))
  expect(await screen.findByText("Saved while closed.")).toBeTruthy()
})

it("keeps stored history and in-flight answers with the verified account", async () => {
  const { request, finish } = stubChat()
  const initial = seedDemo(undefined, "v2")
  let accountId = "account-a"
  const session: ServerSession = { email: null, menu: null, chatScope: () => ({ accountId, clubId: initial.org.id, personId: initial.viewerId }) }
  const view = () => <MemoryRouter initialEntries={["/playbook"]}><StoreProvider initial={initial}>
    <ServerSessionContext.Provider value={session}><RailProvider><Shell /></RailProvider></ServerSessionContext.Provider>
  </StoreProvider></MemoryRouter>
  const { rerender } = render(view())
  await ask(request)
  fireEvent.click(screen.getByRole("button", { name: "Toggle panel" }))
  accountId = "account-b"
  rerender(view())
  fireEvent.click(screen.getByRole("button", { name: "Toggle panel" }))
  expect(screen.queryByText("Tell me something fun about the club")).toBeNull()
  expect(screen.queryByTestId("ai-wait")).toBeNull()
  await act(async () => finish(Response.json({ source: "ai", cards: [{ kind: "text", text: "Private reply from account A." }] })))
  expect(screen.queryByText("Private reply from account A.")).toBeNull()
  expect(localStorage.getItem("platypus.v1.chat")).toBeNull()
  accountId = "account-a"
  rerender(view())
  expect(screen.getByText("Tell me something fun about the club")).toBeTruthy()
})
