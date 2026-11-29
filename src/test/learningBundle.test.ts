import { readFileSync } from "node:fs"
import { describe, expect, it } from "vitest"

/**
 * Rules → Study: only the saved progress (src/data/learning/progress.ts) is in the store's entry chunk. The card content
 * (content.ts) loads with the study page (src/pages/RulesStudy.tsx), which Rules imports lazily; the station logic
 * (src/lib/learningPath.ts) stays out too. So the store, progress.ts and Rules must not import them. The entry-size budget itself is measured by e2e/bundle-performance.spec.ts.
 */
const src = (file: string) => readFileSync(file, "utf8")
/** Runtime imports only: `import type` is erased from the build. */
const staticImports = (file: string) => [...src(file).matchAll(/^import\s(?!type\s)[^;"]*?from\s+"([^"]+)"|^import\s+"([^"]+)"/gm)].map(m => m[1] ?? m[2])

describe("Learning path in the entry chunk", () => {
  it("progress.ts imports nothing at runtime (types only)", () => {
    expect(staticImports("src/data/learning/progress.ts")).toEqual([])
    expect(src("src/data/learning/progress.ts")).not.toMatch(/import\([^)]*(content|learningPath)/)
  })

  it("the store and the data model load neither the card content nor the station logic", () => {
    for (const file of ["src/data/store.tsx", "src/data/types.ts", "src/data/learning/progress.ts"]) {
      expect(staticImports(file).filter(i => /learning\/content|learningPath/.test(i)), file).toEqual([])
    }
    expect(staticImports("src/data/store.tsx")).toContain("./learning/progress")
  })

  it("Rules loads the study page lazily, and only the study page imports the card content", () => {
    const rules = staticImports("src/pages/Rules.tsx")
    expect(rules.filter(i => /learning\/content|learningPath|RulesStudy|components\/learn/.test(i))).toEqual([])
    expect(src("src/pages/Rules.tsx")).toMatch(/lazy\(\(\) => import\("\.\/RulesStudy"\)\)/)
    expect(staticImports("src/pages/RulesStudy.tsx")).toContain("../data/learning/content")
  })

  it("the station logic takes chapters as a parameter and never imports the content", () => {
    expect(staticImports("src/lib/learningPath.ts").filter(i => /content/.test(i))).toEqual([])
    expect(src("src/lib/learningPath.ts")).not.toMatch(/import\([^)]*content/)
  })
})
