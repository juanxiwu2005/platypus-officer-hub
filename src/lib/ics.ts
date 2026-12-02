/**
 * Calendar option A (Juanxi, 2026-12-01): an .ics file for one picked meeting time, so Apple Calendar
 * (and any other calendar app) can add it. Google Calendar keeps its own draft link (calendarDraftUrl).
 *
 * The file is written by hand (RFC 5545) instead of with a library, to keep the Team page small.
 * Times are local to the club, America/Phoenix, which has no daylight saving time, so they are written
 * in UTC at a fixed seven-hour offset. Nothing is sent anywhere: the browser saves the file.
 */

/** Arizona is UTC-7 all year. */
const PHOENIX_OFFSET_HOURS = 7

export interface IcsMeeting {
  /** Meeting date "YYYY-MM-DD", club local time. */
  date: string
  /** Start and end as "HH:MM", club local time, on the same date. */
  from: string
  to: string
  title: string
  details?: string
  /** The demo clock's "today" (YYYY-MM-DD), used for DTSTAMP so output stays deterministic. */
  stampDate: string
}

/** "2026-10-22" + "18:30" (Phoenix) -> "20261023T013000Z". */
export function phoenixToUtcStamp(date: string, time: string): string {
  const [y, mo, d] = date.split("-").map(Number)
  const [h, mi] = time.split(":").map(Number)
  const utc = new Date(Date.UTC(y, mo - 1, d, h + PHOENIX_OFFSET_HOURS, mi))
  const pad = (n: number) => String(n).padStart(2, "0")
  return `${utc.getUTCFullYear()}${pad(utc.getUTCMonth() + 1)}${pad(utc.getUTCDate())}T${pad(utc.getUTCHours())}${pad(utc.getUTCMinutes())}00Z`
}

/** Escapes text values: backslash, semicolon, comma and line breaks. */
export const escapeIcsText = (text: string) =>
  text.replace(/\\/g, "\\\\").replace(/;/g, "\\;").replace(/,/g, "\\,").replace(/\r?\n/g, "\\n")

/** Folds a content line at 75 octets, continuing with CRLF plus one space. */
export function foldIcsLine(line: string): string {
  const encoder = new TextEncoder()
  const parts: string[] = []
  let current = "", size = 0
  for (const ch of line) {
    const bytes = encoder.encode(ch).length
    const limit = parts.length ? 74 : 75
    if (size + bytes > limit) { parts.push(current); current = ""; size = 0 }
    current += ch; size += bytes
  }
  parts.push(current)
  return parts.join("\r\n ")
}

/** The calendar header shared by the one-meeting file (option A) and the subscription feed (option B). */
export const ICS_HEADER = ["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//Platypus//Meeting time//EN", "CALSCALE:GREGORIAN", "METHOD:PUBLISH"]

/** The lines of one VEVENT, unfolded. `uid` defaults to one made from the slot, so the same slot keeps the same UID. */
export function veventLines(m: IcsMeeting, uid?: string, extra: string[] = []): string[] {
  const start = phoenixToUtcStamp(m.date, m.from)
  return [
    "BEGIN:VEVENT",
    `UID:${uid ?? `${start}-${m.to.replace(":", "")}`}@platypus-officer-hub`,
    `DTSTAMP:${phoenixToUtcStamp(m.stampDate, "00:00")}`,
    `DTSTART:${start}`,
    `DTEND:${phoenixToUtcStamp(m.date, m.to)}`,
    `SUMMARY:${escapeIcsText(m.title)}`,
    ...(m.details ? [`DESCRIPTION:${escapeIcsText(m.details)}`] : []),
    ...extra,
    "END:VEVENT",
  ]
}

/** Folds each line and joins them with CRLF, as the standard requires. */
export const joinIcs = (lines: string[]) => lines.map(foldIcsLine).join("\r\n") + "\r\n"

/** One VEVENT in a VCALENDAR. */
export function meetingIcs(m: IcsMeeting): string {
  return joinIcs([...ICS_HEADER, ...veventLines(m), "END:VCALENDAR"])
}

/** A data URL the browser can save with an <a download>, so no object URL needs cleaning up. */
export const icsDataUrl = (ics: string) => `data:text/calendar;charset=utf-8,${encodeURIComponent(ics)}`

/** File name for the download, for example "platypus-meeting-2026-10-22-1830.ics". */
export const icsFileName = (date: string, from: string) => `platypus-meeting-${date}-${from.replace(":", "")}.ics`
