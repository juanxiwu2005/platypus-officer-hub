# Settings overhaul plan (December 2, 2026)

**Decision (Juanxi, 2026-12-02):** after the Settings health check (53 findings, review page https://claude.ai/artifact/3DuQVa7WtE8WQL45eX56Bw) he chose option B for all six problems: ①B one capability table and a generated "Who can do what" view, ②B an explicit role function and rights that follow the seat, ③B read-only Settings for every officer and My preferences by status, ④B four separately saved parts with one save rule, ⑤B one shared `SettingsSection` contract, ⑥B tabs cut by concern and one home for defaults. Choosing ②B overturns "rename a role and its function follows" (`src/data/structure.ts`). Choosing ③B means current officers may read club settings.

**Open questions, resolved by keeping today's behaviour until Juanxi decides otherwise:**

1. The VP keeps today's rights (co-admin) except Playbook settings (president only, as decided earlier) and changing a role's function into or out of president, VP or finance (president only, new with ②B).
2. Incoming officers' My preferences stays read-only (the reducer already refuses it); the page now says so instead of showing "Saved.".
3. "Who can create events" keeps covering cancel, archive and delete (S0 behaviour). Only the label changes, so it says what it covers.
4. Deleting or merging a Playbook question stays a president/VP right; only the hint copy is corrected.

## Shared contracts

### Capabilities (`src/data/capabilities.ts`)

`can(state, capability, personId = state.viewerId): boolean` and `blockedReason(state, capability): string | null`. Reducers, UI and AI context call these; `permissions.ts` keeps `isOfficer`, `officers`, `canLead`, `isPresident` as thin wrappers so old imports keep working.

| Capability | Who (today's behaviour unless noted) |
|---|---|
| `club.edit` | president, VP |
| `roles.edit` | president, VP |
| `roles.setFunction` | president only (new): moving a role into or out of president, vice_president or finance |
| `workflow.edit` | president, VP |
| `onboarding.edit` | president, VP |
| `events.create`, `events.change` | per `eventCreators` (leads / chosen roles / every officer); change includes cancel, archive, delete |
| `events.editSteps` | president, VP |
| `funding.advance` | president, VP, finance function |
| `budget.edit` | every current officer |
| `playbook.manage` | per Playbook settings |
| `playbook.settings` | president only |
| `reports.review` | president, VP |
| `invite` | president, VP |
| `profile.editOwn` | current officers (incoming and former: read-only) |

`capabilityRows(state)` returns `{ id, label, who: string[], where: SettingsTab }[]` for the generated "Who can do what" card.

Event creators are stored by role: `OrgSettings.eventCreatorRoleIds?: string[]`, filled once on load from the current holders of `eventCreatorIds` (former officers dropped). `eventCreatorIds` stays for export and rollback and is no longer read.

### Roles

`Role.fn` is explicit. A rename never changes it; `fnForRole(title)` only suggests the function for a new, unsaved role. `roleChangeError(state, nextRoles): string | null` refuses a function change into or out of president, vice_president or finance unless the viewer is the president. `closeRole` also removes the role from workflow template drafts and versions, team mappings and checklist columns.

### Saving

Reducers `saveClubProfile` (name, mission, goals, planning notes), `saveRoles`, `saveDirectory` (officer contact fields), `saveClubRules` (the `OrgSettings` numbers, reminder mode and event creators) and `saveAvailability` (`availabilityOverrides`, used by Calendar sync and Meeting time). Each changes only its own fields. `saveClubSettings` stays accepted for old callers (setup) and is no longer used by Settings. The study export maps the four new action names to the former `saveClubSettings`.

`trySave(action): { ok: true } | { ok: false; reason: "denied" | "invalid" | "storage"; message: string }`. "Denied" and "invalid" never show Retry.

`src/data/settingsDefaults.ts` holds every default and allowed range: club buffer, task length, reminder caps, weekly cap, follow-up days, event-creator default, and what a missing reminder mode means. Setup, Settings, validation and engine all read it. Withdrawn fields (`matchingMode`, `sendMode`, `quietHours`, `board`, workspace links) are no longer validated. `Person.channels` keeps every channel. The calendar-link key moves under the `platypus.` prefix.

`useSectionSave` (`src/components/settings/useSectionSave.ts`): 500 ms autosave for text and at once for choices, flushed on unmount and `pagehide`, rebased when the saved data changes underneath, one Undo, and the status for the section's save line.

### Tabs

| id | Label | Holds |
|---|---|---|
| `club` | Club | name, school (read-only, explained), mission, goals, planning notes; "Start a new club…" set apart with its warning |
| `people` | People & roles | chart and inspector (with Function), officer directory, invite link in the header, closed roles |
| `reminders` | Reminders & deadlines | reminder mode as option cards with their lines, weekly cap, days early, task length, reminder limit, follow-up days with help |
| `permissions` | Permissions | generated "Who can do what", event creators by role |
| `workflow` | Workflow | templates and teams (teams are edited only here) |
| `onboarding` | Onboarding & handover | readings and checklist |
| `playbook` | Playbook | managers, tips, reported answers (Admin is gone) |
| `me` | My preferences | Profile, Notifications, Schedule (busy weeks, extra days in one group, calendar sync; free times link to Team › Meeting time), Appearance, Data |

Old links map: `roles` → `people`, `admin` → `playbook`, `links` → `club`, `?reminders=1` → `reminders`. The active tab is kept in `?tab=`. Every current officer sees every tab except Workflow; tabs they cannot change are read-only with a "Managed by …" line. My preferences shows only the parts that apply: incoming officers read-only with a note, former officers Profile and Data read-only, advisors without the personal buffer and busy weeks.

### Section contract (`SettingsSection`)

One card at full body width; one 18px serif heading named like the nav item; on the right, the section's actions and its one save line ("Saving…", "Saved · Undo", "Saving failed · Retry", or the reason it cannot be changed); an optional one-line intro; sub-groups are subheadings, not more cards; controls are form-grid fields, the shared option cards, or checkboxes, all in the brand teal; at most one disclosure, named for what it holds; read-only looks the same everywhere.

## Waves

1. Data layer, in parallel: capabilities and roles (`perm-model`); save pipeline and defaults (`save-data`).
2. Interface, in parallel: the Settings shell, tabs and section contract (`shell`); People & roles, Permissions, read-only views and My preferences (`role-views`).
3. Integration, checks, `docs/PROGRESS.md`, push.

The entry bundle limit (550,000 bytes) binds: the walkthrough's step screens were moved to their own chunks first (549,947 → 505,495 bytes). New Settings code stays in the lazy Settings chunk.
