import type { Config } from "@netlify/functions"
import { assignmentEmailConfig, runAssignmentQueue } from "../lib/assignmentEmail.mts"
import { supabaseConfig } from "../lib/supabase.mts"

export default async () => {
  const mail = assignmentEmailConfig()
  const db = supabaseConfig()
  if (!mail || !db) return new Response(null, { status: 204 })
  try {
    const results = await runAssignmentQueue(db, mail)
    if (results.some(result => result.status === "rejected")) console.error("Assignment email queue could not record some work.")
  } catch { console.error("Assignment email queue could not claim work.") }
  return new Response(null, { status: 204 })
}

export const config: Config = { schedule: "*/2 * * * *" }
