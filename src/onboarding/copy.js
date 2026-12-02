/**
 * Every English string the walkthrough shows, in one place (strategy sections 3, 4 and 6). Screens import from here instead of writing text in
 * components. A package may add keys inside its own block; it must not change another block.
 * S6 (2026-11-23, ob-6): the copy pass for the shorter setup. "Demo / fictional / nothing sent" is said once, hints show only on an error,
 * and the "later in Settings" lines are gone. The S5-S7 review put a short fictional-data line on the welcome page; it went again once the research study ended (Juanxi, 2026-12-02). The Goals, Confirm, You and About blocks went with their screens (see docs/PHASE3_DATA_DICTIONARY.md).
 */
export const onboardingCopy = {
    // shell
    exit: "Exit", back: "Back", next: "Continue", skip: "Skip for now", progress: "Walkthrough progress", enterHint: "to continue",
    sections: { club: "Club", team: "Team", invite: "Invite" },
    demo: "Demo", demoNote: "Fictional data. It stays in this browser.",
    // welcome gate (OB-03)
    welcomeTitle: "Welcome to Platypus", welcomeLead: "Your club's chief of staff.",
    welcomeBody: "Set up your club in about 3 minutes.",
    start: "Start walkthrough", explore: "Explore the sample club",
    // founder flow (ob-7): name, mission, start, work groups, who does what, invite, ready. firstEvent is kept for the phase 2 tour (not shown in setup).
    founder: {
        // ob-7 (2026-12-02): one question per screen. Club: name, then mission.
        name: {
            title: "What's your club called?", field: "Club name", example: "e.g. Sun Devil Robotics Club",
        },
        mission: {
            title: "In one sentence, what does {club} do?", titleFallback: "your club", field: "Mission", example: "Write one sentence",
            presetsLabel: "Mission ideas",
            presets: [
                "Turn curious students into leaders who build things that last.",
                "Take on projects none of us could pull off alone.",
                "Give every member a team, a stage and a reason to stay.",
                "Leave this campus better than we found it, one event at a time.",
                "Make this the club people call the best part of college.",
            ],
        },
        start: {
            title: "How should we start your team?",
            standard: "Standard officers", standardNote: "6 roles, 4 work groups",
            constitution: "Import your constitution", constitutionNote: "AI reads the officer titles",
            solo: "Just me for now", soloNote: "Add roles later",
        },
        groups: {
            title: "Name your work groups.", name: "Work group name", add: "+ Work group", remove: "Remove", newGroup: "New group",
        },
        constitution: {
            open: "Import roles from your constitution", sample: "Use sample", upload: "Upload a file", paste: "Paste text",
            reading: "Reading officer titles…", aiFailed: "AI is unavailable, so this was read in your browser. Check each line.",
            lead: "AI suggests roles from it and does not keep the text.",
            leadMore: "A copy stays in this browser. PDF, Word (.docx), .txt or .md.", leadLabel: "How your text is used",
            recommended: "Recommended", fictional: "Fictional example only",
            pasteLabel: "Constitution text", pasteUse: "Use this text", pasteFictional: "Fictional text only. Never paste a real constitution or member details.",
            words: "words ready", remove: "Remove", fileLabel: "Constitution file", reading2: "Reading duties…", retry: "Try AI again",
            suggested: "Suggested by AI. Check each line.", suggestedGaps: "Suggested by AI. Some duties use standard text. Edit them.", aiOff: "AI is off, so this was read in your browser. Check each line.",
            noTitles: "No officer titles were found. These are standard roles: edit them or add your own.",
            sampleName: "Sample constitution (fictional).txt", pastedName: "Pasted constitution.txt", tooShort: "Add a little more text: at least a sentence or two.",
            tooLong: "This document is very long. Paste the sections about officers and departments.", unreadable: "This file could not be read.",
        },
        team: {
            title: "Who does what?", role: "Role", officer: "Officer name", you: "Your name", example: "e.g. Alexander", noName: "No name yet", youTag: "you",
            reportsTo: "Reports to", nobody: "Nobody (top)", group: "Work group", addUnder: "+ Role under {role}", add: "+ Role", remove: "Remove",
            nextRole: "Next role", sample: "Use sample names", chart: "Your club's organization chart", editing: "Selected role",
            newRole: "New role", sameName: "Each officer needs a different name.",
            suggested: "AI suggested roles.", use: "Use these suggestions",
            // Continue on this screen creates the club (ob-7; Start workspace up to ob-6). Stored values stay "start-workspace" / "keep-demo".
            keep: "Keep current demo", replaceWarning: "This replaces the current demo workspace.",
            saveFailed: "Your club could not be saved. Export your current data and retry before leaving this page.",
            // completeSetup needs a mission. The Mission screen asks for one; an address typed past it gets this line, editable in Settings.
            mission: "Plan events together and follow through.",
        },
        firstEvent: {
            title: "Your first event", cta: "Plan it", buffer: "Days early", bufferExample: "Example: ASU {official} → {club}.", details: "Event details",
            sentenceLabel: "Your first event, in one sentence", examplesLabel: "Examples", planning: "Planning…", chainLabel: "First steps and dates",
            stale: "Press Plan it to update the steps.", notEvent: "Describe one event starting with Plan, then review its details.",
            dateError: "Choose a date that is today or later in Event details.", day: "day", days: "days",
            sentenceExample: "e.g. Plan Welcome Mixer on Mar 5, 40 people, on campus",
            examples: [
                { label: "Welcome mixer", sentence: "Plan Welcome Mixer on Mar 5, 40 people, on campus, no food" },
                { label: "Study workshop", sentence: "Plan Study Skills Workshop on Mar 26, 25 people, on campus" },
                { label: "Spring dinner", sentence: "Plan Spring Kickoff Dinner on Apr 16, 60 people, outside caterer, USG funding" },
            ],
            fields: { name: "Event name", date: "Event date", type: "Event type", headcount: "Headcount", venue: "Venue", food: "Food", funding: "Funding", speaker: "Includes a guest speaker", source: "Planned with" },
        },
        // Invite (ob-7): one message to copy, as an email or for a group chat. links.ts still builds the link and the short message.
        invite: {
            title: "Invite your officers.", email: "Email", chat: "Group chat", style: "Message style", text: "Invitation message",
            copyMessage: "Copy message", copyLink: "Copy link", copied: "Copied", copyFailed: "Press Ctrl+C to copy.", reset: "Reset text",
            subject: "Join {club} on Platypus", message: "Join {club} on Platypus as an officer: {link}",
            emailBody: "Subject: Join {club} on Platypus\n\nHi everyone,\n\nI set up {club} on Platypus so we can plan events, split the work and keep each other on track, all in one place.\n\nJoin here and pick your role. It takes about two minutes:\n{link}\n\nLet's make this our best year yet.\n{name}",
            chatBody: "Hey team! {club} is on Platypus now. Join here and pick your role (2 min): {link}",
            preview: "See what your officers will see", today: "Go to Reminders",
        },
        ready: { title: "{club} is ready.", roles: "roles", groups: "work groups", named: "officers named", today: "Go to Reminders", preview: "See what your officers will see" },
    },
    // member preview (OB-07, OB-08): Invitation (with name and email since ob-6), Reminders, Busy weeks, Done
    member: {
        invitation: {
            cta: "Continue", lead: "{president} invited you to be {role}", boss: "Reports to {boss}", president: "Your president",
            gets: ["One thing at a time.", "Reminders where you choose.", "Never called out in public."],
            trust: "Nothing is sent automatically.",
            previewing: "Previewing as", change: "Change", changeLabel: "Preview as",
            name: "Name", email: "Email", duplicate: "Choose a distinct fictional name.",
            invalidTip: "Open the link in the browser where the club was set up.", invalidRetry: "Use this browser's invitation", invalidHome: "Go to Reminders",
        },
        reminders: {
            title: "Where should reminders go?", whatsapp: "WhatsApp", sms: "SMS", email: "Email", morning: "Morning", evening: "Evening", timeLabel: "Reminder time",
            quiet: "Quiet hours: 10 pm–8 am.", phone: "Phone (optional)", phoneWhy: "So your president can open a prewritten message.",
            example: "Example", whenMorning: "this morning", whenEvening: "this evening",
            bubble: "Hi {name} — {when}: book the Founder Dinner venue. Reply “got it” when done.",
        },
        busyWeeks: {
            title: "Which weeks are busy?", skip: "Skip — nothing busy yet", effect: "Platypus will plan around these weeks.",
            group: "Weeks, starting this week", legend: "Striped: finals · Dashed: break", count: "{n} busy", limit: "Up to 20 weeks.",
            weekOf: "Week of {date}", finals: "finals week", brk: "break", between: "between semesters", holiday: "holiday", busy: "busy", autoAvoided: "already avoided",
        },
        done: {
            title: "You're in.", cta: "Open my tasks", empty: "You'll see tasks here when your president assigns one.",
            emptyPreview: "Tasks lists what's yours, with the club date.", first: "Your first task", due: "Club date",
            saveFailed: "We couldn't save your choices: {problem}", back: "Go back and fix it",
            storageFailed: "Saving failed. Keep this tab open and try again.", retry: "Try again",
        },
    },
    // errors
    invalidInvite: "This invitation link isn't working. Ask your president to send a new one.",
};
