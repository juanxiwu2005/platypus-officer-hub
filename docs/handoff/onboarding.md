# Handoff: onboarding launch polish (Dec 12, 2026)

Branch `claude/held-onboarding`, based on `fed897f` (`fix/batch1-pre-study-fixes` before the Codex commits fa48a57..991e031).
Written so another agent (Claude or ChatGPT/Codex) can take over or merge it. Owner requests are from Juanxi, Dec 12, 2026.

## What changed
1. **Founder onboarding**: six concrete mission ideas from different club types; removed "See what your officers will see",
   "Use sample names" and demo notes; server mode says "Invite your officers"; visible "Work groups" became "teams".
2. **Constitution import** (`src/onboarding/founder/Constitution.tsx`, `src/lib/constitution.ts`, `useReading.ts`): "Use sample"
   removed; upload first; wrapped PDF duty lines joined; signature lines skipped; `requestExcerpt` caps each AI request at 24,000
   characters and under 56,000 bytes (fixes a 400 on non-ASCII text); the full text is no longer stored after setup ends.
3. **Officer join** (`ServerRoot.tsx`, `AccountScreens.tsx`, `src/onboarding/member/**`): new `alreadyMember` screen when a signed-in
   member opens an invite; read-only verified email; privacy note; required checkbox "Platypus may email me task reminders at {email}"
   saving `Person.reminderEmailConsent = { at, policyVersion }`; duties card and the three slogans removed; reminders by email only,
   morning or evening (`Person.remindAt`); stable sample task (`member/invitation/sampleTask.ts`).
4. **Required availability step** for founder (`founder/Availability.tsx`) and officers (`member/Availability.tsx`), using
   `MyAvailability` with `onboarding` props and `hasWeeklyAvailability`; Continue is blocked until a time is marked.
5. **Founder Reminders step** (`founder/Reminders.tsx`, `src/onboarding/reminders/*`), after Availability: one `saveClubRules`
   `{ reminderMode: "auto_email", reminderRules: first N of [created, latest-start, due] }` (default 3, shape agreed with the Reminders
   thread), plus `saveProfile` fieldsOnly `{ remindAt, reminderEmailConsent }`. Ready redirects back if consent is missing.
6. **Account email sync** (server-enforced, `src/server/core.ts withAccountEmail`, `handler.ts`): a seat held by an account always has
   that account's sign-in email (on create, join, load and actions); saves that change a held seat's email are refused;
   `memberView` shows emails to all current members (phones still officers only).
7. **New clubs** (`src/data/newClub.ts freshClubStart`): fresh ids, empty school, no sample contacts; `fillEmails`/`demoEmail` removed;
   validation accepts real emails, phones and ASU IDs (`validEmail`, `validPhone`, `validAsuId`) and blank emails for unjoined seats.
8. **Cleanup**: server-mode Settings invite link copy; research click logging removed (`uiLog`, `UiLogger`, `data-log-*`), View as kept;
   demo wording removed from server-mode error page, RolePage, Officer, ChangeCard, changeReview, followup.
9. **Review fixes**: availability save no longer blocked by a blank email; held seats' emails locked; contact details redacted
   from the on-device action log (`store.tsx`).
10. Includes the privacy thread's held patches `ba429f6` and `e5af136` (policy 1.1 re-consent).
11. Supabase email: `supabase/templates/confirm-signup.html` (Confirm signup template; owner pastes it into the dashboard).

## Checks at tip
`npx tsc -p tsconfig.json --noEmit`, `npm run typecheck:netlify`, `npm run lint`, `CI=1 npx vitest run` (3,328 passed, 1 skipped)
all pass. Demo entry chunk 537,512 bytes; largest server chunk 542,886 (budget 550,000). Playwright not run (no browsers); e2e specs
type-check except errors that already existed at fed897f.

## Known overlaps with the Codex commits on fix/batch1-pre-study-fixes
- `Person.reminderEmailConsent` shape differs: Codex uses `{ policyVersion, acceptedOn }` (MySettings toggle, store action); this
  branch uses `{ at, policyVersion }`. Pick one (owner said: keep the ChatGPT version where work overlaps) and adapt
  `onboarding/reminders/plan.ts`, `member/Done.tsx`, `data/settings.ts validConsent` and tests.
- Codex added `src/server/accountSetup.ts` with `accountEmail`/`accountSetup` on Person; check it against `withAccountEmail` here.
- Codex still has `UiLogger` (DemoRoot, Workspace); this branch deletes it.
- Both touch ServerRoot.tsx, AccountScreens.tsx, auth.ts, handler.ts, core.ts, memberView.ts, settings.ts, store.tsx, types.ts,
  onboarding copy/Invitation/Reminders/Done/Team/Ready/Constitution, MyAvailability, RolesTeams, PeopleSettings, Tasks.tsx,
  RolePage, the privacy policy files and `supabase/templates/confirm-signup.html`.

## Open small items (owner decision)
1. Reminder-email consent is saved but not checked before sending, and cannot be withdrawn in the app (Codex's MySettings toggle may
   cover withdrawal).
2. `src/pages/Tasks.tsx` still offers "Simulate an email" in server mode when assignment email is off.
3. `docs/legal/PRIVACY_POLICY.md` section 13 still describes on-device screen-event logging, which was removed.
Also: thesis backup sync is still pending (no access to the owner's computer).
