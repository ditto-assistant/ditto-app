// Renderer view of desktop/capabilitiesPreload.ts. Every call is scoped to the
// signed-in Ditto uid; results never include another account's local data.
export type DesktopCapabilityResult<T> =
  | { ok: true; value: T }
  | { ok: false; code: string }

export interface DesktopMemoryStatus {
  stats: Record<string, number>
  roots: string[]
  /** Scans may read Codex and Cursor chats. Absent from older builds. */
  codingChats?: boolean
  /** Some are in the index, perhaps from an older version. */
  hasCodingChats?: boolean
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
  model: {
    ready: boolean
    model: string
    localModel: string | null
    viaCliProxy?: boolean
    cliProxyModel?: string | null
  }
  omnisynthAccess: boolean
  active: number | null
  runs: DesktopPiRun[]
}

export interface DesktopCliProxyProvider {
  id: string
  label: string
  modelCount: number
  sampleModels: string[]
}

export interface DesktopCliProxyStatus {
  state: "ready" | "auth_required" | "unavailable"
  available: boolean
  baseUrl: string
  port: number
  modelCount: number
  providers: DesktopCliProxyProvider[]
  detail?: string
}

export interface DesktopEngineCliProxyCoverage {
  available: boolean
  provider?: string
  modelCount: number
}

export interface DesktopEngine {
  id: string
  name: string
  installed: boolean
  version: string | null
  updatable: boolean
  detail: string
  cliProxy?: DesktopEngineCliProxyCoverage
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

export interface DesktopLocalEngine {
  id: string
  kind: "cli" | "env-key" | "ollama" | "free-trial" | "gamma"
  provider: string
  envVar?: string
  model?: string
  label: string
  badge: string
  detail: string
  /** The model answers on this computer. Absent means it may not. */
  onDevice?: boolean
}

export interface DesktopLocalEnvironment {
  clis: {
    claude: boolean
    codex: boolean
    t3: boolean
    btcli: boolean
    cursor: boolean
  }
  envKeys: {
    id: string
    envVar: string
    provider: string
    label: string
    defaultModel: string
  }[]
  ollamaModels: string[]
  engines: DesktopLocalEngine[]
  recommendedEngineId: string
  btcliDetected: boolean
  t3Detected: boolean
  harnessAvailable: boolean
  /** Engines the person allowed excerpts for, kept by the main process. */
  excerptEngines?: string[]
  /** Features this version must be updated for before they work again. */
  pausedFeatures?: string[]
}

export interface DesktopLocalChatMessage {
  id: string
  session_id: string
  role: "user" | "assistant"
  content: string
  engine_id: string
  created_at: string
}

export interface DesktopLocalChatSessionSummary {
  session_id: string
  started_at: string
  updated_at: string
  message_count: number
  title: string | null
}

export interface DesktopLocalChatHistory {
  sessions: DesktopLocalChatSessionSummary[]
  activeSession: string | null
  messages: DesktopLocalChatMessage[]
}

export interface DesktopObsidianVault {
  id: string
  name: string
  path: string
  open: boolean
  source: "obsidian" | "custom"
}

export interface DesktopObsidianStatus {
  appInstalled: boolean
  cliInstalled: boolean
  cliPath: string
  bundledCliPath: string
  canInstallCli: boolean
  headlessCliInstalled: boolean
  headlessCliPath: string
  enabled: boolean
  mode: "auto" | "cli" | "filesystem"
  vaults: DesktopObsidianVault[]
  cloudConnected: boolean
}

/** A folder the person lets Ditto read in chats sent from this computer. */
export interface DesktopGrantedFolder {
  id: string
  name: string
  path: string
  /** False when the folder moved or is gone since it was granted. */
  available: boolean
}

export interface DesktopFilesStatus {
  folders: DesktopGrantedFolder[]
  connected: boolean
}

export type DesktopCapabilityEvent =
  | {
      scope: "files"
      type: "relay" | "folders"
      connected?: boolean
      leaseID?: string
    }
  | {
      scope: "omnisynth"
      type: "access" | "relay"
      connected?: boolean
      leaseID?: string
      enabled?: boolean
    }
  | {
      scope: "obsidian"
      type: "access" | "relay" | "cli" | "vaults"
      connected?: boolean
      leaseID?: string
      enabled?: boolean
      installed?: boolean
      cliPath?: string
      message?: string
    }
  | { scope: "memory"; type: "progress" | "done"; message?: string }
  | {
      scope: "local-chat"
      type: "delta" | "done" | "cancelled" | "error"
      runId: string
      sessionId: string
      delta?: string
      text?: string
      message?: DesktopLocalChatMessage | string
      recalledCount?: number
      /** "insufficient_balance": the gamma engine's hotkey got HTTP 402. */
      code?: string
    }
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

export interface DesktopT3Status {
  available: boolean
  binaryPath: string | null
  status: Record<string, unknown> | null
  error?: string
}

export interface DesktopT3ThreadSummary {
  id: string
  title?: string
  state?: string
  updatedAt?: string
}

/** Video Studio on this Mac (off by default). */
export interface DesktopVideoStudioRepo {
  /** owner/name, derived from the checkout's origin remote. */
  key: string
  path: string
  /** False when the folder moved or is gone since it was registered. */
  available?: boolean
  /** The committed .ditto/config.toml has a [simulator] serve command. */
  hasSimulator?: boolean
}

export interface DesktopVideoStudioDependency {
  name: "video-engine" | "uv" | "ffmpeg" | "chromium" | "omnisynth"
  installed: boolean
  install: string
}

export type DesktopVideoStudioJobState =
  | "running"
  | "succeeded"
  | "failed"
  | "cancelled"

export interface DesktopVideoStudioJob {
  jobId: string
  /** The video_* tool that started it, e.g. video_cut_build. */
  tool: string
  repo: string | null
  slug: string | null
  state: DesktopVideoStudioJobState
  /** 0..1 when the engine reports progress. */
  progress: number | null
  startedAt: number
  finishedAt: number | null
  error?: { code: string; install?: string }
}

/** A video project on this Mac with a finished cut. */
export interface DesktopVideoStudioProject {
  repo: string
  slug: string
  sizeBytes: number
  updatedAt: number
  durationSec: number | null
  lufs: number | null
}

/** video.json's visibility; anything else (or no manifest) is private. */
export type DesktopVideoStudioVisibility = "private" | "library" | "public"

export interface DesktopVideoStudioQa {
  /** Absent from Desktop builds that predate the publish gate. */
  visibility?: DesktopVideoStudioVisibility
  lufs: number | null
  overlaps: unknown[]
  captionIssues: unknown[]
  flagAudit: unknown
  durationSec: number | null
  pass?: boolean
}

/** The flag audit a delivery attaches to every artifact it uploads. */
export interface DesktopVideoStudioDeliveryFlagAudit {
  pass: boolean
  /** False when qa could not run; `declared` is then unknown. */
  ran: boolean
  declared: boolean | null
  registry: Record<string, unknown> | null
  flags: { key: string; status: string; override?: Record<string, unknown> }[]
  issues: string[]
}

export interface DesktopVideoStudioDelivery {
  jobId: string
  state: DesktopVideoStudioJobState
  progress?: number
  mp4ArtifactId?: string
  srtArtifactId?: string
  /** Absent from Desktop builds that predate the publish gate. */
  visibility?: DesktopVideoStudioVisibility
  flagAudit?: DesktopVideoStudioDeliveryFlagAudit
}

export interface DesktopVideoStudioStatus {
  enabled: boolean
  active: boolean
  repos: DesktopVideoStudioRepo[]
  runningJobs: number
  sims: { simId: string; repo: string; url: string }[]
  /** Absent from Desktop builds that predate the setup checks. */
  dependencies?: DesktopVideoStudioDependency[]
  /** Recent jobs, oldest first. Absent from older Desktop builds. */
  jobs?: DesktopVideoStudioJob[]
}

/** Local video agent settings (Desktop runtime video-agent.cjs). */
export interface DesktopVideoAgentSettings {
  /** Loopback OpenAI-compatible base, e.g. Ollama's http://127.0.0.1:11434/v1. */
  baseUrl: string
  /** Empty: the endpoint's first listed model. */
  model: string
  frontierModel: string
  /** auto = local with frontier fallback. */
  mode: "auto" | "local" | "frontier"
  callTimeoutSec: number
  maxParseFailures: number
  maxTurns: number
  /** auto mode: local turns before moving to the frontier model. */
  localTurnBudget: number
}

export interface DesktopVideoAgentEpisode {
  episodeId: string
  state: "running" | "finished" | "failed" | "cancelled" | "stopped"
  repo: string
  slug: string
  engine: "local" | "frontier"
  fallback: { reason: string; detail: string; atTurn: number } | null
  turns: number
  toolCalls: number
  escalations: number
  startedAt: number
  metrics?: Record<string, unknown>
  error?: { code: string; message: string }
}

export interface DesktopVideoAgentStatus {
  settings: DesktopVideoAgentSettings
  episodes: DesktopVideoAgentEpisode[]
}

/** An approved storyboard for the local video agent. */
export interface DesktopVideoStoryboard {
  title: string
  repo: string
  slug: string
  scenario?: string
  /** The approved video.json: vo lines, scenes, tts, chrome, music. */
  manifest: Record<string, unknown>
  scenes: { name: string; action: string; route?: string }[]
  strudel?: string
}

type Call<T> = Promise<DesktopCapabilityResult<T>>
type Bounds = { x: number; y: number; width: number; height: number }

export interface DesktopCapabilitiesBridge {
  memoryStatus(uid: string): Call<DesktopMemoryStatus>
  memoryScan(uid: string): Call<unknown>
  /** Asks in a native dialog. False when the person declines. */
  memoryAddCodingChats?(uid: string): Call<boolean>
  memoryRemoveCodingChats?(uid: string): Call<boolean>
  memorySearch(
    uid: string,
    query: string
  ): Call<{ matches: DesktopMemoryMatch[]; memories: unknown[] }>
  localChatEnv?(uid?: string): Call<DesktopLocalEnvironment>
  localChatHistory?(
    uid?: string,
    sessionId?: string
  ): Call<DesktopLocalChatHistory>
  localChatSend?(
    uid: string,
    request: {
      sessionId?: string
      prompt: string
      engineId: string
      trialSession?: { baseUrl: string; apiKey: string; model: string }
    }
  ): Call<{
    runId: string
    sessionId: string
    userMessage: DesktopLocalChatMessage
    assistantMessage: DesktopLocalChatMessage | null
    recalledCount: number
    /** False when a memory engine is installed but could not save the turn. */
    memorySaved?: boolean | null
    cancelled?: boolean
  }>
  /**
   * Asks in a native dialog before allowing. Returns the engines that may be
   * given excerpts, or null when the person declines.
   */
  localChatSetExcerpts?(
    uid: string,
    request: { engineId: string; allowed: boolean }
  ): Call<string[] | null>
  localChatCancel?(uid?: string, sessionId?: string): Call<boolean>
  localChatSaveMemory?(
    uid: string,
    note: { sessionId?: string; prompt: string; response?: string }
  ): Call<unknown>
  videoStudioStatus?(uid: string): Call<DesktopVideoStudioStatus>
  videoStudioSetEnabled?(
    uid: string,
    enabled: boolean
  ): Call<DesktopVideoStudioStatus>
  videoStudioChooseRepo?(
    uid: string
  ): Call<{ key: string; path: string } | null>
  videoStudioRemoveRepo?(
    uid: string,
    key: string
  ): Call<DesktopVideoStudioStatus>
  videoStudioProjects?(uid: string): Call<DesktopVideoStudioProject[]>
  videoStudioReadCut?(
    uid: string,
    repo: string,
    slug: string
  ): Call<{ mp4: Uint8Array; captions: string }>
  videoStudioQa?(
    uid: string,
    repo: string,
    slug: string
  ): Call<DesktopVideoStudioQa>
  videoStudioDeliver?(
    uid: string,
    repo: string,
    slug: string,
    title: string
  ): Call<DesktopVideoStudioDelivery>
  videoStudioAgentStatus?(uid: string): Call<DesktopVideoAgentStatus>
  videoStudioSetAgentSettings?(
    uid: string,
    patch: Partial<DesktopVideoAgentSettings>
  ): Call<DesktopVideoAgentStatus>
  videoStudioRunLocal?(
    uid: string,
    storyboard: DesktopVideoStoryboard
  ): Call<DesktopVideoAgentEpisode>
  videoStudioCancelLocal?(uid: string, episodeId: string): Call<boolean>
  t3Status?(uid: string): Call<DesktopT3Status>
  t3ListThreads?(
    uid: string
  ): Call<{ threads: DesktopT3ThreadSummary[]; raw?: unknown }>
  t3StartThread?(
    uid: string,
    request: {
      message: string
      title?: string
      worktree?: string
      branch?: string
    }
  ): Call<unknown>
  t3SendThread?(
    uid: string,
    request: { threadId: string; message: string }
  ): Call<unknown>
  t3ShowThread?(
    uid: string,
    request: { threadId: string; messages?: number }
  ): Call<unknown>
  memoryChooseRoot(uid: string): Call<string[] | null>
  memoryRemoveRoot(uid: string, root: string): Call<string[]>
  memoryExport(uid: string): Call<{ records: number }>
  piStatus(uid: string): Call<DesktopPiStatus>
  piChooseWorkspace(uid: string): Call<string | null>
  piDefaultWorkspace(uid: string): Call<string>
  piRun(uid: string, prompt: string, sessionId?: string): Call<{ id: number }>
  piCancel(uid: string): Call<boolean>
  piLogin(uid: string): Call<boolean>
  enginesStatus(uid: string): Call<{
    engines: DesktopEngine[]
    cliproxy?: DesktopCliProxyStatus
    updating: string | null
    busy: boolean
  }>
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
  omnisynthRelayLink?(
    uid: string,
    token: string,
    apiBase: string
  ): Call<{ leaseID: string; connected: boolean }>
  omnisynthRelayUnlink?(uid: string): Call<unknown>
  obsidianStatus?(uid: string): Call<DesktopObsidianStatus>
  obsidianSetEnabled?(
    uid: string,
    enabled: boolean,
    mode?: "auto" | "cli" | "filesystem"
  ): Call<boolean>
  obsidianInstallCli?(
    uid: string
  ): Call<{ installed: boolean; cliPath: string; message: string }>
  obsidianChooseVault?(uid: string): Call<boolean | null>
  obsidianRemoveVault?(uid: string, vaultId: string): Call<boolean>
  obsidianRelayLink?(
    uid: string,
    token: string,
    apiBase: string
  ): Call<{ leaseID: string; connected: boolean }>
  obsidianRelayUnlink?(uid: string): Call<unknown>
  filesStatus?(uid: string): Call<DesktopFilesStatus>
  /** Null when the person closed the chooser. */
  filesChooseFolder?(
    uid: string
  ): Call<{ added: boolean; reason?: "too-broad" | "too-many" } | null>
  filesRemoveFolder?(uid: string, folderId: string): Call<boolean>
  filesRelayLink?(
    uid: string,
    token: string,
    apiBase: string
  ): Call<{ leaseID: string; connected: boolean }>
  filesRelayUnlink?(uid: string): Call<unknown>
  onEvent(callback: (event: DesktopCapabilityEvent) => void): () => void
}
