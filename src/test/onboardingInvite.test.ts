import { existsSync, readFileSync } from "node:fs"
import { join } from "node:path"
import { describe, expect, it } from "vitest"
import { clubDraft } from "../data/settings"
import { seedDemo } from "../data/seed"
import { emailHref, inviteMessage, inviteUrl, officerRows, whatsappHref } from "../onboarding/founder/invite/links"
import { inviteText } from "../onboarding/founder/Invite"

// OB-09: the invitation links and the officer list, plus a guard on the Team (Start workspace, since ob-6) and Invite screens' files.
const state = seedDemo(undefined, "v2")
const club = clubDraft(state)

describe("OB-09 invitation links", () => {
  const link = inviteUrl("a b&c", "https://example.org", "/app/")
  it("is the Settings link: origin, path, #/join?invite=<encoded code>", () => expect(link).toBe("https://example.org/app/#/join?invite=a%20b%26c"))
  it("writes one English sentence with the club and the link, in both channels", () => {
    expect(inviteMessage("Maple Club", link)).toBe(`Preview Maple Club officer setup in the browser profile where the club was set up: ${link}`)
    expect(whatsappHref("Maple Club", link)).toBe(`https://wa.me/?text=${encodeURIComponent(inviteMessage("Maple Club", link))}`)
    const mail = emailHref("Maple Club", link)
    expect(mail.startsWith("mailto:?subject=")).toBe(true)
    expect(decodeURIComponent(mail)).toContain(link)
  })
  it("never carries an officer's email or phone", () => {
    const text = decodeURIComponent(whatsappHref(club.name, link) + emailHref(club.name, link))
    for (const p of state.people) { if (p.email) expect(text).not.toContain(p.email); if (p.phone) expect(text).not.toContain(p.phone) }
  })
})

describe("Invite messages (2026-12-12)", () => {
  const link = inviteUrl("12345678-1234-1234-1234-123456789abc", "https://example.org", "/")
  it("on the server, invite officers to choose their role and create an account, with no preview or browser-profile wording", () => {
    for (const kind of ["email", "chat"] as const) {
      const text = inviteText(kind, "Maple Club", link, "Alex Rivera", true)
      expect(text).toContain(link)
      expect(text).toContain("Maple Club")
      expect(text).toMatch(/choose your role and create your account/)
      expect(text).not.toMatch(/preview|browser profile/i)
    }
    expect(inviteText("email", "Maple Club", link, "Alex Rivera", true)).toMatch(/^Subject: Join Maple Club on Platypus\n[\s\S]*\nAlex Rivera$/)
  })
  it("in the demo build, keeps describing the local preview", () => {
    expect(inviteText("chat", "Maple Club", link, "Alex Rivera")).toBe(`Preview Maple Club officer setup in the browser profile where the club was set up: ${link}`)
  })
})

describe("OB-09 officer list", () => {
  it("lists every role but the president; open positions have no status; Joined follows setupCompletedOn", () => {
    const roles = state.roles.slice(0, 4).map((r, i) => i === 0 ? { ...r, fn: "president" as const } : r)
    const people = state.people.map(p => ({ ...p, setupCompletedOn: null as string | null }))
    const rows = officerRows(roles, people)
    expect(rows).toHaveLength(3)
    const open = officerRows([{ id: "r", fn: "treasurer", displayName: "Treasurer", holderId: null }], people)
    expect(open).toEqual([{ id: "r", role: "Treasurer", name: "", status: "open" }])
    const holder = roles[1].holderId!
    const joined = officerRows(roles, people.map(p => p.id === holder ? { ...p, setupCompletedOn: "2026-11-02" } : p))
    expect(joined.find(r => r.id === roles[1].id)?.status).toBe("joined")
    expect(joined.filter(r => r.status === "invited").length + joined.filter(r => r.status === "open").length).toBe(2)
  })
})

// Guard: the two screens never call the server or storage, never ask for contact details, and Start is guarded against a double click.
const root = join(__dirname, "..")
const strip = (code: string) => code.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:])\/\/.*$/gm, "$1")
const read = (f: string) => strip(readFileSync(join(root, f), "utf8"))
const SCREEN_RULES: { name: string; pattern: RegExp }[] = [
  { name: "calls the org or workspace server", pattern: /\/api\/(org|workspace)/ },
  { name: "fetches from the network", pattern: /\bfetch\s*\(|XMLHttpRequest|sendBeacon/ },
  { name: "writes to localStorage or IndexedDB", pattern: /localStorage|indexedDB/ },
  { name: "uses next() at the last step", pattern: /flow(\?)?\.next\(/ },
  { name: "asks for an ASU ID", pattern: /ASU\s+ID/i },
]
const CSS_RULES: { name: string; pattern: RegExp }[] = [
  { name: "!important", pattern: /!important/ },
  { name: "transition: all", pattern: /transition(-property)?\s*:[^;]*\ball\b/ },
  { name: "a bare time in a transition or animation", pattern: /(transition|animation)(-duration|-delay)?\s*:[^;]*(^|[\s,])\d*\.?\d+m?s\b/ },
  { name: "a hex colour", pattern: /#[0-9a-fA-F]{3,8}\b/ },
  { name: "motion on a layout property", pattern: /transition(-property)?\s*:[^;]*\b(left|top|right|bottom|width|height|margin|padding)\b/ },
]
const scan = (text: string, rules: { name: string; pattern: RegExp }[]) => rules.filter(r => r.pattern.test(text)).map(r => r.name)

describe("OB-09 guard", () => {
  // ob-7 screens: Name, Mission, Start, Groups, Invite and Ready never move the flow themselves (SetupScreen does), and Team only through moveForward.
  const files = ["onboarding/founder/Invite.tsx", "onboarding/founder/team/finish.ts", "onboarding/founder/invite/links.ts", "onboarding/founder/Name.tsx", "onboarding/founder/Mission.tsx",
    "onboarding/founder/Start.tsx", "onboarding/founder/Groups.tsx", "onboarding/founder/Ready.tsx", "onboarding/founder/setup/groups.ts", "onboarding/founder/setup/chart.ts", "onboarding/founder/setup/SetupChart.tsx"]
  it("keeps the screens off the server and storage, and off next()", () => {
    for (const f of files) expect(scan(read(f), SCREEN_RULES), f).toEqual([])
    // Team is not the last step: Continue goes on to Invite.
    expect(scan(read("onboarding/founder/Team.tsx"), SCREEN_RULES.filter(r => !r.name.includes("next()")))).toEqual([])
  })
  it("creates the workspace once with its work groups and initial reminders, after any confirmed backup (ob-7)", () => {
    const team = read("onboarding/founder/Team.tsx")
    expect(existsSync(join(root, "onboarding/founder/Confirm.tsx"))).toBe(false)
    expect(team.match(/tryDispatch\(/g)).toHaveLength(1)
    expect(team).toMatch(/tryDispatch\(\{ type: "completeSetup", draft: plan\.club, event: null, date: "", inviteCode: draft\.inviteCode, reminderMode: "auto_email", teams: plan\.teams \}\)/)
    expect(team).toMatch(/if \(started\.current\) return/)
    expect(team).toMatch(/started\.current = true/)
    expect(team.indexOf("await backUpWorkspace(archive)")).toBeLessThan(team.indexOf('tryDispatch({ type: "completeSetup"'))
    expect(team).toMatch(/recordSetup\("start-workspace"\)/)
    // Officers keep a blank email until they join: no address is made up from their names (2026-12-12).
    expect(read("onboarding/founder/team/finish.ts")).toMatch(/people: team\.people/)
    expect(read("onboarding/founder/team/finish.ts")).not.toMatch(/fillEmails|example\.org/)
  })
  it("has Invite send nothing and open nothing: the message and the link are only copied (ob-7)", () => {
    const invite = read("onboarding/founder/Invite.tsx")
    expect(invite).toMatch(/navigator\.clipboard\.writeText/)
    expect(invite).not.toMatch(/href=|mailto:|wa\.me|window\.open/)
  })
  it("catches each violation (these samples must be flagged)", () => {
    const bad: Record<string, string> = {
      "calls the org or workspace server": "fetch('/api/org/state')",
      "fetches from the network": "await fetch(url)",
      "writes to localStorage or IndexedDB": "localStorage.setItem('k', v)",
      "uses next() at the last step": "flow.next()",
      "asks for an ASU ID": "<label>ASU ID</label>",
    }
    for (const rule of SCREEN_RULES) expect(scan(bad[rule.name], SCREEN_RULES), rule.name).toContain(rule.name)
  })
  it("keeps the stylesheets to tokens and no layout motion", () => { for (const f of ["styles/ob-09-confirm-invite.css", "styles/ob-10-setup.css"]) expect(scan(read(f), CSS_RULES), f).toEqual([]) })
  it("catches each stylesheet violation (these samples must be flagged)", () => {
    const bad: Record<string, string> = {
      "!important": ".a { color: red !important; }",
      "transition: all": ".a { transition: all var(--dur-fast); }",
      "a bare time in a transition or animation": ".a { animation: x 300ms; }",
      "a hex colour": ".a { color: #fff; }",
      "motion on a layout property": ".a { transition: width var(--dur-fast) var(--ease-out); }",
    }
    for (const rule of CSS_RULES) expect(scan(bad[rule.name], CSS_RULES), rule.name).toContain(rule.name)
    expect(scan(".a { animation: x var(--dur-base) var(--ease-out) both; }", CSS_RULES)).toEqual([])
  })
})
