/**
 * Shared client & capability metadata for Ditto Desktop's device-only
 * `instagram.com` session inside Ditto Desktop's dedicated local Chrome profile
 * (DITTO-3681).
 *
 * Security invariants:
 * - Instagram credentials and session cookies NEVER leave Chrome's local
 *   `browser-profile` and NEVER reach Ditto cloud, IPC, or web storage.
 * - Users sign in themselves; Ditto never automates account creation or login.
 * - Hosted web browsers / mobile webviews are explicitly directed to Ditto
 *   Desktop.
 */
import type { TranslateFn } from "@/i18n"

const identityT: TranslateFn = (key) => key

const ALLOWED_INSTAGRAM_WEB_HOSTS = new Set([
  "instagram.com",
  "www.instagram.com",
])

export type InstagramLocalStorageBackend =
  | "local_chrome_profile"
  | "unavailable"
  | "requires_desktop"

export type InstagramWriteApprovalMode = "always_ask" | "allow_autonomous"

export interface InstagramLocalPolicy {
  readonly requireUserPresence: boolean
  readonly writeApprovalMode: InstagramWriteApprovalMode
}

export interface InstagramLocalAccount {
  readonly username: string
  readonly name: string
  readonly profileUrl?: string
}

export interface InstagramLocalStatus {
  readonly supported: boolean
  readonly platform: "desktop" | "unsupported"
  readonly connected: boolean
  readonly browserAvailable: boolean
  readonly storageBackend: InstagramLocalStorageBackend
  readonly pendingAuth: boolean
  readonly userPresenceSupported: boolean
  readonly account: InstagramLocalAccount | null
  readonly connectedAt: string | null
  readonly policy: InstagramLocalPolicy
}

export interface InstagramLocalDisconnectOutcome {
  readonly disconnected: true
  readonly clearedBrowserSession: boolean
}

export interface InstagramLocalCapability {
  readonly id: string
  readonly label: string
  readonly detail: string
  readonly writeAction: boolean
}

export type InstagramLocalClientResult<T> =
  | { ok: true; value: T }
  | { ok: false; code: string }

export function assertInstagramWebEndpoint(rawUrl: string): URL {
  let parsed: URL
  try {
    parsed = new URL(rawUrl)
  } catch {
    throw new Error("Invalid Instagram URL.")
  }
  const host = parsed.hostname.toLowerCase()
  if (parsed.protocol !== "https:" || !ALLOWED_INSTAGRAM_WEB_HOSTS.has(host)) {
    throw new Error(
      `Refused to navigate Instagram session to disallowed host: ${host}`
    )
  }
  return parsed
}

export function describeInstagramCapabilities(
  policy: InstagramLocalPolicy = {
    requireUserPresence: false,
    writeApprovalMode: "always_ask",
  },
  t: TranslateFn = identityT
): InstagramLocalCapability[] {
  const approvalNote =
    policy.writeApprovalMode === "allow_autonomous"
      ? t(
          "Autonomous mode is enabled — your agent can publish or schedule unattended while Ditto Desktop is running."
        )
      : t(
          "Opens an approval card showing the exact images, caption, and schedule time before running."
        )

  return [
    {
      id: "local_chrome_session",
      label: t("Use your own instagram.com session in Ditto Desktop Chrome"),
      detail: t(
        "Sign in yourself inside Ditto Desktop's dedicated Chrome profile. Credentials and cookies never leave your local Chrome profile."
      ),
      writeAction: false,
    },
    {
      id: "publish_posts",
      label: t("Publish single-image and carousel posts (2–10 images)"),
      detail: `${approvalNote} ${t("Supports captions up to 2,200 characters, optional location, and alt text.")}`,
      writeAction: true,
    },
    {
      id: "schedule_posts",
      label: t("Schedule Instagram posts directly from chat"),
      detail: t(
        "Stages verified image copies locally on this computer and publishes automatically at your chosen time while Ditto Desktop is open."
      ),
      writeAction: true,
    },
  ]
}

export function describeInstagramStorageBackend(
  backend: InstagramLocalStorageBackend,
  t: TranslateFn = identityT
): string {
  switch (backend) {
    case "local_chrome_profile":
      return t(
        "Ditto Desktop local Chrome profile (credentials stay in browser)"
      )
    case "requires_desktop":
      return t("Requires Ditto Desktop app")
    case "unavailable":
    default:
      return t("Chrome / Chromium browser not found on this computer")
  }
}

async function invokeBridge<T>(
  call: () => Promise<InstagramLocalClientResult<T>>
): Promise<InstagramLocalClientResult<T>> {
  try {
    return await call()
  } catch {
    return { ok: false, code: "failed" }
  }
}

function unsupportedStatus(): InstagramLocalStatus {
  return {
    supported: false,
    platform: "unsupported",
    connected: false,
    browserAvailable: false,
    storageBackend: "requires_desktop",
    pendingAuth: false,
    userPresenceSupported: false,
    account: null,
    connectedAt: null,
    policy: {
      requireUserPresence: false,
      writeApprovalMode: "always_ask",
    },
  }
}

export const instagramLocalAuthClient = {
  isDesktopSupported(): boolean {
    return (
      typeof window !== "undefined" &&
      Boolean(window.dittoDesktop?.instagramLocalAuth)
    )
  },

  async status(): Promise<InstagramLocalClientResult<InstagramLocalStatus>> {
    const bridge =
      typeof window !== "undefined"
        ? window.dittoDesktop?.instagramLocalAuth
        : null
    if (bridge) {
      const res = await invokeBridge(() => bridge.status())
      if (!res.ok) return res
      return {
        ok: true,
        value: {
          supported: true,
          platform: "desktop",
          ...res.value,
        },
      }
    }
    return { ok: true, value: unsupportedStatus() }
  },

  async connect(): Promise<InstagramLocalClientResult<InstagramLocalStatus>> {
    const bridge =
      typeof window !== "undefined"
        ? window.dittoDesktop?.instagramLocalAuth
        : null
    if (bridge) {
      const res = await invokeBridge(() => bridge.connect())
      if (!res.ok) return res
      return {
        ok: true,
        value: {
          supported: true,
          platform: "desktop",
          ...res.value,
        },
      }
    }
    return { ok: false, code: "requires_desktop" }
  },

  async cancel(): Promise<InstagramLocalClientResult<boolean>> {
    const bridge =
      typeof window !== "undefined"
        ? window.dittoDesktop?.instagramLocalAuth
        : null
    if (bridge) {
      return invokeBridge(() => bridge.cancel())
    }
    return { ok: true, value: false }
  },

  async openSession(): Promise<InstagramLocalClientResult<boolean>> {
    const bridge =
      typeof window !== "undefined"
        ? window.dittoDesktop?.instagramLocalAuth
        : null
    if (bridge) {
      return invokeBridge(() => bridge.openSession())
    }
    return { ok: false, code: "requires_desktop" }
  },

  async disconnect(): Promise<
    InstagramLocalClientResult<InstagramLocalDisconnectOutcome>
  > {
    const bridge =
      typeof window !== "undefined"
        ? window.dittoDesktop?.instagramLocalAuth
        : null
    if (bridge) {
      return invokeBridge(() => bridge.disconnect())
    }
    return { ok: false, code: "requires_desktop" }
  },

  async updatePolicy(patch: {
    requireUserPresence?: boolean
    writeApprovalMode?: InstagramWriteApprovalMode
  }): Promise<InstagramLocalClientResult<InstagramLocalStatus>> {
    const bridge =
      typeof window !== "undefined"
        ? window.dittoDesktop?.instagramLocalAuth
        : null
    if (bridge) {
      const res = await invokeBridge(() => bridge.updatePolicy(patch))
      if (!res.ok) return res
      return {
        ok: true,
        value: {
          supported: true,
          platform: "desktop",
          ...res.value,
        },
      }
    }
    return { ok: false, code: "requires_desktop" }
  },
}
