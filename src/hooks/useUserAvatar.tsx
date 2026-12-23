import { queryData } from "@/lib/queryData"
import { useQuery } from "@tanstack/solid-query"
import { type Accessor, createMemo } from "solid-js"
import { DEFAULT_USER_AVATAR } from "@/constants"
import { useAuth } from "@/hooks/useAuth"
import { userAvatarSrc } from "@/lib/userAvatar"

// Check if the Workbox service worker API is available
const hasServiceWorker = "serviceWorker" in navigator && "caches" in window

// Create a global cache for avatars to avoid repeated requests
const avatarCache = new Map<string, string>()

/**
 * Custom hook to fetch and cache user avatars with built-in error handling.
 *
 * @param photoURL The URL to the user's photo
 * @param fallbackAvatar The avatar to show if loading fails
 * @returns A cached avatar URL that won't trigger 429 errors
 */
// Helper to preload avatars in the background
export const preloadAvatar = (photoURL: string | null | undefined) => {
  const url = userAvatarSrc(photoURL)
  if (!url || avatarCache.has(url)) return

  const img = new Image()
  img.crossOrigin = "anonymous"
  img.onload = () => avatarCache.set(url, url)
  img.onerror = () => console.debug("Preload avatar failed:", photoURL)
  img.src = url
}

export function useUserAvatar(
  fallbackAvatar = DEFAULT_USER_AVATAR
): Accessor<string | null> {
  const { user } = useAuth()
  const safeFallback = userAvatarSrc(fallbackAvatar) || DEFAULT_USER_AVATAR
  const photoURL = () => userAvatarSrc(user()?.photoURL)
  // Use Solid Query to efficiently fetch and cache the image
  // Don't destructure - access properties directly to maintain SolidJS reactivity
  const query = useQuery(() => ({
    queryKey: ["avatar", photoURL()],
    queryFn: async (): Promise<string | null> => {
      const url = photoURL()
      // Return from cache if available
      if (url && avatarCache.has(url)) {
        return avatarCache.get(url) ?? null
      }

      // If no photo URL, return the fallback
      if (!url) {
        return safeFallback
      }

      try {
        // First try to get the image from the service worker cache if available
        if (hasServiceWorker) {
          try {
            // Use the workbox cache if available
            const cache = await caches.open("images")
            const cachedResponse = await cache.match(url)

            if (cachedResponse && cachedResponse.ok) {
              avatarCache.set(url, url)
              return url
            }
          } catch (cacheError) {
            // Silently continue if service worker cache fails
            console.debug("Cache lookup failed:", cacheError)
          }
        }

        // Create an image object to test if the URL loads successfully
        return await new Promise<string>((resolve, reject) => {
          const img = new Image()

          // Set a timeout to prevent long-hanging requests
          const timeout = setTimeout(() => {
            reject(new Error("Avatar load timeout"))
          }, 5000)

          // Set up handlers before setting src to avoid race conditions
          img.onload = () => {
            clearTimeout(timeout)
            avatarCache.set(url, url)

            // Store in service worker cache for future requests
            if (hasServiceWorker) {
              caches
                .open("images")
                .then((cache) => {
                  // Create a response object to store in the cache
                  fetch(url, {
                    method: "GET",
                    headers: {
                      "Cache-Control": "max-age=86400", // 24 hours
                    },
                  })
                    .then((response) => cache.put(url, response))
                    .catch((err) =>
                      console.debug("Failed to cache avatar:", err)
                    )
                })
                .catch((err) =>
                  console.debug("Failed to open image cache:", err)
                )
            }

            resolve(url)
          }

          img.onerror = () => {
            clearTimeout(timeout)
            reject(new Error("Failed to load avatar"))
          }

          // Set crossOrigin before src to avoid CORS issues on cached images
          img.crossOrigin = "anonymous"
          img.src = url
        })
      } catch (error) {
        console.warn("Avatar failed to load:", error)
        return safeFallback
      }
    },
    // Critical settings to prevent over-fetching
    staleTime: 1000 * 60 * 60, // Consider data fresh for 1 hour
    retry: false, // Don't retry failed requests to avoid rate limits
    refetchOnWindowFocus: false, // Don't refetch when window focuses
    refetchOnMount: false, // Don't refetch when component mounts
  }))

  // Always return a valid avatar URL - access query properties directly for reactivity
  return createMemo(() =>
    query.isPending || query.isLoading || query.isError
      ? safeFallback
      : (userAvatarSrc(queryData(query), safeFallback) ?? safeFallback)
  )
}
