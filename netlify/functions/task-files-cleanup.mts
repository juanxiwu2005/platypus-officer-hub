import type { Config } from "@netlify/functions"
import { TASK_FILE_READS_ENV, TASK_FILES_ENV } from "../../src/taskDetails/contracts.ts"
import { supabaseConfig } from "../lib/supabase.mts"
import { cleanExpiredTaskFiles } from "../lib/taskFileStorage.mts"

export default async () => {
  if (process.env[TASK_FILES_ENV] === "on" || process.env[TASK_FILE_READS_ENV] === "on") {
    const config = supabaseConfig()
    // A failed run only logs: the next run in 15 minutes claims the same expired files again.
    if (config) {
      try { await cleanExpiredTaskFiles(config) } catch { console.error("Task file cleanup could not finish this run.") }
    }
  }
  return new Response(null, { status: 204 })
}

export const config: Config = { schedule: "*/15 * * * *" }
