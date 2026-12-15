// @vitest-environment node
import { afterEach, describe, expect, it, vi } from "vitest"
import cleanup from "../../netlify/functions/task-files-cleanup.mts"
import { TASK_FILE_READS_ENV, TASK_FILES_ENV } from "../taskDetails/contracts"

afterEach(() => {
  vi.unstubAllEnvs()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

describe("scheduled task file cleanup", () => {
  it("cleanup failure returns 204 and only logs a generic line", async () => {
    vi.stubEnv(TASK_FILES_ENV, "on")
    vi.stubEnv("SUPABASE_URL", "https://fictional.supabase.co")
    vi.stubEnv("SUPABASE_SECRET_KEY", "sb_secret_fixture")
    const fetcher = vi.fn<typeof fetch>(async () => Response.json({ message: "database unavailable" }, { status: 503 }))
    vi.stubGlobal("fetch", fetcher)
    const log = vi.spyOn(console, "error").mockImplementation(() => {})
    const response = await cleanup()
    expect(response.status).toBe(204)
    expect(fetcher).toHaveBeenCalled()
    expect(log).toHaveBeenCalledWith("Task file cleanup could not finish this run.")
  })

  it("does nothing while both task file switches are off", async () => {
    vi.stubEnv(TASK_FILES_ENV, "")
    vi.stubEnv(TASK_FILE_READS_ENV, "")
    vi.stubEnv("SUPABASE_URL", "https://fictional.supabase.co")
    vi.stubEnv("SUPABASE_SECRET_KEY", "sb_secret_fixture")
    const fetcher = vi.fn<typeof fetch>()
    vi.stubGlobal("fetch", fetcher)
    expect((await cleanup()).status).toBe(204)
    expect(fetcher).not.toHaveBeenCalled()
  })
})
