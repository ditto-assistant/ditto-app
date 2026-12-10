import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@solidjs/testing-library"
import { QueryClient, QueryClientProvider } from "@tanstack/solid-query"
import { afterEach, beforeEach, expect, it, vi } from "vitest"
import { useFeatureAccess } from "./useFeatures"
import { untrackedQueryData } from "@/lib/untrackedQueryData"
const mocks = vi.hoisted(() => ({ fetch: vi.fn() }))
vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({
    isLoading: () => false,
    user: () => ({ uid: "access-user", providerData: [] }),
  }),
}))
vi.mock("@/lib/fetchDittoAPI", () => ({ fetchDittoAPIOrThrow: mocks.fetch }))
beforeEach(() => mocks.fetch.mockReset())
afterEach(cleanup)
it("keeps network failures retryable rather than successfully resolving a disabled map", async () => {
  mocks.fetch
    .mockRejectedValueOnce(new Error("offline"))
    .mockResolvedValueOnce({ features: { example_flag: true } })
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
  const Probe = () => {
    const query = useFeatureAccess()
    return (
      <>
        <span>
          {query.isError
            ? "Access error"
            : query.isSuccess
              ? "Access ready"
              : "Checking"}
        </span>
        <button onClick={() => void query.refetch()}>Retry</button>
      </>
    )
  }
  render(() => (
    <QueryClientProvider client={client}>
      <Probe />
    </QueryClientProvider>
  ))
  await screen.findByText("Access error")
  expect(client.getQueryData(["feature-access", "access-user"])).toBeUndefined()
  fireEvent.click(screen.getByRole("button", { name: "Retry" }))
  await screen.findByText("Access ready")
  await waitFor(() =>
    expect(client.getQueryData(["feature-access", "access-user"])).toEqual({
      features: { example_flag: true },
    })
  )
  client.clear()
})

it("retains a resolved feature map through a failed background refetch", async () => {
  mocks.fetch
    .mockResolvedValueOnce({ features: { example_flag: true } })
    .mockRejectedValueOnce(new Error("offline"))
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
  const Probe = () => {
    const query = useFeatureAccess()
    return (
      <>
        <span>{query.isError ? "Access error" : "Access ready"}</span>
        <span>
          {query.isPending
            ? "Checking"
            : untrackedQueryData(query)?.features.example_flag
              ? "Enabled"
              : "No cached access"}
        </span>
        <button onClick={() => void query.refetch()}>Refetch</button>
      </>
    )
  }
  render(() => (
    <QueryClientProvider client={client}>
      <Probe />
    </QueryClientProvider>
  ))
  await screen.findByText("Enabled")
  fireEvent.click(screen.getByRole("button", { name: "Refetch" }))
  await screen.findByText("Access error")
  expect(screen.getByText("Enabled")).toBeInTheDocument()
  expect(client.getQueryData(["feature-access", "access-user"])).toEqual({
    features: { example_flag: true },
  })
  client.clear()
})
