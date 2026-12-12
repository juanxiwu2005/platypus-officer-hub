# Daily reminder email

Juanxi's decision, 2026-12-12: the server sends reminder emails itself, through Resend. Each person gets at most one reminder email a
day, at the time they chose. Simulated records are gone from the signed-in build. This page is the rule; the code is
`src/reminders/dailyEmail.ts`, `src/server/dailyReminders.ts`, `netlify/lib/reminderEmail.mts` and
`netlify/functions/reminder-email.mts`.

## One email per person per club day

- Each person gets at most one reminder email per club day. The outbox key is `<club day>/<person id>` for each club
  (`notification_outbox`, kind `reminder_digest`). The database keeps one row per key, so overlapping runs cannot send twice.
- The club day is the club's own date in its time zone (`clubs.timezone`; `America/Phoenix` when it is missing or unknown).
- Send time is `Person.reminderTime`: `morning` sends at 8:00 club time and `evening` at 18:00. No value means morning.
- The job runs every 15 minutes. An email goes out on the first run at or after the person's time.
- If a second email for the same person and day is recorded anyway (for example a president approves one after the automatic one
  went out), it is recorded as **Not sent: this person already had an email that day**.

## What one email holds

The engine decides; this job only sends. An email holds what `planReminderDigests` (`src/reminders/digest.ts`) has ready for
that person today, one line per task, grouped by recipient. The candidates come from `planReminders` with the facts from
`buildReminderInput`, so the stages are the ones the reminder timeline defines: a task just created or assigned to them, a task whose
latest start is today, a task due today and still unfinished, and a help request waiting on them. One task appears once even when
more than one stage is due. Tasks over the weekly limit move to the next email, as before.

Each task line links to that task through the existing task-link grant (`taskAccess.ts`): the link opens the task for the signed-in
account the email went to. The subject and body are the rule-written mail from `mail.ts`, or the president's reviewed edit in
review mode.

## Who gets it

An email is sent only when the person's address on People and Teams is real:

- It must be a syntactically valid address.
- Its domain must not be reserved for testing: `example.com`, `example.org`, `example.net` and their subdomains, any domain ending
  in `.example`, `.test`, `.invalid` or `.localhost`, and `localhost`.

Otherwise nothing is sent and the record says **Not sent: no email address in People and Teams** or **Not sent: a test address in People and Teams**.

## The two modes

- **Send automatically** (`auto_email`): the server job records today's email for each person whose time has come and sends it.
  The browser no longer records automatic reminders in the signed-in build, and the server refuses an automatic record sent from a
  browser (`applyForPerson`). The job writes into the club record with a version check, as actor `system:reminders`.
- **I review, then Platypus sends** (`review_then_auto`): the president's Send approves the email and records it as **Queued**. The
  job sends it at the recipient's time; if that time has already passed today, it goes out on the next run, within 15 minutes.
  We chose this so an approval never waits until tomorrow, and a morning person never gets an email at night unless the president
  approved it late. An email still queued when its club day ends is recorded as **Not sent: it could not go out that day**.

## What a record says

Platypus-sent records carry `outcome`: `queued`, then `sent` or `not_sent` with `notSentReason` (`no_address`, `test_address`,
`test_club`, `not_on_allowlist`, `one_email_a_day`, `expired`, `provider_rejected`). Manual records stay `recorded_by_sender`. Old
`simulated` records still load and read **Not emailed (earlier record)**. The local demo build cannot send email: it records
reminders as before and labels them **Not emailed (demo)**.

## Switches and test limits

- `PLATYPUS_REMINDER_EMAIL=on` turns the job on. Anything else, or no value, leaves it off: nothing is sent and nothing is recorded
  by the server; emails a president approves stay **Queued** until the job runs again. It is separate from `PLATYPUS_ASSIGNMENT_EMAIL`, so either kind can be on alone.
- The job shares the assignment email's settings: `RESEND_API_KEY`, `PLATYPUS_MAIL_FROM`, `PLATYPUS_MAIL_ORIGIN`, and the optional
  `PLATYPUS_MAIL_ALLOWLIST`, `PLATYPUS_MAIL_DAILY_CAP` and `PLATYPUS_MAIL_SUBJECT_PREFIX`. The daily cap counts both kinds of
  email together.
- When an allowlist is set, only listed addresses get mail, in every club. Any other address is recorded as **Not sent: not on the
  test allowlist**.
- Test clubs (`clubs.is_test`): with no allowlist, every reminder email is held and recorded as **Not sent: a test club with no allowlist**. With an
  allowlist, they send to listed addresses only.

## Database

Migration `supabase/migrations/20261212020000_reminder_email_delivery.sql` adds the `reminder_digest` outbox kind and four
service-role functions: `save_reminder_mail` (version-checked club write plus outbox rows), `claim_reminder_mail`,
`prepare_reminder_mail` and `finish_reminder_mail`. It is not applied yet.
