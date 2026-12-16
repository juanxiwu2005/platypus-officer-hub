/** The Supabase address and publishable key the browser uses for sign-in. Both are public by design; the secret key never reaches the browser. */
export interface ServerConfig {
  url: string
  publishableKey: string
}

type Env = Record<string, string | undefined>
const viteEnv = (): Env => (import.meta as unknown as { env?: Env }).env ?? {}

export function serverConfig(env: Env = viteEnv()): ServerConfig | null {
  const url = (env.VITE_SUPABASE_URL ?? "").trim().replace(/\/+$/, "")
  const publishableKey = (env.VITE_SUPABASE_PUBLISHABLE_KEY ?? "").trim()
  if (!/^https:\/\/[a-z0-9-]+\.supabase\.co$/.test(url) || !publishableKey) return null
  // A secret key must never be built into the page.
  if (/^sb_secret_/.test(publishableKey)) return null
  return { url, publishableKey }
}
