# Reminders hand-off: gaps ported onto the Codex version

Juanxi's decision (2026-12-13): keep the Codex reminder email version on `fix/batch1-pre-study-fixes` (base 991e0314) and port
only the gaps that the held Claude branch (`claude/held-reminders`, local `held-reminders`) had found. The held branch is a
reference only; it is not merged. This file replaces the held branch's hand-off note.

Kept from Codex, unchanged in design: `netlify/lib/reminderEmail.mts` and `netlify/functions/reminder-email.mts` (one daily
digest per person per club day, sent in the 8:00 or 18:00 club-time window, every 5 minutes), the migration
`supabase/migrations/20261213010000_reminder_email_delivery.sql` (Codex's `20261212020000`, edited in place, see below, and renamed at
integration so it sorts after the live `20261212185401`), `src/reminders/inboxMarks.ts`
(per-account read / archive / snooze), extra working days 0-5, and the three default emails (created, latest start, due if
unfinished). Owner's fixed rules hold: the due date never moves; latest start = due - work days - the person's extra days.

## Juanxi's requirements (2026-12-12, summarised)
- No club "Planning buffer". Three default emails. One "extra working days" preference.
- At most one reminder email per person per day through Resend, at the person's morning or evening choice.
- No simulated email records: it is a real email environment.
- Send only to a real address in Settings > People & teams; never to a member with no address or an example address.
- On Preview, mail goes only to his allowlisted addresses; in production that limit is removed. Both must really work.
- Sending stays off until he turns it on (no environment variable was changed by this port).

## What was ported (branch `integ/reminders`)

1. Simulated email records removed (commits 91287dc6 and 42ac7bd8).
   - Today: "Simulate N emails" is now "Send N emails" (local demo only; it records in this browser), "Simulation not
     recorded" is "Automatic reminders not recorded", the mode line reads "Demo emails (not sent): …". Board groups are
     "Emails to approve" and "Queued to send"; feedback reads "Recorded for …".
   - Tasks: the new-task email dialog is "Email Sam about this task?"; in the demo the button is "Record email" and the notice
     says "Email recorded for Sam. This demo does not send email." Signed in, it still queues a real assignment email.
   - `src/lib/nudges.ts`: `weeklySimulated` is gone. Earlier protocol reminders still count toward a task's own limit but no
     longer toward the owner's weekly email limit (they were never emails).
   - `reminderRecordLabel(via, accepted, real)` (`src/reminders/centre.ts`): "Sent" when the provider accepted it; signed in, an
     older Platypus/automatic record that was never accepted reads "Not emailed (earlier record)"; the demo shows "Recorded".
     History (DigestPanel, BoardItemDetail, YourReminders, board tags) now lists those earlier records with that label instead of
     hiding them; they never count as sent mail or as an email someone could reply to.
   - Review-mode Send: Codex's server sends only in automatic mode, and the server refuses a browser-recorded Platypus send. So
     the signed-in build has no fake Send: the Today row shows the draft with Open in Gmail / Copy (as before), and the reminder
     composer (`src/reminders/ReminderComposer.tsx`, opened from Ask) now shows "Open in Gmail" instead of "Simulate email".
     No second sending engine was built. The local demo keeps a Send that only records, and says so.
2. Address source and skips (commit 9435182f).
   - The address is the person's People & teams email: `accountEmail` (the server copies it from the confirmed sign-in and
     nobody else can change a held seat's address; People & teams shows it in the signed-in build), falling back to the
     directory `email` only when there is none. It must still equal the confirmed sign-in address from
     `reminder_mail_targets`, as Codex required. Chosen because for account holders the two are the same address, and the
     equality check keeps mail off any address the member did not verify.
   - `operationalEmailProblem()` (`src/lib/operationalEmail.ts`) classifies missing, malformed and reserved addresses
     (example.com/.org/.net/.edu, *.example, *.test, *.invalid, *.localhost).
   - `unsentClubReminderMail()` (`netlify/lib/reminderEmail.mts`) lists officers who would get an email today but cannot, with
     the reason: `no_address`, `invalid_address`, `reserved_address`, `address_not_verified`, `setup_incomplete`,
     `no_reminder_consent`, `not_on_test_allowlist`. The job records each as that day's outbox row with status `failed` and the
     reason in `last_error` (it also stands for the day, so a same-day fix takes effect the next day). The reason is in the
     database only; no screen shows it yet.
3. Preview and production separation (commit 9435182f).
   - `testClubsOnly(mail)`: with `PLATYPUS_MAIL_ALLOWLIST` set (even empty) the run is Preview and handles only test clubs
     (`clubs.is_test`); without it, only real clubs. The club list query, the loaded club and every queue call carry the scope.
   - The daily cap for reminders now counts only this environment's clubs (`reminder_mail_sent_count`).
   - A lease that somehow belongs to the other environment is finished as `wrong_environment` without sending.
4. Planning buffer leftovers (commit 224aba91): `planningBufferDays` removed from the settings type; old saves still load.
5. Task links (commit 7b9823ae, from held f216c4d): a reply saved from an emailed task link is accepted on the server only for
   the signed-in account the link was sent to.

## Database function signature changes (migration 20261213010000, formerly 20261212020000, edited in place, NOT applied)

Codex's file is the only one with that name; it is not applied to the hosted database. At integration (December 13) it was
renamed from `20261212020000` to `20261213010000`, because `supabase db push` refuses an unapplied migration that sorts before
the live `20261212185401_join_named_successor`. The targeted handover invites migration (`20261213015000`) must come after it:
this file's `notification_outbox_kind_check` admits its `handover_invite` rows. Changes:

| Function | Before (Codex) | After |
| --- | --- | --- |
| `enqueue_reminder_mail` | `(p_club uuid, p_version bigint, p_person text, p_day date, p_allow_test boolean)` | `(p_club uuid, p_version bigint, p_person text, p_day date, p_test boolean, p_error text default null)`; requires `clubs.is_test = p_test`; with `p_error` (`^[a-z_]{1,60}$`) inserts a `failed` row with `last_error` and `finished_at` instead of `pending` |
| `claim_reminder_mail` | `(p_limit integer)` | `(p_limit integer, p_test boolean)`; expires and claims only rows of clubs with `is_test = p_test`; null scope claims nothing |
| `prepare_reminder_mail` | `(…, p_address text, p_fingerprint text, p_allow_test boolean)` | `(…, p_address text, p_fingerprint text, p_test boolean)`; requires `clubs.is_test = p_test` |
| `finish_reminder_mail` | `(…, p_digest jsonb, p_deliveries jsonb)` | `(…, p_digest jsonb, p_deliveries jsonb, p_test boolean)`; any outcome requires `clubs.is_test = p_test` |
| `reminder_mail_sent_count` | (none) | new: `(p_since timestamptz, p_limit integer, p_test boolean) returns integer`; accepted/delivered mail of both kinds for this environment's clubs only |

Unchanged: `reminder_mail_targets`, `reminder_mail_prior_assignments`, `uses_daily_reminder_mail`. Grants were updated to the
new signatures (service_role only). The file was checked by loading it into a throwaway local PostgreSQL 16 with stub tables
and exercising each scope case (test/real club, wrong scope, null scope, unsent reason, cap count).

## Assignment email (netlify/lib/assignmentEmail.mts): same cross-environment risk, reported, not changed
- Assignment rows are queued only for real clubs (`not c.is_test` in the enqueue and prepare SQL), so test clubs never get
  assignment email at all.
- `claim_assignment_mail` has no environment scope. If `PLATYPUS_ASSIGNMENT_EMAIL=on` in the Preview context, the Preview worker
  claims real clubs' rows: a real recipient not on the allowlist is finished `failed` / `not_on_test_allowlist` for good (production
  never sends it), and a real recipient who is on the allowlist is mailed from Preview.
- `mailCapacity()` counts accepted mail of all clubs, so the two environments share one daily cap for assignment mail.
- Not fixed here: the safe code-only fix (Preview's assignment worker claims nothing) would end Preview assignment-email testing,
  which Codex's tests and the 2026-12-11 allowlist decision rely on, and the full fix needs SQL changes to applied migrations
  (`claim_assignment_mail`, enqueue). Needs Juanxi's decision. Until then: keep `PLATYPUS_ASSIGNMENT_EMAIL` off in Preview, or
  accept the behaviour above.

## Dropped in favour of Codex
- The held branch's own engine (`src/reminders/dailyEmail.ts`, `src/server/dailyReminders.ts`, `save_reminder_mail` and its
  migration SQL), its `marks.ts` (Codex `inboxMarks.ts` kept), the 0-10 extra-days range (Codex 0-5 kept), the "created" email on
  reassignment, and the 15-minute catch-up send times (Codex 8:00/18:00 hour windows kept). The held branch's review-mode
  "Send queues a real email" was not ported, because Codex's server sends only in automatic mode.

## Left open / for Juanxi
- Apply the edited migration 20261213010000 to the hosted database only with his yes, then deploy code that calls the new
  signatures together with it (the old and new signatures differ; the job and SQL must match).
- Sending stays off: no Netlify variable was changed.
- No screen shows the recorded "not sent" reasons yet (outbox only).
- The assignment email decision above.
- e2e specs were updated by reading only (Playwright cannot run here); the page word count was not run.

## Checks (this branch)
See the integrator report for exact results: `npx tsc --noEmit -p tsconfig.json`, `npm run -s typecheck:netlify`,
`npm run -s lint`, targeted vitest (reminders, server, Today, workflow, lib), one full vitest run, `npx vite build`.
