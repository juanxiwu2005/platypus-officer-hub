import type { Config } from "@netlify/functions"
import { rest, supabaseConfig } from "../lib/supabase.mts"

export default async function expirePilotSamples(): Promise<Response> {
  // Retention remains enabled during an intake pause. The owner selects the deploy context that runs it.
  if (process.env.PLATYPUS_PILOT_RETENTION !== "on") return new Response(null, { status: 204 })
  const db = supabaseConfig()
  if (!db) return new Response(null, { status: 503 })
  try {
    await rest(db, "rpc/pilot_expire_samples", { method: "POST", body: "{}" })
    return new Response(null, { status: 204 })
  } catch {
    return new Response(null, { status: 503 })
  }
}

export const config: Config = { schedule: "25 9 * * *" }
