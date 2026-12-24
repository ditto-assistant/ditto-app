import { type Accessor, createEffect, createSignal } from "solid-js"

import {
  ErrorConnectorAvatarMissing,
  fetchConnectorAvatar,
} from "@/api/connectors"
import { useAuth } from "@/hooks/useAuth"
import { isSafeDiscordCDNURL } from "@/lib/discordMedia"

type AvatarEntry = {
  src: string | null
  fingerprint: string | null
  users: number
  retryAt: number
  revalidateMs: number
  unusedUntil: number
  fetching: boolean
  timer: ReturnType<typeof setTimeout> | null
  listeners: Set<(src: string | null) => void>
}

// A thread row and its matching sender rows share one authenticated fetch.
// Revalidation stays active only while at least one visible row uses the photo.
const avatarCache = new Map<string, AvatarEntry>()
const MAX_CACHED_AVATARS = 256
const REVALIDATE_MS = 65_000 // past the backend's 60-second HTTP cache lifetime
const IDLE_CACHE_MS = 5 * 60_000
// Photos the backend said do not exist. Kept for the session, apart from the
// evictable cache, so remounting or scrolling a row back in never asks again;
// the row keeps its initials or icon fallback.
const missingAvatars = new Set<string>()

async function fingerprint(blob: Blob): Promise<string> {
  const bytes = await blob.arrayBuffer()
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", bytes))
  return Array.from(digest, (byte) => byte.toString(16).padStart(2, "0")).join(
    ""
  )
}

function clearRefresh(entry: AvatarEntry): void {
  if (entry.timer !== null) clearTimeout(entry.timer)
  entry.timer = null
}

function scheduleRefresh(url: string, entry: AvatarEntry): void {
  clearRefresh(entry)
  if (
    missingAvatars.has(url) ||
    entry.users === 0 ||
    entry.fetching ||
    (typeof document !== "undefined" && document.visibilityState === "hidden")
  )
    return
  entry.timer = setTimeout(
    () => {
      entry.timer = null
      void refreshAvatar(url, entry)
    },
    Math.max(0, entry.retryAt - Date.now())
  )
}

async function refreshAvatar(url: string, entry: AvatarEntry): Promise<void> {
  if (entry.fetching || avatarCache.get(url) !== entry) return
  entry.fetching = true
  let failed = true
  try {
    const result = await fetchConnectorAvatar(url)
    if (result.err === ErrorConnectorAvatarMissing) {
      missingAvatars.add(url)
      failed = false
      // A photo removed since it was shown gives way to the fallback in the
      // rows still showing it, matching rows that mount from now on.
      if (avatarCache.get(url) === entry && entry.src) {
        const oldSrc = entry.src
        entry.src = null
        entry.fingerprint = null
        for (const listener of entry.listeners) listener(null)
        URL.revokeObjectURL(oldSrc)
      }
      return
    }
    if (avatarCache.get(url) !== entry || result.err) return
    const nextFingerprint = await fingerprint(result.ok)
    failed = false
    if (avatarCache.get(url) !== entry || nextFingerprint === entry.fingerprint)
      return
    const oldSrc = entry.src
    entry.src = URL.createObjectURL(result.ok)
    entry.fingerprint = nextFingerprint
    for (const listener of entry.listeners) listener(entry.src)
    if (oldSrc) URL.revokeObjectURL(oldSrc)
  } catch {
    // A missing or temporarily unavailable avatar keeps its old photo (if
    // any). The next visible retry can recover without remounting a row.
  } finally {
    entry.fetching = false
    entry.retryAt = missingAvatars.has(url)
      ? Infinity
      : Date.now() + (failed ? REVALIDATE_MS : entry.revalidateMs)
    scheduleRefresh(url, entry)
  }
}

function evictUnusedAvatars(): void {
  for (const [key, entry] of avatarCache) {
    if (avatarCache.size <= MAX_CACHED_AVATARS) break
    // An in-flight fetch stays, so its answer (above all a missing photo)
    // still lands where a remount will look for it.
    if (entry.users > 0 || entry.fetching) continue
    clearRefresh(entry)
    if (entry.src) URL.revokeObjectURL(entry.src)
    avatarCache.delete(key)
  }
}

function acquireAvatar(
  url: string,
  revalidateMs: number,
  listener: (src: string | null) => void
) {
  if (missingAvatars.has(url)) {
    listener(null)
    return () => {}
  }
  let entry = avatarCache.get(url)
  if (
    entry &&
    entry.users === 0 &&
    !entry.fetching &&
    entry.unusedUntil <= Date.now()
  ) {
    clearRefresh(entry)
    if (entry.src) URL.revokeObjectURL(entry.src)
    avatarCache.delete(url)
    entry = undefined
  }
  if (!entry) {
    entry = {
      src: null,
      fingerprint: null,
      users: 0,
      retryAt: 0,
      revalidateMs,
      unusedUntil: Infinity,
      fetching: false,
      timer: null,
      listeners: new Set(),
    }
    avatarCache.set(url, entry)
  }
  entry.users++
  entry.listeners.add(listener)
  listener(entry.src)
  // Refresh insertion order so old, unmounted photos leave first.
  avatarCache.delete(url)
  avatarCache.set(url, entry)
  if (entry.retryAt <= Date.now()) void refreshAvatar(url, entry)
  else scheduleRefresh(url, entry)
  evictUnusedAvatars()
  return () => {
    entry.listeners.delete(listener)
    entry.users--
    if (entry.users === 0) {
      entry.unusedUntil = Date.now() + IDLE_CACHE_MS
      clearRefresh(entry)
    }
    evictUnusedAvatars()
  }
}

if (typeof document !== "undefined") {
  document.addEventListener("visibilitychange", () => {
    for (const [url, entry] of avatarCache) scheduleRefresh(url, entry)
  })
}

/**
 * Resolves an owner-scoped avatar URL to a blob URL without suspending the
 * chat. A failed fetch retries while the row remains mounted; an unchanged
 * image keeps its blob URL so revalidation never makes avatars blink.
 * `revalidateMs` is how often a loaded photo is checked for a newer one; match
 * the route's HTTP cache lifetime. A failed fetch retries on the shorter
 * default, and a photo the backend says does not exist is never asked again.
 */
export function useConnectorAvatar(
  url: () => string | ((uid: string) => string) | undefined,
  options: { revalidateMs?: number } = {}
): Accessor<string | null> {
  const { user } = useAuth()
  const [blob, setBlob] = createSignal<string | null>(null)

  createEffect(
    () => {
      const source = url()
      const uid = typeof source === "function" ? user()?.uid : undefined
      const avatarUrl =
        typeof source === "function" ? (uid ? source(uid) : undefined) : source
      return avatarUrl
    },
    (avatarUrl) => {
      if (!avatarUrl) {
        setBlob(null)
        return
      }
      if (isSafeDiscordCDNURL(avatarUrl)) {
        // Discord CDN avatars are public HTTPS assets and must not receive
        // Ditto auth headers; render them directly as <img> URLs.
        setBlob(avatarUrl.trim())
        return
      }
      if (!avatarUrl.startsWith("/api/")) {
        setBlob(null)
        return
      }
      return acquireAvatar(
        avatarUrl,
        options.revalidateMs ?? REVALIDATE_MS,
        setBlob
      )
    }
  )

  return blob
}
