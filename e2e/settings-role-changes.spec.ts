import { expect, test, type Page } from "@playwright/test"

// "Change this role" moved from the Handoff panel to Settings › People & roles (Juanxi, 2026-11-29): it sits folded under the selected
// role in the inspector, for presidents and vice presidents. The same moves as e2e/handoff-stage6.spec.ts, from the new place.
test.beforeEach(async ({ page }) => {
  await page.route("**/api/**", route => route.fulfill({ status: 503, json: { configured: false, message: "Offline role changes" } }))
  await page.goto("/#/settings")
  await page.getByRole("navigation", { name: "Settings sections" }).getByRole("button", { name: "People & roles", exact: true }).click()
  await expect(page.getByTestId("org-chart")).toBeVisible()
})

const saved = (page: Page) => page.evaluate(() => JSON.parse(localStorage.getItem("platypus.v1.demo")!))
const inspector = (page: Page) => page.getByTestId("roles-inspector")

/** A vacant role, added and titled in the inspector, then saved by the page's autosave. */
async function addRole(page: Page, title: string) {
  await page.getByRole("button", { name: "+ Role", exact: true }).click()
  await inspector(page).getByLabel("Title", { exact: true }).fill(title)
  await expect(page.getByTestId("people-settings").getByRole("status")).toContainText("Saved")
  await expect.poll(async () => (await saved(page)).roles.some((r: { displayName: string }) => r.displayName === title)).toBe(true)
  await expect(inspector(page).getByTestId("role-changes")).toBeVisible()
}

test("work moves to another role from the role's inspector and arrives Not claimed", async ({ page }) => {
  await page.getByRole("button", { name: "Treasurer, Maya Chen", exact: true }).click()
  const panel = inspector(page).getByTestId("role-changes")
  await panel.getByText("Change this role").click()
  await panel.getByLabel("Move to").selectOption({ label: "Marketing lead" })
  await panel.getByRole("checkbox").first().check()
  await panel.getByRole("button", { name: "Move selected" }).click()
  const s = await saved(page)
  const moved = s.nodes.filter((n: { ownerId: string; status: string; fn: string }) => n.ownerId === "sam" && n.status === "unclaimed" && n.fn === "marketing")
  expect(moved.length).toBeGreaterThan(0)
})

test("closing a role from the inspector keeps it in the club's history", async ({ page }) => {
  await addRole(page, "Outreach Chair")
  const panel = inspector(page).getByTestId("role-changes")
  await panel.getByText("Change this role").click()
  await panel.getByRole("button", { name: "Close role, keep its history" }).click()
  await expect(page.getByRole("button", { name: "Outreach Chair, Open position", exact: true })).toHaveCount(0)
  await expect(inspector(page).getByRole("heading", { level: 3 })).toHaveText("President")
  await expect(page.getByTestId("closed-roles")).toContainText("Outreach Chair · closed ")
  const s = await saved(page)
  expect(s.roles.some((r: { displayName: string }) => r.displayName === "Outreach Chair")).toBe(false)
  expect(s.archivedRoles.map((r: { displayName: string }) => r.displayName)).toEqual(["Outreach Chair"])
})

test("a new role's starter questions are answered from its inspector", async ({ page }) => {
  await addRole(page, "Outreach Chair")
  const starter = inspector(page).getByTestId("role-starter")
  await starter.getByText("Starter questions").click()
  await starter.getByLabel("Why does the club need this role?").fill("Speakers bring new members.")
  await starter.getByLabel("What does success look like by the end of the semester?").focus() // leaving the box saves it
  await expect.poll(async () => (await saved(page)).roles.find((r: { displayName: string }) => r.displayName === "Outreach Chair")?.startNotes?.[0]).toBe("Speakers bring new members.")
})
