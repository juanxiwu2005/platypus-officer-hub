# Assignment email with Resend

The assignment prompt queues a real email only when the server advertises delivery. The workspace confirms the queue write.
The worker records provider acceptance separately in `notification_outbox`. The in-browser demo and test clubs retain the
simulation. Historical simulations stay `held`. Reminder digests still use their simulation flow.

## Staging setup

1. Apply `20261207004500_assignment_email_delivery.sql` to the staging Supabase project. It extends the existing outbox and
   grants the worker functions to the service role. Use a separate staging database with fictional accounts.
2. In Resend, verify the sending domain and create a sending API key. In the chosen Netlify Functions environment set
   `PLATYPUS_ASSIGNMENT_EMAIL=on`, `RESEND_API_KEY`, `PLATYPUS_MAIL_FROM`, and `PLATYPUS_MAIL_ORIGIN`. The origin is the
   HTTPS workspace URL through the hostname. The key is a server secret. Leave the enable switch unset to pause the worker.
3. Use two controlled, verified accounts in the same staging club with test tools inactive. Assign a task, queue the email,
   and check that the outbox becomes `accepted` with a provider ID. Then check the controlled inbox and open the signed-in
   task link under the receiving account. Use Netlify's **Run now** for a preview. The two-minute schedule runs on published
   deploys. See [Netlify Scheduled Functions](https://docs.netlify.com/build/functions/scheduled-functions/).

## Test-phase limits

Juanxi asked on 2026-12-11 (America/Phoenix) for limits during the short test before the December 15 launch, removable later
without a code change. Each limit is its own Netlify variable, and deleting the variable removes it. A limit that is set but
unreadable pauses the worker instead of sending without it.

| Variable | Example | Effect |
| --- | --- | --- |
| `PLATYPUS_MAIL_ALLOWLIST` | `a@example.com, b@example.com` | Sends only to these addresses (case ignored). Others finish as `failed` with `not_on_test_allowlist` and are not retried. Set but empty sends to no one. |
| `PLATYPUS_MAIL_DAILY_CAP` | `80` | Counts `accepted` or `delivered` assignment emails finished in the last 24 hours and claims only what is left (at most four per run). Resend Free allows 100 a day and 3,000 a month; 80 leaves room for Supabase Auth email sent through Resend SMTP. |
| `PLATYPUS_MAIL_SUBJECT_PREFIX` | `[Test]` | Prefixes the subject line. At most 40 characters. |

Changing the prefix or the from address while a send is retrying changes the envelope, and that send stops as
`envelope_changed`.

The enqueue record and task change commit together. Before a send, the worker reloads the current task ownership and verified
Supabase Auth address. Completed tasks and seats without a confirmed account are ineligible. The email includes a signed-in
task link and the warm copy described below. The outbox retains an envelope fingerprint and provider ID. It does not keep the auth email address.

Retryable errors use the same [Resend idempotency key](https://resend.com/docs/dashboard/emails/idempotency-keys) within a
23-hour, five-attempt window. A changed address or envelope stops the retry. `accepted` means Resend returned a message ID.
Use the Resend dashboard to verify final delivery, bounces or blocks. The application has no delivered-status webhook yet.

Supabase sign-up, one-time codes and password reset use a separate [Resend SMTP setting in Supabase Auth](https://resend.com/docs/send-with-supabase-smtp).
Configure and verify the sign-up and code templates in Supabase for the staging and production projects that need those flows.

## Warm, rotating copy

Juanxi asked on 2026-12-11 (America/Phoenix) for friendlier assignment emails: club presidents want the copy to read like the
club encouraging a member and finishing the work together, with several versions in rotation. He approved four drafts.

- `20261212010000_assignment_email_details.sql` extends `assignment_mail_recipient` with optional `recipientName`,
  `senderName` (omitted when the assigner is the recipient), `taskTitle`, `deadline` (the club deadline override, else the
  club deadline), `eventName` and `clubName`. Eligibility checks are unchanged.
- `assignmentEmailCopy` in `netlify/lib/assignmentEmail.mts` writes one of four plain-text versions. It uses first names
  only, formats the deadline as `Dec 20`, strips control characters, shortens long titles and falls back to generic wording
  for any missing detail.
- `assignmentEmailVariant` picks the version from a hash of the club and intent, so a retry keeps the same envelope and
  fingerprint. Where the migration is missing, the worker receives no details and sends the generic fallback wording. It is applied to the hosted project (December 12, with his yes).
