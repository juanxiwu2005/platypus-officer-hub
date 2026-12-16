# Preview 24 acceptance round 3

Approved by Juanxi on December 6, 2026 (America/Phoenix). Reviewed baseline: `665f9408`, GitHub PR #24. The release target is the PR head `fix/batch1-pre-study-fixes` and the matching review branch `claude/bold-mendel-5muso7`.

## Implementation and acceptance

| Area | Implementation | Acceptance |
| --- | --- | --- |
| People & teams | Route a single President trunk to direct vertical taps, use a separate Advisor group, and derive anchors from rendered card geometry. Explicit reporting lines use dedicated channels. | Desktop and phone, long titles, multiple direct reports, an explicit Advisor relationship, resize and horizontal scroll. |
| Onboarding | Use one expandable five-step flow. Handoff Reading and the editable one-on-one checklist live in their corresponding steps. | Expand the corresponding step, preview/edit where allowed, preserve the draft when collapsing, and update the incoming officer’s copy. |
| Workflow layout | Use Deadline Groups for the built-in, new, existing and historical workflow data. Normalize old routes with their original offsets and preserve pinned definitions and live task records. Put Add task in editable team/group cells. Persist display order within a cell and use the resulting order in both views. | Blank, existing and published versions. One-, two- and three-day events. Add to the chosen team/group, reorder first/middle/last with visible room for insertion, reload, and check date and assignment stability. |
| Workflow management | Replace the old grouped menu with New workflow, Duplicate workflow, Use by default and Delete workflow. Archive templates, keep pinned events usable and restore from workflow management in Details. | Save, select the default and start a new event, inspect a historical revision, archive and restore, and open a pinned event without changing its version. |
| Conditions | Offer a workflow-wide manager from Advanced. Use stable condition IDs and published version snapshots. Common choices appear on the event form as buttons and other choices remain available under a disclosure. | Add, rename, reorder and delete a condition, verify dependent tasks and event preview, inspect an older event and retain historical answers. |
| Reminders | Show a horizontal weekday timeline around a due-date marker, split the before/day/after counts and put the selected rule in Details. Add directly from the chart. Confirm both directions of automatic sending and keep the existing server activation timing. Use calendar days, and keep personal planning margin and reminder delay separate. | Add, edit, drag, remove and undo a reminder; click and keyboard-select markers; cancel and confirm both automatic-sending transitions; Friday plus one day resolves to Saturday and the shifted reminder is counted once. |
| Playbook Settings | Move Tips permissions to Permissions and keep Playbook review focused on reports and answers. | Change the same permission using its established authorization and confirm reports and answers stay reachable. |
| Playbook import | Current members can submit paste, PDF, Word or an authorized Google Drive file. ASU AIR proposes source-cited experiences. The actual current President reviews candidates and publishes the selected set. Undo withdraws imported experiences and keeps the original in the private archive. | Synthetic member/President session and a second member denied access to another submitter’s private original. Edits, selection, publish, retry, undo, conflict protection, reload, and original retention. |

Assembly uses separate interface, workflow, conditions and importer worktrees, followed by a separate senior review of the integrated changes. Final checks run from the integration branch.

## Playbook import deployment

The API requires the feature switch `PLATYPUS_PLAYBOOK_IMPORT=on` and the existing server-mode Supabase connection. Apply the private archive and transactional RPC migration only to an authorized Supabase environment after an isolated migration rehearsal. ASU AIR must be configured for the background processor through the existing Netlify server-side AI setup. Missing processing configuration returns an explicit unavailable response. Hosted activation is verified independently of repository CI and local synthetic fixtures.

The Google Drive path uses Picker and the file-specific Google Drive scope. Set `VITE_GOOGLE_DRIVE_CLIENT_ID`, `VITE_GOOGLE_PICKER_API_KEY` and `VITE_GOOGLE_PICKER_APP_ID` for the preview’s approved Google Cloud project and origin. Clients without that configuration can use paste or upload. Source bytes and review candidates stay within the club’s private import boundary. Cross-club sharing and external data licensing are future decisions.

See [the project progress record](../PROGRESS.md) for the verification result.
