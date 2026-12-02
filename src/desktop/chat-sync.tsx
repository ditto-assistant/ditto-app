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
  DesktopSyncBridge,
  SyncStatus,
} from "@/types/desktopChannels"
import { localError, type LocalSelection } from "./local-chat-model"

interface SyncFailureDetail {
  reason?: string
  code?: string
  status?: number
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

interface Work {
  kind: "register" | "catalog" | "ingest" | "pause"
  key: string
  provider: string
  sourceId?: string
  catalogDigest?: string
  registration?: {
    accountId: string
    deviceId: string
    displayName: string
    consentVersion: string
  }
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
const openedDiscordChats = new Set<string>()
let kick: (() => void) | undefined
let cancelCurrent: (() => void) | undefined
let activeSyncUid = ""

export const useDesktopSyncStatuses = statuses

/**
 * Prioritizes a Discord conversation for immediate on-demand cloud sync
 * (for example when the user clicks an older chat on Desktop).
 */
export function touchDiscordChatForSync(
  conversationId: string,
  accountId?: string,
  options?: { refreshCatalog?: boolean; force?: boolean }
): void {
  if (conversationId) {
    openedDiscordChats.add(`${accountId ?? ""}:${conversationId}`)
    openedDiscordChats.add(`:${conversationId}`)
  }
  const uid = activeSyncUid
  const api = bridge()
  if (!uid || !conversationId || typeof api?.chatSyncTouch !== "function") {
    return
  }
  void api
    .chatSyncTouch(uid, "discord", conversationId, accountId, {
      ...options,
      force: options?.force ?? true,
    })
    .then(() => {
      kick?.()
    })
    .catch(() => {})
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
    openedDiscordChats.clear()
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
      { channelId: string; accountId?: string }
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
        work = await api.chatSyncPrepare(uid)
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
            if (current()) await api.chatSyncPaused(uid, work.key)
          } else if (work.kind === "register") {
            const receipt = await fetchDittoAPIOrThrow(path, Receipt, {
              ...options,
              method: "POST",
              body: work.registration,
            })
            if (current()) await api.chatSyncRegistered(uid, work.key, receipt)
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
          console.warn("[desktop-chat-sync] sync step failed", {
            kind: work?.kind ?? "prepare",
            provider: work?.provider ?? "unknown",
            status: detail.status,
            code: detail.code,
          })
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
                  "discord",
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
            if (!current() || event.service !== "discord") return
            const acctId = event.accountId || event.data?.accountId || undefined
            if (
              (event.event === "message.created" ||
                event.event === "message.updated") &&
              event.data?.channelId
            ) {
              const channelId = event.data.channelId
              const isOpenedLocally =
                openedDiscordChats.has(`${acctId ?? ""}:${channelId}`) ||
                openedDiscordChats.has(`:${channelId}`)
              const isDirectMessage = !event.data?.guildId
              if (isOpenedLocally || isDirectMessage) {
                pendingTouches.set(`${acctId ?? ""}:${channelId}`, {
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
    const onOnline = () => {
      if (current()) trigger()
    }
    window.addEventListener("online", onOnline)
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
      pendingTouches.clear()
      unsubscribeEvents?.()
      request?.abort()
      if (kick === trigger) {
        kick = undefined
        cancelCurrent = undefined
      }
    }
  })
}

function findDiscordSource(accountId?: string): SyncStatus | undefined {
  const discordSources = statuses().filter((s) => s.provider === "discord")
  if (accountId) {
    return discordSources.find((s) => s.accountId === accountId)
  }
  return discordSources.length === 1 ? discordSources[0] : undefined
}

/**
 * Per-Discord-account global cloud sync control rendered inside each connected
 * local Discord account card. Whole-account sync is enabled by default; users
 * can pause/resume the entire account or manage excluded chats here.
 */
export function DiscordAccountCloudSyncControl(props: {
  accountId: string
  accountLabel?: string
  excludedTitles?: Record<string, string>
}) {
  const { user } = useAuth()
  const [busy, setBusy] = createSignal(false)
  const [error, setError] = createSignal("")
  const [showExcluded, setShowExcluded] = createSignal(false)

  const source = () => findDiscordSource(props.accountId)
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
        "discord",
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
        "discord",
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
      return "Syncs this account's conversation list, active chats, and messages you open (including other people's messages) to Ditto Cloud. Exclude chats anytime; pausing stops future uploads without deleting history."
    }
    const s = source()
    if (s?.error) return s.error
    const count = s?.catalogCount ?? 0
    const excluded = excludedIds().length
    const parts: string[] = []
    if (s?.queued) parts.push("Syncing recent messages…")
    else if (s?.lastSynced) parts.push("Cloud sync active")
    else parts.push("Syncing contacts & active chats…")
    if (count > 0)
      parts.push(`${count} ${count === 1 ? "chat" : "chats"} indexed`)
    if (excluded > 0) parts.push(`${excluded} excluded`)
    return parts.join(" · ")
  }

  return (
    <div
      class="ditto-local-account-sync"
      data-testid={`discord-account-sync-${props.accountId}`}
    >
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
      <Show when={error()}>
        <span class="ditto-local-account-sync-error" role="alert">
          {error()}
        </span>
      </Show>
    </div>
  )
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
 * Subtle per-chat include/exclude button placed in the Discord channel header.
 * Once account-level cloud sync is enabled, clicking lets the user exclude or
 * re-include an individual chat without leaving the conversation. Legacy
 * per-chat Discord sources show synced chats accurately and let users stop
 * syncing a chat without widening consent scope.
 */
export function DiscordChatSyncHeaderButton(props: {
  conversationId: string
  accountId?: string
  onOpenAccounts?: () => void
}) {
  const { user } = useAuth()
  const [busy, setBusy] = createSignal(false)

  const discordSources = () =>
    statuses().filter((s) => s.provider === "discord")
  const unresolvedMultiAccount = () =>
    !props.accountId && discordSources().length > 1
  const source = () =>
    unresolvedMultiAccount() ? undefined : findDiscordSource(props.accountId)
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
        "discord",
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
              : "Not synced to Ditto Cloud — open Accounts to manage cloud sync"
            : !accountEnabled()
              ? hasPriorAccountConsent()
                ? "Cloud sync is paused for this Discord account — open Accounts to resume"
                : "Cloud sync is off for this Discord account — open Accounts to enable"
              : excluded()
                ? "Excluded from cloud sync — click to include this chat"
                : "Synced to Ditto Cloud — click to exclude this chat"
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

export function LocalChatCloudSync(props: {
  selection: LocalSelection
  accountId?: string
}) {
  const { user } = useAuth()
  const [confirm, setConfirm] = createSignal(false)
  const [busy, setBusy] = createSignal(false)
  const [error, setError] = createSignal("")
  const effectiveAccountId = () =>
    props.accountId || props.selection?.conversation?.accountId || ""
  createEffect(
    () => [
      props.selection?.service,
      props.selection?.conversation?.id,
      effectiveAccountId(),
      user()?.uid,
    ],
    () => {
      setConfirm(false)
      setError("")
    }
  )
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
  const enabled = () =>
    source()?.chats.some(
      (c) => c.id === props.selection?.conversation?.id && c.enabled
    ) || false
  const select = async (value: boolean) => {
    const principal = user()
    const service = props.selection?.service
    const conversation = props.selection?.conversation
    if (!principal || !service || !conversation) return
    const api = bridge()
    if (!hasChatSyncBridge(api)) {
      setError("Update Ditto Desktop to enable cloud sync for local chats.")
      return
    }
    setBusy(true)
    setError("")
    cancelCurrent?.()
    try {
      const next = await api.chatSyncSelect(
        principal.uid,
        service,
        conversation.id,
        value,
        effectiveAccountId() || undefined
      )
      if (user()?.uid === principal.uid) {
        setStatuses(next)
        setConfirm(false)
        kick?.()
      }
    } catch (failure) {
      setError(localError(failure))
    } finally {
      setBusy(false)
    }
  }

  // Discord uses account-level cloud sync (on by default) with a compact
  // header toggle for per-chat exclusion. Never clutter the top of every
  // Discord chat with a banner; surface only a genuine actionable error.
  const discordFailure = () => {
    if (props.selection?.service !== "discord") return ""
    const s = source()
    if (s && s.accountEnabled === false) return ""
    return s?.error || loopError() || ""
  }

  return (
    <>
      <Show when={discordFailure()}>
        {(message) => (
          <div class="ditto-chat-sync ditto-chat-sync--alert" role="status">
            <span>{message()}</span>
            <button type="button" onClick={() => kick?.()}>
              Retry
            </button>
          </div>
        )}
      </Show>
      <Show
        when={
          props.selection?.service === "googlemessages" &&
          props.selection?.conversation
        }
      >
        <div class="ditto-chat-sync">
          <button
            type="button"
            disabled={busy() || !user()}
            onClick={() =>
              enabled() ? void select(false) : setConfirm(!confirm())
            }
          >
            {enabled() ? "Pause cloud sync" : "Sync this chat to Ditto Cloud"}
          </button>
          <Show when={enabled()}>
            <span role="status">
              {source()?.error ||
                loopError() ||
                (source()?.queued
                  ? "Queued for cloud sync"
                  : source()?.lastSynced
                    ? "Synced to Ditto Cloud"
                    : "Waiting for cloud sync")}
            </span>
            <Show when={source()?.error || loopError()}>
              <button type="button" onClick={() => kick?.()}>
                Retry
              </button>
            </Show>
          </Show>
          <Show when={!user()}>
            <span>Sign in with Ditto to sync.</span>
          </Show>
          <Show when={confirm()}>
            <div
              class="ditto-chat-sync-consent"
              role="group"
              aria-label="Confirm chat cloud sync"
            >
              <p>
                Upload this conversation’s available history and future messages
                to your signed-in Ditto account. Ditto Cloud stores the
                transcript and searchable memories. Your chat sign-in stays on
                this Mac. Pausing stops future uploads; it does not delete
                uploaded history.
              </p>
              <button
                type="button"
                disabled={busy()}
                onClick={() => void select(true)}
              >
                Enable cloud sync for this chat
              </button>
              <button type="button" onClick={() => setConfirm(false)}>
                Cancel
              </button>
            </div>
          </Show>
          <Show when={error()}>
            <span role="alert">{error()}</span>
          </Show>
        </div>
      </Show>
    </>
  )
}
