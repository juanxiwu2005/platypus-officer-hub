import { expect, test, type Page } from "@playwright/test"
import AxeBuilder from "@axe-core/playwright"
import { readFile } from "node:fs/promises"
import { seedDemo } from "../src/data/seed"
import { applySchedule } from "../src/engine/schedule"
import { createReminderRuntime } from "../src/reminders/engine"
import { savedDemo } from "./demo-contract"
import { closeRail, noOverflow, viewAs } from "./helpers"
import { openEmail } from "./reminderHelpers"
import type { Node, ReminderMode } from "../src/data/types"

const KEY = "platypus.v1.demo", ROOM = "task-work-room", SAP = "task-work-sap", CUSTOM = "task-work-custom"
async function seed(page: Page, viewerId = "jordan", mode: ReminderMode = "review_then_auto", connected = false) {
  const base = seedDemo(undefined, "v2"), source = base.nodes.find(n => n.stepKey === "venue")!, today = "2027-03-31"
  const nodes: Node[] = [{ id: ROOM, title: "Reserve a room", stepKey: "venue", instructions: "Book an accessible room for 40 attendees." }, { id: SAP, title: "Submit the speaker agreement", stepKey: "sap", instructions: "Save the agreement reference and current status." }, { id: CUSTOM, title: "Confirm the community partner", stepKey: "club-custom", instructions: "Record the agreed arrangements.", externalLinks: [{ label: "Partner portal", url: "https://example.org/partner" }] }].map(extra => ({ ...source, ...extra, ownerId: "jordan", ownerVersion: 0, status: "accepted" as const, dependsOn: [], waitingOn: null, waitingOnPersonId: null, ruleIds: [], timing: undefined, anchor: { kind: "fixed" as const, official: null, club: today }, clubDeadlineOverride: today, taskWork: undefined }))
  if (connected) {
    nodes[1] = { ...nodes[1], ownerId: "sam", dependsOn: [ROOM] }
    nodes[2] = { ...nodes[2], ownerId: "sam", dependsOn: [ROOM] }
    nodes.push({ ...nodes[2], id: "task-work-self", title: "Publish location", ownerId: "jordan", dependsOn: [ROOM] })
  }
  const state = applySchedule({ ...base, today, viewerId, nodes, events: base.events.filter(e => e.id === source.eventId).map(e => ({ ...e, name: "Speaker Night", date: "2027-04-16", headcount: 40, venue: "campus" as const })), org: { ...base.org, settings: { ...base.org.settings, reminderMode: mode } }, nudges: [], protocolLog: [], notifications: [], silenceCases: [], taskAccessGrants: [], reminderRuntime: { ...createReminderRuntime(today), version: 2, mailRequiredAfter: 0 } })
  await page.addInitScript(({ key, value }) => { if (!sessionStorage.getItem("task-work-seeded")) { localStorage.setItem(key, JSON.stringify(value)); sessionStorage.setItem("task-work-seeded", "1") } }, { key: KEY, value: state })
}
async function open(page: Page, id = ROOM) { await page.goto(`/#/tasks?node=${id}`); await page.reload(); const panel = page.getByTestId("task-detail"); await expect(panel).toBeVisible(); return panel }
async function work(page: Page, id = ROOM) { return (await savedDemo(page)).nodes.find(n => n.id === id)! }
async function attach(page: Page) { await page.getByLabel("Attach files", { exact: true }).setInputFiles([{ name: "confirmation.txt", mimeType: "text/plain", buffer: Buffer.from("Fictional booking confirmation") }, { name: "layout.txt", mimeType: "text/plain", buffer: Buffer.from("Fictional room layout") }]); await expect(page.getByRole("button", { name: "Download confirmation.txt", exact: true })).toBeVisible() }

async function switchTask(page: Page, id: string) {
  await page.evaluate(taskId => { location.hash = `/tasks?node=${taskId}` }, id)
  await expect(page.getByTestId("task-detail").getByRole("heading", { level: 2 })).toHaveText(id === ROOM ? "Reserve a room" : id === SAP ? "Submit the speaker agreement" : "Confirm the community partner")
}

test.beforeEach(async ({ page, context }) => {
  await page.route("**/api/**", route => route.fulfill({ status: 503, json: { message: "Offline task-detail verification" } }))
  await context.route(url => !["localhost", "127.0.0.1"].includes(url.hostname), route => route.abort())
})

test("draft and multi-file submission survive refresh, complete atomically, and are readable by the president", async ({ page }, info) => {
  await seed(page); let panel = await open(page)
  await page.evaluate(() => { document.documentElement.dataset.theme = "dark" })
  await panel.getByLabel("Details", { exact: true }).fill("Student Union, Room 204. East entrance; accessible elevator nearby.")
  await attach(page)
  await expect(panel.getByTestId("task-autosave-status")).toHaveText("Draft saved")
  expect((await work(page)).status).toBe("accepted")
  await page.reload(); panel = page.getByTestId("task-detail")
  await expect(panel.getByLabel("Details", { exact: true })).toHaveValue(/Room 204/)
  await expect(panel.getByRole("button", { name: "Download layout.txt", exact: true })).toBeVisible()
  await page.screenshot({ path: info.outputPath("task-details-draft.png"), fullPage: true })
  await panel.getByRole("button", { name: "Submit & mark done", exact: true }).click()
  await expect.poll(async () => (await work(page)).status).toBe("done")
  expect((await work(page)).taskWork!.submissions[0]).toMatchObject({ authorId: "jordan", details: expect.stringContaining("Room 204") })
  const downloading = page.waitForEvent("download")
  await panel.getByRole("button", { name: "Download confirmation.txt", exact: true }).click()
  const download = await downloading
  expect(download.suggestedFilename()).toBe("confirmation.txt")
  expect(await readFile((await download.path())!, "utf8")).toBe("Fictional booking confirmation")
  await closeRail(page); await viewAs(page, "alex"); panel = await open(page)
  await expect(panel).toContainText("Submitted by Jordan Patel")
  await expect(panel.getByLabel("Details", { exact: true })).toHaveValue(/Room 204/)
  expect(await noOverflow(page)).toBeLessThanOrEqual(1)
  const violations = (await new AxeBuilder({ page }).include('[data-testid="task-detail"]').analyze()).violations.filter(v => v.impact === "serious" || v.impact === "critical")
  expect(violations).toEqual([])
})

test("Edit is a separate drawer with atomic save/cancel, multiple links and an unchanged Settings template", async ({ page }, info) => {
  await seed(page, "alex"); const panel = await open(page)
  await page.evaluate(() => { document.documentElement.dataset.theme = "dark" })
  const original = await savedDemo(page)
  await panel.getByLabel("Details", { exact: true }).fill("Unsubmitted result remains here")
  await panel.getByRole("button", { name: "Edit", exact: true }).click()
  let editor = page.getByRole("dialog", { name: "Edit task" })
  await editor.getByLabel("Task name", { exact: true }).fill("Discard this title")
  await editor.getByRole("button", { name: "Cancel", exact: true }).click()
  expect((await work(page)).title).toBe("Reserve a room")
  await panel.getByRole("button", { name: "Edit", exact: true }).click()
  editor = page.getByRole("dialog", { name: "Edit task" })
  await editor.getByLabel("Task name", { exact: true }).fill("Book the event room")
  await editor.getByLabel("Link 2 URL", { exact: true }).fill("https://example.org/booking")
  await editor.getByRole("button", { name: "+ Add link", exact: true }).click()
  await expect(editor.getByLabel("Link 4 label", { exact: true })).toBeVisible()
  await editor.getByLabel("Link 4 label", { exact: true }).fill("Another booking site")
  await editor.getByLabel("Link 4 URL", { exact: true }).fill("https://example.org/other")
  await editor.getByRole("button", { name: "Remove link 4", exact: true }).click()
  await page.screenshot({ path: info.outputPath("task-edit-drawer.png"), fullPage: true })
  expect((await new AxeBuilder({ page }).include('[role="dialog"]').analyze()).violations.filter(v => v.impact === "serious" || v.impact === "critical")).toEqual([])
  expect(await editor.evaluate(el => el.scrollWidth <= el.clientWidth + 1)).toBe(true)
  await editor.getByRole("button", { name: "Save changes", exact: true }).click()
  await expect(editor).toHaveCount(0)
  await expect(panel.getByRole("heading", { name: "Book the event room", exact: true })).toBeVisible()
  await expect(panel.getByRole("link", { name: /Mazevo reservations/ })).toHaveAttribute("href", "https://example.org/booking")
  await expect(panel.getByLabel("Details", { exact: true })).toHaveValue("Unsubmitted result remains here")
  expect((await savedDemo(page)).org.eventWorkflow).toEqual(original.org.eventWorkflow)
})

test("room, SAP and a custom workflow node use the same form and keep their work separate", async ({ page }) => {
  await seed(page)
  for (const [id, text] of [[ROOM, "Room reference 204"], [SAP, "Speaker agreement reference A-42"], [CUSTOM, "Partner confirmed the arrangements"]]) {
    const panel = await open(page, id)
    await expect(panel.getByRole("textbox", { name: "Details", exact: true })).toHaveValue("")
    await expect(panel.getByRole("textbox")).toHaveCount(1)
    await panel.getByLabel("Details", { exact: true }).fill(text)
    await expect(panel.getByTestId("task-autosave-status")).toHaveText("Draft saved")
    expect((await work(page, id)).taskWork).toBeUndefined()
  }
  const panel = await open(page)
  await expect(panel.getByLabel("Details", { exact: true })).toHaveValue("Room reference 204")
  await switchTask(page, SAP)
  await expect(panel.getByLabel("Details", { exact: true })).toHaveValue("Speaker agreement reference A-42")
})

test("a failed save preserves text and attachments and can be retried without false completion", async ({ page }) => {
  await seed(page); const panel = await open(page)
  await panel.getByLabel("Details", { exact: true }).fill("Keep this location and its files")
  await attach(page)
  await page.evaluate(key => { const write = Storage.prototype.setItem; localStorage.setItem("task-work-fail", "yes"); Storage.prototype.setItem = function(k, value) { if (k === key && localStorage.getItem("task-work-fail") === "yes") throw new Error("Fictional quota failure"); write.call(this, k, value) } }, KEY)
  await panel.getByRole("button", { name: "Submit & mark done", exact: true }).click()
  await expect(panel.getByRole("alert")).toContainText("Can't save in this browser.")   // the store knows the cause, so the line says it
  expect((await work(page)).status).toBe("accepted")
  await expect(panel.getByLabel("Details", { exact: true })).toHaveValue("Keep this location and its files")
  await expect(panel.getByRole("button", { name: "Download confirmation.txt", exact: true })).toBeVisible()
  await page.evaluate(() => localStorage.removeItem("task-work-fail"))
  await panel.getByRole("button", { name: "Submit & mark done", exact: true }).click()
  await expect.poll(async () => (await work(page)).status).toBe("done")
  expect((await work(page)).taskWork!.files).toHaveLength(2)
})

test("the email's single link opens the same submission form and remains readable after completion", async ({ page }) => {
  await seed(page, "alex", "review_then_auto")
  await page.goto("/#/"); await closeRail(page)
  // Concept F: the room task is one line of Jordan's email; the email carries exactly one "Open task" link for it.
  // Traffic-light board (2026-12-02): Jordan's email tile opens the email in Details (R-S0: as an editable draft).
  const mail = await openEmail(page, "jordan")
  await expect(mail.getByTestId("rq-person-task").filter({ hasText: "Reserve a room" })).toHaveCount(1)
  await expect(mail.getByTestId("rq-draft-body")).toBeVisible()
  await mail.getByTestId("rq-person-send").click()
  await expect.poll(async () => (await savedDemo(page)).reminderRuntime!.deliveries.some(d => d.nodeId === ROOM)).toBe(true)
  const saved = (await savedDemo(page)).reminderRuntime!
  const delivery = saved.deliveries.find(d => d.nodeId === ROOM)!
  // The recorded email carries this task's link exactly once, and it is the task's own entry.
  const sent = saved.digests!.find(d => d.id === delivery.digestId)!
  expect(sent.body.match(new RegExp(`https?://\\S+node=${encodeURIComponent(ROOM)}&\\S+`, "g"))).toEqual([delivery.message!.taskUrl])
  await page.goto(delivery.message!.taskUrl)
  const task = page.getByTestId("task-detail")
  await expect(task.getByRole("navigation", { name: "External task links" }).getByRole("link")).toHaveCount(3)
  await task.getByLabel("Details", { exact: true }).fill("Booked Room 204 from the task email")
  await task.getByRole("button", { name: "Submit & mark done", exact: true }).click()
  await expect.poll(async () => (await work(page)).status).toBe("done")
  expect((await work(page)).taskWork!.submissions[0].authorId).toBe("jordan")
  await page.reload()
  await expect(task.getByLabel("Details", { exact: true })).toHaveValue(/Booked Room 204/)
  await expect(task.getByRole("button", { name: "Edit", exact: true })).toHaveCount(0)
  await task.getByRole("button", { name: "Reopen", exact: true }).click()
  await expect.poll(async () => (await work(page)).status).toBe("accepted")
  expect((await savedDemo(page)).reminderRuntime?.updates.at(-1)).toMatchObject({ actorId: "jordan", ownerReply: true })
  await task.getByRole("button", { name: "Change date", exact: true }).click()
  await task.getByLabel("New target date", { exact: true }).fill("2027-04-02")
  await task.getByLabel("Message (optional)", { exact: true }).fill("Please allow time for the final room check")
  await task.getByRole("button", { name: "Update date & notify", exact: true }).click()
  expect((await work(page)).targetDates?.changes.at(-1)).toMatchObject({ actorId: "jordan", date: "2027-04-02" })
  expect((await savedDemo(page)).extensionRequests).toHaveLength(0)
})

test("tablet editing stays open when interacting with the drawer outside the original rail", async ({ page, isMobile }) => {
  test.skip(isMobile, "The desktop project covers the 1024px tablet breakpoint.")
  await page.setViewportSize({ width: 1024, height: 900 })
  await seed(page, "alex"); const panel = await open(page)
  await panel.getByRole("button", { name: "Edit", exact: true }).click()
  const editor = page.getByRole("dialog", { name: "Edit task" })
  await editor.getByLabel("Task name", { exact: true }).fill("Tablet room booking")
  await editor.getByLabel("Link 1 label", { exact: true }).fill("Union reservations")
  await expect(editor).toBeVisible()
  await editor.getByRole("button", { name: "Save changes", exact: true }).click()
  await expect(panel.getByRole("heading", { name: "Tablet room booking", exact: true })).toBeVisible()
})

test("automatically saves 2 MB files across immediate task switches and refresh, with three files and 5 MB total", async ({ page }, info) => {
  await seed(page); let panel = await open(page)
  const mb = 1024 * 1024
  const files = [2, 2, 1].map((size, i) => ({ name: `proof-${i}.txt`, mimeType: "text/plain", buffer: Buffer.alloc(size * mb, 65 + i) }))
  await panel.getByLabel("Details", { exact: true }).fill("Room 204 — save without a button")
  await page.getByLabel("Attach files", { exact: true }).setInputFiles(files.slice(0, 2))
  // Leave immediately, without waiting for saving or clicking a draft button.
  await switchTask(page, SAP)
  await expect(panel.getByLabel("Details", { exact: true })).toHaveValue("")
  await panel.getByLabel("Details", { exact: true }).fill("Separate speaker agreement")
  await switchTask(page, ROOM)
  await expect(panel.getByLabel("Details", { exact: true })).toHaveValue("Room 204 — save without a button")
  await expect(panel.getByRole("button", { name: "Download proof-0.txt", exact: true })).toBeVisible()
  // A third 2 MB file exceeds 5 MB; the current files and text survive rejection.
  await page.getByLabel("Attach files", { exact: true }).setInputFiles([{ ...files[2], buffer: Buffer.alloc(2 * mb) }])
  await expect(panel.getByRole("alert")).toContainText("5 MB")
  await expect(panel.getByTestId("files-max")).toHaveCount(0)                    // the limit reason shows only once the limit is reached
  await page.getByLabel("Attach files", { exact: true }).setInputFiles([files[2]])
  await expect(panel.getByTestId("task-autosave-status")).toHaveText("Draft saved")
  await expect(panel.getByRole("button", { name: "+ Add files", exact: true })).toBeDisabled()
  await expect(panel.getByTestId("files-max")).toHaveText("3 files max")
  await expect(panel.getByRole("button", { name: "+ Add files", exact: true })).toHaveAccessibleDescription("3 files max")
  await expect(panel.getByRole("button", { name: "Save draft", exact: true })).toHaveCount(0)
  expect((await work(page)).status).toBe("accepted")
  expect((await work(page)).taskWork).toBeUndefined()
  await page.reload(); panel = page.getByTestId("task-detail")
  await expect(panel.getByLabel("Details", { exact: true })).toHaveValue("Room 204 — save without a button")
  await expect(panel.getByRole("button", { name: "Download proof-2.txt", exact: true })).toBeVisible()
  const downloading = page.waitForEvent("download")
  await panel.getByRole("button", { name: "Download proof-0.txt", exact: true }).click()
  expect(await readFile((await (await downloading).path())!)).toEqual(files[0].buffer)
  await page.screenshot({ path: info.outputPath("task-autosave.png"), fullPage: true })
  await panel.getByRole("button", { name: "Submit & mark done", exact: true }).click()
  await expect.poll(async () => (await work(page)).status).toBe("done")
  expect((await work(page)).taskWork?.files).toHaveLength(3)
  expect(await page.evaluate(key => localStorage.getItem(key)!.length, KEY)).toBeLessThan(1_000_000)
  await switchTask(page, SAP)
  await expect(panel.getByLabel("Details", { exact: true })).toHaveValue("Separate speaker agreement")
})

test("a failed automatic file transaction retains the draft through navigation and retries without false saved feedback", async ({ page }) => {
  await seed(page); const panel = await open(page)
  await page.evaluate(() => {
    const put = IDBObjectStore.prototype.put
    Object.assign(window, { failTaskUpload: true })
    IDBObjectStore.prototype.put = function(...args) { if (this.name === "files" && (window as unknown as { failTaskUpload: boolean }).failTaskUpload) throw new DOMException("Fictional upload quota failure", "QuotaExceededError"); return put.apply(this, args) }
  })
  await panel.getByLabel("Details", { exact: true }).fill("Keep the unfinished booking")
  await page.getByLabel("Attach files", { exact: true }).setInputFiles([{ name: "booking.txt", mimeType: "text/plain", buffer: Buffer.from("Keep these bytes") }])
  await expect(panel.getByTestId("task-autosave-status")).toHaveText("Draft not saved.")
  await switchTask(page, SAP); await switchTask(page, ROOM)
  await expect(panel.getByLabel("Details", { exact: true })).toHaveValue("Keep the unfinished booking")
  await expect(panel.getByRole("button", { name: "Download booking.txt", exact: true })).toBeVisible()
  expect((await work(page)).status).toBe("accepted")
  await page.evaluate(() => Object.assign(window, { failTaskUpload: false }))
  await panel.getByRole("button", { name: "Retry saving draft", exact: true }).click()
  await expect(panel.getByTestId("task-autosave-status")).toHaveText("Draft saved")
  await page.reload()
  await expect(panel.getByLabel("Details", { exact: true })).toHaveValue("Keep the unfinished booking")
  await expect(panel.getByRole("button", { name: "Download booking.txt", exact: true })).toBeVisible()
})

test("enforces the per-file limit and exports unfinished automatic drafts with complete attachment bytes", async ({ page }) => {
  await seed(page); const panel = await open(page)
  await page.getByLabel("Attach files", { exact: true }).setInputFiles([{ name: "too-large.txt", mimeType: "text/plain", buffer: Buffer.alloc(2 * 1024 * 1024 + 1) }])
  await expect(panel.getByRole("alert")).toContainText("2 MB")
  await expect(panel.getByRole("button", { name: "Download too-large.txt", exact: true })).toHaveCount(0)
  await panel.getByLabel("Details", { exact: true }).fill("Unsubmitted location: room 204")
  await attach(page)
  await expect(panel.getByTestId("task-autosave-status")).toHaveText("Draft saved")
  await closeRail(page); await page.goto("/#/settings?tab=me") // every officer now opens Settings on Club
  const downloading = page.waitForEvent("download")
  await page.getByTestId("export-data").click()
  const archive = JSON.parse(await readFile((await (await downloading).path())!, "utf8"))
  const draft = archive.taskDrafts.find((d: { nodeId: string }) => d.nodeId === ROOM)
  expect(draft.details).toBe("Unsubmitted location: room 204")
  expect(Buffer.from(draft.files[0].dataUrl.split(",")[1], "base64").toString()).toBe("Fictional booking confirmation")
  expect(archive.state.nodes.find((n: { id: string }) => n.id === ROOM).status).toBe("accepted")
})

test("a second tab preserves its conflicting automatic draft without overwriting the saved copy", async ({ page, context, isMobile }) => {
  test.skip(isMobile, "One desktop run covers the shared IndexedDB transaction.")
  await seed(page); const panel = await open(page)
  const stale = await context.newPage(); const other = await open(stale)
  await expect(other.getByLabel("Details", { exact: true })).toBeEnabled()
  await panel.getByLabel("Details", { exact: true }).fill("First tab's saved room")
  await expect(panel.getByTestId("task-autosave-status")).toHaveText("Draft saved")
  await other.getByLabel("Details", { exact: true }).fill("Second tab's unsaved room")
  await expect(other.getByTestId("task-autosave-status")).toHaveText("Draft not saved.")
  await expect(other.getByRole("alert")).toContainText("Another tab saved a newer draft")
  await switchTask(stale, SAP); await switchTask(stale, ROOM)
  await expect(other.getByLabel("Details", { exact: true })).toHaveValue("Second tab's unsaved room")
  await page.reload()
  await expect(panel.getByLabel("Details", { exact: true })).toHaveValue("First tab's saved room")
  expect((await work(page)).status).toBe("accepted")
  await stale.close()
})

test("D updates the target immediately, supports chosen teammates and self, and merges connected work into one notice per person", async ({ page }, info) => {
  await seed(page, "jordan", "review_then_auto", true); let panel = await open(page)
  await panel.getByLabel("Details", { exact: true }).fill("Unsubmitted room details stay here")
  await attach(page)
  await expect(panel.getByTestId("task-autosave-status")).toHaveText("Draft saved")
  await panel.getByRole("button", { name: "Change date", exact: true }).click()
  await panel.getByLabel("New target date", { exact: true }).fill("2027-04-02")
  await panel.getByLabel("Message (optional)", { exact: true }).fill("The room office will confirm availability tomorrow.")
  await expect(panel.getByRole("checkbox", { name: /Alex Rivera/ })).toBeChecked()
  await expect(panel.getByRole("checkbox", { name: /Sam Okafor/ })).toBeChecked()
  await expect(panel.getByRole("checkbox", { name: /Jordan Patel/ })).not.toBeChecked()
  await panel.getByRole("checkbox", { name: /Alex Rivera/ }).uncheck()
  await panel.getByRole("checkbox", { name: /Jordan Patel/ }).check()
  await panel.getByRole("button", { name: "+ Add teammate", exact: true }).click()
  await panel.getByRole("combobox", { name: "Teammate", exact: true }).selectOption("maya")
  await panel.getByRole("button", { name: "Add", exact: true }).click()
  await expect(panel.getByRole("checkbox", { name: /Maya Chen/ })).toBeChecked()
  await expect(panel.getByRole("button", { name: /Approve extension|Request extension/ })).toHaveCount(0)
  expect((await new AxeBuilder({ page }).include('[data-testid="task-detail"]').analyze()).violations.filter(v => v.impact === "serious" || v.impact === "critical")).toEqual([])
  await page.screenshot({ path: info.outputPath("D-update-team.png"), fullPage: true })
  await panel.getByRole("button", { name: "Update date & notify", exact: true }).click()
  await expect(panel).toContainText("Target date updated. 3 people notified.")
  expect((await work(page))).toMatchObject({ clubDeadline: "2027-04-02", status: "accepted" })
  let saved = await savedDemo(page)
  expect(saved.extensionRequests).toHaveLength(0)
  expect(saved.nodes.find(n => n.id === ROOM)?.targetDates?.changes[0].notifiedPersonIds.sort()).toEqual(["jordan", "maya", "sam"])
  const sent = saved.notifications.filter(n => n.id.startsWith(`target-date:${ROOM}:`))
  expect(sent).toHaveLength(3)
  expect(sent.filter(n => n.recipientId === "sam")).toHaveLength(1)
  expect(sent.find(n => n.recipientId === "sam")?.text).toMatch(/Submit the speaker agreement.*Confirm the community partner/)
  expect(sent.some(n => n.recipientId === "alex")).toBe(false)
  await page.reload(); panel = page.getByTestId("task-detail")
  await expect(panel.getByLabel("Details", { exact: true })).toHaveValue("Unsubmitted room details stay here")
  await expect(panel.getByRole("button", { name: "Download confirmation.txt", exact: true })).toBeVisible()
  await expect(panel.getByTestId("task-due")).toContainText("Apr 2")
  await closeRail(page); await viewAs(page, "maya")
  await page.getByTestId("bell").click()
  await page.getByTestId("private-inbox").getByRole("link", { name: /Jordan Patel updated/ }).click()
  await expect(panel.getByTestId("task-due")).toContainText("Apr 2")
  await expect(panel.getByRole("button", { name: /Approve extension|Decline extension/ })).toHaveCount(0)
  expect(await noOverflow(page)).toBeLessThanOrEqual(1)
})

test("accidental completion can be undone and reopened later without losing submission files or duplicating points", async ({ page }, info) => {
  await seed(page); let panel = await open(page)
  await panel.getByLabel("Details", { exact: true }).fill("Room 204; still checking the entrance")
  await attach(page)
  await panel.getByRole("button", { name: "Submit & mark done", exact: true }).click()
  await expect.poll(async () => (await work(page)).status).toBe("done")
  await panel.getByRole("button", { name: "Undo mark done", exact: true }).scrollIntoViewIfNeeded()
  expect(await noOverflow(page)).toBeLessThanOrEqual(1)
  await page.screenshot({ path: info.outputPath("task-undo-completion.png"), fullPage: true })
  await panel.getByRole("button", { name: "Undo mark done", exact: true }).click()
  await expect.poll(async () => (await work(page)).status).toBe("accepted")
  expect((await work(page)).completedOn).toBeUndefined()
  expect((await savedDemo(page)).contributions.filter(c => c.nodeId === ROOM)).toHaveLength(0)
  await expect(panel.getByRole("button", { name: "Download confirmation.txt", exact: true })).toBeVisible()
  await panel.getByRole("button", { name: "Submit & mark done", exact: true }).click()
  await expect.poll(async () => (await work(page)).status).toBe("done")
  expect((await savedDemo(page)).contributions.filter(c => c.nodeId === ROOM)).toHaveLength(1)
  await page.reload(); panel = page.getByTestId("task-detail")
  await panel.getByRole("button", { name: "Reopen", exact: true }).click()
  await panel.getByRole("button", { name: "Waiting on someone…", exact: true }).click()
  await panel.getByRole("combobox", { name: "Waiting on", exact: true }).selectOption("sam")
  await panel.getByLabel("What help or input is needed?", { exact: true }).fill("Please confirm the entrance is accessible")
  await panel.getByRole("button", { name: "Save waiting", exact: true }).click()
  await expect.poll(async () => (await work(page)).status).toBe("waiting")
  expect((await work(page)).taskWork?.submissions).toHaveLength(2)
  await expect(panel.getByLabel("Details", { exact: true })).toHaveValue("Room 204; still checking the entrance")
  await expect(panel.getByRole("button", { name: "Download layout.txt", exact: true })).toBeVisible()
})
