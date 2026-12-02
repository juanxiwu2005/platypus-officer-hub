import { jsx as _jsx, jsxs as _jsxs, Fragment as _Fragment } from "react/jsx-runtime";
import { useState } from "react";
import { useStore } from "../data/store";
import { fmtShort, daysBetween } from "../lib/dates";
import { PLAN_B } from "../engine/playbooks";
import { fundingDecisionDate } from "../engine/schedule";
import { checkPreflight, EMPTY_PACKAGE } from "../lib/preflight";
import { callApi } from "../lib/api";
import { sourceName, sourceNames } from "../lib/sourceNames";
import { Chain, Empty } from "../components/ui";
import { can } from "../data/capabilities";
export const FUNDING_STAGES = ["Budget request", "Budget approved", "Purchase request", "Purchase approved", "Ordered or reimbursed", "Attendance submitted"];
export const STAGE_IDS = ["budget_request", "budget_approved", "purchase_request", "purchase_approved", "ordered_or_reimbursed", "attendance_submitted"];
const useEditable = () => {
    const { state } = useStore();
    return can(state, "funding.advance");
};
/** Details for one event's funding, shown in the right rail. */
export function FundingDetail({ eventId }) {
    const { state } = useStore();
    const f = state.funding.find(x => x.eventId === eventId);
    return f ? _jsx(FundingCard, { funding: f }, eventId) : _jsx(Empty, { children: "No funding request yet." });
}
function FundingCard({ funding: f }) {
    const { state, dispatch } = useStore();
    const editable = useEditable();
    const e = state.events.find(e => e.id === f.eventId);
    const at = STAGE_IDS.indexOf(f.stage);
    const [pack, setPack] = useState(() => ({ ...EMPTY_PACKAGE, amount: f.amount, attendees: e.headcount, ...f.application }));
    const [result, setResult] = useState(null), [label, setLabel] = useState("");
    const decision = fundingDecisionDate(state, e.id), remaining = Math.max(0, f.amount - (f.spent ?? 0));
    const lateSpend = f.spendBy && daysBetween(state.today, f.spendBy) <= 14 && remaining > 0 && at >= 1;
    const patch = (key, value) => setPack({ ...pack, [key]: value });
    async function check() { dispatch({ type: "fundingPackage", eventId: e.id, application: pack }); try {
        await callApi("/preflight", pack);
        setLabel("Checked by the server and the rule book.");
    }
    catch {
        setLabel("Checked locally against R11 and R12.");
    } setResult(checkPreflight(pack)); }
    return _jsxs("section", { className: "form-stack funding-detail", "aria-label": `Funding for ${e.name}`, children: [_jsx("h2", { children: e.name }), _jsxs("p", { className: "small muted", children: [f.source.toUpperCase(), " \u00B7 $", f.amount.toLocaleString()] }), _jsx(Chain, { label: `${e.name} funding stages`, stops: FUNDING_STAGES.map((s, i) => ({ key: s, label: s, state: i < at ? "done" : i === at ? "now" : "todo", hint: _jsxs(_Fragment, { children: [_jsx("b", { children: s }), _jsx("span", { className: "hc-line", children: i < at ? "Done" : i === at ? "Current" : "Later" })] }) })) }), _jsx("button", { className: "btn btn-primary", disabled: !editable || at === 5, onClick: () => dispatch({ type: "advanceFunding", eventId: e.id }), children: "Confirm current step complete" }), _jsxs("div", { className: "kv", children: [_jsx("label", { htmlFor: "f-amt", children: "Allocated amount ($)" }), _jsx("input", { id: "f-amt", type: "number", min: "0", value: f.amount, disabled: !editable, onChange: x => dispatch({ type: "fundingAmount", eventId: e.id, amount: Number(x.target.value) }) }), _jsx("label", { htmlFor: "f-spent", children: "Spent so far ($)" }), _jsx("input", { id: "f-spent", type: "number", min: "0", max: f.amount, value: f.spent ?? 0, disabled: !editable, onChange: x => dispatch({ type: "fundingSpend", eventId: e.id, spent: Number(x.target.value) }) }), _jsx("label", { htmlFor: "f-by", children: "Spend-by date \u00B7 confirmed by you" }), _jsx("input", { id: "f-by", type: "date", value: f.spendBy ?? "", disabled: !editable, onChange: x => dispatch({ type: "fundingSpendBy", eventId: e.id, date: x.target.value }) })] }), _jsx("progress", { value: f.spent ?? 0, max: f.amount || 1, "aria-label": "Funding used" }), _jsxs("p", { className: "small", children: ["$", remaining.toLocaleString(), " left", f.spendBy ? ` · spend by ${fmtShort(f.spendBy)}` : "", decision ? ` · Plan B decision ${fmtShort(decision)}` : ""] }), lateSpend && _jsxs("p", { role: "status", className: "warn-text small", children: [f.spendBy < state.today ? "Spend-by date has passed" : "Spend-by date is within 14 days", " with money unspent. Check with the funding office."] }), decision && state.today >= decision && at < 1 && _jsxs("aside", { className: "plan-b", children: [_jsx("h3", { children: "Funding is still unapproved \u00B7 review Plan B" }), PLAN_B.map(b => _jsxs("p", { children: [_jsx("b", { children: b.label }), " \u00B7 ", b.when] }, b.id)), _jsx("p", { className: "small muted", children: "Choose with the president; nothing changes automatically." })] }), _jsxs("details", { className: "more", children: [_jsxs("summary", { children: ["Pre-submission check \u00B7 ", sourceNames(["R11", "R12"]).join(" · ")] }), _jsxs("fieldset", { disabled: !editable, className: "form-stack", children: [_jsxs("label", { children: [_jsx("input", { type: "checkbox", checked: pack.flyer, onChange: x => patch("flyer", x.target.checked) }), " Event flyer attached"] }), _jsxs("label", { children: ["Public purpose", _jsx("input", { value: pack.publicPurpose, onChange: x => patch("publicPurpose", x.target.value) })] }), _jsxs("label", { children: ["Invoice addressed to", _jsx("input", { value: pack.invoiceTo, onChange: x => patch("invoiceTo", x.target.value) })] }), _jsxs("label", { children: [_jsx("input", { type: "checkbox", checked: pack.reimbursement, onChange: x => patch("reimbursement", x.target.checked) }), " Reimbursement request"] }), _jsxs("label", { children: ["Request amount ($)", _jsx("input", { type: "number", min: "0", value: pack.amount, onChange: x => patch("amount", Number(x.target.value)) })] }), _jsxs("label", { children: [_jsx("input", { type: "checkbox", checked: pack.amazon, onChange: x => patch("amazon", x.target.checked) }), " Amazon purchase"] }), _jsxs("label", { children: ["Total meal cost ($)", _jsx("input", { type: "number", min: "0", value: pack.mealCost, onChange: x => patch("mealCost", Number(x.target.value)) })] }), _jsxs("label", { children: ["Meal attendees (estimate only)", _jsx("input", { type: "number", min: "0", step: "1", value: pack.attendees, onChange: x => patch("attendees", Number(x.target.value)) })] }), _jsxs("label", { children: [_jsx("input", { type: "checkbox", checked: pack.businessMealsForm, onChange: x => patch("businessMealsForm", x.target.checked) }), " Business Meals Form attached"] }), _jsxs("label", { children: [_jsx("input", { type: "checkbox", checked: pack.attendanceList, onChange: x => patch("attendanceList", x.target.checked) }), " Attendance list attached"] }), _jsx("p", { className: "small muted", children: "Record only whether a list is attached; never upload names." }), _jsx("button", { type: "button", className: "btn", onClick: check, children: "Check before submitting" })] }), result && _jsxs("div", { "data-testid": "preflight-result", children: [_jsx("p", { className: "small muted", children: label }), _jsx("b", { children: result.ready ? "Checklist complete · office review still required" : "Resolve these items before submitting" }), result.issues.map(i => _jsxs("p", { children: [_jsxs("a", { href: result.rules.find(r => r.id === i.ruleId).sources[0].url, target: "_blank", rel: "noreferrer", "data-source-id": i.ruleId, children: ["[", sourceName(i.ruleId), "]"] }), " ", i.text] }, i.field))] })] })] });
}
