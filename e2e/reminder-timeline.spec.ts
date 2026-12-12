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
  await expect(timeline.getByText("Monday", { exact: false }).first()).toBeVisible()
  await expect(timeline.getByText("Sunday", { exact: true }).first()).toBeVisible()
  await expect(timeline).not.toContainText(/January|October|Oct 20/)
  // The default reminders (Juanxi 2026-12-12): when the task is created, on the latest start day, and on the due day if unfinished.
  await expect(timeline.getByLabel(/Monday · When the task is created/)).toBeVisible()
  await expect(timeline.getByLabel(/Friday · Latest start/)).toBeVisible()
  await expect(timeline.getByLabel(/Tuesday · Due day if unfinished/)).toBeVisible()
  await expect(settings.getByLabel("Planning buffer")).toHaveCount(0)
  await expect(settings.getByText(/Aim to finish/)).toHaveCount(0)

  // A before-due reminder starts three calendar days before the Tuesday due date.
  await settings.getByRole("button", { name: "Add a reminder" }).click()
  await editor.getByLabel("Reminder timing").selectOption("before_due")
  await editor.getByRole("button", { name: "Add reminder", exact: true }).click()
  const early = timeline.getByRole("button", { name: /Saturday · Before the due date/ })
  await expect(early).toBeVisible()
  await expect.poll(async () => (await savedDemo(page)).org.settings.reminderRules?.find(rule => rule.anchor === "before_due")?.days).toBe(3)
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

  // Remove the default "created" reminder, then add it back; it survives a reload.
  await timeline.getByRole("button", { name: /When the task is created/ }).click()
  await editor.getByRole("button", { name: "Remove reminder" }).click()
  await expect(timeline.getByLabel(/When the task is created/)).toHaveCount(0)
  await expect.poll(async () => (await savedDemo(page)).org.settings.reminderRules?.some(rule => rule.anchor === "created")).toBe(false)
  await settings.getByRole("button", { name: "Add a reminder" }).click()
  await editor.getByLabel("Reminder timing").selectOption("created")
  await editor.getByRole("button", { name: "Add reminder", exact: true }).click()
  await expect(timeline.getByLabel(/Monday · When the task is created/)).toBeVisible()
  await expect.poll(async () => (await savedDemo(page)).org.settings.reminderRules?.filter(rule => rule.anchor === "created").length).toBe(1)
  await page.reload()
  await closeRail(page)
  await expect(timeline.getByLabel(/Monday · When the task is created/)).toBeVisible()
  await expect(settings.getByText(/quiet hours|send time/i)).toHaveCount(0)
})

test("a member's extra days and email time save from My preferences and leave the club's reminder timeline as it is", async ({ page }) => {
  await page.setViewportSize({ width: 400, height: 800 })
  await page.goto("/#/settings?tab=reminders")
  await closeRail(page)
  const settings = page.getByTestId("reminder-settings")
  const chart = settings.getByTestId("reminder-timeline")
  await expect(chart.getByLabel(/Friday · Latest start/)).toBeVisible()
  await page.getByRole("button", { name: "My preferences", exact: true }).click()
  await page.getByLabel("Remind me to start this many working days early").fill("2")
  await expect.poll(async () => (await savedDemo(page)).people.find(person => person.id === "alex")?.daysEarly).toBe(2)
  await page.getByLabel("My daily reminder email arrives").selectOption("evening")
  await expect.poll(async () => (await savedDemo(page)).people.find(person => person.id === "alex")?.reminderTime).toBe("evening")
  await page.getByRole("button", { name: "Reminders", exact: true }).click()
  await expect(chart.getByLabel(/Friday · Latest start/)).toHaveCount(1)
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


// Juanxi 2026-12-12: the owner's extra day moves the latest start itself (due Tue, 1 day of work, 1 extra day: Friday); the reminder
// goes out on that day and the due date stays Tuesday.
test("automatic demo reminder records the latest-start reminder on the latest start, which the owner's extra day moved earlier", async ({ page }) => {
  const wednesday = "2026-10-14", thursday = "2026-10-15", friday = "2026-10-16", due = "2026-10-20"
  await page.goto("/#/")
  const seed = await savedDemo(page)
  const task = seed.nodes.find(node => node.id === "t-room")!
  const state = applySchedule({
    ...seed,
    viewerId: "alex",
    today: wednesday,
    events: [],
    nodes: [{
      ...task, title: "Check the workshop room", dependsOn: [], ownerId: "jordan", status: "accepted",
      estDays: 1, startPolicy: undefined, clubDeadlineOverride: null, anchor: { kind: "fixed", official: null, club: due },
    }],
    people: seed.people.map(person => person.id === "jordan"
      ? { ...person, busyWeeks: [], daysEarly: 1 }
      : person),
    org: { ...seed.org, settings: { ...seed.org.settings, reminderMode: "auto_email", automaticReminderActivation: undefined,
      reminderRules: [{ id: "latest-start", anchor: "latest_start", days: 0 }] } },
    nudges: [], silenceCases: [], notifications: [], protocolLog: [], taskAccessGrants: [], reminderRuntime: undefined,
  })
  expect([state.nodes[0].latestStart, state.nodes[0].clubDeadline]).toEqual([friday, due])
  expect(applySchedule({ ...state, people: state.people.map(person => person.id === "jordan" ? { ...person, daysEarly: 0 } : person) }).nodes[0].latestStart).toBe("2026-10-19")
  await page.evaluate(value => localStorage.setItem("platypus.v1.demo", JSON.stringify(value)), state)
  await page.reload()
  await expect(page.getByTestId("reminder-centre")).toBeVisible()
  await expect.poll(async () => (await savedDemo(page)).reminderRuntime?.version).toBe(2)
  expect((await savedDemo(page)).reminderRuntime?.deliveries).toHaveLength(0)
  await demoClock(page, 1)
  await expect.poll(async () => (await savedDemo(page)).today).toBe(thursday)
  expect((await savedDemo(page)).reminderRuntime?.deliveries).toHaveLength(0)
  await demoClock(page, 1)
  const expected = [{ nodeId: task.id, recipientId: "jordan", reason: "start", scheduledOn: friday, sentOn: friday, via: "automatic" }]
  await expect.poll(async () => (await savedDemo(page)).reminderRuntime?.deliveries).toMatchObject(expected)
  await demoClock(page, 1)
  await page.reload()
  await expect(page.getByTestId("reminder-centre")).toBeVisible()
  expect((await savedDemo(page)).reminderRuntime?.deliveries).toMatchObject(expected)
})
