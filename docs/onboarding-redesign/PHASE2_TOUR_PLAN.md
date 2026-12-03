# Onboarding phase 2: the guided tour, the first event and automatic reminders (deferred)

**Status:** planned, not started. **Decision (Juanxi, 2026-12-02):** phase 2 is built only after Platypus moves to the server (real accounts and server storage). Phase 1, the president's setup (flow version `ob-7`), is built on `fix/batch1-pre-study-fixes` (PR #21); see the December 2, 2026 entry in `docs/PROGRESS.md`. This file records what phase 2 is meant to do so the work can start without re-deciding it. Recheck it against the code and the server design before starting: anything here that names a file or function was true on 2026-12-02.

## 1. Why it waits for the server

Phase 2 depends on things the browser-only demo cannot provide honestly:

- **Per-person state that follows the person.** "Has this officer seen the tour?" and "which tour stops are done?" belong to the account, not to one browser. In the demo they would reset on Reset demo, on another device, and for every officer previewed in the same browser.
- **Real officers.** The tour and the reminder example are about the president's actual officers. Today standard officers start with empty seats and officers only "join" inside the same browser.
- **Real sending.** The automatic-reminder example is meant to build trust in sending automatically. Showing it before anything can really be sent (the demo's `sendMode` stays `review` and nothing leaves the browser) would promise something the product does not do yet.
- **Shared templates.** The 5–6 built-in event templates should be maintained centrally and versioned, not copied into each browser's saved data.

## 2. What phase 2 does (agreed so far)

It starts from the phase 1 Ready screen (`src/onboarding/founder/Ready.tsx`). Its "Go to Reminders" button becomes **Start the tour**, and a quiet "Skip the tour" ends the walkthrough as today.

### 2.1 Spotlight tour (option B, chosen 2026-12-02)

- A spotlight moves smoothly from stop to stop, with one short sentence per stop. Order: **Reminders** (the three lights) → **Plan** (Events and Tasks) → **Team** (Meeting time, Cheers) → **Playbook** (Experience and Handoff) → **Ask** (the right-hand panel). Officers get a shorter tour with 4 stops.
- It can be skipped at any stop. It can be replayed from Settings (a "Replay the tour" control next to the existing replay links).
- Library: **driver.js** (MIT, about 17 KB minified, maintained in late 2026), loaded only when the tour starts so it stays out of the entry bundle (515,709 of 550,000 bytes on 2026-12-02). Not Shepherd.js or Intro.js (paid for commercial use). Alternatives considered: React Joyride (MIT), Reactour (MIT, unmaintained since May 2025).
- Stops are anchored to stable `data-tour="…"` attributes on the page elements, not to CSS classes, with a test per stop so a page redesign cannot silently break the tour.
- Motion follows `docs/DESIGN_TOKENS.md`: transform and opacity only, motion tokens only, plain switches under Reduce Motion. The phase 1 preview of this motion is the "phase 2 preview" block in the design page (https://claude.ai/artifact/M2FraWcBM2ycgRBMXzcx4G).
- The copy follows Juanxi's rule from phase 1: no filler lines; one sentence per stop.

### 2.2 First event from a template

- The president plans the club's first event during the tour, at the Plan stop, starting from one of the team's **5–6 built-in event templates** (to be written; the president can edit a template later in Settings → Workflow).
- This is where the "days early" choice (club deadline before the school deadline) returns. It left setup with the first event.
- Reuse what exists: the one-sentence planner and its step chain (`src/onboarding/founder/FirstEvent.tsx`, `src/onboarding/founder/firstEvent/`, kept unused since `ob-7`, with unit tests in `src/test/onboardingFirstEvent.test.ts`), and the template library (`src/data/workflowTemplates.ts`). Dates come only from the deterministic rule engine, as everywhere else.
- Planning stays optional: the tour must work for a president who skips it.

### 2.3 The automatic-reminder example

- New clubs from setup already send reminders automatically (`reminderMode: "auto_email"`, Juanxi 2026-12-02, replacing the S2 default for setup). Phase 2 shows the president **exactly what an officer receives and when** (a rendered example email with the club's own task, the quiet hours, the cap per task), so the president is confident keeping it automatic. The president can switch to a review mode right there; the choice is the same setting as Settings → Club.
- Known behaviour to design around: because sending is automatic, everything due is sent the moment the club is created, so "Needs you now" has no review drafts on day one. Decide whether the first automatic send should wait until the tour's example has been shown.

## 3. Open questions for Juanxi

1. Does the officer tour run on an officer's first sign-in, or after they finish the member setup?
2. Should the first automatic reminders wait until the president has seen the example (or for a fixed delay after setup)?
3. The content of the 5–6 built-in event templates, and who maintains them.
4. Should the tour stops also appear later as a checklist (for example in the Reminders header) for stops the president skipped?
5. Does a president who joins an existing club (a handover, not a new club) see the tour?

## 4. What has to change in data and records

- **Per-person tour state:** when each person saw or skipped the tour and which stops they finished, stored with the account on the server. No new field goes into the browser-only `DemoState` for this.
- **Templates:** built-in templates served centrally and versioned; a club's copy keeps its version (the existing `WorkflowTemplate` versions model).
- **Research record:** a new flow version (`ob-8`) with tour step IDs (one per stop, plus `tour.skip` and `tour.replay`), recorded the same way as setup steps. If the first event returns inside the tour, `firstEventChoice` should read it again (see `firstEventStep` in `src/lib/onboardingRecord.ts`). Update `docs/PHASE3_DATA_DICTIONARY.md`, and keep the rule that no typed text is recorded.
- **Study boundaries stay:** fictional data only, nothing sent to AI from the tour, and the walkthrough switch (`VITE_ONBOARDING_WALKTHROUGH`) stays off by default until Juanxi decides otherwise.

## 5. Acceptance outline

- From Ready, Start the tour visits every stop in order on desktop and phone, with the spotlight on the right element; Skip at any stop ends cleanly; Replay from Settings works.
- The first event can be planned from a built-in template inside the tour, and skipped.
- The reminder example matches what is really sent.
- Entry bundle stays under 550,000 bytes; no accessibility violations (light and dark); no sideways scroll; Reduce Motion respected.
- Browser tests per stop; the research export carries the `ob-8` steps.
