import { jsx as _jsx, jsxs as _jsxs } from "react/jsx-runtime";
import { useStore } from "../../data/store";
import { capabilityRows } from "../../data/capabilities";
import { SettingsSection } from "./SettingsSection";
/*
 * Settings › Permissions (Settings overhaul ①B): the generated "Who can do what" and the event creators by role.
 * Placeholder from the integration step; the wave 2 role-views agent owns and finishes this file.
 */
export default function PermissionsSettings() {
    const { state } = useStore();
    return _jsx(SettingsSection, { title: "Permissions", testId: "permissions-settings", children: _jsx("table", { className: "table", children: _jsx("tbody", { children: capabilityRows(state).map(r => _jsxs("tr", { children: [_jsx("th", { scope: "row", children: r.label }), _jsx("td", { children: r.who.join(", ") })] }, r.id)) }) }) });
}
