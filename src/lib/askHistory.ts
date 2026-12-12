/**
 * Where the Ask chat is kept in this browser (2026-12-12): one conversation, marked with the club and person it belongs
 * to. A chat saved for another club or person, or one saved before this mark existed, is never shown; signing out
 * removes it, so the next person on a shared computer starts with an empty chat.
 */
export const CHAT_KEY = "platypus.v1.chat"
const OWNER = CHAT_KEY + ".owner"

export const chatOwner = (s: { org: { id: string }; viewerId: string }) => s.org.id + "|" + s.viewerId

/** The saved chat, or none when it is not this owner's. */
export function readChat<T>(owner: string): T[] {
  try {
    const v = localStorage[OWNER] === owner && JSON.parse(localStorage[CHAT_KEY])
    return Array.isArray(v) ? v.slice(-60) : []
  } catch { return [] }
}

export function writeChat(owner: string, messages: unknown[], onlyIfMine?: boolean) {
  try { if (!onlyIfMine || localStorage[OWNER] === owner) localStorage[CHAT_KEY] = JSON.stringify(messages.slice(-60)), localStorage[OWNER] = owner } catch { /* storage unavailable */ }
}

export const appendChat = (owner: string, message: unknown) => writeChat(owner, [...readChat(owner), message], true)

export function clearAskHistory() {
  try { localStorage.removeItem(CHAT_KEY); localStorage.removeItem(OWNER) } catch { /* storage unavailable */ }
}
