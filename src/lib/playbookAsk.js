import { compareAnswers, liveQuestion, PLAYBOOK_CATEGORIES, playbookOf } from "../data/playbook";
import { policySourceById } from "../data/policyCatalog";
import { sourceName } from "./sourceNames";
import { MAX_ASK_ITEMS } from "./playbookAskWire";
/** The Ask context for one question (followed through merges), or null when the question is not in the Playbook. */
export function playbookAskContext(s, questionId) {
    const p = playbookOf(s);
    const q = liveQuestion(p, questionId);
    if (!q || q.mergedInto)
        return null;
    const answers = p.answers.filter(a => a.questionId === q.id);
    const ranked = (kind) => answers.filter(a => a.kind === kind).sort(compareAnswers).slice(0, MAX_ASK_ITEMS);
    const author = (a) => (a.authorId && s.people.find(x => x.id === a.authorId)?.name) || null;
    const category = [...PLAYBOOK_CATEGORIES, ...(p.categories ?? [])].find(c => c.id === q.category)?.label ?? q.category;
    return {
        kind: "playbook-question",
        questionId: q.id,
        question: q.text,
        category,
        rules: ranked("rule").map(a => ({ policyId: a.policyId ?? "", sourceName: a.policyId ? sourceName(a.policyId) : "", sourceUrl: a.policyId ? policySourceById(a.policyId)?.sourceUrl ?? null : null, text: a.text })),
        clubRules: ranked("club").map(a => ({ answerId: a.id, text: a.text, author: author(a), on: a.verifiedOn ?? a.on })),
        tips: ranked("experience").map(a => ({ answerId: a.id, text: a.text, author: author(a), on: a.verifiedOn ?? a.on, likes: a.votes.up.length, dislikes: a.votes.down.length })),
    };
}
