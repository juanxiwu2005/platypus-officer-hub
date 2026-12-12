import type { DemoState, Person, Playbook, PlaybookAnswer, PlaybookAsked, PlaybookCategory, PlaybookQuestion, PlaybookReport, PlaybookReportReason, PlaybookSettings } from "./types"
import { canLead, isOfficer } from "./permissions"
import { can } from "./capabilities"
import { handoffSourceLinks } from "../lib/playbookSourceLinks"

/**
 * Playbook (phase 1; docs/feedback-fix/PLAYBOOK_P1_CONTRACT.md). Pure model: sanitized reading, permissions, ranking and the reducer.
 * The exported names of Stage A are frozen; later exports and action members were added by the model agent (P1-M).
 * No AI and no computed dates: every date written here is a copy of `s.today`.
 */

export const PLAYBOOK_CATEGORIES: readonly { id: PlaybookCategory; label: string }[] = [
  { id: "funding", label: "Funding" },
  { id: "venues", label: "Venues & registration" },
  { id: "food", label: "Food" },
  { id: "promotion", label: "Promotion" },
  { id: "people", label: "People & contacts" },
  { id: "timeline", label: "Timeline" },
  { id: "tools", label: "Tools & accounts" },
]
/** Lowered from 140 to 100 on 2026-11-25 so a full page of rows stays within its word budget; longer stored questions are cut when read. */
export const MAX_QUESTION_TEXT = 100
export const MAX_ANSWER_TEXT = 400
/** At most this many questions show per category (or under All) before "Show N more". */
export const QUESTIONS_PER_VIEW = 8
/** Size limits: actions that would go beyond them are refused, and damaged saves are cut to them when read. */
export const MAX_QUESTIONS = 500
export const MAX_ANSWERS = 2000
/** "This is wrong": the optional note is at most this long, and the Playbook keeps at most MAX_REPORTS reports. */
export const MAX_REPORT_NOTE = 400
export const MAX_REPORTS = 2000
export const REPORT_REASONS: readonly PlaybookReportReason[] = ["outdated", "untrue", "missing", "other"]
/** Settings › Playbook when the club has not changed it: the president and VP manage, and authors edit their own tips (the rules before 2026-12-02). */
export const DEFAULT_PLAYBOOK_SETTINGS: PlaybookSettings = { managers: "lead", ownTips: true }

export type PlaybookAction =
  /** communityId: the community question the writer picked as the same one (src/data/community.ts). */
  | { kind: "addQuestion"; id: string; text: string; category: string; roleIds: string[] | "all"; policyIds?: string[]; communityId?: string }
  /** submit (the President only): send it to the community library for an admin's review; it is kept as `share: "pending"`. */
  | { kind: "addAnswer"; id: string; questionId: string; answerKind: "club" | "experience"; text: string; submit?: boolean }
  /** answerKind (the managers only) turns a tip into a club rule or back; a school rule never changes type. */
  | { kind: "editAnswer"; answerId: string; text: string; answerKind?: "club" | "experience" }
  /** President or VP. Rule answers cannot be deleted. Replaced hiding on 2026-11-26. */
  | { kind: "deleteAnswer"; answerId: string }
  | { kind: "vote"; answerId: string; vote: 1 | -1 | 0 }
  | { kind: "markRead"; questionId: string }
  | { kind: "mergeQuestion"; fromId: string; intoId: string }
  /** Fields left out keep their current values. */
  | { kind: "editQuestion"; questionId: string; text?: string; category?: string; roleIds?: string[] | "all" }
  /** President or VP. Deletes the question, every answer it has (its school rule answers included) and the questions merged into it. */
  | { kind: "deleteQuestion"; questionId: string }
  /**
   * Starter questions from the handoff notes (president or VP). The lazily loaded page computes them with `starterPlaybook`
   * (src/data/playbookStarter.ts, kept out of the startup bundle); the reducer still checks them (see `checkedStarter`).
   */
  | { kind: "importStarter"; questions: PlaybookQuestion[]; answers: PlaybookAnswer[] }
  /**
   * Settings › Playbook (president only). Fields left out keep their current values. Who manages club rules moved to Settings ›
   * Permissions (`playbook.manage` in the permissions map, DECISIONS §5): `managers` is no longer changed here and is kept only so an
   * older caller's action still reads.
   */
  | { kind: "setSettings"; managers?: PlaybookSettings["managers"]; ownTips?: boolean }
  /** "This is wrong" on an answer: any current officer, once per answer. */
  | { kind: "report"; id: string; answerId: string; reason: PlaybookReportReason; note?: string }
  | { kind: "reviewReport"; reportId: string }
  /** Undo right after a delete: puts the deleted answer back (whoever may delete it). Its reports keep their existing review state. */
  | { kind: "restoreAnswer"; answer: PlaybookAnswer }

/** The stable id of a role's starter question. */
export const starterQuestionId = (roleId: string) => `pq-start-${roleId}`
/**
 * The stable id of one starter answer: the role, the handoff round it came from and the line's place in that round's interview.
 * Re-importing compares these ids, never the text, so a line that was edited does not come back. A deleted line is gone from
 * the Playbook, so an explicit later import may add it again (the import is offered only while the Playbook is empty).
 */
export const starterAnswerId = (roleId: string, round: string, line: number) => `pa-start-${roleId}-${round}-${line}`

type StoredQuestion = PlaybookQuestion

const UNIVERSAL = new Set<string>(PLAYBOOK_CATEGORIES.map(c => c.id))
const FALLBACK_CATEGORY: PlaybookCategory = "timeline"
const ORIGINS = new Set<string>(["seed", "handoff", "club", "asked", "records", "community"])
const ANSWER_KINDS = new Set<string>(["rule", "club", "experience"])
const STATUSES = new Set<string>(["active", "stale"])
const SHARES = new Set<string>(["none", "pending", "shared"])
/** A community question id (src/data/community.ts); kept loose so later server ids read too. */
const COMMUNITY_ID = /^[a-z0-9][a-z0-9-]{0,63}$/
const MANAGERS = new Set<string>(["president", "lead", "officers"])
const REASONS = new Set<string>(REPORT_REASONS)
const DATE = /^\d{4}-\d{2}-\d{2}$/
const ID = /^[A-Za-z0-9:_.-]{1,120}$/
/** A reference to a role, policy, checklist item or person: any short single-line string. */
const REF = /^\S{1,120}$/
const MAX_REFS = 20

export const emptyPlaybook = (): Playbook => ({ questions: [], answers: [] })
const EMPTY: Playbook = emptyPlaybook()

const str = (v: unknown, max: number) => typeof v === "string" ? v.trim().slice(0, max) : ""
const oneLine = (v: unknown, max: number) => typeof v === "string" ? v.replace(/\s+/g, " ").trim().slice(0, max) : ""
const date = (v: unknown) => typeof v === "string" && DATE.test(v) ? v : ""
const idList = (v: unknown, keep: (id: string) => boolean = () => true, max = MAX_REFS): string[] => {
  const out: string[] = []
  if (Array.isArray(v)) for (const x of v) if (out.length < max && typeof x === "string" && REF.test(x) && keep(x) && !out.includes(x)) out.push(x)
  return out
}
const sameList = (a: unknown, b: string[]) => Array.isArray(a) && a.length === b.length && a.every((x, i) => x === b[i])
/** Returns `orig` itself when `next` has the same top-level values, so clean data keeps its references. */
function keepIfSame<T extends object>(orig: unknown, next: T): T {
  if (!orig || typeof orig !== "object") return next
  const o = orig as Record<string, unknown>, n = next as Record<string, unknown>
  const keys = Object.keys(n)
  if (keys.length !== Object.keys(o).length) return next
  for (const k of keys) {
    const a = o[k], b = n[k]
    if (a === b) continue
    if (Array.isArray(b) && sameList(a, b as string[])) continue
    if (k === "votes" && a && typeof a === "object" && sameList((a as PlaybookAnswer["votes"]).up, (b as PlaybookAnswer["votes"]).up) && sameList((a as PlaybookAnswer["votes"]).down, (b as PlaybookAnswer["votes"]).down)) continue
    return next
  }
  return orig as T
}

/** Breaks `mergedInto` loops: in each loop the question that comes first in the list stops pointing anywhere. */
function breakMergeCycles(questions: StoredQuestion[]): StoredQuestion[] {
  const index = new Map(questions.map((q, i) => [q.id, i]))
  const clear = new Set<number>()
  const state = new Array<0 | 1 | 2>(questions.length).fill(0)
  for (let start = 0; start < questions.length; start++) {
    const path: number[] = []
    let i: number | undefined = start
    while (i !== undefined && state[i] === 0) { state[i] = 1; path.push(i); const to: string | undefined = questions[i].mergedInto; i = to ? index.get(to) : undefined }
    if (i !== undefined && state[i] === 1) clear.add(Math.min(...path.slice(path.indexOf(i))))
    for (const j of path) state[j] = 2
  }
  if (!clear.size) return questions
  return questions.map((q, i) => { if (!clear.has(i)) return q; const { mergedInto: _drop, ...rest } = q; return rest })
}

/**
 * The sanitized Playbook (contract item 1). Never throws; keeps the original objects where nothing needed fixing.
 *
 * Hiding was removed on 2026-11-26 (Juanxi: delete instead of hide). An old save may still hold questions with `hidden: true` and
 * answers with `status: "hidden"`: they are dropped here, as if the president or VP had deleted them, together with the answers
 * of a dropped question and the questions merged into one. Nothing else in the app reads them.
 */
function sanitize(raw: Playbook, people: Person[]): Playbook {
  const known = new Set(people.map(p => p?.id))
  const r = raw as Partial<Record<keyof Playbook, unknown>>

  const categories: { id: string; label: string }[] = []
  if (Array.isArray(r.categories)) for (const c of r.categories as unknown[]) {
    const x = c as { id?: unknown; label?: unknown } | null
    const id = typeof x?.id === "string" && ID.test(x.id) ? x.id : "", label = oneLine(x?.label, 40)
    if (id && label && !UNIVERSAL.has(id) && !categories.some(y => y.id === id) && categories.length < MAX_REFS) categories.push(keepIfSame(c, { id, label }))
  }
  const categoryOk = (id: string) => UNIVERSAL.has(id) || categories.some(c => c.id === id)

  let questions: StoredQuestion[] = []
  const seenQ = new Set<string>(), seenA = new Set<string>()
  /** Old saves: questions hidden before hiding was removed (dropped below, after merge links are resolved). */
  const wasHidden = new Set<string>()
  const rawQuestions = Array.isArray(r.questions) ? r.questions as unknown[] : []
  for (const v of rawQuestions) {
    const q = v as Partial<Record<keyof StoredQuestion, unknown>> | null
    if (!q || typeof q !== "object" || typeof q.id !== "string" || !ID.test(q.id) || seenQ.has(q.id)) continue
    const text = oneLine(q.text, MAX_QUESTION_TEXT)
    if (!text) continue
    const category = typeof q.category === "string" && categoryOk(q.category) ? q.category : FALLBACK_CATEGORY
    const next: StoredQuestion = {
      id: q.id, text, category, roleIds: q.roleIds === "all" ? "all" : idList(q.roleIds), policyIds: idList(q.policyIds), checklistItemIds: idList(q.checklistItemIds),
      origin: typeof q.origin === "string" && ORIGINS.has(q.origin) ? q.origin as PlaybookQuestion["origin"] : "club",
      ...(typeof q.mergedInto === "string" && q.mergedInto !== q.id ? { mergedInto: q.mergedInto } : {}),
      ...(typeof q.communityId === "string" && COMMUNITY_ID.test(q.communityId) ? { communityId: q.communityId } : {}),
      createdOn: date(q.createdOn), createdBy: typeof q.createdBy === "string" ? q.createdBy : null,
    }
    if ((v as { hidden?: unknown }).hidden === true) wasHidden.add(q.id)
    questions.push(keepIfSame(v, next))
    seenQ.add(q.id)
    if (questions.length >= MAX_QUESTIONS) break
  }
  const qids = new Set(questions.map(q => q.id))
  questions = breakMergeCycles(questions.map(q => q.mergedInto && !qids.has(q.mergedInto) ? (({ mergedInto: _drop, ...rest }) => rest)(q) : q))
  const liveIn = (map: Map<string, StoredQuestion>, id: string) => { let q = map.get(id); for (let hops = 0; q?.mergedInto && hops <= questions.length; hops++) q = map.get(q.mergedInto); return q }
  if (wasHidden.size) {
    // A question goes when it, or any question on its merge chain, was hidden (cycles are already broken, so the walk ends).
    const allById = new Map(questions.map(q => [q.id, q]))
    const touchesHidden = (id: string) => { for (let q = allById.get(id), hops = 0; q && hops <= questions.length; q = q.mergedInto ? allById.get(q.mergedInto) : undefined, hops++) if (wasHidden.has(q.id)) return true; return false }
    questions = questions.filter(q => !touchesHidden(q.id))
    qids.clear(); for (const q of questions) qids.add(q.id)
  }
  const byId = new Map(questions.map(q => [q.id, q]))
  const live = (id: string) => liveIn(byId, id)

  const answers: PlaybookAnswer[] = []
  const rawAnswers = Array.isArray(r.answers) ? r.answers as unknown[] : []
  for (const v of rawAnswers) {
    const a = v as Partial<Record<keyof PlaybookAnswer, unknown>> | null
    if (!a || typeof a !== "object" || typeof a.id !== "string" || !ID.test(a.id) || seenA.has(a.id)) continue
    const text = str(a.text, MAX_ANSWER_TEXT), target = typeof a.questionId === "string" ? live(a.questionId) : undefined
    // An answer hidden in an old save is dropped (see above).
    if (!text || !target || typeof a.kind !== "string" || !ANSWER_KINDS.has(a.kind) || a.status === "hidden") continue
    const votes = (a.votes && typeof a.votes === "object" ? a.votes : {}) as { up?: unknown; down?: unknown }
    const up0 = idList(votes.up, id => known.has(id), known.size), down0 = idList(votes.down, id => known.has(id), known.size)
    // Someone listed as both liking and disliking: the vote is unclear, so neither counts.
    const up = up0.filter(id => !down0.includes(id)), down = down0.filter(id => !up0.includes(id))
    const sourceLinks = a.kind !== "rule" ? handoffSourceLinks(a.sourceLinks) : []
    const next: PlaybookAnswer = {
      id: a.id, questionId: target.id, kind: a.kind as PlaybookAnswer["kind"], text, authorId: typeof a.authorId === "string" ? a.authorId : null,
      ...(typeof a.policyId === "string" && ID.test(a.policyId) ? { policyId: a.policyId } : {}),
      ...(sourceLinks.length ? { sourceLinks } : {}),
      on: date(a.on), ...(date(a.verifiedOn) ? { verifiedOn: a.verifiedOn as string } : {}),
      status: typeof a.status === "string" && STATUSES.has(a.status) ? a.status as PlaybookAnswer["status"] : "active",
      votes: { up, down }, ...(typeof a.share === "string" && SHARES.has(a.share) ? { share: a.share as PlaybookAnswer["share"] } : {}),
    }
    answers.push(keepIfSame(v, next))
    seenA.add(a.id)
    if (answers.length >= MAX_ANSWERS) break
  }

  let reads: Record<string, string[]> | undefined
  if (r.reads && typeof r.reads === "object" && !Array.isArray(r.reads)) {
    reads = {}
    for (const [who, ids] of Object.entries(r.reads as Record<string, unknown>)) if (known.has(who)) { const list = Array.isArray(ids) ? ids.filter((x, i, all): x is string => typeof x === "string" && qids.has(x) && all.indexOf(x) === i) : []; if (list.length) reads[who] = sameList(ids, list) ? ids as string[] : list }
  }
  let asked: PlaybookAsked[] | undefined
  if (Array.isArray(r.asked)) {
    asked = []
    for (const v of r.asked as unknown[]) {
      const x = v as Partial<Record<keyof PlaybookAsked, unknown>> | null
      const questionText = oneLine(x?.questionText, MAX_QUESTION_TEXT)
      if (!x || typeof x.id !== "string" || !ID.test(x.id) || !questionText || typeof x.askedBy !== "string" || !known.has(x.askedBy) || asked.some(y => y.id === x.id)) continue
      asked.push(keepIfSame<PlaybookAsked>(v, { id: x.id, questionText, askedBy: x.askedBy, askedOn: date(x.askedOn), status: x.status === "answered" ? "answered" : "open", ...(typeof x.questionId === "string" && qids.has(x.questionId) ? { questionId: x.questionId } : {}) }))
      if (asked.length >= MAX_QUESTIONS) break
    }
  }

  let settings: PlaybookSettings | undefined
  if (r.settings && typeof r.settings === "object" && !Array.isArray(r.settings)) {
    const x = r.settings as Partial<Record<keyof PlaybookSettings, unknown>>
    settings = keepIfSame<PlaybookSettings>(r.settings, {
      managers: typeof x.managers === "string" && MANAGERS.has(x.managers) ? x.managers as PlaybookSettings["managers"] : DEFAULT_PLAYBOOK_SETTINGS.managers,
      ownTips: typeof x.ownTips === "boolean" ? x.ownTips : DEFAULT_PLAYBOOK_SETTINGS.ownTips,
    })
  }
  let reports: PlaybookReport[] | undefined
  if (Array.isArray(r.reports)) {
    // One report per officer and answer. Retain reports on removed answers with their original answer kind.
    const aids = new Set(answers.map(x => x.id))
    const removed = (x: PlaybookReport) => ANSWER_KINDS.has(x.removedKind ?? "") ? x.removedKind : undefined
    const ok = (x: PlaybookReport) => !!x && typeof x === "object" && validId(x.id) && validId(x.answerId)
      && (aids.has(x.answerId) || !!removed(x)) && known.has(x.by) && REASONS.has(x.reason)
    reports = (r.reports as PlaybookReport[]).filter((x, i, all) => ok(x) && all.findIndex(y => ok(y) && (y.id === x.id || (y.answerId === x.answerId && y.by === x.by))) === i).slice(0, MAX_REPORTS)
      .map(x => {
        const note = str(x.note, MAX_REPORT_NOTE), reviewedOn = date(x.reviewedOn), removedKind = removed(x)
        return keepIfSame<PlaybookReport>(x, { id: x.id, answerId: x.answerId, reason: x.reason,
          ...(note ? { note } : {}), by: x.by, on: date(x.on), ...(reviewedOn ? { reviewedOn } : {}), ...(removedKind ? { removedKind } : {}) })
      })
  }


  const next: Playbook = { questions, answers, ...(Array.isArray(r.categories) ? { categories } : {}), ...(asked ? { asked } : {}), ...(reads ? { reads } : {}), ...(settings ? { settings } : {}), ...(reports ? { reports } : {}) }
  const sameItems = (a: unknown, b: unknown[]) => Array.isArray(a) && a.length === b.length && a.every((x, i) => x === b[i])
  const clean = Object.keys(raw).length === Object.keys(next).length && sameItems(r.questions, questions) && sameItems(r.answers, answers)
    && (!r.categories || sameItems(r.categories, categories)) && (!r.asked || sameItems(r.asked, asked ?? []))
    && (!r.settings || r.settings === settings) && (!r.reports || sameItems(r.reports, reports ?? []))
    && (!r.reads || (Object.keys(r.reads as object).length === Object.keys(reads ?? {}).length && Object.entries(reads ?? {}).every(([k, v]) => (r.reads as Record<string, unknown>)[k] === v)))
  return clean ? raw : next
}

const memo = new WeakMap<object, { people: Person[]; view: Playbook }>()
/** The club's Playbook, sanitized (never throws on damaged saves). Memoized by reference: cheap to call on every render. */
export function playbookOf(s: DemoState): Playbook {
  const raw = s.playbook as unknown
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return EMPTY
  const people = Array.isArray(s.people) ? s.people : []
  const hit = memo.get(raw)
  if (hit && hit.people === people) return hit.view
  let view: Playbook
  try { view = sanitize(raw as Playbook, people) } catch { view = EMPTY }
  memo.set(raw, { people, view })
  return view
}

/** Follows mergedInto links to the question that is shown. */
export function liveQuestion(p: Playbook, id: string): PlaybookQuestion | undefined {
  let q = p.questions.find(x => x.id === id)
  for (let hops = 0; q?.mergedInto && hops <= p.questions.length; hops++) q = p.questions.find(x => x.id === q!.mergedInto)
  return q
}

/**
 * The listed questions, optionally of one category; merged questions are left out. Newest last.
 * Every viewer sees every question (Juanxi, 2026-11-26): `roleIds` stays in the data for later use but no longer filters.
 */
export function questionsFor(s: DemoState, opts: { category?: string | null } = {}): PlaybookQuestion[] {
  return playbookOf(s).questions.filter(q => !q.mergedInto && (!opts.category || q.category === opts.category))
}

/** Likes minus dislikes. */
export const netVotes = (a: PlaybookAnswer) => a.votes.up.length - a.votes.down.length
const cmp = (a: string, b: string) => a < b ? -1 : a > b ? 1 : 0
/** Answer order within one kind: highest net votes, then most recent `verifiedOn ?? on`, then id. */
export const compareAnswers = (a: PlaybookAnswer, b: PlaybookAnswer) => netVotes(b) - netVotes(a) || cmp(b.verifiedOn ?? b.on, a.verifiedOn ?? a.on) || cmp(a.id, b.id)

/** Primary answer per kind plus collapsed alternates (rule, then club, then experience, each in ranking order). */
export function answerSet(s: DemoState, questionId: string): { rule?: PlaybookAnswer; club?: PlaybookAnswer; experience?: PlaybookAnswer; alternates: PlaybookAnswer[] } {
  const p = playbookOf(s), id = liveQuestion(p, questionId)?.id ?? questionId
  const all = p.answers.filter(a => a.questionId === id)
  const pick = (kind: PlaybookAnswer["kind"]) => all.filter(a => a.kind === kind).sort(compareAnswers)
  const rule = pick("rule"), club = pick("club"), experience = pick("experience")
  return { rule: rule[0], club: club[0], experience: experience[0], alternates: [...rule.slice(1), ...club.slice(1), ...experience.slice(1)] }
}

/** Has the viewer opened this question? A read of a question that was merged later counts for the question it was merged into. */
export const isRead = (s: DemoState, viewerId: string, questionId: string) => {
  const p = playbookOf(s), reads = p.reads?.[viewerId]
  if (!reads?.length) return false
  if (reads.includes(questionId)) return true
  const target = liveQuestion(p, questionId)?.id ?? questionId
  return reads.some(id => id === target || liveQuestion(p, id)?.id === target)
}

const nextId = (prefix: string, taken: string[]) => { let n = taken.length + 1; while (taken.includes(`${prefix}${n}`)) n++; return `${prefix}${n}` }
export const newPlaybookId = (s: DemoState, prefix: "pq-" | "pa-" | "pr-") => {
  const p = playbookOf(s), reports = p.reports ?? []
  return nextId(prefix, prefix === "pq-" ? p.questions.map(q => q.id)
    : prefix === "pa-" ? [...new Set([...p.answers.map(a => a.id), ...reports.map(r => r.answerId)])]
      : reports.map(r => r.id))
}

/** What the viewer may do in the Playbook (contract item 2). The interface uses it to show or hide controls; the reducer enforces it. */
export interface PlaybookRights {
  /** Current officer, incoming officer: mark questions read. */
  markRead: boolean
  /** Current officer, incoming officer. */
  vote: boolean
  /** Current officer: add questions and experience answers. */
  write: boolean
  /** President or VP: delete and merge questions, edit any question, import the starter. */
  lead: boolean
  /** The club's managers (Settings › Playbook, by default the president or VP): club rules, delete any answer, edit any tip, see reports. */
  manage: boolean
  /** The president: changes Settings › Playbook. */
  president: boolean
}
export function playbookRights(s: DemoState): PlaybookRights {
  const me = s.people.find(x => x.id === s.viewerId)
  const officer = !!me && isOfficer(me), incoming = !!me && !me.leftOn && !!me.incomingFor
  // Who manages and who changes Settings › Playbook come from the one capability table (capabilities.ts).
  return { markRead: officer || incoming, vote: officer || incoming, write: officer, lead: officer && canLead(s), manage: can(s, "playbook.manage"), president: can(s, "playbook.settings") }
}
/** Settings › Playbook, with the defaults filled in. */
export const playbookSettings = (s: DemoState): PlaybookSettings => playbookOf(s).settings ?? DEFAULT_PLAYBOOK_SETTINGS
/** May the viewer edit this answer? Rule answers: nobody. Club answers: the managers. Tips: the managers, and their author when the club allows it. */
export function canEditAnswer(s: DemoState, a: PlaybookAnswer): boolean {
  const r = playbookRights(s)
  return a.kind === "club" ? r.manage : a.kind === "experience" ? r.manage || (playbookSettings(s).ownTips && r.write && a.authorId === s.viewerId) : false
}
/** May the viewer delete this answer? The managers, for any answer except a school rule. */
export const canDeleteAnswer = (s: DemoState, a: PlaybookAnswer): boolean => a.kind !== "rule" && playbookRights(s).manage
/** A report is recorded once per officer and answer, including after review. */
export const ownReportOn = (s: DemoState, answerId: string) => (playbookOf(s).reports ?? []).find(x => x.answerId === answerId && x.by === s.viewerId)
/** Pending reports on one answer, oldest first. */
export const reportsOn = (s: DemoState, answerId: string): PlaybookReport[] => (playbookOf(s).reports ?? []).filter(x => x.answerId === answerId && !x.reviewedOn)
export const canReport = (s: DemoState, a: PlaybookAnswer): boolean => playbookRights(s).write && !ownReportOn(s, a.id)

export function playbookReviewItems(s: DemoState) {
  if (!can(s, "reports.review")) return []
  const p = playbookOf(s)
  return (p.reports ?? []).map(report => ({ report, answer: p.answers.find(a => a.id === report.answerId) }))
}

export function pendingPlaybookReviewCount(s: DemoState): number {
  if (!can(s, "reports.review")) return 0
  return playbookReviewItems(s).filter(({ report, answer }) => (answer?.kind ?? report.removedKind) !== "rule" && !report.reviewedOn).length
    + s.feedback.filter(f => !f.resolved).length
}

/** May the viewer delete this question (with all its answers)? The president or VP. */
export const canDeleteQuestion = (s: DemoState, q: PlaybookQuestion): boolean => !q.mergedInto && playbookRights(s).lead
/** May the viewer edit this question? Its creator (a current officer) or the president or VP. */
export const canEditQuestion = (s: DemoState, q: PlaybookQuestion): boolean => { const r = playbookRights(s); return r.lead || (r.write && !!q.createdBy && q.createdBy === s.viewerId) }

/** A Playbook id the sanitizer keeps: letters, digits and `:_.-`, at most 120 characters. */
export const isPlaybookId = (v: unknown): v is string => typeof v === "string" && ID.test(v)
const validId = isPlaybookId
const categoryOf = (p: Playbook, v: unknown) => typeof v === "string" && (UNIVERSAL.has(v) || !!p.categories?.some(c => c.id === v)) ? v : null
const rolesOf = (s: DemoState, v: unknown): string[] | "all" | null => {
  if (v === "all") return "all"
  const ids = idList(v, id => s.roles.some(r => r.id === id))
  return ids.length ? ids : null
}

/**
 * The starter items an import may add (ids already taken are skipped, so a repeated import adds nothing), or null when any item is
 * not a starter item: a question id must be `starterQuestionId(role)` for a current role; an answer id must start with that role's
 * `pa-start-<role>-` prefix, point at the role's starter question (or the question it was merged into) while that question is
 * listed, and name an outgoing officer of that role's handoff records (or nobody) as author. Every item is rebuilt as a starter
 * item (experience answers only, no votes, today's date), so nothing else the caller sends is kept.
 */
function checkedStarter(s: DemoState, p: Playbook, rawQuestions: unknown, rawAnswers: unknown): { questions: PlaybookQuestion[]; answers: PlaybookAnswer[] } | null {
  if (!Array.isArray(rawQuestions) || !Array.isArray(rawAnswers) || rawQuestions.length > MAX_QUESTIONS || rawAnswers.length > MAX_ANSWERS) return null
  const roles = Array.isArray(s.roles) ? s.roles : []
  const records = [...(s.handoffHistory ?? []), ...(s.handoffRoles ?? [])]
  const questions: PlaybookQuestion[] = [], answers: PlaybookAnswer[] = []
  const takenQ = new Set(p.questions.map(q => q.id)), takenA = new Set(p.answers.map(x => x.id))
  for (const v of rawQuestions as unknown[]) {
    const q = v as Partial<PlaybookQuestion> | null
    const role = roles.find(x => q?.id === starterQuestionId(x.id))
    if (!q || !role || !validId(q.id)) return null
    if (takenQ.has(q.id)) continue
    takenQ.add(q.id)
    questions.push({ id: q.id, text: oneLine(q.text, MAX_QUESTION_TEXT), category: "timeline", roleIds: [role.id], policyIds: [], checklistItemIds: [], origin: "handoff", createdOn: s.today, createdBy: null })
  }
  const after: Playbook = { ...p, questions: [...p.questions, ...questions] }
  for (const v of rawAnswers as unknown[]) {
    const x = v as Partial<PlaybookAnswer> | null
    if (!x || !validId(x.id)) return null
    const id = x.id
    const role = roles.find(r => id.startsWith(`pa-start-${r.id}-`) && x.questionId === liveQuestion(after, starterQuestionId(r.id))?.id)
    const target = role && liveQuestion(after, starterQuestionId(role.id))
    const author = x.authorId === null || (typeof x.authorId === "string" && records.some(h => h?.roleId === role?.id && h.outgoingId === x.authorId))
    if (!role || !target || target.mergedInto || !author) return null
    if (takenA.has(id)) continue
    takenA.add(id)
    answers.push({ id, questionId: target.id, kind: "experience", text: str(x.text, MAX_ANSWER_TEXT), authorId: x.authorId ?? null, on: s.today, status: "active", votes: { up: [], down: [] } })
  }
  return { questions, answers }
}

/** The Playbook reducer. Returns the same state when the action is not allowed or changes nothing. */
export function changePlaybook(s: DemoState, a: PlaybookAction): DemoState {
  if (!a || typeof a !== "object") return s
  const p = playbookOf(s), r = playbookRights(s), me = s.viewerId
  const put = (next: Playbook): DemoState => ({ ...s, playbook: next })
  const putAnswer = (ans: PlaybookAnswer, patch: Partial<PlaybookAnswer>) => put({ ...p, answers: p.answers.map(x => x === ans ? { ...x, ...patch } : x) })
  const putQuestion = (q: PlaybookQuestion, next: StoredQuestion) => put({ ...p, questions: p.questions.map(x => x === q ? next : x) })
  const answer = (id: unknown) => typeof id === "string" ? p.answers.find(x => x.id === id) : undefined
  const question = (id: unknown) => typeof id === "string" ? p.questions.find(x => x.id === id) : undefined
  /** Reads, votes and new answers need a listed question: one that was not merged away. */
  const listed = (q: PlaybookQuestion | undefined) => !!q && !q.mergedInto
  const tipOrClub = (k: unknown) => k === "club" || k === "experience"
  const keepReportsOnRemoval = (answers: PlaybookAnswer[]) => {
    if (!p.reports || !answers.length) return {}
    const byId = new Map(answers.map(ans => [ans.id, ans]))
    return { reports: p.reports.map(report => {
      const ans = byId.get(report.answerId)
      return ans ? { ...report, removedKind: ans.kind } : report
    }) }
  }
  switch (a.kind) {
    case "markRead": {
      const q = question(a.questionId), target = q && liveQuestion(p, q.id)
      if (!r.markRead || !target || !listed(target) || p.reads?.[me]?.includes(target.id)) return s
      return put({ ...p, reads: { ...p.reads, [me]: [...(p.reads?.[me] ?? []), target.id] } })
    }
    case "vote": {
      const ans = answer(a.answerId)
      if (!r.vote || !ans || !listed(question(ans.questionId)) || (a.vote !== 1 && a.vote !== -1 && a.vote !== 0)) return s
      if ((ans.votes.up.includes(me) ? 1 : ans.votes.down.includes(me) ? -1 : 0) === a.vote) return s
      const up = ans.votes.up.filter(id => id !== me), down = ans.votes.down.filter(id => id !== me)
      return putAnswer(ans, { votes: { up: a.vote === 1 ? [...up, me] : up, down: a.vote === -1 ? [...down, me] : down } })
    }
    case "addQuestion": {
      const text = oneLine(a.text, MAX_QUESTION_TEXT), category = categoryOf(p, a.category), roleIds = rolesOf(s, a.roleIds)
      if (!r.write || !text || !category || !roleIds || !validId(a.id) || question(a.id) || p.questions.length >= MAX_QUESTIONS) return s
      if (a.communityId !== undefined && !COMMUNITY_ID.test(a.communityId)) return s
      const q: PlaybookQuestion = { id: a.id, text, category, roleIds, policyIds: idList(a.policyIds), checklistItemIds: [], origin: "club",
        ...(a.communityId ? { communityId: a.communityId } : {}), createdOn: s.today, createdBy: me }
      return put({ ...p, questions: [...p.questions, q] })
    }
    case "editQuestion": {
      const q = question(a.questionId)
      if (!q) return s
      const text = a.text === undefined ? q.text : oneLine(a.text, MAX_QUESTION_TEXT)
      const category = a.category === undefined ? q.category : categoryOf(p, a.category), roleIds = a.roleIds === undefined ? q.roleIds : rolesOf(s, a.roleIds)
      if (q.mergedInto || !text || !category || !roleIds || !canEditQuestion(s, q)) return s
      const next = keepIfSame(q, { ...q, text, category, roleIds })
      return next === q ? s : putQuestion(q, next)
    }
    case "deleteQuestion": {
      const q = question(a.questionId)
      if (!q || !canDeleteQuestion(s, q)) return s
      // The question goes with every answer it has and every question merged into it (their answers already moved here), so no
      // old link can bring a deleted question back. Reads and "asked" links to them go too.
      const gone = new Set(p.questions.filter(x => liveQuestion(p, x.id)?.id === q.id).map(x => x.id))
      gone.add(q.id)
      const reads = p.reads && Object.fromEntries(Object.entries(p.reads).map(([who, ids]) => [who, ids.filter(id => !gone.has(id))] as const).filter(([, ids]) => ids.length))
      const asked = p.asked?.map(x => x.questionId && gone.has(x.questionId) ? (({ questionId: _drop, ...rest }) => rest)(x) : x)
      return put({ ...p, questions: p.questions.filter(x => !gone.has(x.id)), answers: p.answers.filter(x => !gone.has(x.questionId)),
        ...keepReportsOnRemoval(p.answers.filter(x => gone.has(x.questionId))), ...(reads ? { reads } : {}), ...(asked ? { asked } : {}) })
    }
    case "addAnswer": {
      const text = str(a.text, MAX_ANSWER_TEXT), target = question(a.questionId) && liveQuestion(p, a.questionId)
      if (!r.write || !text || !tipOrClub(a.answerKind) || (a.answerKind === "club" && !r.manage) || (a.submit && !r.president)) return s
      if (!target || !listed(target) || !validId(a.id) || answer(a.id) || p.reports?.some(report => report.answerId === a.id) || p.answers.length >= MAX_ANSWERS) return s
      const ans: PlaybookAnswer = { id: a.id, questionId: target.id, kind: a.answerKind, text, authorId: me, on: s.today, status: "active", votes: { up: [], down: [] },
        ...(a.submit ? { share: "pending" as const } : {}) }
      return put({ ...p, answers: [...p.answers, ans] })
    }
    case "editAnswer": {
      const ans = answer(a.answerId), text = str(a.text, MAX_ANSWER_TEXT), kind = a.answerKind ?? ans?.kind
      if (!ans || !text || (text === ans.text && kind === ans.kind) || !canEditAnswer(s, ans) || (kind !== ans.kind && (!r.manage || !tipOrClub(kind)))) return s
      return put({ ...p, answers: p.answers.map(x => x === ans ? { ...x, text, kind: kind!, on: s.today } : x) })
    }
    case "deleteAnswer": {
      const ans = answer(a.answerId)
      if (!ans || !canDeleteAnswer(s, ans)) return s
      return put({ ...p, answers: p.answers.filter(x => x !== ans), ...keepReportsOnRemoval([ans]) })
    }
    case "mergeQuestion": {
      const from = question(a.fromId), into = question(a.intoId) && liveQuestion(p, a.intoId)
      if (!r.lead || !from || !into || from.id === into.id || from.mergedInto) return s
      // Rule answers come only from the school pack and can be regenerated. When the target already has one, the merged question's
      // rule answers are dropped, so they never compete with (or outrank) the target's own.
      const dropRules = p.answers.some(x => x.questionId === into.id && x.kind === "rule")
      const answers = p.answers.filter(x => !(dropRules && x.questionId === from.id && x.kind === "rule")).map(x => x.questionId === from.id ? { ...x, questionId: into.id } : x)
      const removedRules = dropRules ? p.answers.filter(x => x.questionId === from.id && x.kind === "rule") : []
      return put({ ...p, questions: p.questions.map(q => q === from ? { ...q, mergedInto: into.id } : q), answers, ...keepReportsOnRemoval(removedRules) })
    }
    case "importStarter": {
      if (!r.lead) return s
      const add = checkedStarter(s, p, a.questions, a.answers)
      if (!add || (!add.questions.length && !add.answers.length)) return s
      if (p.questions.length + add.questions.length > MAX_QUESTIONS || p.answers.length + add.answers.length > MAX_ANSWERS) return s
      // Read through the same sanitizer as a stored Playbook; anything it would drop is not imported.
      const next = sanitize({ ...p, questions: [...p.questions, ...add.questions], answers: [...p.answers, ...add.answers] }, s.people)
      return next.questions.length === p.questions.length && next.answers.length === p.answers.length ? s : put(next)
    }
    case "setSettings": {
      const was = playbookSettings(s)
      const ownTips = a.ownTips === undefined ? was.ownTips : typeof a.ownTips === "boolean" ? a.ownTips : null
      if (!r.president || ownTips === null || ownTips === was.ownTips) return s
      return put({ ...p, settings: { managers: was.managers, ownTips } })
    }
    case "report": {
      const ans = answer(a.answerId), note = str(a.note, MAX_REPORT_NOTE)
      if (!ans || !listed(question(ans.questionId)) || !canReport(s, ans) || !REASONS.has(a.reason) || !validId(a.id)) return s
      const reports = p.reports ?? []
      if (reports.length >= MAX_REPORTS || reports.some(x => x.id === a.id)) return s
      return put({ ...p, reports: [...reports, { id: a.id, answerId: ans.id, reason: a.reason, ...(note ? { note } : {}), by: me, on: s.today }] })
    }
    case "reviewReport": {
      if (!can(s, "reports.review")) return s
      const report = p.reports?.find(item => item.id === a.reportId)
      const kind = report && (answer(report.answerId)?.kind ?? report.removedKind)
      if (!report || report.reviewedOn || !kind || kind === "rule") return s
      return put({ ...p, reports: p.reports!.map(item => item.id === report.id ? { ...item, reviewedOn: s.today } : item) })
    }
    case "restoreAnswer": {
      // Read through the same sanitizer as a stored Playbook, so an undo can only bring back a club rule or tip as it was.
      const x = a.answer as Partial<PlaybookAnswer> | null
      if (!x || typeof x !== "object" || answer(x.id as string)) return s
      const next = sanitize({ ...p, answers: [...p.answers, x as PlaybookAnswer] }, s.people), back = next.answers.find(y => y.id === x.id)
      return back && canDeleteAnswer(s, back) ? put(next) : s
    }
  }
  // Anything else (an unknown kind from an old or damaged caller) changes nothing.
  return s
}
