const DRIVE_SCOPE = "https://www.googleapis.com/auth/drive.file"
const MIME_TYPES = ["application/vnd.google-apps.document", "application/pdf", "application/msword",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document"].join(",")

interface TokenResponse { access_token?: string; error?: string }
interface PickResult { action: string; docs?: { id?: string }[] }
interface View {
  setIncludeFolders: (allow: boolean) => View
  setSelectFolderEnabled: (allow: boolean) => View
  setMimeTypes: (mimeTypes: string) => View
}
interface PickerBuilder {
  setAppId: (id: string) => PickerBuilder
  setDeveloperKey: (key: string) => PickerBuilder
  setOAuthToken: (token: string) => PickerBuilder
  setOrigin: (origin: string) => PickerBuilder
  setTitle: (title: string) => PickerBuilder
  addView: (view: View) => PickerBuilder
  setCallback: (callback: (result: PickResult) => void) => PickerBuilder
  build: () => { setVisible: (visible: boolean) => void; dispose: () => void }
}
interface GooglePicker {
  PickerBuilder: new () => PickerBuilder
  DocsView: new () => View
  Action: { PICKED: string; CANCEL: string; ERROR: string }
}
interface GoogleWindow extends Window {
  google?: {
    accounts?: { oauth2: { initTokenClient: (options: {
      client_id: string; scope: string; include_granted_scopes: boolean
      callback: (response: TokenResponse) => void
      error_callback: () => void
    }) => { requestAccessToken: (options: { prompt: string }) => void } } }
    picker?: GooglePicker
  }
  gapi?: { load: (name: string, options: { callback: () => void; onerror: () => void; timeout: number; ontimeout: () => void }) => void }
}

export function driveFileId(raw: string): string | null {
  try {
    const link = new URL(raw.trim())
    if (link.protocol !== "https:" || link.username || link.password || link.port) return null
    const id = link.hostname === "docs.google.com" ? /^\/document\/d\/([^/]+)/.exec(link.pathname)?.[1]
      : link.hostname === "drive.google.com" ? /^\/file\/d\/([^/]+)/.exec(link.pathname)?.[1]
        ?? (link.pathname === "/open" ? link.searchParams.get("id") : null) : null
    return id && /^[A-Za-z0-9_-]{10,150}$/.test(id) ? id : null
  } catch { return null }
}

const env = (import.meta as ImportMeta & { env: Record<string, string | undefined> }).env
export const driveConfigured = !!(env.VITE_GOOGLE_DRIVE_CLIENT_ID && env.VITE_GOOGLE_PICKER_API_KEY && env.VITE_GOOGLE_PICKER_APP_ID)
export type DrivePicker = (id: string) => Promise<string | null>
let loading: Promise<DrivePicker> | undefined

function loadScript(url: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const script = document.createElement("script")
    script.src = url
    script.async = true
    script.onload = () => resolve()
    script.onerror = () => { script.remove(); reject(new Error("Google Drive could not load. Try again.")) }
    document.head.append(script)
  })
}

async function prepare(): Promise<DrivePicker> {
  const win = window as GoogleWindow
  if (!driveConfigured) throw new Error("Google Drive is unavailable in this build. Download the file or paste its text.")
  if (!win.google?.accounts) await loadScript("https://accounts.google.com/gsi/client")
  if (!win.gapi) await loadScript("https://apis.google.com/js/api.js")
  if (!win.google?.picker) await new Promise<void>((resolve, reject) => {
    const fail = () => reject(new Error("Google Drive could not load. Try again."))
    if (!win.gapi) { fail(); return }
    win.gapi.load("picker", { callback: resolve, onerror: fail, timeout: 10_000, ontimeout: fail })
  })
  const accounts = win.google?.accounts, picker = win.google?.picker
  if (!accounts || !picker) throw new Error("Google Drive could not load. Try again.")
  return expected => new Promise((resolve, reject) => {
    const denied = () => reject(new Error("Google Drive access was not granted."))
    const tokenClient = accounts.oauth2.initTokenClient({
      client_id: env.VITE_GOOGLE_DRIVE_CLIENT_ID!,
      scope: DRIVE_SCOPE,
      include_granted_scopes: false,
      error_callback: denied,
      callback: response => {
        const token = response.access_token
        if (!token || response.error) { denied(); return }
        try {
          const view = new picker.DocsView().setIncludeFolders(false).setSelectFolderEnabled(false).setMimeTypes(MIME_TYPES)
          const dialog = new picker.PickerBuilder().setAppId(env.VITE_GOOGLE_PICKER_APP_ID!).setDeveloperKey(env.VITE_GOOGLE_PICKER_API_KEY!)
            .setOAuthToken(token).setOrigin(window.location.origin).setTitle("Select the file from your Drive link")
            .addView(view).setCallback(result => {
              if (result.action === picker.Action.CANCEL) { dialog.dispose(); resolve(null) }
              if (result.action === picker.Action.ERROR) { dialog.dispose(); denied() }
              if (result.action === picker.Action.PICKED) {
                dialog.dispose()
                if (result.docs?.[0]?.id === expected) resolve(token)
                else reject(new Error("Choose the same document as the Drive link."))
              }
            }).build()
          dialog.setVisible(true)
        } catch { denied() }
      },
    })
    tokenClient.requestAccessToken({ prompt: "" })
  })
}

export function loadDrivePicker(): Promise<DrivePicker> {
  loading ??= prepare().catch(error => { loading = undefined; throw error })
  return loading
}
