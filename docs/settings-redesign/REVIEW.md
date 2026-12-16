# Settings review (Preview 24): findings and engineering plan

This review was done on 2026-12-05 against `f7da768`. Several assistants reviewed the code and the user experience in parallel.

- **Line numbers** refer to that commit. Re-check them before you edit, because the code may have moved.
- **Decisions:** where `DECISIONS.md` decides differently, follow `DECISIONS.md`.

## §1 Permissions

### Findings

- **Only one setting can be changed.** The page shows 14 rows but only `events.create` is editable.
  - `can()` is a hardcoded switch (`src/data/capabilities.ts:70-90`).
  - The same rules are repeated in `whoCan` (95-113), in `whoList` (163-180), and in the ManagedBy `SEATS` (`src/components/settings/ManagedBy.tsx:15-19`).
- **`events.editSteps` is dead.** The reducer checks `canLead` directly (`src/data/store.tsx:552-558`).
- **Several reducers bypass `can()` and use `canLead` instead:**
  - workflow, onboarding and reminders in `store.tsx` (755, 775);
  - `workflowTemplates.ts`;
  - `settings.ts:371,377`;
  - `changeReview.ts:34-40`.
- **"Edit event budgets" links to the wrong place** (`capabilities.ts:151`).
- **Playbook tab:**
  - "Managers" and "own tips" are president-only (`PlaybookSettings.tsx`).
  - "Reported answers" there are AI feedback (`state.feedback`), not Playbook answers.

### Plan

- Add an `org.settings.permissions` map of right → seats.
- Migrate the data:
  - copy the existing `eventCreators` and `playbook.settings` into the new map;
  - preserve `managers: "president"`.
- Make `can()` read the map.
  - Derive `whoCan`, `whoList` and the ManagedBy seats from it.
  - Replace the direct `canLead` checks in the reducers with `can()`.
- **Server:** it follows automatically, because it runs the same reducer through `applyForPerson`.
- **AI context:** add a `you.can` map (`src/data/aiContext.ts:28`) so Ask knows what the asker may do.
- **Rights that stay fixed:** permission changes themselves stay president-only (`DECISIONS.md` §1.1).

## §2 Reminders

### Findings: six different date concepts on one page

1. **Club buffer, `clubBufferBusinessDays`:** working days, and it applies only to event steps. Tasks made by hand pass `buffered:false`.
2. **Personal buffer:** set per officer.
3. **`taskDueDays`:** the default due date for a new task.
4. **`maxRemindersPerTask`:** stages are start, due, overdue, and a nudge. A value of 1 means "start only".
5. **Silence protocol:** fires on days 7, 8 and 10, counted from the **last update**, not from the deadline.
6. **Overdue:** hardcoded at +3 days (`src/reminders/engine.ts:189`).

### Findings: other

- **Dead settings:** `remindAt` and `quietHours` are stored but not used by the sending engine.
- **Worked example used by the prototype:** an ASU deadline of Jan 29 2027 gives:
  - start Jan 21
  - nudge Jan 23
  - club deadline Jan 26
  - check Jan 28
  - overdue Jan 29
  - recovery Jan 31

### Plan

Use one timeline editor bound to these settings (`DECISIONS.md` §7). Remove the dead settings or wire them up.

## §3 Teams

### Findings

- There is one store, `org.workflowTeams` and `org.workflowRoleTeams`, with presets in `workflowTeamDefaults.ts`: Club leadership, Operations, Marketing, Finance. Teams can be edited only in `WorkflowTeams.tsx`.
- **Bugs:**
  1. **Browser and server disagree.** `ensureWorkflowPresetTeams` silently assigns teams on load in browser mode, but server mode does not.
  2. **Different defaults.** Setup (`setup/groups.ts:25`) and Settings assign different default teams.
  3. **Teams cannot be deleted.** `teamDeleteBlock` checks every historical workflow version, so a team used by any old version can never be deleted.
  4. **Renamed teams keep their old names in existing events.**
  5. **The team lead overrides the owner role.**

### Plan

- Gate team editing on `roles.edit` and move it into People & teams.
- `saveRoles` carries the teams.
- Use one `defaultTeamFor(role)` in both setup and Settings.
- Add `deleteTeam(teamId, rolesTo, tasksTo)`. It checks only the current version.
- Delete `WorkflowTeams.tsx`.

## §4 Event workflows

### Findings: three editor generations are stacked

1. `MilestoneWorkflowCanvas` (lanes)
2. `DeadlineWorkflowViews` (Compact / Detailed / Milestone)
3. `QuickEntry`

### Findings: confusing behaviour

- **Stations hold several tasks.** In Compact, a "station" is a group of tasks.
  - Clicking a station cycles through its tasks.
  - Related stations get the same ring style as the selection, so one click seems to select two or three points.
- **Old route links became real dependencies.** Adopting deadline groups turned old route links into explicit `dependsOn` edges (`deadlineGroups.ts:64-89`). The cleanup is approved in `DECISIONS.md` §1.4.
- **Connect on canvas is broken in the new views.** `openNode` clears `connectFrom`.
- **"1 day / 2 days" barely matters.** It has almost no effect in group mode.
- **QuickEntry problems:**
  - it defaults to the first team;
  - it chains the new tasks together;
  - it rewires existing tasks;
  - it sets no deadline.
- **Templates reach new events only through a saved version.** The preset v1 has no graph.
- **Dead code:**
  - `timeline.ts`
  - `routing.ts`, except for one type
  - `milestoneLayout.ts`
  - `taskLabel.ts`
  - parts of `model.ts`

### Plan (the `workflow/` prototype)

- One deadline × team board.
- Selection: one task at a time.
- An ordered side panel: name → team → deadline → who does it → days → waits for → condition.
- "Paste tasks" replaces Quick entry. It creates no dependencies.
- "Usually lasts" sits in the template header.
- A save hint.
- Remove the dead code.

## §5 Testing tools

### Findings

- **The demo menu disappears in server mode.** Server mode replaces `DemoMenu` (`TopBar.tsx:34`, `ServerRoot.tsx:192`).
- **TestViewAs is hard to turn on.** It needs:
  - `PLATYPUS_TEST_VIEW_AS=on` set in Netlify under Deploy previews → Functions scope, then a redeploy;
  - and the president seat.
- **Reset does not work in server mode.**
  - It is a no-op in the store (`store.tsx:1453`).
  - The server refuses it (`contract.ts:89`).

### Plan

- Add server endpoints `POST /api/club/test/{reset,fresh,clock}`.
  - They are gated by `PLATYPUS_TEST_TOOLS` and a `clubs.is_test` flag.
  - They back up the club and write an audit record.
  - `fresh` reuses `startWorkspace(withSample)`.
- The UI is a top-bar popover (`DECISIONS.md` §10).

## §6 New event in a fresh server club

The problem was reproduced: a new event produced 31 tasks, 15 of them already past due.

- **Seed officers are copied into the real club** by `blankStart` (`ServerRoot.tsx:220`) and `freshDraft` (`draft.tsx:68`).
- **Unclaimed seats are marked as accepted** (`workflowTemplates.ts:296`, `teamLeads.ts:37`).
- **The money chain has no funding condition** (`playbooks.ts:80-88`).
- **Deadlines are not clamped to today.**
- **The template is named "Speaker series" and its task titles read oddly.**

The fixes are not decided yet (`DECISIONS.md` §11.5).

## §7 Server save issues found along the way

- **Reminder emails:**
  - `auto_email` is saved but nothing is sent until step 2;
  - digests are marked as sent anyway.
- **"Saved" shows before the server confirms** (`store.tsx:1408-1415`).
- **Whole-list saves overwrite other officers' edits.** Save patches, or check versions.
- **The calendar link is stored only in localStorage**, so it does not follow the account.
- **CRM ids use `Date.now()` inside the reducer.** This breaks the shared-reducer determinism.

## §8 New officers (onboarding)

### Findings

- **Handover readings** are club-wide, apply live, and are required.
  - They gate handover step 2 and "We talked" in step 4.
  - Today they are collapsed by default.
- **The checklist matrix:**
  - is copied when a successor is named;
  - is optional;
  - shows in handover step 4 and as the Handoffs board chip.
- **"When"** is a label only. It schedules nothing.
- **The ASU chip is dropped** (`handoverChecklist.ts:19`).

### Plan

`DECISIONS.md` §8: go back to a better-looking matrix, keep the readings unfolded, and drop the live preview.
