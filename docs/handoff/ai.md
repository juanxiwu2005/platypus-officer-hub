# Handoff: AI harness and Ask (Claude thread, December 12, 2026)

Branch `claude/held-ai`, based on `fed897f` of `fix/batch1-pre-study-fixes`. Two commits were held for Juanxi's combined push and were never on Preview 24:

- `6b0acaf` Ask: warmer, shorter answers, text-link sources, public-only AI when club data is off
- `b284fb6` Ask: keep chat history per club and person, clear it on sign-out

Everything earlier from this thread (phases 1 and 2, the full policy archive search, the answer card, catering data) is already on `fix/batch1-pre-study-fixes`.

## What Juanxi asked for (December 12, after testing Preview 24)

1. A warmer tone, for example "I checked three sources, and here's what we found: ...".
2. Short answers: merge points that say the same thing across sources; mention a disagreement once, at the end.
3. The closing risk sentence in the same font as the body.
4. Sources as underlined, coloured text links, not buttons.
5. The model label ("AI draft · <model>") shown once, not twice.
6. Every thumbs-down or "This is wrong" reaches the admin; after a report, a "Thank you" message.
7. "Matched by keywords · AI unavailable" on a pizza question for 30 people.

Later the same day: Ask chat history must belong to the signed-in account and be cleared on sign-out (demo-leftover audit), and "every club, old or new, should let the AI read its tasks and events".

## What changed, by file

- `src/lib/chatCards.ts`: new prompt section "How an answer sounds": friendly officer voice, 2 to 3 points, each fact once, never one point per source, disagreements only in the closing sentence, answer in the user's language. `PLAYBOOK_ANSWER_RULES` merges points. New `distinctPoints(points, conclusion)` drops a point whose words are mostly already in the conclusion or an earlier point; applied in `sanitizeCards` for `answer` cards.
- `src/components/rail/AnswerCard.tsx`: `answerLead(count, conclusion)` opens the card ("I checked N sources, and here's what I found: "; a Chinese lead for a Chinese conclusion). Closing is `answer-closing` (body font). Sources are `ul.answer-source-list` with `answer-source-link` on both links and buttons.
- `src/styles.css`: `.answer-closing`, `.answer-sources-title`, `.answer-source-list`, `.answer-source-link` (underlined, `--accent-ink`).
- `src/components/rail/AskPanel.tsx`: the message-level source label is hidden when an `answer` or `rule` card is shown (item 5). The wait lines use one `ai(...)` helper (same text, fewer bytes). Chat storage goes through `src/lib/askHistory.ts`.
- `src/components/Feedback.tsx`: after "This is wrong", shows "Thank you, this was sent for review." (`data-testid="feedback-thanks"`). Reports are stored in `clubs.state.feedback` as before.
- `netlify/functions/chat.mts`: `publicOnlyWhenClubDataOff`: when `aiAccess` refuses with `club_data_off` and the request is not a form fill, answer from public sources only (rules, policy archive, ASU community Playbook, catering), with no club data, and return `clubData: "off"`. Form fills and event review are still refused.
- `src/lib/clubKnowledge.ts`: `searchPlaybook(null, ...)` returns only the community library.
- `src/lib/assistant.ts` / `src/lib/assistantLocal.ts`: `ruleReply` and `aiRefusal` moved into the lazily loaded `assistantLocal.ts` (entry bundle budget). The keyword fallback label names the reason: sign in again (401), this club's data not shared (403), too many questions (429), timed out, or AI unavailable.
- `src/lib/askHistory.ts` (new): the chat is saved with a `<clubId>|<viewerId>` owner mark; another owner's or an unmarked chat is not shown; a late background reply joins only its owner's chat; `clearAskHistory()` removes it.
- `src/server/client/ServerRoot.tsx`: `clearAskHistory()` next to `clearSettingsDrafts()` on sign-out, on the signed-out event and on an invalid sign-in. `src/components/chrome/TestTools.tsx` reset uses the same helper.
- Tests: `src/test/askAnswerCard.test.ts` (new cases), `src/test/askAnswerLayout.test.tsx` (new), `src/test/aiAccess.test.ts` (public-only case), `src/test/askHistory.test.ts` (new). `scripts/english-exceptions.json` has two new exact-line entries.

## Checks on this branch

`npx tsc --noEmit -p tsconfig.json`, `npm run -s typecheck:netlify`, `npm run -s lint`, `npm run -s build` (largest initial chunk 549,810 bytes, budget 550,000), `npx vitest run` 268 files, 3,310/3,310. Playwright could not run in the cloud workspace. No live AI call was made.

## Netlify switch (already set, outside git)

`PLATYPUS_AI_CLUB_DATA=on` in **all** contexts (production and previews), set December 12 at 11:43 AM Phoenix after Juanxi chose "all environments". Every club's tasks, events, names and roles now reach ASU AIR, not only test clubs. It takes effect on each site's next deploy. Privacy policy 1.1 should say so (requested of the privacy-policy thread). `docs/AI_SETUP.md` still describes the switch as "leave unset until Research Computing confirms"; update that line when merging.

## Overlap with the Codex commits on `fix/batch1-pre-study-fixes` (fa48a57..991e031)

Codex changed the same files and, in two places, did the same job another way. When merging, keep Codex's version where they overlap:

- **Item 7 / public-only answers:** Codex added `aiAccess(req, "chat")` returning `mode: "member-public"` (also for non-officers). This replaces my `publicOnlyWhenClubDataOff` in `chat.mts`; keep Codex's and drop mine. With the switch on, real clubs get club data anyway.
- **Ask chat history:** Codex keys the chat by `[accountId, clubId, personId]` through `session.chatScope()` in `AskPanel.tsx`. That covers the per-account request better than my `askHistory.ts`. Keep Codex's; my `clearAskHistory()` on sign-out is optional on top (Codex keeps old chats in storage but never shows them to another account).
- Other overlapping files: `AnswerCard.tsx`, `assistant.ts`, `clubKnowledge.ts`, `ServerRoot.tsx`, `styles.css`, `aiAccess.test.ts`, `docs/PROGRESS.md`. The parts with no Codex equivalent to carry over: the prompt tone and `distinctPoints` (chatCards.ts), the answer lead, text-link sources and closing font (AnswerCard.tsx, styles.css), the single model label (AskPanel.tsx), the Feedback thank-you, and the clearer fallback labels (assistantLocal.ts). Recheck the entry bundle budget after merging: it had under 200 bytes left.

## Not done here

- The Playbook report thank-you (after "Report for review") belongs to the Playbook thread.
- The admin view of reports (`/#/admin`, reading `clubs.state.feedback` and Playbook reports) belongs to the usage-tracking thread.
