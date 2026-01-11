import { QueryClient } from "@tanstack/solid-query"

// Cache configuration
const FIVE_MINUTES_MS = 1000 * 60 * 5

/**
 * Configured QueryClient with standard cache defaults
 */
export const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: FIVE_MINUTES_MS,
      gcTime: FIVE_MINUTES_MS,
      refetchOnWindowFocus: false,
      retry: 1,
    },
  },
})
