let store = null;
/** Plug in the server's store. Called once at start-up by the hosting setup; tests pass a fake. */
export function setMeetingStore(next) { store = next; }
export const meetingStore = () => store;
/** A new secret feed token: 32 random bytes, URL-safe. Shown to the officer once, inside their feed link. */
export function newFeedToken() {
    const bytes = crypto.getRandomValues(new Uint8Array(32));
    return btoa(String.fromCharCode(...bytes)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}
/** How a token is stored and looked up: its SHA-256, hex. */
export async function hashFeedToken(token) {
    const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(token));
    return [...new Uint8Array(digest)].map(b => b.toString(16).padStart(2, "0")).join("");
}
/** A token as newFeedToken() makes it: 43 URL-safe characters. Anything else is refused before any lookup. */
export const isFeedToken = (token) => /^[A-Za-z0-9_-]{43}$/.test(token);
