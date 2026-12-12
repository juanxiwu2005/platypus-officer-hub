import { expect, test, type Page } from "@playwright/test"
import { waitOn } from "./taskHelpers"
import AxeBuilder from "@axe-core/playwright"
import { closeRail, demoClock, viewAs } from "./helpers"
import { savedDemo } from "./demo-contract"
import { openBand, openEmail as openEmailTile, openTaskTile, showAllLights } from "./reminderHelpers"
import type { DemoState, ReminderMode, ReminderRule } from "../src/data/types"
import { applySchedule } from "../src/engine/schedule"
import { addDays } from "../src/lib/dates"

// FB-8 (docs/feedback-fix/PLAN.md §12.2), redrawn as concept F (2026-11-19): the home page is the reminder centre; one email per person;
// the two reminder modes (§7a withdrew "I review, then I send") really behave differently; the navigation is Reminders, Plan, Team, Handoff, Rules; Partners is temporarily archived.
// Nothing is ever sent: no request leaves the browser. Set FB8_SHOTS=<folder> to also save screenshots of each state for a visual check.
const SHOTS = process.env.FB8_SHOTS
const shot = async (page: Page, name: string, isMobile: boolean) => { if (SHOTS) await page.screenshot({ path: `${SHOTS}/${name}-${isMobile ? "phone" : "desktop"}.png`, fullPage: true }) }
const scan = async (page: Page) => (await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"]).analyze()).violations.map(v => `${v.id}: ${v.nodes.map(n => n.target.join(" ")).slice(0, 3).join(" ; ")}`)

const requests = new WeakMap<Page, string[]>()
test.beforeEach(async ({ page, context }) => {
  const seen: string[] = []; requests.set(page, seen)
  page.on("request", q => seen.push(q.url()))
  await page.route("**/api/**", q => q.fulfill({ status: 503, json: { message: "no server in this test" } }))
  await context.route(url => url.hostname !== "localhost" && url.hostname !== "127.0.0.1", q => q.abort())
})
test.afterEach(async ({ page }) => {
  // Nothing is sent and no outside address is opened (the Gmail draft left with "I review, then I send", §7a).
  const outside = requests.get(page)!.map(u => new URL(u)).filter(u => u.hostname !== "localhost" && u.hostname !== "127.0.0.1" && u.hostname !== "mail.google.com")
  expect(outside.map(String), "nothing leaves the browser").toEqual([])
})

const demo = (page: Page) => page.evaluate(() => JSON.parse(localStorage.getItem("platypus.v1.demo")!) as DemoState)
const TASKS = ["centre-room", "centre-layout", "centre-access", "centre-next"]
/** Begin with an older saved club; loading it upgrades it to the current rule plan (S2). Jordan has three tasks due today and one next week. */
async function open(page: Page, mode?: ReminderMode, legacyHistory = false, reminderRules?: ReminderRule[]) {
  await page.goto("/#/")
  const s = await savedDemo(page)
  const template = s.nodes.find(n => n.id === "t-room")!
  const today = "2026-11-05"
  // t-room is a club task in the current seed: the four tasks are club tasks too, so no event is needed.
  const nodes = TASKS.map((id, i) => ({ ...template,
    id, title: ["Reserve a room", "Confirm the room layout", "Confirm room access", "Prepare the next room booking"][i],
    ownerId: "jordan", ownerVersion: 0, matching: undefined, timing: undefined, dependsOn: [], status: "accepted" as const,
    waitingOn: null, waitingOnPersonId: null, estDays: 2, clubDeadlineOverride: null,
    anchor: { kind: "fixed" as const, official: null, club: i === 3 ? addDays(today, 7) : today },
  }))
  const nudges = legacyHistory ? [{ id: "earlier-reminder", nodeId: "centre-room", channel: "email" as const, text: "Earlier message with no recipient snapshot", sentBy: "alex", sentOn: addDays(today, -4), response: null }] : []
  const saved: DemoState = applySchedule({ ...s, today, nodes, events: [], nudges, protocolLog: [], silenceCases: [], notifications: [], funding: [], extensionRequests: [], taskAccessGrants: [], reminderRuntime: undefined,
    people: s.people.map(p => p.id === "jordan" ? { ...p, busyWeeks: [], daysEarly: 0 } : p),
    org: { ...s.org, settings: { ...s.org.settings, reminderMode: mode, matchingMode: "legacy", ...(reminderRules ? { reminderRules } : {}) } } })
  await page.evaluate(state => localStorage.setItem("platypus.v1.demo", JSON.stringify(state)), saved)
  await page.reload()
  await expect(page.locator("main h1")).toHaveText("Reminders")
  await closeRail(page)
  // S2: a loaded or fresh demo is already on the current reminder plan; the "Enable updated reminders" card never shows.
  await expect(page.getByTestId("reminder-plan-status")).toHaveCount(0)
  await expect.poll(async () => (await demo(page)).reminderRuntime?.version).toBe(2)
  if (mode === "auto_email") await expect.poll(async () => (await demo(page)).reminderRuntime?.deliveries.length).toBe(3)
}
const person = (page: Page, id = "jordan") => page.locator(`[data-testid="rq-person"][data-recipient="${id}"]`)
/** The former rail email panel (removed in step 0); kept only to check it never comes back. */
const panel = (page: Page) => page.getByTestId("digest-panel")
/** Traffic-light board (2026-12-02): open one person's combined email in Details and wait until the rule-written email is ready. */
async function openEmail(page: Page, id = "jordan") {
  await openEmailTile(page, id)
  // R-S0: the review modes open an editable draft; "Send automatically" keeps the read-only email.
  await expect(person(page, id).getByTestId("rq-draft").or(person(page, id).getByTestId("digest-body"))).toBeVisible()
}
/** S2: the row's own Send ("I review, then Platypus sends") records that person's email. */
async function sendRow(page: Page, id = "jordan") {
  if (!await person(page, id).isVisible()) await openEmail(page, id)
  await person(page, id).getByTestId("rq-person-send").click()
  await expect(person(page, id)).toHaveAttribute("data-state", "sent")
}
async function openHistory(page: Page) {
  await page.getByTestId("open-history").click()
  await expect(page.getByTestId("reminder-history")).toBeVisible()
}
const closeHistory = async (page: Page) => { await page.getByRole("button", { name: "Close details" }).click(); await closeRail(page) }

test("no mode opens manual drafts and automatic reminders take effect only after confirmation and delay", async ({ page, isMobile }) => {
  await open(page)
  // An unset setting uses manual drafts. This local demo build records reminders without sending email.
  await expect(page.getByTestId("rq-summary-line")).toContainText("1 email to approve")
  await expect(page.getByTestId("choose-mode")).toHaveCount(0)
  // The old Today cards and the old five lists are gone.
  for (const gone of ["Needs a nudge", "Semester goals", "Superstar of the week", "This week", "Needs your OK"]) await expect(page.getByRole("heading", { name: gone })).toHaveCount(0)
  await expect(page.getByTestId("event-strip")).toHaveCount(0)
  await openEmail(page)
  await expect(page.getByTestId("rq-person")).toHaveCount(1)
  await expect(person(page).getByTestId("rq-person-task")).toHaveCount(3)
  // S2: no "Up next", other-task count or mode chip.
  await expect(person(page)).not.toContainText("Up next")
  await expect(person(page)).not.toContainText("other open task")
  await expect(page.getByTestId("reminder-mode-chip")).toHaveCount(0)
  await expect(person(page).getByRole("link", { name: "Open in Gmail" })).toHaveAttribute("href", /^https:\/\/mail\.google\.com\/mail\/\?view=cm&/)
  await closeRail(page)
  await shot(page, "president-no-mode", isMobile)
  expect(await scan(page)).toEqual([])
  expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0)
  await expect(page.getByTestId("send-all-digests")).toHaveText("Send 1 email")
  // Turning automatic sending on requires confirmation. Cancel leaves the stored default untouched.
  await page.clock.install({ time: new Date("2026-12-06T18:00:00Z") })
  await page.goto("/#/settings?reminders=1")
  const choice = page.getByRole("switch", { name: "Send reminders automatically" })
  const confirm = page.getByRole("dialog", { name: "Turn on automatic reminders?" })
  await expect(choice).not.toBeChecked()
  expect((await demo(page)).org.settings.reminderMode).toBeUndefined()
  await choice.click()
  await expect(confirm).toContainText("This demo records each reminder without your review")
  await expect(confirm.getByRole("button", { name: "Turn on automatic sending" })).toHaveClass(/btn-danger/)
  expect((await demo(page)).org.settings.reminderMode).toBeUndefined()
  await confirm.getByRole("button", { name: "Cancel" }).press("Escape")
  await expect(choice).not.toBeChecked()
  await expect(choice).toBeFocused()
  await choice.click()
  const confirmedAt = await page.evaluate(() => Date.now())
  await confirm.getByRole("button", { name: "Turn on automatic sending" }).click()
  await expect(choice).toBeChecked()
  const activation = (await demo(page)).org.settings.automaticReminderActivation!
  expect(activation.notBefore).toBeGreaterThanOrEqual(confirmedAt + 30_000)
  expect((await demo(page)).reminderRuntime?.deliveries).toHaveLength(0)
  await choice.click()
  const turnOff = page.getByRole("dialog", { name: "Turn off automatic reminders?" })
  await expect(choice).toBeChecked()
  await turnOff.getByRole("button", { name: "Cancel" }).click()
  await expect(choice).toBeChecked()
  await choice.click()
  await turnOff.getByRole("button", { name: "Turn off automatic sending" }).click()
  await expect(turnOff).toHaveCount(0)
  await expect(choice).not.toBeChecked()
  expect((await demo(page)).org.settings.automaticReminderActivation).toEqual({ generation: activation.generation + 1, notBefore: null })
  await page.clock.fastForward(31_000)
  expect((await demo(page)).reminderRuntime?.deliveries).toHaveLength(0)
  await choice.click()
  await confirm.getByRole("button", { name: "Turn on automatic sending" }).click()
  await expect(choice).toBeChecked()
  expect((await demo(page)).org.settings.automaticReminderActivation?.generation).toBe(activation.generation + 2)
  expect((await demo(page)).reminderRuntime?.deliveries).toHaveLength(0)
  await page.clock.fastForward(31_000)
  await expect.poll(async () => (await demo(page)).reminderRuntime?.deliveries.length).toBe(3)
  expect((await demo(page)).reminderRuntime?.digests).toHaveLength(1)
})

test("an old saved manual setting opens a real draft and records the officer's explicit sent confirmation", async ({ page }) => {
  await open(page, "review_then_self" as ReminderMode)
  await expect(page.getByTestId("choose-mode")).toHaveCount(0)
  expect((await demo(page)).org.settings.reminderMode).toBe("review_then_auto")
  await openEmail(page)
  await expect(person(page).getByRole("link", { name: "Open in Gmail" })).toHaveAttribute("href", /^https:\/\/mail\.google\.com\/mail\/\?view=cm&/)
  await person(page).getByRole("button", { name: "Mark as sent" }).click()
  await expect(person(page)).toHaveAttribute("data-state", "sent")
  const state = await demo(page)
  expect(state.reminderRuntime!.deliveries.every(d => d.via === "manual" && d.recipientId === "jordan")).toBe(true)
  expect(state.reminderRuntime!.digests![0]).toMatchObject({ via: "manual", recipientId: "jordan", checked: true, source: "rules" })
})

test("I review, then Platypus sends: the row's Send records the whole email; every task keeps its own checked mail and link", async ({ page, isMobile }) => {
  await open(page, "review_then_auto")
  await shot(page, "president-review-then-auto", isMobile)
  await openEmail(page)
  expect((await person(page).getByTestId("rq-draft-body").inputValue()).match(/^\[Open task: [^\]]+\]$/gm)).toHaveLength(3)
  // Juanxi 2026-12-12: the draft also opens in Gmail (a quiet link beside Send).
  await expect(person(page).getByRole("link", { name: "Open in Gmail" })).toHaveAttribute("href", /^https:\/\/mail\.google\.com\/mail\/\?view=cm&/)
  await shot(page, "president-review-then-auto-expanded", isMobile)
  await sendRow(page)
  const saved = await demo(page)
  expect(saved.nudges).toEqual([])
  expect(saved.reminderRuntime!.deliveries).toHaveLength(3)
  expect(saved.reminderRuntime!.digests).toHaveLength(1)
  for (const d of saved.reminderRuntime!.deliveries) {
    expect(d.via).toBe("platypus")
    expect(d.recipientId).toBe("jordan")
    expect(d.digestId).toBe(saved.reminderRuntime!.digests![0].id)
    expect(d.message).toMatchObject({ checked: true, source: "rules", channel: "email" })
    expect(saved.reminderRuntime!.digests![0].taskUrls).toContain(d.message!.taskUrl)
  }
  const log = await page.evaluate(() => JSON.parse(localStorage.getItem("platypus.v1.log") ?? "[]") as { type: string }[])
  expect(log.filter(e => e.type === "recordReminderDigests")).toHaveLength(1)
  await expect(page.getByTestId("send-all-digests")).toHaveCount(0)
  await closeRail(page)
  await shot(page, "president-review-then-auto-approved", isMobile)
  expect(await scan(page)).toEqual([])
})

test("I review, then Platypus sends: Send all N emails records every email in one store action", async ({ page }) => {
  await open(page, "review_then_auto")
  await page.getByTestId("send-all-digests").click()
  await expect(page.getByTestId("rq-feedback")).toHaveText("Approved for 1 person today.")
  await expect(page.getByTestId("band-toggle-red")).toBeFocused()
  await expect(page.getByTestId("send-all-digests")).toHaveCount(0)
  const saved = await demo(page)
  expect(saved.reminderRuntime!.deliveries).toHaveLength(3)
  expect(saved.reminderRuntime!.digests).toHaveLength(1)
  const log = await page.evaluate(() => JSON.parse(localStorage.getItem("platypus.v1.log") ?? "[]") as { type: string }[])
  expect(log.filter(e => e.type === "recordReminderDigests")).toHaveLength(1)
  expect(log.filter(e => e.type === "recordReminderBatch")).toHaveLength(0)
})

test("Send automatically: the email is recorded without a button, survives reload, and the page only shows status", async ({ page, isMobile }) => {
  await open(page, "auto_email")
  await expect(page.getByTestId("send-all-digests")).toHaveCount(0)
  await expect(page.getByTestId("open-first-draft")).toHaveCount(0)
  // Traffic-light board: the email sent today is in the green light.
  await showAllLights(page)
  await expect(page.getByTestId("band-summary-green")).toContainText("1 recorded today")
  await expect(page.getByTestId("rq-summary-line")).not.toContainText("email")
  await openEmailTile(page, "jordan")
  await expect(person(page)).toHaveAttribute("data-state", "sent")
  await expect(page.getByTestId("rq-person-send")).toHaveCount(0)
  await closeRail(page)
  const saved = await demo(page)
  expect(saved.nudges).toEqual([])
  expect(saved.reminderRuntime!.deliveries.every(d => d.via === "automatic" && d.message?.checked)).toBe(true)
  expect(saved.reminderRuntime!.digests).toHaveLength(1)
  await expect(page.getByTestId("rq-history")).toHaveText("History")
  const ids = saved.reminderRuntime!.deliveries.map(d => d.id)
  await page.reload()
  await closeRail(page)
  expect((await demo(page)).reminderRuntime!.deliveries.map(d => d.id)).toEqual(ids)
  await openHistory(page)
  await expect(page.getByTestId("rq-sent")).toContainText("To Jordan · 3 tasks")
  await expect(page.getByTestId("rq-no-reply")).toHaveCount(0)
  await closeHistory(page)
  await shot(page, "president-auto", isMobile)
  expect(await scan(page)).toEqual([])
})

test("Follow up: a recorded email starts the no-reply clock; Follow up opens that person's next email", async ({ page }) => {
  // The default reminders end on the due day (Juanxi 2026-12-12); this club also kept a reminder three days after the due date.
  await open(page, "review_then_auto", false, [{ id: "start-day", anchor: "latest_start", days: 0 }, { id: "due-day", anchor: "due", days: 0 }, { id: "three-after", anchor: "overdue", days: 3 }])
  await sendRow(page)
  await closeRail(page)
  await openHistory(page)
  await expect(page.getByTestId("rq-no-reply")).toHaveCount(0)
  await closeHistory(page)
  await demoClock(page, 3)
  await page.keyboard.press("Escape")
  await closeRail(page)
  await openHistory(page)
  const wait = page.getByTestId("rq-no-reply").locator('[data-node="centre-room"]')
  await expect(wait).toContainText("No reply recorded · 3 days")
  await expect(wait.getByRole("button", { name: "Follow up" })).toBeEnabled()
  expect((await demo(page)).protocolLog.filter(e => e.kind === "reminder")).toEqual([])
  await wait.getByRole("button", { name: "Follow up" }).click()
  // Traffic-light board: Follow up opens Jordan's email in Details, with its one action; there is no second send flow.
  await expect(page.getByTestId("board-detail")).toBeVisible()
  // A review-mode email opens as the compose box (R-S0 §4), with the task link as a token.
  await expect(person(page).getByTestId("rq-draft-body")).toBeVisible()
  await expect(person(page).getByTestId("rq-draft-body")).toHaveValue(/\[Open task: [^\]]+\]/)
  await expect(panel(page)).toHaveCount(0)
  await expect(page).toHaveURL(/#\/$/)
  await sendRow(page)
  const saved = await demo(page)
  const history = saved.reminderRuntime!.deliveries.filter(d => d.nodeId === "centre-room")
  expect(history).toHaveLength(2)
  expect(history[1]).toMatchObject({ reason: "overdue", recipientId: "jordan", sentOn: saved.today })
  await closeRail(page)
  await openHistory(page)
  await expect(page.getByTestId("rq-no-reply").locator('[data-node="centre-room"]')).toHaveCount(0)
})

test("an officer who is not a lead sees a read-only Your reminders", async ({ page, isMobile }) => {
  await open(page, "auto_email")
  await viewAs(page, "jordan")
  await closeRail(page)
  const mine = page.getByTestId("your-reminders")
  await expect(mine.getByRole("heading", { name: "Your reminders" })).toBeVisible()
  await expect(mine).toContainText("Coming up")
  await expect(mine).toContainText("Planned reminder")
  await expect(mine).not.toContainText("To Jordan")   // R-S0 W2: no "To <your own name>"
  await expect(mine.getByText("Not emailed (demo)", { exact: true })).toHaveCount(3)
  expect((await demo(page)).reminderRuntime!.deliveries.every(d => d.recipientId === "jordan")).toBe(true)
  await expect(page.getByTestId("reminder-centre")).toHaveCount(0)
  for (const name of [/^Send/, /^Open draft/, "Follow up", "History"]) await expect(page.locator("main").getByRole("button", { name, exact: typeof name === "string" })).toHaveCount(0)
  await shot(page, "officer", isMobile)
  expect(await scan(page)).toEqual([])
})

test("older reminders keep unknown recipients until a lead explicitly confirms the current future assignment", async ({ page }) => {
  await open(page, "review_then_auto", true)
  const original = (await demo(page)).nudges
  // Traffic-light board: the task waits in the red light as one to fix, and is not in Jordan's email.
  await openBand(page, "red")
  await expect(page.locator('[data-testid="rq-tile"][data-node="centre-room"]')).toHaveAttribute("data-kind", "fix")
  await expect(page.locator('[data-testid="rq-tile"][data-node="centre-room"]')).toContainText("Check earlier reminders")
  await openEmail(page)
  await expect(person(page).locator('[data-node="centre-room"]')).toHaveCount(0)
  await closeRail(page)
  await openHistory(page)
  const earlier = page.getByTestId("rq-sent").locator('[data-node="centre-room"]')
  await expect(earlier).toContainText("Recipient not recorded")
  await expect(earlier).not.toContainText("Jordan Patel")
  await closeHistory(page)
  const row = await openTaskTile(page, "centre-room")
  await row.getByRole("button", { name: "I checked · allow future reminders" }).click()
  await expect(page.getByText("Reminders on again.")).toBeVisible()
  await expect(page.locator('[data-testid="rq-tile"][data-kind="fix"]')).toHaveCount(0)
  await openEmail(page)
  await expect(person(page).locator('[data-node="centre-room"]')).toHaveCount(1)
  const saved = await demo(page)
  expect(saved.nudges).toEqual(original)
  expect(saved.reminderRuntime!.legacyUnresolvedNodeIds).toEqual([])
  expect(saved.reminderRuntime!.deliveries).toEqual([])
})

test("an owner's same-day task reply appears against the recorded recipient and suppresses no-reply", async ({ page }) => {
  await open(page, "review_then_auto")
  await openEmail(page)
  await sendRow(page)
  const delivery = (await demo(page)).reminderRuntime!.deliveries.find(d => d.nodeId === "centre-room")!
  await page.goto(delivery.message!.taskUrl)
  await waitOn(page.getByTestId("task-detail"), "Someone outside the club", "The room office has to confirm")
  await page.goto("/#/")
  await expect(page.getByTestId("reminder-centre")).toBeVisible()
  // Leaving the task closes its details; on a phone the side panel goes with it.
  if ((page.viewportSize()?.width ?? 1280) < 1200) await expect(page.getByTestId("rail")).toBeHidden()
  await openHistory(page)
  await expect(page.getByTestId("rq-replies").getByTestId("rq-row")).toHaveCount(1)
  const reply = page.getByTestId("rq-replies").locator('[data-node="centre-room"]')
  await expect(reply).toContainText("Waiting")
  await expect(reply).toContainText("Jordan Patel")
  await expect(page.getByTestId("rq-no-reply")).toHaveCount(0)
  expect((await demo(page)).reminderRuntime!.updates.some(u => u.ownerReply && u.actorId === "jordan" && u.sequence > delivery.sequence)).toBe(true)
})

test("navigation: Team is primary, Partners is archived, and Plan keeps its task count and current state", async ({ page, isMobile }) => {
  await open(page)
  await viewAs(page, "jordan")
  await closeRail(page)
  const nav = page.getByRole("navigation", { name: "Sections" })
  await expect(nav.getByRole("link")).toHaveText([/^Reminders/, /^Plan/, /^Team/, /^Playbook/, /^Settings/])
  await expect(nav.getByRole("button", { name: "More", exact: true })).toHaveCount(0)
  await expect(nav.getByRole("link", { name: "Partners", exact: true })).toHaveCount(0)
  await expect(nav.getByRole("link", { name: "Team", exact: true })).toBeVisible()
  await expect(nav.getByRole("link", { name: "Reminders" })).toHaveAttribute("aria-current", "page")
  await expect(nav.getByRole("link", { name: /^Plan/ }).getByTestId("nav-open-tasks")).toBeVisible()
  await expect(nav.getByTestId("nav-open-tasks")).toContainText("4")
  await shot(page, "nav-closed", isMobile)
  expect(await scan(page)).toEqual([])
  await nav.getByRole("link", { name: "Team" }).click()
  await expect(page.locator("main h1")).toHaveText("Team")
  await expect(nav.getByRole("link", { name: "Team" })).toHaveAttribute("aria-current", "page")
  // The archived route returns to the main workspace, including after refresh.
  await page.goto("/#/partners")
  await page.reload()
  await expect(page).toHaveURL(/#\/$/)
  await expect(nav.getByRole("link", { name: "Partners" })).toHaveCount(0)
  // Plan opens Tasks, the list its count describes (audit I1); Events through the switch; both light Plan up.
  await closeRail(page)
  await nav.getByRole("link", { name: /^Plan/ }).click()
  await expect(page.locator("main h1")).toHaveText("Tasks")
  await expect(nav.getByRole("link", { name: /^Plan/ })).toHaveAttribute("aria-current", "page")
  const sw = page.getByRole("navigation", { name: "Plan" })
  await expect(sw.getByRole("link", { name: "Tasks" })).toHaveAttribute("aria-current", "page")
  await expect(page.getByTestId("my-tasks").getByTestId("task-card")).toHaveCount(4)
  await shot(page, "plan-tasks", isMobile)
  await sw.getByRole("link", { name: "Events" }).click()
  await expect(page.locator("main h1")).toHaveText("Events")
  await expect(nav.getByRole("link", { name: /^Plan/ })).toHaveAttribute("aria-current", "page")
  await expect(page.getByRole("navigation", { name: "Plan" }).getByRole("link", { name: "Events" })).toHaveAttribute("aria-current", "page")
  // In this tab, Plan now reopens the half last chosen.
  await nav.getByRole("link", { name: "Team" }).click()
  await nav.getByRole("link", { name: /^Plan/ }).click()
  await expect(page.locator("main h1")).toHaveText("Events")
  expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0)
})

test("phone: the primary Team link is reachable and a full-size target", async ({ page, isMobile }) => {
  test.skip(!isMobile, "phone only")
  await open(page)
  const nav = page.getByRole("navigation", { name: "Sections" })
  const team = nav.getByRole("link", { name: "Team", exact: true })
  expect((await team.boundingBox())!.height).toBeGreaterThanOrEqual(43.5)
  await team.scrollIntoViewIfNeeded()
  await expect(team).toBeInViewport()
  expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0)
  // A light's header and its tiles are full-size targets inside the screen.
  await openBand(page, "red")
  const head = (await page.getByTestId("band-red").getByTestId("rq-tile").first().boundingBox())!
  expect(head.height).toBeGreaterThanOrEqual(43.5)
  expect(head.x + head.width).toBeLessThanOrEqual(page.viewportSize()!.width)
})
