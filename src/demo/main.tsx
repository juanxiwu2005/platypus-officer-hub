import { installMemoryStorage } from "./memoryStorage"

/**
 * The public demo (/demo/, Juanxi 2026-12-18): anyone can play the president of a fictional club, with every permission, without an
 * account. It is the browser demo in every build: nothing is read from or written to the club database, nothing is kept in the browser,
 * and a reload starts over. Storage is replaced first; the app's modules load only after that, so none of them sees the real storage.
 */
const { visitor } = installMemoryStorage()
void import("./boot").then(({ boot }) => boot(visitor))
