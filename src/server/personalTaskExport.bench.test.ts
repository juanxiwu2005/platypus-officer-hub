// @vitest-environment node
import { createHash } from "node:crypto"
import { gzipSync } from "node:zlib"
import { expect, it } from "vitest"
import { seedDemo } from "../data/seed"
import { personalize } from "./core"

const compactBytes = (value: unknown) => gzipSync(JSON.stringify(value)).byteLength
const text = (key: string, length: number) => Array.from({ length }, (_, i) => createHash("sha256").update(`${key}:${i}`).digest("hex")).join("")

it("bounds the signed-in snapshot even when the owner's submission history grows tenfold", () => {
  const sizes = [12, 120].map(n => {
    const seed = seedDemo("2026-12-07", "v2"), authorId = seed.viewerId
    const nodes = Array.from({ length: n }, (_, i) => {
      const id = `synthetic-task-${i + 1}`
      const inline = Buffer.from(text(`${id}-file`, 48), "hex")
      const file = { id: "old-file", name: "synthetic.txt", size: inline.byteLength, dataUrl: `data:application/octet-stream;base64,${inline.toString("base64")}` }
      const submissions = Array.from({ length: 8 }, (_, j) => ({
        id: `submission-${j + 1}`, ownerVersion: 0, authorId, details: text(`${id}:${j}`, 20), savedOn: seed.today, attachmentIds: j === 0 ? [file.id] : [],
      }))
      return { ...seed.nodes[0], id, title: `Fictional task ${i + 1}`, taskWork: { version: 1 as const, revision: 8, files: [file], drafts: [], submissions } }
    })
    const state = { ...seed, nodes }
    const full = personalize(state, authorId, authorId)
    // Before compact own evidence, all these authored rows and their files traveled on startup.
    const before = { ...full, nodes: full.nodes.map(node => ({ ...node, priorSubmissionCount: 7 })) }
    const after = personalize(state, authorId, authorId, true)
    expect(after.nodes.every(node => node.taskWork?.submissions.length === 1 && node.priorSubmissionCount === 7)).toBe(true)
    expect(after.nodes.every(node => node.taskWork?.files.length === 0)).toBe(true)
    return { tasks: n, submissions: n * 8, before: compactBytes(before), after: compactBytes(after) }
  })
  for (const { before, after } of sizes) expect(after).toBeLessThan(before * 0.45)
  console.log("Deterministic member snapshot gzip (bytes):", sizes)
})
