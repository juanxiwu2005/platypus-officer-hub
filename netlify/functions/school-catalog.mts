import type { Config } from "@netlify/functions"
import { fail, json, rateLimit, TooManyRequests } from "../lib/http.mts"
import { rest, supabaseClubDb, supabaseConfig } from "../lib/supabase.mts"

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/** Read the club's explicit source revisions. The existing scheduling engine still uses the bundled ASU rules. */
export default async (req: Request): Promise<Response> => {
  if (req.method !== "GET") return json({ ok: false, reason: "invalid", message: "Use GET." }, 405)
  const clubId = new URL(req.url).searchParams.get("club") ?? ""
  if (!UUID.test(clubId)) return json({ ok: false, reason: "invalid", message: "Choose a club." }, 400)
  const header = req.headers.get("authorization") ?? ""
  if (!/^Bearer [\w.-]{20,4096}$/.test(header))
    return json({ ok: false, reason: "signin", message: "Sign in again to continue." }, 401)
  const config = supabaseConfig()
  if (!config) return json({ ok: false, reason: "unavailable", message: "The school catalog is unavailable." }, 503)
  try {
    rateLimit(req)
    const user = await supabaseClubDb(config).userFromToken(header.slice(7))
    if (!user) return json({ ok: false, reason: "signin", message: "Sign in again to continue." }, 401)
    // Do not accept an account id or a revision id supplied by the browser. The RPC checks membership and the club's current binding.
    const catalog = await rest<{ status: "bound" | "unbound" } | null>(config, "rpc/read_club_school_catalog", {
      method: "POST", body: JSON.stringify({ p_user: user.id, p_club: clubId }),
    })
    if (!catalog) return json({ ok: false, reason: "not_member", message: "You cannot read the school catalog for this club." }, 403)
    return json({ ok: true, clubId, catalog, appliesToScheduling: false })
  } catch (error) {
    if (error instanceof TooManyRequests) return fail(error)
    return json({ ok: false, reason: "unavailable", message: "The school catalog is unavailable." }, 503)
  }
}

export const config: Config = { path: "/api/club/catalog" }
