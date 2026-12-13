# Handoff: Privacy Policy 1.1 (privacy thread)

Branch `claude/held-privacy`, based on `fed897f` (origin/fix/batch1-pre-study-fixes on Dec 12, 2026). Not merged anywhere. Never merge to main without Juanxi's explicit yes.

## Commits

1. `62afe86` Fill in the Privacy Policy operator, contact email and effective date (Platypus Hub, privacy@platypushub.com, December 12, 2026). Same change as `ba429f6` on the onboarding branch.
2. `1ad6da7` Draft Privacy Policy 1.1: usage records and task email tracking, re-consent screen (`PolicyUpdate`, `PRIVACY_POLICY_VERSION = "1.1"`), reported Ask AI / Playbook answers, and AI on for every club. Newer than `e5af136` on the onboarding branch.

## What `1ad6da7` has that `e5af136` lacks

Only three files differ: `docs/legal/PRIVACY_POLICY.md`, `docs/legal/PRIVACY_OWNER_FLAGS.md`, `public/privacy/index.html`.

- **Reported answers** (Section 4.6 paragraph, Section 23 row, Section 27 dashboard bullet): the platform administrator can read reported Ask AI and Playbook answers across all clubs (question, answer, reason or note, resolved or not).
- **AI on for every club** (summary item 6, Section 6.1, new "Why we send it" in Section 6.2, owner flag 5): Juanxi turned `PLATYPUS_AI_CLUB_DATA` on in all environments on Dec 12, 2026, so the Ask panel, event review, handbook draft and command bar send each member's view of their own club to ASU AIR for every club, real clubs included. No data processing agreement with ASU; no written approval yet.

To bring a branch that already has `e5af136` up to date, apply only the difference in those three files:

```sh
git diff e5af136 origin/claude/held-privacy -- docs/legal/PRIVACY_POLICY.md docs/legal/PRIVACY_OWNER_FLAGS.md public/privacy/index.html | git apply -3
```

`public/privacy/index.html` is generated; after any edit to `PRIVACY_POLICY.md`, regenerate it as `docs/legal/README.md` describes (pandoc, then fill `$body$`, `$styles$` and `$pagetitle$`).

## Open before launch

- Replace `[DATE USAGE TRACKING STARTS]` and remove the "DRAFT, not yet in effect" header and note in `PRIVACY_POLICY.md` (and the page) once 1.1 is meant to apply. If 1.1 is asked of everyone now, reword the draft note accordingly.
- `PLATYPUS_AI_CLUB_DATA` takes effect on each site's next deploy. If production deploys before 1.1 is live, real club data goes to ASU AIR under the older policy text.
- Owner flags in `docs/legal/PRIVACY_OWNER_FLAGS.md`: privacy@platypushub.com must receive mail; Platypus Hub is not a registered entity; Resend open/click tracking is per domain; define the testing end date; under-18 detection; IRB before research use; written ASU AIR approval; have a lawyer (for example ASU Student Legal Services) review the policy.
- A server-written acceptance table would need a Supabase schema change: ask Juanxi first.
