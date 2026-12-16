# Pre-launch audit (December 15-16, 2026)

Juanxi asked for a multi-agent pre-launch audit of PR #24 with a senior review, fixes for everything found, green checks, then a merge to `main` (his message approves that merge). This note is for whoever takes over (Claude or ChatGPT/Codex).

## What was found and fixed

Seven auditors (sign-in and onboarding, server security, events and tasks, reminders and email, handover/Playbook/AI, settings/privacy/admin, build/deploy/performance) and one senior reviewer. The fixes landed as merges of `audit/wp1` to `audit/wp6`.

- **Load failure Juanxi saw on Preview 24** ("The page's files did not download"): Netlify request logs showed every request returning 401 because the team sign-in for Deploy Previews had expired. Production has no such wall. On a non-production build the error page now checks for that and says "This preview needs you to sign in to Netlify again." with a **Sign in to Netlify** button (`src/lib/previewAccess.ts`).
- **Reminders tell the truth when the site sends no automatic email** (F-01): the snapshot carries `reminderEmail`; founder setup saves review mode when automatic email is off; Settings, Today and the board say so.
- **Server**: test-only "view as" needs a test club (F-02); club document size cap of 2,500,000 characters on member actions (F-03); sync stops when the answer is for another account (F-05); assignment email checks reminder consent, and production mail refuses an origin other than the site's own (F-15); scheduled task-file cleanup cannot fail loudly (F-13); "on this preview" wording removed (F-12); `/#/admin` says "Pilot measurement has not been started on this server." (F-22).
- **Browser safety**: an inner error boundary never reloads over unsaved changes (F-04); invite links always offer a way in and a saved seat is never claimed silently (F-07 to F-09); sign-out waits for saves and asks if they are still pending (F-10); idle-expired sessions are removed (F-11).
- **Club data rules**: account mode writes no on-device change log (F-14); Undo of an applied change refuses once the records changed since (F-16, `ChangeSet.after` fingerprints); task and event edits are validated (F-17); feedback reports are bounded (F-18); Team tasks hide cancelled/archived events (F-19); the new-task form checks the event right and shows no false success (F-20); only the President updates the President handover copy (F-21).

## Owner decisions taken (he answered: do all four as recommended)

1. **Club invite checks the seat's saved email** (O-1): a seat with a saved operational email can only be claimed by an account whose verified email matches (case-insensitive). Seats without one stay first-come. Handler only; the database function `join_club` has no address check.
2. **Preview database key** (O-2): after launch, remove `SUPABASE_SECRET_KEY` from Deploy Previews or give previews their own Supabase project. **Not done yet; ask Juanxi again before changing it.**
3. **AI changes wait for Apply** (O-5): changes the model proposes in Ask show as a review card; small edits apply with the viewer's own rights (`ownEditProblem` in `src/data/changeReview.ts`). Typed local commands still apply directly. Playbook-question replies carry no changes card.
4. **Privacy policy 1.1 editorial correction** (O-6): text fixes only, version stays 1.1, nobody re-accepts. Note in Section 19.

## Production setup (December 15-16)

- Juanxi set `SUPABASE_SECRET_KEY` for Production himself, and set Supabase Auth Site URL to `https://platypushub.com` with redirect URLs for `platypushub.com/**`, `www.platypushub.com/**`, `platypus-officer-hub.netlify.app/**` and the Deploy Preview pattern.
- `platypushub.com` is the production custom domain. If `PLATYPUS_MAIL_ORIGIN` is ever set in production it must equal the production `URL` origin (`https://platypushub.com`) or mail turns off (R-07).
- Production keeps reminder email, assignment email, test tools and the pilot off.

## Deferred (not blocking launch)

A07, S7, A13, A14, S8, CSP (S9/BD-05), E2, E8-E13, R-05/06/08-11, H-06-H-08, P-05/P-08, BD-02-04 (coordinate with Codex PR #27), BD-07-12, O-3, O-4 (consent split before production mail), O-7, O-8, O-10, Supabase leaked-password protection. The stale-reply notice in Ask (`AskPanel.tsx`) only covers typed commands now; AI changes wait in the review card instead.
