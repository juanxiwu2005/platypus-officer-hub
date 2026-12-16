const URL_WORDS = /\bhttps?:\/\/[^\s<>"'`]+/gi
const SOURCE_LINK_LIMIT = 3

/** Links point to source material within the club. Signed URLs and embedded credentials are never published. */
export function handoffSourceLinks(values: unknown): string[] {
  if (!Array.isArray(values)) return []
  const links = new Set<string>()
  for (const value of values) {
    if (typeof value !== "string" || value.length > 500 || /[\s\\?#]/.test(value)) continue
    try {
      const url = new URL(value)
      if (!["https:", "http:"].includes(url.protocol) || url.username || url.password) continue
      links.add(url.href)
      if (links.size === SOURCE_LINK_LIMIT) break
    } catch { /* Plain text or a malformed URL is not a source link. */ }
  }
  return [...links]
}

export function extractHandoffSourceLinks(text: string): string[] {
  return handoffSourceLinks(text.match(URL_WORDS)?.map(value => value.replace(/[.,);\]}]+$/, "")))
}

export const hideHandoffUrls = (text: string) => text.replace(URL_WORDS, "[link omitted]")
