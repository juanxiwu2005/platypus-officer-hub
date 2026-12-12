/**
 * The words of the president's required Reminders step (Juanxi, 2026-12-12), after Availability. They live here rather than in ../copy.ts
 * because that file loads with the entry bundle, which is near its 550,000-byte budget (e2e/bundle-performance.spec.ts); only the
 * walkthrough chunk imports this one. Morning, Evening and the consent sentence are the officer screens' own words (../copy.ts).
 */
export const remindersCopy = {
  title: "Reminders go out automatically.",
  lead: "Platypus emails officers about their tasks, so nobody chases people.",
  count: "How many reminder emails should officers get for each task?",
  /** One line per choice, in order: choice N sends the first N reminders (./plan.ts). */
  counts: ["When the task is assigned", "Also on the last day to start", "Also on the due day if unfinished"],
  time: "When should your own reminders arrive?",
  required: "Tick the box to continue.",
  saveFailed: "We couldn't save your reminders: {problem}",
} as const
