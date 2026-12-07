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

The enqueue record and task change commit together. Before a send, the worker reloads the current task ownership and verified
Supabase Auth address. Completed tasks and seats without a confirmed account are ineligible. The email includes a signed-in
task link and generic copy. The outbox retains an envelope fingerprint and provider ID. It does not keep the auth email address.

Retryable errors use the same [Resend idempotency key](https://resend.com/docs/dashboard/emails/idempotency-keys) within a
23-hour, five-attempt window. A changed address or envelope stops the retry. `accepted` means Resend returned a message ID.
Use the Resend dashboard to verify final delivery, bounces or blocks. The application has no delivered-status webhook yet.

Supabase sign-up, one-time codes and password reset use a separate [Resend SMTP setting in Supabase Auth](https://resend.com/docs/send-with-supabase-smtp).
Configure and verify the sign-up and code templates in Supabase for the staging and production projects that need those flows.
