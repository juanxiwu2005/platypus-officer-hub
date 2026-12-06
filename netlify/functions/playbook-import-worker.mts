import type { Config } from "@netlify/functions"
import { importAirReady, runPlaybookImportJob, verifyImportJob } from "../lib/playbookImportJob.mts"
import { boundedBody, readPlaybookOriginal, supabasePlaybookImportDb } from "../lib/playbookImportStorage.mts"
import { documentSections } from "../lib/playbookImportDocument.mts"
import { supabaseConfig } from "../lib/supabase.mts"

export default async (req: Request) => {
  const config = supabaseConfig(), header = req.headers.get("x-playbook-job")
  if (req.method !== "POST" || process.env.PLATYPUS_PLAYBOOK_IMPORT !== "on" || !config || !header || !/^[0-9a-f]{64}$/.test(header) || !importAirReady()) return
  try {
    const raw = await boundedBody(new Response(req.body, { headers: req.headers }), 512)
    const job = verifyImportJob(config.key, new TextDecoder("utf-8", { fatal: true }).decode(raw), header)
    if (!job) return
    await runPlaybookImportJob(job, supabasePlaybookImportDb(config), item => readPlaybookOriginal(config, item), documentSections)
  } catch { console.error("Private Playbook import background job failed") }
}

export const config: Config = { path: "/api/club/playbook-import/worker", method: "POST", background: true }
