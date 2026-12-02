import { jsx as _jsx, jsxs as _jsxs } from "react/jsx-runtime";
import { useLayoutEffect, useMemo, useRef } from "react";
import { TEAM_CHART, teamOrgChart, zoneLabel } from "../../engine/teamOrgChart";
import { bossTitle, holderOf } from "../../data/roleEdits";
/**
 * Settings → Roles & teams, Chart view: reporting lines (as in the organization chart) with each workflow team drawn as a coloured
 * area around its roles, in the same colours as the Settings → Workflow canvas (`wfx-tone-*`, src/styles/fb-10-team-tones.css).
 * Selecting a role or a team's label opens it in the side panel's Details tab. The chart scrolls sideways inside its box.
 */
export function TeamOrgChart({ roles, people, teams, roleTeams, stepCounts, selected, onSelect }) {
    const chart = useMemo(() => teamOrgChart(roles, teams, roleTeams, stepCounts), [roles, teams, roleTeams, stepCounts]);
    const C = TEAM_CHART;
    const officer = (role) => holderOf(people, role)?.name.trim() || "Open position";
    const teamName = (id) => teams.find(team => team.id === id)?.name;
    const scroller = useRef(null), touched = useRef(false);
    // On a narrow screen the chart opens with the top role in the middle, until the person scrolls it themselves.
    const top = chart.nodes.find(n => n.level === 0 && !n.advisor) ?? chart.nodes[0];
    const topCenter = top ? top.x + C.cardW / 2 : 0;
    useLayoutEffect(() => {
        const el = scroller.current;
        if (!el || touched.current || el.scrollWidth <= el.clientWidth)
            return;
        const pad = parseFloat(getComputedStyle(el).paddingLeft) || 0;
        el.scrollLeft = Math.max(0, pad + topCenter - el.clientWidth / 2);
    }, [topCenter, chart.width]);
    const touch = () => { touched.current = true; };
    const byId = new Map(roles.map(r => [r.id, r]));
    return _jsxs("section", { className: "rt-chart", "data-testid": "org-chart", "aria-label": "Roles and teams chart", children: [_jsx("div", { ref: scroller, className: "rt-scroll", tabIndex: 0, role: "group", "aria-label": "Organization chart, scrolls sideways", onPointerDown: touch, onWheel: touch, onKeyDown: touch, onTouchStart: touch, children: _jsxs("div", { className: "rt-canvas", style: { width: chart.width, height: chart.height }, children: [_jsx("svg", { className: "rt-lines", width: chart.width, height: chart.height, "aria-hidden": "true", children: chart.edges.map(e => _jsx("path", { className: e.kind === "advisory" ? "advisory" : undefined, d: e.d }, `${e.from}-${e.to}`)) }), chart.zones.map(z => {
                            const label = zoneLabel(z), pressed = selected?.kind === "team" && selected.id === z.teamId;
                            return _jsx("div", { "data-testid": "team-zone", "data-team-id": z.teamId ?? "", className: `rt-zone ${z.tone === null ? "is-none" : `wfx-tone-${z.tone}`}${pressed ? " is-selected" : ""}`, style: { left: z.x, top: z.y, width: z.width, height: z.height }, children: z.teamId ? _jsx("button", { type: "button", className: "rt-pill", "aria-pressed": pressed, "aria-label": `${label}, edit team`, title: label, onClick: () => onSelect({ kind: "team", id: z.teamId }), children: label }) : _jsx("span", { className: "rt-pill", children: label }) }, z.key);
                        }), chart.nodes.map(n => {
                            const role = byId.get(n.id), who = officer(role), pressed = selected?.kind === "role" && selected.id === n.id;
                            return _jsxs("button", { type: "button", "data-testid": `role-card-${n.id}`, className: `rt-card ${n.tone === null ? "is-none" : `wfx-tone-${n.tone}`}${n.advisor ? " is-advisor" : ""}${role.holderId ? "" : " is-open"}`, style: { left: n.x, top: n.y, width: C.cardW, height: C.cardH }, "aria-pressed": pressed, "aria-label": `${n.title}, ${who}`, title: `${n.title} · ${who}`, onClick: () => onSelect({ kind: "role", id: n.id }), children: [_jsx("strong", { children: n.title }), " ", _jsx("span", { children: who })] }, n.id);
                        })] }) }), _jsx("ul", { className: "sr-only", children: chart.nodes.map(n => { const role = byId.get(n.id); return _jsxs("li", { children: [n.title, ", ", role.reportsToId && byId.has(role.reportsToId) ? `reports to ${bossTitle(roles, role)}` : n.advisor ? "advisor" : "top of the chart", ", ", teamName(n.teamId) ?? "not in a team"] }, n.id); }) })] });
}
