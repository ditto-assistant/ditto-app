import { flush } from "solid-js"
import { cleanup, render, waitFor } from "@solidjs/testing-library"
import { QueryClient, QueryClientProvider } from "@tanstack/solid-query"
import { createMemo, createSignal } from "solid-js"
import { afterEach, describe, expect, it, vi } from "vitest"
import { resourcesFixture } from "@/components/modals/Settings/resourceBilling.test.fixtures"
const read = vi.hoisted(() => vi.fn())
vi.mock("@/api/billingResources", async (original) => ({
  ...(await original<typeof import("@/api/billingResources")>()),
  getBillingResources: read,
}))
vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: () => ({ uid: "actor" }) }),
}))
import { useResourceBilling } from "./useResourceBilling"
afterEach(() => {
  cleanup()
  vi.clearAllMocks()
})
describe("resource billing authority after refresh", () => {
  it("keeps one personal snapshot when an empty company ID becomes undefined", async () => {
    const value = resourcesFixture()
    read.mockResolvedValue(value)
    const client = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    })
    const [company, setCompany] = createSignal<string | undefined>("")
    let billing!: ReturnType<typeof useResourceBilling>
    render(() => (
      <QueryClientProvider client={client}>
        {(() => {
          billing = useResourceBilling(company)
          return null
        })()}
      </QueryClientProvider>
    ))
    await waitFor(() => expect(billing.snapshot()).toEqual(value))
    setCompany(undefined)
    flush()
    flush()
    expect(billing.snapshot()).toEqual(value)
    await waitFor(() => expect(billing.query.isSuccess).toBe(true))
    flush()
    expect(read).toHaveBeenCalledOnce()
    flush()
    expect(
      client.getQueryCache().findAll({ queryKey: ["billingResources"] })
    ).toHaveLength(1)
    client.clear()
  })
  it.each([new Error("network unavailable"), new Error("server unavailable")])(
    "keeps the last successful snapshot when a background refetch fails with %s",
    async (error) => {
      const pro = resourcesFixture({
        features: { ...resourcesFixture().features, manualModels: true },
      })
      const fresh = resourcesFixture()
      read
        .mockResolvedValueOnce(pro)
        .mockRejectedValueOnce(error)
        .mockResolvedValueOnce(fresh)
      const client = new QueryClient({
        defaultOptions: { queries: { retry: false } },
      })
      let billing!: ReturnType<typeof useResourceBilling>
      render(() => (
        <QueryClientProvider client={client}>
          {(() => {
            billing = useResourceBilling()
            return null
          })()}
        </QueryClientProvider>
      ))
      await waitFor(() => expect(billing.snapshot()).toEqual(pro))
      await billing.query.refetch()
      await waitFor(() => expect(billing.query.isError).toBe(true))
      flush()
      expect(billing.snapshot()).toEqual(pro)
      await billing.query.refetch()
      await waitFor(() => expect(billing.snapshot()).toEqual(fresh))
      client.clear()
    }
  )
  it("publishes a new detached snapshot when a refetch reconciles in place", async () => {
    const initial = resourcesFixture({
      features: { ...resourcesFixture().features, manualModels: true },
    })
    const fresh = resourcesFixture()
    read.mockReset().mockResolvedValueOnce(initial).mockResolvedValueOnce(fresh)
    const client = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    })
    let billing!: ReturnType<typeof useResourceBilling>
    let serialized!: () => string
    render(() => (
      <QueryClientProvider client={client}>
        {(() => {
          billing = useResourceBilling()
          serialized = createMemo(() => JSON.stringify(billing.snapshot()))
          return null
        })()}
      </QueryClientProvider>
    ))
    await waitFor(() => expect(billing.snapshot()).toEqual(initial))
    const retained = billing.snapshot()
    await billing.query.refetch()
    await waitFor(() => expect(serialized()).toBe(JSON.stringify(fresh)))
    expect(billing.snapshot()).not.toBe(retained)
    expect(retained).toEqual(initial)
    client.clear()
  })
  it("has no snapshot when the first load fails", async () => {
    read.mockReset().mockRejectedValueOnce(new Error("server unavailable"))
    const client = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    })
    let billing!: ReturnType<typeof useResourceBilling>
    render(() => (
      <QueryClientProvider client={client}>
        {(() => {
          billing = useResourceBilling()
          return null
        })()}
      </QueryClientProvider>
    ))
    await waitFor(() => expect(billing.query.isError).toBe(true))
    flush()
    expect(billing.snapshot()).toBeUndefined()
    client.clear()
  })
})
