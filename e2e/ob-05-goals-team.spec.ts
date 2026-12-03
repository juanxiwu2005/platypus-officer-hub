import { expect, test, type Page } from "@playwright/test"
import AxeBuilder from "@axe-core/playwright"
import { onboardingCopy as c } from "../src/onboarding/copy"
import { chartTitles, pickRole } from "./setupHelpers"

// OB-05, ob-7 (Juanxi, 2026-12-02, design A option 1): "Who does what?" (/#/welcome/founder/team) is edited on the organization chart. Pressing a
// card opens only that role's fields beside the chart; "+ Role under …" adds a card below it; Continue creates the club. The screen asks no AI
// unless the constitution is read, and never asks for an email, phone or ASU ID. A seat without a name says "No name yet", never "Open position".
const TEAM = "/#/welcome/founder/team"
const t = c.founder.team
const scan = async (page: Page) => (await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"]).analyze()).violations.map(v => `${v.id}: ${v.nodes.map(n => n.target.join(" ")).join(" | ")}`)

const requests: string[] = []
test.beforeEach(async ({ page }) => {
  requests.length = 0
  page.on("request", r => { if (/\/api\/(org|workspace|setup|command)/.test(new URL(r.url()).pathname)) requests.push(r.url()) })
})
test.afterEach(() => { expect(requests).toEqual([]) })

/** Words a person sees at a glance in the main area, without what the president typed (the chart's cards and the fields). */
const glanceWords = (page: Page) => page.evaluate(() => {
  const m = document.querySelector("main")!
  const skip = ".sr-only, .ob7-card, option, textarea, script, style"
  const parts: string[] = []
  const walk = document.createTreeWalker(m, NodeFilter.SHOW_TEXT)
  for (let n = walk.nextNode(); n; n = walk.nextNode()) { const el = n.parentElement; if (el && !el.closest(skip) && el.getClientRects().length) parts.push(n.textContent ?? "") }
  return parts.join(" ").split(/\s+/).filter(w => /[A-Za-z0-9]/.test(w)).length
})
const contactFields = (page: Page) => page.evaluate(() => [...document.querySelectorAll("main input, main select, main textarea")].filter(el => {
  const i = el as HTMLInputElement, label = `${i.getAttribute("aria-label") ?? ""} ${i.labels?.[0]?.textContent ?? ""} ${i.name} ${i.placeholder}`
  return /e-?mail|phone|\btel\b|asu\s*id/i.test(label) || ["email", "tel"].includes(i.type)
}).length)
const noSidewaysScroll = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth)
const card = (page: Page, title: string) => page.locator(".ob7-card", { has: page.locator("b", { hasText: new RegExp(`^${title}$`) }) })
const editor = (page: Page) => page.getByRole("complementary", { name: t.editing })

test.describe("Who does what", () => {
  test("pressing a card opens only that role; its title and name change on the chart; an empty name says No name yet", async ({ page }) => {
    await page.goto(TEAM)
    await expect(page.getByRole("heading", { level: 1 })).toHaveText(t.title)
    expect(await chartTitles(page)).toEqual(["President", "Treasurer", "Events lead", "Marketing lead", "Secretary"])
    const ed = await pickRole(page, "Treasurer")
    await expect(card(page, "Treasurer")).toHaveAttribute("aria-pressed", "true")
    await expect(ed.getByLabel(t.officer, { exact: true })).toBeFocused()
    await expect(ed.getByLabel(t.officer, { exact: true })).toHaveValue("Maya Chen")
    await expect(page.locator("main input")).toHaveCount(2)                      // one role at a time: its title and its officer's name
    await ed.getByLabel(t.role, { exact: true }).fill("Finance chair")
    await ed.getByLabel(t.officer, { exact: true }).fill("Dana Cole")
    await expect(card(page, "Finance chair")).toContainText("Dana Cole")
    await ed.getByLabel(t.officer, { exact: true }).fill("")
    await expect(ed.getByLabel(t.officer, { exact: true })).toHaveAttribute("placeholder", t.example)
    await expect(card(page, "Finance chair")).toContainText(t.noName)
    await expect(card(page, "Finance chair")).toHaveClass(/is-open/)
    await expect(page.locator("main")).not.toContainText("Open position")
    // The president's own seat is "Your name", and it cannot be removed.
    const pres = await pickRole(page, "President")
    await expect(pres.getByLabel(t.you, { exact: true })).toHaveValue("Alex Rivera")
    await expect(card(page, "President")).toContainText(`Alex Rivera · ${t.youTag}`)
    await expect(pres.getByRole("button", { name: t.remove, exact: true })).toHaveCount(0)
    await expect(pres.getByRole("combobox", { name: t.reportsTo })).toHaveCount(0)
  })

  test("+ Role under a card adds a card below it in the same group; Remove takes it away", async ({ page }) => {
    await page.goto(TEAM)
    const ed = await pickRole(page, "Treasurer")
    await ed.getByRole("button", { name: t.addUnder.replace("{role}", "Treasurer") }).click()
    await expect(editor(page).getByRole("heading", { level: 2 })).toHaveText("New role")
    await expect(editor(page).getByLabel(t.role, { exact: true })).toBeFocused()
    await expect(editor(page).getByRole("combobox", { name: t.reportsTo })).toHaveValue("r-fin")
    await expect(editor(page).getByRole("button", { name: "Finance" })).toHaveAttribute("aria-pressed", "true")
    await expect(card(page, "New role")).toHaveClass(/wfx-tone-3/)              // Finance's colour, as in Settings
    await page.getByRole("button", { name: t.add, exact: true }).click()
    expect(await chartTitles(page)).toContain("New role 2")
    await expect(editor(page).getByRole("combobox", { name: t.reportsTo })).toHaveValue("r-pres")
    await editor(page).getByRole("button", { name: t.remove, exact: true }).click()
    expect(await chartTitles(page)).not.toContain("New role 2")
    await expect(editor(page).getByRole("heading", { level: 2 })).toHaveText("President")
  })

  test("Reports to moves the card and never offers a role below it", async ({ page }) => {
    await page.goto(TEAM)
    const before = await card(page, "Secretary").evaluate(el => getComputedStyle(el).getPropertyValue("--ob7-y"))
    const ed = await pickRole(page, "Secretary")
    await ed.getByRole("combobox", { name: t.reportsTo }).selectOption({ label: "Treasurer" })
    await expect.poll(() => card(page, "Secretary").evaluate(el => getComputedStyle(el).getPropertyValue("--ob7-y"))).not.toBe(before)   // one row lower
    const tr = await pickRole(page, "Treasurer")
    await expect(tr.getByRole("combobox", { name: t.reportsTo }).locator("option", { hasText: "Secretary" })).toHaveCount(0)
  })

  test("a role's work group is a chip; the legend counts the groups", async ({ page }) => {
    await page.goto(TEAM)
    const legend = page.locator(".ob7-legend")
    await expect(legend).toContainText("Marketing · 1")
    const ed = await pickRole(page, "Secretary")
    await ed.getByRole("button", { name: "Marketing", exact: true }).click()
    await expect(ed.getByRole("button", { name: "Marketing", exact: true })).toHaveAttribute("aria-pressed", "true")
    await expect(legend).toContainText("Marketing · 2")
    await expect(card(page, "Secretary")).toHaveClass(/wfx-tone-2/)
  })

  test("Enter in a field and Next role walk the chart row by row, so every name can be typed in a row", async ({ page }) => {
    await page.goto(TEAM)
    const ed = await pickRole(page, "President")
    await ed.getByLabel(t.you, { exact: true }).press("Enter")
    await expect(editor(page).getByRole("heading", { level: 2 })).toHaveText("Treasurer")
    await expect(editor(page).getByLabel(t.officer, { exact: true })).toBeFocused()
    await expect(page).toHaveURL(/#\/welcome\/founder\/team$/)                  // Enter here never leaves the screen
    await editor(page).getByRole("button", { name: new RegExp(t.nextRole) }).click()
    await expect(editor(page).getByRole("heading", { level: 2 })).toHaveText("Events lead")
  })

  test("no Email, Phone or ASU ID is asked for any role (and the check goes red if one is added)", async ({ page }) => {
    await page.goto(TEAM)
    await expect(page.getByRole("heading", { level: 1 })).toHaveText(t.title)   // the walkthrough loads as its own chunk
    for (const title of await chartTitles(page)) { await pickRole(page, title); expect(await contactFields(page), title).toBe(0) }
    await page.evaluate(() => { const i = document.createElement("input"); i.type = "email"; i.setAttribute("aria-label", "Email"); document.querySelector("main")!.append(i) })
    expect(await contactFields(page)).toBe(1)
  })

  test("Continue stays off and says what is wrong: no president name, the same name twice, the same title twice", async ({ page }) => {
    await page.goto(TEAM)
    const next = page.getByRole("button", { name: c.next, exact: true })
    const pres = await pickRole(page, "President")
    await pres.getByLabel(t.you, { exact: true }).fill("")
    await expect(page.getByRole("alert")).toContainText("president")
    await expect(next).toBeDisabled()
    await pres.getByLabel(t.you, { exact: true }).fill("maya chen")
    await expect(page.getByRole("alert")).toHaveText("Each officer needs a different name.")
    await pres.getByLabel(t.you, { exact: true }).fill("Alex Rivera")
    const sec = await pickRole(page, "Secretary")
    await sec.getByLabel(t.role, { exact: true }).fill("treasurer")
    await expect(page.getByRole("alert")).toContainText("different title")
    await sec.getByLabel(t.role, { exact: true }).fill("Secretary")
    await expect(page.getByRole("alert")).toHaveCount(0)
    await expect(next).toBeEnabled()
  })

  test("only a browser that already set up a club sees the replace warning and Keep current demo", async ({ page }) => {
    await page.goto(TEAM)
    await expect(page.getByTestId("replace-warning")).toHaveCount(0)
    await expect(page.getByRole("button", { name: t.keep })).toHaveCount(0)
  })

  test("a big team scrolls inside the chart, never the page, and the screen stays short on words", async ({ page }) => {
    await page.goto(TEAM)
    for (let i = 0; i < 9; i++) await page.getByRole("button", { name: t.add, exact: true }).click()
    expect(await chartTitles(page)).toHaveLength(14)
    expect(await noSidewaysScroll(page)).toBe(true)
    expect(await glanceWords(page)).toBeLessThanOrEqual(60)
    await page.evaluate(() => { const p = document.createElement("p"); p.textContent = Array.from({ length: 50 }, (_, i) => `word${i}`).join(" "); document.querySelector("main")!.append(p) })
    expect(await glanceWords(page)).toBeGreaterThan(60)                          // the check goes red for a long screen
  })

  test("no sideways scroll and no accessibility problems, light and dark", async ({ page }) => {
    await page.goto(TEAM)
    await pickRole(page, "Treasurer")
    expect(await noSidewaysScroll(page)).toBe(true)
    expect(await scan(page)).toEqual([])
    await page.emulateMedia({ colorScheme: "dark" })
    expect(await scan(page)).toEqual([])
  })

  test("cards glide to a new place (transform) and pop in; with reduced motion nothing moves; buttons are touch-sized on a phone", async ({ page, isMobile }) => {
    await page.goto(TEAM)
    const glide = await card(page, "Secretary").evaluate(el => getComputedStyle(el).transitionProperty)
    expect(glide).toBe("transform")
    expect(await card(page, "Secretary").locator(".ob7-card-face").evaluate(el => getComputedStyle(el).animationName)).toBe("none")   // reduced motion (the suite's default)
    await page.emulateMedia({ reducedMotion: "no-preference" })
    await page.getByRole("button", { name: t.add, exact: true }).click()
    expect(await card(page, "New role").locator(".ob7-card-face").evaluate(el => getComputedStyle(el).animationName)).toBe("ob7-pop")
    if (isMobile) for (const name of [c.next, c.back]) expect((await page.getByRole("button", { name, exact: true }).boundingBox())!.height).toBeGreaterThanOrEqual(43.5)
  })
})
