# Server migration, step 1: sign-in, shared club storage, server-side permissions

**Decision (Juanxi, 2026-12-03):** move Platypus from browser-only storage to a server. Use Juanxi's existing Supabase project `Platypus`
(ref `wfdmptwilszjuzcvtkvu`, organization juanxiwu2005, free plan, region us-east-2). A second project, `platypus`
(ref `kvfekliclfnxfszgkspb`, organization Platypus), was created by mistake in this session because the Supabase connector could
not see Juanxi's organization. The first preview test then failed because Netlify pointed at his project and the tables existed
only in the other one. It is not used, and removing or pausing it is Juanxi's call. On first sign-in nothing is imported from the
browser: every account starts fresh. Step 1 covers sign-in, shared storage for a club and server-side permissions. Automatic
email sending is step 2. Work is built in separate git worktrees (database, server API, sign-in and sync) and integrated on
`fix/batch1-pre-study-fixes`; `main` changes only through a reviewed PR that Juanxi approves.

## What stays the same

- With the server switched off (`VITE_PLATYPUS_SERVER` unset), the app is byte-for-byte the current browser demo, and every
  existing unit and browser test runs unchanged. Production stays in this mode until Juanxi approves the switch.
- The club is still one `DemoState` document, and every change is still an existing reducer `Action`. No screen changes how it
  edits data.

## Architecture

| Part | Where | What it does |
| --- | --- | --- |
| Database | `supabase/migrations/` | `clubs` (one row per club: the `DemoState` JSON, a version number, the invite code) and `club_members` (which account holds which person in which club). Row-level security is on for both; browsers cannot read or write `clubs` at all, and can read only their own `club_members` rows. Creating a club and joining one are database functions that only the server key may run. |
| Server API | `netlify/functions/club.mts`, core in `src/server/core.ts` | `/api/club/me`, `/load`, `/actions`, `/create`, `/join`. Each request carries the Supabase access token; the function checks it with Supabase Auth, finds the membership and its person, then runs the **same reducer** the browser runs, with `viewerId` forced to that person. A change the app's rules refuse for that person is refused on the server too. Writes use the version number (compare and swap) and retry on the latest copy, so two officers never overwrite each other's whole club. |
| Sign-in | `src/server/` (a separate chunk, loaded only when the server is on) | Email sign-in through Supabase Auth: a magic link, or the 6-digit code from the same email. The session gate decides: sign in → join (an invite link) → set up a new club (the existing onboarding) → the club. |
| Sync | `src/server/sync.ts`, `StoreProvider` `remote` option | The browser applies an action at once (as today), sends it to `/api/club/actions`, then takes the server's copy as the truth and re-applies anything still waiting. It checks for other officers' changes on focus and every 15 seconds. A refused change rolls back with a notice. |

## Server-side permissions in step 1

1. Only members of a club can load it or change it; the database denies everything else by default.
2. Every change runs as the signed-in person. "View as" (`setViewer`), demo reset/import (`reset`, `replace`), the simulated
   clock (`advanceClock`) and the same-browser link actions (`officerAction`, `taskAccessAction`) are refused on the server.
   `saveProfile` ignores the invite code, so a member changes only their own profile.
3. The club's date is the real date in Arizona; the server moves it forward when a day passes.
4. Joining: an invite link names the club's invite code and an open officer seat. The first signed-in account to claim the seat
   holds it; a seat already held cannot be claimed again.

**Limits recorded for later steps:** every member receives the whole club record, including other officers' private fields
(the screens still hide them, as today). Filtering the record per person is a later step. The study log stays in the browser.

## Status (2026-12-03)

Built and verified; server mode is **off** everywhere until the owner sets the variables below. Nothing on `main` changes.

| Work package | Worktree branch | Result |
| --- | --- | --- |
| Database | `feat/server-db` | Migration `club_storage` applied to `wfdmptwilszjuzcvtkvu` on 2026-12-03 (privileges and the live publishable-key probe checked there; the existing `connection_test_events` table was left alone). It was first applied to the unused project `kvfekliclfnxfszgkspb`. Checked in a rolled-back transaction and against the live API with the publishable key: anonymous and signed-in browsers cannot read `clubs`, cannot change memberships, cannot call `create_club`/`join_club`. |
| Server API | `feat/server-api` | `/api/club/{me,load,actions,create,join,seats}`; 20 unit tests (handler with an in-memory database, REST adapter with a recorded fetch); the function bundles and answers 503/401/404/405 correctly under Node. |
| Sign-in and sync | `feat/server-auth` | Server-mode chunk, `StoreProvider` `remote`, `ClubSync` (5 unit tests). Browser check of the production build with the flag on, `/api/club/*` answered by the real handler: sign-in screen, founder setup creates the club once with no sample events, reload loads from the server, invite → seat picker → join → officer setup saved through `/actions`, view-as and reset refused, polling, sign-out. |

## Setup outside the code (owner actions)

1. **Netlify → Site configuration → Environment variables.** Start with the *Deploy previews* context only:
   - `VITE_PLATYPUS_SERVER` = `on`
   - `VITE_SUPABASE_URL` = `https://wfdmptwilszjuzcvtkvu.supabase.co`
   - `VITE_SUPABASE_PUBLISHABLE_KEY` = the `sb_publishable_...` key from Supabase → Project Settings → API Keys (public by design)
   - `SUPABASE_URL` = `https://wfdmptwilszjuzcvtkvu.supabase.co`
   - `SUPABASE_SECRET_KEY` = a secret key from the same page (`sb_secret_...`). Secret: paste it only into Netlify, never into
     chat, files or commits. Mark it as secret in Netlify.
2. **Supabase → Authentication → URL Configuration.** Site URL: the production address. Redirect URLs: the production address and
   `https://deploy-preview-*--platypus-officer-hub.netlify.app/**`.
3. **Supabase → Authentication → Emails → SMTP.** The built-in sender only reaches the project's own team members and only a few
   emails an hour: enough for Juanxi to test, not for officers. Add a custom SMTP sender before inviting anyone; it is also step 2's
   email sender.
4. **Supabase → Authentication → Emails → Templates.** Supabase's default emails carry only the link, so the sign-in screen's
   6-digit code is missing until the templates show it. Add `Your code: {{ .Token }}` to both **Magic Link** (returning accounts)
   and **Confirm signup** (an address signing in for the first time). The link keeps working either way.
   All four Netlify Supabase values must come from the same project (`wfdmptwilszjuzcvtkvu`): a URL or key from another project
   signs in there and then fails with `Supabase REST 404` in the function log, because the tables exist only where the migration was applied.
5. Production: set the same variables for the Production context only when Juanxi approves the switch. Until then production is the
   browser demo.

## Next (not started)

- Filter the club record per person before it leaves the server (private fields, task drafts).
- Step 2: automatic email sending from the server, on a schedule, instead of from an open browser tab.
- Onboarding phase 2 (`docs/onboarding-redesign/PHASE2_TOUR_PLAN.md`), now unblocked.
- A Playwright project that builds with the flag on, so CI covers server mode.
