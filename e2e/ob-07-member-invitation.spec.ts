import { expect, test, type Page } from "@playwright/test"
import AxeBuilder from "@axe-core/playwright"

// OB-07: the first two screens of the member preview (Invitation, with the name and email since ob-6, and Reminders). Run on desktop and phone.
// Officer onboarding launch polish (Juanxi, 2026-12-12): consent boxes, no duties card or promise lines, email-only reminders with a stable example.
const INVITATION = "/#/welcome/member/invitation"
const scan = async (page: Page) => (await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"]).analyze()).violations.map(v => v.id)
const MEMBER_KEY = "platypus.v1.onboarding.member"
const choice = (page: Page) => page.evaluate(key => JSON.parse(sessionStorage.getItem(key) ?? "null") as Record<string, unknown> | null, MEMBER_KEY)
/** Words a person can read inside <main> (the strip, the card and the bottom bar). */
const words = (page: Page) => page.evaluate(() => (document.querySelector("main")!.innerText.split(/\s+/).filter(w => /[\p{L}\p{N}]/u.test(w))).length)
const club = (page: Page) => page.evaluate(() => { const s = JSON.parse(localStorage.getItem("platypus.v1.demo") ?? "null"); return s && { viewerId: s.viewerId, people: s.people } })
/** Tick the two consent boxes the Invitation asks for in the local preview (the Privacy Policy and reminder emails, 2026-12-12). */
const agree = async (page: Page) => { await page.getByTestId("agree-policy").check(); await page.getByTestId("agree-emails").check() }
const toReminders = async (page: Page) => { await page.goto(INVITATION); await agree(page); await page.getByRole("button", { name: "Continue" }).click(); await expect(page).toHaveURL(/member\/reminders$/) }

test("Invitation shows the club and the role, without a duties card or the three promise lines (Juanxi, 2026-12-12)", async ({ page }) => {
  await page.goto(INVITATION)
  const orgName = (await page.locator("main h1").innerText()).trim()
  expect(orgName.length).toBeGreaterThan(2)
  await expect(page.getByTestId("invite-line")).toHaveText("Preview setup for Treasurer")
  await expect(page.getByTestId("role-card")).toHaveCount(0)
  await expect(page.locator("main")).not.toContainText("Reports to President")
  for (const line of ["One thing at a time", "Reminders where you choose", "Never called out in public"]) await expect(page.locator("main")).not.toContainText(line)
  await expect(page.getByTestId("member-strip")).toContainText("Previewing as Maya Chen")
  await expect(page.locator("main")).toContainText("Changes stay in this browser")
  await expect(page.getByTestId("privacy-link")).toHaveAttribute("href", "/privacy/")
  expect(await words(page)).toBeLessThanOrEqual(60)
})
test("Invitation needs both consent boxes before it continues", async ({ page }) => {
  await page.goto(INVITATION)
  await expect(page.getByTestId("agree-policy")).not.toBeChecked()
  await expect(page.getByTestId("agree-emails")).not.toBeChecked()
  await expect(page.getByLabel("Platypus may email me task reminders at maya.chen@example.org.")).toBeVisible()
  await page.getByRole("button", { name: "Continue" }).click()
  await expect(page.getByRole("alert")).toHaveText("Tick the boxes above to continue.")
  await page.getByTestId("agree-emails").check()
  await page.getByRole("button", { name: "Continue" }).click()
  await expect(page).toHaveURL(/member\/invitation$/)
  await page.getByTestId("agree-policy").check()
  await page.getByRole("button", { name: "Continue" }).click()
  await expect(page).toHaveURL(/member\/reminders$/)
  const saved = await choice(page)
  expect(Date.parse(String(saved?.emailsAt))).not.toBeNaN()
  expect(Date.parse(String(saved?.policyAt))).not.toBeNaN()
})
test("Change switches the previewed officer and the role line follows", async ({ page }) => {
  await page.goto(INVITATION)
  await page.getByRole("button", { name: "Change" }).click()
  await page.getByRole("combobox", { name: "Preview as" }).selectOption({ label: "Jordan Patel · Events lead" })
  await expect(page.getByTestId("member-strip")).toContainText("Previewing as Jordan Patel")
  await expect(page.getByTestId("invite-line")).toContainText("Preview setup for Events lead")
  expect((await choice(page))?.personId).toBe("jordan")
})
test("an invitation that does not match shows the new wording and a next step", async ({ page }) => {
  await page.goto(`${INVITATION}?invite=nope`)
  await expect(page.getByRole("heading", { name: "This officer preview is unavailable here." })).toBeVisible()
  await expect(page.getByText("Open the link in the browser profile where the club was set up.")).toBeVisible()
  await expect(page.getByRole("button", { name: "Continue" })).toHaveCount(0)
  await page.goto(`${INVITATION}?person=nobody`)
  await expect(page.getByTestId("invalid-invite")).toBeVisible()
  await page.getByRole("link", { name: "Return to Platypus" }).click()
  await expect(page).toHaveURL(/#\/$/)
  await page.goto(INVITATION + "?person=sam")
  await expect(page.getByTestId("invite-line")).toContainText("Marketing lead")
})
test("Invitation asks for the name and email (the You screen up to ob-5): prefilled, editable, and checked like Settings", async ({ page }) => {
  await page.goto(INVITATION)
  await expect(page.getByLabel("Name")).toHaveValue("Maya Chen")
  await expect(page.getByLabel("Email")).toHaveValue("maya.chen@example.org")
  await expect(page.getByRole("button", { name: "Not you?" })).toHaveCount(0)                    // one name per thing: Change, in the strip
  await agree(page)
  await page.getByLabel("Email").fill("maya@gmail")
  await page.getByRole("button", { name: "Continue" }).click()
  await expect(page.getByRole("alert")).toContainText("valid email")
  await expect(page).toHaveURL(/member\/invitation$/)
  await page.getByLabel("Name").fill("")
  await page.getByLabel("Email").fill("maya.c@example.org")
  await page.getByRole("button", { name: "Continue" }).click()
  await expect(page.getByRole("alert")).toBeVisible()
  await page.getByLabel("Name").fill("Alex Rivera")
  await page.getByRole("button", { name: "Continue" }).click()
  await expect(page.getByRole("alert")).toContainText("Another officer already uses this name")
  await page.getByLabel("Name").fill("Maya C.")
  await page.getByRole("button", { name: "Continue" }).click()
  await expect(page).toHaveURL(/member\/reminders$/)
  expect(await choice(page)).toMatchObject({ v: 1, personId: "maya", name: "Maya C.", email: "maya.c@example.org" })
})
test("Change opens the picker and the form shows the other officer", async ({ page }) => {
  await page.goto(INVITATION)
  await page.getByRole("button", { name: "Change" }).click()
  const picker = page.getByRole("combobox", { name: "Preview as" })
  await expect(picker).toBeFocused()
  await picker.selectOption({ label: "Sam Okafor · Marketing lead" })
  await expect(page.getByLabel("Name")).toHaveValue("Sam Okafor")
  await expect(page.getByLabel("Email")).toHaveValue("sam.okafor@example.org")
})
test("Reminders go by email only: no WhatsApp, SMS, phone or ASU ID (Juanxi, 2026-12-12)", async ({ page }) => {
  await toReminders(page)
  await expect(page.getByRole("heading", { name: "When should reminder emails arrive?" })).toBeVisible()
  await expect(page.getByTestId("reminder-address")).toHaveText("Reminders go to maya.chen@example.org.")
  await expect(page.getByRole("radio", { name: "WhatsApp" })).toHaveCount(0)
  await expect(page.getByRole("radio", { name: "SMS" })).toHaveCount(0)
  await expect(page.getByLabel(/Phone/)).toHaveCount(0)
  await expect(page.getByLabel(/ASU/i)).toHaveCount(0)
  await expect(page.locator("main")).not.toContainText(/ASU ID/i)
  await expect(page.getByRole("radiogroup", { name: "When should reminder emails arrive?" }).getByRole("radio")).toHaveCount(2)
  await page.getByRole("button", { name: "Continue" }).click()
  await expect(page).toHaveURL(/member\/availability$/)   // the required Availability screen (2026-12-12); no Busy weeks screen (DECISIONS §9b)
})
test("the example email is about one of the officer's real tasks, sends nothing, and does not move between Morning and Evening", async ({ page }) => {
  const requests: string[] = []
  page.on("request", r => { if (!/^(data|blob):/.test(r.url()) && r.method() !== "GET") requests.push(`${r.method()} ${r.url()}`) })
  await toReminders(page)
  const demo = await page.evaluate(() => JSON.parse(localStorage.getItem("platypus.v1.demo")!) as { nodes: { title: string; ownerId: string | null; status: string; clubDeadline: string | null }[] })
  const own = demo.nodes.filter(n => n.ownerId === "maya" && n.status !== "done").sort((a, b) => (a.clubDeadline ?? "9999").localeCompare(b.clubDeadline ?? "9999"))[0]
  const mail = page.getByTestId("sample-reminder").locator("article")
  await expect(page.getByTestId("sample-subject")).toContainText(own.title)
  await expect(mail).toContainText("Hi Maya,")
  await expect(mail).toContainText("Task due:")
  await expect(page.getByTestId("sample-arrives")).toHaveText("In the evening")   // Maya's own time
  const before = await mail.boundingBox()
  await mail.evaluate(el => { (el as HTMLElement & { marker?: boolean }).marker = true })
  await page.getByRole("radio", { name: "Morning" }).check()
  await expect(page.getByTestId("sample-arrives")).toHaveText("In the morning")
  expect(await mail.evaluate(el => (el as HTMLElement & { marker?: boolean }).marker)).toBe(true)   // the same element: not remounted
  expect((await mail.boundingBox())!.height).toBe(before!.height)
  await expect(page.getByTestId("sample-reminder")).toContainText("Example")
  expect(requests).toEqual([])
})
test("Continue and Back walk through the two screens", async ({ page }) => {
  await page.goto(INVITATION)
  await expect(page.getByRole("button", { name: "Back" })).toHaveCount(0)
  await agree(page)
  await page.getByRole("button", { name: "Continue" }).click()
  await expect(page).toHaveURL(/member\/reminders$/)
  await expect(page.getByRole("list", { name: "Walkthrough progress" }).locator("[aria-current=step]")).toContainText("Reminders")
  await page.getByRole("button", { name: "Back" }).click()
  await expect(page).toHaveURL(/member\/invitation$/)
  await expect(page.getByLabel("Name")).toHaveValue("Maya Chen")
})
test("the preview keeps its choices in sessionStorage only, changes nothing in the club, and calls no server", async ({ page }) => {
  const calls: string[] = []
  page.on("request", r => { if (/\/api\/(org|workspace)/.test(r.url())) calls.push(r.url()) })
  await page.goto(INVITATION)
  await agree(page)
  await page.getByRole("button", { name: "Continue" }).click()   // the club is created by now
  await expect(page).toHaveURL(/member\/reminders$/)
  const before = await club(page)
  await page.getByRole("radio", { name: "Morning" }).check()
  // Busy weeks no longer sits between Reminders and Done (DECISIONS §9b), and Done saves on arrival, so check before Continue.
  const saved = await choice(page)
  expect(saved).toMatchObject({ v: 1, personId: "maya", name: "Maya Chen", channel: "email", remindAt: "morning" })
  expect(Object.keys(saved!).every(k => ["v", "personId", "name", "email", "channel", "remindAt", "emailsAt", "policyAt"].includes(k))).toBe(true)
  expect(await page.evaluate(key => localStorage.getItem(key), MEMBER_KEY)).toBeNull()
  expect(await club(page)).toEqual(before)   // viewer and every person exactly as before: nothing was saved
  expect(calls).toEqual([])
})
test("the screens fit the phone: no sideways scroll, big tap targets, the main button in reach", async ({ page }) => {
  // Availability (2026-12-12) holds Team's grid: it must fit the phone too, scrolling inside its card rather than the page.
  for (const path of ["invitation", "reminders", "availability"]) {
    await page.goto(`/#/welcome/member/${path}`)
    await expect(page.locator("main h1")).toBeVisible()
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth), path).toBe(true)
    const next = page.getByRole("button", { name: "Continue" })
    const box = (await next.boundingBox())!
    expect(box.height).toBeGreaterThanOrEqual(44)
    const view = page.viewportSize()!
    expect(box.y + box.height).toBeLessThanOrEqual(view.height + 1)   // sticky: visible without scrolling, even when the card is taller than the screen
  }
  await page.goto("/#/welcome/member/reminders")
  for (const label of await page.locator(".ob-m-seg label").all()) expect((await label.boundingBox())!.height).toBeGreaterThanOrEqual(44)
})
test("no accessibility problems on both screens, in light and dark", async ({ page }) => {
  for (const scheme of ["light", "dark"] as const) {
    await page.emulateMedia({ colorScheme: scheme })
    for (const path of ["invitation", "reminders"]) {
      await page.goto(`/#/welcome/member/${path}`)
      await expect(page.locator("main h1")).toBeVisible()
      expect(await scan(page), `${path} ${scheme}`).toEqual([])
    }
    await page.getByRole("radio", { name: "Morning" }).check()
    expect(await scan(page), `reminders morning ${scheme}`).toEqual([])
    await page.goto(`${INVITATION}?invite=nope`)
    expect(await scan(page), `invalid ${scheme}`).toEqual([])
    await page.goto(INVITATION)
    await page.getByRole("button", { name: "Change" }).click()
    expect(await scan(page), `picker ${scheme}`).toEqual([])
  }
})
test("a wrong or missing stored choice falls back to the first officer who is not the president", async ({ page }) => {
  await page.goto(INVITATION)
  await page.evaluate(key => sessionStorage.setItem(key, JSON.stringify({ v: 1, personId: "ghost", asuId: "9999000001", secret: "x" })), MEMBER_KEY)
  await page.reload()
  await expect(page.getByTestId("member-strip")).toContainText("Previewing as Maya Chen")
  await page.evaluate(key => sessionStorage.setItem(key, "{not json"), MEMBER_KEY)
  await page.reload()
  await expect(page.getByTestId("member-strip")).toContainText("Previewing as Maya Chen")
})
