import type { User as FirebaseUser } from "firebase/auth"
import { createEffect, createSignal, onCleanup } from "solid-js"
import { z } from "zod"
import { useAuth } from "@/hooks/useAuth"
import { fetchDittoAPIOrThrow } from "@/lib/fetchDittoAPI"
import { DittoBackendError, DittoHTTPError } from "@/types/errors"

export interface DiscordServerOrderEnvelope {
  version: 1
  serverOrder: string[]
  updatedAtMs: number
  serverUpdatedAtMs?: number
  pendingSync: boolean
}

export const MAX_DISCORD_SERVER_ORDER = 500
const MAX_SERVER_ORDER_KEY_LEN = 128
const SYNC_DEBOUNCE_MS = 250

export const DISCORD_SERVER_ORDER_STORAGE_PREFIX =
  "ditto.desktop.discord.serverOrder:v1:"

export const DiscordServerOrderResponseSchema = z.object({
  serverOrder: z.array(z.string()).optional(),
  updatedAt: z.string().nullable().optional(),
})

export function discordServerOrderKey(
  guildId: string,
  accountId?: string
): string {
  const cleanGuild = guildId.trim()
  const cleanAccount = accountId?.trim() || ""
  if (!cleanGuild) return ""
  return cleanAccount ? `${cleanAccount}::${cleanGuild}` : cleanGuild
}

export function discordServerOrderStorageKey(uid?: string | null): string {
  const cleanUid = uid?.trim() || "local"
  return `${DISCORD_SERVER_ORDER_STORAGE_PREFIX}${cleanUid}`
}

export function normalizeDiscordServerOrder(raw: unknown): string[] {
  if (!Array.isArray(raw)) return []
  const out: string[] = []
  const seen = new Set<string>()
  for (const entry of raw) {
    if (out.length >= MAX_DISCORD_SERVER_ORDER) break
    if (typeof entry !== "string") continue
    const key = entry.trim()
    if (!key || key.length > MAX_SERVER_ORDER_KEY_LEN) continue
    if (seen.has(key)) continue
    seen.add(key)
    out.push(key)
  }
  return out
}

export function sameDiscordServerOrder(
  a: readonly string[],
  b: readonly string[]
): boolean {
  if (a.length !== b.length) return false
  for (let i = 0; i < a.length; i += 1) {
    if (a[i] !== b[i]) return false
  }
  return true
}

export function getDiscordServerOrderIndex(
  order: readonly string[],
  guildId: string,
  accountId?: string,
  allowUnscopedFallback = false
): number {
  const cleanGuild = guildId.trim()
  if (!cleanGuild || order.length === 0) return -1
  const scoped = discordServerOrderKey(cleanGuild, accountId)
  const scopedIndex = order.indexOf(scoped)
  if (scopedIndex >= 0) return scopedIndex
  if (allowUnscopedFallback && accountId?.trim()) {
    return order.indexOf(cleanGuild)
  }
  return -1
}

function extractBareGuildId(serverKey: string): string | null {
  const sep = serverKey.indexOf("::")
  if (sep < 0) return null
  const guildId = serverKey.slice(sep + 2).trim()
  return guildId || null
}

/**
 * Reorders `movedKey` to `toIndex` within `visibleServerKeys` while preserving
 * the relative positions of hidden, filtered, or temporarily missing server IDs
 * in `savedOrder`. Servers present in `visibleServerKeys` that were not yet in
 * `savedOrder` are seamlessly incorporated so dragging new servers works cleanly.
 */
export function reorderDiscordServerOrder(
  savedOrder: readonly string[],
  visibleServerKeys: readonly string[],
  movedKey: string,
  toIndex: number,
  options?: { allowUnscopedFallback?: boolean }
): string[] {
  const cleanVisible = normalizeDiscordServerOrder(visibleServerKeys)
  const cleanMoved = movedKey.trim()
  if (cleanVisible.length < 2 || !cleanMoved) return [...savedOrder]

  const fromVisible = cleanVisible.indexOf(cleanMoved)
  if (fromVisible < 0) return [...savedOrder]
  const clampedTarget = Math.max(0, Math.min(cleanVisible.length - 1, toIndex))
  if (fromVisible === clampedTarget) return [...savedOrder]

  const reorderedVisible = [...cleanVisible]
  reorderedVisible.splice(fromVisible, 1)
  reorderedVisible.splice(clampedTarget, 0, cleanMoved)

  // Optionally migrate legacy unscoped guild IDs when a single account owns them.
  let current = normalizeDiscordServerOrder(savedOrder)
  if (options?.allowUnscopedFallback) {
    const bareCounts = new Map<string, number>()
    const bareToScoped = new Map<string, string>()
    for (const key of cleanVisible) {
      const bare = extractBareGuildId(key)
      if (!bare) continue
      bareCounts.set(bare, (bareCounts.get(bare) ?? 0) + 1)
      bareToScoped.set(bare, key)
    }
    const existingSet = new Set(current)
    current = normalizeDiscordServerOrder(
      current.map((key) => {
        const mapped = bareToScoped.get(key)
        if (mapped && bareCounts.get(key) === 1 && !existingSet.has(mapped)) {
          return mapped
        }
        return key
      })
    )
  }

  // Append any visible servers not yet recorded in savedOrder so slot
  // replacement handles both previously ordered and newly discovered servers.
  const baseOrder = [...current]
  const baseSet = new Set(baseOrder)
  for (const key of cleanVisible) {
    if (!baseSet.has(key)) {
      baseSet.add(key)
      baseOrder.push(key)
    }
  }

  const visibleSet = new Set(reorderedVisible)
  let visibleCursor = 0
  const merged = baseOrder.map((key) =>
    visibleSet.has(key) ? reorderedVisible[visibleCursor++]! : key
  )
  return normalizeDiscordServerOrder(merged)
}

export function moveDiscordServerInOrder(
  savedOrder: readonly string[],
  visibleServerKeys: readonly string[],
  movedKey: string,
  delta: -1 | 1,
  options?: { allowUnscopedFallback?: boolean }
): string[] {
  const cleanVisible = normalizeDiscordServerOrder(visibleServerKeys)
  const index = cleanVisible.indexOf(movedKey.trim())
  if (index < 0) return [...savedOrder]
  return reorderDiscordServerOrder(
    savedOrder,
    cleanVisible,
    movedKey,
    index + delta,
    options
  )
}

export function readStoredDiscordServerOrderEnvelope(
  uid?: string | null
): DiscordServerOrderEnvelope {
  try {
    const raw = localStorage.getItem(discordServerOrderStorageKey(uid))
    if (!raw) {
      return { version: 1, serverOrder: [], updatedAtMs: 0, pendingSync: false }
    }
    const parsed: unknown = JSON.parse(raw)
    if (Array.isArray(parsed)) {
      return {
        version: 1,
        serverOrder: normalizeDiscordServerOrder(parsed),
        updatedAtMs: 0,
        pendingSync: false,
      }
    }
    if (!parsed || typeof parsed !== "object") {
      return { version: 1, serverOrder: [], updatedAtMs: 0, pendingSync: false }
    }
    const rec = parsed as Record<string, unknown>
    const serverOrder = normalizeDiscordServerOrder(rec.serverOrder)
    const updatedAtMs =
      typeof rec.updatedAtMs === "number" && Number.isFinite(rec.updatedAtMs)
        ? rec.updatedAtMs
        : 0
    const pendingSync = rec.pendingSync === true
    const serverUpdatedAtMs =
      typeof rec.serverUpdatedAtMs === "number" &&
      Number.isFinite(rec.serverUpdatedAtMs)
        ? rec.serverUpdatedAtMs
        : pendingSync
          ? 0
          : updatedAtMs
    return {
      version: 1,
      serverOrder,
      updatedAtMs,
      serverUpdatedAtMs,
      pendingSync,
    }
  } catch {
    return {
      version: 1,
      serverOrder: [],
      updatedAtMs: 0,
      serverUpdatedAtMs: 0,
      pendingSync: false,
    }
  }
}

export function writeStoredDiscordServerOrderEnvelope(
  uid: string | null | undefined,
  envelope: DiscordServerOrderEnvelope
): void {
  try {
    const serverUpdatedAtMs =
      typeof envelope.serverUpdatedAtMs === "number" &&
      Number.isFinite(envelope.serverUpdatedAtMs)
        ? envelope.serverUpdatedAtMs
        : envelope.pendingSync
          ? 0
          : envelope.updatedAtMs
    localStorage.setItem(
      discordServerOrderStorageKey(uid),
      JSON.stringify({
        version: 1,
        serverOrder: normalizeDiscordServerOrder(envelope.serverOrder),
        updatedAtMs: envelope.updatedAtMs,
        serverUpdatedAtMs,
        pendingSync: envelope.pendingSync,
      })
    )
  } catch {
    // Ignore storage quota or restricted context errors.
  }
}

function isUnsupportedSyncError(error: unknown): boolean {
  if (error instanceof DittoHTTPError || error instanceof DittoBackendError) {
    return error.status === 404 || error.status === 405 || error.status === 501
  }
  return false
}

function parseTimestampMs(value?: string | null): number {
  if (!value) return 0
  const ms = Date.parse(value)
  return Number.isFinite(ms) ? ms : 0
}

// Module-level shared store so the Discord sidebar stays reactive across
// windows and cloud hydration without Suspense-registering query reads.
let activeScopeUid: string | null = null
let activePrincipal: FirebaseUser | null = null
let localRevision = 0
let syncGeneration = 0
let lastUpdatedAtMs = 0
let lastServerUpdatedAtMs = 0
let hasPendingSync = false
let syncTimer: ReturnType<typeof setTimeout> | undefined
let hydrateRetryTimer: ReturnType<typeof setTimeout> | undefined
const HYDRATE_RETRY_DELAYS_MS = [5_000, 15_000, 30_000]
const unsupportedSyncUids = new Set<string>()
let storageListenerInstalled = false

let currentServerOrder: string[] =
  readStoredDiscordServerOrderEnvelope(null).serverOrder

const [serverOrderSignal, setServerOrderSignal] =
  createSignal<string[]>(currentServerOrder)

function setServerOrderSync(next: string[]): void {
  currentServerOrder = next
  setServerOrderSignal(next)
}

function applyLocalOrder(
  next: readonly string[],
  options?: {
    updatedAtMs?: number
    serverUpdatedAtMs?: number
    pendingSync?: boolean
    bumpRevision?: boolean
    persist?: boolean
  }
): void {
  const normalized = normalizeDiscordServerOrder(next)
  if (options?.bumpRevision !== false) {
    localRevision += 1
  }
  const nextUpdatedAtMs = options?.updatedAtMs ?? Date.now()
  const nextPendingSync = options?.pendingSync ?? Boolean(activeScopeUid)
  const nextServerUpdatedAtMs =
    options?.serverUpdatedAtMs !== undefined
      ? options.serverUpdatedAtMs
      : nextPendingSync
        ? lastServerUpdatedAtMs
        : nextUpdatedAtMs
  lastUpdatedAtMs = nextUpdatedAtMs
  lastServerUpdatedAtMs = nextServerUpdatedAtMs
  hasPendingSync = nextPendingSync
  setServerOrderSync(normalized)
  if (options?.persist !== false) {
    writeStoredDiscordServerOrderEnvelope(activeScopeUid, {
      version: 1,
      serverOrder: normalized,
      updatedAtMs: nextUpdatedAtMs,
      serverUpdatedAtMs: nextServerUpdatedAtMs,
      pendingSync: nextPendingSync,
    })
  }
}

async function pushServerOrderToCloud(
  uid: string,
  principal: FirebaseUser,
  serverOrder: string[],
  revision: number,
  generation: number
): Promise<void> {
  if (unsupportedSyncUids.has(uid)) return
  try {
    const response = await fetchDittoAPIOrThrow(
      (userId) =>
        `/api/v3/users/${encodeURIComponent(userId)}/app-preferences/discord-server-order`,
      DiscordServerOrderResponseSchema,
      {
        method: "PUT",
        body: { serverOrder },
        user: principal,
      }
    )
    if (generation !== syncGeneration || activeScopeUid !== uid) return
    const remoteMs = parseTimestampMs(response?.updatedAt)
    if (localRevision === revision) {
      const persistedOrder = Array.isArray(response?.serverOrder)
        ? response.serverOrder
        : serverOrder
      lastUpdatedAtMs = remoteMs
      lastServerUpdatedAtMs = remoteMs
      applyLocalOrder(persistedOrder, {
        updatedAtMs: remoteMs,
        serverUpdatedAtMs: remoteMs,
        pendingSync: false,
        bumpRevision: false,
      })
    } else {
      scheduleServerSync()
    }
  } catch (error) {
    if (generation !== syncGeneration || activeScopeUid !== uid) return
    if (isUnsupportedSyncError(error)) {
      unsupportedSyncUids.add(uid)
      return
    }
    hasPendingSync = true
    writeStoredDiscordServerOrderEnvelope(uid, {
      version: 1,
      serverOrder: currentServerOrder,
      updatedAtMs: lastUpdatedAtMs,
      serverUpdatedAtMs: lastServerUpdatedAtMs,
      pendingSync: true,
    })
  }
}

function scheduleServerSync(): void {
  const uid = activeScopeUid
  const principal = activePrincipal
  if (!uid || !principal || unsupportedSyncUids.has(uid)) return
  clearTimeout(syncTimer)
  const revision = localRevision
  const generation = syncGeneration
  const snapshot = [...currentServerOrder]
  syncTimer = setTimeout(() => {
    void pushServerOrderToCloud(uid, principal, snapshot, revision, generation)
  }, SYNC_DEBOUNCE_MS)
}

async function hydrateServerOrderFromCloud(
  uid: string,
  principal: FirebaseUser,
  generation: number,
  attempt = 0
): Promise<void> {
  if (unsupportedSyncUids.has(uid)) return
  clearTimeout(hydrateRetryTimer)
  hydrateRetryTimer = undefined
  const revisionAtStart = localRevision
  try {
    const response = await fetchDittoAPIOrThrow(
      (userId) =>
        `/api/v3/users/${encodeURIComponent(userId)}/app-preferences/discord-server-order`,
      DiscordServerOrderResponseSchema,
      {
        method: "GET",
        user: principal,
      }
    )
    if (generation !== syncGeneration || activeScopeUid !== uid) return
    if (!response) return
    if (localRevision !== revisionAtStart) {
      // Local reorder happened while GET was in flight; push it instead.
      scheduleServerSync()
      return
    }
    const remoteOrder = normalizeDiscordServerOrder(response.serverOrder)
    const remoteUpdatedAtMs = parseTimestampMs(response.updatedAt)
    const localOrder = currentServerOrder

    if (hasPendingSync) {
      const remoteAdvancedPastServerBase =
        lastServerUpdatedAtMs > 0 && remoteUpdatedAtMs > lastServerUpdatedAtMs
      if (
        remoteOrder.length > 0 &&
        (remoteAdvancedPastServerBase || remoteUpdatedAtMs > lastUpdatedAtMs)
      ) {
        applyLocalOrder(remoteOrder, {
          updatedAtMs: remoteUpdatedAtMs,
          serverUpdatedAtMs: remoteUpdatedAtMs,
          pendingSync: false,
          bumpRevision: false,
        })
        return
      }
      scheduleServerSync()
      return
    }

    // If the server has never stored a custom order yet while this device has a
    // local order for this account, promote it to the server so it syncs.
    if (
      remoteOrder.length === 0 &&
      remoteUpdatedAtMs === 0 &&
      localOrder.length > 0
    ) {
      hasPendingSync = true
      scheduleServerSync()
      return
    }

    if (
      remoteUpdatedAtMs >= lastUpdatedAtMs &&
      (remoteUpdatedAtMs > lastUpdatedAtMs ||
        !sameDiscordServerOrder(localOrder, remoteOrder))
    ) {
      applyLocalOrder(remoteOrder, {
        updatedAtMs: remoteUpdatedAtMs,
        serverUpdatedAtMs: remoteUpdatedAtMs,
        pendingSync: false,
        bumpRevision: false,
      })
    }
  } catch (error) {
    if (generation !== syncGeneration || activeScopeUid !== uid) return
    if (isUnsupportedSyncError(error)) {
      unsupportedSyncUids.add(uid)
      return
    }
    const delayMs = HYDRATE_RETRY_DELAYS_MS[attempt]
    if (delayMs !== undefined) {
      clearTimeout(hydrateRetryTimer)
      hydrateRetryTimer = setTimeout(() => {
        if (generation !== syncGeneration || activeScopeUid !== uid) return
        void hydrateServerOrderFromCloud(
          uid,
          principal,
          generation,
          attempt + 1
        )
      }, delayMs)
    }
  }
}

function handleCrossWindowStorage(event: StorageEvent): void {
  const expectedKey = discordServerOrderStorageKey(activeScopeUid)
  if (event.key !== expectedKey || event.newValue === null) {
    return
  }
  try {
    if (localStorage.getItem(expectedKey) === null) return
  } catch {
    return
  }
  const stored = readStoredDiscordServerOrderEnvelope(activeScopeUid)
  if (
    hasPendingSync &&
    stored.updatedAtMs <= lastUpdatedAtMs &&
    !sameDiscordServerOrder(currentServerOrder, stored.serverOrder)
  ) {
    scheduleServerSync()
    return
  }
  clearTimeout(syncTimer)
  syncTimer = undefined
  localRevision += 1
  lastUpdatedAtMs = Math.max(lastUpdatedAtMs, stored.updatedAtMs)
  lastServerUpdatedAtMs = Math.max(
    lastServerUpdatedAtMs,
    stored.serverUpdatedAtMs ?? 0
  )
  hasPendingSync = stored.pendingSync
  setServerOrderSync(stored.serverOrder)
}

function ensureStorageListener(): void {
  if (storageListenerInstalled || typeof window === "undefined") return
  storageListenerInstalled = true
  window.addEventListener("storage", handleCrossWindowStorage)
}

function activateAccountScope(
  principal: FirebaseUser | null | undefined
): void {
  const nextUid = principal?.uid?.trim() || null
  const scopeChanged = nextUid !== activeScopeUid
  const hadPrincipal = activePrincipal !== null
  activePrincipal = principal ?? null
  if (!scopeChanged && (nextUid === null || !principal || hadPrincipal)) return

  clearTimeout(syncTimer)
  clearTimeout(hydrateRetryTimer)
  hydrateRetryTimer = undefined
  syncGeneration += 1
  const generation = syncGeneration
  const wasAnonymous = activeScopeUid === null
  const anonymousOrder = wasAnonymous ? [...currentServerOrder] : []
  const anonymousUpdatedAtMs = wasAnonymous
    ? readStoredDiscordServerOrderEnvelope(null).updatedAtMs
    : 0
  activeScopeUid = nextUid
  const stored = readStoredDiscordServerOrderEnvelope(nextUid)
  const migrateAnonymousOrder =
    scopeChanged &&
    wasAnonymous &&
    Boolean(nextUid) &&
    stored.serverOrder.length === 0 &&
    anonymousOrder.length > 0
  if (migrateAnonymousOrder) {
    const migratedAtMs = anonymousUpdatedAtMs || Date.now()
    applyLocalOrder(anonymousOrder, {
      updatedAtMs: migratedAtMs,
      serverUpdatedAtMs: 0,
      pendingSync: true,
      bumpRevision: false,
      persist: true,
    })
    try {
      localStorage.removeItem(discordServerOrderStorageKey(null))
    } catch {
      // Ignore storage errors in restricted contexts.
    }
  } else {
    lastUpdatedAtMs = stored.updatedAtMs
    lastServerUpdatedAtMs = stored.serverUpdatedAtMs ?? 0
    hasPendingSync = stored.pendingSync
    setServerOrderSync(stored.serverOrder)
  }

  if (nextUid && principal) {
    void hydrateServerOrderFromCloud(nextUid, principal, generation)
  }
}

export function getDiscordServerOrder(): readonly string[] {
  const tracked = serverOrderSignal()
  return tracked === currentServerOrder ? tracked : currentServerOrder
}

export function updateDiscordServerOrder(
  updater: (current: readonly string[]) => readonly string[]
): readonly string[] {
  const current = currentServerOrder
  const next = normalizeDiscordServerOrder(updater(current))
  if (sameDiscordServerOrder(current, next)) return current
  const shouldSync =
    Boolean(activeScopeUid) && !unsupportedSyncUids.has(activeScopeUid!)
  applyLocalOrder(next, {
    updatedAtMs: Date.now(),
    pendingSync: shouldSync,
    bumpRevision: true,
    persist: true,
  })
  if (shouldSync) {
    scheduleServerSync()
  }
  return next
}

export function useDiscordServerOrder() {
  ensureStorageListener()
  let authUser: () => FirebaseUser | null | undefined = () => null
  try {
    const auth = useAuth()
    authUser = () => auth.user()
  } catch {
    // Allow isolated desktop component tests without AuthProvider.
  }

  createEffect(
    () => authUser(),
    (principal) => {
      activateAccountScope(principal)
    }
  )

  if (typeof window !== "undefined") {
    const onFocus = () => {
      const uid = activeScopeUid
      const principal = activePrincipal
      if (!uid || !principal) return
      if (hasPendingSync) {
        scheduleServerSync()
        return
      }
      void hydrateServerOrderFromCloud(uid, principal, syncGeneration)
    }
    window.addEventListener("focus", onFocus)
    onCleanup(() => window.removeEventListener("focus", onFocus))
  }

  return {
    serverOrder: getDiscordServerOrder,
    getServerOrderIndex: (
      guildId: string,
      accountId?: string,
      allowUnscopedFallback = false
    ) =>
      getDiscordServerOrderIndex(
        getDiscordServerOrder(),
        guildId,
        accountId,
        allowUnscopedFallback
      ),
    reorderServer: (
      visibleServerKeys: readonly string[],
      movedKey: string,
      toIndex: number,
      options?: { allowUnscopedFallback?: boolean }
    ) =>
      updateDiscordServerOrder((current) =>
        reorderDiscordServerOrder(
          current,
          visibleServerKeys,
          movedKey,
          toIndex,
          options
        )
      ),
    moveServer: (
      visibleServerKeys: readonly string[],
      movedKey: string,
      delta: -1 | 1,
      options?: { allowUnscopedFallback?: boolean }
    ) =>
      updateDiscordServerOrder((current) =>
        moveDiscordServerInOrder(
          current,
          visibleServerKeys,
          movedKey,
          delta,
          options
        )
      ),
  }
}

/** Test seam: resets module-level state and reloads from localStorage. */
export function resetDiscordServerOrderForTests(uid?: string | null): void {
  clearTimeout(syncTimer)
  syncTimer = undefined
  clearTimeout(hydrateRetryTimer)
  hydrateRetryTimer = undefined
  syncGeneration += 1
  localRevision = 0
  activeScopeUid = uid?.trim() || null
  activePrincipal = null
  unsupportedSyncUids.clear()
  const stored = readStoredDiscordServerOrderEnvelope(activeScopeUid)
  lastUpdatedAtMs = stored.updatedAtMs
  lastServerUpdatedAtMs = stored.serverUpdatedAtMs ?? 0
  hasPendingSync = stored.pendingSync
  setServerOrderSync(stored.serverOrder)
}
