import type { DesktopChannelBridge, DesktopSyncBridge } from "./desktopChannels"
export type DittoDesktopCommand = "new-chat" | "settings"

export type DittoDesktopOpenExternalResult =
  | { ok: true }
  | { error: string; ok: false }

export type DittoDesktopSmokeHookResult =
  | { ok: true }
  | { error: string; ok: false }

export type DittoDesktopAuthSessionClearResult =
  | { ok: true }
  | { error: string; ok: false }

export interface DittoDesktopAPI {
  platform: "electron"
  channels?: DesktopChannelBridge & DesktopSyncBridge
  local?: DittoDesktopLocalAPI
  computerLive?: DittoDesktopComputerLiveAPI
  clearAuthSession(): Promise<DittoDesktopAuthSessionClearResult>
  openExternal(url: string): Promise<DittoDesktopOpenExternalResult>
  persistWindowStateForSmoke(): Promise<DittoDesktopSmokeHookResult>
  onCommand(callback: (command: DittoDesktopCommand) => void): () => void
}

export interface DesktopLocalRun {
  id: number
  workspace: string
  prompt: string
  response: string
  status: string
  provider: string
  session_id: string | null
}

export interface DesktopLocalStatus {
  workspace: string | null
  providers: { id: string; name: string; available: boolean; detail: string }[]
  runs: DesktopLocalRun[]
  active: number[]
}

export type DesktopLocalResult<T> =
  | { ok: true; value: T }
  | { ok: false; code: string }

export interface DittoDesktopLocalAPI {
  networkStatus(): Promise<
    DesktopLocalResult<{
      magicDnsName: string | null
      tailnetIpv4Addresses: readonly string[]
      httpsServeEnabled: boolean | null
    }>
  >
  status(): Promise<DesktopLocalResult<DesktopLocalStatus>>
  chooseWorkspace(): Promise<DesktopLocalResult<DesktopLocalStatus>>
  run(
    provider: string,
    prompt: string,
    sessionId?: string
  ): Promise<DesktopLocalResult<{ id: number; sessionId: string }>>
  cancel(id: number): Promise<DesktopLocalResult<boolean>>
  onEvent(
    callback: (event: { id: number; type: string; text?: string }) => void
  ): () => void
}

export type DesktopComputerLiveResult<T> =
  | { ok: true; value: T }
  | { ok: false; code: string }

export interface DesktopComputerLiveStatus {
  available: boolean
  computer: {
    enabled: boolean
    running: boolean
    accessibility: boolean
    screenRecording: boolean
  }
  live: { active: boolean }
}

export type DesktopComputerLiveEvent =
  | { type: "computer-enabled"; enabled: boolean }
  | { type: "live-active"; active: boolean }
  | { type: "live-state"; state: string }
  | { type: "live-token-request"; id: string }

/** Computer Use and Live (desktop/preloadComputerLive.ts). */
export interface DittoDesktopComputerLiveAPI {
  status(): Promise<DesktopComputerLiveResult<DesktopComputerLiveStatus>>
  setAvailable(
    available: boolean
  ): Promise<DesktopComputerLiveResult<DesktopComputerLiveStatus>>
  openSetup(): Promise<DesktopComputerLiveResult<boolean>>
  revoke(): Promise<DesktopComputerLiveResult<DesktopComputerLiveStatus>>
  liveToggle(): Promise<DesktopComputerLiveResult<boolean>>
  liveStatus(): Promise<DesktopComputerLiveResult<{ active: boolean }>>
  liveStop(): Promise<DesktopComputerLiveResult<boolean>>
  liveTokenReply(
    id: string,
    reply: { token?: string; error?: string }
  ): Promise<DesktopComputerLiveResult<boolean>>
  liveClientContext(message: unknown): void
  onEvent(callback: (event: DesktopComputerLiveEvent) => void): () => void
}

declare global {
  interface Window {
    dittoDesktop?: DittoDesktopAPI
  }
}
