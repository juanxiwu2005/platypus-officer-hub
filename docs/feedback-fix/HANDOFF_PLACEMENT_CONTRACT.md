# Where Handoff lives: Playbook switch and home card (C + E): contract (HP)

**Status:** Juanxi chose C + E on November 30, 2026 (America/Phoenix), from six options on a design page (Chinese, private to the owner): https://claude.ai/artifact/8q2FxCcXCZnrPQ3NwA6nab. Branch `feat/handoff-five-steps` (PR #21). Stage A (this contract and `myHandoverActions` in `src/lib/handoverSteps.ts`) is frozen; W1 and W2 build on it in parallel worktrees, then an independent review and fixes follow.

Today the navigation is Reminders, Plan, Team, Playbook, Settings (Rules hidden). Handoff is reached only from one link line at the top of Playbook ("Handoff in progress · 4 roles"), so the president needs three clicks to act. C + E: **C** gives Handoff a home inside Playbook as the second half of an "Experience | Handoff" switch, the same pattern as Plan's "Events | Tasks"; **E** puts the president's own handover actions on the Reminders home during a handover, one click each.

## 1. Decisions

1. **C + E (Juanxi, 2026-11-30).** No new navigation item.
2. **Defaults set by the main agent, confirmed by Juanxi on November 30, 2026** (the three questions on the design page); he also asked that preview 21 be updated as soon as the package is done:
   - a. **Officers outside a handover** see the switch like everyone; the Handoff half shows only the roles they may see (`visibleHandoverRoleIds`, unchanged), and its existing empty state otherwise.
   - b. **The home card is for leads.** The lead card lists the viewer's lead actions (`myHandoverActions(s).filter(a => a.lead)`): name the next officer, We talked, Confirm the handover. The next officer keeps their existing card ("You are taking over … · Step n of 5 · Continue"). Someone with both sees both, the next-officer card first. The outgoing officer sees no card.
   - c. **Finished handovers** stay where they are today (the board shows "Handed over"; `handoffHistory` is not shown). No change.

## 2. Stage A (frozen)

`myHandoverActions(s): MyHandoverAction[]` and `interface MyHandoverAction { roleId; step: HandoverStepId; lead: boolean }` in `src/lib/handoverSteps.ts`: the viewer's open step per visible role whose handover has started (an open, unfinished record; amendment at integration, 2026-11-30, so outside a handover season neither the home card nor the badge appears and the board stays the place to start one) when that step is `mine`; `lead` is true for the lead's steps (name, We talked, confirm), false for the next officer's (read, cards, confirm the one-on-one). Tests in `src/test/handoverSteps.test.ts`. `handoverSteps.ts` is already in the entry bundle (the store imports it through `src/data/handoff.ts`), so both packages may call it from entry code.

## 3. W1: the Playbook switch (C)

- **Switch:** `PLAYBOOK_PAGES = [{ path: "/playbook", label: "Experience" }, { path: "/handoff", label: "Handoff" }]` in `src/routes.ts`; `PageHead` (`src/components/Page.tsx`) shows a `PlaybookSwitch` on both pages, built like `PlanSwitch` (two links, `aria-current`, the same CSS look). The Handoff link carries a short count when `myHandoverActions(state).length > 0` ("Handoff · 2"), with an accessible name such as "Handoff, 2 for you". Page headings stay as they are ("Playbook" and "Handoff").
- **Playbook's old link line** (`.pb-handoff`, `handoffEntryText`, `data-testid="pb-handoff-link"`) is removed; update its tests (`src/test/handoverRoute.test.tsx`, `e2e/playbook.spec.ts`) to the switch without weakening what they protect.
- **The Playbook navigation item** opens the half last chosen in this tab (like `planEntryPath` / `rememberPlanView`; sessionStorage only, blocked storage means `/playbook`), and shows a count badge of `myHandoverActions(state).length` with an accessible name ("2 handover steps for you"), the same look as Plan's open-task count. A next officer with one open role keeps being sent from `/handoff` to their role page (existing behaviour).
- **Role page:** its "All handovers" link stays; the switch is not shown on `/handoff/:roleId`.
- **Words:** `/playbook` 200 visible / 600 total and `/handoff` 120/120 (`scripts/word-count.mjs`) must not be raised; run `npm run words`.
- **Files W1 owns:** `src/routes.ts`, `src/components/Page.tsx`, `src/components/chrome/SideNav.tsx`, `src/pages/Playbook.tsx`, `src/pages/Handoff.tsx`, `src/styles/pb-01-playbook.css` (and the Plan switch's CSS if shared), `src/test/handoverRoute.test.tsx`, a new `src/test/playbookSwitch.test.tsx`, `e2e/playbook.spec.ts`, a new `e2e/playbook-handoff-switch.spec.ts`, and the nav expectations in other specs if the badge changes their text.

## 4. W2: the home card for leads (E)

- **Gate (entry bundle):** `src/pages/handover/HandoverHomeEntry.tsx` renders the lazy card when the viewer is a next officer (as now) or has at least one lead action (`myHandoverActions(state).some(a => a.lead)`). Keep the gate tiny; everything else loads lazily.
- **Card (lazy):** in `src/pages/handover/HandoverHomeCard.tsx` (or a new lazy file beside it), above the reminders: a card "Handover · n things for you" (singular for one) with one row per lead action: the role's name, one short line (`handoverLine` text or the step title), and the row's single action, the same as the board's row action in `src/pages/Handoff.tsx`: "Name…" (link to `/handoff/<roleId>`), "We talked" (`meetDone`) or "Confirm the handover" (`complete`), dispatched through the store as the board does. A "All handovers" link opens `/handoff`. After an action, focus moves to the card's heading or the next row's action (no lost focus). The next officer's existing card stays as it is, before the lead card.
- **Words:** `/` 200 visible / 500 total must not be raised; the seed home shows the lead card for Alex (five roles to name), so keep rows short and measure with `npm run words`. If the seed home goes over, show at most three rows and "and n more" linking to `/handoff`, and report it.
- **Files W2 owns:** `src/pages/handover/HandoverHomeEntry.tsx`, `src/pages/handover/HandoverHomeCard.tsx` (and a new lazy file if needed), the home card CSS (`src/styles/lp-01-learning-path.css`, where `.lp-home` lives, or a new `src/styles/hp-01-home-handover.css` if the lint scope allows), a new `src/test/handoverHomeLeadCard.test.tsx`, a new `e2e/home-handover-card.spec.ts`, and expectations in existing home specs that the new card changes.

## 5. Constraints

- **Entry bundle:** at most 550,000 bytes (`e2e/bundle-performance.spec.ts`); 548,474 before this package. W1's badge and switch and W2's gate are the only entry code; all card UI is lazy.
- Do not change `src/lib/handoverSteps.ts` (Stage A), the reducer, the six task statuses, or the word limits. Tokens only (`docs/DESIGN_TOKENS.md`), no inline styles except CSS variables, no `!important`; 44px targets on touch; light and dark; no page-level sideways scroll at 320px; nothing under the floating Ask button; axe with no serious or critical issues. Fictional data; no AI; English everywhere; no `main` changes.
- **Checks:** `npm run lint`, `npx tsc --noEmit -p .`, `npm run build` (entry size), `CI=1 npx vitest run --testTimeout=30000`, `PW_CHROMIUM=/opt/pw-browsers/chromium npm run words`, and the affected browser specs on desktop and mobile with `PW_CHROMIUM=/opt/pw-browsers/chromium npx playwright test <spec> --trace off`. Known baseline failures: `dx-03-press:41`, `word-budgets:72` ×2, `fb-08-reminder-centre:294` ×2, `settings-onboarding:315` mobile. Report exact counts; never weaken an assertion or raise a budget.
- **Study impact:** the home page and Playbook's header change (record for the thesis methods).
