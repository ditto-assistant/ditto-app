import {
  QueryClient,
  QueryClientProvider,
  useQuery,
} from "@tanstack/solid-query"
import { render } from "@solidjs/testing-library"
import { createSignal, Errored, flush } from "solid-js"
import { afterEach, expect, it, vi } from "vitest"

// patches/@tanstack%2Fsolid-query@6.0.0-rc.5.patch, `committedHash`: a cache
// event fires synchronously inside query-core's notify, and the hook's
// listener reads its committed options there. While those options are pending
// (derived from an async value that is refetching) the read throws
// NotReadyError, which must not escape notify: it would fail the fetch that
// emitted the event. Any OTHER error is a real bug in the options and must not
// be swallowed with it (DITTO-1788). The NotReadyError path is what every
// query whose key derives from another async value relies on, so the wider
// query suites exercise it.

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

afterEach(() => {
  vi.restoreAllMocks()
})

it("an ordinary error reading the options is not swallowed by a cache event", async () => {
  vi.spyOn(console, "error").mockImplementation(() => {})
  const client = new QueryClient()
  const [broken, setBroken] = createSignal(false)
  render(() => (
    <QueryClientProvider client={client}>
      <Errored fallback={() => null}>
        {(() => {
          useQuery(() => {
            if (broken()) throw new Error("bad query options")
            return { queryKey: ["broken-options"], queryFn: async () => "data" }
          })
          return null
        })()}
      </Errored>
    </QueryClientProvider>
  ))
  await sleep(20)
  setBroken(true)
  flush()
  expect(() => client.setQueryData(["elsewhere"], 1)).toThrow(
    "bad query options"
  )
})
