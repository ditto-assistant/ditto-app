import {
  QueryClient,
  QueryClientProvider,
  useQuery,
} from "@tanstack/solid-query"
import { render } from "@solidjs/testing-library"
import { createMemo } from "solid-js"
import { expect, it } from "vitest"

// @tanstack/solid-query 6.0.0-rc.5: when query B's `enabled` is a plain
// function that reads query A's fetch state (dataUpdatedAt, fetchStatus,
// isFetching, or untrackedQueryData, which reads them), every A fetch re-runs
// it and A refetches again, forever. OnboardingGate hung the app on reload in
// a related way and is fixed the same way: derive the cross-query condition in
// a createMemo. This canary fails once upstream fixes the loop.
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

function renderPair(memoized: boolean) {
  const client = new QueryClient()
  let aFetches = 0
  render(() => (
    <QueryClientProvider client={client}>
      {(() => {
        const a = useQuery(() => ({
          queryKey: ["a"],
          queryFn: async () => {
            aFetches++
            await sleep(5)
            return { finished: true }
          },
          staleTime: 0,
        }))
        const needsB = () => a.dataUpdatedAt > 0 && !a.isError && false
        const enabled = memoized ? createMemo(needsB) : needsB
        useQuery(() => ({
          queryKey: ["b"],
          queryFn: async () => 1,
          enabled,
        }))
        return null
      })()}
    </QueryClientProvider>
  ))
  return () => aFetches
}

it("memoized cross-query options do not refetch the source query", async () => {
  const fetches = renderPair(true)
  await sleep(200)
  expect(fetches()).toBe(1)
})

it("canary: raw fetch-state reads in another query's options still loop", async () => {
  const fetches = renderPair(false)
  await sleep(200)
  expect(fetches()).toBeGreaterThan(10)
})
