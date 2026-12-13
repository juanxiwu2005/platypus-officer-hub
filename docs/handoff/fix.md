# Handoff: Preview 24 fix thread (held commits)

Branch `claude/held-fix`, based on `fix/batch1-pre-study-fixes` at `fed897f`. Not rebased onto the later Codex commits (`fa48a57`..`991e031`). Pushed for the integrator; nothing here was on Preview 24 yet. Juanxi asked on 2026-12-13 that work be noted on GitHub so another assistant can take over.

## Commits, oldest first

| Commit | What it changes | Main files |
|---|---|---|
| `1d89718` | Sign-in lasts 14 days, counted from the sign-in time (`amr` in the access token). A renewal that auth-js discards (another renewal saved first) no longer signs out: `refresh()` reads the saved session. Start-up retries once on a 401. | `src/server/client/auth.ts`, `ServerRoot.tsx`, `copy.ts`, tests `auth.test.ts`, `ServerRoot.test.tsx` |
| `acef044` | New task form: optional Notes (kept as `instructions`). Hides the filler line "Supports our club's plan." and "File upload is unavailable in this view.". Team page: Workload card hidden (code kept as `WorkloadCard`), Cheers fills the top, points left this period always shown. `club-text` manual chunk to keep the entry chunk under 550,000 bytes. | `NewTaskDetail.tsx`, `newTaskDetail.css`, `taskDetails/taskNote.ts`, `changeReview.ts`, `TaskDetail.tsx`, `TaskEditPanel.tsx`, `TaskSubmission.tsx`, `Team.tsx`, `YourCheers.tsx`, `tourSlides.ts`, `vite.config.ts` |
| `1614660` | No demo wording in server mode: cheers no longer promise an email; a new task for someone else says "No email was sent: email is off for this club." when email cannot be sent; "Can't save in this browser" cannot show on the server; the error page offers Reload only; Settings' older materials say "Saved with the club.". | `cheers/*`, `Tasks.tsx`, `store.tsx` (`saveProblem`), `AppErrorBoundary.tsx`, `ClubSettings.tsx` |
| `2589889` | Netlify's team sign-in on Deploy Previews answers `/api/club/*` with its own 401 (no function run) when it lapses; the app then renewed and signed out (seen 2026-12-12 18:24Z, five sign-ins in a row). A 401 without Platypus's JSON `reason` is now `locked`: no renewal, no sign-out, edits wait, Reload button. | `src/server/client/api.ts`, `sync.ts`, `Workspace.tsx`, `ServerRoot.tsx`, `copy.ts` |
| `f306307` | Club lead's "Export my data" is a full club backup: `GET /api/club/club-export` (president or vice president only) with the full club state, members with account emails, and the `audit_events` history, plus the personal export, in `platypus-club-backup-DATE.json`. | `src/server/clubExport.ts`, `clubExportContracts.ts`, `handler.ts`, `contract.ts`, `netlify/functions/club.mts`, `netlify/lib/supabase.mts`, `src/data/clubBackup.ts`, `store.tsx`, `MySettings.tsx` |
| `3ae378e` | Senior review fixes: the locked line clears on any read; signed task links and Undo copies are redacted in the backup; lead check uses today's club; account-email lookups time out after 4 s. | same as above |

## Checks at `3ae378e`
`npm run lint`, `npx tsc --noEmit -p .`, `npm run typecheck:netlify`, `npx vitest run` 269 files 3,327/3,327, `npm run build` (largest initial chunk 546,171 bytes). Playwright runs in CI only.

## Overlap with the Codex commits on `fix/batch1-pre-study-fixes`
- Sign-in: Codex added a 14-day inactivity limit (`sessionLifetime.ts`). Keep one 14-day rule (Codex's, per Juanxi). Still carry over from `1d89718` the discarded-renewal fix in `refresh()` and the start-up retry, and all of `2589889` (the preview 401); Codex's `refresh()` still returns "gone" when auth-js discards a renewal, which signs people out.
- Backup: Codex added its own club backup (`/api/club/backup`, `src/server/clubBackup`). Keep Codex's. Compare it with `f306307`/`3ae378e` for: signed task links and grant signatures redacted, Undo copies (`changeSets[].before`) redacted, calendar links and invite code omitted, history from `audit_events` complete, member account emails.
- Cheers, Tasks, Team, store and TaskDetail files were also edited by Codex: merge by hand.

## Unfinished
- Backup history paging assumes Supabase's default 1,000-row page limit.
- Member account-email lookup (`/auth/v1/admin/users/{id}`) was not tried against the hosted project.
