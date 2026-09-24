import { type Accessor, createEffect, createSignal, onCleanup } from "solid-js"

import { fetchConnectorAvatar } from "@/api/connectors"
import { useAuth } from "@/hooks/useAuth"

type AvatarEntry = {
  src: string | null
  promise: Promise<string | null>
  users: number
  retryAt: number
}

// Keep authenticated blobs across row remounts and duplicate sender rows. A
// list refresh can replace every row even when the photo version is unchanged.
const avatarCache = new Map<string, AvatarEntry>()
const MAX_CACHED_AVATARS = 256

function evictUnusedAvatars(): void {
  for (const [key, entry] of avatarCache) {
    if (avatarCache.size <= MAX_CACHED_AVATARS) break
    if (entry.users > 0) continue
    if (entry.src) URL.revokeObjectURL(entry.src)
    avatarCache.delete(key)
  }
}

function acquireAvatar(url: string): AvatarEntry {
  let entry = avatarCache.get(url)
  if (entry && entry.users === 0 && entry.retryAt <= Date.now()) {
    if (entry.src) URL.revokeObjectURL(entry.src)
    avatarCache.delete(url)
    entry = undefined
  }
  if (!entry) {
    entry = {
      src: null,
      promise: Promise.resolve(null),
      users: 0,
      retryAt: Infinity,
    }
    const pending = entry
    entry.promise = fetchConnectorAvatar(url).then((result) => {
      if (avatarCache.get(url) !== pending) return null
      if (result.err) {
        pending.retryAt = Date.now() + 60_000
        return null
      }
      pending.src = URL.createObjectURL(result.ok)
      pending.retryAt = Date.now() + 5 * 60_000
      return pending.src
    })
    avatarCache.set(url, entry)
  }
  entry.users++
  // Refresh insertion order so old, unmounted photos leave first.
  avatarCache.delete(url)
  avatarCache.set(url, entry)
  evictUnusedAvatars()
  return entry
}

/**
 * Resolves one avatar URL into an object URL. The backend avatar route is
 * authenticated, so the photo must be fetched with the user's bearer token
 * and rendered from a blob: URL - a plain <img src="/api/..."> cannot attach
 * the Authorization header.
 *
 * Deliberately NOT a createResource: a pending resource read inside a
 * <Suspense> boundary suspends the whole boundary, which once swapped an
 * entire chat surface to its skeleton while one avatar loaded. A plain
 * signal keeps the feed interactive; only the avatar slot is empty until
 * the blob arrives, then it fills in place.
 *
 * Returns null while loading or when the URL is absent/unfetchable; callers
 * fall back to the initials block in that case.
 */
export function useConnectorAvatar(
  url: () => string | ((uid: string) => string) | undefined
): Accessor<string | null> {
  const { user } = useAuth()
  const [blob, setBlob] = createSignal<string | null>(null)

  createEffect(() => {
    const source = url()
    const uid = typeof source === "function" ? user()?.uid : undefined
    const avatarUrl =
      typeof source === "function" ? (uid ? source(uid) : undefined) : source
    if (!avatarUrl || !avatarUrl.startsWith("/api/")) {
      setBlob(null)
      return
    }
    let cancelled = false
    const entry = acquireAvatar(avatarUrl)
    setBlob(entry.src)
    void entry.promise.then((src) => {
      if (!cancelled) setBlob(src)
    })
    onCleanup(() => {
      cancelled = true
      entry.users--
      evictUnusedAvatars()
    })
  })

  return blob
}
