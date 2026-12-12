/** Small date helpers. All dates are local calendar days stored as "YYYY-MM-DD". */
export const toISO = (d: Date): string =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`

export const fromISO = (s: string): Date => {
  const [y, m, d] = s.split("-").map(Number)
  return new Date(y, m - 1, d)
}

export const addDays = (s: string, n: number): string => {
  const d = fromISO(s)
  d.setDate(d.getDate() + n)
  return toISO(d)
}

export const daysBetween = (from: string, to: string): number =>
  Math.round((fromISO(to).getTime() - fromISO(from).getTime()) / 86_400_000)

/** Next date on or after `s` that falls on weekday `wd` (0 = Sunday). */
export const onOrAfterWeekday = (s: string, wd: number): string => {
  let x = s
  while (fromISO(x).getDay() !== wd) x = addDays(x, 1)
  return x
}

// Scheduling explanations may format the same date pattern thousands of times on a rollover.
const shortDate = new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric" })
const longDate = new Intl.DateTimeFormat("en-US", { weekday: "short", month: "short", day: "numeric" })
const numericMonthDay = new Intl.DateTimeFormat("en-US", { month: "numeric", day: "numeric" })

function formatDate(s: string, formatter: Intl.DateTimeFormat): string {
  const date = fromISO(s)
  return Number.isNaN(date.getTime()) ? "Invalid Date" : formatter.format(date)
}

export const fmtShort = (s: string): string => formatDate(s, shortDate)
export const fmtLong = (s: string): string => formatDate(s, longDate)
export const fmtMonthDay = (s: string): string => formatDate(s, numericMonthDay)
