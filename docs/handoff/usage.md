# Handoff: usage tracking and the admin page (`held-usage` ported onto Codex's pilot analytics)

Status on December 13, 2026 (America/Phoenix): ported by Claude on branch `integ/usage` (base `991e0314`). Not pushed, nothing applied to the hosted Supabase project, no Netlify setting changed.

## Decision

Claude's held branch `held-usage` (commits `6a64881d` usage tracking and admin dashboard, `e47916b1` "Reported answers") and Codex's opt-in pilot analytics (`docs/server-migration/PILOT_ANALYTICS.md`) built the same feature: measuring how pilot clubs use Platypus and showing it to the operator at `/#/admin`. Following Juanxi's rule for overlaps, **Codex's pilot analytics is kept as the base** (its pages, endpoints `/api/pilot-analytics*`, the operator table `pilot_admins`, its pilot switches and its migration `*_pilot_usage_analytics.sql`). Only the "Reported answers" view, which Codex's version lacks, was ported.

## What was ported

"Reported answers", a second view on Codex's `/#/admin` page (buttons **Pilot usage** / **Reported answers**):

- Lists every Ask "This is wrong" report (`clubs.state.feedback`) and every Playbook answer report (`clubs.state.playbook.reports`) across all clubs, open ones first and then newest first, with club name (test clubs marked), where it was reported, question, answer, Playbook reason and member note. **Show resolved reports** adds resolved or reviewed ones. At most 500 reports from up to 1,000 clubs per request.
- Endpoint `GET /api/pilot-reports`: `netlify/functions/pilot-reports.mts`, `netlify/lib/pilotReports.mts`; shared parsing in `src/pilot/reports.ts`; view in `src/pilot/AnswerReports.tsx`, mounted by `src/pilot/Dashboard.tsx` (still lazily loaded from `src/App.tsx`, so the entry chunk is unaffected).
- Authorization: Codex's operator check, a verified (confirmed email) account listed in `pilot_admins`. Others get 401/403 and no club is read.
- Reporters are pseudonymized with Codex's keyed `alias` (`netlify/lib/pilotAnalytics.mts`, now exported): a club-scoped code when `PLATYPUS_PILOT_PSEUDONYM_KEY` (32+ characters) is set, otherwise the reporter is left out. Member names and raw ids are never returned.
- Switches: **no new environment variable**, and the view does **not** need `PLATYPUS_PILOT_ANALYTICS` or `VITE_PLATYPUS_PILOT_ANALYTICS`; it is available to `pilot_admins` whenever server storage is configured, even with pilot collection off.
- Safe degradation: before the pilot migration is applied, Supabase answers PGRST205/PGRST202/42P01/42703 and the endpoint returns `{ "state": "not_set_up" }`; the page says "Reported answers are not set up on this server yet." Without server storage the endpoint answers 404 and the page says the view is unavailable. Demo builds without server mode show "Pilot analytics is unavailable." as before.
- Tests: `src/pilot/reports.test.ts` (parsing, sorting, authorization, pseudonyms, not-set-up, endpoint with pilot collection off), `src/pilot/Dashboard.test.tsx` (the view, not-set-up, non-admin, no session or acting as another member).
- Docs: "Reported answers" section in `docs/server-migration/PILOT_ANALYTICS.md`.

Differences from the held version: the held view had filters for test clubs and a single club (`test=1&club=<uuid>`); this one shows all clubs with a "(test)" mark and has no filters. The held view used `platform_admins`; this one uses `pilot_admins`.

## What was NOT brought in

The held detailed tracking was not ported, because Codex's opt-in pilot covers the overlapping feature. What the held version has that Codex's lacks, for Juanxi to decide later:

1. **Task flow events** recorded server-side after each accepted club save (`src/server/usage/taskEvents.ts`): task created, assigned, claimed, status from/to, target changed, done (with effective deadline and done day), reopened, one row per accepted action type, tied to template id and workflow step. Codex's pilot only reads timestamps and counts of saved action batches from the existing audit and cannot tie an action to a task or step.
2. **Email funnel** (`email_events`): sent, delivered, delayed, opened, clicked (task link or other), bounced, complained, and "landed" (the app opened from an email link). Codex's pilot adds no mail tracking.
3. **Resend webhook** `POST /api/resend-webhook` (signed with `RESEND_WEBHOOK_SECRET`) and the optional HTML email body `PLATYPUS_MAIL_HTML` that open tracking needs.
4. **`?m=` email link reference** on assignment emails plus `kind`/`ref` tags, which records "landed" even without Resend tracking.
5. **Retention**: day 1, 7 and 14 return rates, plus hour-of-week activity.
6. **Devices** (device class) and referrer (email/direct/other) per session, client error kinds, feature use (Ask AI used, AI answer source and time, Details opened, reminders, exports).
7. **Downloads**: CSV exports `events`, `sessions`, `emails`, `tasks` (up to 25,000 rows, salted pseudonyms via `PLATYPUS_EXPORT_SALT`). Codex's pilot downloads the current report page as CSV.
8. Tracking modes `PLATYPUS_USAGE_TRACKING=off|test|on` (test clubs and platform admins only in `test`), and a daily purge `PLATYPUS_USAGE_KEEP_DAYS`.
9. Dashboard extras: date range, weekly activity, per-page and per-feature counts, onboarding.

All of it remains on branch `held-usage` (files under `src/server/usage/`, `netlify/functions/usage.mts`, `admin-usage.mts`, `resend-webhook.mts`, `usage-retention.mts`, `netlify/lib/usageStorage.mts`, `src/server/client/usageTracker.ts`, `AdminDashboard.tsx`, `src/styles/admin.css`, and the decision record `docs/usage-tracking/PLAN.md`). Porting any of it would also need privacy policy changes: the current policy says the pilot adds no mail tracking.

**Migration name collision:** the held migration `supabase/migrations/20261212020000_usage_tracking.sql` uses the same timestamp as Codex's reminders migration `20261212020000_reminder_email_delivery.sql` (renamed at integration to `20261213010000_reminder_email_delivery.sql`). If it is ever ported, give it a new, later timestamp (after the live latest migration).

## Open items (each needs Juanxi's yes)

- Apply the pilot analytics migration (`20261213020000_pilot_usage_analytics.sql`, renamed at integration from `20261212060000` so it sorts after the live latest migration) to the hosted project after a backup, then add his confirmed account to `pilot_admins`. Until then the view shows "not set up".
- Optional: set `PLATYPUS_PILOT_PSEUDONYM_KEY` (32+ characters) so reporters show as codes; without it the Reporter column is empty. The same key is used by the pilot report, so do not rotate it casually.
- Reading answer texts and members' notes as the operator rests on the owner's December 12, 2026 decision and the Privacy Policy's operator access clause (Section 27, "to run and fix Platypus"). The held branch's note that the policy should say this more explicitly still applies to the policy thread.
