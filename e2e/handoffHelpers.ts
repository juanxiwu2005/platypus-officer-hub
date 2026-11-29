import { expect, type Locator, type Page } from "@playwright/test"
import { viewAs } from "./helpers"

/**
 * Handoff in six steps (Juanxi 2026-11-29): one role's panel shows one step at a time. 1 Name the next officer, 2 Fill the gaps,
 * 3 Learn the rules, 4 Meet and shadow, 5 Hand over, 6 First 30 days. The sample club's roles are all in a handoff already (P3-A).
 */
export async function openRole(page: Page, title: string, go = true): Promise<Locator> {
  if (go) await page.goto("/#/handoff")
  await expect(page.getByTestId("role-handbooks")).toBeVisible()
  await page.getByRole("button", { name: new RegExp(`^${title} handoff`) }).click()
  const role = page.getByRole("region", { name: `${title} handoff` })
  await expect(role).toBeVisible()
  return role
}

/** Open step n of a role's panel. */
export async function step(role: Locator, n: 1 | 2 | 3 | 4 | 5 | 6) {
  await role.getByRole("button", { name: new RegExp(`^Step ${n}: `) }).click()
  await expect(role.getByRole("button", { name: new RegExp(`^Step ${n}: `) })).toHaveAttribute("aria-current", "step")
}

/** Step 1, as the president: name a new person as the next officer. */
export async function nameNext(role: Locator, name: string) {
  await step(role, 1)
  await role.getByLabel("Incoming officer name").fill(name)
  await role.getByRole("button", { name: "Name as next officer" }).click()
  await expect(role).toContainText(`Next officer: ${name}`)
}

/** Treasurer: Alex drafts (step 2), Maya confirms (step 2), Alex approves (step 5). Leaves the viewer on Alex at step 5. */
export async function treasurerApproved(page: Page, role: Locator) {
  await step(role, 2)
  await role.getByRole("button", { name: "Draft role handbook" }).click()
  await expect(role.getByTestId("handbook-draft")).toBeVisible()
  await viewAs(page, "maya")
  await role.getByRole("button", { name: "Confirm as outgoing officer", exact: true }).click()
  await viewAs(page, "alex")
  await step(role, 5)
  await role.getByRole("button", { name: "Approve as president", exact: true }).click()
}
