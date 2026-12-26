import {
  type InfiniteData,
  type QueryClient,
  useQueryClient,
} from "@tanstack/solid-query"
import { type Accessor, createEffect, createSignal } from "solid-js"
import { offerScan } from "@/lib/connectorScan"
import { toast } from "@/lib/toast"
import {
  cancelPendingComposioConnection,
  checkComposioConnection,
  completeComposioConnection,
  type ComposioAppsResponse,
  type ComposioConnection,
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
  /** Highest untargeted callback timestamp already checked once for this row. */
  checkedCallbackAt?: number
  slug: string
  id: string
  started: number
  authorizing?: boolean
  /** When the sign-in window closed, while its outcome is still being checked. */
  closedAt?: number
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
/**
 * A window that closes says nothing about how the sign-in went: finishing it
 * closes the window too, and the provider can take a moment to report the new
 * account. Keep asking until a check made this long after the close still says
 * "pending", and only then call the sign-in unfinished (DITTO-4127).
 */
const CLOSED_CHECK_SETTLE_MS = 2_500
/** Give up on an answer (offline, hidden tab) after this long. */
export const COMPOSIO_CLOSED_CHECK_LIMIT_MS = 12_000
const isCheckingClosed = (row: Pending) =>
  !row.reconnect &&
  row.authorizing === false &&
  row.closedAt !== undefined &&
  Date.now() - row.closedAt < COMPOSIO_CLOSED_CHECK_LIMIT_MS

const holdsAuthorization = (row: Pending) =>
  row.authorizing !== false &&
  Date.now() - row.started < COMPOSIO_AUTHORIZATION_HOLD_MS

/**
 * Whether an attempt is still actively awaiting authorization (unreleased).
 * Explicit `authorizing: true` rows stay active for the full 15-minute
 * `lifetime` until the popup closes or is released; legacy persisted rows
 * without an `authorizing` flag retain the 3-minute hold bound.
 */
const isActivelyAuthorizing = (row: Pending) =>
  row.authorizing === true ||
  (row.authorizing === undefined &&
    Date.now() - row.started < COMPOSIO_AUTHORIZATION_HOLD_MS)

const isReconnectVerifying = (row: Pending) =>
  isActivelyAuthorizing(row) || row.returned === true

type CompletionCallback = {
  connectionId?: string
  completedAt?: number
}

function readCompletionCallback(): CompletionCallback | null {
  try {
    const parsed: unknown = JSON.parse(
      localStorage.getItem(COMPOSIO_CONNECTION_COMPLETE_KEY) ?? "null"
    )
    return parsed && typeof parsed === "object"
      ? (parsed as CompletionCallback)
      : null
  } catch {
    return null
  }
}

function matchesReconnectCallback(
  row: Pending,
  callback: CompletionCallback | null
): boolean {
  return (
    Boolean(row.reconnect) &&
    (row.returned === true ||
      (callback?.connectionId === row.id &&
        typeof callback.completedAt === "number" &&
        callback.completedAt >= row.started))
  )
}

function isPollablePending(
  row: Pending,
  callback: CompletionCallback | null
): boolean {
  if (row.reconnect) return matchesReconnectCallback(row, callback)
  // Explicitly released/abandoned attempts (`authorizing === false`) stop
  // polling POST .../complete, also across reloads (DITTO-3705), once the
  // short check that follows a closed window has its answer.
  // Unreleased attempts keep verifying for `lifetime`, and a verified callback
  // return (`returned`) also verifies.
  return (
    row.returned === true || isActivelyAuthorizing(row) || isCheckingClosed(row)
  )
}

function hasUncheckedStoredCallback(
  row: Pending,
  callback: CompletionCallback | null
): callback is { completedAt: number; connectionId?: undefined } {
  return (
    !row.reconnect &&
    !isPollablePending(row, callback) &&
    callback !== null &&
    !callback.connectionId &&
    typeof callback.completedAt === "number" &&
    Number.isFinite(callback.completedAt) &&
    callback.completedAt >= row.started &&
    (row.checkedCallbackAt ?? 0) < callback.completedAt
  )
}

const [revision, setRevision] = createSignal(0)
const memory = new Map<string, Pending[]>()
const inFlight = new Set<string>()
const verifying = new Set<string>()
const storageObservers = new Map<QueryClient, Map<string, number>>()
const callbackListeners = new Set<(completedAt: number) => void>()

let completionChannel: BroadcastChannel | undefined

function handleCompletionSignal(value: unknown) {
  if (!value || typeof value !== "object" || !("completedAt" in value)) return
  const { connectionId, completedAt } = value as CompletionCallback
  if (typeof completedAt !== "number" || !Number.isFinite(completedAt)) return
  if (typeof connectionId === "string" && connectionId) {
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
    return
  }
  for (const listener of [...callbackListeners]) {
    listener(completedAt)
  }
}

// One listener per tab, including while its explicit-attempt queue is empty.
// BroadcastChannel also reaches the opener when localStorage is blocked.
function pendingStorageChanged(event: StorageEvent) {
  if (event.key === COMPOSIO_CONNECTION_COMPLETE_KEY) {
    try {
      handleCompletionSignal(JSON.parse(event.newValue ?? "null"))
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
  const row = rows.find(isReconnectVerifying) ?? rows[0]
  return row
    ? {
        id: row.id,
        verifying: isReconnectVerifying(row),
      }
    : undefined
}

const savedPrefix = "apps:saved-composio:"
const maxSavedIds = 100
const savedMemory = new Map<string, string[]>()

function readSavedIds(uid: string): string[] {
  try {
    const ids: unknown = JSON.parse(
      localStorage.getItem(savedPrefix + uid) ?? "[]"
    )
    if (Array.isArray(ids))
      return ids.filter((id): id is string => typeof id === "string")
  } catch {
    /* Fall back to this tab when storage is unavailable. */
  }
  return savedMemory.get(uid) ?? []
}

function writeSavedIds(uid: string, ids: string[]) {
  savedMemory.set(uid, ids)
  try {
    localStorage.setItem(savedPrefix + uid, JSON.stringify(ids))
  } catch {
    /* Best effort. */
  }
  setRevision((n) => n + 1)
}

/**
 * Remembers that a connection existed before its current sign-in. Reconnecting
 * reuses the account's id and puts it back in INITIATED, the same status as a
 * brand new attempt, and the pending queue forgets the reconnect after 15
 * minutes (and never holds a Confluence one). This record outlives both.
 */
export function rememberSavedComposioConnection(uid: string, id: string) {
  if (!uid || !id) return
  writeSavedIds(
    uid,
    [...readSavedIds(uid).filter((saved) => saved !== id), id].slice(
      -maxSavedIds
    )
  )
}

export function forgetSavedComposioConnection(uid: string, id: string) {
  const ids = readSavedIds(uid)
  if (ids.includes(id))
    writeSavedIds(
      uid,
      ids.filter((saved) => saved !== id)
    )
}

/**
 * Whether a connection is an account the user already had, rather than an
 * unfinished first sign-in. Dismissing a first sign-in deletes its record, so
 * anything this returns true for must only be removed by a confirmed
 * Disconnect (DITTO-4062).
 */
export function isSavedComposioConnection(
  uid: string | undefined,
  connection: ComposioConnection
): boolean {
  if (connection.needsReconnect || connection.isDefault) return true
  if (uid) {
    revision()
    if (readSavedIds(uid).includes(connection.id)) return true
    const attempt = read(uid).find((row) => row.id === connection.id)
    // A first sign-in can already carry the label it was started with.
    if (attempt) return attempt.reconnect === true
  }
  return Boolean(
    connection.label?.trim() ||
    connection.identity?.email.trim() ||
    connection.identity?.name.trim()
  )
}

export function abandonedComposioReconnectSlugs(uid: string): string[] {
  if (!uid) return []
  revision()
  const bySlug = new Map<string, Pending[]>()
  for (const row of read(uid)) {
    if (!row.reconnect) continue
    const list = bySlug.get(row.slug) ?? []
    list.push(row)
    bySlug.set(row.slug, list)
  }
  const slugs: string[] = []
  for (const [slug, rows] of bySlug) {
    if (!rows.some(isReconnectVerifying)) slugs.push(slug)
  }
  return slugs.sort()
}

export function isComposioAppAbandoned(uid: string, slug: string): boolean {
  if (!uid || !slug) return false
  revision()
  const rows = read(uid).filter((row) => row.slug === slug)
  if (rows.length === 0) return false
  return !rows.some(
    (row) =>
      isActivelyAuthorizing(row) ||
      isCheckingClosed(row) ||
      row.returned === true
  )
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
        /** The window closed and the check for its outcome is still running. */
        checking: isCheckingClosed(row),
        notFinished: row.authorizing === false && !isCheckingClosed(row),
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

// Closing a popup releases the overlap guard. Background /complete polling stops
// after one short check of how the sign-in ended, until a hosted callback returns
// or the user explicitly resumes/retries.
export function releaseComposioAuthorization(uid: string, id: string) {
  if (!uid || !id) return
  const rows = read(uid)
  if (!rows.some((row) => row.id === id && row.authorizing !== false)) return
  write(
    uid,
    rows.map((row) =>
      row.id === id ? { ...row, authorizing: false, closedAt: Date.now() } : row
    )
  )
}

/**
 * Marks a tracked connection attempt as having returned from Ditto's hosted
 * OAuth callback (used by bundled Desktop / native WebView handles whose
 * callback does not share localStorage with the opener).
 */
export function markComposioAuthorizationReturned(uid: string, id: string) {
  if (!uid || !id) return
  const rows = read(uid)
  if (!rows.some((row) => row.id === id && !row.returned)) return
  write(
    uid,
    rows.map((row) => (row.id === id ? { ...row, returned: true } : row))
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

/**
 * Shows a verified connection in every cached catalog list at once. The refetch
 * that follows can take seconds, and until it lands the row would still offer
 * to cancel a sign-in that has just succeeded.
 */
function showVerifiedConnection(
  client: QueryClient,
  uid: string,
  pending: Pick<Pending, "slug" | "id">,
  reused: boolean
) {
  client.setQueriesData<InfiniteData<ComposioAppsResponse>>(
    { queryKey: ["composio-apps", uid] },
    (data) => {
      if (
        !data?.pages.some((page) =>
          page.apps.some(
            (app) =>
              app.slug === pending.slug &&
              app.connections.some(({ id }) => id === pending.id)
          )
        )
      )
        return data
      return {
        ...data,
        pages: data.pages.map((page) => ({
          ...page,
          apps: page.apps.map((app) => {
            if (app.slug !== pending.slug) return app
            const connections = app.connections.flatMap((connection) =>
              connection.id !== pending.id
                ? [connection]
                : // A reused grant duplicated a saved account and was removed.
                  reused
                  ? []
                  : [
                      {
                        ...connection,
                        status: "ACTIVE" as const,
                        needsReconnect: false,
                      },
                    ]
            )
            return {
              ...app,
              connections,
              connectionStatus:
                app.connectionStatus === "connecting"
                  ? ("connected" as const)
                  : app.connectionStatus,
            }
          }),
        })),
      }
    }
  )
}

/** The app's display name when the attempt was started without one. */
function catalogAppName(client: QueryClient, uid: string, slug: string) {
  for (const [, data] of client.getQueriesData<
    InfiniteData<ComposioAppsResponse>
  >({ queryKey: ["composio-apps", uid] }))
    for (const page of data?.pages ?? [])
      for (const app of page.apps) if (app.slug === slug) return app.name
  return undefined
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
          completionChannel.onmessage = (event) =>
            handleCompletionSignal(event.data)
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
  let intervalActive = false
  let authRetryAfter = 0
  let authBackoffUid: string | undefined
  let queuedCallbackAt: number | undefined
  const warned = new Set<string>()
  const refresh = async (options?: { callbackCompletedAt?: number }) => {
    const uid = user()?.uid
    if (!uid) return
    const callbackCompletedAt = options?.callbackCompletedAt
    if (running) {
      if (callbackCompletedAt !== undefined) {
        queuedCallbackAt = Math.max(queuedCallbackAt ?? 0, callbackCompletedAt)
      }
      return
    }
    const callback = readCompletionCallback()
    const currentRows = read(uid)
    const entries = currentRows.filter(
      (row) =>
        isPollablePending(row, callback) ||
        (callbackCompletedAt !== undefined &&
          !row.reconnect &&
          callbackCompletedAt >= row.started &&
          (row.checkedCallbackAt ?? 0) < callbackCompletedAt)
    )
    if (callbackCompletedAt !== undefined) {
      const needsStamp = currentRows.some(
        (row) =>
          !row.reconnect &&
          !isPollablePending(row, callback) &&
          callbackCompletedAt >= row.started &&
          (row.checkedCallbackAt ?? 0) < callbackCompletedAt
      )
      if (needsStamp) {
        write(
          uid,
          currentRows.map((row) =>
            !row.reconnect &&
            !isPollablePending(row, callback) &&
            callbackCompletedAt >= row.started &&
            (row.checkedCallbackAt ?? 0) < callbackCompletedAt
              ? { ...row, checkedCallbackAt: callbackCompletedAt }
              : row
          )
        )
      }
    }
    if (entries.length === 0) {
      // Tear down any active polling interval once every pending attempt has
      // either expired, been released/abandoned, or settled, without writing
      // [] and risking clobbering a concurrent attempt in another tab.
      if (callbackCompletedAt === undefined && intervalActive) {
        setRevision((n) => n + 1)
      }
      return
    }
    running = true
    try {
      for (const pending of entries) {
        if (user()?.uid !== uid) break
        const claim = JSON.stringify([uid, pending.id])
        if (verifying.has(claim)) continue
        verifying.add(claim)
        const checkStarted = Date.now()
        const appName =
          pending.name ??
          catalogAppName(client, uid, pending.slug) ??
          pending.slug
        try {
          if (pending.reconnect) {
            // Existing ACTIVE ledger state and popup closure are not OAuth success.
            // Require this exact attempt's hosted callback before provider checks.
            if (!matchesReconnectCallback(pending, callback)) continue
            if (!pending.returned && callback) {
              handleCompletionSignal(callback)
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
                    { appName }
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
                    { appName }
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
          if (!result.ok || result.ok.status === "pending") {
            // Still pending well after the window closed: nobody finished it.
            const settled = (row: Pending) =>
              row.id === pending.id &&
              row.authorizing === false &&
              row.closedAt !== undefined &&
              checkStarted - row.closedAt >= CLOSED_CHECK_SETTLE_MS
            const rows = read(uid)
            if (result.ok && rows.some(settled))
              write(
                uid,
                rows.map((row) =>
                  settled(row) ? { ...row, closedAt: undefined } : row
                )
              )
            continue
          }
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
          if (result.ok.status === "active")
            showVerifiedConnection(client, uid, pending, result.ok.reused)
          // Observers may leave setup synchronously when the queue empties.
          // Publish the question first so Main sees it on its initial render.
          const offered =
            !result.ok.reused &&
            result.ok.status === "active" &&
            offerScan(uid, pending)
          write(
            uid,
            read(uid).filter((row) => row.id !== pending.id)
          )
          notifyDesktopComposioConnectionSettled(pending.id)
          if (result.ok.reused)
            toast.info(
              "This account is already connected. Use the existing account."
            )
          else if (result.ok.status === "active") {
            if (!offered)
              toast.success(
                t(msg("{{appName}} connected."), {
                  appName,
                }),
                { id: `composio-connected:${uid}:${pending.id}` }
              )
          } else if (pending.reconnect)
            toast.error(
              t(msg("Couldn't reconnect {{appName}}. Try again."), {
                appName,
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
                { appName }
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
      if (queuedCallbackAt !== undefined) {
        const nextCallbackAt = queuedCallbackAt
        queuedCallbackAt = undefined
        if (enabled()) {
          void refresh({ callbackCompletedAt: nextCallbackAt })
        }
      }
    }
  }
  createEffect(
    () => ({ uid: user()?.uid, enabled: enabled() }),
    ({ uid, enabled }) => {
      if (!enabled || !uid) return
      const onCallback = (completedAt: number) => {
        if (user()?.uid !== uid) return
        void refresh({ callbackCompletedAt: completedAt })
      }
      callbackListeners.add(onCallback)
      return () => {
        callbackListeners.delete(onCallback)
      }
    }
  )
  createEffect(
    () => ({ revision: revision(), uid: user()?.uid, enabled: enabled() }),
    ({ uid, enabled }) => {
      if (!enabled || !uid) return
      const callback = readCompletionCallback()
      const rows = read(uid)
      if (
        callback &&
        rows.some((row) => hasUncheckedStoredCallback(row, callback))
      ) {
        void refresh({ callbackCompletedAt: callback.completedAt })
      }
      // The bound on a closed window's check passes without any write to show it.
      const nextExpiry = rows.reduce<number | undefined>((earliest, row) => {
        const expiresAt =
          row.authorizing === undefined
            ? row.started + COMPOSIO_AUTHORIZATION_HOLD_MS
            : isCheckingClosed(row)
              ? row.closedAt! + COMPOSIO_CLOSED_CHECK_LIMIT_MS
              : 0
        if (expiresAt <= Date.now()) return earliest
        return earliest === undefined
          ? expiresAt
          : Math.min(earliest, expiresAt)
      }, undefined)
      const expiryTimer =
        nextExpiry !== undefined
          ? window.setTimeout(
              () => setRevision((n) => n + 1),
              Math.max(0, nextExpiry - Date.now()) + 1
            )
          : undefined
      if (!rows.some((row) => isPollablePending(row, callback))) {
        return expiryTimer !== undefined
          ? () => window.clearTimeout(expiryTimer)
          : undefined
      }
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
      intervalActive = true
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
        if (expiryTimer !== undefined) window.clearTimeout(expiryTimer)
        intervalActive = false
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
