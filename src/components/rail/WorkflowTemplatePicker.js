import { jsx as _jsx, jsxs as _jsxs } from "react/jsx-runtime";
import { findWorkflowTemplateVersion, publishedWorkflowTemplates, STANDARD_WORKFLOW_TEMPLATE_ID } from "../../data/workflowTemplates";
/** The default is resolved once when the form opens, so later template edits cannot silently change it. */
export function initialWorkflowChoice(state, saved) {
    if (saved)
        return saved;
    const published = publishedWorkflowTemplates(state);
    const template = published.find(item => item.id === (state.org.defaultWorkflowTemplateId ?? STANDARD_WORKFLOW_TEMPLATE_ID));
    return template ? { templateId: template.id, templateVersion: template.version } : undefined;
}
/** Both event entry points use the same human-only, version-pinned selection. */
export function WorkflowTemplatePicker({ state, value, onChange }) {
    const options = publishedWorkflowTemplates(state).map(item => ({ name: item.name, templateId: item.id, templateVersion: item.version }));
    const selected = value && options.find(item => item.templateId === value.templateId && item.templateVersion === value.templateVersion);
    if (value && !selected && findWorkflowTemplateVersion(state, value.templateId, value.templateVersion)) {
        const version = findWorkflowTemplateVersion(state, value.templateId, value.templateVersion);
        options.unshift({ name: version.name, ...value });
    }
    const optionValue = (choice) => `${choice.templateId}@${choice.templateVersion}`;
    const currentValue = value ? optionValue(value) : "";
    const available = !!value && options.some(item => optionValue(item) === currentValue);
    return _jsxs("label", { children: ["Workflow template", _jsxs("select", { "aria-label": "Workflow template", value: currentValue, onChange: event => {
                    const next = options.find(item => optionValue(item) === event.target.value);
                    if (next)
                        onChange({ templateId: next.templateId, templateVersion: next.templateVersion });
                }, children: [!available && _jsx("option", { value: currentValue, children: value ? "Saved version unavailable — choose a workflow" : "Choose a saved workflow" }), options.map(item => _jsxs("option", { value: optionValue(item), children: [item.name, " \u00B7 v", item.templateVersion] }, optionValue(item)))] })] });
}
