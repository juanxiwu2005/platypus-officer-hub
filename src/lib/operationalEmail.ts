const ADDRESS = /^[^@\s\p{Cc}]+@[a-z0-9-]+(?:\.[a-z0-9-]+)+$/u
const RESERVED_DOMAIN = /(?:^|\.)(?:example\.(?:com|edu|net|org)|example|test|invalid|localhost)$/

/** Normalize an address for operational mail. The sender must still verify the account or invitation. */
export function operationalEmail(value: unknown): string | null {
  if (typeof value !== "string") return null
  const address = value.trim().toLowerCase()
  if (address.length > 254 || !ADDRESS.test(address)) return null
  return RESERVED_DOMAIN.test(address.split("@")[1]) ? null : address
}
