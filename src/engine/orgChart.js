/** How far (in columns) the first advisor stands from the president. */
export const BESIDE = 1.25;
export function reportingStructure(roles) {
    const ids = new Set(roles.map(r => r.id));
    const bossOf = (r) => r.reportsToId && r.reportsToId !== r.id && ids.has(r.reportsToId) ? r.reportsToId : null;
    const president = roles.find(r => r.fn === "president");
    const beside = president ? roles.filter(r => r.fn === "advisor" && !bossOf(r) && r.id !== president.id) : [];
    const besideIds = new Set(beside.map(r => r.id));
    const kids = new Map();
    for (const r of roles) {
        const b = bossOf(r);
        if (b)
            kids.set(b, [...(kids.get(b) ?? []), r]);
    }
    const roots = [...roles.filter(r => !bossOf(r) && r.fn !== "advisor"), ...roles.filter(r => !bossOf(r) && r.fn === "advisor" && !besideIds.has(r.id))];
    return { president, beside, kids, roots };
}
export function orgChart(roles) {
    // Advisors who report to nobody are placed beside the president once the rest of the chart is laid out.
    const { president, beside, kids, roots } = reportingStructure(roles);
    const besideIds = new Set(beside.map(r => r.id));
    const placed = new Map();
    const edges = [];
    let next = 0;
    const node = (r, level, col) => ({ id: r.id, title: r.displayName, level, col, advisor: r.fn === "advisor", vacant: !r.holderId });
    const place = (r, level, path) => {
        const mine = (kids.get(r.id) ?? []).filter(k => !path.has(k.id) && !placed.has(k.id));
        const below = mine.map(k => { edges.push({ from: r.id, to: k.id }); return place(k, level + 1, new Set([...path, r.id])); });
        const col = below.length ? (below[0].col + below[below.length - 1].col) / 2 : next++;
        const n = node(r, level, col);
        placed.set(r.id, n);
        return n;
    };
    for (const r of roots)
        if (!placed.has(r.id))
            place(r, 0, new Set());
    // Anything left is part of a loop in the links; show it at the top so nothing disappears.
    for (const r of roles)
        if (!placed.has(r.id) && !besideIds.has(r.id))
            place(r, 0, new Set());
    // The advisors beside the president: the next free column to the right, else the next free one to the left, on the president's level.
    const pres = president ? placed.get(president.id) : undefined;
    if (pres) {
        const taken = (level, col) => [...placed.values()].some(n => n.level === level && Math.abs(n.col - col) < 1);
        // The first advisor is a quarter column further out than a neighbour would be, so the dashed line between the two boxes can be seen.
        let right = pres.col + BESIDE - 1, left = pres.col - BESIDE + 1;
        for (const a of beside) {
            let col;
            if (!taken(pres.level, right + 1))
                col = right = right + 1;
            else if (!taken(pres.level, left - 1))
                col = left = left - 1;
            else {
                do
                    right++;
                while (taken(pres.level, right));
                col = right;
            }
            placed.set(a.id, node(a, pres.level, col));
            edges.push({ from: president.id, to: a.id, kind: "advisory" });
        }
    }
    // A column on the left of column 0 moves the whole chart right, so every column is 0 or more.
    const shift = Math.max(0, -Math.min(0, ...[...placed.values()].map(n => n.col)));
    const nodes = roles.map(r => placed.get(r.id)).filter((n) => !!n).map(n => shift ? { ...n, col: n.col + shift } : n);
    const columns = nodes.length ? Math.max(...nodes.map(n => n.col)) + 1 : 1;
    return { nodes, edges, levels: Math.max(0, ...nodes.map(n => n.level)) + 1, columns: Math.max(1, columns) };
}
