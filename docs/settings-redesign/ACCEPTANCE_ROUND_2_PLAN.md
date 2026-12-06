# Preview 24 acceptance round 2

**For Juanxi's review.** This plan records the December 6, 2026 feedback and proposes implementation and acceptance criteria. Product implementation starts after Juanxi approves the plan and the decisions below. The reviewed Preview 24 and work branch both pointed to `ef40e2f3c305651824578c52bed24f78276a0f51`. The screenshot shows the current Teams popover and is a visual reference. [Preview 24 source and checks](https://github.com/juanxiwu2005/platypus-officer-hub/pull/24/checks)

### Approved scope (December 6, 2026)

Juanxi approved D1–D8 with these additions. D3 covers the current modules. D4 supports one to three days, with each event day available as a fixed deadline group. D7 counts personal latest-start reminder delays in calendar days across weekends and holidays and shows the resulting date in the chart. The planning margin and the reminder delay stay separate. Preview 24 can be updated after independent review and passing tests.

## 1. Start here and Onboarding

### S1. Give the president a post-handover checklist

**Feedback.** The checklist in Start here could be the president's own workflow after confirming handoff. Club Profile passed this review.

**Current behavior.** [StartHere](../../src/components/settings/StartHere.tsx) derives a setup path from club settings and calendar state. It has no handover trigger or explicit completion record. [Handoff](../../src/data/handoff.ts) finishes one role at a time and can change who is currently president.

**Proposal.**

- Use Start here for a compact post-handover review. Reuse the setup destinations as actionable rows where they help. Suggested checks are club profile, outgoing and incoming roles, team leads, permissions, the event workflow, and reminder settings. Reviewing Club Profile links to the existing page.
- Show actionable items to the current holder of the President role after the round's completion. Use the existing handover confirmation as the trigger and bind the checklist to its round ID. A vice president acting as handover lead can finish the handover through the already authorized flow. The resulting president sees the follow-up checklist if the presidency changed.
- Keep this checklist separate from the incoming officer's one-on-one checklist and the gates that confirm a handover. Keep a lightweight setup or navigation entry for a club with no completed round. Preserve older completed rounds and keep actions idempotent across retries and reloads.
- If explicit checkmarks are saved, enforce current-president writes in the shared reducer and server, and exclude the private checklist state from other officers' server responses and exports. Keep the default checklist free of personal notes. Confirm the trigger and audience in D1 before defining the stored state.

**Accept when.** Pending handovers do not activate the follow-up. Confirming once produces one checklist with correct links. Its state survives reload and account changes, with access moving to the legitimate current president. The other four cases to test are a partially completed season, a previously completed season, a repeat confirmation, and a signed-in non-president. Club Profile and the one-on-one remain usable through their existing paths.

### O1. Show the whole handover in Onboarding

**Feedback.** The president needs to see the whole flow and preview fixed steps. Assigning the next officer should open Playbook's Handoff view. The current checklist itself works.

**Current behavior.** [OnboardingSettings](../../src/components/settings/OnboardingSettings.tsx) shows readings and a one-on-one checklist. The actual contract in [handoverSteps](../../src/lib/handoverSteps.ts) has five steps, and Playbook links to [the Handoff board](../../src/pages/Handoff.tsx).

| Step | Compact row and disclosure |
| --- | --- |
| 1. Name the next officer | Show who acts, with an **Open Handoff** link to Playbook → Handoff. Link to the role page if a role is already in context. Assignment happens on that page. |
| 2. Read the documents | Open the existing Handover readings list. Officers with edit access can manage it here. |
| 3. Flip the rule cards | Preview what the next officer sees and link to the current Rules study surface. The preview never completes a card for anyone. |
| 4. One-on-one | Open the existing editable checklist for authorized viewers. Its current grouping, sort, simulated checkmarks, save, and undo stay in use. Include a short preview of which two people confirm the meeting. |
| 5. Confirm the handover | Preview the confirmation and who acts, then link to the actual handover. The president's follow-up is a separate workflow in Start here. |

Use one compact ordered list and accessible disclosure buttons or links. Read-only steps can expand and be used with keyboard or touch. The two editable sections retain their existing permission and save behavior. Derive names and order from the real handover steps so both screens stay in sync. Keep older Onboarding URLs working.

**Accept when.** All five steps are visible on desktop and phone. Step 1 reaches the actual board, fixed previews leave all real progress unchanged, and an authorized user can still edit readings and the checklist. Run both current-officer and read-only scenarios through the real Handoff routes.

## 2. People & teams and Permissions

### P1. Connect the organization chart to its roles

**Feedback and cause.** The chart should visibly link to each corresponding role or person. In [teamOrgChart](../../src/engine/teamOrgChart.ts) the path coordinates already end at the cards. In [chart styles](../../src/styles/fb-11-roles-teams.css) the opaque team zones sit above the line layer and can hide the ends.

**Proposal.** Layer team backgrounds below a pointer-inert connector SVG, with team labels, controls and role cards above the SVG. Align connector endpoints with visible card edges, reserve space where a team heading would cross a path, and make the selected role's incoming link easier to follow. Keep the advisor line visually distinct. Test actual coordinates and visual attachment with long wrapped names, multiple levels, pan/scroll, zoom, dark mode and the side panel open.

### P2. Lock the President's team and label vice presidents

**Feedback.** Remove President reassignment because it can leave a team or its routing without its intended lead. Vice presidents may change teams, and should be recognizable. Officer and president setup need a later review.

**Proposal.**

- Remove every President team move affordance. Cover dragged cards, their team menu, role Details, and adding or removing a role from Team Details. Enforce the same invariant on the shared save and delete-team paths in [workflowTeamSettings](../../src/data/workflowTeamSettings.ts) and [Settings reducer](../../src/data/settings.ts). A membership change and an actual office handover are separate operations.
- Freeze the current valid team binding by stable team ID, regardless of name. Preserve old valid placements. A team holding the President role may be renamed or recolored. Guard a delete or move flow that would lose the binding. Identify records with missing or inconsistent bindings and propose a narrow repair based on known leadership IDs. Review the impact before any bulk correction.
- Show a **Vice president** badge based on the actual designation. Use it in the org chart, directory and role Details, and under the relevant permission column heading. Keep it distinct from **Team lead**. Custom titles keep their meaning, and vice presidents can still be moved.
- Record founder/president setup and officer invite/setup as a later design and walkthrough pass. Review both end to end with fictional data, covering account/seat assignment, leadership and team lead defaults, and handover links. The current round covers entry points and role protections.

**Accept when.** The President cannot move by any UI path or by submitting the legacy move/save payload. Attempts to remove the protected current team are explained. Handoff still updates the legitimate holder and the existing role retains its team. A renamed vice president is marked correctly and can move teams. Team membership alone neither vacates a role nor changes who holds the presidency in the club record.

### P3. Make team-lead assignment explicit

**Current behavior.** The team model already has `leadRoleId`. [Team Details](../../src/components/settings/RolesTeams.tsx) can set it and [teamOwner](../../src/components/workflowBuilder/teamOwner.ts) uses it for newly authored tasks. Event creation and live flow edits also have per-event information, through paths such as [workflowTemplates](../../src/data/workflowTemplates.ts) and [runFlow](../../src/data/runFlow.ts). An older step with an explicit owner may look identical to one created from a default.

**Proposal.** Put a clearly labelled **Team lead** field in Team Details and show the assigned role and current holder. Use one owner-resolution policy. New tasks that use the team default follow a valid lead. New live-event tasks prefer the event's selected and still eligible lead, then the club lead. With no staffed lead, use the documented fallback to the first eligible staffed role in that team, or leave the task unassigned if none is available. Give a short explanation when the fallback applies. Preserve explicit and live assignments. If future tasks on a published template should follow changes to the club lead, persist a distinct team-default choice for new or explicitly converted tasks. Do not infer that a saved owner was a default merely because it matches the current lead.

**Accept when.** Cover an active lead, empty lead seat, a team with no eligible officer, a manual owner matching the old default, a changed club lead, an event-specific lead, and an event created from an older template version. Existing live tasks preserve their assignees. A newly created task resolves the expected owner.

### R1. Make permission cells binary and easier to read

**Feedback.** Remove the dash state, align control and role headings, lead with the module name, and make the president/vice president information clear. Remove general policy sentences that do not help the user act.

**Current behavior.** [PermissionsSettings](../../src/components/settings/PermissionsSettings.tsx) renders a mixed checkbox for partly granted bundles. [Capabilities](../../src/data/capabilities.ts) still holds individual stored rights so older grants can be partial.

**Proposal.**

- Use native checked or empty boxes aligned on the same center line as the role heading. Keep sticky module labels and internal horizontal scrolling. Test the alignment after long names wrap and after scrolling with Details open. Use **Events: ...**, **Funding: ...**, **Event workflows and reminders: ...**, **Club settings: ...**, **Playbook: ...**, **Ask: ...**. Start each row with the module name, then keep one short capability description and relevant links.
- Checked means the seat holds the whole bundle. For historical partial grants, keep the cell binary and provide an accessible **Review existing grants** action for that seat and module. The action shows the exact rights already held, then offers **Grant full set**, **Remove existing grants**, or **Cancel**. Avoid a dash, silent upgrades, or any requirement to grant more just to revoke existing rights. Keep the separate role-specific grants until the user explicitly acts on that cell. Confirm this display/transition in D3.
- Label the President column with its fixed state and add **Vice president** under designated roles regardless of custom title. Replace the vague footer with a compact functional line such as **Only the president can change permissions** where it helps. Vice presidents show clearly as editable permission recipients. Keep the reset action compact and visible when real overrides exist.
- Remove the quoted current-officer preference and role-inheritance sentences. Review every Settings tab for repeated labels, hidden-state rules left over from old navigation and explanations already made obvious by the control. Keep text that explains risks, eligibility, delayed changes, read-only access, or what will change on confirmation.

**Accept when.** Partial grants survive reload and an unrelated permission save exactly as authorized. Cancel preserves them. Both grant/revoke paths work and undo restores the original grant set. DOM and screen reader expose no mixed state. Check centered columns, 32 px interaction targets, visual placement, role labels, reset, and non-president/server authorization.

## 3. Event workflows

### W1. Teams multi-select and toolbar

**Feedback.** Replace the tall checkbox popup from the screenshot with compact team controls, designed to accommodate many differently named teams. The top of the page is crowded and Undo belongs on the right.

**Proposal.**

- Reuse the app's existing toggle-chip pattern and the same team colors and check icon used elsewhere. For a short list, use wrapping, color-labelled pills. For a long list, show the selected names that fit, an accessible count or **More teams** button, and a bounded popup with a search field for long lists. Provide **All teams** and clear-selection behavior. Keep a checkmark or selected state as well as color. On phones the control wraps or opens a bounded panel and never widens the document. Preserve one filter across Milestones and Lanes.
- Organize controls into two rows. The template row holds the template switcher, a template management menu for New/Duplicate and Versions, and the primary Save version action when relevant. The canvas row holds views, teams and event length on the left. Put **Add** and **Undo** on the right. Put Paste tasks, Deadline group and Full check in Add. Remove the duplicate event-day command once the length control exposes it. Keep the local + Task where it saves clicks. Reuse the same order for the single-event copy, with only its applicable controls.
- Preserve tab order, Escape/focus return, selected team IDs through view switches, and stable header positions while Details opens. Use [Design Tokens §12.5](../DESIGN_TOKENS.md#125-toggle-chips-since-2026-11-28) and the shared team tone rules. Keep long team names readable inside the control.

### W2. Deadline groups, two-day events and deletion

**Current behavior.** In [deadlineGroups](../../src/engine/deadlineGroups.ts), grouping dates are based on Day 1. The grouped renderers only enumerate authored groups, so the stored second day can be invisible. The number chip opens Details. The current delete action accepts only empty non-event-day groups.

**Proposal.**

- Show **Event day** for one day, and fixed **Day 1** and **Day 2** positions for two days in both Milestones and Lanes. Keep chronological ordering and the correct offset for Day 2. Render groups resolving to the same date at one visible position and keep their distinct bindings available in Details. A same-day collision does not merge data. Switching back to one day must explicitly resolve any tasks or groups using Day 2 before committing.
- Reuse one effective-group resolver for rendering, picking and dropping, adding and pasting tasks, validation and deletion. Distinguish authored-group limits from the fixed event-day positions and preserve existing nonconsecutive Day 2 offsets where valid.
- The new-group form should ask only **Before the event** or **After the event**, then a number of days. Before counts from Day 1. After counts from the last day. Show a short resolved example when it helps. Day 1 and Day 2 are already available as built-in positions. Legacy groups keep their existing Day-1-relative dates. An approved change to a group's anchor is explicit and previews the old and new date. Confirm this default in D4.
- Make the green line, heading and empty group background open Details. Give the group one real keyboard target and preserve the independent task buttons, team block controls, Add controls, and drag targets. In Lanes use a generous header/column activation area without taking over task interactions.
- Confirm deletion of an empty group by name. If a group has tasks, require an existing destination and preview the task count and date changes before deleting it. Keep task IDs, owners, conditions and links, and preserve school-rule dates. Exclude the built-in event-day positions from deletion. Perform move-and-delete atomically as one undoable operation and explain any refusal. Confirm the non-destructive policy in D4.

**Accept when.** Both views visibly respond to switching 1 day and 2 days. Test old T+1 groups, same-date collisions, post-event dates relative to the last day, undo, and a one-day form with no extra fields. Check group hit areas with keyboard, mouse and touch, and confirm that task buttons do their own action. Test empty/occupied deletion, cancelling, locked school tasks, refusal, reload, and editing one live event without rewriting its template or any other event.

### W3. Conditions that are easy to author and appear in the event form

**Current behavior.** [MilestoneDetails](../../src/components/workflowBuilder/MilestoneDetails.tsx) exposes independent conditions and step type. [Event questions](../../src/engine/eventQuestions.ts) already generates form questions from used conditions, including shared yes/no questions. Older predicates can combine, and fixed school steps can ignore a newly added condition by design. [The event form](../../src/components/rail/PlanForm.tsx) must keep answers scoped to a selected template and version. Different templates can currently reuse the same local question ID.

**Proposal.**

1. Show one readable field in task Details, **When this task applies**, with **Always** or a selected question/answer. Place it beside the task type and description in a coherent group. The default action for new users is Always. Where a choice actually changes the situation-based type, update both representations in one action. Preserve older combined predicates until the editor deliberately replaces them. Show fixed school requirements as a clearly labelled read-only rule.
2. Start by reusing an existing question or standard event option. If none fits, **Add question** opens an inline edit in Details for one short yes/no question. A simple **Yes** is the default match, with more advanced choices only if useful. Show a sample of how the resulting field will look in the event form. A question already answered in the standard form must not reappear as a duplicate.
3. From the same editor, rename/reword, reassign or remove a question. Keep IDs through renames. Show which tasks use a shared question. Removing a used question requires choosing a replacement or explicitly changing each affected task to Always, followed by one commit and Undo. Prefer Details or an inline panel so people can refer to the canvas. On a narrow phone a full-height sheet is acceptable if it carries the necessary task context. Avoid blocking a required comparison elsewhere in the editor.
4. Publish changes as a new version before they affect new forms. The new-event form displays only questions used by its selected version and scopes answers to that template/version, including switching between templates with the same local question IDs. Preview the question, create two sample events with opposite answers, and verify tasks are included as expected. Legacy event and workflow versions remain readable.
5. A saved event copy should display the condition and its saved answer in the current event's editor. Recommend editing question definitions in the template editor and editing answers in the draft event form for this round. Changing already-created task sets from a running event requires a separate impact review. Confirm this scope in D5.

**Accept when.** Create, rename and re-use a question from the task's context. Add and remove a use, cancel changes, and verify that protected or combined legacy rules are truthful. Test template switching, edited question text, two opposite saved answers, reopen/reload, team assignment, one- and two-day events, and a live event whose older answers and completed tasks stay intact.

### W4. Show lane continuity without implying prerequisites

**Feedback and cause.** Current paths in [laneLayout](../../src/components/workflowBuilder/laneLayout.ts) join the top dot in each occupied column and may draw no continuing path for a lane with a single occupied cell. That makes the President's Full check look like a process endpoint.

**Proposal.** Use one subdued continuous guide per visible team with short stack connectors where a date contains several tasks. Route behind the task hit areas. Use solid and quiet/empty stretches to distinguish where tasks exist, and skip directional arrows or one line per task. Render a lane with one task or no task as a lane. Make **Full check** an ordinary labelled marker, and separate any real end-of-event marker. Audit whether the apparent end is a layout artifact or a genuinely filtered/empty set. Do not manufacture downstream tasks. Do not derive dependencies or timing from these guides.

**Accept when.** Lanes remain traceable with no, one or multiple tasks on a date. Full check cannot imply that the president's work or an event is finished. Color and line thickness remain clear in both themes at common zoom levels, and all task drag/click, filtering and mobile scrolling still work. Existing prerequisite history and school dates survive opening and saving.

## 4. Reminders and the dates behind them

### M1. One switch, a clear confirmation, and a server delay

**Feedback.** A pill-shaped switch should mean automatic sending when on and sending by the user when off. Use a full-screen warning with a red action button and a hidden 30-second protection window.

**Current behavior.** [Reminder Settings](../../src/components/settings/ReminderSettings.tsx) uses two radio choices. The browser can record automatic simulations while the app is open. The server advances the club date during authenticated traffic. Neither path currently supplies a guaranteed wall-clock mail worker or live mail delivery. The current normalization folds legacy review modes into one review-then-record behavior. See [automatic reminders](../../src/reminders/useAutomaticReminders.ts), [reminder defaults](../../src/data/settingsDefaults.ts) and [server core](../../src/server/core.ts).

**Proposal.**

- Label the shared switch **Send reminders automatically**. Off means a person sends the message. Offer **Copy draft** or **Open email draft** from the existing manual review flow. Opening or copying a draft is not delivery. If manual tracking is needed, use an explicit **Mark as sent** action, distinct from delivery status. Keep old drafts and records readable.
- Turning on opens a full-screen accessible confirmation. Name the consequence in a sentence, make the red action **Turn on automatic sending**, and provide **Cancel** with initial focus. Escape and Cancel return to the previous mode. Turning off stops queued automatic work immediately and restores manual controls. Use environment-accurate wording. Preview 24 labels automatic records as simulations.
- The authenticated server stamps the accepted confirmation time and the earliest eligible time 30 seconds later. Persist that state with a generation for the specific activation. Every automatic-processing path checks the server clock, current mode, generation and task eligibility before it writes. Turning off invalidates the pending activation. Turning on again starts a new one. Do not use a browser timer or a sleeping request as the authority. There is no countdown in the UI.
- Migrate legacy modes explicitly. Keep an existing automatic setting's simulated behavior and durable history. Review-mode clubs enter the new manual mode. Preserve an open unsent draft during a mode change where possible. The current in-memory draft does not survive reload. Preserve recorded approvals as approvals. Keep the browser demo deterministic with an injected clock.
- **Preview acceptance scope.** Verify the server guard and simulations even if the user reloads, logs in elsewhere or closes a tab before the next eligible request. A guarantee of background execution with every browser closed requires a separately approved preview worker and test-club scope. Netlify's native scheduled functions do not run automatically on Deploy Previews. Real email also needs a separate transport, verified sender/recipients and a release approval. [Netlify scheduled function limits](https://docs.netlify.com/build/functions/scheduled-functions/#limitations)

**Accept when.** Cancel writes nothing. A direct automatic submission to the server fails through 29.999 seconds and is eligible at 30 seconds. Test stale generations, two tabs, reload, concurrent writes with version checks, retries, off/on again, failed saves, clock drift, and a task completed during the window. Manual drafts never auto-send. Preview tests create zero external mail. Test read-only access and existing reminder history.

### M2. An editable weekday timeline

**Feedback.** The example should use Monday through Sunday labels with a consistent visual style. Users should be able to add, remove and drag reminder nodes. Use First reminder, Second reminder and later names. Hide the recovery and stage-specific graphics.

**Proposal.**

- Use a Monday–Sunday axis without month names. Repeated weekdays can be grouped under a compact week marker when the example spans more than one week. Show a single visual style for configured nodes and a distinct indicator for the deadline. State the rule in each node's accessible label and editable row, such as **Second reminder · 3 days before due**. Number by resolved order in the preview. Give the nodes stable stored IDs independently of display numbers.
- Provide **Add reminder** and a short anchor menu. Support task creation, latest start, days before due, due day if unfinished, and days after due if overdue. Keep a companion row with a numeric offset, remove action, and keyboard adjustments. Dragging converts the position in the example into the rule's relative offset. Show an undo or cancel path and keep touch scrolling usable.
- Use the same pure resolver for the preview and the real planner. Keep sending limits, recipient eligibility, uncompleted-task guards and manual records. Let authors add/remove rules independently of the number that can be delivered under those limits. Use one dedicated latest-start rule with stable deduplication. If a new reminder has a genuinely different rule, it needs its own ID.
- A true **When the task is created** rule needs a creation date that remains stable when a task changes owners. `assignedOn` can change during handoff or reassignment. If approval includes this anchor, add optional creation provenance at normal creation entry points, recover it for legacy tasks only where reliable, and skip that rule for records whose creation day is unknown. Alternatively label that rule **When assigned** and use its existing meaning.
- Hide the recovery and internal monitoring graphics. Any existing private follow-up, risk calculation and delivery records continue under their prior rules. Separate the old `taskDueDays` new-task default from the reminder plan before changing the timeline, so editing reminders cannot accidentally change the default deadline on a new standalone task.

**Accept when.** Add, drag, keyboard move, delete and undo nodes from every anchor. Compare the displayed weekday with the planner's actual date. Test weekend and holiday boundaries, a multiweek example, reordered and equal-day nodes, completed tasks, missing legacy creation dates, and the daily/recipient limits. Preview and real logic use the same resolver.

### M3. One visible due date, a separate buffer and one late reminder boundary

**Feedback.** The president's chosen deadline should be the date people see. Place the buffer above the reminder nodes and make overdue behavior simple.

**Proposal.**

- Show one working **Due date** in Schedule, task Details and Reminders. In the president's controls, explain that this is the deadline the president sets. An explicit task date and an inherited workflow date follow the same display rule. Keep school-rule constraints internally and surface the reason when a selected date violates a rule or a task is already in conflict with a school deadline.
- Label the separate top-level control **Planning buffer**, with a short dynamic example such as **Due Friday · aim to finish Wednesday**. The buffer sets an earlier internal planning target. Due status, overdue scheduling and each reminder rule continue to read the actual due date. Keep the default lead time for newly created tasks separate from both the buffer and reminder offsets. Before replacing old club/official fields, specify the operative date for existing fixed, workflow-relative, linked, and school-protected tasks. Retain the original data for audit and compatibility.
- Schedule overdue reminders strictly after the operative due date and only for unfinished tasks. Optional reminders before and on the due date remain independent of the buffer. A task becomes overdue from the final date even if a planning target was missed. Confirm the buffer and holiday semantics in D7.

**Accept when.** A Friday due date and two working days of buffer produce the expected earlier target, a Friday deadline and an overdue reminder after Friday. A compressed start or missing planning window cannot mark a task overdue before its actual due date. Check old edited tasks, linked tasks, ASU-locked tasks already at risk, empty dates, a device clock in a different zone from the club and reopening old reminders. One date vocabulary is used across Settings, preview and receiving surfaces.

## 5. Playbook Settings, About Me and Schedule

### B1. Put Tips to the right and show actual reports

**Feedback.** Tips takes too much space. A Report Problem submission was missing from Settings. Use a red signal on Settings entry and its Playbook tab when there is something to review.

**Current behavior.** [Playbook Detail](../../src/components/playbook/PlaybookDetail.tsx) writes its reports to `state.playbook.reports`. [Playbook Settings](../../src/components/settings/PlaybookSettings.tsx) reads the generic Ask feedback collection. This explains how a saved Playbook report can fail to appear in Settings.

**Proposal.**

- Keep the report queue as the main content. Put the Tips switch in a compact right-side area on desktop and stack it on narrower screens. Preserve the existing gate for changing Playbook settings and let reviewers who are not the president review the queue.
- Read the Playbook report source directly. Show the current answer, reason, and open destination. Keep generic Ask feedback identifiable if it remains in this Settings area. Have Report Problem confirm after the save succeeds and keep the form available if it fails. Persist review status with stable IDs and compatible optional metadata. Protect review actions with `reports.review` in browser and server. Preserve report history and deduplication.
- Derive both red dots from the same authorized unresolved-review count. Render them in the Settings entry, including its mobile location, and the Playbook tab. Give the signal a screen-reader label and clear it after the last report is explicitly reviewed. Visiting a page does not review a submission. Limit review affordances and counters to eligible viewers.
- Identify club content and school content separately. Preserve school answers as read-only. Use recorded-only copy until a receiving path is confirmed. Agree on who handles those reports in D6. If review metadata becomes private, project it out of unauthorized responses and restrict the review surface.

**Accept when.** Submit a Playbook problem, reload, and see that same report plus both indicators as an eligible reviewer. Check multiple reviewers, an officer without review access, duplicate report behavior, failed saves, clearing the last report, and separate handling of school and Ask reports. The Tips switch remains compact and operable on phone and keyboard.

### A1. Put About Me first and reuse People data

**Feedback.** Personal information should be first. Calendar sync is one preference and should sit lower in the page. Name, email, phone and ASU ID should reflect in People & teams. Appearance can be one dropdown.

**Proposal.**

- Keep the existing Settings route ID and put **About Me** first inside it. Use one short section for name, email, phone and ASU ID. Arrange the remaining sections as Schedule, Calendar sync, Appearance and Data. If the intention is to rename the Settings tab itself, update the visible label and internal links while keeping the route stable. Confirm the preferred wording in D8.
- About Me and the officer directory already read the same person record through [MySettings](../../src/components/settings/MySettings.tsx) and [Settings saves](../../src/data/settings.ts). Avoid a second person record. Save only changed fields against the latest saved person, so an edit from another session to an unrelated field is retained. Preserve existing access rules and field validation. If only given name is editable, preserve the rest of the name and avoid guessing how a multiword name is split. The recommended default is the existing full-name field with one authoritative value.
- Move Calendar sync below Schedule and preserve its privacy and save behavior. Replace appearance cards with one labelled native select aligned to the right on desktop and wrapped on narrow screens. Reuse current choices and browser-local storage, including failure feedback. Existing calendar connections and appearance choices migrate without a user action.

**Accept when.** On the same account, save each field in About Me and see it in People & teams. Save a permitted directory change and see it in About Me. Test two sessions editing different fields, read-only officers, validation failures, current/private calendar access, and light/dark/system changes through reload.

### A2. Align Schedule and reminder timing, without duplicate latest-start mail

**Feedback.** Use the same language and timing in Schedule and Reminders. If the latest start is Friday and the user adds one day, send the latest-start reminder once on the resulting day. Remove the handoff-retention control.

**Current behavior.** The [schedule engine](../../src/engine/schedule.ts) subtracts personal extra days from the latest start. It gives the officer planning margin before a deadline and can affect forecasts. [Reminder facts](../../src/reminders/facts.ts) and [the reminder engine](../../src/reminders/engine.ts) can combine latest start with a legacy deadline offset. They already have some semantic deduplication separate from date-keyed candidate freshness. The Friday example describes delaying a reminder.

**Proposal.**

- Present a clear **Latest-start reminder delay** in Schedule and use the same term in Reminders. Apply it only to the reminder date. The reminder derives from the canonical latest start plus the approved personal delay, with one message on the resulting date. Preserve existing planning margin settings until a different scheduling behavior is explicitly chosen. If both controls are visible, label the existing planning control **Personal planning margin** and show at most one short explanatory example per control.
- Default the personal delay to zero. D7 proposes calendar-day offsets, so Friday plus one day becomes Saturday when Saturday reminders are permitted. A working-day rule would move it to the next eligible working day. Use the agreed club calendar and the final due date. When a start reminder and due-day reminder land on the same day, the due reminder takes priority and consumes that assignment's latest-start reminder. Omit a delayed start reminder that would only arrive after its due date.
- Keep the date in invalidation/freshness logic and maintain one stable delivery identity based on task, owner assignment and reminder category. Before sending, invalidate old candidates after a preference, schedule or rule change. After the reminder has been recorded or delivered, another date change does not create a second latest-start reminder for that same assignment. A legitimate reassignment starts its own lifecycle. Preserve existing valid reminders and update affected pending items consistently across clients.
- Remove **Keep my extra days when I hand off** from About Me. Personal settings stay with a person, and the incoming officer controls their own settings. Keep saved history. Confirm whether existing outgoing retention choices remain honored or all future handoffs apply the same default in D8.

**Accept when.** Start with Friday and a one-day delay, then prove exactly one eligible latest-start reminder on the selected new day. Test a change before and after recording, shared club edits, due-date shifts, reminders coinciding on the same day, concurrent browser/server actions, opt-out, reassignment, and takeover by a new officer. Show the matching date and wording from both Settings areas.

## 6. Decisions for Juanxi's approval

| ID | Decision | Recommended starting point |
| --- | --- | --- |
| D1 | When and for whom the president checklist activates | One checklist per completed club handover round, for the current President after any transfer. An individual officer's earlier confirmation does not trigger it. |
| D2 | President team and lead fallback | Freeze the existing valid President team by ID. Review inconsistent records individually. Prefer the event-specific eligible lead for new event-copy tasks, then the club lead, then a staffed team role. Existing explicit owners remain assigned. |
| D3 | Historical partial permissions | Keep historic component grants. Use an empty binary box plus an explicit review action until the president grants or revokes the entire bundle. |
| D4 | Two-day anchors and group deletion | New before groups count from Day 1. New after groups count from the last day. Older anchors keep their dates. Deleting an occupied group requires moving its tasks after reviewing the changes. |
| D5 | Condition editing on a live event | Edit definitions from the template task editor and draft answers in the event form. Show saved conditions and answers on live events. Require a separate decision before retroactively adding or removing live tasks. |
| D6 | Preview delivery and report destinations | Simulate automatic mail with the server delay and provide a human-send draft when off. Verify closed-tab background processing only if a separate preview worker is approved. Review club Playbook reports in Settings and confirm the school-report destination before claiming external delivery. |
| D7 | Visible due, buffer and personal timing | Use one visible due date, preserve school constraints internally, and apply the planning buffer in working days. Keep personal planning margin separate from reminder delay. Recommend calendar-day offsets on the club date. Confirm Friday-to-Saturday versus Friday-to-next-working-day and holiday handling. |
| D8 | About Me label and saved handoff preferences | Rename the first section to About Me and keep the current Settings tab/URL compatible. Use full name. Remove the retention control and keep already saved historical choices unless asked to clear them. |

## 7. Worktrees, review and release gates

After approval, pin the latest Preview 24 head, compare it with the work branch, and confirm any intervening changes. Develop on isolated worktrees from one agreed baseline. Use English for repository changes and fictional test clubs. Protect credentials and participant data.

| Worktree | Scope and ownership |
| --- | --- |
| Handover and Settings shell | Start here, Onboarding previews, route links, Settings navigation and shared copy review. Coordinate review-indicator integration with the Playbook worktree. |
| People and Permissions | Connectors, President guard, VP indicator, team-lead controls, binary permission grid and legacy-grant handling. Publish the lead-resolution behavior for Workflow and the reminder worktree before integration. |
| Workflow | Multi-select and toolbar, shared calendar/group operations, task condition controls and event form, lane continuity, template versus live-event state. |
| Reminders and Schedule | Mode contract and server delay, workflow-safe rule data, shared date resolver, eligibility, history and deduplication. Own reminder-engine changes and coordinate personal inputs with About Me. |
| Playbook and About Me | Report save/review and badges, Tips layout, shared person saves, Calendar position, Appearance and preference controls. Use the shared reminder offset contract. |

Sequence shared contracts before overlapping UI changes. Integrate the People team guard and owner semantics before workflow reassignment. Integrate the new due/rule contract before either preview or personal offset UI consumes it. Merge in waves if the environment supplies fewer simultaneous agent slots. Leave remote Preview 24 and production writes outside the implementation approval unless Juanxi explicitly authorizes the relevant release.

Give the integrated branch to an independent senior agent for review and focused fixes. Review realistic old data and normal entry points in both browser and server mode, including role authorization, atomic writes, accidental resends, task ownership, locked school dates, older links and live event copies. Repeat review and tests after substantive fixes until there are no known acceptance blockers or failing required checks. Report any unresolved behavior and test limitations explicitly.

Run repo lint and language checks, type-check Netlify, build, the full Vitest and desktop/mobile Playwright suites, accessibility and page word-budget checks, plus an authenticated fixture run against the server handler. Use the per-item acceptance criteria above for the walk-through. After any authorized Preview update, verify the exact deployed commit, GitHub checks, and authenticated Settings and server paths in a test club. Record any access or deployment verification gaps. A schema or deploy configuration change and any real-mail test require the applicable approval and a separate dry-run or test scope.

## References checked

- [Round 1 decisions](DECISIONS.md) and [Progress](PROGRESS.md) for previous protections.
- [Design tokens](../DESIGN_TOKENS.md) for responsive panels, toggle chips, team colors, accessible signals and stable layouts.
- [Handoff state and actions](../../src/data/handoff.ts), [role graph](../../src/engine/teamOrgChart.ts), [permission model](../../src/data/capabilities.ts) and [Playbook report model](../../src/data/playbook.ts).
- [Deadline view](../../src/components/workflowBuilder/views/DeadlineWorkflowViews.tsx), [deadline and relative-date engine](../../src/engine/deadlineGroups.ts), [condition logic](../../src/engine/eventQuestions.ts) and [live event editor](../../src/components/flow/RunFlowEditor.tsx).
- [Reminder scheduling](../../src/reminders/engine.ts), [settings defaults](../../src/data/settingsDefaults.ts), [personal profile](../../src/components/settings/MySettings.tsx), and [server handler](../../src/server/handler.ts).
