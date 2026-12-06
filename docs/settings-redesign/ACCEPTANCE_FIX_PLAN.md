# Settings redesign: acceptance round 1 fix plan

Status: **plan only, waiting for Juanxi's review.** No code changes start until he approves this plan (his words, 2026-12-06: "等我审核通过之后再开始执行").

Source: Juanxi's acceptance walk-through of Preview 24 (2026-12-06, 06:01 UTC), checked against the code at `7784d38` (Preview 24) / `eaeaa85` (work branch `claude/bold-mendel-5muso7`). His decisions are recorded as binding in `DECISIONS.md` §13; this file says how to carry them out.

Contents:
1. What changes, area by area (with files and concrete steps)
2. Questions for Juanxi (with recommendations)
3. Stored data and the server
4. Worktree and agent split
5. Tests
6. Merge order and release

---

## 1. What changes

### 1.1 People & teams (`tab=people`)

Code today: `PeopleSettings.tsx` wraps `PeopleChart` (`RolesTeams.tsx`), which switches between three views, Chart, Contact list and New officers (`PEOPLE_VIEWS`). The chart is `TeamOrgChart.tsx`, laid out by `src/engine/teamOrgChart.ts`. A selected role or team opens its editor in the side panel's Details (`RoleInspector`, `TeamEditor`, `TeamInspector`).

**P1. No step counts on the chart.** Team zones are labelled by `zoneLabel()` as "Operations · 25 steps".
- `src/engine/teamOrgChart.ts`: `zoneLabel` returns the team name only (or "Not in a team"). Drop `steps` from `TeamChartZone` and from `teamOrgChart()`'s parameters; the zone width estimate (`minZone`) uses the name alone.
- `TeamOrgChart.tsx`: drop the `stepCounts` prop. The chip, the zone pill and the sr-only list say the team name and role count only.
- `RolesTeams.tsx`: stop calling `teamStepCounts()`. Remove the "owns N steps in …" lines from `RoleInspector`, `TeamInspector` and `TeamEditor` (`data-testid="team-steps"` goes). Keep `teamStepCounts()` in `workflowTeamSettings.ts` only if another caller remains (check with grep); otherwise delete it and its tests.

**P2. "Function" and "team" are one idea.** Today a role has a *function* (`Role.fn`: President, Vice president, Finance, Programs, Marketing, Outreach, Secretary, Membership, Advisor), chosen in the role editor, and separately a *team*. From now on people see only teams: a new team is all a new function would be, and the system only needs to know which team a role is in and which workflow tasks belong to that team.
- `RolesTeams.tsx` `RoleInspector`: remove the Function select, its confirm box (`function-confirm`) and `accessChange()`. The read-only view loses its "Function" field. The role editor's order becomes: Title, Officer name, Team, Reports to, Email, Phone + ASU ID, Duties.
- `RolesTable.tsx`: no function column (it has none today; check).
- `Role.fn` stays in storage and in the engine, unseen. It still marks the president (one per club, fixed) and the advisor, and it is still the fallback owner key for old workflow steps (`roleFor(roles, s.fn)`) and the recommended permission seats. Rules:
  - A new role gets `fn: "programs"` (no rights of its own) whatever its title says: `addRole()` in `src/data/roleEdits.ts` sets `fn: "programs"` on the role it makes (`newRole()` in `structure.ts` is unchanged, so setup keeps its title-based defaults), and `RoleInspector`'s rename stops passing `reFn` to `patchRole()` (`src/data/roleEdits.ts`), so renaming a new role never re-derives a function.
  - Existing roles keep their stored `fn`, so a club's current Vice president and Treasurer keep their rights. Rights are changed only on the Permissions page from now on.
  - `roles.setFunction` stays in `capabilities.ts` (nothing calls it from the UI any more); keep it so the reducer still refuses a function change sent by an old client.
- Advisors: today "Advisor" is a function. Keep advisors as they are (not in a team, dashed card); with the select gone, a new role cannot become an advisor. See question Q1.

**P3. Turn off "Change this role" and "Starter questions", keep the code.**
- `src/pages/HandoffRoleChanges.tsx` `RoleTools`: return `null` while a new constant `ROLE_TOOLS_ENABLED = false` (exported from the same file, with a comment pointing to this plan). `RoleChanges`, `StarterQuestions` and their tests stay.
- `RoleInspector`'s note "To remove it, use Close role under Change this role" changes to say what blocks removal in plain words: "This role has an officer or tasks. Move them to another role first." (`remove-role-note`). Whether a role can be removed stays `canRemoveRole(role, people) && !roleInUse(...)`.
- `PeopleSettings.tsx`: `roleTools` is no longer passed while the flag is off.

**P4. Long titles and names.** Today chart cards are a fixed 148 × 52 px with one line each for title and officer, cut with an ellipsis; zone pills are one line too. A title can be 60 characters and a name 80.
- Decision (recommended, see the design-guide rule in `docs/DESIGN_TOKENS.md` §16): **names and titles wrap; they are never cut in a list, table or editor.** Only fixed-size chart cards cap the lines, and a capped text always has its full text in the accessible name, the hover title and Details.
- `src/engine/teamOrgChart.ts`: card width 168 px (`TEAM_CHART.cardW`). Card height is worked out per row: the engine estimates lines from the text length (the same per-character estimate it already uses for pills, `pillChar`), title up to 3 lines, officer up to 2 lines, and every card in a row takes the tallest card's height so rows stay aligned. Zone pills wrap to at most 2 lines.
- `fb-11-roles-teams.css`: `.rt-card-main > strong`, `> span` use `-webkit-line-clamp` 3 and 2 with `overflow-wrap: anywhere`; `.rt-pill` gets `white-space: normal` with a 2-line clamp; remove `white-space: nowrap` from `.rt-chip` (it already wraps inside the chip row).
- The contact list (P7), the team editor's role list, the Permissions column headers and the Onboarding list wrap with no clamp.

**P5. Drag a role card to another team.** Teams are not draggable.
- `TeamOrgChart.tsx`: pointer drag on `.rt-card-main` (mouse, pen and touch). A drag starts after 6 px of movement with a mouse, or after a 350 ms press with touch (so a swipe still scrolls the chart). While dragging, a ghost of the card follows the pointer and the zone under it is highlighted; dropping on another team's zone, or on "Not in a team", calls the existing `onRoleTeam(roleId, teamId)`. Dropping anywhere else, or Escape, changes nothing. A click without a drag still selects the role.
- Advisors and roles in a read-only view are not draggable. The team menu button on each card (`.rt-card-team`) stays: it is the keyboard and screen-reader way to move a role.
- One `role="status"` line under the chart announces "Moved Treasurer to Finance." with an Undo link (the same Undo as the rest of the page, `useSectionSave`).

**P6. Desktop shows nothing twice; the team editor lists its roles only where the chart is covered.**
- New rule in `docs/DESIGN_TOKENS.md` §16 (written now, with this plan): *Where everything is already on screen (desktop, with Details docked beside the page), do not repeat it in a panel. Show such information only where a phone or a covering panel hides it.*
- In Platypus the side panel docks beside the page at 1200 px and wider, and covers the page below that (`Rail.tsx`, `max-width: 1199px`). So `TeamEditor` and `TeamInspector` show their "Roles" list and "Add a role" select **only below 1200 px**, where Details covers the chart. At 1200 px and wider the chart already shows the team's roles, and roles are added by dragging (P5) or the card's team menu.
- Implement with a shared class `.only-covered` (`display: none` at `min-width: 1200px`) in `src/styles/fb-11-roles-teams.css`, not with JavaScript, so it follows a window resize.

**P7. The officer directory sits under the chart; a row opens Details.**
- `RolesTeams.tsx`: remove the view switch (`PEOPLE_VIEWS`, `PeopleView`, the `seg` group) once Onboarding has its own tab (§1.2). The page is: toolbar (+ Role, + Team), the chart, then "Officer directory".
- `RolesTable.tsx` becomes read-only rows: Title, Officer, Team (colour tag), Email, Phone. Each row is one button-like row (`<tr>` with a `<button>` in the title cell spanning the row's click area) that selects the role exactly as a chart card does (`select({ kind: "role", id })`), opening `RoleInspector` in Details, where every field is edited. The selected row is highlighted. The inline inputs and the per-row team `<select>` go.
- Phone (560 px and narrower): the table becomes a stacked list, one card per role, same click behaviour.
- `PeopleSettings.tsx`: `view` / `onView` props and the `NewOfficers` lazy import go. `Settings.tsx` keeps reading an old `?view=list` link (it opens People & teams).

### 1.2 Onboarding becomes its own tab (`tab=onboarding`)

Code today: `NewOfficers.tsx` (handover readings + `OnboardingChecklist.tsx`) is the third view of People & teams. `OnboardingChecklist` is a role × item matrix grouped by When (Day 1 … No deadline), with an Undo status line above the table.

**O1. A secondary tab named "Onboarding".**
- `settingsNav.ts`: add `{ id: "onboarding", label: "Onboarding", lead: false, group: "Your club" }` after People & teams. Remove `onboarding → people` from the old-tab map. `SettingsTabId` in `capabilities.ts` gains `"onboarding"`, and the `onboarding.edit` row links to `tab=onboarding` (no `view`; `SettingsViewId` and `VIEW_LABEL` go if nothing else uses them).
- `src/pages/Settings.tsx`: render `NewOfficers` (lazy, as now) for `tab=onboarding`. Old links `tab=people&view=officers` and `tab=onboarding` both land on the new tab.
- Rename the component file to `OnboardingSettings.tsx` (title "Onboarding", `data-testid="onboarding-tab"`); keep `data-testid="new-officers"` on the inner block for one release so old e2e helpers keep working, then remove it.

**O2. One checklist for everyone, used in the one-on-one.** Per-role differences are not important now.
- Keep the stored fields (`everyone`, `hiddenFor`, `roleIds`) and keep the role logic in `src/lib/checklist.ts`, behind `PER_ROLE_ONBOARDING = false`. With the flag off, `itemsForRole()` returns every item for every role, so handover step 4 (`pages/handover/ClubChecklist.tsx`) and the handover copies (`lib/handoverChecklist.ts`) show the whole list. Nothing stored is rewritten; turning the flag on later brings the old role choices back.
- New items are saved with `everyone: true`.

**O3. A Google Docs-style list, three elements per item.** Replace the matrix in `OnboardingChecklist.tsx` with a list:
- Each row: a three-line drag handle (≡) on the left, then a checkbox, then the item text as an always-editable text field (saves after a pause and on Enter or blur, like other Settings text), then the deadline as a small select (Day 1, Day 3, Week 1, Week 2, Month 1, No deadline). A delete button (×) appears on hover and focus, at the row's far right.
- The checkbox: see question Q2. Recommended: in Settings it is a preview of how the item looks in the one-on-one (disabled, never stores a tick); the one-on-one in handover step 4 is where items are ticked, as today.
- Groups by deadline, in order, each with a small heading row ("Day 1", "Week 1" …) and "+ Add item" at its end. Rows are 32 px (`--control-h-sm`) with 1 px `--line` borders between rows and between groups, no zebra stripes and no card around each row, so the list reads like a spreadsheet. Changing an item's deadline moves it to the end of that group.
- Reordering: drag the handle up or down (pointer events, works with touch). Dropping into another group changes the item's deadline. Keyboard: the handle is a button; ArrowUp / ArrowDown move the item one place (across a group boundary it changes the deadline), announced in the status line.
- `onboarding/edit.ts`: add `moveItem(checklist, itemId, toWhen, beforeItemId | null)`; it moves the item inside the module that holds the target position and sets its `when`. Unit tests for: same group, across groups, to an empty group, first and last place.
- `onboarding/columns.ts` and the role-column code in `OnboardingChecklist.tsx` (`ck-all`, `onboarding-role`, role pick on phones, column toggles) are removed from the component; `toggleCell`, `toggleColumn`, `toggleEveryone` stay in `lib/checklist.ts` with the flag.
- CSS: rewrite `src/styles/ck-01-onboarding-matrix.css` as `ck-01-onboarding-list.css`. The 1440 px "matrix scrolls sideways with the side panel open" follow-up disappears with the matrix.

**O4. The jumping Undo line (bug).** Today the status line (`onboarding-status`, "Saved · Undo") sits above the table and is empty when nothing happened, so it appears and disappears and pushes the table down; the Undo seems to vanish at once.
- The status line moves into a fixed slot in the section's header row, beside the heading, with a reserved height of one line, so the list never moves.
- The message stays until the next change or until the tab is left; it is never on a timer.
- Ticking or unticking can no longer change the list (Q2), so the original trigger goes away too.

**O5. Delete asks first, then offers Undo.** Pressing × turns that row's controls into "Delete "<item>"? [Delete] [Cancel]" inside the same row (same height, focus on Cancel, Escape cancels). After Delete, the status slot says "Deleted "<item>" · Undo". Undo restores it in place (existing Undo stack, 30 steps).

**O6. The handover readings** (`HandoverReadings.tsx`) stay above the checklist, unchanged.

### 1.3 Permissions (`tab=permissions`)

Code today: `PermissionsSettings.tsx` shows 13 rights (`PERMISSION_RIGHTS`, `ROWS` in `capabilities.ts`) in five groups, one checkbox per role column.

**R1. Six plain-language rows.** Keep the role columns, the president's always-on column, "Only the president", "Reset to recommended" and the stored map. Each row is a bundle of the stored rights:

| Row (what people read) | Stored rights it sets |
|---|---|
| Run events: create, change and cancel events, and edit their steps and budgets | `events.create`, `events.editSteps`, `budget.edit` |
| Move funding requests forward | `funding.advance` |
| Edit workflow templates and reminder rules, and send reminders | `workflow.edit`, `reminders.edit` |
| Set up the club: profile, teams, roles, the officer directory and onboarding | `club.edit`, `roles.edit`, `invite`, `onboarding.edit` |
| Edit and delete in the Playbook, and review reported answers | `playbook.manage`, `reports.review` |
| Approve changes Ask suggests | `changes.approve` |

- `capabilities.ts`: add `PERMISSION_BUNDLES: { id, label, rights: PermissionRight[], where? }[]` beside `ROWS`. `can()` and the stored map do not change, so no migration.
- Ticking a bundle gives every right in it to that role; unticking takes every right away. If a club's saved map gives only some rights of a bundle to a role (possible in data saved before this change), the box shows as mixed (`indeterminate`) and its label says "some of these"; the next tick makes it whole.
- One row per group now, so the group heading rows go. The row label links to its tab as today (Events rows link nowhere).
- "Changes from recommended" counts bundle cells, not single rights.
- `budget.edit` was "everyone" by default while `events.create` was "leads": in the new bundle the recommended seats become the leads for all three. See question Q3.

### 1.4 Event workflows (`tab=workflow`)

Code today: `WorkflowBuilder.tsx` renders `views/DeadlineWorkflowViews.tsx` for workflows with deadline groups (views Compact, Detailed, Milestone, a single-team filter, "Show dependencies", "Expand all", date conflicts) and `MilestoneWorkflowCanvas.tsx` (the Preview 21 lane editor, laid out by `laneLayout.ts`) only for older workflows without deadline groups.

**W1. Delete the Detailed and Compact views.**
- `DeadlineWorkflowViews.tsx`: remove `detailed()`, `compact()`, `MODES` and the mode switch. Remove `expandedCells`, `MAX_CELL_CARDS` use and "+N more".
- `views/deadlineLayout.ts`: delete `compactStations`, `viewColumns(…, "detailed")` branches, `visibleCellKeys`, `MAX_CELL_CARDS` and `DeadlineViewMode` if unused; delete their tests. CSS for `.wfdv-matrix`, `.wfdv-metro*`, `.wfdv-station`, `.wfdv-stop`, `.wfdv-more` goes (`workflowBuilder.css`).

**W2. Two views: Milestones and Lanes.** A view switch (`seg`, "Milestones" | "Lanes") in the workflow toolbar; both read and write the same `BuilderSnapshot`, keep the selection and the team filter, and use the same Undo.

**W3. Milestones view changes.**
- Each countdown point ("60 days before", "30 days before", "Event day" …) gets its own "+ Task" button at the end of its row of team blocks. It adds a task in that group, for the first team in the filter (or the first team when the filter is All), and opens it in Details, where the team can be changed. Uses the existing `addGroupTask(teamId, groupId)`.
- The team filter becomes multi-select: a button "Teams: All" opening a small checkbox list (all teams, plus "All"). `deadlineLayout.ts` functions take `filter: readonly string[]` (empty = all) instead of `string | null`.
- Within a countdown point, team blocks are sorted by the team order and tasks keep their stored order. Drag a task to another point to change its deadline group, or onto another team's block to change its team (existing `moveTasksToCell`).

**W4. Bring back the lane diagram (甬道图) and its editor from Preview 21.** The editor still exists (`MilestoneWorkflowCanvas.tsx`, `laneLayout.ts`, `lane-editor.css`), but its layout is sequential: each team branch is a line of dots in step order between two main-line stations.
- New layout mode in `laneLayout.ts`, `buildDeadlineLaneLayout(steps, graph, options)`: one horizontal lane per team (team colour, team name pill as today), and columns for the deadline groups sorted left to right (earliest countdown first, event day last). A team's tasks in a column are stacked dots, top to bottom in stored order, with titles beside them (wrapping, P4 rule). The main line carries the countdown points as stations. Lines in a lane join that team's columns that have tasks, only to show the lane; they do not mean "waits for".
- `MilestoneWorkflowCanvas.tsx` gets a `mode: "sequence" | "deadline"` prop (sequence = today's behaviour for workflows without groups). In deadline mode: dragging a dot to another column changes its group, to another lane changes its team (both through `moveTasksToCell`); each lane has "+" per column to add a task there; lane up/down arrows and zoom work as today.
- The Lanes view is the same component, so there is one lane editor, not two.

**W5. No sequencing features.** Tasks are not strictly sequential; the system only emails reminders and shows "at risk". So the workflow views drop "Show dependencies", the dependency highlight and legend, and the "date conflicts" button. See question Q4 for the Waits for field in Task Details.

### 1.5 Reminders (`tab=reminders`)

**M1. Switching "How reminders go out" asks first.** `ReminderSettings.tsx`, `OptionCards` for `reminder-mode`: choosing the other mode does not save at once. A small confirm box opens under the choice:
- To "Send automatically": "Platypus will email task owners on time by itself, without showing you a draft first. [Switch] [Cancel]"
- To "I review, then Platypus sends": "Reminders will wait as drafts until you approve them. [Switch] [Cancel]"
- Switch saves (same `useSectionSave`), Cancel puts the radio back. Escape cancels. The timeline preview below updates only after Switch. Exact words checked against `REMINDER_MODE_COPY` before writing.

### 1.6 Playbook (`tab=playbook`)

**B1. "Officers can edit their own tips" becomes an iOS-style switch.** `PlaybookSettings.tsx`: replace the checkbox with a new shared `Switch` component (`src/components/ui/Switch.tsx`): a native `<input type="checkbox" role="switch">` inside a `<label>`, styled as a 44 × 26 px track with a sliding knob (`--accent` when on, `--line` when off, motion tokens `--dur-*`), with the label text beside it and the hint under it. Keyboard and screen readers keep the checkbox behaviour; `aria-checked` follows the state. Document it in `docs/DESIGN_TOKENS.md` §12.6. The Test tools' existing `.switch` (`TestTools.tsx`) moves to the same component.

---

## 2. Questions for Juanxi (each has a recommended answer; work can start with the recommendations)

- **Q1. Advisors.** With the Function select gone, a new role cannot be marked as an advisor. Recommended: keep existing advisors as they are and, if a club needs a new one later, add a "Faculty advisor (not in a team)" checkbox in the role editor then.
- **Q2. The checkbox in Settings › Onboarding.** Recommended: a preview only (it shows how the item will look in the one-on-one; ticking happens in handover step 4). Alternative: an on/off box meaning "use this item" (unticked items are kept but not shown in the one-on-one).
- **Q3. Recommended seats for "Run events".** Today "Edit event budgets" is on for every officer by default, but creating events is leads only. In one bundle they must share a default. Recommended: leads only (President and Vice president) by default; a club that changed nothing sees its other officers lose "edit budgets", and the president can tick them back.
- **Q4. Waits for.** Recommended: hide the Waits for field in Task Details and in Paste tasks too (keep the code and stored links, like Change this role), since tasks are grouped by deadline and not sequential.

---

## 3. Stored data and the server

- **No Supabase migration and no change to stored shapes.** Every change is in the interface or reads stored data differently:
  - Permissions: bundles are a view over the same `org.settings.permissions` map.
  - Roles: `fn` stays; only new roles get `programs`.
  - Onboarding: reorder rewrites item order inside existing modules (already allowed by `sanitizeChecklist` / `saveOnboardingChecklist`); `PER_ROLE_ONBOARDING` changes only what is read.
  - Workflows: the multi-team filter, the view choice and the lane layout are interface state; moves go through existing commands.
- Server (`netlify/functions`, `server/core.ts`) runs the same reducers, so nothing to deploy there. Check once that `saveOnboardingChecklist` accepts an item order change and a `when` change in one save (it should; add a unit test).

---

## 4. Worktree and agent split

Each agent works in its own worktree under `/home/claude/wt/<name>`, on a branch from the work branch `claude/bold-mendel-5muso7` at the commit the plan is approved on. The coordinator (the thread) merges each branch into the work branch with `--no-ff`, runs the checks, and is the only one who edits `DECISIONS.md`, `PROGRESS.md` and `docs/PROGRESS.md`. Agents never push to Preview 24 or `main`.

Each agent's brief carries: this plan's sections it owns, the file list below (it may not edit files owned by another agent), the commit format `[Settings][Claude] <summary>` with the co-author line, and the local checks `npm run lint`, `npm run typecheck:netlify`, `npm run build`, `CI=1 npx vitest run`.

| Agent | Worktree / branch | Owns (sections) | Owns (files) |
|---|---|---|---|
| **A, People** | `wt/people` / `settings-r1/people` | P1–P7 | `RolesTeams.tsx`, `RolesTable.tsx`, `PeopleSettings.tsx`, `TeamOrgChart.tsx`, `src/engine/teamOrgChart.ts`, `src/data/roleEdits.ts` (new-role `fn` only), `src/pages/HandoffRoleChanges.tsx` (flag only), `fb-11-roles-teams.css`, their unit tests, e2e specs for People & teams |
| **B, Onboarding** | `wt/onboarding` / `settings-r1/onboarding` | O1–O6 | `settingsNav.ts`, `src/pages/Settings.tsx`, `NewOfficers.tsx` → `OnboardingSettings.tsx`, `OnboardingChecklist.tsx`, `onboarding/edit.ts`, `onboarding/columns.ts`, `src/lib/checklist.ts` (flag), `ck-01-*.css`, their tests, `settings-onboarding` and `handover-checklist` e2e specs |
| **C, Small tabs** | `wt/small` / `settings-r1/small` | R1, M1, B1, design guide §12.6 | `PermissionsSettings.tsx`, `capabilities.ts` (bundles, `SettingsTabId`, `onboarding.edit` link), `ReminderSettings.tsx`, `PlaybookSettings.tsx`, new `ui/Switch.tsx` + its CSS, `TestTools.tsx` (switch only), `.pm-*` rules in `st-02-role-views.css`, `docs/DESIGN_TOKENS.md` §12.6, their tests and e2e specs |
| **D1, Milestones** | `wt/wf-milestones` / `settings-r1/wf-milestones` | W1, W2 (switch), W3, W5 | `views/DeadlineWorkflowViews.tsx`, `views/deadlineLayout.ts`, `WorkflowBuilder.tsx`, `MilestoneDetails.tsx` (Q4 only), `PasteTasksDialog.tsx` (Q4 only), `workflowBuilder.css`, their tests, workflow e2e specs |
| **D2, Lanes** | `wt/wf-lanes` / `settings-r1/wf-lanes` | W4 | `MilestoneWorkflowCanvas.tsx`, `laneLayout.ts`, `lane-editor.css`, their tests |

Overlaps and how they are avoided:
- **`capabilities.ts`**: only C edits it. B needs `SettingsTabId` to include `"onboarding"`; C adds it in its first commit, and B's `settingsNav.ts` change compiles against it after C merges (B can type the new id locally with a `// TODO(C)` cast until then, removed at merge).
- **People & teams' New officers view**: A removes it from `RolesTeams.tsx` / `PeopleSettings.tsx`; B adds the new tab in `Settings.tsx`. Merge B right after A so the onboarding screen is never missing.
- **Workflow views**: D2 delivers `MilestoneWorkflowCanvas` with `mode="deadline"` and these props, agreed now: `onMoveToCell(keys: string[], teamId: string | null, groupId: string)`, `onAddTask(teamId: string, groupId: string)`, `teamFilter: readonly string[]`. D1 renders it for the Lanes view and wires those to `moveTasksToCell` and `addGroupTask`. D1 builds the switch first with a placeholder for Lanes; the coordinator connects them at merge.
- **CSS**: each agent edits only its own style files (table above). Shared tokens are not changed in this round.
- **Design guide**: §16 (no duplicates on desktop; names wrap) is written by the coordinator with this plan. C adds §12.6 (switch).

Cost note: five agents in parallel, each with a narrow brief and file list, then one integration pass by the coordinator. No per-area PRs (Netlify credits); everything reaches Preview 24 in one push.

---

## 5. Tests

Unit (vitest), per agent:
- A: `teamOrgChart` (no step text in labels, card height per row from long text, 3/2-line caps), drag-to-team (pointer sequence → `onRoleTeam`; click without movement still selects), contact list row opens the role editor, no Function field, RoleTools hidden.
- B: `moveItem` cases, the list renders groups and rows, delete confirm + Undo, status slot keeps its height (no layout shift: the list's top stays put after a change), `PER_ROLE_ONBOARDING` off returns every item for every role.
- C: bundle tick/untick sets all rights, mixed state, recommended count by bundle, reminder mode confirm and cancel, Switch keyboard behaviour.
- D1: multi-team filter in `deadlineLayout`, "+ Task" per countdown point, removed views are gone.
- D2: `buildDeadlineLaneLayout` (columns sorted by countdown, stacked dots, empty columns), drag across column/lane.

End-to-end (Playwright, runs on Preview 24's CI only): update the specs that use the removed test ids (`team-steps`, `function-confirm`, `role-starter`, `onboarding-role`, `onboarding-role-pick`, `wfdv-detailed`, `wfdv-compact`, `wfdv-station-*`, the Contact list view), plus `stable-page-frame.spec.ts` (People & teams has no view switch now; Onboarding is a new tab to check). Add one spec each for: drag a role card to another team (desktop and touch), onboarding reorder by handle and delete with Undo, permissions bundle, reminder mode confirm.

Accessibility: the axe checks the specs already run must stay clean (wrapped text keeps the accessible name starting with the visible text; the switch has `role="switch"`; the drag handle and the delete confirm have names).

---

## 6. Merge order and release

1. Coordinator: this plan, `DECISIONS.md` §13, design guide §16 (docs only, work branch). **Done with this commit.**
2. After Juanxi approves: start A, B, C, D1, D2 in parallel.
3. Merge into the work branch in this order, running the four local checks after each: **C → A → B → D2 → D1** (C first for `SettingsTabId`; B right after A; D1 last because it wires D2's Lanes).
4. Integration pass: run every e2e spec that the five agents touched by reading them against the new test ids (Playwright cannot run locally), fix the obvious ones, update `PROGRESS.md`.
5. Ask Juanxi once before pushing to Preview 24. After the push, fixes for failing GitHub tests follow his earlier "推到全绿为止" rule only if he says it still applies to this round.
6. Juanxi's second acceptance walk-through on Preview 24. `main` only on his explicit word.
