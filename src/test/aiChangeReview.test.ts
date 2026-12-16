import { describe, expect, it } from "vitest"
import { seedDemo } from "../data/seed"
import { reducer } from "../data/store"
import { canApplyOp, validateReview } from "../data/changeReview"
import { checkedReply } from "../lib/assistantWire"
import { respond } from "../lib/assistant"
import { can } from "../data/capabilities"
import type { ChangeSet, DemoState } from "../data/types"

// Owner decision O-5 (audit H-04): changes the AI proposes in an Ask reply never apply on their own. They wait in one review card
// and apply only when the person presses Apply, with the person's own rights. A command the person typed (no model) still applies.

const set = (ops: unknown[], id: string): ChangeSet => ({ id, sentence: "Fictional request", ops: ops as ChangeSet["ops"], status: "pending", source: "AI draft" })
const withTags = (s: DemoState): DemoState => ({ ...s, org: { ...s.org, board: { ...s.org.board, tags: [{ id: "tag-urgent", label: "Urgent", color: "red" }, { id: "tag-print", label: "Print", color: "blue" }] } as DemoState["org"]["board"] } })
const asOfficer = (s: DemoState): DemoState => {
  const role = s.roles.find(r => r.fn !== "president" && r.fn !== "vice_president" && r.holderId && s.nodes.some(n => n.ownerId === r.holderId && n.status === "accepted"))!
  return { ...s, viewerId: role.holderId! }
}
const review = (s: DemoState, id: string, index = 0) => reducer(s, { type: "reviewChange", id, index, decision: "applied" })

describe("AI changes wait for Apply (O-5)", () => {
  it("a set_status op in an AI reply is reviewed, not auto-applied", () => {
    const s = seedDemo()
    const node = s.nodes.find(n => n.status !== "done" && n.ownerId)!
    const reply = checkedReply({ source: "ai", cards: [{ kind: "changes", ops: [{ op: "set_status", nodeId: node.id, status: "done" }, { op: "rename_task", nodeId: node.id, title: "Fictional new title" }] }] }, "What is left for Networking Night?", s, s.viewerId, null, new Set())!
    expect(reply.autoSet).toBeUndefined()
    expect(reply.cards.map(c => c.kind)).toEqual(["changes"])
    expect(reply.changeSet!.ops.map(o => o.op)).toEqual(["set_status", "rename_task"])
    const drafted = reducer(s, { type: "draftChanges", changeSet: reply.changeSet! })
    expect(drafted.nodes.find(n => n.id === node.id)).toEqual(node)
    expect(drafted.changeSets.at(-1)).toMatchObject({ status: "pending", reviews: ["pending", "pending"] })
    expect(drafted.changeSets.at(-1)!.ops.map(o => o.op)).toEqual(["set_status", "rename_task"])
  })

  it("applying a reviewed small op has the same effect as the old auto-apply", () => {
    const s = withTags(seedDemo())
    const node = s.nodes.find(n => n.status === "accepted" && n.ownerId && n.ownerId !== s.viewerId)!
    const contact = s.contacts.find(c => c.lastContact !== s.today)!
    const ops = [
      { op: "set_status", nodeId: node.id, status: "in_progress" },
      { op: "rename_task", nodeId: node.id, title: "Fictional renamed task" },
      { op: "set_tags", nodeId: node.id, tags: ["tag-print"] },
      { op: "set_tier", nodeId: node.id, tier: node.tier === "heavy" ? "light" : "heavy" },
      { op: "mark_contacted", contactId: contact.id },
    ]
    for (const op of ops) {
      const auto = reducer(s, { type: "aiAutoApply", changeSet: set([op], "auto") })
      expect(auto.changeSets.at(-1)!.reviews, op.op).toEqual(["applied"])
      const drafted = reducer(s, { type: "draftChanges", changeSet: set([op], "reviewed") })
      const applied = review(drafted, "reviewed")
      expect(applied.changeSets.at(-1), op.op).toMatchObject({ status: "applied", reviews: ["applied"] })
      expect(applied.nodes, op.op).toEqual(auto.nodes)
      expect(applied.contacts, op.op).toEqual(auto.contacts)
      expect(applied.notifications, op.op).toEqual(auto.notifications)
    }
  })

  it("an officer can apply a status change to their own task; a change to another's task they cannot move is refused", () => {
    const s = asOfficer(seedDemo())
    expect(can(s, "changes.approve")).toBe(false)
    const own = s.nodes.find(n => n.ownerId === s.viewerId && n.status === "accepted")!
    const other = s.nodes.find(n => n.ownerId && n.ownerId !== s.viewerId && n.status !== "done")!
    const mine = { op: "set_status", nodeId: own.id, status: "in_progress" }, theirs = { op: "set_status", nodeId: other.id, status: "done" }
    const drafted = reducer(s, { type: "draftChanges", changeSet: set([mine, theirs], "officer") })
    expect(canApplyOp(drafted, mine)).toBe(true)
    expect(canApplyOp(drafted, theirs)).toBe(false)
    expect(validateReview(drafted, theirs)).toMatch(/You can move your own tasks/)
    const applied = review(drafted, "officer", 0)
    expect(applied.nodes.find(n => n.id === own.id)!.status).toBe("in_progress")
    expect(review(applied, "officer", 1)).toBe(applied)
    expect(applied.nodes.find(n => n.id === other.id)!.status).toBe(other.status)
    // Task details stay with the president or VP, as with the older auto-apply.
    const rename = { op: "rename_task", nodeId: own.id, title: "Fictional" }
    expect(canApplyOp(drafted, rename)).toBe(false)
  })

  it("a typed local command still applies directly", async () => {
    const s = { ...seedDemo(), aiEnabled: false }
    const node = s.nodes.find(n => n.id === "t-news")!
    const reply = await respond("Set Send the October newsletter to heavy", s, s.viewerId, null, "/", [])
    expect(reply.changeSet).toBeUndefined()
    expect(reply.autoSet!.ops).toEqual([{ op: "set_tier", nodeId: node.id, tier: "heavy" }])
    expect(reply.cards.map(c => c.kind)).toEqual(["applied"])
    const applied = reducer(s, { type: "aiAutoApply", changeSet: reply.autoSet! })
    expect(applied.nodes.find(n => n.id === node.id)!.tier).toBe("heavy")
  })
})
