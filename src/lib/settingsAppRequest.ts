import { createSignal } from "solid-js"

/**
 * A request to open one app's dialog in Settings → Apps, at a section of it.
 *
 * An in-chat ui_action card names a place ("apps.discord-bot"); the tab alone
 * would leave the person hunting for the app. The Apps tab takes the request
 * when it mounts (or right away, when it is already open) and clears it, so a
 * later visit to the tab opens nothing on its own.
 */
export interface SettingsAppRequest {
  appId: string
  section?: "own-bot"
}

const [pending, setPending] = createSignal<SettingsAppRequest | null>(null)

export function requestSettingsApp(request: SettingsAppRequest): void {
  setPending({ ...request })
}

export const pendingSettingsApp = pending

export function clearSettingsAppRequest(): void {
  setPending(null)
}
