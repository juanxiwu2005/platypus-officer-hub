import { expect, test } from "@playwright/test"
import AxeBuilder from "@axe-core/playwright"
import { onboardingRecord } from "./ob-helpers"
import { onboardingCopy as c } from "../src/onboarding/copy"

// OB-01: the focus shell, the progress chain, the step flow and the draft; since ob-7 (2026-12-02) seven founder screens in three stages,
// four member screens and redirects for every older address.
const scan = async (page: import("@playwright/test").Page) => (await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"]).analyze()).violations.map(v => v.id)

test("the founder flow shows three stages, Club, Team and Invite, and the chain follows the route (ob-7)", async ({ page }) => {
  await page.goto("/#/welcome/founder/name")
  const chain = page.getByRole("list", { name: "Walkthrough progress" })
  await expect(chain.getByRole("listitem")).toHaveCount(3)
  await expect(chain.getByRole("listitem")).toHaveText([/Club/, /Team/, /Invite/])
  await expect(chain.locator("[aria-current=step]")).toHaveText(/Club/)
  await page.goto("/#/welcome/founder/groups")
  await expect(chain.locator("[aria-current=step]")).toHaveText(/Team/)
  await expect(chain.locator(".is-done")).toHaveCount(1)
  await page.goto("/#/welcome/founder/reminders")                       // Reminders (2026-12-12) is part of the Team stage
  await expect(chain.locator("[aria-current=step]")).toHaveText(/Team/)
  await page.goto("/#/welcome/founder/invite")
  await expect(chain.locator("[aria-current=step]")).toHaveText(/Invite/)
  await expect(chain.locator(".is-done")).toHaveCount(2)
})
test("the member flow has its own four steps (Busy weeks removed, DECISIONS §9b; Availability added 2026-12-12)", async ({ page }) => {
  await page.goto("/#/welcome/member/reminders")
  await expect(page.getByRole("list", { name: "Walkthrough progress" }).getByRole("listitem")).toHaveCount(4)
})
test("the welcome page has no progress chain or app frame", async ({ page }) => {
  for (const path of ["/#/welcome"]) {
    await page.goto(path)
    await expect(page.getByRole("list", { name: "Walkthrough progress" })).toHaveCount(0)
    await expect(page.getByTestId("test-tools")).toHaveCount(0)
  }
})

// ob-6 and ob-7 redirects: an old screen's address opens the screen that now does its job; an unknown one opens the welcome page.
const REDIRECTS: [string, RegExp][] = [
  ["/#/welcome/founder/constitution", /#\/welcome\/founder\/start$/],
  ["/#/welcome/founder/goals", /#\/welcome\/founder\/groups$/],
  ["/#/welcome/founder/first-event", /#\/welcome\/founder\/name$/],
  ["/#/welcome/founder/confirm", /#\/welcome\/founder\/team$/],
  ["/#/welcome/member/you", /#\/welcome\/member\/invitation$/],
  ["/#/welcome/classic", /#\/welcome\/founder\/name$/],
  ["/#/welcome/setup", /#\/welcome\/founder\/name$/],
  ["/#/setup", /#\/welcome\/founder\/name$/],
  ["/#/welcome/nothing-here", /#\/welcome$/],
  ["/#/welcome/founder/nothing", /#\/welcome$/],
]
for (const [from, to] of REDIRECTS) {
  test(`the old address ${from.slice(2)} opens the screen that does its job now`, async ({ page }) => {
    await page.goto(from)
    await expect(page).toHaveURL(to)
    await expect(page.locator("main h1")).toBeVisible()
    await expect(page.locator("main")).toHaveCount(1)
  })
}
test("old invitation addresses keep their query: /join, classic join and member/you open the member Invitation for that link", async ({ page }) => {
  await page.goto("/#/welcome/member/invitation")
  const code = await page.evaluate(() => JSON.parse(localStorage.getItem("platypus.v1.demo") ?? "null")?.org?.inviteCode ?? null)
  for (const path of ["/#/join?invite=nope", "/#/welcome/classic-join?invite=nope", "/#/welcome/member/you?invite=nope"]) {
    await page.goto(path)
    await expect(page).toHaveURL(/#\/welcome\/member\/invitation\?invite=nope$/)
    await expect(page.getByTestId("invalid-invite")).toBeVisible()
    await expect(page.locator("main")).toHaveCount(1)
  }
  if (code) {
    await page.goto(`/#/join?invite=${encodeURIComponent(code)}`)
    await expect(page.getByTestId("invite-line")).toBeVisible()
  }
  expect(await scan(page)).toEqual([])
})
test("member/about (removed in ob-6) goes on to Done", async ({ page }) => {
  await page.goto("/#/welcome/member/about")
  await expect(page).toHaveURL(/#\/welcome\/member\/done$/)
})
test("Exit on a flow screen records the step it left from", async ({ page }) => {
  await page.goto("/#/welcome/start")
  await expect(page).toHaveURL(/#\/welcome\/founder\/name$/)   // wait for the start to finish, or its redirect can land after the next address
  await page.goto("/#/welcome/founder/team")
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(c.founder.team.title)
  await page.getByRole("button", { name: "Exit" }).click()
  await expect(page.locator("main h1")).toHaveText("Reminders")
  const rec = await onboardingRecord(page)
  expect(rec.attempts[0].flowVersion).toBe("ob-7")
  expect(rec.attempts[0].steps).toContainEqual(expect.objectContaining({ step: "founder.team", event: "exit" }))
})

test("the progress chain looks like what it says: done stages are filled with a check, the current one is outlined, the bar fills as the stage goes on", async ({ page }) => {
  await page.goto("/#/welcome/founder/start")
  const dot = (state: string) => page.locator(`.ob7-stage.is-${state} .ob7-stage-dot`).first().evaluate(e => { const s = getComputedStyle(e); return { bg: s.backgroundColor, text: e.textContent } })
  await expect(page.locator(".ob7-stage.is-now")).toContainText("Team")
  const done = await dot("done"), now = await dot("now"), todo = await dot("todo")
  expect(done.text).toBe("✓"); expect(done.bg).not.toBe("rgba(0, 0, 0, 0)")
  expect(now.text).toBe("2"); expect(now.bg).toBe("rgba(0, 0, 0, 0)")
  expect(todo.text).toBe("3")
  const fill = () => page.locator(".ob7-stage.is-now .ob7-stage-bar i").evaluate(e => getComputedStyle(e).getPropertyValue("--ob7-fill").trim())
  expect(await fill()).toBe("0.25")
  await page.goto("/#/welcome/founder/team")
  expect(await fill()).toBe("0.75")
})
