import { MAX_CHECKLIST_ITEMS, MAX_CHECKLIST_MODULES, MAX_ITEM_TITLE, MAX_MODULE_ITEMS, MAX_MODULE_TITLE, capText, countItems } from "../../../lib/checklist";
import { addPasted } from "../../../lib/checklistParse";
/** A new item for every role, from a typed or pasted line. The title is capped like a saved one (MAX_ITEM_TITLE). */
export const newItem = (id, from = { title: "" }) => ({
    id, title: capText(from.title, MAX_ITEM_TITLE), ...(from.when ? { when: from.when } : {}), everyone: true, roleIds: [], hiddenFor: [],
});
export const newModule = (id, title) => ({ id, title: capText(title, MAX_MODULE_TITLE), when: "none", items: [] });
/** Where an item sits: module index and item index, or null. */
export function locate(c, itemId) {
    for (let mi = 0; mi < c.modules.length; mi++) {
        const ii = c.modules[mi].items.findIndex(i => i.id === itemId);
        if (ii >= 0)
            return { mi, ii };
    }
    return null;
}
const withModules = (c, modules) => ({ ...c, modules });
export const patchModule = (c, moduleId, patch) => withModules(c, c.modules.map(m => m.id === moduleId ? { ...m, ...patch } : m));
export const mapItem = (c, itemId, fn) => withModules(c, c.modules.map(m => m.items.some(i => i.id === itemId) ? { ...m, items: m.items.map(i => i.id === itemId ? fn(i) : i) } : m));
/** A typed or pasted line applied to an existing item: a capped title, and when only where the line set it. */
export const applyLine = (i, line) => ({ ...i, title: capText(line.title, MAX_ITEM_TITLE), ...(line.when ? { when: line.when } : {}) });
/** How many more items the module can take, within the module and checklist limits. */
export const roomIn = (c, m) => Math.max(0, Math.min(MAX_MODULE_ITEMS - m.items.length, MAX_CHECKLIST_ITEMS - countItems(c)));
export const canAddModule = (c) => c.modules.length < MAX_CHECKLIST_MODULES;
/** Inserts items into a module at `index`, dropping what does not fit. */
export function insertItems(c, moduleId, index, items) {
    const m = c.modules.find(x => x.id === moduleId);
    if (!m)
        return c;
    const fit = items.slice(0, roomIn(c, m));
    if (!fit.length)
        return c;
    return withModules(c, c.modules.map(x => x.id === moduleId ? { ...x, items: [...x.items.slice(0, index), ...fit, ...x.items.slice(index)] } : x));
}
export const removeItem = (c, itemId) => withModules(c, c.modules.map(m => m.items.some(i => i.id === itemId) ? { ...m, items: m.items.filter(i => i.id !== itemId) } : m));
export const removeModule = (c, moduleId) => withModules(c, c.modules.filter(m => m.id !== moduleId));
/* ───────────── Moving (drag and drop, or the handle's keyboard mode) ───────────── */
/**
 * Moves an item to `index` in module `moduleId`, where `index` counts the target module's items as they are once the item has been
 * taken out (0 = first; the module's length = the end, which is also how an empty module is filled). An index past the end is
 * clamped. The same checklist comes back when nothing changes, the item or module is unknown, or another module is full
 * (MAX_MODULE_ITEMS): use `moduleFullFor` to tell that case apart.
 */
export function moveItemTo(c, itemId, moduleId, index) {
    const at = locate(c, itemId), to = c.modules.findIndex(m => m.id === moduleId);
    if (!at || to < 0)
        return c;
    if (to !== at.mi && c.modules[to].items.length >= MAX_MODULE_ITEMS)
        return c;
    const item = c.modules[at.mi].items[at.ii];
    const modules = c.modules.map((m, k) => k === at.mi ? { ...m, items: m.items.filter(i => i.id !== itemId) } : m);
    const target = modules[to], i = Math.max(0, Math.min(Math.trunc(index), target.items.length));
    if (to === at.mi && i === at.ii)
        return c;
    modules[to] = { ...target, items: [...target.items.slice(0, i), item, ...target.items.slice(i)] };
    return withModules(c, modules);
}
/** True when the item cannot go into `moduleId` because that other module already holds MAX_MODULE_ITEMS. */
export const moduleFullFor = (c, itemId, moduleId) => {
    const m = c.modules.find(x => x.id === moduleId);
    return !!m && !m.items.some(i => i.id === itemId) && m.items.length >= MAX_MODULE_ITEMS;
};
/** Moves a module to `index` among the other modules (counted without it). Clamped; the same checklist when nothing changes. */
export function moveModuleTo(c, moduleId, index) {
    const from = c.modules.findIndex(m => m.id === moduleId);
    if (from < 0)
        return c;
    const rest = c.modules.filter(m => m.id !== moduleId), i = Math.max(0, Math.min(Math.trunc(index), rest.length));
    if (i === from)
        return c;
    return withModules(c, [...rest.slice(0, i), c.modules[from], ...rest.slice(i)]);
}
/**
 * Where one Arrow Up / Down press takes an item in keyboard mode: one place within its module, and from the top or bottom of
 * a module into the neighbouring one (as its last or first item; an empty module counts as one place). Null at the very start
 * or end of the checklist. A full neighbour is still returned: itemStepWithRoom (the editor's keyboard mode) passes over it.
 */
export function itemStep(c, itemId, dir) {
    const at = locate(c, itemId);
    if (!at)
        return null;
    const m = c.modules[at.mi], ii = at.ii + dir;
    if (ii >= 0 && ii < m.items.length)
        return { moduleId: m.id, index: ii };
    const next = c.modules[at.mi + dir];
    if (!next)
        return null;
    return { moduleId: next.id, index: dir < 0 ? next.items.length : 0 };
}
/**
 * itemStep for the keyboard mode, which can do what a pointer drag can: a full module (MAX_MODULE_ITEMS) next in the arrow's
 * direction is passed over, and the item enters the first module beyond it that has room (as its last or first item).
 * `skipped` lists the full modules passed. When every module that way is full, `full` is the first of them (the move is refused).
 * Null at the very start or end of the checklist.
 */
export function itemStepWithRoom(c, itemId, dir) {
    const step = itemStep(c, itemId, dir);
    if (!step)
        return null;
    const skipped = [];
    for (let mi = c.modules.findIndex(m => m.id === step.moduleId); mi >= 0 && mi < c.modules.length; mi += dir) {
        const m = c.modules[mi];
        if (!moduleFullFor(c, itemId, m.id))
            return !skipped.length ? { ...step, skipped } : { moduleId: m.id, index: dir < 0 ? m.items.length : 0, skipped };
        skipped.push(m);
    }
    return { full: skipped[0] };
}
/** Where an item or module sits, for announcements: "position 2 of 5". */
export function itemPlace(c, itemId) {
    const at = locate(c, itemId);
    if (!at)
        return null;
    const module = c.modules[at.mi];
    return { module, position: at.ii + 1, of: module.items.length };
}
/* ───────────── Where focus goes after a row disappears ───────────── */
/** After deleting an item: the previous item in its module, else the next one, else the module (its name). */
export function focusAfterRemoveItem(c, itemId) {
    const at = locate(c, itemId);
    if (!at)
        return null;
    const m = c.modules[at.mi], near = m.items[at.ii - 1] ?? m.items[at.ii + 1];
    return near ? { item: near.id } : { module: m.id };
}
/** After deleting a module: the previous module, else the next one, else null (the checklist is empty). */
export function focusAfterRemoveModule(c, moduleId) {
    const i = c.modules.findIndex(m => m.id === moduleId);
    if (i < 0)
        return null;
    return (c.modules[i - 1] ?? c.modules[i + 1])?.id ?? null;
}
export const LIMIT_REASON = {
    module: `a module holds at most ${MAX_MODULE_ITEMS}`,
    total: `the checklist holds at most ${MAX_CHECKLIST_ITEMS} items`,
    modules: `the checklist holds at most ${MAX_CHECKLIST_MODULES} modules`,
};
/** The limit that stops more items going into `m` (checked before inserting). */
export const limitIn = (c, m) => MAX_CHECKLIST_ITEMS - countItems(c) < MAX_MODULE_ITEMS - m.items.length ? "total" : "module";
/** "Added 57 of 60 items: a module holds at most 60." when a limit cut an addition, else null. */
export function limitNote(r) {
    if (!r.limit || r.added >= r.requested)
        return null;
    if (r.requested === 1)
        return `No room for another item: ${LIMIT_REASON[r.limit]}.`;
    return `Added ${r.added} of ${r.requested} items: ${LIMIT_REASON[r.limit]}.`;
}
/** Pasted items that addPasted would try to add: a non-empty title in a module with a non-empty name. */
const pastedItems = (parsed) => parsed.modules.filter(pm => capText(pm.title, MAX_MODULE_TITLE)).reduce((n, pm) => n + pm.items.filter(i => capText(i.title, MAX_ITEM_TITLE)).length, 0);
/** addPasted (the Paste a list panel), counting what the limits left out. */
export function addPastedCounted(c, parsed, makeId) {
    const checklist = addPasted(c, parsed, makeId);
    const requested = pastedItems(parsed), added = countItems(checklist) - (c ? countItems(c) : 0);
    if (added >= requested)
        return { checklist, requested, added, limit: null };
    const named = (title) => checklist.modules.some(m => m.title.trim().toLowerCase() === title.toLowerCase());
    const lostModule = parsed.modules.some(pm => { const t = capText(pm.title, MAX_MODULE_TITLE); return t && pm.items.length > 0 && !named(t); });
    return { checklist, requested, added, limit: countItems(checklist) >= MAX_CHECKLIST_ITEMS ? "total" : lostModule ? "modules" : "module" };
}
/**
 * Several lines pasted into one item's title. `parsed` comes from parsePastedList(text, ""), so the lines before any
 * "Section:" line arrive in a module with an empty name. This matches the Paste a list panel: those leading lines go right
 * below the item, in its module (the first one becomes the item's title when that title is empty), and the lines after a
 * "Section:" line go to that module, an existing one with the same name or a new one at the end, as Add to checklist does.
 * `focus` is the last item placed below the row (or the row itself), so typing can continue there.
 */
export function pasteIntoItem(c, itemId, parsed, makeId) {
    const at = locate(c, itemId);
    if (!at)
        return { checklist: c, requested: 0, added: 0, limit: null, focus: null };
    const moduleId = c.modules[at.mi].id;
    const here = parsed.modules.filter(pm => !pm.title).flatMap(pm => pm.items).filter(i => capText(i.title, MAX_ITEM_TITLE));
    const elsewhere = { modules: parsed.modules.filter(pm => pm.title) };
    const replaceSelf = here.length > 0 && !c.modules[at.mi].items[at.ii].title.trim();
    let next = replaceSelf ? mapItem(c, itemId, i => applyLine(i, here[0])) : c;
    const below = (replaceSelf ? here.slice(1) : here).map(line => newItem(makeId(), line));
    const module = next.modules[at.mi], room = roomIn(next, module);
    const hereLimit = below.length > room ? limitIn(next, module) : null;
    next = insertItems(next, moduleId, at.ii + 1, below);
    const placed = below.slice(0, room);
    let requested = below.length + (replaceSelf ? 1 : 0), added = placed.length + (replaceSelf ? 1 : 0), limit = hereLimit;
    if (elsewhere.modules.length) {
        const more = addPastedCounted(next, elsewhere, makeId);
        next = more.checklist;
        requested += more.requested;
        added += more.added;
        limit ?? (limit = more.limit);
    }
    return { checklist: next, requested, added, limit, focus: placed.at(-1)?.id ?? (replaceSelf ? itemId : null) };
}
