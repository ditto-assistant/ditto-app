import {
  QueryClient,
  QueryClientProvider,
  useQuery,
} from "@tanstack/solid-query"
import { render } from "@solidjs/testing-library"
import { Loading } from "solid-js"
import { describe, expect, it } from "vitest"
import { queryData } from "./queryData"

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

function renderQuery(options: { enabled?: boolean; fail?: boolean }) {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
  render(() => (
    <QueryClientProvider client={queryClient}>
      <Loading fallback="suspended">
        {(() => {
          const query = useQuery(() => ({
            queryKey: ["probe", options],
            enabled: options.enabled ?? true,
            queryFn: async () => {
              await sleep(10)
              if (options.fail) throw new Error("boom")
              return "ready"
            },
          }))
          return <output>{queryData(query) ?? "empty"}</output>
        })()}
      </Loading>
    </QueryClientProvider>
  ))
  return queryClient
}

describe("queryData", () => {
  it("returns undefined instead of suspending on first load", async () => {
    renderQuery({})
    expect(document.querySelector("output")?.textContent).toBe("empty")
    await sleep(30)
    expect(document.querySelector("output")?.textContent).toBe("ready")
  })

  it("does not suspend forever for a disabled query", async () => {
    renderQuery({ enabled: false })
    await sleep(30)
    expect(document.querySelector("output")?.textContent).toBe("empty")
  })

  it("returns undefined instead of throwing for a failed first load", async () => {
    renderQuery({ fail: true })
    await sleep(30)
    expect(document.querySelector("output")?.textContent).toBe("empty")
  })

  it("keeps stale data after a failed refetch", async () => {
    const queryClient = renderQuery({ fail: false })
    await sleep(30)
    queryClient
      .getQueryCache()
      .find({ queryKey: ["probe", { fail: false }] })!
      .setState({
        status: "error",
        error: new Error("refetch failed"),
      })
    await sleep(5)
    expect(document.querySelector("output")?.textContent).toBe("ready")
  })
})
