/**
 * A link that opens Gmail's compose window with the reminder already filled in (owner decision, 2026-12-12: "Open email
 * draft" opened the device's default mail app, such as Apple Mail, and officers use Gmail). The person signed in to Gmail in
 * that browser sends it; Platypus records nothing until they choose Mark as sent.
 */
export function gmailComposeUrl(to: string, subject: string, body: string): string {
  const query = new URLSearchParams({ view: "cm", fs: "1", to, su: subject, body })
  return `https://mail.google.com/mail/?${query.toString()}`
}
