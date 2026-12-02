import { jsx as _jsx, jsxs as _jsxs, Fragment as _Fragment } from "react/jsx-runtime";
import { useEffect, useRef, useState } from "react";
import { PageHead } from "../components/Page";
import { QuestionRow } from "../components/playbook/QuestionRow";
import { focusSoon, PLAYBOOK_SHOW, playbookDispatch, playbookViewer, rowButton } from "../components/playbook/shared";
import { useRail } from "../components/rail/RailContext";
import { answerSet, isRead, liveQuestion, PLAYBOOK_CATEGORIES, playbookOf, QUESTIONS_PER_VIEW, questionsFor } from "../data/playbook";
import { starterPlaybook } from "../data/playbookStarter";
import { useStore } from "../data/store";
import "../styles/pb-01-playbook.css";
/**
 * Playbook (docs/feedback-fix/PLAYBOOK_P1_CONTRACT.md §3, redesigned 2026-11-26 §6): the club's question-first library, a compact
 * Q&A list. Every viewer sees every question (no role filter). A row opens in place to show at most one school rule, one club rule
 * and one tip, with the rest behind "N more". Its page head carries the "Experience | Handoff" switch (PageHead), which
 * replaced the former link line to Handoff (HANDOFF_PLACEMENT_CONTRACT.md §3).
 * Design A (Juanxi 2026-12-02): an answer opens in Details (source, last updated, helpful, reports, Edit, "This is wrong",
 * Delete), and the one "+ Add experience" opens the New question form there too. Collapsing a row clears the answer it showed.
 * Words stay bounded by design: at most QUESTIONS_PER_VIEW rows (each at most 100 characters and "New"), the seven universal
 * category chips plus one "More" that reveals the club's own, and answers only inside an open row.
 */
export default function Playbook() {
    const { state, dispatch, getState } = useStore();
    const viewer = playbookViewer(state);
    const [category, setCategory] = useState("all");
    const [limit, setLimit] = useState(QUESTIONS_PER_VIEW);
    const [openIds, setOpenIds] = useState([]);
    /** Rows whose other answers ("N more") are shown. */
    const [allIds, setAllIds] = useState([]);
    const [moreCategories, setMoreCategories] = useState(false);
    const addButton = useRef(null);
    const rail = useRail();
    const presses = useRef(0);
    const detail = rail.detail?.kind === "playbookAnswer" ? rail.detail : null;
    const selectedId = detail && rail.open && rail.tab === "details" ? detail.answerId ?? null : null;
    // View as: a different person starts from a closed list (what they have read differs).
    const lastViewer = useRef(viewer.id);
    useEffect(() => {
        if (lastViewer.current === viewer.id)
            return;
        lastViewer.current = viewer.id;
        setOpenIds([]);
        setAllIds([]);
        setLimit(QUESTIONS_PER_VIEW);
    }, [viewer.id]);
    // Details posted a question or an answer, or picked a similar question: show that row open, down to it in the list.
    const latest = useRef({ category, viewer });
    latest.current = { category, viewer };
    useEffect(() => {
        const onShow = (e) => {
            const { questionId, answerId } = e.detail ?? {};
            // The event comes right after a dispatch: read the store as it is now, not as this page last rendered it.
            requestAnimationFrame(() => {
                const now = getState(), { category: cat, viewer: who } = latest.current;
                const q = liveQuestion(playbookOf(now), questionId) ?? { id: questionId, category: cat };
                const nextCat = cat === "all" || cat === q.category ? cat : q.category;
                setCategory(nextCat);
                setOpenIds(ids => ids.includes(q.id) ? ids : [...ids, q.id]);
                if (answerId && answerSet(now, q.id).alternates.some(a => a.id === answerId))
                    setAllIds(ids => ids.includes(q.id) ? ids : [...ids, q.id]);
                const index = questionsFor(now, { category: nextCat === "all" ? null : nextCat }).findIndex(x => x.id === q.id);
                setLimit(l => nextCat === cat ? Math.max(l, index + 1) : Math.max(QUESTIONS_PER_VIEW, index + 1));
                if (who.canMarkRead)
                    dispatch(playbookDispatch({ kind: "markRead", questionId: q.id }));
            });
        };
        window.addEventListener(PLAYBOOK_SHOW, onShow);
        return () => window.removeEventListener(PLAYBOOK_SHOW, onShow);
    }, [dispatch, getState]);
    const total = questionsFor(state).length;
    const questions = questionsFor(state, { category: category === "all" ? null : category });
    const shown = questions.slice(0, limit);
    const more = Math.min(questions.length - shown.length, QUESTIONS_PER_VIEW);
    const clubCategories = playbookOf(state).categories ?? [];
    const clubSelected = clubCategories.some(c => c.id === category);
    const showClub = moreCategories || clubSelected;
    const filter = (cat) => { setCategory(cat); setLimit(QUESTIONS_PER_VIEW); };
    const toggle = (id) => {
        if (openIds.includes(id)) {
            setOpenIds(openIds.filter(x => x !== id));
            // Collapsing the row of the answer in Details clears it too, so nothing stays selected out of sight.
            if (detail && liveQuestion(playbookOf(state), detail.questionId)?.id === id)
                rail.closeDetail();
            return;
        }
        setOpenIds([...openIds, id]);
        // A former officer only reads: nothing is written for them.
        if (viewer.canMarkRead && !isRead(state, viewer.id, id))
            dispatch(playbookDispatch({ kind: "markRead", questionId: id }));
    };
    const deleteQuestion = (id) => {
        // The focus moves to the next row, else the previous one, else "Add experience".
        const i = questions.findIndex(q => q.id === id), next = questions[i + 1] ?? questions[i - 1];
        dispatch(playbookDispatch({ kind: "deleteQuestion", questionId: id }));
        setOpenIds(ids => ids.filter(x => x !== id));
        if (detail && liveQuestion(playbookOf(state), detail.questionId)?.id === id)
            rail.closeDetail();
        focusSoon(() => (next ? rowButton(next.id) : null) ?? addButton.current);
    };
    const importStarter = () => {
        // Computed here, in the lazily loaded page, so the starter code stays out of the startup bundle; the reducer checks it.
        const add = starterPlaybook(state, playbookOf(state));
        dispatch(playbookDispatch({ kind: "importStarter", questions: add.questions, answers: add.answers }));
    };
    const openNew = () => { presses.current += 1; rail.show({ kind: "playbookNew", n: presses.current, ...(category === "all" ? {} : { category }) }); };
    const pick = (questionId, a) => {
        if (a && a.id === selectedId) {
            rail.closeDetail();
            return;
        }
        rail.show({ kind: "playbookAnswer", questionId, ...(a ? { answerId: a.id } : { compose: true }) });
    };
    const chip = (c) => _jsx("button", { type: "button", "aria-pressed": category === c.id, onClick: () => filter(c.id), children: c.label }, c.id);
    return _jsxs(_Fragment, { children: [_jsx(PageHead, { path: "/playbook", actions: viewer.officer && total > 0 && _jsx("button", { ref: addButton, type: "button", className: "btn btn-primary small", onClick: openNew, "data-testid": "pb-add-open", children: "+ Add experience" }) }), total === 0
                ? _jsxs("section", { className: "card pb-empty", "data-testid": "pb-empty", children: [_jsx("p", { children: "No questions yet." }), viewer.officer && _jsxs("div", { className: "action-row", children: [_jsx("button", { ref: addButton, type: "button", className: "btn btn-primary small", onClick: openNew, "data-testid": "pb-add-open", children: "+ Add experience" }), viewer.lead && _jsx("button", { type: "button", className: "btn small", onClick: importStarter, children: "Start from your handoff notes" })] })] })
                : _jsxs("section", { className: "card pb-list", "aria-label": "Questions", children: [_jsxs("div", { className: "seg pb-cats", role: "group", "aria-label": "Category", "data-testid": "pb-cats", children: [[{ id: "all", label: "All" }, ...PLAYBOOK_CATEGORIES].map(chip), clubCategories.length > 0 && _jsx("button", { type: "button", "aria-expanded": showClub, onClick: () => {
                                        if (!showClub) {
                                            setMoreCategories(true);
                                            return;
                                        }
                                        setMoreCategories(false);
                                        if (clubSelected)
                                            filter("all");
                                    }, children: "More" }), showClub && clubCategories.map(chip)] }), shown.length
                            ? _jsx("ul", { className: "pb-questions", children: shown.map(q => _jsx(QuestionRow, { q: q, viewer: viewer, read: isRead(state, viewer.id, q.id), open: openIds.includes(q.id), onToggle: () => toggle(q.id), onDelete: () => deleteQuestion(q.id), selectedId: selectedId, onPick: a => pick(q.id, a), showAll: allIds.includes(q.id), onShowAll: () => setAllIds(ids => [...ids, q.id]) }, q.id)) })
                            : _jsxs("p", { className: "empty", children: ["No questions here yet. ", _jsx("button", { type: "button", className: "link", onClick: () => filter("all"), children: "Show all" })] }), more > 0 && _jsxs("button", { type: "button", className: "btn small pb-show-more", onClick: () => setLimit(limit + QUESTIONS_PER_VIEW), children: ["Show ", more, " more"] })] })] });
}
