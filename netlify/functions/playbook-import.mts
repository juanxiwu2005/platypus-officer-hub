import type { Config, Context } from "@netlify/functions"
import { IMPORT_FILE_BYTES } from "../../src/server/playbookImport/contract.ts"
import { handlePlaybookImport } from "../../src/server/playbookImport/handler.ts"
import { supabaseConfig } from "../lib/supabase.mts"
import { BadRequest, json, rateLimit, readJSON, TooManyRequests } from "../lib/http.mts"
import { digest, supabasePlaybookImportDb } from "../lib/playbookImportStorage.mts"
import { readDriveOriginal } from "../lib/playbookImportDrive.mts"
import { importAirReady, importWorkerUrl, queueImport } from "../lib/playbookImportJob.mts"

const rejected = (status: number, reason: string, message: string) => json({ ok: false, reason, message }, status)

export default async (req: Request, context: Context) => {
  if (req.method !== "GET" && req.method !== "POST") return rejected(405, "invalid", "Use GET or POST.")
  const config = supabaseConfig()
  if (process.env.PLATYPUS_PLAYBOOK_IMPORT !== "on" || !config) {
    return rejected(503, "unavailable", "Handoff import is unavailable on this preview.")
  }
  const worker = importWorkerUrl(context?.deploy?.id, context?.site?.name)
  const auth = req.headers.get("authorization") ?? ""
  const token = /^Bearer [\w.-]{20,4096}$/.test(auth) ? auth.slice(7) : null
  if (!token) return rejected(401, "signin", "Sign in to import handoff documents.")
  try {
    let body: unknown
    if (req.method === "POST") {
      body = await readJSON(req, Math.ceil(IMPORT_FILE_BYTES / 3) * 4 + 4_096)
      const op = (body as { op?: unknown }).op
      if ((op === "submit" || op === "retry") && (!worker || !importAirReady())) {
        return rejected(503, "unavailable", "Document extraction is unavailable on this preview.")
      }
    }
    else rateLimit(req)
    const reply = await handlePlaybookImport({ method: req.method, token, body, query: new URL(req.url).searchParams, now: Date.now() }, {
      db: supabasePlaybookImportDb(config), digest: async data => digest(data), readDrive: readDriveOriginal,
      queue: async (clubId, id, revision) => {
        if (!worker) throw new Error("Importer worker unavailable")
        await queueImport(worker, config.key, clubId, id, revision)
      },
    })
    return json(reply.body, reply.status)
  } catch (error) {
    if (error instanceof BadRequest) return rejected(400, "invalid", error.message)
    if (error instanceof TooManyRequests) return rejected(429, "rate_limited", error.message)
    console.error("Private Playbook import request failed")
    return rejected(503, "unavailable", "Handoff import storage is unavailable. Try again later.")
  }
}

export const config: Config = { path: "/api/club/playbook-import" }
