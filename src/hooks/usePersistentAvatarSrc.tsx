import { type Accessor, createEffect, createSignal, onCleanup } from "solid-js"
import { DEFAULT_USER_AVATAR } from "@/constants"

const persistentAvatarCache = new Map<string, string>()
const persistentAvatarLoads = new Map<string, Promise<string>>()
const persistentAvatarFailureCache = new Map<string, number>()
const PERSISTENT_AVATAR_FAILURE_TTL_MS = 1000 * 60 * 60
const PERSISTENT_AVATAR_FAILURE_STORAGE_PREFIX = "ditto.avatar.failure:"
const volatileAvatarSearchParams = new Set([
  "expires",
  "key-pair-id",
  "policy",
  "se",
  "sig",
  "signature",
  "ske",
  "sks",
  "skt",
  "sktid",
  "skv",
  "sp",
  "sr",
  "st",
  "sv",
  "x-amz-algorithm",
  "x-amz-credential",
  "x-amz-date",
  "x-amz-expires",
  "x-amz-security-token",
  "x-amz-signature",
  "x-amz-signedheaders",
  "x-goog-algorithm",
  "x-goog-credential",
  "x-goog-date",
  "x-goog-expires",
  "x-goog-security-token",
  "x-goog-signature",
  "x-goog-signedheaders",
])

const normalizeAvatarSrc = (
  src: string | null | undefined,
  fallbackAvatar: string
) => src?.trim() || fallbackAvatar

const isAlreadyStableSrc = (src: string) =>
  src.startsWith("/") || src.startsWith("blob:") || src.startsWith("data:")

const getPersistentAvatarCacheKey = (src: string) => {
  if (isAlreadyStableSrc(src)) return src

  try {
    const url = new URL(src)
    const searchParams = new URLSearchParams(url.search)

    for (const param of Array.from(searchParams.keys())) {
      if (volatileAvatarSearchParams.has(param.toLowerCase())) {
        searchParams.delete(param)
      }
    }

    const stableSearch = searchParams.toString()
    return `${url.origin}${url.pathname}${stableSearch ? `?${stableSearch}` : ""}`
  } catch {
    return src
  }
}

const canCreateLocalImageUrl = () =>
  typeof fetch === "function" &&
  typeof URL !== "undefined" &&
  typeof URL.createObjectURL === "function"

const cachePersistentAvatarSrc = (cacheKey: string, src: string) => {
  const existingSrc = persistentAvatarCache.get(cacheKey)
  if (
    existingSrc &&
    existingSrc !== src &&
    existingSrc.startsWith("blob:") &&
    typeof URL.revokeObjectURL === "function"
  ) {
    URL.revokeObjectURL(existingSrc)
  }
  persistentAvatarCache.set(cacheKey, src)
}

const hasRecentPersistentAvatarFailure = (cacheKey: string) => {
  let retryAfter = persistentAvatarFailureCache.get(cacheKey)
  if (!retryAfter && typeof localStorage !== "undefined") {
    try {
      const stored = localStorage.getItem(
        `${PERSISTENT_AVATAR_FAILURE_STORAGE_PREFIX}${cacheKey}`
      )
      retryAfter = stored ? Number(stored) : undefined
      if (retryAfter) persistentAvatarFailureCache.set(cacheKey, retryAfter)
    } catch {
      retryAfter = undefined
    }
  }
  if (!retryAfter) return false
  if (retryAfter > Date.now()) return true
  persistentAvatarFailureCache.delete(cacheKey)
  if (typeof localStorage !== "undefined") {
    try {
      localStorage.removeItem(
        `${PERSISTENT_AVATAR_FAILURE_STORAGE_PREFIX}${cacheKey}`
      )
    } catch {
      // Ignore storage cleanup failures.
    }
  }
  return false
}

const cachePersistentAvatarFailure = (cacheKey: string) => {
  const retryAfter = Date.now() + PERSISTENT_AVATAR_FAILURE_TTL_MS
  persistentAvatarFailureCache.set(cacheKey, retryAfter)
  if (typeof localStorage !== "undefined") {
    try {
      localStorage.setItem(
        `${PERSISTENT_AVATAR_FAILURE_STORAGE_PREFIX}${cacheKey}`,
        String(retryAfter)
      )
    } catch {
      // Ignore storage quota/privacy-mode failures.
    }
  }
}

const preloadImage = (src: string) =>
  new Promise<string>((resolve, reject) => {
    const image = new Image()
    image.onload = () => resolve(src)
    image.onerror = () => reject(new Error("Avatar image failed to preload"))
    image.src = src
  })

export const resolvePersistentAvatarSrc = (
  src: string | null | undefined,
  fallbackAvatar = DEFAULT_USER_AVATAR
): Promise<string> => {
  const normalizedSrc = normalizeAvatarSrc(src, fallbackAvatar)
  if (isAlreadyStableSrc(normalizedSrc)) return Promise.resolve(normalizedSrc)

  const cacheKey = getPersistentAvatarCacheKey(normalizedSrc)
  const cachedSrc = persistentAvatarCache.get(cacheKey)
  if (cachedSrc) return Promise.resolve(cachedSrc)
  if (hasRecentPersistentAvatarFailure(cacheKey)) {
    return Promise.resolve(fallbackAvatar)
  }

  const pendingLoad = persistentAvatarLoads.get(cacheKey)
  if (pendingLoad) return pendingLoad

  const load = (async () => {
    if (canCreateLocalImageUrl()) {
      try {
        const response = await fetch(normalizedSrc, { cache: "force-cache" })
        if (!response.ok) {
          cachePersistentAvatarFailure(cacheKey)
          throw new Error(`Avatar image failed with ${response.status}`)
        }

        const blob = await response.blob()
        const objectUrl = URL.createObjectURL(blob)
        cachePersistentAvatarSrc(cacheKey, objectUrl)
        return objectUrl
      } catch (error) {
        console.debug("Could not localize avatar image:", error)
      }
    }

    try {
      const preloadedSrc = await preloadImage(normalizedSrc)
      cachePersistentAvatarSrc(cacheKey, preloadedSrc)
      return preloadedSrc
    } catch (error) {
      console.debug("Could not preload avatar image:", error)
      cachePersistentAvatarFailure(cacheKey)
      return fallbackAvatar
    }
  })().finally(() => {
    persistentAvatarLoads.delete(cacheKey)
  })

  persistentAvatarLoads.set(cacheKey, load)
  return load
}

export const getCachedPersistentAvatarSrc = (
  src: string | null | undefined,
  fallbackAvatar = DEFAULT_USER_AVATAR
) => {
  const normalizedSrc = normalizeAvatarSrc(src, fallbackAvatar)
  if (isAlreadyStableSrc(normalizedSrc)) return normalizedSrc
  const cacheKey = getPersistentAvatarCacheKey(normalizedSrc)
  if (hasRecentPersistentAvatarFailure(cacheKey)) return fallbackAvatar
  return persistentAvatarCache.get(cacheKey) ?? fallbackAvatar
}

export function usePersistentAvatarSrc(
  src: Accessor<string | null | undefined>,
  fallbackAvatar = DEFAULT_USER_AVATAR
): Accessor<string> {
  const [avatarSrc, setAvatarSrc] = createSignal(fallbackAvatar)

  createEffect(() => {
    const nextSrc = src()
    let disposed = false
    const cachedSrc = getCachedPersistentAvatarSrc(nextSrc, fallbackAvatar)
    if (cachedSrc !== fallbackAvatar || !nextSrc) {
      setAvatarSrc(cachedSrc)
    }

    resolvePersistentAvatarSrc(nextSrc, fallbackAvatar).then((resolvedSrc) => {
      if (!disposed) setAvatarSrc(resolvedSrc)
    })

    onCleanup(() => {
      disposed = true
    })
  })

  return avatarSrc
}

export const clearPersistentAvatarCacheForTests = () => {
  persistentAvatarCache.clear()
  persistentAvatarLoads.clear()
  persistentAvatarFailureCache.clear()
}
