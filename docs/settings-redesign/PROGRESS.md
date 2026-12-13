# Settings redesign: handoff and progress

This file lets any new AI session (or person) pick the Settings redesign up without the original conversation. Keep it current after each wave. Last updated: **2026-12-06 (America/Phoenix). Round 3 is verified on the work branch through `ce1249eb`. See the [round 3 record](ACCEPTANCE_ROUND_3.md) for the approved fixes and hosted import requirements.**

Read first, in this order: `AGENTS.md`, `CLAUDE.md`, this file, `docs/settings-redesign/DECISIONS.md` (it overrides everything else, including `REVIEW.md` and the prototypes), then the `REVIEW.md` sections named below.

## Preview 24 fix queue (from 2026-12-11)

Juanxi is testing Preview 24 (branch `fix/batch1-pre-study-fixes`, PR #24) and sends issues one at a time. One Claude thread owns this queue and is the only writer to that branch; pushes of fixes are authorized, and test-fix commits continue until the GitHub checks are green. Before starting an item, compare its files with the items in progress below; items that share a file are done in one pass, and only items with no shared file run in parallel.

| # | Item | Files | Status |
|---|---|---|---|
| 1 | Give points: one focus ring on the To field; panel kept inside the rail (a long "Also tell" option widened the grid column); an off Send explains itself (hover card with the reason, a press turns the reason red with one shake, count reads `n / 10` until the minimum) | `src/components/cheers/GiveCheer.tsx`, `src/styles/ch-01-cheers.css`, `src/test/cheersUi.test.tsx`, `src/server/handler.test.ts`, `e2e/cheers.spec.ts` | Pushed (6274591), checks green |
| 2 | New event form and event workflow (separate thread, owns the new-event form, the workflow and template engine, the at-risk logic and the Settings Workflow editor). Wait notes and Team leads fold into closed sections; Team leads offer every named officer, with "(not joined yet)" for officers who have not finished joining (defaults stay seated officers); Settings and the New event form say when Settings shows an unsaved draft that new events do not use; an event from a deadline-group workflow draws the Settings Milestones view; targets before the creation day are spread over the time left instead of all landing on it; the forecast counts the winter break as working time for owned tasks; an unowned task is at most yellow; a close task that only starts early is a warning, not a branch error; banner grammar fixed. Dec 12 follow-up: every saved-template event draws the Settings Milestones view, also a version saved before deadline groups (shown with the default groups, as Settings shows it); done tasks are green; the legend sits above the chart; the event says when Settings has a newer saved version or unsaved changes | `src/components/rail/PlanForm.tsx`, `src/components/rail/WorkflowTemplatePicker.tsx`, `src/components/workflowLibrary/WorkflowLibrary.tsx`, `src/components/flow/MilestoneExecutionChart.tsx`, `src/components/flow/DeadlineExecutionView.tsx`, `src/components/flow/milestoneExecution.css`, `src/styles/fb-05-create.css`, `src/data/teamTaskOwner.ts`, `src/data/teamLeads.ts`, `src/data/workflowTemplates.ts`, `src/engine/schedule.ts`, `src/engine/forecast.ts`, tests beside them, `src/test/shortLeadAtRisk.test.ts`, `src/test/templateRunChart.test.tsx` and the event-chart checks in `e2e/workflow-builder.spec.ts`, `e2e/workflow-milestones.spec.ts` and `e2e/workflow-preset-teams.spec.ts`. Dec 12 (2): deadline groups not due yet start folded; the current window and the next group stay open (`openDeadlineGroups`). | Done, pushing. Task dates and the forecast changed (schedule.ts, forecast.ts): the Reminders thread reads both |
| 3 | Tasks page: "+ New task" opens its form in Details on the right, like "+ New event", instead of above the table. Add and Cancel close Details and give focus back to the button; the page keeps the notice with Undo and the email question | `src/pages/Tasks.tsx`, `src/components/rail/NewTaskDetail.tsx` (new), `src/components/rail/newTaskDetail.css` (new), `src/pages/Tasks.newTask.test.tsx` (new); shared, small additions: `src/components/rail/Rail.tsx` and `src/components/rail/RailContext.tsx` (one `newTask` kind) | Pushed with Juanxi's yes (3f1d383). Follow-up: the entry chunk had been 93 bytes under the 550 000 byte per-chunk budget in `e2e/bundle-performance.spec.ts`, and the new Details kind tipped it over (550 201); the Details body moved from `Rail.tsx` into a lazily loaded `src/components/rail/DetailView.tsx`, so the entry chunk is about 544 400 bytes |
| R | Reminders thread (own Claude thread, 2026-12-11): a deleted task's "Review the handover" follow-up now goes with it (deleteEvent with Undo, removeEventStep, any reducer change, server and local load sweep stored leftovers); "Keep an eye on" hidden while empty; orange "Needs you now" light; Details inbox actions (Mark as read or unread, auto read after 5 s, Archive, Snooze, Open in Plan as bordered buttons) and arrow keys. Archive and Snooze stay in this browser. | `src/data/followupLinks.ts` (new), `src/data/store.tsx` (2 lines: coreReducer sweep, `normalizeLoadedDemo`), `src/data/eventLifecycle.ts` (deleteEvent), `src/server/core.ts` (load sweep), `src/reminders/board.ts`, `src/reminders/seen.ts`, `src/reminders/BoardItemDetail.tsx`, `src/reminders/board.css`, `src/pages/Today.tsx` (reminder centre only), `src/pages/Today.reminders.test.tsx`, `src/test/followupLinks.test.ts` (new) | Pushed with Juanxi's yes (Dec 11, 9 pm); the live code removes 43 leftover follow-ups from the hosted test club on its next write |
| R2 | Reminders plan A (Juanxi picked it 2026-12-11): a light with more than 12 task tiles across two or more events shows one tile per event (counts by kind, unread count); one event opens at a time to list its tasks; emails never group | `src/reminders/board.ts` (`scope`, `groupByScope`, `GROUP_AT`), `src/reminders/TrafficBoard.tsx`, `src/reminders/board.css`, `src/reminders/board.test.ts`, `src/pages/Today.reminders.test.tsx` | Pushing |
| R3 | Reminders thread, task timing (Juanxi 2026-12-12, DECISIONS §16; replaces the first version of this row, which moved a member's own Due): My preferences › Schedule has "Remind me to start this many working days early" (0 to 10, `Person.daysEarly`, default 0) and "My daily reminder email arrives" (morning or evening, stored in the existing `Person.remindAt` that onboarding sets). The extra days move only the owner's latest start, in every view; the due date never moves, and no member preference changes the forecast. Removed: the planning buffer in Settings › Reminders with its rule and "Aim to finish" / "Planning target" lines; the old personal buffer, its adaptive part and the latest-start reminder delay no longer affect dates (still stored). Default reminders are created (fresh for two days) / latest start / due if unfinished; a club still on the old four-reminder default reads as the new one. `clubBufferBusinessDays` is unchanged. | `src/engine/schedule.ts`, `src/engine/forecast.ts`, `src/lib/ownDates.ts`, `src/reminders/timing.ts`, `src/reminders/engine.ts`, `src/reminders/facts.ts`, `src/components/settings/MySchedule.tsx`, `MyPreferencesForm.tsx`, `ReminderSettings.tsx`, `src/components/TaskDetail.tsx`, `src/pages/Tasks.tsx`, `src/data/settings.ts`, `src/data/types.ts`, `src/test/olderRemindersFixture.ts` (new), tests, `docs/feedback-fix/CALIBRATION_REPORT.md` (regenerated), e2e specs | Merged with R6 on `wt/reminder-review` after senior review; not pushed |
| R4 | Reminders thread, server task links (demo-leftover audit, 2026-12-12): a reminder email's task link now saves on the server for the signed-in person it was sent to (`taskAccessAction` and link-authorized `saveTaskWork`/`updateTaskTarget` are checked in `applyForPerson`, refused for any other account; the older `?token=` link stays refused and its page points to Tasks). The "Local demo" lines show only in the local demo; on the server an unavailable link says to sign in with the account the email went to. | `src/server/core.ts`, `src/server/contract.ts`, `src/server/taskLinks.test.ts` (new), `src/reminders/SingleTaskPage.tsx` and its test, `src/pages/Officer.tsx` | Local, not pushed |
| R5 | Reminders thread, board marks per account (demo-leftover audit, 2026-12-12): read, archived and snoozed tiles move from this browser's storage into the club data under each person's id (`state.reminderMarks`, action `reminderMark`, `src/reminders/marks.ts`), so they follow the account to any browser. The server applies them for the signed-in person and `memberView` sends each member only their own; no table change. Replaces "Archive and Snooze stay in this browser" in row R. | `src/reminders/marks.ts` (new) and its test, `src/reminders/seen.ts`, `src/reminders/BoardItemDetail.tsx`, `src/data/types.ts` (one field), `src/data/store.tsx` (action, one reducer case, skip the reminder recheck), `src/server/memberView.ts` (one line) | Local, not pushed |
| R6 | Reminders thread, real daily reminder email (Juanxi 2026-12-12): a scheduled server job (`PLATYPUS_REMINDER_EMAIL=on`, every 15 minutes) sends each person at most one reminder email per club day through Resend, at 8:00 or 18:00 club time (`Person.remindAt`), holding what the engine's person digest has ready for them, one task-link per task. Sends only to a real People and Teams address (not empty, not example.* / .test / .invalid / .localhost); otherwise records Not sent with the reason. Review mode: Send approves and queues; the job sends at the person's time or on the next run if it has passed. Simulation wording removed in the signed-in build (Send / Queued / Sent / Not sent); old `simulated` records still load; the demo build says it does not send. Browsers can no longer record automatic reminders on the server. Shares the assignment email's allowlist, daily cap and subject prefix. Preview and production share one database, so with `PLATYPUS_MAIL_ALLOWLIST` set (Preview) the job and its database functions handle only test clubs and mail only listed addresses, and without it (production) only the other clubs; the cap counts each side's own sends. On a Deploy Preview the job runs only with Netlify's Run now. The "task created" line is skipped when the owner already had the real assignment email for that assignment. Rule: `docs/reminders/DAILY_EMAIL.md`. Migration `20261212020000_reminder_email_delivery.sql` not applied. | `src/reminders/dailyEmail.ts` (new), `src/server/dailyReminders.ts` (new), `netlify/lib/reminderEmail.mts` (new), `netlify/functions/reminder-email.mts` (new), `netlify/lib/assignmentEmail.mts` (export `sendEmail`), `supabase/migrations/20261212020000_reminder_email_delivery.sql` (new), `src/reminders/contracts.ts`, `runtime.ts`, `engine.ts` (outcome label only), `centre.ts`, `board.ts`, `PersonRow.tsx`, `ReminderComposer.tsx`, `BoardItemDetail.tsx`, `DigestPanel.tsx`, `YourReminders.tsx`, `useAutomaticReminders.ts`, `src/data/store.tsx`, `src/data/reminderMode.ts`, `src/components/settings/ReminderSettings.tsx` (wording), `src/pages/Today.tsx`, `src/server/core.ts`, `src/server/reminderEmail.test.ts` (new), updated unit tests and reminder e2e specs (not run); review fixes in `src/server/memberView.ts`, `src/reminders/facts.ts`, `src/data/settings.ts`, `src/components/settings/MySchedule.tsx` | Merged with R3 on `wt/reminder-review` after senior review; migration not applied; not pushed |

Findings: Send was off because the note had fewer than 10 characters, not because of the database. A 10+ character cheer saves through the club API (`handler.test.ts`, "Give points through the club API"). The hosted database has only the five migrations up to `20261205010000_one_club_per_account`; the Preview uses the legacy `save_club` path, which is the same write that other actions use.

### Other writers to this branch

- Resend assignment email (Claude thread "Resend for Platypus", 2026-12-11): `netlify/lib/assignmentEmail.mts`, `netlify/functions/assignment-email.mts`, `src/server/assignmentEmail.test.ts`, `docs/server-migration/ASSIGNMENT_EMAIL.md`, `supabase/migrations/20261212010000_assignment_email_details.sql`. It rebases before each push and touches no other thread's files.

- Feature tour (Claude thread "Platypus onboarding animation", 2026-12-12): a ten-slide animated tour that introduces every page. It opens once per browser on the first visit (never in automated browsers or unit tests), from "Take the tour" under Settings in the side navigation, or from a link with `?tour=1`. Owns `src/components/tour/*`, `src/styles/tr-01-feature-tour.css`, `src/test/featureTour.test.tsx` and `e2e/feature-tour.spec.ts`; one line in `src/components/chrome/SideNav.tsx` (the button, which also loads the tour lazily; Layout is untouched) and `src/styles/index.css` (import), and the `tr-` pattern in `.stylelintrc.json`. When a page is added or renamed, update `src/components/tour/tourSlides.ts` (a unit test fails if a navigation page has no slide).

### Parallel Playbook thread (from 2026-12-11)

A second Claude thread works on the Playbook community library and the preset ASU Playbook on the same branch. It pulls and rebases before every push and never force-pushes. It owns these files; the fix queue above does not edit them without asking:

- `src/data/community.ts`, `src/data/asuPlaybook.ts`, `src/data/playbook.ts` (community fields), `src/lib/playbookMatch.ts`
- `src/pages/Playbook.tsx`, `src/components/playbook/*` (including `CommunityRow.tsx`, `PlaybookImport.tsx`, `PlaybookDetail.tsx`)
- `src/styles/pb-05-community.css`, `src/test/playbookCommunity.test.tsx`, `docs/settings-redesign/PLAYBOOK_IMPORT.md`

Server side (2026-12-12, approved by Juanxi): `supabase/migrations/20261212000000_playbook_community.sql` adds `playbook_community` (submitted answers with pending, approved or declined status) and `community_admins` (reviewers, added by hand; Juanxi's account only for now). Both are applied to the hosted database. Every read and write goes through `/api/club/playbook-community`. The thread also owns:

- `src/server/community/*`, `netlify/functions/playbook-community.mts`, `netlify/lib/playbookCommunityStorage.mts`, `src/server/client/playbookCommunity.ts`
- `src/components/playbook/useCommunity.ts`, `src/components/playbook/CommunityReview.tsx`, `src/test/playbookCommunityServer.test.tsx`
- small additions in `src/server/client/api.ts`, `src/server/session.ts`, `src/server/client/ServerRoot.tsx` and `src/server/client/Workspace.tsx` (the `playbookCommunity` client only)

## Where things are

| Thing | Value |
|---|---|
| Repository | `juanxiwu2005/platypus-officer-hub` |
| Work branch | `claude/bold-mendel-5muso7` (all waves merge here with `--no-ff`) |
| Preview branch | `fix/batch1-pre-study-fixes` = Preview 24, PR #24. Juanxi authorized a direct fast-forward for acceptance round 1 after verification. |
| `main` | Never change, push to, merge or deploy without Juanxi's explicit approval. |
| Supabase project | `wfdmptwilszjuzcvtkvu` |
| Netlify site id | `3b5c991b-bb7c-417e-bb54-76379fc3f596` |
| Prototypes | `docs/settings-redesign/prototypes/<area>/index.html` (links in `README.md`) |
| Decisions | `docs/settings-redesign/DECISIONS.md` (§11 = Juanxi's answers, all binding) |
| Main progress log | `docs/PROGRESS.md` (newest entry on top) |

## The six-stage plan (approved by Juanxi on 2026-12-04)

| Stage | What | Status |
|---|---|---|
| 1 | Prototypes updated to `DECISIONS.md` (kit, me, start, permissions, reminders, workflow, onboarding, people) | **Done** |
| 2 | New officers matrix prototype inside People & teams; Juanxi reviews; 10 new questions answered (§11 items 10–19) | **Done** |
| 3 | App wave 1: A1 test tools, A2 permissions, A3 one club per account, A4 route-dependency cleanup, A5 new-event bug batch | **Done**, on Preview 24, CI green at `d673f9e` |
| 4 | App wave 2: B1 teams into People & teams, B2 reminders timeline, B3 navigation + Start here + Club profile + My preferences | Published to Preview 24 |
| 5 | App wave 3: C1 New officers matrix, C2 event workflows, C3 two left-over decisions (§11.14, §11.18) | Published to Preview 24 with wave 2 |
| 6 | Full checks, CI on Preview 24, Juanxi's acceptance, then ask him about `main` | CI green on `7784d38`; acceptance round 1 done 2026-12-06 with 23 changes (`DECISIONS.md` §13) |
| 6a | Acceptance round 1 fixes: People, Onboarding, bundled permissions, reminders, Playbook, Milestones and Lanes | Implemented in separate worktrees, independently reviewed, and verified for the authorized Preview 24 update. |

## What is done

### Wave 1 (Preview 24, accepted by CI)
- **A1 test tools** (DECISIONS §10): Test pill in the top bar (View as, Reset demo data, Start fresh club, Move clock). Server endpoints `POST /api/club/test/{reset,fresh,clock}` gated by env `PLATYPUS_TEST_TOOLS=on`, `clubs.is_test` and the president seat.
- **A2 permissions** (§1.1, §5): `org.settings.permissions` map read by `can()`; only the president seat can save permissions; no presets; "Reset to recommended".
- **A3 one club per account** (§3d): server refuses a second club; ADR `docs/adr/0001-one-club-per-account.md`.
- **A4 route dependencies** (§1.4): `src/data/routeDependencyCleanup.ts`.
- **A5 new-event batch** (§11.5): no copied sample officers, unclaimed seats not accepted, funding question on the money chain, no past dates, "General event" template.
- CI fixes after the first Preview 24 run (e2e helpers, test tools seat labels, phone widths).

### Outside the code (done on 2026-12-05)
- Supabase: rolled-back dry run, then applied migrations `test_tools` (`supabase/migrations/20261205000000_test_tools.sql`) and `one_club_per_account` (`20261205010000_one_club_per_account.sql`).
- Netlify: `PLATYPUS_TEST_TOOLS=on` for **Deploy Previews only** was added by Juanxi himself (the tool got a 403; do not route around it). It takes effect on the next preview build.
- Juanxi's club "Student Entrepreneurship Organization" (`b63d4f56-bc8d-4543-ad53-6a49af1a2f14`) is marked `is_test = true`, as he asked.

### Wave 2 (merged into the work branch)
- **B1 teams** (§1.2, §4, §11.6, §11.17, REVIEW §3), branch `feat/settings-teams`: the Chart is the main People & teams view; teams are edited there (rename, colour, lead, roles, delete with a move dialog and Undo). `WorkflowTeams.tsx` deleted; the Event workflows tab links to People & teams. `deleteTeam` checks only current versions and saves a version first. One `defaultTeamFor`; browser and server migrate teams alike (`withWorkflowTeams`). Events show teams' current names. Stored keys `org.workflowTeams` / `org.workflowRoleTeams` unchanged.
- **B2 reminders** (§1.3, §7, §11.1, §11.12, §11.13, REVIEW §2), branch `feat/settings-reminders`: two sending modes only (old values migrate to "I review, then Platypus sends"); `ReminderTimelineEditor.tsx` with draggable, keyboard and number-field handles; check-in counts from the club deadline; Overdue is a setting; "Suggest a cover" in recovery; reminder sending and reassignment use `can(…, "reminders.edit")`.
- **B3 navigation, Start here, Club profile, My preferences** (§2, §3, §9, §11.4, §11.11, §11.19, REVIEW §7), branch `feat/settings-start-me`: three tab groups with new labels (ids unchanged, old links still work); Start here is the first tab; Goals and "Start a new club" hidden (data kept); My preferences without officer-message channel, Busy weeks and Reminder time (data kept); Calendar sync open at the top; the calendar link is stored on the person (`Person.calendarLink`, action `saveCalendarLink`) so it follows the account in server mode; busy weeks no longer used in scheduling (`BUSY_WEEKS_IN_SCHEDULING=false`).
- Decision records added to the top of `docs/PRODUCT_PLAN.md` (December 5 block).

### Wave 3 (merged into the work branch)
- **C1 New officers** (§2d, §8, REVIEW §8), branch `feat/settings-new-officers`: the role × item matrix is the editor again (sticky item column and header, team-colour dots, rows grouped by "When", 32 px checkboxes, column/row toggles with Undo, inline add/rename/delete with Undo, one role at a time on phones). Handover readings sit above it, always open. It is the third view of People & teams (`?view=officers`); the "Onboarding & handover" tab is gone and `?tab=onboarding` opens New officers. Drag reorder, "Paste a list" and module editing were removed (`checklistParse.ts` is now unused). No stored shape changed.
- **C2 Event workflows** (§6, §11.15, REVIEW §4), branch `feat/settings-workflow`: a new task in a team's row is owned by the team lead (else first role, with "No lead set"); "Waits for" is a type-to-search combobox that disables loops and later-due tasks; Connect on canvas fixed; "Paste tasks" replaces Quick entry (asks for team and deadline, adds no dependencies); one selection at a time; side panel in the agreed order; "Usually lasts" in the template header; save hint; conditions "Always" / "Only if …"; dead code removed (`timeline.ts`, `routing.ts`, `milestoneLayout.ts`, `taskLabel.ts`, parts of `model.ts`). No stored shape changed.
- **C3 left-overs**, branch `feat/settings-followups`: §11.18 a note per open handover in New officers with "N changes not in that copy" and an "Update <first name>'s copy too" button (action `checklistCopyUpdate`, needs `onboarding.edit`, keeps ticks, Undo); §11.14 the New event form asks "Event lasts: 1 day / 2 days", defaulting to the template's "Usually lasts" (`ChangeSet.formInputs.eventDays`, optional).

## Juanxi's decisions so far

All recorded in `DECISIONS.md` §1–§11. In short:
- §11 items 1–9 (approved 2026-12-05): silence days count from the deadline; remove all permission presets; no third workflow point; hide Busy weeks and stop using them, keep data; fix the new-event bugs as one batch; preset teams deletable after moving; Supabase changes allowed after a rolled-back dry run; `PLATYPUS_TEST_TOOLS` for deploy previews only; each accepted wave is fast-forwarded into Preview 24, no per-area PRs, never `main` without approval.
- §11 items 10–19: permissions stay president-only; "Review reported AI answers" stays in Playbook; hand-made tasks get no club deadline; "Suggest a cover" in recovery; ask event length at creation; task conditions are "Always" / "Only if …"; Plan-page task board deferred; deleting a team saves a workflow version first; "Update Jordan's copy too" is a button, never silent; Reminder time removed from My preferences, value kept.
- Working rules from the conversation: reply to Juanxi in plain Chinese (he is not a programmer); repository text in English; ask before every push to Preview 24; save Netlify credits (no extra PRs or previews).

## Stage 6c: acceptance round 3

Juanxi approved the [round 3 record](ACCEPTANCE_ROUND_3.md) and the direct Preview 24 update upon verification. The round covers People & teams connectors, an expandable Onboarding flow, Tips permissions, grouped workflows and conditions, version management, and the reminder timeline. The Playbook adds member submissions, review by the current President, private source archival, and publication withdrawal.

A dedicated senior worktree reviewed the integrated interface, migration and server paths. Regression fixes protect current-event versions, keep authored and live prerequisites, route People lines to their rendered cards, preserve import editor focus, and make simultaneous publications converge or conflict explicitly. The protected-preview worker dispatch also passed retry and replay checks. A follow-up corrected Lanes title wrapping on Linux and added a narrow-label regression for both browser projects.

The [main progress log](../PROGRESS.md) records the verified work-branch revision and check counts. The [Playbook import deployment record](PLAYBOOK_IMPORT.md) lists the hosted activation requirements.

## What is left

### Stage 6b: acceptance round 2

Juanxi approved [the round 2 plan](ACCEPTANCE_ROUND_2_PLAN.md) and the additions recorded in [DECISIONS §14](DECISIONS.md). Implementation starts from Preview 24 at `ef40e2f3` and the plan at `5c510d9e`. The integration includes separately reviewed worktrees for handover and onboarding, People and Settings, workflows, and reminder browser verification.

- The current President owns the private review for each completed club handover. Onboarding displays all five steps with previews and a direct route to Handoff.
- The chart connects reporting lines to their roles and protects the President's team. Vice President seats are identified. Permission controls reflect the current Settings modules and keep historical partial grants until an explicit decision. New workflow tasks using a team default resolve the eligible event lead, then the club lead, then a staffed team role.
- Milestones and Lanes share the one- to three-day calendar, including fixed task groups for event days. Removing an occupied group requires a destination and reviews changed dates. Custom conditions are authored in the template and carry to its event form. Existing activity task membership remains stable when event facts or unrelated workflow fields change.
- Reminders use calendar offsets and a separate working-day planning buffer. The chart reflects the viewer's latest-start reminder delay. A due-day reminder can cover the delayed latest-start reminder once for the assignment. The server confirms automatic activation using its clock and checks the generation and 30-second window before recording. Preview automatic delivery is simulated. Manual mode can open a draft and record sending explicitly.
- Playbook reports wait for the server in signed-in mode and retain history after an answer is removed. Only eligible reviewers clear the pending indicators. The mobile indicator stays within the navigation viewport. About Me uses the same profile record as People, with Calendar sync below Schedule and a compact Appearance select.

Independent review checked activation and replay, team lead eligibility and preview counts, live-event inclusion and condition scope, and reminder date boundaries. The application keeps the current Supabase schema. A preview worker, external delivery, and real-account hosted acceptance have separate verification scope.

**Local verification on `89ec4024`.** Lint, production build, Netlify type-check, and page word budgets passed. Vitest passed 2,995 tests in 238 files. Desktop and mobile Playwright covered 1,196 applicable cases with 96 project skips. One desktop assertion still expected the former task-note disclosure; its replacement exercises the active Settings disclosure and passed on both projects. Authentication was exercised against the real club handler with an in-memory database. Juanxi approved a direct update to [Preview 24](https://github.com/juanxiwu2005/platypus-officer-hub/pull/24).

### PR #24 CI is green (done 2026-12-05)
Waves 2 and 3 went to Preview 24 with Juanxi's yes, then four rounds of authorized test fixes brought the checks to green. Every check on `7784d38` passed: 6 e2e shards, `e2e-result`, `check`, `language`. Fixes beyond spec updates: the Permissions rule column has a fixed width with scroll padding; New officers role headers and team chips put a space between name and count so the accessible name contains the visible text; `?tab=onboarding` redirects to People › Officers; the role card's team menu is placed before it takes focus, focuses without scrolling, and follows its button when the page or the chart scrolls (it closes once the button is out of sight).

Follow-up: at 1440 px the docked Ask rail (380 px) leaves the New officers matrix narrower than its content, so the frame scrolls sideways there.

### Stage 6a: acceptance round 1
Codex integrated the People, Onboarding and Workflow worktrees with Permissions, Reminders and Playbook changes from `1c9dd20`. Independent review commits `b847048a` and `6cb1f1c7` preserve explicit grants and live-event prerequisites, fix Undo of an unset reminder mode, route president handover around vacant vice president seats, and wire the authenticated event editor through the shared reducer with school-rule validation.

Final application and test revision: `fb9b3f20`. Lint, build, Netlify type-check and page word budgets passed. Vitest passed 2,981 tests in 238 files. Playwright passed 1,192 desktop/mobile tests, with 96 project skips. The release target is [Preview 24](https://github.com/juanxiwu2005/platypus-officer-hub/pull/24).

The Onboarding list replaces the 1440 px scrolling matrix. Deadline lane order controls affect the current editor, while task moves update the shared workflow. Vice president designation changes the existing internal role function, so a legacy workflow without explicit task owners can resolve its fallback owner differently. The acceptance changes keep the existing Supabase schema. Thesis backup sync is pending.

### Known follow-ups (not yet decided or not yet done)
- Funding question on new events is unticked by default (ask Juanxi if that is right).
- `club_backups` rows are never pruned.
- Old events keep the old step titles (events keep their snapshot).
- Member onboarding's Reminders screen still asks for a channel and a time.
- `src/reminders/draft.ts` still holds unused Gmail draft code; `silenceProtocol` day values are unused; `completeSetup` resets the reminder timeline.
- On the older workflow canvas, pasted tasks still follow the team's route order. Owners are filled from the club's current team leads, also in an event's own copy.
- When a handover copy is updated, a ticked item the club checklist dropped stays in the copy (a tick is a record).
- Some code comments still say "Settings → Onboarding".
- "Team lead overrides the owner role" kept as decided on Nov 28; a team's lead now sets the default event lead.
- Onboarding setup still says "work groups" (should say "Team", §1.2).
- Old localStorage calendar-link keys stay until the officer saves the link again.

## How to verify

In the main checkout (`/home/claude/platypus-officer-hub` in the original session; any clone works):

```
npm run lint
npm run build
npm run typecheck:netlify
CI=1 npx vitest run
```

e2e (`npx playwright test`) and `npm run words` use Playwright browsers locally and in GitHub CI on PR #24.

Commit format: `[Settings][Claude] <summary>`, a blank line, then the co-author line. Sub-agents work in git worktrees (`git worktree add -b feat/settings-<area> /path <base>`) with a `node_modules` symlink, and never edit `docs/PROGRESS.md`, `docs/PRODUCT_PLAN.md`, Supabase or Netlify; the lead merges and writes the records. The shared sub-agent brief used so far is copied below.

## Ready-to-paste prompt for a new AI session

```
You are continuing the Platypus Settings redesign for Juanxi (not a programmer; reply to him in plain Chinese; all repository text in English).
Repository: juanxiwu2005/platypus-officer-hub, work branch claude/bold-mendel-5muso7.
First read AGENTS.md, CLAUDE.md, docs/settings-redesign/PROGRESS.md (this handoff file), and docs/settings-redesign/DECISIONS.md (it overrides everything else).
Continue from the first unfinished step under "What is left" in PROGRESS.md.
Rules: production changes require Juanxi's explicit approval. Follow the release authorization in the latest decision record before pushing to fix/batch1-pre-study-fixes (Preview 24, PR #24). Use fictional data and deterministic dates. Run lint, build, typecheck:netlify, vitest and the relevant browser checks. Update docs/settings-redesign/PROGRESS.md and docs/PROGRESS.md after each wave.
```

## Sub-agent brief used for the app waves

Each sub-agent got this common brief plus an area-specific task (area, sources, what to do, files not to touch):

- Work only in your own worktree and branch; `node_modules` is a symlink, never install.
- Read `AGENTS.md`, `DECISIONS.md` (overrides all), the named `REVIEW.md` sections, `docs/DESIGN_TOKENS.md`, the named prototype, and the code before editing.
- English only; "Team" for groups of roles; fictional data; deterministic dates; preserve stored data with migrations in both the browser load path and the server path (`applyForPerson` in `src/server/core.ts`), with tests.
- Interface rules from `AGENTS.md` §6: tokens only, reduced motion, no `transition: all`, no `!important`, keyboard access, 32 px targets.
- Checks: lint, build, typecheck:netlify, vitest (full once at the end). Update e2e specs for changed flows and say they were not run.
- Report under 300 words: changes by section, migrations and tests, check totals, e2e specs touched, files outside the area, risks, final commit.
