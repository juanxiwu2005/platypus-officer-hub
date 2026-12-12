import type { Config } from "@netlify/functions"
import { usageMode } from "../../src/server/usage/contract.ts"
import { handleResendWebhook } from "../../src/server/usage/resendWebhook.ts"
import { json } from "../lib/http.mts"
import { supabaseConfig } from "../lib/supabase.mts"
import { supabaseUsageDb } from "../lib/usageStorage.mts"

const MAX_BODY_BYTES = 64 * 1024

/** The raw body as text, capped. The signature covers these exact bytes, so nothing is parsed before verification. */
async function readRawBody(req: Request): Promise<{ text: string } | { error: "too_large" | "invalid" }> {
  const declared = Number(req.headers.get("content-length"))
  if (declared > MAX_BODY_BYTES) { await req.body?.cancel(); return { error: "too_large" } }
  const reader = req.body?.getReader()
  if (!reader) return { text: "" }
  const decoder = new TextDecoder("utf-8", { fatal: true })
  let text = "", bytes = 0
  try {
    while (true) {
      const { done, value } = await reader.read()
      if (done) break
      bytes += value.byteLength
      if (bytes > MAX_BODY_BYTES) { await reader.cancel(); return { error: "too_large" } }
      text += decoder.decode(value, { stream: true })
    }
    return { text: text + decoder.decode() }
  } catch { return { error: "invalid" } } finally { reader.releaseLock() }
}

function mailOrigin(): string | null {
  try {
    const url = new URL(process.env.PLATYPUS_MAIL_ORIGIN ?? "")
    return url.protocol === "https:" ? url.origin : null
  } catch { return null }
}

/**
 * Resend webhook for assignment email events (src/server/usage/resendWebhook.ts). No per-address rate limit: Resend posts
 * from a small set of its own addresses, so an address limit would drop real bursts (Resend retries, but late), while a
 * request without a valid signature costs one HMAC and never reaches the database.
 */
export default async (req: Request) => {
  if (req.method !== "POST") return json({ ok: false, error: "method_not_allowed" }, 405)
  const config = supabaseConfig()
  if (!config) return json({ ok: false, error: "unavailable" }, 503)
  try {
    const body = await readRawBody(req)
    if ("error" in body) return body.error === "too_large" ? json({ ok: false, error: "too_large" }, 413) : json({ ok: false, error: "invalid_payload" }, 400)
    const secret = process.env.RESEND_WEBHOOK_SECRET?.trim() || null
    const reply = await handleResendWebhook({ headers: req.headers, rawBody: body.text, now: Date.now() },
      supabaseUsageDb(config), usageMode(), secret, mailOrigin())
    return json(reply.body, reply.status)
  } catch {
    console.error("Resend webhook request failed.")
    return json({ ok: false, error: "server_error" }, 500)
  }
}

export const config: Config = { path: "/api/resend-webhook" }
