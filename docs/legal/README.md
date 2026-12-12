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

then `/tmp/body.html` is placed at `$body$`, `privacy-page.css` at `$styles$` and `Privacy Policy · Platypus` at `$pagetitle$` in `privacy-page-template.html`.

## Acceptance

The sign-up screen (`src/server/client/AccountScreens.tsx`) requires an unticked-by-default checkbox before **Create account** is enabled. The accepted version (`PRIVACY_POLICY_VERSION` in `src/server/client/consent.ts`) and time are stored in the new account's Supabase Auth user metadata. That metadata is editable by its owner, so it is a record, not tamper-proof evidence; a server-written acceptance table and a re-consent screen are planned. When the policy changes materially, raise `PRIVACY_POLICY_VERSION`: a signed-in account whose stored version differs sees the policy-update screen (`PolicyUpdate` in `AccountScreens.tsx`) and must tick the box again before it continues; the new version and time are saved to the same user metadata.

**Version 1.1 is a draft.** It describes the usage records and task email tracking that are planned but not built. Ship it together with that tracking, and set its effective date then.

The emailed sign-in link and code no longer create accounts (`shouldCreateUser: false` in `src/server/client/auth.ts`).

## Licenses

Portions of the policy are adapted from the Basecamp (37signals) policies (CC BY 4.0) and GitHub's site policies (CC0 1.0); see the Attribution section of the policy.
