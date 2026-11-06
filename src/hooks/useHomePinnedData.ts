import { QueryClient, useQuery } from "@tanstack/solid-query"
import { type Accessor, onCleanup } from "solid-js"
import type { User } from "firebase/auth"
import { getAPIBaseURL } from "@/firebaseConfig"
import { requestHomeData } from "@/api/homeData"
import type { HomePinnedPanel } from "@/lib/homeLayout"
import type { HomeDataset } from "@/lib/homeDataRequests"

/** An isolated, non-persisted cache: local pins store recipes, never private rows. */
export function useHomePinnedData(options: {
  user: Accessor<User | null>
  graphId: Accessor<string>
  panel: Accessor<HomePinnedPanel>
}) {
  const client = new QueryClient()
  onCleanup(() => client.clear())
  // This transport resolves several authenticated GETs, not one useDittoQuery URL.
  const query = useQuery(
    () => {
      const user = options.user()
      const graphId = options.graphId()
      const panel = options.panel()
      const backend = getAPIBaseURL()
      return {
        queryKey: [
          "home-pin-data",
          user?.uid,
          graphId,
          backend,
          panel.dataBackend,
          panel.dataRequests,
        ],
        enabled: Boolean(
          user && panel.dataRequests?.length && panel.dataBackend === backend
        ),
        queryFn: async ({
          signal,
        }: {
          signal: AbortSignal
        }): Promise<HomeDataset[]> => {
          if (!user || panel.dataBackend !== backend) return []
          const datasets = await Promise.all(
            (panel.dataRequests ?? []).map(async (entry) => {
              const data = await requestHomeData({
                user,
                graphId,
                request: entry.request,
                signal,
              })
              return { ...data, id: entry.sourceId }
            })
          )
          signal.throwIfAborted()
          if (
            options.user()?.uid !== user.uid ||
            options.graphId() !== graphId ||
            getAPIBaseURL() !== backend
          )
            throw new DOMException("Scope changed", "AbortError")
          return datasets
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
    datasets: () =>
      query.isPending || (query.isError && !query.dataUpdatedAt)
        ? []
        : (query.data ?? []),
    loading: () => query.isPending && query.isFetching,
    error: () =>
      query.isError
        ? "This saved view could not be refreshed. Try again."
        : options.panel().dataRequests?.length &&
            options.panel().dataBackend !== getAPIBaseURL()
          ? "Open this view on the backend where you saved it."
          : null,
    refresh: () => void query.refetch(),
  }
}
