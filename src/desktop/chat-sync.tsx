import { createEffect, createSignal, Show } from "solid-js"
import { z } from "zod"
import type { User } from "firebase/auth"
import { useAuth } from "@/hooks/useAuth"
import { fetchDittoAPIOrThrow } from "@/lib/fetchDittoAPI"
import {
  AuthRequiredError,
  DittoBackendError,
  DittoHTTPError,
  ProblemDetailError,
  ResponseValidationError,
} from "@/types/errors"
import type { DesktopSyncBridge } from "@/types/desktopChannels"
import { localError, type LocalSelection } from "./local-chat-model"

interface SyncStatus {
  key: string
  provider: string
  accountId: string
  chats: { id: string; enabled: boolean; complete: boolean }[]
  error: string
  lastSynced: string
  queued: boolean
}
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
interface Work {
  kind: "register" | "ingest" | "pause"
  key: string
  provider: string
  sourceId?: string
  registration?: {
    accountId: string
    deviceId: string
    displayName: string
    consentVersion: string
  }
  batch?: { previousCursor: string; cursor: string; messages: unknown[] }
}

const DEFAULT_SYNC_WAIT_MESSAGE =
  "Cloud sync is waiting. Your local chats and queued page are safe. Retry when the service is available."

const bridge = () =>
  window.dittoDesktop?.channels as Partial<DesktopSyncBridge> | undefined

function hasChatSyncBridge(
  candidate = bridge()
): candidate is DesktopSyncBridge {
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
const [loopError, setLoopError] = createSignal("")
let kick: (() => void) | undefined
let cancelCurrent: (() => void) | undefined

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
    setLoopError("")
    if (!principal) return
    const uid = principal.uid
    let stopped = false
    let running = false
    let pendingKick = false
    let consentGeneration = 0
    let timer: ReturnType<typeof setTimeout> | undefined
    let request: AbortController | undefined
    const current = () => !stopped && user()?.uid === uid
    const refresh = async () => {
      const api = bridge()
      if (!hasChatSyncBridge(api)) return
      try {
        const next = await api.chatSyncStatus(uid)
        if (current()) setStatuses(next)
      } catch (failure) {
        console.warn("[desktop-chat-sync] status refresh failed", {
          error: localError(failure),
        })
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
          const delay =
            pendingKick || cancelled ? 0 : failed ? 60000 : work ? 2000 : 15000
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
    kick = trigger
    cancelCurrent = () => {
      ++consentGeneration
      request?.abort()
    }
    void refresh()
    trigger()
    return () => {
      stopped = true
      clearTimeout(timer)
      request?.abort()
      if (kick === trigger) {
        kick = undefined
        cancelCurrent = undefined
      }
    }
  })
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
  return (
    <Show
      when={
        (props.selection?.service === "discord" ||
          props.selection?.service === "googlemessages") &&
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
              to your signed-in Ditto account. Ditto Cloud stores the transcript
              and searchable memories. Your chat sign-in stays on this Mac.
              Pausing stops future uploads; it does not delete uploaded history.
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
  )
}
