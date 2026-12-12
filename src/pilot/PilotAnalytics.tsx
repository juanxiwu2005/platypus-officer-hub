import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react"
import { useLocation } from "react-router-dom"
import { SettingsSection } from "../components/settings/SettingsSection"
import { useStore } from "../data/store"
import { callApi } from "../lib/api"
import { PILOT_STUDY_VERSION, pilotArea, type PilotSample, type PilotStatus } from "./contract"
import { usageMeter } from "./meter"

const buildEnabled = () => (import.meta as ImportMeta & { env?: Record<string, string | undefined> }).env?.VITE_PLATYPUS_PILOT_ANALYTICS === "on"
const endpoint = (club: string) => "/pilot-analytics?" + new URLSearchParams({ club })
const monitorInterval = 5_000
const sendInterval = 20_000

interface PilotContext extends PilotStatus {
  saveConsent: (enabled: boolean) => Promise<boolean>
}
const Pilot = createContext<PilotContext | null>(null)

export function PilotAnalytics({ clubId, ownPersonId, actingAs, children }: {
  clubId: string | null; ownPersonId: string | null; actingAs: string | null; children: ReactNode
}) {
  const { state } = useStore()
  const person = state.people.find(entry => entry.id === ownPersonId)
  const enabled = buildEnabled() && !actingAs && person && !person.accountSetup && !person.leftOn && !person.incomingFor && person.setupCompletedOn
  const club = enabled ? clubId : null
  const { pathname } = useLocation()
  const [loaded, setLoaded] = useState<{ club: string; status: PilotStatus } | null>(null)
  const [intakePaused, setIntakePaused] = useState(false)
  const status = loaded && loaded.club === club ? loaded.status : null
  const request = useRef<AbortController | null>(null)

  useEffect(() => {
    request.current?.abort()
    if (!club) return
    const controller = new AbortController()
    request.current = controller
    void callApi<PilotStatus>(endpoint(club), undefined, 8_000, controller.signal)
      .then(value => { if (!controller.signal.aborted) setLoaded({ club, status: value }) })
      .catch(() => { /* No permission, unavailable service or disabled environment: do not collect. */ })
    return () => controller.abort()
  }, [club])

  const saveConsent = useCallback(async (value: boolean) => {
    if (!club || !request.current) return false
    const { signal } = request.current
    if (!value) setIntakePaused(true)
    try {
      const next = await callApi<PilotStatus>(endpoint(club), { kind: "consent", enabled: value, version: PILOT_STUDY_VERSION }, 8_000, signal)
      if (signal.aborted) return false
      setLoaded({ club, status: next })
      if (next.optedIn === value) setIntakePaused(false)
      return next.optedIn === value
    } catch { return false }
  }, [club])

  const area = pilotArea(pathname)
  const onRoute = useRef<((value: ReturnType<typeof pilotArea>) => void) | null>(null)
  const initialArea = useRef(area)
  useEffect(() => {
    initialArea.current = area
    onRoute.current?.(area)
  }, [area])
  const collecting = Boolean(club && status?.eligible && status.optedIn && !intakePaused)
  useEffect(() => {
    if (!club || !collecting) return
    const controller = new AbortController()
    const visible = () => document.visibilityState === "visible"
    const focused = () => document.hasFocus()
    const meter = usageMeter(performance.now(), initialArea.current, visible(), focused())
    const send = (sample: Omit<PilotSample, "id"> | null) => {
      if (!sample) return
      void callApi<{ accepted: boolean }>(endpoint(club), { kind: "sample", sample: { ...sample, id: crypto.randomUUID() } }, 8_000, controller.signal)
        .then(result => { if (!result.accepted && !controller.signal.aborted) setLoaded({ club, status: { eligible: false, optedIn: false } }) })
        .catch(() => { /* The pilot does not retain unreported samples in the browser. */ })
    }
    const input = (event: Event) => { if (event.isTrusted && visible() && focused()) meter.input(performance.now()) }
    const step = () => meter.step(performance.now(), visible(), focused())
    const snapshot = () => { step(); send(meter.take()) }
    const move = (value: ReturnType<typeof pilotArea>) => send(meter.route(performance.now(), value))
    onRoute.current = move
    const sampler = window.setInterval(step, monitorInterval)
    const uploader = window.setInterval(snapshot, sendInterval)
    document.addEventListener("visibilitychange", step)
    window.addEventListener("focus", step)
    window.addEventListener("blur", step)
    window.addEventListener("pointerdown", input, { passive: true })
    window.addEventListener("keydown", input)
    window.addEventListener("scroll", input, { passive: true, capture: true })
    return () => {
      controller.abort()
      onRoute.current = null
      clearInterval(sampler)
      clearInterval(uploader)
      document.removeEventListener("visibilitychange", step)
      window.removeEventListener("focus", step)
      window.removeEventListener("blur", step)
      window.removeEventListener("pointerdown", input)
      window.removeEventListener("keydown", input)
      window.removeEventListener("scroll", input, true)
    }
  }, [club, collecting])

  const context = useMemo(() => status ? { ...status, saveConsent } : null, [status, saveConsent])
  return <Pilot.Provider value={context}>{children}</Pilot.Provider>
}

export function PilotConsent() {
  const pilot = useContext(Pilot)
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState("")
  if (!pilot?.eligible) return null
  const change = async () => {
    setBusy(true)
    setMessage("")
    try {
      const next = !pilot.optedIn
      const saved = await pilot.saveConsent(next)
      setMessage(saved ? next ? "Pilot measurement is on." : "Pilot measurement is off." : "Your choice could not be saved. Try again.")
    } finally { setBusy(false) }
  }
  return <SettingsSection title="Optional product pilot">
    <p>Help improve Platypus by sharing which sections you use, approximate time spent, and timestamps of task-related actions. The report uses club and participant codes and leaves out task titles, notes and contact details.</p>
    <p>You can turn this off at any time. Turning it off removes your pilot usage samples and excludes your activity from future pilot reports.</p>
    <button type="button" className="btn" disabled={busy} onClick={() => void change()}>{pilot.optedIn ? "Turn off pilot measurement" : "Allow pilot measurement"}</button>
    {message && <p role="status">{message}</p>}
  </SettingsSection>
}
