# Pricing page handoff

**December 18, 2026 (UTC) · Claude.** Juanxi asked for a pricing page on the Platypus website that club officers can screenshot or save as a PDF and attach to a USG funding request as a quote.

## What exists

- `public/pricing/index.html`, served at `/pricing/`. A static page like `/privacy/`: no sign-in, no React bundle, no page word budget, works in demo and server builds.
- Sign-in screens link it from the footer ("Privacy Policy · Pricing"); `PRICING_PATH` in `src/server/client/consent.ts`, test in `src/server/client/AccountScreens.consent.test.tsx`.
- Sections: a founding-offer line, two plan cards (Semester, and Year highlighted; no free plan), Semester showing $99 with $149 struck through, Year at $269, "How clubs pay", a feature comparison table, a quote builder, FAQ and a contact block.
- Quote builder: club name and officer name (optional), plan (Semester or Year), price (founding or regular), start month. The quote shows a number (`PQ-YYYYMMDD-<club initials>`), today's date, valid-until date (60 days), Platypus Hub as vendor, Arizona State University as bill-to, line item at the regular price, a founding discount line when the founding price is picked, total, terms, the 30-day cancellation note and the computed invoice and due dates. "Print or save as PDF" prints only the quote.

## Sources for every price and promise

From the December 16, 2026 pricing strategy (Claude Doc "Platypus pricing strategy") and Juanxi's December 18 messages:

- **One Semester plan** (his third December 18 message: $99 is the first-10-clubs discount on $149, not a separate plan): regular $149 per semester of 6 months; founding price $99 for the first 10 paying clubs, locked through Spring 2028; founding clubs get setup help (member import and first event) (strategy).
- **Year plan** (same message: let clubs request a full year): 12 months, $269 (Claude proposed it as about 10% under two semesters). **No founding price on the Year plan** (his fourth December 18 message: the founding price is only for the Semester plan); the quote's price choice is disabled for Year.
- **No free plan** (his second December 18 message): every club picks Semester or Year.
- **Both plans:** a club can cancel within 30 days of its start date at no cost; the invoice goes out 30 days after the start date and is due 60 days later, because USG funding takes about 60 days (his second December 18 message). This replaces the strategy's founding-only 30-day refund and invoice-after-approval wording.
- Invoice to Arizona State University, paid by USG; payment terms net 60 (his message).
- Members and officers never pay (strategy).

## Defaults chosen here (not in the strategy; confirm with Juanxi)

- Contact address on the page and the quote: `billing@platypushub.com` (one constant, `CONTACT`, in the page script). Juanxi's rule (December 18, 2026): no personal address anywhere a visitor can see it; every public address is an `@platypushub.com` address. Mail to these addresses is forwarded to him for now (set up outside the repository).
- A quote is valid for 60 days (he accepted 30 to 60; 60 matches the USG review time).
- The invoice date is day 30 after the start date (he said payment is requested after 30 or 60 days; day 30 plus net 60 gives about 90 days).
- The default start month is next month.

## Known gaps

- The app does not track plans, the 30-day window or payment yet; every club currently has every feature.
- Email reminders are built but `PLATYPUS_REMINDER_EMAIL` is off in production (on for Deploy Previews only) as of December 16, 2026. Turn it on before selling the Club plan.
- No payment or invoice system exists in the app; invoices are made by hand.
