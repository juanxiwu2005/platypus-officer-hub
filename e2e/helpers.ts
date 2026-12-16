// Shared browser-test helpers: write scenario descriptions and assertion messages in English.
import { expect, type Page } from "@playwright/test"

/** v1.1 helpers: the demo controls live behind the Test pill (DECISIONS.md §10), and AI lives in the right rail. */
/** On a phone the side panel covers the page; close it before touching the page underneath. */
export async function closeRail(page: Page) {
  if ((page.viewportSize()?.width ?? 1280) >= 1200) return
  const hide = page.getByRole("button", { name: "Hide side panel" })
  if (await hide.isVisible()) await hide.click()
}
/**
 * Move the open event to another date the way a person does since Events design A v2 (2026-12-02): the date at the top is
 * plain text, so open the event's Details, press Edit, change Date and Save. The side panel is closed again on a small screen.
 */
export async function changeEventDate(page: Page, date: string) {
  await page.getByTestId("event-details-open").click()
  const details = page.getByTestId("event-detail")
  await details.getByTestId("event-edit").click()
  await details.getByTestId("event-edit-date").fill(date)
  await details.getByTestId("event-save").click()
  await expect(details.getByTestId("event-facts")).toBeVisible()
  await closeRail(page)
}
/**
 * "View as" and "AI features" are behind the Test pill on every screen size (I12, DECISIONS.md §10). Open it if it is closed.
 * The side panel is NOT closed: several tests open a task's details first and then change viewer. With the side panel full screen the top
 * bar is switched off for a person (inert), so the pill and the seat are pressed with a click event instead of a mouse click.
 */
export async function openMore(page: Page) {
  // Ask the button, not the screen: a menu that is still fading out can look open for a moment but is already closed (DX-10).
  const toggle = page.getByTestId("test-tools")
  if ((await toggle.getAttribute("aria-expanded")) === "true") return
  if (await page.getByTestId("rail").count()) await toggle.dispatchEvent("click")
  else await toggle.click()
}
/** Switch the viewer: one click on their seat under View as. Picking one closes the Test dialog again, as it does for a person. */
export async function viewAs(page: Page, person: string) {
  await openMore(page)
  const seat = page.getByTestId(`view-as-${person}`)
  if (await page.getByTestId("rail").count()) await seat.dispatchEvent("click")
  else await seat.click()
  await expect(page.getByTestId("test-tools")).toHaveAttribute("aria-expanded", "false")
}
/** The seats View as offers, as "Name · Role", read from each seat's data-seat. */
export async function viewAsNames(page: Page): Promise<string[]> {
  return page.getByTestId("view-as").locator("button").evaluateAll(seats => seats.map(seat => seat.getAttribute("data-seat") ?? ""))
}
/** Whose view the app shows: the seat pressed under View as (the dialog may be closed). */
export async function expectViewer(page: Page, person: string) {
  await expect(page.getByTestId(`view-as-${person}`)).toHaveAttribute("aria-pressed", "true")
}
export async function openDemoMenu(page: Page) {
  await closeRail(page)
  // Ask the button, not the screen: a menu that is still fading out can look open for a moment but is already closed (DX-10).
  const toggle = page.getByTestId("test-tools")
  if ((await toggle.getAttribute("aria-expanded")) !== "true") await toggle.click()
  await expect(page.getByTestId("reset-demo")).toBeVisible()
}
/** Reset asks once (DECISIONS.md §10): Reset opens a confirm step, and its Reset button wipes the demo. */
export async function resetDemo(page: Page) {
  await openDemoMenu(page)
  await page.getByTestId("reset-demo").click()
  await page.getByTestId("reset-demo-confirm").click()
}
/** Move the demo clock, then close the Test dialog again: on a phone it is tall enough to cover the page the test reads next. */
export async function demoClock(page: Page, days: 1 | 3 | 10) {
  await openDemoMenu(page)
  await page.getByTestId(`clock-${days}`).click()
  await page.keyboard.press("Escape")
  await expect(page.getByTestId("test-tools")).toHaveAttribute("aria-expanded", "false")
}
export async function openAsk(page: Page) {
  const input = page.locator("#ask-input")
  if (await input.isVisible()) return
  const tab = page.getByTestId("tab-ask")
  if (await tab.isVisible()) { await tab.click(); return }
  await page.locator(".ask-fab").click()
  await expect(input).toBeVisible()
}
export async function ask(page: Page, text: string) {
  await openAsk(page)
  await page.locator("#ask-input").fill(text)
  await page.locator("#ask-input").press("Enter")
}
export const noOverflow = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth - innerWidth)

/**
 * Juanxi 2026-12-12: an event's deadline groups that are not due yet start folded. Open every group so a test can reach
 * all of the run's tasks.
 */
export async function expandRunWorkflow(page: Page) {
  const view = page.getByTestId("deadline-execution-view")
  await view.waitFor()
  // On a phone a side panel restored after a reload covers the view; close it once the page has rendered.
  if ((page.viewportSize()?.width ?? 1280) < 1200) await page.getByRole("button", { name: "Hide side panel", exact: true }).evaluateAll(buttons => buttons.forEach(button => (button as HTMLButtonElement).click()))
  const expand = view.getByRole("button", { name: "Expand all", exact: true })
  if (await expand.count()) await expand.click()
  await view.getByRole("button", { name: "Collapse all", exact: true }).waitFor()
}
