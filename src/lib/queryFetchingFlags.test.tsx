import {
  QueryClient,
  QueryClientProvider,
  useInfiniteQuery,
  useQuery,
} from "@tanstack/solid-query"
import { render, screen } from "@solidjs/testing-library"
import { Loading } from "solid-js"
import { expect, it } from "vitest"

// Guards patches/@tanstack%2Fsolid-query@6.0.0-rc.5.patch: unpatched rc.5
// suspends `isFetching` (and every flag derived from it) forever on a query
// that never resolved, which blanked the sidebar chat list behind a disabled
// lane's infinite-list sentinel.
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

it("reads fetching flags of a disabled, empty query without suspending", async () => {
  const client = new QueryClient()
  render(() => (
    <QueryClientProvider client={client}>
      <Loading fallback="suspended">
        {(() => {
          const query = useQuery(() => ({
            queryKey: ["disabled-flags"],
            enabled: false,
            queryFn: async () => "never",
          }))
          const pages = useInfiniteQuery(() => ({
            queryKey: ["disabled-pages"],
            enabled: false,
            queryFn: async () => ["never"],
            initialPageParam: 0,
            getNextPageParam: () => undefined,
          }))
          return (
            <output>
              {[
                query.isFetching,
                query.isLoading,
                query.isRefetching,
                pages.isFetchingNextPage,
                pages.isFetchingPreviousPage,
              ].join(",")}
            </output>
          )
        })()}
      </Loading>
    </QueryClientProvider>
  ))
  await sleep(20)
  expect(screen.queryByText("suspended")).toBeNull()
  expect(document.querySelector("output")?.textContent).toBe(
    "false,false,false,false,false"
  )
})

it("still reports a first load as fetching", async () => {
  const client = new QueryClient()
  let release!: () => void
  render(() => (
    <QueryClientProvider client={client}>
      {(() => {
        const query = useQuery(() => ({
          queryKey: ["first-load-flags"],
          queryFn: () =>
            new Promise<string>((done) => (release = () => done("ok"))),
        }))
        return <output>{`${query.isFetching},${query.isLoading}`}</output>
      })()}
    </QueryClientProvider>
  ))
  await sleep(10)
  expect(document.querySelector("output")?.textContent).toBe("true,true")
  release()
  await sleep(10)
  expect(document.querySelector("output")?.textContent).toBe("false,false")
})
