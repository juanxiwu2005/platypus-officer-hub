/** Gmail-style toolbar icons for the board's Details panel (Juanxi, 2026-12-12). Line icons on a 24px grid, currentColor. */
const P = { fill: "none", stroke: "currentColor", strokeWidth: 1.8, strokeLinecap: "round" as const, strokeLinejoin: "round" as const }

/** Archive: a box with an arrow into it. */
export const ArchiveIcon = () => <svg viewBox="0 0 24 24" aria-hidden="true" {...P}><path d="M3.5 4.5h17v4h-17zM5 8.5V19.5h14V8.5M12 11.5v5M9.5 14l2.5 2.5 2.5-2.5" /></svg>
/** Snooze: a clock. */
export const SnoozeIcon = () => <svg viewBox="0 0 24 24" aria-hidden="true" {...P}><circle cx="12" cy="12" r="8.5" /><path d="M12 7.5V12l3 2" /></svg>
