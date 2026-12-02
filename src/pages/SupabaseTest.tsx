/// <reference types="vite/client" />

import { useEffect, useState, type FormEvent } from "react"
import { createClient, type Session, type SupabaseClient } from "@supabase/supabase-js"

const columns = "id,title,created_at"
const eventLimit = 25
const titleLimit = 120

type TestEvent = { id: string; title: string; created_at: string }
type Database = {
  public: {
    Tables: {
      connection_test_events: {
        Row: TestEvent & { user_id: string }
        Insert: { title: string }
        Update: never
        Relationships: []
      }
    }
    Views: Record<never, never>
    Functions: Record<never, never>
  }
}
type Client = SupabaseClient<Database>

function configuredClient(): Client | null {
  const url = import.meta.env.VITE_SUPABASE_URL?.trim()
  const key = import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY?.trim()
  if (!url || !key) return null
  try {
    return createClient<Database>(url, key, { auth: { detectSessionInUrl: false } })
  } catch {
    return null
  }
}

const client = configuredClient()

function SignIn({ client }: { client: Client }) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState("")

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const form = new FormData(event.currentTarget)
    setBusy(true)
    setError("")
    try {
      const { error } = await client.auth.signInWithPassword({ email: String(form.get("email")).trim(), password: String(form.get("password")) })
      if (error) setError(error.message)
    } catch {
      setError("Could not reach Supabase. Try signing in again.")
    } finally {
      setBusy(false)
    }
  }

  return <form className="card" onSubmit={submit}>
    <header><h2>Sign in with a test account</h2></header>
    <div className="form-grid">
      <label className="field">Email<input required name="email" type="email" autoComplete="username" /></label>
      <label className="field">Password<input required name="password" type="password" autoComplete="current-password" /></label>
    </div>
    <div className="action-row"><button className="btn btn-primary" disabled={busy}>{busy ? "Signing in…" : "Sign in"}</button></div>
    {error && <p role="alert">Sign-in failed. {error}</p>}
  </form>
}

function TestEvents({ client, session }: { client: Client; session: Session }) {
  const [events, setEvents] = useState<TestEvent[] | null>(null)
  const [loadError, setLoadError] = useState("")
  const [title, setTitle] = useState("")
  const [pending, setPending] = useState<"save" | "sign-out" | null>(null)
  const [error, setError] = useState("")
  const [saved, setSaved] = useState(false)

  useEffect(() => {
    const request = new AbortController()
    async function loadEvents() {
      try {
        const result = await client.from("connection_test_events").select(columns).order("created_at", { ascending: false }).limit(eventLimit).abortSignal(request.signal)
        if (request.signal.aborted) return
        if (result.error) setLoadError(result.error.message)
        else setEvents(result.data)
      } catch {
        if (!request.signal.aborted) setLoadError("Could not reach Supabase.")
      }
    }
    void loadEvents()
    return () => request.abort()
  }, [client])

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const value = title.trim()
    if (!value || pending) return
    setPending("save")
    setError("")
    setSaved(false)
    try {
      const result = await client.from("connection_test_events").insert({ title: value }).select(columns).single()
      if (result.error) setError(`Could not save the test event. ${result.error.message}`)
      else {
        setEvents(previous => [result.data, ...(previous ?? [])].slice(0, eventLimit))
        setTitle("")
        setSaved(true)
      }
    } catch {
      setError("Could not save the test event. Reload before trying again.")
    } finally {
      setPending(null)
    }
  }

  async function signOut() {
    if (pending) return
    setPending("sign-out")
    setError("")
    try {
      const { error } = await client.auth.signOut({ scope: "local" })
      if (error) setError(`Could not sign out. ${error.message}`)
    } catch {
      setError("Could not sign out. Try again.")
    } finally {
      setPending(null)
    }
  }

  return <section className="card">
    <header><h2>Test events</h2><button type="button" className="btn" disabled={!!pending} onClick={signOut}>{pending === "sign-out" ? "Signing out…" : "Sign out"}</button></header>
    <p className="small muted">Signed in as {session.user.email}</p>
    <form onSubmit={save}>
      <label className="field">Event title<input required maxLength={titleLimit} value={title} onChange={event => { setTitle(event.target.value); setSaved(false) }} /></label>
      <div className="action-row"><button className="btn btn-primary" disabled={!title.trim() || !!pending || !events}>{pending === "save" ? "Saving…" : "Save test event"}</button></div>
    </form>
    {error && <p role="alert">{error}</p>}
    {saved && <p role="status">Test event saved.</p>}
    {loadError ? <p role="alert">Could not load test events. {loadError}</p>
      : !events ? <p role="status">Loading test events…</p>
      : events.length === 0 ? <p className="muted">No test events yet.</p>
      : <ul aria-label="Recent test events">{events.map(event => <li key={event.id}>{event.title}</li>)}</ul>}
  </section>
}

export default function SupabaseTest() {
  const [session, setSession] = useState<Session | null | undefined>(undefined)

  useEffect(() => {
    if (!client) return
    const { data: { subscription } } = client.auth.onAuthStateChange((_event, current) => setSession(current))
    return () => subscription.unsubscribe()
  }, [])

  return <div className="shell single"><main id="main">
    <header className="page-head"><h1>Supabase connection test</h1></header>
    {!client ? <p className="card" role="alert">Check VITE_SUPABASE_URL and VITE_SUPABASE_PUBLISHABLE_KEY in the Netlify Deploy Preview build settings, then redeploy.</p>
      : session === undefined ? <p role="status">Checking sign-in…</p>
      : session ? <TestEvents key={session.user.id} client={client} session={session} />
      : <SignIn client={client} />}
  </main></div>
}
