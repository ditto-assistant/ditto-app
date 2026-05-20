import { useQuery } from "@tanstack/solid-query"
import { useAuth } from "@/hooks/useAuth"

/**
 * Hook to get and auto-refresh the Firebase ID token.
 * Uses solid-query to automatically refresh the token before expiration.
 *
 * For synchronous access (e.g., embedding in forms), use `token.data`.
 * For async operations, prefer `useAuth().getToken()` directly.
 */
export function useToken() {
  const { user } = useAuth()

  return useQuery<string | undefined, Error>(() => ({
    queryKey: ["firebase-token", user()?.uid],
    queryFn: () => user()!.getIdToken(),
    enabled: !!user(),
    staleTime: 50 * 60 * 1000, // 50 minutes - tokens expire after 60 min
    refetchInterval: 50 * 60 * 1000, // Auto-refresh every 50 minutes
    refetchOnWindowFocus: true, // Refresh when user returns to tab
  }))
}
