# Handoff: event workflow, task details and Event workflows editor (Claude, ported Dec 13, 2026)

Branch `integ/workflow`, based on `fix/batch1-pre-study-fixes` at 991e0314, which holds Codex's commits `fa48a57..991e031`.
This ports the held Claude branch `held-workflow` (Dec 12, base fed897fd) onto that base. Where Codex and the held branch did
the same job, Codex's version is kept and only the missing pieces were ported (owner decision, Dec 13).

## Ported (Claude commits on this branch)
1. **Demo-leftover wording** in the event form and change cards (`[Workflow][Claude] Reword demo leftovers…`).
2. **Plan view wording**: the screen-reader text says "Start date has passed", and tasks outside the event chart get a clearer
   note ("Tasks not on the chart"). Codex already had the three task states (not started, done with a green check, at risk
   with a red ring) and the red date.
3. **Feature tour**: the Next up slide text is gone (Codex had already removed the Next up list itself).
4. **Counted page scroll lock** (`src/lib/scrollLock.ts`), used by dialogs so nested or out-of-order dialogs never unlock early.
5. **Templates name no person** (Juanxi 2026-12-12):
   - Template Task details and Paste tasks have no "Who does it". They say "Owner: picked when you create an event. The team
     lead is suggested." An older fixed owner still shows, with "Use team lead".
   - A template task moved to another team follows that team's default owner (Undo restores the old owner).
   - An event's own flow keeps "Who does it", with the task's team listed first (`ownerGroups(context, firstTeamId)`).
   - The event task Edit drawer lists the task's team first, then "Everyone else" (`ownerChoices` in `TaskEditPanel.tsx`).
6. **Platypus preset tasks follow the team lead**:
   - `withTeamDefaultOwners` and `withTeamDefaultForUnsetOwners` in `src/data/teamTaskOwner.ts`.
   - `presetTasksFollowTeamLeads` in `src/data/workflowTemplates.ts` converts the saved `standard-event` template (versions and
     draft) on read (`getWorkflowTemplates`), on load (`withStandardTemplateName` in `store.tsx`) and before server actions.
     `originalWorkflowPreset` (Restore preset) builds the same.
   - `src/server/core.ts` now runs `withStandardTemplateName` after `withWorkflowTeams`, as the browser load already did.
   - A template task on a team with no owner follows the team default in a new event (`instantiateWorkflowTemplate`).
   - Custom templates, Codex's `eventPresets.ts` presets and existing events (their own copy) keep their owners.
   - Tests: `src/test/presetTeamLeads.test.ts` (new), `teamLeads.test.tsx`, `newEventFixes.test.ts`.
7. **Event workflows editor band**: on top of Codex's compact header and single frame, the deadline views put
   Milestones/Lanes, the task count, the length and the edit tools in one band at the top of the frame; Collapse all sits at
   the end of the team filter row. In Settings the count no longer repeats the template name.

## Dropped in favour of Codex (already equivalent there)
- Reminders history row in Task Details (`TaskReminderHistory.tsx`): Codex's "Reminder history" disclosure in `TaskDetail.tsx`.
- Pointer drag for condition rows (`conditionDrag.ts`): Codex's Manage conditions drags rows (mouse and touch) with the
  neighbours stepping aside, plus arrow buttons.
- Manage conditions: plain School requirements list, delete any question (built-in hidden with
  `WorkflowQuestionSetting.removed`), confirmation with task reassignment, Undo, renaming own questions in place: all in Codex.
- Delete task on the first level with a confirmation and a scoped Backspace shortcut: Codex's (Backspace only; a locked task
  shows its reason under the disabled button).
- Assigned task counts as accepted, "I've got it" only for unowned tasks, no assign row (owner changed in Edit), every officer
  can update and submit an event task's Details: Codex's. Codex still limits the Edit drawer to leads and the task's team lead.
- Compact Settings header with one frame: Codex's header row (picker, name, badges, actions) and `wfb-card-deadline`.
- Next up list removal: Codex's.
- `src/data/workflowPresetTemplates.ts`: not added; Codex's `eventPresets.ts` presets are kept (integrator decision).

## e2e specs updated by reading (Playwright cannot run here)
`workflow-dot-editor`, `workflow-role-kind`, `workflow-setup`, `settings-roles-teams` (no "Who does it" in templates; preset
tasks follow the team lead).

## Not finished or not checked
- Nobody has checked in a browser: the deadline views band at editor widths of 600 to 800px.
- Built-in question names are not renamable (fixed labels shared with intake).
- No database or Netlify step is needed: the preset conversion runs on read and load and changes no schema.
