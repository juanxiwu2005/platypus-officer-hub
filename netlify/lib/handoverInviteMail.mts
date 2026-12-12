import { assignmentEmailConfig } from "./assignmentEmail.mts"
import type { HandoverInviteMail } from "../../src/server/handoverInvite.ts"

/**
 * Handover invitations (src/server/handoverInvite.ts) send through the same Resend account, sender and test limits as the
 * assignment emails (PLATYPUS_MAIL_FROM, PLATYPUS_MAIL_ORIGIN, PLATYPUS_MAIL_ALLOWLIST, PLATYPUS_MAIL_SUBJECT_PREFIX), read by
 * assignmentEmailConfig, and behind the same switch PLATYPUS_ASSIGNMENT_EMAIL=on (Juanxi 2026-12-12: one setting for every
 * email; Preview sends only to the allowlist, production drops the allowlist). Null while it is off or the shared settings are
 * missing or unreadable, and the app then offers only the copy link.
 */
export function handoverInviteMail(env: (name: string) => string | undefined = name => process.env[name], send: typeof fetch = fetch): HandoverInviteMail | null {
  const config = assignmentEmailConfig(env)
  if (!config) return null
  return {
    origin: config.origin,
    ...(config.allowlist ? { allowlist: config.allowlist } : {}),
    ...(config.subjectPrefix ? { subjectPrefix: config.subjectPrefix } : {}),
    async send({ to, subject, text, key }) {
      try {
        const response = await send("https://api.resend.com/emails", {
          method: "POST", signal: AbortSignal.timeout(5_000),
          headers: { authorization: `Bearer ${config.key}`, "content-type": "application/json", "idempotency-key": key },
          body: JSON.stringify({ from: config.from, to: [to], subject, text }),
        })
        const result = await response.json().catch(() => null) as { id?: unknown } | null
        if (response.ok && typeof result?.id === "string" && result.id) return { ok: true }
        if (!response.ok) console.error("handover invite: provider refused", response.status)
        return { ok: false, retry: response.ok || response.status === 429 || response.status >= 500 }
      } catch {
        console.error("handover invite: provider unreachable")
        return { ok: false, retry: true }
      }
    },
  }
}
