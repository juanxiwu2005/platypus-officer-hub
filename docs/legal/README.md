# Legal documents

Draft documents for review. A lawyer (for example ASU Student Legal Services) should review them before real users sign up.

- `PRIVACY_POLICY.md`: the Platypus Privacy Policy (Part A Privacy Policy, Part B Data Sharing Policy, Part C Data Privacy and Handling Policy). Source of the public page.
- `PRIVACY_AUDIT.md`: the code and legal audit the policy is based on (data inventory, third parties, risk register, required clauses).
- `PRIVACY_OWNER_FLAGS.md`: open decisions, risky clauses and recommended product fixes.

## Public page

`public/privacy/index.html` is served at `/privacy/`. It is generated from `PRIVACY_POLICY.md` with pandoc:

```sh
pandoc -f gfm -t html5 docs/legal/PRIVACY_POLICY.md -o /tmp/body.html
```

then `/tmp/body.html` is placed at `$body$`, `privacy-page.css` at `$styles$` and `Privacy Policy · Platypus` at `$pagetitle$` in `privacy-page-template.html`, each inserted as is (no trimming). Update the version label in the template's top bar when the version changes. The page must be regenerated after every edit to `PRIVACY_POLICY.md`; do not edit it by hand.

## Acceptance

The sign-up screen (`src/server/client/AccountScreens.tsx`) requires an unticked-by-default checkbox before **Create account** is enabled. The accepted version (`PRIVACY_POLICY_VERSION` in `src/server/client/consent.ts`) and time are stored in the new account's Supabase Auth user metadata. That metadata is editable by its owner, so it is a record, not tamper-proof evidence; a server-written acceptance table is planned (it needs a database change). When the policy changes materially, raise `PRIVACY_POLICY_VERSION`: every signed-in account whose stored version differs then sees the policy-update screen (`PolicyUpdate` in `AccountScreens.tsx`, shown by `ServerRoot.tsx` before anything else) and continues only after ticking the box, which stores the new version and time the same way. A reminder email consent given under an older version is recorded again under the new one when the workspace opens (`CarryReminderConsent` in `Workspace.tsx`). Current version: 1.1, effective December 13, 2026, corrected December 15, 2026 (wording only).

The emailed sign-in link and code no longer create accounts (`shouldCreateUser: false` in `src/server/client/auth.ts`).

## Licenses

Portions of the policy are adapted from the Basecamp (37signals) policies (CC BY 4.0) and GitHub's site policies (CC0 1.0); see the Attribution section of the policy.
