# Pricing page handoff

**December 18, 2026 (UTC) · Claude.** Juanxi asked for a pricing page on the Platypus website that club officers can screenshot or save as a PDF and attach to a USG funding request as a quote. The page was redesigned the same day after his feedback (layout like buying an iPhone on apple.com).

## What exists

- `public/pricing/index.html`, served at `/pricing/`. A static page like `/privacy/`: no sign-in, no React bundle, no page word budget, works in demo and server builds.
- Screenshots in `public/pricing/img/` (WebP, 1200 px wide) come from demo-data prototype captures in `docs/prototypes/` (reminders, event plan, playbook), cropped to drop the demo top bar. They are placeholders: replace them with captures of the new demo when it is ready.
- Layout: a hero; then two columns. Left, "What your club gets": three screenshots with plain captions (reminder emails, event plan, ASU rules with sources) and a short list of what else is included. Right, a sticky "Choose your plan" panel with a switch (One semester, One academic year; academic year selected first), one price at a time with the struck-through comparison price, plan facts, a "No card. No payment details." box, the payment timeline (start, day 30 invoice, day 60 last day to cancel, day 90 due) and a button to the quote. On narrow screens the panel comes first. Below: the quote builder, FAQ and contact. There is no separate comparison table (both plans have every feature; only length and price differ).
- Quote builder: club name, officer name (optional), plan, "first semester / a later semester" (One semester only, while the promotion runs), start month. The quote line is the semester price times the number of semesters with a discount row when one applies (promotion, or academic year price), total, terms, notes and the computed last cancel day, invoice date and due date. "Print or save as PDF" prints only the quote.
- Sign-up screen and the "Get started" screen (create or join a club) say "No card or payment details needed" (`serverCopy.signUp.noCard`, `serverCopy.start.noCard`, class `.server-nocard`); the "Get started" note links Pricing. Tests in `src/server/client/AccountScreens.consent.test.tsx`.

## Prices and rules (Juanxi's December 18 messages)

- **One semester:** $149 per semester of 6 months. **Promotion:** $139 for a club's first semester when it starts before July 1, 2027; from the second semester, $149. He asked for a promotion price of $129 or $139 so that the academic year stays cheaper than a promoted first semester plus a regular second semester; Claude picked $139 ($139 + $149 = $288, above $269). The page hides the promotion automatically from July 1, 2027.
- **One academic year:** $269 for 12 months (two semesters), shown against $298 (two semesters at $149), saving $29.
- **No founding price, no "first 10 clubs" offer, no founding setup** (dropped in his December 18 messages). The five clubs that tested Platypus get their first semester free by private arrangement; the page does not mention it.
- **No free plan.**
- **No card and no payment details** at sign-up or later; stated on the pricing page and in the sign-up flow.
- **60-day rule:** a club can cancel within 60 days of its start date at no cost (the invoice is then canceled); the invoice goes to Arizona State University 30 days after the start date and is due 60 days after the invoice date (about day 90). Claude read his "pay the invoice within 60 days" as 60 days after the invoice; confirm with Juanxi if he meant 60 days after the start.
- Invoice to Arizona State University, paid by USG. Members and officers never pay.

## Defaults chosen here (confirm with Juanxi)

- Contact address on the page and the quote: `billing@platypushub.com` (`CONTACT` in the page script). His rule: no personal address anywhere a visitor can see it.
- A quote is valid for 60 days. The default start month is next month.
- The plan switch opens on One academic year (he wants to lead clubs to it).

## Known gaps

- The app does not track plans, the promotion, the 60-day window or payment yet; every club has every feature.
- No payment or invoice system exists in the app; invoices are made by hand.
