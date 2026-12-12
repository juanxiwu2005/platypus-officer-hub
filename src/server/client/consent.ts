/**
 * Privacy Policy acceptance at sign-up. The policy lives at PRIVACY_PATH (public/privacy/index.html, source in
 * docs/legal/PRIVACY_POLICY.md). Raise PRIVACY_POLICY_VERSION whenever the policy changes in a way that needs new acceptance.
 *
 * The accepted version and time are written into the new account's user metadata at Supabase Auth. A signed-in person can
 * change their own user metadata, so this is a record of acceptance kept with the account, not tamper-proof evidence. A
 * server-written acceptance table is the planned follow-up (it needs a database change).
 */
export const PRIVACY_POLICY_VERSION = "1.0"
export const PRIVACY_PATH = "/privacy/"

export type PolicyAcceptance = { privacy_policy_version: string; privacy_policy_accepted_at: string }

/** The metadata stored with a new account when its owner ticked the box at `at`. */
export const policyAcceptance = (at: Date = new Date()): PolicyAcceptance => ({
  privacy_policy_version: PRIVACY_POLICY_VERSION,
  privacy_policy_accepted_at: at.toISOString(),
})
