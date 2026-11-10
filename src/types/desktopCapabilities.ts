// Renderer view of desktop/capabilitiesPreload.ts. Every call is scoped to the
// signed-in Ditto uid; results never include another account's local data.
export type DesktopCapabilityResult<T> =
  | { ok: true; value: T }
  | { ok: false; code: string }

export interface DesktopMemoryStatus {
  stats: Record<string, number>
  roots: string[]
  scanning: boolean
  memoryEngine: boolean
}

export interface DesktopMemoryMatch {
  source: string
  title: string
  path: string
  excerpt: string
}

export interface DesktopPiRun {
  id: number
  prompt: string
  response: string
  status: string
  sessionId: string | null
}

export interface DesktopPiStatus {
  workspace: string
  defaultWorkspace: string
  available: boolean
  model: { ready: boolean; model: string; localModel: string | null }
  omnisynthAccess: boolean
  active: number | null
  runs: DesktopPiRun[]
}

export interface DesktopEngine {
  id: string
  name: string
  installed: boolean
  version: string | null
  updatable: boolean
  detail: string
}

export interface DesktopBrowserStatus {
  visible: boolean
  url: string
  title?: string
  error?: string
  canGoBack?: boolean
  canGoForward?: boolean
}

export interface DesktopOmniSynthStatus {
  installed: boolean
  running: boolean
  version?: string
  access: boolean
  chatAccess?: boolean
  cloudConnected?: boolean
}

export type DesktopCapabilityEvent =
  | { scope: "omnisynth"; type: "access" | "relay"; connected?: boolean; leaseID?: string; enabled?: boolean }
  | { scope: "memory"; type: "progress" | "done"; message?: string }
  | {
      scope: "pi"
      id: number
      type: string
      text?: string
      name?: string
      message?: string
    }
  | { scope: "terminal"; key: string; type: "data" | "exit"; data?: string }
  | { scope: "browser"; type?: "open"; status?: DesktopBrowserStatus }
  | { scope: "engines"; provider: string; updating: boolean; detail: string }

type Call<T> = Promise<DesktopCapabilityResult<T>>
type Bounds = { x: number; y: number; width: number; height: number }

export interface DesktopCapabilitiesBridge {
  memoryStatus(uid: string): Call<DesktopMemoryStatus>
  memoryScan(uid: string): Call<unknown>
  memorySearch(
    uid: string,
    query: string
  ): Call<{ matches: DesktopMemoryMatch[]; memories: unknown[] }>
  memoryChooseRoot(uid: string): Call<string[] | null>
  memoryRemoveRoot(uid: string, root: string): Call<string[]>
  memoryExport(uid: string): Call<{ records: number }>
  piStatus(uid: string): Call<DesktopPiStatus>
  piChooseWorkspace(uid: string): Call<string | null>
  piDefaultWorkspace(uid: string): Call<string>
  piRun(uid: string, prompt: string, sessionId?: string): Call<{ id: number }>
  piCancel(uid: string): Call<boolean>
  piLogin(uid: string): Call<boolean>
  enginesStatus(
    uid: string
  ): Call<{ engines: DesktopEngine[]; updating: string | null; busy: boolean }>
  enginesUpdate(uid: string, provider: string): Call<DesktopEngine>
  enginesLogin(uid: string, provider: string): Call<boolean>
  terminalOpen(
    uid: string,
    key: string,
    cols: number,
    rows: number
  ): Call<{ key: string; cwd: string; output: string }>
  terminalWrite(uid: string, key: string, data: string): Call<void>
  terminalResize(
    uid: string,
    key: string,
    cols: number,
    rows: number
  ): Call<void>
  terminalClose(uid: string, key: string): Call<void>
  browserStatus(uid: string): Call<DesktopBrowserStatus>
  browserShow(uid: string, bounds: Bounds): Call<DesktopBrowserStatus>
  browserHide(uid: string): Call<boolean>
  browserNavigate(uid: string, url: string): Call<DesktopBrowserStatus>
  browserBack(uid: string): Call<DesktopBrowserStatus>
  browserForward(uid: string): Call<DesktopBrowserStatus>
  browserReload(uid: string): Call<DesktopBrowserStatus>
  omnisynthStatus(uid: string): Call<DesktopOmniSynthStatus>
  omnisynthSetAccess(uid: string, enabled: boolean): Call<boolean>
  omnisynthLaunch(uid: string): Call<unknown>
  omnisynthSetChatAccess?(uid: string, enabled: boolean): Call<boolean>
  omnisynthRelayLink?(uid: string, token: string, apiBase: string): Call<{ leaseID: string; connected: boolean }>
  omnisynthRelayUnlink?(uid: string): Call<unknown>
  onEvent(callback: (event: DesktopCapabilityEvent) => void): () => void
}
