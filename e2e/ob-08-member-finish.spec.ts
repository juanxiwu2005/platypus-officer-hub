import { expect, test, type Page } from "@playwright/test"
import AxeBuilder from "@axe-core/playwright"
import { WELCOME_ON, onboardingRecord } from "./ob-helpers"

// OB-08: the last member screen, Done (About you was removed in ob-6; Busy weeks on 2026-12-05, DECISIONS.md §9b and §11.4), and the required
// Availability screen before it (2026-12-12; the sample officers already have usual times, so Continue goes on). Run on desktop and phone.
const MEMBER_KEY = "platypus.v1.onboarding.member"
const EXTRA_KEY = "platypus.v1.onboarding.member.extra"
const scan = async (page: Page) => (await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"]).analyze()).violations.map(v => v.id)
const session = (page: Page, key: string) => page.evaluate(k => JSON.parse(sessionStorage.getItem(k) ?? "null") as Record<string, unknown> | null, key)
/** Words a person can read inside <main>, not counting screen-reader-only text. */
const words = (page: Page) => page.evaluate(() => {
  const count = (s: string) => s.split(/\s+/).filter(w => /[\p{L}\p{N}]/u.test(w)).length
  const hidden = [...document.querySelectorAll<HTMLElement>("main .sr-only")].reduce((n, el) => n + count(el.innerText), 0)
  return count(document.querySelector("main")!.innerText) - hidden
})
const club = (page: Page) => page.evaluate(() => JSON.parse(localStorage.getItem("platypus.v1.demo") ?? "null") as { viewerId: string; today: string; org: { inviteCode: string }; people: Record<string, unknown>[]; nodes: { id: string; title: string; ownerId: string | null; status: string; clubDeadline: string | null }[] })
const cont = (page: Page) => page.getByRole("button", { name: "Continue" }).click()
/** The Invitation's two consent boxes (local preview, 2026-12-12): ticked before its Continue. */
const agree = async (page: Page) => { await page.getByTestId("agree-policy").check(); await page.getByTestId("agree-emails").check() }
/** Start a recorded walkthrough, then jump to the member preview (the founder screens are other packages). */
const begin = async (page: Page) => {
  await page.goto(WELCOME_ON)
  await page.getByRole("button", { name: "Start walkthrough" }).click()
  // The start route creates the attempt before navigating here; do not unmount it by jumping ahead.
  await expect(page).toHaveURL(/#\/welcome\/founder\/name$/)
  await page.evaluate(() => { location.hash = "#/welcome/member/invitation" })
  await expect(page.getByTestId("consent")).toBeVisible()
}

test("Busy weeks is gone: its address goes on to Done, no week strip is shown, and the officer's stored weeks are kept", async ({ page }) => {
  await begin(page)
  const was = (await club(page)).people.find(p => p.id === "maya")!
  await agree(page)
  await cont(page)   // invitation -> reminders
  await cont(page)   // reminders -> availability
  await expect(page).toHaveURL(/member\/availability$/)
  await cont(page)   // availability -> done
  await expect(page).toHaveURL(/member\/done$/)
  await expect(page.getByTestId("week-strip")).toHaveCount(0)
  expect((await club(page)).people.find(p => p.id === "maya")!.busyWeeks).toEqual(was.busyWeeks)
  expect((await onboardingRecord(page)).attempts[0].steps.some(s => s.step === "member.busy-weeks")).toBe(false)
  await page.goto("/#/welcome/member/busy-weeks")
  await expect(page).toHaveURL(/member\/done$/)
})
test("About you is gone (ob-6): its address goes on to Done, and nothing asks for a career goal or interests", async ({ page }) => {
  await page.goto("/#/welcome/member/about")
  await expect(page).toHaveURL(/member\/done$/)
  await expect(page.getByRole("textbox", { name: "Career goal" })).toHaveCount(0)
  await expect(page.getByRole("heading", { name: "What would make this role worthwhile?" })).toHaveCount(0)
})
test("the whole preview: Done saves the officer once, with no ASU ID, keeps the viewer, and clears what was staged", async ({ page }) => {
  const calls: string[] = []
  page.on("request", r => { if (/\/api\/(org|workspace)/.test(r.url())) calls.push(r.url()) })
  await begin(page)
  const before = await club(page)
  await page.getByLabel("Name").fill("Maya C.")   // on the Invitation since ob-6
  await agree(page)
  await cont(page)   // invitation -> reminders
  await page.getByRole("radio", { name: "Morning" }).check()
  await cont(page)   // reminders -> availability
  await expect(page.getByTestId("onboarding-availability")).toBeVisible()
  await cont(page)   // availability -> done
  await expect(page).toHaveURL(/member\/done$/)
  await expect(page.getByRole("heading", { name: "Preview complete." })).toBeVisible()

  const after = await club(page)
  const maya = after.people.find(p => p.id === "maya")!
  const was = before.people.find(p => p.id === "maya")!
  // Email only since 2026-12-12; the phone is set in Settings and stays as it was. The reminder-email consent is saved with its time.
  expect(maya).toMatchObject({ name: "Maya C.", phone: was.phone, channels: ["email"], remindAt: "morning", busyWeeks: was.busyWeeks })
  expect(maya.reminderEmailConsent).toMatchObject({ policyVersion: expect.any(String) })
  expect(Date.parse((maya.reminderEmailConsent as { at: string }).at)).not.toBeNaN()
  // Not asked since ob-6: the officer's career goal, interests and expectations stay as they were.
  expect({ careerGoal: maya.careerGoal, interests: maya.interests, expectations: maya.expectations }).toEqual({ careerGoal: was.careerGoal, interests: was.interests, expectations: was.expectations })
  expect(maya.asuId ?? "").toBe("")
  expect(maya.personalBufferDays).toBe(was.personalBufferDays)
  expect(maya.personalBufferEnabled).toBe(was.personalBufferEnabled)
  expect(maya.freeSlots).toEqual(was.freeSlots)
  expect(maya.roleId).toBe(was.roleId)
  expect(after.people.filter(p => p.id !== "maya")).toEqual(before.people.filter(p => p.id !== "maya"))   // nobody else changed
  expect(after.viewerId).toBe(before.viewerId)
  expect(await session(page, MEMBER_KEY)).toBeNull()
  expect(await session(page, EXTRA_KEY)).toBeNull()

  // The first task is the officer's earliest open one, with the club date from the node.
  const mine = after.nodes.filter(n => n.ownerId === "maya" && n.status !== "done" && n.clubDeadline).sort((a, b) => a.clubDeadline!.localeCompare(b.clubDeadline!))
  expect(mine.length).toBeGreaterThan(0)
  const card = page.getByTestId("first-task")
  await expect(card).toContainText(mine[0].title)
  await expect(card.locator("time")).toHaveAttribute("data-date", mine[0].clubDeadline!)
  // The chart shows the officer's box.
  await expect(page.getByTestId("join-chart").locator(".org-card.is-joined")).toHaveText("Treasurer")
  await expect(page.getByTestId("join-chart").locator(".org-card.is-joined")).toHaveCount(1)

  await page.getByRole("button", { name: "Open my tasks" }).click()
  await expect(page).toHaveURL(/#\/tasks$/)
  expect((await club(page)).viewerId).toBe(before.viewerId)
  const attempt = (await onboardingRecord(page)).attempts[0]
  expect(attempt.outcome).toBe("completed")
  expect(attempt.steps.some(s => s.step === "member.done" && s.event === "complete")).toBe(true)
  expect(calls).toEqual([])
})
test("Done does not save without the reminder-email consent, and Back returns to the Invitation", async ({ page }) => {
  await page.goto("/#/welcome/member/invitation")
  await agree(page)
  await cont(page)   // the club exists now
  const before = await club(page)
  await page.evaluate(k => sessionStorage.setItem(k, JSON.stringify({ v: 1, personId: "maya", channel: "email", remindAt: "morning" })), MEMBER_KEY)
  await page.evaluate(() => { location.hash = "#/welcome/member/done" })
  await expect(page.getByRole("alert")).toContainText("allow reminder emails on the first screen")
  expect((await club(page)).people).toEqual(before.people)
  await page.getByRole("button", { name: "Back" }).click()
  await expect(page).toHaveURL(/member\/invitation$/)
})
test("Done does not save a profile that fails the Settings rules, and says so", async ({ page }) => {
  await page.goto("/#/welcome/member/invitation")
  await agree(page)
  await cont(page)   // the club exists now
  const before = await club(page)
  await page.evaluate(k => sessionStorage.setItem(k, JSON.stringify({ v: 1, personId: "maya", email: "maya@gmail", emailsAt: new Date().toISOString() })), MEMBER_KEY)
  await page.evaluate(() => { location.hash = "#/welcome/member/done" })
  await expect(page.getByRole("alert")).toContainText("valid email")
  await expect(page.getByRole("alert")).toContainText("We couldn't save your choices")
  expect((await club(page)).people).toEqual(before.people)
  expect(await session(page, MEMBER_KEY)).not.toBeNull()   // kept, so Back can fix it
  await page.getByRole("button", { name: "Back" }).click()
  await expect(page).toHaveURL(/member\/availability$/)   // the screen before Done since 2026-12-12
})
test("Done with no task for the officer shows the empty line and a Tasks preview line", async ({ page }) => {
  await page.goto("/#/welcome/member/invitation")
  await agree(page)
  await cont(page)
  await page.getByRole("button", { name: "Back" }).click()
  await page.getByRole("button", { name: "Change" }).click()
  await page.getByRole("combobox", { name: "Preview as" }).selectOption("priya")
  // Give the secretary a club with nothing open: mark her steps done in the saved demo, then open Done again.
  await page.evaluate(() => { const s = JSON.parse(localStorage.getItem("platypus.v1.demo")!); for (const n of s.nodes) if (n.ownerId === "priya") n.status = "done"; localStorage.setItem("platypus.v1.demo", JSON.stringify(s)) })
  await page.reload()   // still on the invitation: the chosen officer waits in sessionStorage
  await expect(page.getByTestId("member-strip")).toContainText("Previewing as Priya Nair")
  await page.evaluate(() => { location.hash = "#/welcome/member/done" })
  const card = page.getByTestId("first-task")
  await expect(card).toContainText("You'll see tasks here when your president assigns one.")
  await expect(card).toContainText("Tasks lists what's yours")
  await expect(card.locator("time")).toHaveCount(0)
})
test("Done: the chart box appears with a fade only; with reduced motion it is simply highlighted", async ({ page }) => {
  await page.goto("/#/welcome/member/invitation")
  await agree(page)
  await cont(page)
  await page.emulateMedia({ reducedMotion: "no-preference" })
  await page.evaluate(() => { location.hash = "#/welcome/member/done" })
  const box = page.getByTestId("join-chart").locator(".org-card.is-joined")
  await expect(box).toHaveCSS("animation-name", "ob-m-join")
  expect(parseFloat(await box.evaluate(el => getComputedStyle(el).animationDuration))).toBeGreaterThan(0.1)
  await expect(page.locator(".org-card:not(.is-joined)").first()).toHaveCSS("animation-name", "none")
  await page.emulateMedia({ reducedMotion: "reduce" })
  expect(parseFloat(await box.evaluate(el => getComputedStyle(el).animationDuration))).toBeLessThan(0.01)
  await expect(box).toHaveCSS("border-top-width", "2px")
})
test("Availability and Done have no accessibility problems, in light and dark", async ({ page }) => {
  for (const scheme of ["light", "dark"] as const) {
    await page.emulateMedia({ colorScheme: scheme })
    await page.goto("/#/welcome/member/availability")
    await expect(page.getByTestId("onboarding-availability")).toBeVisible()
    expect(await scan(page), `availability ${scheme}`).toEqual([])
    await page.goto("/#/welcome/member/done")
    await expect(page.getByTestId("first-task")).toBeVisible()
    expect(await scan(page), `done ${scheme}`).toEqual([])
  }
})
test("each screen stays within 40 words you see at once, and nothing overflows the phone", async ({ page }) => {
  await page.goto("/#/welcome/member/invitation"); await agree(page); await cont(page)
  await expect(page).toHaveURL(/member\/reminders$/)
  // Wait for the screen itself: the previous screen's heading is also a visible h1, so counting after `main h1` alone can read Reminders.
  // Availability holds Team's grid (seven day headings), so only its fit is checked here, not the 40 words.
  for (const [path, mark] of [["availability", "onboarding-availability"], ["done", "join-chart"]]) {
    await page.evaluate(p => { location.hash = `#/welcome/member/${p}` }, path)
    await expect(page.getByTestId(mark)).toBeVisible()
    if (path !== "availability") expect(await words(page), path).toBeLessThanOrEqual(40)
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth), path).toBe(true)
    const next = page.getByRole("button", { name: path === "done" ? "Open my tasks" : "Continue" })
    expect((await next.boundingBox())!.height).toBeGreaterThanOrEqual(44)
  }
})
