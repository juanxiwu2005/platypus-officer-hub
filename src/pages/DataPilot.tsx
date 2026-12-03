/// <reference types="vite/client" />

import { createClient, type Session, type SupabaseClient } from "@supabase/supabase-js"
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type FormEvent } from "react"
import { PilotReminderSettings } from "../components/settings/PilotReminderSettings"
import type { LoadedClubRules, PilotClubRules } from "../data/pilotClubRules"
import { APPEARANCES, APPEARANCE_LABELS, applyAppearance, type Appearance } from "../lib/appearance"

type Club = { id: string; name: string; schoolName: string; canCreateTask: boolean }
type Preferences = { locale: string; theme: Appearance; timeZone: string; version: number }
type Account = { clubs: Club[]; preferences: Preferences }
type Member = { id: string; displayName: string }
type Task = { id: string; title: string; assigneeId: string | null; dueOn: string | null; status: "todo" | "done"; version: number }
type ClubData = { members: Member[]; tasks: Task[] }
type TaskDraft = { title: string; assigneeId: string | null; dueOn: string | null }
type TaskAttempt = TaskDraft & { requestId: string }
type RequestOptions = { clubId?: string; section?: "rules"; method?: "POST" | "PATCH"; body?: object; signal: AbortSignal }
type Api = <T>(options: RequestOptions) => Promise<T>

const TASK_TITLE_LIMIT = 120
const EMPTY_TASK: TaskDraft = { title: "", assigneeId: null, dueOn: null }

function configuredClient(): SupabaseClient | null {
  const url = import.meta.env.VITE_SUPABASE_URL?.trim()
  const key = import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY?.trim()
  if (!url || !key) return null
  try {
    const host = new URL(url).host
    return createClient(url, key, { auth: { detectSessionInUrl: false, storageKey: `sb-${host}-platypus-data-pilot-auth-token` } })
  } catch {
    return null
  }
}

const client = configuredClient()

class PilotError extends Error {
  constructor(readonly status: number, message: string) { super(message) }
}

async function requestPilot<T>(token: string, { clubId, section, method, body, signal }: RequestOptions): Promise<T> {
  const query = new URLSearchParams()
  if (clubId) query.set("clubId", clubId)
  if (section) query.set("section", section)
  const response = await fetch(`/api/data-pilot${query.size ? `?${query}` : ""}`, {
    method, signal, cache: "no-store",
    headers: { authorization: `Bearer ${token}`, ...(body ? { "content-type": "application/json" } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  })
  const data: unknown = await response.json().catch(() => null)
  if (response.status === 401) throw new PilotError(401, "Sign out and sign in again to continue.")
  if (response.status === 404 && (!data || typeof data !== "object" || !("error" in data))) {
    throw new PilotError(404, "The data pilot API is unavailable on this deployment.")
  }
  if (!response.ok) {
    const message = data && typeof data === "object" && "message" in data && typeof data.message === "string" && response.status < 500
      ? data.message : "The data pilot API could not complete the request."
    throw new PilotError(response.status, message)
  }
  if (!data || typeof data !== "object") throw new PilotError(0, "The data pilot API is unavailable on this deployment.")
  return data as T
}

function accountData(account: Account): Account {
  if (!Array.isArray(account.clubs) || !account.preferences) throw new PilotError(0, "The data pilot API returned an incomplete account.")
  return account
}

function usePilotQuery<T>(load: (signal: AbortSignal) => Promise<T>) {
  const [data, setData] = useState<T | null>(null)
  const [error, setError] = useState("")
  const [retryCount, setRetryCount] = useState(0)

  useEffect(() => {
    const request = new AbortController()
    void load(request.signal).then(result => {
      if (!request.signal.aborted) setData(result)
    }, failure => {
      if (!request.signal.aborted) setError(failure instanceof PilotError ? failure.message : "Could not reach the data pilot. Try again.")
    })
    return () => request.abort()
  }, [load, retryCount])

  function retry() {
    setError("")
    setData(null)
    setRetryCount(previous => previous + 1)
  }

  return { data, error, retry, setData }
}

function SignIn({ auth }: { auth: SupabaseClient["auth"] }) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState("")

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (busy) return
    const form = new FormData(event.currentTarget)
    setBusy(true)
    setError("")
    try {
      const result = await auth.signInWithPassword({ email: String(form.get("email")).trim(), password: String(form.get("password")) })
      if (result.error) setError(result.error.status && result.error.status < 500 ? "Check your pilot email and password." : "Could not reach sign-in. Try again.")
    } catch {
      setError("Could not reach sign-in. Try again.")
    } finally {
      setBusy(false)
    }
  }

  return <form className="card form-stack" onSubmit={submit}>
    <h2>Sign in with your pilot account</h2>
    <div className="form-grid">
      <label className="field">Email<input required name="email" type="email" autoComplete="username" /></label>
      <label className="field">Password<input required name="password" type="password" autoComplete="current-password" /></label>
    </div>
    <div className="action-row"><button className="btn btn-primary" disabled={busy}>{busy ? "Signing in…" : "Sign in"}</button></div>
    {error && <p role="alert">{error}</p>}
  </form>
}

function ClubWorkspace({ club, api, attempts }: { club: Club; api: Api; attempts: Map<string, TaskAttempt> }) {
  const loadRules = useCallback((signal: AbortSignal) => api<LoadedClubRules>({ clubId: club.id, section: "rules", signal }), [api, club.id])
  const saveRules = useCallback((rules: PilotClubRules, expectedVersion: number, signal: AbortSignal) => api<LoadedClubRules>({
    clubId: club.id, section: "rules", method: "PATCH", body: { rules, expectedVersion }, signal,
  }), [api, club.id])
  const load = useCallback(async (signal: AbortSignal) => {
    const result = await api<ClubData>({ clubId: club.id, signal })
    if (!Array.isArray(result.members) || !Array.isArray(result.tasks)) throw new PilotError(0, "The data pilot API returned incomplete club data.")
    return result
  }, [api, club.id])
  const { data, error: loadError, retry, setData } = usePilotQuery(load)
  const [attempt, setAttempt] = useState(() => attempts.get(club.id) ?? null)
  const [draft, setDraft] = useState<TaskDraft>(() => attempts.get(club.id) ?? EMPTY_TASK)
  const [saving, setSaving] = useState(false)
  const [status, setStatus] = useState("")
  const [error, setError] = useState("")
  const write = useRef<AbortController | null>(null)

  useEffect(() => () => write.current?.abort(), [])

  async function createTask(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!data || !club.canCreateTask || write.current || !draft.title.trim()) return
    // Retain the exact request through an uncertain response and a club switch in this account.
    const next = attempt ?? { ...draft, title: draft.title.trim(), requestId: crypto.randomUUID() }
    attempts.set(club.id, next)
    setAttempt(next)
    const request = new AbortController()
    write.current = request
    setSaving(true)
    setStatus("")
    setError("")
    try {
      const { task } = await api<{ task: Task }>({ signal: request.signal, method: "POST", body: { clubId: club.id, ...next } })
      if (request.signal.aborted) return
      if (!task?.id) throw new PilotError(0, "The data pilot API did not confirm the task.")
      attempts.delete(club.id)
      setAttempt(null)
      setDraft(EMPTY_TASK)
      setData(previous => previous && { ...previous, tasks: [task, ...previous.tasks.filter(item => item.id !== task.id)] })
      setStatus("Task saved.")
    } catch (failure) {
      if (request.signal.aborted) return
      if (failure instanceof PilotError && [400, 403, 404, 409, 422].includes(failure.status)) {
        attempts.delete(club.id)
        setAttempt(null)
        setError(failure.message)
      } else {
        setError(`${failure instanceof PilotError ? failure.message : "Could not confirm the save."} Retry to check the same task.`)
      }
    } finally {
      if (!request.signal.aborted) {
        write.current = null
        setSaving(false)
      }
    }
  }

  function editDraft(next: Partial<TaskDraft>) {
    setDraft(previous => ({ ...previous, ...next }))
    setStatus("")
    setError("")
  }

  return <>
    <section className="card form-stack" aria-labelledby="pilot-tasks">
      <h2 id="pilot-tasks">Tasks in {club.name}</h2>
      {loadError ? <div className="action-row"><p role="alert">{loadError}</p><button type="button" className="btn" onClick={retry}>Retry club</button></div>
        : !data ? <p role="status">Loading club…</p>
        : <>
          {data.tasks.length ? <ul className="contribution-board" aria-label="Club tasks">{data.tasks.map(task => <li key={task.id}>
            <strong className="wrap-link">{task.title}</strong>
            <p className="muted small">{task.status === "done" ? "Done" : "To do"} · {task.assigneeId ? data.members.find(member => member.id === task.assigneeId)?.displayName ?? "Former member" : "Unassigned"}{task.dueOn ? ` · Due ${task.dueOn}` : ""}</p>
          </li>)}</ul> : <p className="muted">This club has no tasks yet.</p>}
          {club.canCreateTask && <form className="form-stack" onSubmit={createTask}>
            <h3>New task</h3>
            <div className="form-grid">
              <label className="field">Task title<input required maxLength={TASK_TITLE_LIMIT} disabled={!!attempt} value={draft.title} onChange={event => editDraft({ title: event.target.value })} /></label>
              <label className="field">Assignee<select disabled={!!attempt} value={draft.assigneeId ?? ""} onChange={event => editDraft({ assigneeId: event.target.value || null })}>
                <option value="">Unassigned</option>
                {data.members.map(member => <option key={member.id} value={member.id}>{member.displayName}</option>)}
              </select></label>
              <label className="field">Due date<input type="date" max="9999-12-31" disabled={!!attempt} value={draft.dueOn ?? ""} onChange={event => editDraft({ dueOn: event.target.value || null })} /></label>
            </div>
            <div className="action-row"><button className="btn btn-primary" disabled={saving || !draft.title.trim()}>{saving ? "Saving task…" : attempt ? "Retry task save" : "Create task"}</button></div>
            {attempt && !saving && !error && <p role="status">A previous save may have finished. Retry to check the same task.</p>}
            {error && <p role="alert">{error}</p>}
            {status && <p role="status">{status}</p>}
          </form>}
        </>}
    </section>
    {data && <section className="card form-stack" aria-labelledby="pilot-members">
      <h2 id="pilot-members">Active members</h2>
      {data.members.length ? <ul className="list" aria-label="Club members">{data.members.map(member => <li className="wrap-link" key={member.id}>{member.displayName}</li>)}</ul>
        : <p className="muted">No active members.</p>}
    </section>}
    <PilotReminderSettings load={loadRules} save={saveRules} />
  </>
}

function PersonalPreferences({ initial, api }: { initial: Preferences; api: Api }) {
  const [saved, setSaved] = useState(initial)
  const [draft, setDraft] = useState(initial)
  const [pending, setPending] = useState<"save" | "reload" | null>(null)
  const [conflict, setConflict] = useState(false)
  const [status, setStatus] = useState("")
  const [error, setError] = useState("")
  const request = useRef<AbortController | null>(null)

  useEffect(() => () => request.current?.abort(), [])
  useEffect(() => {
    const previous = document.documentElement.dataset.theme
    applyAppearance(saved.theme)
    return () => applyAppearance(previous === "light" || previous === "dark" ? previous : "system")
  }, [saved.theme])

  function edit(next: Partial<Preferences>) {
    setDraft(previous => ({ ...previous, ...next }))
    setStatus("")
    setError("")
  }

  async function update(kind: "save" | "reload") {
    if (request.current || (kind === "save" && conflict)) return
    const operation = new AbortController()
    request.current = operation
    setPending(kind)
    setStatus("")
    setError("")
    try {
      const { preferences } = kind === "save"
        ? await api<{ preferences: Preferences }>({
          method: "PATCH", signal: operation.signal,
          body: { locale: draft.locale.trim(), theme: draft.theme, timeZone: draft.timeZone.trim(), expectedVersion: saved.version },
        })
        : accountData(await api<Account>({ signal: operation.signal }))
      if (operation.signal.aborted) return
      if (!preferences) throw new PilotError(0, "The data pilot API did not return your preferences.")
      setSaved(preferences)
      setDraft(preferences)
      setConflict(false)
      setStatus(kind === "save" ? "Preferences saved." : "Latest preferences loaded.")
    } catch (failure) {
      if (operation.signal.aborted) return
      if (failure instanceof PilotError && failure.status === 409) {
        setConflict(true)
        setError("Your preferences changed in another session. Load the latest preferences before saving again.")
      } else {
        setError(failure instanceof PilotError ? failure.message : "Could not confirm the update. Try again.")
      }
    } finally {
      if (!operation.signal.aborted) {
        request.current = null
        setPending(null)
      }
    }
  }

  const changed = draft.locale.trim() !== saved.locale || draft.theme !== saved.theme || draft.timeZone.trim() !== saved.timeZone

  return <form className="card form-stack" onSubmit={event => { event.preventDefault(); if (changed) void update("save") }}>
    <h2>My preferences</h2>
    <div className="form-grid">
      <label className="field">Locale<input required maxLength={35} pattern="[A-Za-z]{2,8}(?:-[A-Za-z0-9]{1,8})*" placeholder="en-US" value={draft.locale} disabled={!!pending} onChange={event => edit({ locale: event.target.value })} /></label>
      <label className="field">Appearance<select value={draft.theme} disabled={!!pending} onChange={event => edit({ theme: event.target.value as Appearance })}>
        {APPEARANCES.map(theme => <option key={theme} value={theme}>{APPEARANCE_LABELS[theme]}</option>)}
      </select></label>
      <label className="field">Time zone<input required maxLength={64} placeholder="America/Phoenix" value={draft.timeZone} disabled={!!pending} onChange={event => edit({ timeZone: event.target.value })} /></label>
    </div>
    <div className="action-row">
      <button className="btn btn-primary" disabled={!!pending || conflict || !changed}>{pending === "save" ? "Saving preferences…" : "Save preferences"}</button>
      {conflict && <button type="button" className="btn" disabled={!!pending} onClick={() => void update("reload")}>{pending === "reload" ? "Loading preferences…" : "Load latest preferences"}</button>}
    </div>
    {error && <p role="alert">{error}</p>}
    {status && <p role="status">{status}</p>}
  </form>
}

function SignedIn({ auth, session, onSignedOut }: { auth: SupabaseClient["auth"]; session: Session; onSignedOut(): void }) {
  const accessToken = useRef(session.access_token)
  useLayoutEffect(() => { accessToken.current = session.access_token }, [session.access_token])
  const api = useCallback<Api>(options => requestPilot(accessToken.current, options), [])
  const load = useCallback(async (signal: AbortSignal) => accountData(await api<Account>({ signal })), [api])
  const { data, error, retry } = usePilotQuery(load)
  const [clubId, setClubId] = useState("")
  const [signingOut, setSigningOut] = useState(false)
  const [logoutError, setLogoutError] = useState("")
  const attempts = useRef(new Map<string, TaskAttempt>())

  async function signOut() {
    if (signingOut) return
    setSigningOut(true)
    setLogoutError("")
    try {
      const { error } = await auth.signOut({ scope: "local" })
      if (error) throw error
      onSignedOut()
    } catch {
      setLogoutError("Could not sign out. Try again.")
      setSigningOut(false)
    }
  }

  const club = data?.clubs.find(item => item.id === clubId) ?? data?.clubs[0]
  if (signingOut) return <p role="status">Signing out…</p>

  return <>
    <section className="card form-stack" aria-labelledby="pilot-account">
      <header><h2 id="pilot-account">Your pilot account</h2><button type="button" className="btn" onClick={() => void signOut()}>Sign out</button></header>
      <p className="small muted wrap-link">Signed in as {session.user.email}</p>
      {logoutError && <p role="alert">{logoutError}</p>}
      {error ? <div className="action-row"><p role="alert">{error}</p><button type="button" className="btn" onClick={retry}>Retry account</button></div>
        : !data ? <p role="status">Loading your clubs…</p>
        : club ? <label className="field">Club<select value={club.id} onChange={event => setClubId(event.target.value)}>
          {data.clubs.map(item => <option key={item.id} value={item.id}>{item.name} · {item.schoolName}</option>)}
        </select></label> : <p className="muted">You do not have access to a club yet.</p>}
    </section>
    {club && <ClubWorkspace key={club.id} club={club} api={api} attempts={attempts.current} />}
    {data && <PersonalPreferences initial={data.preferences} api={api} />}
  </>
}

export default function DataPilot() {
  const [session, setSession] = useState<Session | null | undefined>(undefined)

  useEffect(() => {
    if (!client) return
    const { data: { subscription } } = client.auth.onAuthStateChange((_event, current) => setSession(current))
    return () => subscription.unsubscribe()
  }, [])

  return <div className="shell single"><main id="main">
    <header className="page-head"><h1>Platypus data pilot</h1></header>
    {!client ? <p className="card" role="alert">Set VITE_SUPABASE_URL and VITE_SUPABASE_PUBLISHABLE_KEY for this preview and redeploy.</p>
      : session === undefined ? <p role="status">Checking sign-in…</p>
      : session ? <SignedIn key={session.user.id} auth={client.auth} session={session} onSignedOut={() => setSession(current => current?.user.id === session.user.id ? null : current)} />
      : <SignIn auth={client.auth} />}
  </main></div>
}
