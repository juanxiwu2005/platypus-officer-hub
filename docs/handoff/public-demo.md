# Public demo (`/demo/`)

Asked by Juanxi on December 18, 2026: a public page, linked from sign-in and sign-up, where anyone can play the president of a fictional club with every feature open. Nothing is saved; a reload starts over. AI works with per-visitor limits.

## How it is built

- **Page.** `demo/index.html` is a second Vite entry (`vite.config.ts` → `rollupOptions.input`). It loads `src/demo/main.tsx`, which first swaps `window.localStorage` and `window.sessionStorage` for in-memory copies (`src/demo/memoryStorage.ts`), then boots the normal browser demo app (`src/demo/boot.tsx`). The browser demo never talks to Supabase, so the shared production database is never read or written. The real `localStorage` keeps one value: a random visitor id (`platypus.demo.visitor`) for the AI limits.
- **Server builds.** `markPublicDemo()` (`src/server/session.ts`) makes `serverBuild()` false on this page, so it runs the browser demo even where `VITE_PLATYPUS_SERVER=on`.
- **Club.** `src/demo/publicSeed.ts` builds on the existing fictional Desert Founders Society seed. `setDemoSeed` (`src/data/store.tsx`) makes it the club that Reset and a reload return to. Contents: 5 officers plus Leo Martinez (incoming Treasurer), each with their own free times and busy weeks; 4 events on the General event template (Networking Night, Spring Speaker Night, Founder Dinner, Startup Pitch Workshop); 10 reminder-board items; 7 cheers; extra Club tips; 2 handovers (Treasurer to Leo under way, Secretary notes written).
- **All permissions.** The existing Test pill (browser demo only) gives View as for every seat, Reset demo data, Start fresh club, Move clock, AI on or off and the onboarding links (flip cards included).
- **Entry.** `src/server/client/AccountScreens.tsx` shows a large "Try the demo club" card with an Open demo button on Sign in, Create account and Get started (Juanxi asked for a prominent button); it opens `/demo/` in a new tab.

## AI limits

The demo sends `x-platypus-demo: <visitor id>` instead of a sign-in. `netlify/lib/aiAccess.mts` sees it and calls `demoLimit` (`netlify/lib/demoAccess.mts`), then answers in demo mode (club data comes from the page, which is fictional). Limits per visitor: 10 per 10 minutes, 30 per hour, 100 in total. Backstops chosen by Claude (tell Juanxi): 150 a day per network address and 1,000 a day for the whole demo. Counts live in Netlify Blobs store `demo-ai-limits` (new dependency `@netlify/blobs`); a burst can go one or two over because Blobs has no atomic increment. A counter read or write that takes over 1.5 s uses the function's memory instead.

The demo club is large (163 tasks), so `/api/chat` trims a demo request's tasks with `demoSnapshot` (`src/lib/aiContext.ts`): open and overdue tasks, accepted tasks starting within 21 days, and tasks done in the last 30 days. Untrimmed, every question ran out of time on production on December 18, 2026.

Netlify settings (none set yet, defaults apply): `PLATYPUS_PUBLIC_DEMO=off` turns the demo's AI off; `PLATYPUS_DEMO_AI_DAILY_CAP=<n>` changes the site-wide daily cap.

## Not done

- No database migration and no Netlify setting change.
- Restaurant data and ASU rules are the same server-side sources Ask already uses (`netlify/lib/catering-data.mts`, the policy archive); nothing new was imported.
- Playwright could not run in the cloud workspace; checked on the deploy preview instead.
