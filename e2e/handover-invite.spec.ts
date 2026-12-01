import { expect, test } from "@playwright/test"
import AxeBuilder from "@axe-core/playwright"
import { closeRail, noOverflow } from "./helpers"
import { savedDemo } from "./demo-contract"
import { expectStep, openRolePage, openStep } from "./handoffHelpers"

/**
 * Juanxi 2026-12-01: naming a new person takes their email, and the lead invites them with the club's join link for them. The link
 * opens the member welcome pages (the onboarding port) on their role, with their name and email filled in. Platypus sends no
 * email itself: "Send invitation" opens a Gmail draft.
 */
test.beforeEach(async ({ page }) => {
  await page.route("**/api/health", r => r.fulfill({ json: { ok: true, configured: true, provider: "mock", model: "mock" } }))
})

test("name a new Treasurer with an email, send the invitation, and the link opens their welcome page on Treasurer", async ({ page }) => {
  await openRolePage(page, "r-fin", "Treasurer")
  await closeRail(page)
  const step = await openStep(page, "name")
  await step.getByLabel("Their name").fill("Taylor Example")
  await step.getByLabel("Their email (for the invitation)").fill("taylor@")
  await expect(step.getByText(/Enter an email address/)).toBeVisible()
  await expect(step.getByRole("button", { name: "Name", exact: true })).toBeDisabled()
  await step.getByLabel("Their email (for the invitation)").fill("taylor@example.org")
  await step.getByRole("button", { name: "Name", exact: true }).click()
  await expectStep(page, "name", "done")
  const taylor = (await savedDemo(page)).people.find(p => p.name === "Taylor Example")!
  expect(taylor.email).toBe("taylor@example.org")

  const panel = page.getByTestId("handover-invite")
  await expect(panel.getByTestId("invite-status")).toHaveText("Invite Taylor to Platypus.")
  const send = panel.getByRole("link", { name: "Send invitation" })
  const href = new URL((await send.getAttribute("href"))!)
  expect(href.host).toBe("mail.google.com")
  expect(href.searchParams.get("to")).toBe("taylor@example.org")
  const link = href.searchParams.get("body")!.match(/https?:\/\/\S+#\/join\?\S+/)![0]
  expect(link).toContain(`person=${encodeURIComponent(taylor.id)}`)
  // The draft opens in a new tab (Gmail): keep the test offline and only record the day.
  await page.context().route("https://mail.google.com/**", r => r.fulfill({ body: "draft" }))
  const [draft] = await Promise.all([page.context().waitForEvent("page"), send.click()])
  await draft.close()
  await expect(panel.getByTestId("invite-status")).toHaveText(/^Invitation sent on /)
  expect((await new AxeBuilder({ page }).analyze()).violations.filter(v => v.impact === "serious" || v.impact === "critical").map(v => v.id)).toEqual([])
  expect(await noOverflow(page)).toBeLessThanOrEqual(0)

  // The invitee's link (in this demo, the same browser): the welcome page names the role and fills in their details.
  await page.goto(link.replace(/^https?:\/\/[^/]+/, ""))
  await expect(page.getByTestId("invite-line")).toContainText("Treasurer")
  await expect(page.getByLabel("Email")).toHaveValue("taylor@example.org")
})
