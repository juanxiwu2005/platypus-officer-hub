import type { Config } from "@netlify/functions"
import { supabaseConfig } from "../lib/supabase.mts"
import { supabaseUsageDb, usageKeepDays, usageNotSetUp } from "../lib/usageStorage.mts"

const DAY_MS = 86_400_000

/**
 * Daily retention for usage tracking: deletes usage and email events older than PLATYPUS_USAGE_KEEP_DAYS days (395 by default,
 * at least 30). Does nothing without Supabase, and nothing (quietly) until migration 20261212020000_usage_tracking.sql is applied.
 */
export default async () => {
  const config = supabaseConfig()
  if (!config) return new Response(null, { status: 204 })
  const before = new Date(Date.now() - usageKeepDays() * DAY_MS).toISOString()
  try {
    await supabaseUsageDb(config).purgeBefore(before)
  } catch (error) {
    if (!usageNotSetUp(error)) console.error("Usage retention could not delete old rows.")
  }
  return new Response(null, { status: 204 })
}

export const config: Config = { schedule: "15 9 * * *" }
