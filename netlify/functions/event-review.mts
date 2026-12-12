import type { Config } from "@netlify/functions"
import { chatJSON, syncAiBudgetMs } from "../lib/ai.mts"
import { BadRequest, fail, json, readJSON, str } from "../lib/http.mts"
import { cleanData, contextFrom } from "../lib/clean.mts"
import { EVENT_REVIEW_SYSTEM, reviewPayload, sanitizeReview } from "../../src/lib/eventReview.ts"
import { commandContext } from "../../src/lib/commands.ts"
import { aiAccess } from "../lib/aiAccess.mts"
import { knownDates } from "../../src/lib/aiContext.ts"

/**
 * /api/event/review — after a new event is approved, the model reads the playbook's steps and everything the
 * organizer wrote, and suggests risks (M2b). Its reply is re-checked here and in the browser: any steps it
 * proposes are dropped (src/lib/eventReview.ts), and any date it writes is masked.
 * Time budget: syncAiBudgetMs() (Netlify stops a request at about 30 s); the browser then shows the rule engine's own check.
 * At most 4 risks and 6 steps fit in about 400 tokens; 700 leaves room without running past the budget.
 * Server mode (netlify/lib/aiAccess.mts): signed-in member only; the event and its steps come from the member's own club.
 */
export default async (req: Request) => {
  try {
    const body = await readJSON(req, 64_000)
    const eventId = str(body.eventId, 120)
    if (!eventId) throw new BadRequest("Missing event.")
    const access = await aiAccess(req, "club")
    const server = access.mode === "member" ? access.state : null
    const ctx = server ? commandContext(server) : contextFrom(body.context)
    if (!ctx.events.some(e => e.id === eventId)) throw new BadRequest("Unknown event.")
    const data = cleanData(server ? reviewPayload(server, eventId) : body.data) as { steps?: { title?: unknown }[] } | null
    const titles = (Array.isArray(data?.steps) ? data.steps : []).map(s => str(s?.title, 120)).filter(Boolean)
    const { data: reply, model, provider } = await chatJSON({ task: "event_review", system: EVENT_REVIEW_SYSTEM, user: JSON.stringify(data), maxTokens: 700, temperature: 0.2, timeoutMs: syncAiBudgetMs() })
    return json({ ...sanitizeReview(reply, ctx, eventId, titles, knownDates(data)), source: "ai", model, provider })
  } catch (e) { return fail(e) }
}
export const config: Config = { path: "/api/event/review", method: "POST" }
