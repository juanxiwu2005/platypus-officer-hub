# Handoff in five steps: contract (H5)

**Status:** approved by Juanxi on November 29, 2026 (America/Phoenix); delivered on `81758b9`, awaiting acceptance (see `docs/PROGRESS.md`). Amendment §1.7a awaits Juanxi's confirmation. Branch `feat/handoff-five-steps`, from `fix/batch1-pre-study-fixes` at `dfbb745` (PR #21, the six-step Handoff). Diagnosis: [Handoff five-step review](https://claude.ai/artifact/7R56yj7n6FBAJwJBPoVLz3) (Chinese, private to the owner), four read-only agents on November 29.

This replaces the six-step Handoff of November 29 (PROGRESS entry "Handoff in six steps") for what the screens show and what the reducer allows. Saved data keeps every old field.

## 1. Juanxi's decisions (2026-11-29)

1. **Five steps, in this order:** (1) the president names the next officer; (2) the next officer reads the six school documents (since November 30, the club's reading list, §10); (3) the next officer flips the rule cards; (4) a one-on-one with the president; (5) the president confirms the handover.
2. **Fill the gaps leaves the flow.** The outgoing officer may leave a few tips for the next officer as Playbook experience answers; it never blocks the handover. The interview, questions, handbook draft, confirm and approve stay in saved data and are no longer shown or required.
3. **First 30 days leaves the flow,** with the first-week list, the day 7 and day 30 check-ins, the shadow task and the read-back. Old data stays; old saves load unchanged.
4. **75 required rule cards** (chapters c1–c6) stay required for everyone, as decided earlier on November 29.
5. **The order is enforced.** A step opens only when every earlier step is done, and the reducer checks the same rule. The president may plan the one-on-one's day early, but "We talked" is allowed only after steps 2 and 3 are done.
6. **The one-on-one has no notes and no agenda.** The president marks "We talked", then the next officer confirms. That is all.
7. **Only the president acts on steps 1, 4 and 5** (not the vice president). For the President role itself, the vice president acts as the president, or the president when no vice president holds office. The President role still goes last.

   **7a. Amendment (main-agent decision, November 30, 2026, after the independent review; to be confirmed by Juanxi).** Nobody leads their own handover. For the President role the lead is the vice president, except when the vice president is the named next officer: then the president leads steps 4 and 5. No one may name themself. For the President role's successor, the vice president may name anyone except themself, and only the president may name the vice president. `handoverLeadId(s, roleId)` keeps its signature and now reads the record's `incomingId`; `mayNameSuccessor(s, roleId, personId | null)` (new export) holds the naming rule for the reducer and the name list.
8. **Tasks move automatically.** At the handover the outgoing officer's open tasks get the next officer as owner. A task that was Not claimed becomes To do; every other status stays. No one-by-one "I've got it" claim. This supersedes decision D-2a of November 9.

   **7b. Amendment (Juanxi, November 30, 2026, after preview 21):** "The President role still goes last" is withdrawn. Each role is handed over on its own, the President role included: its step 5 opens when its own steps 1–4 are done, whatever other roles are still open. `presidentRoleWaitsFor` and `HandoverStep.waitsFor` are removed, and `handoverBlockers` no longer lists other roles. After the President handover, the new president leads the remaining roles (`handoverLeadId` reads the current holders).

## 2. Step model (Stage A, frozen): `src/lib/handoverSteps.ts`

| # | id | Actor | Done when | Opens when |
|---|---|---|---|---|
| 1 | `name` | lead | `incomingId` set (or completed) | always |
| 2 | `read` | incoming | every reading on the club's list (`handoverReadingIds`, default the six school documents; §10) in `learning[incomingId].read` (or completed) | step 1 done |
| 3 | `cards` | incoming | 75 of 75 required cards known (or completed) | steps 1–2 done |
| 4 | `meet` | both | `meeting.presidentOn` and `meeting.incomingOn` set (or completed) | steps 1–3 done |
| 5 | `handover` | lead | `completed` | steps 1–4 done (amendment 7b: the President role no longer waits for other roles) |

"lead" is `handoverLeadId(s, roleId)`. Exported functions, whose signatures must not change: `HANDOVER_STEP_IDS`, `HANDOVER_STEP_TITLES`, `handoverLeadId`, `handoverLearning`, `meetingDone`, `presidentRoleWaitsFor`, `handoverBlockers`, `handoverSteps`, `currentHandoverStep`, `handoverDoneCount`, `handoverLine`, `visibleHandoverRoleIds`, `myIncomingRoleId`. Tests: `src/test/handoverSteps.test.ts`. The old `src/lib/handoffSteps.ts` stays until W4 removes it, once nothing imports it.

## 3. Data (Stage A, done)

- `RoleHandoff.meeting?: HandoverMeeting` with `{ on?, presidentOn?, incomingOn? }` (dates as `YYYY-MM-DD`). Optional; no `SCHEMA_VERSION` change. Sanitize on load: a non-object or bad dates become absent.
- New `HandoffAction` kinds (declared in Stage A, implemented by W1): `meetPlan { roleId, on: string | null }`, `meetDone { roleId }`, `meetConfirm { roleId }`.
- Learning progress stays per person in `DemoState.learning` (unchanged, shared with Rules → Study). Not sent to the AI.

## 4. Reducer rules (W1)

- **Who:** `setIncoming`, `clearIncoming`, `startRole`, `meetPlan`, `meetDone` and `complete` require `viewerId === handoverLeadId(s, roleId)`. The vice president can no longer act on other roles' handovers (decision 7). `meetConfirm` requires `viewerId === incomingId`.
- **Naming without a season:** naming the next officer works for any role. If no record or season exists, create the role's record in the same action (no separate Start). Naming sends the next officer one notice: "You are taking over <role>. Your handover has five steps." It links to the role page.
- **meetPlan:** after step 1; a valid date not before `s.today`, or `null` to clear. The day is the person's own choice, not a computed date.
- **meetDone:** only when steps 1–3 are done (`handoverSteps(...)[3].locked === false`); sets `presidentOn: s.today`; refused when already set.
- **meetConfirm:** only after `presidentOn`; sets `incomingOn: s.today`.
- **clearIncoming:** also clears `meeting`.
- **complete:** allowed only when `handoverBlockers(s, roleId)` is empty. It no longer checks `approved` or handbook freshness. Leaving a role open (`successor: { kind: "vacant" }`, no next officer) stays a separate lead action with no step gates; the President role can never be left open.
- **Tasks:** moved tasks get `ownerId = incomingId`, `assignedOn = s.today`, `ownerVersion + 1`; `unclaimed` becomes `accepted` (To do), other statuses stay; `acceptedOn = s.today` for tasks that become To do. The notice reads "<n> open tasks from <role> are now yours." Extension requests and silence cases close as before.
- **Activity record:** `handoff.step` facts for `named`, `met` (when both confirmed) and `completed`; old `confirmed` / `approved` / `reviewed` facts stay readable. IDs only.
- **Old saves:** no mapping is needed (steps are derived). A save half-way through the six-step flow simply shows the five steps from its data; `approved` no longer matters.

## 5. Screens

**Board `/handoff` (W3).** One row per visible role: role name, outgoing → incoming avatars, a five-part bar (done parts filled, the open part outlined), one `handoverLine` text, and the lead's single action when it is theirs (Name, Plan / We talked, Confirm the handover). The bar's labels appear once above the list, not per row. No risk mark, no ring, no step dots. Rows needing the viewer come first. A next officer with one open role (`myIncomingRoleId`) opens their role page directly. Empty state as today.

**Role page `/handoff/:roleId` (W2 builds the next officer's steps 2–3 and their part of step 4; W3 builds the page frame and steps 1, 4 and 5 for the lead).** A full page, not the rail: title "<Role> handover", the outgoing → incoming line, then the five steps as a vertical list. Each step shows its number, title, state (Done, Your step, Waiting on <name>, Locked) and a one-line detail; only the current step is expanded, and done steps can be reopened read-only. After an action the page moves to the viewer's next open step and scrolls it into view. Step 2 embeds the club's readings (`ReadingList`, default the six school documents with links from `POLICY_CATALOG.sourceUrl`, "I read this" once the link was opened; §10). Step 3 embeds the card chapters (`ChapterList` and `CardDeck`, loaded lazily; buttons "Know it" / "Again"; the counts by chapter). Step 4 shows the planned day (lead: choose or clear), "We talked" for the lead, and "Confirm" for the next officer. Step 5 shows the tasks that will move and "Confirm the handover", disabled with `handoverBlockers` listed under it. After the handover, the page shows "Handed over to <name> on <date>" and the next officer's own page stays open on step 5, done.

**Outgoing officer.** The board row and the role page show one line ("<Next> is on step 3 of 5. Nothing for you to do.") and a link: "Leave tips in Playbook". The link opens Playbook's Add experience, with the role preselected if Playbook supports it; otherwise it simply opens Playbook.

**Next officer's entry (W2).** A small card on their first screen (Reminders home) while `myIncomingRoleId` is set: "You are taking over <role> · Step n of 5 · Continue". It must stay tiny or load lazily (entry budget, section 7). Also the naming notice (W1).

**Rules → Study** stays as everyone's practice page and shares the same progress. Its intro links back to the handover for a next officer.

**Rail.** The `handoff` rail kind no longer renders the six-step wizard. W4 makes any `rail.show({ kind: "handoff" })` caller navigate to `/handoff/:roleId`, and keeps the kind in the type only if something else needs it.

## 6. Work packages and file ownership

| Package | Owns | Must not change |
|---|---|---|
| W1 model and reducer | `src/data/handoff.ts`, `src/data/store.tsx` (handoff and load sanitising only), `src/data/permissions.ts` (if needed), `src/data/activity.ts` (handoff facts), notices, and unit tests for these | page components, CSS |
| W2 next officer | new `src/pages/handover/LearnSteps.tsx` (steps 2–3 and the next officer's part of step 4), `src/components/learn/*` (button labels, small props), the home card (new small component, lazy where possible), `src/pages/RulesStudy.tsx` intro link, and their tests | the board, the reducer, step 1 and step 5 |
| W3 board and role page | `src/pages/Handoff.tsx` (board), new `src/pages/handover/RolePage.tsx` (frame, steps 1, 4 lead side, 5), handoff CSS (in `src/styles.css` handoff section or a new `src/pages/handover/handover.css`), and `MeetingFinder` reuse if a day picker needs it | the reducer, the learn components |
| W4 routes, cleanup, budgets | `src/routes.ts`, `src/App.tsx` (route `/handoff/:roleId`), `src/components/rail/*` (handoff kind), `src/pages/Playbook.tsx` (entry count from `visibleHandoverRoleIds`, tip link target), removal of `src/lib/handoffSteps.ts`, `HandoffPath.tsx`, the six-step UI in `HandoffNewOfficer.tsx` (keep `firstQuestions` use only if a remaining screen needs it, otherwise update the guard test), `scripts/word-count.mjs` (measure the role page, report-only), `docs/PHASE3_DATA_DICTIONARY.md`, the guard list in `src/test/handoffStage7.test.ts`, and the e2e helpers `e2e/handoffHelpers.ts` | the reducer |

W2 and W3 meet at `RolePage.tsx`: W3 owns the file and renders `<LearnSteps step="read" | "cards" | "meetIncoming" roleId=… />` from W2's module, which it imports lazily. W2 exports exactly that component. Before W2 lands, W3 uses a placeholder that renders the step's detail line.

Every package works in its own worktree from the Stage A commit, adds regression tests for what it changes, rewrites the tests that pinned the six-step flow (without weakening what they protect), and runs `npm run lint`, `npm run build`, the affected unit tests, and the affected browser specs on desktop and mobile. Integration merges W1 → W2 → W3 → W4, then an independent read-only review, then fixes.

## 7. Constraints

- **Entry bundle:** at most 550,000 bytes (`e2e/bundle-performance.spec.ts`). At Stage A it is 546,406, so about 3.6 KB is left. Card content, the role page and the learn steps load lazily, and only `progress.ts` and `handoverSteps.ts` may join the entry.
- **Word limits:** `/handoff` is 120 visible and 120 total (`scripts/word-count.mjs`). Do not raise it; report if the board cannot fit. The role page is measured report-only.
- **Research log:** `firstQuestions` stays the only reader of the study log (`src/test/handoffStage7.test.ts`), and new handoff data files join the guard list. No typed text in logs.
- **AI:** none of the five steps calls the AI. `/api/handbook/draft` stays for old data only, or is unused.
- **Other rules:** fictional data only; the six task statuses unchanged; tokens only; motion uses transform and opacity, with reduced motion respected; 44px targets on touch; nothing hidden under the floating Ask button; no new dependency; no `SCHEMA_VERSION` change; no `main` changes.

## 8. Review fixes (F1, November 30, 2026)

The independent review of the integrated branch found 18 issues; all are fixed on top of `4c6448c`, each with a regression test (mostly `src/test/handoverReviewFixes.test.tsx`).

- **Naming notice:** the notice key no longer repeats the recipient (addNotices appends it); `noticeTo` also reads saves that carry it twice.
- **Leads:** amendment 7a above, in `handoverLeadId`, the reducer and the name list.
- **Board and role page:** a next officer is sent straight to their role page only when it is the one role they can see, and "All handovers" shows whenever they can see more. Done steps reopen read-only (readings and chapter counts, no toggles; `LearnSteps` takes an optional `readOnly`). The lead can "Start a new handover" (`startRole`) after a handover or a role left open, on the page and on their board row; the finished round, including a left-open one, goes to `handoffHistory`. Focus moves to the step's status line, or the board row's line, after Plan, a suggested day, Clear the day, We talked and Confirm the handover.
- **Words:** the President role's waiting line says "After <roles>, confirm the handover"; a role left open reads "Left open"; the next officer reads "you"; step 5 lists five moving tasks with their events and "and N more"; the card count shows once; the missing-role screen has a heading.
- **Reducer:** `meetPlan` is refused once both have confirmed, and clearing the only date removes `meeting`.
- **AI:** the snapshot's `handoff.roles` holds only the roles the viewer sees on the board, each with `roleId`, outgoing and incoming names, `completed` and `step` (the current step id). The old `confirmed` / `approved` flags are gone; learning progress and counts are never sent. Ask answers "new officer", "week one" and the Chinese word for handover with the five steps.
- **Removed dead code:** `draftPayload`, the rail's `handoff` kind and `OpenHandover`, `src/lib/learningPath.ts`, `src/lib/handoffRisk.ts` and their tests, the station types and the Ask first-week answer. The research-log guard now scans all of `src/` for imports of `firstQuestions`.

## 9. Out of scope

AI coaching, the onboarding checklist instance from Settings, the quest game, real calendar invites, real email, exporting a handbook, and changes to Playbook beyond the entry count and the tip link.

## 10. Readings (November 30, 2026)

Juanxi's request of November 30, 2026, with the main agent's decisions; implemented on `feat/handoff-five-steps` by Claude R1.

1. **Open first.** Opening a reading's link (a click, a middle click, or Enter on it) records it as opened for the viewer: `learning[personId].opened`, ids only, beside `read` and `known`, cleaned on load, reset and import, never sent to the AI. Until then its "I read this" is disabled, with "Open it first" under it (the button's `aria-describedby`). The reducer (`learnAction`, kinds `open` and `read`) holds the same rule: a reading is opened and marked read only while it is on the club's list, and only after it was opened; unmarking is always allowed, and a reading already read in an older save stays read. Done steps stay read-only. Rules → Study follows the same rule.
2. **The club's list.** `org.handoverReadings?: HandoverReading[]` (`{ id, title, url, why?, kind: "school" | "club" }`); absent means the six school documents with their catalog links, so older saves behave as before. 1–12 items; title 1–100 characters; https links only, at most 500 characters; why at most 160; ids unique; school items keep their reading id, club items get `club-<n>`, never reused. Saved whole by the store action `saveHandoverReadings` (leads only: the president or the VP; an invalid list is refused; `null` restores the school documents). First-time setup starts with the default list; Reset demo restores the seed.
3. **Settings → Onboarding → Handover readings** (lazy, in the Settings chunk; above the onboarding checklist, whose frozen-header frame is sized by what is below it): one row per reading (title link, School/Club tag, optional why) with Move up, Move down, Edit and Remove; "Add a link" (for example the club's website or handoff document) and "Restore the school documents". Each change saves at once; Edit saves on Save (Escape cancels); Undo walks back the last 30 saved versions made there.
4. **Counts use the club's list.** `handoverLearning` and `handoverBlockers` count read ids on the current list ("n of m read"); the reducer's complete gate uses `handoverLearning`, so it agrees with the blockers (tests compare them across states, custom lists included). A reading added during a handover in progress opens step 2 again; a completed handover stays completed. Read ids that left the list stay saved but do not count. A chapter's "read first" hint shows only while its school document is on the list. Step 2's title is now "Read the documents". `handoverReadingIds(s)` is a new export of `src/lib/handoverSteps.ts`; the frozen signatures are unchanged. The titles and links of the default list live in the page-only `src/data/learning/readingList.ts`; the entry chunk has the ids and checks only (`src/data/learning/readings.ts`).
5. **Privacy.** Club-written titles and addresses never reach the research log (fixed `data-log-name`s, `data-log-href="omit"` on their links; `saveHandoverReadings` logs ids, kinds and counts) or the AI (`src/lib/aiContext.ts` sends no club links, so `handoverReadings` is left out entirely). See `docs/PHASE3_DATA_DICTIONARY.md`.

