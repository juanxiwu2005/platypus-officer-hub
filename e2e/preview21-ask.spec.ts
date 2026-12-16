import { expect, test } from "@playwright/test"
import { savedDemo } from "./demo-contract"
import { ask, closeRail, openAsk } from "./helpers"

const health = { ok: true, configured: true, provider: "mock", model: "mock", syncBudgetMs: 40_000 }
const titleChange = (nodeId: string, title: string) => ({
  source: "ai", model: "mock",
  cards: [{ kind: "changes", ops: [{ op: "rename_task", nodeId, title }] }],
})

test.beforeEach(async ({ page, context }) => {
  await context.route(url => !["127.0.0.1", "localhost"].includes(url.hostname), route => route.abort())
  await page.route("**/api/**", route => route.fulfill({ status: 503, json: { message: "Offline test" } }))
  await page.route("**/api/health", route => route.fulfill({ json: health }))
})

test("a delayed form response cannot overwrite a newer applied task title", async ({ page }) => {
  const target = "e-night:finalcheck"
  const newer = "Newer fictional task title", older = "Older fictional task title"
  let release!: () => void
  const gate = new Promise<void>(resolve => { release = resolve })
  let formRequests = 0
  await page.route("**/api/chat", async route => {
    if (route.request().postDataJSON().purpose === "form") {
      formRequests += 1
      await gate
      await route.fulfill({ json: titleChange(target, older) })
    } else {
      await route.fulfill({ json: titleChange(target, newer) })
    }
  })
  await page.goto("/#/")
  try {
    await ask(page, "Plan an event about March 3 for networking night with 50 people")
    const form = page.getByTestId("plan-form")
    await expect(form.getByTestId("ai-reading")).toBeVisible()
    await expect.poll(() => formRequests).toBe(1)
    await ask(page, "Please give the checklist entry a different label.")
    // Owner decision O-5 (audit H-04): the AI's rename waits in the review card until Apply is pressed.
    const review = page.getByTestId("change-set").last()
    await expect(review).toContainText(newer)
    expect((await savedDemo(page)).nodes.find(node => node.id === target)?.title).not.toBe(newer)
    await review.getByRole("button", { name: "Apply 1 change" }).click()
    await expect.poll(async () => (await savedDemo(page)).nodes.find(node => node.id === target)?.title).toBe(newer)
    release()
    await expect(form.getByTestId("ai-reading")).toHaveCount(0)
    const state = await savedDemo(page)
    expect(state.nodes.find(node => node.id === target)?.title).toBe(newer)
    expect(state.changeSets.some(set => set.ops.some(op => op.op === "rename_task" && op.title === older))).toBe(false)
    await expect(page.getByTestId("ask-panel")).not.toContainText(older)
    await page.reload()
    expect((await savedDemo(page)).nodes.find(node => node.id === target)?.title).toBe(newer)
  } finally {
    release()
  }
})

test("New chat discards a pending answer and a fresh request can finish", async ({ page }) => {
  let release!: () => void
  const gate = new Promise<void>(resolve => { release = resolve })
  let calls = 0
  await page.route("**/api/chat", async route => {
    calls += 1
    if (calls === 1) {
      await gate
      await route.fulfill({ json: titleChange("e-night:finalcheck", "Discarded fictional task title") }).catch(() => {})
    } else {
      await route.fulfill({ json: { source: "ai", cards: [{ kind: "text", text: "Fresh fictional reply" }] } })
    }
  })
  await page.goto("/#/")
  try {
    await ask(page, "Please give the checklist entry a different label.")
    await expect.poll(() => calls).toBe(1)
    await page.getByRole("button", { name: "New chat" }).click()
    await ask(page, "Please suggest a cheerful label.")
    await expect(page.getByText("Fresh fictional reply")).toBeVisible()
    release()
    await expect(page.getByTestId("ai-wait")).toHaveCount(0)
    const saved = await savedDemo(page)
    expect(saved.nodes.find(node => node.id === "e-night:finalcheck")?.title).toBe("Run the final check")
    expect(saved.changeSets.some(set => set.ops.some(op => op.op === "rename_task" && op.title === "Discarded fictional task title"))).toBe(false)
  } finally {
    release()
  }
})

test("source buttons keep the selected catalog link across online and offline answers", async ({ page, isMobile }) => {
  const requested: string[] = []
  let offline = false
  const legacy: string[] = []
  await page.route("**/api/ask", route => {
    legacy.push(route.request().postDataJSON().question)
    return route.fulfill({ status: 503, json: { message: "Offline rules" } })
  })
  await page.route("**/api/policy-answer", route => {
    const { sourceId } = route.request().postDataJSON()
    requested.push(sourceId)
    return offline ? route.abort() : route.fulfill({ json: { inScope: true, answer: "Checked archive evidence.", citations: [sourceId] } })
  })
  await page.goto("/#/rules")
  async function openSource(id: string) {
    await closeRail(page)
    await page.getByRole("searchbox", { name: "Search rules" }).fill(id)
    const button = page.locator(`[data-policy-id="${id}"]`).getByRole("button", { name: /^Ask Platypus about / })
    if (isMobile) await button.tap()
    else await button.press("Space")
    return page.getByTestId("rule-answer").last()
  }
  const registry = await openSource("ASU-R-010")
  await expect(registry.getByRole("link", { name: "ASU Event Registry ↗" })).toHaveAttribute("data-source-id", "ASU-R-010")
  await expect(registry.getByRole("link", { name: "ASU Event Registry ↗" })).toHaveAttribute("href", "https://eventreg.asu.edu/")
  await expect(registry).toContainText("Checked archive evidence.")
  await expect(registry).toContainText("At least 14 days")
  await expect(registry).toContainText("stricter 30 days")
  offline = true
  const guidelines = await openSource("ASU-R-011")
  await expect(guidelines.getByRole("link", { name: "Event Registry Event Guidelines ↗" })).toHaveAttribute("data-source-id", "ASU-R-011")
  await expect(guidelines.getByRole("link", { name: "Event Registry Event Guidelines ↗" })).toHaveAttribute("href", "https://eventreg.asu.edu/about-registry/event-guidelines")
  await expect(guidelines).toContainText("Checked policy source")
  await expect(guidelines).toContainText("At least 14 days")
  expect(requested).toEqual(["ASU-R-010", "ASU-R-011"])
  expect(legacy).toEqual([])
  await ask(page, "Can we bring homemade food?")
  await expect(page.getByTestId("rule-answer").last()).toContainText("Homemade food may not be served.")
  // Since 2026-12-12 only a question that names a rule-book id (R01–R16) uses /api/ask; a keyword match is answered by the AI with
  // the policy archive first, and here (no AI) by the keyword rule book in the browser.
  expect(legacy).toEqual([])
})

test("a failed contextual Playbook submission makes only one request per explicit try", async ({ page }) => {
  let responseStatus = 503
  let requests = 0
  await page.route("**/api/chat", route => {
    expect(route.request().postDataJSON().playbookQuestion.questionId).toBe("pq-1")
    requests += 1
    return route.fulfill(responseStatus === 200
      ? { json: { source: "ai", cards: [{ kind: "text", text: "Fictional retry succeeded." }] } }
      : { status: responseStatus, json: { message: "Fake provider failure." } })
  })
  await page.goto("/#/playbook")
  await closeRail(page)
  await page.getByRole("button", { name: /^Ask AI about How far ahead must an event funding request/ }).click()
  await openAsk(page)
  const question = "Please give the checklist entry a different label."
  await ask(page, question)
  await expect(page.getByTestId("bot-reply").last()).toContainText("The AI service is unavailable right now.")
  expect(requests).toBe(1)
  responseStatus = 504
  await ask(page, question)
  await expect(page.getByTestId("bot-reply").last()).toContainText("The AI didn't answer in time.")
  expect(requests).toBe(2)
  responseStatus = 200
  await ask(page, question)
  await expect(page.getByTestId("bot-reply").last()).toContainText("Fictional retry succeeded.")
  expect(requests).toBe(3)
})

// Juanxi, 2026-12-12: every answer is one conclusion, its points, a closing on what it may miss, then a link for every source.
test("an AI answer shows its conclusion, points, closing and a link for each source", async ({ page }) => {
  await page.route("**/api/chat", route => route.fulfill({ json: {
    source: "ai", model: "mock",
    cards: [{ kind: "answer", conclusion: "Fictional conclusion for the final check.", points: ["First fictional point.", "Second fictional point."], closing: "Fictional limit of this answer.", sources: ["e-night:finalcheck", "ASU-R-010", "made-up-id"] }],
    sources: { policyIds: ["ASU-R-010"], dates: [], playbook: [], catering: [] },
  } }))
  await page.goto("/#/")
  await ask(page, "Who owns the final check, and is it on time?")
  const answer = page.getByTestId("ai-answer").last()
  // The app writes a friendly lead that counts the sources listed below (Juanxi 2026-12-12); the conclusion itself is bold.
  await expect(answer.locator(".answer-conclusion")).toHaveText("I checked 2 sources, and here's what I found: Fictional conclusion for the final check.")
  await expect(answer.locator(".answer-conclusion b")).toHaveText("Fictional conclusion for the final check.")
  await expect(answer.locator(".answer-points li")).toHaveText(["First fictional point.", "Second fictional point."])
  await expect(answer.locator(".answer-closing")).toHaveText("Fictional limit of this answer.")
  await expect(answer).toContainText("Sources (2)")
  await expect(answer.getByRole("link", { name: "ASU Event Registry ↗" })).toHaveAttribute("href", "https://eventreg.asu.edu/")
  await expect(answer.locator('[data-source-id="made-up-id"]')).toHaveCount(0)
  await answer.getByRole("button", { name: "Task: Run the final check" }).click()
  await expect(page.getByRole("heading", { name: "Run the final check" }).first()).toBeVisible()
})
