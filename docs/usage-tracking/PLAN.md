# Usage tracking for the club pilot

Owner decision, December 12, 2026 (America/Phoenix). Juanxi asked for detailed usage data from the 5 to 10 clubs that will test Platypus, a list of what is and is not recorded, and an admin dashboard with downloads that he and Claude can both use. The full plan he approved is the Claude Doc on pilot data tracking and the admin dashboard (written in Chinese); this file is the repository record.

## What is recorded

| Source | Rows | Where |
| --- | --- | --- |
| Browser (`src/server/client/usageTracker.ts`) | `session_start` (device class, referrer email/direct/other), `session_ping` (active and visible milliseconds), `page_view` (route template), `feature` (Ask AI used, AI answer source and time, Details opened, reminder, export), `email_link_opened`, `client_error` (kind only) | `public.usage_events` |
| Server, after an accepted `/api/club/actions` save (`src/server/usage/taskEvents.ts`) | `task_created`, `task_assigned`, `task_claimed`, `task_status` (from/to), `task_target_changed`, `task_done` (with the effective deadline and the done day), `task_reopened`, one `action` row per accepted action type | `public.usage_events` |
| Assignment email queue and the Resend webhook | `sent`, `delivered`, `delivery_delayed`, `opened`, `clicked` (task link or other, never the URL), `bounced`, `complained`, `landed` (the app opened from the email link) | `public.email_events` |

Each row carries the account id, the club, the member seat, the session id, the time, the template id and step key of a task, and nothing typed by the member.

## What is never recorded

Typed text (questions to Ask AI, task titles in events, messages, notes), keystrokes, screen recordings or session replay, mouse paths, IP addresses, user agents, clicked URLs, email bodies, and anything while an officer views the club as another member. Task titles appear only in the admin's `tasks` CSV, read from the club's current state.

## Switches (Netlify environment variables)

- `PLATYPUS_USAGE_TRACKING`: `off` (default, nothing is stored), `test` (only test clubs and platform admins), `on` (all clubs).
- `PLATYPUS_MAIL_HTML=on`: assignment emails also carry an HTML body, which Resend open tracking needs. Text stays the same.
- `RESEND_WEBHOOK_SECRET`: the signing secret of the Resend webhook pointed at `/api/resend-webhook`.
- `PLATYPUS_EXPORT_SALT`: the salt for pseudonymous ids in CSV downloads. Set it before the first export.
- `PLATYPUS_USAGE_KEEP_DAYS`: rows older than this are deleted daily (default 395, values under 30 ignored) until the pilot end date sets the 12-month retention.

Open and click tracking is a Resend domain setting. Account and sign-in emails must not be tracked, so task emails need their own sending subdomain with tracking on, separate from `mail.platypushub.com`.

## Admin access

There is no shared password. The owner signs in with his own account; `public.platform_admins` lists who may open `#/admin` and `/api/admin/usage`. Rows are added by hand (see the migration header). Claude reads the same data through the database tools.

The dashboard shows totals, weekly activity, clubs, pages, features, accepted actions, task flow (assigned to claimed, claimed to done, gap between actions, per workflow step), the email funnel, retention (day 1, 7, 14), hour-of-week activity, devices and onboarding. A "Reported answers" table (`view=reports`) lists every "This is wrong" report on Ask answers (`clubs.state.feedback`) and Playbook answers (`clubs.state.playbook.reports`) across clubs, open ones first, with the question, the answer, the reason and the member's note; reporters are pseudonymized. Downloads: `events`, `sessions`, `emails`, `tasks` (CSV, up to 25,000 rows each, account and seat ids replaced by salted hashes, formula injection neutralised).

## Privacy policy

Version 1.0 promised no analytics, no tracking links and that the browser log stays local. This tracking must ship together with privacy policy 1.1 (owned by its own thread), which discloses the rows above, the email tracking, the retention and the admin access, and asks members to agree again.

## Files

- `supabase/migrations/20261212020000_usage_tracking.sql`, tests in `supabase/tests/usage_tracking.sql`
- `src/server/usage/` (contract, ingest, task events, mail ref, webhook, admin)
- `netlify/functions/usage.mts`, `resend-webhook.mts`, `admin-usage.mts`, `usage-retention.mts`; `netlify/lib/usageStorage.mts`
- `src/server/client/usageTracker.ts`, `AdminDashboard.tsx`, `src/styles/admin.css`

Keep the static path list in `routeTemplate` (`src/server/usage/ingest.ts`) in step with `src/App.tsx`.

## Known limits

- Apple Mail Privacy Protection opens every email, so opens are approximate; clicks and `landed` are the reliable signals.
- An email still retrying when this ships fails with `envelope_changed`, because the link and tags changed. Deploy when the outbox is empty.
- Test clubs never send assignment emails, so the email funnel only fills in `on` mode.
- The browser sends once a minute to stay under the per-function request limit in `netlify/lib/http.mts`.
