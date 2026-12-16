import { expect, type Page } from "@playwright/test"
import { onboardingCopy as c } from "../src/onboarding/copy"

/** An invented constitution for browser tests. Since the launch polish (2026-12-12) setup offers no sample: tests upload this file. */
export const TEST_CONSTITUTION = "e2e/fixtures/test-constitution.txt"

/** With the constitution panel open, upload the test constitution through the hidden file field, as the Upload a file button would. */
export async function uploadTestConstitution(page: Page) {
  await page.getByLabel(c.founder.constitution.fileLabel, { exact: true }).setInputFiles(TEST_CONSTITUTION)
  await expect(page.getByTestId("constitution-chip")).toContainText("test-constitution.txt")
}
