import { expect, test } from "@playwright/test"
import { onboardingCopy } from "../src/onboarding/copy"
import { addDays } from "../src/lib/dates"
import { savedDemo } from "./demo-contract"
import { closeRail, openDemoMenu } from "./helpers"

test.beforeEach(async ({ context }) => {
  await context.route("**/api/**", route => route.fulfill({ status: 503, json: { message: "Offline release test" } }))
})

test("New event retains its draft on write failure and a repeated submit saves one complete event", async ({ page }) => {
  test.setTimeout(90_000)
  const name = "Fictional atomic event"
  const planChecks: string[] = []
  page.on("request", request => { if (new URL(request.url()).pathname === "/api/event/review") planChecks.push(request.url()) })
  // Keep the cold plan-check module pending until the event route renders. A check started during the
  // previous route must not be canceled by the navigation it belongs to.
  await page.route(/\/assets\/eventReview-[^/]+\.js$/, async route => {
    await page.locator("#ev-title").filter({ hasText: name }).waitFor({ state: "attached", timeout: 15_000 })
    await route.continue()
  })
  await page.goto("/#/events")
  await closeRail(page)
  const before = await savedDemo(page)
  await page.getByTestId("new-event").click()
  const form = page.getByTestId("plan-form")
  const create = form.getByRole("button", { name: "Create event", exact: true })
  const date = addDays(before.today, 44)
  await form.getByLabel("Event name").fill(name)
  await form.getByLabel("Date", { exact: true }).fill(date)
  await page.evaluate(eventName => {
    const original = Storage.prototype.setItem
    Storage.prototype.setItem = function (key, value) {
      if (key === "platypus.v1.demo" && value.includes(eventName) && !sessionStorage.getItem("allow-plan-write")) throw new DOMException("Simulated quota refusal", "QuotaExceededError")
      original.call(this, key, value)
    }
  }, name)

  await create.click()
  const failure = form.getByRole("alert").filter({ hasText: "could not be saved" })
  await expect(failure).toBeFocused()
  await expect(form.getByLabel("Event name")).toHaveValue(name)
  await expect(form.getByLabel("Date", { exact: true })).toHaveValue(date)
  await expect(page.getByTestId("event-created")).toHaveCount(0)
  const afterFailure = await savedDemo(page)
  expect(afterFailure.events).toEqual(before.events)
  expect(afterFailure.nodes).toEqual(before.nodes)
  expect(afterFailure.changeSets).toEqual(before.changeSets)
  expect(planChecks).toEqual([])

  await page.evaluate(() => sessionStorage.setItem("allow-plan-write", "1"))
  // Two native submits from the same still-mounted form reproduce repeated activation without depending on transition timing.
  await form.evaluate(element => {
    const form = element as HTMLFormElement
    form.requestSubmit()
    form.requestSubmit()
  })
  await expect(page.getByTestId("event-created")).toContainText(name)
  const after = await savedDemo(page)
  const [event] = after.events.filter(item => item.name === name)
  expect(after.events.filter(item => item.name === name)).toHaveLength(1)
  expect(after.nodes.filter(item => item.eventId === event.id).length).toBeGreaterThan(0)
  expect(after.changeSets.at(-1)).toMatchObject({ id: event.id.slice(0, -2), status: "applied", reviews: ["applied"] })
  await expect.poll(() => planChecks.length).toBe(1)
  await page.getByTestId("tab-ask").click()
  const planCheck = page.getByTestId("event-review")
  await expect(planCheck).toHaveText(/Plan check: Fictional atomic event/)
  expect(planChecks).toHaveLength(1)
  await page.reload()
  await expect(page.locator("#ev-title")).toHaveText(name, { timeout: 15_000 })
  expect((await savedDemo(page)).events.filter(item => item.name === name)).toHaveLength(1)

  await page.getByTestId("new-event").click()
  await form.getByLabel("Event name").fill(name)
  await form.getByLabel("Date", { exact: true }).fill(date)
  await create.click()
  await expect(page.getByTestId("event-created")).toContainText(name)
  expect((await savedDemo(page)).events.filter(item => item.name === name)).toHaveLength(2)
  await page.getByTestId("undo-event").click()
  expect((await savedDemo(page)).events.filter(item => item.name === name).map(item => item.id)).toEqual([event.id])
})

test("replaying setup keeps authored work until confirmation and restores a complete prior workspace", async ({ page }) => {
  test.setTimeout(90_000)
  const taskName = "Fictional task to recover"
  const t = onboardingCopy.founder
  const button = (name: string) => page.getByRole("button", { name, exact: true })
  const cont = () => button("Continue").click()
  const setup = async () => {
    await page.goto("/#/welcome/start")
    await page.getByLabel("Club name").fill("Fictional replacement club")
    await cont()
    await button(t.mission.presets[0]).click()
    await cont()
    await page.getByRole("button", { name: /^Standard officers/ }).click()
    await cont()
    await expect(page.locator("main h1")).toHaveText(t.team.title)
  }

  await page.goto("/#/tasks")
  await closeRail(page)
  await page.getByTestId("new-task").click()
  await page.getByLabel("New task name").fill(taskName)
  await button("Add").click()
  const task = (await savedDemo(page)).nodes.find(item => item.title === taskName)!
  expect(task).toBeTruthy()
  const before = await savedDemo(page)
  expect(before.org.setupCompletedOn).toBeNull()
  await page.goto(`/#/tasks?node=${encodeURIComponent(task.id)}`)
  const detail = page.getByTestId("task-detail")
  await detail.getByLabel("Details", { exact: true }).fill("Fictional work to recover")
  await detail.getByLabel("Attach files").setInputFiles({ name: "fictional-recovery.txt", mimeType: "text/plain", buffer: Buffer.from("Fictional recovery bytes") })
  await expect(detail.getByRole("button", { name: "Download fictional-recovery.txt" })).toBeVisible()
  await detail.getByRole("button", { name: "Submit & mark done" }).click()
  await expect.poll(async () => (await savedDemo(page)).nodes.find(item => item.id === task.id)?.status).toBe("done")

  await setup()
  await expect(page.getByTestId("replace-warning")).toBeVisible()
  await button("Continue").dblclick()
  await expect(button(t.team.replace)).toBeVisible()
  expect((await savedDemo(page)).org.name).toBe(before.org.name)
  await button(t.team.keep).click()
  await page.reload()
  expect((await savedDemo(page)).nodes.some(item => item.id === task.id)).toBe(true)

  await setup()
  await cont()
  await page.evaluate(() => {
    const open = IDBFactory.prototype.open
    IDBFactory.prototype.open = function (name, version) {
      if (name === "platypus.workspace-recovery" && !sessionStorage.getItem("allow-backup")) throw new DOMException("Simulated backup failure", "QuotaExceededError")
      return open.call(this, name, version)
    }
  })
  await button(t.team.replace).click()
  await expect(page.getByText(t.team.backupFailed)).toBeVisible()
  expect((await savedDemo(page)).nodes.some(item => item.id === task.id)).toBe(true)
  await page.evaluate(() => sessionStorage.setItem("allow-backup", "1"))
  await button(t.team.replace).click()
  await expect(page.locator("main h1")).toHaveText(t.invite.title)
  expect((await savedDemo(page)).org.name).toBe("Fictional replacement club")
  expect((await savedDemo(page)).nodes.some(item => item.id === task.id)).toBe(false)

  await page.goto("/#/")
  await openDemoMenu(page)
  await button("Restore a workspace").click()
  await button("Restore workspace").click()
  await expect.poll(async () => (await savedDemo(page)).org.name, { timeout: 15_000 }).toBe(before.org.name)
  await page.goto(`/#/tasks?node=${encodeURIComponent(task.id)}`)
  const download = page.waitForEvent("download")
  await detail.getByRole("button", { name: "Download fictional-recovery.txt" }).click()
  const stream = await (await download).createReadStream()
  expect(Buffer.concat(await stream.toArray()).toString()).toBe("Fictional recovery bytes")
  await page.reload()
  await expect(detail.getByRole("button", { name: "Download fictional-recovery.txt" })).toBeVisible()
})
