import { QueryClient, QueryClientProvider } from "@tanstack/solid-query"
import { cleanup, render, screen, waitFor } from "@solidjs/testing-library"
import { afterEach, describe, expect, it, vi } from "vitest"
import { CloudComputerPrice } from "./CloudComputerPrice"

const mocks = vi.hoisted(() => ({ fetchDittoAPIOrThrow: vi.fn() }))

vi.mock("@/lib/fetchDittoAPI", () => ({
  fetchDittoAPIOrThrow: (...args: unknown[]) =>
    mocks.fetchDittoAPIOrThrow(...args),
}))
vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: () => ({ uid: "user-1" }), loading: () => false }),
}))

function show(kgId: string | undefined) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
  return render(() => (
    <QueryClientProvider client={client}>
      <CloudComputerPrice kgId={kgId} />
    </QueryClientProvider>
  ))
}

afterEach(() => {
  cleanup()
  vi.clearAllMocks()
})

describe("CloudComputerPrice", () => {
  it.each([
    [24_000, 340_000, "$0.024 to $0.34 an hour while it runs"],
    [40_000, 40_000, "$0.04 an hour while it runs"],
  ])(
    "shows %i to %i micro-USD in dollars",
    async (minHourMicroUsd, maxHourMicroUsd, text) => {
      mocks.fetchDittoAPIOrThrow.mockResolvedValue({
        minHourMicroUsd,
        maxHourMicroUsd,
      })
      show("app_team_owner")
      expect(await screen.findByText(text)).toBeVisible()
      expect(mocks.fetchDittoAPIOrThrow.mock.calls[0]?.[0]).toBe(
        "/api/v5/computers/price?kgId=app_team_owner"
      )
    }
  )

  it("shows nothing while nobody is charged", async () => {
    mocks.fetchDittoAPIOrThrow.mockResolvedValue({
      minHourMicroUsd: 0,
      maxHourMicroUsd: 0,
    })
    const { container } = show("")
    await waitFor(() => expect(mocks.fetchDittoAPIOrThrow).toHaveBeenCalled())
    expect(container).toHaveTextContent("")
  })

  it("does not ask for the personal price while the graph is unresolved", async () => {
    const { container } = show(undefined)
    await Promise.resolve()
    expect(mocks.fetchDittoAPIOrThrow).not.toHaveBeenCalled()
    expect(container).toHaveTextContent("")
  })
})
