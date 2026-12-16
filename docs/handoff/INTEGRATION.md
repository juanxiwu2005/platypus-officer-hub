# Preview 24 integration of Claude's held work onto ChatGPT/Codex (December 13-14, 2026)

Read this first if you are an AI taking over. Owner: Juanxi (not a programmer; answer him in plain language). Never merge,
push to or change `main` without his explicit yes. No hosted Supabase migration and no Netlify/Supabase setting change
without his yes. Hosted database state: see "Hosted database" below.

## What happened

Codex (ChatGPT) and Claude both worked on `fix/batch1-pre-study-fixes` (PR #24, Preview 24). Codex's `fa48a57..991e031`
rebuilt most features Claude had built and held on `claude/held-<area>` branches. Juanxi decided: where both built the same
feature, keep Codex's version and port only what it lacks; non-overlapping Claude work comes in as is. Each area was ported on
its own branch from `991e031`, merged into `integration/preview-24-held`, reviewed, then merged with Codex's newer `d73c200`
(password sign-in recovery) and pushed to `fix/batch1-pre-study-fixes`.

## Areas (details in `docs/handoff/<area>.md`)

| Area | Held branch | Brought in | Kept Codex's instead |
| --- | --- | --- | --- |
| AI / Ask | `claude/held-ai` | Answer card tone and lead, text-link sources, one model label, feedback thanks, fallback labels, Ask chats cleared on sign-out, `docs/AI_SETUP.md` (club data to ASU AIR in all environments) | Codex's per-account Ask history and public-only mode |
| Event workflow | `claude/held-workflow` | Tool band, scroll lock, preset tasks follow the team lead, standard template name, wording fixes | Reminder history, condition drag/manage, delete task, three states, Next up |
| Presets | `claude/held-presets` | Nothing (doc note only, `presets.md`); restored December 16, 2026 at Juanxi's request as the "(ASU detailed)" presets, see `presets.md` | Codex's four "Use preset" workflows have the same names but are shorter drafts; both sets are kept |
| Onboarding | `claude/held-onboarding` | Research logging removed (UiLogger, uiLog, data-log, research e2e specs), fresh club start, account-held seat email locked, wording | Codex's consent shape and AccountSetupFinish reminder step |
| Reminders | `claude/held-reminders` | Task-link save for the recipient, no planning buffer, no simulated emails, Preview sends only for test clubs (`p_test` scope), unsent reasons, roster email rules | Codex's digest engine, 0-5 extra days, 8:00/18:00 windows |
| Handover | `claude/held-handover` | Works with the live `join_club` (fallback while `20261213015000` is unapplied), President-controls-all permissions, Undo hidden after join, handover mail on the assignment-email switch | Codex's targeted invites (applied later by migration) |
| Fix | `claude/held-fix` | Preview's own 401 = "locked" (Reload, no sign-out), backup redaction and account emails, President's Export my data includes the club backup, Team opens on Cheers, server wording | Codex's 14-day rule, its token renewal and replay, its single backup endpoint |
| Usage | `claude/held-usage` | "Reported answers" view on Codex's `/#/admin` (`/api/pilot-reports`) | Codex's opt-in pilot analytics; the held detailed tracking was NOT brought in (list in `usage.md`) |
| Privacy | `claude/held-privacy` | Policy 1.1 in effect Dec 13, 2026; every account re-accepts on next load; reminder consent carried to 1.1 after acceptance | Codex's consent record shape |

## Checks at push time

tsc, `typecheck:netlify`, lint, full vitest (3,414 passed, 1 skipped) and build (largest initial chunk about 517 KB, budget
550 KB) passed locally. Playwright cannot run in Claude's workspace; GitHub CI runs it.

## Hosted database (applied December 15, 2026, with Juanxi's yes)

On 2026-12-15 (about 01:25 UTC) Juanxi said to back up first and then apply these 3. Done:
- Backup first: schema `backup_20261215` holds copies of `clubs`, `club_members`, `notification_outbox` and `audit_events`, plus
  table `definitions` with the old `join_club`, `phase_a_private_fields`, their grants and the old
  `notification_outbox_kind_check`. Not exposed to `anon`/`authenticated`. The older `backup_20261212` is still there.
- Applied, in order, with the repo files' exact text (checked by hash): `20261213010000_reminder_email_delivery`,
  `20261213015000_targeted_handover_invites`, `20261213020000_pilot_usage_analytics`. The Supabase tool recorded them in
  `supabase_migrations.schema_migrations` as `20261215012452`, `20261215012522` and `20261215012547` (same names). Like
  earlier hosted migrations, the hosted version numbers differ from the repo file names; reconcile before any
  `supabase db push` (for example `supabase migration repair`), or it will try to apply them again.
- Checked afterwards: both clubs (the test club and one real club) have the same version, `state` hash, `is_test`,
  `storage_mode` (`legacy`) and members as before; outbox and audit row counts unchanged; 19 new functions, 4 `pilot_*` tables
  and the `revoke_withdrawn_handover` trigger exist.
- Later the same day, with his yes to both: his two accounts (the one in the test club and the one in the real club) were added
  to `pilot_admins`, and `PLATYPUS_REMINDER_EMAIL=on` was set in the `deploy-preview` context only, the same context as the
  other mail settings (Resend key aside, all mail variables are Preview-only; production has no Supabase settings yet).
- His rule for reminder mail (2026-12-15): a person gets mail only on a day they have reminders, and all of that day's
  reminders go in one email. The code already works this way (`planClubReminderMail` returns nothing for a person with no
  due reminders, and the outbox key is club + day + person); `src/server/reminderEmail.test.ts` now checks it explicitly.
- Netlify scheduled functions do not run on their own on Deploy Previews. On Preview 24 the reminder worker sends only when
  someone presses Run now on `reminder-email` in Netlify during the club's 8 AM or 6 PM hour; it then mails only test clubs and
  only the allowlisted addresses, with the `[Test]` subject prefix and the daily cap of 80.
- The `/#/admin` page's reported answers work for those accounts now. Its usage and operations views stay unavailable until
  the pilot itself is started (`PLATYPUS_PILOT_ANALYTICS`, `VITE_PLATYPUS_PILOT_ANALYTICS`, `PLATYPUS_PILOT_PSEUDONYM_KEY`, and
  enrolling a test club in `pilot_clubs`), which needs his yes.

## Netlify switches and open decisions (each change needs his yes)

Netlify switches (all off or unchanged by this push):
- `PLATYPUS_REMINDER_EMAIL`: on in `deploy-preview` only (December 15, his yes). Production stays off.
- `PLATYPUS_ASSIGNMENT_EMAIL`: currently on in `deploy-preview` (he set it on December 12); see the cross-environment note in
  `reminders.md`. It also controls handover email.
- Pilot: `PLATYPUS_PILOT_ANALYTICS` / `VITE_PLATYPUS_PILOT_ANALYTICS` off unless he starts the pilot; `PLATYPUS_PILOT_RETENTION=on`
  wherever it runs; optional `PLATYPUS_PILOT_PSEUDONYM_KEY` (32+ characters) for reporter codes.
- `PLATYPUS_AI_CLUB_DATA=on` everywhere (his Dec 12 decision; policy 1.1 says so).

Decisions:
- Handover steps 4-5 are President-only (Codex allowed any manager).
- Usage: Codex's opt-in pilot now; the held detailed tracking later only if he wants it (needs a new migration and policy text).
- Club backup is President-only (the held branch also allowed the vice president).
- Demo build still shows the old member preview (server mode has the new flow).
- Policy: lawyer review, written ASU AIR approval, a working privacy@platypushub.com, Resend open/click tracking off.

Known follow-ups (not blockers): Preview and production share one database and Auth, so accepting 1.1 on Preview counts in
production too; freeze the 1.1 text or bump to 1.2 if it changes. The handover Undo race (see `handover.md`) is closed now that migration 2 is applied.
