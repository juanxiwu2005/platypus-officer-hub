# Handoff: Privacy Policy 1.1 (ported onto Codex's base)

Status on December 13, 2026 (America/Phoenix): ported by Claude on branch `integ/privacy` (based on `integ/onboarding` `03482d1f`, on top of `991e0314`). Not pushed, nothing applied to Supabase, no Netlify or Resend setting changed. Never merge to `main` without Juanxi's explicit yes.

The held branch `held-privacy` (base `fed897fd`) had three commits: `62afe86b` (operator, contact email and effective date), `1ad6da73` (Privacy Policy 1.1 draft with usage records and task email tracking, and the `PolicyUpdate` re-consent screen) and `69844659` (its handoff note). Codex's base already had its own edits to the policy, the page and the consent code. Following Juanxi's rule, Codex's version is the base and only the missing pieces he asked for were brought in; the held commits were not cherry-picked.

## Decisions (Juanxi)

- Version 1.1 ships now, effective **December 13, 2026** (the date chosen here; nothing set another one). It applies to everyone from that date. The "DRAFT, not yet in effect" header and note and the `[DATE USAGE TRACKING STARTS]` placeholder are gone; nothing says it waits for usage tracking.
- Every signed-in account that accepted an older version (or none) is asked to accept 1.1 on its next load; new accounts accept 1.1 at sign-up.

## What was ported

- **Re-consent screen** (`PolicyUpdate` in `src/server/client/AccountScreens.tsx`, shown by `ServerRoot.tsx` right after the password-recovery check and before any club request). It reuses the sign-up `AgreeBox` (unticked, links `/privacy/`), keeps Continue disabled until ticked, and stores `{ privacy_policy_version, privacy_policy_accepted_at }` in the account's Supabase Auth user metadata exactly as sign-up does (`auth.acceptPolicy`, `client.updateUser`). `auth.start()` now returns `policyVersion` from the saved session. `PRIVACY_POLICY_VERSION` is `"1.1"`. Server mode only; the demo build is unchanged. It lives in the server-mode account chunk, not the app's entry chunk.
- **Reminder consent carry-over** (new, needed because of Codex's code): Codex's reminder email consent `Person.reminderEmailConsent = { policyVersion, acceptedOn }` must equal the current version for the daily worker to send (`netlify/lib/reminderEmail.mts`), so the bump alone would have silently stopped every member's reminders. `CarryReminderConsent` (`src/server/client/Workspace.tsx`) records an older consent again under 1.1 with today's date once the workspace opens, which happens only after the account accepted 1.1. Own seat only, never while viewing as someone else; the server still checks the verified email (`src/server/handler.ts`). Members who have not opened Platypus since get no reminder emails until they accept 1.1. The record shape is unchanged.
- **Policy text** from `1ad6da73`: AI with club data for every club (summary 6, Section 6.1, "Why we send it" in 6.2), reported answers read by the operator (now Section 4.7, plus Sections 5, 18, 23, 27 and 30), and the re-consent paragraph in Section 3.
- **Owner flags**: the held 1.1 notes, rewritten for what ships (section (d) of `docs/legal/PRIVACY_OWNER_FLAGS.md`), and flag 5 (AI for every club).
- **Tests**: `AccountScreens.consent.test.tsx` (screen: disabled until ticked, records 1.1, error stays), `ServerRoot.test.tsx` (older or no version asked before any club request, then opens; current version not asked), `CarryReminderConsent.test.tsx` (carries once under 1.1; not without consent, not when current, not while viewing as someone else). `e2e/server-smoke.spec.ts` gives its fixture user the current version (read, not run; e2e cannot run here).

## What was dropped in favour of Codex

- `62afe86b` (operator, email, date): Codex had the same values already.
- The held **usage records** and **task email tracking** text (Section 4.6 "Usage records", task flow events, Resend open/click tracking, tracked task emails, 12-month retention, the "usage records" words in the sign-up checkbox): none of it ships. Section 4.6 now describes Codex's **opt-in product pilot** (`docs/server-migration/PILOT_ANALYTICS.md`, `src/pilot/*`, `netlify/lib/pilotAnalytics.mts`): off unless switched on, enrolled test clubs only, each member opts in, section name and visible/active seconds plus counts of selected saved task actions from the audit, keyed pseudonyms, readable only by a confirmed account in `pilot_admins`, 90-day deletion, withdrawal deletes samples. The sign-up checkbox wording stays Codex's.
- Codex's Section 14 email rows were kept and made more precise: one reminder email per person per day (about 8 a.m. or 6 p.m. club time), only to real verified addresses, none until the operator switches sending on; handover invitations via Resend, also off until switched on; all three kinds are plain text with no tracking pixels or tracked links.
- **Research logging**: Sections 4.3, 8, 13, 16, 23 and flag 15 now describe the on-device change log without the removed screen events (`UiLogger`/`uiLog`, removed on the onboarding branch), and note that contact details are logged only as filled or empty.
- `public/privacy/index.html` is regenerated from the source with pandoc as `docs/legal/README.md` now spells out (the README also gives the `$pagetitle$` value and says not to hand-edit the page). Codex's hand-edited page differed slightly in wrapping and email autolinks; the generated page replaces it.

## Open items for Juanxi

1. **Lawyer review** of the whole policy, for example ASU Student Legal Services (free). Ask in particular about immediate effect without 30 days' notice (Section 19 promises notice "where we can") and whether to email a notice too, and about "Platypus Hub" not being a registered entity.
2. **ASU AIR written approval** from Research Computing for sending every real club's data (`PLATYPUS_AI_CLUB_DATA` is on everywhere since Dec 12). Be ready to switch it off and update Section 6 if they say no.
3. **privacy@platypushub.com** must receive mail, and someone must answer within the 30 days the policy promises.
4. **Resend open and click tracking must stay off** for the sending domain; the policy now says our emails are untracked.
5. **Pilot**: keep `PLATYPUS_PILOT_RETENTION=on` wherever the pilot runs (90-day promise); enrol only test clubs; under-18 exclusion and IRB review before any research use (owner flag 20).
6. **Server-written acceptance table** (user, version, time, method) instead of user-editable metadata: needs a Supabase migration, so ask first. A browser with an older cached session may ask a person once more after they accepted on another device (harmless; it stores the same version).
7. The operator "Reported answers" view itself is on `integ/usage` (Codex's `/#/admin`); this branch's Section 4.7 describes it. If that view is not merged, Section 4.7's operator sentence overstates what exists.

## Database and Netlify steps

None for this change. No migration and no new environment variable. Deploying it makes every signed-in user see the re-consent screen once.
