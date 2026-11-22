import {
  QueryClient,
  QueryClientProvider,
  useQuery,
} from "@tanstack/solid-query"
import { render, waitFor } from "@solidjs/testing-library"
import { createSignal, flush, Loading } from "solid-js"
import { describe, expect, it } from "vitest"
import { queryData, retainedQueryData } from "./queryData"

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

/**
 * A space switch writes the active space and, in the same flush, makes a
 * component re-read a query that is fetching again (a remount refetching
 * stale data, a poll, an invalidation). The label stands for the switch. The
 * refetch stays open until the test releases it, so nothing depends on time.
 */
function renderSwitch(read: typeof queryData) {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
  const [space, setSpace] = createSignal("personal")
  let calls = 0
  let release = () => {}
  const refetched = new Promise<void>((resolve) => {
    release = resolve
  })
  render(() => (
    <QueryClientProvider client={queryClient}>
      <Loading fallback="suspended">
        {(() => {
          const query = useQuery(() => ({
            queryKey: ["status"],
            queryFn: async () => {
              calls += 1
              const answer = `answer ${calls}`
              if (calls > 1) await refetched
              return answer
            },
          }))
          return (
            <>
              <output data-testid="space">{space()}</output>
              <output data-testid="data">{read(query) ?? "empty"}</output>
            </>
          )
        })()}
      </Loading>
    </QueryClientProvider>
  ))
  const text = (id: string) =>
    document.querySelector(`[data-testid='${id}']`)?.textContent
  const switchSpace = () => {
    void queryClient.invalidateQueries({ queryKey: ["status"] })
    setSpace("company")
    flush()
  }
  return { text, switchSpace, release }
}

describe("retainedQueryData", () => {
  it("lets a write land while the query refetches, keeping the last answer", async () => {
    const { text, switchSpace, release } = renderSwitch(retainedQueryData)
    await waitFor(() => expect(text("data")).toBe("answer 1"))
    switchSpace()
    expect(text("space")).toBe("company")
    expect(text("data")).toBe("answer 1")
    release()
    await waitFor(() => expect(text("data")).toBe("answer 2"))
    expect(text("space")).toBe("company")
  })

  // The oracle for the test above: with queryData the same read holds the
  // write until the refetch answers, which is the DITTO-3065 switch hold.
  it("is needed: queryData holds the write until the refetch lands", async () => {
    const { text, switchSpace, release } = renderSwitch(queryData)
    await waitFor(() => expect(text("data")).toBe("answer 1"))
    switchSpace()
    expect(text("space")).toBe("personal")
    release()
    await waitFor(() => expect(text("space")).toBe("company"))
    expect(text("data")).toBe("answer 2")
  })

  it("returns undefined before the first answer instead of suspending", async () => {
    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    })
    let answer = () => {}
    const answered = new Promise<void>((resolve) => {
      answer = resolve
    })
    render(() => (
      <QueryClientProvider client={queryClient}>
        <Loading fallback="suspended">
          {(() => {
            const query = useQuery(() => ({
              queryKey: ["cold"],
              queryFn: async () => {
                await answered
                return "ready"
              },
            }))
            return <output>{retainedQueryData(query) ?? "empty"}</output>
          })()}
        </Loading>
      </QueryClientProvider>
    ))
    expect(document.querySelector("output")?.textContent).toBe("empty")
    answer()
    await waitFor(() =>
      expect(document.querySelector("output")?.textContent).toBe("ready")
    )
  })
})
