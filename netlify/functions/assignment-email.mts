import type { Config } from "@netlify/functions"
import type { EmailEventRow } from "../../src/server/usage/contract.ts"
import { usageMode } from "../../src/server/usage/contract.ts"
import { assignmentEmailConfig, runAssignmentQueue } from "../lib/assignmentEmail.mts"
import { supabaseConfig, SupabaseError } from "../lib/supabase.mts"
import { supabaseUsageDb } from "../lib/usageStorage.mts"

export default async () => {
  const mail = assignmentEmailConfig()
  const db = supabaseConfig()
  if (!mail || !db) return new Response(null, { status: 204 })
  // Usage tracking (PLATYPUS_USAGE_TRACKING): store a `sent` email event for each accepted email. Best effort only.
  const mode = usageMode()
  const usage = mode === "off" ? null : supabaseUsageDb(db)
  const record = usage ? async (row: EmailEventRow) => {
    try { return await usage.insertEmailEvent(row, mode) } catch (error) {
      // PGRST202/PGRST205: the usage migration is not applied yet, so there is nothing to record into.
      if (error instanceof SupabaseError && (error.code === "PGRST202" || error.code === "PGRST205")) return "skipped"
      console.error("Assignment email could not record a sent event.")
      return "skipped"
    }
  } : undefined
  try {
    const results = await runAssignmentQueue(db, mail, fetch, Date.now(), record)
    if (results.some(result => result.status === "rejected")) console.error("Assignment email queue could not record some work.")
  } catch { console.error("Assignment email queue could not claim work.") }
  return new Response(null, { status: 204 })
}

export const config: Config = { schedule: "*/2 * * * *" }
