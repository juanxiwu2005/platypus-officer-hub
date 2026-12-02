import { checklistIdMaker } from "../lib/checklist";
const HANDBOOK = "ASU-R-004";
const STARTER = [
    { title: "First 3 days", when: "day3", items: [
            { title: "Join the officer group chat" },
            { title: "Meet your buddy" },
            { title: "Get added to the club shared drive", when: "day1" },
        ] },
    { title: "Learn the club", when: "week1", items: [
            { title: "Read the constitution" },
            { title: "Complete anti-hazing training", source: HANDBOOK },
            { title: "Complete Officer Training", source: HANDBOOK, fns: ["president", "vice_president", "finance"] },
            { title: "Agree on 3–5 core duties with the president" },
        ] },
    { title: "Tools & access", when: "week2", items: [
            { title: "Sync the club calendar to your phone" },
            { title: "Update the Sun Devil Central profile", source: HANDBOOK, fns: ["president"] },
            { title: "Get added as a bank co-signer", source: HANDBOOK, fns: ["finance"] },
            { title: "Complete USG-T appropriations training", source: "ASU-R-037", fns: ["finance"] },
            { title: "Walk through a budget request in Sun Devil Central", fns: ["finance"] },
            { title: "Request a Mazevo account", source: "ASU-R-013", fns: ["programs"] },
            { title: "Register a practice event in Event Registry", source: "ASU-R-010", fns: ["programs"] },
            { title: "Read the ASU brand guidelines", source: "ASU-R-009", fns: ["marketing"] },
            { title: "Get admin access to the club social accounts", fns: ["marketing"], when: "day3" },
            { title: "Update the member roster in Sun Devil Central", source: HANDBOOK, fns: ["secretary", "membership"] },
        ] },
    { title: "Handoff from your predecessor", when: "week2", items: [
            { title: "Hand over account access" },
            { title: "Introduce key contacts", source: HANDBOOK },
        ] },
    { title: "Check-ins", when: "month1", items: [
            { title: "Week 2 check-in", when: "week2" },
            { title: "Day 30 review" },
        ] },
];
/** The policy labels the starter uses, for the catalog check in the tests. */
export const STARTER_SOURCES = [...new Set(STARTER.flatMap(m => m.items.flatMap(i => i.source ? [i.source] : [])))];
/** A fresh starter checklist for this club, already in the shape sanitizeChecklist returns. Ids default to "ck-0", "ck-1", … */
export function starterChecklist(s, makeId = checklistIdMaker()) {
    const rolesWith = (fns) => s.roles.filter(r => fns.includes(r.fn)).map(r => r.id);
    const item = (i) => ({
        id: makeId(), title: i.title,
        ...(i.when ? { when: i.when } : {}),
        everyone: !i.fns,
        roleIds: i.fns ? rolesWith(i.fns) : [],
        hiddenFor: [],
        ...(i.source ? { source: i.source } : {}),
    });
    return {
        version: 1,
        modules: STARTER.map(m => ({ id: makeId(), title: m.title, when: m.when, items: m.items.map(item) })),
        updatedOn: s.today,
    };
}
