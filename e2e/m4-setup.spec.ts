import { expect, test } from "@playwright/test"

// M4: constitution upload → AI reads it → departments and roles with who reports to whom. Since ob-6 the reading opens inline on Team.
const REPLY = {
  mission: "Help students build real startups with real founders.",
  roles: [
    { title: "President", reportsTo: null, isAdvisor: false },
    { title: "Executive Vice President", reportsTo: "President", isAdvisor: false },
    { title: "Vice President of Finance", reportsTo: "Executive Vice President", isAdvisor: false },
    { title: "Director of Marketing", reportsTo: "Executive Vice President", isAdvisor: false },
    { title: "Marketing Associate", reportsTo: "Director of Marketing", isAdvisor: false },
    { title: "Club Advisor", reportsTo: null, isAdvisor: true },
  ],
  notes: ["No Director of Outreach found."],
}
const DUTIES = { items: [{ name: "President", duties: "Leads the club." }, { name: "Executive Vice President", duties: "Supports the president." }, { name: "Vice President of Finance", duties: "Keeps the budget." }, { name: "Director of Marketing", duties: "Leads promotion." }, { name: "Marketing Associate", duties: "Helps with posting." }, { name: "Club Advisor", duties: "Advises the club." }] }

test.beforeEach(async ({ page }) => {
  await page.route("**/api/health", r => r.fulfill({ json: { ok: true, configured: true, provider: "mock", model: "mock" } }))
  await page.route("**/api/command", r => r.fulfill({ status: 503, json: { message: "Local demo" } }))
})


import { chartTitles, continueSetup, finishSetup, openConstitution, pickRole, setupToStart } from "./setupHelpers"
import type { Page } from "@playwright/test"

/** Name and Mission, then Start with "Import your constitution" open (ob-7; on Team in ob-6). */
const toReading = async (page: Page, mission?: string) => {
  await setupToStart(page, undefined, undefined, mission)
  await openConstitution(page)
}
/** From Start to Who does what (through Work groups). */
const toTeam = async (page: Page) => { await continueSetup(page); await continueSetup(page); await expect(page).toHaveURL(/#\/welcome\/founder\/team$/) }

test("constitution roles and duties flow through the shared setup into saved roles and member invitations", async ({ page }) => {
  const sent: Record<string, unknown>[] = []
  await page.route("**/api/setup/constitution", r => { const b = r.request().postDataJSON(); sent.push(b); return r.fulfill({ json: b.part === "duties" ? DUTIES : REPLY }) })
  await toReading(page, "Fictional founders who ship.")
  await page.getByLabel("Constitution file", { exact: true }).setInputFiles({ name: "constitution.txt", mimeType: "text/plain", buffer: Buffer.from("The President leads the club. The Director of Marketing leads promotion. Contact boss@example.org.") })
  await expect(page.getByTestId("reading-note")).toContainText("Suggested by AI")
  await toTeam(page)
  await expect.poll(() => chartTitles(page)).toHaveLength(6)
  const marketing = await pickRole(page, "Director of Marketing")
  await marketing.getByLabel("Officer name", { exact: true }).fill("Sam Okafor")
  await expect(marketing.getByRole("combobox", { name: "Reports to" }).locator("option:checked")).toHaveText("Executive Vice President")
  expect(sent.map(b => b.part)).toEqual(["structure", "duties"])
  expect(JSON.stringify(sent)).not.toContain("boss@example.org")
  await finishSetup(page)
  const saved = await page.evaluate(() => JSON.parse(localStorage.getItem("platypus.v1.demo")!))
  expect(saved.org.mission).toBe("Fictional founders who ship.")          // a typed mission wins over the reading's (ob-7 asks for one)
  const role = saved.roles.find((r: { displayName: string }) => r.displayName === "Director of Marketing")
  expect(role.duties).toBe("Leads promotion.")
  expect(saved.people.find((p: { id: string }) => p.id === role.holderId).name).toBe("Sam Okafor")
  // The local preview link opens that officer's setup in the same browser profile.
  await page.goto(`/#/join?invite=${saved.org.inviteCode}&person=${role.holderId}`)
  await expect(page).toHaveURL(/#\/welcome\/member\/invitation\?/)
  await expect(page.getByTestId("invite-line")).toContainText("Director of Marketing")   // the duties card left the Invitation on 2026-12-12
  await expect(page.getByLabel("Name")).toHaveValue("Sam Okafor")
})

test("local reading retains the hierarchy and supports manual role creation/removal", async ({ page }) => {
  await page.route("**/api/**", r => r.fulfill({ status: 503, json: {} }))
  await toReading(page)
  await page.getByRole("button", { name: /Use sample/ }).click()
  await expect(page.getByTestId("reading-note")).toBeVisible({ timeout: 15000 })
  await toTeam(page)
  await expect.poll(() => chartTitles(page)).toContain("Executive Vice President")
  const count = (await chartTitles(page)).length
  const vp = await pickRole(page, "Executive Vice President")
  await expect(vp.getByRole("combobox", { name: "Reports to" }).locator("option:checked")).toHaveText("President")
  await page.getByRole("button", { name: "+ Role", exact: true }).click()
  await expect.poll(async () => (await chartTitles(page)).length).toBe(count + 1)
  await page.getByRole("complementary", { name: "Selected role" }).getByRole("button", { name: "Remove", exact: true }).click()
  await expect.poll(async () => (await chartTitles(page)).length).toBe(count)
  expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(1)
})

test("failed structure requests retry, keep local roles, and allow a deliberate AI retry", async ({ page }) => {
  let calls = 0
  await page.route("**/api/setup/constitution", r => {
    calls++
    return calls <= 3 ? r.fulfill({ status: 504, json: { message: "Timeout" } }) : r.fulfill({ json: r.request().postDataJSON().part === "duties" ? DUTIES : REPLY })
  })
  await toReading(page)
  await page.getByRole("button", { name: /Use sample/ }).click()
  await expect(page.getByRole("button", { name: "Try AI again", exact: true })).toBeVisible({ timeout: 15000 })
  await page.getByRole("button", { name: "Try AI again", exact: true }).click()
  await expect(page.getByTestId("reading-note")).toContainText("Suggested by AI")
  expect(calls).toBe(5)
})

test("structure and duty requests retry independently without dropping duties", async ({ page }) => {
  let calls = 0
  await page.route("**/api/setup/constitution", r => {
    calls++
    return [1, 3].includes(calls) ? r.fulfill({ status: 504, json: {} }) : r.fulfill({ json: r.request().postDataJSON().part === "duties" ? DUTIES : REPLY })
  })
  await toReading(page)
  await page.getByRole("button", { name: /Use sample/ }).click()
  await expect(page.getByTestId("reading-note")).toContainText("Suggested by AI", { timeout: 15000 })
  expect(calls).toBe(4)
})
