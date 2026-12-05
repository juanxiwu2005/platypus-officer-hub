# Settings redesign (Preview 24): handoff

**Status (2026-12-05):** design stage. Review done, prototypes built, Juanxi's decisions recorded, and the open questions answered (`DECISIONS.md` §11). **Stage 1–2 of the approved plan are done: every prototype now follows `DECISIONS.md`.** No product code has been changed yet. Next: Juanxi reviews the updated prototypes, then the app is implemented in three waves.

Baseline reviewed: `fix/batch1-pre-study-fixes` (Preview 24, draft PR #24) at `f7da768`, which is identical to `claude/bold-mendel-5muso7` at that commit.

## Read in this order

1. [`DECISIONS.md`](DECISIONS.md): Juanxi's decisions and the exact changes each one requires. **This overrides anything in the prototypes or in `REVIEW.md` that disagrees.**
2. [`REVIEW.md`](REVIEW.md): what is wrong with today's Settings and why, with `file:line` references. It also gives the engineering plan for each area, so you do not need to re-review the code.
3. `prototypes/`: the working HTML prototypes. Start from these. Do not rewrite them from scratch.

## Prototypes

Each prototype is a single static page that works offline. It uses fictional data only (`prototypes/SAMPLE.md`). Every page links the shared kit as `../kit.css` and `../kit.js`.

| Folder | Settings area | Published artifact (Chinese notes) | State |
|---|---|---|---|
| `start/` | Start here + Club profile | https://claude.ai/artifact/MsEWYiAcQTzjpx1y18xVwG | Updated (§2, §3) |
| `permissions/` | Permissions (includes Playbook rights) | https://claude.ai/artifact/QQW1WcTNekJKwhmjLnELGv | Updated (§1.1, §5) |
| `people/` | People & teams, including the New officers view | https://claude.ai/artifact/GLJbHecFaXXZ1owigFqLaZ | Updated (§4, §8, §11.6) |
| `workflow/` | Event workflows (deadline × team board, Paste tasks) | https://claude.ai/artifact/BFFChGr1N3159dLMfAzM8k | Updated (§6) |
| `reminders/` | Reminders (timeline) | https://claude.ai/artifact/NbiwSpGgJVeSC4Dt4BbR4E | Updated (§7, §1.3) |
| `onboarding/` | Pointer only: New officers moved into `people/` | https://claude.ai/artifact/RBVdprWszBVxcDbGFWkGhT | Moved (§2d, §8) |
| `me/` | My preferences | https://claude.ai/artifact/JAe3FBsgi7D9RVkxeykme3 | Updated (§9) |
| `testing/` | Pointer to the top-bar Test popover (now in `kit.js`, on every page) | https://claude.ai/artifact/EpW8TFYy32KFcHzGEadEYE | Updated (§10) |
| `new-event/` | New event form and preview (Plan page, not Settings) | https://claude.ai/artifact/5seQgyQcvFaYnh2fnVP8VN | Open decisions only (§11) |

- **Overall plan:** the overall plan for Juanxi is written in Chinese and is published at https://claude.ai/artifact/K4BtF91W6TAjc8qvHw1voh. Its content is covered in English by this folder.
- **Access:** the artifacts are private to Juanxi. Another assistant cannot open them, so treat this folder as the source of truth.

### Working on a prototype

- **Run locally:** open `prototypes/<folder>/index.html` in a browser, or with Playwright through a `file://` URL. Nothing else is needed. Where no browser can be installed, a jsdom smoke check (load the page with its scripts, click the main controls, require no script errors) is the fallback; it does not check layout.
- **How a page is built:** `kit.js` wraps the page's `<main id="content">` in the app frame: the top bar, app navigation, the Settings navigation (`NAV` in `kit.js`) and a dark prototype bar.
  - The prototype bar has a "Design notes" button that opens the page's `<template id="notes">`, and a "Markers" toggle for the numbered `.hint-dot` markers.
  - `window.K` provides `icon`, `esc`, `$`, `$$` and `toast(message, undo)`.
- **Building or changing a page:** follow `prototypes/BUILD_BRIEF.md`. It states the page contract, the quality bar and a one-pass Playwright check. Note that its "Chinese notes" rule applied only to the published copies; repository copies must stay English.
- **Links between prototypes:** `kit.js` holds a `LINKS` map so the Settings navigation jumps between the published artifacts.
- **Republishing as an artifact (only if Juanxi asks):** copy `kit.css` and `kit.js` next to the page's `index.html`, change `../kit.*` back to `kit.*`, and publish the three files. Juanxi reads Chinese design notes more easily, so a published copy may carry Chinese notes, but the copy in this repository must stay English (`npm run lint:english` scans every tracked file).

## Rules that still apply

- Follow `AGENTS.md`: use English in the repository, fictional data only, deterministic dates (the rule engine owns dates), no change to `main` without Juanxi's approval, and record progress in `docs/PROGRESS.md`.
- Any change to study behaviour needs Juanxi's agreement and a decision record. `DECISIONS.md` marks which items are approved.
