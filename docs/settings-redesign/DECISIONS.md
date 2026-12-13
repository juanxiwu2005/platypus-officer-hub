# Settings redesign: decisions (2026-12-05)

Juanxi reviewed the nine prototypes and gave these decisions in Chinese on 2026-12-05. Each item gives his words, translated as faithfully as possible, followed by the change it requires.

**This file overrides the prototypes and `REVIEW.md` wherever they disagree.** The open questions were answered on 2026-12-05 (§11). If a new question blocks your work, ask Juanxi; do not guess.

> **December 7, 2026 · Juanxi:** Hide the calendar-link import in Preview 24. Google Calendar and iCloud use the same importer, so My preferences hides the shared control. Start here treats personal preferences as optional. Existing calendar data is retained and Meeting time still supports manual availability. This supersedes §9c for the current Preview.

## Contents

- §1 Cross-cutting decisions
- §2 Start here
- §3 Club profile
- §4 People & teams
- §5 Permissions
- §6 Event workflows
- §7 Reminders
- §8 New officers
- §9 My preferences
- §10 Testing tools
- §11 Answers to the open questions
- §12 Order of work
- §13 Acceptance round 1 (Juanxi, 2026-12-06)
- §14 Preview 24 acceptance round 2 feedback (Juanxi, 2026-12-06)
- §15 Preview 24 acceptance round 3 (Juanxi, 2026-12-06)
- §16 Task timing and default reminders (Juanxi, 2026-12-12)

Each section lists Juanxi's decision and the changes it requires. "Prototype" means `prototypes/<folder>/index.html`. "App" means the React code under `src/`.

---

## §1 Cross-cutting decisions

### 1.1 Only the president can change the Permissions page

**Decision:** approved. The ability to change permissions is not itself a permission that can be granted.

- **Prototype:** the "Permissions" right is not a row in the matrix. Other officers see the page read-only, with a line saying who can change it.
- **App:**
  - Gate `setPermissions` / `saveSettings({permissions})` on the president seat in the reducer, so the server follows automatically through `applyForPerson`.
  - Do not route this check through `can()`, so that nobody can grant it away.

### 1.2 Call it "Team" everywhere

**Decision:** approved. Use one word for the group of roles that owns work: **Team**.

- Do not use "group", "lane", "department" or "workflow team" in the UI.
- Code identifiers such as `workflowTeams` can stay until a planned rename. Rename them in the same change as the teams move (§4), not separately.

### 1.3 Silence days: count from the deadline instead of from the last update

**Decision:** approved on 2026-12-05 (§11.1): count from the deadline.

- Today the silence protocol fires on days 7, 8 and 10 after the last update (see `REVIEW.md` §2).
- The proposal is to count from the task's deadline, so that the reminder timeline (§7) reads as one line.
- Confirmed (§11.1). This changes study behaviour, so the app change needs a decision record in `docs/PRODUCT_PLAN.md` or `docs/PROGRESS.md`.

### 1.4 Clean up dependencies that the old route generated

**Decision:** approved.

- Adopting deadline groups turned old route links into explicit `dependsOn` edges (`deadlineGroups.ts:64-89`, see `REVIEW.md` §4).
- Write a one-time migration that removes `dependsOn` edges that came only from the old route and were never edited by a person. Keep the edges a person added.
- Run the migration in both the reducer path and the server path.
- Add a test that shows a template from before the migration loses only the route-derived edges.

---

## §2 Start here (`start/`)

| # | Decision | Change |
|---|---|---|
| 2a | Keep the Start here page. | Keep the setup path cards. |
| 2b | Remove the whole "Where did it go?" block. | Delete the `#h-map` section and its table, and the note bullet ③ about it. |
| 2c | My preferences belongs in the setup path. | Add My preferences as a card in the setup path, after the club-wide cards, with its own done state (for example, calendar connected). |
| 2d | New officers belongs inside People & teams. | Remove New officers from the "Also here" card and from the Settings navigation group "How work runs". It becomes a section or view of People & teams (§4, §8). |

**Result:**

- Remove the "Also here" card (`#h-also`): both items now have a home.
- Change the navigation `NAV` in `kit.js` to match:
  - Your club: Start here, Club profile, People & teams, Permissions
  - How work runs: Event workflows, Reminders
  - Just you: My preferences
  - Testing moves out of the navigation (§10).

## §3 Club profile (`start/`, club section)

| # | Decision | Change |
|---|---|---|
| 3a | Overall fine. | No layout change. |
| 3b | Hide Goals for now; they are not used yet. | Remove the Goals editor from the page. Keep the data field in the store; do not delete data. Do not show Goals anywhere in Settings. Ask can keep reading stored goals. |
| 3c | Do not build "Start a new club". It certainly does not belong in Club profile: you are looking at this club, so why start a new one? | Delete the "Start a new club" row and its modal from the prototype. In the app, do not add it to Club profile. If a fresh club is needed for testing, that is a testing tool (§10). |
| 3d | Assume one member, one account, can join only one club. Different clubs' permissions come later. Plan the data and data structures for the long term. | See "Data model" below. |

**Data model (3d):**

1. Keep one club per account in the product now.
   - On sign-up or invite acceptance, refuse to attach an account to a second club, with a clear message.
   - The server enforces this in `/api/club/*` membership, not only the UI.
2. Plan the schema so multi-club support is an additive change later:
   - Membership stays a separate `club_members(club_id, person_id, seat, …)` table, not a `club_id` column on the person.
   - Every club-owned row carries `club_id`.
   - Permissions are stored per club (`org.settings.permissions`), never per account.
   - A uniqueness constraint on `club_members.person_id` gives the one-club rule today. Dropping that constraint is the future migration.
3. Write this as a short decision record (ADR style) in `docs/`, linked from `PRODUCT_PLAN.md`, so later work does not assume either "always one club" or "already multi-club".

## §4 People & teams (`people/`)

**Decision:** the new Teams tab is not intuitive and is confusing. Use our Chart directly. Compared with the Contact list, the Chart is clearer.

- **Prototype:**
  - Delete the Teams view (`renderTeams` and the `data-view="teams"` button).
  - Chart becomes the default and main view.
  - Team editing happens on the Chart: click a team's colour block or header to rename it, recolour it, set its lead, or delete it with the move-tasks dialog. Assign a role to a team by choosing from a menu on the role card; drag and drop is optional.
  - Contact list stays as the secondary view (directory, change team, copy emails).
- **New officers moves here (§2d, §8).** Add it as a third view or as a section below the Chart, for example `Chart · Contact list · New officers`. Recommended: a view tab, so the Chart stays uncluttered.
- **App:**
  - Base the Chart on `TeamOrgChart.tsx`.
  - Follow `REVIEW.md` §3 for the team data changes: team editing is gated by `roles.edit`; `saveRoles` carries teams; `defaultTeamFor`; `deleteTeam(teamId, rolesTo, tasksTo)`; delete `WorkflowTeams.tsx`.

## §5 Permissions (`permissions/`)

| # | Decision | Change |
|---|---|---|
| 5a | Remove the presets for now (Recommended, Leads only, and the Open club one). | Delete the Preset dropdown and the `PRESETS.open` / `PRESETS.leads` entries. Keep a single "N changes from recommended · Reset to recommended" line so the president can still go back. Confirmed: remove all presets (§11.2). |
| 5b | The spacing on the Permissions page feels too large; tighten it. | Reduce the matrix row height from about 44px to about 36px. Keep tap targets of at least 32px. Reduce the vertical gaps between the section head, legend and table. On phones, the card rows also get less padding. Check at 1280 and 400 px. |

- §1.1 also applies: the page can be changed only by the president, and others see it read-only.
- **App:** the engineering plan is in `REVIEW.md` §1 (`org.settings.permissions` map, migration, one `can()`, and a `you.can` map for AI context).

## §6 Event workflows (`workflow/`)

| # | Decision | Change |
|---|---|---|
| 6a | When you type a task in a team's row (swimlane), "Who does it" should automatically select that row's person. This is not set up correctly yet. | A new task created in a row gets `owner` = that team's lead role (the person in that row), not the empty "Team lead (default)" option. Show the person's name in the side panel select, for example "Jordan Patel (Events lead)". If the team has no lead, choose the team's first role and show a small "No lead set" hint. Moving a task to another row changes the owner only if it still had the old row's default. |
| 6b | The "Waits for" list is messy. Besides the dropdown, give a text input so you can type and quickly find a specific task. | Replace the `+ Add` select with a combobox: a text input that filters as you type over title, team and deadline, with a list of matches grouped by deadline. Arrow keys and Enter add the match; Esc closes it. Do not list tasks that would create a cycle or that are due after this task (show them disabled with the reason). |
| 6c | (Left empty by Juanxi.) | No third point (§11.3). |

The rest of the workflow prototype (deadline × team board, single selection, ordered side panel, Paste tasks, "Usually lasts") stays as built. The engineering plan and dead code list are in `REVIEW.md` §4.

## §7 Reminders (`reminders/`)

| # | Decision | Change |
|---|---|---|
| 7a | "How reminders go out": remove "I send them myself". Keep two options only: sent automatically, or reviewed by the president and then sent through Platypus. | Delete the `manual` mode from the prototype's `MODES`. The two options are **Send automatically** and **I review, then Platypus sends**. In the app, migrate any stored `manual` value to review-then-send, and stop offering it. |
| 7b | I like the diagram under Reminders, but make it finer and clearer. The president should be able to drag the points to control the whole timeline, and that should flow back into the reminder settings. | Turn the timeline diagram into the main editor. See the details below. |

**Timeline editor (7b):**

- One horizontal axis in days around the event date, with ticks for each day and labels on weekdays.
- Draggable handles, each bound to one setting:
  - **Start reminder:** `taskDueDays` / start offset.
  - **Nudge:** the mid-point reminder.
  - **Club deadline:** `clubBufferBusinessDays`. Dragging snaps to working days and skips weekends.
  - **Check-in:** the silence or check stage, following §1.3 once that is decided.
  - **Overdue:** today hardcoded at +3 days in `engine.ts:189`. Make it a setting if it becomes draggable.
- Constraints:
  - Handles cannot cross each other.
  - Show the date under each handle for the worked example: ASU Jan 29 2027, start Jan 21, nudge Jan 23, club deadline Jan 26, check Jan 28, overdue Jan 29, recovery Jan 31.
- Controls:
  - Keyboard: focus a handle, then use the arrow keys (±1 day).
  - Each handle also has a small number field for exact entry.
- Dragging updates the settings list below the diagram, and editing the list moves the handle. One state, two views.
- A "Reset to recommended" link.
- "Reminders per task" (`maxRemindersPerTask`) becomes visible as which stages are switched on: click a stage label to switch it off. This removes the separate number.
- The personal buffer stays in My preferences (§9) and is not on this club timeline.

## §8 New officers (moves into People & teams)

| # | Decision | Change |
|---|---|---|
| 8a | Big problem here. I liked the old checklist with many items, where each role's items are ticked. Going back to that is better, but make the old style look nicer. | Make the role × item **matrix** the main editor again (today's app: `src/components/settings/OnboardingChecklist.tsx`, columns in `onboarding/columns.ts`). Restyle it (see below). Drop the "All roles / Only this role" tag UI and the per-role list layout from the prototype. |
| 8b | "What new presidents see": not needed now. The idea is fine, but we will do it in Onboarding later. | Remove the live preview panel from the prototype. Note it for future onboarding work in `docs/PRODUCT_PLAN.md` backlog. |

**Prettier matrix (8a):**

- Sticky first column (item text) and sticky header row (role names with team colour dots).
- Group the rows by "When" (Week 1, Week 2 …) with group headers.
- The cells are real checkboxes with 32px targets.
  - Clicking a role header toggles the whole column, with Undo.
  - Clicking an item's row toggles the whole row, with Undo.
- Add item inline at the bottom of each group. Rename inline. Delete has Undo.
- Use zebra rows and lighter grid lines. Make column widths fit the role names.
- On phones, show one role at a time with a role picker. Do not scroll sideways.
- Keep handover readings above the matrix, **unfolded** (not collapsed), with the "Required before handover step 2" marker from the current prototype.
- Show where it appears once, with `.affects`: "Shows on: Handover step 4 · Handoffs board".
- The prototype's read-only matrix (`onboarding/index.html`, near the end) is a starting point for the markup.

## §9 My preferences (`me/`)

| # | Decision | Change |
|---|---|---|
| 9a | Remove "Messages from officers reach me by". | Delete the row. |
| 9b | Remove the "Busy weeks" feature. | Delete the Busy weeks editor and its old-UI mock. **App:** stop using busy weeks in scheduling. Keep the stored data (§11.4); this changes study behaviour, so record it. |
| 9c | Calendar sync is very important; do not fold it. | Show Calendar sync as an open section near the top, with the connect button visible and the status visible. Also fix the server-mode gap: the calendar link is stored only in localStorage (`REVIEW.md` §7). |
| 9d | Move the "Preview builds only" testing section to the top right of the whole page, so I can switch quickly without going into Settings. | See §10. |

- The Appearance options keep their icons (from the earlier request).
- My preferences also becomes a setup path card (§2c).

## §10 Testing tools (`testing/`, moves to the top bar)

**Decision (9d):** in preview builds only, testing lives at the **top right of the app**, available on every page, not in Settings.

- A "Test" button or pill in the top bar, shown only when the test tools are enabled. In server mode this means `PLATYPUS_TEST_TOOLS` is on and the club has `is_test`.
- It opens a small popover with:
  - **View as:** a list of seats; one click switches.
  - **Reset demo data**, **Start fresh club** and **Move clock** (date), each with a confirm step.
  - A clear "Viewing as Maya Chen · Back to me" banner while viewing as someone else.
- Remove the Testing entry from the Settings navigation.
- Reuse the `testing/` prototype's panel content inside the popover.
- The engineering plan (server endpoints `POST /api/club/test/{reset,fresh,clock}`, backup, audit, and why the current DemoMenu disappears in server mode) is in `REVIEW.md` §5.

## §11 Answers to the open questions (Juanxi, 2026-12-05)

Juanxi approved the staged execution plan on 2026-12-05 and said to follow the lead assistant's recommendation on every open question. These are now decisions.

1. **§1.3 Silence days count from the deadline.** Change the engine in the Reminders app work and record the study-behaviour change in `docs/PRODUCT_PLAN.md`. The prototype shows only the deadline-based timeline.
2. **§5a Remove all presets.** Keep only "N changes from recommended · Reset to recommended".
3. **§6c No third workflow point.** Skip it.
4. **§9b Busy weeks:** hide the editor and stop using busy weeks in scheduling (`schedule.ts`, `calendar.ts`, `team.ts`), but keep the stored data so the change can be reversed. Do not delete the data.
5. **New event fixes (`REVIEW.md` §6): fix them as one bug batch** in the first app wave:
   - stop copying seed officers;
   - do not mark unclaimed seats as accepted;
   - add a funding condition on the money chain;
   - clamp deadlines to today;
   - rename the template and fix its task titles.
6. **A preset team can be deleted** once its roles and tasks have been moved to another team.
7. **Database changes** (`clubs.is_test`, and a unique constraint on `club_members.person_id`) may be applied to Juanxi's Supabase project after a rolled-back dry run that shows no account belongs to two clubs.
8. **`PLATYPUS_TEST_TOOLS`** may be turned on by the assistant for Netlify deploy previews only, never for production.
9. **Deploy:** after each app wave is merged into `claude/bold-mendel-5muso7` and Juanxi accepts it, fast-forward `fix/batch1-pre-study-fixes` (Preview 24, draft PR #24). Do not open one PR per area, to save Netlify build credits. Never merge to `main` without his approval.

### Questions from the updated prototypes (Juanxi, 2026-12-05)

After reviewing the stage-2 prototypes, Juanxi agreed with the lead assistant's recommendation on each new question:

10. **President-only rights cannot be delegated to the vice president.** Changing permissions stays with the president seat (§1.1).
11. **"Review reported AI answers"** stays where it is for now (Playbook tab). Do not move it in this redesign.
12. **Tasks made by hand get no club deadline.** The club buffer applies only to event steps, as today.
13. **"Suggest a cover"** belongs to the recovery stage of the reminder timeline, not to the check-in.
14. **Two-day events:** ask for the event length when the event is created; the template's "Usually lasts" is the default.
15. **Task conditions** are merged into two choices: "Always" and "Only if …".
16. **A task board on the event Plan page** is deferred. Add it to the `docs/PRODUCT_PLAN.md` backlog.
17. **Deleting a team saves a workflow version automatically** before tasks move, so the change can be undone.
18. **"Update Jordan's copy too":** offer a button; never update another officer's copy silently.
19. **"Reminder time" in My preferences is removed**, because the sending engine does not use it. Keep the stored value.

## §12 Order of work

1. **Update the prototypes to these decisions.**
   - Smallest first: `me/`, `start/`, `permissions/`, `reminders/`.
   - Then `people/` with New officers and the matrix.
   - Then `workflow/`.
   - Then the top-bar test popover in `kit.js` (§10).
   - Check each with one Playwright pass at 1280 and 400 px.
2. Ask Juanxi to review the updated prototypes and to answer §11.
3. **Implement in the app, one area per PR**, in this order:
   1. Testing top bar plus server test endpoints, which unblocks testing everything else.
   2. Permissions.
   3. Teams into People & teams.
   4. Reminders timeline.
   5. New officers matrix.
   6. My preferences.
   7. Workflow.

   Each PR needs:
   - unit tests;
   - e2e tests where the flow changes;
   - `npm run lint:english`;
   - a `docs/PROGRESS.md` entry.
4. Do not merge to `main` without Juanxi's approval.

## §13 Acceptance round 1 (Juanxi, 2026-12-06)

Juanxi walked through Preview 24 and gave these decisions in Chinese on 2026-12-06. They override §1–§12 where they differ. How each is carried out: `ACCEPTANCE_FIX_PLAN.md` (section numbers in brackets). Nothing is built until he approves that plan.

**General rule (written into `docs/DESIGN_TOKENS.md` §16):** on desktop, where everything is already on screen, do not show the same information twice. Show it only where a phone or a covering panel might hide it.

People & teams:
1. Remove the step counts from the chart ("Operations · 25 steps") [P1].
2. "Function" and "team" are one idea: a new team is a new function. The system only needs to know that it is a team and which workflow tasks belong to it [P2].
3. Turn off "Change this role", but keep its code for a later stage [P3].
4. Hide "Starter questions", keep the code [P3].
5. Long titles and names must be handled: wrap fully, or another approach thought through [P4].
6. Role cards on the chart can be dragged to another team. Teams themselves are not draggable [P5].
7. The team editor shows "Roles" and "Add a role" on phones only (where Details covers the chart) [P6].
8. The officer directory (contact list) moves under the chart. Clicking a row opens it in Details, where it is edited [P7].

Onboarding:
9. New officers becomes its own secondary tab, "Onboarding" [O1].
10. Bug: in "Checklist for the one-on-one", unticking shows an Undo message that disappears at once and makes the table jump. The table must stay put [O4].
11. One complete onboarding checklist, used in the one-on-one. Differences per role are not important now [O2].
12. A Google Docs-style list with only three elements: a checkbox (with a three-line drag handle on its left to move the item up and down), the item text, and the deadline [O3].
13. Grouped by time (Day 1, Week 1 …) with very small spacing and thin lines between them, so it reads like a spreadsheet [O3].
14. Deleting an item asks to confirm, and then offers Undo [O5].

Permissions:
15. The list of rights is too long and too fine. Merge it into a few rights people understand, for example: edit everything about an event (its workflow while it runs, its budget); edit the workflow templates; set teams, roles and the officer directory; edit and delete in the Playbook, not only post. Keep the role columns [R1].

Event workflows:
16. Remove the Detailed view and delete its code [W1].
17. The Compact view looks nice but means nothing; remove it [W1].
18. Keep the Milestone view, with two changes: each countdown point gets a button to add a task, and the team filter becomes multi-select (two or three teams at once) [W3].
19. Bring back the lane diagram and its editor from Preview 21 [W4].
20. Tasks are not strictly in sequence. They are grouped by deadline (for example 60 days before, 30 days before) and sorted left to right [W4].
21. No other extra features: the system emails reminders and shows "at risk" [W5].

Reminders:
22. Switching "How reminders go out" shows a warning and asks to confirm [M1].

Playbook:
23. "Officers can edit their own tips" becomes an iOS-style switch instead of a checkbox [B1].

### Acceptance round 1 approval (Juanxi, 2026-12-06 UTC)

- Q1: Existing advisors appear together in a separate Advisor group. Settings adds ordinary roles without a team. Each new role keeps the internal neutral `programs` function independently of its title.
- Q2: The Settings checkbox is an interactive preview. It never persists or changes the one-on-one checklist. The one-on-one remains where completion is recorded.
- Q3: Recommended event rights go to the president and vice presidents. People & teams must let the president designate vice presidents. Existing custom grants remain visible as partial grants where applicable.
- Q4: Hide dependency editing and indicators in the updated workflow views while retaining stored links and current scheduling behavior. Lanes follow actual chronological order, including groups after the event.
- Complete the fixes in separate worktrees, have a separate advanced agent review and fix the integrated changes, and pass the checks on the working branch. Juanxi authorized updating Preview 24 directly after verification. Production requires separate approval.

## §14 Preview 24 acceptance round 2 feedback (Juanxi, 2026-12-06)

The second walk-through covers the Start here post-handover checklist, People & teams, Onboarding previews, Permissions, Event workflows, Reminders, Playbook reports, and About Me. Club Profile passed this review. Founder/president setup and officer setup need a separate future pass. The [round 2 plan](ACCEPTANCE_ROUND_2_PLAN.md) records the feedback, source findings, proposals, decisions to approve, acceptance criteria, and worktree sequence.

### Acceptance round 2 approval (Juanxi, 2026-12-06)

- D1–D8 are approved. D3 applies across all current modules.
- D4 supports up to three event days. Each event day is itself a fixed deadline group, available for task assignment. Dates appear in actual chronological order.
- D7 keeps personal planning margin separate from the latest-start reminder delay. Show the adjusted reminder date in the chart. Count calendar days, including weekends and holidays. A one-day delay from Friday lands on Saturday.
- Integrate separate worktrees, have an advanced agent review and fix the integrated result, and pass tests and key acceptance flows on the work branch. Juanxi authorized updating Preview 24 directly after verification. Production remains outside this approval.

## §15 Preview 24 acceptance round 3 (Juanxi, 2026-12-06)

The [round 3 record](ACCEPTANCE_ROUND_3.md) tracks the approved chart, onboarding, workflow, reminder and Playbook revisions.

- Delete Workflow is recoverable from workflow management. An existing event can continue to use its pinned version.
- Current members can submit handoff material. The actual current President can publish reviewed experiences and undo a publication. Undo withdraws the experiences from the active Playbook and retains the original in the club’s private archive.
- Run independent worktrees, merge the changes, resolve the senior reviewer’s findings and pass the work-branch tests and key acceptance flows before updating Preview 24.

## §16 Task timing and default reminders (Juanxi, 2026-12-12)

Juanxi's decision, translated from Chinese. It replaces the planning margin, the planning buffer and the latest-start reminder delay (§7b's personal buffer line, §9, and D7 in §14), and replaces the first version of the days-early choice, which moved a member's own Due.

- **One extra-days setting.** My preferences › Schedule keeps one plain number: "Remind me to start this many working days early" (0 to 10, default 0; "0 means on the last day you can still start"), stored as `Person.daysEarly`. Everything else there is gone. Example: due Friday with one day of work, 0 extra days means Thursday is the last day to start; 1 extra day means Wednesday.
- **The due date never moves for it.** The due date stays as set when the task was created. Only the latest start moves: latest start = due − days of work − the owner's extra days, in the owner's working days, the same in every view (club plan, Tasks, Task Details, reminders). No member preference changes the club's forecast.
- **The planning buffer is removed** from Settings › Reminders with its rules, and the old personal buffer (`personalBufferDays`, `personalBufferEnabled`, the adaptive buffer) and the latest-start reminder delay no longer affect any date. All of them stay readable in stored data. `clubBufferBusinessDays` is a different setting (the club deadline a few business days before an official ASU deadline) and is unchanged.
- **Daily email time.** The same section has "My daily reminder email arrives": In the morning or In the evening, stored as `Person.remindAt` (the same field onboarding sets; anything but "evening" is morning) and saved with the rest of My preferences.
- **Default reminders are three emails:** when the task is created or assigned (only while that is at most two days old, so older tasks are not announced as new), on the latest start day, and on the due day if the task is not finished. A new club gets exactly these rules: ids `created`, `latest-start`, `due`; anchors `created`, `latest_start`, `due`; 0 days each.
- **Saved clubs.** A club whose saved or derived rules are exactly the old default (latest start, 3 days before due, due, 3 days overdue) reads as the new default; nothing stored is rewritten. A club that changed its reminders keeps its own rules.
- **Kept:** Settings › Reminders › Task defaults › "Default due date for new tasks" (`taskDueDays`).
- **Real sending (same day).** The server emails each person at most one reminder email per club day, at their `remindAt` time,
  and simulation wording is gone from the signed-in build. While testing on Preview, mail goes only to the allowlisted addresses
  and only for test clubs; in production that limit is removed and test clubs are never mailed. The rule is
  [DAILY_EMAIL.md](../reminders/DAILY_EMAIL.md).
