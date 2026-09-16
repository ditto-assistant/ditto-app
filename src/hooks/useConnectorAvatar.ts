import { createEffect, createSignal, onCleanup, type Accessor } from "solid-js"

import { fetchConnectorAvatar } from "@/api/connectors"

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
  url: () => string | undefined
): Accessor<string | null> {
  const [blob, setBlob] = createSignal<string | null>(null)

  createEffect(() => {
    const avatarUrl = url()
    if (!avatarUrl || !avatarUrl.startsWith("/api/")) {
      setBlob(null)
      return
    }
    let cancelled = false
    let current: string | null = null
    fetchConnectorAvatar(avatarUrl)
      .then((result) => {
        if (result.err) return
        current = URL.createObjectURL(result.ok)
        if (!cancelled) setBlob(current)
      })
      // Cosmetic: a missing avatar renders the initials fallback. An
      // unhandled rejection used to reach the pre-bundle global handler,
      // which treated plain "Failed to fetch" as a stale-chunk error (#2786).
      .catch(() => {})
    onCleanup(() => {
      cancelled = true
      if (current) URL.revokeObjectURL(current)
    })
  })

  return blob
}
