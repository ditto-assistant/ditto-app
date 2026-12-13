import { type QueryClient, useQueryClient } from "@tanstack/solid-query"
import { type Accessor, createEffect, createSignal } from "solid-js"
import { toast } from "@/lib/toast"
import {
  cancelPendingComposioConnection,
  checkComposioConnection,
  completeComposioConnection,
  type ComposioReplyTarget,
} from "@/api/composio"
import { msg, useT } from "@/i18n"
import { useAuth } from "@/hooks/useAuth"

import { COMPOSIO_CONNECTION_COMPLETE_KEY } from "@/lib/composioConnectFlow"
import { notifyDesktopComposioConnectionSettled } from "@/lib/desktopComposioConnect"
import { hasErrorStatus, isTerminalPollError } from "@/types/errors"

type Pending = {
  replyTarget?: ComposioReplyTarget
  reconnect?: boolean
  returned?: boolean
  slug: string
  id: string
  started: number
  authorizing?: boolean
  name?: string
  /** `startedAt` of the Google Workspace bundle run that minted this attempt. */
  bundleRun?: number
}
const prefix = "apps:pending-composio:"
const lifetime = 15 * 60_000
const AUTH_RETRY_BACKOFF_MS = 30_000
/**
 * How long an unreturned hosted window keeps blocking another attempt at the
 * same app. Nothing reliably reports an abandoned consent screen: once the
 * popup reaches Google, COOP hides whether it is still open, and the Google
 * Workspace bundle never sees its window close at all. Without a bound, one
 * consent screen someone walked away from refused every retry for the full
 * verification lifetime (backend#4606). Verification itself keeps polling for
 * `lifetime`; only the overlap guard lapses.
 */
export const COMPOSIO_AUTHORIZATION_HOLD_MS = 3 * 60_000
const holdsAuthorization = (row: Pending) =>
  row.authorizing !== false &&
  Date.now() - row.started < COMPOSIO_AUTHORIZATION_HOLD_MS
const [revision, setRevision] = createSignal(0)
const memory = new Map<string, Pending[]>()
const inFlight = new Set<string>()
const verifying = new Set<string>()
const storageObservers = new Map<QueryClient, Map<string, number>>()

let completionChannel: BroadcastChannel | undefined

function reconnectReturned(value: unknown) {
  if (
    !value ||
    typeof value !== "object" ||
    !("connectionId" in value) ||
    !("completedAt" in value)
  )
    return
  const { connectionId, completedAt } = value
  if (
    typeof connectionId !== "string" ||
    typeof completedAt !== "number" ||
    !Number.isFinite(completedAt)
  )
    return
  const users = new Set(
    [...storageObservers.values()].flatMap((rows) => [...rows.keys()])
  )
  for (const uid of users) {
    const rows = read(uid)
    const matches = (row: Pending) =>
      row.reconnect &&
      !row.returned &&
      row.id === connectionId &&
      completedAt >= row.started
    if (rows.some(matches))
      write(
        uid,
        rows.map((row) => (matches(row) ? { ...row, returned: true } : row))
      )
  }
}

// One listener per tab, including while its explicit-attempt queue is empty.
// BroadcastChannel also reaches the opener when localStorage is blocked.
function pendingStorageChanged(event: StorageEvent) {
  if (event.key === COMPOSIO_CONNECTION_COMPLETE_KEY) {
    try {
      reconnectReturned(JSON.parse(event.newValue ?? "null"))
    } catch {
      /* Ignore malformed callbacks. */
    }
    return
  }
  let matched = false
  for (const [client, users] of storageObservers) {
    for (const uid of users.keys()) {
      if (event.key !== null && event.key !== prefix + uid) continue
      matched = true
      void client.invalidateQueries({ queryKey: ["composio-apps", uid] })
    }
  }
  if (matched) setRevision((n) => n + 1)
}

function read(uid: string): Pending[] {
  try {
    const rows: unknown = JSON.parse(localStorage.getItem(prefix + uid) ?? "[]")
    if (Array.isArray(rows))
      return rows
        .filter(
          (r): r is Pending =>
            r &&
            typeof r.slug === "string" &&
            typeof r.id === "string" &&
            typeof r.started === "number" &&
            (r.replyTarget === undefined ||
              (r.replyTarget !== null &&
                typeof r.replyTarget === "object" &&
                typeof r.replyTarget.threadId === "string" &&
                r.replyTarget.threadId.trim().length > 0 &&
                typeof r.replyTarget.kgID === "string")) &&
            Date.now() - r.started < lifetime
        )
        .map((row) => ({
          ...row,
          name:
            typeof row.name === "string" ? row.name.slice(0, 200) : undefined,
        }))
  } catch {
    /* Fall back to this tab when storage is unavailable. */
  }
  return (memory.get(uid) ?? []).filter(
    (row) => Date.now() - row.started < lifetime
  )
}
function write(uid: string, rows: Pending[]) {
  memory.set(uid, rows)
  try {
    localStorage.setItem(prefix + uid, JSON.stringify(rows))
  } catch {
    /* Best effort. */
  }
  // Observers must see the newly persisted queue when this revision fires.
  setRevision((n) => n + 1)
}

export function isComposioConnectionPending(uid: string, id: string) {
  revision()
  return read(uid).some((row) => row.id === id)
}

export function isComposioAppConnectionPending(uid: string, slug: string) {
  revision()
  return read(uid).some((row) => row.slug === slug)
}

export function pendingComposioAppReconnect(uid: string, slug: string) {
  revision()
  const rows = read(uid)
    .filter((row) => row.slug === slug && row.reconnect)
    .sort((left, right) => right.started - left.started)
  const row =
    rows.find((row) => row.authorizing !== false || row.returned === true) ??
    rows[0]
  return row
    ? {
        id: row.id,
        verifying: row.authorizing !== false || row.returned === true,
      }
    : undefined
}

export function pendingComposioAppConnect(uid: string, slug: string) {
  revision()
  const rows = read(uid)
    .filter((row) => row.slug === slug && !row.reconnect)
    .sort((left, right) => right.started - left.started)
  const row = rows[0]
  return row
    ? {
        id: row.id,
        authorizing: holdsAuthorization(row),
        notFinished: row.authorizing === false,
      }
    : undefined
}

export function removePendingComposioConnection(uid: string, id: string) {
  if (!uid || !id) return
  const rows = read(uid)
  const next = rows.filter((row) => row.id !== id)
  if (next.length !== rows.length) {
    write(uid, next)
  }
  notifyDesktopComposioConnectionSettled(id)
}

/**
 * Cancels an unfinished initial connect attempt on the backend (dismissing only
 * INITIATED/INITIALIZING rows, never ACTIVE grants), removes the local pending
 * entry when settled, and invalidates catalog/tool queries so UI and agent
 * status return to "available" (or "connected" if the grant already finished).
 */
export async function cancelPendingComposioAppConnection(
  uid: string,
  slug: string,
  connectionId?: string,
  client?: QueryClient
): Promise<"cancelled" | "active" | "finished" | "failed"> {
  if (!uid || !slug) return "cancelled"
  const targetId =
    connectionId ??
    read(uid)
      .filter((row) => row.slug === slug && !row.reconnect)
      .sort((left, right) => right.started - left.started)[0]?.id
  if (!targetId) return "cancelled"
  releaseComposioAuthorization(uid, targetId)
  const result = await cancelPendingComposioConnection(uid, slug, targetId)
  if (result.err) {
    return "failed"
  }
  const clients = new Set<QueryClient>(storageObservers.keys())
  if (client) clients.add(client)
  await Promise.all(
    [...clients].map((queryClient) =>
      queryClient.cancelQueries({ queryKey: ["composio-apps", uid] })
    )
  )
  removePendingComposioConnection(uid, targetId)
  for (const queryClient of clients) {
    for (const queryKey of [
      ["composio-apps"],
      ["onboarding-journey"],
      ["automation-tools"],
      ["agent-tools"],
    ]) {
      void queryClient.invalidateQueries({ queryKey })
    }
  }
  return result.ok?.status ?? "cancelled"
}

export function assertNoPendingComposioConnection(uid: string, slug: string) {
  if (
    inFlight.has(JSON.stringify([uid, slug])) ||
    read(uid).some((row) => row.slug === slug && holdsAuthorization(row))
  ) {
    throw new Error(
      "Finish the current account connection before adding another."
    )
  }
}

// Mutation instances share a synchronous reservation until a response has
// entered the durable pending queue, closing the pre-response double-click gap.
export function reserveComposioConnectionRequest(uid: string, slug: string) {
  assertNoPendingComposioConnection(uid, slug)
  const key = JSON.stringify([uid, slug])
  inFlight.add(key)
  return () => inFlight.delete(key)
}

// Web Locks serialize the pre-response gap across same-origin tabs. Hold the
// lock until the response has entered the shared pending queue; never queue a
// second OAuth attempt behind an authorization the user is already reviewing.
export async function withComposioConnectionRequest<T>(
  uid: string,
  slug: string,
  request: () => Promise<T>
): Promise<T> {
  const release = reserveComposioConnectionRequest(uid, slug)
  try {
    if (!navigator.locks?.request) return await request()
    return await navigator.locks.request(
      `apps:connect-composio:${JSON.stringify([uid, slug])}`,
      { ifAvailable: true },
      async (lock) => {
        if (
          !lock ||
          read(uid).some((row) => row.slug === slug && holdsAuthorization(row))
        )
          throw new Error(
            "Finish the current account connection before adding another."
          )
        return request()
      }
    )
  } finally {
    release()
  }
}

// Closing a popup releases the overlap guard, but keeps verification queued:
// popup closure alone is not proof of either success or cancellation.
export function releaseComposioAuthorization(uid: string, id: string) {
  write(
    uid,
    read(uid).map((row) =>
      row.id === id ? { ...row, authorizing: false } : row
    )
  )
}

/**
 * Releases the authorizations one Google Workspace bundle run started, for a
 * surface that cannot watch its window close (COOP severs the bundle's popup).
 * Only attempts tagged with that run are released: another surface's attempt
 * at the same app keeps its own guard. Verification stays queued, exactly as
 * for a closed popup.
 */
export function releaseComposioAppAuthorizations(
  uid: string,
  bundleRun: number
) {
  if (!uid) return
  const owned = (row: Pending) => row.bundleRun === bundleRun
  const rows = read(uid)
  if (!rows.some((row) => owned(row) && row.authorizing !== false)) return
  write(
    uid,
    rows.map((row) => (owned(row) ? { ...row, authorizing: false } : row))
  )
}

// Shared by Settings and template setup, including a remounted OAuth callback.
// Only IDs returned by an explicit connect action enter the completion queue.
export function useComposioConnectionCompletion(
  enabled: Accessor<boolean> = () => true
) {
  const { user } = useAuth()
  const client = useQueryClient()
  const t = useT()
  createEffect(
    () => user()?.uid,
    (uid) => {
      if (!uid) return
      // Watch before applying the enabled predicate: a chat tile becomes enabled
      // precisely when a matching persisted attempt appears in another window.
      if (storageObservers.size === 0) {
        window.addEventListener("storage", pendingStorageChanged)
        try {
          completionChannel = new BroadcastChannel(
            COMPOSIO_CONNECTION_COMPLETE_KEY
          )
          completionChannel.onmessage = (event) => reconnectReturned(event.data)
        } catch {
          /* The durable storage signal remains available. */
        }
      }
      const users = storageObservers.get(client) ?? new Map<string, number>()
      users.set(uid, (users.get(uid) ?? 0) + 1)
      storageObservers.set(client, users)
      return () => {
        const count = (users.get(uid) ?? 1) - 1
        if (count) users.set(uid, count)
        else users.delete(uid)
        if (users.size === 0) storageObservers.delete(client)
        if (storageObservers.size === 0) {
          window.removeEventListener("storage", pendingStorageChanged)
          completionChannel?.close()
          completionChannel = undefined
        }
      }
    }
  )
  let running = false
  let authRetryAfter = 0
  let authBackoffUid: string | undefined
  const warned = new Set<string>()
  const refresh = async () => {
    const uid = user()?.uid
    if (!uid || running) return
    const entries = read(uid)
    if (entries.length === 0) {
      // Bump revision so any active polling interval tears down once the
      // 15-minute lifetime elapses, without writing [] and risking clobbering
      // an attempt registered concurrently by another tab.
      setRevision((n) => n + 1)
      return
    }
    running = true
    try {
      for (const pending of entries) {
        if (user()?.uid !== uid) break
        const claim = JSON.stringify([uid, pending.id])
        if (verifying.has(claim)) continue
        verifying.add(claim)
        try {
          if (pending.reconnect) {
            // Existing ACTIVE ledger state and popup closure are not OAuth success.
            // Require this exact attempt's hosted callback before provider checks.
            let callback: {
              connectionId?: string
              completedAt?: number
            } | null = null
            try {
              callback = JSON.parse(
                localStorage.getItem(COMPOSIO_CONNECTION_COMPLETE_KEY) ?? "null"
              )
            } catch {
              /* Wait for a valid callback. */
            }
            if (
              !pending.returned &&
              (callback?.connectionId !== pending.id ||
                typeof callback.completedAt !== "number" ||
                callback.completedAt < pending.started)
            )
              continue
          }
          if (pending.reconnect && !pending.returned) {
            try {
              reconnectReturned(
                JSON.parse(
                  localStorage.getItem(COMPOSIO_CONNECTION_COMPLETE_KEY) ??
                    "null"
                )
              )
            } catch {
              /* BroadcastChannel already records its callback. */
            }
          }
          // Confluence credential checks do not enqueue app-connected turns.
          // Renewing an existing grant has no onboarding reply to route.
          const result =
            pending.reconnect && pending.slug === "confluence"
              ? await checkComposioConnection(
                  uid,
                  pending.slug,
                  pending.id
                ).then((checked) => ({
                  err: checked.err,
                  ok: checked.ok
                    ? {
                        status:
                          checked.ok.status === "valid" ? "active" : "finished",
                        reused: false,
                        connectedAccountId: pending.id,
                      }
                    : undefined,
                }))
              : pending.replyTarget
                ? await completeComposioConnection(
                    uid,
                    pending.slug,
                    pending.id,
                    pending.replyTarget
                  )
                : await completeComposioConnection(
                    uid,
                    pending.slug,
                    pending.id
                  )
          if (user()?.uid !== uid) break
          if (
            !read(uid).some(
              (row) => row.id === pending.id && row.started === pending.started
            )
          )
            continue
          if (result.err) {
            const warnKey = JSON.stringify([uid, pending.id, pending.started])
            if (hasErrorStatus(result.err, 401)) {
              authRetryAfter = Date.now() + AUTH_RETRY_BACKOFF_MS
              if (!warned.has(warnKey)) {
                warned.add(warnKey)
                toast.error(
                  t(
                    msg(
                      "Couldn't verify {{appName}} because your session expired. Sign in again to retry."
                    ),
                    { appName: pending.name ?? pending.slug }
                  )
                )
              }
              break
            }
            if (isTerminalPollError(result.err)) {
              write(
                uid,
                read(uid).filter((row) => row.id !== pending.id)
              )
              notifyDesktopComposioConnectionSettled(pending.id)
              if (!warned.has(warnKey)) {
                warned.add(warnKey)
                toast.error(
                  t(
                    msg(
                      "Couldn't verify {{appName}}. Connect it again to retry."
                    ),
                    { appName: pending.name ?? pending.slug }
                  )
                )
              }
              continue
            }
            if (!warned.has(warnKey)) {
              warned.add(warnKey)
              toast.error(
                "Couldn't verify the connected account yet. We'll retry.",
                { retention: "transient" }
              )
            }
            continue
          }
          authRetryAfter = 0
          if (!result.ok || result.ok.status === "pending") continue
          // A cold catalog request can predate this verification. Cancel that
          // read before invalidating so its stale response cannot win the race.
          await client.cancelQueries({ queryKey: ["composio-apps", uid] })
          if (user()?.uid !== uid) break
          if (
            !read(uid).some(
              (row) => row.id === pending.id && row.started === pending.started
            )
          )
            continue
          write(
            uid,
            read(uid).filter((row) => row.id !== pending.id)
          )
          notifyDesktopComposioConnectionSettled(pending.id)
          if (result.ok.reused)
            toast.info(
              "This account is already connected. Use the existing account."
            )
          else if (result.ok.status === "active")
            toast.success(
              t(msg("{{appName}} connected."), {
                appName: pending.name ?? pending.slug,
              }),
              { id: `composio-connected:${uid}:${pending.id}` }
            )
          else if (pending.reconnect)
            toast.error(
              t(msg("Couldn't reconnect {{appName}}. Try again."), {
                appName: pending.name ?? pending.slug,
              })
            )
          else
            // The provider ended this attempt without connecting it (the
            // sign-in expired, failed or was left unfinished). Say so; a
            // silent drop left the app looking stuck (backend#4606).
            toast.error(
              t(
                msg(
                  "{{appName}} didn't connect because the sign-in wasn't finished. Connect it again to retry."
                ),
                { appName: pending.name ?? pending.slug }
              ),
              { id: `composio-unfinished:${uid}:${pending.id}` }
            )
          for (const queryKey of [
            ["composio-apps"],
            ["onboarding-journey"],
            ["automation-tools"],
            ["agent-tools"],
          ]) {
            void client.invalidateQueries({ queryKey })
          }
        } finally {
          verifying.delete(claim)
        }
      }
    } finally {
      running = false
    }
  }
  createEffect(
    () => ({ revision: revision(), uid: user()?.uid, enabled: enabled() }),
    ({ uid, enabled }) => {
      if (!enabled || !uid || read(uid).length === 0) return
      if (authBackoffUid !== uid) {
        authBackoffUid = uid
        authRetryAfter = 0
      }
      if (
        Date.now() >= authRetryAfter &&
        (typeof document === "undefined" ||
          document.visibilityState !== "hidden")
      ) {
        void refresh()
      }
      const timer = window.setInterval(() => {
        if (Date.now() < authRetryAfter) return
        if (
          typeof document !== "undefined" &&
          document.visibilityState === "hidden"
        )
          return
        void refresh()
      }, 3000)
      const wake = () => {
        authRetryAfter = 0
        void refresh()
      }
      const onVisibilityChange = () => {
        if (document.visibilityState === "visible") wake()
      }
      window.addEventListener("focus", wake)
      if (typeof document !== "undefined") {
        document.addEventListener("visibilitychange", onVisibilityChange)
      }
      return () => {
        window.clearInterval(timer)
        window.removeEventListener("focus", wake)
        if (typeof document !== "undefined") {
          document.removeEventListener("visibilitychange", onVisibilityChange)
        }
      }
    }
  )
  return (
    slug: string,
    id: string,
    name?: string,
    reconnect = false,
    replyTarget?: ComposioReplyTarget,
    bundleRun?: number
  ) => {
    const uid = user()?.uid
    if (!uid) return
    write(uid, [
      ...read(uid).filter((row) => row.id !== id),
      {
        slug,
        id,
        started: Date.now(),
        authorizing: true,
        ...(reconnect ? { reconnect: true } : {}),
        ...(name ? { name: name.slice(0, 200) } : {}),
        ...(replyTarget ? { replyTarget: { ...replyTarget } } : {}),
        ...(bundleRun !== undefined ? { bundleRun } : {}),
      },
    ])
    void refresh()
  }
}
