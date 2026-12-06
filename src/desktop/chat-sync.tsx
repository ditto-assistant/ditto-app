import { createEffect, createSignal, For, Show } from "solid-js"
import { useQueryClient } from "@tanstack/solid-query"
import { z } from "zod"
import type { User } from "firebase/auth"
import { setConnectionSyncEnabled } from "@/api/connectors"
import { useAuth } from "@/hooks/useAuth"
import { fetchDittoAPIOrThrow } from "@/lib/fetchDittoAPI"
import { toast } from "@/lib/toast"
import {
  AuthRequiredError,
  DittoBackendError,
  DittoHTTPError,
  ProblemDetailError,
  ResponseValidationError,
} from "@/types/errors"
import type {
  ChannelEvent,
  DesktopChannelBridge,
  DesktopChatLeaseRequest,
  DesktopChatLeaseResponse,
  DesktopSyncBridge,
  SyncStatus,
} from "@/types/desktopChannels"
import { localError, type LocalSelection } from "./local-chat-model"

interface SyncFailureDetail {
  reason?: string
  code?: string
  status?: number
  workKind?: string
}

const Receipt = z.object({
  sourceId: z.string().uuid(),
  cursor: z.string(),
  windowsWritten: z.number().optional(),
})

const CatalogReceipt = z.object({
  sourceId: z.string().uuid(),
  syncedThreads: z.number().optional(),
})

export const LeaseResponseSchema = z.object({
  sourceId: z.string().uuid(),
  deviceClass: z.enum(["desktop", "mobile"]),
  topology: z.enum(["desktop_only", "mobile_only", "multi_device"]),
  assignedThreads: z.array(
    z.object({
      threadId: z.string(),
      workKind: z.string(),
      expiresAt: z.string(),
    })
  ),
  deferredThreads: z.array(z.string()),
  catalogOwner: z.boolean(),
  allowBackfill: z.boolean(),
  weight: z.number(),
  totalWeight: z.number(),
  activePeers: z.array(
    z.object({
      sourceId: z.string(),
      deviceId: z.string(),
      deviceClass: z.enum(["desktop", "mobile"]),
      powerState: z.enum([
        "unknown",
        "ac",
        "charging",
        "battery",
        "battery_saver",
      ]),
      networkType: z.enum([
        "unknown",
        "ethernet",
        "wifi",
        "cellular",
        "metered",
      ]),
      weight: z.number(),
      lastSeenAt: z.string(),
    })
  ),
  leaseTtlSeconds: z.number(),
  renewAfterSeconds: z.number(),
})

/**
 * Shared client helper for claiming multi-device thread leases on both
 * Ditto Desktop and Ditto Android (Capacitor/Kotlin bridge).
 */
export async function claimDesktopChatLeases(
  user: User,
  provider: AccountSyncProvider,
  sourceId: string,
  request: DesktopChatLeaseRequest,
  signal?: AbortSignal
): Promise<DesktopChatLeaseResponse> {
  const path = `/api/v5/users/${encodeURIComponent(user.uid)}/desktop-chats/${provider}/sources/${encodeURIComponent(sourceId)}/leases`
  return fetchDittoAPIOrThrow(path, LeaseResponseSchema, {
    user,
    signal,
    method: "POST",
    body: request,
  })
}

/**
 * Best-effort graceful lease release so a peer device (e.g., Android when
 * Desktop sleeps or signs out) can take over syncing immediately.
 */
export async function releaseDesktopChatLeases(
  user: User,
  provider: AccountSyncProvider,
  sourceId: string,
  signal?: AbortSignal
): Promise<{ released: boolean }> {
  const path = `/api/v5/users/${encodeURIComponent(user.uid)}/desktop-chats/${provider}/sources/${encodeURIComponent(sourceId)}/leases`
  return fetchDittoAPIOrThrow(path, z.object({ released: z.boolean() }), {
    user,
    signal,
    method: "DELETE",
  })
}

interface Work {
  kind: "register" | "catalog" | "ingest" | "pause" | "lease"
  key: string
  provider: string
  sourceId?: string
  catalogDigest?: string
  registration?: {
    accountId: string
    deviceId: string
    displayName: string
    consentVersion: string
    deviceClass?: "desktop" | "mobile"
    powerState?: "unknown" | "ac" | "charging" | "battery" | "battery_saver"
    networkType?: "unknown" | "ethernet" | "wifi" | "cellular" | "metered"
  }
  request?: DesktopChatLeaseRequest
  batch?:
    | { previousCursor: string; cursor: string; messages: unknown[] }
    | {
        accountDisplayName?: string
        accountHandle?: string
        conversations: unknown[]
      }
}

const DEFAULT_SYNC_WAIT_MESSAGE =
  "Cloud sync is waiting. Your local chats and queued page are safe. Retry when the service is available."

const bridge = () =>
  window.dittoDesktop?.channels as
    | (Partial<DesktopSyncBridge> & Partial<DesktopChannelBridge>)
    | undefined

function hasChatSyncBridge(
  candidate = bridge()
): candidate is DesktopSyncBridge & Partial<DesktopChannelBridge> {
  return (
    typeof candidate?.chatSyncStatus === "function" &&
    typeof candidate?.chatSyncPrepare === "function" &&
    typeof candidate?.chatSyncSelect === "function" &&
    typeof candidate?.chatSyncRegistered === "function" &&
    typeof candidate?.chatSyncAck === "function" &&
    typeof candidate?.chatSyncPaused === "function" &&
    typeof candidate?.chatSyncFailed === "function"
  )
}

function describeSyncFailure(failure: unknown): SyncFailureDetail {
  if (failure instanceof AuthRequiredError) {
    return {
      status: 401,
      code: "auth_required",
      reason: "Sign in with Ditto again to resume cloud sync.",
    }
  }
  if (failure instanceof DittoBackendError) {
    const status = failure.status
    const code = failure.payload.code
    const message = failure.backendMessage?.trim()
    const reason =
      code === "desktop_chat_unavailable"
        ? "Desktop cloud sync is not enabled on this Ditto server yet. Your local chats are safe."
        : code === "desktop_chat_checkpoint_conflict" || status === 409
          ? "Cloud sync checkpoint changed. Reconciling on the next sync."
          : message || failure.message
    return {
      status,
      ...(code ? { code } : {}),
      reason: reason.slice(0, 280),
    }
  }
  if (failure instanceof ProblemDetailError) {
    const code =
      typeof failure.problem.code === "string"
        ? failure.problem.code
        : undefined
    const reason = (
      failure.problem.detail ||
      failure.problem.title ||
      failure.message
    ).trim()
    return {
      status: failure.status,
      ...(code ? { code } : {}),
      reason: reason.slice(0, 280),
    }
  }
  if (failure instanceof DittoHTTPError) {
    return {
      status: failure.status,
      reason: failure.message.slice(0, 280),
    }
  }
  if (failure instanceof ResponseValidationError) {
    return {
      code: "invalid_response",
      reason: failure.message.slice(0, 280),
    }
  }
  return { reason: localError(failure) || DEFAULT_SYNC_WAIT_MESSAGE }
}

const [statuses, setStatuses] = createSignal<SyncStatus[]>([])
const [statusesLoaded, setStatusesLoaded] = createSignal(false)
const [statusRefreshError, setStatusRefreshError] = createSignal("")
const [loopError, setLoopError] = createSignal("")
const openedLocalChats = new Set<string>()
let kick: (() => void) | undefined
let cancelCurrent: (() => void) | undefined
let activeSyncUid = ""

export const useDesktopSyncStatuses = statuses
export const useDesktopSyncStatusesLoaded = statusesLoaded

export type AccountSyncProvider = "discord" | "googlemessages"
export type LocalChannelPrivacyMode = "on-demand" | "cloud-vault" | "unknown"

/**
 * Derives the current privacy mode for a local channel provider from loaded
 * sync status (accounting for both whole-account and legacy per-chat sync).
 * Returns "unknown" while status has not loaded yet so the UI never makes a
 * false on-demand storage claim before sync enrollment is confirmed.
 */
export function resolveProviderPrivacyMode(
  provider: AccountSyncProvider
): LocalChannelPrivacyMode {
  const providerSources = statuses().filter((s) => s.provider === provider)
  const hasCloudSync = providerSources.some(
    (s) =>
      (s.syncMode === "account" && s.accountEnabled === true) ||
      (s.syncMode === "chat" && (s.chats ?? []).some((c) => c.enabled))
  )
  if (hasCloudSync) return "cloud-vault"
  if (!statusesLoaded()) return "unknown"
  return "on-demand"
}

/**
 * Concise 3-line Data Flow Contract disclosure (Credentials / Storage /
 * Inference) rendered on local-channel setup and settings cards.
 * Intentionally avoids claiming E2EE where a cloud AI model reads plaintext.
 */
export function LocalChannelDataFlowContract(props: {
  mode: LocalChannelPrivacyMode
  compact?: boolean
}) {
  const storageDetail = () =>
    props.mode === "cloud-vault"
      ? "Selected threads & embeddings are sealed under your Ditto Vault (with per-chat exclusions). Media stays on this device."
      : props.mode === "unknown"
        ? "Checking cloud sync status… New connections default to on-demand only; credentials and media always stay on this device."
        : "Zero message history stored on Ditto servers. Live relay fetches messages only when asked."

  return (
    <div
      class={
        props.compact
          ? "ditto-local-data-flow ditto-local-data-flow--compact"
          : "ditto-local-data-flow"
      }
      role="region"
      aria-label="Data flow contract"
      data-testid="local-channel-data-flow-contract"
      data-mode={props.mode}
    >
      <div class="ditto-local-data-flow-head">Data flow contract</div>
      <dl class="ditto-local-data-flow-list">
        <div class="ditto-local-data-flow-row">
          <dt>Credentials</dt>
          <dd>
            Stay encrypted on this device — never uploaded to Ditto servers.
          </dd>
        </div>
        <div class="ditto-local-data-flow-row">
          <dt>Storage</dt>
          <dd>{storageDetail()}</dd>
        </div>
        <div class="ditto-local-data-flow-row">
          <dt>Inference</dt>
          <dd>
            Messages you ask Ditto to read are sent to your chosen AI model
            provider to generate a reply.
          </dd>
        </div>
      </dl>
    </div>
  )
}

/**
 * Explicit two-mode privacy comparison for local channels (Discord & Google
 * Messages): On-demand only (default) vs Vault-encrypted cloud memory (opt-in).
 */
export function LocalChannelPrivacyModes(props: {
  activeMode?: LocalChannelPrivacyMode
  compact?: boolean
}) {
  const active = () => props.activeMode ?? "unknown"
  return (
    <div
      class={
        props.compact
          ? "ditto-local-privacy-modes ditto-local-privacy-modes--compact"
          : "ditto-local-privacy-modes"
      }
      role="region"
      aria-label="Local channel privacy modes"
      data-testid="local-channel-privacy-modes"
      data-active-mode={active()}
    >
      <div
        class={
          active() === "on-demand"
            ? "ditto-local-privacy-mode is-active"
            : "ditto-local-privacy-mode"
        }
        data-testid="privacy-mode-on-demand"
        data-active={active() === "on-demand" ? "true" : "false"}
      >
        <div class="ditto-local-privacy-mode-head">
          <strong>On-demand only (default — stays on this device)</strong>
          <span class="ditto-local-privacy-badge">
            {active() === "on-demand" ? "Active" : "Default"}
          </span>
        </div>
        <p>
          Zero message history or credentials stored on Ditto servers; Ditto
          checks chats live only when asked.
        </p>
      </div>
      <div
        class={
          active() === "cloud-vault"
            ? "ditto-local-privacy-mode is-active"
            : "ditto-local-privacy-mode"
        }
        data-testid="privacy-mode-cloud-vault"
        data-active={active() === "cloud-vault" ? "true" : "false"}
      >
        <div class="ditto-local-privacy-mode-head">
          <strong>Vault-encrypted cloud memory (opt-in)</strong>
          <span class="ditto-local-privacy-badge">
            {active() === "cloud-vault" ? "Active" : "Opt-in"}
          </span>
        </div>
        <p>
          Selected threads + embeddings (including other people's messages)
          sealed under your Ditto Vault, with per-chat exclusions; credentials
          &amp; media still never leave your device.
        </p>
      </div>
    </div>
  )
}

/**
 * Prioritizes a local Discord or Google Messages conversation for immediate
 * on-demand cloud sync (for example when the user clicks an older chat on Desktop).
 */
export function touchLocalChatForSync(
  provider: AccountSyncProvider,
  conversationId: string,
  accountId?: string,
  options?: { refreshCatalog?: boolean; force?: boolean }
): void {
  if (conversationId) {
    openedLocalChats.add(`${provider}:${accountId ?? ""}:${conversationId}`)
    openedLocalChats.add(`${provider}::${conversationId}`)
  }
  const uid = activeSyncUid
  const api = bridge()
  if (!uid || !conversationId || typeof api?.chatSyncTouch !== "function") {
    return
  }
  void api
    .chatSyncTouch(uid, provider, conversationId, accountId, {
      ...options,
      force: options?.force ?? true,
    })
    .then(() => {
      kick?.()
    })
    .catch(() => {})
}

/**
 * Prioritizes a Discord conversation for immediate on-demand cloud sync
 * (for example when the user clicks an older chat on Desktop).
 */
export function touchDiscordChatForSync(
  conversationId: string,
  accountId?: string,
  options?: { refreshCatalog?: boolean; force?: boolean }
): void {
  touchLocalChatForSync("discord", conversationId, accountId, options)
}

// Mounted by the shared shell, so sync continues when the user moves to Code.
// Tokens remain in Firebase; each request pins the principal captured before await.
// Mounted lazily by the shell inside the desktop app only.
export function DesktopChatSync(props: {
  user: () => User | null | undefined
}) {
  initializeDesktopChatSync(props.user)
  return null
}

export function initializeDesktopChatSync(user: () => User | null | undefined) {
  if (!hasChatSyncBridge()) return
  createEffect(user, (principal) => {
    setStatuses([])
    setStatusesLoaded(false)
    setStatusRefreshError("")
    setLoopError("")
    openedLocalChats.clear()
    activeSyncUid = principal?.uid || ""
    if (!principal) return
    const uid = principal.uid
    let stopped = false
    let running = false
    let pendingKick = false
    let consentGeneration = 0
    let timer: ReturnType<typeof setTimeout> | undefined
    let eventKickTimer: ReturnType<typeof setTimeout> | undefined
    let request: AbortController | undefined
    const pendingTouches = new Map<
      string,
      { provider: AccountSyncProvider; channelId: string; accountId?: string }
    >()
    const activeLeaseSources = new Map<
      string,
      { provider: AccountSyncProvider; sourceId: string; key: string }
    >()
    const current = () => !stopped && user()?.uid === uid
    const refresh = async () => {
      const api = bridge()
      if (!hasChatSyncBridge(api)) return
      try {
        const next = await api.chatSyncStatus(uid)
        if (current()) {
          setStatuses(next)
          setStatusesLoaded(true)
          setStatusRefreshError("")
        }
      } catch (failure) {
        const message = localError(failure)
        console.warn("[desktop-chat-sync] status refresh failed", {
          error: message,
        })
        if (current()) {
          setStatusRefreshError(message || DEFAULT_SYNC_WAIT_MESSAGE)
        }
      }
    }
    const run = async () => {
      if (!current()) return
      if (running) {
        pendingKick = true
        return
      }
      const api = bridge()
      if (!hasChatSyncBridge(api)) return
      clearTimeout(timer)
      running = true
      pendingKick = false
      const generation = consentGeneration
      let work: Work | null = null
      let failed = false
      let cancelled = false
      try {
        const leasesSupported = typeof api.chatSyncLeasesUpdated === "function"
        work = leasesSupported
          ? await api.chatSyncPrepare(uid, { leasesSupported: true })
          : await api.chatSyncPrepare(uid)
        if (!current()) return
        if (generation !== consentGeneration) {
          cancelled = true
          return
        }
        if (work) {
          request = new AbortController()
          const path = `/api/v5/users/${encodeURIComponent(uid)}/desktop-chats/${work.provider}/sources`
          const options = { user: principal, signal: request.signal }
          if (work.kind === "pause") {
            await fetchDittoAPIOrThrow(
              `${path}/${work.sourceId}`,
              z.object({ paused: z.boolean() }),
              { ...options, method: "DELETE" }
            )
            activeLeaseSources.delete(work.key)
            if (current()) await api.chatSyncPaused(uid, work.key)
          } else if (work.kind === "register") {
            const receipt = await fetchDittoAPIOrThrow(path, Receipt, {
              ...options,
              method: "POST",
              body: work.registration,
            })
            if (current()) await api.chatSyncRegistered(uid, work.key, receipt)
          } else if (work.kind === "lease" && work.sourceId && work.request) {
            const leaseResponse = await fetchDittoAPIOrThrow(
              `${path}/${work.sourceId}/leases`,
              LeaseResponseSchema,
              {
                ...options,
                method: "POST",
                body: work.request,
              }
            )
            if (
              work.provider === "discord" ||
              work.provider === "googlemessages"
            ) {
              activeLeaseSources.set(work.key, {
                provider: work.provider,
                sourceId: work.sourceId,
                key: work.key,
              })
            }
            if (current()) {
              await api.chatSyncLeasesUpdated?.(uid, work.key, leaseResponse)
            }
          } else if (work.kind === "catalog") {
            await fetchDittoAPIOrThrow(
              `${path}/${work.sourceId}/catalog`,
              CatalogReceipt,
              {
                ...options,
                method: "POST",
                body: work.batch,
              }
            )
            if (current()) {
              await api.chatSyncCatalogAck?.(
                uid,
                work.key,
                work.catalogDigest || ""
              )
            }
          } else {
            const receipt = await fetchDittoAPIOrThrow(
              `${path}/${work.sourceId}/ingest`,
              Receipt,
              {
                ...options,
                method: "POST",
                body: work.batch,
              }
            )
            if (current()) await api.chatSyncAck(uid, work.key, receipt)
          }
        }
        if (current()) setLoopError("")
      } catch (failure) {
        if (
          generation !== consentGeneration ||
          (failure instanceof Error && failure.name === "AbortError")
        ) {
          cancelled = true
        } else {
          failed = true
          const detail = describeSyncFailure(failure)
          if (work?.kind === "lease") {
            detail.workKind = "lease"
          }
          const isUnsupportedLeaseEndpoint =
            work?.kind === "lease" &&
            (detail.status === 404 ||
              detail.status === 405 ||
              detail.status === 501)
          if (isUnsupportedLeaseEndpoint) {
            failed = false
          } else {
            console.warn("[desktop-chat-sync] sync step failed", {
              kind: work?.kind ?? "prepare",
              provider: work?.provider ?? "unknown",
              status: detail.status,
              code: detail.code,
            })
          }
          if (current() && work) {
            setLoopError("")
            try {
              await api.chatSyncFailed(uid, work.key, detail)
            } catch {
              // Older shells may reject extra arguments; fall back to two-arg signature.
              await api.chatSyncFailed(uid, work.key).catch(() => {})
            }
          } else if (current()) {
            setLoopError(localError(failure) || DEFAULT_SYNC_WAIT_MESSAGE)
          }
        }
      } finally {
        request = undefined
        running = false
        if (current()) {
          await refresh()
          const offline =
            typeof navigator !== "undefined" && navigator.onLine === false
          const delay =
            pendingKick || cancelled
              ? 0
              : failed || offline
                ? 60000
                : work
                  ? 1500
                  : 30000
          pendingKick = false
          timer = setTimeout(() => void run(), delay)
        }
      }
    }
    const trigger = () => {
      clearTimeout(timer)
      if (running) {
        pendingKick = true
        return
      }
      void run()
    }
    const scheduleEventKick = (ms = 400) => {
      clearTimeout(eventKickTimer)
      eventKickTimer = setTimeout(() => {
        if (!current()) return
        if (pendingTouches.size > 0) {
          const touches = Array.from(pendingTouches.values())
          pendingTouches.clear()
          const currentApi = bridge()
          void Promise.all(
            touches.map((item) =>
              currentApi
                ?.chatSyncTouch?.(
                  uid,
                  item.provider,
                  item.channelId,
                  item.accountId
                )
                ?.catch(() => {})
            )
          ).finally(() => {
            if (current()) trigger()
          })
          return
        }
        trigger()
      }, ms)
    }
    const api = bridge()
    const unsubscribeEvents =
      typeof api?.onChannelEvent === "function"
        ? api.onChannelEvent((event: ChannelEvent) => {
            if (
              !current() ||
              (event.service !== "discord" &&
                event.service !== "googlemessages")
            )
              return
            const provider: AccountSyncProvider = event.service
            const acctId = event.accountId || event.data?.accountId || undefined
            if (
              (event.event === "message.created" ||
                event.event === "message.updated") &&
              event.data?.channelId
            ) {
              const channelId = event.data.channelId
              const isOpenedLocally =
                openedLocalChats.has(
                  `${provider}:${acctId ?? ""}:${channelId}`
                ) || openedLocalChats.has(`${provider}::${channelId}`)
              const isDirectMessage =
                provider === "googlemessages" || !event.data?.guildId
              if (isOpenedLocally || isDirectMessage) {
                pendingTouches.set(`${provider}:${acctId ?? ""}:${channelId}`, {
                  provider,
                  channelId,
                  accountId: acctId,
                })
                scheduleEventKick(350)
              }
            } else if (
              event.event === "login.completed" ||
              event.event === "connection.ready" ||
              event.event === "directory.changed"
            ) {
              scheduleEventKick(500)
            }
          })
        : undefined
    const releaseAllActiveLeases = () => {
      const toRelease = Array.from(activeLeaseSources.values())
      activeLeaseSources.clear()
      const currentApi = bridge()
      for (const item of toRelease) {
        void releaseDesktopChatLeases(
          principal,
          item.provider,
          item.sourceId
        ).catch(() => {})
        void currentApi
          ?.chatSyncLeasesReleased?.(uid, item.key)
          ?.catch(() => {})
      }
    }
    const onOnline = () => {
      if (current()) trigger()
    }
    const onPageHide = () => {
      releaseAllActiveLeases()
    }
    window.addEventListener("online", onOnline)
    window.addEventListener("pagehide", onPageHide)
    kick = trigger
    cancelCurrent = () => {
      ++consentGeneration
      request?.abort()
    }
    void refresh()
    trigger()
    return () => {
      stopped = true
      if (activeSyncUid === uid) activeSyncUid = ""
      clearTimeout(timer)
      clearTimeout(eventKickTimer)
      window.removeEventListener("online", onOnline)
      window.removeEventListener("pagehide", onPageHide)
      pendingTouches.clear()
      unsubscribeEvents?.()
      request?.abort()
      releaseAllActiveLeases()
      if (kick === trigger) {
        kick = undefined
        cancelCurrent = undefined
      }
    }
  })
}

function findAccountSource(
  provider: AccountSyncProvider,
  accountId?: string
): SyncStatus | undefined {
  const providerSources = statuses().filter((s) => s.provider === provider)
  if (accountId) {
    return providerSources.find((s) => s.accountId === accountId)
  }
  return providerSources.length === 1 ? providerSources[0] : undefined
}

/**
 * Per-account global cloud sync control rendered inside connected local
 * Discord and Google Messages account cards.
 */
export function AccountCloudSyncControl(props: {
  provider: AccountSyncProvider
  accountId: string
  accountLabel?: string
  excludedTitles?: Record<string, string>
}) {
  const { user } = useAuth()
  const [busy, setBusy] = createSignal(false)
  const [error, setError] = createSignal("")
  const [showExcluded, setShowExcluded] = createSignal(false)

  const source = () => findAccountSource(props.provider, props.accountId)
  const statusUnknown = () => !source() && !statusesLoaded()
  const accountEnabled = () => {
    const s = source()
    if (!s) return false
    return s.syncMode === "account" && s.accountEnabled === true
  }
  const legacyEnabledCount = () => {
    const s = source()
    if (!s || s.syncMode !== "chat") return 0
    return (s.chats ?? []).filter((c) => c.enabled).length
  }
  const isLegacyPerChatActive = () => legacyEnabledCount() > 0
  const hasPriorRegistration = () =>
    Boolean(
      source()?.hasConsented ||
      (source()?.syncMode === "account" &&
        (source()?.lastSynced || (source()?.catalogCount ?? 0) > 0))
    )
  const excludedIds = () => source()?.excludedChatIds ?? []
  const retryableSyncError = () => source()?.error || loopError()

  const setAccountSyncEnabled = async (nextEnabled: boolean) => {
    const principal = user()
    if (!principal || statusUnknown()) return
    const api = bridge()
    if (!hasChatSyncBridge(api) || typeof api.chatSyncAccount !== "function") {
      setError("Update Ditto Desktop to manage account-level cloud sync.")
      return
    }
    setBusy(true)
    setError("")
    cancelCurrent?.()
    try {
      const next = await api.chatSyncAccount(
        principal.uid,
        props.provider,
        props.accountId,
        nextEnabled
      )
      if (user()?.uid === principal.uid) {
        setStatuses(next)
        setStatusesLoaded(true)
        kick?.()
      }
    } catch (failure) {
      setError(localError(failure))
    } finally {
      setBusy(false)
    }
  }

  const toggleAccount = () => setAccountSyncEnabled(!accountEnabled())

  const reincludeChat = async (chatId: string) => {
    const principal = user()
    if (!principal) return
    const api = bridge()
    if (!hasChatSyncBridge(api)) return
    setBusy(true)
    setError("")
    cancelCurrent?.()
    try {
      const next = await api.chatSyncSelect(
        principal.uid,
        props.provider,
        chatId,
        true,
        props.accountId
      )
      if (user()?.uid === principal.uid) {
        setStatuses(next)
        setStatusesLoaded(true)
        kick?.()
      }
    } catch (failure) {
      setError(localError(failure))
    } finally {
      setBusy(false)
    }
  }

  const statusCopy = () => {
    if (!user()) return "Sign in with Ditto to sync"
    if (statusUnknown()) {
      return statusRefreshError() || "Checking cloud sync status…"
    }
    if (isLegacyPerChatActive()) {
      const s = source()
      if (s?.error) return s.error
      const n = legacyEnabledCount()
      return `Syncing ${n} ${n === 1 ? "chat" : "chats"} (per-chat). Stop syncing anytime, or enable whole-account cloud sync to include your conversation list, active chats, and messages you open (including other people's messages).`
    }
    if (!accountEnabled()) {
      return hasPriorRegistration()
        ? "On-demand only (cloud sync paused) — zero new uploads. Resume Vault-encrypted cloud memory anytime, or stay on-demand without deleting existing history."
        : "On-demand only (default) — zero message history stored on Ditto servers. Exclude chats anytime once enabled; pausing stops future uploads without deleting history."
    }
    const s = source()
    if (s?.error) return s.error
    const count = s?.catalogCount ?? 0
    const excluded = excludedIds().length
    const parts: string[] = []
    if (s?.queued) parts.push("Syncing to Ditto Vault…")
    else if (s?.lastSynced) parts.push("Vault-encrypted cloud memory active")
    else parts.push("Syncing contacts & active chats to Ditto Vault…")
    if (count > 0)
      parts.push(`${count} ${count === 1 ? "chat" : "chats"} indexed`)
    if (excluded > 0) parts.push(`${excluded} excluded`)
    return parts.join(" · ")
  }

  const activePrivacyMode = (): LocalChannelPrivacyMode => {
    if (!user() || statusUnknown()) return "unknown"
    return accountEnabled() || isLegacyPerChatActive()
      ? "cloud-vault"
      : "on-demand"
  }

  return (
    <div
      class="ditto-local-account-sync"
      data-testid={`${props.provider}-account-sync-${props.accountId}`}
    >
      <LocalChannelPrivacyModes activeMode={activePrivacyMode()} compact />
      <div class="ditto-local-account-sync-row">
        <div class="ditto-local-account-sync-copy">
          <span class="ditto-local-account-sync-status" role="status">
            {statusCopy()}
          </span>
          <Show when={excludedIds().length > 0 && accountEnabled()}>
            <button
              type="button"
              class="ditto-local-link-btn"
              onClick={() => setShowExcluded((v) => !v)}
            >
              {showExcluded()
                ? "Hide excluded chats"
                : `Manage excluded (${excludedIds().length})`}
            </button>
          </Show>
        </div>
        <div class="ditto-local-account-sync-actions">
          <Show
            when={
              (retryableSyncError() &&
                (accountEnabled() || isLegacyPerChatActive())) ||
              (statusUnknown() && statusRefreshError())
            }
          >
            <button
              type="button"
              class="ditto-discord-mini-btn"
              disabled={busy()}
              onClick={() => kick?.()}
            >
              Retry
            </button>
          </Show>
          <Show when={isLegacyPerChatActive()}>
            <button
              type="button"
              class="ditto-discord-mini-btn"
              disabled={busy() || !user()}
              onClick={() => void setAccountSyncEnabled(false)}
            >
              Stop syncing
            </button>
          </Show>
          <button
            type="button"
            class={
              !statusUnknown() && accountEnabled()
                ? "ditto-local-sync-toggle is-on"
                : "ditto-local-sync-toggle"
            }
            disabled={busy() || !user() || statusUnknown()}
            aria-busy={statusUnknown() ? "true" : undefined}
            aria-pressed={
              statusUnknown() ? undefined : accountEnabled() ? "true" : "false"
            }
            aria-label={`Cloud sync for ${props.accountLabel || props.accountId}`}
            onClick={() => void toggleAccount()}
          >
            {statusUnknown()
              ? "Cloud sync…"
              : accountEnabled()
                ? "Cloud sync: On"
                : isLegacyPerChatActive()
                  ? "Enable account sync"
                  : hasPriorRegistration()
                    ? "Cloud sync: Paused"
                    : "Enable cloud sync"}
          </button>
        </div>
      </div>
      <Show when={showExcluded() && excludedIds().length > 0}>
        <ul class="ditto-local-excluded-list">
          <For each={excludedIds()}>
            {(chatId) => (
              <li>
                <span>{props.excludedTitles?.[chatId] || chatId}</span>
                <button
                  type="button"
                  class="ditto-discord-mini-btn"
                  disabled={busy()}
                  onClick={() => void reincludeChat(chatId)}
                >
                  Re-enable
                </button>
              </li>
            )}
          </For>
        </ul>
      </Show>
      <LocalChannelDataFlowContract mode={activePrivacyMode()} compact />
      <Show when={error()}>
        <span class="ditto-local-account-sync-error" role="alert">
          {error()}
        </span>
      </Show>
    </div>
  )
}

export function DiscordAccountCloudSyncControl(props: {
  accountId: string
  accountLabel?: string
  excludedTitles?: Record<string, string>
}) {
  return <AccountCloudSyncControl provider="discord" {...props} />
}

/**
 * Global cloud sync toggle for the hosted Ditto Discord Bot account card.
 */
export function DiscordBotCloudSyncControl(props: {
  connectionId?: string
  syncPaused: boolean
}) {
  const { user } = useAuth()
  let queryClient: ReturnType<typeof useQueryClient> | null = null
  try {
    queryClient = useQueryClient()
  } catch {
    // Allow rendering outside QueryClientProvider in isolated tests.
  }
  const [busy, setBusy] = createSignal(false)

  const toggle = async () => {
    if (!props.connectionId || busy()) return
    const nextEnabled = props.syncPaused
    setBusy(true)
    try {
      const result = await setConnectionSyncEnabled(
        props.connectionId,
        nextEnabled
      )
      if (result.err) {
        toast.error(localError(result.err))
        return
      }
      const uid = user()?.uid
      await queryClient?.invalidateQueries({
        queryKey: uid
          ? ["connector-connections", uid]
          : ["connector-connections"],
      })
    } catch (failure) {
      toast.error(localError(failure))
    } finally {
      setBusy(false)
    }
  }

  return (
    <Show when={props.connectionId}>
      <button
        type="button"
        class={
          !props.syncPaused
            ? "ditto-local-sync-toggle is-on"
            : "ditto-local-sync-toggle"
        }
        disabled={busy()}
        aria-pressed={!props.syncPaused ? "true" : "false"}
        aria-label="Cloud sync for Ditto Bot"
        onClick={() => void toggle()}
      >
        {props.syncPaused ? "Cloud sync: Paused" : "Cloud sync: On"}
      </button>
    </Show>
  )
}

/**
 * Subtle per-chat include/exclude button placed in the Discord or Google Messages
 * channel header. Once account-level cloud sync is enabled, clicking lets the user
 * exclude or re-include an individual chat without leaving the conversation.
 */
export function ChatSyncHeaderButton(props: {
  provider: AccountSyncProvider
  conversationId: string
  accountId?: string
  onOpenAccounts?: () => void
}) {
  const { user } = useAuth()
  const [busy, setBusy] = createSignal(false)

  const providerLabel = () =>
    props.provider === "googlemessages" ? "Google Messages" : "Discord"
  const providerSources = () =>
    statuses().filter((s) => s.provider === props.provider)
  const unresolvedMultiAccount = () =>
    !props.accountId && providerSources().length > 1
  const source = () =>
    unresolvedMultiAccount()
      ? undefined
      : findAccountSource(props.provider, props.accountId)
  const accountEnabled = () => {
    if (unresolvedMultiAccount()) return false
    const s = source()
    if (!s) return false
    return s.syncMode === "account" && s.accountEnabled === true
  }
  const isLegacyChatMode = () => source()?.syncMode === "chat"
  const legacyChatEnabled = () =>
    Boolean(
      isLegacyChatMode() &&
      source()?.chats?.some((c) => c.id === props.conversationId && c.enabled)
    )
  const hasPriorAccountConsent = () =>
    Boolean(
      source()?.hasConsented ||
      (source()?.syncMode === "account" &&
        (source()?.lastSynced || (source()?.catalogCount ?? 0) > 0))
    )
  const excluded = () =>
    Boolean(source()?.excludedChatIds?.includes(props.conversationId))
  const isSynced = () => (accountEnabled() ? !excluded() : legacyChatEnabled())

  const toggleChat = async () => {
    const principal = user()
    if (!principal || !props.conversationId || unresolvedMultiAccount()) return
    if (!accountEnabled() && !legacyChatEnabled()) {
      props.onOpenAccounts?.()
      return
    }
    const api = bridge()
    if (!hasChatSyncBridge(api)) {
      toast.error("Update Ditto Desktop to manage cloud sync.")
      return
    }
    const nextInclude = accountEnabled() ? excluded() : false
    setBusy(true)
    cancelCurrent?.()
    try {
      const next = await api.chatSyncSelect(
        principal.uid,
        props.provider,
        props.conversationId,
        nextInclude,
        props.accountId || undefined
      )
      if (user()?.uid === principal.uid) {
        setStatuses(next)
        kick?.()
      }
    } catch (failure) {
      toast.error(localError(failure))
    } finally {
      setBusy(false)
    }
  }

  return (
    <Show when={user() && !unresolvedMultiAccount()}>
      <button
        type="button"
        class={isSynced() ? "is-active" : "is-excluded"}
        disabled={busy()}
        aria-pressed={isSynced() ? "true" : "false"}
        title={
          isLegacyChatMode()
            ? legacyChatEnabled()
              ? "Synced to Ditto Cloud (per-chat) — click to stop syncing this chat"
              : "Not synced to Ditto Cloud — open Account to manage cloud sync"
            : !accountEnabled()
              ? hasPriorAccountConsent()
                ? `On-demand only — cloud sync is paused for this ${providerLabel()} account. Open Account to resume Vault-encrypted cloud memory.`
                : `On-demand only (stays on this device) — zero cloud storage for this ${providerLabel()} account. Open Account to opt in to Vault-encrypted cloud memory.`
              : excluded()
                ? "Excluded from Vault-encrypted cloud memory (on-demand only) — click to include this chat"
                : "Sealed in Vault-encrypted cloud memory — click to exclude this chat"
        }
        onClick={() => void toggleChat()}
      >
        {isSynced()
          ? "Cloud sync"
          : accountEnabled()
            ? "Sync off"
            : hasPriorAccountConsent()
              ? "Sync paused"
              : "Cloud sync off"}
      </button>
    </Show>
  )
}

export function DiscordChatSyncHeaderButton(props: {
  conversationId: string
  accountId?: string
  onOpenAccounts?: () => void
}) {
  return <ChatSyncHeaderButton provider="discord" {...props} />
}

export function LocalChatCloudSync(props: {
  selection: LocalSelection
  accountId?: string
}) {
  const effectiveAccountId = () =>
    props.accountId || props.selection?.conversation?.accountId || ""
  const source = () => {
    const provider = props.selection?.service
    if (!provider) return undefined
    const accountId = effectiveAccountId()
    if (accountId) {
      return statuses().find(
        (s) => s.provider === provider && s.accountId === accountId
      )
    }
    if (props.selection?.conversation?.accountId) return undefined
    const matching = statuses().filter((s) => s.provider === provider)
    return matching.length === 1 ? matching[0] : undefined
  }

  // Discord and Google Messages both use account-level cloud sync with a compact
  // header toggle for per-chat exclusion. Never clutter the top of chats with a
  // per-chat banner; surface only a genuine actionable error.
  const accountSyncFailure = () => {
    const svc = props.selection?.service
    if (svc !== "discord" && svc !== "googlemessages") return ""
    const s = source()
    if (s && s.accountEnabled === false && s.syncMode === "account") return ""
    return s?.error || loopError() || ""
  }

  return (
    <Show when={accountSyncFailure()}>
      {(message) => (
        <div class="ditto-chat-sync ditto-chat-sync--alert" role="status">
          <span>{message()}</span>
          <button type="button" onClick={() => kick?.()}>
            Retry
          </button>
        </div>
      )}
    </Show>
  )
}
