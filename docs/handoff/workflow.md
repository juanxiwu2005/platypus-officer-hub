# Handoff: event workflow, task details and Event workflows editor (Claude, Dec 12, 2026)

Branch `claude/held-workflow`. Built on `fix/batch1-pre-study-fixes` at its state before the Codex commits `fa48a57..991e031`; not rebased. An integrator merges it, keeping the pushed Codex version where the two overlap. Full entries are at the top of `docs/PROGRESS.md` and in row 2 of the fix queue in `docs/settings-redesign/PROGRESS.md`.

## What changed (all requested by Juanxi)
1. **Event Plan view, three task states** (`21a3250`): not started, done (green with a check), at risk (red ring on light pink). "Start date reached" is gone; a passed start date turns the due date red. Conditional steps read as ordinary tasks on an event. Files: `src/components/flow/DeadlineExecutionView.tsx`, `MilestoneExecutionChart.tsx`, `milestoneExecution.css`.
2. **Task Details** (`f7bca44`):
   - An assigned task counts as accepted. `acceptAssignedTasks` runs on load and around every action; `createTasks` no longer parks assigned tasks in Not claimed. "I've got it" shows only for a task with no owner.
   - The assign row is gone; the owner is changed in Edit.
   - Every officer can edit Details and submit.
   - A Reminders history row (`src/taskDetails/TaskReminderHistory.tsx`) was added.
   - The Next up list was removed.
   - Files: `src/data/taskWorkflow.ts`, `store.tsx`, `changeReview.ts`, `src/taskDetails/*`, `src/components/TaskDetail.tsx`, `src/pages/Events.tsx`.
3. **Demo-leftover wording** in the event form and change cards (`d30f153`).
4. **Event workflows editor** (`fbaba90`, `4381de2`, `8ff1300`, review fixes `bbd5bb6`, `db81eb1`):
   - A compact header with one frame around the workflow.
   - Manage conditions:
     - School requirements is a plain list.
     - The dialog scrolls and the page behind is locked (`src/lib/scrollLock.ts`, a counted lock also used by `TaskEditPanel` and `PlaybookImport`).
     - Any question can be deleted. A built-in one is hidden with `WorkflowQuestionSetting.removed: true`.
     - Deleting asks for confirmation, can move the tasks that use the question to another question or none, and offers Undo.
     - Your own questions are renamed in place.
     - Rows are dragged with the pointer (`conditionDrag.ts`).
   - Template task details:
     - There is no "Who does it".
     - Delete task is on the first level, with a confirmation.
     - Backspace or Delete on a selected task opens that confirmation.
   - Event owner pickers list the task's team first.
5. **Platypus preset tasks follow the team lead** (`8882c7f`):
   - A preset task with a team is `teamDefaultOwner: true` with no `ownerRoleId`, the same convention as the new preset templates. The team is kept in `teamMap.stepTeams`.
   - `withTeamDefaultOwners` and `withTeamDefaultForUnsetOwners` are in `src/data/teamTaskOwner.ts`.
   - `presetTasksFollowTeamLeads` in `workflowTemplates.ts` converts the saved `standard-event` template on read, on load and before server actions. In `src/server/core.ts`, `withStandardTemplateName` now runs after `withWorkflowTeams`.
   - Existing events keep their owners.

## Tests
- On this branch: both `tsc` configs, lint and build pass, and `npx vitest run` passes (271 files, 3346 tests).
- Playwright was not run here, so the e2e specs were updated by reading only:
  - `workflow-*`
  - `fb-05-create`
  - `matching-rollback`
  - `h5-five-steps`
  - `s3-next-up` (removed)

## Not finished or not checked
- Nobody has checked these in a browser yet:
  - the header layout at editor widths of 600 to 800px;
  - how the condition-row drag feels.
- Built-in question names (Food, Need funding…) are not renamable: they are fixed labels shared with intake.
- When a question is deleted, its tasks move to "No condition" unless you pick another.
- A task can hold one built-in and one custom condition. So a task that has its own condition and also leaves a two-condition lane loses the lane's other condition. This is rare.

## Expected overlap with the Codex commits
The same files were touched on both sides:
- `TaskDetail`, the `taskDetails/*` files, `taskWorkflow.ts` and `store.tsx` (claiming and editing);
- the flow chart files;
- the workflow builder and library files;
- `workflowTemplates.ts`, `teamTaskOwner.ts` and `server/core.ts`;
- Next up (also removed by Codex);
- `PlanForm.tsx`;
- the tests next to these files.
