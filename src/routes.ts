import type { Icons } from "./components/icons"

export interface PageDef {
  path: string
  /** The navigation label. */
  label: string
  /** The page head, when it differs from the label (FB-8: Plan's Events half is headed "Events"). */
  title?: string
  icon: keyof typeof Icons
  /** The one question the page answers (plan §6). */
  question: string
  /**
   * main = the side navigation; more = inside the collapsible "More" (FB-8); footer = Settings at the bottom;
   * plan = reached from Plan's "Events | Tasks" switch, not a navigation item of its own.
   * sub = reached from another page (Handoff is the second half of Playbook's "Experience | Handoff" switch).
   * hidden = not in the navigation and not linked from other pages; the page and its route stay (see RULES_VISIBLE).
   */
  group: "main" | "more" | "footer" | "plan" | "sub" | "hidden"
  /** Other paths that make this item the current one (FB-8: Plan is current on /tasks too). */
  also?: string[]
}

/**
 * Rules is hidden (Juanxi 2026-11-30): rule questions go to Ask, so officers no longer open the rule pages and their links by hand.
 * Nothing is deleted: the page, Rules → Study and the route `/rules` stay, only the navigation item and the links to it are gone.
 * Set this to true to bring Rules back.
 */
export const RULES_VISIBLE = false

/**
 * Navigation (FB-8, docs/feedback-fix/PLAN.md §12.2): the product does two things, reminding officers and handing a role over,
 * Team is a primary item. Partners (src/archive/partners) and Help (src/archive/help) are archived; Settings stays at the bottom.
 */
export const PAGES: PageDef[] = [
  { path: "/", label: "Reminders", icon: "reminders", question: "Who needs a reminder, and who hasn't answered?", group: "main" },
  { path: "/events", label: "Plan", title: "Events", icon: "events", question: "What has to happen, and who owns it?", group: "main", also: ["/tasks"] },
  { path: "/team", label: "Team", icon: "team", question: "Who is overloaded, who deserves credit, and when can we meet?", group: "main" },
  { path: "/playbook", label: "Playbook", icon: "playbook", question: "What has this club learned, and what does the school require?", group: "main", also: ["/handoff"] },
  { path: "/handoff", label: "Handoff", icon: "handoff", question: "How do we hand over without starting from zero?", group: "sub" },
  { path: "/rules", label: "Rules", icon: "rules", question: "What does ASU require?", group: RULES_VISIBLE ? "main" : "hidden" },
  { path: "/tasks", label: "Tasks", icon: "tasks", question: "What has to happen, and who owns it?", group: "plan" },
  { path: "/settings", label: "Settings", icon: "settings", question: "How should Platypus work for this club?", group: "footer" },
]

/** Plan's two pages, in the order of the "Events | Tasks" switch. */
export const PLAN_PAGES = [{ path: "/events", label: "Events" }, { path: "/tasks", label: "Tasks" }] as const

/**
 * Playbook's two halves, in the order of the "Experience | Handoff" switch (Juanxi 2026-11-30, option C;
 * docs/feedback-fix/HANDOFF_PLACEMENT_CONTRACT.md §3). The page headings stay "Playbook" and "Handoff".
 */
export const PLAYBOOK_PAGES = [{ path: "/playbook", label: "Experience" }, { path: "/handoff", label: "Handoff" }] as const

/**
 * Which half of a two-page item (Plan, Playbook) its navigation link opens: the half on screen, else the half last chosen in this
 * tab, else `fallback`. A page under a half (a role's page, /handoff/<roleId>) counts as that half. sessionStorage only; blocked
 * storage just means `fallback`.
 */
function halfMemory(key: string, pages: readonly { path: string }[], fallback: string) {
  const half = (pathname: string) => pages.find(p => pathname === p.path || pathname.startsWith(`${p.path}/`))?.path
  const entry = (): string => {
    try { const last = sessionStorage.getItem(key); if (pages.some(p => p.path === last)) return last! } catch { /* storage blocked */ }
    return fallback
  }
  return {
    entry,
    /** Remember the half a person is on, so the item reopens it in this tab. */
    remember: (pathname: string) => { const h = half(pathname); if (h) try { sessionStorage.setItem(key, h) } catch { /* storage blocked */ } },
    to: (pathname: string) => half(pathname) ?? entry(),
  }
}

/**
 * Where the Plan navigation item opens (audit I1): the Tasks table its open-task count describes, unless this tab last
 * chose Events on the "Events | Tasks" switch.
 */
export const planView = halfMemory("platypus.v1.planView", PLAN_PAGES, "/tasks")
export const planEntryPath = planView.entry, rememberPlanView = planView.remember
/**
 * Where the Playbook navigation item opens: Experience (/playbook), unless this tab last chose Handoff on the switch. A next officer
 * with one role is still sent on from /handoff to their role's page (src/pages/Handoff.tsx).
 */
export const playbookView = halfMemory("platypus.v1.playbookView", PLAYBOOK_PAGES, "/playbook")

/** Is `item` the current navigation item at `pathname`? */
export const isCurrent = (item: PageDef, pathname: string) => item.path === "/" ? pathname === "/" : [item.path, ...(item.also ?? [])].some(p => pathname === p || pathname.startsWith(`${p}/`))
