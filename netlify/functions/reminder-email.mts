import type { Config } from "@netlify/functions"
import { mailConfig } from "../lib/assignmentEmail.mts"
import { runDailyReminderEmails } from "../lib/reminderEmail.mts"
import { supabaseConfig } from "../lib/supabase.mts"

export default async () => {
  const mail = mailConfig("PLATYPUS_REMINDER_EMAIL")
  const db = supabaseConfig()
  if (!mail || !db) return new Response(null, { status: 204 })
  try {
    const failed = await runDailyReminderEmails(db, mail)
    if (failed) console.error("A daily reminder could not be queued or recorded.")
  } catch { console.error("The daily reminder worker could not read its queue.") }
  return new Response(null, { status: 204 })
}

export const config: Config = { schedule: "*/5 * * * *" }
