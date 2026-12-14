# Preview 24 integration of Claude's held work onto ChatGPT/Codex (December 13-14, 2026)

Read this first if you are an AI taking over. Owner: Juanxi (not a programmer; answer him in plain language). Never merge,
push to or change `main` without his explicit yes. No hosted Supabase migration and no Netlify/Supabase setting change
without his yes.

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
| Presets | `claude/held-presets` | Nothing (doc note only, `presets.md`) | Codex's four "Use preset" workflows are the same four |
| Onboarding | `claude/held-onboarding` | Research logging removed (UiLogger, uiLog, data-log, research e2e specs), fresh club start, account-held seat email locked, wording | Codex's consent shape and AccountSetupFinish reminder step |
| Reminders | `claude/held-reminders` | Task-link save for the recipient, no planning buffer, no simulated emails, Preview sends only for test clubs (`p_test` scope), unsent reasons, roster email rules | Codex's digest engine, 0-5 extra days, 8:00/18:00 windows |
| Handover | `claude/held-handover` | Works with the live `join_club` (fallback while `20261213015000` is unapplied), President-controls-all permissions, Undo hidden after join, handover mail on the assignment-email switch | Codex's targeted invites (applied later by migration) |
| Fix | `claude/held-fix` | Preview's own 401 = "locked" (Reload, no sign-out), backup redaction and account emails, President's Export my data includes the club backup, Team opens on Cheers, server wording | Codex's 14-day rule, its token renewal and replay, its single backup endpoint |
| Usage | `claude/held-usage` | "Reported answers" view on Codex's `/#/admin` (`/api/pilot-reports`) | Codex's opt-in pilot analytics; the held detailed tracking was NOT brought in (list in `usage.md`) |
| Privacy | `claude/held-privacy` | Policy 1.1 in effect Dec 13, 2026; every account re-accepts on next load; reminder consent carried to 1.1 after acceptance | Codex's consent record shape |

## Checks at push time

tsc, `typecheck:netlify`, lint, full vitest (3,414 passed, 1 skipped) and build (largest initial chunk about 517 KB, budget
550 KB) passed locally. Playwright cannot run in Claude's workspace; GitHub CI runs it.

## Waiting on Juanxi (each needs his yes)

Hosted database (back up first; apply in this order; the reminder code and SQL must ship together):
1. `20261213010000_reminder_email_delivery.sql` (Codex's reminder mail, renamed from `20261212020000`).
2. `20261213015000_targeted_handover_invites.sql` (needs 1 first; renamed from `20261212030000`).
3. `20261213020000_pilot_usage_analytics.sql` (renamed from `20261212060000`), then add his auth user id to `pilot_admins`.
Already applied: everything up to `20261212185401_join_named_successor`.

Netlify switches (all off or unchanged by this push):
- `PLATYPUS_REMINDER_EMAIL`: keep off until migration 1 is applied and he says to send.
- `PLATYPUS_ASSIGNMENT_EMAIL`: keep off in Preview (cross-environment risk in `reminders.md`); it now also controls handover email.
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
production too; freeze the 1.1 text or bump to 1.2 if it changes. Small handover Undo race until migration 2 (see `handover.md`).
