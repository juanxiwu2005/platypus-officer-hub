import type { Config } from "@netlify/functions"
import { chatJSON, syncAiBudgetMs } from "../lib/ai.mts"
import { AccessDenied, BadRequest, fail, json, readJSON, str } from "../lib/http.mts"
import { commandContext, parseCommand } from "../../src/lib/commands.ts"
import { chatSystemFor, datesIn, sanitizeCards } from "../../src/lib/chatCards.ts"
import { RULES } from "../../src/data/rules.ts"
import { SHARED_POOL } from "../../src/data/sharedPool.ts"
import { aiSnapshot, demoSnapshot, formSnapshot, knownDates } from "../../src/lib/aiContext.ts"
import { cleanData, contextFrom } from "../lib/clean.mts"
import { cleanPlaybookAsk } from "../../src/lib/playbookAskWire.ts"
import { playbookContextById } from "../../src/lib/playbookAskMatch.ts"
import { aiAccess } from "../lib/aiAccess.mts"
import { askSources, searchCatering } from "../lib/knowledge.mts"
import { cleanPlaybookHits, searchPlaybook } from "../../src/lib/clubKnowledge.ts"
import { POLICY_SOURCE_COUNT } from "../../src/data/policyCatalog.ts"
import { mergeCommunity } from "../../src/data/community.ts"
import { readApprovedCommunity } from "../../src/server/community/handler.ts"
import { supabaseConfig } from "../lib/supabase.mts"
import { supabasePlaybookCommunityDb } from "../lib/playbookCommunityStorage.mts"

const normalizeQuestion = (text: string) => text.normalize("NFKC").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim()

async function approvedCommunity() {
  const config = supabaseConfig()
  if (!config) return []
  // The preset remains available on deployments without shared storage or when the catalog is temporarily offline.
  return readApprovedCommunity(supabasePlaybookCommunityDb(config), AbortSignal.timeout(2_000)).catch(() => [])
}

/**
 * /api/chat — the single entry point behind the Ask panel (v1.1).
 * The model sees the signed-in officer's club data (src/lib/aiContext.ts) and the read-only shared pool.
 * It may only return the card shapes in src/lib/chatCards.ts; everything is re-checked here and again in
 * the browser. A date the model writes survives only if it already appears in the club data.
 * Server mode (netlify/lib/aiAccess.mts): the caller must be signed in and a club member, and the club data, the command
 * context and the Playbook question are read from the database through that member's view. What the browser sent is ignored.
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
    const access = await aiAccess(req, formOnly ? "club" : "chat")
    const demo = access.mode === "demo", publicOnly = access.mode === "member-public"
    const server = access.mode === "member" ? access.state : null
    const ctx = server ? commandContext(server) : contextFrom(demo ? body.context : null)
    // New tasks and events go to the model, which fills the form from the whole message (M2b).
    const local = parseCommand(message, ctx).filter(op => op.op !== "answer_question" && op.op !== "create_event" && op.op !== "add_node")
    if (!formOnly && !publicOnly && local.length) return json({ cards: [{ kind: "changes", ops: local }], source: "rules", model: null })
    const rawFocus = body.focus && typeof body.focus === "object" ? body.focus as Record<string, unknown> : null
    const focus = publicOnly || !rawFocus ? null : { kind: str(rawFocus.kind, 20), id: str(rawFocus.id, 120), title: str(rawFocus.title, 160) }
    // "form": the browser already shows the new event/task form and only wants it filled in from the message.
    // The model then needs the club, roles, people and events, not every task, the shared pool or the rule text.
    const club = cleanData(server ? aiSnapshot(server) : demo ? body.data : null)
    // The public demo club is large (four full General events); its snapshot is trimmed so the model can answer in time.
    const data = formOnly ? formSnapshot(club) : demo ? demoSnapshot(club) : club
    const allowedDates = knownDates(data)
    const history = (!publicOnly && Array.isArray(body.history) ? body.history : []).slice(-6).map(h => ({ role: h?.role === "assistant" ? "assistant" : "user", text: str(h?.text, 400) })).filter(h => h.text)
    const community = mergeCommunity(!formOnly && !demo ? await approvedCommunity() : [])
    // Signed-in requests name the question by ID. The server supplies the text and answers from the member view or approved catalog.
    const requestedQuestion = body.playbookQuestion && typeof body.playbookQuestion === "object"
      ? body.playbookQuestion as Record<string, unknown> : null
    const askedId = str(requestedQuestion?.questionId, 120)
    const playbookQuestion = formOnly ? null : demo ? cleanPlaybookAsk(body.playbookQuestion)
      : cleanPlaybookAsk(playbookContextById(server, askedId, community))
    if (publicOnly && askedId && !playbookQuestion && (rawFocus?.selected === true
      || normalizeQuestion(message) === normalizeQuestion(str(requestedQuestion?.question, 100)))) {
      throw new AccessDenied(403, "club_data_off", "AI access to this Playbook question is off. Try a public question without this context.")
    }
    const checkedFocus = !demo && focus?.kind === "playbook-question"
      ? (playbookQuestion ? { ...focus, id: playbookQuestion.questionId, title: playbookQuestion.question } : null)
      : focus
    const query = playbookQuestion ? `${message}\n${playbookQuestion.question}` : message
    // A message about food to order also gets the catering planner's restaurants, menus and packages (Juanxi 2026-12-12).
    const sources = formOnly ? [] : [...askSources(query, demo ? cleanPlaybookHits(body.playbookHits) : searchPlaybook(server, query, community)), ...searchCatering(message)]
    if (publicOnly && !playbookQuestion && !sources.length) {
      throw new AccessDenied(403, "club_data_off", "Ask can answer from school rules, community tips and catering. AI access to your club data is off.")
    }
    // What an answer card may cite: the sources shown, plus the Playbook question asked about and the school rules it quotes.
    const policyIds = [...new Set([...sources.filter(x => x.kind === "policy").map(x => x.id), ...(playbookQuestion?.rules.map(r => r.policyId).filter(Boolean) ?? [])])]
    const playbook = [...(playbookQuestion ? [{ id: playbookQuestion.questionId, label: playbookQuestion.question }] : []), ...sources.filter(x => x.kind === "playbook").map(x => ({ id: x.id, label: x.text.split("\n")[0].replace(/^Question:\s*/, "").slice(0, 160) }))]
      .filter((x, i, all) => all.findIndex(y => y.id === x.id) === i)
    const catering = sources.filter(x => x.kind === "catering").map(x => ({ id: x.id, label: x.source, url: x.url ?? null }))
      .filter((x, i, all) => all.findIndex(y => y.id === x.id) === i)
    const sourceDates = [...new Set(sources.filter(x => x.kind === "policy").flatMap(x => datesIn(x.text).flatMap(d => d.key ? [d.key] : [])))]
    const request = { message, page: publicOnly ? "" : str(body.page, 40), focus: checkedFocus, history, clubData: data }
    const user = formOnly ? request
      : { ...request, sharedPool: SHARED_POOL, rules: RULES.map(({ id, short, text }) => ({ id, short, text })), policyArchiveSourceCount: POLICY_SOURCE_COUNT, sources, ...(playbookQuestion ? { playbookQuestion } : {}) }
    const system = chatSystemFor({ playbookQuestion: !!playbookQuestion, formOnly })
    const { data: reply, model, provider } = await chatJSON({ task: "chat",
      system: publicOnly ? `${system}\nAnswer only from the public sources supplied. This request has no private club data. Do not propose edits or infer club facts.` : system,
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
    // Owner decision O-5 (2026-12-15): a reply to a Playbook question proposes no edits, whatever the shared answers asked for.
    const visibleCards = formOnly ? cards.filter(card => card.kind === "form" || card.kind === "text")
      : publicOnly ? cards.filter(card => card.kind === "answer" || card.kind === "rule" || card.kind === "text")
      : playbookQuestion ? cards.filter(card => card.kind !== "changes") : cards
    return json({ cards: visibleCards, source: "ai", model, provider, ...(formOnly ? {} : { sources: { policyIds, dates: sourceDates, playbook, catering } }) })
  } catch (e) { return fail(e) }
}
export const config: Config = { path: "/api/chat", method: "POST" }
