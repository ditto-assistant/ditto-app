import { QueryClient, useQuery } from "@tanstack/solid-query"
import { type Accessor, onCleanup } from "solid-js"
import type { User } from "firebase/auth"
import { getAPIBaseURL } from "@/firebaseConfig"
import { searchHomeMemories } from "@/api/homeMemorySearch"
import type { HomePinnedPanel } from "@/lib/homeLayout"

/** Pins persist the search recipe, never the retrieved memory contents. */
export function useHomePinnedMemories(options: {
  user: Accessor<User | null>
  graphId: Accessor<string>
  panel: Accessor<HomePinnedPanel>
}) {
  const client = new QueryClient()
  onCleanup(() => client.clear())
  const query = useQuery(
    () => {
      const user = options.user()
      const graphId = options.graphId()
      const recipe = options.panel().memorySearch
      const backendURL = getAPIBaseURL()
      return {
        queryKey: ["home-pin-memories", user?.uid, graphId, backendURL, recipe],
        enabled: Boolean(user && recipe && recipe.backend === backendURL),
        queryFn: async ({ signal }: { signal: AbortSignal }) => {
          if (!user || !recipe || recipe.backend !== backendURL) return null
          const now = Date.now()
          const window = recipe.rollingWindowMs
            ? {
                since: new Date(now - recipe.rollingWindowMs).toISOString(),
                until: new Date(now).toISOString(),
              }
            : recipe.window
          const result = await searchHomeMemories({
            user,
            graphId,
            query: recipe.query,
            additionalQueries: recipe.additionalQueries,
            window,
            media: recipe.media,
            backendURL,
            signal,
          })
          if (
            options.user()?.uid !== user.uid ||
            options.graphId() !== graphId ||
            getAPIBaseURL() !== backendURL
          )
            throw new DOMException("Scope changed", "AbortError")
          return result
        },
        staleTime: 5 * 60_000,
        gcTime: 0,
        retry: false,
        throwOnError: false,
        refetchOnWindowFocus: false,
      }
    },
    () => client
  )
  return {
    result: () =>
      options.panel().memorySearch?.backend !== getAPIBaseURL() ||
      query.isPending ||
      (query.isError && !query.dataUpdatedAt)
        ? null
        : (query.data ?? null),
    loading: () => query.isPending && query.isFetching,
    error: () =>
      query.isError
        ? "This memory search could not be refreshed. Try again."
        : options.panel().memorySearch &&
            options.panel().memorySearch?.backend !== getAPIBaseURL()
          ? "Open this view on the backend where you saved it."
          : null,
    refresh: () => void query.refetch(),
  }
}
