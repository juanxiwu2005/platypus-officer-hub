/**
 * Calendar option B (Juanxi, 2026-12-01): a Platypus calendar feed that an officer subscribes to once in Google Calendar
 * or Apple Calendar, so the club's meetings show up there and stay up to date.
 *
 * Status (Juanxi, 2026-12-02): only the connection is built ("build the connection; we do the rest later"): he will move
 * the whole site onto a server in the coming days, and the feed goes live once meetings are stored there. Until then nothing stores meetings
 * and /api/calendar-feed answers that subscriptions are not on yet. This file is the pure part: meetings in, .ics text out.
 */
import { ICS_HEADER, escapeIcsText, joinIcs, veventLines } from "./ics"

/** One scheduled club meeting as the server will store it. Times are club local time (America/Phoenix). */
export interface FeedMeeting {
  /** Stable id; becomes the event UID, so calendars update the same event when it moves. */
  id: string
  date: string
  from: string
  to: string
  title: string
  details?: string
  /** Day of the last change (YYYY-MM-DD), used for DTSTAMP. */
  updatedOn: string
  /** Bumped on every change so calendar apps take the newest version. */
  sequence?: number
  /** A cancelled meeting stays in the feed for a while as cancelled, so calendars remove it. */
  cancelled?: boolean
}

export interface FeedOptions {
  /** Shown as the calendar's name in Google Calendar and Apple Calendar. */
  name: string
}

/** Ask calendar apps to check again hourly. Google ignores this and checks every 12 to 24 hours; Apple follows it. */
export const FEED_REFRESH = "PT1H"

/** An id that is safe inside a UID line: letters, digits, dot, dash and underscore only. */
const safeId = (id: string) => id.replace(/[^A-Za-z0-9._-]/g, "_").slice(0, 120) || "meeting"

/** The whole subscription feed: one VCALENDAR with a VEVENT per meeting, oldest first. */
export function calendarFeedIcs(meetings: FeedMeeting[], options: FeedOptions): string {
  const events = [...meetings]
    .sort((a, b) => `${a.date}T${a.from}`.localeCompare(`${b.date}T${b.from}`) || a.id.localeCompare(b.id))
    .flatMap(m => veventLines({ date: m.date, from: m.from, to: m.to, title: m.title, details: m.details, stampDate: m.updatedOn }, `meeting-${safeId(m.id)}`, [
      `SEQUENCE:${Math.max(0, Math.floor(m.sequence ?? 0))}`,
      `STATUS:${m.cancelled ? "CANCELLED" : "CONFIRMED"}`,
    ]))
  return joinIcs([
    ...ICS_HEADER,
    `X-WR-CALNAME:${escapeIcsText(options.name)}`,
    "X-WR-TIMEZONE:America/Phoenix",
    `REFRESH-INTERVAL;VALUE=DURATION:${FEED_REFRESH}`,
    `X-PUBLISHED-TTL:${FEED_REFRESH}`,
    ...events,
    "END:VCALENDAR",
  ])
}
