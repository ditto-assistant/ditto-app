/**
 * Shared client & capability metadata for Ditto Desktop's device-only `x.com`
 * browser-session connection (zero X Developer App, zero OAuth client_id, zero
 * cloud token custody).
 *
 * Security invariants:
 * - Session cookies (`auth_token`, `ct0`) live strictly inside Ditto Desktop's
 *   Electron main process, sealed in the OS keychain (`safeStorage`).
 * - Raw cookies NEVER cross IPC to the renderer and NEVER reach Ditto cloud.
 * - Hosted web browsers / mobile webviews are refused so X cookies are never
 *   stored in `localStorage`, `sessionStorage`, or `IndexedDB`, nor proxied
 *   through Ditto servers.
 */

import { msg, type TranslateFn } from "@/i18n"

const identityT: TranslateFn = (key) => key

const ALLOWED_X_WEB_HOSTS = new Set([
  "x.com",
  "api.x.com",
  "upload.x.com",
  "upload.twitter.com",
])

export type XLocalStorageBackend =
  | "macos_keychain"
  | "windows_dpapi"
  | "linux_secret_service"
  | "unavailable"
  | "requires_desktop"

export type XWriteApprovalMode = "always_ask" | "allow_autonomous"

export interface XLocalPolicy {
  readonly requireUserPresence: boolean
  readonly writeApprovalMode: XWriteApprovalMode
}

export interface XLocalAccount {
  readonly id: string
  readonly username: string
  readonly name: string
  readonly profileImageUrl?: string
}

export interface XLocalStatus {
  readonly supported: boolean
  readonly platform: "desktop" | "unsupported"
  readonly connected: boolean
  readonly vaultAvailable: boolean
  readonly storageBackend: XLocalStorageBackend
  readonly pendingAuth: boolean
  readonly userPresenceSupported: boolean
  readonly account: XLocalAccount | null
  readonly accounts?: readonly (XLocalAccount & {
    readonly policy: XLocalPolicy
  })[]
  readonly connectedAt: string | null
  readonly policy: XLocalPolicy
}

export interface XLocalDisconnectOutcome {
  readonly disconnected: true
  readonly revokedRemotely: boolean
  readonly revokeErrorCode?: string
}

export interface XLocalCapability {
  readonly id: string
  readonly label: string
  readonly detail: string
  readonly writeAction: boolean
}

export type XLocalClientResult<T> =
  | { ok: true; value: T }
  | { ok: false; code: string }

/**
 * Guard preventing any code from routing X session credentials through Ditto
 * cloud or any non-X host.
 */
/**
 * Desktop stores `id:<n>` as the username when it connected through the
 * `twid` fallback without learning the handle (desktop/xLocalAuth.ts). That
 * value is an account id, never an @handle.
 */
const X_ID_PLACEHOLDER_PREFIX = "id:"

/** The numeric account id behind a placeholder username, else null. */
export function xPlaceholderAccountId(username: string): string | null {
  return username.startsWith(X_ID_PLACEHOLDER_PREFIX)
    ? username.slice(X_ID_PLACEHOLDER_PREFIX.length)
    : null
}

/**
 * `@handle` (a stored leading `@` is not doubled), or the localized
 * `X account ID <n>` for a placeholder username.
 */
export function formatXAccountLabel(username: string, t: TranslateFn): string {
  const id = xPlaceholderAccountId(username)
  return id !== null
    ? t(msg("X account ID {{id}}"), { id })
    : `@${username.replace(/^@/, "")}`
}

/**
 * Public metadata for one X account connected in Ditto Desktop, as a chat turn
 * reports it so `list_connected_accounts` can list it. Never a cookie, token
 * or PIN: only the numeric account id, the @handle and the display name.
 */
export interface XLocalConnectedAccountHint {
  readonly app: "x"
  readonly id: string
  readonly username?: string
  readonly name?: string
}

const X_NUMERIC_ID = /^[0-9]{1,24}$/

/**
 * The connected X accounts a Desktop status describes, as chat-turn hints.
 * Older clients supply only the active account. List each connected ID once.
 */
export function xLocalConnectedAccountHints(
  status:
    | (Pick<XLocalStatus, "connected" | "account"> & {
        readonly accounts?: readonly XLocalAccount[]
      })
    | null
    | undefined
): XLocalConnectedAccountHint[] {
  if (!status?.connected) return []
  const accounts = status.accounts?.length
    ? status.accounts
    : status.account
      ? [status.account]
      : []
  const seen = new Set<string>()
  const hints: XLocalConnectedAccountHint[] = []
  for (const account of accounts) {
    const id = account.id.trim()
    if (!X_NUMERIC_ID.test(id) || seen.has(id)) continue
    seen.add(id)
    hints.push({
      app: "x",
      id,
      // A twid fallback connection has an "id:<n>" placeholder, not a handle.
      ...(account.username && xPlaceholderAccountId(account.username) === null
        ? { username: account.username }
        : {}),
      ...(account.name ? { name: account.name } : {}),
    })
  }
  return hints
}

export function assertXWebEndpoint(rawUrl: string): URL {
  let parsed: URL
  try {
    parsed = new URL(rawUrl)
  } catch {
    throw new Error("Invalid X URL.")
  }
  const host = parsed.hostname.toLowerCase()
  if (parsed.protocol !== "https:" || !ALLOWED_X_WEB_HOSTS.has(host)) {
    throw new Error(
      `Refused to send X session credentials to disallowed host: ${host}`
    )
  }
  return parsed
}

export function describeXCapabilities(
  policy: XLocalPolicy = {
    requireUserPresence: false,
    writeApprovalMode: "always_ask",
  },
  t: TranslateFn = identityT
): XLocalCapability[] {
  const approvalNote =
    policy.writeApprovalMode === "allow_autonomous"
      ? t(
          "Autonomous mode is enabled — your agent can publish unattended while Ditto Desktop is running."
        )
      : t(
          "Opens an approval card showing the exact text, media, and target before sending."
        )

  return [
    {
      id: "read_account",
      label: t("Read your X profile and session directly from this device"),
      detail: t(
        "Uses your isolated local x.com browser session without an X Developer App or API fees."
      ),
      writeAction: false,
    },
    {
      id: "publish_posts",
      label: t("Draft and publish posts, replies, quotes, and reposts"),
      detail: `${approvalNote} ${t("Supports standard and X Premium long posts.")}`,
      writeAction: true,
    },
    {
      id: "upload_media",
      label: t("Upload images, GIFs, and video with captions"),
      detail: t(
        "Uploads media directly from this computer to X using your local session."
      ),
      writeAction: true,
    },
    {
      id: "direct_messages",
      label: t("Send direct messages on X (including PIN-protected DMs)"),
      detail: t(
        "Direct messages run strictly from your device and are never copied into Ditto cloud memory."
      ),
      writeAction: true,
    },
  ]
}

export function describeStorageBackend(
  backend: XLocalStorageBackend,
  t: TranslateFn = identityT
): string {
  switch (backend) {
    case "macos_keychain":
      return t("macOS Keychain (device-only)")
    case "windows_dpapi":
      return t("Windows Credential Manager / DPAPI (device-only)")
    case "linux_secret_service":
      return t("Linux Secret Service (device-only)")
    case "requires_desktop":
      return t("Requires Ditto Desktop app")
    case "unavailable":
    default:
      return t("OS keychain encryption unavailable")
  }
}

async function invokeBridge<T>(
  call: () => Promise<XLocalClientResult<T>>
): Promise<XLocalClientResult<T>> {
  try {
    return await call()
  } catch {
    return { ok: false, code: "failed" }
  }
}

function unsupportedStatus(): XLocalStatus {
  return {
    supported: false,
    platform: "unsupported",
    connected: false,
    vaultAvailable: false,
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

/**
 * Unified client for Ditto Desktop's device-only local `x.com` session.
 * Never touches Ditto cloud APIs or browser web storage.
 */
export const xLocalAuthClient = {
  isDesktopSupported(): boolean {
    return (
      typeof window !== "undefined" && Boolean(window.dittoDesktop?.xLocalAuth)
    )
  },

  async status(): Promise<XLocalClientResult<XLocalStatus>> {
    const bridge =
      typeof window !== "undefined" ? window.dittoDesktop?.xLocalAuth : null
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

  async selectAccount(id: string): Promise<XLocalClientResult<XLocalStatus>> {
    const bridge =
      typeof window !== "undefined" ? window.dittoDesktop?.xLocalAuth : null
    if (bridge) {
      const res = await invokeBridge(() => bridge.selectAccount(id))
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

  async connect(): Promise<XLocalClientResult<XLocalStatus>> {
    const bridge =
      typeof window !== "undefined" ? window.dittoDesktop?.xLocalAuth : null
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

  async cancel(): Promise<XLocalClientResult<boolean>> {
    const bridge =
      typeof window !== "undefined" ? window.dittoDesktop?.xLocalAuth : null
    if (bridge) {
      return invokeBridge(() => bridge.cancel())
    }
    return { ok: true, value: false }
  },

  async disconnect(
    accountId?: string
  ): Promise<XLocalClientResult<XLocalDisconnectOutcome>> {
    const bridge =
      typeof window !== "undefined" ? window.dittoDesktop?.xLocalAuth : null
    if (bridge) {
      return invokeBridge(() => bridge.disconnect(accountId))
    }
    return { ok: false, code: "requires_desktop" }
  },

  async updatePolicy(patch: {
    accountId?: string
    requireUserPresence?: boolean
    writeApprovalMode?: XWriteApprovalMode
  }): Promise<XLocalClientResult<XLocalStatus>> {
    const bridge =
      typeof window !== "undefined" ? window.dittoDesktop?.xLocalAuth : null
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
