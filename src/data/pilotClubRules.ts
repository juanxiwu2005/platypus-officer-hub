import { isReminderMode } from "./reminderMode.ts"
import { FOLLOWUP_DAY_RANGE, REMINDER_CAP_RANGE, validClubBuffer, validTaskDueDays } from "./settingsDefaults.ts"
import type { ReminderMode } from "./types.ts"

export interface PilotClubRules {
  clubBufferBusinessDays: number
  taskDueDays: number
  maxRemindersPerTask: number
  reminderMode: ReminderMode | null
  silenceProtocol: { presidentDay: number; reassignDay: number; retroDay: number }
}

export interface LoadedClubRules {
  canEdit: boolean
  rules: PilotClubRules & { version: number }
}

function inRange(value: unknown, { min, max }: { min: number; max: number }): value is number {
  return typeof value === "number" && Number.isInteger(value) && value >= min && value <= max
}

function isObject(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === "object" && !Array.isArray(value)
}

export function readPilotClubRules(value: unknown): PilotClubRules | null {
  if (!isObject(value)) return null
  const { clubBufferBusinessDays, taskDueDays, maxRemindersPerTask, reminderMode, silenceProtocol } = value
  if (!validClubBuffer(clubBufferBusinessDays) || !validTaskDueDays(taskDueDays) || !inRange(maxRemindersPerTask, REMINDER_CAP_RANGE)) return null
  if (reminderMode !== null && !isReminderMode(reminderMode)) return null
  if (!isObject(silenceProtocol)) return null
  const { presidentDay, reassignDay, retroDay } = silenceProtocol
  if (!inRange(presidentDay, FOLLOWUP_DAY_RANGE) || !inRange(reassignDay, FOLLOWUP_DAY_RANGE) || !inRange(retroDay, FOLLOWUP_DAY_RANGE)
      || presidentDay >= reassignDay || reassignDay >= retroDay) return null
  return {
    clubBufferBusinessDays, taskDueDays, maxRemindersPerTask, reminderMode,
    silenceProtocol: { presidentDay, reassignDay, retroDay },
  }
}
