import { expect, type Locator, type Page } from "@playwright/test"
import { closeRail } from "./helpers"

/** Create the handover through the shipped "+ New task" form (Assign to: Anyone), rather than injecting a historical seed. */
export async function createUnclaimedTask(page: Page, title: string) {
  await page.goto("/#/tasks")
  await closeRail(page)
  await page.getByTestId("new-task").click()
  const form = page.getByTestId("new-task-form")
  await form.getByLabel("New task name").fill(title)
  await form.getByLabel("Assign to").selectOption({ label: "Anyone (open)" })
  await form.getByRole("button", { name: "Add", exact: true }).click()
  await expect(page.getByTestId("new-task-form")).toHaveCount(0)
  await expect(page.getByTestId("my-tasks").getByRole("button", { name: title })).toBeVisible()
  const task = await savedTask(page, title)
  expect([task.status, task.ownerId]).toEqual(["unclaimed", null])
  return task.id
}

/** Read persisted business results; never mutate the demo to make a test pass. */
export async function savedTask(page: Page, titleOrId: string) {
  return page.evaluate(value => {
    const state = JSON.parse(localStorage.getItem("platypus.v1.demo")!)
    return state.nodes.find((node: { id: string; title: string }) => node.id === value || node.title === value) as {
      id: string; title: string; ownerId: string | null; status: string; clubDeadline: string | null;
      officialDeadline: string | null; completedOn?: string; waitingOnPersonId?: string | null;
    }
  }, titleOrId)
}

/**
 * Juanxi (2026-12-02): Task Details has no status menu. "Waiting on someone…" (or Edit, when it already waits) opens the form;
 * `who` is the option label, e.g. "Sam Okafor", "Alex Rivera (I need help)" or "Someone outside the club".
 */
export async function waitOn(detail: Locator, who: string, need: string) {
  const edit = detail.getByTestId("task-waiting").getByRole("button", { name: "Edit waiting", exact: true })
  if (await edit.count()) await edit.click()
  else await detail.getByRole("button", { name: "Waiting on someone…", exact: true }).click()
  await detail.getByRole("combobox", { name: "Waiting on", exact: true }).selectOption({ label: who })
  await detail.getByRole("textbox", { name: "What help or input is needed?" }).fill(need)
  await detail.getByRole("button", { name: "Save waiting", exact: true }).click()
  await expect(detail.getByTestId("task-waiting")).toContainText(need)
}
