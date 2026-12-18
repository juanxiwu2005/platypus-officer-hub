// Keep build configuration notes in English; provider settings are documented in docs/AI_SETUP.md.
import { defineConfig } from "vitest/config"
import react from "@vitejs/plugin-react"
import { readFileSync } from "node:fs"
import { loadEnv } from "vite"

// Which build a participant's exported file came from (src/lib/buildInfo.ts). Netlify sets these while building;
// a local build says "unknown". Only short, non-secret identifiers.
const env = (name: string) => (process.env[name] || "").replace(/[^\w./-]/g, "").slice(0, 60) || "unknown"
const BUILD_INFO = {
  version: (JSON.parse(readFileSync(new URL("./package.json", import.meta.url), "utf8")) as { version?: string }).version ?? "unknown",
  commit: process.env.VITE_COMMIT_REF ? env("VITE_COMMIT_REF") : env("COMMIT_REF"),
  branch: env("BRANCH"),
  context: env("CONTEXT"),
}

// The app is a static site; Netlify serves dist/ and runs netlify/functions at /api/*.
export default defineConfig(({ mode }) => ({
  plugins: [
    react(),
    {
      name: "signed-in-entry",
      transformIndexHtml: {
        order: "pre",
        handler(html) {
          const flag = process.env.VITE_PLATYPUS_SERVER ?? loadEnv(mode, process.cwd(), "VITE_").VITE_PLATYPUS_SERVER
          return flag === "on" ? html.replace('/src/main.tsx', '/src/serverMain.tsx') : html
        },
      },
    },
  ],
  define: { __BUILD_INFO__: JSON.stringify(BUILD_INFO) },
  build: {
    outDir: "dist",
    sourcemap: false,
    rollupOptions: {
      // The app (index.html) and the public demo (demo/index.html, served at /demo/). The demo is always the browser demo, so the
      // signed-in entry swap above never touches it.
      input: { main: "index.html", demo: "demo/index.html" },
      output: {
        // These foundational packages only depend on each other, never on app modules.
        // Keep the shared React runtime cacheable across independently loaded screens.
        manualChunks(id) {
          if (/\/node_modules\/(react|react-dom|scheduler)\//.test(id)) return "react-runtime"
          // The shared deterministic reminders have no store or UI dependency.
          if (/\/src\/reminders\/(engine|runtime)\.ts$/.test(id)) return "reminder-rules"
          // Keep shared workflow rules and activity history cacheable across screens.
          // This pure dependency closure has no store or React imports, so its initializers cannot
          // depend on the entry module. It remains an eager shared download: splitting improves cache
          // boundaries and entry artifact size, not the total JavaScript needed or parsed by Today.
          if (/\/src\/(?:data\/(?:activity|activityBackfill|capabilities|presidentHandoff|seats|teamLeads|teamTaskOwner|workflowTemplates|workflowTeamDefaults|workflowTeamSettings)|engine\/(?:playbooks|schedule|calendar|workflow(?:Branches|Policy)?)|lib\/(?:flowEdit|flowOrder|stepOrder|workflowEffort)|components\/flow\/metro)\.ts$/.test(id)) return "workflow-rules"
          // The five-step handover's rules and the saved learning progress they count (ids only, no card content). Same reasoning:
          // a closed set of pure modules that import only each other at runtime (types are erased), with no store or React import,
          // so the entry imports the chunk and the chunk never imports the entry. Also an eager shared download, for cache
          // boundaries and entry size, not less JavaScript on Today. src/test/learningBundle.test.ts guards the closure.
          if (/\/src\/(?:lib\/handoverSteps|data\/learning\/(?:progress|readings))\.ts$/.test(id)) return "handover-rules"
        },
      },
    },
  },
  test: {
    // Limit CPU contention on shared CI runners without changing test coverage or timeouts.
    maxWorkers: process.env.CI ? 2 : undefined,
    environment: "jsdom",
    include: ["src/**/*.test.ts", "src/**/*.test.tsx"],
  },
}))
