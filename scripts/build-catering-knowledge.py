"""
Builds netlify/lib/catering-data.mts from the ASU Catering & Funding Planner (a single HTML page with the data in a
<script type="application/json" id="catalog"> block). Run: python3 -I scripts/build-catering-knowledge.py <planner.html>
The output holds searchable passages for Ask: one per restaurant, its catering menu in parts, and one per planning package.
Server only: the browser never loads it. Dates are written as month and year, so the Ask date check never sees a calendar day.
"""
import base64, gzip, json, re, sys
from datetime import datetime

MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"]

def month(v):
    try:
        d = datetime.fromisoformat(str(v)[:19]); return f"{MONTHS[d.month - 1]} {d.year}"
    except Exception:
        return ""

def clean(v):
    if v is None: return ""
    s = re.sub(r"\s+", " ", str(v)).strip()
    s = re.sub(r"\b\d{4}-\d{2}-\d{2}(?:T[\d:]+)?\b", lambda m: month(m.group(0)), s)
    return s

def money(v):
    return f"${v:,.2f}".replace(".00", "") if isinstance(v, (int, float)) else ""

def catalog(path):
    h = open(path, encoding="utf-8").read()
    m = re.search(r'<script type="application/json" id="catalog">', h)
    if not m: raise SystemExit("No catalog block in this file")
    return json.loads(h[m.end():h.find("</script>", m.end())])

def chunks(header, lines, size=900):
    out, cur = [], header
    for line in lines:
        if len(cur) + len(line) + 1 > size and cur != header:
            out.append(cur); cur = header + " (continued)"
        cur += "\n" + line
    if cur != header: out.append(cur)
    return out

def build(d):
    rest = {r["record_id"]: r for r in d["restaurants"]}
    passages = []
    for r in d["restaurants"]:
        name = clean(r.get("business_name") or r.get("brand"))
        kinds = ", ".join(x for x in [clean(r.get("food_type")), clean(r.get("cuisine")), clean(r.get("service_style")), clean(r.get("chain_or_local"))] if x)
        parts = [f"Restaurant: {name} ({kinds})."]
        addr = ", ".join(x for x in [clean(r.get("street_address")).title(), clean(r.get("city")), clean(r.get("zip"))] if x)
        if addr: parts.append(f"Address: {addr}" + (f", about {r['approx_miles_from_MU']} miles from the Memorial Union." if r.get("approx_miles_from_MU") is not None else "."))
        if r.get("price_tier"): parts.append(f"Price level: {clean(r['price_tier'])}.")
        diet = [f"{label}: {clean(r.get(key))}" for key, label in [("vegetarian", "vegetarian"), ("vegan", "vegan"), ("halal", "halal"), ("gluten_free", "gluten free")] if r.get(key)]
        if diet: parts.append("Diet options: " + "; ".join(diet) + ".")
        for key, label in [("peanut_tree_nut", "Peanuts and tree nuts"), ("shellfish_crustacean", "Shellfish"), ("other_allergens", "Other allergens"), ("order_channels", "How to order"), ("delivery_or_pickup", "Delivery or pickup"), ("min_order", "Minimum order"), ("lead_time", "Order ahead"), ("notes", "Notes"), ("research_note", "Research note")]:
            if r.get(key): parts.append(f"{label}: {clean(r[key])}.")
        insp = r.get("latest_inspection_grade") or r.get("inspection_grade")
        if insp: parts.append(f"Latest county inspection ({month(r.get('latest_inspection_date')) or 'date not listed'}): grade {clean(insp)}, {r.get('latest_inspection_priority_violations', 0) or 0} priority violations.")
        url = r.get("catering_menu_url") or None
        passages.append({"id": r["record_id"], "kind": "restaurant", "label": name, "url": url, "text": " ".join(p.replace("..", ".") for p in parts)})
        items = [m for m in d["menu"] if m["record_id"] == r["record_id"]]
        lines = []
        for m in items:
            bits = [clean(m.get("item_name"))]
            if m.get("category"): bits[0] += f" ({clean(m['category'])})"
            if m.get("listed_price_usd") is not None: bits.append(f"listed {money(m['listed_price_usd'])}")
            if m.get("listed_serving_size"): bits.append(clean(m["listed_serving_size"]))
            if m.get("estimated_price_per_standard_serving_usd") is not None: bits.append(f"about {money(m['estimated_price_per_standard_serving_usd'])} per serving")
            note = clean(m.get("dietary_allergen_notes"))
            if note and note.lower() != "not stated": bits.append(note)
            lines.append("- " + "; ".join(b for b in bits if b))
        for text in chunks(f"Catering menu of {name}:", lines):
            passages.append({"id": r["record_id"], "kind": "menu", "label": f"{name} menu", "url": url, "text": text})
    for t in d["templates"]:
        first = clean(t.get("applies_to_record_ids")).split(";")[0].strip()
        r = rest.get(first, {})
        name = clean(t.get("restaurant_name"))
        band = clean(t.get("headcount_band"))
        lo, hi = (int(x) for x in band.split("-")) if re.fullmatch(r"\d+-\d+", band) else (0, 0)
        text = " ".join(x for x in [
            f"Planning package: {name}, {clean(t.get('price_option'))} option for {band} people (planned for {t.get('planning_headcount')}).",
            f"Estimated total {money(t.get('estimated_total_usd'))}, about {money(t.get('estimated_per_person_usd'))} per person (target {money(t.get('target_per_person_min_usd'))} to {money(t.get('target_per_person_max_usd'))} per person: {clean(t.get('budget_fit_status'))}).",
            f"Includes: {clean(t.get('included_items_summary'))}.",
            f"Food {money(t.get('food_subtotal_usd'))}, drinks {money(t.get('beverage_subtotal_usd'))}, supplies {money(t.get('supplies_subtotal_usd'))}, delivery {money(t.get('delivery_estimate_usd'))}, tip {money(t.get('tip_estimate_usd'))}, tax {money(t.get('tax_estimate_usd'))}.",
            f"Special diet meals planned: {t.get('vegetarian_meals', 0)} vegetarian, {t.get('vegan_meals', 0)} vegan, {t.get('gluten_free_meals', 0)} gluten free, {t.get('milk_free_meals', 0)} milk free.",
            f"Event type: {clean(t.get('event_type'))}." if t.get("event_type") else "",
            f"Notes: {clean(t.get('planning_notes'))}" if t.get("planning_notes") else "",
            "Prices are planning estimates, not a quote from the restaurant." if t.get("contains_vendor_quote") != "yes" else "",
        ] if x)
        passages.append({"id": t["template_id"], "kind": "package", "label": f"{name} package, {clean(t.get('price_option'))}, {band} people", "url": r.get("catering_menu_url") or None, "text": text, "band": [lo, hi]})
    return passages

if __name__ == "__main__":
    data = build(catalog(sys.argv[1]))
    raw = json.dumps(data, ensure_ascii=True, separators=(",", ":")).encode()
    b64 = base64.b64encode(gzip.compress(raw, 9, mtime=0)).decode()
    lines = [b64[i:i + 2000] for i in range(0, len(b64), 2000)]
    out = sys.argv[2] if len(sys.argv) > 2 else "netlify/lib/catering-data.mts"
    with open(out, "w", encoding="utf-8") as f:
        f.write('import { gunzipSync } from "node:zlib"\n\n')
        f.write("/**\n * Restaurants near campus, their catering menus and planning packages, from the club's ASU Catering & Funding Planner\n")
        f.write(" * (researched in November 2026). Generated by scripts/build-catering-knowledge.py; do not edit by hand. Server only: never import\n")
        f.write(" * this from src/, so the data stays out of the browser bundle.\n */\n")
        f.write("export interface CateringPassage { id: string; kind: \"restaurant\" | \"menu\" | \"package\"; label: string; url: string | null; text: string; band?: [number, number] }\n\n")
        f.write("const DATA = [\n" + ",\n".join(json.dumps(l) for l in lines) + ",\n].join(\"\")\n\n")
        f.write("let cache: CateringPassage[] | null = null\n")
        f.write("export function cateringPassages(): CateringPassage[] {\n  return cache ??= JSON.parse(gunzipSync(Buffer.from(DATA, \"base64\")).toString(\"utf8\")) as CateringPassage[]\n}\n")
        f.write(f"\n/** When the planner's research was done; prices and menus may have changed since. */\nexport const CATERING_CHECKED = \"November 2026\"\nexport const CATERING_PASSAGE_COUNT = {len(data)}\n")
    print(len(data), "passages,", len(raw), "bytes raw,", len(b64), "base64")
