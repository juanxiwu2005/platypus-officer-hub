# Pricing page handoff

**December 18, 2026 (UTC) · Claude.** Juanxi asked for a pricing page on the Platypus website that club officers can screenshot or save as a PDF and attach to a USG funding request as a quote.

## What exists

- `public/pricing/index.html`, served at `/pricing/`. A static page like `/privacy/`: no sign-in, no React bundle, no page word budget, works in demo and server builds.
- Sign-in screens link it from the footer ("Privacy Policy · Pricing"); `PRICING_PATH` in `src/server/client/consent.ts`, test in `src/server/client/AccountScreens.consent.test.tsx`.
- Sections: three plan cards (Free, Founding club highlighted, Club) with a 1 semester / full year switch, "How clubs pay", a feature comparison table, a quote builder, FAQ and a contact block.
- Quote builder: club name and officer name (optional), plan, 1 or 2 semesters, start month. The quote shows a number (`PQ-YYYYMMDD-<club initials>`), today's date, valid-until date, Platypus Hub as vendor, Arizona State University as bill-to, line item, total, net 60 terms and plan notes. "Print or save as PDF" prints only the quote.

## Sources for every price and promise

From the December 16, 2026 pricing strategy (Claude Doc "Platypus pricing strategy") and Juanxi's December 18 message:

- Club: $149 per club per semester; a semester is 6 months (his message).
- Founding club: $99 per semester for the first 10 paying clubs, locked through Spring 2028; includes setup help (member import and first event), a 30-day full refund, and invoicing after the USG request is approved (strategy, risk table).
- Free: events and tasks with one active event, in-app reminders, ASU rule questions with a monthly limit, reading the Playbook, data export.
- Invoice to Arizona State University, paid by USG; payment terms net 60 (his message).
- Members and officers never pay (strategy).

## Defaults chosen here (not in the strategy; confirm with Juanxi)

- Contact address on the page: `juanxiwu@asu.edu` (one constant, `CONTACT`, in the page script).
- A quote is valid for 30 days.
- The default start month is next month.

## Known gaps

- The Free plan limits (one active event, monthly Ask limit) and the paid/free split are described on the page but are **not enforced in the app**; every club currently has every feature.
- Email reminders are built but `PLATYPUS_REMINDER_EMAIL` is off in production (on for Deploy Previews only) as of December 16, 2026. Turn it on before selling the Club plan.
- No payment or invoice system exists in the app; invoices are made by hand.
