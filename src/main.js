import { jsx as _jsx, jsxs as _jsxs, Fragment as _Fragment } from "react/jsx-runtime";
import { Component, StrictMode } from "react";
import { createRoot } from "react-dom/client";
// HashRouter keeps every page under /#/..., so Netlify never needs a catch-all redirect
// that could shadow /api/* or /legacy/ (plan §12).
import { HashRouter } from "react-router-dom";
import App from "./App";
import { StoreProvider } from "./data/store";
import { UiLogger } from "./components/UiLogger";
import { errorLine, isChunkLoadError, loadFresh, reloadForNewVersion, stripFreshParam } from "./lib/chunkReload";
import "./styles.css";
import "./styles/index.css";
/**
 * Clear the saved demo without going through the store: when the saved state is the thing that
 * breaks rendering, no action can run. Every key this app writes starts with "platypus.".
 */
export function clearSavedDemo() {
    try {
        const keys = Object.keys(window.localStorage).filter(k => k.startsWith("platypus."));
        for (const k of keys)
            window.localStorage.removeItem(k);
    }
    catch {
        /* storage unavailable: a reload is all we can offer */
    }
}
/**
 * Without this, one render error is a white page, and damaged saved data makes every reload a
 * white page again. A participant would simply be stuck, so the reset here bypasses the store.
 */
export class ErrorBoundary extends Component {
    constructor() {
        super(...arguments);
        this.state = { failed: false, reloading: false, detail: "", files: false };
    }
    static getDerivedStateFromError(error) { return { failed: true, detail: errorLine(error), files: isChunkLoadError(error) }; }
    componentDidCatch(error, info) {
        console.error("Platypus stopped:", error, info.componentStack);
        // A page's code file did not arrive (a newer deploy, an old cached page, an expired preview sign-in or a dropped
        // connection; see src/lib/chunkReload.ts): load the page fresh by itself instead of failing, at most twice a minute.
        if (isChunkLoadError(error) && reloadForNewVersion())
            this.setState({ reloading: true });
    }
    render() {
        if (!this.state.failed)
            return this.props.children;
        if (this.state.reloading)
            return _jsx("div", { className: "shell single", children: _jsx("main", { id: "main", children: _jsx("p", { className: "small muted", role: "status", children: "Loading the latest version\u2026" }) }) });
        const page = typeof window !== "undefined" ? window.location.hash.replace(/^#/, "") || "/" : "/";
        return (
        // .shell.single: .shell is a two-column grid for the nav, and there is no nav here.
        _jsx("div", { className: "shell single", children: _jsx("main", { id: "main", children: _jsxs("section", { className: "card", role: "alert", "data-testid": "app-error", children: [_jsx("header", { children: _jsxs("h2", { children: ["Platypus could not ", this.state.files ? "load" : "open", " this page"] }) }), this.state.files
                            ? _jsxs(_Fragment, { children: [_jsx("p", { className: "small", children: "The page's files did not download; your saved demo is fine. Check the connection. On a preview, Netlify may ask you to sign in again." }), _jsx("div", { className: "action-row", children: _jsx("button", { type: "button", className: "btn btn-primary", onClick: () => loadFresh(), children: "Load the latest version" }) })] })
                            : _jsxs(_Fragment, { children: [_jsx("p", { className: "small", children: "Something in the demo went wrong. Reload first. If reloading keeps failing, the saved demo data is damaged \u2014 reset it to start again from the example club." }), _jsxs("div", { className: "action-row", children: [_jsx("button", { type: "button", className: "btn btn-primary", onClick: () => window.location.reload(), children: "Reload" }), _jsx("button", { type: "button", className: "btn", "data-testid": "error-reset", onClick: () => { clearSavedDemo(); window.location.reload(); }, children: "Reset demo data" })] })] }), _jsxs("details", { className: "small", "data-testid": "error-detail", children: [_jsx("summary", { children: "Details" }), _jsxs("p", { className: "muted", children: ["Page: ", page] }), _jsx("p", { className: "muted", children: this.state.detail })] })] }) }) }));
    }
}
// Guarded so a unit test can import ErrorBoundary from here without mounting the whole app.
// ErrorBoundary wraps App, so every page is covered.
const root = document.getElementById("root");
if (root) {
    stripFreshParam();
    createRoot(root).render(_jsx(StrictMode, { children: _jsx(ErrorBoundary, { children: _jsx(StoreProvider, { children: _jsxs(HashRouter, { children: [_jsx(UiLogger, {}), _jsx(App, {})] }) }) }) }));
}
