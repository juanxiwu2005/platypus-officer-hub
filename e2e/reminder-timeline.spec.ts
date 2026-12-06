import { expect, test } from "@playwright/test"
import AxeBuilder from "@axe-core/playwright"
import { closeRail, demoClock, noOverflow } from "./helpers"
import { applySchedule } from "../src/engine/schedule"
import { savedDemo } from "./demo-contract"

test.beforeEach(async ({ page }) => {
  await page.route("**/api/**", route => route.fulfill({ status: 503, json: { configured: false, message: "Offline reminder timeline check" } }))
})

test("the weekday timeline and editor keep one list of rules with keyboard, select, add and remove", async ({ page }, { project }) => {
  await page.goto("/#/settings?tab=reminders")
  await closeRail(page)
  const settings = page.getByTestId("reminder-settings")
  const timeline = settings.getByTestId("reminder-timeline")
  const editor = page.getByTestId("reminder-rule-details")
  const offset = editor.getByRole("combobox", { name: /reminder offset/i })
  const early = timeline.getByRole("button", { name: /Saturday · Before the due date/ })
  await expect(timeline.getByText("Monday", { exact: false }).first()).toBeVisible()
  await expect(timeline.getByText("Sunday", { exact: true }).first()).toBeVisible()
  await expect(timeline).not.toContainText(/January|October|Oct 20/)
  await expect(timeline.getByLabel(/Friday · Latest start/)).toBeVisible()
  await early.press("ArrowLeft")
  await expect(timeline.getByRole("button", { name: /Friday · Before the due date/ })).toBeVisible()
  await expect.poll(async () => (await savedDemo(page)).org.settings.reminderRules?.find(rule => rule.anchor === "before_due")?.days).toBe(4)
  await timeline.getByRole("button", { name: /Friday · Before the due date/ }).click()
  await expect(offset).toHaveValue("4")
  await offset.selectOption("5")
  await editor.getByRole("button", { name: "Save reminder" }).click()
  await page.getByRole("button", { name: "Close details", exact: true }).click()
  await expect(timeline.getByRole("button", { name: /Thursday · Before the due date/ })).toBeVisible()

  if (project.name === "desktop") {
    const marker = timeline.getByRole("button", { name: /Thursday · Before the due date/ })
    await marker.scrollIntoViewIfNeeded()
    const dot = (await marker.boundingBox())!
    const day = (await timeline.getByText("Thursday", { exact: true }).first().boundingBox())!
    await page.mouse.move(dot.x + dot.width / 2, dot.y + dot.height / 2)
    await page.mouse.down()
    await page.mouse.move(dot.x + dot.width / 2 + day.width, dot.y + dot.height / 2, { steps: 5 })
    await page.mouse.up()
    await expect.poll(async () => (await savedDemo(page)).org.settings.reminderRules?.find(rule => rule.anchor === "before_due")?.days).toBe(4)
  }

  await settings.getByRole("button", { name: "Add a reminder" }).click()
  await editor.getByLabel("Reminder timing").selectOption("created")
  await editor.getByRole("button", { name: "Add reminder", exact: true }).click()
  await expect(timeline.getByLabel(/First reminder · Monday · When the task is created/)).toBeVisible()
  await expect.poll(async () => (await savedDemo(page)).org.settings.reminderRules?.filter(rule => rule.anchor === "created").length).toBe(1)
  await page.reload()
  await closeRail(page)
  await expect(timeline.getByLabel(/First reminder · Monday · When the task is created/)).toBeVisible()
  await timeline.getByRole("button", { name: /When the task is created/ }).click()
  await editor.getByRole("button", { name: "Remove reminder" }).click()
  await expect(timeline.getByLabel(/When the task is created/)).toHaveCount(0)
  await expect.poll(async () => (await savedDemo(page)).org.settings.reminderRules?.some(rule => rule.anchor === "created")).toBe(false)
  await expect(settings.getByText(/quiet hours|send time/i)).toHaveCount(0)
})

test("one personal calendar day shifts the latest-start marker from Friday to Saturday without changing the club due date", async ({ page }) => {
  await page.setViewportSize({ width: 400, height: 800 })
  await page.goto("/#/settings?tab=reminders")
  await closeRail(page)
  const settings = page.getByTestId("reminder-settings")
  const chart = settings.getByTestId("reminder-timeline")
  await expect(chart.getByLabel(/Friday · Latest start/)).toBeVisible()
  await expect(settings.getByText(/Due Tuesday · Aim to finish/)).toBeVisible()
  await page.getByRole("button", { name: "My preferences", exact: true }).click()
  await page.getByLabel("Latest-start reminder delay").selectOption("1")
  await expect.poll(async () => (await savedDemo(page)).people.find(person => person.id === "alex")?.latestStartReminderDelay).toBe(1)
  await page.getByRole("link", { name: "Reminder timeline" }).click()
  await expect(chart.getByLabel(/Saturday · Latest start/)).toHaveCount(1)
  await expect(chart.getByLabel(/Friday · Latest start/)).toHaveCount(0)
  await expect(settings.getByText(/Due Tuesday · Aim to finish/)).toBeVisible()
  expect(await noOverflow(page)).toBeLessThanOrEqual(0)
  const handles = await chart.getByRole("button").all()
  for (const handle of handles) {
    const box = (await handle.boundingBox())!
    expect(box.width).toBeGreaterThanOrEqual(32)
    expect(box.height).toBeGreaterThanOrEqual(32)
  }
  const { violations } = await new AxeBuilder({ page }).include('[data-testid="reminder-settings"]')
    .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"]).analyze()
  expect(violations.map(violation => ({ id: violation.id, targets: violation.nodes.map(node => node.target) }))).toEqual([])
})


test("automatic simulation records one latest-start reminder on Saturday and none on Friday or Sunday", async ({ page }) => {
  const friday = "2026-10-16", saturday = "2026-10-17", due = "2026-10-20"
  await page.goto("/#/")
  const seed = await savedDemo(page)
  const task = seed.nodes.find(node => node.id === "t-room")!
  const state = applySchedule({
    ...seed,
    viewerId: "alex",
    today: friday,
    events: [],
    nodes: [{
      ...task, title: "Check the workshop room", dependsOn: [], ownerId: "jordan", status: "accepted",
      estDays: 1, startPolicy: undefined, clubDeadlineOverride: null, anchor: { kind: "fixed", official: null, club: due },
    }],
    people: seed.people.map(person => person.id === "jordan"
      ? { ...person, busyWeeks: [], personalBufferEnabled: false, latestStartReminderDelay: 1 }
      : person),
    org: { ...seed.org, settings: { ...seed.org.settings, reminderMode: "auto_email", automaticReminderActivation: undefined,
      reminderRules: [{ id: "latest-start", anchor: "latest_start", days: 0 }] } },
    nudges: [], silenceCases: [], notifications: [], protocolLog: [], taskAccessGrants: [], reminderRuntime: undefined,
  })
  expect(state.nodes[0].latestStart).toBe(friday)
  await page.evaluate(value => localStorage.setItem("platypus.v1.demo", JSON.stringify(value)), state)
  await page.reload()
  await expect(page.getByTestId("reminder-centre")).toBeVisible()
  await expect.poll(async () => (await savedDemo(page)).reminderRuntime?.version).toBe(2)
  expect((await savedDemo(page)).reminderRuntime?.deliveries).toHaveLength(0)
  await demoClock(page, 1)
  const expected = [{ nodeId: task.id, recipientId: "jordan", reason: "start", scheduledOn: saturday, sentOn: saturday, via: "automatic" }]
  await expect.poll(async () => (await savedDemo(page)).reminderRuntime?.deliveries).toMatchObject(expected)
  await demoClock(page, 1)
  await page.reload()
  await expect(page.getByTestId("reminder-centre")).toBeVisible()
  expect((await savedDemo(page)).reminderRuntime?.deliveries).toMatchObject(expected)
})
