# Club checklist inside the handover (option A): contract (HC)

**Status:** Juanxi chose option A on November 30, 2026 (America/Phoenix), from five options on a design page (Chinese, private to the owner): https://claude.ai/artifact/8MC7mfXEjaaDCcsMBgRhPL. Branch `feat/handoff-five-steps` (PR #21's five-step Handoff). Stage A (`bff28ec`: this contract, the data type, the declared actions and the pure helpers) → W1 model (`3e56246`) and W2 screens (`ec96777`) in parallel worktrees → independent read-only review (0 P1, 2 P2, 5 P3) → fix agent F1 (`4dc8602`–`4958d5b`). Delivered, awaiting Juanxi's acceptance; the defaults in §1.2 await his confirmation.

The Settings → Onboarding checklist (`docs/feedback-fix/CHECKLIST_MATRIX_CONTRACT.md`) is the president's template, with one column per role. Until now nothing read it. The five-step Handoff (`docs/feedback-fix/HANDOFF_FIVE_STEP_CONTRACT.md`) is the same for every club. Option A joins them without a sixth step: the role's template items appear inside the handover as the outline for step 4, the one-on-one, which until now had no agenda.

## 1. Decisions

1. **Option A (Juanxi, 2026-11-30).** When the next officer is named, the role's items are copied from the template into the handover record. They show in step 4 as "Go through these together". Ticking is optional: the list **never blocks** a step or the handover, and `handoverBlockers` does not read it. The board shows a small count to the president.
2. **Defaults set by the main agent, to be confirmed by Juanxi** (the four questions on the design page):
   - a. **Who ticks:** the role's handover lead (`handoverLeadId`) or the named next officer, either of them, and each tick records who ticked it and when. The outgoing officer and everyone else see no checkboxes. When the outgoing officer is also the lead (amendment 7a: the vice president is named next president, so the outgoing president leads the President handover), the lead rule wins and they see and tick the list (to be confirmed by Juanxi). After the President handover the new president is the lead of every other role, so a finished list there is ticked by the new president and its next officer, no longer by the former president (`src/test/handoverChecklistReducer.test.ts`).
   - b. **Copy, not live:** the list is copied when the next officer is named, so later template edits never change a handover in progress. If the template had no items for the role at naming (for example, a handover named before the president wrote a template), the lead can press "Add the club checklist" in step 4 to copy it then.
   - c. **After the handover:** the list stays on the role page and can still be ticked (Week 2 and Month 1 items often come later), and the board keeps the count while items are open. There are no dates, no reminders and no notices: this is the president's own list, not the removed First 30 days flow (five-step decision 3).
   - d. **Starter overlap:** the Platypus starter drops the two items the five steps already cover: "Read the ASU student org handbook" (step 2 readings) and "Walk through open work together" (step 4, plus the automatic task move at step 5). Templates already saved are not changed.
3. **Outside the AI.** Checklist titles, ticks and counts are never sent to the AI. The interaction log records ids only.

4. **Amendment (Juanxi, November 30, 2026, after preview 21): the list lives in step 4, and shows without a copy.** The President handover's one-on-one showed no checklist, because the next officer had been named before the template existed. Now (a) a handover with no copy yet shows the role's template items live (`checklistItems(s, roleId)`, new export), for the lead and the next officer, and the first tick saves the copy (`checklistTick` falls back to the live list), so the "Add the club checklist" button is retired (the `checklistAdd` action stays for old callers); (b) the list stays inside step 4 when the step is done and after the handover (reopen step 4), still tickable, and the separate "Club checklist" section under the steps is removed. Step 5's line and the board count read the same list.

## 2. Data and helpers (Stage A, frozen)

- `HandoverChecklistItem { id; title; module; when: ChecklistWhen; doneOn?; doneBy? }` in `src/data/types.ts`. `id` is the template item's id, `module` is its module's title at copy time, `when` is the item's effective when (still a relative label, never a date). Ticked means `doneOn` is set.
- `RoleHandoff.checklist?: HandoverChecklistItem[]` (optional; absent means no checklist). No `SCHEMA_VERSION` change; old saves load unchanged.
- Declared `HandoffAction` kinds: `checklistAdd { roleId }` and `checklistTick { roleId, itemId, done }`.
- `src/lib/handoverChecklist.ts` (pure, joins the entry bundle through the store, keep it small): `checklistSnapshot(s, roleId)`, `checklistCount(record)` → `{ done, total } | null`, `checklistOpen(record)`, `mayTickChecklist(s, roleId)`, `mayAddChecklist(s, roleId)`, `sanitizeHandoverChecklist(raw)`. Tests: `src/test/handoverChecklist.test.ts`. Do not change these signatures; add a new export if something is missing and say so in the handoff note.

## 3. Reducer, load and log (W1)

- **setIncoming:** when naming succeeds and `checklistSnapshot(s, roleId)` is not empty, the same action sets `record.checklist` to it. An empty snapshot leaves the field absent. A refused naming changes nothing.
- **clearIncoming:** also removes `checklist` (the next person starts from the template again).
- **checklistAdd:** only when `mayAddChecklist(s, roleId)`; sets `checklist` to the snapshot.
- **checklistTick:** only when `mayTickChecklist(s, roleId)` and the item exists. `done: true` sets `doneOn: s.today` and `doneBy: s.viewerId`; `done: false` removes both. Returns the same state when the item is already in that state. Allowed before and after the handover.
- **complete**, `handoverBlockers`, `handoverSteps` and the board's step logic are unchanged. A new round (`startRole` after a handover) starts without a checklist; the finished round keeps its list in `handoffHistory`.
- **Load, reset and import:** every saved `checklist` goes through `sanitizeHandoverChecklist` (absent when nothing valid is left); the state object stays the same when nothing is wrong, like `withSanitizedMeetings`.
- **Interaction log:** `checklistTick` and `checklistAdd` log `roleId`, `itemId` and `done` only, never titles; `before` for a tick is `{ done }`.
- **AI context:** `src/lib/aiContext.ts` must not include the checklist. Add a test that a handover with a ticked checklist sends no checklist title or count.
- **Starter:** remove the two items in decision 2d from `src/data/checklistStarter.ts`, and update the counts in `src/test/checklist.test.ts`.
- **Docs:** `docs/PHASE3_DATA_DICTIONARY.md` gets the field and the two actions (ids and `done` only).

## 4. Screens (W2)

**Step 4 on the role page (`/handoff/:roleId`).** For the lead (`MeetStep`) and the next officer (`LearnSteps` "meetIncoming"), the list is the conversation's outline, so it comes before the step's action (main agent, 2026-12-01, from the review screenshot): for the lead, the planned-day line and the day picker, then the list, then "We talked"; for the next officer, the status line, then the list, then Confirm. It is a block headed "Go through these together" with "n of m" beside it, the items in list order under small module headings, each a native checkbox whose accessible name is the title, with the `when` label at the end of the row inside the same label ("Day 1", "Week 2"; "No deadline" is not shown), so tapping it toggles too; it is hidden from the name and read as the checkbox's description. Ticked items are struck through in the muted colour. A viewer who may not tick sees no block. With no checklist: the lead sees "Add the club checklist" when `mayAddChecklist`; when the template has no items for the role, the lead sees one small line "Set up a club checklist in Settings → Onboarding" with a link to that tab; the next officer sees nothing.

**After step 4 is done, and after the handover.** The step list stays as it is (done steps reopen read-only). The same block appears as its own section under the five steps, titled "Club checklist", still tickable by the lead and the next officer, as long as the record has a checklist.

**Step 5 (lead).** When items are open, one line under the tasks that move: "n club items are not ticked yet. You can still confirm the handover." The second sentence shows only when `handoverBlockers` is empty; otherwise the line is the first sentence alone. It is not a blocker: the button's state does not change.

**Board (`/handoff`).** For the lead and the next officer of a row, while items are open, a short count after the row's line: "Club 6/11" (with an accessible name such as "6 of 11 club items ticked"). Nothing when there is no checklist or all items are ticked. The `/handoff` word limit is 120 visible and 120 total (`scripts/word-count.mjs`) and must not be raised: run `npm run words`, and if the seed board goes over, keep the count off the board and report it.

**Rules.** Tokens only (`docs/DESIGN_TOKENS.md`), no inline styles except CSS variables, no `!important`; checkboxes reachable by keyboard with 44px touch targets on touch screens; light and dark; no page-level sideways scroll at 320px; nothing hidden under the floating Ask button; axe with no serious or critical issues. Keep the copy short. The six task status colours are untouched.

## 5. Work packages and file ownership

| Package | Owns | Must not change |
|---|---|---|
| W1 model | `src/data/handoff.ts`, `src/data/store.tsx` (load sanitising and log payloads only), `src/lib/uiLog.ts`, `src/data/checklistStarter.ts`, a test in or beside the AI-context tests, `docs/PHASE3_DATA_DICTIONARY.md`, and unit tests (`src/test/handoverChecklistReducer.test.ts`, updates to `src/test/checklist.test.ts`) | page components, CSS, `src/lib/handoverSteps.ts`, `src/lib/handoverChecklist.ts` |
| W2 screens | `src/pages/handover/RolePage.tsx`, `src/pages/handover/LearnSteps.tsx` (the meetIncoming part), a new `src/pages/handover/ClubChecklist.tsx`, `src/pages/Handoff.tsx` (the count), the handover CSS (`src/styles/fb-12-handover.css` or a new `src/styles/hc-01-handover-checklist.css`), `e2e/handover-checklist.spec.ts`, and UI unit tests (`src/test/handoverChecklistUi.test.tsx`) | the reducer, `src/lib/handoverSteps.ts`, `src/lib/handoverChecklist.ts`, the word limit |

W2 builds against the Stage A types and helpers; until W1 lands, the two new actions return the state unchanged, so W2's unit tests set `checklist` on the record directly (as `withRecord` in `src/test/handoverHelpers.ts` does) and its browser spec is run after integration. Integration merges W1, then W2, then runs the full checks.

## 6. Constraints

- **Entry bundle:** at most 550,000 bytes (`e2e/bundle-performance.spec.ts`); 545,155 at Stage A. The checklist UI loads with the role page chunk, never in the entry.
- **Checks for every package:** `npm run lint`, `npm run build`, `npx tsc --noEmit -p .`, the affected unit tests, and (W2) the affected browser specs on desktop and mobile with `PW_CHROMIUM=/opt/pw-browsers/chromium npx playwright test <spec> --trace off`. Report exact counts; do not claim a run that did not happen, and do not weaken an assertion or raise a budget to pass.
- Fictional data only; no AI calls; no new dependency; no `main` changes; English in code, comments, docs and commits.
