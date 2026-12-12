# Owner flags for the Platypus Privacy Policy (final.md)

Not legal advice. ASU Student Legal Services reviews documents like this for free; have them read final.md before launch.

## (a) Placeholders and decisions you must make

1. **Placeholders filled (Dec 12, 2026):** operator Platypus Hub (platypushub.com), contact privacy@platypushub.com, effective December 12, 2026. Open points: "Platypus Hub" is not a registered entity, so the legal operator is still the student developer personally; and privacy@platypushub.com must actually receive mail (the domain is set up for sending only), because the policy promises 30-day answers.
2. **Numbers you are now promising (keep or change before launch):** acceptance records kept up to 3 years after account deletion; your emails and requests kept up to 3 years; no published figures about fewer than 5 people or clubs; 30 days for requests, deletions, community withdrawals and reconsideration; 30 days' notice before a project transfer; "30 days ahead where we can" before material changes; yearly review. The FTC can hold you to every number you keep.
3. **Manual promises you must actually do by hand, on deadline:** delete accounts/clubs/people, turn AI off for a club, stop someone's assignment emails, replace a leaked invite link, withdraw community answers, honor research opt-outs. If you will not do one of these, delete that sentence instead.
4. **Community reviewer rule:** the policy says the reviewer *declines any submission that names a person or contains private details*. You are the reviewer; follow this every time, because names are not masked automatically.

## (b) Clauses a regulator, court, ASU or the IRB would likely question

5. **ASU AIR (highest risk).** All AI runs through ASU Research Computing with no data agreement and unknown retention. ASU may not allow a research key to power a public app with real students' data; a privacy policy cannot fix that. On Dec 12, 2026 you chose to turn `PLATYPUS_AI_CLUB_DATA` on in every environment, production included, so every real club's names, roles, tasks, events and extension reasons now go to ASU AIR with no written approval yet. Policy 1.1 says so plainly (summary item 6 and Section 6). Ask Research Computing for written approval of this use as soon as you can, and be ready to turn the switch off if they say no. Constitution reading and Playbook import also send real text.
6. **Research on real data needs the IRB first.** Your approved study covers fictional data only. The policy now says real account-mode data is not used for research until ASU's IRB confirms the scope; keep that true. Ask your thesis director and the IRB about an amendment or exemption before analyzing any real club data.
7. **Research/content license is weak against people who never accepted it.** Officers enter data about others (and Playbook text written by other officers); those people never ticked a box. The license holds for de-identified use, but expect deletion and opt-out requests and honor them.
8. **Minors.** Users aged 13-17 can generally cancel contracts in Arizona, and the parent-permission box is self-reported. Do not rely on the content license for content from under-18 users.
9. **Checkbox wording (fixed).** The built checkbox now names Section 7 (content license and research terms), so the specific terms are called out at the moment of acceptance.
10. **No Terms of Use.** The license, user promises and court venue sit inside a privacy policy. It works with the checkbox, but a short separate Terms of Use is the cleaner home; if you add one, link both from the checkbox.
11. **"ASU" in the product.** Screens still say "ASU community library", "ASU Playbook" and show community answers as from "An ASU club". ASU (Arizona Board of Regents) may object to its name in an unaffiliated app regardless of the disclaimer. Rename before launch.

## (c) Product fixes recommended before real users (from audit.md)

12. **Acceptance record and re-consent.** The version/time stored in Supabase profile data can be edited by the user from the browser. Add a server-written acceptance table (user, version, time, method) and a re-consent screen at sign-in when the version changes, which Section 19 now promises.
13. **Gate and controls for AI.** Put constitution reading and Playbook import behind the same club-data AI gate; add a President AI switch that the server enforces (today only the browser checks it, and import ignores it).
14. **Deletion and email controls.** Build delete account (with club handover; the `created_by` and task-file foreign keys block deletion today), leave club, anonymize person, community withdraw button, invite-link reset, and an assignment-email on/off setting plus footer ("You get this because your club assigned you a task in Platypus").
15. **Browser and environment hygiene.** Clear the activity log and club cache at sign-out; add a Content Security Policy; keep real clubs off Deploy Preview 24 (Section 29 says real clubs use only production) or use a separate Supabase project for previews; get SEO's written OK for the seeded Playbook text.

## Version 1.1 draft (usage tracking), Dec 12, 2026

- **Ship with the tracking, not before.** Version 1.1 describes usage records and task email tracking that are not built yet. Publishing it earlier would describe data we do not collect, and the version bump asks every signed-in user to accept again.
- **Effective date** is a placeholder until tracking is switched on.
- **Account emails must stay untracked.** Resend sets open and click tracking per sending domain. If tracking is turned on for mail.platypushub.com, Supabase account emails sent through the same domain would be tracked too, which Section 14 says they are not. Use a separate sending domain for task emails, or confirm the setting before launch.
- **Testing period end** is not defined in the policy; the 12-month retention counts from it. Write down when the 5 to 10 club test ends.
- **Under-18 users:** usage records are excluded from research, but the app cannot yet tell who is under 18. Ask age, or exclude anyone who did not confirm 18+, before any research export.
- **IRB:** de-identified usage data for the thesis still needs ASU IRB review or an exemption first (Section 7.6).
