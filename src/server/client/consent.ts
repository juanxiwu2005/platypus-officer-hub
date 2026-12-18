/**
 * Privacy Policy acceptance at sign-up, and again after a version change: a signed-in account whose stored version differs from
 * PRIVACY_POLICY_VERSION sees the policy-update screen (PolicyUpdate in AccountScreens.tsx) before anything else. The policy lives
 * at PRIVACY_PATH (public/privacy/index.html, source in docs/legal/PRIVACY_POLICY.md). Raise PRIVACY_POLICY_VERSION whenever the
 * policy changes in a way that needs new acceptance. A person's reminder email consent (`Person.reminderEmailConsent`, the
 * `{ policyVersion, acceptedOn }` record) names the same version; see CarryReminderConsent in Workspace.tsx.
 *
 * The accepted version and time are written into the new account's user metadata at Supabase Auth. A signed-in person can
 * change their own user metadata, so this is a record of acceptance kept with the account, not tamper-proof evidence. A
 * server-written acceptance table is the planned follow-up (it needs a database change).
 */
export const PRIVACY_POLICY_VERSION = "1.1"
export const PRIVACY_PATH = "/privacy/"
/** The public pricing page (public/pricing/index.html), linked from the sign-in footer. */
export const PRICING_PATH = "/pricing/"
/** The public demo (demo/index.html): a fictional club in browser memory, no account. Linked beside sign-in and sign-up. */
export const DEMO_PATH = "/demo/"

export type PolicyAcceptance = { privacy_policy_version: string; privacy_policy_accepted_at: string }

/** The metadata stored with an account when its owner ticked the box at `at` (at sign-up, or later on the policy-update screen). */
export const policyAcceptance = (at: Date = new Date()): PolicyAcceptance => ({
  privacy_policy_version: PRIVACY_POLICY_VERSION,
  privacy_policy_accepted_at: at.toISOString(),
})
