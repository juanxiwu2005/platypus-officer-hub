/**
 * The feature tour's slides: one short slide per part of Platypus, in the order of the side navigation. Each names the real
 * labels people will see on that page. Bodies stay at 25 words or fewer and each point at 8 words or fewer.
 */

/** Which illustration a slide shows (also the slide's id). */
export type TourArt = "welcome" | "reminders" | "events" | "tasks" | "team" | "playbook" | "handoff" | "ask" | "settings" | "done"

export interface TourSlide {
  id: TourArt
  title: string
  body: string
  points: string[]
  /** The page this slide describes; the tour offers a button that opens it. */
  path?: string
  /** The words on that button (default "Open this page"). */
  pathLabel?: string
}

export const TOUR_SLIDES: TourSlide[] = [
  {
    id: "welcome",
    title: "Welcome to Platypus",
    body: "Your club's AI chief of staff. This one-minute tour shows everything it can do for your officer team.",
    points: ["Reminders that keep work moving", "Events and tasks planned for you", "A team view and a shared playbook", "Handoffs without starting from zero"],
  },
  {
    id: "reminders",
    title: "Reminders",
    body: "A traffic-light board shows whose work needs a nudge. Platypus emails each person at most once a day.",
    points: ["Needs you now, then Keep an eye on", "Open a tile to see its Details", "Remind now, Snooze, Archive; the task name opens the task", "History lists every reminder sent"],
    path: "/",
    pathLabel: "Open Reminders",
  },
  {
    id: "events",
    title: "Plan events",
    body: "Create an event and Platypus lays out every step, with dates worked out back from the event day.",
    points: ["Start with + New event", "Follow the step-by-step workflow chart", "Next up shows what comes next", "Track spending in Budget line items"],
    path: "/events",
    pathLabel: "Open Events",
  },
  {
    id: "tasks",
    title: "Tasks",
    body: "Every step becomes a task with an owner. Switch between your own list and the whole team's.",
    points: ["My tasks and Team tasks", "Add one with + New task", "I've got it, or Waiting on someone", "Finish with Submit & mark done"],
    path: "/tasks",
    pathLabel: "Open Tasks",
  },
  {
    id: "team",
    title: "Team",
    body: "See who has room to help, thank people for good work, and find a time when everyone can meet.",
    points: ["Workload: Room to help, Focused, Needs support", "Give points to cheer someone on", "Meeting time finds a shared slot", "Share your free hours in My availability"],
    path: "/team",
    pathLabel: "Open Team",
  },
  {
    id: "playbook",
    title: "Playbook",
    body: "Your club's lessons learned, kept as questions and answers, so the next officer never starts from scratch.",
    points: ["Browse Our club and Our community", "Ask AI about any question", "Share a lesson with + Add experience"],
    path: "/playbook",
    pathLabel: "Open Playbook",
  },
  {
    id: "handoff",
    title: "Handoff",
    body: "When a role changes hands, five short steps pass on what the next officer needs to know.",
    points: ["Name the next officer", "Read the documents, then flip the Cards", "Meet one-on-one with the president", "Hand over when everything is done"],
    path: "/handoff",
    pathLabel: "Open Handoff",
  },
  {
    id: "ask",
    title: "Ask Platypus",
    body: "A side panel on every page. Ask a question, plan an event or create tasks in plain words.",
    points: ["Open it with the Ask Platypus button", "Details shows the item you picked", "The bell holds your Private updates"],
  },
  {
    id: "settings",
    title: "Settings",
    body: "Shape Platypus around your club: who is on the team, who can do what, and how reminders go out.",
    points: ["Start here walks you through setup", "People & teams and Permissions", "Event workflows for events you repeat", "Reminders: send automatically or review first"],
    path: "/settings",
    pathLabel: "Open Settings",
  },
  {
    id: "done",
    title: "You're all set",
    body: "Start with Reminders to see what needs you today. You can replay this tour any time from the side navigation.",
    points: ["Take the tour sits under Settings", "Ask Platypus whenever you are unsure"],
  },
]
