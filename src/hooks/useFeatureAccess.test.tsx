import {
  cleanup,
  render,
  screen,
  waitFor,
  fireEvent,
} from "@solidjs/testing-library"
import { QueryClient, QueryClientProvider } from "@tanstack/solid-query"
import { afterEach, expect, it, vi } from "vitest"
import { useFeatureAccess } from "./useFeatures"
const mocks = vi.hoisted(() => ({ fetch: vi.fn() }))
vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({
    isLoading: () => false,
    user: () => ({ uid: "access-user", providerData: [] }),
  }),
}))
vi.mock("@/lib/fetchDittoAPI", () => ({ fetchDittoAPIOrThrow: mocks.fetch }))
afterEach(cleanup)
it("keeps network failures retryable rather than successfully resolving a disabled map", async () => {
  mocks.fetch
    .mockRejectedValueOnce(new Error("offline"))
    .mockResolvedValueOnce({ features: { companies: true } })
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
      features: { companies: true },
    })
  )
  client.clear()
})
