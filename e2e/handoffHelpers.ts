import { expect, type Locator, type Page } from "@playwright/test"
import { closeRail, viewAs } from "./helpers"
import { savedDemo } from "./demo-contract"
import { CHAPTERS } from "../src/data/learning/content"
import { READING_IDS } from "../src/data/learning/progress"
import { HANDOVER_STEP_TITLES, type HandoverStepId } from "../src/lib/handoverSteps"
import type { DemoState } from "../src/data/types"

/**
 * Handoff in five steps (Juanxi 2026-11-29; docs/feedback-fix/HANDOFF_FIVE_STEP_CONTRACT.md). One role's handover is a page at
 * /#/handoff/<roleId> with five steps addressed by id, never by number: name (the president names the next officer), read (the next
 * officer reads the six documents), cards (the 75 required rule cards), meet (the one-on-one: "We talked", then the next officer's
 * "Confirm") and handover (the president's "Confirm the handover"). The sample club's roles are all in a handoff already (P3-A).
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
 * - step 2: one "I read this: <title>" toggle (aria-pressed) per document; step 3: chapter buttons, then the card deck
 *   (click the card to flip, then "Know it" / "Again");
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

/** Step 2, as the next officer: press "I read this" for each of the six documents. */
export async function readAll(page: Page) {
  const step = await openStep(page, "read")
  const unread = step.getByRole("button", { name: /^I read this: /, pressed: false })
  for (let left = READING_IDS.length; left > 0; left--) {
    await expect(unread).toHaveCount(left)
    await unread.first().click()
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

/** Steps 2 and 3 at once: the person has read the six documents and knows every required card (or only `cards` of them). */
export async function setLearning(page: Page, personId: string, { read = READING_IDS.length, cards = REQUIRED_CARD_IDS.length } = {}) {
  await rewriteDemo(page, s => ({ ...s, learning: { ...(s.learning ?? {}), [personId]: { read: READING_IDS.slice(0, read), known: REQUIRED_CARD_IDS.slice(0, cards) } } }))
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
