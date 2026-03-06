import { QueryClient } from "@tanstack/solid-query"

const ONE_HOUR_MS = 1000 * 60 * 60

/**
 * Configured QueryClient with 1h cache defaults.
 */
export const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: ONE_HOUR_MS,
      gcTime: ONE_HOUR_MS,
      refetchOnWindowFocus: false,
      retry: 1,
    },
  },
})
