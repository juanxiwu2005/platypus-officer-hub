/**
 * Key-order-insensitive JSON equality. Server mode stores the club record as Postgres `jsonb`, which does not keep the order of
 * object keys, so a record that went through the server can hold the same values as a freshly built one in a different key order.
 * `JSON.stringify(a) === JSON.stringify(b)` then reports a difference that is not there (it blocked creating events from the
 * standard workflow: "School deadlines come from the rule engine."). Array order still counts; `undefined` properties are skipped,
 * as JSON does.
 */
export function stableJson(value: unknown): string {
  return JSON.stringify(sortKeys(value)) ?? "undefined"
}

export function sameJson(a: unknown, b: unknown): boolean {
  return a === b || stableJson(a) === stableJson(b)
}

function sortKeys(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(sortKeys)
  if (!value || typeof value !== "object") return value
  const record = value as Record<string, unknown>
  if (typeof (record as { toJSON?: unknown }).toJSON === "function") return value
  const out: Record<string, unknown> = Object.create(null)
  for (const key of Object.keys(record).sort()) out[key] = sortKeys(record[key])
  return out
}
