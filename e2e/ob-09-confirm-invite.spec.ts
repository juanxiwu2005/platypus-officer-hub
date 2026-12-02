import { expect, test, type Page } from "@playwright/test"
import AxeBuilder from "@axe-core/playwright"
import { onboardingRecord } from "./ob-helpers"
import { onboardingCopy as c } from "../src/onboarding/copy"

// OB-09, ob-7 (2026-12-02): finishing setup (Continue on Who does what creates the club), Invite (one message to copy) and Ready, then the
// hand-over to the member preview. Run on desktop and phone. The server is not there (404). Nothing real is sent anywhere.
const scan = async (page: Page) => (await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"]).analyze()).violations.map(v => `${v.id}: ${v.nodes.map(n => n.target.join(" ")).join(" | ")}`)
type Saved = { viewerId: string; today: string; org: { name: string; mission: string; goals: unknown[]; inviteCode: string; setupCompletedOn: string | null }; events: { name: string; date: string }[]; roles: { id: string; fn: string; holderId: string | null; displayName: string }[]; people: { id: string; name: string; email: string; phone: string; setupCompletedOn: string | null }[] }
const demoRaw = (page: Page) => page.evaluate(() => localStorage.getItem("platypus.v1.demo"))
const demo = async (page: Page) => JSON.parse((await demoRaw(page)) ?? "null") as Saved
const draftSaved = (page: Page) => page.evaluate(() => new Promise<boolean>(resolve => {
  const open = indexedDB.open("platypus.docs", 1)
  open.onupgradeneeded = () => { open.result.createObjectStore("docs", { keyPath: "id" }) }
  open.onerror = () => resolve(false)
  open.onsuccess = () => { const get = open.result.transaction("docs", "readonly").objectStore("docs").get("onboarding-draft"); get.onsuccess = () => { open.result.close(); resolve(!!get.result) }; get.onerror = () => resolve(false) }
}))
/** Words you see at once inside <main>, without the screen-reader-only text, the message being edited and the chart's cards. */
const words = (page: Page) => page.evaluate(() => {
  const count = (s: string) => s.split(/\s+/).filter(w => /[\p{L}\p{N}]/u.test(w)).length
  const main = document.querySelector("main")!
  const skip = [...main.querySelectorAll<HTMLElement>(".sr-only, .hover-card, .ob7-card")].reduce((n, el) => n + count(el.innerText || el.textContent || ""), 0)
  return count(main.innerText) - skip
})

const requests = new WeakMap<Page, string[]>()
test.beforeEach(async ({ page }) => {
  const seen: string[] = []; requests.set(page, seen)
  page.on("request", r => seen.push(new globalThis.URL(r.url()).pathname))
  await page.route("**/api/**", r => r.fulfill({ status: 404, json: { message: "no server in this test" } }))
})
test.afterEach(async ({ page }) => {
  const seen = requests.get(page)!
  expect(seen.filter(p => /^\/api\/(org|workspace)/.test(p)), "no server storage").toEqual([])
  expect(seen.filter(p => p.startsWith("/api/") && p !== "/api/command" && p !== "/api/health"), "only existing interfaces").toEqual([])
})

const cont = (page: Page) => page.getByRole("button", { name: "Continue", exact: true }).click()
const t = c.founder
/** Begin a recorded walkthrough on the founder flow's first screen. */
const begin = async (page: Page) => {
  await page.goto("/?walkthrough=1#/welcome/start")                     // the same door Start walkthrough and Replay walkthrough use
  await expect(page.getByRole("heading", { level: 1, name: t.name.title })).toBeVisible()
}
/** Name → Mission (the first idea) → Start (Standard officers) → Work groups → Who does what. */
const toTeam = async (page: Page, club = "Maple Club") => {
  await begin(page)
  await page.getByLabel("Club name").fill(club)
  await cont(page)
  await page.getByRole("button", { name: t.mission.presets[0] }).click()
  await cont(page)
  await page.getByRole("button", { name: new RegExp(t.start.standard) }).click()
  await expect(page).toHaveURL(/#\/welcome\/founder\/groups$/)
  await cont(page)
  await expect(page.getByRole("heading", { level: 1, name: t.team.title })).toBeVisible()
}
const toInvite = async (page: Page, club?: string) => { await toTeam(page, club); await cont(page); await expect(page).toHaveURL(/#\/welcome\/founder\/invite$/) }
const toReady = async (page: Page, club?: string) => { await toInvite(page, club); await cont(page); await expect(page).toHaveURL(/#\/welcome\/founder\/ready$/) }
const message = (page: Page) => page.getByRole("textbox", { name: t.invite.text })

test("Continue on Who does what creates the club once (a double click too): name, mission, work groups, automatic reminders, no first event", async ({ page }) => {
  await toTeam(page)
  await expect(page.getByTestId("replace-warning")).toHaveCount(0)      // the first time, nothing is replaced
  await page.getByRole("button", { name: "Continue", exact: true }).dblclick()
  await expect(page).toHaveURL(/#\/welcome\/founder\/invite$/)
  await expect(page.getByRole("heading", { level: 1, name: t.invite.title })).toBeVisible()
  await expect.poll(async () => (await demo(page)).org.name).toBe("Maple Club")
  const s = await demo(page) as Saved & { org: { settings: { reminderMode: string }; workflowTeams: { name: string }[] } }
  // No setup event any more; the three sample event templates the workspace keeps (P3-A) are there once (the double click made one club).
  expect(s.events.map(e => e.name)).toEqual(["Networking Night", "Spring Speaker Night", "Founder Dinner"])
  expect(s.org.setupCompletedOn).toBe(s.today)
  expect(s.org.inviteCode).toMatch(/^[0-9a-f-]{36}$/)
  expect(s.org.mission).toBe(t.mission.presets[0])
  expect(s.org.goals).toEqual([])
  expect(s.org.settings.reminderMode).toBe("auto_email")
  expect(s.org.workflowTeams.map(x => x.name)).toEqual(["Club leadership", "Operations", "Marketing", "Finance"])
  expect(s.roles.map(r => r.displayName)).toEqual(expect.arrayContaining(["President", "Vice president", "Treasurer", "Events lead", "Marketing lead", "Secretary"]))
  await expect(message(page)).toHaveValue(new RegExp(`#/join\\?invite=${s.org.inviteCode}`))
  const attempt = (await onboardingRecord(page)).attempts.at(-1)!
  expect(attempt.setupChoice).toBe("start-workspace")
  expect(attempt.steps.map(x => `${x.step}:${x.event}`)).toEqual(expect.arrayContaining(["founder.team:leave", "founder.invite:enter"]))
  await page.waitForTimeout(1500)                                       // past the draft's own save delay
  expect(await draftSaved(page), "the saved draft is deleted").toBe(false)
})

test("the replace warning and Keep current demo show only after a club was already set up", async ({ page }) => {
  await toInvite(page)
  await page.reload()                                                   // a fresh draft; the club made above stays
  await toTeam(page, "Second Club")
  await expect(page.getByTestId("replace-warning")).toHaveText("This replaces the current demo workspace.")
  const before = await demoRaw(page)
  await page.getByRole("button", { name: t.team.keep }).click()         // changes nothing and ends the attempt as exited
  await expect(page).toHaveURL(/#\/$/)
  expect(await demoRaw(page)).toBe(before)
  const attempts = (await onboardingRecord(page)).attempts
  expect(attempts.at(-1)!.outcome).toBe("exited")
  expect(attempts.at(-1)!.setupChoice).toBe("keep-demo")
})

test("an old Confirm address lands on Who does what; Back walks the screens with every answer kept, and nothing is created", async ({ page }) => {
  await toTeam(page)
  await page.evaluate(() => { location.hash = "#/welcome/founder/confirm" })
  await expect(page).toHaveURL(/#\/welcome\/founder\/team$/)
  await page.getByRole("button", { name: "Back" }).click()
  await expect(page).toHaveURL(/#\/welcome\/founder\/groups$/)
  await page.getByRole("button", { name: "Back" }).click()
  await expect(page.getByRole("button", { name: new RegExp(t.start.standard) })).toHaveAttribute("aria-pressed", "true")
  await page.getByRole("button", { name: "Back" }).click()
  await expect(page.getByRole("textbox", { name: t.mission.field })).toHaveValue(t.mission.presets[0])
  await page.getByRole("button", { name: "Back" }).click()
  await expect(page.getByLabel("Club name")).toHaveValue("Maple Club")
  expect((await demo(page))?.org.setupCompletedOn ?? null, "nothing was created").toBeNull()
})

test("Invite: one message to copy, as an email or for a group chat, with the club's link and no officer details; no list, no Back, nothing sent", async ({ page, context, browserName }) => {
  if (browserName === "chromium") await context.grantPermissions(["clipboard-read", "clipboard-write"]).catch(() => undefined)
  await toInvite(page)
  const s = await demo(page)
  const link = `${new globalThis.URL(page.url()).origin}/#/join?invite=${encodeURIComponent(s.org.inviteCode)}`
  const president = s.people.find(p => p.id === s.roles.find(r => r.fn === "president")!.holderId)!.name
  await expect(message(page)).toHaveValue(new RegExp(`^Subject: Join Maple Club on Platypus\n`))
  for (const part of [link, president, "Maple Club"]) await expect(message(page)).toHaveValue(new RegExp(part.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")))
  for (const p of s.people.filter(x => x.name !== president)) { if (p.email) await expect(message(page)).not.toHaveValue(new RegExp(p.email.replace(/\./g, "\\."))) }
  await expect(page.locator("main a[href]")).toHaveCount(0)                                  // nothing opens a mail or chat app
  await expect(page.getByRole("list", { name: "Officers" })).toHaveCount(0)
  await expect(page.locator("main")).not.toContainText("Open position")
  await expect(page.getByRole("button", { name: "Back" })).toHaveCount(0)
  await page.getByRole("button", { name: t.invite.chat }).click()
  await expect(message(page)).toHaveValue(`Hey team! Maple Club is on Platypus now. Join here and pick your role (2 min): ${link}`)
  await message(page).fill("Join us: " + link)
  await page.getByRole("button", { name: t.invite.copyMessage }).click()
  await expect(page.getByRole("button", { name: `✓ ${t.invite.copied}` })).toBeVisible()
  expect(await page.evaluate(() => navigator.clipboard.readText()).catch(() => "Join us: " + link)).toBe("Join us: " + link)
  await page.getByRole("button", { name: t.invite.reset }).click()
  await expect(message(page)).toHaveValue(/^Hey team!/)
  await page.getByRole("button", { name: t.invite.copyLink }).click()
  expect(await page.evaluate(() => navigator.clipboard.readText()).catch(() => link)).toBe(link)
})

test("Copy without clipboard access selects the message and says what to do", async ({ page }) => {
  await toInvite(page)
  await page.evaluate(() => { Object.defineProperty(navigator, "clipboard", { value: { writeText: () => Promise.reject(new Error("blocked")) }, configurable: true }) })
  await page.getByRole("button", { name: t.invite.copyMessage }).click()
  await expect(page.getByText(t.invite.copyFailed)).toBeVisible()
  await expect(message(page)).toBeFocused()
})

test("Ready shows the club and its chart; See what your officers will see continues the same attempt into the member preview", async ({ page }) => {
  await toReady(page)
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Maple Club is ready.")
  await expect(page.locator(".ob7-card")).toHaveCount(6)
  await expect(page.locator(".ob7-stats")).toContainText("6")
  const before = (await onboardingRecord(page)).attempts.length
  await page.getByRole("button", { name: t.ready.preview }).click()
  await expect(page).toHaveURL(/#\/welcome\/member\/invitation$/)
  expect((await onboardingRecord(page)).attempts.at(-1)!.outcome, "the attempt is still open").toBeUndefined()
  await cont(page); await cont(page)                                                           // Invitation, Reminders
  await expect(page).toHaveURL(/member\/busy-weeks$/)
  await cont(page)                                                                             // Busy weeks
  await expect(page).toHaveURL(/member\/done$/)
  await page.getByRole("button", { name: "Open my tasks" }).click()
  await expect(page).toHaveURL(/#\/tasks$/)
  const record = await onboardingRecord(page)
  expect(record.attempts, "one attempt for the whole walkthrough").toHaveLength(before)
  const attempt = record.attempts.at(-1)!
  expect(attempt.outcome).toBe("completed")
  expect(attempt.flowVersion).toBe("ob-7")
  const steps = attempt.steps.map(x => x.step)
  for (const gone of ["founder.reminders", "founder.constitution", "founder.goals", "founder.first-event", "founder.confirm", "member.you", "member.about"]) expect(steps, gone).not.toContain(gone)
  for (const id of ["founder.name", "founder.mission", "founder.start", "founder.groups", "founder.team", "founder.invite", "founder.ready", "member.invitation", "member.reminders", "member.busy-weeks", "member.done"]) expect(steps, id).toContain(id)
})

test("Go to Reminders on Ready ends the walkthrough as completed", async ({ page }) => {
  await toReady(page)
  await page.getByRole("button", { name: t.ready.today }).click()
  await expect(page).toHaveURL(/#\/$/)
  expect((await onboardingRecord(page)).attempts.at(-1)!.outcome).toBe("completed")
})

test("Who does what, Invite and Ready have no accessibility problems, in light and dark, and stay short", async ({ page }) => {
  for (const scheme of ["light", "dark"] as const) {
    await page.emulateMedia({ colorScheme: scheme })
    await toTeam(page)
    expect(await scan(page), `team ${scheme}`).toEqual([])
    await cont(page)
    await expect(page).toHaveURL(/founder\/invite$/)
    expect(await scan(page), `invite ${scheme}`).toEqual([])
    expect(await words(page), "invite words").toBeLessThanOrEqual(20)
    await cont(page)
    await expect(page).toHaveURL(/founder\/ready$/)
    expect(await scan(page), `ready ${scheme}`).toEqual([])
    expect(await words(page), "ready words").toBeLessThanOrEqual(30)
    const box = await page.locator("main").evaluate(el => ({ over: el.scrollWidth > el.clientWidth + 1 }))
    expect(box.over, "no sideways scroll").toBe(false)
  }
})
