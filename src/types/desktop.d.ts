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
  clearAuthSession(): Promise<DittoDesktopAuthSessionClearResult>
  openExternal(url: string): Promise<DittoDesktopOpenExternalResult>
  persistWindowStateForSmoke(): Promise<DittoDesktopSmokeHookResult>
  onCommand(callback: (command: DittoDesktopCommand) => void): () => void
}

declare global {
  interface Window {
    dittoDesktop?: DittoDesktopAPI
  }
}
