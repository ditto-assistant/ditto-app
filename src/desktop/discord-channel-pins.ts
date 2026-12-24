import type { User as FirebaseUser } from "firebase/auth"
import { createEffect, createSignal, onCleanup } from "solid-js"
import { z } from "zod"
import { useAuth } from "@/hooks/useAuth"
import { fetchDittoAPIOrThrow } from "@/lib/fetchDittoAPI"
import { DittoBackendError, DittoHTTPError } from "@/types/errors"

export type DiscordPinnedChannelsMap = Record<string, string[]>

export interface DiscordPinnedChannelsEnvelope {
  version: 1
  servers: DiscordPinnedChannelsMap
  updatedAtMs: number
  pendingSync: boolean
  dirtyKeys?: string[]
}

const MAX_PINNED_SERVERS = 500
export const MAX_DISCORD_PINNED_CHANNELS_PER_SERVER = 200
const MAX_PINNED_CHANNELS_PER_SERVER = MAX_DISCORD_PINNED_CHANNELS_PER_SERVER
const MAX_PINNED_KEY_LEN = 128
const SYNC_DEBOUNCE_MS = 250

export const DISCORD_PINNED_CHANNELS_STORAGE_PREFIX =
  "ditto.desktop.discord.pinnedChannels:v1:"

export const DiscordPinnedChannelsResponseSchema = z.object({
  servers: z.record(z.string(), z.array(z.string())).default({}),
  updatedAt: z.string().nullable().optional(),
})

export function discordServerPinKey(
  guildId: string,
  accountId?: string
): string {
  const cleanGuild = guildId.trim()
  const cleanAccount = accountId?.trim() || ""
  if (!cleanGuild) return ""
  return cleanAccount ? `${cleanAccount}::${cleanGuild}` : cleanGuild
}

export function discordPinnedStorageKey(uid?: string | null): string {
  const cleanUid = uid?.trim() || "local"
  return `${DISCORD_PINNED_CHANNELS_STORAGE_PREFIX}${cleanUid}`
}

export function normalizePinnedChannelsMap(
  raw: unknown
): DiscordPinnedChannelsMap {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return {}
  const record = raw as Record<string, unknown>
  const out: DiscordPinnedChannelsMap = {}
  let serverCount = 0
  for (const [rawKey, rawValue] of Object.entries(record)) {
    if (serverCount >= MAX_PINNED_SERVERS) break
    const key = rawKey.trim()
    if (!key || key.length > MAX_PINNED_KEY_LEN || !Array.isArray(rawValue)) {
      continue
    }
    const seen = new Set<string>(out[key] ?? [])
    const list = out[key] ? [...out[key]] : []
    for (const entry of rawValue) {
      if (list.length >= MAX_PINNED_CHANNELS_PER_SERVER) break
      if (typeof entry !== "string") continue
      const channelId = entry.trim()
      if (!channelId || channelId.length > MAX_PINNED_KEY_LEN) continue
      if (seen.has(channelId)) continue
      seen.add(channelId)
      list.push(channelId)
    }
    if (list.length > 0) {
      if (!out[key]) serverCount += 1
      out[key] = list
    }
  }
  return out
}

export function samePinnedChannelsMap(
  a: DiscordPinnedChannelsMap,
  b: DiscordPinnedChannelsMap
): boolean {
  const keysA = Object.keys(a)
  const keysB = Object.keys(b)
  if (keysA.length !== keysB.length) return false
  for (const key of keysA) {
    const listA = a[key]
    const listB = b[key]
    if (!listB || listA.length !== listB.length) return false
    for (let i = 0; i < listA.length; i += 1) {
      if (listA[i] !== listB[i]) return false
    }
  }
  return true
}

export function getServerPinnedChannelIds(
  map: DiscordPinnedChannelsMap,
  guildId: string,
  accountId?: string,
  allowUnscopedFallback = false
): readonly string[] {
  const cleanGuild = guildId.trim()
  if (!cleanGuild) return []
  const scoped = discordServerPinKey(cleanGuild, accountId)
  if (map[scoped]?.length) return map[scoped]
  if (allowUnscopedFallback && accountId?.trim() && map[cleanGuild]?.length) {
    return map[cleanGuild]
  }
  return []
}

function resolveWritableServerList(
  map: DiscordPinnedChannelsMap,
  guildId: string,
  accountId?: string,
  allowUnscopedFallback = false
): {
  nextMap: DiscordPinnedChannelsMap
  key: string
  current: string[]
} {
  const cleanGuild = guildId.trim()
  const key = discordServerPinKey(cleanGuild, accountId)
  const nextMap: DiscordPinnedChannelsMap = { ...map }
  if (
    allowUnscopedFallback &&
    accountId?.trim() &&
    !nextMap[key]?.length &&
    nextMap[cleanGuild]?.length
  ) {
    const migrated = [...nextMap[cleanGuild]]
    delete nextMap[cleanGuild]
    nextMap[key] = migrated
    return { nextMap, key, current: migrated }
  }
  return { nextMap, key, current: [...(nextMap[key] ?? [])] }
}

export function isDiscordChannelPinned(
  map: DiscordPinnedChannelsMap,
  guildId: string,
  channelId: string,
  accountId?: string,
  allowUnscopedFallback = false
): boolean {
  const cleanId = channelId.trim()
  if (!cleanId) return false
  return getServerPinnedChannelIds(
    map,
    guildId,
    accountId,
    allowUnscopedFallback
  ).includes(cleanId)
}

export function pinDiscordChannel(
  map: DiscordPinnedChannelsMap,
  guildId: string,
  channelId: string,
  accountId?: string,
  allowUnscopedFallback = false
): DiscordPinnedChannelsMap {
  const cleanGuild = guildId.trim()
  const cleanId = channelId.trim()
  if (!cleanGuild || !cleanId) return map
  const { nextMap, key, current } = resolveWritableServerList(
    map,
    cleanGuild,
    accountId,
    allowUnscopedFallback
  )
  if (current.includes(cleanId)) return map
  if (current.length >= MAX_PINNED_CHANNELS_PER_SERVER) return map
  nextMap[key] = [...current, cleanId]
  return nextMap
}

export function unpinDiscordChannel(
  map: DiscordPinnedChannelsMap,
  guildId: string,
  channelId: string,
  accountId?: string,
  allowUnscopedFallback = false
): DiscordPinnedChannelsMap {
  const cleanGuild = guildId.trim()
  const cleanId = channelId.trim()
  if (!cleanGuild || !cleanId) return map
  const { nextMap, key, current } = resolveWritableServerList(
    map,
    cleanGuild,
    accountId,
    allowUnscopedFallback
  )
  if (!current.includes(cleanId)) return map
  const remaining = current.filter((id) => id !== cleanId)
  if (remaining.length > 0) nextMap[key] = remaining
  else delete nextMap[key]
  return nextMap
}

export function toggleDiscordChannelPin(
  map: DiscordPinnedChannelsMap,
  guildId: string,
  channelId: string,
  accountId?: string,
  allowUnscopedFallback = false
): { map: DiscordPinnedChannelsMap; pinned: boolean } {
  if (
    isDiscordChannelPinned(
      map,
      guildId,
      channelId,
      accountId,
      allowUnscopedFallback
    )
  ) {
    const next = unpinDiscordChannel(
      map,
      guildId,
      channelId,
      accountId,
      allowUnscopedFallback
    )
    return {
      map: next,
      pinned: isDiscordChannelPinned(
        next,
        guildId,
        channelId,
        accountId,
        allowUnscopedFallback
      ),
    }
  }
  const next = pinDiscordChannel(
    map,
    guildId,
    channelId,
    accountId,
    allowUnscopedFallback
  )
  return {
    map: next,
    pinned: isDiscordChannelPinned(
      next,
      guildId,
      channelId,
      accountId,
      allowUnscopedFallback
    ),
  }
}

export function reorderDiscordPinnedChannel(
  map: DiscordPinnedChannelsMap,
  guildId: string,
  channelId: string,
  toIndex: number,
  options?: {
    accountId?: string
    allowUnscopedFallback?: boolean
    visibleChannelIds?: readonly string[]
  }
): DiscordPinnedChannelsMap {
  const cleanGuild = guildId.trim()
  const cleanId = channelId.trim()
  if (!cleanGuild || !cleanId) return map
  const { nextMap, key, current } = resolveWritableServerList(
    map,
    cleanGuild,
    options?.accountId,
    options?.allowUnscopedFallback ?? false
  )
  if (current.length < 2 || !current.includes(cleanId)) return map

  const visible = options?.visibleChannelIds?.length
    ? options.visibleChannelIds.filter((id) => current.includes(id))
    : current

  const fromVisible = visible.indexOf(cleanId)
  if (fromVisible < 0) return map
  const clampedTarget = Math.max(0, Math.min(visible.length - 1, toIndex))
  if (fromVisible === clampedTarget) return map

  const reorderedVisible = [...visible]
  reorderedVisible.splice(fromVisible, 1)
  reorderedVisible.splice(clampedTarget, 0, cleanId)

  const visibleSet = new Set(reorderedVisible)
  let visibleCursor = 0
  const merged = current.map((id) =>
    visibleSet.has(id) ? reorderedVisible[visibleCursor++]! : id
  )
  nextMap[key] = merged
  return nextMap
}

export function moveDiscordPinnedChannel(
  map: DiscordPinnedChannelsMap,
  guildId: string,
  channelId: string,
  delta: -1 | 1,
  options?: {
    accountId?: string
    allowUnscopedFallback?: boolean
    visibleChannelIds?: readonly string[]
  }
): DiscordPinnedChannelsMap {
  const visible =
    options?.visibleChannelIds && options.visibleChannelIds.length > 0
      ? options.visibleChannelIds
      : getServerPinnedChannelIds(
          map,
          guildId,
          options?.accountId,
          options?.allowUnscopedFallback ?? false
        )
  const index = visible.indexOf(channelId.trim())
  if (index < 0) return map
  return reorderDiscordPinnedChannel(map, guildId, channelId, index + delta, {
    ...options,
    visibleChannelIds: visible,
  })
}

export function readStoredDiscordPinnedEnvelope(
  uid?: string | null
): DiscordPinnedChannelsEnvelope {
  try {
    const raw = localStorage.getItem(discordPinnedStorageKey(uid))
    if (!raw) {
      return { version: 1, servers: {}, updatedAtMs: 0, pendingSync: false }
    }
    const parsed: unknown = JSON.parse(raw)
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      return { version: 1, servers: {}, updatedAtMs: 0, pendingSync: false }
    }
    const rec = parsed as Record<string, unknown>
    const servers = normalizePinnedChannelsMap(
      "servers" in rec ? rec.servers : rec
    )
    const updatedAtMs =
      typeof rec.updatedAtMs === "number" && Number.isFinite(rec.updatedAtMs)
        ? rec.updatedAtMs
        : 0
    const pendingSync = rec.pendingSync === true
    const dirtyKeys = Array.isArray(rec.dirtyKeys)
      ? Array.from(
          new Set(
            rec.dirtyKeys
              .filter((k): k is string => typeof k === "string")
              .map((k) => k.trim())
              .filter((k) => k.length > 0 && k.length <= MAX_PINNED_KEY_LEN)
          )
        ).slice(0, MAX_PINNED_SERVERS)
      : []
    return { version: 1, servers, updatedAtMs, pendingSync, dirtyKeys }
  } catch {
    return {
      version: 1,
      servers: {},
      updatedAtMs: 0,
      pendingSync: false,
      dirtyKeys: [],
    }
  }
}

export function writeStoredDiscordPinnedEnvelope(
  uid: string | null | undefined,
  envelope: DiscordPinnedChannelsEnvelope
): void {
  try {
    const dirtyKeys =
      envelope.pendingSync && envelope.dirtyKeys?.length
        ? Array.from(new Set(envelope.dirtyKeys)).slice(0, MAX_PINNED_SERVERS)
        : []
    localStorage.setItem(
      discordPinnedStorageKey(uid),
      JSON.stringify({
        version: 1,
        servers: normalizePinnedChannelsMap(envelope.servers),
        updatedAtMs: envelope.updatedAtMs,
        pendingSync: envelope.pendingSync,
        ...(dirtyKeys.length > 0 ? { dirtyKeys } : {}),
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

// Module-level shared store so the Discord sidebar and channel header stay in
// lockstep without prop drilling or Suspense-registering query reads.
let activeScopeUid: string | null = null
let activePrincipal: FirebaseUser | null = null
let localRevision = 0
let syncGeneration = 0
let lastUpdatedAtMs = 0
let hasPendingSync = false
let dirtyServerKeys = new Set<string>()
let syncTimer: ReturnType<typeof setTimeout> | undefined
let hydrateRetryTimer: ReturnType<typeof setTimeout> | undefined
const HYDRATE_RETRY_DELAYS_MS = [5_000, 15_000, 30_000]
const unsupportedSyncUids = new Set<string>()
let storageListenerInstalled = false

let currentPinnedMap: DiscordPinnedChannelsMap =
  readStoredDiscordPinnedEnvelope(null).servers

const [pinnedChannelsMap, setPinnedChannelsMap] =
  createSignal<DiscordPinnedChannelsMap>(currentPinnedMap)

function setPinnedMapSync(next: DiscordPinnedChannelsMap): void {
  currentPinnedMap = next
  setPinnedChannelsMap(next)
}

function collectChangedServerKeys(
  prev: DiscordPinnedChannelsMap,
  next: DiscordPinnedChannelsMap
): string[] {
  const keys = new Set<string>([...Object.keys(prev), ...Object.keys(next)])
  const changed: string[] = []
  for (const key of keys) {
    const a = prev[key]
    const b = next[key]
    if (!a || !b || a.length !== b.length) {
      changed.push(key)
      continue
    }
    for (let i = 0; i < a.length; i += 1) {
      if (a[i] !== b[i]) {
        changed.push(key)
        break
      }
    }
  }
  return changed
}

function applyLocalMap(
  next: DiscordPinnedChannelsMap,
  options?: {
    updatedAtMs?: number
    pendingSync?: boolean
    bumpRevision?: boolean
    persist?: boolean
    changedKeys?: readonly string[]
    clearDirtyKeys?: boolean
  }
): void {
  const normalized = normalizePinnedChannelsMap(next)
  if (options?.bumpRevision !== false) {
    localRevision += 1
  }
  const nextUpdatedAtMs = options?.updatedAtMs ?? Date.now()
  const nextPendingSync = options?.pendingSync ?? Boolean(activeScopeUid)
  lastUpdatedAtMs = nextUpdatedAtMs
  hasPendingSync = nextPendingSync
  if (options?.clearDirtyKeys || !nextPendingSync) {
    dirtyServerKeys.clear()
  } else if (options?.changedKeys) {
    for (const key of options.changedKeys) {
      dirtyServerKeys.add(key)
    }
  }
  setPinnedMapSync(normalized)
  if (options?.persist !== false) {
    writeStoredDiscordPinnedEnvelope(activeScopeUid, {
      version: 1,
      servers: normalized,
      updatedAtMs: nextUpdatedAtMs,
      pendingSync: nextPendingSync,
      dirtyKeys: nextPendingSync ? Array.from(dirtyServerKeys) : [],
    })
  }
}

async function pushPinnedChannelsToServer(
  uid: string,
  principal: FirebaseUser,
  servers: DiscordPinnedChannelsMap,
  revision: number,
  generation: number
): Promise<void> {
  if (unsupportedSyncUids.has(uid)) return
  try {
    const response = await fetchDittoAPIOrThrow(
      (userId) =>
        `/api/v3/users/${encodeURIComponent(userId)}/app-preferences/discord-pinned-channels`,
      DiscordPinnedChannelsResponseSchema,
      {
        method: "PUT",
        body: { servers },
        user: principal,
      }
    )
    if (generation !== syncGeneration || activeScopeUid !== uid) return
    const remoteMs = parseTimestampMs(response?.updatedAt) || Date.now()
    if (localRevision === revision) {
      lastUpdatedAtMs = Math.max(lastUpdatedAtMs, remoteMs)
      applyLocalMap(response?.servers ?? servers, {
        updatedAtMs: lastUpdatedAtMs,
        pendingSync: false,
        bumpRevision: false,
        clearDirtyKeys: true,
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
    writeStoredDiscordPinnedEnvelope(uid, {
      version: 1,
      servers: currentPinnedMap,
      updatedAtMs: lastUpdatedAtMs,
      pendingSync: true,
      dirtyKeys: Array.from(dirtyServerKeys),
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
  const snapshot = currentPinnedMap
  syncTimer = setTimeout(() => {
    void pushPinnedChannelsToServer(
      uid,
      principal,
      snapshot,
      revision,
      generation
    )
  }, SYNC_DEBOUNCE_MS)
}

async function hydratePinnedChannelsFromServer(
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
        `/api/v3/users/${encodeURIComponent(userId)}/app-preferences/discord-pinned-channels`,
      DiscordPinnedChannelsResponseSchema,
      {
        method: "GET",
        user: principal,
      }
    )
    if (generation !== syncGeneration || activeScopeUid !== uid) return
    if (!response) return
    if (localRevision !== revisionAtStart) {
      // Local edits happened while GET was in flight; push them instead.
      scheduleServerSync()
      return
    }
    const remoteServers = normalizePinnedChannelsMap(response.servers)
    const remoteUpdatedAtMs = parseTimestampMs(response.updatedAt)
    const localServers = currentPinnedMap

    if (hasPendingSync) {
      if (remoteUpdatedAtMs > 0 && dirtyServerKeys.size > 0) {
        // Reconcile pending per-server local edits (including deletions) onto
        // the latest remote map so pins added on another device for untouched
        // servers are preserved instead of overwritten.
        const merged: DiscordPinnedChannelsMap = { ...remoteServers }
        for (const key of dirtyServerKeys) {
          const localList = localServers[key]
          if (localList && localList.length > 0) {
            merged[key] = [...localList]
          } else {
            delete merged[key]
          }
        }
        const normalizedMerged = normalizePinnedChannelsMap(merged)
        if (!samePinnedChannelsMap(localServers, normalizedMerged)) {
          applyLocalMap(normalizedMerged, {
            updatedAtMs: Math.max(lastUpdatedAtMs, remoteUpdatedAtMs),
            pendingSync: true,
            bumpRevision: true,
          })
        }
        scheduleServerSync()
        return
      }
      if (
        remoteUpdatedAtMs > lastUpdatedAtMs &&
        Object.keys(remoteServers).length > 0 &&
        Object.keys(localServers).length === 0
      ) {
        applyLocalMap(remoteServers, {
          updatedAtMs: remoteUpdatedAtMs,
          pendingSync: false,
          bumpRevision: false,
          clearDirtyKeys: true,
        })
        return
      }
      scheduleServerSync()
      return
    }

    const remoteHasData = Object.keys(remoteServers).length > 0
    const localHasData = Object.keys(localServers).length > 0

    // If the server has never stored Discord pins yet (`updatedAt` absent and
    // map empty) while this device already has local pins for this account,
    // promote them to the server so existing pins sync instead of vanishing.
    if (!remoteHasData && remoteUpdatedAtMs === 0 && localHasData) {
      hasPendingSync = true
      for (const key of Object.keys(localServers)) {
        dirtyServerKeys.add(key)
      }
      scheduleServerSync()
      return
    }

    if (
      remoteUpdatedAtMs >= lastUpdatedAtMs &&
      (remoteUpdatedAtMs > lastUpdatedAtMs ||
        !samePinnedChannelsMap(localServers, remoteServers))
    ) {
      applyLocalMap(remoteServers, {
        updatedAtMs: remoteUpdatedAtMs || Date.now(),
        pendingSync: false,
        bumpRevision: false,
        clearDirtyKeys: true,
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
        void hydratePinnedChannelsFromServer(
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
  if (event.key !== discordPinnedStorageKey(activeScopeUid)) return
  const stored = readStoredDiscordPinnedEnvelope(activeScopeUid)
  if (hasPendingSync && dirtyServerKeys.size > 0) {
    const storedDirty = new Set(stored.dirtyKeys ?? [])
    const preserveKeys =
      stored.updatedAtMs > lastUpdatedAtMs
        ? storedDirty.size > 0
          ? Array.from(dirtyServerKeys).filter((key) => !storedDirty.has(key))
          : []
        : Array.from(dirtyServerKeys)
    if (preserveKeys.length > 0) {
      const merged: DiscordPinnedChannelsMap = { ...stored.servers }
      for (const key of preserveKeys) {
        const localList = currentPinnedMap[key]
        if (localList && localList.length > 0) {
          merged[key] = [...localList]
        } else {
          delete merged[key]
        }
      }
      const next = normalizePinnedChannelsMap(merged)
      const combinedDirty = new Set<string>([...storedDirty, ...preserveKeys])
      if (!samePinnedChannelsMap(currentPinnedMap, next)) {
        const changed = collectChangedServerKeys(currentPinnedMap, next)
        for (const key of changed) {
          combinedDirty.add(key)
        }
        localRevision += 1
        lastUpdatedAtMs = Math.max(
          Date.now(),
          lastUpdatedAtMs + 1,
          stored.updatedAtMs + 1
        )
        hasPendingSync = true
        dirtyServerKeys = combinedDirty
        setPinnedMapSync(next)
        writeStoredDiscordPinnedEnvelope(activeScopeUid, {
          version: 1,
          servers: next,
          updatedAtMs: lastUpdatedAtMs,
          pendingSync: true,
          dirtyKeys: Array.from(dirtyServerKeys),
        })
      }
      scheduleServerSync()
      return
    }
  }
  if (
    hasPendingSync &&
    stored.updatedAtMs <= lastUpdatedAtMs &&
    !samePinnedChannelsMap(currentPinnedMap, stored.servers)
  ) {
    scheduleServerSync()
    return
  }
  clearTimeout(syncTimer)
  syncTimer = undefined
  localRevision += 1
  lastUpdatedAtMs = stored.updatedAtMs
  hasPendingSync = stored.pendingSync
  dirtyServerKeys = new Set(stored.dirtyKeys ?? [])
  setPinnedMapSync(stored.servers)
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
  activeScopeUid = nextUid
  const stored = readStoredDiscordPinnedEnvelope(nextUid)
  lastUpdatedAtMs = stored.updatedAtMs
  hasPendingSync = stored.pendingSync
  dirtyServerKeys = new Set(stored.dirtyKeys ?? [])
  setPinnedMapSync(stored.servers)

  if (nextUid && principal) {
    void hydratePinnedChannelsFromServer(nextUid, principal, generation)
  }
}

export function getDiscordPinnedChannelsMap(): DiscordPinnedChannelsMap {
  // Read the Solid 2 signal to register reactive tracking while always
  // returning the latest synchronously committed map.
  const tracked = pinnedChannelsMap()
  return tracked === currentPinnedMap ? tracked : currentPinnedMap
}

export function updateDiscordPinnedChannels(
  updater: (current: DiscordPinnedChannelsMap) => DiscordPinnedChannelsMap
): DiscordPinnedChannelsMap {
  const current = currentPinnedMap
  const next = normalizePinnedChannelsMap(updater(current))
  if (samePinnedChannelsMap(current, next)) return current
  const changedKeys = collectChangedServerKeys(current, next)
  const shouldSync =
    Boolean(activeScopeUid) && !unsupportedSyncUids.has(activeScopeUid!)
  applyLocalMap(next, {
    updatedAtMs: Date.now(),
    pendingSync: shouldSync,
    bumpRevision: true,
    persist: true,
    changedKeys: shouldSync ? changedKeys : undefined,
  })
  if (shouldSync) {
    scheduleServerSync()
  }
  return next
}

export function useDiscordPinnedChannels() {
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
      void hydratePinnedChannelsFromServer(uid, principal, syncGeneration)
    }
    window.addEventListener("focus", onFocus)
    onCleanup(() => window.removeEventListener("focus", onFocus))
  }

  return {
    pinnedMap: getDiscordPinnedChannelsMap,
    getServerPinnedIds: (
      guildId: string,
      accountId?: string,
      allowUnscopedFallback = false
    ) =>
      getServerPinnedChannelIds(
        getDiscordPinnedChannelsMap(),
        guildId,
        accountId,
        allowUnscopedFallback
      ),
    isPinned: (
      guildId: string,
      channelId: string,
      accountId?: string,
      allowUnscopedFallback = false
    ) =>
      isDiscordChannelPinned(
        getDiscordPinnedChannelsMap(),
        guildId,
        channelId,
        accountId,
        allowUnscopedFallback
      ),
    pinChannel: (
      guildId: string,
      channelId: string,
      accountId?: string,
      allowUnscopedFallback = false
    ) =>
      updateDiscordPinnedChannels((current) =>
        pinDiscordChannel(
          current,
          guildId,
          channelId,
          accountId,
          allowUnscopedFallback
        )
      ),
    unpinChannel: (
      guildId: string,
      channelId: string,
      accountId?: string,
      allowUnscopedFallback = false
    ) =>
      updateDiscordPinnedChannels((current) =>
        unpinDiscordChannel(
          current,
          guildId,
          channelId,
          accountId,
          allowUnscopedFallback
        )
      ),
    togglePin: (
      guildId: string,
      channelId: string,
      accountId?: string,
      allowUnscopedFallback = false
    ): boolean => {
      let nextPinned = false
      updateDiscordPinnedChannels((current) => {
        const res = toggleDiscordChannelPin(
          current,
          guildId,
          channelId,
          accountId,
          allowUnscopedFallback
        )
        nextPinned = res.pinned
        return res.map
      })
      return nextPinned
    },
    reorderPinnedChannel: (
      guildId: string,
      channelId: string,
      toIndex: number,
      options?: {
        accountId?: string
        allowUnscopedFallback?: boolean
        visibleChannelIds?: readonly string[]
      }
    ) =>
      updateDiscordPinnedChannels((current) =>
        reorderDiscordPinnedChannel(
          current,
          guildId,
          channelId,
          toIndex,
          options
        )
      ),
    movePinnedChannel: (
      guildId: string,
      channelId: string,
      delta: -1 | 1,
      options?: {
        accountId?: string
        allowUnscopedFallback?: boolean
        visibleChannelIds?: readonly string[]
      }
    ) =>
      updateDiscordPinnedChannels((current) =>
        moveDiscordPinnedChannel(current, guildId, channelId, delta, options)
      ),
  }
}

/** Test seam: resets module-level state and reloads from localStorage. */
export function resetDiscordPinnedChannelsForTests(uid?: string | null): void {
  clearTimeout(syncTimer)
  syncTimer = undefined
  clearTimeout(hydrateRetryTimer)
  hydrateRetryTimer = undefined
  syncGeneration += 1
  localRevision = 0
  activeScopeUid = uid?.trim() || null
  activePrincipal = null
  unsupportedSyncUids.clear()
  const stored = readStoredDiscordPinnedEnvelope(activeScopeUid)
  lastUpdatedAtMs = stored.updatedAtMs
  hasPendingSync = stored.pendingSync
  dirtyServerKeys = new Set(stored.dirtyKeys ?? [])
  setPinnedMapSync(stored.servers)
}
