import { cleanup, render, screen } from "@solidjs/testing-library"
import {
  QueryClient,
  QueryClientProvider,
  useQuery,
} from "@tanstack/solid-query"
import { flush, Loading } from "solid-js"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import {
  CHECKOUT_REFRESH_DELAYS_MS,
  refreshAfterCheckout,
} from "./checkoutReturnRefresh"

const total = CHECKOUT_REFRESH_DELAYS_MS.reduce((sum, ms) => sum + ms, 0)
let client: QueryClient
let uid: string | undefined
let stop: (() => void) | undefined
const readUser = vi.fn<() => Promise<{ balance: number }>>()
const readPlan = vi.fn(async () => "plan")

/** The page the person lands on: the balance, and the plan beside it. */
const UsagePage = () => {
  const user = useQuery(() => ({
    queryKey: ["user", "payer"],
    queryFn: readUser,
    staleTime: 30_000,
    retry: false,
  }))
  const plan = useQuery(() => ({
    queryKey: ["resourceSubscription", "payer", "personal"],
    queryFn: readPlan,
    staleTime: 30_000,
  }))
  return (
    <Loading>
      <p data-testid="balance">{user.data?.balance}</p>
      <p>{plan.data}</p>
    </Loading>
  )
}

const settle = async (ms: number) => {
  await vi.advanceTimersByTimeAsync(ms)
  flush()
}
const start = () => {
  stop = refreshAfterCheckout(client, () => uid)
}

beforeEach(async () => {
  vi.useFakeTimers()
  uid = "payer"
  readUser.mockReset().mockResolvedValue({ balance: 29 })
  readPlan.mockClear()
  client = new QueryClient()
  render(() => (
    <QueryClientProvider client={client}>
      <UsagePage />
    </QueryClientProvider>
  ))
  await settle(1)
  expect(screen.getByTestId("balance")).toHaveTextContent("29")
  readUser.mockClear()
  readPlan.mockClear()
})
afterEach(() => {
  stop?.()
  cleanup()
  client.clear()
  vi.useRealTimers()
})

describe("refreshAfterCheckout", () => {
  it("shows a payment that settles after the page has loaded, then stops", async () => {
    start()
    await settle(1)
    expect(readUser).toHaveBeenCalledTimes(1)
    expect(screen.getByTestId("balance")).toHaveTextContent("29")

    readUser.mockResolvedValue({ balance: 129 })
    await settle(2_000)
    expect(screen.getByTestId("balance")).toHaveTextContent("129")
    expect(readPlan).toHaveBeenCalledTimes(2)

    await settle(total)
    expect(readUser).toHaveBeenCalledTimes(2)
  })

  it("gives up after a bounded number of reads when nothing changes", async () => {
    start()
    await settle(total * 3)
    expect(readUser).toHaveBeenCalledTimes(CHECKOUT_REFRESH_DELAYS_MS.length)
  })

  it("does not take the cached balance for the first read when a read fails", async () => {
    // Already paid, but the first read fails: 29 is only what was cached.
    readUser.mockRejectedValueOnce(new Error("offline"))
    readUser.mockResolvedValue({ balance: 129 })
    start()
    await settle(2_001)
    expect(screen.getByTestId("balance")).toHaveTextContent("129")
    await settle(4_000)
    expect(readUser).toHaveBeenCalledTimes(3)
  })

  it("stops when the account changes or the screen goes", async () => {
    start()
    await settle(1)
    uid = "someone-else"
    await settle(total)
    expect(readUser).toHaveBeenCalledTimes(1)

    uid = "payer"
    start()
    await settle(1)
    stop?.()
    await settle(total)
    expect(readUser).toHaveBeenCalledTimes(2)
  })

  it("waits for sign-in to finish restoring", async () => {
    uid = undefined
    start()
    await settle(1)
    expect(readUser).not.toHaveBeenCalled()
    uid = "payer"
    readUser.mockResolvedValue({ balance: 129 })
    await settle(2_000)
    expect(screen.getByTestId("balance")).toHaveTextContent("129")
  })

  it("does not arm a zombie timer if stop() runs synchronously during billing invalidation", async () => {
    const off = client.getQueryCache().subscribe((event) => {
      if (
        event.type === "updated" &&
        event.query.queryKey[0] === "resourceSubscription"
      ) {
        stop?.()
      }
    })
    try {
      start()
      await settle(1)
      expect(readUser).toHaveBeenCalledTimes(1)
      await settle(total)
      expect(readUser).toHaveBeenCalledTimes(1)
    } finally {
      off()
    }
  })

  it("does not invalidate billing queries when the balance read fails", async () => {
    readUser.mockRejectedValueOnce(new Error("offline"))
    start()
    await settle(1)
    expect(readUser).toHaveBeenCalledTimes(1)
    expect(readPlan).not.toHaveBeenCalled()
  })

  it("keeps polling when refetchQueries itself rejects", async () => {
    const original = client.refetchQueries.bind(client)
    const spy = vi
      .spyOn(client, "refetchQueries")
      .mockRejectedValueOnce(new Error("refetch boom"))
      .mockImplementation(original)
    try {
      readUser.mockResolvedValue({ balance: 129 })
      start()
      await settle(1)
      expect(readUser).not.toHaveBeenCalled()
      await settle(2_000)
      expect(screen.getByTestId("balance")).toHaveTextContent("129")
      expect(readUser).toHaveBeenCalledTimes(1)
    } finally {
      spy.mockRestore()
    }
  })
})
