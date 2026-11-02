import {
  QueryClient,
  QueryClientProvider,
  useMutation,
  useQuery,
} from "@tanstack/solid-query"
import { render } from "@solidjs/testing-library"
import { Loading } from "solid-js"
import { describe, expect, it } from "vitest"
import { optimisticMutate } from "./optimisticMutate"

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

function setup(mutationFn: (value: string) => Promise<string>) {
  const queryClient = new QueryClient()
  let mutation!: ReturnType<typeof useMutation<string, Error, string>>
  render(() => (
    <QueryClientProvider client={queryClient}>
      <Loading fallback="loading">
        {(() => {
          const query = useQuery(() => ({
            queryKey: ["items"],
            queryFn: async () => ["a"],
          }))
          mutation = useMutation(() => ({ mutationFn }))
          return <output>{query.data?.join(",")}</output>
        })()}
      </Loading>
    </QueryClientProvider>
  ))
  return { queryClient, mutate: (value: string) => mutation.mutate(value) }
}

function addItem(queryClient: QueryClient, value: string) {
  const previous = queryClient.getQueryData<string[]>(["items"])
  queryClient.setQueryData<string[]>(["items"], (items = []) => [
    ...items,
    value,
  ])
  return () => queryClient.setQueryData(["items"], previous)
}

describe("optimisticMutate", () => {
  it("paints the optimistic write while the mutation is in flight", async () => {
    const { queryClient, mutate } = setup(async (value) => {
      await sleep(40)
      return value
    })
    await sleep(10)
    const done = optimisticMutate(
      () => addItem(queryClient, "b"),
      () => mutate("b")
    )
    await sleep(10)
    expect(document.querySelector("output")?.textContent).toBe("a,b")
    await expect(done).resolves.toBe("b")
  })

  it("rolls back when the mutation fails", async () => {
    const { queryClient, mutate } = setup(async () => {
      await sleep(20)
      throw new Error("nope")
    })
    await sleep(10)
    await expect(
      optimisticMutate(
        () => addItem(queryClient, "b"),
        () => mutate("b")
      )
    ).rejects.toThrow("nope")
    await sleep(10)
    expect(document.querySelector("output")?.textContent).toBe("a")
  })
})
