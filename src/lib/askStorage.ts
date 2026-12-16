/**
 * Where the Ask chat is saved in this browser: `platypus.v1.chat` in the demo, and `platypus.v1.chat.[account,club,person]` in
 * server mode (AskPanel keys it by `session.chatScope()`).
 */
export const CHAT_KEY = "platypus.v1.chat"

/** Removes every saved Ask chat in this browser, so a sign-out leaves no conversation behind (Juanxi 2026-12-12). */
export function clearAskChats(): void {
  try {
    const keys = Array.from({ length: localStorage.length }, (_, i) => localStorage.key(i) ?? "")
    for (const key of keys) if (key === CHAT_KEY || key.startsWith(`${CHAT_KEY}.`)) localStorage.removeItem(key)
  } catch { /* storage unavailable */ }
}
