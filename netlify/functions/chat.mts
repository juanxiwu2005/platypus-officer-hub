import type { Config } from "@netlify/functions"
import { chatJSON, syncAiBudgetMs } from "../lib/ai.mts"
import { BadRequest, fail, json, readJSON, str } from "../lib/http.mts"
import { commandContext, parseCommand } from "../../src/lib/commands.ts"
import { chatSystemFor, datesIn, sanitizeCards } from "../../src/lib/chatCards.ts"
import { RULES } from "../../src/data/rules.ts"
import { SHARED_POOL } from "../../src/data/sharedPool.ts"
import { aiSnapshot, formSnapshot, knownDates } from "../../src/lib/aiContext.ts"
import { cleanData, contextFrom } from "../lib/clean.mts"
import { cleanPlaybookAsk } from "../../src/lib/playbookAskWire.ts"
import { isClubQuestion, playbookContextById } from "../../src/lib/playbookAskMatch.ts"
import { aiAccess, type AiAccess } from "../lib/aiAccess.mts"
import { AccessDenied } from "../lib/http.mts"
import { ASU_PLAYBOOK } from "../../src/data/asuPlaybook.ts"
import { communityAskContext } from "../../src/lib/playbookAskMatch.ts"
import { askSources, searchCatering } from "../lib/knowledge.mts"
import { cleanPlaybookHits, searchPlaybook } from "../../src/lib/clubKnowledge.ts"
import { POLICY_SOURCE_COUNT } from "../../src/data/policyCatalog.ts"

/**
 * /api/chat — the single entry point behind the Ask panel (v1.1).
 * The model sees the signed-in officer's club data (src/lib/aiContext.ts) and the read-only shared pool.
 * It may only return the card shapes in src/lib/chatCards.ts; everything is re-checked here and again in
 * the browser. A date the model writes survives only if it already appears in the club data.
 * Server mode (netlify/lib/aiAccess.mts): the caller must be signed in and a club member, and the club data, the command
 * context and the Playbook question are read from the database through that member's view. What the browser sent is ignored.
 * A club whose data may not reach ASU AIR yet (not a test club, PLATYPUS_AI_CLUB_DATA off) still gets answers from the public
 * sources: the policy archive, the rule book, the ASU community Playbook and the catering planner. No club data, no club Playbook
 * question and nothing the browser sent about the club goes to the AI then (Juanxi 2026-12-12: "AI unavailable" on a pizza question).
 */
export default async (req: Request) => {
  try {
    // Room for a busy club's full snapshot (the demo club is about 30 KB). Over this, Ask falls back to
    // local keyword answers. Juanxi 2026-10-27: 128 KB, not 40 KB.
    const body = await readJSON(req, 128_000)
    const message = str(body.message, 1000)
    if (!message) throw new BadRequest("Please type a message.")
    // A background form read may fill this form or clarify it, never propose unrelated writes.
    const formOnly = body.purpose === "form"
    const access = await publicOnlyWhenClubDataOff(req, formOnly)
    const publicOnly = access === "public-only"
    const server = access !== "public-only" && access.mode === "member" ? access.state : null
    const ctx = server ? commandContext(server) : publicOnly ? contextFrom(null) : contextFrom(body.context)
    // New tasks and events go to the model, which fills the form from the whole message (M2b).
    const local = publicOnly ? [] : parseCommand(message, ctx).filter(op => op.op !== "answer_question" && op.op !== "create_event" && op.op !== "add_node")
    if (!formOnly && local.length) return json({ cards: [{ kind: "changes", ops: local }], source: "rules", model: null })
    const focus = body.focus && typeof body.focus === "object" ? { kind: str((body.focus as Record<string, unknown>).kind, 20), id: str((body.focus as Record<string, unknown>).id, 120), title: str((body.focus as Record<string, unknown>).title, 160) } : null
    // "form": the browser already shows the new event/task form and only wants it filled in from the message.
    // The model then needs the club, roles, people and events, not every task, the shared pool or the rule text.
    const club = publicOnly ? null : cleanData(server ? aiSnapshot(server) : body.data)
    const data = formOnly ? formSnapshot(club) : club
    const allowedDates = knownDates(data)
    const history = (Array.isArray(body.history) ? body.history : []).slice(-6).map(h => ({ role: h?.role === "assistant" ? "assistant" : "user", text: str(h?.text, 400) })).filter(h => h.text)
    // Ask AI on a Playbook question: its context (src/lib/playbookAsk.ts), checked and capped, passed to the model as data only.
    // The prompt then answers from it alone, source by source (chatSystemFor; docs/feedback-fix/PLAYBOOK_ASK_INTERFACE.md).
    // In server mode only the question id is taken from the browser; the context is rebuilt from the member's own club, or from
    // the ASU community library. A shared community question the server cannot rebuild keeps the browser's checked context: it is
    // public library text, never the club's data, and a club question id is never taken from the browser.
    // Its dates are not added to allowedDates: the assistant may not write them as new facts.
    const asked = formOnly ? null : cleanPlaybookAsk(body.playbookQuestion)
    const playbookQuestion = asked && publicOnly
      ? communityQuestion(asked.questionId)
      : asked && server
        ? cleanPlaybookAsk(playbookContextById(server, asked.questionId)) ?? (isClubQuestion(server, asked.questionId) ? null : { ...asked, clubRules: [] })
        : asked
    // The sources for this message (AI harness, 2026-12-12): the club's Playbook questions closest to it (read from the club's own
    // Playbook in server mode; in demo mode the browser's checked hits) and the policy archive passages that answer it. A form fill
    // needs none. The AI may cite only the archive records it was shown, and repeat only the dates written in them.
    const query = playbookQuestion ? `${message}\n${playbookQuestion.question}` : message
    // A message about food to order also gets the catering planner's restaurants, menus and packages (Juanxi 2026-12-12).
    const sources = formOnly ? [] : [...askSources(query, server || publicOnly ? searchPlaybook(server, query) : cleanPlaybookHits(body.playbookHits)), ...searchCatering(message)]
    // What an answer card may cite: the sources shown, plus the Playbook question asked about and the school rules it quotes.
    const policyIds = [...new Set([...sources.filter(x => x.kind === "policy").map(x => x.id), ...(playbookQuestion?.rules.map(r => r.policyId).filter(Boolean) ?? [])])]
    const playbook = [...(playbookQuestion ? [{ id: playbookQuestion.questionId, label: playbookQuestion.question }] : []), ...sources.filter(x => x.kind === "playbook").map(x => ({ id: x.id, label: x.text.split("\n")[0].replace(/^Question:\s*/, "").slice(0, 160) }))]
      .filter((x, i, all) => all.findIndex(y => y.id === x.id) === i)
    const catering = sources.filter(x => x.kind === "catering").map(x => ({ id: x.id, label: x.source, url: x.url ?? null }))
      .filter((x, i, all) => all.findIndex(y => y.id === x.id) === i)
    const sourceDates = [...new Set(sources.filter(x => x.kind === "policy").flatMap(x => datesIn(x.text).flatMap(d => d.key ? [d.key] : [])))]
    const user = formOnly
      ? { message, page: str(body.page, 40), focus, history, clubData: data }
      : { message, page: str(body.page, 40), focus, history, clubData: data, ...(publicOnly ? { clubDataOff: "This club's data is not shared with the AI yet. Answer from the sources only, and do not make up club facts." } : {}), sharedPool: SHARED_POOL, rules: RULES.map(({ id, short, text }) => ({ id, short, text })), policyArchiveSourceCount: POLICY_SOURCE_COUNT, sources, ...(playbookQuestion ? { playbookQuestion } : {}) }
    const { data: reply, model, provider } = await chatJSON({ task: "chat",
      system: chatSystemFor({ playbookQuestion: !!playbookQuestion, formOnly }),
      user: JSON.stringify(user),
      // A reply is at most three short cards (a filled form is about 200 tokens). ASU AIR writes roughly 30 tokens a
      // second (2026-11-07 log: 700 tokens in 21 s), so a bigger allowance could not finish inside the budget anyway.
      maxTokens: formOnly ? 400 : 600,
      temperature: 0.2,
      // Production 2026-11-07: with 55 s here Netlify killed the function at about 30 s (504, then 502, no ai_usage
      // line) and the browser waited for nothing. Stop in time and answer with a clean error; the browser falls back.
      timeoutMs: syncAiBudgetMs(),
    })
    const cards = sanitizeCards(reply, ctx, allowedDates, { policyIds: new Set(policyIds), dates: new Set(sourceDates), playbookIds: new Set(playbook.map(x => x.id)), cateringIds: new Set(catering.map(x => x.id)) })
    // The sources go back with the reply, so the browser re-checks the cards the same way and can name and link each source.
    return json({ cards: formOnly ? cards.filter(card => card.kind === "form" || card.kind === "text") : cards, source: "ai", model, provider, ...(publicOnly ? { clubData: "off" } : {}), ...(formOnly ? {} : { sources: { policyIds, dates: sourceDates, playbook, catering } }) })
  } catch (e) { return fail(e) }
}
/** The ASU community library's question by id, as Ask context: public library text, never a club's. */
function communityQuestion(id: string) {
  const shared = ASU_PLAYBOOK.find(q => q.id === id)
  return shared ? cleanPlaybookAsk(communityAskContext(shared)) : null
}

/**
 * The caller's AI access, or "public-only" when the club's data may not reach the AI yet. A form fill needs the club's people and
 * events, so it is refused as before.
 */
async function publicOnlyWhenClubDataOff(req: Request, formOnly: boolean): Promise<AiAccess | "public-only"> {
  try { return await aiAccess(req, "club") } catch (e) {
    if (!formOnly && e instanceof AccessDenied && e.reason === "club_data_off") return "public-only"
    throw e
  }
}

export const config: Config = { path: "/api/chat", method: "POST" }
