import type { DesktopCapabilitiesBridge } from "./desktopCapabilities"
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
  capabilities?: DesktopCapabilitiesBridge
  channels?: DesktopChannelBridge & DesktopSyncBridge
  local?: DittoDesktopLocalAPI
  legacyImport?: DittoDesktopLegacyImportAPI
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

export interface DesktopLegacyImportFailure {
  reason: string
  failedAt: string
}

export type DesktopLegacyImportStatus =
  | { state: "absent"; lastFailure?: DesktopLegacyImportFailure }
  | {
      state: "blocked"
      reason: string
      lastFailure?: DesktopLegacyImportFailure
    }
  | { state: "pending" }
  | { state: "imported"; importedAt: string }
  | {
      state: "ready"
      reviewID: string
      bytes: number
      files: { relative: string; bytes: number }[]
      unhandled: string[]
      excluded: string[]
      setAside: string[]
      lastFailure?: DesktopLegacyImportFailure
    }

export interface DittoDesktopLegacyImportAPI {
  inspect(uid: string): Promise<DesktopLocalResult<DesktopLegacyImportStatus>>
  schedule(
    uid: string,
    reviewID: string
  ): Promise<DesktopLocalResult<DesktopLegacyImportStatus>>
  restart(): Promise<DesktopLocalResult<undefined>>
}

declare global {
  interface Window {
    dittoDesktop?: DittoDesktopAPI
  }
}
