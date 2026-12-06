import { expect, test, type Page } from "@playwright/test"
import { savedDemo } from "./demo-contract"

test.beforeEach(async ({ page }) => {
  await page.route("**/api/**", route => route.fulfill({ status: 503, json: { configured: false, message: "Offline role changes" } }))
  await page.goto("/#/settings?tab=people")
  await expect(page.getByTestId("org-chart")).toBeVisible()
})

const inspector = (page: Page) => page.getByTestId("roles-inspector")

test("designates a vice president explicitly and keeps unrelated role tools hidden", async ({ page }) => {
  await page.getByTestId("officer-directory").getByRole("button", { name: "Secretary", exact: true }).click()
  const details = inspector(page)
  await expect(details.getByLabel("Function", { exact: true })).toHaveCount(0)
  await expect(details.getByTestId("role-changes")).toHaveCount(0)
  await expect(details.getByTestId("role-starter")).toHaveCount(0)

  const status = () => savedDemo(page).then(state => state.roles.find(r => r.id === "r-sec")?.fn)
  const designate = details.getByRole("button", { name: "Designate as vice president" })
  const confirm = details.getByRole("group", { name: "Confirm vice president designation" })
  await designate.click()
  await expect(confirm.getByRole("button", { name: "Cancel" })).toBeFocused()
  await confirm.getByRole("button", { name: "Cancel" }).click()
  expect(await status()).toBe("secretary")
  await designate.click()
  await confirm.getByRole("button", { name: "Confirm designation" }).click()
  await expect.poll(status).toBe("vice_president")
  await expect(details.getByLabel("Team", { exact: true })).toHaveValue("workflow-operations")

  await details.getByRole("button", { name: "Remove vice president designation" }).click()
  await confirm.getByRole("button", { name: "Remove designation" }).click()
  await expect.poll(status).toBe("programs")
})
