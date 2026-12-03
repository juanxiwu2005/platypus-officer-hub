import { expect, test, type Page } from "@playwright/test"

// DX-19: a new page fades in (no slide, no exit); a different item in the right-hand Details fades in; Reduce Motion: neither.
test.skip(({ isMobile }) => isMobile, "uses the docked panel and the side navigation")
async function fresh(page: Page) {
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.goto("/#/")
  await page.evaluate(() => window.localStorage.clear())
  await page.reload()
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible()
}

const ROWS = "main table button.row-btn.task-title"
async function openTaskTable(page: Page) {
  await page.goto("/#/tasks")
  await expect(page.locator(ROWS).nth(1)).toBeVisible()
}

test.describe("with motion", () => {
  test.use({ reducedMotion: "no-preference" })
  test("moving to another page fades its content in, with no slide", async ({ page }) => {
    await fresh(page)
    const main = page.locator("main")
    await expect(main).toHaveClass("") // not on first load
    // Visit Team first so its lazy chunk is ready when we sample the page itself, rather than the loading screen.
    const nav = page.getByRole("navigation", { name: "Sections" })
    await nav.getByRole("link", { name: "Team", exact: true }).click()
    await expect(main.getByRole("heading", { name: "Team", level: 1 })).toBeVisible()
    await nav.getByRole("link", { name: "Reminders", exact: true }).click()
    await expect(main.getByRole("heading", { name: "Reminders", level: 1 })).toBeVisible()
    await expect(main).toHaveClass("")
    const frames = await page.evaluate(() => new Promise<{ opacity: number; transform: string }[]>(resolve => {
      const main = document.querySelector("main")!
      const observer = new MutationObserver(() => {
        const header = main.firstElementChild
        if (!header || header.querySelector("h1")?.textContent !== "Team") return
        observer.disconnect()
        // Sample the actual CSS animation at known times. A slow renderer can skip every intermediate painted frame.
        const fade = header.getAnimations().find(a => a instanceof CSSAnimation && a.animationName === "dx-fade-in")
        const duration = fade?.effect?.getTiming().duration
        if (!fade || typeof duration !== "number" || duration <= 0) { resolve([]); return }
        fade.pause()
        const frames = [0, duration / 2, duration].map(time => {
          fade.currentTime = time
          const { opacity, transform } = getComputedStyle(header)
          return { opacity: Number(opacity), transform }
        })
        fade.play()
        resolve(frames)
      })
      observer.observe(main, { attributes: true, childList: true })
      document.querySelector<HTMLElement>(".sidenav a[href$='/team']")!.click()
    }))
    expect(frames).toHaveLength(3)
    expect(frames[0].opacity).toBe(0)
    expect(frames[1].opacity).toBeGreaterThan(0.05)
    expect(frames[1].opacity).toBeLessThan(0.95)
    expect(frames[2].opacity).toBe(1)
    expect(frames.map(f => f.transform)).toEqual(["none", "none", "none"])
    await expect(page.getByRole("heading", { name: "Team", level: 1 })).toBeVisible()
    await expect(main).toHaveClass("")
  })
  test("things that appear inside a page later do not fade", async ({ page }) => {
    await fresh(page)
    await page.goto("/#/tasks")
    await page.waitForTimeout(500)
    await page.getByLabel("Task scope").selectOption("team")
    expect(await page.locator("main").evaluate(el => el.className)).toBe("")
  })
  test("a different task in Details fades in; the same one does not replay", async ({ page }) => {
    await fresh(page)
    // FB-8 / concept F: the home page lists people's emails, not task rows; the Tasks table opens tasks in the same Details.
    await openTaskTable(page)
    const rows = page.locator(ROWS)
    await rows.nth(0).click()
    await expect(page.locator(".detail-scroll")).toBeVisible()
    await page.waitForTimeout(400)
    const swap = await page.evaluate(async rows => {
      const out: number[] = []
      ;(document.querySelectorAll(rows)[1] as HTMLElement).click()
      const t0 = performance.now()
      while (performance.now() - t0 < 400) {
        const el = document.querySelector(".detail-scroll > :not(.detail-bar)") as HTMLElement | null
        if (el) out.push(Math.round(parseFloat(getComputedStyle(el).opacity) * 100) / 100)
        await new Promise(requestAnimationFrame)
      }
      return out
    }, ROWS)
    expect(swap.some(o => o > 0.05 && o < 0.95)).toBe(true)
    expect(swap[swap.length - 1]).toBe(1)
    // Pressing the same row again must not fade it again (the content is not rebuilt).
    const again = await page.evaluate(async rows => {
      const out: number[] = []
      ;(document.querySelectorAll(rows)[1] as HTMLElement).click()
      for (let i = 0; i < 12; i++) { const el = document.querySelector(".detail-scroll > :not(.detail-bar)") as HTMLElement | null; if (el) out.push(parseFloat(getComputedStyle(el).opacity)); await new Promise(requestAnimationFrame) }
      return out
    }, ROWS)
    expect(again.every(o => o === 1)).toBe(true)
  })
})

test.describe("Reduce Motion", () => {
  test.use({ reducedMotion: "reduce" })
  test("neither fades", async ({ page }) => {
    await fresh(page)
    await page.getByRole("navigation", { name: "Sections" }).getByRole("link", { name: "Team", exact: true }).click()
    await expect(page.getByRole("heading", { name: "Team", level: 1 })).toBeVisible()
    expect(await page.locator("main > *").first().evaluate(el => getComputedStyle(el).animationName)).not.toContain("dx-fade-in")
    await openTaskTable(page)
    await page.locator(ROWS).first().click()
    expect(await page.locator(".detail-scroll > :not(.detail-bar)").first().evaluate(el => getComputedStyle(el).animationName)).not.toContain("dx-fade-in")
  })
})
