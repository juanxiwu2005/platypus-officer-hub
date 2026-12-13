# Handoff: onboarding launch polish, ported onto the Codex base (Dec 13, 2026)

Branch `integ/onboarding`, based on `991e0314` (`fix/batch1-pre-study-fixes` with the Codex commits fa48a57..991e031).
Source: the held Claude branch `held-onboarding` (base `fed897f`, owner requests from Juanxi, Dec 12, 2026).
Rule used (owner decision): where Codex and the held branch built the same behaviour, Codex's version stays; only the pieces
Codex lacks were ported. Written so another agent (Claude or ChatGPT/Codex) can take over.

## Ported from held-onboarding (one commit each, `[Onboarding][Claude]`)
1. Real emails, phones and ASU IDs accepted in profile and directory checks (`validEmail`, `validPhone`, `validAsuId`).
2. Research-phase "fictional" wording removed from product text and sample data.
3. Visible "Work groups" became "teams" in setup.
4. The founder chain's third stage and step label are called Invite (Codex already had the server invitation text and
   "Invite your officers").
5. `alreadyMember` screen when a signed-in member opens an invite link for their own club.
6. Constitution import: wrapped PDF duty lines joined, signature lines skipped, each AI request capped (`requestExcerpt`),
   a by-hand local check (`src/test/constitutionLocalDoc.test.ts`); "Use sample" removed everywhere, upload is the first
   choice (e2e uses `e2e/fixtures/test-constitution.txt`); the full text is no longer copied to the browser database and
   finishing setup removes an older copy (`forgetConstitutionCopy`). The paste note now reads the same in both builds.
7. Settings invite link copy in server mode says who can use it.
8. Research screen-event logging removed (`uiLog`, `UiLogger`, `appendUiLog`, `data-log-*`), View as kept. This also
   removes the `UiLogger` imports Codex still had in `DemoRoot.tsx` and `Workspace.tsx`.
9. "See what your officers will see" removed from Ready in both builds (Codex hid it only in server mode).
10. "Use sample names" and the unused demo note removed.
11. New clubs start empty (`src/data/newClub.ts freshClubStart`, `newClub` in `core.ts`): fresh ids, no school, no sample
    contacts; officers named in setup or a handover keep a blank email until they join (`fillEmails`, `demoEmail`,
    `uniqueDemoEmail` removed).
12. Demo wording that server mode showed (error page, handover invitation, officer link, change cards, follow-up).
13. Contact details redacted from the on-device action log (`store.tsx` `withoutContacts`).

## Kept Codex's version (held code dropped)
- **Account email**: Codex's `Person.accountEmail` + `syncVerifiedAccountEmail` (`src/server/accountSetup.ts`) is the
  sign-in email. Reminder mail goes to it, People & teams shows it read-only in server mode, and active members see it.
  The held `withAccountEmail` (overwriting `Person.email`) was not ported. Added on top, in `src/data/settings.ts`:
  a seat an account holds keeps its stored email; changing it is refused in People & teams (`directoryProblem`) and in
  the member's own profile (`whyRefused`), so nobody can change a member's email in Platypus. Phones stay officers-only.
- **Reminder-email consent**: Codex's `{ policyVersion, acceptedOn }`, the MySettings toggle and `setReminderEmailConsent`.
  Held `{ at, policyVersion }`, `validConsent` and the profile-patch route (f2bb2ccf) were not ported.
- **Founder reminders and required availability**: Codex's `AccountSetupFinish` (shown on Ready for a founder and on Done
  for an officer in server mode) already asks for availability (Finish is blocked until a time is marked), the number of
  reminders per task (1 assigned / 2 assigned + due / 3 assigned + latest start + due, default 3), morning or evening, and
  the consent. The held founder Availability and Reminders steps, `onboarding/reminders/*` and the member Availability step
  (604fcd9e, 82539b3e, 0b2cef4b, 0c3b54eb, d38b66a6, 5dcd3e89) were not ported.
- **Officer join screens**: Codex's server Invitation (read-only verified email, "Members of this club can see your sign-in
  email" note, no duties card or slogans), email-only morning/evening reminder time with a fixed sample task, and consent
  on Done. Held 309dbeb8 / 6bfedb3f were not ported.
- **Mission ideas**: Codex's five concrete ideas kept (held 92e57a20 not ported).
- **Privacy policy** (ba429f6, e5af136, docs/legal, public/privacy, consent version): left to the integrator.
- `supabase/templates/confirm-signup.html` (98cc0a31) left alone, as asked.

## Open (owner decision or another worker)
1. The demo build (no server) still shows the old member preview: duties card, slogans, WhatsApp/SMS choices, and no
   required availability or founder reminder step. Codex limited the launch flow to server mode; say if the demo should
   match.
2. In server mode `Person.email` still exists beside `accountEmail` (handover invitations are sent to the typed address).
   Its value can no longer change once an account holds the seat.
3. `src/pages/Tasks.tsx` "Simulate an email" in server mode is the reminders worker's.
4. `docs/legal/PRIVACY_POLICY.md` section 13 still describes on-device screen-event logging (privacy work, integrator).
5. Playwright was not run here (no browsers); e2e specs were updated by reading. Type errors left in e2e already existed.
6. Thesis backup sync is still pending (no access to the owner's computer).

No database migration, Netlify or Supabase setting is needed for this branch.
