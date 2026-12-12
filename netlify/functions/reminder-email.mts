import type { Config } from "@netlify/functions"
import { reminderEmailConfig, runReminderEmail, supabaseReminderDb } from "../lib/reminderEmail.mts"
import { supabaseConfig } from "../lib/supabase.mts"

/**
 * The daily reminder email job (docs/reminders/DAILY_EMAIL.md). Every 15 minutes, so an email goes out within a quarter hour of
 * its person's 8:00 or 18:00 club time, and an email a lead approves after that time goes out on the next run. Does nothing
 * unless PLATYPUS_REMINDER_EMAIL=on and the Resend and Supabase variables are complete.
 */
export default async () => {
  const mail = reminderEmailConfig()
  const db = supabaseConfig()
  if (!mail || !db) return new Response(null, { status: 204 })
  try {
    const report = await runReminderEmail(supabaseReminderDb(db), mail)
    if (report.errors) console.error(`Reminder email job could not finish ${report.errors} step(s).`)
  } catch { console.error("Reminder email job could not read the clubs.") }
  return new Response(null, { status: 204 })
}

export const config: Config = { schedule: "*/15 * * * *" }
