/**
 * The words of the required availability step (Juanxi, 2026-12-12), for the president (after Who does what) and every officer (after
 * Reminders). They live here rather than in ../copy.ts because that file loads with the entry bundle, which is at its 550,000-byte budget
 * (e2e/bundle-performance.spec.ts); only the walkthrough chunk imports this one.
 */
export const availabilityCopy = {
  title: "When are you free for club meetings?",
  founderLead: "Mark the times you can usually meet. Your officers' times show up in Team > Meeting time.",
  memberLead: "Mark the times you can usually meet. Your president uses this to pick a meeting time.",
  required: "Mark at least one time you're usually free to continue.",
  creating: "Saving your club…",
} as const
