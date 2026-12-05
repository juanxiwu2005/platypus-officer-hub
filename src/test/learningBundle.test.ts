import { existsSync, readdirSync, readFileSync } from "node:fs"
import { join } from "node:path"
import { describe, expect, it } from "vitest"

/**
 * Rules → Study: only the saved progress (src/data/learning/progress.ts) is in the store's entry chunk. The card content
 * (content.ts) loads with the study page (src/pages/RulesStudy.tsx), which Rules imports lazily. So the store, progress.ts and
 * Rules must not import it. The entry-size budget itself is measured by e2e/bundle-performance.spec.ts.
 */
const src = (file: string) => readFileSync(file, "utf8")
/** Runtime imports only: `import type` is erased from the build. */
const staticImports = (file: string) => [...src(file).matchAll(/^import\s(?!type\s)[^;"]*?from\s+"([^"]+)"|^import\s+"([^"]+)"/gm)].map(m => m[1] ?? m[2])

describe("Learning path in the entry chunk", () => {
  it("progress.ts imports only the reading-list ids (readings.ts), which import nothing at runtime", () => {
    expect(staticImports("src/data/learning/progress.ts")).toEqual(["./readings"])
    expect(staticImports("src/data/learning/readings.ts")).toEqual([])
    for (const file of ["src/data/learning/progress.ts", "src/data/learning/readings.ts"]) expect(src(file)).not.toMatch(/import\([^)]*content/)
  })

  it("the handover-rules chunk is a closed set: the step model imports only progress.ts and readings.ts at runtime", () => {
    // vite.config.ts puts these three files in their own chunk, which the entry imports. Any other runtime import (the store,
    // React, a page) would pull entry code into the chunk or make the chunk and the entry import each other.
    expect(staticImports("src/lib/handoverSteps.ts").sort()).toEqual(["../data/learning/progress", "../data/learning/readings"])
    const chunk = /if \((\/.*\/)\.test\(id\)\) return "handover-rules"/.exec(src("vite.config.ts"))
    expect(chunk).toBeTruthy()
    const re = new RegExp(chunk![1].slice(1, -1).replace(/\\\//g, "/"))
    expect(["/x/src/lib/handoverSteps.ts", "/x/src/data/learning/progress.ts", "/x/src/data/learning/readings.ts"].every(f => re.test(f))).toBe(true)
    expect(["/x/src/data/learning/readingList.ts", "/x/src/data/learning/content.ts", "/x/src/lib/handoverChecklist.ts"].some(f => re.test(f))).toBe(false)
  })

  it("the club's reading list with titles and links (readingList.ts) and its Settings editor stay out of the entry (2026-11-30)", () => {
    // readingList.ts brings the reading titles and the policy catalog; only page chunks import it.
    expect(staticImports("src/data/learning/readingList.ts")).toEqual(expect.arrayContaining(["./content", "../policyCatalog"]))
    for (const file of ["src/data/store.tsx", "src/data/handoff.ts", "src/lib/handoverSteps.ts", "src/data/learning/readings.ts", "src/data/learning/progress.ts", "src/pages/Settings.tsx"]) {
      expect(staticImports(file).filter(i => /readingList|policyCatalog|HandoverReadings/.test(i)), file).toEqual([])
    }
    // New officers (DECISIONS §2d, 2026-12-05): the editor moved from its own tab into People & teams, which loads it lazily.
    expect(staticImports("src/components/settings/PeopleSettings.tsx").filter(i => /readingList|policyCatalog|HandoverReadings|NewOfficers/.test(i))).toEqual([])
    expect(src("src/components/settings/PeopleSettings.tsx")).toMatch(/lazy\(\(\) => import\("\.\/NewOfficers"\)\)/)
    expect(staticImports("src/components/settings/NewOfficers.tsx")).toContain("./HandoverReadings")
  })

  it("the store and the data model load the card content", () => {
    for (const file of ["src/data/store.tsx", "src/data/types.ts", "src/data/learning/progress.ts"]) {
      expect(staticImports(file).filter(i => /learning\/content/.test(i)), file).toEqual([])
    }
    expect(staticImports("src/data/store.tsx")).toContain("./learning/progress")
  })

  it("Rules loads the study page lazily, and only the study page imports the card content", () => {
    const rules = staticImports("src/pages/Rules.tsx")
    expect(rules.filter(i => /learning\/content|RulesStudy|components\/learn/.test(i))).toEqual([])
    expect(src("src/pages/Rules.tsx")).toMatch(/lazy\(\(\) => import\("\.\/RulesStudy"\)\)/)
    expect(staticImports("src/pages/RulesStudy.tsx")).toContain("../data/learning/content")
  })

  it("the handover's learn steps load lazily: nothing imports LearnSteps statically, and it brings the content with it", () => {
    expect(staticImports("src/pages/handover/LearnSteps.tsx")).toContain("../../data/learning/content")
    const files = (dir: string): string[] => readdirSync(dir, { withFileTypes: true }).flatMap(e => e.isDirectory() ? files(join(dir, e.name)) : /\.tsx?$/.test(e.name) ? [join(dir, e.name)] : [])
    const importers = files("src").filter(f => !f.startsWith(join("src", "test")) && !/\.test\.tsx?$/.test(f) && staticImports(f).some(i => /handover\/LearnSteps|\.\/LearnSteps$/.test(i)))
    expect(importers).toEqual([])
    // The role page (W3) renders it through React.lazy.
    if (existsSync("src/pages/handover/RolePage.tsx")) expect(src("src/pages/handover/RolePage.tsx")).toMatch(/import\(\s*"\.\/LearnSteps"\s*\)/)
  })

  it("the home card keeps the entry small: Today loads only the tiny gate, and the gate loads the card and step model lazily", () => {
    const today = staticImports("src/pages/Today.tsx")
    expect(today).toContain("./handover/HandoverHomeEntry")
    expect(today.filter(i => /handoverSteps|learning\/content|LearnSteps|HandoverHomeCard|components\/learn/.test(i))).toEqual([])
    const gate = staticImports("src/pages/handover/HandoverHomeEntry.tsx")
    // Since HP W2 (HANDOFF_PLACEMENT_CONTRACT.md §2, §4) the gate also asks myHandoverActions whether the viewer leads a step. That
    // adds no module to the entry: the step model is in it already, through the store's data model (src/data/handoff.ts).
    // The lead card's on/off switch (homeLeadCard.ts, 2026-12-01) is one constant, so it costs the entry nothing measurable.
    expect(gate.filter(i => !/^react$|data\/store$|lib\/handoverSteps$|^\.\/homeLeadCard$/.test(i))).toEqual([])
    expect(src("src/pages/handover/homeLeadCard.ts").replace(/\/\*[\s\S]*?\*\//g, "").trim()).toBe("export const HOME_LEAD_CARD = false")
    expect(staticImports("src/data/handoff.ts")).toContain("../lib/handoverSteps")
    expect(src("src/pages/handover/HandoverHomeEntry.tsx")).toMatch(/lazy\(\(\) => import\("\.\/HandoverHomeCard"\)\)/)
    expect(staticImports("src/pages/handover/HandoverHomeCard.tsx").filter(i => /learning\/content|LearnSteps|components\/learn/.test(i))).toEqual([])
  })
})
