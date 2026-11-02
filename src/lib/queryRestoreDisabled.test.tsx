import {
  QueryClient,
  QueryClientProvider,
  useQuery,
} from "@tanstack/solid-query"
import { render } from "@solidjs/testing-library"
import { isPending, Loading } from "solid-js"
import { expect, it } from "vitest"

// Guards patches/@tanstack%2Fsolid-query@6.0.0-rc.5.patch (DITTO-1789).
// Unpatched rc.5 parks a disabled query's data node, when nothing is cached,
// on a promise that never settles. While the persisted cache restores on a
// cold load, that node held the nearest <Loading> on its fallback although
// nothing read it: reloading Connections > Connectors, Workflows or Usage
// never got past the Settings skeleton. The patch commits the idle value, as
// the server already did; status reads still report the query as pending.
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

it("does not park a disabled, empty query's data node", async () => {
  const client = new QueryClient()
  let probe = ""
  render(() => (
    <QueryClientProvider client={client}>
      <Loading fallback="suspended">
        {(() => {
          const query = useQuery(() => ({
            queryKey: ["disabled-empty"],
            enabled: false,
            queryFn: async () => "never",
          }))
          probe = `${isPending(() => query.data)},${query.isPending}`
          return <output>{query.isPending ? "pending" : "settled"}</output>
        })()}
      </Loading>
    </QueryClientProvider>
  ))
  await sleep(10)
  expect(probe).toBe("false,true")
  expect(document.querySelector("output")?.textContent).toBe("pending")
})

it("still loads once the query is enabled", async () => {
  const client = new QueryClient()
  const { container } = render(() => (
    <QueryClientProvider client={client}>
      <Loading fallback="suspended">
        {(() => {
          const query = useQuery(() => ({
            queryKey: ["enabled-load"],
            queryFn: async () => "loaded",
          }))
          return <output>{query.isPending ? "pending" : query.data}</output>
        })()}
      </Loading>
    </QueryClientProvider>
  ))
  await sleep(20)
  expect(container.textContent).toBe("loaded")
})
