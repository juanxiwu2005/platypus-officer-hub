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
| Database | `supabase/migrations/` | `clubs` (one row per club: the `DemoState` JSON, a version number, the invite code, an IANA time zone, an optional school), `club_members` (which account holds which person in which club), `schools` (tenancy root, not yet used by a screen) and `audit_events` (who changed which club and which kinds of action, written in the same transaction as the change). Row-level security is on for both; browsers cannot read or write `clubs` at all, and can read only their own `club_members` rows. Creating a club and joining one are database functions that only the server key may run. |
| Server API | `netlify/functions/club.mts`, core in `src/server/core.ts` | `/api/club/me`, `/load`, `/actions`, `/create`, `/join`. Each request carries the Supabase access token; the function checks it with Supabase Auth, finds the membership and its person, then runs the **same reducer** the browser runs, with `viewerId` forced to that person. A change the app's rules refuse for that person is refused on the server too. Writes use the version number (compare and swap) and retry on the latest copy, so two officers never overwrite each other's whole club. |
| Sign-in | `src/server/` (a separate chunk, loaded only when the server is on) | Supabase Auth: email and password accounts confirmed by email (since `feat/server-signup`, see Accounts below), with the magic link or 6-digit code as a second way in. The session gate decides: sign in → join (an invite link; signed out, the seat is picked first) → create or join a club → the club. |
| Sync | `src/server/sync.ts`, `StoreProvider` `remote` option | The browser applies an action at once (as today), sends it to `/api/club/actions`, then takes the server's copy as the truth and re-applies anything still waiting. It checks for other officers' changes on focus and every 15 seconds. A refused change rolls back with a notice. |

## Server-side permissions in step 1

1. Only members of a club can load it or change it; the database denies everything else by default.
2. Every change runs as the signed-in person. "View as" (`setViewer`), demo reset/import (`reset`, `replace`), the simulated
   clock (`advanceClock`) and the same-browser link actions (`officerAction`, `taskAccessAction`) are refused on the server.
   `saveProfile` ignores the invite code, so a member changes only their own profile.
3. The club's date is the real date in the club's own time zone (`clubs.timezone`, Arizona until a club names another); the server moves it forward when a day passes.
   Every save also writes an `audit_events` row with the account, the seat and the action type names. It never stores what an action held.
4. Joining: an invite link names the club's invite code and an open officer seat. The first signed-in account to claim the seat
   holds it; a seat already held cannot be claimed again.
5. One club per account (2026-12-05, [ADR 0001](../adr/0001-one-club-per-account.md)): creating a club or joining another one is
   refused while the account belongs to a club.

### Preview 24 club access and rollout

The signed-in entry loads one member-scoped workspace directly from `/api/club/bootstrap`. A heartbeat can first check the
stored club version and its date. The browser receives only the fields allowed for its current seat. Submission history uses a
separate permission fingerprint and a bounded task cursor, independent of unrelated club changes.
[Submission history](TASK_SUBMISSION_HISTORY.md) and [private task attachments](TASK_FILES.md) describe the read paths.

The client sends its verified seat as `expectedPersonId` in every `/actions` request. The server compares it to the account's
current binding before reducing changes, and the save transaction checks the same binding inside the club lock. Tabs opened
with the previous client need to reload before editing. Settings and workflow publication report success after server
confirmation. Confirmed action groups commit together, and transient retries reuse the same request ID.

Apply the Preview 24 migrations in filename order in a staging copy before updating the hosted client. Private profiles and
high-growth history can be backfilled one club at a time with `backfill_club_phase_a(club_id, version)`. A shadow is checked
against the stored version and exact JSON before use. The original state remains authoritative in Phase A. New assignment
email intents enter the held outbox in the same transaction as the change. The study log stays in the browser.

## Status (2026-12-03)

Built and verified; server mode is **off** everywhere until the owner sets the variables below. Nothing on `main` changes.

| Work package | Worktree branch | Result |
| --- | --- | --- |
| Database | `feat/server-db` | Migration `club_storage` applied to `wfdmptwilszjuzcvtkvu` on 2026-12-03 (privileges and the live publishable-key probe checked there; the existing `connection_test_events` table was left alone). It was first applied to the unused project `kvfekliclfnxfszgkspb`. Checked in a rolled-back transaction and against the live API with the publishable key: anonymous and signed-in browsers cannot read `clubs`, cannot change memberships, cannot call `create_club`/`join_club`. |
| Database 1b | `fix/batch1-pre-study-fixes` | Migration `audit_and_tenancy` applied to `wfdmptwilszjuzcvtkvu` on 2026-12-03, from the architecture review below. Checked in a rolled-back transaction: a save writes the new version and its audit row together, a save on a stale version returns null and writes nothing, joins are audited, and browsers have no rights on the new tables or on `save_club`. The server saves through `save_club` and dates each club by its own time zone (4 new unit tests). |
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

## Test-mode member switching

**Request (Juanxi, 2026-12-03):** "We are still in the testing phase. Keep my ability to switch between different members'
permissions so I can test quickly." In server mode the server refuses `setViewer`, so this is a separate, server-checked switch.

- **Off by default.** It works only when the Netlify function environment has `PLATYPUS_TEST_VIEW_AS` = `on`. The browser learns
  that it is allowed from the server (`testViewAs` on the club snapshot from `/load`, `/actions`, `/create` and `/join`), never
  from a build flag, so editing the page cannot switch it on.
- **Who.** Only an account whose seat holds the club's president role in the current club record. Everyone else is refused.
- **How.** The browser sends `actAs` (a person id) with `/load` (query) and `/actions` (body). The server checks the flag, the
  president seat and that the person is in the same club, then runs the reducer with `viewerId` forced to that person, so the
  app's own permission rules apply as that member. A refused `actAs` on `/actions` fails the whole request (400, nothing saved,
  never run as the president instead); on `/load` it is ignored and the club loads as the account's own seat.
- **Screen.** A "Test · View as" pill next to the account menu, using the demo's "View as" list, and a "Testing as <name>" line
  under the top bar with a "Back to me" button. Switching changes only the local viewer; it never sends `setViewer`. Each waiting
  action keeps the person it was made as. With the flag off nothing of this is shown; the demo build is unchanged. In server mode
  the demo's "Viewing as … Switch back" line is no longer shown (its button sent the refused `setViewer`).
- **Audit.** `audit_events.person_id` and `actor_user_id` stay the real seat and account; the acted-as seat goes into
  `detail.acting_as`. Migration `supabase/migrations/20261203020000_audit_acting_as.sql` adds an optional `p_acting_as` to
  `save_club` (no new column). **Applied to `wfdmptwilszjuzcvtkvu` on 2026-12-03** at Juanxi's request, after a rolled-back dry run there: a plain save and a save with `p_acting_as` both wrote the new version and one audit row (the second with `detail.acting_as`), a stale version returned null, and `anon`/`authenticated` cannot execute it. Calls without `p_acting_as` work unchanged, so the current previews keep saving.

**Owner steps.**

1. ~~Apply migration `20261203020000_audit_acting_as` to `wfdmptwilszjuzcvtkvu`~~: done 2026-12-03.
2. Netlify → Site configuration → Environment variables: set `PLATYPUS_TEST_VIEW_AS` = `on` for the **Deploy previews** context
   only. **Never set it for Production.** Remove it once testing ends.

**Risk.** While the flag is on, the president's account can read every member's view and save changes as any member of the club;
the audit row is the only record that the president, not the member, made the change. A leaked president session can therefore
act for anyone in that club (no other club). This is acceptable only for test clubs on Deploy previews with fictional data.

## Accounts: passwords, create or join, seat-first invites (2026-12-03, branch `feat/server-signup`)

Juanxi asked for a calmer sign-in screen (modeled on Apple Account and American Airlines' Jetnet), email and password accounts,
a choice between creating and joining a club, staying signed in, and invite links that ask for the seat before the account.

- **Screens** (`src/server/client/AccountScreens.tsx`, words in `copy.ts`, styles in `src/styles/server-mode.css`): one centred
  panel with the mark, one title, large fields, one primary button and quiet links. Sign in (email and password; "Forgot
  password?" and "Email me a sign-in link instead", which keeps the link and 6-digit code), Create account (email, password,
  confirm; at least 8 characters and a match, shown inline), Check your email (resend), Reset your password, Set a new password
  (after a reset link: `type=recovery` in the address or the `PASSWORD_RECOVERY` event), and Get started (create a club, or paste
  an invite link or code). Screenshots: `screens/sign-in.png`, `screens/sign-up-375.png`, `screens/join-seat.png`.
- **Create or join.** A signed-in account with no club and no invite in the address now sees Get started instead of going
  straight to founder setup. Reloading during founder setup (`#/welcome/founder…`) stays there.
- **Seat first.** `GET /api/club/seats` no longer needs a token; it returns only the club's name and its unclaimed officer seats.
  A signed-out person on `#/join?invite=…` picks a seat, then creates an account or signs in. The seat is kept in localStorage
  (`platypus.server.pendingJoin`, beside `platypus.server.returnTo`) through the confirmation email and claimed at the next
  signed-in start, then the member welcome opens. The first account to claim a seat still holds it; a taken seat returns to the
  list with the server's message. A confirmation link opened on another device has neither key, so that person sees Get started
  and pastes the invite again.
- **Staying signed in.** The session stays in localStorage with automatic token refresh. A 401 from `/api/club/*` now refreshes
  the token and retries once; only a 401 on the fresh token, or a session Supabase no longer has, signs the browser out. A
  refresh that cannot reach Supabase is treated as a lost connection (the saved session is kept and the screen offers Try again).
- **Checked** with the production build and the flag on, Supabase Auth and `/api/club/*` mocked with Playwright: 28 checks
  (wrong password, unconfirmed account and resend, reset email, reload and a new tab stay signed in, a 401 refreshes instead of
  signing out, pasted invite, founder start, inline sign-up errors at 375px without overflow, seat → sign-up → confirmation link
  → joined → member welcome, taken seat, reset link → new password, dark mode, reduced motion). The live project was not called.

**Owner steps in Supabase (project `wfdmptwilszjuzcvtkvu`) before this works on a preview:**

1. **Authentication → Sign In / Providers → Email:** enabled, with email and password sign-in allowed, and **Confirm email** on.
   Keep "Secure password change" off unless a recent sign-in is wanted before every password change. Minimum password length 8
   (the screens check 8 too).
2. **Authentication → URL Configuration → Redirect URLs:** the production address and
   `https://deploy-preview-*--platypus-officer-hub.netlify.app/**` (as in step 2 above). Confirmation, reset and sign-in links
   return to the page's root, so the root of each address must be allowed.
3. **Authentication → Emails → Templates:** **Confirm signup** keeps `{{ .ConfirmationURL }}` (add `Your code: {{ .Token }}` only
   if the code sign-in should also work from that email); **Reset Password** keeps `{{ .ConfirmationURL }}`; **Magic Link** keeps
   `Your code: {{ .Token }}` from step 4 above. Short English subject lines, for example "Confirm your Platypus account" and
   "Reset your Platypus password".
4. **Custom SMTP** (step 3 above) is now needed before officers sign up: every new account sends a confirmation email.

## Architecture review of PR #21 against this build

Juanxi supplied the PDF "Platypus Officer Hub: from a single-club prototype to a multi-school product" (review of
`328208a`, 2026-12-02) and asked for the code to be audited against it and the necessary tables created. Its own note says the
table names are planning names and the final fields follow the first working end-to-end flow, so only what that flow needs
was built. Everything else stays a named later step.

| Review recommendation | State | Decision |
| --- | --- | --- |
| Two gates: API checks the account, the club and the action; the database enforces it too | Done | Membership is checked on every request; row-level security is on, browser roles have no table or function rights. |
| Stable ids, `created_at` / `updated_at`, a `version` on records edited at the same time | Done | UUID keys; `clubs.version` with compare and swap and retry on the newest copy. |
| One person in several clubs | Deferred: one club per account (2026-12-05) | `club_members` is keyed by (club, account); a unique index on `club_members.user_id` keeps one club per account for now, and `/create` and `/join` answer `already_in_other_club`. Dropping that index and adding a club switcher is the later step: [ADR 0001](../adr/0001-one-club-per-account.md). |
| Audit of who changed what, in the same transaction as the change | Done in this step | `audit_events` and `save_club`; metadata only. Retention is not set yet: decide it before real clubs grow the table. |
| Schools as the tenancy root and a time zone stored as an IANA name | Done in this step | `schools`, `clubs.school_id` (nullable) and `clubs.timezone`. No screen sets either yet; a club sits in `America/Phoenix`. |
| Invites are expiring, scoped links that store only a digest | Not done | The invite code is a plain UUID in `clubs` and in the club record, never expires and every member can read it. Needs an invite flow change. |
| Members see what they are allowed to and their own private data | Not done | Every member receives the whole club record (see Limits above). |
| Roles, terms and handoff as rows (`roles`, `role_terms`, `club_memberships.status`) | Not started | Waits for the first end-to-end flow and the per-person filtering; the club record still holds them. |
| Events, tasks, budget lines and workflow versions as rows | Not started | Same: one JSON record per club is enough for the two-phone acceptance test (create a task on one phone, receive it on the other). |
| Outbox, email deliveries, provider callbacks | Step 2 | Reviewed design: a work table claimed in small batches, one stable id per planned send, retry with backoff. |
| `import_batches` for moving the old browser data | Not needed | First sign-in starts fresh by decision; add it only if Juanxi later wants an import. |
| Separate development, test and production databases | Open | One Supabase project serves previews today. Create a second before production is switched on. |

Acceptance for the first flow, from the review: phone A signs in, creates a task in the club; phone B signs in and receives it;
an account in a second club cannot see the first club's private content.

## Next (not started)

- Filter the club record per person before it leaves the server (private fields, task drafts).
- Step 2: automatic email sending from the server, on a schedule, instead of from an open browser tab.
- Onboarding phase 2 (`docs/onboarding-redesign/PHASE2_TOUR_PLAN.md`), now unblocked.
- A Playwright project that builds with the flag on, so CI covers server mode.
