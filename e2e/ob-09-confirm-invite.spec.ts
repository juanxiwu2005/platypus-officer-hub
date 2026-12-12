import { expect, test, type Page } from "@playwright/test"
import AxeBuilder from "@axe-core/playwright"
import { onboardingRecord } from "./ob-helpers"
import { chooseReminders, markAvailability, passAvailabilityAndReminders } from "./setupHelpers"
import { remindersCopy } from "../src/onboarding/reminders/copy"
import { onboardingCopy as c } from "../src/onboarding/copy"
import { availabilityCopy } from "../src/onboarding/availability/copy"

// OB-09, ob-7 (2026-12-02): finishing setup (Continue on Who does what creates the club), the local officer preview link and Ready, then the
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
const toInvite = async (page: Page, club?: string) => { await toTeam(page, club); await cont(page); await passAvailabilityAndReminders(page) }
const toReady = async (page: Page, club?: string) => { await toInvite(page, club); await cont(page); await expect(page).toHaveURL(/#\/welcome\/founder\/ready$/) }
const previewMessage = (page: Page) => page.getByRole("textbox", { name: t.invite.text })

test("Continue on Who does what creates the club once (a double click too): name, mission, work groups, automatic reminders, no first event", async ({ page }) => {
  await toTeam(page)
  await expect(page.getByTestId("replace-warning")).toHaveCount(0)      // the first time, nothing is replaced
  await page.getByRole("button", { name: "Continue", exact: true }).dblclick()
  // The club exists now; the president's availability comes next (required since 2026-12-12).
  await expect(page).toHaveURL(/#\/welcome\/founder\/availability$/)
  await expect(page.getByRole("heading", { level: 1, name: availabilityCopy.title })).toBeVisible()
  await expect.poll(async () => (await demo(page)).org.name).toBe("Maple Club")
  await passAvailabilityAndReminders(page)                              // Availability and Reminders (2026-12-12), then Invite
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
  await expect(previewMessage(page)).toHaveValue(new RegExp(`#/join\\?invite=${s.org.inviteCode}`))
  const attempt = (await onboardingRecord(page)).attempts.at(-1)!
  expect(attempt.setupChoice).toBe("start-workspace")
  expect(attempt.steps.map(x => `${x.step}:${x.event}`)).toEqual(expect.arrayContaining(["founder.team:leave", "founder.invite:enter"]))
  await page.waitForTimeout(1500)                                       // past the draft's own save delay
  expect(await draftSaved(page), "the saved draft is deleted").toBe(false)
})

test("the replace warning and Keep current demo appear after a club was already set up", async ({ page }) => {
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

test("the founder link opens this club in the same browser profile only", async ({ page, context, browser }) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"])
  await toInvite(page)
  const s = await demo(page)
  const link = `${new globalThis.URL(page.url()).origin}/#/join?invite=${encodeURIComponent(s.org.inviteCode)}`
  await expect(page.getByText(t.invite.localOnly, { exact: true })).toBeVisible()
  const email = await previewMessage(page).inputValue()
  expect(email).toContain("Subject: Preview officer setup for Maple Club")
  expect(email).toContain("in the browser profile where the club was set up")
  expect(email).toContain(link)
  for (const person of s.people) { if (person.email) expect(email).not.toContain(person.email) }
  await expect(page.locator("main a[href]")).toHaveCount(0)
  await expect(page.getByRole("button", { name: "Back" })).toHaveCount(0)
  await page.getByRole("button", { name: t.invite.copyMessage }).click()
  await expect(page.getByRole("button", { name: `✓ ${t.invite.copied}` })).toBeVisible()
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(email)

  await page.getByRole("button", { name: t.invite.chat }).click()
  const chat = `Preview Maple Club officer setup in the browser profile where the club was set up: ${link}`
  await expect(previewMessage(page)).toHaveValue(chat)
  await previewMessage(page).fill(`Fictional team preview. ${chat}`)
  await page.getByRole("button", { name: t.invite.copyMessage }).click()
  await expect(page.getByRole("button", { name: `✓ ${t.invite.copied}` })).toBeVisible()
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(`Fictional team preview. ${chat}`)
  await page.getByRole("button", { name: t.invite.reset }).click()
  await expect(previewMessage(page)).toHaveValue(chat)
  await page.getByRole("button", { name: t.invite.copyLink }).click()
  await expect(page.getByRole("button", { name: `✓ ${t.invite.copied}` })).toBeVisible()
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(link)

  const sameBrowser = await context.newPage()
  await sameBrowser.goto(link)
  await expect(sameBrowser.getByRole("heading", { name: "Maple Club" })).toBeVisible()
  await expect(sameBrowser.getByTestId("member-strip")).toContainText("Previewing as")
  await sameBrowser.close()

  const other = await browser.newContext({ viewport: page.viewportSize() })
  try {
    const otherPage = await other.newPage()
    await otherPage.goto(link)
    await expect(otherPage.getByRole("heading", { name: c.invalidInvite })).toBeVisible()
    await expect(otherPage.getByText(c.member.invitation.invalidTip)).toBeVisible()
    await expect(otherPage.getByRole("button", { name: "Continue", exact: true })).toHaveCount(0)
    await expect(otherPage.getByRole("link", { name: c.member.invitation.invalidHome })).toBeVisible()
  } finally { await other.close() }
})

test("blocked clipboard access selects the preview message and explains manual copy", async ({ page }) => {
  await toInvite(page)
  await page.evaluate(() => { Object.defineProperty(navigator, "clipboard", { value: { writeText: () => Promise.reject(new Error("blocked")) }, configurable: true }) })
  await page.getByRole("button", { name: t.invite.copyMessage }).click()
  await expect(page.getByText(t.invite.copyFailed)).toBeVisible()
  await expect(previewMessage(page)).toBeFocused()
  expect(await previewMessage(page).evaluate((input: HTMLTextAreaElement) => input.selectionStart === 0 && input.selectionEnd === input.value.length)).toBe(true)
})

test("Ready shows the club and its chart, and offers no member preview (2026-12-12)", async ({ page }) => {
  await toReady(page)
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Maple Club is ready.")
  await expect(page.locator(".ob7-card")).toHaveCount(6)
  await expect(page.locator(".ob7-stats")).toContainText("6")
  await expect(page.getByRole("button", { name: "See what your officers will see" })).toHaveCount(0)
  await expect(page.getByRole("button", { name: t.ready.today })).toBeVisible()
})

test("Go to Reminders on Ready ends the walkthrough as completed", async ({ page }) => {
  await toReady(page)
  await page.getByRole("button", { name: t.ready.today }).click()
  await expect(page).toHaveURL(/#\/$/)
  const attempt = (await onboardingRecord(page)).attempts.at(-1)!
  expect(attempt.outcome).toBe("completed")
  expect(attempt.flowVersion).toBe("ob-7")
  const steps = attempt.steps.map(x => x.step)
  for (const gone of ["founder.constitution", "founder.goals", "founder.first-event", "founder.confirm", "member.invitation", "member.reminders", "member.done"]) expect(steps, gone).not.toContain(gone)
  for (const id of ["founder.name", "founder.mission", "founder.start", "founder.groups", "founder.team", "founder.availability", "founder.reminders", "founder.invite", "founder.ready"]) expect(steps, id).toContain(id)
})

test("Who does what, Availability, Reminders, Invite and Ready have no accessibility problems, in light and dark, and stay short", async ({ page }) => {
  for (const scheme of ["light", "dark"] as const) {
    await page.emulateMedia({ colorScheme: scheme })
    await toTeam(page)
    expect(await scan(page), `team ${scheme}`).toEqual([])
    await cont(page)
    if (scheme === "dark") await page.getByRole("button", { name: t.team.replace, exact: true }).click()
    await expect(page).toHaveURL(/founder\/availability$/)
    expect(await scan(page), `availability ${scheme}`).toEqual([])
    const grid = await page.locator("main").evaluate(el => el.scrollWidth > el.clientWidth + 1)
    expect(grid, "the availability grid fits without sideways scroll").toBe(false)
    await markAvailability(page)
    await expect(page.getByRole("heading", { level: 1, name: remindersCopy.title })).toBeVisible()
    expect(await scan(page), `reminders ${scheme}`).toEqual([])
    expect(await words(page), "reminders words").toBeLessThanOrEqual(70)
    await chooseReminders(page)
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
