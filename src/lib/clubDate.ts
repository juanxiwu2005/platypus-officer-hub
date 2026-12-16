/** Arizona keeps no daylight saving time and remains the default club time zone. */
export const DEFAULT_TIME_ZONE = "America/Phoenix"

/** The local calendar day in an IANA time zone, falling back to Arizona if the zone is unknown. */
export function dateIn(timeZone: string, now: number): string {
  const format = (zone: string) => new Intl.DateTimeFormat("en-CA", { timeZone: zone, year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date(now))
  try { return format(timeZone) } catch { return format(DEFAULT_TIME_ZONE) }
}

export const arizonaToday = (now: number): string => dateIn(DEFAULT_TIME_ZONE, now)
