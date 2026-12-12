import { createHash } from "node:crypto"

/**
 * Server-only (node:crypto). The opaque per-email ref carried in an assignment email's link (?m=…) and in its Resend `ref`
 * tag: the first 16 hex characters of sha256(`${clubId}/${intentKey}`). It is the same for every retry of one email, so the
 * envelope (and its fingerprint) stays stable, and it reveals neither the club nor the intent. Matches MAIL_REF in contract.ts.
 */
export function mailRef(clubId: string, intentKey: string): string {
  return createHash("sha256").update(`${clubId}/${intentKey}`).digest("hex").slice(0, 16)
}
