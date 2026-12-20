# Business view on the operator page (`/#/admin`)

December 19, 2026 · Claude · Branch `feat/business-admin-dashboard` (PR against `main`). Juanxi asked for a comprehensive admin dashboard with the data that matters for the business. Not merged; production waits on his approval.

## What it shows

The operator page now opens on **Business** (beside Pilot usage and Reported answers). Real clubs only by default; **Include test clubs** adds `is_test` clubs.

| Section | Source |
| --- | --- |
| Overview tiles: clubs and new in 30 days, clubs and members active this week, officer seats joined, accounts, estimated invoiced | `clubs`, `club_members`, `audit_events`, Supabase Auth admin API (dates only) |
| Last 12 weeks: active clubs chart and a weekly table (new clubs, new accounts, active clubs, active members, save batches) | `clubs.created_at`, Auth `created_at`, `audit_events` |
| Activation funnel: created, setup finished, 2+ accounts joined, first event, first task done, reminder email sent | club state, `club_members`, `notification_outbox` |
| Retention by start week (W0 to W7) | `audit_events` per club |
| Feature use, last 30 days and all time: events, tasks, tasks done, in-app reminders, reminder emails, new-task emails, handover invitations, cheers, handovers started and finished, Playbook answers, Ask reports | club state, `notification_outbox` |
| Billing (estimate) per club: free period, invoice day 60, due day 90, One semester price | `clubs.created_at` and the public pricing rules |
| Clubs table: school, start day, setup, seats joined, events, open/overdue/done tasks, last active, billing dates | all of the above |
| Public demo: AI answers per day (30 days), visitors who used AI | Netlify Blobs store `demo-ai-limits` (`site/<day>`, `visitor/<id>`) |

"Active" means an `audit_events` row in the window (members' saved changes, joins, club creation). Weeks start Monday, UTC.

## Privacy and access

- `GET /api/admin-metrics` (`netlify/functions/admin-metrics.mts`, `netlify/lib/adminMetrics.mts`) answers only a verified account in `pilot_admins`; anyone else gets 401 or 403 and no club is read. Same rule as Reported answers.
- Aggregates only (`src/admin/metrics.ts`). No member name, email, phone, calendar, task title, note or chat text is returned; club names are shown. Auth rows are reduced to three dates on the server. Tests check this.
- Read-only. No migration, no new table, no environment variable, no change to stored data.
- Each table read is paged (1,000 rows, at most 20 pages); past that the page says the numbers are a minimum.

## Not tracked yet (needs Juanxi's yes before adding)

1. A billing record per club: plan (One semester or One academic year), start date, invoice sent, paid, cancelled, free tester. Today billing is an estimate from the club's start date.
2. AI calls by real clubs, failures and cost: a per-club daily counter with no message text.
3. Demo page visits and sign-ups that came from the demo.
4. Pricing page visits and quote downloads.

Email opens and clicks stay untracked (Privacy Policy).

## Acceptance

1. Open the Deploy Preview, sign in as the `pilot_admins` account, open `/#/admin`. Business is selected.
2. The real club count matches the hosted database; ticking Include test clubs adds test clubs.
3. Sign in as any other account: the view says it is unavailable.
