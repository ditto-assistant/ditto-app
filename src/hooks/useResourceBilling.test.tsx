import { cleanup, render, waitFor } from "@solidjs/testing-library"
import { QueryClient, QueryClientProvider } from "@tanstack/solid-query"
import { createSignal } from "solid-js"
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
    expect(billing.snapshot()).toEqual(value)
    await waitFor(() => expect(billing.query.isSuccess).toBe(true))
    expect(read).toHaveBeenCalledOnce()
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
      expect(billing.snapshot()).toEqual(pro)
      await billing.query.refetch()
      await waitFor(() => expect(billing.snapshot()).toEqual(fresh))
      client.clear()
    }
  )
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
    expect(billing.snapshot()).toBeUndefined()
    client.clear()
  })
})
