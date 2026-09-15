import { createResource, type Resource } from "solid-js"

import { fetchConnectorAvatar } from "@/api/connectors"

/**
 * Resolves one avatar URL into an object URL. The backend avatar route is
 * authenticated, so the photo must be fetched with the user's bearer token
 * and rendered from a blob: URL - a plain <img src="/api/..."> cannot attach
 * the Authorization header.
 *
 * Accepts either a URL the backend already built (message sender avatars) or
 * a builder that names the owner-scoped route from the authenticated user id
 * (sidebar chat avatars, which only know the peer ref in threadId).
 *
 * Returns null while loading or when the URL is absent/unfetchable; callers
 * fall back to the initials block in that case.
 */
export function useConnectorAvatar(
  url: () => string | undefined
): Resource<string | null> {
  const [resource] = createResource(url, async (avatarUrl) => {
    if (!avatarUrl || !avatarUrl.startsWith("/api/")) return null
    const result = await fetchConnectorAvatar(avatarUrl)
    if (result.err) return null
    return URL.createObjectURL(result.ok)
  })
  return resource as Resource<string | null>
}
