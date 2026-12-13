# Handoff: usage tracking and the admin page (branch `claude/held-usage`)

Status on December 12, 2026 (America/Phoenix): built and tested locally, **held** by Juanxi until the other Preview 24 changes are merged. Not on `fix/batch1-pre-study-fixes`, not on Preview 24, nothing applied to the hosted Supabase project. Decision record: [usage tracking plan](../usage-tracking/PLAN.md).

## What the branch adds

1. `6a64881d` Usage tracking and the admin dashboard.
   - Database: `supabase/migrations/20261212020000_usage_tracking.sql` (tables `usage_events`, `email_events`, `platform_admins`; RPCs `record_usage_events`, `record_email_event`, `admin_usage_summary`, `admin_usage_export`, `purge_usage_before`; service_role only). SQL tests: `supabase/tests/usage_tracking.sql`.
   - Server: `src/server/usage/*` (contract, ingest, task events, mail ref, Resend webhook, admin), `netlify/lib/usageStorage.mts`, functions `usage.mts` (`POST /api/usage`), `resend-webhook.mts` (`POST /api/resend-webhook`), `admin-usage.mts` (`GET /api/admin/usage`), `usage-retention.mts` (daily).
   - Edited: `src/server/handler.ts` (optional `ClubDb.recordUsage`, called best effort after an accepted `actions` save), `netlify/functions/club.mts`, `netlify/lib/assignmentEmail.mts` (link gets `?m=<ref>`, tags `kind` and `ref`, optional HTML body, optional `sent` recorder), `netlify/functions/assignment-email.mts`.
   - Browser: `src/server/client/usageTracker.ts` mounted in `Workspace.tsx`; `AdminDashboard.tsx` at `#/admin` routed in `ServerRoot.tsx`; `src/styles/admin.css`; copy in `src/server/client/copy.ts` (`admin`).
2. `e47916b1` "Reported answers" on the admin page: `view=reports` reads every club's `state.feedback` (Ask "This is wrong") and `state.playbook.reports`.

## Not done yet (each needs Juanxi's yes)

- Back up, then apply `20261212020000_usage_tracking.sql` to the hosted project.
- Add his account: `insert into public.platform_admins (user_id, note) values ('<his auth user id>', 'owner');`
- Netlify variables for Deploy Previews: `PLATYPUS_USAGE_TRACKING=test`, `PLATYPUS_EXPORT_SALT` (long random value). Later: `PLATYPUS_USAGE_KEEP_DAYS`.
- Privacy policy 1.1 must ship with this (another thread owns it). It must also say the admin can read reported answers and members' notes.
- Email: account and task emails both send from `mail.platypushub.com` for now (his decision), so Resend open and click tracking stays **off**, and `PLATYPUS_MAIL_HTML` and `RESEND_WEBHOOK_SECRET` stay unset. The `?m=` link still records "landed" without Resend tracking.

## Safe before the tables exist?

Yes, with one caveat.

- `PLATYPUS_USAGE_TRACKING` unset means `off`: `/api/usage` answers `recording:false` without touching the database, the club save records nothing, and the mail queue records no `sent` rows. The browser tracker stops sending for the page load after `recording:false`.
- If the mode is set but the migration is missing, Supabase answers PGRST202/PGRST205 and every caller treats that as "not set up": `/api/usage` answers `recording:false`, the club save ignores it, `/api/admin/usage` answers 503 `not_set_up` (the page says usage tracking is not set up), the retention job does nothing, and `/api/resend-webhook` answers 503 without its secret.
- Caveat: the assignment email link and tags changed, so an email that is mid-retry when this deploys stops with `envelope_changed` instead of sending. Deploy when the outbox has no pending retries.

## Checks run

`npx tsc --noEmit -p tsconfig.json`, `npm run typecheck:netlify`, `npm run lint`, `npm test` (274 files, 3,423 tests before the reports commit; the reports commit adds 4 more and its files pass), `npm run build` (demo entry chunk unchanged at 549,923 bytes), SQL tests on a local PostgreSQL 16 with all migrations applied in order.

## Merging onto the Preview 24 branch

Rebase onto `fix/batch1-pre-study-fixes`. Likely conflict spots: `src/server/handler.ts`, `src/server/client/Workspace.tsx`, `ServerRoot.tsx`, `copy.ts`, `netlify/lib/assignmentEmail.mts`, `docs/PROGRESS.md`. Keep `routeTemplate` in `src/server/usage/ingest.ts` in step with the routes in `src/App.tsx`. After the rebase, rerun the checks above.
