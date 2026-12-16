# Build brief: interactive Settings prototypes for Platypus (shared by every builder)

You build ONE interactive HTML prototype of a redesigned Settings tab of Platypus, a student-club "AI chief of staff" web app.
The owner (Juanxi, a Chinese-speaking ASU student and the club-president persona) will click through it to judge the redesign.

## Files and structure (must follow)
- Kit: `/tmp/claude-0/s/341122356152/scratchpad/proto/kit.css` and `kit.js`. READ BOTH FIRST. Do not edit them; if you need extra CSS, put it in a `<style>` in your page.
- Shared fictional data: `/tmp/claude-0/s/341122356152/scratchpad/proto/SAMPLE.md`. Use exactly these names.
- Write your page to `/tmp/claude-0/s/341122356152/scratchpad/proto/<folder>/index.html` (folder given in your task). Also COPY kit.css and kit.js into that folder (the page links them relatively: `<link rel="stylesheet" href="kit.css">`, `<script src="kit.js"></script>`).
- Page skeleton:
```html
<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Settings · Permissions</title><link rel="stylesheet" href="kit.css"><style>/* page CSS */</style></head>
<body data-active="permissions" data-proto="Permissions">
<template id="notes"> ...English design notes (see below)... </template>
<main id="content"> ...the redesigned tab... </main>
<script src="kit.js"></script>
<script>{ /* page script, wrapped in a block; uses window.K */ }</script>
</body></html>
```
- `data-active` is the nav id of your tab (start, club, people, permissions, workflow, reminders, onboarding, me, testing). kit.js wraps `#content` with the top bar, app nav and the NEW Settings navigation, and adds a dark bar with "Design notes" (opens your notes) and "Markers" (shows/hides `.hint-dot` markers).
- `window.K` gives `icon(name)` (names in kit.js `P`), `esc`, `$`, `$$`, `toast(msg, undoFn)`.

## Language
- All product UI copy in ENGLISH (the app is English). Short, plain, sentence case, no filler sub-lines. Juanxi's copy rule: no explanatory filler lines.
- The `<template id="notes">` content is in plain English, for Juanxi. Structure it as `<div class="cols">` with 3–4 blocks:
  `<div><h3>Problems today</h3><ul>…</ul></div>`, `<div><h3>What this design changes</h3><ul>…</ul></div>` (number items ①②③ matching `.hint-dot` markers placed in the UI: `<span class="hint-dot" aria-hidden="true">1</span>`), `<div><h3>Decisions for Juanxi</h3><ul>…</ul></div>`, optionally `<div><h3>Engineering impact</h3><ul>…</ul></div>`. Keep each bullet one or two lines.

## Quality bar
- It must really work: every visible control does something sensible in memory (toggle, edit, add, delete, drag where specified, undo via `K.toast(msg, undo)`). State lives in JS objects; render with template strings + `K.esc` for any user-typed text. No network, no external libraries, no fonts beyond the kit, no emoji (use `K.icon`).
- Look like the real app: use kit classes (`card`, `sec`, `sec-head`, `lede`, `btn`, `btn primary`, `seg`, `sw`, `chip`, `rows`/`srow`, `tbl`, `drawer`, `modal`, `pill`, `callout`, `affects`). Colours only via CSS variables from kit.css, so light and dark both work.
- Accessible: real `<button>`/`<input>`/`<label>`, `aria-pressed` on toggles, `aria-label` on icon-only buttons, visible focus, 32–44px targets.
- Responsive: works at 1280px and at 400px wide with no sideways page scroll (wide tables in `.tbl-wrap`).
- Fewer buttons than today, a clear starting point, nothing that needs a paragraph to understand. The owner's main complaint is clutter and not knowing what affects what. Where a setting affects other screens, show it with `<span class="affects"><b>Shows on</b><span>Handover step 2</span></span>`.
- Length: roughly 350–750 lines.

## Check once, then stop
Use Playwright (pre-installed; `require('playwright')`, `chromium.launch()`, run node from the scratchpad dir) to load `file://…/index.html` at 1280×900 and 400×860, collect console errors, take one screenshot each (save under the folder as `shot-desktop.png`, `shot-phone.png`), click two or three main controls to confirm they work. Fix real breakage, then stop. Do NOT touch the git repository, do not publish anything.

## Report back
A short English summary (≤200 words): what the prototype shows, the interactions that work, anything you could not do.
