import { flush } from "solid-js"
import { cleanup, render, waitFor } from "@solidjs/testing-library"
import {
  focusManager,
  QueryClient,
  QueryClientProvider,
} from "@tanstack/solid-query"
import { createMemo, createSignal, Loading } from "solid-js"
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
  focusManager.setFocused(undefined)
  vi.useRealTimers()
  vi.clearAllMocks()
})
describe("resource billing after returning from checkout", () => {
  const free = resourcesFixture({
    planKey: "free",
    billingModel: "flexible_credits",
    features: { ...resourcesFixture().features, manualModels: false },
  })
  const pro = resourcesFixture({
    planKey: "pro",
    billingModel: "flexible_credits",
    features: { ...resourcesFixture().features, manualModels: true },
  })
  const returnToApp = async () => {
    focusManager.setFocused(false)
    focusManager.setFocused(true)
    // The client reacts to focus asynchronously.
    await new Promise((resolve) => setTimeout(resolve, 0))
    flush()
  }

  it("picks up a plan bought in another window with one request, without blanking the screen", async () => {
    vi.useFakeTimers({ toFake: ["Date"] })
    let answer!: (value: typeof pro) => void
    read
      .mockReset()
      .mockResolvedValueOnce(free)
      .mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            answer = resolve
          })
      )
    const client = new QueryClient({
      // The app-wide default (src/lib/queryClient.ts).
      defaultOptions: { queries: { refetchOnWindowFocus: false } },
    })
    // The sidebar and the composer both read the same payer.
    const mounted: ReturnType<typeof useResourceBilling>[] = []
    const Reader = () => {
      const billing = useResourceBilling()
      mounted.push(billing)
      return <p>{billing.snapshot()?.planKey ?? "unknown"}</p>
    }
    const view = render(() => (
      <QueryClientProvider client={client}>
        <Loading fallback={<p>suspended</p>}>
          <Reader />
          <Reader />
        </Loading>
      </QueryClientProvider>
    ))
    await waitFor(() => expect(view.getAllByText("free")).toHaveLength(2))
    expect(read).toHaveBeenCalledOnce()

    // Flipping between windows does not turn into a request per flip.
    await returnToApp()
    await returnToApp()
    expect(read).toHaveBeenCalledOnce()

    vi.setSystemTime(Date.now() + 16_000)
    await returnToApp()
    await returnToApp()
    expect(read).toHaveBeenCalledTimes(2)
    expect(view.queryByText("suspended")).toBeNull()
    expect(view.getAllByText("free")).toHaveLength(2)

    answer(pro)
    await waitFor(() => expect(view.getAllByText("pro")).toHaveLength(2))
    expect(mounted[0]!.snapshot()).toEqual(pro)
    client.clear()
  })
})
describe("resource billing authority after refresh", () => {
  it("publishes a warm answer without a Retry and drops it for a cold workspace", async () => {
    const client = new QueryClient()
    const personal = resourcesFixture()
    client.setQueryData(["billingResources", "actor", "personal"], personal)
    let reject!: (error: Error) => void
    read.mockReset().mockImplementationOnce(
      () =>
        new Promise((_, fail) => {
          reject = fail
        })
    )
    const [company, setCompany] = createSignal<string>()
    let billing!: ReturnType<typeof useResourceBilling>
    render(() => (
      <QueryClientProvider client={client}>
        {(() => {
          billing = useResourceBilling(company)
          return null
        })()}
      </QueryClientProvider>
    ))
    await waitFor(() => expect(billing.snapshot()).toEqual(personal))
    flush()
    expect(billing.snapshot()).toEqual(personal)
    expect(read).not.toHaveBeenCalled()
    setCompany("new-space")
    flush()
    expect(billing.snapshot()).toBeUndefined()
    await waitFor(() => expect(read).toHaveBeenCalledWith("new-space"))
    expect(billing.snapshot()).toBeUndefined()
    reject(new Error("offline"))
    await waitFor(() => expect(billing.query.isError).toBe(true))
    expect(billing.snapshot()).toBeUndefined()
    setCompany(undefined)
    flush()
    expect(billing.snapshot()).toEqual(personal)
    client.clear()
  })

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
