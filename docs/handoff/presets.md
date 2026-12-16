# Handoff: preset event workflows

Owner: Claude thread "Preset workflow templates" (2026-12-12). Approved by Juanxi (he chose to add them to Platypus); he later asked that every preset task be owned by its team lead.

## What changed

Four preset custom workflows now appear in every club's template list next to the standard "General event":

| Id | Name | Event days | Tasks | Template questions |
|---|---|---|---|---|
| preset-social | Social or general meeting (ASU detailed) | 1 | 18 | collects-money |
| preset-showcase | Showcase or gala (ASU detailed) | 1 | 36 | sells-tickets |
| preset-competition | Competition or hackathon (ASU detailed) | 2 | 34 | under-18 |
| preset-trip | Trip, retreat or conference travel (ASU detailed) | 1 | 29 | conference-entry, overnight, members-pay, international |

- Data only. Each preset is an ordinary custom workflow built with the existing milestone and deadline-group helpers.
- Teams follow the club's preset team slots (`org.workflowPresetTeamIds`), else the first team. A club with no team gets no presets.
- Every task sets `teamDefaultOwner: true` and no `ownerRoleId`, so its team lead owns it. `estDays` is kept.
- School deadlines (registry, food compliance, purchase request) keep their rule anchors and `ruleIds`; other tasks sit on deadline groups.
- Presets are read in at read time, like the standard template, until a club saves its own copy (same id wins).
- Research and design notes: the Claude Doc with the preset workflow draft (Chinese title), https://claude.ai/artifact/DRoVQb6SKFVMmjB7mXdnUt (private to Juanxi).

## Files touched

- New: `src/data/workflowPresetTemplates.ts`, `src/test/workflowPresetTemplates.test.ts`.
- `src/data/workflowTemplates.ts`: one import and the read-time hook in `getWorkflowTemplates` (file owned by the Event Workflow thread).
- Test expectations for the larger template list: `src/test/rolesTeams.test.ts`, `src/components/settings/RolesTeams.test.tsx`, `src/test/templateRunChart.test.tsx` (the run-chart helper now answers custom questions).
- `docs/settings-redesign/PROGRESS.md`: ownership note.

## Commits (base fed897f)

- fa8ce6a Add four preset event workflow templates as data
- f0ea80d Show the four preset workflows in each club's template list
- 92f4bdd Give every preset workflow task to its team lead

## Tests

- `npx vitest run`: 267 files, 3305 tests passed on this branch before the merge with Codex's Preview 24 commits; plus the new team-lead test.
- `npx tsc --noEmit`, `npx eslint src`, `npm run lint:english`: pass.
- Playwright e2e not run locally (browser download blocked); read through the workflow specs and found no count that breaks. In Settings the presets show under "Your organization", not "Platypus preset".

## Unfinished / for whoever merges

- `git merge-tree` against origin/fix/batch1-pre-study-fixes at 991e031 showed no conflicts. That branch changed `workflowTemplates.ts`, `teamTaskOwner.ts` and `types.ts` in other places. After merging, rerun the full vitest suite.

## Restored next to Codex's presets (December 16, 2026, Claude)

The December 13 integration left this work out because Codex's quick presets in `src/components/workflowLibrary/eventPresets.ts`
use the same four names. They are not the same: Codex's are short generic drafts a club creates with "Use preset: ..." in
Workflow actions; these are 18 to 36 tasks each with ASU rule anchors, template questions and team-lead owners, and they appear
in every club's template list without any click. Juanxi chose to keep both sets (December 16, 2026).

- Re-applied commits fa8ce6a, f0ea80d and 92f4bdd (plus these notes) on top of `c98c714`, the tree merged to `main` as `c2fdf0f`.
  One conflict in `getWorkflowTemplates`: the stored list now goes through Codex's `presetTasksFollowTeamLeads` first, then the
  four presets are read in when no stored template has the same id.
- Telling them apart: these four are named with an "(ASU detailed)" suffix and are listed in the "Platypus preset" group of
  the Saved workflow picker, next to General event (`isPresetWorkflowTemplateId` in `src/data/workflowPresetTemplates.ts`).
  Codex's "Use preset" menu and its draft names are unchanged, so a draft made from it is listed under "Your organization".
  Juanxi can ask for other names; change the four `name` fields and the expectations in
  `src/test/workflowPresetTemplates.test.ts`, `src/test/templateRunChart.test.tsx` and `e2e/workflow-settings-layout.spec.ts`.
- Saved data is not migrated. A club that already saved a template with one of these ids keeps its own copy (same id wins, and
  its saved name is kept). Existing events keep their own tasks. The presets join a club's saved list only when the club saves
  or creates a workflow, exactly like the standard template.
- Loading: the preset data (about 22 KB) is its own chunk, because adding it to the eager `workflow-rules` chunk pushed Today
  past the 900,000-byte initial JavaScript budget in `e2e/bundle-performance.spec.ts` (911,282 on the first CI run). The
  always-loaded part is the id list and a small registry in `src/data/workflowTemplates.ts`
  (`PRESET_WORKFLOW_TEMPLATE_IDS`, `registerPresetWorkflowTemplates`). `loadPresetWorkflowTemplates` and the hook
  `usePresetWorkflowTemplates` (`src/data/usePresetWorkflowTemplates.ts`) load the chunk; the dynamic import must stay out of
  `workflowTemplates.ts`, or Vite's preload helper lands in `workflow-rules` and the sign-in page downloads it
  (`e2e/server-smoke.spec.ts`). The hook loads the chunk and re-renders on Settings, the
  workflow library, the event-plan workflow picker and the milestone chart; Ask starts the load when a message is sent.
  Before the chunk arrives, `getWorkflowTemplates` returns the list without the four presets. Unit tests that expect the
  presets import `src/data/workflowPresetTemplates.ts`; `src/test/workflowPresetLoading.test.ts` covers the lazy path.
- `e2e/settings-roles-teams.spec.ts` now expects "40 steps in 5 workflows" when deleting Finance, as the unit tests do.
- Checks on this branch: `npx vitest run` (303 files, 3504 tests passed, 1 skipped), `tsc` for app and Netlify, `npm run lint`
  (English, CSS, ESLint, guardrails). Playwright could not download a browser locally; CI runs the e2e shards.
