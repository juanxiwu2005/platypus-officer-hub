import { readFile } from "node:fs/promises"
import { expect, test, type Locator, type Page } from "@playwright/test"
import { seedDemo } from "../src/data/seed"
import { savedDemo } from "./demo-contract"
import { closeRail, viewAs } from "./helpers"

async function download(page: Page, link: Locator, filename: string) {
  const result = page.waitForEvent("download")
  await link.click()
  const file = await result
  expect(file.suggestedFilename()).toBe(filename)
  return readFile((await file.path())!, "utf8")
}

test.beforeEach(async ({ page, context }) => {
  await context.route(url => !["localhost", "127.0.0.1"].includes(url.hostname), route => route.abort())
  await page.route("**/api/**", route => route.fulfill({ status: 503, json: { message: "Offline data recovery check" } }))
})

test("the old Links & files bookmark retrieves the saved club materials after reload", async ({ page }) => {
  const state = seedDemo(undefined, "v2")
  const driveLink = "https://example.org/fictional-drive-folder"
  const calendarUrl = "https://example.org/fictional-calendar"
  const filename = "fictional-agenda.txt", contents = "An agenda saved in the old Settings screen.\n"
  state.org.workspace = { ...state.org.workspace, driveLink, calendarUrl, files: [{
    id: "legacy-agenda", name: filename, size: contents.length, type: "text/plain", dataUrl: `data:text/plain;base64,${btoa(contents)}`,
  }] }
  await page.addInitScript(saved => {
    if (!localStorage.getItem("platypus.v1.demo")) localStorage.setItem("platypus.v1.demo", JSON.stringify(saved))
  }, state)
  await page.goto("/#/settings?tab=links")
  await closeRail(page)
  const materials = page.getByTestId("legacy-materials")
  const file = materials.getByRole("link", { name: filename })
  for (const [url, label] of [[driveLink, "Drive folder"], [calendarUrl, "Calendar link"]]) {
    const link = materials.getByRole("link", { name: url })
    await expect(link).toHaveAttribute("href", url)
    await expect(link).toHaveAttribute("data-log-name", label)
    await expect(link).toHaveAttribute("data-log-href", "omit")
  }
  expect(await download(page, file, filename)).toBe(contents)
  await page.reload()
  await closeRail(page)
  expect(await download(page, file, filename)).toBe(contents)
  expect((await savedDemo(page)).org.workspace).toEqual(state.org.workspace)
  await viewAs(page, "sam")
  await expect(materials).toHaveCount(0)
})

test("the old Links & files bookmark explains when there are no saved materials", async ({ page }) => {
  await page.goto("/#/settings?tab=links")
  await closeRail(page)
  const materials = page.getByTestId("legacy-materials")
  await expect(materials).toHaveText(/No older club links or files are saved in this browser\./)
  await page.getByRole("navigation", { name: "Settings sections" }).getByRole("button", { name: "Club profile", exact: true }).click()
  await expect(materials).toHaveCount(0)
})

test("undoing an event deletion keeps work submitted on a detached club task", async ({ page }) => {
  test.setTimeout(60_000) // The complete sequence visits several routes and reloads before and after Undo.
  const eventId = "e-night", title = "Fictional linked task"
  const details = "Submitted while Networking Night was deleted."
  const filename = "fictional-report.txt", contents = "A completed club task report.\n"
  const savedTask = async () => (await savedDemo(page)).nodes.find(node => node.title === title)
  await page.goto("/#/tasks")
  await closeRail(page)
  await page.getByTestId("new-task").click()
  const form = page.getByTestId("new-task-form")
  await form.getByLabel("New task name").fill(title)
  await form.getByLabel("Link to an event").selectOption(eventId)
  await form.getByRole("button", { name: "Add", exact: true }).click()
  await expect.poll(async () => (await savedTask())?.eventId).toBe(eventId)
  const taskPath = `/#/tasks?node=${encodeURIComponent((await savedTask())!.id)}`

  await page.goto(`/#/events?event=${eventId}`)
  await closeRail(page)
  await page.getByTestId("event-details-open").click()
  await page.getByTestId("event-cancel").click()
  await page.getByTestId("event-cancel-delete").click()
  await expect.poll(async () => (await savedTask())?.eventId).toBeNull()

  await page.goto(taskPath)
  const panel = page.getByTestId("task-detail")
  await panel.getByLabel("Details", { exact: true }).fill(details)
  await panel.getByLabel("Attach files", { exact: true }).setInputFiles({ name: filename, mimeType: "text/plain", buffer: Buffer.from(contents) })
  await expect(panel.getByTestId("task-autosave-status")).toHaveText("Draft saved")
  await panel.getByRole("button", { name: "Submit & mark done", exact: true }).click()
  await expect.poll(async () => (await savedTask())?.status).toBe("done")
  const submitted = await savedTask()
  await page.reload()
  const file = panel.getByRole("button", { name: `Download ${filename}`, exact: true })
  expect(await download(page, file, filename)).toBe(contents)

  await page.goto("/#/events")
  await page.getByTestId("event-delete-undo").click()
  await expect.poll(async () => (await savedTask())?.eventId).toBe(eventId)
  await page.goto(taskPath)
  await page.reload()
  await expect(panel.getByLabel("Details", { exact: true })).toHaveValue(details)
  expect(await download(page, file, filename)).toBe(contents)
  expect(await savedTask()).toMatchObject({ status: "done", ownerId: submitted?.ownerId, clubDeadline: submitted?.clubDeadline, taskWork: submitted?.taskWork })
})
