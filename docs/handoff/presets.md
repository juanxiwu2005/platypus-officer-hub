# Handoff: preset event workflows

Owner: Claude thread "Preset workflow templates" (2026-12-12). Approved by Juanxi (he chose to add them to Platypus); he later asked that every preset task be owned by its team lead.

## What changed

Four preset custom workflows now appear in every club's template list next to the standard "General event":

| Id | Name | Event days | Tasks | Template questions |
|---|---|---|---|---|
| preset-social | Social or general meeting | 1 | 18 | collects-money |
| preset-showcase | Showcase or gala | 1 | 36 | sells-tickets |
| preset-competition | Competition or hackathon | 2 | 34 | under-18 |
| preset-trip | Trip, retreat or conference travel | 1 | 29 | conference-entry, overnight, members-pay, international |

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
- Open choice left to Juanxi: whether presets should sit in the "Platypus preset" group in the Settings picker.

## Integration decision (December 13, 2026, Claude integrator)

Not merged. Codex's commit `fa48a57` built the same four presets with the same names in
`src/components/workflowLibrary/eventPresets.ts` ("Use preset: …" in Settings → Event workflows creates an editable draft that
uses event team leads). Juanxi's rule for overlapping work is to keep the ChatGPT/Codex version, so this branch's read-time
templates (`src/data/workflowPresetTemplates.ts`) were left out to avoid two copies of each preset. The held version stays on
`claude/held-presets` for reference; its task lists (18 to 36 tasks each, with ASU rule anchors) can be compared with Codex's if
Juanxi wants more detail in the presets later.
