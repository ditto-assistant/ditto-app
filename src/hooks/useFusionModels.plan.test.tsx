import { flush } from "solid-js"
import { render, waitFor } from "@solidjs/testing-library"
import { QueryClient, QueryClientProvider } from "@tanstack/solid-query"
import { createSignal } from "solid-js"
import { beforeEach, expect, it, vi } from "vitest"
const mocks = vi.hoisted(() => ({
  update: vi.fn(),
  selection: { models: ["provider/model"], enabled: false } as
    | { models: string[]; enabled: boolean }
    | undefined,
  options: [] as Array<{ queryKey: string; url: string }>,
}))
const update = mocks.update
beforeEach(() => {
  update.mockReset().mockResolvedValue(undefined)
  mocks.selection = { models: ["provider/model"], enabled: false }
  mocks.options = []
})
vi.mock("@/api/fusion", async (original) => ({
  ...(await original<typeof import("@/api/fusion")>()),
  updateFusionSelection: mocks.update,
}))
vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: () => ({ uid: "member" }) }),
}))
vi.mock("@/lib/useDittoQuery", () => ({
  useDittoQuery: (options: { queryKey: string; url: string }) => {
    mocks.options.push(options)
    return {
      isLoading: false,
      isPending: false,
      isSuccess: true,
      get data() {
        return mocks.selection
      },
    }
  },
}))
import { useFusionModels } from "./useFusionModels"
it("blocks every Fusion writer while entitlement is unresolved or restricted and allows it after resolution", async () => {
  const [canWrite, setCanWrite] = createSignal(false)
  const client = new QueryClient()
  let fusion: ReturnType<typeof useFusionModels> | undefined
  render(() => (
    <QueryClientProvider client={client}>
      {(() => {
        fusion = useFusionModels(undefined, canWrite)
        return null
      })()}
    </QueryClientProvider>
  ))
  expect(fusion!.setModels(["another/model"])).toBe(false)
  expect(fusion!.setEnabled(true)).toBe(false)
  expect(fusion!.toggleModel("another/model")).toBeUndefined()
  expect(fusion!.toggleModel("provider/model")).toBeUndefined()
  expect(update).not.toHaveBeenCalled()
  setCanWrite(true)
  flush()
  fusion!.setEnabled(true)
  flush()
  await waitFor(() => expect(update).toHaveBeenCalledOnce())
})

it("rolls back an uncached optimistic selection when its write fails", async () => {
  mocks.selection = undefined
  let reject: (error: Error) => void = () => {}
  update.mockImplementation(
    () =>
      new Promise((_done, fail) => {
        reject = fail
      })
  )
  const client = new QueryClient()
  let fusion: ReturnType<typeof useFusionModels> | undefined
  render(() => (
    <QueryClientProvider client={client}>
      {(() => {
        fusion = useFusionModels(undefined, () => true)
        return null
      })()}
    </QueryClientProvider>
  ))
  fusion!.setModels(["unsaved/model"])
  flush()
  await waitFor(() => expect(update).toHaveBeenCalledOnce())
  expect(client.getQueryData(["fusion-models", "member"])).toEqual({
    models: ["unsaved/model"],
    enabled: false,
  })
  reject(new Error("Write failed; refetch unavailable"))
  await waitFor(() =>
    expect(client.getQueryData(["fusion-models", "member"])).toBeUndefined()
  )
})
it("reserves false for a full selection without mutating", () => {
  mocks.selection = {
    models: Array.from({ length: 5 }, (_, index) => `model/${index}`),
    enabled: false,
  }
  let fusion: ReturnType<typeof useFusionModels> | undefined
  render(() => (
    <QueryClientProvider client={new QueryClient()}>
      {(() => {
        fusion = useFusionModels(undefined, () => true)
        return null
      })()}
    </QueryClientProvider>
  ))
  expect(fusion!.toggleModel("another/model")).toBe(false)
  expect(update).not.toHaveBeenCalled()
})
it("preserves actor-global selections while using the current KG for write authorization", async () => {
  const [kg, setKG] = createSignal("first-kg")
  const client = new QueryClient()
  client.setQueryData(["fusion-models", "member"], mocks.selection)
  flush()
  let fusion: ReturnType<typeof useFusionModels> | undefined
  render(() => (
    <QueryClientProvider client={client}>
      {(() => {
        fusion = useFusionModels(kg, () => true)
        return null
      })()}
    </QueryClientProvider>
  ))
  setKG("second-kg")
  flush()
  expect(fusion!.models()).toEqual(["provider/model"])
  expect(mocks.options).toEqual([
    {
      queryKey: "fusion-models",
      url: "/api/v5/models/fusion",
      schema: expect.anything(),
      fallback: expect.anything(),
    },
  ])
  fusion!.setEnabled(true)
  flush()
  await waitFor(() =>
    expect(update).toHaveBeenCalledWith(
      { models: ["provider/model"], enabled: true },
      "second-kg",
      expect.objectContaining({ uid: "member" })
    )
  )
  expect(client.getQueryData(["fusion-models", "member"])).toEqual({
    models: ["provider/model"],
    enabled: true,
  })
  expect(
    client.getQueryData(["fusion-models", "second-kg", "member"])
  ).toBeUndefined()
})
