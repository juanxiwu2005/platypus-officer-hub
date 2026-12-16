import { expect, test, type Page } from "@playwright/test"
import { savedDemo } from "./demo-contract"
import { openRolePage } from "./handoffHelpers"

// Handoff stage 6 (docs/HANDOFF_EXECUTION_PLAN.md §8): former titles and a new role's starter answers, in the role dossier ("About
// this role" on the role page since 2026-11-29). Starter answers remain part of the dossier after the Settings tools are hidden.
test.beforeEach(async ({ page }) => {
  await page.route("**/api/health", r => r.fulfill({ json: { ok: true, configured: true, provider: "mock", model: "mock" } }))
})

async function editRoles(page: Page) {
  await page.goto("/#/settings")
  await page.getByRole("button", { name: "People & teams", exact: true }).click()
  return page.getByTestId("people-settings")
}

async function openDossier(page: Page, roleId: string, title: string) {
  await openRolePage(page, roleId, title)
  const dossier = page.getByTestId("role-dossier")
  await dossier.getByText("About this role", { exact: true }).click()
  return dossier
}

test("a renamed role shows its former title in the dossier", async ({ page }) => {
  const settings = await editRoles(page)
  await settings.getByTestId("officer-directory").getByRole("button", { name: "Treasurer", exact: true }).click()
  await page.getByTestId("roles-inspector").getByLabel("Title", { exact: true }).fill("Finance Chair")
  await expect(settings.locator(".save-line")).toContainText("Saved")
  const dossier = await openDossier(page, "r-fin", "Finance Chair")
  await expect(dossier.getByTestId("former-names")).toContainText("Formerly Treasurer (until ")
})

test("a new role's starter answers become part of its dossier", async ({ page }) => {
  const settings = await editRoles(page)
  await settings.getByRole("button", { name: "+ Role", exact: true }).click()
  await page.getByTestId("roles-inspector").getByLabel("Title", { exact: true }).fill("Outreach Chair")
  await expect(settings.locator(".save-line")).toContainText("Saved")
  // Adding saves the open role at once; its title follows after the typing pause.
  await expect.poll(async () => (await savedDemo(page)).roles.some(r => r.displayName === "Outreach Chair")).toBe(true)
  const roleId = (await savedDemo(page)).roles.find(r => r.displayName === "Outreach Chair")!.id
  // An earlier Settings version let presidents save these answers.
  await page.evaluate(id => {
    const s = JSON.parse(localStorage.getItem("platypus.v1.demo")!)
    s.roles = s.roles.map((r: { id: string }) => r.id === id ? { ...r, startNotes: ["Speakers bring new members."] } : r)
    localStorage.setItem("platypus.v1.demo", JSON.stringify(s))
  }, roleId)
  await page.reload()
  const dossier = await openDossier(page, roleId, "Outreach Chair")
  await expect(dossier.getByTestId("dossier-lessons")).toContainText("Why does the club need this role? Speakers bring new members.")
})
