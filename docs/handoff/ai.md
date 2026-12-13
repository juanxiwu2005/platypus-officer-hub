# Handoff: AI harness and Ask (Claude, ported onto the Codex base on December 13, 2026)

Branch `integ/ai`, based on `991e0314` of `fix/batch1-pre-study-fixes` (which holds the Codex commits `fa48a57..991e031`). The held Claude work was on `held-ai` (commits `6b0acaf` and `b284fb6`, based on `fed897f`); it was never on Preview 24. Where Codex and the held branch did the same job, Codex's version is kept and only the missing pieces were ported.

## What Juanxi asked for (December 12, after testing Preview 24)

1. A warmer tone, for example "I checked three sources, and here's what we found: ...".
2. Short answers: merge points that say the same thing across sources; mention a disagreement once, at the end.
3. The closing risk sentence in the same font as the body.
4. Sources as underlined, coloured text links, not buttons.
5. The model label ("AI draft · <model>") shown once, not twice.
6. A "Thank you" message after a report ("This is wrong").
7. A clearer reason than "Matched by keywords · AI unavailable".
8. Ask chat history belongs to the signed-in account and is cleared on sign-out.

## Ported (on `integ/ai`)

- `src/lib/chatCards.ts`: the prompt section "How an answer sounds" (friendly officer voice, 2 to 3 points, each fact once, never one point per source, disagreements in the closing sentence, answer in the user's language); `PLAYBOOK_ANSWER_RULES` merges rules, club rules and tips into points; `distinctPoints(points, conclusion)` drops a point whose words are mostly already in the conclusion or an earlier point, applied in `sanitizeCards` for `answer` cards. The output format now asks for 1 to 4 points, and the USG-T example shows merged sources.
- `src/components/rail/AnswerCard.tsx`: `answerLead(count, conclusion)` opens the conclusion ("I checked N sources, and here's what I found: ", or a Chinese lead for a Chinese conclusion); the closing is `answer-closing` in body font; sources are `ul.answer-source-list` with `answer-source-link` on links and buttons. Codex's Playbook source navigation (`/playbook?question=...`) is kept.
- `src/styles.css`: `.answer-closing` no longer muted or small; `.answer-sources-title`, `.answer-source-list`, `.answer-source-link` (underlined, `--accent-ink`).
- `src/components/rail/AskPanel.tsx`: the message-level source label is hidden when an `answer` or `rule` card is shown, because the card shows its own label.
- `src/components/Feedback.tsx`: after "This is wrong", "Thank you, this was sent for review." (`data-testid="feedback-thanks"`). Reports are stored in `state.feedback` as before.
- `src/lib/assistant.ts` / `src/lib/assistantLocal.ts`: `ruleReply` moved into the lazily loaded `assistantLocal.ts`, with `aiRefusal(e)`: the keyword fallback label says "sign in again to use AI" (401), "AI can't read this club's data yet" (403), "too many AI questions, try again in a minute" (429), "AI didn't answer in time" (timeout) or "AI unavailable".
- `src/lib/askStorage.ts` (new): `CHAT_KEY` (Codex's `platypus.v1.chat`, now imported by `AskPanel.tsx`) and `clearAskChats()`, which removes the demo chat and every account, club and person scoped chat (`platypus.v1.chat.[...]`). `src/server/client/ServerRoot.tsx` calls it next to `clearSettingsDrafts()` in three places: manual sign-out, the signed-out event, and a lost session (401).
- `docs/AI_SETUP.md`: `PLATYPUS_AI_CLUB_DATA` is `on` in all Netlify contexts since December 12, 2026 (every club's data goes to ASU AIR).
- Tests: `src/test/askAnswerCard.test.ts` (merged points, prompt tone, answer lead, refusal labels), `src/test/askAnswerLayout.test.tsx` (lead, closing class, text links, one label, thanks), `src/test/askStorage.test.ts` (sign-out clear). `e2e/preview21-ask.spec.ts` now expects the lead before the bold conclusion. `scripts/english-exceptions.json` has two exact-line entries for the Chinese lead and its test.

## Dropped in favour of Codex

- `publicOnlyWhenClubDataOff` in `netlify/functions/chat.mts` and `searchPlaybook(null, ...)` in `src/lib/clubKnowledge.ts`: Codex's `aiAccess(req, "chat")` with `mode: "member-public"` does this job. The held `aiAccess.test.ts` case was dropped with it.
- `src/lib/askHistory.ts` and its test, the `<clubId>|<viewerId>` owner mark, and its `TestTools.tsx` change: Codex keys the chat by `[accountId, clubId, personId]` through `session.chatScope()` in `AskPanel.tsx`. Only the sign-out clear was kept, on Codex's keys.
- The held `ai(...)` wait-line helper in `AskPanel.tsx` (a byte saving only; the entry chunk had room without it).

## Checks

`npx tsc --noEmit -p tsconfig.json`, `npm run -s typecheck:netlify`, `npm run -s lint` passed. `npx vite build`: largest initial chunk 530,764 bytes (base 530,834; budget 550,000). Vitest: see the integrator report. Playwright could not run in this workspace; `e2e/preview21-ask.spec.ts`, `e2e/wp5.spec.ts`, `e2e/word-budgets.spec.ts` and `e2e/research-log.spec.ts` were read against the new markup. No live AI call was made.

## Open

- A background Ask answer that arrives after sign-out can still be saved under the old account's scoped key (it is shown only to that same account). Clearing it would need an Ask-side check of the signed-out state.
- The Playbook report thank-you (after "Report for review") belongs to the Playbook thread; the admin view of reports belongs to the usage-tracking thread.
- Privacy policy 1.1 should say that every club's data now reaches ASU AIR (requested of the privacy-policy thread).
- No database migration or Netlify change is needed for this branch. `PLATYPUS_AI_CLUB_DATA=on` is already set outside git and takes effect on each site's next deploy.
