# Handoff: Preview 24 fix thread (ported onto the Codex base)

Branch `integ/fix`, based on `fix/batch1-pre-study-fixes` at `991e0314` (which holds Codex's commits `fa48a57`..`991e031`). This
replaces the held branch `held-fix` (based on `fed897f`), whose own handoff is in git history at `held-fix:docs/handoff/fix.md`.
Rule from Juanxi (2026-12-13): where Codex and the held Claude branch built the same feature, Codex's version is the base and only
the pieces it lacked were ported. Nothing here is on Preview 24 yet; the integrator merges and pushes.

## Commits, oldest first

| Commit | What it changes | Ported from |
|---|---|---|
| `3d2e3639` | A token renewal that auth-js discards (another renewal saved first) no longer signs out: `refresh()` reads the saved session. Start-up retries once on a 401 while a session is saved. Codex's 14-day rule (`sessionLifetime.ts`) stays the only session limit. | `1d89718` |
| `463eef22` | A Deploy Preview's own 401 (Netlify team sign-in lapsed, no Platypus JSON `reason`) is `locked`: no renewal, no sign-out, edits wait and retry, Reload is offered, and the locked line clears on the next read that gets through (also when nothing changed). | `2589889`, `3ae378e` |
| `ca77b0a1` | Codex's `/api/club/backup` (`src/server/clubBackup.ts`) stays the only backup endpoint. It now omits calendar links and the invite code, keeps grant ids but drops the signatures of signed task and officer links in every string, keeps Undo copies (`changeSets`) and access grants out, records test-mode notes (`actingAs`, `clubDate`) in the change history, checks the President on today's club (`catchUpToday`), and fills in each current seat's sign-in email from Supabase Auth when the club has not recorded it (`memberAccountEmails` in `netlify/lib/supabase.mts`; 4 s per lookup, 8 at a time, skipped above 200 seats; a failed lookup leaves the address out instead of failing the backup). | `f306307`, `3ae378e` |
| `485de07e` | On the server, the President's "Export my data" downloads the personal file and, beside it, the full club backup (Codex's endpoint), in place of Codex's separate "Export club backup" button. A failed club backup shows its own message with "Retry club backup". | `f306307` |
| `2f14b45e` | Team opens on Your cheers at full width; the Workload card is hidden for every viewer (code kept as `WorkloadCard`). Tour slide and the e2e specs that hovered the workload meter (`feel`, `dx-12-sheet`; `research-events` was later deleted with research logging) now use a cheer row's hover card. | `acef044` |
| `db6cba52` | An older club task whose only reason is the filler "Supports our club's plan." opens Edit with an empty instructions box. | `acef044` |
| `b280e19c` | Server mode, no demo wording: a new task for someone else says "No email was sent: email is off for this club." when no assignment email can be queued; `saveProblem` never answers "storage" on the server; the error page offers Reload only and says the club's data is safe on the server; Settings' older club materials say "Saved with the club.". | `1614660` |

## Dropped in favour of Codex (already there)
- Sign-in: held's 14-day rule counted from the sign-in time; Codex's single 14-day rule is kept.
- Held's second endpoint `GET /api/club/club-export` (`clubExport.ts`, `clubExportContracts.ts`, `src/data/clubBackup.ts`): not ported; Codex's `/api/club/backup` with its paged `audit_events` history is used.
- New task optional Notes, the hidden filler line in Task Details, the hidden "File upload is unavailable in this view." line, and the points left this week always shown: Codex already had them.
- Cheers that promise no email on the server: Codex already hides the email preview and says "Cheer sent to …" in server mode.
- The `club-text` manual chunk from `acef044`: not needed; the largest initial chunk is 531,235 bytes.
- The new-task email dialog's buttons were not touched (another worker reworded that dialog).

## Checks at `b280e19c`
`npx tsc --noEmit -p tsconfig.json`, `npm run -s typecheck:netlify`, `npm run -s lint`: pass. `npx vitest run`: 275 files, 3,350/3,350.
`npx vite build`: largest initial chunk `index-*.js` 531,235 bytes (budget 550,000). Playwright cannot run here; the three e2e specs
above were updated by reading and need a CI run.

## Superseded by Codex's Preview 24 sign-in recovery (`7e4ffe4e`, `d73c2008`)
Merged into `integration/preview-24-held` on 2026-12-14 with Codex as the base. Codex's renewal replaces `3d2e3639` entirely:
`auth.refresh(rejectedToken)` reads the saved session only after an `AuthRefreshDiscardedError` and accepts it only for the same
session (`sameSession`); `clubApi` replays a refused request once with `retryOf`, also for the start-up `bootstrap` call. The
start-up retry from `3d2e3639` (`retried` in `ServerRoot.tsx`) was removed so a refused start-up is not retried twice; its
ServerRoot tests now check Codex's single refresh-and-replay instead. The held real-SDK renewal test in `auth.test.ts` is kept
(now passing the rejected token). `463eef22`'s `locked` check runs before any renewal, so a 401 without Platypus's JSON
`reason` never refreshes, replays or signs out.

## Open
- Codex's backup is President-only; the held branch also let the vice president export. Kept President-only; widening it is Juanxi's call.
- The President now gets two downloads from one click; a browser may ask once to allow multiple downloads.
- `e2e/server-smoke.spec.ts` signs in as the President and clicks "Export my data"; its mock does not serve `/api/club/backup`, so a
  club-backup error line appears after the personal download. The spec only checks the personal file, so it should still pass.
- The Supabase Auth admin lookup (`/auth/v1/admin/users/{id}`) has not been tried against the hosted project. No migration,
  Netlify or Supabase setting change is needed; it uses the existing server key.
