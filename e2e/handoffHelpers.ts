import { expect, type BrowserContext, type Locator, type Page } from "@playwright/test"
import { closeRail, viewAs } from "./helpers"
import { savedDemo } from "./demo-contract"
import { CHAPTERS } from "../src/data/learning/content"
import { READING_IDS } from "../src/data/learning/progress"
import { HANDOVER_STEP_TITLES, type HandoverStepId } from "../src/lib/handoverSteps"
import type { DemoState } from "../src/data/types"

/**
 * Handoff in five steps (Juanxi 2026-11-29; docs/feedback-fix/HANDOFF_FIVE_STEP_CONTRACT.md). One role's handover is a page at
 * /#/handoff/<roleId> with five steps addressed by id, never by number: name (the president names the next officer), read (the next
 * officer reads the club's documents, by default the six school documents), cards (the 75 required rule cards), meet (the
 * one-on-one: "We talked", then the next officer's "Confirm") and handover (the president's "Confirm the handover"). The sample
 * club's roles are all in a handoff already (P3-A).
 *
 * The page's DOM (src/pages/handover/RolePage.tsx and LearnSteps.tsx, as integrated; adjust here, in one place, if it changes):
 * - the page head is an h1 "<Role> handover";
 * - each step is an li with data-testid="step-<id>" and data-tone="done" | "mine" | "waiting" | "locked";
 * - a step's header is a button named "Step <n>: <title> <state> <detail>" (HANDOVER_STEP_TITLES) with aria-expanded; only the
 *   current step is expanded and a done step can be reopened. A locked step has no button, except that the lead may open steps 4
 *   and 5 early once a next officer is named (plan the day; step 5 lists the handoverBlockers under its disabled button);
 * - a person sees an action button only when the action is theirs (no "Confirm the handover" for the outgoing officer);
 * - step 1: "Who takes over?" (a select: "A new person" and club members as "<Name> · <Role>"), "Their name", "Name",
 *   and "Leave the role open" → "Leave it open";
 * - step 2: one "I read this: <title>" toggle (aria-pressed) per document, disabled ("Open it first") until its link was opened;
 *   step 3: chapter buttons, then the card deck (click the card to flip, then "Know it" / "Again");
 * - step 4: "Plan a day (optional)" (a date input) and "Plan", or "Clear the day"; "We talked" (lead); "Confirm" (next officer);
 * - step 5: "Confirm the handover", disabled while the blockers are listed under it (data-testid="handover-blockers").
 */
export type StepState = "done" | "mine" | "waiting" | "locked"

/** The required rule-card ids (chapters c1–c6), from the card content itself. */
export const REQUIRED_CARD_IDS = CHAPTERS.filter(c => c.required).flatMap(c => c.cards.map(card => card.id))

/** Open one role's handover page directly. */
export async function openRolePage(page: Page, roleId: string, title?: string) {
  await page.goto(`/#/handoff/${roleId}`)
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(title ? `${title} handover` : / handover$/)
  await closeRail(page)
}

/** Open a role's page from the board (/#/handoff), by its row. */
export async function openRoleFromBoard(page: Page, title: string, go = true) {
  if (go) await page.goto("/#/handoff")
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Handoff")
  await closeRail(page)
  const name = new RegExp(`^${title}\\b`)
  await page.locator("main").getByRole("link", { name }).or(page.locator("main").getByRole("button", { name })).first().click()
  await expect(page).toHaveURL(/#\/handoff\/[^/]+$/)
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(`${title} handover`)
  await closeRail(page)
}

/** One step's element on the role page. */
export const stepOf = (page: Page, id: HandoverStepId): Locator => page.getByTestId(`step-${id}`)

export async function expectStep(page: Page, id: HandoverStepId, state: StepState) {
  await expect(stepOf(page, id)).toHaveAttribute("data-tone", state)
}

/** Expand a step (the current one is expanded already; a done step reopens read-only). Returns the step's element. */
export async function openStep(page: Page, id: HandoverStepId): Promise<Locator> {
  const step = stepOf(page, id)
  const head = step.getByRole("button", { name: new RegExp(`^Step \\d: ${HANDOVER_STEP_TITLES[id]}`) })
  if ((await head.getAttribute("aria-expanded")) !== "true") await head.click()
  await expect(head).toHaveAttribute("aria-expanded", "true")
  return step
}

/** Step 1, as the president: name a new person (`{ name }`) or a club member (`{ member: "<option label>" }`). */
export async function nameNext(page: Page, who: { name: string } | { member: string }) {
  const step = await openStep(page, "name")
  if ("member" in who) await step.getByLabel("Who takes over?").selectOption({ label: who.member })
  else await step.getByLabel("Their name").fill(who.name)
  await step.getByRole("button", { name: "Name", exact: true }).click()
  await expectStep(page, "name", "done")
}

/** The person id of a role's named next officer, from the saved demo. */
export async function incomingIdOf(page: Page, roleId: string): Promise<string> {
  await expect.poll(async () => (await savedDemo(page)).handoffRoles.find(r => r.roleId === roleId)?.incomingId ?? null).not.toBeNull()
  return (await savedDemo(page)).handoffRoles.find(r => r.roleId === roleId)!.incomingId!
}

const offline = new WeakSet<BrowserContext>()
/**
 * Keep reading links offline: every request to a host other than the local preview is aborted, in this page and in the new tabs
 * its links open. Registered once per browser context.
 */
export async function keepLinksOffline(page: Page) {
  const context = page.context()
  if (offline.has(context)) return
  offline.add(context)
  await context.route(url => url.hostname !== "localhost" && url.hostname !== "127.0.0.1", route => route.abort())
}

/**
 * Open a reading's link the way a person does (open first, 2026-11-30: "I read this" waits for it). The link opens a new tab; the
 * tab is closed again, and its outside address never loads (keepLinksOffline). `how` is a click, a middle click or Enter.
 */
export async function openReading(page: Page, link: Locator, how: "click" | "middle" | "enter" = "click") {
  await keepLinksOffline(page)
  const tab = page.context().waitForEvent("page")
  if (how === "enter") { await link.focus(); await link.press("Enter") }
  else await link.click(how === "middle" ? { button: "middle" } : undefined)
  await (await tab).close()
}

/**
 * Step 2, as the next officer: for each reading still unread, check that "I read this" waits for its link, open the link, then
 * press "I read this". Works for the default six documents and for a club's own list.
 */
export async function readAll(page: Page) {
  const step = await openStep(page, "read")
  const unread = step.getByRole("button", { name: /^I read this: /, pressed: false })
  // The step's list loads lazily: count only once its toggles are there.
  await expect(step.getByRole("button", { name: /^I read this: / }).first()).toBeVisible()
  for (let left = await unread.count(); left > 0; left--) {
    await expect(unread).toHaveCount(left)
    const row = step.getByTestId("reading-list").locator("li").filter({ has: page.getByRole("button", { name: /^I read this: /, pressed: false }) }).first()
    const button = row.getByRole("button", { name: /^I read this: / })
    if (await button.isDisabled()) await openReading(page, row.getByRole("link"))
    await expect(button).toBeEnabled()
    await button.click()
    // The press is saved before the next one (after the last, the step closes and its list goes).
    await expect(unread).toHaveCount(left - 1)
  }
  await expectStep(page, "read", "done")
}

/**
 * Change the saved demo and reload, the way a returning visitor's save would look. Used to set a person's learning progress
 * (75 cards by hand would make every test minutes long); the store sanitises it on load like any old save.
 */
export async function rewriteDemo(page: Page, fn: (s: DemoState) => DemoState) {
  const next = fn(await savedDemo(page))
  await page.evaluate(s => localStorage.setItem("platypus.v1.demo", JSON.stringify(s)), next)
  await page.reload()
}

/**
 * Steps 2 and 3 at once: the person has opened and read the six school documents (the default list) and knows every required card
 * (or only `read` and `cards` of them).
 */
export async function setLearning(page: Page, personId: string, { read = READING_IDS.length, cards = REQUIRED_CARD_IDS.length } = {}) {
  const ids = READING_IDS.slice(0, read)
  await rewriteDemo(page, s => ({ ...s, learning: { ...(s.learning ?? {}), [personId]: { read: ids, known: REQUIRED_CARD_IDS.slice(0, cards), ...(ids.length ? { opened: ids } : {}) } } }))
}

/** Step 4: the president marks "We talked", then the next officer confirms. Leaves the viewer on `leadId`. */
export async function meet(page: Page, leadId: string, incomingId: string) {
  await viewAs(page, leadId)
  await (await openStep(page, "meet")).getByRole("button", { name: "We talked", exact: true }).click()
  await viewAs(page, incomingId)
  await (await openStep(page, "meet")).getByRole("button", { name: "Confirm", exact: true }).click()
  await expectStep(page, "meet", "done")
  await viewAs(page, leadId)
}

/** Step 5, as the president: confirm the handover. */
export async function confirmHandover(page: Page) {
  const step = await openStep(page, "handover")
  await step.getByRole("button", { name: "Confirm the handover", exact: true }).click()
  await expectStep(page, "handover", "done")
}

/**
 * The whole handover of one role on its page, as the president `leadId` (alex in the sample club): name, read (in the page),
 * cards (saved progress), meet, confirm. Returns the next officer's id. The page stays open on that role.
 */
export async function handOver(page: Page, roleId: string, who: { name: string } | { member: string }, leadId = "alex") {
  await openRolePage(page, roleId)
  await nameNext(page, who)
  const incomingId = await incomingIdOf(page, roleId)
  await viewAs(page, incomingId)
  await readAll(page)
  await setLearning(page, incomingId)
  await expectStep(page, "cards", "done")
  await meet(page, leadId, incomingId)
  await confirmHandover(page)
  return incomingId
}
