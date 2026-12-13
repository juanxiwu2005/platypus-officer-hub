# Reminders hand-off: gaps in the pushed (Codex) version

Branch `claude/held-reminders` holds the Reminders thread's own version of the 2026-12-12 Reminders batch. It was built in
parallel with the Codex commits fa48a57e8..991e03143 on `fix/batch1-pre-study-fixes` and conflicts with them in about 30 files,
so it must NOT be merged as a whole. Juanxi's decision (2026-12-13): keep the Codex version and port only the gaps below onto it.
Use this branch as a reference: open the named files with `git show claude/held-reminders:<path>`.

## Juanxi's requirements (2026-12-12, summarised)
- Remove the club "Planning buffer" and its rules. The due date stays as created; latest start = due - days of work - the
  member's extra working days.
- Three default emails: when the task is created, on the latest start day, and on the due day only if unfinished.
- My preferences > Schedule keeps one setting: how many working days earlier than the latest start to be reminded.
- The server sends at most one reminder email per person per day through Resend, at the person's morning or evening choice.
- Remove the simulated email records: it is a real email environment now.
- Send only to a real email address in Settings > People & teams; never to a member with no address or an example.org address.
- On Preview, mail goes only to his allowlisted addresses; in production that limit is removed. Both must really work.

## Gaps in the Codex version, and where this branch implements each

1. Simulated email records are still in the UI.
   Codex: `src/pages/Today.tsx` ("Simulate N emails", "Simulation not recorded"), `src/pages/Tasks.tsx`
   ("Simulate an email to ...", "Simulated email recorded"), `src/lib/nudges.ts` (weeklySimulated).
   This branch: review mode "Send" queues a real email; labels are Send / Queued / Sent / Not sent; old simulated records show
   "Not emailed (earlier record)". See `src/reminders/dailyEmail.ts` (deliveryLabel), `src/pages/Today.tsx`,
   `src/reminders/PersonRow.tsx`, `src/reminders/BoardItemDetail.tsx`, `src/reminders/board.ts`,
   and the tests in `src/pages/Today.reminders.test.tsx`.

2. Wrong address source.
   Codex: `netlify/lib/reminderEmail.mts` gets addresses from the database function `reminder_mail_targets`, which returns each
   member's confirmed sign-in email (auth.users), not the People & teams email. It has no example.org skip.
   This branch: the address is the person's email in People & teams (club state); `src/reminders/dailyEmail.ts`
   (`RESERVED_SECOND`, the address check near line 32-60) skips missing or malformed addresses and example.com/.org/.net,
   *.example, *.test, *.invalid and *.localhost, and records them as "Not sent" with the reason.

3. Preview and production share one database, and the Preview job still touches real clubs.
   Codex: in `netlify/lib/reminderEmail.mts` the club query only adds `is_test=eq.false` when no allowlist is set; with an
   allowlist (Preview) it reads and queues for test AND real clubs. The allowlist then limits which addresses are mailed, but a
   Preview run can still claim, hold or fail real clubs' reminder rows, and the daily cap is shared between environments.
   This branch: `testClubsOnly()` in `netlify/lib/reminderEmail.mts`. With PLATYPUS_MAIL_ALLOWLIST set the job handles only
   test clubs; without it only real clubs. Every database function takes `p_test` and checks `clubs.is_test` again
   (`supabase/migrations/20261212020000_reminder_email_delivery.sql`: save_reminder_mail, claim_reminder_mail,
   reminder_mail_sent_count). Tests: `src/server/reminderEmail.test.ts`.
   Related, not changed here: the assignment email job (`netlify/lib/assignmentEmail.mts`) may have the same cross-environment
   risk; check it.

4. Planning buffer leftovers.
   Codex: `planningBufferDays` is still on the club settings type in `src/data/types.ts`.
   This branch: the "Aim to finish" / "Planning target" lines, the settings control and its CSS are removed; see
   `src/reminders/timing.ts`, `src/reminders/facts.ts`, `src/components/settings/ReminderSettings.tsx`, and DECISIONS.md section 16.
   Keep reading old saved data without errors.

5. Task links: a reply saved from an emailed task link is refused on the server.
   Codex: `src/server/contract.ts` still lists `taskAccessAction` in SERVER_REFUSED_ACTIONS, and `src/server/core.ts` refuses any
   saveTaskWork / updateTaskTarget that carries an authorization.
   This branch (commit f216c4d): the server accepts them only when the signed-in account is the link's recipient
   (`usableTaskAccessGrant(...).recipientId === personId`, `taskWorkActor(...) === personId`); see `src/server/core.ts`,
   `src/server/contract.ts`, `src/server/taskLinks.test.ts`. `src/reminders/SingleTaskPage.tsx` hides the "Local demo" text in
   server mode; `src/pages/Officer.tsx` shows a plain message for old ?token= links.

6. Small differences to decide, not bugs.
   - Extra working days: Codex allows 0-5, this branch 0-10. Juanxi gave no range.
   - The "created" email: this branch also sends it when a task is reassigned to someone new.
   - Send times: this branch 8:00 morning / 18:00 evening club time (default America/Phoenix); a run every 15 minutes sends
     anyone whose time has passed today. Codex sends only in the 8:00 and 18:00 hours, every 5 minutes.

## Not a gap
- Per-account read / archive / snooze marks: Codex has `src/reminders/inboxMarks.ts`; this branch's `src/reminders/marks.ts`
  does the same job. Keep the Codex one.

## Database
Both versions use the same migration file name, `20261212020000_reminder_email_delivery.sql`, with different SQL. Only one can
exist. Check which one, if either, is applied to the hosted database before changing it. Any database change needs Juanxi's yes.

## Checks run on this branch (tip before this note)
vitest 3341 tests passed; `npm run lint`, `npm run build` and `npm run typecheck:netlify` passed.
